import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { billingPost } from './billing';
import { dispatchActionableAlert } from './adminAlertDispatcher';
import {
  type PaystackBillingInterval,
  type ProgramBillingType,
  normalizePaystackBillingInterval,
} from './programHierarchy';

export type ProgrammeEnrollmentStatus =
  | 'PENDING_ADMIN_REVIEW'
  | 'APPROVED_AWAITING_PAYMENT'
  | 'PARTIALLY_PAID'
  | 'ACTIVE'
  | 'RENEWAL_DUE'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

export type ProgrammeApplicationStatus =
  | 'submitted'
  | 'under_review'
  | 'changes_requested'
  | 'approved'
  | 'agreement_awaiting_signature'
  | 'awaiting_payment'
  | 'payment_pending'
  | 'active'
  | 'rejected';

export type ProgrammeAgreementStatus =
  | 'not_required'
  | 'not_sent'
  | 'sent'
  | 'signed'
  | 'declined';

export type ProgrammePaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'RENEWAL_DUE';

export type BillingResponsibility =
  | 'STUDENT_SELF_FUNDED'
  | 'PARENT_FUNDED'
  | 'SCHOOL_FUNDED';

export type StudentRegistrationCategory = 'individual' | 'school' | 'parent';

export interface ProgrammeEnrollmentPaymentHistoryItem {
  reference: string;
  amount: number;
  baseAmount: number;
  transactionFee: number;
  paidAt: string;
  cycleNumber: number;
  method?: string;
}

export interface ProgrammeEnrollmentRecord {
  id: string;
  studentUid: string;
  studentDocId: string;
  studentName: string;
  studentEmail: string;
  studentRegistrationType: 'individual' | 'school';
  schoolId: string | null;
  schoolName: string | null;
  programId: string;
  programSlug: string;
  programTitle: string;
  parentProgramId: string | null;
  breadcrumbPath: string;
  deliveryOption: string;
  billingResponsibility: BillingResponsibility;
  enrollmentStatus: ProgrammeEnrollmentStatus;
  applicationStatus: ProgrammeApplicationStatus;
  paymentStatus: ProgrammePaymentStatus;
  approvedFee: number;
  amountPaid: number;
  remainingBalance: number;
  currency: string;
  billingType: ProgramBillingType;
  billingInterval: PaystackBillingInterval | null;
  billingCycle: 'monthly' | 'termly' | 'cohort' | 'one_time';
  billingCycleCount: number | null;
  gracePeriodDays: number;
  amountMinorUnits: number;
  setupFee: number;
  setupFeeMinorUnits: number;
  paymentRequired: boolean;
  requiresApproval: boolean;
  requiresAgreement: boolean;
  agreementStatus: ProgrammeAgreementStatus;
  agreementId: string | null;
  agreementSignedAt: string | null;
  invoiceId: string | null;
  invoiceStatus: string | null;
  invoiceDueDate: string | null;
  pricingSnapshot: Record<string, any> | null;
  applicantNotes: string;
  applicantTermsAccepted: boolean;
  changesRequestedNote: string | null;
  subscriptionId: string | null;
  subscriptionStatus: string | null;
  paystackPlanCode: string | null;
  paystackSubscriptionCode: string | null;
  cancelAtPeriodEnd: boolean;
  recurringConsentAccepted: boolean;
  durationWeeks: number;
  allowDepositAccess: boolean;
  depositAmount: number;
  paidThrough: string | null;
  nextDueDate: string | null;
  cycleNumber: number;
  adminNotes: string;
  rejectionReason: string | null;
  feeSource: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  emailDeliveryStatus: 'NOT_SENT' | 'SENT' | 'FAILED';
  emailDeliveryError: string | null;
  emailLastSentAt: string | null;
  paymentHistory: ProgrammeEnrollmentPaymentHistoryItem[];
  source: string;
  createdAt: any;
  updatedAt: any;
}

export const QUALIFYING_BILLING_STATUSES: ReadonlySet<ProgrammeEnrollmentStatus> = new Set([
  'APPROVED_AWAITING_PAYMENT',
  'PARTIALLY_PAID',
  'ACTIVE',
  'RENEWAL_DUE',
]);

export const PAYABLE_ENROLLMENT_STATUSES: ReadonlySet<ProgrammeEnrollmentStatus> = new Set([
  'APPROVED_AWAITING_PAYMENT',
  'PARTIALLY_PAID',
  'RENEWAL_DUE',
]);

export function normalizeEnrollmentStatus(raw: unknown): ProgrammeEnrollmentStatus {
  const s = String(raw || '').trim().toUpperCase();
  const allowed: ProgrammeEnrollmentStatus[] = [
    'PENDING_ADMIN_REVIEW',
    'APPROVED_AWAITING_PAYMENT',
    'PARTIALLY_PAID',
    'ACTIVE',
    'RENEWAL_DUE',
    'REJECTED',
    'CANCELLED',
    'EXPIRED',
  ];
  return allowed.includes(s as ProgrammeEnrollmentStatus)
    ? (s as ProgrammeEnrollmentStatus)
    : 'PENDING_ADMIN_REVIEW';
}

export function normalizePaymentStatus(raw: unknown): ProgrammePaymentStatus {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'PAID' || s === 'PARTIALLY_PAID' || s === 'RENEWAL_DUE' || s === 'UNPAID') {
    return s;
  }
  return 'UNPAID';
}

export function normalizeAgreementStatus(
  raw: unknown,
  requiresAgreement = false
): ProgrammeAgreementStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s === 'not_required' ||
    s === 'not_sent' ||
    s === 'sent' ||
    s === 'signed' ||
    s === 'declined'
  ) {
    return s;
  }
  return requiresAgreement ? 'not_sent' : 'not_required';
}

export function deriveApplicationStatus(raw: Record<string, any>): ProgrammeApplicationStatus {
  const explicit = String(raw.applicationStatus || '').trim().toLowerCase();
  const allowed: ProgrammeApplicationStatus[] = [
    'submitted',
    'under_review',
    'changes_requested',
    'approved',
    'agreement_awaiting_signature',
    'awaiting_payment',
    'payment_pending',
    'active',
    'rejected',
  ];
  const enrollmentStatus = normalizeEnrollmentStatus(raw.enrollmentStatus);
  const requiresAgreement = raw.requiresAgreement === true;
  const agreementStatus = normalizeAgreementStatus(raw.agreementStatus, requiresAgreement);

  if (enrollmentStatus === 'ACTIVE') return 'active';
  if (enrollmentStatus === 'REJECTED' || enrollmentStatus === 'CANCELLED') return 'rejected';
  if (
    requiresAgreement &&
    agreementStatus !== 'signed' &&
    (agreementStatus === 'sent' ||
      explicit === 'agreement_awaiting_signature' ||
      enrollmentStatus === 'APPROVED_AWAITING_PAYMENT')
  ) {
    return 'agreement_awaiting_signature';
  }
  if (
    explicit &&
    explicit !== 'agreement_awaiting_signature' &&
    allowed.includes(explicit as ProgrammeApplicationStatus)
  ) {
    return explicit as ProgrammeApplicationStatus;
  }
  if (
    enrollmentStatus === 'APPROVED_AWAITING_PAYMENT' ||
    enrollmentStatus === 'PARTIALLY_PAID' ||
    enrollmentStatus === 'RENEWAL_DUE'
  ) {
    return 'awaiting_payment';
  }
  return 'submitted';
}

export function isEnrollmentAgreementBlockingPayment(
  enr: Pick<ProgrammeEnrollmentRecord, 'requiresAgreement' | 'agreementStatus'>
): boolean {
  return Boolean(enr.requiresAgreement && enr.agreementStatus !== 'signed');
}

/**
 * Pure helper to determine a student account's true registration type and
 * whether they are permitted to self-discover and request self-funded programmes.
 *
 * CRITICAL POLICY:
 * - Individual students (`individual`) -> CAN self-discover and self-enrol.
 * - School students (`school`) -> CAN self-discover and request STUDENT_SELF_FUNDED programmes
 *   independently without affecting school-funded tracks or school billing.
 * - Parent-enrolled child accounts (`parent`) -> MUST NOT self-discover or self-enrol.
 */
export function resolveStudentPortalEligibility(input: {
  registrationType?: string | null;
  registrationSource?: string | null;
  parentId?: string | null;
  parentUid?: string | null;
  schoolId?: string | null;
  isIndependent?: boolean | null;
}): {
  registrationType: StudentRegistrationCategory;
  canSelfDiscoverAndEnroll: boolean;
  isParentManagedChild: boolean;
  isSchoolStudent: boolean;
} {
  const rawType = String(input.registrationType || '').trim().toLowerCase();
  const rawSource = String(input.registrationSource || '').trim().toLowerCase();
  const hasParentId = Boolean(String(input.parentId || input.parentUid || '').trim());
  const normalizedSchoolId = String(input.schoolId || '').trim().toLowerCase();
  const hasSchoolId =
    Boolean(normalizedSchoolId) &&
    normalizedSchoolId !== 'private' &&
    normalizedSchoolId !== 'individual' &&
    normalizedSchoolId !== 'none';

  const isParentSource =
    rawSource.includes('parent') || rawType === 'parent' || rawType === 'parent-enrolled';

  if (hasParentId || isParentSource) {
    return {
      registrationType: hasSchoolId ? 'school' : 'parent',
      canSelfDiscoverAndEnroll: false,
      isParentManagedChild: true,
      isSchoolStudent: hasSchoolId,
    };
  }

  if (
    hasSchoolId ||
    rawType === 'school' ||
    rawType === 'school-enrolled' ||
    rawSource.includes('school')
  ) {
    return {
      registrationType: 'school',
      canSelfDiscoverAndEnroll: true,
      isParentManagedChild: false,
      isSchoolStudent: true,
    };
  }

  return {
    registrationType: 'individual',
    canSelfDiscoverAndEnroll: true,
    isParentManagedChild: false,
    isSchoolStudent: false,
  };
}

/**
 * Determines whether a student's Payments & Fees tab should be unlocked.
 * - Never unlocked for parent-enrolled child accounts.
 * - Always unlocked for individual students.
 * - Unlocked for school students when they have at least one qualifying
 *   STUDENT_SELF_FUNDED programme enrolment record.
 */
export function shouldUnlockStudentBillingTab(params: {
  eligibility: ReturnType<typeof resolveStudentPortalEligibility>;
  selfFundedEnrollments: Array<Pick<ProgrammeEnrollmentRecord, 'enrollmentStatus' | 'billingResponsibility' | 'remainingBalance'>>;
}): boolean {
  if (params.eligibility.isParentManagedChild) return false;
  if (params.eligibility.registrationType === 'individual') return true;
  if (params.eligibility.isSchoolStudent) {
    return params.selfFundedEnrollments.some(
      (e) =>
        e.billingResponsibility === 'STUDENT_SELF_FUNDED' &&
        (QUALIFYING_BILLING_STATUSES.has(e.enrollmentStatus) || Number(e.remainingBalance || 0) > 0)
    );
  }
  return false;
}

export function normalizeProgrammeEnrollmentDoc(
  id: string,
  raw: Record<string, any>
): ProgrammeEnrollmentRecord {
  const approvedFee = Math.max(0, Number(raw.approvedFee || 0));
  const amountPaid = Math.max(0, Number(raw.amountPaid || 0));
  const remainingBalance =
    raw.remainingBalance !== undefined && raw.remainingBalance !== null
      ? Math.max(0, Number(raw.remainingBalance))
      : Math.max(0, approvedFee - amountPaid);

  const billingCycle: 'monthly' | 'termly' | 'cohort' | 'one_time' =
    raw.billingCycle === 'termly' ||
    raw.billingCycle === 'cohort' ||
    raw.billingCycle === 'one_time'
      ? raw.billingCycle
      : 'monthly';

  const billingType: ProgramBillingType =
    String(raw.billingType || '').toUpperCase() === 'RECURRING'
      ? 'RECURRING'
      : String(raw.billingType || '').toUpperCase() === 'ONE_TIME'
      ? 'ONE_TIME'
      : billingCycle === 'one_time' || billingCycle === 'cohort'
      ? 'ONE_TIME'
      : 'RECURRING';

  const billingInterval: PaystackBillingInterval | null =
    billingType === 'RECURRING'
      ? normalizePaystackBillingInterval(
          raw.billingInterval || (billingCycle === 'termly' ? 'quarterly' : 'monthly')
        )
      : null;

  const setupFee = Math.max(0, Number(raw.setupFee || 0));
  const requiresAgreement = raw.requiresAgreement === true;
  const agreementStatus = normalizeAgreementStatus(raw.agreementStatus, requiresAgreement);

  return {
    id,
    studentUid: String(raw.studentUid || ''),
    studentDocId: String(raw.studentDocId || raw.studentUid || ''),
    studentName: String(raw.studentName || 'Student'),
    studentEmail: String(raw.studentEmail || ''),
    studentRegistrationType: raw.studentRegistrationType === 'school' ? 'school' : 'individual',
    schoolId: raw.schoolId ? String(raw.schoolId) : null,
    schoolName: raw.schoolName ? String(raw.schoolName) : null,
    programId: String(raw.programId || ''),
    programSlug: String(raw.programSlug || raw.programId || ''),
    programTitle: String(raw.programTitle || 'Programme'),
    parentProgramId: raw.parentProgramId ? String(raw.parentProgramId) : null,
    breadcrumbPath: String(raw.breadcrumbPath || raw.programTitle || ''),
    deliveryOption: String(raw.deliveryOption || 'Online / Hybrid'),
    billingResponsibility:
      raw.billingResponsibility === 'PARENT_FUNDED' || raw.billingResponsibility === 'SCHOOL_FUNDED'
        ? raw.billingResponsibility
        : 'STUDENT_SELF_FUNDED',
    enrollmentStatus: normalizeEnrollmentStatus(raw.enrollmentStatus),
    applicationStatus: deriveApplicationStatus(raw),
    paymentStatus: normalizePaymentStatus(raw.paymentStatus),
    approvedFee,
    amountPaid,
    remainingBalance,
    currency: String(raw.currency || 'NGN').toUpperCase(),
    billingType,
    billingInterval,
    billingCycle,
    billingCycleCount:
      raw.billingCycleCount !== undefined && raw.billingCycleCount !== null && Number(raw.billingCycleCount) > 0
        ? Math.floor(Number(raw.billingCycleCount))
        : null,
    gracePeriodDays: Math.max(0, Number(raw.gracePeriodDays ?? 7)),
    amountMinorUnits: Math.round(approvedFee * 100),
    setupFee,
    setupFeeMinorUnits: Math.round(setupFee * 100),
    paymentRequired: raw.paymentRequired !== false,
    requiresApproval: raw.requiresApproval !== false,
    requiresAgreement,
    agreementStatus,
    agreementId: raw.agreementId ? String(raw.agreementId) : null,
    agreementSignedAt: raw.agreementSignedAt ? String(raw.agreementSignedAt) : null,
    invoiceId: raw.invoiceId ? String(raw.invoiceId) : null,
    invoiceStatus: raw.invoiceStatus ? String(raw.invoiceStatus) : null,
    invoiceDueDate: raw.invoiceDueDate ? String(raw.invoiceDueDate) : null,
    pricingSnapshot:
      raw.pricingSnapshot && typeof raw.pricingSnapshot === 'object' ? raw.pricingSnapshot : null,
    applicantNotes: String(raw.applicantNotes || ''),
    applicantTermsAccepted: raw.applicantTermsAccepted === true,
    changesRequestedNote: raw.changesRequestedNote ? String(raw.changesRequestedNote) : null,
    subscriptionId: raw.subscriptionId ? String(raw.subscriptionId) : null,
    subscriptionStatus: raw.subscriptionStatus ? String(raw.subscriptionStatus) : null,
    paystackPlanCode: raw.paystackPlanCode ? String(raw.paystackPlanCode) : null,
    paystackSubscriptionCode: raw.paystackSubscriptionCode
      ? String(raw.paystackSubscriptionCode)
      : null,
    cancelAtPeriodEnd: raw.cancelAtPeriodEnd === true,
    recurringConsentAccepted: raw.recurringConsentAccepted === true,
    durationWeeks: Math.max(1, Number(raw.durationWeeks || (billingCycle === 'termly' ? 12 : 4))),
    allowDepositAccess: raw.allowDepositAccess === true,
    depositAmount: Math.max(0, Number(raw.depositAmount || 0)),
    paidThrough: raw.paidThrough ? String(raw.paidThrough) : null,
    nextDueDate: raw.nextDueDate ? String(raw.nextDueDate) : null,
    cycleNumber: Math.max(1, Number(raw.cycleNumber || 1)),
    adminNotes: String(raw.adminNotes || ''),
    rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : null,
    feeSource: raw.feeSource ? String(raw.feeSource) : null,
    approvedBy: raw.approvedBy ? String(raw.approvedBy) : null,
    approvedByName: raw.approvedByName ? String(raw.approvedByName) : null,
    approvedAt: raw.approvedAt
      ? typeof raw.approvedAt?.toDate === 'function'
        ? raw.approvedAt.toDate().toISOString()
        : String(raw.approvedAt)
      : null,
    emailDeliveryStatus:
      raw.emailDeliveryStatus === 'SENT' || raw.emailDeliveryStatus === 'FAILED'
        ? raw.emailDeliveryStatus
        : 'NOT_SENT',
    emailDeliveryError: raw.emailDeliveryError ? String(raw.emailDeliveryError) : null,
    emailLastSentAt: raw.emailLastSentAt ? String(raw.emailLastSentAt) : null,
    paymentHistory: Array.isArray(raw.paymentHistory) ? raw.paymentHistory : [],
    source: String(raw.source || 'PORTAL_EXPLORE'),
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  };
}

export async function fetchStudentProgrammeEnrollments(
  studentUid: string
): Promise<ProgrammeEnrollmentRecord[]> {
  if (!studentUid) return [];
  const q = query(
    collection(db, 'programme_enrollments'),
    where('studentUid', '==', studentUid)
  );
  const snap = await getDocs(q);
  const items = snap.docs.map((d) =>
    normalizeProgrammeEnrollmentDoc(d.id, d.data() as Record<string, any>)
  );
  return items.sort((a, b) => {
    const aMs = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
    const bMs = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
    return bMs - aMs;
  });
}

export async function submitStudentProgrammeApplication(params: {
  studentUid: string;
  studentDocId: string;
  studentName: string;
  studentEmail: string;
  studentRegistrationType: 'individual' | 'school';
  schoolId?: string | null;
  schoolName?: string | null;
  programId: string;
  programSlug: string;
  programTitle: string;
  parentProgramId?: string | null;
  breadcrumbPath?: string;
  deliveryOption?: string;
  source?: string;
  applicantNotes?: string;
  applicantTermsAccepted?: boolean;
  billingType?: ProgramBillingType;
  billingInterval?: PaystackBillingInterval | null;
  requiresAgreement?: boolean;
  requiresApproval?: boolean;
  paymentRequired?: boolean;
  pricingSnapshot?: Record<string, any> | null;
}): Promise<{ id: string; alreadyExists: boolean; existing?: ProgrammeEnrollmentRecord }> {
  const existingList = await fetchStudentProgrammeEnrollments(params.studentUid);
  const activeDuplicate = existingList.find(
    (item) =>
      item.programId === params.programId &&
      !['REJECTED', 'CANCELLED', 'EXPIRED'].includes(item.enrollmentStatus)
  );

  if (activeDuplicate) {
    return {
      id: activeDuplicate.id,
      alreadyExists: true,
      existing: activeDuplicate,
    };
  }

  const requestedBillingType: ProgramBillingType =
    params.billingType === 'RECURRING' ? 'RECURRING' : 'ONE_TIME';
  const requestedBillingInterval: PaystackBillingInterval | null =
    requestedBillingType === 'RECURRING'
      ? normalizePaystackBillingInterval(params.billingInterval || 'monthly')
      : null;

  const payload = {
    studentUid: params.studentUid,
    studentDocId: params.studentDocId || params.studentUid,
    studentName: params.studentName.trim() || 'Student',
    studentEmail: params.studentEmail.trim().toLowerCase(),
    studentRegistrationType: params.studentRegistrationType,
    schoolId: params.studentRegistrationType === 'school' ? params.schoolId || null : null,
    schoolName: params.studentRegistrationType === 'school' ? params.schoolName || null : null,
    programId: params.programId,
    programSlug: params.programSlug || params.programId,
    programTitle: params.programTitle,
    parentProgramId: params.parentProgramId || null,
    breadcrumbPath: params.breadcrumbPath || params.programTitle,
    deliveryOption: params.deliveryOption || 'Online / Hybrid',
    billingResponsibility: 'STUDENT_SELF_FUNDED' as BillingResponsibility,
    enrollmentStatus: 'PENDING_ADMIN_REVIEW' as ProgrammeEnrollmentStatus,
    applicationStatus: 'submitted' as ProgrammeApplicationStatus,
    paymentStatus: 'UNPAID' as ProgrammePaymentStatus,
    approvedFee: 0,
    amountPaid: 0,
    remainingBalance: 0,
    currency: 'NGN',
    billingType: requestedBillingType,
    billingInterval: requestedBillingInterval,
    billingCycle: requestedBillingType === 'RECURRING' ? 'monthly' : 'one_time',
    durationWeeks: 4,
    allowDepositAccess: false,
    depositAmount: 0,
    paymentRequired: params.paymentRequired !== false,
    requiresApproval: params.requiresApproval !== false,
    requiresAgreement: params.requiresAgreement === true,
    agreementStatus: (params.requiresAgreement === true ? 'not_sent' : 'not_required') as ProgrammeAgreementStatus,
    agreementId: null,
    invoiceId: null,
    subscriptionId: null,
    pricingSnapshot: params.pricingSnapshot || null,
    applicantNotes: String(params.applicantNotes || '').trim().slice(0, 1000),
    applicantTermsAccepted: params.applicantTermsAccepted === true,
    changesRequestedNote: null,
    paidThrough: null,
    nextDueDate: null,
    cycleNumber: 1,
    adminNotes: '',
    rejectionReason: null,
    feeSource: null,
    approvedBy: null,
    approvedByName: null,
    approvedAt: null,
    emailDeliveryStatus: 'NOT_SENT',
    emailDeliveryError: null,
    emailLastSentAt: null,
    paymentHistory: [],
    source: params.source || 'PORTAL_EXPLORE',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const docRef = await addDoc(collection(db, 'programme_enrollments'), payload);

  // Send immediate receipt confirmation to the student's in-app notifications
  if (params.studentUid) {
    void setDoc(
      doc(db, 'notifications', `prog_app_receipt_${docRef.id}`),
      {
        userId: params.studentUid,
        recipientId: params.studentUid,
        targetUid: params.studentUid,
        recipientType: 'specific_user',
        title: `Application Received: ${params.programTitle}`,
        message: `We have received your application for ${params.programTitle}. Our admissions team will review your request and send your fee invoice or next steps shortly.`,
        type: 'registration',
        subType: 'PROGRAMME_APPLICATION_SUBMITTED',
        priority: 'normal',
        enrollmentId: docRef.id,
        programId: params.programId,
        link: '/portal/student/courses?tab=applications',
        actionUrl: '/portal/student/courses?tab=applications',
        linkText: 'Track Application',
        actionText: 'Track Application',
        senderName: 'Jaystarbliss Admissions',
        senderRole: 'Admissions Office',
        read: false,
        readBy: [],
        timestamp: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => undefined);
  }

  // Notify platform admins (and school admin if school student) in-app + via email
  void dispatchActionableAlert({
    category: 'programme_application',
    categoryLabel: 'Student Programme Application',
    notificationType: 'registration',
    priority: 'high',
    title: `New Programme Application: ${params.programTitle}`,
    message: `${payload.studentName}${
      payload.schoolName ? ` (${payload.schoolName})` : ''
    } applied for ${params.programTitle} (${payload.deliveryOption}) and is awaiting admin review.`,
    actionPath: `/admin/approvals?tab=programme_apps&appId=${encodeURIComponent(docRef.id)}`,
    schoolActionPath: '/portal/school',
    actionText: 'Review Application',
    schoolId: payload.schoolId,
    schoolName: payload.schoolName,
    notifyPlatformAdmins: true,
    details: [
      { label: 'Student', value: payload.studentName },
      { label: 'Programme', value: params.programTitle },
      {
        label: 'Account Type',
        value:
          params.studentRegistrationType === 'school'
            ? 'School Student (Self-Funded)'
            : 'Individual Student',
      },
      ...(payload.schoolName ? [{ label: 'School', value: payload.schoolName }] : []),
      { label: 'Delivery Mode', value: payload.deliveryOption },
      ...(payload.applicantNotes ? [{ label: 'Applicant Notes', value: payload.applicantNotes }] : []),
    ],
    senderName: payload.studentName,
    senderRole: 'Student Application',
    replyTo: payload.studentEmail || undefined,
    dedupeKey: `prog_app_${docRef.id}`,
  });

  return { id: docRef.id, alreadyExists: false };
}

export async function markProgrammeApplicationUnderReview(enrollmentId: string): Promise<void> {
  try {
    await billingPost('programme-enrollment-admin', {
      action: 'mark_under_review',
      enrollmentId,
    });
  } catch {
    await updateDoc(doc(db, 'programme_enrollments', enrollmentId), {
      applicationStatus: 'under_review',
      updatedAt: serverTimestamp(),
    });
  }
}

export async function requestProgrammeApplicationChanges(params: {
  enrollmentId: string;
  changesRequestedNote: string;
}): Promise<void> {
  const note = params.changesRequestedNote.trim();
  if (!note) {
    throw new Error('Please explain what changes or information are needed from the student.');
  }
  try {
    await billingPost('programme-enrollment-admin', {
      action: 'request_changes',
      enrollmentId: params.enrollmentId,
      changesRequestedNote: note,
    });
  } catch {
    await updateDoc(doc(db, 'programme_enrollments', params.enrollmentId), {
      applicationStatus: 'changes_requested',
      changesRequestedNote: note,
      updatedAt: serverTimestamp(),
    });
  }
}

export async function sendProgrammeAgreementAsAdmin(params: {
  enrollmentId: string;
  agreementTitle?: string;
  agreementHtml?: string;
  dueDate?: string;
}): Promise<{ agreementId?: string }> {
  const res = await billingPost<any>('programme-enrollment-admin', {
    action: 'send_agreement',
    ...params,
  });
  return { agreementId: res?.agreementId };
}

export async function approveProgrammeEnrollmentAsAdmin(params: {
  enrollmentId: string;
  approvedFee: number;
  billingCycle: 'monthly' | 'termly' | 'cohort' | 'one_time';
  billingType?: ProgramBillingType;
  billingInterval?: PaystackBillingInterval | null;
  billingCycleCount?: number | null;
  gracePeriodDays?: number;
  setupFee?: number;
  paymentRequired?: boolean;
  requiresAgreement?: boolean;
  sendAgreementNow?: boolean;
  agreementTitle?: string;
  agreementHtml?: string;
  dueDate?: string;
  durationWeeks?: number;
  allowDepositAccess?: boolean;
  depositAmount?: number;
  feeSource?: string;
  adminNotes?: string;
  studentContext?: {
    studentUid?: string;
    studentDocId?: string;
    studentName?: string;
    studentEmail?: string;
    programId?: string;
    programTitle?: string;
    schoolId?: string | null;
    schoolName?: string | null;
  };
}): Promise<{
  success: boolean;
  emailSent: boolean;
  emailError?: string | null;
  invoiceId?: string | null;
  agreementId?: string | null;
  fallbackUsed?: boolean;
}> {
  const { studentContext, ...apiPayload } = params;
  const paymentRequired = params.paymentRequired !== false;
  const fee = Math.max(0, Number(params.approvedFee) || 0);
  if (paymentRequired && fee <= 0) {
    throw new Error('Please enter a valid tuition fee greater than ₦0 before approving a paid programme.');
  }

  try {
    const res = await billingPost<any>('programme-enrollment-admin', {
      action: 'approve',
      ...apiPayload,
      paymentRequired,
    });
    return {
      success: true,
      emailSent: Boolean(res?.emailSent || res?.emailDeliveryStatus === 'SENT'),
      emailError: res?.emailError || res?.emailDeliveryError || null,
      invoiceId: res?.invoiceId || null,
      agreementId: res?.agreementId || null,
    };
  } catch (serverErr: any) {
    // Only rethrow explicit client/permission validation failures from a live server
    const msg = String(serverErr?.message || '').toLowerCase();
    const isExplicitValidationOrAuth =
      msg.includes('permission') ||
      msg.includes('forbidden') ||
      msg.includes('unauthorized') ||
      msg.includes('not authorized') ||
      msg.includes('must be greater than') ||
      msg.includes('already active') ||
      msg.includes('valid fee');
    if (isExplicitValidationOrAuth) {
      throw serverErr;
    }

    // Resilient direct Firestore approval + deterministic invoice + student inbox notification fallback
    const adminUser = auth.currentUser;
    const deposit = params.allowDepositAccess
      ? Math.min(fee, Math.max(0, Number(params.depositAmount) || 0))
      : 0;
    const weeks =
      params.durationWeeks ||
      (params.billingCycle === 'termly' ? 12 : params.billingCycle === 'cohort' ? 8 : 4);
    const billingType: ProgramBillingType =
      params.billingType ||
      (params.billingCycle === 'one_time' || params.billingCycle === 'cohort'
        ? 'ONE_TIME'
        : 'RECURRING');
    const billingInterval: PaystackBillingInterval | null =
      billingType === 'RECURRING'
        ? normalizePaystackBillingInterval(
            params.billingInterval || (params.billingCycle === 'termly' ? 'quarterly' : 'monthly')
          )
        : null;
    const setupFee = Math.max(0, Number(params.setupFee) || 0);

    let recordData: Record<string, any> = studentContext ? { ...studentContext } : {};
    if (!recordData.studentUid || !recordData.programTitle) {
      const snap = await getDoc(doc(db, 'programme_enrollments', params.enrollmentId)).catch(
        () => null
      );
      if (snap?.exists()) {
        recordData = { ...(snap.data() as Record<string, any>), ...recordData };
      }
    }

    const existingPaid = Math.max(0, Number(recordData.amountPaid) || 0);
    const remainingBalance = paymentRequired ? Math.max(0, fee - existingPaid) : 0;
    const requiresAgreement = params.requiresAgreement === true;
    const agreementAlreadySigned = recordData.agreementStatus === 'signed';
    const waitingOnAgreement = requiresAgreement && !agreementAlreadySigned;

    const nextStatus: ProgrammeEnrollmentStatus =
      !paymentRequired && !waitingOnAgreement
        ? 'ACTIVE'
        : remainingBalance <= 0 && existingPaid > 0 && !waitingOnAgreement
        ? 'ACTIVE'
        : existingPaid > 0
        ? 'PARTIALLY_PAID'
        : 'APPROVED_AWAITING_PAYMENT';

    const nextApplicationStatus: ProgrammeApplicationStatus =
      nextStatus === 'ACTIVE'
        ? 'active'
        : waitingOnAgreement
        ? 'agreement_awaiting_signature'
        : 'awaiting_payment';

    const invoiceId = paymentRequired ? `inv_prog_${params.enrollmentId}` : null;
    const invoiceStatus = paymentRequired
      ? waitingOnAgreement
        ? 'AWAITING_AGREEMENT'
        : remainingBalance <= 0
        ? 'PAID'
        : 'ISSUED'
      : 'WAIVED_FREE';
    const dueDateIso =
      params.dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

    await updateDoc(doc(db, 'programme_enrollments', params.enrollmentId), {
      enrollmentStatus: nextStatus,
      applicationStatus: nextApplicationStatus,
      paymentStatus:
        !paymentRequired || (remainingBalance <= 0 && existingPaid > 0)
          ? 'PAID'
          : existingPaid > 0
          ? 'PARTIALLY_PAID'
          : 'UNPAID',
      approvedFee: fee,
      amountMinorUnits: Math.round(fee * 100),
      setupFee,
      setupFeeMinorUnits: Math.round(setupFee * 100),
      amountPaid: existingPaid,
      remainingBalance,
      paymentRequired,
      billingType,
      billingInterval,
      billingCycle: params.billingCycle,
      billingCycleCount: params.billingCycleCount || null,
      gracePeriodDays: Math.max(0, Number(params.gracePeriodDays ?? 7)),
      requiresAgreement,
      agreementStatus: requiresAgreement
        ? agreementAlreadySigned
          ? 'signed'
          : 'not_sent'
        : 'not_required',
      invoiceId,
      invoiceStatus,
      invoiceDueDate: dueDateIso,
      pricingSnapshot: {
        fee,
        amountMinorUnits: Math.round(fee * 100),
        setupFee,
        setupFeeMinorUnits: Math.round(setupFee * 100),
        currency: 'NGN',
        billingType,
        billingInterval,
        paymentRequired,
        lockedAt: new Date().toISOString(),
      },
      durationWeeks: weeks,
      allowDepositAccess: Boolean(params.allowDepositAccess && deposit > 0),
      depositAmount: deposit,
      feeSource: params.feeSource || 'ADMIN_APPROVED',
      adminNotes: params.adminNotes || '',
      approvedBy: adminUser?.uid || 'admin',
      approvedByName: adminUser?.displayName || adminUser?.email || 'Administrator',
      approvedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });

    if (invoiceId && paymentRequired) {
      await setDoc(
        doc(db, 'invoices', invoiceId),
        {
          id: invoiceId,
          invoiceNumber: `INV-PROG-${params.enrollmentId.slice(0, 8).toUpperCase()}`,
          programmeEnrollmentId: params.enrollmentId,
          studentUid: String(recordData.studentUid || ''),
          studentDocId: String(recordData.studentDocId || recordData.studentUid || ''),
          studentName: String(recordData.studentName || 'Student'),
          studentEmail: String(recordData.studentEmail || '').toLowerCase(),
          programId: String(recordData.programId || ''),
          programTitle: String(recordData.programTitle || 'Programme'),
          billingType,
          billingInterval,
          currency: 'NGN',
          amount: fee,
          amountMinorUnits: Math.round(fee * 100),
          setupFee,
          setupFeeMinorUnits: Math.round(setupFee * 100),
          amountPaid: existingPaid,
          remainingBalance,
          status: invoiceStatus,
          dueDate: dueDateIso,
          issuedAt: new Date().toISOString(),
          issuedBy: adminUser?.uid || 'admin',
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => undefined);
    }

    // Write deterministic in-app notification to student's inbox
    const studentUid = String(recordData.studentUid || '').trim();
    const studentDocId = String(recordData.studentDocId || '').trim();
    const programTitle = String(recordData.programTitle || 'your programme').trim();
    const targetLink = waitingOnAgreement
      ? '/portal/student/agreements'
      : nextStatus === 'ACTIVE'
      ? '/portal/student/courses'
      : `/portal/student/payments?enrollmentId=${encodeURIComponent(params.enrollmentId)}`;
    const notifBody = {
      title: `Admission Approved: ${programTitle}`,
      message: waitingOnAgreement
        ? `Your application for ${programTitle} has been approved. Please review and electronically sign your programme agreement before proceeding to payment.`
        : nextStatus === 'ACTIVE'
        ? `Your application for ${programTitle} has been approved and activated. You can now begin learning right away.`
        : `Your application for ${programTitle} has been approved (Tuition Fee: ₦${fee.toLocaleString()}). Click below to open your Billing section and complete payment to activate access.`,
      type: 'billing',
      subType: 'PROGRAMME_ADMISSION_APPROVED',
      priority: 'high',
      enrollmentId: params.enrollmentId,
      programId: String(recordData.programId || ''),
      link: targetLink,
      actionUrl: targetLink,
      linkText: waitingOnAgreement
        ? 'Review & Sign Agreement'
        : nextStatus === 'ACTIVE'
        ? 'Open Programme'
        : 'Open Billing & Pay Now',
      actionText: waitingOnAgreement
        ? 'Review & Sign Agreement'
        : nextStatus === 'ACTIVE'
        ? 'Open Programme'
        : 'Open Billing & Pay Now',
      senderName: adminUser?.displayName || 'Jaystarbliss Admissions',
      senderRole: 'Admissions Office',
      read: false,
      readBy: [],
      timestamp: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const notifWrites: Promise<unknown>[] = [];
    if (studentUid) {
      notifWrites.push(
        setDoc(
          doc(db, 'notifications', `prog_adm_${params.enrollmentId}`),
          {
            ...notifBody,
            userId: studentUid,
            recipientId: studentUid,
            targetUid: studentUid,
            recipientType: 'specific_user',
          },
          { merge: true }
        )
      );
    }
    if (studentDocId && studentDocId !== studentUid) {
      notifWrites.push(
        setDoc(
          doc(db, 'notifications', `prog_adm_${params.enrollmentId}_doc`),
          {
            ...notifBody,
            userId: studentDocId,
            recipientId: studentDocId,
            targetUid: studentUid || studentDocId,
            recipientType: 'specific_user',
          },
          { merge: true }
        )
      );
    }
    await Promise.allSettled(notifWrites);

    // Best-effort email dispatch if send-client-email is available and student has a deliverable email
    const studentEmail = String(recordData.studentEmail || '').trim().toLowerCase();
    const hasDeliverableEmail =
      Boolean(studentEmail) &&
      studentEmail.includes('@') &&
      !studentEmail.endsWith('.local');
    let emailSent = false;
    let emailError: string | null = hasDeliverableEmail
      ? 'Admission approved & student inbox notified. Email delivery runs when Resend backend is active.'
      : 'Admission approved & student inbox notified (student account has no external email address).';

    if (hasDeliverableEmail && adminUser) {
      try {
        const token = await adminUser.getIdToken();
        const emailRes = await fetch('/.netlify/functions/send-client-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action: 'direct_email',
            to: studentEmail,
            recipientName: String(recordData.studentName || 'Student'),
            subject: `Admission Approved: ${programTitle} — Next Steps`,
            message: `Congratulations! Your application for ${programTitle} has been approved.\n\n${
              paymentRequired
                ? `Approved Tuition Fee: ₦${fee.toLocaleString()} (${
                    billingType === 'RECURRING' ? `Recurring ${billingInterval || 'monthly'}` : 'One-Time'
                  })\nOutstanding Balance: ₦${remainingBalance.toLocaleString()}`
                : 'Programme Tuition: Free (No Payment Required)'
            }${params.adminNotes ? `\n\nAdmissions Note: ${params.adminNotes}` : ''}\n\n${
              waitingOnAgreement
                ? 'Please sign your programme agreement in your Student Portal Agreements section to unlock payment.'
                : 'Open your Student Portal to proceed.'
            }`,
            actionUrl: `${window.location.origin}${targetLink}`,
            actionText: notifBody.actionText,
          }),
        });
        const contentType = emailRes.headers.get('content-type') || '';
        if (emailRes.ok && contentType.includes('application/json')) {
          const emailJson = await emailRes.json().catch(() => null);
          if (emailJson?.success) {
            emailSent = true;
            emailError = null;
          }
        }
      } catch {
        // Silent in preview without Netlify functions
      }
    }

    await updateDoc(doc(db, 'programme_enrollments', params.enrollmentId), {
      emailDeliveryStatus: emailSent
        ? 'SENT'
        : hasDeliverableEmail
        ? 'FAILED'
        : 'SKIPPED_NO_EMAIL',
      emailDeliveryError: emailError,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    return {
      success: true,
      emailSent,
      emailError,
      invoiceId,
      fallbackUsed: true,
    };
  }
}

export async function rejectProgrammeEnrollmentAsAdmin(params: {
  enrollmentId: string;
  rejectionReason?: string;
  adminNotes?: string;
}): Promise<void> {
  try {
    await billingPost('programme-enrollment-admin', {
      action: 'reject',
      ...params,
    });
  } catch {
    const adminUser = auth.currentUser;
    await updateDoc(doc(db, 'programme_enrollments', params.enrollmentId), {
      enrollmentStatus: 'REJECTED',
      applicationStatus: 'rejected',
      rejectionReason: params.rejectionReason || 'Application not approved at this time.',
      adminNotes: params.adminNotes || '',
      approvedBy: adminUser?.uid || 'admin',
      approvedByName: adminUser?.displayName || adminUser?.email || 'Administrator',
      updatedAt: serverTimestamp(),
    });
  }
}

export async function retryProgrammeAdmissionEmail(enrollmentId: string): Promise<{
  emailSent: boolean;
  emailError?: string | null;
}> {
  try {
    const res = await billingPost<any>('programme-enrollment-admin', {
      action: 'retry_email',
      enrollmentId,
    });
    return {
      emailSent: Boolean(res?.emailSent || res?.emailDeliveryStatus === 'SENT'),
      emailError: res?.emailError || res?.emailDeliveryError || null,
    };
  } catch (err: any) {
    const snap = await getDoc(doc(db, 'programme_enrollments', enrollmentId)).catch(() => null);
    if (!snap || !snap.exists()) {
      throw err;
    }
    const existing = snap.data() as Record<string, any>;
    const recipientEmail = String(existing.studentEmail || '').trim().toLowerCase();
    const hasDeliverableEmail =
      Boolean(recipientEmail) &&
      recipientEmail.includes('@') &&
      !recipientEmail.endsWith('.local') &&
      !recipientEmail.endsWith('.invalid');

    let emailSent = false;
    let emailError: string | null = hasDeliverableEmail
      ? null
      : 'Student does not have a personal email address on file.';

    if (hasDeliverableEmail) {
      try {
        const portalBillingUrl = `${window.location.origin}/portal/student/billing`;
        const emailRes = await fetch('/.netlify/functions/send-client-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: recipientEmail,
            subject: `Admission Approved: ${existing.programTitle || 'Programme'} — Jaystarbliss Studios`,
            title: `Congratulations! Your ${existing.programTitle || 'Programme'} Application is Approved`,
            recipientName: existing.studentName || 'Student',
            message: `Your application for ${existing.programTitle || 'your selected programme'} has been approved.\n\nApproved Tuition Fee: ₦${Number(existing.approvedFee || 0).toLocaleString()}\n\nPlease log in to your Student Portal Billing section to complete payment and unlock access: ${portalBillingUrl}`,
          }),
        });
        const emailPayload = await emailRes.json().catch(() => ({}));
        if (emailRes.ok && emailPayload?.sent !== false && !emailPayload?.fallback) {
          emailSent = true;
        } else {
          emailError =
            emailPayload?.error ||
            'Email delivery service is not active in this environment. The student still has their in-app notification.';
        }
      } catch (e: any) {
        emailError = e?.message || 'Unable to reach email service right now.';
      }
    }

    await updateDoc(doc(db, 'programme_enrollments', enrollmentId), {
      emailDeliveryStatus: emailSent
        ? 'SENT'
        : hasDeliverableEmail
        ? 'FAILED'
        : 'SKIPPED_NO_EMAIL',
      emailDeliveryError: emailError,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    return { emailSent, emailError };
  }
}

export async function fetchAllProgrammeEnrollmentsForAdmin(): Promise<ProgrammeEnrollmentRecord[]> {
  const q = query(collection(db, 'programme_enrollments'), orderBy('createdAt', 'desc'));
  try {
    const snap = await getDocs(q);
    return snap.docs.map((d) =>
      normalizeProgrammeEnrollmentDoc(d.id, d.data() as Record<string, any>)
    );
  } catch {
    const snap = await getDocs(collection(db, 'programme_enrollments'));
    return snap.docs.map((d) =>
      normalizeProgrammeEnrollmentDoc(d.id, d.data() as Record<string, any>)
    );
  }
}
