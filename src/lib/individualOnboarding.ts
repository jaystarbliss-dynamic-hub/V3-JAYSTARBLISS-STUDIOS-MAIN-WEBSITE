export type IndividualApplicationStatus =
  | 'submitted'
  | 'under_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected';

export type IndividualAgreementStatus =
  | 'not_sent'
  | 'sent'
  | 'signed'
  | 'declined';

export type IndividualPaymentStatus =
  | 'not_ready'
  | 'due'
  | 'pending'
  | 'paid'
  | 'failed';

export type IndividualPortalAccessStatus = 'restricted' | 'active';

export interface IndividualPaymentEligibility {
  canPay: boolean;
  reasonCode:
    | 'ELIGIBLE'
    | 'APPLICATION_NOT_APPROVED'
    | 'AGREEMENT_NOT_SIGNED'
    | 'FEE_NOT_ISSUED'
    | 'ALREADY_PAID'
    | 'REJECTED';
  message: string;
}

export interface IndividualStudentOnboardingState {
  isIndividualSelfRegistered: boolean;
  firebaseUid: string;
  studentDocId: string;
  studentRequestId: string | null;
  fullName: string;
  email: string;
  phone: string;
  parentPhone: string;
  academicLevel: string;
  requestedPrograms: string[];
  requestedSubjects: string[];
  additionalInfo: string;
  emailVerified: boolean;
  applicationStatus: IndividualApplicationStatus;
  agreementStatus: IndividualAgreementStatus;
  paymentStatus: IndividualPaymentStatus;
  portalAccessStatus: IndividualPortalAccessStatus;
  isRestricted: boolean;
  approvedProgramId: string | null;
  approvedProgramTitle: string | null;
  approvedProgramDescription: string | null;
  approvedFee: number;
  amountPaid: number;
  remainingBalance: number;
  paymentTerms: string | null;
  billingCycle: string | null;
  invoiceIssued: boolean;
  invoiceReference: string | null;
  invoiceDueDate: string | null;
  approvedEnrollmentId: string | null;
  latestAgreementId: string | null;
  latestAgreementTitle: string | null;
  adminNotes: string | null;
  changesRequestedNote: string | null;
  rejectionReason: string | null;
  paymentEligibility: IndividualPaymentEligibility;
}

export const ALLOWED_RESTRICTED_STUDENT_PATHS = [
  '/portal/student',
  '/portal/student/agreements',
  '/portal/student/payments',
  '/portal/student/billing',
  '/coding-lab',
] as const;

export function isRouteAllowedForRestrictedIndividualStudent(pathname: string): boolean {
  const pathOnly = String(pathname || '').trim().split(/[?#]/)[0] || '';
  const normalized = pathOnly.replace(/\/+$/, '') || '/';
  return (
    normalized === '/portal/student' ||
    normalized === '/portal/student/agreements' ||
    normalized === '/portal/student/payments' ||
    normalized === '/portal/student/billing' ||
    normalized === '/coding-lab'
  );
}

export function normalizeApplicationStatus(raw: unknown): IndividualApplicationStatus {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'under_review' || v === 'in_review' || v === 'reviewing') return 'under_review';
  if (v === 'changes_requested' || v === 'revision_requested') return 'changes_requested';
  if (v === 'approved' || v === 'active') return 'approved';
  if (v === 'rejected' || v === 'declined') return 'rejected';
  return 'submitted';
}

export function normalizeAgreementStatus(raw: unknown): IndividualAgreementStatus {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'signed' || v === 'agreed' || v === 'active') return 'signed';
  if (v === 'declined' || v === 'rejected') return 'declined';
  if (v === 'sent' || v === 'shared' || v === 'under_discussion' || v === 'revision_requested') {
    return 'sent';
  }
  return 'not_sent';
}

export function normalizePaymentStatus(raw: unknown): IndividualPaymentStatus {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'paid' || v === 'completed' || v === 'active' || v === 'verified') return 'paid';
  if (v === 'pending' || v === 'processing' || v === 'partially_paid' || v === 'partial') {
    return 'pending';
  }
  if (v === 'failed' || v === 'reversed') return 'failed';
  if (v === 'due' || v === 'unpaid' || v === 'awaiting_payment') return 'due';
  return 'not_ready';
}

export function normalizePortalAccessStatus(
  raw: unknown,
  fallback: IndividualPortalAccessStatus = 'active'
): IndividualPortalAccessStatus {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'restricted') return 'restricted';
  if (v === 'active' || v === 'full') return 'active';
  return fallback;
}

/**
 * Determines whether a student record belongs to the self-registered individual
 * student onboarding workflow (distinct from school-managed, parent-managed,
 * and legacy pre-existing active student accounts).
 */
export function isSelfRegisteredIndividualStudent(
  record: Record<string, any> | null | undefined
): boolean {
  if (!record || typeof record !== 'object') return false;
  const regType = String(record.registrationType || record.studentRegistrationType || '').trim().toLowerCase();
  const hasParent =
    Boolean(String(record.parentId || record.parentUid || '').trim()) ||
    record.managedByParent === true;
  const hasSchool = Boolean(String(record.schoolId || '').trim());
  if (regType === 'school' || regType === 'parent' || hasParent || hasSchool) {
    return false;
  }
  if (record.onboardingManaged === true) return true;
  const hasExplicitOnboardingFields =
    typeof record.portalAccessStatus === 'string' ||
    typeof record.applicationStatus === 'string' ||
    typeof record.agreementStatus === 'string';
  return (regType === 'individual' || record.isIndependent === true) && hasExplicitOnboardingFields;
}

export function evaluateIndividualPaymentEligibility(input: {
  applicationStatus: IndividualApplicationStatus;
  agreementStatus: IndividualAgreementStatus;
  paymentStatus: IndividualPaymentStatus;
  approvedFee: number;
  remainingBalance: number;
  invoiceIssued: boolean;
}): IndividualPaymentEligibility {
  if (input.applicationStatus === 'rejected') {
    return {
      canPay: false,
      reasonCode: 'REJECTED',
      message: 'This application was not approved, so no programme payment is due.',
    };
  }
  if (input.paymentStatus === 'paid' || (input.approvedFee > 0 && input.remainingBalance <= 0)) {
    return {
      canPay: false,
      reasonCode: 'ALREADY_PAID',
      message: 'Your approved programme fee has been settled.',
    };
  }
  if (input.applicationStatus !== 'approved') {
    return {
      canPay: false,
      reasonCode: 'APPLICATION_NOT_APPROVED',
      message: 'Payment will unlock once Jaystarbliss Studios approves your application and assigns your programme.',
    };
  }
  if (!input.invoiceIssued || input.approvedFee <= 0) {
    return {
      canPay: false,
      reasonCode: 'FEE_NOT_ISSUED',
      message: 'Your application is approved. Please wait while admissions finalises your programme fee invoice.',
    };
  }
  if (input.agreementStatus !== 'signed') {
    return {
      canPay: false,
      reasonCode: 'AGREEMENT_NOT_SIGNED',
      message: 'Please review and electronically sign your programme agreement before making payment.',
    };
  }
  return {
    canPay: true,
    reasonCode: 'ELIGIBLE',
    message: 'Your application is approved and your agreement is signed. You may now complete your programme payment.',
  };
}

export function resolveIndividualOnboardingState(params: {
  uid?: string;
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  requestDoc?: Record<string, any> | null;
  agreements?: Array<Record<string, any>>;
  enrollments?: Array<Record<string, any>>;
  emailVerified?: boolean;
}): IndividualStudentOnboardingState {
  const userDoc = params.userDoc || {};
  const studentDoc = params.studentDoc || {};
  const requestDoc = params.requestDoc || {};
  const merged: Record<string, any> = {
    ...requestDoc,
    ...studentDoc,
    ...userDoc,
  };

  const isIndividual =
    isSelfRegisteredIndividualStudent(userDoc) ||
    isSelfRegisteredIndividualStudent(studentDoc) ||
    isSelfRegisteredIndividualStudent(requestDoc);

  const agreements = Array.isArray(params.agreements) ? params.agreements : [];
  const visibleAgreements = agreements.filter((a) => {
    const st = String(a?.status || '').toUpperCase();
    return st !== 'DRAFT' && st !== 'ARCHIVED';
  });

  const signedAgreement = visibleAgreements.find((a) => {
    const st = String(a?.status || '').toUpperCase();
    return st === 'SIGNED' || st === 'AGREED' || st === 'ACTIVE' || Boolean(a?.signatureRecord?.signedAt);
  });
  const latestAgreement = signedAgreement || visibleAgreements[0] || null;

  const enrollments = Array.isArray(params.enrollments) ? params.enrollments : [];
  const onboardingEnrollment =
    enrollments.find((e) => e?.id === merged.approvedEnrollmentId) ||
    enrollments.find((e) => e?.onboardingInvoice === true) ||
    enrollments.find((e) => {
      const st = String(e?.enrollmentStatus || '').toUpperCase();
      return st !== 'REJECTED' && Number(e?.approvedFee || 0) > 0;
    }) ||
    enrollments[0] ||
    null;

  const rawAppStatus =
    requestDoc.applicationStatus ??
    studentDoc.applicationStatus ??
    userDoc.applicationStatus ??
    (isIndividual ? 'submitted' : 'approved');
  const applicationStatus = normalizeApplicationStatus(rawAppStatus);

  let agreementStatus = normalizeAgreementStatus(
    requestDoc.agreementStatus ??
      studentDoc.agreementStatus ??
      userDoc.agreementStatus ??
      'not_sent'
  );
  if (signedAgreement) {
    agreementStatus = 'signed';
  } else if (latestAgreement && agreementStatus === 'not_sent') {
    const st = String(latestAgreement.status || '').toUpperCase();
    agreementStatus = st === 'DECLINED' ? 'declined' : 'sent';
  }

  const approvedFee = Math.max(
    0,
    Number(
      onboardingEnrollment?.approvedFee ??
        merged.approvedFee ??
        requestDoc.approvedFee ??
        0
    )
  );
  const amountPaid = Math.max(
    0,
    Number(
      onboardingEnrollment?.amountPaid ??
        merged.amountPaid ??
        requestDoc.amountPaid ??
        0
    )
  );
  const remainingBalance =
    onboardingEnrollment && onboardingEnrollment.remainingBalance !== undefined
      ? Math.max(0, Number(onboardingEnrollment.remainingBalance))
      : Math.max(0, approvedFee - amountPaid);

  const invoiceIssued = Boolean(
    merged.invoiceIssued === true ||
      requestDoc.invoiceIssued === true ||
      (onboardingEnrollment && approvedFee > 0)
  );

  let paymentStatus = normalizePaymentStatus(
    userDoc.paymentStatus ??
      studentDoc.paymentStatus ??
      requestDoc.paymentStatus ??
      onboardingEnrollment?.paymentStatus ??
      'not_ready'
  );
  if (
    onboardingEnrollment &&
    (String(onboardingEnrollment.paymentStatus || '').toUpperCase() === 'PAID' ||
      (approvedFee > 0 && remainingBalance <= 0 && amountPaid >= approvedFee))
  ) {
    paymentStatus = 'paid';
  } else if (applicationStatus === 'approved' && invoiceIssued && approvedFee > 0 && paymentStatus === 'not_ready') {
    paymentStatus = 'due';
  }

  // Legacy accounts (not onboardingManaged) default to 'active' so zero existing users regress.
  const rawPortalAccess =
    userDoc.portalAccessStatus ??
    studentDoc.portalAccessStatus ??
    requestDoc.portalAccessStatus;
  let portalAccessStatus: IndividualPortalAccessStatus = isIndividual
    ? normalizePortalAccessStatus(rawPortalAccess, 'restricted')
    : 'active';

  // Verified paid individual student is active if backend flipped portalAccessStatus or payment is settled
  if (isIndividual && portalAccessStatus === 'restricted' && paymentStatus === 'paid' && applicationStatus === 'approved') {
    portalAccessStatus = 'active';
  }

  const paymentEligibility = evaluateIndividualPaymentEligibility({
    applicationStatus,
    agreementStatus,
    paymentStatus,
    approvedFee,
    remainingBalance,
    invoiceIssued,
  });

  const requestedSubjects = Array.isArray(merged.subjects)
    ? merged.subjects.filter((s: unknown): s is string => typeof s === 'string' && Boolean(s.trim()))
    : [];
  const requestedPrograms = Array.isArray(merged.programCategories)
    ? merged.programCategories.filter((s: unknown): s is string => typeof s === 'string' && Boolean(s.trim()))
    : [];

  return {
    isIndividualSelfRegistered: isIndividual,
    firebaseUid: String(params.uid || merged.firebaseUid || merged.uid || '').trim(),
    studentDocId: String(merged.studentDocId || params.uid || merged.uid || '').trim(),
    studentRequestId: merged.studentRequestId ? String(merged.studentRequestId) : (requestDoc.id ? String(requestDoc.id) : null),
    fullName: String(merged.fullName || merged.name || 'Student').trim(),
    email: String(merged.email || '').trim().toLowerCase(),
    phone: String(merged.phone || '').trim(),
    parentPhone: String(merged.parentPhone || '').trim(),
    academicLevel: String(merged.educationLevel || merged.class || merged.grade || '').trim(),
    requestedPrograms,
    requestedSubjects,
    additionalInfo: String(merged.additionalInfo || merged.goals || merged.notes || '').trim(),
    emailVerified: Boolean(params.emailVerified ?? merged.emailVerified),
    applicationStatus,
    agreementStatus,
    paymentStatus,
    portalAccessStatus,
    isRestricted: isIndividual && portalAccessStatus === 'restricted',
    approvedProgramId: onboardingEnrollment?.programId || merged.approvedProgramId || null,
    approvedProgramTitle:
      onboardingEnrollment?.programTitle ||
      merged.approvedProgramTitle ||
      merged.approvedProgramName ||
      null,
    approvedProgramDescription:
      onboardingEnrollment?.programDescription ||
      merged.approvedProgramDescription ||
      null,
    approvedFee,
    amountPaid,
    remainingBalance,
    paymentTerms:
      onboardingEnrollment?.paymentTerms ||
      merged.paymentTerms ||
      null,
    billingCycle:
      onboardingEnrollment?.billingCycle ||
      merged.billingCycle ||
      null,
    invoiceIssued,
    invoiceReference:
      onboardingEnrollment?.invoiceReference ||
      merged.invoiceReference ||
      (onboardingEnrollment?.id ? `INV-${String(onboardingEnrollment.id).slice(-8).toUpperCase()}` : null),
    invoiceDueDate:
      onboardingEnrollment?.invoiceDueDate ||
      merged.invoiceDueDate ||
      null,
    approvedEnrollmentId: onboardingEnrollment?.id || merged.approvedEnrollmentId || null,
    latestAgreementId: latestAgreement?.id ? String(latestAgreement.id) : null,
    latestAgreementTitle: latestAgreement?.title ? String(latestAgreement.title) : null,
    adminNotes: merged.adminNotes ? String(merged.adminNotes) : null,
    changesRequestedNote: merged.changesRequestedNote ? String(merged.changesRequestedNote) : null,
    rejectionReason: merged.rejectionReason ? String(merged.rejectionReason) : null,
    paymentEligibility,
  };
}

export function buildInitialIndividualStudentOnboardingFields(params: {
  uid: string;
  studentRequestId: string;
  fullName: string;
  username: string;
  email: string;
  phone: string;
  parentPhone?: string;
  dateOfBirth: string;
  age: number;
  academicLevel: string;
  programCategories: string[];
  subjects: string[];
  additionalInfo: string;
  interestedProgramId?: string | null;
  interestedProgramSlug?: string | null;
  interestedProgramTitle?: string | null;
}) {
  return {
    uid: params.uid,
    firebaseUid: params.uid,
    studentDocId: params.uid,
    studentRequestId: params.studentRequestId,
    name: params.fullName,
    fullName: params.fullName,
    username: params.username,
    email: params.email.toLowerCase(),
    phone: params.phone,
    parentPhone: params.parentPhone || '',
    dateOfBirth: params.dateOfBirth,
    age: params.age,
    role: 'student',
    class: params.academicLevel,
    grade: params.academicLevel,
    educationLevel: params.academicLevel,
    isIndependent: true,
    registrationType: 'individual' as const,
    studentType: 'personal',
    authMethod: 'email_password',
    onboardingManaged: true,
    programCategories: params.programCategories,
    subjects: params.subjects,
    ...(params.interestedProgramId
      ? {
          interestedProgramId: params.interestedProgramId,
          interestedProgramSlug: params.interestedProgramSlug || params.interestedProgramId,
          interestedProgramTitle: params.interestedProgramTitle || '',
        }
      : {}),
    goals: params.additionalInfo,
    additionalInfo: params.additionalInfo,
    notes: params.additionalInfo,
    // Separated onboarding states — creating an account never auto-approves or unlocks learning
    applicationStatus: 'submitted' as IndividualApplicationStatus,
    agreementStatus: 'not_sent' as IndividualAgreementStatus,
    paymentStatus: 'not_ready' as IndividualPaymentStatus,
    portalAccessStatus: 'restricted' as IndividualPortalAccessStatus,
    invoiceIssued: false,
    approvedFee: 0,
    amountPaid: 0,
    remainingBalance: 0,
    status: 'PENDING_APPROVAL',
    accountStatus: 'RESTRICTED',
    emailVerified: false,
    onboardingTourEligible: false,
  };
}

export function getApplicationStatusLabel(status: IndividualApplicationStatus): string {
  switch (status) {
    case 'under_review':
      return 'Under Review';
    case 'changes_requested':
      return 'Changes Requested';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Not Approved';
    case 'submitted':
    default:
      return 'Submitted';
  }
}

export function getAgreementStatusLabel(status: IndividualAgreementStatus): string {
  switch (status) {
    case 'sent':
      return 'Awaiting Signature';
    case 'signed':
      return 'Signed';
    case 'declined':
      return 'Declined';
    case 'not_sent':
    default:
      return 'Not Sent Yet';
  }
}

export function getPaymentStatusLabel(status: IndividualPaymentStatus): string {
  switch (status) {
    case 'due':
      return 'Payment Due';
    case 'pending':
      return 'Pending Verification';
    case 'paid':
      return 'Paid';
    case 'failed':
      return 'Payment Failed';
    case 'not_ready':
    default:
      return 'Not Ready';
  }
}

export function getPortalAccessStatusLabel(status: IndividualPortalAccessStatus): string {
  return status === 'active' ? 'Full Access Active' : 'Restricted Onboarding';
}
