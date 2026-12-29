/**
 * Pure, dependency-free account hygiene, independent scholar approval filtering,
 * cross-collection deduplication, and active-programme synthesis rules.
 *
 * Shared across AdminBilling, ParentAccountWorkspace, Netlify functions,
 * billingFirestoreFallback, and automated tests.
 */

const DELETED_OR_ARCHIVED_STATUSES = new Set([
  'DELETED',
  'ARCHIVED',
  'REMOVED',
  'CANCELLED',
  'CANCELED',
  'REJECTED',
  'DECLINED',
  'WITHDRAWN',
  'DISAPPROVED',
  'REVOKED',
  'DEACTIVATED',
  'CLOSED',
]);

const UNAPPROVED_APPLICATION_STATUSES = new Set([
  'SUBMITTED',
  'UNDER_REVIEW',
  'IN_REVIEW',
  'CHANGES_REQUESTED',
  'PENDING',
  'PENDING_APPROVAL',
  'PENDING_REVIEW',
  'AWAITING_APPROVAL',
  'AWAITING_REVIEW',
  'DRAFT',
  'IN_PROGRESS',
  'UNAPPROVED',
  'NEW',
  'APPLIED',
  'ON_HOLD',
  'REJECTED',
  'DECLINED',
  'CANCELLED',
  'CANCELED',
  'WITHDRAWN',
  'DISAPPROVED',
]);

const UNAPPROVED_ACCOUNT_STATUSES = new Set([
  'PENDING',
  'PENDING_APPROVAL',
  'PENDING_REVIEW',
  'AWAITING_APPROVAL',
  'AWAITING_REVIEW',
  'SUBMITTED',
  'UNDER_REVIEW',
  'IN_REVIEW',
  'CHANGES_REQUESTED',
  'RESTRICTED',
  'UNAPPROVED',
  'DRAFT',
  'REJECTED',
  'DECLINED',
  'CANCELLED',
  'CANCELED',
  'WITHDRAWN',
  'DISAPPROVED',
]);

const APPROVED_ENROLLMENT_REQUEST_STATUSES = new Set([
  'APPROVED',
  'ACTIVE',
  'ENROLLED',
  'ACCEPTED',
  'CONFIRMED',
  'CONVERTED',
  'COMPLETED',
]);

const PLACEHOLDER_NAMES = new Set([
  'scholar',
  'student',
  'unnamed scholar',
  'unnamed student',
  'self-registered scholar',
  'unknown',
  'unknown student',
  'n/a',
  'none',
  'null',
  'undefined',
  '-',
]);

const normUpper = (val: unknown): string => String(val || '').trim().toUpperCase();
const normLower = (val: unknown): string => String(val || '').trim().toLowerCase();
const normText = (val: unknown): string => String(val || '').trim();

/**
 * Extracts a genuine human name from a student/scholar record.
 * Returns "" instead of fabricating placeholder names like "Scholar".
 */
export function extractBestStudentName(record: any): string {
  if (!record || typeof record !== 'object') return '';
  const candidates = [
    record.fullName,
    record.studentName,
    record.childName,
    record.name,
    record.displayName,
    [record.firstName, record.lastName].filter(Boolean).join(' '),
  ];
  for (const candidate of candidates) {
    const cleaned = normText(candidate).replace(/\s+/g, ' ');
    if (!cleaned) continue;
    if (PLACEHOLDER_NAMES.has(cleaned.toLowerCase())) continue;
    return cleaned;
  }
  return '';
}

/**
 * Extracts the best contact email and phone for a family or independent scholar.
 * Checks parent/guardian contact fields first for family accounts, and falls back
 * to the scholar's own email/phone fields so independent scholars never show
 * "No email provided" when their account email exists.
 */
export function extractBestAccountContact(
  record: any,
  opts?: { isParentAccount?: boolean; fallbackUser?: any }
): { email: string; phone: string } {
  const rec = record && typeof record === 'object' ? record : {};
  const fb = opts?.fallbackUser && typeof opts.fallbackUser === 'object' ? opts.fallbackUser : {};

  const emailCandidates = opts?.isParentAccount
    ? [
        rec.parentEmail,
        rec.guardianEmail,
        fb.email,
        rec.contactEmail,
        rec.email,
        rec.studentEmail,
      ]
    : [
        rec.email,
        rec.studentEmail,
        rec.contactEmail,
        fb.email,
        rec.parentEmail,
        rec.guardianEmail,
      ];

  const phoneCandidates = opts?.isParentAccount
    ? [
        rec.parentPhone,
        rec.guardianPhone,
        fb.phone,
        fb.phoneNumber,
        rec.phone,
        rec.phoneNumber,
        rec.contactPhone,
      ]
    : [
        rec.phone,
        rec.phoneNumber,
        rec.studentPhone,
        rec.contactPhone,
        fb.phone,
        fb.phoneNumber,
        rec.parentPhone,
        rec.guardianPhone,
      ];

  let email = '';
  for (const c of emailCandidates) {
    const s = normText(c);
    if (s && s.includes('@')) {
      email = s;
      break;
    }
  }

  let phone = '';
  for (const c of phoneCandidates) {
    const s = normText(c);
    if (s && s.length >= 5) {
      phone = s;
      break;
    }
  }

  return { email, phone };
}

/**
 * True if the record was explicitly deleted, archived, rejected, or cancelled.
 */
export function isDeletedOrArchivedBillingRecord(record: any): boolean {
  if (!record || typeof record !== 'object') return true;
  if (
    record.deleted === true ||
    record.isDeleted === true ||
    record.archived === true ||
    record.isArchived === true ||
    Boolean(record.deletedAt) ||
    Boolean(record.archivedAt)
  ) {
    return true;
  }

  const statusesToCheck = [
    record.status,
    record.accountStatus,
    record.enrollmentStatus,
    record.applicationStatus,
    record.approvalStatus,
  ];
  for (const st of statusesToCheck) {
    if (DELETED_OR_ARCHIVED_STATUSES.has(normUpper(st))) {
      return true;
    }
  }
  return false;
}

/**
 * True if the document is a nameless stub/phantom doc created by partial writes
 * (e.g. only contains pathway/billing metadata with no real student identity).
 */
export function isGhostOrNamelessStudentRecord(record: any): boolean {
  if (!record || typeof record !== 'object') return true;
  const realName = extractBestStudentName(record);
  if (realName) return false;

  // No real human name found — check if it even has a parent link or real email
  const hasRealEmail = Boolean(
    normText(record.email || record.studentEmail || record.parentEmail || record.guardianEmail).includes('@')
  );
  const hasParentLink = Boolean(
    normText(record.parentId || record.parentUid || record.parentName || record.guardianName)
  );

  // A document with NO real name and NO email/parent link is definitely a ghost stub
  if (!hasRealEmail && !hasParentLink) return true;

  // Even with a parent link or email, if there is literally no name AND it has no
  // user/registration identity (no username, no createdAt/registeredAt, no role), it is a stub
  const hasIdentityMarker = Boolean(
    normText(record.username || record.registrationType || record.role || record.studentCode)
  );
  return !hasIdentityMarker;
}

/**
 * Determines whether a student record is linked to a parent/family account.
 */
export function hasParentAccountLink(record: any): boolean {
  if (!record || typeof record !== 'object') return false;
  return Boolean(
    normText(
      record.parentId ||
        record.parentUid ||
        record.parentEmail ||
        record.guardianEmail ||
        record.parentName ||
        record.guardianName
    )
  );
}

/**
 * Determines whether an independent scholar (not parent-linked) is genuinely
 * approved and eligible to appear on the Admin Billing dashboard.
 *
 * Excludes:
 * - Soft-deleted / archived / cancelled / rejected / withdrawn accounts
 * - Nameless ghost/stub documents
 * - Unapproved self-registered applications (submitted, under_review, changes_requested,
 *   pending, pending_approval, restricted, onboardingManaged && applicationStatus !== 'approved')
 *
 * Preserves:
 * - Approved independent scholars (applicationStatus === 'approved' or legacy active scholars)
 * - Approved scholars who are currently suspended/locked strictly for billing arrears
 */
export function isApprovedIndependentScholarForBilling(
  record: any,
  linkedUser?: any
): boolean {
  if (!record || typeof record !== 'object') return false;
  if (isDeletedOrArchivedBillingRecord(record)) return false;
  if (linkedUser && isDeletedOrArchivedBillingRecord(linkedUser)) return false;
  if (isGhostOrNamelessStudentRecord(record)) return false;

  // Explicit false approval flags
  if (
    record.approved === false ||
    record.isApproved === false ||
    linkedUser?.approved === false ||
    linkedUser?.isApproved === false
  ) {
    return false;
  }

  // Check applicationStatus on both student doc and linked user doc
  const appStatuses = [
    normUpper(record.applicationStatus),
    normUpper(record.approvalStatus),
    normUpper(linkedUser?.applicationStatus),
    normUpper(linkedUser?.approvalStatus),
  ].filter(Boolean);

  for (const st of appStatuses) {
    if (UNAPPROVED_APPLICATION_STATUSES.has(st)) {
      return false;
    }
  }

  // Onboarding-managed individual scholars MUST have applicationStatus === 'APPROVED'
  const isOnboardingManaged =
    record.onboardingManaged === true ||
    linkedUser?.onboardingManaged === true ||
    Boolean(record.submittedAt || record.reviewedAt || linkedUser?.submittedAt);

  if (isOnboardingManaged) {
    const explicitlyApproved =
      normUpper(record.applicationStatus) === 'APPROVED' ||
      normUpper(linkedUser?.applicationStatus) === 'APPROVED' ||
      normUpper(record.approvalStatus) === 'APPROVED' ||
      normUpper(linkedUser?.approvalStatus) === 'APPROVED' ||
      record.approved === true ||
      Boolean(record.approvedAt || linkedUser?.approvedAt);
    if (!explicitlyApproved) {
      return false;
    }
  }

  // Check account/enrollment/portal statuses (note: billing SUSPENDED/OVERDUE is allowed!)
  const accountStatuses = [
    normUpper(record.status),
    normUpper(record.accountStatus),
    normUpper(record.enrollmentStatus),
    normUpper(record.portalAccessStatus),
    normUpper(linkedUser?.status),
    normUpper(linkedUser?.accountStatus),
    normUpper(linkedUser?.portalAccessStatus),
  ].filter(Boolean);

  for (const st of accountStatuses) {
    if (UNAPPROVED_ACCOUNT_STATUSES.has(st)) {
      return false;
    }
  }

  return true;
}

/**
 * Determines whether a document from `enrollment_requests` should be included
 * on the Billing dashboard (only genuinely approved/active enrollments with a real name).
 */
export function isApprovedEnrollmentRequestForBilling(record: any): boolean {
  if (!record || typeof record !== 'object') return false;
  if (isDeletedOrArchivedBillingRecord(record)) return false;
  if (isGhostOrNamelessStudentRecord(record)) return false;

  const status = normUpper(record.status || record.applicationStatus || record.approvalStatus);
  if (!status) return false;
  return APPROVED_ENROLLMENT_REQUEST_STATUSES.has(status);
}

/**
 * Builds canonical deduplication keys for a student record across
 * `individualStudents`, `students`, and `enrollment_requests`.
 */
export function getCanonicalStudentDedupKeys(record: any, docId?: string): string[] {
  const keys = new Set<string>();
  if (!record || typeof record !== 'object') {
    if (docId) keys.add(`id:${normText(docId)}`);
    return Array.from(keys);
  }

  const idFields = [
    docId,
    record.id,
    record.studentId,
    record.studentDocId,
    record.linkedStudentId,
    record.firebaseUid,
    record.uid,
    record.userId,
    record.authUid,
  ];
  for (const idVal of idFields) {
    const cleaned = normText(idVal);
    if (cleaned) keys.add(`id:${cleaned}`);
  }

  const email = normLower(record.email || record.studentEmail);
  if (email && email.includes('@')) {
    keys.add(`email:${email}`);
  }

  const username = normLower(record.username);
  if (username && username.length >= 3) {
    keys.add(`user:${username}`);
  }

  const realName = normLower(extractBestStudentName(record));
  const parentKey = normLower(
    record.parentId || record.parentUid || record.parentEmail || record.guardianEmail
  );
  if (realName && parentKey) {
    keys.add(`child:${parentKey}::${realName}`);
  } else if (realName && !hasParentAccountLink(record)) {
    const phoneDigits = normText(record.phone || record.phoneNumber || record.studentPhone).replace(/\D/g, '');
    if (phoneDigits.length >= 7) {
      keys.add(`ind_name_phone:${realName}::${phoneDigits}`);
    }
  }

  return Array.from(keys);
}

/**
 * Checks whether an `enrolledPrograms` array actually contains structured
 * enrolment objects (as opposed to plain string titles like `["Developers — Early Stage"]`).
 */
export function hasStructuredEmbeddedEnrollments(enrolledPrograms: unknown): boolean {
  return (
    Array.isArray(enrolledPrograms) &&
    enrolledPrograms.some((ep: any) => ep && typeof ep === 'object')
  );
}

/**
 * Determines whether a billing resolver should synthesize a canonical active
 * billable programme entry when explicit enrolment lists produced 0 active items.
 *
 * Prevents two bugs at once:
 * 1. Never drops an active configured programme when `enrolledPrograms` only held plain strings
 *    or when a child completed an older programme and was subsequently configured on a newer active stage.
 * 2. Never resurrects a completed/historical programme when all configured stages are completed.
 */
export function shouldSynthesizeActiveConfiguredProgramme(params: {
  hadAnyStructuredExplicitEnrolment: boolean;
  childIsNonBillableOrHistorical: boolean;
  activeStageId?: string | null;
  activeStageName?: string | null;
  child: any;
  completedIds?: Set<string>;
  historicalDedupKeys?: Set<string>;
}): boolean {
  const {
    hadAnyStructuredExplicitEnrolment,
    childIsNonBillableOrHistorical,
    activeStageId,
    activeStageName,
    child,
    completedIds,
    historicalDedupKeys,
  } = params;

  if (childIsNonBillableOrHistorical) return false;
  if (!hadAnyStructuredExplicitEnrolment) return true;

  // Even when a prior explicit enrolment existed (e.g. an older completed programme),
  // if the student currently has an active, uncompleted stage/programme configured on
  // their profile (via Manage Student / StudentProgrammeSetup), synthesize it!
  const candidateId = normText(
    activeStageId ||
      child?.currentBillableProgramId ||
      child?.currentProgramId ||
      child?.programId ||
      (Array.isArray(child?.selectedProgramIds) ? child.selectedProgramIds[0] : '')
  );
  const candidateTitle = normText(
    activeStageName ||
      child?.currentBillableProgramName ||
      child?.programTitle ||
      child?.programName ||
      (Array.isArray(child?.enrolledProgramTitles) ? child.enrolledProgramTitles[0] : '') ||
      (Array.isArray(child?.enrolledPrograms) && typeof child.enrolledPrograms[0] === 'string'
        ? child.enrolledPrograms[0]
        : '')
  );

  if (!candidateId && !candidateTitle) return false;

  const isCompletedById = Boolean(candidateId && completedIds?.has(candidateId));
  const isCompletedByLowerId = Boolean(candidateId && completedIds?.has(candidateId.toLowerCase()));
  const isCompletedByTitle = Boolean(
    candidateTitle &&
      (completedIds?.has(candidateTitle) || completedIds?.has(candidateTitle.toLowerCase()))
  );
  if (isCompletedById || isCompletedByLowerId || isCompletedByTitle) return false;

  const idKey = candidateId ? `id:${candidateId.toLowerCase()}` : '';
  const titleKey = candidateTitle ? `title:${candidateTitle.toLowerCase()}` : '';
  if ((idKey && historicalDedupKeys?.has(idKey)) || (titleKey && historicalDedupKeys?.has(titleKey))) {
    return false;
  }

  return true;
}
