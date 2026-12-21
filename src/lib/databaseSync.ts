export type MirrorSyncDirection = 'both' | 'legacy-to-default' | 'default-to-legacy';

export interface SyncCollectionGroup {
  id: string;
  label: string;
  description: string;
  collections: string[];
}

export const SYNC_COLLECTION_GROUPS: SyncCollectionGroup[] = [
  {
    id: 'identity',
    label: 'Identity & Accounts',
    description: 'Users, admins, parents, staff, tutors, schools, students, credentials',
    collections: [
      'users',
      'admins',
      'parents',
      'staff',
      'tutors',
      'schools',
      'schoolPasscodes',
      'students',
      'individualStudents',
      'studentAccessIndex',
      'usernames',
      'staffSchoolAccess',
      'invites',
    ],
  },
  {
    id: 'billing',
    label: 'Billing & Payments',
    description: 'Payments, subscriptions, wallets, ledgers, restrictions',
    collections: [
      'payments',
      'invoices',
      'billingSubscriptions',
      'payment_config',
      'staffWallets',
      'walletWithdrawals',
      'programmeTutorEarnings',
      'financialLedgerEntries',
      'financialLedgerRefs',
      'accountRestrictions',
      'restrictionAuditLogs',
      'subscriptionReminders',
    ],
  },
  {
    id: 'academic',
    label: 'Academics & Programmes',
    description: 'Programmes, enrollments, schedules, attendance, reports, assignments',
    collections: [
      'programs',
      'schoolPrograms',
      'programme_enrollments',
      'enrollment_requests',
      'enrollments',
      'classSchedules',
      'attendance',
      'academicPeriods',
      'academicGradingProfiles',
      'academicAssignments',
      'academicPerformanceReports',
      'academicReferenceIndex',
      'academic_assessments',
      'assignments',
      'assignmentSubmissions',
      'courseProgress',
      'studentModules',
      'studentProgressionHistory',
      'priorLearningRecognitions',
      'progress',
      'milestones',
      'programProposals',
      'programHierarchyMigrations',
      'tutorSubjects',
      'tutor_subjects',
      'tutor_applications',
      'tutor_subject_applications',
      'tutorSubjectApplications',
      'student_requests',
    ],
  },
  {
    id: 'exams',
    label: 'Examinations & CBT',
    description: 'Exams, attempts, and question bank',
    collections: ['jdiExams', 'schoolExams', 'exams', 'jdiExamAttempts', 'jdiQuestionBank'],
  },
  {
    id: 'coding_lab',
    label: 'Coding Lab',
    description: 'Challenges, levels, progress, projects, submissions, game runs',
    collections: [
      'codingLabChallenges',
      'codingLabLearningPaths',
      'codingLabLevels',
      'codingLabProgress',
      'codingLabProjects',
      'codingLabSubmissions',
      'codingLabGameRuns',
      'codingLabGameSubmissions',
    ],
  },
  {
    id: 'cms_settings',
    label: 'Settings & Website CMS',
    description: 'Global settings, pages, services, blog, portfolio, promotions',
    collections: [
      'settings',
      'publicSettings',
      'systemSettings',
      'pages',
      'page_sections',
      'services',
      'blog',
      'newsCorner',
      'portfolio',
      'kidsProjects',
      'promotions',
      'ecosystemShowcaseSubmissions',
      'schoolPartnershipApplications',
    ],
  },
  {
    id: 'resources_comms',
    label: 'Resources, Support & Agreements',
    description: 'Resource library, links, agreements, consent, tickets, inquiries',
    collections: [
      'resources',
      'schoolResources',
      'staffGeneralResources',
      'personalResources',
      'links',
      'schoolLinks',
      'personalLinks',
      'documentFolders',
      'agreements',
      'legalConsentRecords',
      'privacyRequests',
      'supportTickets',
      'inquiries',
      'contact_messages',
    ],
  },
  {
    id: 'logs',
    label: 'Notifications & Audit Logs',
    description: 'Notifications and audit history (larger read footprint)',
    collections: [
      'notifications',
      'jdiNotifications',
      'activityLogs',
      'adminAuditLogs',
      'adminSupportAccessLogs',
      'financialResetAuditLogs',
    ],
  },
];

export const ALL_SYNC_COLLECTIONS: string[] = Array.from(
  new Set(SYNC_COLLECTION_GROUPS.flatMap((g) => g.collections))
);

export function getCollectionsForGroups(groupIds?: string[]): string[] {
  if (!groupIds || groupIds.length === 0) return ALL_SYNC_COLLECTIONS;
  const allow = new Set(groupIds);
  return Array.from(
    new Set(
      SYNC_COLLECTION_GROUPS.filter((g) => allow.has(g.id)).flatMap((g) => g.collections)
    )
  );
}

const TIMESTAMP_FIELDS = [
  'updatedAt',
  'paidAt',
  'verifiedAt',
  'submittedAt',
  'releasedAt',
  'gradedAt',
  'completedAt',
  'reviewedAt',
  'startedAt',
  'lastSyncedAt',
  'timestamp',
  'createdAt',
];

function parseSingleTimestamp(val: unknown): number {
  if (val == null) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e12 ? val : val > 1e9 ? val * 1000 : 0;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (typeof obj.toMillis === 'function') {
      try {
        const ms = Number(obj.toMillis());
        return Number.isFinite(ms) ? ms : 0;
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return obj.seconds * 1000 + Math.floor((Number(obj.nanoseconds) || 0) / 1e6);
    }
    if (typeof obj._seconds === 'number' && Number.isFinite(obj._seconds)) {
      return obj._seconds * 1000 + Math.floor((Number(obj._nanoseconds) || 0) / 1e6);
    }
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function extractDocTimestampMillis(data: Record<string, any> | undefined): number {
  if (!data || typeof data !== 'object') return 0;
  for (const key of TIMESTAMP_FIELDS) {
    const ms = parseSingleTimestamp(data[key]);
    if (ms > 0) return ms;
  }
  return 0;
}

function canonicalizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === undefined) return '__undefined__';
  if (value === null) return null;
  if (typeof value === 'number') {
    return Number.isNaN(value) ? '__NaN__' : value;
  }
  if (typeof value !== 'object') return value;

  const obj = value as Record<string, any>;
  if (seen.has(obj)) return '[Circular]';
  seen.add(obj);

  if (obj instanceof Date) {
    return { __ts: obj.getTime() };
  }
  if (typeof obj.toMillis === 'function') {
    try {
      return { __ts: obj.toMillis() };
    } catch {
      // fall through
    }
  }
  if (
    typeof obj.seconds === 'number' &&
    typeof obj.nanoseconds === 'number' &&
    Object.keys(obj).length <= 3
  ) {
    return { __ts: obj.seconds * 1000 + Math.floor(obj.nanoseconds / 1e6) };
  }
  if (
    typeof obj._seconds === 'number' &&
    typeof obj._nanoseconds === 'number' &&
    Object.keys(obj).length <= 3
  ) {
    return { __ts: obj._seconds * 1000 + Math.floor(obj._nanoseconds / 1e6) };
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => canonicalizeValue(item, seen));
  }

  const out: Record<string, unknown> = {};
  const keys = Object.keys(obj).sort();
  for (const k of keys) {
    if (obj[k] !== undefined) {
      out[k] = canonicalizeValue(obj[k], seen);
    }
  }
  return out;
}

export function deepEqualDocs(
  a: Record<string, any> | undefined,
  b: Record<string, any> | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  try {
    return (
      JSON.stringify(canonicalizeValue(a, new WeakSet())) ===
      JSON.stringify(canonicalizeValue(b, new WeakSet()))
    );
  } catch {
    return false;
  }
}

function isEmptyValue(val: unknown): boolean {
  if (val === undefined || val === null || val === '') return true;
  if (Array.isArray(val) && val.length === 0) return true;
  return false;
}

function isPlainObject(val: unknown): val is Record<string, any> {
  if (!val || typeof val !== 'object') return false;
  if (Array.isArray(val) || val instanceof Date) return false;
  if (typeof (val as any).toMillis === 'function') return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

/**
 * Merges two documents when timestamps are missing or identical so no field
 * present on either database is dropped during failover sync.
 */
export function mergeNonDestructive(
  primary: Record<string, any>,
  secondary: Record<string, any>
): Record<string, any> {
  const merged: Record<string, any> = { ...primary };
  for (const [key, secVal] of Object.entries(secondary)) {
    if (secVal === undefined) continue;
    const priVal = merged[key];
    if (priVal === undefined) {
      merged[key] = secVal;
    } else if (isEmptyValue(priVal) && !isEmptyValue(secVal)) {
      merged[key] = secVal;
    } else if (isPlainObject(priVal) && isPlainObject(secVal)) {
      merged[key] = mergeNonDestructive(priVal, secVal);
    }
  }
  return merged;
}

export interface PlannedWrite {
  id: string;
  data: Record<string, any>;
  reason: 'missing' | 'newer' | 'merged';
}

export interface CollectionSyncPlan {
  toDefault: PlannedWrite[];
  toLegacy: PlannedWrite[];
  identicalCount: number;
  mergedCount: number;
}

export function planCollectionSync(
  defaultMap: Map<string, Record<string, any>>,
  legacyMap: Map<string, Record<string, any>>,
  direction: MirrorSyncDirection
): CollectionSyncPlan {
  const allowToDefault = direction === 'both' || direction === 'legacy-to-default';
  const allowToLegacy = direction === 'both' || direction === 'default-to-legacy';

  const toDefault: PlannedWrite[] = [];
  const toLegacy: PlannedWrite[] = [];
  let identicalCount = 0;
  let mergedCount = 0;

  const allIds = new Set<string>([...defaultMap.keys(), ...legacyMap.keys()]);

  for (const docId of allIds) {
    const defData = defaultMap.get(docId);
    const legData = legacyMap.get(docId);

    if (legData && !defData) {
      if (allowToDefault) {
        toDefault.push({ id: docId, data: legData, reason: 'missing' });
      }
      continue;
    }
    if (defData && !legData) {
      if (allowToLegacy) {
        toLegacy.push({ id: docId, data: defData, reason: 'missing' });
      }
      continue;
    }
    if (!defData || !legData) continue;

    if (deepEqualDocs(defData, legData)) {
      identicalCount++;
      continue;
    }

    const defTime = extractDocTimestampMillis(defData);
    const legTime = extractDocTimestampMillis(legData);

    if (legTime > defTime) {
      if (allowToDefault) {
        toDefault.push({ id: docId, data: legData, reason: 'newer' });
      }
    } else if (defTime > legTime) {
      if (allowToLegacy) {
        toLegacy.push({ id: docId, data: defData, reason: 'newer' });
      }
    } else {
      // Equal or missing timestamps: merge non-destructively so neither side loses fields.
      const merged =
        direction === 'legacy-to-default'
          ? mergeNonDestructive(legData, defData)
          : mergeNonDestructive(defData, legData);

      let queued = false;
      if (allowToDefault && !deepEqualDocs(defData, merged)) {
        toDefault.push({ id: docId, data: merged, reason: 'merged' });
        queued = true;
      }
      if (allowToLegacy && !deepEqualDocs(legData, merged)) {
        toLegacy.push({ id: docId, data: merged, reason: 'merged' });
        queued = true;
      }
      if (queued) {
        mergedCount++;
      } else {
        identicalCount++;
      }
    }
  }

  return { toDefault, toLegacy, identicalCount, mergedCount };
}

export interface CollectionSyncResult {
  collection: string;
  defaultCount: number;
  legacyCount: number;
  copiedToDefault: number;
  copiedToLegacy: number;
  mergedCount: number;
  skippedIdentical: number;
  error?: string;
}

export interface MirrorSyncSummary {
  copiedToDefault: number;
  copiedToLegacy: number;
  mergedCount: number;
  skippedIdentical: number;
  checkedDocs: number;
  collectionsChecked: number;
  totalCollections: number;
  collectionResults: CollectionSyncResult[];
  errors: string[];
  quotaHit: boolean;
}

export function isQuotaError(err: unknown): boolean {
  const obj = err as Record<string, any> | null;
  const code = String(obj?.code || '').toLowerCase();
  const msg = String(obj?.message || err || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota') ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource exhausted')
  );
}

export interface ReplicationHealthResponse {
  ok: boolean;
  action: 'status' | 'health';
  activeDatabaseId: string;
  authoritativePrimaryDbId: string;
  secondaryReplicaDbId: string;
  defaultDbAvailable: boolean;
  legacyDbAvailable: boolean;
  health: {
    authoritativePrimaryDbId: string;
    secondaryReplicaDbId: string;
    primary: { available: boolean; error: string | null; errorCategory: string | null };
    secondary: { available: boolean; error: string | null; errorCategory: string | null };
    paused: boolean;
    pausedReason: string | null;
    quotaCooldownUntil: number;
    inQuotaCooldown: boolean;
    lastQuotaError: string | null;
    lastQuotaErrorCategory: string | null;
    lastQuotaErrorAt: string | null;
    lastEnqueuedAt: string | null;
    lastRunAt: string | null;
    lastSuccessfulReplicationAt: string | null;
    lastReconciliationAt: string | null;
    lastReconciliationSummary: Record<string, unknown> | null;
    counts: {
      pending: number;
      processing: number;
      failed: number;
      conflict: number;
      deadLetter: number;
      unresolvedConflicts: number;
    };
    oldestPendingCreatedAt: string | null;
    replicationLagMs: number;
    activeLease: {
      active: boolean;
      ownerId: string | null;
      leaseUntil: number;
    };
    checkedAt: string;
  };
}

export interface ReconciliationCostEstimate {
  collections: Array<{
    collection: string;
    primaryCount: number;
    secondaryCount: number;
    estimatedDocReads: number;
  }>;
  totalEstimatedDocReads: number;
}

export interface ReconciliationPageResponse {
  jobId: string;
  collection: string;
  dryRun: boolean;
  pageSize: number;
  processedOnPage: number;
  identicalCount: number;
  missingOnSecondary: string[];
  driftedDocIds: string[];
  repairedCount: number;
  queuedCount: number;
  nextCursor: string | null;
  completed: boolean;
  haltedByQuota: boolean;
  error: string | null;
}

export interface AccessIndexRebuildPageResponse {
  jobId: string;
  sourceCollection: 'individualStudents' | 'students';
  pageSize: number;
  scannedDocs: number;
  indexedPrimary: number;
  replicatedToSecondary: number;
  queuedForSecondary: number;
  skippedNoCode: number;
  nextCursor: string | null;
  completed: boolean;
  haltedByQuota: boolean;
  error: string | null;
}

export class ClientMirrorSyncBlockedError extends Error {
  readonly code = 'CLIENT_MIRROR_SYNC_DISABLED';
  constructor() {
    super(
      'Unrestricted client-side full-collection mirroring is disabled to protect Firestore quota. ' +
        'Use server-side incremental outbox replication (process_outbox) or single-collection paginated reconciliation (reconcile_page).'
    );
    this.name = 'ClientMirrorSyncBlockedError';
  }
}

/**
 * Legacy client-side full-collection mirror sync has been permanently blocked
 * because scanning full collections across two Firestore databases from the browser
 * exhausts daily quota and bypasses transactional replication tracking.
 */
export async function runClientMirrorSync(_params: {
  defaultDb: any;
  legacyDb: any;
  direction: MirrorSyncDirection;
  collections: string[];
  collectionFn: (db: any, name: string) => any;
  docFn: (db: any, colName: string, id: string) => any;
  getDocsFn: (ref: any) => Promise<any>;
  getDocsFromCacheFn?: (ref: any) => Promise<any>;
  writeBatchFn: (db: any) => { set: (ref: any, data: any, opts?: any) => void; commit: () => Promise<void> };
  onProgress?: (progress: { current: number; total: number; collection: string }) => void;
}): Promise<MirrorSyncSummary> {
  throw new ClientMirrorSyncBlockedError();
}

