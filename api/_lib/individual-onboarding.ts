import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './firebase-admin';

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

export function isSelfRegisteredIndividualStudentRecord(
  record: Record<string, any> | null | undefined
): boolean {
  if (!record || typeof record !== 'object') return false;
  const regType = String(record.registrationType || '').trim().toLowerCase();
  if (regType === 'school' || regType === 'parent' || record.parentId || record.schoolId) {
    return false;
  }
  if (record.onboardingManaged === true) return true;
  const hasExplicitState =
    typeof record.portalAccessStatus === 'string' ||
    typeof record.applicationStatus === 'string' ||
    typeof record.agreementStatus === 'string';
  return (regType === 'individual' || record.isIndependent === true) && hasExplicitState;
}

export function checkIndividualStudentPaymentGates(params: {
  userDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  requestDoc?: Record<string, any> | null;
  enrollmentDoc?: Record<string, any> | null;
}) {
  const merged = {
    ...(params.requestDoc || {}),
    ...(params.studentDoc || {}),
    ...(params.userDoc || {}),
  };
  const isManaged =
    isSelfRegisteredIndividualStudentRecord(params.userDoc) ||
    isSelfRegisteredIndividualStudentRecord(params.studentDoc) ||
    isSelfRegisteredIndividualStudentRecord(params.requestDoc);

  if (!isManaged) {
    return {
      isManagedIndividual: false,
      allowed: true,
      code: 'LEGACY_OR_NON_MANAGED',
      message: 'Standard billing flow applies.',
    };
  }

  const applicationStatus = normalizeApplicationStatus(
    params.requestDoc?.applicationStatus ??
      params.studentDoc?.applicationStatus ??
      params.userDoc?.applicationStatus ??
      'submitted'
  );
  const agreementStatus = normalizeAgreementStatus(
    params.requestDoc?.agreementStatus ??
      params.studentDoc?.agreementStatus ??
      params.userDoc?.agreementStatus ??
      'not_sent'
  );
  const paymentStatus = normalizePaymentStatus(
    params.userDoc?.paymentStatus ??
      params.studentDoc?.paymentStatus ??
      params.requestDoc?.paymentStatus ??
      'not_ready'
  );
  const approvedFee = Math.max(
    0,
    Number(params.enrollmentDoc?.approvedFee ?? merged.approvedFee ?? 0)
  );
  const amountPaid = Math.max(
    0,
    Number(params.enrollmentDoc?.amountPaid ?? merged.amountPaid ?? 0)
  );
  const remainingBalance =
    params.enrollmentDoc?.remainingBalance !== undefined
      ? Math.max(0, Number(params.enrollmentDoc.remainingBalance))
      : Math.max(0, approvedFee - amountPaid);

  const invoiceIssued = Boolean(
    merged.invoiceIssued === true ||
      params.requestDoc?.invoiceIssued === true ||
      (params.enrollmentDoc && approvedFee > 0)
  );

  if (applicationStatus !== 'approved') {
    return {
      isManagedIndividual: true,
      allowed: false,
      code: 'APPLICATION_NOT_APPROVED',
      message: 'Your student application must be approved before payment can be initiated.',
    };
  }
  if (agreementStatus !== 'signed') {
    return {
      isManagedIndividual: true,
      allowed: false,
      code: 'AGREEMENT_NOT_SIGNED',
      message: 'Please review and electronically sign your programme agreement before paying.',
    };
  }
  if (!invoiceIssued || approvedFee <= 0) {
    return {
      isManagedIndividual: true,
      allowed: false,
      code: 'INVOICE_NOT_ISSUED',
      message: 'No approved programme fee invoice has been issued for your account yet.',
    };
  }
  if (paymentStatus === 'paid' || remainingBalance <= 0) {
    return {
      isManagedIndividual: true,
      allowed: false,
      code: 'ALREADY_PAID',
      message: 'Your approved programme fee has already been paid.',
    };
  }

  return {
    isManagedIndividual: true,
    allowed: true,
    code: 'ELIGIBLE',
    message: 'Payment allowed.',
  };
}

/**
 * Synchronises onboarding state fields across `users/{uid}`,
 * `individualStudents/{studentDocId}`, `students/{studentDocId}`, and
 * `student_requests/{requestId}` without creating duplicate accounts.
 */
export async function syncIndividualStudentOnboardingAcrossDocs(params: {
  firebaseUid: string;
  studentDocId?: string | null;
  studentRequestId?: string | null;
  patch: Record<string, any>;
  requestStatus?: string;
}) {
  const uid = String(params.firebaseUid || '').trim();
  if (!uid) return;

  const userRef = adminDb.collection('users').doc(uid);
  const userSnap = await userRef.get().catch(() => null);
  const userData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : {};

  const studentDocId = String(
    params.studentDocId || userData.studentDocId || uid
  ).trim();
  const studentRequestId = String(
    params.studentRequestId || userData.studentRequestId || ''
  ).trim();

  const commonPatch = {
    ...params.patch,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const batch = adminDb.batch();
  batch.set(userRef, commonPatch, { merge: true });
  batch.set(adminDb.collection('individualStudents').doc(studentDocId), commonPatch, { merge: true });
  batch.set(adminDb.collection('students').doc(studentDocId), commonPatch, { merge: true });

  if (studentRequestId) {
    const reqPatch: Record<string, any> = {
      ...commonPatch,
      ...(params.requestStatus ? { status: params.requestStatus } : {}),
    };
    batch.set(adminDb.collection('student_requests').doc(studentRequestId), reqPatch, {
      merge: true,
    });
  } else {
    // Fallback lookup by firebaseUid / studentId in student_requests
    const reqSnap = await adminDb
      .collection('student_requests')
      .where('firebaseUid', '==', uid)
      .limit(1)
      .get()
      .catch(() => null);
    if (reqSnap && !reqSnap.empty) {
      const reqDoc = reqSnap.docs[0];
      batch.set(
        reqDoc.ref,
        {
          ...commonPatch,
          ...(params.requestStatus ? { status: params.requestStatus } : {}),
        },
        { merge: true }
      );
      batch.set(userRef, { studentRequestId: reqDoc.id }, { merge: true });
    }
  }

  await batch.commit();
}
