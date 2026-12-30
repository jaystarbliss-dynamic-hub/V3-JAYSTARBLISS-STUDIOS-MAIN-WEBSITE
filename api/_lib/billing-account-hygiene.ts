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

  if (child && isDeletedOrArchivedBillingRecord(child)) return false;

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
      child?.currentBillableProgramTitle ||
      child?.programTitle ||
      child?.programName ||
      (Array.isArray(child?.enrolledProgramTitles) ? child.enrolledProgramTitles[0] : '') ||
      (Array.isArray(child?.enrolledPrograms) && typeof child.enrolledPrograms[0] === 'string'
        ? child.enrolledPrograms[0]
        : '')
  );

  const isCompletedById = Boolean(candidateId && completedIds?.has(candidateId));
  const isCompletedByLowerId = Boolean(candidateId && completedIds?.has(candidateId.toLowerCase()));
  const isCompletedByTitle = Boolean(
    candidateTitle &&
      (completedIds?.has(candidateTitle) || completedIds?.has(candidateTitle.toLowerCase()))
  );

  if (childIsNonBillableOrHistorical) {
    // Still allow synthesis if the child itself is NOT deleted/archived/historical-flagged,
    // and an explicit uncompleted active stage is configured (e.g. legacy child.programId was completed
    // while seriesResolution / currentBillableProgramId points to the newer active stage).
    const explicitlyNonBillableAccount =
      !child ||
      child.archived === true ||
      child.isArchived === true ||
      child.isHistorical === true ||
      child.historical === true ||
      child.isActive === false ||
      child.billingActivated === false ||
      child.completed === true ||
      child.isCompleted === true;
    const hasDistinctActiveUncompletedStage =
      Boolean(candidateId || candidateTitle) &&
      !isCompletedById &&
      !isCompletedByLowerId &&
      !isCompletedByTitle &&
      Boolean(activeStageId || child?.currentBillableProgramId || child?.nextDueDate || child?.paidThrough);
    if (explicitlyNonBillableAccount || !hasDistinctActiveUncompletedStage) {
      return false;
    }
  }

  if (!hadAnyStructuredExplicitEnrolment) return true;

  // Even when a prior explicit enrolment existed (e.g. an older completed programme),
  // if the student currently has an active, uncompleted stage/programme configured on
  // their profile (via Manage Student / StudentProgrammeSetup), synthesize it!
  if (!candidateId && !candidateTitle) return false;
  if (isCompletedById || isCompletedByLowerId || isCompletedByTitle) return false;

  const idKeys = candidateId
    ? [
        `pid:${candidateId}`,
        `pid:${candidateId.toLowerCase()}`,
        `id:${candidateId}`,
        `id:${candidateId.toLowerCase()}`,
      ]
    : [];
  const titleKey = candidateTitle ? `title:${candidateTitle.toLowerCase()}` : '';
  if (
    idKeys.some((k) => historicalDedupKeys?.has(k)) ||
    (titleKey && historicalDedupKeys?.has(titleKey))
  ) {
    return false;
  }

  return true;
}

export interface ParentChildDocCandidate {
  docId: string;
  data: Record<string, any>;
  sourceCollection?: 'students' | 'individualStudents' | string;
  allowExplicitLinkFallback?: boolean;
}

/**
 * Canonical, single-source-of-truth parent child filter and cross-collection deduplicator.
 *
 * Guarantees:
 * 1. Rejects deleted, archived, unlinked, and nameless ghost/stub documents (e.g. a partial
 *    `students/{uid}` stub containing only billing metadata with no real student name, which
 *    would otherwise render as a phantom "Student / Standard" child row with duplicate balance).
 * 2. Enforces strict parent ownership (rejects records explicitly owned by a different parent).
 * 3. Collapses mirrored `students` + `individualStudents` copies for the same child across
 *    `docId`, `id`, `studentDocId`, `linkedStudentId`, `firebaseUid`, `studentUid`, `username`,
 *    and same-parent normalized real name, preserving `_docAliases` for downstream billing lookups.
 */
export function dedupeAndFilterParentChildren(
  candidates: ParentChildDocCandidate[],
  opts: {
    parentUid: string;
    parentEmail?: string;
    mergeDocs?: (existing: any, incoming: any) => any;
  }
): any[] {
  const cleanParentUid = normText(opts.parentUid);
  const cleanParentEmail = normLower(opts.parentEmail);

  const defaultMerge = (existing: any, incoming: any) => {
    if (!existing) return { ...incoming };
    const out: Record<string, any> = { ...existing };
    for (const [k, v] of Object.entries(incoming || {})) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v) && v.length === 0 && Array.isArray(out[k]) && out[k].length > 0) continue;
      if (typeof v === 'number' && v === 0 && typeof out[k] === 'number' && out[k] > 0) continue;
      out[k] = v;
    }
    return out;
  };
  const mergeFn = opts.mergeDocs || defaultMerge;

  const isOwnedByParent = (raw: any, allowExplicitLinkFallback: boolean): boolean => {
    if (!raw || typeof raw !== 'object') return false;
    if (isDeletedOrArchivedBillingRecord(raw)) return false;
    if (
      raw.parentUnlinked === true ||
      raw.unlinkedFromParent === true ||
      Boolean(raw.unlinkedAt)
    ) {
      return false;
    }
    // Reject nameless / placeholder ghost stub records — a real child MUST have a human name
    // (or real identity markers) and must NEVER appear as a standalone literal "Student" row.
    if (isGhostOrNamelessStudentRecord(raw) || !extractBestStudentName(raw)) {
      return false;
    }

    const explicitParentRefs = [
      raw.parentId,
      raw.parentUid,
      raw.parentUserId,
      raw.guardianId,
      raw.linkedParentUid,
    ]
      .map((v) => normText(v))
      .filter(Boolean);

    if (cleanParentUid && explicitParentRefs.includes(cleanParentUid)) {
      return true;
    }

    const hasDifferentParentUid =
      Boolean(cleanParentUid) &&
      explicitParentRefs.some((id) => !id.includes('@') && id !== cleanParentUid);
    if (hasDifferentParentUid) {
      return false;
    }

    if (cleanParentEmail) {
      const pEmails = [raw.parentEmail, raw.guardianEmail, raw.parentId]
        .map((v) => normLower(v))
        .filter(Boolean);
      if (pEmails.includes(cleanParentEmail)) {
        return true;
      }
    }

    return allowExplicitLinkFallback;
  };

  // Order `students` before `individualStudents` so richer `individualStudents` billing metadata
  // overlays sparse `students` fields cleanly while keeping non-empty fields from both.
  const ordered = [...(candidates || [])].sort((a, b) => {
    const rank = (col?: string) => (col === 'students' ? 0 : col === 'individualStudents' ? 1 : 2);
    return rank(a.sourceCollection) - rank(b.sourceCollection);
  });

  const recordsByKey = new Map<string, any>();
  const tokenToKey = new Map<string, string>();

  const collectTokens = (docId: string, raw: Record<string, any>): string[] => {
    const tokens = new Set<string>();
    const addId = (prefix: string, val: unknown) => {
      const c = normLower(val);
      if (!c || c.length < 3 || c === cleanParentUid.toLowerCase()) return;
      tokens.add(`${prefix}:${c}`);
    };
    addId('id', docId);
    addId('id', raw.id);
    addId('id', raw.studentDocId);
    addId('id', raw.linkedStudentId);
    addId('uid', raw.firebaseUid);
    addId('uid', raw.studentUid);
    const uname = normLower(raw.username);
    if (uname && uname.length >= 3 && !PLACEHOLDER_NAMES.has(uname)) {
      tokens.add(`user:${uname}`);
    }
    const realName = normLower(extractBestStudentName(raw));
    if (realName) {
      tokens.add(`name:${realName}`);
    }
    return Array.from(tokens);
  };

  for (const cand of ordered) {
    if (!cand || !cand.data || typeof cand.data !== 'object') continue;
    const raw = cand.data;
    const docId = normText(cand.docId || raw.id);
    if (!docId) continue;
    if (!isOwnedByParent(raw, Boolean(cand.allowExplicitLinkFallback))) continue;

    const canonicalId = normText(raw.studentDocId || raw.linkedStudentId || docId) || docId;
    const tokens = collectTokens(docId, raw);

    let matchedKey: string | null = null;
    for (const tok of tokens) {
      const found = tokenToKey.get(tok);
      if (found && recordsByKey.has(found)) {
        matchedKey = found;
        break;
      }
    }

    const aliasList = [
      docId,
      canonicalId,
      normText(raw.id),
      normText(raw.studentDocId),
      normText(raw.linkedStudentId),
      normText(raw.firebaseUid),
      normText(raw.studentUid),
    ].filter(Boolean);

    if (!matchedKey) {
      const key = `k:${canonicalId.toLowerCase()}`;
      const record = {
        ...raw,
        id: canonicalId,
        schoolId: raw.schoolId || '',
        schoolName: raw.schoolName || '',
        _docAliases: Array.from(new Set(aliasList)),
      };
      recordsByKey.set(key, record);
      tokens.forEach((t) => tokenToKey.set(t, key));
      tokenToKey.set(key, key);
    } else {
      const existing = recordsByKey.get(matchedKey)!;
      const merged = mergeFn(existing, {
        ...raw,
        id: existing.id || canonicalId,
      });
      merged.id = existing.id || canonicalId;
      merged.schoolId = merged.schoolId || '';
      merged.schoolName = merged.schoolName || '';
      const aliasSet = new Set<string>([
        ...(Array.isArray(existing._docAliases) ? existing._docAliases : []),
        ...aliasList,
      ]);
      merged._docAliases = Array.from(aliasSet).filter(Boolean);
      recordsByKey.set(matchedKey, merged);
      tokens.forEach((t) => tokenToKey.set(t, matchedKey!));
    }
  }

  return Array.from(recordsByKey.values());
}

/**
 * Normalizes a renewal-cycle alignment target date (e.g. "2027-02-01") into a
 * timezone-safe ISO timestamp (09:00 UTC = 10:00 WAT) so calendar dates render
 * consistently across UTC, Africa/Lagos, and browser timezones.
 */
export function normalizeRenewalAlignmentDate(input: unknown): string | null {
  const raw = normText(input);
  if (!raw) return null;
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const candidate = new Date(Date.UTC(year, month - 1, day, 9, 0, 0, 0));
    if (
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      return null;
    }
    return candidate.toISOString();
  }
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString();
}

const HISTORICAL_OR_CLOSED_STATUSES = new Set([
  'completed',
  'graduated',
  'cancelled',
  'canceled',
  'withdrawn',
  'expired',
  'dropped',
  'inactive',
  'rejected',
  'declined',
  'archived',
  'deleted',
  'historical',
  'ended',
  'finished',
  'superseded',
  'replaced',
]);

const REACTIVATABLE_BILLING_STATUSES = new Set([
  '',
  'active',
  'pending',
  'unpaid',
  'overdue',
  'locked',
  'due',
  'due_soon',
  'grace_period',
  'partial',
  'partially_paid',
  'suspended',
  'approved_awaiting_payment',
  'payment_pending',
]);

function isSchoolOrFreeProgrammeEntry(entry: any): boolean {
  if (!entry || typeof entry !== 'object') return true;
  if (entry.isFree === true || entry.isComplimentary === true || entry.exempt === true || entry.isExempt === true) {
    return true;
  }
  const src = normText(entry.billingSource || entry.billingResponsibility || '').toUpperCase();
  if (src === 'SCHOOL_FUNDED' || src === 'COMPLIMENTARY' || src === 'FREE') return true;
  const st = normLower(entry.status || entry.enrollmentStatus);
  if (HISTORICAL_OR_CLOSED_STATUSES.has(st)) return true;
  return false;
}

export type StudentRenewalAlignmentResult =
  | { skip: true; reason: 'deleted_or_archived' | 'ghost_or_nameless' | 'school_funded' | 'complimentary' }
  | { skip: false; patch: Record<string, any> };

/**
 * Computes a non-destructive renewal alignment patch for an existing student document.
 *
 * Guarantees:
 * - Strictly skips deleted/archived records and nameless ghost stubs (never revives ghosts).
 * - Preserves every learner's configured programme fee (`agreedFee`, `parentAgreedFee`, `approvedFee`,
 *   `programId`, `programName`, `tutorId`) so the upcoming renewal bills at their exact agreed programme rate.
 * - Marks current period PAID (`remainingBalance: 0`) through `targetIso` and sets `nextDueDate: targetIso`.
 */
export function buildStudentRenewalAlignmentPatch(
  raw: Record<string, any> | null | undefined,
  targetIso: string,
  actorUid: string,
  nowIso: string
): StudentRenewalAlignmentResult {
  if (!raw || typeof raw !== 'object') {
    return { skip: true, reason: 'ghost_or_nameless' };
  }
  if (
    isDeletedOrArchivedBillingRecord(raw) ||
    raw.parentUnlinked === true ||
    raw.unlinkedFromParent === true ||
    Boolean(raw.unlinkedAt)
  ) {
    return { skip: true, reason: 'deleted_or_archived' };
  }
  if (isGhostOrNamelessStudentRecord(raw) || !extractBestStudentName(raw)) {
    return { skip: true, reason: 'ghost_or_nameless' };
  }
  if (raw.isFree === true || raw.isComplimentary === true || raw.exempt === true || raw.isExempt === true) {
    return { skip: true, reason: 'complimentary' };
  }

  const hasSchoolLink = Boolean(normText(raw.schoolId));
  const rawEnrolled = Array.isArray(raw.enrolledPrograms) ? raw.enrolledPrograms : [];

  if (hasSchoolLink) {
    // Only touch explicitly parent-funded extra programmes on a school-affiliated student;
    // never overwrite school-funded billing status.
    let touchedExtra = false;
    const updatedEnrolled = rawEnrolled.map((entry: any) => {
      if (!entry || typeof entry !== 'object') return entry;
      const src = normText(entry.billingSource || entry.billingResponsibility || '').toUpperCase();
      if (src !== 'PARENT_FUNDED' || isSchoolOrFreeProgrammeEntry(entry)) return entry;
      touchedExtra = true;
      return {
        ...entry,
        paymentStatus: 'PAID',
        status: 'ACTIVE',
        remainingBalance: 0,
        paidThrough: targetIso,
        nextDueDate: targetIso,
        updatedAt: nowIso,
      };
    });
    if (!touchedExtra) {
      return { skip: true, reason: 'school_funded' };
    }
    return {
      skip: false,
      patch: {
        enrolledPrograms: updatedEnrolled,
        billingCycleAlignedAt: nowIso,
        billingCycleAlignedBy: actorUid,
        updatedAt: nowIso,
      },
    };
  }

  const patch: Record<string, any> = {
    paymentStatus: 'PAID',
    remainingBalance: 0,
    paidThrough: targetIso,
    nextDueDate: targetIso,
    nextBillingDate: targetIso,
    billingCycleAlignedAt: nowIso,
    billingCycleAlignedBy: actorUid,
    updatedAt: nowIso,
  };

  const currentStatus = normLower(raw.status);
  if (REACTIVATABLE_BILLING_STATUSES.has(currentStatus)) {
    patch.status = 'ACTIVE';
  }
  const currentAccountStatus = normLower(raw.accountStatus);
  if (currentAccountStatus && REACTIVATABLE_BILLING_STATUSES.has(currentAccountStatus)) {
    patch.accountStatus = 'ACTIVE';
  }

  if (rawEnrolled.length > 0) {
    patch.enrolledPrograms = rawEnrolled.map((entry: any) => {
      if (!entry || typeof entry !== 'object') return entry;
      if (isSchoolOrFreeProgrammeEntry(entry)) return entry;
      return {
        ...entry,
        paymentStatus: 'PAID',
        status: 'ACTIVE',
        remainingBalance: 0,
        paidThrough: targetIso,
        nextDueDate: targetIso,
        updatedAt: nowIso,
      };
    });
  }

  return { skip: false, patch };
}

export function shouldAlignProgrammeEnrollmentRecord(raw: Record<string, any> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return false;
  if (isDeletedOrArchivedBillingRecord(raw)) return false;
  if (raw.isFree === true || raw.isComplimentary === true || raw.exempt === true || raw.isExempt === true) {
    return false;
  }
  const src = normText(raw.billingSource || raw.billingResponsibility || '').toUpperCase();
  if (src === 'SCHOOL_FUNDED' || src === 'COMPLIMENTARY' || src === 'FREE') return false;
  const st = normLower(raw.status || raw.enrollmentStatus);
  if (HISTORICAL_OR_CLOSED_STATUSES.has(st)) return false;
  return true;
}

export function shouldAlignBillingSubscriptionRecord(raw: Record<string, any> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return false;
  if (isDeletedOrArchivedBillingRecord(raw)) return false;
  const acctType = normText(raw.accountType || '').toUpperCase();
  if (acctType === 'SCHOOL') return false;
  const resp = normText(raw.billingResponsibility || raw.billingSource || '').toUpperCase();
  if (resp === 'SCHOOL_FUNDED' || resp === 'COMPLIMENTARY' || resp === 'FREE') return false;
  if (raw.exemption?.exempt === true || raw.isComplimentary === true || raw.isFree === true) return false;
  const st = normLower(raw.status);
  if (HISTORICAL_OR_CLOSED_STATUSES.has(st)) return false;
  return true;
}


