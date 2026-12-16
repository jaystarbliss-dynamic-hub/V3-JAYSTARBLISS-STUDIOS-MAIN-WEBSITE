import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, db } from '../firebase';
import {
  extractPlainTextFromHtml,
  sanitizeDocumentHtml,
  type DocumentVersionSnapshot,
  type PerformanceReportStructuredSections,
} from './documentTemplates';
import { formatDocumentRefNo } from '../pdf/documentBranding';
import { normalizeReferenceCode } from '../academic-reporting/gradingEngine';

async function registerTutorReportReference(record: {
  id: string;
  referenceNumber: string;
  title: string;
  studentId: string;
  studentUid?: string;
  studentName: string;
  schoolId?: string;
  schoolName?: string;
  studentClass?: string;
  programmeName?: string;
  reportingPeriod?: string;
  status: string;
  versionNumber: number;
  tutorUid: string;
}) {
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (!token) return;
    await fetch('/.netlify/functions/reference-lookup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'register',
        refNo: record.referenceNumber,
        recordType: 'TUTOR_PROGRESS_REPORT',
        sourceCollection: 'tutorProgressReports',
        sourceId: record.id,
        title: record.title,
        studentId: record.studentId,
        studentUid: record.studentUid || '',
        studentName: record.studentName,
        schoolId: record.schoolId || '',
        schoolName: record.schoolName || '',
        className: record.studentClass || '',
        programName: record.programmeName || '',
        periodLabel: record.reportingPeriod || '',
        tutorId: record.tutorUid,
        status: record.status,
        version: record.versionNumber,
        aliasRefs: [formatDocumentRefNo('JDI-RPT', `${record.id}:v${record.versionNumber}`)],
      }),
    }).catch(() => undefined);
  } catch {
    // Non-blocking reference registration
  }
}

export type AuthorizedReportRecipientScope =
  | 'PARENT_GUARDIAN'
  | 'SCHOOL_ADMIN'
  | 'BOTH'
  | 'STUDENT_SELF';

export interface VerifiedReportRecipient {
  role: 'PARENT_GUARDIAN' | 'SCHOOL_ADMIN' | 'STUDENT_SELF';
  uid?: string;
  name: string;
  email?: string;
  schoolId?: string;
  schoolName?: string;
}

export interface TutorProgressReportRecord {
  id: string;
  referenceNumber?: string;
  reportRef?: string;
  normalizedRef?: string;
  title: string;
  documentType: 'PERFORMANCE_REPORT';
  status: 'DRAFT' | 'SENT';
  learnerCategory?: 'SCHOOL' | 'PRIVATE';
  studentId: string;
  studentUid?: string;
  studentCode?: string;
  studentEmail?: string;
  studentName: string;
  studentClass?: string;
  programmeName?: string;
  schoolId?: string;
  schoolName?: string;
  schoolAdminUid?: string;
  schoolAdminName?: string;
  schoolAdminEmail?: string;
  parentId?: string;
  parentUid?: string;
  parentEmail?: string;
  parentName?: string;
  recipientScope?: AuthorizedReportRecipientScope;
  deliveredRecipients?: VerifiedReportRecipient[];
  structuredSections?: PerformanceReportStructuredSections;
  reportDate?: string;
  tutorUid: string;
  tutorEmail?: string;
  tutorName: string;
  reportingPeriod?: string;
  contentHtml: string;
  contentPlainText?: string;
  versionNumber: number;
  versions: DocumentVersionSnapshot[];
  sentAt?: string | null;
  lastAmendedAt?: string | null;
  createdAtIso?: string;
  updatedAtIso?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface SaveTutorProgressDraftInput {
  id?: string;
  title: string;
  learnerCategory?: 'SCHOOL' | 'PRIVATE';
  studentId: string;
  studentUid?: string;
  studentCode?: string;
  studentEmail?: string;
  studentName: string;
  studentClass?: string;
  programmeName?: string;
  schoolId?: string;
  schoolName?: string;
  schoolAdminUid?: string;
  schoolAdminName?: string;
  schoolAdminEmail?: string;
  parentId?: string;
  parentUid?: string;
  parentEmail?: string;
  parentName?: string;
  recipientScope?: AuthorizedReportRecipientScope;
  structuredSections?: PerformanceReportStructuredSections;
  reportDate?: string;
  tutorUid: string;
  tutorEmail?: string;
  tutorName: string;
  reportingPeriod?: string;
  contentHtml: string;
  saveVersionSnapshot?: boolean;
  snapshotNote?: string;
}

const COLLECTION_NAME = 'tutorProgressReports';

async function waitForFirebaseAuthUser(timeoutMs = 3500): Promise<FirebaseUser | null> {
  if (auth.currentUser) return auth.currentUser;
  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await Promise.race([
        (auth as any).authStateReady(),
        new Promise((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
      if (auth.currentUser) return auth.currentUser;
    }
  } catch {
    // Fall back to listener
  }
  return await new Promise<FirebaseUser | null>((resolve) => {
    let settled = false;
    const finish = (u: FirebaseUser | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      resolve(u);
    };
    const timer = setTimeout(() => finish(auth.currentUser), timeoutMs);
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      if (u) finish(u);
    });
  });
}

export function resolveReportRecordTimestampMs(record: Partial<TutorProgressReportRecord>): number {
  const fromUpdatedFn = record.updatedAt?.toMillis?.();
  if (typeof fromUpdatedFn === 'number' && Number.isFinite(fromUpdatedFn) && fromUpdatedFn > 0) {
    return fromUpdatedFn;
  }
  const fromUpdatedIso = Date.parse(String(record.updatedAtIso || ''));
  if (Number.isFinite(fromUpdatedIso) && fromUpdatedIso > 0) return fromUpdatedIso;
  const fromSent = Date.parse(String(record.sentAt || ''));
  if (Number.isFinite(fromSent) && fromSent > 0) return fromSent;
  const fromCreatedFn = record.createdAt?.toMillis?.();
  if (typeof fromCreatedFn === 'number' && Number.isFinite(fromCreatedFn) && fromCreatedFn > 0) {
    return fromCreatedFn;
  }
  const fromCreatedIso = Date.parse(String(record.createdAtIso || ''));
  return Number.isFinite(fromCreatedIso) && fromCreatedIso > 0 ? fromCreatedIso : 0;
}

export function sortTutorProgressReports(
  records: TutorProgressReportRecord[]
): TutorProgressReportRecord[] {
  return [...records].sort(
    (a, b) => resolveReportRecordTimestampMs(b) - resolveReportRecordTimestampMs(a)
  );
}

export function resolveCanonicalTutorUid(
  requestedUid: string,
  firebaseUid?: string | null,
  isImpersonating = false
): string {
  const cleanRequested = String(requestedUid || '').trim();
  const cleanFirebase = String(firebaseUid || '').trim();
  if (isImpersonating && cleanRequested) return cleanRequested;
  return cleanFirebase || cleanRequested;
}

/**
 * Verifies a learner and school record directly against Firestore so recipient selection
 * cannot be forged or directed to unrelated recipients.
 */
async function resolveVerifiedRecipientsFromFirestore(
  input: SaveTutorProgressDraftInput
): Promise<{
  learnerCategory: 'SCHOOL' | 'PRIVATE';
  parentRecipient: VerifiedReportRecipient | null;
  schoolAdminRecipient: VerifiedReportRecipient | null;
  studentSelfRecipient: VerifiedReportRecipient | null;
}> {
  let studentData: Record<string, any> | null = null;
  if (input.studentId && !input.studentId.startsWith('custom_')) {
    const sSnap = await getDoc(doc(db, 'students', input.studentId)).catch(() => null);
    if (sSnap && sSnap.exists()) {
      studentData = sSnap.data();
    } else {
      const iSnap = await getDoc(doc(db, 'individualStudents', input.studentId)).catch(() => null);
      if (iSnap && iSnap.exists()) {
        studentData = iSnap.data();
      }
    }
  }

  const rawSchoolId = String(
    studentData?.schoolId || input.schoolId || ''
  ).trim();
  const rawSchoolName = String(
    studentData?.schoolName || studentData?.school || input.schoolName || ''
  ).trim();

  const isSchoolLearner =
    input.learnerCategory === 'SCHOOL' ||
    Boolean(
      (rawSchoolId || rawSchoolName) &&
        rawSchoolName.toLowerCase() !== 'private enrolment' &&
        rawSchoolName.toLowerCase() !== 'jaystarbliss dynamic institute'
    );

  const learnerCategory: 'SCHOOL' | 'PRIVATE' = isSchoolLearner ? 'SCHOOL' : 'PRIVATE';

  // Resolve verified Parent / Guardian
  let parentUid = String(
    studentData?.parentUid || studentData?.parentId || input.parentUid || input.parentId || ''
  ).trim();
  let parentName = String(
    studentData?.parentName || studentData?.guardianName || input.parentName || ''
  ).trim();
  let parentEmail = String(
    studentData?.parentEmail || studentData?.guardianEmail || input.parentEmail || ''
  )
    .trim()
    .toLowerCase();

  if (parentUid && (!parentEmail || !parentName)) {
    const pSnap = await getDoc(doc(db, 'parents', parentUid)).catch(() => null);
    if (pSnap && pSnap.exists()) {
      const pData = pSnap.data();
      parentName = parentName || String(pData.fullName || pData.name || '').trim();
      parentEmail = parentEmail || String(pData.email || '').trim().toLowerCase();
    } else {
      const uSnap = await getDoc(doc(db, 'users', parentUid)).catch(() => null);
      if (uSnap && uSnap.exists()) {
        const uData = uSnap.data();
        parentName = parentName || String(uData.fullName || uData.name || '').trim();
        parentEmail = parentEmail || String(uData.email || '').trim().toLowerCase();
      }
    }
  }

  const hasLinkedParent = Boolean(parentUid || parentEmail || parentName);
  const parentRecipient: VerifiedReportRecipient | null = hasLinkedParent
    ? {
        role: 'PARENT_GUARDIAN',
        uid: parentUid || undefined,
        name: parentName || 'Parent / Guardian',
        email: parentEmail || undefined,
      }
    : null;

  // Resolve verified School Administrator (STRICTLY only for School Learners)
  let schoolAdminRecipient: VerifiedReportRecipient | null = null;
  if (learnerCategory === 'SCHOOL') {
    let adminUid = String(input.schoolAdminUid || '').trim();
    let adminName = String(input.schoolAdminName || '').trim();
    let adminEmail = String(input.schoolAdminEmail || '').trim().toLowerCase();

    if (rawSchoolId) {
      const schoolSnap = await getDoc(doc(db, 'schools', rawSchoolId)).catch(() => null);
      if (schoolSnap && schoolSnap.exists()) {
        const sData = schoolSnap.data();
        adminUid =
          String(sData.adminUid || sData.userId || sData.ownerUid || adminUid || '').trim() ||
          rawSchoolId;
        adminName =
          String(
            sData.adminName ||
              sData.contactPerson ||
              sData.principalName ||
              adminName ||
              `${sData.name || rawSchoolName} Administrator`
          ).trim();
        adminEmail = String(
          sData.adminEmail || sData.contactEmail || sData.email || adminEmail || ''
        )
          .trim()
          .toLowerCase();
      }
    }

    if (adminUid || adminEmail || rawSchoolId || rawSchoolName) {
      schoolAdminRecipient = {
        role: 'SCHOOL_ADMIN',
        uid: adminUid || rawSchoolId || undefined,
        name: adminName || `${rawSchoolName || 'School'} Administrator`,
        email: adminEmail || undefined,
        schoolId: rawSchoolId || undefined,
        schoolName: rawSchoolName || undefined,
      };
    }
  }

  // Strictly ONLY individually enrolled private learners (no parent linked) may receive reports directly
  let studentSelfRecipient: VerifiedReportRecipient | null = null;
  if (learnerCategory === 'PRIVATE' && !hasLinkedParent) {
    const resolvedStudentUid = String(
      studentData?.firebaseUid ||
        studentData?.userId ||
        studentData?.uid ||
        input.studentUid ||
        input.studentId ||
        ''
    ).trim();
    const resolvedStudentEmail = String(
      studentData?.email || studentData?.studentEmail || input.studentEmail || ''
    )
      .trim()
      .toLowerCase();
    const resolvedStudentName = String(
      studentData?.fullName || studentData?.name || input.studentName || 'Private Learner'
    ).trim();
    studentSelfRecipient = {
      role: 'STUDENT_SELF',
      uid: resolvedStudentUid || undefined,
      name: resolvedStudentName,
      email: resolvedStudentEmail || undefined,
    };
  }

  return {
    learnerCategory,
    parentRecipient,
    schoolAdminRecipient,
    studentSelfRecipient,
  };
}

export async function saveTutorProgressReportDraft(
  input: SaveTutorProgressDraftInput
): Promise<TutorProgressReportRecord> {
  if (!input.studentId || !input.studentName?.trim()) {
    throw new Error('Please select a verified learner before saving a performance report.');
  }

  const fbUser = await waitForFirebaseAuthUser();
  const canonicalTutorUid = resolveCanonicalTutorUid(input.tutorUid, fbUser?.uid);
  if (!canonicalTutorUid) {
    throw new Error('Your session is still initializing. Please wait a moment and try saving again.');
  }
  const canonicalTutorEmail = String(input.tutorEmail || fbUser?.email || '')
    .trim()
    .toLowerCase();

  const cleanHtml = sanitizeDocumentHtml(input.contentHtml);
  const plainText = extractPlainTextFromHtml(cleanHtml);
  const nowIso = new Date().toISOString();

  if (input.id) {
    const ref = doc(db, COLLECTION_NAME, input.id);
    const snap = await getDoc(ref).catch(() => null);
    const existing = snap && snap.exists() ? (snap.data() as Partial<TutorProgressReportRecord>) : null;
    const prevVersion = Number(existing?.versionNumber || 1);
    const prevVersions = Array.isArray(existing?.versions) ? existing.versions : [];
    const nextVersion = input.saveVersionSnapshot ? prevVersion + 1 : prevVersion;

    const nextVersions = input.saveVersionSnapshot
      ? [
          ...prevVersions,
          {
            versionNumber: nextVersion,
            savedAt: nowIso,
            savedByUid: canonicalTutorUid,
            savedByName: input.tutorName,
            title: input.title.trim() || 'Student Progress Report',
            contentHtml: cleanHtml,
            note: input.snapshotNote || 'Saved draft revision',
          },
        ]
      : prevVersions;

    const effectiveTutorUid = existing?.tutorUid || canonicalTutorUid;
    const referenceNumber = String(
      existing?.referenceNumber || existing?.reportRef || formatDocumentRefNo('JDI-RPT', input.id)
    ).toUpperCase();
    const normalizedRef = normalizeReferenceCode(referenceNumber);
    const patch: Record<string, any> = {
      referenceNumber,
      reportRef: referenceNumber,
      normalizedRef,
      title: input.title.trim() || 'Student Progress Report',
      documentType: 'PERFORMANCE_REPORT',
      status: (existing?.status as 'DRAFT' | 'SENT') || 'DRAFT',
      learnerCategory: input.learnerCategory || existing?.learnerCategory || 'PRIVATE',
      studentId: input.studentId,
      studentUid: input.studentUid || '',
      studentCode: input.studentCode || '',
      studentEmail: (input.studentEmail || '').trim().toLowerCase(),
      studentName: input.studentName,
      studentClass: input.studentClass || '',
      programmeName: input.programmeName || '',
      schoolId: input.schoolId || '',
      schoolName: input.schoolName || '',
      schoolAdminUid: input.schoolAdminUid || '',
      schoolAdminName: input.schoolAdminName || '',
      schoolAdminEmail: (input.schoolAdminEmail || '').trim().toLowerCase(),
      parentId: input.parentId || '',
      parentUid: input.parentUid || '',
      parentEmail: (input.parentEmail || '').trim().toLowerCase(),
      parentName: input.parentName || '',
      recipientScope: input.recipientScope || existing?.recipientScope || 'PARENT_GUARDIAN',
      structuredSections: input.structuredSections || existing?.structuredSections || {},
      reportDate: input.reportDate || existing?.reportDate || '',
      tutorUid: effectiveTutorUid,
      tutorEmail: existing?.tutorEmail || canonicalTutorEmail,
      tutorName: existing?.tutorName || input.tutorName,
      reportingPeriod: input.reportingPeriod || '',
      contentHtml: cleanHtml,
      contentPlainText: plainText,
      versionNumber: nextVersion,
      versions: nextVersions,
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    };

    if (existing) {
      await updateDoc(ref, patch);
    } else {
      await setDoc(ref, {
        ...patch,
        deliveredRecipients: [],
        sentAt: null,
        lastAmendedAt: null,
        createdAtIso: nowIso,
        createdAt: serverTimestamp(),
      });
    }
    void registerTutorReportReference({
      id: input.id,
      referenceNumber,
      title: patch.title,
      studentId: patch.studentId,
      studentUid: patch.studentUid,
      studentName: patch.studentName,
      schoolId: patch.schoolId,
      schoolName: patch.schoolName,
      studentClass: patch.studentClass,
      programmeName: patch.programmeName,
      reportingPeriod: patch.reportingPeriod,
      status: patch.status,
      versionNumber: nextVersion,
      tutorUid: effectiveTutorUid,
    });
    return {
      id: input.id,
      documentType: 'PERFORMANCE_REPORT',
      status: (existing?.status as 'DRAFT' | 'SENT') || 'DRAFT',
      tutorUid: effectiveTutorUid,
      tutorEmail: existing?.tutorEmail || canonicalTutorEmail,
      tutorName: existing?.tutorName || input.tutorName,
      sentAt: existing?.sentAt || null,
      lastAmendedAt: existing?.lastAmendedAt || null,
      deliveredRecipients: existing?.deliveredRecipients || [],
      createdAtIso: existing?.createdAtIso || nowIso,
      ...patch,
    } as TutorProgressReportRecord;
  }

  const initialSnapshot: DocumentVersionSnapshot = {
    versionNumber: 1,
    savedAt: nowIso,
    savedByUid: canonicalTutorUid,
    savedByName: input.tutorName,
    title: input.title.trim() || 'Student Progress Report',
    contentHtml: cleanHtml,
    note: 'Initial draft created',
  };

  const payload = {
    title: input.title.trim() || 'Student Progress Report',
    documentType: 'PERFORMANCE_REPORT' as const,
    status: 'DRAFT' as const,
    learnerCategory: input.learnerCategory || ('PRIVATE' as const),
    studentId: input.studentId,
    studentUid: input.studentUid || '',
    studentCode: input.studentCode || '',
    studentEmail: (input.studentEmail || '').trim().toLowerCase(),
    studentName: input.studentName,
    studentClass: input.studentClass || '',
    programmeName: input.programmeName || '',
    schoolId: input.schoolId || '',
    schoolName: input.schoolName || '',
    schoolAdminUid: input.schoolAdminUid || '',
    schoolAdminName: input.schoolAdminName || '',
    schoolAdminEmail: (input.schoolAdminEmail || '').trim().toLowerCase(),
    parentId: input.parentId || '',
    parentUid: input.parentUid || '',
    parentEmail: (input.parentEmail || '').trim().toLowerCase(),
    parentName: input.parentName || '',
    recipientScope: input.recipientScope || ('PARENT_GUARDIAN' as const),
    deliveredRecipients: [] as VerifiedReportRecipient[],
    structuredSections: input.structuredSections || {},
    reportDate: input.reportDate || '',
    tutorUid: canonicalTutorUid,
    tutorEmail: canonicalTutorEmail,
    tutorName: input.tutorName,
    reportingPeriod: input.reportingPeriod || '',
    contentHtml: cleanHtml,
    contentPlainText: plainText,
    versionNumber: 1,
    versions: [initialSnapshot],
    sentAt: null,
    lastAmendedAt: null,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const createdRef = doc(collection(db, COLLECTION_NAME));
  const referenceNumber = formatDocumentRefNo('JDI-RPT', createdRef.id);
  const normalizedRef = normalizeReferenceCode(referenceNumber);
  const finalPayload = {
    ...payload,
    referenceNumber,
    reportRef: referenceNumber,
    normalizedRef,
  };
  await setDoc(createdRef, finalPayload);
  void registerTutorReportReference({
    id: createdRef.id,
    referenceNumber,
    title: finalPayload.title,
    studentId: finalPayload.studentId,
    studentUid: finalPayload.studentUid,
    studentName: finalPayload.studentName,
    schoolId: finalPayload.schoolId,
    schoolName: finalPayload.schoolName,
    studentClass: finalPayload.studentClass,
    programmeName: finalPayload.programmeName,
    reportingPeriod: finalPayload.reportingPeriod,
    status: finalPayload.status,
    versionNumber: 1,
    tutorUid: canonicalTutorUid,
  });
  return { id: createdRef.id, ...finalPayload };
}

export async function sendTutorProgressReportToParent(
  input: SaveTutorProgressDraftInput & { amendmentNote?: string }
): Promise<TutorProgressReportRecord> {
  if (!input.studentId || input.studentId.startsWith('custom_')) {
    throw new Error('Please select a verified learner record before publishing a performance report.');
  }

  // Enforce strict recipient eligibility rules against verified database records
  const verified = await resolveVerifiedRecipientsFromFirestore(input);
  const requestedScope: AuthorizedReportRecipientScope =
    input.recipientScope ||
    (verified.learnerCategory === 'PRIVATE' && !verified.parentRecipient
      ? 'STUDENT_SELF'
      : 'PARENT_GUARDIAN');

  if (
    verified.learnerCategory === 'PRIVATE' &&
    (requestedScope === 'SCHOOL_ADMIN' || requestedScope === 'BOTH')
  ) {
    throw new Error(
      'Private learner performance reports cannot be routed to a School Administrator.'
    );
  }

  if (
    verified.learnerCategory === 'PRIVATE' &&
    verified.parentRecipient &&
    requestedScope === 'STUDENT_SELF'
  ) {
    throw new Error(
      'Parent-linked private learner performance reports must be delivered exclusively to the linked Parent or Guardian.'
    );
  }

  if (verified.learnerCategory === 'SCHOOL' && requestedScope === 'STUDENT_SELF') {
    throw new Error(
      'School learner performance reports must be delivered to the School Administrator and/or linked Parent or Guardian.'
    );
  }

  const deliveredRecipients: VerifiedReportRecipient[] = [];

  if (requestedScope === 'STUDENT_SELF') {
    if (verified.learnerCategory !== 'PRIVATE' || verified.parentRecipient || !verified.studentSelfRecipient) {
      throw new Error(
        `Direct student delivery is only allowed for individually enrolled private learners with no linked parent.`
      );
    }
    deliveredRecipients.push(verified.studentSelfRecipient);
  }

  if (requestedScope === 'PARENT_GUARDIAN' || requestedScope === 'BOTH') {
    if (!verified.parentRecipient) {
      throw new Error(
        `No verified Parent or Guardian record is linked to ${input.studentName}.`
      );
    }
    deliveredRecipients.push(verified.parentRecipient);
  }

  if (requestedScope === 'SCHOOL_ADMIN' || requestedScope === 'BOTH') {
    if (verified.learnerCategory !== 'SCHOOL' || !verified.schoolAdminRecipient) {
      throw new Error(
        `No verified School Administrator record is linked to ${input.studentName}'s school.`
      );
    }
    deliveredRecipients.push(verified.schoolAdminRecipient);
  }

  if (deliveredRecipients.length === 0) {
    throw new Error('Please select an authorized recipient from the recipient dropdown.');
  }

  const cleanHtml = sanitizeDocumentHtml(input.contentHtml);
  const plainText = extractPlainTextFromHtml(cleanHtml);
  const nowIso = new Date().toISOString();

  // First ensure the document exists
  const base = input.id
    ? await saveTutorProgressReportDraft({
        ...input,
        learnerCategory: verified.learnerCategory,
        recipientScope: requestedScope,
        saveVersionSnapshot: false,
      })
    : await saveTutorProgressReportDraft({
        ...input,
        learnerCategory: verified.learnerCategory,
        recipientScope: requestedScope,
      });

  const wasAlreadySent = base.status === 'SENT';
  const nextVersion = wasAlreadySent
    ? Number(base.versionNumber || 1) + 1
    : Number(base.versionNumber || 1);

  const recipientSummaryLabel = deliveredRecipients
    .map((r) =>
      r.role === 'SCHOOL_ADMIN'
        ? `School Admin (${r.name})`
        : r.role === 'STUDENT_SELF'
        ? `Individual Learner (${r.name})`
        : `Parent/Guardian (${r.name})`
    )
    .join(' & ');

  const nextVersions: DocumentVersionSnapshot[] = [
    ...(Array.isArray(base.versions) ? base.versions : []),
    {
      versionNumber: nextVersion,
      savedAt: nowIso,
      savedByUid: input.tutorUid,
      savedByName: input.tutorName,
      title: input.title.trim() || 'Student Progress Report',
      contentHtml: cleanHtml,
      note: wasAlreadySent
        ? input.amendmentNote || `Amended & re-sent to ${recipientSummaryLabel}`
        : `Sent to ${recipientSummaryLabel}`,
    },
  ];

  const updatePayload: Record<string, any> = {
    title: input.title.trim() || 'Student Progress Report',
    learnerCategory: verified.learnerCategory,
    recipientScope: requestedScope,
    deliveredRecipients,
    parentUid: verified.parentRecipient?.uid || input.parentUid || '',
    parentId: verified.parentRecipient?.uid || input.parentId || '',
    parentName: verified.parentRecipient?.name || input.parentName || '',
    parentEmail: (verified.parentRecipient?.email || input.parentEmail || '').toLowerCase(),
    schoolAdminUid: verified.schoolAdminRecipient?.uid || input.schoolAdminUid || '',
    schoolAdminName: verified.schoolAdminRecipient?.name || input.schoolAdminName || '',
    schoolAdminEmail: (
      verified.schoolAdminRecipient?.email ||
      input.schoolAdminEmail ||
      ''
    ).toLowerCase(),
    contentHtml: cleanHtml,
    contentPlainText: plainText,
    status: 'SENT',
    versionNumber: nextVersion,
    versions: nextVersions,
    sentAt: base.sentAt || nowIso,
    lastAmendedAt: wasAlreadySent ? nowIso : null,
    updatedAt: serverTimestamp(),
  };

  await updateDoc(doc(db, COLLECTION_NAME, base.id), updatePayload);

  // Deliver in-portal notifications and optional emails to every verified recipient
  const token = await auth.currentUser?.getIdToken().catch(() => '');

  for (const recipient of deliveredRecipients) {
    const isSchoolAdmin = recipient.role === 'SCHOOL_ADMIN';
    const isStudentSelf = recipient.role === 'STUDENT_SELF';
    const targetRole = isSchoolAdmin ? 'school' : isStudentSelf ? 'student' : 'parent';
    const targetLink = isSchoolAdmin
      ? '/portal/school'
      : isStudentSelf
      ? '/portal/student/assessments'
      : '/portal/parent';
    const portalLabel = isSchoolAdmin
      ? 'School Administrator'
      : isStudentSelf
      ? 'Student'
      : 'Parent';

    if (recipient.uid) {
      await addDoc(collection(db, 'notifications'), {
        recipientId: recipient.uid,
        recipientUid: recipient.uid,
        recipientRole: targetRole,
        type: 'tutor_progress_report',
        priority: 'high',
        title: wasAlreadySent
          ? `Updated Progress Report: ${input.studentName}`
          : `New Progress Report for ${input.studentName}`,
        message: `${input.tutorName} ${wasAlreadySent ? 'updated' : 'shared'} "${
          input.title.trim() || 'Student Progress Report'
        }" for ${input.studentName}. View or download the official A4 PDF from your ${portalLabel} Portal.`,
        link: targetLink,
        reportId: base.id,
        studentId: input.studentId,
        read: false,
        createdAt: serverTimestamp(),
        timestamp: serverTimestamp(),
      }).catch(() => undefined);
    }

    const cleanEmail = (recipient.email || '').trim().toLowerCase();
    if (cleanEmail) {
      try {
        await fetch('/.netlify/functions/send-client-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            to: cleanEmail,
            subject: `${
              wasAlreadySent ? 'Updated ' : ''
            }Student Progress Report — ${input.studentName} | Jaystarbliss Dynamic Institute`,
            html: `<p>Dear ${
              recipient.name ||
              (isSchoolAdmin ? 'School Administrator' : isStudentSelf ? input.studentName : 'Parent / Guardian')
            },</p>
              <p><strong>${input.tutorName}</strong> has ${
              wasAlreadySent ? 'issued an updated version of' : 'shared'
            } an official performance &amp; progress report for <strong>${
              input.studentName
            }</strong> titled <em>"${input.title.trim()}"</em>.</p>
              <p>Please sign in to your Jaystarbliss ${portalLabel} Portal to review the complete report and download the official branded A4 PDF.</p>`,
          }),
        }).catch(() => undefined);
      } catch {
        // Non-blocking email notification
      }
    }
  }

  return {
    ...base,
    ...updatePayload,
    status: 'SENT',
  };
}

export async function deleteTutorProgressReportDraft(reportId: string): Promise<void> {
  const cleanId = String(reportId || '').trim();
  if (!cleanId) throw new Error('Report draft ID is required.');
  await waitForFirebaseAuthUser();
  const ref = doc(db, COLLECTION_NAME, cleanId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const data = snap.data() as Partial<TutorProgressReportRecord>;
  if (data.status === 'SENT') {
    throw new Error('Published performance reports cannot be deleted. Create an amended version instead.');
  }
  await deleteDoc(ref);
}

export async function listTutorProgressReportsForTutor(
  tutorUid: string,
  isAdmin = false
): Promise<TutorProgressReportRecord[]> {
  try {
    const fbUser = await waitForFirebaseAuthUser();
    const resolvedUid = resolveCanonicalTutorUid(tutorUid, fbUser?.uid);
    if (!isAdmin && !resolvedUid) {
      return [];
    }

    const q = isAdmin
      ? query(collection(db, COLLECTION_NAME), limit(200))
      : query(collection(db, COLLECTION_NAME), where('tutorUid', '==', resolvedUid), limit(150));
    const snap = await getDocs(q);
    const records = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<TutorProgressReportRecord, 'id'>),
    }));
    return sortTutorProgressReports(records);
  } catch (err) {
    console.warn('Could not load tutor progress reports:', err);
    return [];
  }
}

export async function listSentTutorProgressReportsForParent(
  parentUid: string,
  parentEmail: string,
  linkedStudentIds: string[]
): Promise<TutorProgressReportRecord[]> {
  const results = new Map<string, TutorProgressReportRecord>();
  const cleanEmail = (parentEmail || '').trim().toLowerCase();
  const cleanStudentIds = Array.from(
    new Set(linkedStudentIds.map((s) => String(s || '').trim()).filter(Boolean))
  );

  const queries: Promise<any>[] = [];
  if (parentUid) {
    queries.push(
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('parentUid', '==', parentUid),
          where('status', '==', 'SENT'),
          limit(100)
        )
      ).catch(() => null)
    );
    queries.push(
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('parentId', '==', parentUid),
          where('status', '==', 'SENT'),
          limit(100)
        )
      ).catch(() => null)
    );
  }
  if (cleanEmail) {
    queries.push(
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('parentEmail', '==', cleanEmail),
          where('status', '==', 'SENT'),
          limit(100)
        )
      ).catch(() => null)
    );
  }
  for (let i = 0; i < cleanStudentIds.length; i += 10) {
    const chunk = cleanStudentIds.slice(i, i + 10);
    queries.push(
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('studentId', 'in', chunk),
          where('status', '==', 'SENT'),
          limit(100)
        )
      ).catch(() => null)
    );
  }

  const snaps = await Promise.all(queries);
  for (const snap of snaps) {
    snap?.docs?.forEach((d: any) => {
      const data = d.data() as Omit<TutorProgressReportRecord, 'id'>;
      // Strict guard: never expose drafts to parents
      if (data.status === 'SENT') {
        results.set(d.id, { id: d.id, ...data });
      }
    });
  }

  return Array.from(results.values()).sort((a, b) => {
    const ta = Date.parse(a.sentAt || '') || a.updatedAt?.toMillis?.() || 0;
    const tb = Date.parse(b.sentAt || '') || b.updatedAt?.toMillis?.() || 0;
    return tb - ta;
  });
}

/**
 * Loads sent tutor performance reports strictly for an individually enrolled private learner
 * (no linked parent). Parent-managed students NEVER receive reports via this loader.
 */
export async function listSentTutorProgressReportsForIndividualStudent(
  studentUid: string,
  studentIds: string[] = []
): Promise<TutorProgressReportRecord[]> {
  const results = new Map<string, TutorProgressReportRecord>();
  const cleanUid = String(studentUid || '').trim();
  const cleanIds = Array.from(
    new Set([cleanUid, ...studentIds.map((s) => String(s || '').trim())].filter(Boolean))
  );
  if (cleanIds.length === 0) return [];

  const queries: Promise<any>[] = [];
  if (cleanUid) {
    queries.push(
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('studentUid', '==', cleanUid),
          where('recipientScope', '==', 'STUDENT_SELF'),
          where('status', '==', 'SENT'),
          limit(50)
        )
      ).catch(() => null)
    );
  }
  for (let i = 0; i < cleanIds.length; i += 10) {
    const chunk = cleanIds.slice(i, i + 10);
    queries.push(
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('studentId', 'in', chunk),
          where('recipientScope', '==', 'STUDENT_SELF'),
          where('status', '==', 'SENT'),
          limit(50)
        )
      ).catch(() => null)
    );
  }

  const snaps = await Promise.all(queries);
  for (const snap of snaps) {
    snap?.docs?.forEach((d: any) => {
      const data = d.data() as Omit<TutorProgressReportRecord, 'id'>;
      const hasParent = Boolean(String(data.parentUid || data.parentId || '').trim());
      if (data.status === 'SENT' && data.recipientScope === 'STUDENT_SELF' && !hasParent) {
        results.set(d.id, { id: d.id, ...data });
      }
    });
  }

  return Array.from(results.values()).sort((a, b) => {
    const ta = Date.parse(a.sentAt || '') || a.updatedAt?.toMillis?.() || 0;
    const tb = Date.parse(b.sentAt || '') || b.updatedAt?.toMillis?.() || 0;
    return tb - ta;
  });
}

