import { auth } from '../lib/firebase';
import type {
  BuildBudsCommunityStatistics,
  EcosystemIdentityLinkRecord,
  EcosystemSyncEventRecord,
  ShowcaseSubmissionRecord,
  ShowcaseSubmissionStatus,
  SsoAuthorizeResponse,
} from '../../api/_lib/ecosystem/types';

export interface EcosystemOverviewResponse {
  apiVersion: string;
  contractVersion?: string;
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
  communityStatistics: BuildBudsCommunityStatistics;
  cloudinaryConfigSummary: {
    cloudName: string | null;
    buildBudsFolder: string;
    jaystarblissFolder: string;
    presets: Record<string, string>;
    signingReady: boolean;
  };
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  return user.getIdToken();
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

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error || `Ecosystem administration request failed (HTTP ${res.status}).`
    );
  }
  return data as T;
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
 * Initiates a secure single-use SSO handoff from Jaystarbliss Studios to Build Buds.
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

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error || 'Unable to start Build Buds single sign-on right now.'
    );
  }
  return data as SsoAuthorizeResponse;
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
