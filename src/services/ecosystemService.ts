import { auth } from '../lib/firebase';
import type {
  BuildBudsCommunityStatistics,
  BuildBudsIdentityLinkRequestRecord,
  BuildBudsShareDestination,
  EcosystemIdentityAuditLogRecord,
  EcosystemIdentityLinkRecord,
  EcosystemSyncEventRecord,
  IdentityLinkStatus,
  ShowcaseSubmissionRecord,
  ShowcaseSubmissionStatus,
  SsoAuthorizeResponse,
} from '../../api/_lib/ecosystem/types';
import type { ProjectShareRecord } from '../../api/_lib/ecosystem/project-sharing';

export interface EcosystemOverviewResponse {
  apiVersion: string;
  contractVersion?: string;
  actor?: {
    uid: string;
    email: string;
    role: string;
    isStrictSuperAdmin: boolean;
  };
  integration: {
    appId: string;
    appName: string;
    subdomain: string;
    status: 'CONNECTED' | 'DEGRADED' | 'PARTIALLY_CONFIGURED' | 'NOT_CONFIGURED';
    liveCommunicationVerified: boolean;
    ssoReady: boolean;
    serviceAuthReady: boolean;
    serviceKeyId: string | null;
    webhookReady: boolean;
    webhookKeyId: string | null;
    cloudinarySigningReady: boolean;
    credentialsConfigured: boolean;
    webhookConfigured: boolean;
    cloudinarySigningConfigured: boolean;
    lastSyncAttemptAt: string | null;
    lastSuccessfulSyncAt: string | null;
    lastSuccessfulSchoolSyncAt: string | null;
    lastSuccessfulSsoAt?: string | null;
    lastEntitlementCheckAt?: string | null;
    lastSyncError: string | null;
  };
  metrics: {
    linkedStudentsCount: number;
    activePrivateHubLinkedCount: number;
    approvedAffiliatedSchoolsCount: number;
    suspendedSchoolsCount: number;
    totalShowcaseSubmissionsCount: number;
    pendingShowcaseReviewCount: number;
    approvedAwaitingPublishCount: number;
    publishedBuildBudsProjectsCount: number;
    failedSyncEventsCount: number;
    pendingIdentityLinkRequestsCount?: number;
    syncPendingIdentityLinksCount?: number;
    syncFailedIdentityLinksCount?: number;
    identityLinkCounts?: Record<IdentityLinkStatus, number>;
    submissionCounts: Record<ShowcaseSubmissionStatus, number>;
    showcasePublicationSummary: {
      totalSubmitted: number;
      pendingReview: number;
      underReview: number;
      changesRequested: number;
      approvedAwaitingPublish: number;
      published: number;
      rejected: number;
    };
  };
  recentErrors: EcosystemSyncEventRecord[];
  recentSyncEvents: EcosystemSyncEventRecord[];
  recentIdentityAuditLogs?: EcosystemIdentityAuditLogRecord[];
  communityStatistics: BuildBudsCommunityStatistics;
  cloudinaryConfigSummary: {
    cloudName: string | null;
    buildBudsFolder: string;
    jaystarblissFolder: string;
    presets: Record<string, string>;
    signingReady: boolean;
  };
}

export interface StudentBuildBudsLinkStatusResponse {
  apiVersion: string;
  verifiedStudent: boolean;
  jaystarblissStudentId?: string | null;
  linked: boolean;
  identityStatus: IdentityLinkStatus | 'NOT_LINKED';
  syncStatus?: string | null;
  buildBudsLinked?: boolean;
  privateHubEligible: boolean;
  entitlementStatus: string;
  reasonCode?: string | null;
  reviewNote?: string | null;
  lastSsoAt?: string | null;
  buildBudsBaseUrl: string;
}

export interface PortalHandoffCompleteResult {
  apiVersion: string;
  customToken: string;
  destinationPath: string;
  jaystarblissStudentId: string;
  displayName: string;
}

export interface StudentProjectShareResult {
  apiVersion: string;
  deduplicated: boolean;
  share: ProjectShareRecord;
}

export class EcosystemApiError extends Error {
  code?: string;
  status?: number;

  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = 'EcosystemApiError';
    this.code = code;
    this.status = status;
  }
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new EcosystemApiError(
      'You must be signed in to perform this action.',
      'AUTH_REQUIRED',
      401
    );
  }
  return user.getIdToken();
}

async function parseEcosystemJson<T = Record<string, unknown>>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  if (!text) {
    if (!res.ok) {
      throw new EcosystemApiError(`${fallbackError} (HTTP ${res.status}).`, undefined, res.status);
    }
    return {} as T;
  }
  if (contentType.includes('text/html') || text.trimStart().startsWith('<!')) {
    throw new EcosystemApiError(
      'Ecosystem backend service is unavailable on this host.',
      'BACKEND_UNAVAILABLE',
      res.status || 503
    );
  }
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new EcosystemApiError(
      `${fallbackError} (invalid server response).`,
      'INVALID_JSON',
      res.status
    );
  }
  if (!res.ok) {
    throw new EcosystemApiError(
      parsed?.error || `${fallbackError} (HTTP ${res.status}).`,
      parsed?.errorCode || parsed?.code,
      res.status
    );
  }
  return (parsed ?? {}) as T;
}

async function callEcosystemAdmin<T>(payload: Record<string, unknown>): Promise<T> {
  const token = await getBearerToken();
  const res = await fetch('/.netlify/functions/ecosystem-admin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  return parseEcosystemJson<T>(res, 'Ecosystem administration request failed');
}

export async function fetchEcosystemOverview(): Promise<EcosystemOverviewResponse> {
  return callEcosystemAdmin<EcosystemOverviewResponse>({ action: 'get_overview' });
}

export async function fetchShowcaseSubmissions(
  status: ShowcaseSubmissionStatus | 'all' = 'all'
): Promise<ShowcaseSubmissionRecord[]> {
  const res = await callEcosystemAdmin<{ submissions: ShowcaseSubmissionRecord[] }>({
    action: 'list_showcase_submissions',
    status,
  });
  return res.submissions || [];
}

export async function reviewShowcaseSubmissionAction(params: {
  submissionId: string;
  nextStatus?: Exclude<ShowcaseSubmissionStatus, 'published'>;
  editorialTitle?: string;
  editorialDescription?: string;
  editorialCaption?: string;
  editorialNotes?: string;
  attributionLabel?: string;
  decisionReason?: string;
}): Promise<ShowcaseSubmissionRecord> {
  const res = await callEcosystemAdmin<{ submission: ShowcaseSubmissionRecord }>({
    action: 'review_showcase_submission',
    ...params,
  });
  return res.submission;
}

export async function publishShowcaseSubmissionAction(params: {
  submissionId: string;
  isFeatured?: boolean;
}): Promise<{ portfolioId: string; publishedUrl?: string | null; submission: ShowcaseSubmissionRecord }> {
  return callEcosystemAdmin<{
    portfolioId: string;
    publishedUrl?: string | null;
    submission: ShowcaseSubmissionRecord;
  }>({
    action: 'publish_showcase_submission',
    ...params,
  });
}

export async function retryEcosystemSyncEvents(): Promise<{
  attempted: number;
  delivered: number;
  failed: number;
}> {
  return callEcosystemAdmin({ action: 'retry_sync_events' });
}

export async function triggerApprovedSchoolsSync(
  schoolId?: string
): Promise<{ synced: number }> {
  return callEcosystemAdmin({ action: 'trigger_school_sync', schoolId });
}

export async function fetchLinkedEcosystemStudents(): Promise<EcosystemIdentityLinkRecord[]> {
  const res = await callEcosystemAdmin<{ links: EcosystemIdentityLinkRecord[] }>({
    action: 'list_linked_students',
  });
  return res.links || [];
}

export async function fetchIdentityLinkRequests(
  status: IdentityLinkStatus | 'all' = 'all'
): Promise<BuildBudsIdentityLinkRequestRecord[]> {
  const res = await callEcosystemAdmin<{ requests: BuildBudsIdentityLinkRequestRecord[] }>({
    action: 'list_identity_link_requests',
    status,
  });
  return res.requests || [];
}

export async function reviewIdentityLinkRequestAction(params: {
  requestId: string;
  decision: 'approve' | 'reject' | 'request_more_verification';
  reviewNote?: string;
}): Promise<{
  request: BuildBudsIdentityLinkRequestRecord;
  link?: EcosystemIdentityLinkRecord | null;
  syncDispatched: boolean;
  syncStatus?: string;
}> {
  return callEcosystemAdmin({
    action: 'review_identity_link_request',
    requestId: params.requestId,
    decision: params.decision,
    reviewNote: params.reviewNote,
  });
}

export async function unlinkIdentityLinkAction(params: {
  studentId?: string;
  requestId?: string;
  reason: string;
}): Promise<{
  revoked: boolean;
  link?: EcosystemIdentityLinkRecord | null;
  request?: BuildBudsIdentityLinkRequestRecord | null;
  syncStatus?: string;
}> {
  return callEcosystemAdmin({
    action: 'unlink_identity_link',
    jaystarblissStudentId: params.studentId,
    requestId: params.requestId,
    reason: params.reason,
  });
}

export async function retryIdentityLinkSyncAction(
  requestId: string
): Promise<{
  request: BuildBudsIdentityLinkRequestRecord;
  link?: EcosystemIdentityLinkRecord | null;
  syncStatus: string;
  eventId?: string;
}> {
  return callEcosystemAdmin({
    action: 'retry_identity_link_sync',
    requestId,
  });
}

export async function fetchIdentityAuditLogs(
  limitCount = 40
): Promise<EcosystemIdentityAuditLogRecord[]> {
  const res = await callEcosystemAdmin<{ auditLogs: EcosystemIdentityAuditLogRecord[] }>({
    action: 'list_identity_audit_logs',
    limit: limitCount,
  });
  return res.auditLogs || [];
}

export async function updateStudentPrivateHubAccess(params: {
  studentId: string;
  allow: boolean;
  reason?: string;
  expiresAt?: string | null;
  overrideHistorical?: boolean;
}): Promise<{ updated: boolean; privateHubAccess: boolean; privateHubStatus: string }> {
  return callEcosystemAdmin({
    action: 'update_student_private_hub_access',
    ...params,
  });
}

/**
 * Retrieves the currently signed-in student's authoritative Build Buds identity-link status
 * and separate Private Hub entitlement state.
 */
export async function fetchStudentBuildBudsLinkStatus(): Promise<StudentBuildBudsLinkStatusResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/v1/integrations/build-buds/student/link-status', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseEcosystemJson<StudentBuildBudsLinkStatusResponse>(
    res,
    'Unable to check Build Buds account link status'
  );
}

/**
 * Fetches Build Buds posting destinations permitted for the currently signed-in student.
 */
export async function fetchBuildBudsShareDestinations(): Promise<{
  destinations: BuildBudsShareDestination[];
  privateHubEligible: boolean;
  degraded?: boolean;
}> {
  const token = await getBearerToken();
  const res = await fetch('/api/v1/integrations/build-buds/student/share-destinations', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = await parseEcosystemJson<Record<string, unknown>>(
    res,
    'Unable to load Build Buds sharing destinations'
  );
  return {
    destinations: Array.isArray(data.destinations) ? (data.destinations as BuildBudsShareDestination[]) : [],
    privateHubEligible: Boolean(data.privateHubEligible),
    degraded: Boolean(data.degraded),
  };
}

/**
 * Shares a student project or link from Jaystarbliss Studios to Build Buds via the
 * server-side HMAC-signed integration channel.
 */
export async function shareProjectToBuildBuds(params: {
  idempotencyKey: string;
  destinationType: BuildBudsShareDestination['type'];
  destinationId: string;
  destinationVisibility?: BuildBudsShareDestination['visibility'];
  requiresPrivateHub?: boolean;
  title: string;
  projectUrl: string;
  description?: string;
  coverImageUrl?: string | null;
  tags?: string[];
  sourceProjectId?: string | null;
}): Promise<StudentProjectShareResult> {
  const token = await getBearerToken();
  const res = await fetch('/api/v1/integrations/build-buds/student/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Idempotency-Key': params.idempotencyKey,
    },
    body: JSON.stringify(params),
  });
  return parseEcosystemJson<StudentProjectShareResult>(
    res,
    'Unable to share your project to Build Buds right now'
  );
}

/**
 * Initiates a secure single-use SSO handoff from Jaystarbliss Studios to Build Buds.
 * Requires an active Super Admin-approved identity link.
 * Preserves cryptographic `state` and `nonce` untouched and NEVER places tokens or secrets in URLs.
 */
export async function launchBuildBudsStudentSso(options?: {
  redirectUri?: string;
  state?: string;
  nonce?: string;
}): Promise<SsoAuthorizeResponse> {
  const token = await getBearerToken();
  const baseUrl = (
    import.meta.env.VITE_BUILD_BUDS_BASE_URL ||
    'https://buildbuds.jaystarblissstudios.com'
  ).replace(/\/+$/, '');

  const redirectUri = options?.redirectUri || `${baseUrl}/auth/jaystarbliss/callback`;
  const payload: Record<string, string> = { redirectUri };
  if (options?.state) payload.state = options.state;
  if (options?.nonce) payload.nonce = options.nonce;

  const res = await fetch('/api/v1/integrations/build-buds/sso/authorize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  return parseEcosystemJson<SsoAuthorizeResponse>(
    res,
    'Unable to start Build Buds single sign-on right now'
  );
}

/**
 * Exchanges a single-use Build Buds -> Jaystarbliss reciprocal handoff token for a
 * Firebase Custom Token so the linked student lands authenticated in Jaystarbliss Portal.
 */
export async function completeBuildBudsPortalHandoff(
  token: string
): Promise<PortalHandoffCompleteResult> {
  const res = await fetch('/api/v1/integrations/build-buds/sso/portal-handoff/complete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ token }),
  });

  return parseEcosystemJson<PortalHandoffCompleteResult>(
    res,
    'This Build Buds sign-in handoff link is invalid or has expired'
  );
}

export async function notifyBuildBudsStudentLogout(): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const token = await user.getIdToken();
    await fetch('/api/v1/integrations/build-buds/sso/logout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    });
  } catch {
    // Best-effort non-blocking sign-out notification
  }
}
