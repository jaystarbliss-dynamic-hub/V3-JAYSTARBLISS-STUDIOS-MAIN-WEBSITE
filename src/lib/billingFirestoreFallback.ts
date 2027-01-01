import {
  addDoc,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  buildStudentRenewalAlignmentPatch,
  dedupeAndFilterParentChildren,
  hasStructuredEmbeddedEnrollments,
  isApprovedIndependentScholarForBilling,
  normalizeRenewalAlignmentDate,
  shouldAlignBillingSubscriptionRecord,
  shouldAlignProgrammeEnrollmentRecord,
  shouldSynthesizeActiveConfiguredProgramme,
} from '../../api/_lib/billing-account-hygiene';
import {
  GRACE_PERIOD_DAYS,
  computeLockdownAt,
  evaluateSubscriptionState,
  formatLagosDate,
  parseDateSafe,
  resolvePlanDurationWeeks,
  type BillingResponsibility,
  type BillingSubscriptionRecord,
} from '../../api/_lib/subscription-core';
import {
  getLockReasonLabel,
  isPaymentRestrictionRecord,
  isRestrictionActiveAt,
  validateManualLockInput,
  validateManualUnlockInput,
  type AccountRestrictionRecord,
  type BulkLockPreviewItem,
  type BulkLockPreviewResult,
  type BulkLockTargetInput,
  type RestrictionTargetAccountType,
} from '../../api/_lib/restriction-core';
import {
  computeManualPaymentRecordAndTransition,
  type ManualPaymentTargetType,
} from '../../api/_lib/manual-payment-core';
import {
  classifyProgrammeBillingSource,
  computeParentPayableSummary,
  doesChildSubCoverProgramme,
  doesStudentDocBelongToParentStrict,
  extractRecordPeriodEndIso,
  isPaymentVisibleInParentHistory,
  isPaymentVisibleInSchoolHistory,
  isSchoolStudentRecord,
  isSubscriptionRecordCurrentlyCovered,
  isValidHttpUrl,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance,
  selectPreferredStudentSubscription,
} from '../../api/_lib/billing-responsibility';
import { SUPER_ADMIN_EMAILS, resolveCanonicalAdminScope } from '../utils/adminRbac';
import {
  buildProgrammeDedupKeys,
  computeFeeAgreementChange,
  isNonBillableOrHistoricalProgramme,
  mergeNonEmptyStudentDocs,
  resolveAuthoritativeNextDueDate,
  resolveCanonicalProgrammeFee,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
} from '../../api/_lib/parent-billing-resolver';
import {
  evaluateAutomaticSeriesBillingRollover,
  resolveActiveBillableProgrammesFromSeriesState,
  resolveStudentSeriesBillingState,
} from '../../api/_lib/series-billing-progression';
import {
  formatAssignedTutorsDisplay,
  normalizeEnrolmentTutorEntries,
  normalizeTutorPayoutBasis,
  resolveEffectiveTutorPayoutRate,
  type EnrolmentTutorEntry,
} from '../../api/_lib/programme-tutor-earnings-core';

function asStr(v: unknown): string {
  return String(v ?? '').trim();
}

function normaliseRole(raw?: unknown): string {
  const r = String(raw || '').trim().toLowerCase();
  if (['super_admin', 'superadmin'].includes(r)) return 'superadmin';
  if (resolveCanonicalAdminScope(r) !== null) return 'admin';
  if (['school', 'school_admin', 'partner_school', 'institution'].includes(r)) return 'school';
  if (['parent', 'guardian'].includes(r)) return 'parent';
  if (['staff', 'tutor', 'instructor', 'teacher'].includes(r)) return 'staff';
  return 'student';
}

function mapLegacyStatus(
  rawStatus: unknown,
  isExempt: boolean
): BillingSubscriptionRecord['status'] {
  if (isExempt) return 'EXEMPT';
  const s = String(rawStatus || '').trim().toUpperCase();
  if (['LOCKED', 'OVERDUE', 'SUSPENDED'].includes(s)) return s as BillingSubscriptionRecord['status'];
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'GRACE_PERIOD') return 'GRACE_PERIOD';
  if (s === 'DUE_SOON') return 'DUE_SOON';
  if (['PARTIAL', 'PARTIALLY_PAID'].includes(s)) return 'PARTIALLY_PAID';
  if (['PENDING', 'UNPAID', 'APPROVED_AWAITING_PAYMENT'].includes(s)) return 'DUE_SOON';
  return 'ACTIVE';
}

function isPartialStatus(status: unknown): boolean {
  const s = String(status || '').trim().toUpperCase();
  return s === 'PARTIAL' || s === 'PARTIALLY_PAID';
}

function isPaidStatus(status: unknown): boolean {
  const s = String(status || '').trim().toUpperCase();
  return ['SUCCESS', 'SUCCESSFUL', 'PAID', 'COMPLETED', 'APPROVED', 'CONFIRMED', 'VERIFIED'].includes(s);
}

function normalizeSubscriptionFromClientSource(params: {
  id: string;
  accountType: BillingSubscriptionRecord['accountType'];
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
      asStr(canonical?.status || legacy?.status).toUpperCase() === 'EXEMPT'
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

  const gracePeriodDays = Number.isFinite(Number(canonical?.gracePeriodDays ?? legacy?.gracePeriodDays))
    ? Math.max(0, Math.floor(Number(canonical?.gracePeriodDays ?? legacy?.gracePeriodDays)))
    : GRACE_PERIOD_DAYS;

  const graceEnds =
    parseDateSafe(canonical?.graceEndsAt || legacy?.graceEndsAt) ||
    (nextDue ? computeLockdownAt(nextDue, gracePeriodDays) : null);

  const durationWeeks = resolvePlanDurationWeeks({
    durationWeeks: canonical?.durationWeeks ?? legacy?.durationWeeks,
    cycle: canonical?.billingCycle ?? legacy?.cycle ?? legacy?.billingCycle,
    fallbackWeeks: params.accountType === 'SCHOOL' ? 12 : 4,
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
    accountName: asStr(canonical?.accountName || params.accountName) || null,
    recipientEmail: asStr(canonical?.recipientEmail || params.recipientEmail) || null,
    billingResponsibility: isExempt ? 'EXEMPT' : canonical?.billingResponsibility || params.billingResponsibility,
    status,
    planId: canonical?.planId ?? legacy?.planId ?? null,
    planName: asStr(canonical?.planName || legacy?.planName || params.fallbackPlanName) || null,
    programmeId: canonical?.programmeId ?? legacy?.programmeId ?? null,
    programmeName: asStr(canonical?.programmeName || legacy?.programmeName || params.fallbackPlanName) || null,
    amount: Number.isFinite(amount) ? amount : 0,
    amountPaid: Number.isFinite(amountPaid) ? amountPaid : 0,
    remainingBalance: Number.isFinite(remainingBalance) ? remainingBalance : 0,
    allowDepositAccess: Boolean(canonical?.allowDepositAccess ?? legacy?.allowDepositAccess),
    depositAmount: Number(canonical?.depositAmount ?? legacy?.depositAmount ?? 0) || 0,
    currency: canonical?.currency || 'NGN',
    billingCycle: canonical?.billingCycle || legacy?.cycle || (durationWeeks >= 12 ? 'termly' : 'monthly'),
    durationWeeks,
    currentPeriodStartAt: currentPeriodStart ? currentPeriodStart.toISOString() : null,
    currentPeriodEndAt: currentPeriodEnd ? currentPeriodEnd.toISOString() : null,
    nextDueAt: nextDue ? nextDue.toISOString() : null,
    gracePeriodDays,
    graceEndsAt: graceEnds ? graceEnds.toISOString() : null,
    lastSuccessfulPaymentAt: canonical?.lastSuccessfulPaymentAt ?? legacy?.lastPaidAt ?? null,
    lastPaymentReference: canonical?.lastPaymentReference ?? legacy?.lastPaymentReference ?? null,
    lastReminderSentAt: canonical?.lastReminderSentAt ?? legacy?.lastReminderSentAt ?? null,
    lockdownActivatedAt: canonical?.lockdownActivatedAt ?? null,
    override: canonical?.override ?? null,
    exemption: canonical?.exemption ?? (isExempt ? { exempt: true, reason: 'Exempt account' } : null),
    isComplimentary: Boolean(canonical?.isComplimentary ?? legacy?.isComplimentary),
    manuallyLocked: Boolean(canonical?.manuallyLocked),
    manualLockReason: canonical?.manualLockReason ?? null,
    manualLockedByUid: canonical?.manualLockedByUid ?? null,
    manualLockedByName: canonical?.manualLockedByName ?? null,
    manualLockedAt: canonical?.manualLockedAt ?? null,
    manuallyUnlocked: Boolean(canonical?.manuallyUnlocked),
    manualUnlockReason: canonical?.manualUnlockReason ?? null,
    manualUnlockedByUid: canonical?.manualUnlockedByUid ?? null,
    manualUnlockedByName: canonical?.manualUnlockedByName ?? null,
    manualUnlockedAt: canonical?.manualUnlockedAt ?? null,
    updatedAt: canonical?.updatedAt ?? legacy?.updatedAt ?? null,
  };
}

function buildCanonicalSubPayload(input: {
  id: string;
  accountType: BillingSubscriptionRecord['accountType'];
  accountId: string;
  accountName?: string | null;
  recipientEmail?: string | null;
  schoolId?: string | null;
  parentId?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  programmeEnrollmentId?: string | null;
  billingResponsibility: BillingResponsibility;
  status: BillingSubscriptionRecord['status'];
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
    currency: input.currency || 'NGN',
    billingCycle: input.billingCycle || (input.durationWeeks >= 12 ? 'termly' : 'monthly'),
    durationWeeks: input.durationWeeks,
    currentPeriodStartAt: parseDateSafe(input.currentPeriodStartAt)?.toISOString() ?? null,
    currentPeriodEndAt: parseDateSafe(input.currentPeriodEndAt)?.toISOString() ?? null,
    nextDueAt: nextDue ? nextDue.toISOString() : null,
    gracePeriodDays: graceDays,
    graceEndsAt: graceEnds ? graceEnds.toISOString() : null,
    lastSuccessfulPaymentAt: parseDateSafe(input.lastSuccessfulPaymentAt)?.toISOString() ?? null,
    lastPaymentReference: input.lastPaymentReference ?? null,
    updatedAt: now.toISOString(),
  };
}

async function resolveCurrentAdminActor(): Promise<{
  uid: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again.');
  const email = String(user.email || '').toLowerCase();
  const uSnap = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
  const uData = uSnap && uSnap.exists() ? uSnap.data() : {};
  const role = normaliseRole(uData?.role || sessionStorage.getItem('userRole'));
  const isSuperAdmin =
    SUPER_ADMIN_EMAILS.has(email) ||
    role === 'superadmin' ||
    String(uData?.role || '').toUpperCase() === 'SUPER_ADMIN';
  if (!isSuperAdmin && role !== 'admin') {
    throw new Error('Administrator privileges are required.');
  }
  const name = String(uData?.fullName || uData?.name || user.displayName || email || 'Administrator');
  return { uid: user.uid, email, name, isSuperAdmin };
}

function buildSubscriptionIdForTarget(target: BulkLockTargetInput): string {
  if (target.subscriptionId) return target.subscriptionId;
  if (target.accountType === 'SCHOOL') return `school_${target.schoolId || target.accountId}`;
  if (target.accountType === 'SCHOOL_ADMIN') return `school_admin_${target.accountId}`;
  if (target.accountType === 'PARENT') return `parent_${target.parentId || target.accountId}`;
  if (target.accountType === 'PARENT_CHILD') {
    return target.parentId && target.studentId
      ? `parent_${target.parentId}_child_${target.studentId}`
      : `parent_${target.accountId}`;
  }
  if (target.accountType === 'STUDENT_SELF_FUNDED_PROGRAMME') {
    return `prog_enr_${target.programmeEnrollmentId || target.accountId}`;
  }
  return `student_${target.accountId}`;
}

async function resolveLinkedStudentsForTarget(
  target: BulkLockTargetInput,
  cascades: boolean
): Promise<{ ids: string[]; names: string[]; email: string | null; programmeIds: string[]; programmeNames: string[] }> {
  const ids = new Set<string>();
  const names: string[] = [];
  let email: string | null = null;
  const programmeIds = new Set<string>();
  const programmeNames = new Set<string>();

  if (target.accountType === 'SCHOOL' || target.accountType === 'SCHOOL_ADMIN') {
    const schoolId = target.schoolId || target.accountId;
    if (schoolId) {
      const sSnap = await getDoc(doc(db, 'schools', schoolId)).catch(() => null);
      if (sSnap && sSnap.exists()) {
        email = asStr(sSnap.data()?.contactEmail || sSnap.data()?.email) || null;
      }
      if (cascades) {
        const [stSnap, indSnap] = await Promise.all([
          getDocs(query(collection(db, 'students'), where('schoolId', '==', schoolId), limit(300))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'individualStudents'), where('schoolId', '==', schoolId), limit(300))).catch(() => ({ docs: [] } as any)),
        ]);
        for (const d of [...stSnap.docs, ...indSnap.docs]) {
          const data = d.data() || {};
          if (!ids.has(d.id)) {
            ids.add(d.id);
            const nm = asStr(data.fullName || data.studentName || data.name);
            if (nm && names.length < 8) names.push(nm);
          }
        }
      }
    }
  } else if (target.accountType === 'PARENT') {
    const parentId = target.parentId || target.accountId;
    const pSnap = await getDoc(doc(db, 'users', parentId)).catch(() => null);
    if (pSnap && pSnap.exists()) {
      email = asStr(pSnap.data()?.email) || null;
    }
    if (cascades && parentId) {
      const [stSnap, indSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), where('parentId', '==', parentId), limit(100))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', parentId), limit(100))).catch(() => ({ docs: [] } as any)),
      ]);
      for (const d of [...stSnap.docs, ...indSnap.docs]) {
        const data = d.data() || {};
        if (!ids.has(d.id)) {
          ids.add(d.id);
          const nm = asStr(data.fullName || data.studentName || data.name);
          if (nm && names.length < 8) names.push(nm);
        }
      }
    }
  } else if (target.accountType === 'STUDENT_SELF_FUNDED_PROGRAMME' && target.programmeEnrollmentId) {
    const eSnap = await getDoc(doc(db, 'programme_enrollments', target.programmeEnrollmentId)).catch(() => null);
    if (eSnap && eSnap.exists()) {
      const ed = eSnap.data() || {};
      email = asStr(ed.studentEmail) || null;
      if (ed.studentDocId || ed.studentUid) ids.add(String(ed.studentDocId || ed.studentUid));
      if (ed.studentName) names.push(String(ed.studentName));
      if (ed.programId) programmeIds.add(String(ed.programId));
      if (ed.programTitle) programmeNames.add(String(ed.programTitle));
    }
  } else {
    const uid = target.studentId || target.accountId;
    if (uid) {
      ids.add(uid);
      const uSnap = await getDoc(doc(db, 'users', uid)).catch(() => null);
      if (uSnap && uSnap.exists()) {
        email = asStr(uSnap.data()?.email) || null;
      }
    }
  }

  return {
    ids: Array.from(ids),
    names,
    email,
    programmeIds: Array.from(programmeIds),
    programmeNames: Array.from(programmeNames),
  };
}

async function resolvePaymentRestrictionsOnClientSuccess(params: {
  targetAccountIds: string[];
  subscriptionIds: string[];
  programmeEnrollmentId?: string | null;
  paymentReference: string;
  resolvedByUid: string;
}): Promise<void> {
  const snap = await getDocs(query(collection(db, 'accountRestrictions'), limit(300))).catch(() => ({ docs: [] } as any));
  const nowIso = new Date().toISOString();
  const idSet = new Set(params.targetAccountIds.filter(Boolean));
  const subSet = new Set(params.subscriptionIds.filter(Boolean));

  for (const d of snap.docs) {
    const r = d.data() as AccountRestrictionRecord;
    if (r.status !== 'ACTIVE' && r.status !== 'SCHEDULED') continue;
    if (!isPaymentRestrictionRecord(r)) continue;
    const matches =
      (r.relatedSubscriptionId && subSet.has(r.relatedSubscriptionId)) ||
      (r.targetAccountId && idSet.has(r.targetAccountId)) ||
      (params.programmeEnrollmentId && r.programmeEnrollmentId === params.programmeEnrollmentId);
    if (!matches) continue;
    await setDoc(
      doc(db, 'accountRestrictions', d.id),
      {
        status: 'RESOLVED_BY_PAYMENT',
        liftedByUid: params.resolvedByUid,
        liftedByName: 'Payment Verified',
        liftedAt: nowIso,
        relatedPaymentReference: params.paymentReference,
        unlockReason: `Payment verified (${params.paymentReference})`,
      },
      { merge: true }
    ).catch(() => undefined);
  }
}

export async function handleBillingAdminFirestoreFallback<T>(
  action: string,
  body: Record<string, unknown>
): Promise<T | null> {
  const actor = await resolveCurrentAdminActor();

  // 1. LIST SUBSCRIPTIONS & GUARDRAILS
  if (action === 'list_subscriptions') {
    const now = new Date();
    const [
      canonicalSnap,
      schoolsSnap,
      usersSnap,
      studentsSnap,
      indivStudentsSnap,
      enrollSnap,
      remindersSnap,
      auditSnap,
      restrictionsSnap,
      restrictionAuditSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'billingSubscriptions'), limit(500))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'schools'), limit(300))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'users'), limit(500))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'students'), limit(500))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'individualStudents'), limit(500))).catch(() => ({ docs: [] } as any)),
      getDocs(
        query(
          collection(db, 'programme_enrollments'),
          where('billingResponsibility', '==', 'STUDENT_SELF_FUNDED'),
          limit(300)
        )
      ).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'subscriptionReminders'), limit(150))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'adminAuditLogs'), limit(150))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'accountRestrictions'), limit(300))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'restrictionAuditLogs'), limit(200))).catch(() => ({ docs: [] } as any)),
    ]);

    const userById = new Map<string, Record<string, any>>();
    for (const uDoc of usersSnap.docs || []) {
      userById.set(uDoc.id, uDoc.data() || {});
    }
    const schoolById = new Map<string, Record<string, any>>();
    for (const sDoc of schoolsSnap.docs || []) {
      schoolById.set(sDoc.id, sDoc.data() || {});
    }
    const studentById = new Map<string, Record<string, any>>();
    for (const sDoc of [...(studentsSnap.docs || []), ...(indivStudentsSnap.docs || [])]) {
      const prev = studentById.get(sDoc.id) || {};
      studentById.set(sDoc.id, { ...prev, ...(sDoc.data() || {}) });
    }

    const allRestrictions: AccountRestrictionRecord[] = (restrictionsSnap.docs || [])
      .map((d: any) => ({ restrictionId: d.id, ...(d.data() || {}) }) as AccountRestrictionRecord)
      .sort((a: AccountRestrictionRecord, b: AccountRestrictionRecord) =>
        String(b.appliedAt || '').localeCompare(String(a.appliedAt || ''))
      );

    const activeRestrictionsBySubOrAccount = (sub: BillingSubscriptionRecord): AccountRestrictionRecord[] =>
      allRestrictions.filter((r) => {
        if (!isRestrictionActiveAt(r, now)) return false;
        if (r.relatedSubscriptionId && r.relatedSubscriptionId === sub.id) return true;
        if (r.targetAccountId && r.targetAccountId === sub.accountId && r.targetAccountType === sub.accountType) {
          return true;
        }
        if (sub.programmeEnrollmentId && r.programmeEnrollmentId === sub.programmeEnrollmentId) return true;
        return false;
      });

    const byId = new Map<string, any>();

    const pushEntry = (sub: BillingSubscriptionRecord, source: 'canonical' | 'synthesized') => {
      const matchingActive = activeRestrictionsBySubOrAccount(sub);
      const evaluated = evaluateSubscriptionState({
        subscription: sub,
        activeRestrictions: matchingActive,
        now,
      });
      byId.set(sub.id, {
        ...sub,
        source,
        liveStatus: evaluated.status,
        isLocked: evaluated.isLocked,
        isManuallyLocked: evaluated.isManuallyLocked,
        manualLockReason: evaluated.manualLockReason,
        isManuallyUnlocked: evaluated.isManuallyUnlocked,
        restrictionType: evaluated.restrictionType,
        lockReasonCode: evaluated.lockReasonCode,
        lockReasonLabel: evaluated.lockReasonLabel,
        effectiveAtFormatted: evaluated.effectiveAtFormatted,
        expiresAtFormatted: evaluated.expiresAtFormatted,
        hasPaymentRestriction: evaluated.hasPaymentRestriction,
        hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
        activeRestrictions: matchingActive,
        inGracePeriod: evaluated.inGracePeriod,
        isDueSoon: evaluated.isDueSoon,
        isExempt: evaluated.isExempt,
        hasActiveOverride: evaluated.hasActiveOverride,
        overrideExpiresAt: evaluated.overrideExpiresAt,
        billingConfigIncomplete: evaluated.billingConfigIncomplete,
        liveAmountDue: evaluated.amountDue,
        dueDateFormatted: evaluated.dueDateFormatted,
        graceEndsAtFormatted: evaluated.graceEndsAtFormatted,
        daysUntilDue: evaluated.daysUntilDue,
        graceDaysRemaining: evaluated.graceDaysRemaining,
      });
    };

    for (const docSnap of canonicalSnap.docs) {
      const d = { id: docSnap.id, ...(docSnap.data() || {}) } as Record<string, any>;
      const hasAnyPayment =
        Number(d.amountPaid || 0) > 0 || Boolean(d.lastPaymentReference || d.lastSuccessfulPaymentAt);
      const hasAnyScheduleOrGuardrail = Boolean(
        d.currentPeriodEndAt ||
          d.nextDueAt ||
          d.override ||
          d.exemption ||
          d.isComplimentary ||
          d.manuallyLocked ||
          d.manuallyUnlocked
      );
      const isPhantomPayerSkeleton =
        !d.accountName &&
        !d.accountType &&
        d.billingSourceSetByAdmin === true &&
        !hasAnyPayment &&
        !hasAnyScheduleOrGuardrail;
      if (isPhantomPayerSkeleton) continue;

      const parentChildMatch = docSnap.id.match(/^parent_([^_]+)_child_(.+)$/);
      const parentOnlyMatch = !parentChildMatch ? docSnap.id.match(/^parent_(.+)$/) : null;
      const studentOnlyMatch = docSnap.id.match(/^student_(.+)$/);
      const schoolMatch = docSnap.id.match(/^school_(.+)$/);

      const inferredParentId = String(d.parentId || parentChildMatch?.[1] || parentOnlyMatch?.[1] || '').trim() || null;
      const inferredStudentId = String(d.studentId || parentChildMatch?.[2] || studentOnlyMatch?.[1] || '').trim() || null;
      const inferredSchoolId = String(d.schoolId || schoolMatch?.[1] || '').trim() || null;

      const inferredAccountType = String(
        d.accountType ||
          (parentChildMatch
            ? 'PARENT_CHILD'
            : parentOnlyMatch
              ? 'PARENT'
              : schoolMatch
                ? 'SCHOOL'
                : 'INDIVIDUAL_STUDENT')
      ).toUpperCase() as BillingSubscriptionRecord['accountType'];

      const parentUser = inferredParentId ? userById.get(inferredParentId) : undefined;
      const stuMeta = inferredStudentId ? studentById.get(inferredStudentId) || userById.get(inferredStudentId) : undefined;
      const schMeta = inferredSchoolId ? schoolById.get(inferredSchoolId) : undefined;

      const hydratedStudentName = String(
        d.studentName || stuMeta?.fullName || stuMeta?.studentName || stuMeta?.name || ''
      ).trim();
      const hydratedAccountName = String(
        d.accountName ||
          (inferredAccountType === 'PARENT_CHILD'
            ? hydratedStudentName || parentUser?.fullName || parentUser?.name || 'Student'
            : inferredAccountType === 'PARENT'
              ? parentUser?.fullName || parentUser?.name || 'Parent Account'
              : inferredAccountType === 'SCHOOL'
                ? schMeta?.schoolName || schMeta?.name || 'Partner School'
                : hydratedStudentName || stuMeta?.email || 'Student')
      ).trim();
      const hydratedEmail = String(
        d.recipientEmail || parentUser?.email || stuMeta?.email || schMeta?.contactEmail || schMeta?.email || ''
      ).trim();
      const hydratedPlanName = String(
        d.programmeName ||
          d.planName ||
          stuMeta?.programTitle ||
          stuMeta?.programName ||
          stuMeta?.plan ||
          (inferredAccountType === 'SCHOOL' ? schMeta?.plan || 'School Subscription' : 'Learning Programme')
      ).trim();

      const sub = normalizeSubscriptionFromClientSource({
        id: docSnap.id,
        accountType: inferredAccountType,
        accountId: String(
          d.accountId ||
            (inferredAccountType === 'PARENT'
              ? inferredParentId || docSnap.id
              : inferredStudentId || inferredSchoolId || docSnap.id)
        ),
        accountName: hydratedAccountName,
        recipientEmail: hydratedEmail,
        schoolId: inferredSchoolId,
        parentId: inferredParentId,
        studentId: inferredStudentId,
        studentName: hydratedStudentName || null,
        programmeEnrollmentId: d.programmeEnrollmentId || null,
        billingResponsibility:
          d.billingResponsibility ||
          (inferredAccountType === 'PARENT_CHILD' || inferredAccountType === 'PARENT'
            ? 'PARENT'
            : inferredAccountType === 'SCHOOL'
              ? 'SCHOOL'
              : 'STUDENT'),
        canonicalDoc: {
          ...d,
          planName: d.planName || hydratedPlanName,
          programmeName: d.programmeName || hydratedPlanName,
        },
      });
      pushEntry(sub, 'canonical');
    }

    for (const sDoc of schoolsSnap.docs) {
      const subId = `school_${sDoc.id}`;
      if (byId.has(subId)) continue;
      const s = sDoc.data() || {};
      const sub = normalizeSubscriptionFromClientSource({
        id: subId,
        accountType: 'SCHOOL',
        accountId: sDoc.id,
        accountName: String(s.schoolName || s.name || 'Partner School'),
        recipientEmail: String(s.contactEmail || s.email || ''),
        schoolId: sDoc.id,
        billingResponsibility: 'SCHOOL',
        legacyBilling: s.billing || null,
        fallbackPlanName: String(s.plan || 'School Institutional Partnership'),
      });
      pushEntry(sub, 'synthesized');
    }

    for (const uDoc of usersSnap.docs) {
      const u = uDoc.data() || {};
      const r = normaliseRole(u.role);
      if (r === 'school') {
        const adminSubId = `school_admin_${uDoc.id}`;
        if (!byId.has(adminSubId)) {
          const sub = normalizeSubscriptionFromClientSource({
            id: adminSubId,
            accountType: 'SCHOOL_ADMIN',
            accountId: uDoc.id,
            accountName: String(u.fullName || u.name || u.email || 'School Administrator'),
            recipientEmail: String(u.email || ''),
            schoolId: u.schoolId || null,
            billingResponsibility: 'SCHOOL',
            legacyBilling: null,
            fallbackPlanName: String(u.schoolName || 'School Administrator Account'),
          });
          pushEntry(sub, 'synthesized');
        }
        continue;
      }
      if (!['parent', 'student'].includes(r)) continue;
      if (r === 'student' && (u.schoolId || u.parentId)) continue;
      if (r === 'student' && !isApprovedIndependentScholarForBilling(u)) continue;
      const subId = r === 'parent' ? `parent_${uDoc.id}` : `student_${uDoc.id}`;
      if (byId.has(subId)) continue;
      const sub = normalizeSubscriptionFromClientSource({
        id: subId,
        accountType: r === 'parent' ? 'PARENT' : 'INDIVIDUAL_STUDENT',
        accountId: uDoc.id,
        accountName: String(u.fullName || u.name || u.email || 'Account'),
        recipientEmail: String(u.email || ''),
        parentId: r === 'parent' ? uDoc.id : null,
        studentId: r === 'student' ? String(u.studentDocId || uDoc.id) : null,
        studentName: r === 'student' ? String(u.fullName || u.name || '') : null,
        billingResponsibility: r === 'parent' ? 'PARENT' : 'STUDENT',
        legacyBilling: u.billing || null,
        fallbackPlanName: r === 'parent' ? 'Family Plan' : 'Student Plan',
      });
      pushEntry(sub, 'synthesized');
    }

    for (const eDoc of enrollSnap.docs) {
      const subId = `prog_enr_${eDoc.id}`;
      if (byId.has(subId)) continue;
      const e = eDoc.data() || {};
      if (['REJECTED', 'CANCELLED'].includes(String(e.enrollmentStatus || '').toUpperCase())) continue;
      const sub = normalizeSubscriptionFromClientSource({
        id: subId,
        accountType: 'STUDENT_SELF_FUNDED_PROGRAMME',
        accountId: String(e.studentUid || eDoc.id),
        accountName: String(e.studentName || 'Student'),
        recipientEmail: String(e.studentEmail || ''),
        studentId: String(e.studentDocId || e.studentUid || ''),
        studentName: String(e.studentName || ''),
        programmeEnrollmentId: eDoc.id,
        billingResponsibility: 'STUDENT_SELF_FUNDED',
        legacyBilling: {
          baseAmount: Number(e.approvedFee || 0),
          amountPaid: Number(e.amountPaid || 0),
          remainingBalance: Number(e.remainingBalance ?? e.approvedFee ?? 0),
          status: e.paymentStatus || e.enrollmentStatus,
          nextDueDate: e.nextDueDate || e.paidThrough,
          paidThrough: e.paidThrough,
          durationWeeks: Number(e.durationWeeks || 8),
          planName: String(e.programTitle || 'Programme'),
          allowDepositAccess: Boolean(e.allowDepositAccess),
          depositAmount: Number(e.depositAmount || 0),
        },
        fallbackPlanName: String(e.programTitle || 'Programme'),
      });
      pushEntry(sub, 'synthesized');
    }

    const subscriptions = Array.from(byId.values()).sort((a, b) => {
      const weight = (s: any) =>
        s.isLocked ? 0 : s.inGracePeriod ? 1 : s.isDueSoon ? 2 : s.liveStatus === 'PARTIALLY_PAID' ? 3 : 4;
      return weight(a) - weight(b);
    });

    const summary = {
      total: subscriptions.length,
      active: subscriptions.filter((s) => s.liveStatus === 'ACTIVE').length,
      dueSoon: subscriptions.filter((s) => s.isDueSoon).length,
      inGracePeriod: subscriptions.filter((s) => s.inGracePeriod).length,
      locked: subscriptions.filter((s) => s.isLocked).length,
      manuallyRestricted: subscriptions.filter((s) => s.isManuallyLocked).length,
      exempt: subscriptions.filter((s) => s.isExempt).length,
      partiallyPaid: subscriptions.filter((s) => s.liveStatus === 'PARTIALLY_PAID').length,
      totalOverdueBalance: Number(
        subscriptions
          .filter((s) => s.isLocked || s.inGracePeriod || s.liveStatus === 'PARTIALLY_PAID')
          .reduce((sum, s) => sum + Number(s.liveAmountDue || 0), 0)
          .toFixed(2)
      ),
    };

    const reminders = remindersSnap.docs
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((a: any, b: any) => String(b.lastAttemptAt || b.sentAt || '').localeCompare(String(a.lastAttemptAt || a.sentAt || '')))
      .slice(0, 60);

    const auditLogs = auditSnap.docs
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 80);

    const restrictionAuditLogs = (restrictionAuditSnap.docs || [])
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 100);

    return {
      summary,
      subscriptions,
      reminders,
      auditLogs,
      restrictions: allRestrictions.slice(0, 200),
      restrictionAuditLogs,
      isSuperAdmin: actor.isSuperAdmin,
    } as unknown as T;
  }

  // 2. RECORD MANUAL / OFFLINE PAYMENT
  if (action === 'record_manual_payment' || action === 'record_offline_payment') {
    const rawTarget = asStr(body.targetType || 'SCHOOL').toUpperCase();
    const targetType: ManualPaymentTargetType =
      rawTarget === 'STUDENT'
        ? 'INDIVIDUAL_STUDENT'
        : (['SCHOOL', 'PARENT', 'INDIVIDUAL_STUDENT', 'PROGRAMME_ENROLLMENT'].includes(rawTarget)
            ? rawTarget
            : 'SCHOOL') as ManualPaymentTargetType;
    const targetId = asStr(
      body.targetId || body.schoolId || body.parentId || body.studentId || body.programmeEnrollmentId
    );
    const payAmount = Number(String(body.amount ?? 0).replace(/[^0-9.]/g, ''));
    const rawRef = asStr(body.reference);
    const reference = rawRef || `MAN-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const paymentMethod = asStr(body.paymentMethod || 'bank_transfer');
    const paymentDateIso = body.paymentDate ? new Date(String(body.paymentDate)).toISOString() : new Date().toISOString();
    const notes = asStr(body.notes);
    const proofUrl = body.proofUrl ? asStr(body.proofUrl) : null;
    const childId = asStr(body.childId || body.studentId);

    if (!targetId) throw new Error('Target account ID is required.');
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw new Error('Enter a valid manual payment amount greater than 0.');
    }
    if (proofUrl && !/^https?:\/\//i.test(proofUrl)) {
      throw new Error('Optional payment proof URL must start with http:// or https://.');
    }

    const paymentRef = doc(db, 'payments', reference);
    const existingPay = await getDoc(paymentRef);
    if (existingPay.exists()) {
      throw new Error('A transaction with this reference already exists. Existing transactions cannot be overwritten.');
    }

    const nowIso = new Date().toISOString();
    let resultSummary: Record<string, any> = {};
    let notifyUid = '';
    let notifyBody = '';

    if (targetType === 'SCHOOL') {
      const schoolRef = doc(db, 'schools', targetId);
      const subId = `school_${targetId}`;
      const subRef = doc(db, 'billingSubscriptions', subId);
      const [schoolSnap, subSnap] = await Promise.all([getDoc(schoolRef), getDoc(subRef)]);
      if (!schoolSnap.exists()) throw new Error('Partner school record was not found.');
      const sData = schoolSnap.data() || {};
      const existingBilling = sData.billing || {};
      const existingSub = subSnap.exists() ? subSnap.data() : null;
      const contractAmount = Number(body.contractAmount || existingSub?.amount || existingBilling.baseAmount || payAmount);
      const wasPartial = isPartialStatus(existingSub?.status) || isPartialStatus(existingBilling.status);
      const priorPaid = wasPartial ? Number(existingSub?.amountPaid ?? existingBilling.amountPaid ?? 0) : 0;
      const durationWeeks = resolvePlanDurationWeeks({
        durationWeeks: body.durationWeeks || existingSub?.durationWeeks || existingBilling.durationWeeks,
        cycle: body.cycle || existingSub?.billingCycle || existingBilling.cycle || 'termly',
        fallbackWeeks: 12,
      });
      const schoolName = String(sData.schoolName || sData.name || body.schoolName || 'Partner School');
      const schoolEmail = String(sData.contactEmail || sData.email || body.payerEmail || body.email || '');

      const computed = computeManualPaymentRecordAndTransition({
        targetType: 'SCHOOL',
        targetId,
        accountName: schoolName,
        recipientEmail: schoolEmail,
        schoolId: targetId,
        subscriptionId: subId,
        billingResponsibility: 'SCHOOL',
        accountType: 'SCHOOL',
        planId: String(existingSub?.planId || existingBilling.planId || 'school_subscription'),
        planName: String(body.planName || existingSub?.planName || existingBilling.planName || 'School Institutional Subscription'),
        amount: payAmount,
        contractAmount,
        priorAmountPaid: priorPaid,
        paymentMethod,
        paymentDate: paymentDateIso,
        reference,
        notes,
        proofUrl,
        cycle: String(body.cycle || existingBilling.cycle || (durationWeeks >= 12 ? 'termly' : 'monthly')),
        durationWeeks,
        existingPeriodEndAt: existingSub?.currentPeriodEndAt || existingSub?.nextDueAt || existingBilling.nextDueDate || existingBilling.paidThrough,
        existingGraceEndsAt: existingSub?.graceEndsAt || null,
        verifiedByUid: actor.uid,
        verifiedByName: actor.name,
        verifiedByEmail: actor.email,
      });

      await setDoc(paymentRef, { ...computed.paymentRecord, createdAt: serverTimestamp() });
      await setDoc(
        subRef,
        buildCanonicalSubPayload({
          id: subId,
          accountType: 'SCHOOL',
          accountId: targetId,
          accountName: schoolName,
          recipientEmail: schoolEmail || null,
          schoolId: targetId,
          billingResponsibility: 'SCHOOL',
          status: computed.subscriptionPatch.status,
          planId: String(existingSub?.planId || existingBilling.planId || 'school_subscription'),
          planName: String(body.planName || existingSub?.planName || existingBilling.planName || 'School Institutional Subscription'),
          amount: computed.subscriptionPatch.amount,
          amountPaid: computed.subscriptionPatch.amountPaid,
          remainingBalance: computed.subscriptionPatch.remainingBalance,
          currency: 'NGN',
          billingCycle: durationWeeks >= 12 ? 'termly' : 'monthly',
          durationWeeks,
          currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
          currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueAt: computed.subscriptionPatch.nextDueAt,
          graceEndsAt: computed.subscriptionPatch.graceEndsAt,
          lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
          lastPaymentReference: reference,
        }),
        { merge: true }
      );
      await setDoc(
        schoolRef,
        {
          billing: {
            ...existingBilling,
            baseAmount: computed.subscriptionPatch.amount,
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            status: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
            cycle: durationWeeks >= 12 ? 'termly' : 'monthly',
            durationWeeks,
            lastPaidAt: paymentDateIso,
            lastPaymentReference: reference,
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            updatedAt: nowIso,
            updatedBy: actor.uid,
          },
          paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      notifyUid = String(sData.adminUid || sData.userId || targetId);
      notifyBody = `A manual payment of ₦${payAmount.toLocaleString()} (ref: ${reference}) for ${schoolName} has been verified.${computed.isPartial ? ` Remaining balance: ₦${computed.remainingBalance.toLocaleString()}.` : ` Paid through ${formatLagosDate(computed.subscriptionPatch.nextDueAt) || 'next cycle'}.`}`;
      resultSummary = {
        reference,
        subscriptionId: subId,
        status: computed.subscriptionPatch.status,
        accessUnlocked: computed.accessUnlocked,
        remainingBalance: computed.remainingBalance,
        nextDueAt: computed.subscriptionPatch.nextDueAt,
      };
    } else if (targetType === 'PROGRAMME_ENROLLMENT') {
      const enrollRef = doc(db, 'programme_enrollments', targetId);
      const subId = `prog_enr_${targetId}`;
      const subRef = doc(db, 'billingSubscriptions', subId);
      const [enrollSnap, subSnap] = await Promise.all([getDoc(enrollRef), getDoc(subRef)]);
      if (!enrollSnap.exists()) throw new Error('Programme enrolment record was not found.');
      const eData = enrollSnap.data() || {};
      const existingSub = subSnap.exists() ? subSnap.data() : null;
      const studentUid = String(eData.studentUid || '');
      const studentDocId = String(eData.studentDocId || studentUid);
      const studentName = String(eData.studentName || 'Student');
      const programId = String(eData.programId || '');
      const programTitle = String(eData.programTitle || 'Programme');
      const contractAmount = Number(body.contractAmount || eData.approvedFee || existingSub?.amount || payAmount);
      const priorPaid = Number(eData.amountPaid || existingSub?.amountPaid || 0);
      const durationWeeks = resolvePlanDurationWeeks({
        durationWeeks: body.durationWeeks || eData.durationWeeks || existingSub?.durationWeeks,
        cycle: eData.billingCycle,
        fallbackWeeks: 8,
      });

      const indRef = studentDocId ? doc(db, 'individualStudents', studentDocId) : null;
      const stdRef = studentDocId ? doc(db, 'students', studentDocId) : null;
      const [indSnap, stdSnap] = await Promise.all([
        indRef ? getDoc(indRef).catch(() => null) : Promise.resolve(null),
        stdRef ? getDoc(stdRef).catch(() => null) : Promise.resolve(null),
      ]);
      const indData = indSnap?.exists() ? indSnap.data() || {} : null;
      const stdData = stdSnap?.exists() ? stdSnap.data() || {} : null;
      const resolvedParentId =
        String(eData.parentId || indData?.parentId || stdData?.parentId || '').trim() || null;
      const resolvedBillingResponsibility =
        resolvedParentId || String(eData.billingResponsibility || '').toUpperCase() === 'PARENT'
          ? 'PARENT'
          : 'STUDENT_SELF_FUNDED';

      const computed = computeManualPaymentRecordAndTransition({
        targetType: 'PROGRAMME_ENROLLMENT',
        targetId: studentUid || targetId,
        accountName: studentName,
        recipientEmail: String(eData.studentEmail || body.email || ''),
        parentId: resolvedParentId,
        studentId: studentDocId,
        studentName,
        programmeEnrollmentId: targetId,
        programmeId: programId || null,
        programmeName: programTitle,
        subscriptionId: subId,
        billingResponsibility: resolvedBillingResponsibility,
        accountType: 'STUDENT_SELF_FUNDED_PROGRAMME',
        planId: `prog_enr_${programId || targetId}`,
        planName: programTitle,
        amount: payAmount,
        contractAmount,
        priorAmountPaid: priorPaid,
        allowDepositAccess: Boolean(eData.allowDepositAccess),
        depositAmount: Number(eData.depositAmount || 0),
        paymentMethod,
        paymentDate: paymentDateIso,
        reference,
        notes,
        proofUrl,
        cycle: eData.billingCycle || (durationWeeks >= 12 ? 'termly' : 'monthly'),
        durationWeeks,
        existingPeriodEndAt: existingSub?.currentPeriodEndAt || eData.paidThrough || eData.nextDueDate,
        existingGraceEndsAt: existingSub?.graceEndsAt || null,
        verifiedByUid: actor.uid,
        verifiedByName: actor.name,
        verifiedByEmail: actor.email,
      });

      await setDoc(paymentRef, { ...computed.paymentRecord, createdAt: serverTimestamp() });
      await setDoc(
        enrollRef,
        {
          ...(resolvedParentId ? { parentId: resolvedParentId } : {}),
          amountPaid: computed.cumulativePaid,
          remainingBalance: computed.remainingBalance,
          paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
          enrollmentStatus: computed.accessUnlocked ? 'ACTIVE' : 'APPROVED_AWAITING_PAYMENT',
          paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueDate: computed.subscriptionPatch.nextDueAt,
          lastPaymentReference: reference,
          lastPaidAt: paymentDateIso,
          paymentHistory: arrayUnion({
            reference,
            amount: payAmount,
            paymentSource: 'MANUAL_ADMIN',
            verificationStatus: 'ADMIN_VERIFIED',
            verifiedBy: actor.uid,
            paidAt: paymentDateIso,
            channel: paymentMethod,
            status: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
          }),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await setDoc(
        subRef,
        buildCanonicalSubPayload({
          id: subId,
          accountType: 'STUDENT_SELF_FUNDED_PROGRAMME',
          accountId: studentUid || studentDocId || targetId,
          accountName: studentName,
          recipientEmail: String(eData.studentEmail || '') || null,
          parentId: resolvedParentId,
          studentId: studentDocId,
          studentName,
          programmeEnrollmentId: targetId,
          billingResponsibility: resolvedBillingResponsibility,
          status: computed.subscriptionPatch.status,
          planId: `prog_enr_${programId || targetId}`,
          planName: programTitle,
          programmeId: programId || null,
          programmeName: programTitle,
          amount: computed.subscriptionPatch.amount,
          amountPaid: computed.subscriptionPatch.amountPaid,
          remainingBalance: computed.subscriptionPatch.remainingBalance,
          allowDepositAccess: Boolean(eData.allowDepositAccess),
          depositAmount: Number(eData.depositAmount || 0),
          currency: 'NGN',
          billingCycle: String(eData.billingCycle || (durationWeeks >= 12 ? 'termly' : 'monthly')),
          durationWeeks,
          currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
          currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueAt: computed.subscriptionPatch.nextDueAt,
          graceEndsAt: computed.subscriptionPatch.graceEndsAt,
          lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
          lastPaymentReference: reference,
        }),
        { merge: true }
      );

      if (computed.accessUnlocked && programId) {
        const activationFields: Record<string, any> = {
          selectedProgramIds: arrayUnion(programId),
          assignedProgramIds: arrayUnion(programId),
          selfFundedProgramIds: arrayUnion(programId),
          enrolledPrograms: arrayUnion(programTitle),
          updatedAt: serverTimestamp(),
        };
        const paidSyncFields = {
          paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
          status: 'ACTIVE',
          portalAccessEnabled: true,
          portalAccessStatus: 'active',
          durationWeeks,
          paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueDate: computed.subscriptionPatch.nextDueAt,
          lastPaidAt: paymentDateIso,
          lastPaymentReference: reference,
        };
        if (studentUid) {
          await setDoc(doc(db, 'users', studentUid), activationFields, { merge: true }).catch(() => undefined);
        }
        if (indSnap?.exists()) {
          await setDoc(
            doc(db, 'individualStudents', studentDocId),
            {
              ...activationFields,
              ...paidSyncFields,
              ...(indData?.programId ? {} : { programId, programTitle }),
            },
            { merge: true }
          ).catch(() => undefined);
        }
        if (stdSnap?.exists()) {
          await setDoc(
            doc(db, 'students', studentDocId),
            {
              ...activationFields,
              ...paidSyncFields,
              ...(stdData?.programId ? {} : { programId, programTitle }),
            },
            { merge: true }
          ).catch(() => undefined);
        }
      }

      notifyUid = studentUid;
      notifyBody = `Your manual payment of ₦${payAmount.toLocaleString()} for ${programTitle} (ref: ${reference}) has been verified.`;
      resultSummary = {
        reference,
        subscriptionId: subId,
        status: computed.subscriptionPatch.status,
        accessUnlocked: computed.accessUnlocked,
        remainingBalance: computed.remainingBalance,
        nextDueAt: computed.subscriptionPatch.nextDueAt,
      };
    } else if (targetType === 'PARENT') {
      const reqEnrId = asStr(body.programmeEnrollmentId);
      const parentRef = doc(db, 'users', targetId);
      const effectiveSubId = reqEnrId
        ? `prog_enr_${reqEnrId}`
        : childId
          ? `parent_${targetId}_child_${childId}`
          : `parent_${targetId}`;
      const subRef = doc(db, 'billingSubscriptions', effectiveSubId);
      const enrRef = reqEnrId ? doc(db, 'programme_enrollments', reqEnrId) : null;
      const [parentSnap, subSnap, indSnap, stdSnap, enrSnap] = await Promise.all([
        getDoc(parentRef).catch(() => null),
        getDoc(subRef).catch(() => null),
        childId ? getDoc(doc(db, 'individualStudents', childId)).catch(() => null) : Promise.resolve(null),
        childId ? getDoc(doc(db, 'students', childId)).catch(() => null) : Promise.resolve(null),
        enrRef ? getDoc(enrRef).catch(() => null) : Promise.resolve(null),
      ]);
      const parentData = parentSnap?.exists() ? parentSnap.data() : {};
      const existingSub = subSnap?.exists() ? subSnap.data() : null;
      const childData = indSnap?.exists() ? indSnap.data() : stdSnap?.exists() ? stdSnap.data() : null;
      const reqEnrData = enrSnap?.exists() ? enrSnap.data() : null;
      const reqProgId = asStr(body.programId || body.programmeId || reqEnrData?.programId || childData?.programId || childData?.assignedProgramId);

      if (childId && childData) {
        if (!doesStudentDocBelongToParentStrict(childData, targetId)) {
          throw new Error('This student is not linked to the selected parent account.');
        }
        const matchedEmbedded = Array.isArray(childData.enrolledPrograms)
          ? childData.enrolledPrograms.find(
              (ep: any) =>
                ep &&
                typeof ep === 'object' &&
                ((reqProgId && String(ep.programId || ep.id || '').trim() === reqProgId) ||
                  (body.planName &&
                    String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() ===
                      String(body.planName || '').trim().toLowerCase()))
            )
          : null;
        const singleSource = classifyProgrammeBillingSource(
          reqEnrData || matchedEmbedded || (reqProgId ? { programId: reqProgId, programName: body.planName } : null),
          childData
        );
        if (singleSource === 'SCHOOL_FUNDED') {
          throw new Error('School-sponsored programmes must be billed under School Billing.');
        }
      }

      const childName = String(body.childName || childData?.fullName || childData?.name || existingSub?.studentName || '').trim();
      const parentName = String(parentData.fullName || parentData.name || body.accountName || 'Parent');
      const parentEmail = String(parentData.email || body.email || '');
      const planName = String(
        body.planName ||
          reqEnrData?.programTitle ||
          reqEnrData?.programName ||
          childData?.programName ||
          childData?.programTitle ||
          childData?.plan ||
          existingSub?.planName ||
          'Family Programme Tuition'
      );
      const resolvedProgId =
        reqProgId && reqProgId !== 'core_program' && reqProgId !== 'school_core'
          ? reqProgId
          : String(childData?.programId || childData?.assignedProgramId || '').trim();
      const contractAmount = Number(
        body.contractAmount ||
          reqEnrData?.agreedFee ||
          reqEnrData?.tuitionFee ||
          existingSub?.amount ||
          childData?.tuitionFee ||
          childData?.fee ||
          parentData.billing?.baseAmount ||
          payAmount
      );
      const wasPartial =
        isPartialStatus(existingSub?.status) ||
        isPartialStatus(reqEnrData?.paymentStatus || childData?.paymentStatus || parentData.billing?.status);
      const priorPaid = wasPartial
        ? Number(existingSub?.amountPaid ?? reqEnrData?.amountPaid ?? childData?.amountPaid ?? parentData.billing?.amountPaid ?? 0)
        : 0;
      const durationWeeks = resolvePlanDurationWeeks({
        durationWeeks: body.durationWeeks || reqEnrData?.durationWeeks || existingSub?.durationWeeks || childData?.durationWeeks || parentData.billing?.durationWeeks,
        cycle: body.cycle || reqEnrData?.billingCycle || existingSub?.billingCycle || parentData.billing?.cycle || 'monthly',
        fallbackWeeks: 4,
      });

      const computed = computeManualPaymentRecordAndTransition({
        targetType: 'PARENT',
        targetId,
        accountName: childName || parentName,
        recipientEmail: parentEmail,
        parentId: targetId,
        studentId: childId || null,
        studentName: childName || null,
        programmeEnrollmentId: reqEnrId || null,
        programmeId: resolvedProgId || null,
        programmeName: planName,
        planName,
        subscriptionId: effectiveSubId,
        billingResponsibility: 'PARENT',
        accountType: childId ? 'PARENT_CHILD' : 'PARENT',
        amount: payAmount,
        contractAmount,
        priorAmountPaid: priorPaid,
        paymentMethod,
        paymentDate: paymentDateIso,
        reference,
        notes,
        proofUrl,
        cycle: String(body.cycle || (durationWeeks >= 12 ? 'termly' : 'monthly')),
        durationWeeks,
        existingPeriodEndAt:
          reqEnrData?.paidThrough ||
          reqEnrData?.nextDueDate ||
          existingSub?.currentPeriodEndAt ||
          existingSub?.nextDueAt ||
          childData?.nextDueDate ||
          childData?.paidThrough ||
          parentData.billing?.nextDueDate,
        existingGraceEndsAt: existingSub?.graceEndsAt || null,
        verifiedByUid: actor.uid,
        verifiedByName: actor.name,
        verifiedByEmail: actor.email,
      });

      await setDoc(paymentRef, {
        ...computed.paymentRecord,
        schoolId: null,
        ...(childId
          ? {
              studentIds: [childId],
              selectedItems: [
                {
                  childId,
                  childName: childName || 'Student',
                  programId: resolvedProgId || 'core_program',
                  programName: planName,
                  programmeEnrollmentId: reqEnrId || null,
                  amount: payAmount,
                  paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                  nextDueDate: computed.subscriptionPatch.nextDueAt,
                },
              ],
            }
          : {}),
        createdAt: serverTimestamp(),
      });
      await setDoc(
        subRef,
        buildCanonicalSubPayload({
          id: effectiveSubId,
          accountType: childId ? 'PARENT_CHILD' : 'PARENT',
          accountId: childId || targetId,
          accountName: childName || parentName,
          recipientEmail: parentEmail || null,
          parentId: targetId,
          studentId: childId || null,
          studentName: childName || null,
          programmeEnrollmentId: reqEnrId || null,
          programmeId: resolvedProgId || null,
          planId: resolvedProgId || null,
          billingResponsibility: 'PARENT',
          status: computed.subscriptionPatch.status,
          planName,
          programmeName: planName,
          amount: computed.subscriptionPatch.amount,
          amountPaid: computed.subscriptionPatch.amountPaid,
          remainingBalance: computed.subscriptionPatch.remainingBalance,
          currency: 'NGN',
          billingCycle: durationWeeks >= 12 ? 'termly' : 'monthly',
          durationWeeks,
          currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
          currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueAt: computed.subscriptionPatch.nextDueAt,
          graceEndsAt: computed.subscriptionPatch.graceEndsAt,
          lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
          lastPaymentReference: reference,
        }),
        { merge: true }
      );

      if (enrRef && enrSnap?.exists()) {
        await setDoc(
          enrRef,
          {
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
            enrollmentStatus: computed.accessUnlocked ? 'ACTIVE' : 'PARTIALLY_PAID',
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            lastPaymentReference: reference,
            lastPaidAt: paymentDateIso,
            paymentHistory: arrayUnion({
              reference,
              amount: payAmount,
              paymentMethod,
              paymentSource: 'MANUAL_ADMIN',
              recordedByUid: actor.uid,
              paidAt: paymentDateIso,
            }),
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      if (childId && childData) {
        const isSchoolChild = isSchoolStudentRecord(childData);
        const isCoreSchoolFunded = isSchoolChild && classifyProgrammeBillingSource(null, childData) === 'SCHOOL_FUNDED';
        const updatedEmbedded = Array.isArray(childData.enrolledPrograms)
          ? childData.enrolledPrograms.map((ep: any) => {
              if (!ep || typeof ep !== 'object') return ep;
              const matchId = resolvedProgId && String(ep.programId || ep.id || '').trim() === resolvedProgId;
              const matchName =
                planName &&
                String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() === planName.toLowerCase();
              if (!matchId && !matchName && childData.enrolledPrograms.length > 1) return ep;
              if (classifyProgrammeBillingSource(ep, childData) !== 'PARENT_FUNDED') return ep;
              return {
                ...ep,
                amountPaid: computed.subscriptionPatch.amountPaid,
                remainingBalance: computed.subscriptionPatch.remainingBalance,
                paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
                paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                nextDueDate: computed.subscriptionPatch.nextDueAt,
              };
            })
          : undefined;

        if (!isCoreSchoolFunded) {
          const childPatch: Record<string, any> = {
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
            status: computed.accessUnlocked ? 'ACTIVE' : 'PARTIALLY_PAID',
            durationWeeks,
            lastPaidAt: paymentDateIso,
            lastPaymentReference: reference,
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            updatedAt: serverTimestamp(),
          };
          if (isSchoolChild) {
            childPatch.parentFunded = true;
          }
          if (updatedEmbedded) childPatch.enrolledPrograms = updatedEmbedded;
          if (computed.accessUnlocked) {
            childPatch.portalAccessEnabled = true;
            childPatch.portalAccessStatus = 'active';
            if (resolvedProgId) {
              if (!childData.programId) {
                childPatch.programId = resolvedProgId;
                childPatch.programTitle = planName;
              }
              childPatch.selectedProgramIds = arrayUnion(resolvedProgId);
              childPatch.assignedProgramIds = arrayUnion(resolvedProgId);
            }
          }
          if (indSnap?.exists()) await setDoc(doc(db, 'individualStudents', childId), childPatch, { merge: true });
          if (stdSnap?.exists()) await setDoc(doc(db, 'students', childId), childPatch, { merge: true });
        } else {
          const safeSchoolChildNote: Record<string, any> = {
            lastParentManualPaymentAt: paymentDateIso,
            lastParentManualPaymentReference: reference,
            updatedAt: serverTimestamp(),
          };
          if (updatedEmbedded) safeSchoolChildNote.enrolledPrograms = updatedEmbedded;
          if (computed.accessUnlocked && resolvedProgId) {
            safeSchoolChildNote.selectedProgramIds = arrayUnion(resolvedProgId);
            safeSchoolChildNote.assignedProgramIds = arrayUnion(resolvedProgId);
          }
          if (indSnap?.exists()) await setDoc(doc(db, 'individualStudents', childId), safeSchoolChildNote, { merge: true });
          if (stdSnap?.exists()) await setDoc(doc(db, 'students', childId), safeSchoolChildNote, { merge: true });
        }

        if (computed.accessUnlocked && childData?.firebaseUid) {
          const childUserPatch: Record<string, any> = {
            portalAccessEnabled: true,
            portalAccessStatus: 'active',
            status: 'ACTIVE',
            accountStatus: 'ACTIVE',
            updatedAt: nowIso,
          };
          if (resolvedProgId) {
            childUserPatch.selectedProgramIds = arrayUnion(resolvedProgId);
            childUserPatch.assignedProgramIds = arrayUnion(resolvedProgId);
          }
          await setDoc(doc(db, 'users', String(childData.firebaseUid)), childUserPatch, { merge: true }).catch(() => undefined);
        }
      } else {
        await setDoc(
          parentRef,
          {
            billing: {
              ...(parentData.billing || {}),
              baseAmount: computed.subscriptionPatch.amount,
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              status: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
              durationWeeks,
              lastPaidAt: paymentDateIso,
              lastPaymentReference: reference,
              paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueDate: computed.subscriptionPatch.nextDueAt,
              updatedAt: nowIso,
            },
          },
          { merge: true }
        );
      }

      notifyUid = targetId;
      notifyBody = `Manual payment of ₦${payAmount.toLocaleString()} for ${childName || 'your family account'} (ref: ${reference}) has been verified.`;
      resultSummary = {
        reference,
        subscriptionId: effectiveSubId,
        programmeEnrollmentId: reqEnrId || null,
        childFirebaseUid: childData?.firebaseUid ? String(childData.firebaseUid) : null,
        status: computed.subscriptionPatch.status,
        accessUnlocked: computed.accessUnlocked,
        remainingBalance: computed.remainingBalance,
        nextDueAt: computed.subscriptionPatch.nextDueAt,
      };
    } else {
      // INDIVIDUAL_STUDENT
      const userRef = doc(db, 'users', targetId);
      const studentDocKey = childId || targetId;
      const indRef = doc(db, 'individualStudents', studentDocKey);
      const stdRef = doc(db, 'students', studentDocKey);
      const subId = `student_${targetId}`;
      const subRef = doc(db, 'billingSubscriptions', subId);

      const [uSnap, indSnap, stdSnap, subSnap] = await Promise.all([
        getDoc(userRef).catch(() => null),
        getDoc(indRef).catch(() => null),
        getDoc(stdRef).catch(() => null),
        getDoc(subRef).catch(() => null),
      ]);
      const uData = uSnap?.exists() ? uSnap.data() : {};
      const sData = indSnap?.exists() ? indSnap.data() : stdSnap?.exists() ? stdSnap.data() : {};
      const existingSub = subSnap?.exists() ? subSnap.data() : null;

      const studentName = String(body.studentName || uData.fullName || uData.name || sData.fullName || sData.name || body.accountName || 'Student');
      const studentEmail = String(body.email || uData.email || sData.email || '');
      const planName = String(body.planName || sData.programName || sData.programTitle || sData.plan || existingSub?.planName || 'Individual Student Subscription');
      const resolvedProgId = asStr(body.programId || body.programmeId || sData.programId || sData.assignedProgramId || uData.approvedProgramId || existingSub?.programmeId);
      const contractAmount = Number(
        body.contractAmount || existingSub?.amount || uData.billing?.baseAmount || sData.tuitionFee || sData.fee || payAmount
      );
      const wasPartial = isPartialStatus(existingSub?.status) || isPartialStatus(uData.billing?.status || sData.paymentStatus);
      const priorPaid = wasPartial ? Number(existingSub?.amountPaid ?? uData.billing?.amountPaid ?? sData.amountPaid ?? 0) : 0;
      const durationWeeks = resolvePlanDurationWeeks({
        durationWeeks: body.durationWeeks || existingSub?.durationWeeks || uData.billing?.durationWeeks || sData.durationWeeks,
        cycle: body.cycle || existingSub?.billingCycle || uData.billing?.cycle || 'monthly',
        fallbackWeeks: 4,
      });

      const computed = computeManualPaymentRecordAndTransition({
        targetType: 'INDIVIDUAL_STUDENT',
        targetId,
        accountName: studentName,
        recipientEmail: studentEmail,
        studentId: studentDocKey,
        studentName,
        programmeId: resolvedProgId || null,
        planName,
        programmeName: planName,
        subscriptionId: subId,
        billingResponsibility: 'STUDENT',
        accountType: 'INDIVIDUAL_STUDENT',
        amount: payAmount,
        contractAmount,
        priorAmountPaid: priorPaid,
        paymentMethod,
        paymentDate: paymentDateIso,
        reference,
        notes,
        proofUrl,
        cycle: String(body.cycle || (durationWeeks >= 12 ? 'termly' : 'monthly')),
        durationWeeks,
        existingPeriodEndAt: existingSub?.currentPeriodEndAt || existingSub?.nextDueAt || uData.billing?.nextDueDate || sData.nextDueDate || sData.paidThrough,
        existingGraceEndsAt: existingSub?.graceEndsAt || null,
        verifiedByUid: actor.uid,
        verifiedByName: actor.name,
        verifiedByEmail: actor.email,
      });

      await setDoc(paymentRef, { ...computed.paymentRecord, createdAt: serverTimestamp() });
      await setDoc(
        subRef,
        buildCanonicalSubPayload({
          id: subId,
          accountType: 'INDIVIDUAL_STUDENT',
          accountId: targetId,
          accountName: studentName,
          recipientEmail: studentEmail || null,
          studentId: studentDocKey,
          studentName,
          programmeId: resolvedProgId || null,
          planId: resolvedProgId || null,
          billingResponsibility: 'STUDENT',
          status: computed.subscriptionPatch.status,
          planName,
          programmeName: planName,
          amount: computed.subscriptionPatch.amount,
          amountPaid: computed.subscriptionPatch.amountPaid,
          remainingBalance: computed.subscriptionPatch.remainingBalance,
          currency: 'NGN',
          billingCycle: durationWeeks >= 12 ? 'termly' : 'monthly',
          durationWeeks,
          currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
          currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueAt: computed.subscriptionPatch.nextDueAt,
          graceEndsAt: computed.subscriptionPatch.graceEndsAt,
          lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
          lastPaymentReference: reference,
        }),
        { merge: true }
      );

      if (uSnap?.exists()) {
        const uPatch: Record<string, any> = {
          billing: {
            ...(uData.billing || {}),
            baseAmount: computed.subscriptionPatch.amount,
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            status: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
            durationWeeks,
            lastPaidAt: paymentDateIso,
            lastPaymentReference: reference,
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            updatedAt: nowIso,
          },
          updatedAt: serverTimestamp(),
        };
        if (computed.accessUnlocked) {
          uPatch.portalAccessEnabled = true;
          uPatch.portalAccessStatus = 'active';
          uPatch.status = 'ACTIVE';
          uPatch.accountStatus = 'ACTIVE';
          if (resolvedProgId) {
            uPatch.selectedProgramIds = arrayUnion(resolvedProgId);
            uPatch.assignedProgramIds = arrayUnion(resolvedProgId);
          }
        }
        await setDoc(userRef, uPatch, { merge: true });
      }

      const studentDocPatch: Record<string, any> = {
        amountPaid: computed.subscriptionPatch.amountPaid,
        remainingBalance: computed.subscriptionPatch.remainingBalance,
        paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
        status: computed.accessUnlocked ? 'ACTIVE' : 'PARTIALLY_PAID',
        durationWeeks,
        lastPaidAt: paymentDateIso,
        lastPaymentReference: reference,
        paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
        nextDueDate: computed.subscriptionPatch.nextDueAt,
        updatedAt: serverTimestamp(),
      };
      if (computed.accessUnlocked) {
        studentDocPatch.portalAccessEnabled = true;
        studentDocPatch.portalAccessStatus = 'active';
        if (resolvedProgId) {
          studentDocPatch.selectedProgramIds = arrayUnion(resolvedProgId);
          studentDocPatch.assignedProgramIds = arrayUnion(resolvedProgId);
        }
      }
      if (indSnap?.exists()) await setDoc(indRef, studentDocPatch, { merge: true });
      if (stdSnap?.exists()) await setDoc(stdRef, studentDocPatch, { merge: true });

      notifyUid = targetId;
      notifyBody = `Your manual payment of ₦${payAmount.toLocaleString()} for ${planName} (ref: ${reference}) has been verified.`;
      resultSummary = {
        reference,
        subscriptionId: subId,
        status: computed.subscriptionPatch.status,
        accessUnlocked: computed.accessUnlocked,
        remainingBalance: computed.remainingBalance,
        nextDueAt: computed.subscriptionPatch.nextDueAt,
      };
    }

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'RECORD_MANUAL_PAYMENT',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType,
      targetId,
      reference,
      amount: payAmount,
      paymentMethod,
      notes,
      proofUrl,
      resultSummary,
      createdAt: nowIso,
    }).catch(() => undefined);

    if (resultSummary?.accessUnlocked) {
      const targetUnlockList = [
        targetType === 'PARENT' && childId ? '' : targetId,
        childId,
        resultSummary?.childFirebaseUid ? String(resultSummary.childFirebaseUid) : '',
      ].filter(Boolean);
      if (targetType === 'PARENT' && childId) {
        const [remInd, remStd] = await Promise.all([
          getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', targetId), limit(50))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'students'), where('parentId', '==', targetId), limit(50))).catch(() => ({ docs: [] as any[] })),
        ]);
        let otherUnpaidParentChildExists = false;
        for (const snap of [remInd, remStd]) {
          for (const d of snap.docs || []) {
            const c = d.data() || {};
            if (!doesStudentDocBelongToParentStrict(c, targetId)) continue;
            if (classifyProgrammeBillingSource(null, c) === 'SCHOOL_FUNDED') continue;
            if (d.id === childId) continue;
            const st = String(c.paymentStatus || '').toUpperCase();
            if (st !== 'PAID' && st !== 'COMPLETED' && Number(c.remainingBalance ?? c.tuitionFee ?? 0) > 0) {
              otherUnpaidParentChildExists = true;
            }
          }
        }
        if (!otherUnpaidParentChildExists) {
          targetUnlockList.push(targetId);
        }
      }
      await resolvePaymentRestrictionsOnClientSuccess({
        targetAccountIds: Array.from(new Set(targetUnlockList)),
        subscriptionIds: resultSummary?.subscriptionId ? [String(resultSummary.subscriptionId)] : [],
        programmeEnrollmentId:
          targetType === 'PROGRAMME_ENROLLMENT'
            ? targetId
            : (resultSummary?.programmeEnrollmentId ? String(resultSummary.programmeEnrollmentId) : null),
        paymentReference: reference,
        resolvedByUid: actor.uid,
      }).catch(() => undefined);
    }

    if (notifyUid) {
      await addDoc(collection(db, 'notifications'), {
        recipientId: notifyUid,
        title: 'Manual Payment Confirmed',
        message: notifyBody,
        type: 'MANUAL_PAYMENT_VERIFIED',
        read: false,
        readBy: [],
        createdAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    return { recorded: true, ...resultSummary } as unknown as T;
  }

  // 3. APPLY / REVOKE SUBSCRIPTION OVERRIDE
  if (action === 'apply_subscription_override') {
    const subscriptionId = asStr(body.subscriptionId);
    const reason = asStr(body.reason);
    const active = body.active !== false;
    const startsAt = parseDateSafe(body.startsAt) || new Date();
    const expiresAt = parseDateSafe(body.expiresAt);
    if (!subscriptionId) throw new Error('subscriptionId is required.');
    if (active && (!reason || !expiresAt || expiresAt.getTime() <= startsAt.getTime())) {
      throw new Error('Temporary override requires a reason and a future expiry date.');
    }

    const nowIso = new Date().toISOString();
    const overridePayload = active
      ? {
          active: true,
          reason,
          grantedByUid: actor.uid,
          grantedByName: actor.name,
          grantedAt: nowIso,
          startsAt: startsAt.toISOString(),
          expiresAt: expiresAt!.toISOString(),
        }
      : null;

    await setDoc(
      doc(db, 'billingSubscriptions', subscriptionId),
      {
        id: subscriptionId,
        ...(body.accountType ? { accountType: body.accountType } : {}),
        ...(body.accountId ? { accountId: body.accountId } : {}),
        ...(body.accountName ? { accountName: body.accountName } : {}),
        ...(body.billingResponsibility ? { billingResponsibility: body.billingResponsibility } : {}),
        override: overridePayload,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: active ? 'SUBSCRIPTION_OVERRIDE_GRANTED' : 'SUBSCRIPTION_OVERRIDE_REVOKED',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: 'SUBSCRIPTION',
      targetId: subscriptionId,
      reason: reason || 'Revoked override',
      startsAt: active ? startsAt.toISOString() : null,
      expiresAt: active && expiresAt ? expiresAt.toISOString() : null,
      createdAt: nowIso,
    }).catch(() => undefined);

    return { updated: true, subscriptionId, override: overridePayload } as unknown as T;
  }

  // 4. SET SUBSCRIPTION EXEMPTION
  if (action === 'set_subscription_exemption') {
    const subscriptionId = asStr(body.subscriptionId);
    const exempt = Boolean(body.exempt);
    const reason = asStr(body.reason);
    if (!subscriptionId) throw new Error('subscriptionId is required.');
    if (exempt && !reason) throw new Error('An exemption reason is required.');

    const nowIso = new Date().toISOString();
    const exemptionPayload = exempt
      ? {
          exempt: true,
          reason,
          grantedByUid: actor.uid,
          grantedByName: actor.name,
          grantedAt: nowIso,
        }
      : null;

    await setDoc(
      doc(db, 'billingSubscriptions', subscriptionId),
      {
        id: subscriptionId,
        ...(body.accountType ? { accountType: body.accountType } : {}),
        ...(body.accountId ? { accountId: body.accountId } : {}),
        ...(body.accountName ? { accountName: body.accountName } : {}),
        ...(body.billingResponsibility ? { billingResponsibility: body.billingResponsibility } : {}),
        exemption: exemptionPayload,
        status: exempt ? 'EXEMPT' : 'ACTIVE',
        updatedAt: nowIso,
      },
      { merge: true }
    );

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: exempt ? 'SUBSCRIPTION_EXEMPTION_GRANTED' : 'SUBSCRIPTION_EXEMPTION_REMOVED',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: 'SUBSCRIPTION',
      targetId: subscriptionId,
      reason: reason || 'Exemption removed',
      createdAt: nowIso,
    }).catch(() => undefined);

    return { updated: true, subscriptionId, exemption: exemptionPayload } as unknown as T;
  }

  // 5. UPDATE SUBSCRIPTION STATUS
  if (action === 'update_subscription_status') {
    const subscriptionId = asStr(body.subscriptionId);
    const nextStatus = asStr(body.status).toUpperCase();
    const reason = asStr(body.reason);
    if (!subscriptionId || !['ACTIVE', 'SUSPENDED', 'CANCELLED'].includes(nextStatus)) {
      throw new Error('Valid subscriptionId and status (ACTIVE, SUSPENDED, CANCELLED) are required.');
    }
    const nowIso = new Date().toISOString();

    await setDoc(
      doc(db, 'billingSubscriptions', subscriptionId),
      {
        id: subscriptionId,
        status: nextStatus,
        ...(body.nextDueAt ? { nextDueAt: new Date(String(body.nextDueAt)).toISOString() } : {}),
        updatedAt: nowIso,
      },
      { merge: true }
    );

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: `SUBSCRIPTION_STATUS_${nextStatus}`,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: 'SUBSCRIPTION',
      targetId: subscriptionId,
      reason: reason || `Status updated to ${nextStatus}`,
      createdAt: nowIso,
    }).catch(() => undefined);

    return { updated: true, subscriptionId, status: nextStatus } as unknown as T;
  }

  // 6. SET USER BILLING
  if (action === 'set_user_billing') {
    const targetUserId = asStr(body.userId || body.targetId);
    if (!targetUserId) throw new Error('User ID is required.');
    const baseAmount = Number(String(body.baseAmount ?? body.amount ?? 0).replace(/[^0-9.]/g, '')) || 0;
    const nowIso = new Date().toISOString();
    const billingPayload = {
      baseAmount,
      cycle: asStr(body.cycle || 'monthly').toLowerCase(),
      nextDueDate: asStr(body.nextDueDate),
      status: asStr(body.status || 'ACTIVE').toUpperCase(),
      notes: asStr(body.notes),
      updatedAt: nowIso,
    };
    await setDoc(doc(db, 'users', targetUserId), { billing: billingPayload, updatedAt: serverTimestamp() }, { merge: true });
    return { updated: true, billing: billingPayload } as unknown as T;
  }

  // 7. PREVIEW BULK LOCK
  if (action === 'preview_bulk_lock') {
    const targets = (Array.isArray(body.targets) ? body.targets : []) as BulkLockTargetInput[];
    const cascades = body.cascadesToLinkedLearners !== false;
    const validation = validateManualLockInput({
      reasonCode: body.reasonCode,
      customReason: body.customReason,
      userFacingMessage: body.userFacingMessage,
      internalAdminNote: body.internalAdminNote,
      restrictionType: body.restrictionType,
      effectiveAt: body.effectiveAt,
      expiresAt: body.expiresAt,
    });

    if (!validation.valid || !validation.sanitized) {
      throw new Error(validation.errors[0] || 'Invalid restriction parameters.');
    }

    const sanitized = validation.sanitized;
    const effectiveAtIso = sanitized.effectiveAt.toISOString();
    const expiresAtIso = sanitized.expiresAt ? sanitized.expiresAt.toISOString() : null;

    const items: BulkLockPreviewItem[] = [];
    const errors: string[] = [];
    const totalStudentIds = new Set<string>();
    const totalProgIds = new Set<string>();

    for (const t of targets) {
      const targetKey = `${t.accountType}:${t.accountId || t.subscriptionId || ''}:${t.programmeEnrollmentId || ''}`;
      const subId = buildSubscriptionIdForTarget(t);
      const resolved = await resolveLinkedStudentsForTarget(t, cascades);
      resolved.ids.forEach((id) => totalStudentIds.add(id));
      resolved.programmeIds.forEach((id) => totalProgIds.add(id));
      const valid = Boolean(t.accountId || t.subscriptionId);
      if (!valid) errors.push(`Missing target account ID for ${t.accountName || targetKey}`);
      items.push({
        targetKey,
        subscriptionId: subId,
        accountType: t.accountType,
        accountId: t.accountId,
        accountName: String(t.accountName || t.accountId || 'Account'),
        recipientEmail: resolved.email,
        linkedStudentCount: resolved.ids.length,
        linkedStudentSampleNames: resolved.names,
        affectedStudentIds: resolved.ids,
        affectedProgrammeIds: resolved.programmeIds,
        affectedProgrammeNames: resolved.programmeNames,
        cascadesToLinkedLearners: cascades,
        valid,
        validationError: valid ? null : 'Account identifier is missing.',
      });
    }

    const preview: BulkLockPreviewResult = {
      valid: errors.length === 0 && items.length > 0,
      selectedCount: items.length,
      validCount: items.filter((i) => i.valid).length,
      invalidCount: items.filter((i) => !i.valid).length,
      totalLinkedStudentsAffected: totalStudentIds.size,
      totalProgrammesAffected: totalProgIds.size,
      restrictionType: sanitized.restrictionType,
      reasonCode: sanitized.reasonCode,
      reasonLabel: getLockReasonLabel(sanitized.reasonCode, sanitized.customReason),
      customReason: sanitized.customReason,
      userFacingMessage: sanitized.userFacingMessage,
      effectiveAtIso,
      effectiveAtFormatted: formatLagosDate(effectiveAtIso),
      expiresAtIso,
      expiresAtFormatted: formatLagosDate(expiresAtIso),
      cascadesToLinkedLearners: cascades,
      items,
      errors,
    };

    return { preview } as unknown as T;
  }

  // 8. APPLY BULK LOCK & MANUAL LOCK ACCOUNT
  if (action === 'apply_bulk_lock' || action === 'manual_lock_account') {
    const rawTargets: BulkLockTargetInput[] =
      action === 'apply_bulk_lock'
        ? (Array.isArray(body.targets) ? (body.targets as BulkLockTargetInput[]) : [])
        : [
            {
              subscriptionId: asStr(body.subscriptionId) || null,
              accountType: (asStr(body.accountType || 'SCHOOL').toUpperCase() || 'SCHOOL') as RestrictionTargetAccountType,
              accountId: asStr(body.accountId || body.schoolId || body.parentId || body.studentId || body.programmeEnrollmentId),
              accountName: asStr(body.accountName) || null,
              schoolId: asStr(body.schoolId) || null,
              parentId: asStr(body.parentId) || null,
              studentId: asStr(body.studentId) || null,
              programmeEnrollmentId: asStr(body.programmeEnrollmentId) || null,
            },
          ];

    if (rawTargets.length === 0) {
      throw new Error('Select at least one account or programme entitlement to restrict.');
    }
    if (action === 'apply_bulk_lock' && body.confirmed !== true) {
      throw new Error('Explicit confirmation is required before applying bulk restrictions.');
    }

    const cascades = body.cascadesToLinkedLearners !== false;
    const bulkBatchId = action === 'apply_bulk_lock' ? `bulk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` : null;
    const now = new Date();
    const nowIso = now.toISOString();

    const succeeded: Array<{
      restrictionId: string;
      targetAccountId: string;
      targetAccountType: RestrictionTargetAccountType;
      accountName: string;
      linkedStudentCount: number;
    }> = [];
    const failed: Array<{ targetKey: string; accountName: string; error: string }> = [];
    let lastRecord: AccountRestrictionRecord | null = null;

    const seenKeys = new Set<string>();
    for (const t of rawTargets) {
      const targetKey = `${t.accountType}:${t.accountId || t.subscriptionId || ''}:${t.programmeEnrollmentId || ''}`;
      if (seenKeys.has(targetKey)) continue;
      seenKeys.add(targetKey);

      const validation = validateManualLockInput({
        reasonCode: body.reasonCode,
        customReason: body.customReason,
        userFacingMessage: body.userFacingMessage,
        internalAdminNote: body.internalAdminNote,
        restrictionType: body.restrictionType,
        effectiveAt: body.effectiveAt,
        expiresAt: body.expiresAt,
      });

      if (!validation.valid || !validation.sanitized) {
        failed.push({
          targetKey,
          accountName: String(t.accountName || t.accountId || 'Account'),
          error: validation.errors[0] || 'Invalid restriction parameters.',
        });
        continue;
      }

      const norm = validation.sanitized;
      const effectiveAtIso = norm.effectiveAt.toISOString();
      const expiresAtIso = norm.expiresAt ? norm.expiresAt.toISOString() : null;
      const subId = buildSubscriptionIdForTarget(t);
      const resolved = await resolveLinkedStudentsForTarget(t, cascades);
      const restrictionId = `restr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const isFuture = norm.effectiveAt.getTime() > now.getTime() + 60_000;
      const record: AccountRestrictionRecord = {
        restrictionId,
        targetAccountId: t.accountId,
        targetAccountType: t.accountType,
        accountName: t.accountName || t.accountId,
        schoolId: t.schoolId || (t.accountType === 'SCHOOL' ? t.accountId : null),
        parentId: t.parentId || (t.accountType === 'PARENT' ? t.accountId : null),
        studentId: t.studentId || null,
        programmeEnrollmentId: t.programmeEnrollmentId || null,
        affectedStudentIds: resolved.ids,
        affectedProgrammeIds: resolved.programmeIds,
        restrictionType: norm.restrictionType,
        reasonCode: norm.reasonCode,
        customReason: norm.customReason,
        userFacingMessage: norm.userFacingMessage,
        internalAdminNote: norm.internalAdminNote,
        restrictedScope:
          t.accountType === 'SCHOOL'
            ? 'INSTITUTION'
            : t.accountType === 'STUDENT_SELF_FUNDED_PROGRAMME'
            ? 'PROGRAMME'
            : 'ACCOUNT',
        cascadesToLinkedLearners: cascades,
        appliedByUid: actor.uid,
        appliedByName: actor.name,
        appliedAt: nowIso,
        effectiveAt: effectiveAtIso,
        expiresAt: expiresAtIso,
        status: isFuture ? 'SCHEDULED' : 'ACTIVE',
        relatedSubscriptionId: subId,
      };

      await setDoc(doc(db, 'accountRestrictions', restrictionId), record);
      await setDoc(
        doc(db, 'billingSubscriptions', subId),
        {
          id: subId,
          accountType: t.accountType,
          accountId: t.accountId,
          accountName: t.accountName || t.accountId,
          schoolId: record.schoolId,
          parentId: record.parentId,
          studentId: record.studentId,
          programmeEnrollmentId: record.programmeEnrollmentId,
          status: norm.restrictionType === 'ADMINISTRATIVE_SUSPENSION' ? 'SUSPENDED' : 'LOCKED',
          manuallyLocked: !isFuture,
          manualLockReason: norm.userFacingMessage,
          lockReasonCode: norm.reasonCode,
          restrictionType: norm.restrictionType,
          manualLockedByUid: actor.uid,
          manualLockedByName: actor.name,
          manualLockedAt: nowIso,
          manuallyUnlocked: false,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      // Mirror lock metadata onto legacy account document so legacy views stay aligned
      if (!isFuture) {
        const legacyLockPatch = {
          manuallyLocked: true,
          manualLockReason: norm.userFacingMessage,
          manuallyUnlocked: false,
          manualLockedAt: nowIso,
          updatedAt: nowIso,
          updatedBy: actor.uid,
        };
        if (t.accountType === 'SCHOOL' && record.schoolId) {
          const schRef = doc(db, 'schools', record.schoolId);
          const schSnap = await getDoc(schRef).catch(() => null);
          if (schSnap?.exists()) {
            await setDoc(
              schRef,
              { billing: { ...(schSnap.data()?.billing || {}), ...legacyLockPatch }, updatedAt: nowIso },
              { merge: true }
            ).catch(() => undefined);
          }
        } else if ((t.accountType === 'PARENT' || t.accountType === 'INDIVIDUAL_STUDENT') && t.accountId) {
          const uRef = doc(db, 'users', t.accountId);
          const uSnap = await getDoc(uRef).catch(() => null);
          if (uSnap?.exists()) {
            await setDoc(
              uRef,
              { billing: { ...(uSnap.data()?.billing || {}), ...legacyLockPatch }, updatedAt: nowIso },
              { merge: true }
            ).catch(() => undefined);
          }
        } else if (t.accountType === 'STUDENT_SELF_FUNDED_PROGRAMME' && record.programmeEnrollmentId) {
          await setDoc(
            doc(db, 'programme_enrollments', record.programmeEnrollmentId),
            {
              manuallyLocked: true,
              manualLockReason: norm.userFacingMessage,
              manuallyUnlocked: false,
              updatedAt: nowIso,
            },
            { merge: true }
          ).catch(() => undefined);
        }
      }

      const auditEntry = {
        action: 'ADMIN_APPLY_RESTRICTION',
        restrictionId,
        bulkBatchId,
        targetAccountId: t.accountId,
        targetAccountType: t.accountType,
        targetType: t.accountType,
        targetId: subId,
        relatedSubscriptionId: subId,
        accountName: record.accountName,
        schoolId: record.schoolId,
        parentId: record.parentId,
        studentId: record.studentId,
        programmeEnrollmentId: record.programmeEnrollmentId,
        affectedStudentCount: resolved.ids.length,
        reasonCode: norm.reasonCode,
        reason: getLockReasonLabel(norm.reasonCode, norm.customReason),
        restrictionType: norm.restrictionType,
        userFacingMessage: norm.userFacingMessage,
        internalAdminNote: norm.internalAdminNote,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorName: actor.name,
        createdAt: nowIso,
      };
      await Promise.all([
        addDoc(collection(db, 'restrictionAuditLogs'), auditEntry).catch(() => undefined),
        addDoc(collection(db, 'adminAuditLogs'), auditEntry).catch(() => undefined),
      ]);

      await addDoc(collection(db, 'notifications'), {
        recipientId: t.accountId,
        title: 'Account Access Notice',
        message: norm.userFacingMessage,
        type: 'ACCOUNT_RESTRICTION',
        read: false,
        readBy: [],
        createdAt: serverTimestamp(),
      }).catch(() => undefined);

      lastRecord = record;
      succeeded.push({
        restrictionId,
        targetAccountId: record.targetAccountId,
        targetAccountType: record.targetAccountType,
        accountName: record.accountName || record.targetAccountId,
        linkedStudentCount: resolved.ids.length,
      });
    }

    if (succeeded.length === 0 && failed.length > 0) {
      throw new Error(failed[0].error || 'Restriction validation failed.');
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    if (action === 'manual_lock_account' && lastRecord) {
      return {
        updated: true,
        restrictionId: lastRecord.restrictionId,
        subscriptionId: lastRecord.relatedSubscriptionId,
        accountType: lastRecord.targetAccountType,
        manuallyLocked: true,
        linkedStudentCount: lastRecord.affectedStudentIds.length,
        record: lastRecord,
      } as unknown as T;
    }

    return {
      ok: failed.length === 0,
      partialFailure: failed.length > 0,
      bulkBatchId,
      appliedCount: succeeded.length,
      failedCount: failed.length,
      succeeded,
      failed,
    } as unknown as T;
  }

  // 9. MANUAL UNLOCK ACCOUNT / LIFT RESTRICTION
  if (action === 'manual_unlock_account' || action === 'lift_restriction') {
    const unlockCheck = validateManualUnlockInput({ unlockReason: body.unlockReason ?? body.reason });
    if (!unlockCheck.valid) {
      throw new Error(unlockCheck.errors[0] || 'A valid unlock reason is required.');
    }

    const restrictionId = asStr(body.restrictionId);
    let subscriptionId = asStr(body.subscriptionId);
    let targetAccountType = (asStr(body.accountType || 'SCHOOL').toUpperCase() || 'SCHOOL') as RestrictionTargetAccountType;
    let schoolId = asStr(body.schoolId) || null;
    let programmeEnrollmentId = asStr(body.programmeEnrollmentId) || null;
    let accountId = asStr(body.accountId || body.schoolId || body.parentId || body.studentId || body.programmeEnrollmentId);
    const rawMode = asStr(body.mode || (action === 'lift_restriction' ? 'LIFT_ONLY' : 'AUTO')).toUpperCase();
    const mode = rawMode === 'OPEN' ? 'OPEN' : rawMode === 'AUTO' ? 'AUTO' : 'LIFT_ONLY';
    const now = new Date();
    const nowIso = now.toISOString();

    const snap = await getDocs(query(collection(db, 'accountRestrictions'), limit(300)));
    const liftedIds: string[] = [];
    const remainingActive: AccountRestrictionRecord[] = [];
    const matchedAll: AccountRestrictionRecord[] = [];

    for (const d of snap.docs) {
      const r = { restrictionId: d.id, ...(d.data() || {}) } as AccountRestrictionRecord;
      if (r.status !== 'ACTIVE' && r.status !== 'SCHEDULED') continue;

      const belongsByTarget =
        (subscriptionId && r.relatedSubscriptionId === subscriptionId) ||
        (accountId && r.targetAccountId === accountId) ||
        (schoolId && r.schoolId === schoolId && (r.targetAccountType === 'SCHOOL' || r.targetAccountType === 'SCHOOL_ADMIN')) ||
        (targetAccountType === 'SCHOOL' && accountId && r.schoolId === accountId && (r.targetAccountType === 'SCHOOL' || r.targetAccountType === 'SCHOOL_ADMIN')) ||
        (programmeEnrollmentId && r.programmeEnrollmentId === programmeEnrollmentId);

      const isExplicitTarget = restrictionId ? d.id === restrictionId : false;
      if (!isExplicitTarget && !belongsByTarget) continue;

      matchedAll.push(r);
      if (isExplicitTarget) {
        accountId = accountId || r.targetAccountId;
        targetAccountType = r.targetAccountType || targetAccountType;
        subscriptionId = subscriptionId || asStr(r.relatedSubscriptionId);
        schoolId = schoolId || r.schoolId || null;
        programmeEnrollmentId = programmeEnrollmentId || r.programmeEnrollmentId || null;
      }

      // Lift any manual restriction (including manual locks that used a payment-related reason code);
      // only keep automated payment lockdowns intact unless mode === 'OPEN' or explicitly lifted by ID.
      const isAutomatedPaymentLock = r.restrictionType === 'AUTOMATED_PAYMENT_LOCKDOWN';
      const shouldLift = restrictionId ? isExplicitTarget : !isAutomatedPaymentLock || mode === 'OPEN';

      if (shouldLift) {
        await setDoc(
          doc(db, 'accountRestrictions', d.id),
          {
            status: 'LIFTED',
            liftedByUid: actor.uid,
            liftedByName: actor.name,
            liftedAt: nowIso,
            unlockReason: unlockCheck.unlockReason,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        liftedIds.push(d.id);
      } else if (isRestrictionActiveAt(r, now)) {
        remainingActive.push(r);
      }
    }

    const firstMatched = matchedAll[0] || null;
    const effectiveSubId =
      subscriptionId ||
      asStr(firstMatched?.relatedSubscriptionId) ||
      buildSubscriptionIdForTarget({
        accountType: targetAccountType,
        accountId,
        schoolId,
        parentId: asStr(body.parentId) || null,
        studentId: asStr(body.studentId) || null,
        programmeEnrollmentId,
      });

    const remainingManual = remainingActive.filter((r) => r.restrictionType !== 'AUTOMATED_PAYMENT_LOCKDOWN');
    const stillManuallyLocked = remainingManual.length > 0;
    const nextPrimary = remainingManual[0] || null;

    if (effectiveSubId) {
      const subRef = doc(db, 'billingSubscriptions', effectiveSubId);
      const subSnap = await getDoc(subRef).catch(() => null);
      const existingSub = subSnap?.exists() ? (subSnap.data() || {}) : {};
      const patch: Record<string, any> = {
        id: effectiveSubId,
        manuallyLocked: stillManuallyLocked,
        manualLockReason: stillManuallyLocked ? nextPrimary?.userFacingMessage || null : null,
        lockReasonCode: stillManuallyLocked ? nextPrimary?.reasonCode || null : null,
        restrictionType: stillManuallyLocked ? nextPrimary?.restrictionType || null : null,
        manualUnlockReason: unlockCheck.unlockReason,
        manualUnlockedByUid: actor.uid,
        manualUnlockedByName: actor.name,
        manualUnlockedAt: nowIso,
        updatedAt: nowIso,
      };
      if (!stillManuallyLocked) {
        if (mode === 'OPEN') {
          patch.manuallyUnlocked = true;
        } else if (mode === 'AUTO') {
          patch.manuallyUnlocked = false;
        }
        const unpaidBalance = Number(existingSub.remainingBalance ?? 0);
        const dueDate = parseDateSafe(existingSub.nextDueAt || existingSub.currentPeriodEndAt);
        const isOverdueBalance = unpaidBalance > 0 && dueDate && dueDate.getTime() < now.getTime();
        if (mode === 'OPEN' || !isOverdueBalance) {
          patch.status = 'ACTIVE';
        } else if (existingSub.status === 'SUSPENDED' || existingSub.status === 'LOCKED') {
          patch.status = 'LOCKED';
        }
      }
      await setDoc(subRef, patch, { merge: true }).catch(() => undefined);

      // Mirror unlock flags onto legacy account doc (never altering amounts or payment status)
      if (!stillManuallyLocked) {
        const legacyPatch = {
          manuallyLocked: false,
          manualLockReason: null,
          manuallyUnlocked: mode === 'OPEN',
          manualUnlockedAt: nowIso,
          ...(mode === 'OPEN' ? { status: 'ACTIVE' } : {}),
          updatedAt: nowIso,
          updatedBy: actor.uid,
        };
        const resolvedSchoolId = schoolId || (targetAccountType === 'SCHOOL' ? accountId : null);
        if (targetAccountType === 'SCHOOL' && resolvedSchoolId) {
          const schRef = doc(db, 'schools', resolvedSchoolId);
          const schSnap = await getDoc(schRef).catch(() => null);
          if (schSnap?.exists()) {
            await setDoc(
              schRef,
              { billing: { ...(schSnap.data()?.billing || {}), ...legacyPatch }, updatedAt: nowIso },
              { merge: true }
            ).catch(() => undefined);
          }
        } else if ((targetAccountType === 'PARENT' || targetAccountType === 'INDIVIDUAL_STUDENT') && accountId) {
          const uRef = doc(db, 'users', accountId);
          const uSnap = await getDoc(uRef).catch(() => null);
          if (uSnap?.exists()) {
            await setDoc(
              uRef,
              { billing: { ...(uSnap.data()?.billing || {}), ...legacyPatch }, updatedAt: nowIso },
              { merge: true }
            ).catch(() => undefined);
          }
        } else if (targetAccountType === 'STUDENT_SELF_FUNDED_PROGRAMME' && programmeEnrollmentId) {
          await setDoc(
            doc(db, 'programme_enrollments', programmeEnrollmentId),
            {
              manuallyLocked: false,
              manualLockReason: null,
              manuallyUnlocked: mode === 'OPEN',
              updatedAt: nowIso,
            },
            { merge: true }
          ).catch(() => undefined);
        }
      }
    }

    const auditEntry = {
      action: action === 'lift_restriction' ? 'ADMIN_LIFT_RESTRICTION' : 'ADMIN_MANUAL_UNLOCK_ACCOUNT',
      restrictionId: restrictionId || null,
      targetType: targetAccountType,
      targetAccountType,
      targetId: effectiveSubId || accountId || null,
      targetAccountId: accountId || null,
      relatedSubscriptionId: effectiveSubId || null,
      liftedIds,
      unlockReason: unlockCheck.unlockReason,
      reason: unlockCheck.unlockReason,
      mode,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      createdAt: nowIso,
    };
    await Promise.all([
      addDoc(collection(db, 'restrictionAuditLogs'), auditEntry).catch(() => undefined),
      addDoc(collection(db, 'adminAuditLogs'), auditEntry).catch(() => undefined),
    ]);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    return {
      updated: true,
      liftedIds,
      remainingActiveRestrictions: remainingActive,
      hasRemainingPaymentLock: remainingActive.some((r) => r.restrictionType === 'AUTOMATED_PAYMENT_LOCKDOWN'),
      mode,
    } as unknown as T;
  }

  // 10. LIST RESTRICTION HISTORY
  if (action === 'list_restriction_history') {
    const targetAccountId = asStr(body.targetAccountId);
    const subscriptionId = asStr(body.subscriptionId);

    const [resSnap, logSnap] = await Promise.all([
      getDocs(query(collection(db, 'accountRestrictions'), limit(250))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'restrictionAuditLogs'), limit(200))).catch(() => ({ docs: [] } as any)),
    ]);

    let restrictions = (resSnap.docs || [])
      .map((d: any) => ({ restrictionId: d.id, ...(d.data() || {}) }))
      .sort((a: any, b: any) => String(b.appliedAt || '').localeCompare(String(a.appliedAt || '')));

    if (targetAccountId) {
      restrictions = restrictions.filter((r: any) => r.targetAccountId === targetAccountId);
    } else if (subscriptionId) {
      restrictions = restrictions.filter((r: any) => r.relatedSubscriptionId === subscriptionId);
    }

    let auditLogs = (logSnap.docs || [])
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    if (targetAccountId) {
      auditLogs = auditLogs.filter((l: any) => l.targetAccountId === targetAccountId || l.targetId === subscriptionId);
    } else if (subscriptionId) {
      auditLogs = auditLogs.filter((l: any) => l.targetId === subscriptionId || l.relatedSubscriptionId === subscriptionId);
    }

    return {
      restrictions,
      auditLogs: auditLogs.slice(0, 120),
    } as unknown as T;
  }

  // 11. TRANSFER TO TUTOR WALLET
  if (action === 'transfer_to_tutor') {
    const tutorId = asStr(body.tutorId);
    const amount = Number(body.amount || 0);
    const description = asStr(body.description || 'Direct Transfer to Faculty Wallet');
    const reference = asStr(body.reference) || `TRF-TUTOR-${tutorId.slice(0, 6)}-${Date.now()}`;
    if (!tutorId) throw new Error('Tutor ID is required.');
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Invalid transfer amount.');

    const existingTx = await getDoc(doc(db, 'payments', reference));
    if (existingTx.exists()) throw new Error('This transfer reference has already been processed.');

    const tutorSnap = await getDoc(doc(db, 'users', tutorId)).catch(() => null);
    const tutorName = String(tutorSnap?.data()?.fullName || tutorSnap?.data()?.name || 'Tutor');

    await setDoc(
      doc(db, 'staffWallets', tutorId),
      {
        staffId: tutorId,
        staffName: tutorName,
        availableBalance: increment(amount),
        lifetimeEarned: increment(amount),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    await setDoc(doc(db, 'payments', reference), {
      type: 'transfer_to',
      category: 'transfer_to',
      source: 'treasury',
      destination: 'tutor_wallet',
      tutorId,
      tutorName,
      amount,
      amountInNaira: true,
      customerTotal: amount,
      baseAmount: amount,
      status: 'PAID',
      description,
      plan: 'Faculty Allocation',
      payerName: 'Platform Treasury',
      reference,
      paidAt: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });

    return { transferred: true, reference, tutorId, amount } as unknown as T;
  }

  // 12. ASSIGN TUTOR TO PAYMENT
  if (action === 'assign_tutor') {
    const paymentId = asStr(body.paymentId);
    const tutorId = asStr(body.tutorId);
    if (!paymentId || !tutorId) throw new Error('Payment ID and tutor ID are required.');

    const payRef = doc(db, 'payments', paymentId);
    const paySnap = await getDoc(payRef);
    if (!paySnap.exists()) throw new Error('Payment record was not found.');
    const payData = paySnap.data() || {};
    if (!isPaidStatus(payData.status ?? payData.paymentStatus) && !isPartialStatus(payData.status ?? payData.paymentStatus)) {
      throw new Error('Tutor can only be assigned to a verified paid or partially paid invoice.');
    }

    const tutorSnap = await getDoc(doc(db, 'users', tutorId)).catch(() => null);
    const tutorName = String(tutorSnap?.data()?.fullName || tutorSnap?.data()?.name || 'Assigned Tutor');
    const prevTutorId = asStr(payData.tutorId);
    const creditAmount = Number(payData.baseAmount || payData.amount || 0);

    if (prevTutorId !== tutorId) {
      if (prevTutorId && payData.walletCredited && creditAmount > 0) {
        await setDoc(
          doc(db, 'staffWallets', prevTutorId),
          {
            availableBalance: increment(-creditAmount),
            lifetimeEarned: increment(-creditAmount),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => undefined);
      }
      if (creditAmount > 0) {
        await setDoc(
          doc(db, 'staffWallets', tutorId),
          {
            staffId: tutorId,
            staffName: tutorName,
            availableBalance: increment(creditAmount),
            lifetimeEarned: increment(creditAmount),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      await updateDoc(payRef, {
        tutorId,
        tutorName,
        walletCredited: true,
        walletCreditedAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    }

    return { assigned: true, paymentId, tutorId, tutorName } as unknown as T;
  }

  // 13. ACCOUNT BILLING INSPECTOR (Parent children, school vs parent billing)
  if (action === 'get_account_billing_details') {
    const accountType = asStr(body.accountType || 'PARENT').toUpperCase();
    const accountId = asStr(body.accountId || body.targetId);
    if (!accountId) {
      throw new Error('Account ID is required.');
    }

    const plainIso = (v: any): string | null => {
      if (!v) return null;
      if (typeof v === 'string') return v;
      if (typeof v?.toDate === 'function') return v.toDate().toISOString();
      if (v instanceof Date) return v.toISOString();
      return null;
    };

    const sanitizePayment = (id: string, p: Record<string, any>) => ({
      id,
      reference: String(p.reference || id),
      amount: Number(p.amount ?? p.baseAmount ?? p.totalAmount ?? 0),
      status: String(p.status || p.paymentStatus || 'PAID').toUpperCase(),
      paymentMethod: String(p.paymentMethod || p.channel || p.provider || 'Paystack'),
      paymentSource: String(p.paymentSource || p.channel || 'ONLINE'),
      billingResponsibility: String(p.billingResponsibility || ''),
      targetType: String(p.targetType || ''),
      planName: String(p.planName || p.programmeName || p.description || 'Tuition Payment'),
      studentId: p.studentId ? String(p.studentId) : null,
      studentName: p.studentName ? String(p.studentName) : null,
      selectedItems: Array.isArray(p.selectedItems) ? p.selectedItems : [],
      paidAt: plainIso(p.paidAt || p.paymentDate || p.createdAt),
      paidThrough: plainIso(p.paidThrough || p.nextDueDate || p.currentPeriodEndAt),
      reversed: Boolean(p.reversed || String(p.reversalStatus || '').toUpperCase() === 'REVERSED'),
      notes: p.notes ? String(p.notes) : '',
      proofUrl: p.proofUrl ? String(p.proofUrl) : '',
    });

    const sanitizeRestriction = (id: string, r: Record<string, any>) => ({
      id,
      targetAccountType: String(r.targetAccountType || ''),
      targetAccountId: String(r.targetAccountId || ''),
      targetAccountName: String(r.targetAccountName || ''),
      restrictionType: String(r.restrictionType || 'PAYMENT_OVERDUE'),
      restrictionReason: String(r.restrictionReason || ''),
      status: String(r.status || 'ACTIVE'),
      severity: String(r.severity || 'FULL_LOCK'),
      effectiveAt: plainIso(r.effectiveAt),
      expiresAt: plainIso(r.expiresAt),
      createdAt: plainIso(r.createdAt),
      resolvedAt: plainIso(r.resolvedAt),
    });

    const now = new Date();
    const nowMs = now.getTime();

    if (accountType === 'PARENT' || accountType === 'PARENT_CHILD') {
      const parentUid = asStr(body.parentId || accountId);
      const [parentSnap, parentDocSnap, subByParentSnap, subDirectSnap, catalogProgsSnap] = await Promise.all([
        getDoc(doc(db, 'users', parentUid)).catch(() => null),
        getDoc(doc(db, 'parents', parentUid)).catch(() => null),
        getDocs(query(collection(db, 'billingSubscriptions'), where('parentId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'billingSubscriptions'), where('accountId', '==', parentUid), limit(50))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'programs'), limit(200))).catch(() => ({ docs: [] as any[] })),
      ]);
      const catalogById = new Map<string, any>();
      const catalogByTitle = new Map<string, any>();
      for (const d of catalogProgsSnap.docs || []) {
        const pData = { id: d.id, ...(d.data() || {}) };
        catalogById.set(d.id, pData);
        const t = String(pData.title || pData.name || '').trim().toLowerCase();
        if (t) catalogByTitle.set(t, pData);
      }
      const lookupCatalogFee = (progId: string, progName: string, mode?: string): number => {
        const hit =
          (progId ? catalogById.get(progId) : null) ||
          (progName ? catalogByTitle.get(progName.trim().toLowerCase()) : null) ||
          null;
        return resolveCatalogProgramFee(hit, mode);
      };
      const readOverrideMeta = (subDoc: any) => {
        const ov = subDoc?.override;
        const ovExpMs = ov?.expiresAt ? new Date(ov.expiresAt).getTime() : NaN;
        const hasActiveOverride = Boolean(ov?.active && Number.isFinite(ovExpMs) && ovExpMs > nowMs);
        const isExempt = Boolean(
          subDoc?.isComplimentary === true ||
            subDoc?.exemption?.exempt === true ||
            String(subDoc?.status || '').toUpperCase() === 'EXEMPT'
        );
        return {
          hasActiveOverride,
          overrideExpiresAt: hasActiveOverride ? plainIso(ov.expiresAt) : null,
          overrideReason: hasActiveOverride ? String(ov.reason || '') : null,
          isExempt,
          exemptionReason: isExempt ? String(subDoc?.exemption?.reason || '') : null,
        };
      };
      const parentUser = parentSnap && parentSnap.exists() ? parentSnap.data() || {} : {};
      const parentProfile = parentDocSnap && parentDocSnap.exists() ? parentDocSnap.data() || {} : {};
      const parentName = String(
        parentUser.fullName || parentUser.name || parentProfile.fullName || parentProfile.name || body.accountName || 'Parent Account'
      );
      const parentEmail = String(parentUser.email || parentProfile.email || '').trim().toLowerCase();

      const childQueries: Promise<any>[] = [
        getDocs(query(collection(db, 'students'), where('parentId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'students'), where('parentUid', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'students'), where('parentUserId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'students'), where('guardianId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'individualStudents'), where('parentUid', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'individualStudents'), where('parentUserId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'individualStudents'), where('guardianId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
      ];
      if (parentEmail) {
        childQueries.push(
          getDocs(query(collection(db, 'students'), where('parentEmail', '==', parentEmail), limit(100))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'students'), where('guardianEmail', '==', parentEmail), limit(100))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'individualStudents'), where('parentEmail', '==', parentEmail), limit(100))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'individualStudents'), where('guardianEmail', '==', parentEmail), limit(100))).catch(() => ({ docs: [] as any[] }))
        );
      }
      const explicitLinkedChildIds = Array.from(
        new Set(
          [
            ...(Array.isArray(parentUser.children) ? parentUser.children : []),
            ...(Array.isArray(parentUser.linkedStudentIds) ? parentUser.linkedStudentIds : []),
            ...(Array.isArray(parentUser.linkedStudentUids) ? parentUser.linkedStudentUids : []),
            ...(Array.isArray(parentUser.studentIds) ? parentUser.studentIds : []),
            ...(Array.isArray(parentProfile.children) ? parentProfile.children : []),
            ...(Array.isArray(parentProfile.linkedStudentIds) ? parentProfile.linkedStudentIds : []),
            ...(Array.isArray(parentProfile.linkedStudentUids) ? parentProfile.linkedStudentUids : []),
            ...(Array.isArray(parentProfile.studentIds) ? parentProfile.studentIds : []),
          ]
            .map((entry: any) =>
              typeof entry === 'string'
                ? entry.trim()
                : String(entry?.studentDocId || entry?.studentId || entry?.id || entry?.uid || '').trim()
            )
            .filter(Boolean)
        )
      );
      const [querySnaps, explicitIndSnaps, explicitStdSnaps] = await Promise.all([
        Promise.all(childQueries),
        Promise.all(explicitLinkedChildIds.map((cid) => getDoc(doc(db, 'individualStudents', cid)).catch(() => null))),
        Promise.all(explicitLinkedChildIds.map((cid) => getDoc(doc(db, 'students', cid)).catch(() => null))),
      ]);

      const childCandidates: Array<{
        docId: string;
        data: Record<string, any>;
        sourceCollection?: string;
        allowExplicitLinkFallback?: boolean;
      }> = [];
      for (const colSnap of querySnaps) {
        for (const d of colSnap.docs || []) {
          childCandidates.push({
            docId: d.id,
            data: d.data() || {},
            sourceCollection: d.ref?.parent?.id || '',
            allowExplicitLinkFallback: false,
          });
        }
      }
      for (const snap of explicitStdSnaps) {
        if (snap && snap.exists()) {
          childCandidates.push({
            docId: snap.id,
            data: snap.data() || {},
            sourceCollection: 'students',
            allowExplicitLinkFallback: true,
          });
        }
      }
      for (const snap of explicitIndSnaps) {
        if (snap && snap.exists()) {
          childCandidates.push({
            docId: snap.id,
            data: snap.data() || {},
            sourceCollection: 'individualStudents',
            allowExplicitLinkFallback: true,
          });
        }
      }

      const verifiedChildren = dedupeAndFilterParentChildren(childCandidates, {
        parentUid,
        parentEmail,
        mergeDocs: mergeNonEmptyStudentDocs,
      });
      const verifiedChildIds = verifiedChildren.map((c) => c.id);
      const verifiedChildLookupIds = Array.from(
        new Set(
          verifiedChildren
            .flatMap((c) => [
              c.id,
              String(c.firebaseUid || '').trim(),
              String(c.studentDocId || '').trim(),
              String(c.linkedStudentId || '').trim(),
              ...(Array.isArray(c._docAliases) ? c._docAliases : []),
            ])
            .filter(Boolean)
        )
      );
      const verifiedChildIdSet = new Set(verifiedChildLookupIds);
      const allTargetIds = Array.from(
        new Set([
          parentUid,
          ...verifiedChildLookupIds,
        ])
      );

      const enrMap = new Map<string, any>();
      const enrQueries: Promise<any>[] = [
        getDocs(query(collection(db, 'programme_enrollments'), where('parentId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
      ];
      for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
        const chunk = verifiedChildLookupIds.slice(i, i + 10);
        enrQueries.push(
          getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'programme_enrollments'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'programme_enrollments'), where('studentUid', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] }))
        );
      }
      const enrSnaps = await Promise.all(enrQueries);
      for (const snap of enrSnaps) {
        for (const d of snap?.docs || []) {
          if (!enrMap.has(d.id)) enrMap.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
      }
      const allEnrollments = Array.from(enrMap.values());

      // Batch-hydrate assigned tutor names when only tutorId was stored
      const tutorLookupIds = Array.from(
        new Set(
          [
            ...verifiedChildren.flatMap((c) => [
              c.tutorId,
              c.assignedTutorId,
              c.staffId,
              c.instructorId,
              ...(Array.isArray(c.privateTutorAssignments) ? c.privateTutorAssignments.map((x: any) => x?.tutorId) : []),
            ]),
            ...allEnrollments.flatMap((e) => [
              e.tutorId,
              e.assignedTutorId,
              e.staffId,
              e.instructorId,
              ...(Array.isArray(e.privateTutorAssignments) ? e.privateTutorAssignments.map((x: any) => x?.tutorId) : []),
            ]),
          ]
            .map((v) => String(v || '').trim())
            .filter(Boolean)
        )
      );
      const tutorNameById = new Map<string, string>();
      if (tutorLookupIds.length > 0) {
        const [tutorDocSnaps, tutorUserSnaps] = await Promise.all([
          Promise.all(tutorLookupIds.map((tid) => getDoc(doc(db, 'tutors', tid)).catch(() => null))),
          Promise.all(tutorLookupIds.map((tid) => getDoc(doc(db, 'users', tid)).catch(() => null))),
        ]);
        for (const snap of [...tutorUserSnaps, ...tutorDocSnaps]) {
          if (!snap || !snap.exists || !snap.exists()) continue;
          const tData = snap.data() || {};
          const resolved = String(
            tData.fullName || tData.name || tData.displayName || tData.staffName || ''
          ).trim();
          if (resolved && resolved.toLowerCase() !== 'unassigned') {
            tutorNameById.set(snap.id, resolved);
          }
        }
      }
      const resolveCleanTutorName = (rawName: unknown, rawId: unknown): string => {
        const n = String(rawName || '').trim();
        if (n && n.toLowerCase() !== 'unassigned') return n;
        const id = String(rawId || '').trim();
        return id ? tutorNameById.get(id) || '' : '';
      };

      const childSubQueries: Promise<any>[] = [];
      for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
        const chunk = verifiedChildLookupIds.slice(i, i + 10);
        childSubQueries.push(
          getDocs(query(collection(db, 'billingSubscriptions'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] })),
          getDocs(query(collection(db, 'billingSubscriptions'), where('accountId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] }))
        );
      }
      const directSubIds = Array.from(
        new Set([
          ...verifiedChildren.flatMap((c) => [
            `parent_${parentUid}_child_${c.id}`,
            `student_${c.id}`,
            ...(c.firebaseUid ? [`parent_${parentUid}_child_${c.firebaseUid}`, `student_${c.firebaseUid}`] : []),
          ]),
          ...allEnrollments.map((e) => `prog_enr_${e.id}`),
        ])
      );
      const childFirebaseUids = Array.from(
        new Set(verifiedChildren.map((c) => String(c.firebaseUid || '').trim()).filter(Boolean))
      );
      const [childSubSnaps, directSubSnaps, childUserSnaps] = await Promise.all([
        Promise.all(childSubQueries),
        Promise.all(directSubIds.map((sid) => getDoc(doc(db, 'billingSubscriptions', sid)).catch(() => null))),
        Promise.all(childFirebaseUids.map((uid) => getDoc(doc(db, 'users', uid)).catch(() => null))),
      ]);

      const subMap = new Map<string, any>();
      const subsByChildAlias = new Map<string, any[]>();
      const childUserBillingMap = new Map<string, any>();

      for (const snap of childUserSnaps) {
        if (snap && snap.exists && snap.exists()) {
          const uData = snap.data() || {};
          if (uData?.billing && typeof uData.billing === 'object') {
            childUserBillingMap.set(snap.id, uData.billing);
          }
        }
      }

      const registerSub = (d: any) => {
        if (!d || subMap.has(d.id)) return;
        const sData = { id: d.id, ...(typeof d.data === 'function' ? d.data() || {} : d) };
        subMap.set(d.id, sData);
        const aliases = [sData.studentId, sData.studentUid, sData.accountId]
          .map((v) => String(v || '').trim())
          .filter(Boolean);
        for (const alias of aliases) {
          const list = subsByChildAlias.get(alias) || [];
          list.push(sData);
          subsByChildAlias.set(alias, list);
        }
      };

      for (const snap of [subByParentSnap, subDirectSnap, ...childSubSnaps]) {
        for (const d of snap?.docs || []) {
          registerSub(d);
        }
      }
      for (const snap of directSubSnaps) {
        if (snap && snap.exists && snap.exists()) registerSub(snap);
      }

      const restrictionMap = new Map<string, any>();
      for (let i = 0; i < allTargetIds.length; i += 10) {
        const chunk = allTargetIds.slice(i, i + 10);
        const rSnap = await getDocs(
          query(collection(db, 'accountRestrictions'), where('targetAccountId', 'in', chunk), limit(100))
        ).catch(() => ({ docs: [] as any[] }));
        for (const d of rSnap.docs || []) {
          if (!restrictionMap.has(d.id)) restrictionMap.set(d.id, sanitizeRestriction(d.id, d.data() || {}));
        }
      }
      const restrictions = Array.from(restrictionMap.values());
      const activeRestrictions = restrictions.filter((r) => isRestrictionActiveAt(r as any, now));

      const payQueries: Promise<any>[] = [
        getDocs(query(collection(db, 'payments'), where('parentId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'payments'), where('userId', '==', parentUid), limit(100))).catch(() => ({ docs: [] as any[] })),
      ];
      for (let i = 0; i < verifiedChildIds.length; i += 10) {
        const chunk = verifiedChildIds.slice(i, i + 10);
        payQueries.push(
          getDocs(query(collection(db, 'payments'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] }))
        );
      }
      const paySnaps = await Promise.all(payQueries);
      const payMap = new Map<string, any>();
      for (const snap of paySnaps) {
        for (const d of snap?.docs || []) {
          if (!payMap.has(d.id)) payMap.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
      }
      const paymentHistory = Array.from(payMap.values())
        .filter((p) => isPaymentVisibleInParentHistory(p, { parentUid, childIds: verifiedChildIdSet }))
        .map((p) => sanitizePayment(p.id, p))
        .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());

      // Batch-load courseProgress & priorLearningRecognitions for verified children
      const progressByChildId = new Map<string, any[]>();
      const priorByChildId = new Map<string, any[]>();
      const progressQueries: Promise<any>[] = [];
      const priorQueries: Promise<any>[] = [];
      for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
        const chunk = verifiedChildLookupIds.slice(i, i + 10);
        progressQueries.push(
          getDocs(query(collection(db, 'courseProgress'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] }))
        );
        priorQueries.push(
          getDocs(query(collection(db, 'priorLearningRecognitions'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] as any[] }))
        );
      }
      const [progressSnaps, priorSnaps] = await Promise.all([
        Promise.all(progressQueries),
        Promise.all(priorQueries),
      ]);
      const seenProgressIds = new Set<string>();
      for (const snap of progressSnaps) {
        for (const d of snap?.docs || []) {
          if (seenProgressIds.has(d.id)) continue;
          seenProgressIds.add(d.id);
          const rec = { id: d.id, ...(d.data() || {}) };
          const sid = String(rec.studentId || '').trim();
          if (!sid) continue;
          const list = progressByChildId.get(sid) || [];
          list.push(rec);
          progressByChildId.set(sid, list);
        }
      }
      const seenPriorIds = new Set<string>();
      for (const snap of priorSnaps) {
        for (const d of snap?.docs || []) {
          if (seenPriorIds.has(d.id)) continue;
          seenPriorIds.add(d.id);
          const rec = { id: d.id, ...(d.data() || {}) };
          const sid = String(rec.studentId || '').trim();
          if (!sid) continue;
          const list = priorByChildId.get(sid) || [];
          list.push(rec);
          priorByChildId.set(sid, list);
        }
      }

      const childrenDetails = verifiedChildren.map((child) => {
        const isSchoolChild = isSchoolStudentRecord(child);
        const childName = String(child.fullName || child.studentName || child.name || 'Student');
        const childFbUid = String(child.firebaseUid || '').trim();
        const childCourseProgress = [
          ...(progressByChildId.get(child.id) || []),
          ...(childFbUid && childFbUid !== child.id ? progressByChildId.get(childFbUid) || [] : []),
        ];
        const childPriorLearning = [
          ...(priorByChildId.get(child.id) || []),
          ...(childFbUid && childFbUid !== child.id ? priorByChildId.get(childFbUid) || [] : []),
        ];
        const seriesResolution = resolveStudentSeriesBillingState({
          student: child,
          catalogPrograms: catalogById,
          courseProgressRecords: childCourseProgress,
          priorLearningRecords: childPriorLearning,
          teachingMode: String(child.deliveryType || child.teachingMode || ''),
        });
        const autoAdvanceEnabled = child.autoAdvanceToNextStage !== false;
        const childUserBilling = childFbUid ? childUserBillingMap.get(childFbUid) || null : null;
        const childSubCandidates = [
          subMap.get(`parent_${parentUid}_child_${child.id}`),
          ...(childFbUid ? [subMap.get(`parent_${parentUid}_child_${childFbUid}`), subMap.get(`student_${childFbUid}`)] : []),
          subMap.get(`student_${child.id}`),
          ...(subsByChildAlias.get(child.id) || []),
          ...(childFbUid ? subsByChildAlias.get(childFbUid) || [] : []),
        ].filter(Boolean);
        const childSub = selectPreferredStudentSubscription(childSubCandidates, now);
        const childSubCovered = isSubscriptionRecordCurrentlyCovered(childSub, now);
        const childUserBillingCovered = !isSchoolChild && isSubscriptionRecordCurrentlyCovered(childUserBilling, now);
        const childCovered =
          isSubscriptionRecordCurrentlyCovered(child, now) ||
          childSubCovered ||
          childUserBillingCovered;
        const childValidUntilIso =
          extractRecordPeriodEndIso(childSub) ||
          extractRecordPeriodEndIso(child) ||
          extractRecordPeriodEndIso(childUserBilling);
        const childAmountPaid = Math.max(0, Number(child.amountPaid ?? childSub?.amountPaid ?? childUserBilling?.amountPaid ?? 0));
        const childRestrictions = activeRestrictions.filter(
          (r) => r.targetAccountId === child.id || (child.firebaseUid && r.targetAccountId === String(child.firebaseUid))
        );
        const programmes: any[] = [];
        const seenKeys = new Set<string>();
        const claimUniqueKeys = (entry: Record<string, any>): boolean => {
          const keys = buildProgrammeDedupKeys(entry);
          if (keys.some((k) => seenKeys.has(k))) return false;
          keys.forEach((k) => seenKeys.add(k));
          return true;
        };

        const childEnrollments = allEnrollments.filter((enr) => {
          const ids = [enr.studentDocId, enr.studentId, enr.childId, enr.studentUid]
            .map((v) => String(v || '').trim())
            .filter(Boolean);
          return ids.includes(child.id) || (child.firebaseUid && ids.includes(String(child.firebaseUid)));
        });

        let hadAnyExplicitEnrolment = childEnrollments.length > 0;
        let excludedHistoricalCount = 0;

        for (const enr of childEnrollments) {
          if (isNonBillableOrHistoricalProgramme(enr, child, now)) {
            excludedHistoricalCount += 1;
            buildProgrammeDedupKeys({ ...enr, programmeEnrollmentId: enr.id }).forEach((k) => seenKeys.add(k));
            continue;
          }
          const progId = String(enr.programId || enr.id);
          const progName = String(enr.programTitle || enr.programName || enr.title || 'Enrolled Programme');
          if (!claimUniqueKeys({ ...enr, programmeEnrollmentId: enr.id, programId: progId, programTitle: progName })) {
            continue;
          }

          const billingSource = classifyProgrammeBillingSource(enr, child);
          const enrSub = subMap.get(`prog_enr_${enr.id}`) || null;
          const childCoversEnr = !enrSub && doesChildSubCoverProgramme(childSub, enr, now);
          const effectiveEnrSub = enrSub || (childCoversEnr ? childSub : null);
          const ovMeta = readOverrideMeta(effectiveEnrSub);
          const enrDeliveryMode = String(enr.deliveryType || enr.teachingMode || child.deliveryType || child.teachingMode || '').trim();
          const catalogFee = lookupCatalogFee(progId, progName, enrDeliveryMode);
          const feeResolved = resolveCanonicalProgrammeFee({
            record: enr,
            subscription: effectiveEnrSub,
            catalogFee,
            billingSource,
          });
          const contractFee = feeResolved.agreedFee;
          const rawEnrPaid = Number(enr.amountPaid ?? effectiveEnrSub?.amountPaid ?? 0);
          const amountPaid = rawEnrPaid > 0 ? rawEnrPaid : childCoversEnr ? childAmountPaid : 0;
          const paySt = String(enr.paymentStatus || '').toUpperCase();
          const isPaidFlag = paySt === 'PAID' || paySt === 'COMPLETED';
          const resolvedNextDueDate =
            resolveAuthoritativeNextDueDate({
              record: enr,
              subscription: effectiveEnrSub || childSub,
              childFallback: child,
            }) ||
            extractRecordPeriodEndIso(enr) ||
            extractRecordPeriodEndIso(effectiveEnrSub || childSub) ||
            childValidUntilIso;
          const resolvedPaidThrough =
            resolveAuthoritativeNextDueDate({
              record: enr,
              subscription: effectiveEnrSub,
              childFallback: childCoversEnr ? child : null,
            }) ||
            extractRecordPeriodEndIso(enr) ||
            extractRecordPeriodEndIso(effectiveEnrSub) ||
            (childCoversEnr ? childValidUntilIso : null);
          const validMs = resolvedPaidThrough ? new Date(resolvedPaidThrough).getTime() : NaN;
          const isCurrentlyCovered =
            (billingSource === 'PARENT_FUNDED' && feeResolved.isExplicitZero && contractFee === 0) ||
            (isPaidFlag && (!Number.isFinite(validMs) || validMs > nowMs)) ||
            isSubscriptionRecordCurrentlyCovered(enr, now) ||
            isSubscriptionRecordCurrentlyCovered(enrSub, now) ||
            childCoversEnr;
          const rem = resolveProgrammeRemainingBalance({
            contractFee,
            amountPaid,
            rawRemainingBalance:
              feeResolved.isCustomAgreement
                ? Math.max(0, contractFee - amountPaid)
                : (enr.remainingBalance ?? effectiveEnrSub?.remainingBalance),
            isPaid: isCurrentlyCovered,
            billingSource,
          });
          const displayStatus = resolveParentDisplayPaymentStatus({
            billingSource,
            isPaid: isCurrentlyCovered,
            amountPaid,
            remainingBalance: rem,
            rawStatus: paySt,
            nextDueDate: resolvedNextDueDate,
            now,
          });
          const allowLegacyChildTutorFallback =
            enr.tutorExplicitlyUnassigned !== true &&
            childEnrollments.length <= 1 &&
            (!Array.isArray(child.enrolledPrograms) || child.enrolledPrograms.length <= 1);
          const enrTutorId =
            enr.tutorExplicitlyUnassigned === true
              ? ''
              : String(
                  enr.tutorId ||
                    enr.assignedTutorId ||
                    (allowLegacyChildTutorFallback ? child.tutorId || child.assignedTutorId : '') ||
                    ''
                ).trim();
          const enrTutorName = enrTutorId
            ? resolveCleanTutorName(
                enr.tutorName ||
                  enr.assignedTutorName ||
                  (allowLegacyChildTutorFallback ? child.tutorName || child.assignedTutorName : ''),
                enrTutorId
              )
            : '';
          const enrDeliveryType =
            enrDeliveryMode.toUpperCase().includes('PRIVATE') ||
            enrDeliveryMode.toLowerCase().includes('1-on-1') ||
            enrDeliveryMode.toLowerCase().includes('mentorship')
              ? 'PRIVATE_MENTORSHIP'
              : 'PUBLIC_GROUP';
          const enrRawAssignments =
            enr.tutorExplicitlyUnassigned === true
              ? []
              : normalizeEnrolmentTutorEntries(
                  Array.isArray(enr.privateTutorAssignments) && enr.privateTutorAssignments.length > 0
                    ? enr.privateTutorAssignments
                    : Array.isArray(enr.tutorAssignments) && enr.tutorAssignments.length > 0
                      ? enr.tutorAssignments
                      : null,
                  enrTutorId
                    ? {
                        tutorId: enrTutorId,
                        tutorName: enrTutorName,
                        payoutRate:
                          enr.tutorPayoutRate ??
                          enr.privateTutorPayoutRate ??
                          (allowLegacyChildTutorFallback ? child.tutorPayoutRate : 0) ??
                          0,
                      }
                    : null,
                  contractFee
                ).map((entry) => ({
                  ...entry,
                  tutorName: resolveCleanTutorName(entry.tutorName, entry.tutorId) || entry.tutorName || entry.tutorId,
                  payoutRate: resolveEffectiveTutorPayoutRate(entry, contractFee),
                }));
          const enrDisplayTutorName =
            enrRawAssignments.length > 0
              ? formatAssignedTutorsDisplay(enrRawAssignments, enrTutorName)
              : enrTutorName;
          const enrTutorPayoutRate =
            enrRawAssignments.length > 0
              ? Math.round(enrRawAssignments.reduce((sum, e) => sum + (Number(e.payoutRate) || 0), 0) * 100) / 100
              : Number(
                  enr.tutorPayoutRate ??
                    enr.privateTutorPayoutRate ??
                    (allowLegacyChildTutorFallback ? child.tutorPayoutRate : 0) ??
                    0
                );

          programmes.push({
            id: `${child.id}::enr_${enr.id}`,
            programmeEnrollmentId: enr.id,
            programId: progId,
            programName: progName,
            billingSource,
            billedTo: billingSource === 'SCHOOL_FUNDED' ? 'SCHOOL' : billingSource === 'PARENT_FUNDED' ? 'PARENT' : billingSource,
            feeAmount: Math.max(0, contractFee),
            agreedFee: Math.max(0, contractFee),
            catalogFee,
            standardCatalogFee: feeResolved.standardCatalogFee,
            feeSource: feeResolved.feeSource,
            isCustomAgreement: feeResolved.isCustomAgreement,
            effectiveScope: feeResolved.effectiveScope,
            nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
            agreedFeeHistory: Array.isArray(enr.agreedFeeHistory) ? enr.agreedFeeHistory : [],
            negotiatedNotes: enr.negotiatedNotes || enr.feeAgreementNotes || null,
            amountPaid: Math.max(0, amountPaid),
            remainingBalance: billingSource === 'PARENT_FUNDED' ? Math.max(0, rem) : 0,
            status:
              billingSource === 'SCHOOL_FUNDED'
                ? 'SCHOOL_BILLED'
                : billingSource === 'COMPLIMENTARY'
                  ? 'EXEMPT'
                  : isCurrentlyCovered
                    ? 'PAID'
                    : isPartialStatus(paySt) || (amountPaid > 0 && rem > 0)
                      ? 'PARTIALLY_PAID'
                      : 'UNPAID',
            displayStatus,
            isPaid: billingSource === 'PARENT_FUNDED' ? isCurrentlyCovered : billingSource === 'COMPLIMENTARY',
            isEligibleForManualPayment: billingSource === 'PARENT_FUNDED' && (!isCurrentlyCovered || rem > 0),
            paidThrough: resolvedPaidThrough,
            nextDueDate: resolvedNextDueDate,
            durationWeeks: Number(enr.durationWeeks || effectiveEnrSub?.durationWeeks || child.durationWeeks || 4),
            cycle: String(enr.cycle || enr.billingCycle || effectiveEnrSub?.billingCycle || child.cycle || 'monthly'),
            deliveryType: enrDeliveryType,
            teachingMode: enrDeliveryMode,
            tutorId: enrRawAssignments[0]?.tutorId || enrTutorId,
            tutorName: enrDisplayTutorName,
            privateTutorAssignments: enrRawAssignments,
            assignedTutorIds: enrRawAssignments.map((e) => e.tutorId),
            tutorPayoutRate: Number.isFinite(enrTutorPayoutRate) ? enrTutorPayoutRate : 0,
            requiresTutorAssignment:
              Boolean(enr.requiresTutorAssignment) ||
              (enrDeliveryType === 'PRIVATE_MENTORSHIP' && (!(enrRawAssignments[0]?.tutorId || enrTutorId) || enrTutorPayoutRate <= 0)),
            ...ovMeta,
          });
        }

        const structuredEnrolledPrograms = hasStructuredEmbeddedEnrollments(child.enrolledPrograms)
          ? (child.enrolledPrograms as any[]).filter((ep: any) => ep && typeof ep === 'object')
          : [];
        if (structuredEnrolledPrograms.length > 0) {
          hadAnyExplicitEnrolment = true;
          structuredEnrolledPrograms.forEach((ep: any, idx: number) => {
            if (isNonBillableOrHistoricalProgramme(ep, child, now)) {
              excludedHistoricalCount += 1;
              buildProgrammeDedupKeys(ep).forEach((k) => seenKeys.add(k));
              return;
            }
            const progId = String(ep.programId || ep.id || `prog_${idx}`);
            const progName = String(ep.title || ep.programName || ep.name || 'Programme');
            if (!claimUniqueKeys({ ...ep, programId: progId, programTitle: progName })) return;

            const billingSource = classifyProgrammeBillingSource(ep, child);
            const ovMeta = readOverrideMeta(childSub);
            const epDeliveryMode = String(ep.deliveryType || ep.teachingMode || child.deliveryType || child.teachingMode || '').trim();
            const catalogFee = lookupCatalogFee(progId, progName, epDeliveryMode);
            const feeResolved = resolveCanonicalProgrammeFee({
              record: ep,
              subscription: !isSchoolChild ? childSub : null,
              legacyFallbackRecord: !isSchoolChild ? child : null,
              catalogFee,
              billingSource,
            });
            const contractFee = feeResolved.agreedFee;
            const epCoveredByChildSub = !isSchoolChild && doesChildSubCoverProgramme(childSub, ep, now);
            const rawEpPaid = Number(ep.amountPaid ?? 0);
            const amountPaid = rawEpPaid > 0 ? rawEpPaid : epCoveredByChildSub ? childAmountPaid : 0;
            const paySt = String(ep.paymentStatus || ep.status || '').toUpperCase();
            const isPaid =
              (billingSource === 'PARENT_FUNDED' && feeResolved.isExplicitZero && contractFee === 0) ||
              paySt === 'PAID' ||
              paySt === 'COMPLETED' ||
              isSubscriptionRecordCurrentlyCovered(ep, now) ||
              epCoveredByChildSub ||
              (!isSchoolChild && !childSub && childCovered);
            const rem = resolveProgrammeRemainingBalance({
              contractFee,
              amountPaid,
              rawRemainingBalance:
                feeResolved.isCustomAgreement ? Math.max(0, contractFee - amountPaid) : ep.remainingBalance,
              isPaid,
              billingSource,
            });
            const epNextDueDate =
              resolveAuthoritativeNextDueDate({
                record: ep,
                subscription: childSub,
                childFallback: child,
              }) ||
              extractRecordPeriodEndIso(ep) ||
              childValidUntilIso;
            const epPaidThrough =
              resolveAuthoritativeNextDueDate({
                record: ep,
                subscription: epCoveredByChildSub ? childSub : null,
                childFallback: epCoveredByChildSub || !isSchoolChild ? child : null,
              }) ||
              extractRecordPeriodEndIso(ep) ||
              (epCoveredByChildSub || !isSchoolChild ? childValidUntilIso : null);
            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource,
              isPaid,
              amountPaid,
              remainingBalance: rem,
              rawStatus: paySt,
              nextDueDate: epNextDueDate,
              now,
            });
            const allowEpLegacyTutorFallback =
              ep.tutorExplicitlyUnassigned !== true &&
              structuredEnrolledPrograms.length <= 1 &&
              childEnrollments.length === 0;
            const epTutorId =
              ep.tutorExplicitlyUnassigned === true
                ? ''
                : String(
                    ep.tutorId ||
                      ep.assignedTutorId ||
                      (allowEpLegacyTutorFallback ? child.tutorId || child.assignedTutorId : '') ||
                      ''
                  ).trim();
            const epTutorName = epTutorId
              ? resolveCleanTutorName(
                  ep.tutorName ||
                    ep.assignedTutorName ||
                    (allowEpLegacyTutorFallback ? child.tutorName || child.assignedTutorName : ''),
                  epTutorId
                )
              : '';
            const epDeliveryType =
              epDeliveryMode.toUpperCase().includes('PRIVATE') ||
              epDeliveryMode.toLowerCase().includes('1-on-1') ||
              epDeliveryMode.toLowerCase().includes('mentorship')
                ? 'PRIVATE_MENTORSHIP'
                : 'PUBLIC_GROUP';
            const epRawAssignments =
              ep.tutorExplicitlyUnassigned === true
                ? []
                : normalizeEnrolmentTutorEntries(
                    Array.isArray(ep.privateTutorAssignments) && ep.privateTutorAssignments.length > 0
                      ? ep.privateTutorAssignments
                      : Array.isArray(ep.tutorAssignments) && ep.tutorAssignments.length > 0
                        ? ep.tutorAssignments
                        : null,
                    epTutorId
                      ? {
                          tutorId: epTutorId,
                          tutorName: epTutorName,
                          payoutRate:
                            ep.tutorPayoutRate ??
                            ep.privateTutorPayoutRate ??
                            (allowEpLegacyTutorFallback ? child.tutorPayoutRate : 0) ??
                            0,
                        }
                      : null,
                    contractFee
                  ).map((entry) => ({
                    ...entry,
                    tutorName: resolveCleanTutorName(entry.tutorName, entry.tutorId) || entry.tutorName || entry.tutorId,
                    payoutRate: resolveEffectiveTutorPayoutRate(entry, contractFee),
                  }));
            const epDisplayTutorName =
              epRawAssignments.length > 0
                ? formatAssignedTutorsDisplay(epRawAssignments, epTutorName)
                : epTutorName;
            const epTutorPayoutRate =
              epRawAssignments.length > 0
                ? Math.round(epRawAssignments.reduce((sum, e) => sum + (Number(e.payoutRate) || 0), 0) * 100) / 100
                : Number(
                    ep.tutorPayoutRate ??
                      ep.privateTutorPayoutRate ??
                      (allowEpLegacyTutorFallback ? child.tutorPayoutRate : 0) ??
                      0
                  );

            programmes.push({
              id: `${child.id}::${progId}`,
              programmeEnrollmentId: ep.programmeEnrollmentId || null,
              programId: progId,
              programName: progName,
              billingSource,
              billedTo: billingSource === 'SCHOOL_FUNDED' ? 'SCHOOL' : billingSource === 'PARENT_FUNDED' ? 'PARENT' : billingSource,
              feeAmount: Math.max(0, contractFee),
              agreedFee: Math.max(0, contractFee),
              catalogFee,
              standardCatalogFee: feeResolved.standardCatalogFee,
              feeSource: feeResolved.feeSource,
              isCustomAgreement: feeResolved.isCustomAgreement,
              effectiveScope: feeResolved.effectiveScope,
              nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
              agreedFeeHistory: Array.isArray(ep.agreedFeeHistory) ? ep.agreedFeeHistory : [],
              negotiatedNotes: ep.negotiatedNotes || ep.feeAgreementNotes || null,
              amountPaid: Math.max(0, amountPaid),
              remainingBalance: billingSource === 'PARENT_FUNDED' ? Math.max(0, rem) : 0,
              status:
                billingSource === 'SCHOOL_FUNDED'
                  ? 'SCHOOL_BILLED'
                  : billingSource === 'COMPLIMENTARY'
                    ? 'EXEMPT'
                    : isPaid
                      ? 'PAID'
                      : isPartialStatus(paySt) || (amountPaid > 0 && rem > 0)
                        ? 'PARTIALLY_PAID'
                        : 'UNPAID',
              displayStatus,
              isPaid: billingSource === 'PARENT_FUNDED' ? isPaid : billingSource === 'COMPLIMENTARY',
              isEligibleForManualPayment: billingSource === 'PARENT_FUNDED' && (!isPaid || rem > 0),
              paidThrough: epPaidThrough,
              nextDueDate: epNextDueDate,
              durationWeeks: Number(ep.durationWeeks || child.durationWeeks || 4),
              cycle: String(ep.cycle || child.cycle || 'monthly'),
              deliveryType: epDeliveryType,
              teachingMode: epDeliveryMode,
              tutorId: epRawAssignments[0]?.tutorId || epTutorId,
              tutorName: epDisplayTutorName,
              privateTutorAssignments: epRawAssignments,
              assignedTutorIds: epRawAssignments.map((e) => e.tutorId),
              tutorPayoutRate: Number.isFinite(epTutorPayoutRate) ? epTutorPayoutRate : 0,
              requiresTutorAssignment:
                epDeliveryType === 'PRIVATE_MENTORSHIP' && (!(epRawAssignments[0]?.tutorId || epTutorId) || epTutorPayoutRate <= 0),
              ...ovMeta,
            });
          });
        }

        // 2b. Surface any additional active configured programmes from seriesResolution
        //     (e.g. a child enrolled in 2 distinct programmes where one only lives in selectedProgramIds)
        const childIsExplicitlyArchivedOrHistorical =
          child.archived === true ||
          child.isArchived === true ||
          child.isHistorical === true ||
          child.historical === true ||
          child.isActive === false ||
          child.billingActivated === false ||
          child.completed === true ||
          child.isCompleted === true;
        if (!childIsExplicitlyArchivedOrHistorical) {
          const completedStageIdSet = new Set(seriesResolution.allCompletedStageIds || []);
          const coveredMultiStageSeriesIds = new Set<string>();
          for (const existingProg of programmes) {
            const pPathway = seriesResolution.pathwayByProgramId.get(String(existingProg.programId || '').trim());
            if (pPathway?.isMultiStageSeries) {
              coveredMultiStageSeriesIds.add(pPathway.seriesId);
            }
          }
          const activeTargets = resolveActiveBillableProgrammesFromSeriesState(seriesResolution);
          const allowSingleTargetChildFallback = programmes.length === 0 && activeTargets.length <= 1;
          for (const target of activeTargets) {
            if (!target.programId) continue;
            if (completedStageIdSet.has(target.programId)) continue;
            if (target.isMultiStageSeries && target.seriesId && coveredMultiStageSeriesIds.has(target.seriesId)) {
              continue;
            }
            if (!claimUniqueKeys({ programId: target.programId, programTitle: target.title })) {
              continue;
            }
            if (target.isMultiStageSeries && target.seriesId) {
              coveredMultiStageSeriesIds.add(target.seriesId);
            }
            const billingSource = classifyProgrammeBillingSource(null, child);
            const isTargetSchool = billingSource === 'SCHOOL_FUNDED';
            const ovMeta = readOverrideMeta(childSub);
            const targetDeliveryMode = String(child.deliveryType || child.teachingMode || '').trim();
            const targetCatalogFee =
              lookupCatalogFee(target.programId, target.title, targetDeliveryMode) ||
              Math.max(0, Number(target.catalogFee || 0));
            const feeResolved = allowSingleTargetChildFallback
              ? resolveCanonicalProgrammeFee({
                  record: child,
                  subscription: childSub,
                  legacyFallbackRecord: !isTargetSchool ? childUserBilling : null,
                  catalogFee: targetCatalogFee,
                  billingSource,
                })
              : {
                  agreedFee: targetCatalogFee,
                  standardCatalogFee: targetCatalogFee,
                  feeSource: 'CATALOG' as const,
                  isCustomAgreement: false,
                  isExplicitZero: false,
                  effectiveScope: 'CURRENT_PERIOD' as const,
                  nextPeriodAgreedFee: null,
                };
            const contractFee = feeResolved.agreedFee;
            const targetCoveredByChildSub =
              !isTargetSchool &&
              doesChildSubCoverProgramme(childSub, { programId: target.programId, programTitle: target.title }, now);
            const amountPaid = isTargetSchool ? 0 : allowSingleTargetChildFallback || targetCoveredByChildSub ? childAmountPaid : 0;
            const paySt = String(childSub?.status || child.paymentStatus || childUserBilling?.status || '').toUpperCase();
            const isPaid =
              !isTargetSchool &&
              ((feeResolved.isExplicitZero && contractFee === 0) ||
                paySt === 'PAID' ||
                targetCoveredByChildSub ||
                isSubscriptionRecordCurrentlyCovered(child, now) ||
                (allowSingleTargetChildFallback && (isSubscriptionRecordCurrentlyCovered(childSub, now) || childUserBillingCovered)));
            const rem = resolveProgrammeRemainingBalance({
              contractFee,
              amountPaid,
              rawRemainingBalance:
                allowSingleTargetChildFallback
                  ? feeResolved.isCustomAgreement
                    ? Math.max(0, contractFee - amountPaid)
                    : (childSub?.remainingBalance ?? child.remainingBalance ?? childUserBilling?.remainingBalance)
                  : undefined,
              isPaid,
              billingSource,
            });
            const targetNextDueDate =
              resolveAuthoritativeNextDueDate({
                record: child,
                subscription: targetCoveredByChildSub || allowSingleTargetChildFallback ? childSub : null,
                childFallback: child,
              }) || childValidUntilIso;
            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource,
              isPaid,
              amountPaid,
              remainingBalance: rem,
              rawStatus: paySt,
              nextDueDate: targetNextDueDate,
              now,
            });
            const targetDeliveryType =
              targetDeliveryMode.toUpperCase().includes('PRIVATE') ||
              targetDeliveryMode.toLowerCase().includes('1-on-1') ||
              targetDeliveryMode.toLowerCase().includes('mentorship')
                ? 'PRIVATE_MENTORSHIP'
                : 'PUBLIC_GROUP';

            programmes.push({
              id: `${child.id}::${target.programId}`,
              programmeEnrollmentId: null,
              programId: target.programId,
              programName: target.title,
              billingSource,
              billedTo: billingSource === 'SCHOOL_FUNDED' ? 'SCHOOL' : billingSource === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : 'PARENT',
              feeAmount: Math.max(0, contractFee),
              agreedFee: Math.max(0, contractFee),
              catalogFee: targetCatalogFee,
              standardCatalogFee: feeResolved.standardCatalogFee,
              feeSource: feeResolved.feeSource,
              isCustomAgreement: feeResolved.isCustomAgreement,
              effectiveScope: feeResolved.effectiveScope,
              nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
              agreedFeeHistory: allowSingleTargetChildFallback && Array.isArray(child.agreedFeeHistory) ? child.agreedFeeHistory : [],
              negotiatedNotes: allowSingleTargetChildFallback ? child.negotiatedNotes || child.feeAgreementNotes || null : null,
              amountPaid: Math.max(0, amountPaid),
              remainingBalance: billingSource === 'PARENT_FUNDED' ? Math.max(0, rem) : 0,
              status:
                billingSource === 'SCHOOL_FUNDED'
                  ? 'SCHOOL_BILLED'
                  : billingSource === 'COMPLIMENTARY'
                    ? 'EXEMPT'
                    : isPaid
                      ? 'PAID'
                      : isPartialStatus(paySt) || (amountPaid > 0 && rem > 0)
                        ? 'PARTIALLY_PAID'
                        : 'UNPAID',
              displayStatus,
              isPaid: billingSource === 'PARENT_FUNDED' ? isPaid : billingSource === 'COMPLIMENTARY',
              isEligibleForManualPayment: billingSource === 'PARENT_FUNDED' && (!isPaid || rem > 0),
              paidThrough: isPaid ? childValidUntilIso : null,
              nextDueDate: targetNextDueDate,
              durationWeeks: Number(childSub?.durationWeeks || child.durationWeeks || childUserBilling?.durationWeeks || 4),
              cycle: String(childSub?.billingCycle || child.cycle || childUserBilling?.cycle || 'monthly'),
              deliveryType: targetDeliveryType,
              teachingMode: targetDeliveryMode,
              tutorId: allowSingleTargetChildFallback ? String(child.tutorId || child.assignedTutorId || '').trim() : '',
              tutorName: allowSingleTargetChildFallback
                ? resolveCleanTutorName(child.tutorName || child.assignedTutorName, child.tutorId || child.assignedTutorId)
                : '',
              privateTutorAssignments: [],
              assignedTutorIds: [],
              tutorPayoutRate: allowSingleTargetChildFallback ? Number(child.tutorPayoutRate || 0) : 0,
              requiresTutorAssignment: targetDeliveryType === 'PRIVATE_MENTORSHIP' && !allowSingleTargetChildFallback,
              ...ovMeta,
            });
          }
        }

        if (
          programmes.length === 0 &&
          shouldSynthesizeActiveConfiguredProgramme({
            hadAnyStructuredExplicitEnrolment: hadAnyExplicitEnrolment,
            childIsNonBillableOrHistorical: isNonBillableOrHistoricalProgramme(child, child, now),
            activeStageId: seriesResolution.primaryBillableStage?.programId || null,
            activeStageName: seriesResolution.primaryBillableStage?.title || null,
            child,
            completedIds: new Set(seriesResolution.allCompletedStageIds || []),
            historicalDedupKeys: seenKeys,
          })
        ) {
          const coreProgId = String(
            seriesResolution.primaryBillableStage?.programId ||
              child.currentBillableProgramId ||
              child.currentProgramId ||
              child.programId ||
              (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : '') ||
              'core_program'
          );
          const coreName = String(
            seriesResolution.primaryBillableStage?.title ||
              child.currentBillableProgramTitle ||
              child.programTitle ||
              child.programName ||
              child.plan ||
              child.track ||
              'Academy Track'
          );
          const billingSource = classifyProgrammeBillingSource(null, child);
          const isCoreSchool = billingSource === 'SCHOOL_FUNDED';
          const ovMeta = readOverrideMeta(childSub);
          const coreDeliveryMode = String(child.deliveryType || child.teachingMode || '').trim();
          const catalogFee =
            lookupCatalogFee(coreProgId, coreName, coreDeliveryMode) ||
            Math.max(0, Number(seriesResolution.primaryBillableStage?.fee || 0));
          const feeResolved = resolveCanonicalProgrammeFee({
            record: child,
            subscription: childSub,
            legacyFallbackRecord: !isCoreSchool ? childUserBilling : null,
            catalogFee,
            billingSource,
          });
          const contractFee = feeResolved.agreedFee;
          const amountPaid = isCoreSchool ? 0 : childAmountPaid;
          const paySt = String(childSub?.status || child.paymentStatus || childUserBilling?.status || '').toUpperCase();
          const isPaid =
            !isCoreSchool &&
            ((feeResolved.isExplicitZero && contractFee === 0) ||
              paySt === 'PAID' ||
              isSubscriptionRecordCurrentlyCovered(childSub, now) ||
              isSubscriptionRecordCurrentlyCovered(child, now) ||
              childUserBillingCovered);
          const rem = resolveProgrammeRemainingBalance({
            contractFee,
            amountPaid,
            rawRemainingBalance:
              feeResolved.isCustomAgreement
                ? Math.max(0, contractFee - amountPaid)
                : (childSub?.remainingBalance ?? child.remainingBalance ?? childUserBilling?.remainingBalance),
            isPaid,
            billingSource,
          });
          const displayStatus = resolveParentDisplayPaymentStatus({
            billingSource,
            isPaid,
            amountPaid,
            remainingBalance: rem,
            rawStatus: paySt,
            nextDueDate: childValidUntilIso,
            now,
          });

          programmes.push({
            id: `${child.id}::core_program`,
            programmeEnrollmentId: null,
            programId: coreProgId,
            programName: coreName,
            billingSource,
            billedTo: billingSource === 'SCHOOL_FUNDED' ? 'SCHOOL' : billingSource === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : 'PARENT',
            feeAmount: Math.max(0, contractFee),
            agreedFee: Math.max(0, contractFee),
            catalogFee,
            standardCatalogFee: feeResolved.standardCatalogFee,
            feeSource: feeResolved.feeSource,
            isCustomAgreement: feeResolved.isCustomAgreement,
            effectiveScope: feeResolved.effectiveScope,
            nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
            agreedFeeHistory: Array.isArray(child.agreedFeeHistory) ? child.agreedFeeHistory : [],
            negotiatedNotes: child.negotiatedNotes || child.feeAgreementNotes || null,
            amountPaid: Math.max(0, amountPaid),
            remainingBalance: billingSource === 'PARENT_FUNDED' ? Math.max(0, rem) : 0,
            status:
              billingSource === 'SCHOOL_FUNDED'
                ? 'SCHOOL_BILLED'
                : billingSource === 'COMPLIMENTARY'
                  ? 'EXEMPT'
                  : isPaid
                    ? 'PAID'
                    : isPartialStatus(paySt) || (amountPaid > 0 && rem > 0)
                      ? 'PARTIALLY_PAID'
                      : 'UNPAID',
            displayStatus,
            isPaid: billingSource === 'PARENT_FUNDED' ? isPaid : billingSource === 'COMPLIMENTARY',
            isEligibleForManualPayment: billingSource === 'PARENT_FUNDED' && (!isPaid || rem > 0),
            paidThrough: childValidUntilIso,
            nextDueDate:
              resolveAuthoritativeNextDueDate({
                record: child,
                subscription: childSub,
                childFallback: child,
              }) || childValidUntilIso,
            durationWeeks: Number(childSub?.durationWeeks || child.durationWeeks || childUserBilling?.durationWeeks || 4),
            cycle: String(childSub?.billingCycle || child.cycle || childUserBilling?.cycle || 'monthly'),
            teachingMode: coreDeliveryMode,
            tutorId: String(child.tutorId || child.assignedTutorId || '').trim(),
            tutorName: resolveCleanTutorName(child.tutorName || child.assignedTutorName, child.tutorId || child.assignedTutorId),
            ...ovMeta,
          });
        } else if (
          isSchoolChild &&
          !programmes.some((p) => p.billingSource === 'SCHOOL_FUNDED') &&
          classifyProgrammeBillingSource(null, child) === 'SCHOOL_FUNDED' &&
          !child.billingSourceSetByAdmin &&
          !programmes.some((p) => !p.programmeEnrollmentId)
        ) {
          const coreName = String(child.programTitle || child.programName || child.plan || child.track || 'School Programme');
          const coreProgId = String(child.programId || 'school_core');
          programmes.unshift({
            id: `${child.id}::school_core`,
            programmeEnrollmentId: null,
            programId: coreProgId,
            programName: coreName,
            billingSource: 'SCHOOL_FUNDED',
            billedTo: 'SCHOOL',
            feeAmount: resolveProgrammeContractFee(child),
            agreedFee: resolveProgrammeContractFee(child),
            catalogFee: lookupCatalogFee(coreProgId, coreName, child.deliveryType || child.teachingMode),
            standardCatalogFee: lookupCatalogFee(coreProgId, coreName, child.deliveryType || child.teachingMode),
            feeSource: 'SCHOOL_FUNDED',
            isCustomAgreement: false,
            amountPaid: 0,
            remainingBalance: 0,
            status: 'SCHOOL_BILLED',
            displayStatus: 'SCHOOL_BILLED',
            isPaid: false,
            isEligibleForManualPayment: false,
            paidThrough: null,
            nextDueDate: null,
            durationWeeks: 12,
            cycle: 'termly',
            tutorName: resolveCleanTutorName(child.tutorName || child.assignedTutorName, child.tutorId || child.assignedTutorId),
          });
        }

        // Apply series-aware current-stage billing & automatic cycle/completion rollover
        const resolvedProgrammes: any[] = [];
        const claimedResolvedSeries = new Set<string>();
        const claimedResolvedProgramIds = new Set<string>();
        for (const rawProg of programmes) {
          const rollover = evaluateAutomaticSeriesBillingRollover({
            entryProgramId: String(rawProg.programId || ''),
            entryIsPaid: Boolean(rawProg.isPaid),
            entryPaidThroughIso: rawProg.paidThrough || rawProg.nextDueDate || null,
            autoAdvanceEnabled,
            seriesResolution,
            now,
          });
          const pathway = rollover.pathway;
          if (pathway?.isMultiStageSeries && claimedResolvedSeries.has(pathway.seriesId)) {
            continue;
          }
          let finalProg = { ...rawProg };
          if (rollover.shouldSwitch && rollover.targetStage) {
            const target = rollover.targetStage;
            if (rollover.reason === 'BILLING_CYCLE_ARRIVED' || rollover.reason === 'STAGE_COMPLETED') {
              const nextFee =
                typeof rawProg.nextPeriodAgreedFee === 'number' && rawProg.nextPeriodAgreedFee >= 0
                  ? rawProg.nextPeriodAgreedFee
                  : Math.max(0, Number(target.fee || 0));
              finalProg = {
                ...rawProg,
                programId: target.programId,
                programName: target.title,
                feeAmount: nextFee,
                agreedFee: nextFee,
                catalogFee: target.fee,
                standardCatalogFee: target.fee,
                amountPaid: 0,
                remainingBalance: rawProg.billingSource === 'PARENT_FUNDED' ? nextFee : 0,
                status:
                  rawProg.billingSource === 'SCHOOL_FUNDED'
                    ? 'SCHOOL_BILLED'
                    : rawProg.billingSource === 'COMPLIMENTARY'
                      ? 'EXEMPT'
                      : nextFee === 0
                        ? 'PAID'
                        : 'UNPAID',
                displayStatus:
                  rawProg.billingSource === 'SCHOOL_FUNDED'
                    ? 'SCHOOL_BILLED'
                    : rawProg.billingSource === 'COMPLIMENTARY'
                      ? 'EXEMPT'
                      : nextFee === 0
                        ? 'PAID'
                        : 'UNPAID',
                isPaid: rawProg.billingSource === 'COMPLIMENTARY' || (rawProg.billingSource === 'PARENT_FUNDED' && nextFee === 0),
                isEligibleForManualPayment: rawProg.billingSource === 'PARENT_FUNDED' && nextFee > 0,
                autoTransitionedFromStage: {
                  programId: rawProg.programId,
                  programName: rawProg.programName,
                  reason: rollover.reason,
                },
              };
            } else {
              const stageFee =
                rawProg.isCustomAgreement && Number(rawProg.agreedFee || 0) >= 0
                  ? Number(rawProg.agreedFee || 0)
                  : Math.max(0, Number(target.fee || rawProg.feeAmount || 0));
              const paidAmt = Math.max(0, Number(rawProg.amountPaid || 0));
              const nextRem = rawProg.billingSource === 'PARENT_FUNDED' && !rawProg.isPaid ? Math.max(0, stageFee - paidAmt) : 0;
              finalProg = {
                ...rawProg,
                programId: target.programId,
                programName: target.title,
                feeAmount: stageFee,
                agreedFee: stageFee,
                catalogFee: target.fee,
                standardCatalogFee: target.fee,
                remainingBalance: nextRem,
                autoTransitionedFromStage: {
                  programId: rawProg.programId,
                  programName: rawProg.programName,
                  reason: rollover.reason,
                },
              };
            }
          }

          if (
            !pathway?.isMultiStageSeries &&
            seriesResolution.completedInfo.completedIds.has(String(finalProg.programId || '')) &&
            programmes.length > 1
          ) {
            excludedHistoricalCount += 1;
            continue;
          }

          if (claimedResolvedProgramIds.has(String(finalProg.programId || ''))) {
            continue;
          }
          claimedResolvedProgramIds.add(String(finalProg.programId || ''));
          if (pathway?.isMultiStageSeries) {
            claimedResolvedSeries.add(pathway.seriesId);
          }

          const effectiveNext = rollover.nextAfterTargetStage || pathway?.nextStage || null;
          resolvedProgrammes.push({
            ...finalProg,
            enrolledSeriesId: pathway?.seriesId || null,
            enrolledSeriesTitle: pathway?.seriesTitle || null,
            isMultiStageSeries: Boolean(pathway?.isMultiStageSeries),
            currentStageIndex: pathway?.currentStageIndex || 0,
            totalStages: pathway?.totalStages || 0,
            completedStagesCount: pathway?.completedCount || 0,
            completedStages: pathway
              ? pathway.completedStages.map((s) => ({
                  programId: s.programId,
                  title: s.title,
                  source: s.completionSource,
                  label: s.completionLabel,
                  completedAt: s.completedAt,
                }))
              : [],
            nextStageProgramId: effectiveNext?.programId || null,
            nextStageTitle: effectiveNext?.title || null,
            nextStageFee: effectiveNext ? effectiveNext.fee : null,
            autoAdvanceToNextStage: autoAdvanceEnabled,
          });
        }

        const finalProgrammes = resolvedProgrammes.length > 0 ? resolvedProgrammes : programmes;
        const childCompletedStagesSummary = seriesResolution.allCompletedStageIds.map((pid) => {
          const cat = catalogById.get(pid);
          const meta = seriesResolution.completedInfo.metaByProgramId.get(pid);
          return {
            programId: pid,
            title: String(cat?.title || cat?.name || pid),
            source: meta?.source || 'ADMIN',
            label: meta?.label || 'Completed',
            completedAt: meta?.completedAt || null,
          };
        });

        const childParentBalance = finalProgrammes
          .filter((p) => p.billingSource === 'PARENT_FUNDED' && !p.isPaid)
          .reduce((acc, p) => acc + Number(p.remainingBalance || 0), 0);
        const childOvMeta = readOverrideMeta(childSub);
        const selectedCatalogTitles = Array.isArray(child.selectedProgramIds)
          ? child.selectedProgramIds
              .map((pid: any) => {
                const cat = catalogById.get(String(pid || '').trim());
                return String(cat?.title || cat?.name || '').trim();
              })
              .filter(Boolean)
          : [];
        const resolvedChildProgramTitle =
          (finalProgrammes[0]?.programName && finalProgrammes[0]?.programName !== 'Academy Track'
            ? finalProgrammes[0].programName
            : '') ||
          seriesResolution.primaryBillableStage?.title ||
          String(
            child.currentBillableProgramTitle ||
              child.programTitle ||
              child.programName ||
              child.track ||
              ''
          ).trim() ||
          (selectedCatalogTitles.length > 0 ? selectedCatalogTitles.join(', ') : '') ||
          finalProgrammes[0]?.programName ||
          'Not configured';
        const resolvedChildTutorId = String(
          child.tutorId || child.assignedTutorId || child.staffId || child.instructorId || finalProgrammes[0]?.tutorId || ''
        ).trim();
        const resolvedChildTutorName = resolveCleanTutorName(
          child.tutorName || child.assignedTutorName || finalProgrammes[0]?.tutorName,
          resolvedChildTutorId
        );
        const resolvedChildDeliveryType = String(
          child.deliveryType ||
            (String(child.teachingMode || '').toUpperCase().includes('PRIVATE')
              ? 'PRIVATE_MENTORSHIP'
              : String(child.teachingMode || '').toUpperCase().includes('SCHOOL')
                ? 'SCHOOL_COHORT'
                : 'PUBLIC_GROUP')
        ).trim();
        const resolvedChildTeachingMode = String(
          child.teachingMode ||
            (resolvedChildDeliveryType === 'PRIVATE_MENTORSHIP'
              ? 'Private 1-on-1 Mentorship'
              : resolvedChildDeliveryType === 'SCHOOL_COHORT'
                ? 'School Cohort'
                : 'Public Group Class')
        ).trim();
        const childEarliestDueDate =
          resolveEarliestPayableDueDate(
            finalProgrammes.map((p) => ({
              billingSource: p.billingSource,
              nextDueDate: p.nextDueDate,
              status: p.status,
              amount: p.remainingBalance,
            }))
          ) ||
          (!isSchoolChild
            ? extractRecordPeriodEndIso(child) ||
              plainIso(child.nextDueDate) ||
              extractRecordPeriodEndIso(childSub) ||
              plainIso(childSub?.nextDueDate)
            : null);

        return {
          childId: child.id,
          firebaseUid: child.firebaseUid ? String(child.firebaseUid) : null,
          childName,
          username: String(child.username || ''),
          className: String(child.class || child.grade || ''),
          isSchoolStudent: isSchoolChild,
          schoolId: isSchoolChild ? String(child.schoolId || '') : '',
          schoolName: isSchoolChild ? String(child.schoolName || 'Affiliated School') : '',
          currentProgramTitle: resolvedChildProgramTitle,
          enrolledSeriesId: seriesResolution.primarySeriesPathway?.seriesId || null,
          enrolledSeriesTitle: seriesResolution.primarySeriesPathway?.seriesTitle || null,
          currentBillableStageId: seriesResolution.primaryBillableStage?.programId || finalProgrammes[0]?.programId || null,
          currentBillableStageTitle: seriesResolution.primaryBillableStage?.title || finalProgrammes[0]?.programName || null,
          currentBillableStageFee: seriesResolution.primaryBillableStage?.fee ?? finalProgrammes[0]?.feeAmount ?? null,
          nextScheduledStageId: seriesResolution.primarySeriesPathway?.nextStage?.programId || null,
          nextScheduledStageTitle: seriesResolution.primarySeriesPathway?.nextStage?.title || null,
          nextScheduledStageFee: seriesResolution.primarySeriesPathway?.nextStage?.fee ?? null,
          autoAdvanceToNextStage: autoAdvanceEnabled,
          completedProgramIds: seriesResolution.allCompletedStageIds,
          completedStages: childCompletedStagesSummary,
          seriesPathways: seriesResolution.seriesPathways,
          tutorId: resolvedChildTutorId,
          tutorName: resolvedChildTutorName,
          deliveryType: resolvedChildDeliveryType,
          teachingMode: resolvedChildTeachingMode,
          selectedProgramIds: Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds : [],
          optionalProgramIds: Array.isArray(child.optionalProgramIds) ? child.optionalProgramIds : [],
          pathwayConfigured: Boolean(
            (Array.isArray(child.selectedProgramIds) && child.selectedProgramIds.length > 0) ||
              finalProgrammes.length > 0 ||
              resolvedChildProgramTitle !== 'Not configured'
          ),
          excludedHistoricalCount,
          earliestNextDueDate: childEarliestDueDate,
          accessStatus: String(child.portalAccessStatus || child.status || 'ACTIVE'),
          subscriptionStatus: String(
            isSchoolChild
              ? 'SCHOOL_BILLED'
              : childCovered
                ? 'ACTIVE'
                : childSub?.status || child.paymentStatus || 'UNPAID'
          ),
          activeRestrictionsCount: childRestrictions.length,
          activeRestrictions: childRestrictions,
          ...childOvMeta,
          programmes: finalProgrammes,
          parentPayableBalance: Number(childParentBalance.toFixed(2)),
        };
      });

      const payableSummary = computeParentPayableSummary(childrenDetails);
      const allParentProgrammes = childrenDetails.flatMap((c: any) =>
        (c.programmes || []).map((p: any) => ({
          billingSource: p.billingSource,
          nextDueDate: p.nextDueDate,
          status: p.status,
          amount: p.remainingBalance,
        }))
      );
      const earliestNextDueDate =
        resolveEarliestPayableDueDate(allParentProgrammes) ||
        resolveEarliestPayableDueDate(
          childrenDetails
            .filter((c: any) => !c.isSchoolStudent && c.earliestNextDueDate)
            .map((c: any) => ({
              billingSource: 'PARENT_FUNDED',
              nextDueDate: c.earliestNextDueDate,
              status: c.subscriptionStatus,
              amount: c.parentPayableBalance,
            }))
        );

      return {
        accountType: 'PARENT',
        account: {
          id: parentUid,
          name: parentName,
          email: parentEmail,
          phone: String(parentUser.phone || parentProfile.phone || ''),
          status: String(parentUser.accountStatus || parentUser.status || 'ACTIVE'),
          billingStatus: String(parentUser.billing?.status || (payableSummary.totalParentPayable > 0 ? 'DUE' : 'CLEAR')),
          earliestNextDueDate,
        },
        summary: {
          ...payableSummary,
          earliestNextDueDate,
        },
        earliestNextDueDate,
        children: childrenDetails,
        subscriptions: Array.from(subMap.values()).map((s) => ({
          id: s.id,
          accountName: s.accountName || '',
          status: s.status || 'ACTIVE',
          amount: Number(s.amount || 0),
          amountPaid: Number(s.amountPaid || 0),
          remainingBalance: Number(s.remainingBalance || 0),
          nextDueAt: plainIso(s.nextDueAt || s.nextDueDate || s.currentPeriodEndAt),
        })),
        activeRestrictions,
        restrictionsHistory: restrictions,
        paymentHistory,
      } as unknown as T;
    }

    if (accountType === 'SCHOOL') {
      const [schoolSnap, subSnap, resSnap, paySnap] = await Promise.all([
        getDoc(doc(db, 'schools', accountId)).catch(() => null),
        getDocs(query(collection(db, 'billingSubscriptions'), where('schoolId', '==', accountId), limit(50))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'accountRestrictions'), where('targetAccountId', '==', accountId), limit(50))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'payments'), where('schoolId', '==', accountId), limit(100))).catch(() => ({ docs: [] as any[] })),
      ]);
      const sData = schoolSnap && schoolSnap.exists() ? schoolSnap.data() || {} : {};
      const restrictions = (resSnap.docs || []).map((d: any) => sanitizeRestriction(d.id, d.data() || {}));
      const paymentHistory = (paySnap.docs || [])
        .filter((d: any) => isPaymentVisibleInSchoolHistory(d.data() || {}, accountId))
        .map((d: any) => sanitizePayment(d.id, d.data() || {}))
        .sort((a: any, b: any) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());

      return {
        accountType: 'SCHOOL',
        account: {
          id: accountId,
          name: String(sData.name || sData.schoolName || body.accountName || 'School Account'),
          email: String(sData.email || sData.adminEmail || ''),
          status: String(sData.status || sData.accountStatus || 'ACTIVE'),
        },
        children: [],
        subscriptions: (subSnap.docs || []).map((d: any) => {
          const s = d.data() || {};
          return {
            id: d.id,
            accountName: s.accountName || '',
            status: s.status || 'ACTIVE',
            amount: Number(s.amount || 0),
            amountPaid: Number(s.amountPaid || 0),
            remainingBalance: Number(s.remainingBalance || 0),
            nextDueAt: plainIso(s.nextDueAt || s.currentPeriodEndAt),
          };
        }),
        activeRestrictions: restrictions.filter((r: any) => isRestrictionActiveAt(r, now)),
        restrictionsHistory: restrictions,
        paymentHistory,
      } as unknown as T;
    }

    // INDIVIDUAL_STUDENT
    const [uSnap, indSnap, stdSnap, subSnap, enrByUid, resSnap, payByUser, payByStd] = await Promise.all([
      getDoc(doc(db, 'users', accountId)).catch(() => null),
      getDoc(doc(db, 'individualStudents', accountId)).catch(() => null),
      getDoc(doc(db, 'students', accountId)).catch(() => null),
      getDoc(doc(db, 'billingSubscriptions', `student_${accountId}`)).catch(() => null),
      getDocs(query(collection(db, 'programme_enrollments'), where('studentUid', '==', accountId), limit(50))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'accountRestrictions'), where('targetAccountId', '==', accountId), limit(50))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'payments'), where('userId', '==', accountId), limit(50))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'payments'), where('studentId', '==', accountId), limit(50))).catch(() => ({ docs: [] as any[] })),
    ]);
    const uData = uSnap && uSnap.exists() ? uSnap.data() || {} : {};
    const sData = indSnap && indSnap.exists() ? indSnap.data() || {} : stdSnap && stdSnap.exists() ? stdSnap.data() || {} : {};
    const subData = subSnap && subSnap.exists() ? subSnap.data() || {} : null;
    const restrictions = (resSnap.docs || []).map((d: any) => sanitizeRestriction(d.id, d.data() || {}));
    const payMap = new Map<string, any>();
    for (const snap of [payByUser, payByStd]) {
      for (const d of snap.docs || []) {
        if (!payMap.has(d.id)) payMap.set(d.id, { id: d.id, ...(d.data() || {}) });
      }
    }
    const paymentHistory = Array.from(payMap.values())
      .filter((p) => String(p.targetType || '').toUpperCase() !== 'SCHOOL')
      .map((p) => sanitizePayment(p.id, p))
      .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());

    const programmes = (enrByUid.docs || []).map((d: any) => {
      const e = d.data() || {};
      const fee = Number(e.agreedFee ?? e.tuitionFee ?? e.fee ?? 0);
      const paid = Number(e.amountPaid ?? 0);
      const paySt = String(e.paymentStatus || '').toUpperCase();
      return {
        id: d.id,
        programmeEnrollmentId: d.id,
        programId: String(e.programId || d.id),
        programName: String(e.programTitle || e.programName || 'Enrolled Programme'),
        billingSource: classifyProgrammeBillingSource(e, sData),
        billedTo: 'STUDENT',
        feeAmount: Math.max(0, fee),
        amountPaid: Math.max(0, paid),
        remainingBalance: paySt === 'PAID' ? 0 : Math.max(0, Number(e.remainingBalance ?? fee - paid)),
        status: paySt || 'UNPAID',
        isPaid: paySt === 'PAID',
        paidThrough: plainIso(e.paidThrough || e.nextDueDate),
        nextDueDate: plainIso(e.nextDueDate || e.paidThrough),
        durationWeeks: Number(e.durationWeeks || 4),
        cycle: String(e.cycle || 'monthly'),
      };
    });

    return {
      accountType: 'INDIVIDUAL_STUDENT',
      account: {
        id: accountId,
        name: String(uData.fullName || uData.name || sData.fullName || sData.name || body.accountName || 'Student Account'),
        email: String(uData.email || sData.email || ''),
        status: String(uData.accountStatus || sData.status || 'ACTIVE'),
        billingStatus: String(subData?.status || uData.billing?.status || sData.paymentStatus || 'UNPAID'),
      },
      children: [],
      programmes,
      subscriptions: subData
        ? [{
            id: `student_${accountId}`,
            accountName: subData.accountName || '',
            status: subData.status || 'ACTIVE',
            amount: Number(subData.amount || 0),
            amountPaid: Number(subData.amountPaid || 0),
            remainingBalance: Number(subData.remainingBalance || 0),
            nextDueAt: plainIso(subData.nextDueAt || subData.currentPeriodEndAt),
          }]
        : [],
      activeRestrictions: restrictions.filter((r: any) => isRestrictionActiveAt(r, now)),
      restrictionsHistory: restrictions,
      paymentHistory,
    } as unknown as T;
  }

  // 14. MULTI-CHILD MANUAL PAYMENT FOR PARENT ACCOUNTS
  if (action === 'record_manual_payment_batch' || action === 'record_parent_batch_manual_payment') {
    const actor = await resolveCurrentAdminActor();
    const parentId = asStr(body.parentId || body.targetId);
    if (!parentId) throw new Error('Parent account ID is required.');
    const rawAllocations = Array.isArray(body.allocations)
      ? body.allocations
      : Array.isArray(body.items)
        ? body.items
        : [];
    if (rawAllocations.length === 0) {
      throw new Error('Select at least one eligible child or programme to record a payment.');
    }

    const proofUrl = asStr(body.proofUrl) || null;
    if (proofUrl && !isValidHttpUrl(proofUrl)) {
      throw new Error('Proof URL must be a valid http:// or https:// link.');
    }

    const paymentMethod = asStr(body.paymentMethod || 'BANK_TRANSFER').toUpperCase();
    const paymentDateIso = parseDateSafe(body.paymentDate)?.toISOString() || new Date().toISOString();
    const reference = asStr(body.reference) || `MANUAL_FAM_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const notes = asStr(body.notes);
    const overrideEffectiveStartAt = asStr(body.overrideEffectiveStartAt) || null;
    const defaultDurationWeeks = Number(body.durationWeeks || 0) > 0 ? Number(body.durationWeeks) : 4;

    const parsedAllocations = rawAllocations.map((raw: any) => ({
      childId: asStr(raw?.childId),
      childName: asStr(raw?.childName),
      programId: asStr(raw?.programId) || 'core_program',
      programName: asStr(raw?.programName) || 'Family Programme Tuition',
      programmeEnrollmentId: asStr(raw?.programmeEnrollmentId) || null,
      amount: Number(raw?.amount ?? raw?.amountReceived ?? 0),
      contractAmount: Number(raw?.contractAmount ?? raw?.agreedFee ?? 0),
      durationWeeks: Number(raw?.durationWeeks || defaultDurationWeeks) || defaultDurationWeeks,
      cycle: asStr(raw?.cycle || body.cycle) || 'monthly',
    }));

    for (const alloc of parsedAllocations) {
      if (!alloc.childId) throw new Error('Every allocation must include a valid child ID.');
      if (!Number.isFinite(alloc.amount) || alloc.amount <= 0) {
        throw new Error(`Enter a valid payment amount greater than zero for ${alloc.childName || alloc.childId}.`);
      }
    }

    const paymentRef = doc(db, 'payments', reference);
    const existingPaySnap = await getDoc(paymentRef);
    if (existingPaySnap.exists()) {
      throw new Error('A payment with this reference already exists.');
    }

    const parentSnap = await getDoc(doc(db, 'users', parentId)).catch(() => null);
    const parentData = parentSnap && parentSnap.exists() ? parentSnap.data() || {} : {};
    const parentName = String(parentData.fullName || parentData.name || body.accountName || 'Parent');
    const parentEmail = String(parentData.email || body.email || '');

    const readStates = await Promise.all(
      parsedAllocations.map(async (alloc) => {
        const indRef = doc(db, 'individualStudents', alloc.childId);
        const stdRef = doc(db, 'students', alloc.childId);
        const enrRef = alloc.programmeEnrollmentId
          ? doc(db, 'programme_enrollments', alloc.programmeEnrollmentId)
          : null;
        const subId = alloc.programmeEnrollmentId
          ? `prog_enr_${alloc.programmeEnrollmentId}`
          : `parent_${parentId}_child_${alloc.childId}`;
        const subRef = doc(db, 'billingSubscriptions', subId);

        const [indSnap, stdSnap, enrSnap, subSnap] = await Promise.all([
          getDoc(indRef),
          getDoc(stdRef),
          enrRef ? getDoc(enrRef) : Promise.resolve(null),
          getDoc(subRef),
        ]);
        return { alloc, indRef, stdRef, enrRef, subRef, subId, indSnap, stdSnap, enrSnap, subSnap };
      })
    );

    for (const state of readStates) {
      const { alloc, indSnap, stdSnap, enrSnap } = state;
      const childData = indSnap.exists() ? indSnap.data() || {} : stdSnap.exists() ? stdSnap.data() || {} : null;
      if (!childData) throw new Error('Student record not found.');
      if (!doesStudentDocBelongToParentStrict(childData, parentId)) {
        throw new Error('One or more selected students are not linked to this parent account.');
      }
      const enrData = enrSnap && enrSnap.exists() ? enrSnap.data() || {} : null;
      const matchedProg = Array.isArray(childData.enrolledPrograms)
        ? childData.enrolledPrograms.find(
            (ep: any) =>
              ep &&
              typeof ep === 'object' &&
              (String(ep.programId || ep.id || '').trim() === alloc.programId ||
                String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() ===
                  alloc.programName.toLowerCase())
          )
        : null;
      const billingSource = classifyProgrammeBillingSource(
        enrData || matchedProg || { programId: alloc.programId, programName: alloc.programName },
        childData
      );
      if (billingSource === 'SCHOOL_FUNDED') {
        throw new Error('School-sponsored programmes must be billed under School Billing.');
      }
      if (billingSource === 'COMPLIMENTARY') {
        throw new Error('Complimentary or free programmes do not require a manual payment.');
      }
    }

    const totalReceived = Number(parsedAllocations.reduce((acc, a) => acc + a.amount, 0).toFixed(2));
    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);
    const unlockTargetIds = new Set<string>();
    const unlockedSubscriptionIds: string[] = [];
    const unlockedEnrollmentIds: string[] = [];
    const appliedItems: any[] = [];
    let anyPartial = false;

    for (const state of readStates) {
      const { alloc, indRef, stdRef, enrRef, subRef, subId, indSnap, stdSnap, enrSnap, subSnap } = state;
      const childData = indSnap.exists() ? indSnap.data() || {} : stdSnap.data() || {};
      const enrData = enrSnap && enrSnap.exists() ? enrSnap.data() || {} : null;
      const existingSub = subSnap.exists() ? subSnap.data() || {} : null;
      const isSchoolChild = isSchoolStudentRecord(childData);
      const isCoreSchoolFunded = isSchoolChild && classifyProgrammeBillingSource(null, childData) === 'SCHOOL_FUNDED';
      const childName = String(alloc.childName || childData.fullName || childData.name || 'Student');
      const resolvedAllocProgId =
        alloc.programId && alloc.programId !== 'core_program' && alloc.programId !== 'school_core'
          ? alloc.programId
          : String(enrData?.programId || childData.programId || childData.assignedProgramId || '').trim();

      const contractAmount = Number(
        alloc.contractAmount ||
          enrData?.agreedFee ||
          enrData?.tuitionFee ||
          existingSub?.amount ||
          (!isCoreSchoolFunded ? childData.tuitionFee || childData.fee : 0) ||
          alloc.amount
      );
      const wasPartial =
        isPartialStatus(existingSub?.status) ||
        isPartialStatus(enrData?.paymentStatus || (!isCoreSchoolFunded ? childData.paymentStatus : ''));
      const priorPaid = wasPartial
        ? Number(existingSub?.amountPaid ?? enrData?.amountPaid ?? (!isCoreSchoolFunded ? childData.amountPaid : 0) ?? 0)
        : 0;
      const durationWeeks = resolvePlanDurationWeeks({
        durationWeeks: alloc.durationWeeks || enrData?.durationWeeks || existingSub?.durationWeeks,
        cycle: alloc.cycle || enrData?.cycle || existingSub?.billingCycle || 'monthly',
        fallbackWeeks: 4,
      });

      const computed = computeManualPaymentRecordAndTransition({
        targetType: 'PARENT',
        targetId: parentId,
        accountName: childName,
        recipientEmail: parentEmail,
        parentId,
        studentId: alloc.childId,
        studentName: childName,
        programmeEnrollmentId: alloc.programmeEnrollmentId,
        programmeId: resolvedAllocProgId || null,
        programmeName: alloc.programName,
        planName: alloc.programName,
        subscriptionId: subId,
        billingResponsibility: 'PARENT',
        accountType: 'PARENT_CHILD',
        amount: alloc.amount,
        contractAmount,
        priorAmountPaid: priorPaid,
        paymentMethod,
        paymentDate: paymentDateIso,
        reference,
        notes,
        proofUrl,
        cycle: durationWeeks >= 12 ? 'termly' : 'monthly',
        durationWeeks,
        existingPeriodEndAt:
          enrData?.paidThrough ||
          enrData?.nextDueDate ||
          existingSub?.currentPeriodEndAt ||
          existingSub?.nextDueAt ||
          (!isCoreSchoolFunded ? childData.paidThrough || childData.nextDueDate : null),
        existingGraceEndsAt: existingSub?.graceEndsAt || null,
        overrideEffectiveStartAt,
        verifiedByUid: actor.uid,
        verifiedByName: actor.name,
        verifiedByEmail: actor.email,
      });

      if (computed.isPartial) anyPartial = true;

      batch.set(
        subRef,
        buildCanonicalSubPayload({
          id: subId,
          accountType: 'PARENT_CHILD',
          accountId: alloc.childId,
          accountName: childName,
          recipientEmail: parentEmail || null,
          parentId,
          studentId: alloc.childId,
          studentName: childName,
          programmeEnrollmentId: alloc.programmeEnrollmentId || null,
          programmeId: resolvedAllocProgId || null,
          planId: resolvedAllocProgId || null,
          billingResponsibility: 'PARENT',
          status: computed.subscriptionPatch.status,
          planName: alloc.programName,
          programmeName: alloc.programName,
          amount: computed.subscriptionPatch.amount,
          amountPaid: computed.subscriptionPatch.amountPaid,
          remainingBalance: computed.subscriptionPatch.remainingBalance,
          currency: 'NGN',
          billingCycle: durationWeeks >= 12 ? 'termly' : 'monthly',
          durationWeeks,
          currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
          currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueAt: computed.subscriptionPatch.nextDueAt,
          graceEndsAt: computed.subscriptionPatch.graceEndsAt,
          lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
          lastPaymentReference: reference,
        }),
        { merge: true }
      );

      if (enrRef && enrSnap && enrSnap.exists()) {
        const existingHistory = Array.isArray(enrData?.paymentHistory) ? enrData!.paymentHistory : [];
        batch.set(
          enrRef,
          {
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
            enrollmentStatus: computed.accessUnlocked ? 'ACTIVE' : 'PARTIALLY_PAID',
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            lastPaymentReference: reference,
            lastPaidAt: paymentDateIso,
            paymentHistory: [
              ...existingHistory,
              {
                reference,
                amount: alloc.amount,
                paymentMethod,
                paymentSource: 'MANUAL_ADMIN',
                recordedByUid: actor.uid,
                paidAt: paymentDateIso,
              },
            ],
            updatedAt: nowIso,
          },
          { merge: true }
        );
        if (computed.accessUnlocked) unlockedEnrollmentIds.push(alloc.programmeEnrollmentId!);
      }

      const updatedBatchEmbedded = Array.isArray(childData.enrolledPrograms)
        ? childData.enrolledPrograms.map((ep: any) => {
            if (!ep || typeof ep !== 'object') return ep;
            const matchId =
              String(ep.programId || ep.id || '').trim() === alloc.programId ||
              (resolvedAllocProgId && String(ep.programId || ep.id || '').trim() === resolvedAllocProgId);
            const matchName =
              String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() ===
              alloc.programName.toLowerCase();
            if (!matchId && !matchName) return ep;
            if (classifyProgrammeBillingSource(ep, childData) !== 'PARENT_FUNDED') return ep;
            return {
              ...ep,
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
              paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueDate: computed.subscriptionPatch.nextDueAt,
            };
          })
        : undefined;

      if (!isCoreSchoolFunded) {
        const childPatch: Record<string, any> = {
          amountPaid: computed.subscriptionPatch.amountPaid,
          remainingBalance: computed.subscriptionPatch.remainingBalance,
          paymentStatus: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
          status: computed.accessUnlocked ? 'ACTIVE' : 'PARTIALLY_PAID',
          durationWeeks,
          lastPaidAt: paymentDateIso,
          lastPaymentReference: reference,
          paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
          nextDueDate: computed.subscriptionPatch.nextDueAt,
          updatedAt: nowIso,
        };
        if (isSchoolChild) {
          childPatch.parentFunded = true;
        }
        if (updatedBatchEmbedded) childPatch.enrolledPrograms = updatedBatchEmbedded;
        if (computed.accessUnlocked) {
          childPatch.portalAccessEnabled = true;
          childPatch.portalAccessStatus = 'active';
          if (resolvedAllocProgId) {
            if (!childData.programId) {
              childPatch.programId = resolvedAllocProgId;
              childPatch.programTitle = alloc.programName;
            }
            childPatch.selectedProgramIds = arrayUnion(resolvedAllocProgId);
            childPatch.assignedProgramIds = arrayUnion(resolvedAllocProgId);
          }
        }
        if (indSnap.exists()) batch.set(indRef, childPatch, { merge: true });
        if (stdSnap.exists()) batch.set(stdRef, childPatch, { merge: true });
      } else {
        const safeSchoolChildUpdate: Record<string, any> = {
          lastParentManualPaymentAt: paymentDateIso,
          lastParentManualPaymentReference: reference,
          updatedAt: nowIso,
        };
        if (updatedBatchEmbedded) safeSchoolChildUpdate.enrolledPrograms = updatedBatchEmbedded;
        if (computed.accessUnlocked && resolvedAllocProgId) {
          safeSchoolChildUpdate.selectedProgramIds = arrayUnion(resolvedAllocProgId);
          safeSchoolChildUpdate.assignedProgramIds = arrayUnion(resolvedAllocProgId);
        }
        if (indSnap.exists()) batch.set(indRef, safeSchoolChildUpdate, { merge: true });
        if (stdSnap.exists()) batch.set(stdRef, safeSchoolChildUpdate, { merge: true });
      }

      if (computed.accessUnlocked) {
        unlockTargetIds.add(alloc.childId);
        unlockedSubscriptionIds.push(subId);
        if (childData.firebaseUid) {
          unlockTargetIds.add(String(childData.firebaseUid));
          const childUserPatch: Record<string, any> = {
            portalAccessEnabled: true,
            portalAccessStatus: 'active',
            status: 'ACTIVE',
            accountStatus: 'ACTIVE',
            updatedAt: nowIso,
          };
          if (resolvedAllocProgId) {
            childUserPatch.selectedProgramIds = arrayUnion(resolvedAllocProgId);
            childUserPatch.assignedProgramIds = arrayUnion(resolvedAllocProgId);
          }
          batch.set(
            doc(db, 'users', String(childData.firebaseUid)),
            childUserPatch,
            { merge: true }
          );
        }
      }

      appliedItems.push({
        childId: alloc.childId,
        childName,
        programId: alloc.programId,
        programName: alloc.programName,
        programmeEnrollmentId: alloc.programmeEnrollmentId,
        subscriptionId: subId,
        amount: alloc.amount,
        contractAmount,
        remainingBalance: computed.remainingBalance,
        status: computed.isPartial ? 'PARTIALLY_PAID' : 'PAID',
        accessUnlocked: computed.accessUnlocked,
        paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
        nextDueDate: computed.subscriptionPatch.nextDueAt,
      });
    }

    const coveredChildIds = Array.from(new Set(appliedItems.map((i) => i.childId)));
    const coveredChildNames = Array.from(new Set(appliedItems.map((i) => i.childName)));
    batch.set(paymentRef, {
      reference,
      targetType: 'PARENT',
      targetId: parentId,
      accountType: appliedItems.length > 1 ? 'PARENT_BATCH' : 'PARENT_CHILD',
      parentId,
      userId: parentId,
      schoolId: null,
      billingResponsibility: 'PARENT',
      role: 'parent',
      accountName: parentName,
      email: parentEmail,
      payerEmail: parentEmail,
      studentId: coveredChildIds[0] || null,
      studentIds: coveredChildIds,
      studentName: coveredChildNames.join(', '),
      planName:
        appliedItems.length === 1
          ? `${appliedItems[0].childName} — ${appliedItems[0].programName}`
          : `Family Payment (${coveredChildNames.length} ${coveredChildNames.length === 1 ? 'Child' : 'Children'} · ${appliedItems.length} Programmes)`,
      amount: totalReceived,
      baseAmount: totalReceived,
      totalAmount: totalReceived,
      amountPaid: totalReceived,
      amountInNaira: true,
      currency: 'NGN',
      status: anyPartial ? 'PARTIALLY_PAID' : 'PAID',
      paymentStatus: anyPartial ? 'PARTIALLY_PAID' : 'PAID',
      paymentMethod,
      paymentSource: 'MANUAL_ADMIN',
      verificationStatus: 'ADMIN_VERIFIED',
      verifiedByUid: actor.uid,
      verifiedByName: actor.name,
      verifiedByEmail: actor.email,
      paidAt: paymentDateIso,
      paymentDate: paymentDateIso,
      notes,
      proofUrl,
      selectedItems: appliedItems,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await batch.commit();

    if (unlockTargetIds.size > 0) {
      const [remInd, remStd] = await Promise.all([
        getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', parentId), limit(50))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'students'), where('parentId', '==', parentId), limit(50))).catch(() => ({ docs: [] as any[] })),
      ]);
      const coveredSet = new Set(appliedItems.map((i) => i.childId));
      let otherUnpaidParentChildExists = false;
      for (const snap of [remInd, remStd]) {
        for (const d of snap.docs || []) {
          const c = d.data() || {};
          if (!doesStudentDocBelongToParentStrict(c, parentId)) continue;
          if (classifyProgrammeBillingSource(null, c) === 'SCHOOL_FUNDED') continue;
          if (coveredSet.has(d.id)) continue;
          const st = String(c.paymentStatus || '').toUpperCase();
          if (st !== 'PAID' && st !== 'COMPLETED' && Number(c.remainingBalance ?? c.tuitionFee ?? 0) > 0) {
            otherUnpaidParentChildExists = true;
          }
        }
      }
      if (!otherUnpaidParentChildExists) {
        unlockTargetIds.add(parentId);
      }

      await resolvePaymentRestrictionsOnClientSuccess({
        targetAccountIds: Array.from(unlockTargetIds),
        subscriptionIds: unlockedSubscriptionIds,
        programmeEnrollmentId: unlockedEnrollmentIds.length === 1 ? unlockedEnrollmentIds[0] : null,
        paymentReference: reference,
        resolvedByUid: actor.uid,
      }).catch(() => undefined);
    }

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'RECORD_MANUAL_PAYMENT_BATCH',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: 'PARENT',
      targetId: parentId,
      reference,
      amount: totalReceived,
      paymentMethod,
      notes,
      proofUrl,
      coveredItems: appliedItems,
      createdAt: new Date().toISOString(),
    }).catch(() => undefined);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    return {
      recorded: true,
      reference,
      totalAmount: totalReceived,
      coveredItems: appliedItems,
      status: anyPartial ? 'PARTIALLY_PAID' : 'PAID',
      tutorAllocatedTotal: 0,
      tutorAllocatedCount: 0,
    } as unknown as T;
  }

  // 15. EXPLICITLY ASSIGN PROGRAMME TO SCHOOL VS PARENT VS COMPLIMENTARY
  if (action === 'set_programme_billing_source') {
    const actor = await resolveCurrentAdminActor();
    const parentId = asStr(body.parentId);
    const childId = asStr(body.childId || body.studentId);
    const programmeEnrollmentId = asStr(body.programmeEnrollmentId) || null;
    const programId = asStr(body.programId) || 'core_program';
    const programName = asStr(body.programName) || 'Programme';
    const rawSource = asStr(body.billingSource).toUpperCase();

    const ALLOWED_SOURCES = new Set(['SCHOOL_FUNDED', 'PARENT_FUNDED', 'COMPLIMENTARY']);
    if (!ALLOWED_SOURCES.has(rawSource)) {
      throw new Error('Select School-Sponsored, Parent-Paid, or Complimentary.');
    }
    if (!childId) throw new Error('Student ID is required.');

    const rawFee = body.feeAmount;
    const hasExplicitFee = rawFee !== undefined && rawFee !== null && String(rawFee).trim() !== '';
    const parsedFee = hasExplicitFee ? Number(rawFee) : null;
    if (parsedFee !== null && (!Number.isFinite(parsedFee) || parsedFee < 0)) {
      throw new Error('Enter a valid non-negative fee amount.');
    }

    const nowIso = new Date().toISOString();
    const billingResponsibility = rawSource;
    const isSchoolSponsored = rawSource === 'SCHOOL_FUNDED';
    const isComplimentary = rawSource === 'COMPLIMENTARY';
    const isParentFunded = rawSource === 'PARENT_FUNDED';

    const teachingModeInput = asStr(body.teachingMode);
    const deliveryTypeInput = asStr(body.deliveryType);
    const sessionFormatInput = asStr(body.sessionFormat);
    const tutorIdInput = asStr(body.tutorId);
    const tutorNameInput = asStr(body.tutorName);
    const cycleInput = body.cycle ? asStr(body.cycle).toLowerCase() : '';
    const nextDueDateInput = body.nextDueDate ? asStr(body.nextDueDate) : '';
    const clearNextDueDate = body.clearNextDueDate === true;
    const durationWeeksInput = body.durationWeeks !== undefined ? Number(body.durationWeeks) : undefined;
    const setupPatch: Record<string, any> = {};
    if (deliveryTypeInput) setupPatch.deliveryType = deliveryTypeInput;
    if (teachingModeInput) setupPatch.teachingMode = teachingModeInput;
    if (sessionFormatInput) setupPatch.sessionFormat = sessionFormatInput;
    if (tutorIdInput) {
      setupPatch.tutorId = tutorIdInput;
      setupPatch.assignedTutorId = tutorIdInput;
    }
    if (tutorNameInput && tutorNameInput.toLowerCase() !== 'unassigned') {
      setupPatch.tutorName = tutorNameInput;
      setupPatch.assignedTutorName = tutorNameInput;
    }
    if (cycleInput) {
      setupPatch.cycle = cycleInput;
      setupPatch.billingCycle = cycleInput;
    }
    if (clearNextDueDate) {
      setupPatch.nextDueDate = deleteField();
      setupPatch.dueDate = deleteField();
    } else if (nextDueDateInput) {
      setupPatch.nextDueDate = nextDueDateInput;
    }
    if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
      setupPatch.durationWeeks = Math.round(durationWeeksInput);
    }

    const indRef = doc(db, 'individualStudents', childId);
    const stdRef = doc(db, 'students', childId);
    let resolvedEnrId = programmeEnrollmentId;
    let enrRef = resolvedEnrId ? doc(db, 'programme_enrollments', resolvedEnrId) : null;
    const subId = resolvedEnrId
      ? `prog_enr_${resolvedEnrId}`
      : parentId
        ? `parent_${parentId}_child_${childId}`
        : `student_${childId}`;
    const subRef = doc(db, 'billingSubscriptions', subId);

    const [indSnap, stdSnap, initialEnrSnap, subSnap] = await Promise.all([
      getDoc(indRef),
      getDoc(stdRef),
      enrRef ? getDoc(enrRef) : Promise.resolve(null),
      getDoc(subRef),
    ]);

    let enrSnap = initialEnrSnap;
    if (!enrSnap?.exists()) {
      const candidateEnrSnaps = await Promise.all([
        getDocs(query(collection(db, 'programme_enrollments'), where('studentId', '==', childId), limit(50))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', '==', childId), limit(50))).catch(() => ({ docs: [] as any[] })),
      ]);
      for (const snap of candidateEnrSnaps) {
        for (const d of snap.docs || []) {
          const dData = d.data() || {};
          const dPid = String(dData.programId || '').trim();
          const dName = String(dData.programTitle || dData.programName || '').trim().toLowerCase();
          if (
            (programId && programId !== 'core_program' && dPid === programId) ||
            (programName && dName === programName.toLowerCase())
          ) {
            resolvedEnrId = d.id;
            enrRef = doc(db, 'programme_enrollments', d.id);
            enrSnap = d;
            break;
          }
        }
        if (enrSnap?.exists()) break;
      }
    }

    const childData = indSnap.exists() ? indSnap.data() || {} : stdSnap.exists() ? stdSnap.data() || {} : null;
    if (!childData) throw new Error('Student record was not found.');
    if (parentId && !doesStudentDocBelongToParentStrict(childData, parentId)) {
      throw new Error('This student is not strictly linked to the selected parent account.');
    }

    const enrData = enrSnap && enrSnap.exists() ? enrSnap.data() || {} : null;
    const previousBillingSource = classifyProgrammeBillingSource(
      enrData || { programId, programName },
      childData
    );

    const payerFlags = {
      billingSource: rawSource,
      billingResponsibility,
      schoolSponsored: isSchoolSponsored,
      isSchoolSponsored,
      isComplimentary,
      parentSelected: isParentFunded,
      parentFunded: isParentFunded,
      billingSourceSetByAdmin: true,
      billingSourceUpdatedAt: nowIso,
      billingSourceUpdatedByUid: actor.uid,
      billingSourceUpdatedByName: actor.name,
    };

    const batch = writeBatch(db);
    let updatedEnrollment = false;
    let updatedEmbeddedProgram = false;

    if (enrRef && enrSnap && enrSnap.exists()) {
      const patch: Record<string, any> = { ...payerFlags, ...setupPatch, updatedAt: nowIso };
      if (isParentFunded && parsedFee !== null) {
        const paidSoFar = Number(enrData?.amountPaid || 0);
        const alreadyCovered = isSubscriptionRecordCurrentlyCovered(enrData, new Date());
        patch.agreedFee = parsedFee;
        patch.tuitionFee = parsedFee;
        patch.fee = parsedFee;
        patch.remainingBalance = alreadyCovered ? 0 : Math.max(0, parsedFee - paidSoFar);
        if (alreadyCovered || (parsedFee > 0 && paidSoFar >= parsedFee)) {
          patch.paymentStatus = 'PAID';
        } else if (paidSoFar > 0) {
          patch.paymentStatus = 'PARTIALLY_PAID';
        }
      }
      batch.set(enrRef, patch, { merge: true });
      updatedEnrollment = true;
    }

    const stageStudentDoc = (ref: any, snap: any) => {
      if (!snap.exists()) return;
      const data = snap.data() || {};
      const hasMultipleEmbedded =
        Array.isArray(data.enrolledPrograms) &&
        data.enrolledPrograms.filter((ep: any) => ep && typeof ep === 'object').length > 1;
      const matchesPrimaryStudentProg =
        Boolean(programId) &&
        [data.currentBillableProgramId, data.currentProgramId, data.programId]
          .map((v: any) => String(v || '').trim())
          .includes(programId);
      const rootSafeSetupPatch: Record<string, any> = { ...setupPatch };
      if (hasMultipleEmbedded && !matchesPrimaryStudentProg) {
        delete rootSafeSetupPatch.tutorId;
        delete rootSafeSetupPatch.assignedTutorId;
        delete rootSafeSetupPatch.tutorName;
        delete rootSafeSetupPatch.assignedTutorName;
        delete rootSafeSetupPatch.deliveryType;
        delete rootSafeSetupPatch.teachingMode;
      }
      const patch: Record<string, any> = { ...rootSafeSetupPatch, updatedAt: nowIso };
      let touchedEmbedded = false;

      if (Array.isArray(data.enrolledPrograms) && data.enrolledPrograms.length > 0) {
        const nextPrograms = data.enrolledPrograms.map((ep: any) => {
          if (!ep || typeof ep !== 'object') return ep;
          const epId = String(ep.programId || ep.id || '').trim();
          const matchId = epId && (epId === programId || programId === 'school_core' || programId === 'core_program');
          const matchName =
            String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() ===
            programName.toLowerCase();
          if (!matchId && !matchName) return ep;
          touchedEmbedded = true;
          const nextEntry: Record<string, any> = { ...ep, ...payerFlags };
          if (deliveryTypeInput) nextEntry.deliveryType = deliveryTypeInput;
          if (teachingModeInput) nextEntry.teachingMode = teachingModeInput;
          if (tutorIdInput) {
            nextEntry.tutorId = tutorIdInput;
            nextEntry.assignedTutorId = tutorIdInput;
          }
          if (tutorNameInput && tutorNameInput.toLowerCase() !== 'unassigned') {
            nextEntry.tutorName = tutorNameInput;
            nextEntry.assignedTutorName = tutorNameInput;
          }
          if (cycleInput) nextEntry.cycle = cycleInput;
          if (clearNextDueDate) {
            delete nextEntry.nextDueDate;
          } else if (nextDueDateInput) {
            nextEntry.nextDueDate = nextDueDateInput;
          }
          if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
            nextEntry.durationWeeks = Math.round(durationWeeksInput);
          }
          if (isParentFunded) {
            const paidSoFar = Number(ep.amountPaid || 0);
            const targetFee = parsedFee !== null ? parsedFee : resolveProgrammeContractFee(ep);
            const epAlreadyCovered = isSubscriptionRecordCurrentlyCovered(ep, new Date());
            if (targetFee > 0 || parsedFee !== null) {
              nextEntry.agreedFee = targetFee;
              nextEntry.tuitionFee = targetFee;
              nextEntry.fee = targetFee;
              nextEntry.amount = targetFee;
              nextEntry.remainingBalance = epAlreadyCovered ? 0 : Math.max(0, targetFee - paidSoFar);
            }
          }
          return nextEntry;
        });
        if (touchedEmbedded) {
          patch.enrolledPrograms = nextPrograms;
          updatedEmbeddedProgram = true;
          if (data.enrolledPrograms.length === 1 && !updatedEnrollment) {
            Object.assign(patch, payerFlags);
          }
        }
      }

      if (!updatedEnrollment && !touchedEmbedded) {
        Object.assign(patch, payerFlags);
        if (isParentFunded) {
          const paidSoFar = Number(data.amountPaid || 0);
          const targetFee = parsedFee !== null ? parsedFee : resolveProgrammeContractFee(data);
          if (targetFee > 0 || parsedFee !== null) {
            patch.agreedFee = targetFee;
            patch.tuitionFee = targetFee;
            patch.fee = targetFee;
            patch.amount = targetFee;
            patch.remainingBalance = Math.max(0, targetFee - paidSoFar);
          }
        }
      }

      batch.set(ref, patch, { merge: true });
    };

    stageStudentDoc(indRef, indSnap);
    stageStudentDoc(stdRef, stdSnap);

    // Only update an existing subscription document — NEVER create a bare skeleton billingSubscriptions doc
    // on a payer switch, which would render raw doc IDs in Subscription Guardrails.
    if (subSnap.exists()) {
      const existingSub = subSnap.data() || {};
      const parentSnapForMeta = parentId
        ? await getDoc(doc(db, 'users', parentId)).catch(() => null)
        : null;
      const parentMeta = parentSnapForMeta?.exists() ? parentSnapForMeta.data() || {} : {};
      const resolvedChildName = String(
        childData.fullName || childData.studentName || childData.name || existingSub.studentName || existingSub.accountName || 'Student'
      ).trim();
      const subPatch: Record<string, any> = {
        id: subId,
        accountType: existingSub.accountType || (resolvedEnrId ? 'STUDENT_SELF_FUNDED_PROGRAMME' : parentId ? 'PARENT_CHILD' : 'INDIVIDUAL_STUDENT'),
        accountId: existingSub.accountId || (resolvedEnrId ? String(enrData?.studentUid || childId) : childId),
        accountName: existingSub.accountName || resolvedChildName,
        studentId: existingSub.studentId || childId,
        studentName: existingSub.studentName || resolvedChildName,
        parentId: existingSub.parentId || parentId || null,
        recipientEmail: existingSub.recipientEmail || String(parentMeta.email || childData.email || '') || null,
        programmeId: existingSub.programmeId || (programId !== 'core_program' && programId !== 'school_core' ? programId : null),
        programmeName: existingSub.programmeName || programName,
        planName: existingSub.planName || programName,
        billingResponsibility,
        billingSource: rawSource,
        billingSourceSetByAdmin: true,
        ...(cycleInput ? { billingCycle: cycleInput } : {}),
        ...(clearNextDueDate
          ? { nextDueDate: deleteField(), nextDueAt: deleteField(), currentPeriodEndAt: deleteField() }
          : nextDueDateInput
            ? { nextDueDate: nextDueDateInput, nextDueAt: nextDueDateInput, currentPeriodEndAt: nextDueDateInput }
            : {}),
        updatedAt: nowIso,
      };
      if (isComplimentary) {
        subPatch.status = 'EXEMPT';
        subPatch.isComplimentary = true;
        if (Number(existingSub.remainingBalance || 0) > 0) {
          subPatch.previousRemainingBalance = Number(existingSub.remainingBalance);
        }
        subPatch.remainingBalance = 0;
      } else if (isSchoolSponsored) {
        subPatch.isComplimentary = false;
        if (Number(existingSub.remainingBalance || 0) > 0) {
          subPatch.previousRemainingBalance = Number(existingSub.remainingBalance);
        }
        subPatch.remainingBalance = 0;
      } else if (isParentFunded) {
        const paidSoFar = Number(existingSub.amountPaid || enrData?.amountPaid || 0);
        const restoredFee =
          parsedFee !== null
            ? parsedFee
            : resolveProgrammeContractFee(enrData, existingSub) || Number(existingSub.previousRemainingBalance || 0);
        subPatch.isComplimentary = false;
        subPatch.exemption = null;
        if (restoredFee > 0 || parsedFee !== null) {
          subPatch.amount = restoredFee;
          subPatch.remainingBalance = Math.max(0, restoredFee - paidSoFar);
        }
        if (existingSub.status === 'EXEMPT') {
          subPatch.status = restoredFee > 0 && paidSoFar >= restoredFee ? 'PAID' : paidSoFar > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
        }
      }
      batch.set(subRef, subPatch, { merge: true });
    }

    await batch.commit();

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'SET_PROGRAMME_BILLING_SOURCE',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: parentId ? 'PARENT' : 'STUDENT',
      targetId: parentId || childId,
      childId,
      programmeEnrollmentId: resolvedEnrId,
      programId,
      programName,
      previousBillingSource,
      nextBillingSource: rawSource,
      feeAmount: parsedFee,
      updatedEnrollment,
      updatedEmbeddedProgram,
      createdAt: nowIso,
    }).catch(() => undefined);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    return {
      updated: true,
      childId,
      programmeEnrollmentId: resolvedEnrId,
      programId,
      programName,
      previousBillingSource,
      billingSource: rawSource,
      billingResponsibility,
      feeAmount: parsedFee,
    } as unknown as T;
  }

  // 16. UPDATE PROGRAMME FEE AGREEMENT (Parent-specific agreed fee)
  if (action === 'update_programme_fee_agreement') {
    const actor = await resolveCurrentAdminActor();
    const parentId = asStr(body.parentId);
    const childId = asStr(body.childId || body.studentId);
    const programmeEnrollmentId = asStr(body.programmeEnrollmentId);
    const programId = asStr(body.programId);
    const programName = asStr(body.programName);
    const effectiveScope =
      asStr(body.effectiveScope || 'CURRENT_PERIOD').toUpperCase() === 'NEXT_PERIOD'
        ? 'NEXT_PERIOD'
        : 'CURRENT_PERIOD';
    const useCatalogDefault = body.useCatalogDefault === true;
    const negotiatedNotes = asStr(body.notes || body.negotiatedNotes).slice(0, 600);
    const billingCycle = body.cycle ? asStr(body.cycle).toLowerCase() : undefined;
    const nextDueDateInput = body.nextDueDate ? asStr(body.nextDueDate) : undefined;
    const clearNextDueDate = body.clearNextDueDate === true;
    const durationWeeksInput = body.durationWeeks !== undefined ? Number(body.durationWeeks) : undefined;
    const deliveryTypeInput = asStr(body.deliveryType);
    const teachingModeInput = asStr(body.teachingMode);
    const sessionFormatInput = asStr(body.sessionFormat);
    const tutorIdInput = asStr(body.tutorId);
    const tutorNameInput = asStr(body.tutorName);

    if (!childId) throw new Error('childId is required to update a programme fee agreement.');
    const rawNewFee = Number(body.newAgreedFee);
    if (!useCatalogDefault && (!Number.isFinite(rawNewFee) || rawNewFee < 0)) {
      throw new Error('Enter a valid non-negative agreed tuition amount.');
    }

    const indRef = doc(db, 'individualStudents', childId);
    const stdRef = doc(db, 'students', childId);
    let resolvedEnrId = programmeEnrollmentId;
    const [indSnap, stdSnap, directEnrSnap, progSnap] = await Promise.all([
      getDoc(indRef).catch(() => null),
      getDoc(stdRef).catch(() => null),
      resolvedEnrId ? getDoc(doc(db, 'programme_enrollments', resolvedEnrId)).catch(() => null) : Promise.resolve(null),
      programId && programId !== 'core_program' ? getDoc(doc(db, 'programs', programId)).catch(() => null) : Promise.resolve(null),
    ]);

    let matchedEnrSnap: any = directEnrSnap;
    if (!matchedEnrSnap?.exists?.()) {
      const candidateSnaps = await Promise.all([
        getDocs(query(collection(db, 'programme_enrollments'), where('studentId', '==', childId), limit(50))).catch(() => ({ docs: [] as any[] })),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', '==', childId), limit(50))).catch(() => ({ docs: [] as any[] })),
      ]);
      for (const snap of candidateSnaps) {
        for (const d of snap.docs || []) {
          const dData = d.data() || {};
          const dPid = String(dData.programId || '').trim();
          const dName = String(dData.programTitle || dData.programName || '').trim().toLowerCase();
          if (
            (programId && programId !== 'core_program' && dPid === programId) ||
            (programName && dName === programName.toLowerCase())
          ) {
            resolvedEnrId = d.id;
            matchedEnrSnap = d;
            break;
          }
        }
        if (matchedEnrSnap?.exists?.()) break;
      }
    }

    const mergedStuData = mergeNonEmptyStudentDocs(stdSnap?.exists() ? stdSnap.data() : null, indSnap?.exists() ? indSnap.data() : null);
    const enrExistingData = matchedEnrSnap?.exists?.() ? matchedEnrSnap.data() || {} : null;
    const effectiveMode = asStr(
      deliveryTypeInput ||
        teachingModeInput ||
        enrExistingData?.deliveryType ||
        enrExistingData?.teachingMode ||
        mergedStuData?.deliveryType ||
        mergedStuData?.teachingMode
    );

    let standardCatalogFee = Math.max(0, Number(body.standardCatalogFee || 0));
    if (progSnap?.exists()) {
      const resolvedCatFee = resolveCatalogProgramFee(progSnap.data(), effectiveMode);
      if (resolvedCatFee > 0 || standardCatalogFee === 0) {
        standardCatalogFee = resolvedCatFee;
      }
    }

    const nowIso = new Date().toISOString();
    const targetNewFee = useCatalogDefault ? Math.round(standardCatalogFee) : Math.round(rawNewFee);
    const historyEntry = {
      changedAt: nowIso,
      changedByUid: actor.uid,
      changedByName: actor.name,
      previousAgreedFee: 0,
      newAgreedFee: targetNewFee,
      standardCatalogFee,
      effectiveScope,
      useCatalogDefault,
      notes: negotiatedNotes || null,
    };

    const commonMetaPatch: Record<string, any> = {};
    if (deliveryTypeInput) commonMetaPatch.deliveryType = deliveryTypeInput;
    if (teachingModeInput) commonMetaPatch.teachingMode = teachingModeInput;
    if (sessionFormatInput) commonMetaPatch.sessionFormat = sessionFormatInput;
    if (tutorIdInput) {
      commonMetaPatch.tutorId = tutorIdInput;
      commonMetaPatch.assignedTutorId = tutorIdInput;
    }
    if (tutorNameInput && tutorNameInput.toLowerCase() !== 'unassigned') {
      commonMetaPatch.tutorName = tutorNameInput;
      commonMetaPatch.assignedTutorName = tutorNameInput;
    }
    if (billingCycle) {
      commonMetaPatch.cycle = billingCycle;
      commonMetaPatch.billingCycle = billingCycle;
    }
    if (clearNextDueDate) {
      commonMetaPatch.nextDueDate = deleteField();
      commonMetaPatch.dueDate = deleteField();
    } else if (nextDueDateInput) {
      commonMetaPatch.nextDueDate = nextDueDateInput;
    }
    if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
      commonMetaPatch.durationWeeks = Math.round(durationWeeksInput);
    }

    let computedResult: ReturnType<typeof computeFeeAgreementChange> | null = null;
    let targetDescription = programName || programId || 'Programme';

    const seriesMetaPatch: Record<string, any> = {};
    if (typeof body.autoAdvanceToNextStage === 'boolean') {
      seriesMetaPatch.autoAdvanceToNextStage = body.autoAdvanceToNextStage;
    }
    if (Array.isArray(body.completedProgramIds)) {
      const cleanCompleted = Array.from(
        new Set(body.completedProgramIds.map((id: any) => asStr(id)).filter(Boolean))
      );
      seriesMetaPatch.completedProgramIds = cleanCompleted;
      seriesMetaPatch.completedStageProgramIds = cleanCompleted;
    }
    if (body.enrolledSeriesId) seriesMetaPatch.enrolledSeriesId = asStr(body.enrolledSeriesId);
    if (body.enrolledSeriesTitle) seriesMetaPatch.enrolledSeriesTitle = asStr(body.enrolledSeriesTitle);
    if (body.currentBillableProgramId) {
      seriesMetaPatch.currentBillableProgramId = asStr(body.currentBillableProgramId);
      seriesMetaPatch.currentStageProgramId = asStr(body.currentBillableProgramId);
    }
    if (body.currentBillableProgramTitle) {
      seriesMetaPatch.currentBillableProgramTitle = asStr(body.currentBillableProgramTitle);
    }

    if (resolvedEnrId && matchedEnrSnap?.exists?.()) {
      const enrRef = doc(db, 'programme_enrollments', resolvedEnrId);
      const enr = enrExistingData || {};
      targetDescription = asStr(enr.programTitle || enr.programName || targetDescription);
      const existingFee = resolveProgrammeContractFee(enr) || standardCatalogFee;
      const amountPaid = Math.max(0, Number(enr.amountPaid || 0));
      historyEntry.previousAgreedFee = existingFee;
      computedResult = computeFeeAgreementChange({
        existingAgreedFee: existingFee,
        newAgreedFee: targetNewFee,
        amountPaid,
        effectiveScope,
        standardCatalogFee,
      });
      const existingHistory = Array.isArray(enr.agreedFeeHistory) ? enr.agreedFeeHistory.slice(-24) : [];
      const patch: Record<string, any> = {
        ...commonMetaPatch,
        agreedFeeEffectiveScope: effectiveScope,
        agreedFeeUpdatedAt: nowIso,
        agreedFeeUpdatedBy: actor.uid,
        agreedFeeUpdatedByName: actor.name,
        agreedFeeHistory: [...existingHistory, historyEntry],
        negotiatedNotes: negotiatedNotes || enr.negotiatedNotes || null,
        updatedAt: nowIso,
      };
      if (effectiveScope === 'CURRENT_PERIOD') {
        const enrAlreadyCovered = isSubscriptionRecordCurrentlyCovered(enr, new Date());
        patch.parentAgreedFee = useCatalogDefault ? deleteField() : targetNewFee;
        patch.agreedFee = targetNewFee;
        patch.approvedFee = targetNewFee;
        patch.tuitionFee = targetNewFee;
        patch.fee = targetNewFee;
        patch.agreedFeeSetByAdmin = !useCatalogDefault;
        patch.agreedFeeConfigured = !useCatalogDefault;
        patch.agreedFeeZeroApproved = !useCatalogDefault && targetNewFee === 0;
        patch.feeAgreementSource = useCatalogDefault ? 'CATALOG_DEFAULT' : 'ADMIN_CUSTOM';
        patch.remainingBalance = enrAlreadyCovered ? 0 : computedResult.newRemainingBalance;
        if (enrAlreadyCovered) {
          patch.paymentStatus = 'PAID';
        } else if (amountPaid > 0 || targetNewFee === 0) {
          patch.paymentStatus = computedResult.newPaymentStatus;
        }
        if (Array.isArray(enr.privateTutorAssignments) && enr.privateTutorAssignments.length > 0) {
          const hasPctEntry = enr.privateTutorAssignments.some(
            (item: any) => normalizeTutorPayoutBasis(item?.payoutBasis) === 'PERCENTAGE_OF_PROGRAMME_FEE'
          );
          if (hasPctEntry) {
            const recalculated = normalizeEnrolmentTutorEntries(enr.privateTutorAssignments, null, targetNewFee);
            const combined = Math.round(recalculated.reduce((s, e) => s + (e.payoutRate || 0), 0) * 100) / 100;
            patch.privateTutorAssignments = recalculated;
            patch.tutorPayoutRate = combined;
            patch.privateTutorPayoutRate = combined;
          }
        }
      } else {
        patch.nextPeriodAgreedFee = targetNewFee;
        patch.nextPeriodUseCatalogDefault = useCatalogDefault;
      }
      await setDoc(enrRef, patch, { merge: true });

      const enrSubRef = doc(db, 'billingSubscriptions', `prog_enr_${resolvedEnrId}`);
      const enrSubSnap = await getDoc(enrSubRef).catch(() => null);
      if (enrSubSnap?.exists() && effectiveScope === 'CURRENT_PERIOD') {
        await setDoc(
          enrSubRef,
          {
            amount: targetNewFee,
            agreedFee: targetNewFee,
            parentAgreedFee: useCatalogDefault ? deleteField() : targetNewFee,
            agreedFeeSetByAdmin: !useCatalogDefault,
            agreedFeeZeroApproved: !useCatalogDefault && targetNewFee === 0,
            remainingBalance: computedResult.newRemainingBalance,
            ...(billingCycle ? { billingCycle } : {}),
            ...(clearNextDueDate
              ? { nextDueDate: deleteField(), nextDueAt: deleteField(), currentPeriodEndAt: deleteField() }
              : nextDueDateInput
                ? { nextDueDate: nextDueDateInput, nextDueAt: nextDueDateInput, currentPeriodEndAt: nextDueDateInput }
                : {}),
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }
    }

    if (indSnap?.exists() || stdSnap?.exists()) {
      const stuData = mergedStuData;
      const enrolledList: any[] = Array.isArray(stuData.enrolledPrograms) ? [...stuData.enrolledPrograms] : [];
      const matchIdx = enrolledList.findIndex((ep: any) => {
        if (!ep || typeof ep !== 'object') return false;
        if (programId && String(ep.programId || ep.id || '') === programId) return true;
        if (programName && String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() === programName.toLowerCase()) {
          return true;
        }
        return false;
      });

      const hasMultipleEmbedded =
        enrolledList.filter((ep: any) => ep && typeof ep === 'object').length > 1;
      const matchesPrimaryForRoot =
        Boolean(programId) &&
        [stuData.currentBillableProgramId, stuData.currentProgramId, stuData.programId]
          .map((v: any) => String(v || '').trim())
          .includes(programId);
      const rootSafeCommonPatch: Record<string, any> = { ...commonMetaPatch };
      if (hasMultipleEmbedded && !matchesPrimaryForRoot) {
        delete rootSafeCommonPatch.tutorId;
        delete rootSafeCommonPatch.assignedTutorId;
        delete rootSafeCommonPatch.tutorName;
        delete rootSafeCommonPatch.assignedTutorName;
        delete rootSafeCommonPatch.deliveryType;
        delete rootSafeCommonPatch.teachingMode;
      }

      const studentPatch: Record<string, any> = {
        ...rootSafeCommonPatch,
        ...seriesMetaPatch,
        updatedAt: nowIso,
      };

      if (matchIdx >= 0) {
        const ep = { ...enrolledList[matchIdx] };
        const existingFee = resolveProgrammeContractFee(ep) || standardCatalogFee;
        const amountPaid = Math.max(0, Number(ep.amountPaid || 0));
        if (!computedResult) {
          historyEntry.previousAgreedFee = existingFee;
          computedResult = computeFeeAgreementChange({
            existingAgreedFee: existingFee,
            newAgreedFee: targetNewFee,
            amountPaid,
            effectiveScope,
            standardCatalogFee,
          });
        }
        const epResult = computeFeeAgreementChange({
          existingAgreedFee: existingFee,
          newAgreedFee: targetNewFee,
          amountPaid,
          effectiveScope,
          standardCatalogFee,
        });
        const existingHistory = Array.isArray(ep.agreedFeeHistory) ? ep.agreedFeeHistory.slice(-24) : [];
        ep.agreedFeeEffectiveScope = effectiveScope;
        ep.agreedFeeUpdatedAt = nowIso;
        ep.agreedFeeUpdatedBy = actor.uid;
        ep.agreedFeeUpdatedByName = actor.name;
        ep.agreedFeeHistory = [...existingHistory, historyEntry];
        ep.negotiatedNotes = negotiatedNotes || ep.negotiatedNotes || null;
        if (deliveryTypeInput) ep.deliveryType = deliveryTypeInput;
        if (teachingModeInput) ep.teachingMode = teachingModeInput;
        if (tutorIdInput) {
          ep.tutorId = tutorIdInput;
          ep.assignedTutorId = tutorIdInput;
        }
        if (tutorNameInput && tutorNameInput.toLowerCase() !== 'unassigned') {
          ep.tutorName = tutorNameInput;
          ep.assignedTutorName = tutorNameInput;
        }
        if (billingCycle) ep.cycle = billingCycle;
        if (clearNextDueDate) {
          delete ep.nextDueDate;
        } else if (nextDueDateInput) {
          ep.nextDueDate = nextDueDateInput;
        }
        if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
          ep.durationWeeks = Math.round(durationWeeksInput);
        }
        if (effectiveScope === 'CURRENT_PERIOD') {
          const epAlreadyCovered = isSubscriptionRecordCurrentlyCovered(ep, new Date());
          if (useCatalogDefault) {
            delete ep.parentAgreedFee;
          } else {
            ep.parentAgreedFee = targetNewFee;
          }
          ep.agreedFee = targetNewFee;
          ep.tuitionFee = targetNewFee;
          ep.fee = targetNewFee;
          ep.agreedFeeSetByAdmin = !useCatalogDefault;
          ep.agreedFeeConfigured = !useCatalogDefault;
          ep.agreedFeeZeroApproved = !useCatalogDefault && targetNewFee === 0;
          ep.feeAgreementSource = useCatalogDefault ? 'CATALOG_DEFAULT' : 'ADMIN_CUSTOM';
          ep.remainingBalance = epAlreadyCovered ? 0 : epResult.newRemainingBalance;
          if (epAlreadyCovered) {
            ep.paymentStatus = 'PAID';
          } else if (amountPaid > 0 || targetNewFee === 0) {
            ep.paymentStatus = epResult.newPaymentStatus;
          }
          if (Array.isArray(ep.privateTutorAssignments) && ep.privateTutorAssignments.length > 0) {
            const hasPctEntry = ep.privateTutorAssignments.some(
              (item: any) => normalizeTutorPayoutBasis(item?.payoutBasis) === 'PERCENTAGE_OF_PROGRAMME_FEE'
            );
            if (hasPctEntry) {
              const recalculated = normalizeEnrolmentTutorEntries(ep.privateTutorAssignments, null, targetNewFee);
              const combined = Math.round(recalculated.reduce((s, e) => s + (e.payoutRate || 0), 0) * 100) / 100;
              ep.privateTutorAssignments = recalculated;
              ep.tutorPayoutRate = combined;
              ep.privateTutorPayoutRate = combined;
            }
          }
        } else {
          ep.nextPeriodAgreedFee = targetNewFee;
        }
        enrolledList[matchIdx] = ep;
        studentPatch.enrolledPrograms = enrolledList;
      }

      const matchesPrimaryStudentProg =
        Boolean(programId) &&
        [stuData.currentBillableProgramId, stuData.currentProgramId, stuData.programId]
          .map((v: any) => String(v || '').trim())
          .includes(programId);

      if (!resolvedEnrId || matchIdx < 0 || enrolledList.length <= 1 || matchesPrimaryStudentProg) {
        const existingFee = resolveProgrammeContractFee(stuData) || standardCatalogFee;
        const amountPaid = Math.max(0, Number(stuData.amountPaid || 0));
        if (!computedResult) {
          historyEntry.previousAgreedFee = existingFee;
          computedResult = computeFeeAgreementChange({
            existingAgreedFee: existingFee,
            newAgreedFee: targetNewFee,
            amountPaid,
            effectiveScope,
            standardCatalogFee,
          });
        }
        const coreResult = computeFeeAgreementChange({
          existingAgreedFee: existingFee,
          newAgreedFee: targetNewFee,
          amountPaid,
          effectiveScope,
          standardCatalogFee,
        });
        const existingHistory = Array.isArray(stuData.agreedFeeHistory) ? stuData.agreedFeeHistory.slice(-24) : [];
        studentPatch.agreedFeeEffectiveScope = effectiveScope;
        studentPatch.agreedFeeUpdatedAt = nowIso;
        studentPatch.agreedFeeUpdatedBy = actor.uid;
        studentPatch.agreedFeeUpdatedByName = actor.name;
        studentPatch.agreedFeeHistory = [...existingHistory, historyEntry];
        studentPatch.negotiatedNotes = negotiatedNotes || stuData.negotiatedNotes || null;
        if (effectiveScope === 'CURRENT_PERIOD') {
          studentPatch.parentAgreedFee = useCatalogDefault ? deleteField() : targetNewFee;
          studentPatch.agreedFee = targetNewFee;
          studentPatch.approvedFee = targetNewFee;
          studentPatch.tuitionFee = targetNewFee;
          studentPatch.fee = targetNewFee;
          studentPatch.amount = targetNewFee;
          studentPatch.agreedFeeSetByAdmin = !useCatalogDefault;
          studentPatch.agreedFeeConfigured = !useCatalogDefault;
          studentPatch.agreedFeeZeroApproved = !useCatalogDefault && targetNewFee === 0;
          studentPatch.feeAgreementSource = useCatalogDefault ? 'CATALOG_DEFAULT' : 'ADMIN_CUSTOM';
          studentPatch.remainingBalance = coreResult.newRemainingBalance;
          if (amountPaid > 0 || targetNewFee === 0) {
            studentPatch.paymentStatus = coreResult.newPaymentStatus;
          }
        } else {
          studentPatch.nextPeriodAgreedFee = targetNewFee;
        }
      }

      if (indSnap?.exists()) await setDoc(indRef, studentPatch, { merge: true });
      if (stdSnap?.exists()) await setDoc(stdRef, studentPatch, { merge: true });

      if (effectiveScope === 'CURRENT_PERIOD') {
        const childSubIds = Array.from(
          new Set([
            ...(parentId ? [`parent_${parentId}_child_${childId}`] : []),
            `student_${childId}`,
          ])
        );
        const childSubSnaps = await Promise.all(
          childSubIds.map((sid) => getDoc(doc(db, 'billingSubscriptions', sid)).catch(() => null))
        );
        for (const cSubSnap of childSubSnaps) {
          if (!cSubSnap?.exists()) continue;
          await setDoc(
            doc(db, 'billingSubscriptions', cSubSnap.id),
            {
              amount: targetNewFee,
              agreedFee: targetNewFee,
              parentAgreedFee: useCatalogDefault ? deleteField() : targetNewFee,
              agreedFeeSetByAdmin: !useCatalogDefault,
              agreedFeeZeroApproved: !useCatalogDefault && targetNewFee === 0,
              remainingBalance: computedResult ? computedResult.newRemainingBalance : targetNewFee,
              ...(billingCycle ? { billingCycle } : {}),
              ...(clearNextDueDate
                ? { nextDueDate: deleteField(), nextDueAt: deleteField(), currentPeriodEndAt: deleteField() }
                : nextDueDateInput
                  ? { nextDueDate: nextDueDateInput, nextDueAt: nextDueDateInput, currentPeriodEndAt: nextDueDateInput }
                  : {}),
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }
    } else if (!resolvedEnrId) {
      throw new Error('Student record was not found.');
    }

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'PROGRAMME_FEE_AGREEMENT_UPDATED',
      targetAccountId: parentId || childId,
      targetId: resolvedEnrId || programId || childId,
      parentId: parentId || null,
      childId,
      actorUid: actor.uid,
      actorName: actor.name,
      actorEmail: actor.email,
      summary: `Updated agreed fee for ${targetDescription} to ₦${targetNewFee.toLocaleString('en-NG')}`,
      createdAt: nowIso,
    }).catch(() => undefined);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    return {
      ok: true,
      agreement: computedResult,
      historyEntry,
    } as unknown as T;
  }

  // 17. ADVANCE STUDENT TO NEXT SERIES STAGE
  if (action === 'advance_student_series_stage') {
    const actor = await resolveCurrentAdminActor();
    const parentId = asStr(body.parentId);
    const childId = asStr(body.childId || body.studentId);
    const completedStageId = asStr(body.completedStageProgramId || body.currentProgramId);
    const programmeEnrollmentId = asStr(body.programmeEnrollmentId) || null;
    if (!childId) throw new Error('Student ID is required to advance a series stage.');

    const indRef = doc(db, 'individualStudents', childId);
    const stdRef = doc(db, 'students', childId);
    const [indSnap, stdSnap, catSnap, progSnap, priorSnap] = await Promise.all([
      getDoc(indRef).catch(() => null),
      getDoc(stdRef).catch(() => null),
      getDocs(query(collection(db, 'programs'), limit(200))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'courseProgress'), where('studentId', '==', childId), limit(100))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'priorLearningRecognitions'), where('studentId', '==', childId), limit(100))).catch(() => ({ docs: [] as any[] })),
    ]);

    const childData = indSnap?.exists() ? indSnap.data() || {} : stdSnap?.exists() ? stdSnap.data() || {} : null;
    if (!childData) throw new Error('Student record was not found.');

    const catalogMap = new Map<string, any>();
    for (const d of catSnap.docs || []) catalogMap.set(d.id, { id: d.id, ...(d.data() || {}) });

    const preRes = resolveStudentSeriesBillingState({
      student: childData,
      catalogPrograms: catalogMap,
      courseProgressRecords: (progSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
      priorLearningRecords: (priorSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
      teachingMode: asStr(childData.deliveryType || childData.teachingMode),
    });

    const stageToCompleteId =
      completedStageId ||
      preRes.primaryBillableStage?.programId ||
      asStr(childData.currentBillableProgramId || childData.programId);
    if (!stageToCompleteId) throw new Error('No active stage could be resolved for this student.');

    const postRes = resolveStudentSeriesBillingState({
      student: childData,
      catalogPrograms: catalogMap,
      courseProgressRecords: (progSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
      priorLearningRecords: (priorSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
      extraCompletedIds: [stageToCompleteId],
      teachingMode: asStr(childData.deliveryType || childData.teachingMode),
    });

    const pathway = postRes.pathwayByProgramId.get(stageToCompleteId) || postRes.primarySeriesPathway;
    const nextStage = pathway?.currentStage || postRes.primaryBillableStage || null;
    const nowIso = new Date().toISOString();
    const updatedCompletedIds = Array.from(new Set([...postRes.allCompletedStageIds, stageToCompleteId]));
    const nextFee = nextStage ? Math.max(0, Number(nextStage.fee || 0)) : 0;

    const studentPatch: Record<string, any> = {
      completedProgramIds: updatedCompletedIds,
      completedStageProgramIds: updatedCompletedIds,
      autoAdvanceToNextStage: true,
      updatedAt: nowIso,
    };
    if (nextStage) {
      studentPatch.currentStageProgramId = nextStage.programId;
      studentPatch.currentBillableProgramId = nextStage.programId;
      studentPatch.currentBillableProgramTitle = nextStage.title;
      studentPatch.programId = nextStage.programId;
      studentPatch.programTitle = nextStage.title;
      studentPatch.agreedFee = nextFee;
      studentPatch.tuitionFee = nextFee;
      studentPatch.fee = nextFee;
      studentPatch.amountPaid = 0;
      studentPatch.remainingBalance = nextFee;
      studentPatch.paymentStatus = nextFee > 0 ? 'UNPAID' : 'PAID';
    } else {
      studentPatch.currentStageProgramId = null;
      studentPatch.currentBillableProgramId = null;
      studentPatch.remainingBalance = 0;
      studentPatch.paymentStatus = 'PAID';
    }

    if (indSnap?.exists()) await setDoc(indRef, studentPatch, { merge: true });
    if (stdSnap?.exists()) await setDoc(stdRef, studentPatch, { merge: true });

    if (programmeEnrollmentId && nextStage) {
      await setDoc(
        doc(db, 'programme_enrollments', programmeEnrollmentId),
        {
          programId: nextStage.programId,
          programTitle: nextStage.title,
          programName: nextStage.title,
          agreedFee: nextFee,
          tuitionFee: nextFee,
          fee: nextFee,
          amountPaid: 0,
          remainingBalance: nextFee,
          paymentStatus: nextFee > 0 ? 'UNPAID' : 'PAID',
          updatedAt: nowIso,
        },
        { merge: true }
      ).catch(() => undefined);
    }

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'ADVANCE_STUDENT_SERIES_STAGE',
      targetAccountId: parentId || childId,
      targetId: childId,
      parentId: parentId || null,
      childId,
      actorUid: actor.uid,
      actorName: actor.name,
      actorEmail: actor.email,
      summary: nextStage
        ? `Advanced billing stage to "${nextStage.title}" (₦${nextFee.toLocaleString('en-NG')})`
        : 'Marked final stage completed',
      createdAt: nowIso,
    }).catch(() => undefined);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystarbliss:entitlement-refresh'));
    }

    return {
      ok: true,
      childId,
      completedStageId: stageToCompleteId,
      nextStage: nextStage ? { programId: nextStage.programId, title: nextStage.title, fee: nextFee } : null,
      seriesCompleted: !nextStage,
    } as unknown as T;
  }

  if (action === 'update_programme_tutor_assignment') {
    const actor = await resolveCurrentAdminActor();
    const nowIso = new Date().toISOString();
    let enrId = asStr(body.programmeEnrollmentId);
    let existingEnrData: Record<string, any> | null = null;
    if (enrId) {
      const snap = await getDoc(doc(db, 'programme_enrollments', enrId)).catch(() => null);
      if (snap?.exists()) existingEnrData = snap.data() || {};
    }

    const studentId = asStr(body.studentId || body.childId || existingEnrData?.studentDocId || existingEnrData?.studentId);
    const programId = asStr(body.programId || existingEnrData?.programId || existingEnrData?.programmeId);
    if (!studentId || !programId) {
      throw new Error('Student and programme are required to update tutor assignment.');
    }

    if (!enrId) {
      const qSnap = await getDocs(
        query(collection(db, 'programme_enrollments'), where('studentDocId', '==', studentId), limit(30))
      ).catch(() => ({ docs: [] as any[] }));
      const found = (qSnap.docs || []).find((d: any) => asStr(d.data()?.programId || d.data()?.programmeId) === programId);
      if (found) {
        enrId = found.id;
        existingEnrData = found.data() || {};
      } else {
        const safeSid = studentId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
        const safePid = programId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
        enrId = `enr_${safeSid}_${safePid}`;
      }
    }

    const effectiveProgrammeFee = Number(
      body.programmeAgreedFee ??
        body.agreedFee ??
        existingEnrData?.agreedFee ??
        existingEnrData?.parentAgreedFee ??
        existingEnrData?.approvedFee ??
        existingEnrData?.tuitionFee ??
        existingEnrData?.fee ??
        0
    );

    const hasExplicitMultiList = Array.isArray(body.tutorAssignments);
    const rawEntries: EnrolmentTutorEntry[] = hasExplicitMultiList
      ? normalizeEnrolmentTutorEntries(body.tutorAssignments, null, effectiveProgrammeFee)
      : normalizeEnrolmentTutorEntries(
          null,
          {
            tutorId: body.tutorId,
            tutorName: body.tutorName,
            tutorEmail: body.tutorEmail,
            payoutRate: body.tutorPayoutRate ?? existingEnrData?.tutorPayoutRate ?? 0,
          },
          effectiveProgrammeFee
        );

    const resolvedEntries: EnrolmentTutorEntry[] = await Promise.all(
      rawEntries.map(async (entry) => {
        let name = asStr(entry.tutorName);
        let email = asStr(entry.tutorEmail);
        if (!name || !email) {
          const tSnap = await getDoc(doc(db, 'users', entry.tutorId)).catch(() => null);
          if (tSnap?.exists()) {
            const td = tSnap.data() || {};
            name = name || asStr(td.name || td.fullName || td.displayName || td.email) || entry.tutorId;
            email = email || asStr(td.email);
          }
        }
        const basis = normalizeTutorPayoutBasis(entry.payoutBasis);
        const payoutPercentage =
          basis === 'PERCENTAGE_OF_PROGRAMME_FEE' &&
          typeof entry.payoutPercentage === 'number' &&
          entry.payoutPercentage > 0
            ? Math.round(Math.min(100, Math.max(0, entry.payoutPercentage)) * 100) / 100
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
    const resolvedTutorEmail = primaryTutor?.tutorEmail || '';
    const assignedTutorIdsForEnrolment = resolvedEntries.map((e) => e.tutorId);
    const assignedTutorNamesForEnrolment = resolvedEntries.map((e) => e.tutorName).filter(Boolean);

    const rawDelivery = asStr(body.deliveryType || body.teachingMode || existingEnrData?.deliveryType).toUpperCase();
    const resolvedDelivery: 'PUBLIC_GROUP' | 'PRIVATE_MENTORSHIP' =
      rawDelivery === 'PRIVATE_MENTORSHIP' || rawDelivery.includes('PRIVATE') || rawDelivery.includes('1-ON-1')
        ? 'PRIVATE_MENTORSHIP'
        : 'PUBLIC_GROUP';
    const payoutRate = cleanTutorId
      ? Math.round(resolvedEntries.reduce((sum, e) => sum + (Number(e.payoutRate) || 0), 0) * 100) / 100
      : 0;
    const hasAnyPositiveRate = resolvedEntries.some((e) => e.payoutRate > 0);
    const billingCycle = (asStr(body.billingCycle || existingEnrData?.billingCycle || existingEnrData?.cycle) || 'monthly').toLowerCase();
    const resolvedTitle = asStr(body.programTitle || body.programName || existingEnrData?.programTitle || existingEnrData?.programName) || programId;

    const [indSnap, stdSnap] = await Promise.all([
      getDoc(doc(db, 'individualStudents', studentId)).catch(() => null),
      getDoc(doc(db, 'students', studentId)).catch(() => null),
    ]);
    const studentDoc = indSnap?.exists() ? indSnap.data() || {} : stdSnap?.exists() ? stdSnap.data() || {} : {};

    const stuPayStatus = asStr(studentDoc.paymentStatus).toUpperCase();
    const stuPaidThrough = asStr(studentDoc.paidThrough || studentDoc.nextDueDate || studentDoc.currentPeriodEndAt);
    const stuPaidThroughMs = stuPaidThrough ? Date.parse(stuPaidThrough) : NaN;
    const inheritPaidCycle =
      (stuPayStatus === 'PAID' || stuPayStatus === 'COMPLETED') &&
      (!Number.isFinite(stuPaidThroughMs) || stuPaidThroughMs > Date.now());

    await setDoc(
      doc(db, 'programme_enrollments', enrId),
      {
        studentDocId: studentId,
        studentId,
        ...(studentDoc.firebaseUid ? { studentUid: String(studentDoc.firebaseUid) } : {}),
        studentName: asStr(existingEnrData?.studentName || studentDoc.fullName || studentDoc.name) || 'Student',
        ...(studentDoc.parentId || studentDoc.parentUid
          ? { parentId: String(studentDoc.parentId || studentDoc.parentUid) }
          : {}),
        programId,
        programTitle: resolvedTitle,
        programName: resolvedTitle,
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
        tutorAssignmentStatus: cleanTutorId ? 'ACTIVE' : 'UNASSIGNED',
        tutorExplicitlyUnassigned: !cleanTutorId,
        requiresTutorAssignment: resolvedDelivery === 'PRIVATE_MENTORSHIP' && (!cleanTutorId || !hasAnyPositiveRate),
        tutorAssignedAt: cleanTutorId ? nowIso : null,
        tutorAssignedBy: actor.uid,
        tutorAssignmentNotes: asStr(body.notes || body.reason) || null,
        updatedAt: nowIso,
        ...(!existingEnrData
          ? {
              createdAt: nowIso,
              status: 'ACTIVE',
              enrollmentStatus: 'ACTIVE',
              billingSource: studentDoc.schoolId ? 'SCHOOL_FUNDED' : 'PARENT_FUNDED',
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
                    paymentStatus: 'PAID',
                    remainingBalance: 0,
                    ...(stuPaidThrough ? { paidThrough: stuPaidThrough, nextDueDate: stuPaidThrough } : {}),
                  }
                : stuPaidThrough
                ? { nextDueDate: stuPaidThrough }
                : {}),
            }
          : {}),
      },
      { merge: true }
    );

    const buildStudentPatch = (raw: Record<string, any>) => {
      const list = Array.isArray(raw.enrolledPrograms) ? raw.enrolledPrograms : [];
      const entryFields = {
        programId,
        programTitle: resolvedTitle,
        programName: resolvedTitle,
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
        tutorExplicitlyUnassigned: !cleanTutorId,
        updatedAt: nowIso,
      };
      let matched = false;
      const nextList = list.map((entry: any) => {
        if (typeof entry === 'string') {
          if (entry === programId || entry.trim().toLowerCase() === resolvedTitle.toLowerCase()) {
            matched = true;
            return { id: programId, ...entryFields };
          }
          return entry;
        }
        if (entry && typeof entry === 'object') {
          const ePid = asStr(entry.programId || entry.id);
          const eEnrId = asStr(entry.programmeEnrollmentId);
          if ((eEnrId && eEnrId === enrId) || (ePid && ePid === programId)) {
            matched = true;
            return { ...entry, ...entryFields };
          }
        }
        return entry;
      });
      if (!matched) {
        nextList.push({ id: programId, ...entryFields });
      }

      const idSet = new Set<string>();
      for (const e of nextList) {
        if (!e || typeof e !== 'object') continue;
        const sid = asStr(e.tutorId || e.assignedTutorId);
        if (sid) idSet.add(sid);
        if (Array.isArray(e.assignedTutorIds)) {
          for (const id of e.assignedTutorIds) {
            const clean = asStr(id);
            if (clean) idSet.add(clean);
          }
        }
        if (Array.isArray(e.privateTutorAssignments)) {
          for (const item of e.privateTutorAssignments) {
            const clean = asStr(item?.tutorId || item?.assignedTutorId);
            if (clean) idSet.add(clean);
          }
        }
      }

      const isPrimaryOrSingle = nextList.length <= 1 || asStr(raw.currentBillableProgramId || raw.programId) === programId;
      return {
        enrolledPrograms: nextList,
        assignedTutorIds: Array.from(idSet),
        ...(isPrimaryOrSingle
          ? {
              tutorId: cleanTutorId || '',
              assignedTutorId: cleanTutorId || '',
              tutorName: resolvedTutorName || '',
              assignedTutorName: resolvedTutorName || '',
              privateTutorAssignments: resolvedEntries,
              tutorPayoutRate: payoutRate,
            }
          : {}),
        updatedAt: nowIso,
      };
    };

    if (indSnap?.exists()) await setDoc(doc(db, 'individualStudents', studentId), buildStudentPatch(indSnap.data() || {}), { merge: true });
    if (stdSnap?.exists()) await setDoc(doc(db, 'students', studentId), buildStudentPatch(stdSnap.data() || {}), { merge: true });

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
    } as unknown as T;
  }

  if (action === 'align_active_billing_cycle') {
    if (!actor.isSuperAdmin) {
      throw new Error('Only a super administrator can align active billing cycles.');
    }
    const targetIso = normalizeRenewalAlignmentDate(body.nextDueDate || body.paidThrough);
    if (!targetIso) {
      throw new Error('A valid renewal due date (YYYY-MM-DD) is required.');
    }
    const targetParentId = asStr(body.parentId);
    const reason = asStr(
      body.reason || `Administrative billing cycle alignment — all active learners marked paid through ${targetIso.slice(0, 10)}`
    );
    const nowIso = new Date().toISOString();

    const [indSnap, stdSnap, enrSnap, subSnap, restSnap] = await Promise.all([
      getDocs(query(collection(db, 'individualStudents'), limit(1000))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'students'), limit(1000))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'programme_enrollments'), limit(1000))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'billingSubscriptions'), limit(1000))).catch(() => ({ docs: [] } as any)),
      getDocs(query(collection(db, 'accountRestrictions'), where('status', '==', 'ACTIVE'), limit(500))).catch(() => ({ docs: [] } as any)),
    ]);

    const matchesParentScope = (raw: any): boolean => {
      if (!targetParentId) return true;
      const refs = [raw?.parentId, raw?.parentUid, raw?.parentUserId, raw?.guardianId, raw?.linkedParentUid]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      return refs.includes(targetParentId);
    };

    const commitOps: Array<() => Promise<unknown>> = [];
    const touchedStudentIds = new Set<string>();
    const touchedParentIds = new Set<string>(targetParentId ? [targetParentId] : []);
    let updatedStudents = 0;
    let updatedEnrollments = 0;
    let updatedSubscriptions = 0;
    let liftedRestrictions = 0;
    let skippedGhostStubs = 0;

    const processStudentCollection = (colName: 'individualStudents' | 'students', docs: any[]) => {
      for (const d of docs) {
        const raw = d.data() || {};
        if (!matchesParentScope(raw)) continue;
        const result = buildStudentRenewalAlignmentPatch(raw, targetIso, actor.uid, nowIso);
        if (result.skip || !('patch' in result)) {
          if (result.skip && result.reason === 'ghost_or_nameless') skippedGhostStubs += 1;
          continue;
        }
        updatedStudents += 1;
        touchedStudentIds.add(d.id);
        if (raw.firebaseUid) touchedStudentIds.add(String(raw.firebaseUid).trim());
        if (raw.studentDocId) touchedStudentIds.add(String(raw.studentDocId).trim());
        const pId = String(raw.parentId || raw.parentUid || raw.parentUserId || raw.guardianId || '').trim();
        if (pId) touchedParentIds.add(pId);
        const patch = result.patch;
        commitOps.push(() => setDoc(doc(db, colName, d.id), patch, { merge: true }));
      }
    };

    processStudentCollection('individualStudents', indSnap.docs || []);
    processStudentCollection('students', stdSnap.docs || []);

    for (const d of enrSnap.docs || []) {
      const raw = d.data() || {};
      if (!shouldAlignProgrammeEnrollmentRecord(raw)) continue;
      if (targetParentId) {
        const sid = String(raw.studentDocId || raw.studentId || raw.studentUid || '').trim();
        if (!matchesParentScope(raw) && !touchedStudentIds.has(sid)) continue;
      }
      updatedEnrollments += 1;
      const pId = String(raw.parentId || raw.parentUid || '').trim();
      if (pId) touchedParentIds.add(pId);
      commitOps.push(() =>
        setDoc(
          doc(db, 'programme_enrollments', d.id),
          {
            paymentStatus: 'PAID',
            status: 'ACTIVE',
            remainingBalance: 0,
            paidThrough: targetIso,
            nextDueDate: targetIso,
            billingCycleAlignedAt: nowIso,
            billingCycleAlignedBy: actor.uid,
            updatedAt: nowIso,
          },
          { merge: true }
        )
      );
    }

    for (const d of subSnap.docs || []) {
      const raw = d.data() || {};
      if (!shouldAlignBillingSubscriptionRecord(raw)) continue;
      if (targetParentId) {
        const sid = String(raw.studentId || raw.accountId || '').trim();
        if (!matchesParentScope(raw) && !touchedStudentIds.has(sid) && String(raw.accountId || '').trim() !== targetParentId) {
          continue;
        }
      }
      updatedSubscriptions += 1;
      commitOps.push(() =>
        setDoc(
          doc(db, 'billingSubscriptions', d.id),
          {
            status: 'ACTIVE',
            remainingBalance: 0,
            currentPeriodEndAt: targetIso,
            nextDueAt: targetIso,
            nextDueDate: targetIso,
            billingCycleAlignedAt: nowIso,
            billingCycleAlignedBy: actor.uid,
            updatedAt: nowIso,
          },
          { merge: true }
        )
      );
    }

    for (const d of restSnap.docs || []) {
      const raw = d.data() as AccountRestrictionRecord;
      if (!isPaymentRestrictionRecord(raw)) continue;
      if (targetParentId) {
        const tId = String(raw.targetAccountId || '').trim();
        if (tId !== targetParentId && !touchedStudentIds.has(tId)) continue;
      }
      liftedRestrictions += 1;
      commitOps.push(() =>
        setDoc(
          doc(db, 'accountRestrictions', d.id),
          {
            status: 'LIFTED',
            liftedAt: nowIso,
            liftedByUid: actor.uid,
            liftedByName: actor.name,
            unlockReason: reason,
            updatedAt: nowIso,
          },
          { merge: true }
        )
      );
    }

    for (const pUid of touchedParentIds) {
      commitOps.push(async () => {
        const uSnap = await getDoc(doc(db, 'users', pUid)).catch(() => null);
        if (!uSnap || !uSnap.exists()) return;
        await setDoc(
          doc(db, 'users', pUid),
          {
            billing: {
              status: 'CLEAR',
              remainingBalance: 0,
              paidThrough: targetIso,
              nextDueDate: targetIso,
              updatedAt: nowIso,
            },
          },
          { merge: true }
        );
      });
    }

    for (let i = 0; i < commitOps.length; i += 20) {
      await Promise.all(commitOps.slice(i, i + 20).map((fn) => fn()));
    }

    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'ALIGN_ACTIVE_BILLING_CYCLE',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetParentId: targetParentId || null,
      nextDueDate: targetIso,
      reason,
      updatedStudents,
      updatedEnrollments,
      updatedSubscriptions,
      liftedRestrictions,
      skippedGhostStubs,
      createdAt: nowIso,
    }).catch(() => undefined);

    return {
      aligned: true,
      nextDueDate: targetIso,
      updatedStudents,
      updatedEnrollments,
      updatedSubscriptions,
      liftedRestrictions,
      skippedGhostStubs,
    } as unknown as T;
  }

  return null;
}

// =========================================================================
// CONTROLLED TEST FINANCIAL DATA RESET — SERVER-ONLY ENFORCEMENT
// =========================================================================
export async function handleFinancialResetFirestoreFallback<T>(
  _action: string,
  _body: Record<string, unknown>
): Promise<T> {
  throw new Error(
    'Controlled Financial Data Reset is strictly restricted to the server-side Firebase Admin SDK endpoint (/.netlify/functions/admin-financial-reset) and cannot run in the browser.'
  );
}

