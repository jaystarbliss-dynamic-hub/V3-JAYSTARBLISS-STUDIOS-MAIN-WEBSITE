export const ECOSYSTEM_API_VERSION = "v1" as const;
export const ECOSYSTEM_CONTRACT_VERSION = "1.1" as const;
export const ECOSYSTEM_SOURCE_SYSTEM = "jaystarbliss-studios" as const;
export const BUILD_BUDS_APP_ID = "build-buds" as const;

export type EcosystemAppId = typeof BUILD_BUDS_APP_ID;

export type SchoolAffiliationStatus =
  | "APPROVED_ACTIVE"
  | "SUSPENDED"
  | "DE_AFFILIATED";

export interface BuildBudsSchoolDirectoryItem {
  schoolId: string;
  schoolName: string;
  schoolCode: string | null;
  logoUrl: string | null;
  location: {
    address: string | null;
    city: string | null;
    state: string | null;
  };
  affiliationStatus: SchoolAffiliationStatus;
  updatedAt: string;
  sourceSystem: typeof ECOSYSTEM_SOURCE_SYSTEM;
}

export interface BuildBudsSchoolsResponse {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  contractVersion: typeof ECOSYSTEM_CONTRACT_VERSION;
  sourceSystem: typeof ECOSYSTEM_SOURCE_SYSTEM;
  schools: BuildBudsSchoolDirectoryItem[];
  pagination: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
    returnedCount: number;
  };
  syncMeta: {
    updatedSince: string | null;
    includeInactive: boolean;
    generatedAt: string;
  };
}

export type PrivateHubEntitlementStatus =
  | "ACTIVE_ELIGIBLE"
  | "INACTIVE_NOT_ENROLLED"
  | "EXPIRED"
  | "LOCKED_BILLING"
  | "REVOKED"
  | "SUSPENDED"
  | "UNVERIFIED"
  | "NOT_FOUND";

export type PrivateHubReasonCode =
  | "PRIVATE_HUB_ELIGIBLE"
  | "UNAUTHENTICATED_REQUEST"
  | "IDENTIFIER_REQUIRED_NAME_ONLY_DENIED"
  | "STUDENT_NOT_FOUND"
  | "STUDENT_ROLE_INVALID"
  | "ACCOUNT_DISABLED_OR_SUSPENDED"
  | "PORTAL_ACCESS_RESTRICTED"
  | "PRIVATE_HUB_EXPLICITLY_REVOKED"
  | "PRIVATE_HUB_ENTITLEMENT_EXPIRED"
  | "PRIVATE_HUB_NOT_ENTITLED"
  | "MISSING_ENTITLEMENT_RECORD"
  | "ENTITLEMENT_DATA_INCONSISTENT"
  | "ACCOUNT_LOCKED_OR_RESTRICTED"
  | "HISTORICAL_ONLY_NO_ACTIVE_ENTITLEMENT"
  | "NO_ACTIVE_ENROLMENT";

export interface StudentVerificationDecision {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  verified: boolean;
  studentId: string | null;
  pseudonymousId: string | null;
  displayName: string | null;
  schoolId: string | null;
  schoolName: string | null;
  schoolAffiliationActive: boolean;
  privateHubEligible: boolean;
  entitlementStatus: PrivateHubEntitlementStatus;
  reasonCode: PrivateHubReasonCode;
  checkedAt: string;
}

export interface PrivateHubAuthorizationDecision {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  authorized: boolean;
  studentId: string | null;
  pseudonymousId: string | null;
  entitlementStatus: PrivateHubEntitlementStatus;
  reasonCode: PrivateHubReasonCode;
  action: "CREATE_POST" | "PUBLISH_PROJECT" | "UPLOAD_MEDIA" | "GENERAL_PUBLISH";
  checkedAt: string;
}

export interface SsoAuthorizationCodeRecord {
  codeHash: string;
  clientId: EcosystemAppId;
  redirectUri: string;
  state: string;
  nonce: string;
  jaystarblissUid: string;
  canonicalStudentId: string;
  pseudonymousId: string;
  issuedAt: string;
  expiresAt: string;
  consumed: boolean;
  consumedAt: string | null;
  consumedByService: string | null;
}

export interface SsoAuthorizeResponse {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  code: string;
  state: string;
  nonce: string;
  redirectUrl: string;
  expiresInSeconds: number;
  expiresAt: string;
}

export interface SsoExchangeResponse {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  authenticated: boolean;
  student: {
    jaystarblissStudentId: string;
    pseudonymousId: string;
    displayName: string;
    schoolId: string | null;
    schoolName: string | null;
    schoolAffiliationActive: boolean;
    verificationStatus: "VERIFIED";
    privateHubEligible: boolean;
    entitlementStatus: PrivateHubEntitlementStatus;
    reasonCode: PrivateHubReasonCode;
  };
  session: {
    nonce: string;
    state: string;
    issuedAt: string;
    exchangedAt: string;
    sourceSystem: typeof ECOSYSTEM_SOURCE_SYSTEM;
  };
}

export interface EcosystemIdentityLinkRecord {
  jaystarblissStudentId: string;
  jaystarblissUid: string;
  pseudonymousId: string;
  buildBudsUid: string | null;
  displayName: string;
  schoolId: string | null;
  schoolName: string | null;
  verificationStatus: "VERIFIED" | "REVOKED" | "SUSPENDED";
  privateHubEligible: boolean;
  entitlementStatus: PrivateHubEntitlementStatus;
  linkedAt: string;
  lastVerifiedAt: string;
  lastSsoAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
}

export type EcosystemSyncEventType =
  | "school.approved"
  | "school.updated"
  | "school.suspended"
  | "school.deaffiliated"
  | "school.reactivated"
  | "student.entitlement_updated"
  | "student.suspended"
  | "student.revoked"
  | "student.entitlement_restored"
  | "student.session.logout"
  | "showcase.status_updated";

export type EcosystemSyncEntityType = "school" | "student" | "showcase";

export type EcosystemSyncDeliveryStatus =
  | "PENDING"
  | "DELIVERED"
  | "FAILED"
  | "SKIPPED_UNCONFIGURED";

export interface EcosystemSyncEventRecord {
  eventId: string;
  idempotencyKey: string;
  targetApp: EcosystemAppId;
  eventType: EcosystemSyncEventType;
  entityType: EcosystemSyncEntityType;
  entityId: string;
  payload: Record<string, unknown>;
  status: EcosystemSyncDeliveryStatus;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ShowcaseSubmissionStatus =
  | "pending_review"
  | "under_review"
  | "changes_requested"
  | "approved"
  | "published"
  | "rejected";

export interface ShowcaseMediaAsset {
  secureUrl: string;
  publicId: string;
  resourceType: "image" | "video";
  width?: number | null;
  height?: number | null;
  format?: string | null;
  altText?: string | null;
  ownershipVerified: boolean;
  publicUseConsentVerified: boolean;
}

export interface ShowcaseAuditEntry {
  at: string;
  action: string;
  actorId: string;
  actorName: string;
  actorSystem: "build-buds" | "jaystarbliss-studios";
  fromStatus: ShowcaseSubmissionStatus | null;
  toStatus: ShowcaseSubmissionStatus;
  note?: string | null;
}

export interface ShowcaseSubmissionRecord {
  id: string;
  idempotencyKey: string;
  sourceApp: EcosystemAppId;
  sourceProjectId: string;
  sourceProjectUrl: string;
  title: string;
  description: string;
  editorialTitle: string;
  editorialDescription: string;
  editorialCaption: string;
  category: string;
  techStack: string[];
  liveUrl: string | null;
  embedUrl: string | null;
  githubUrl: string | null;
  student: {
    jaystarblissStudentId: string | null;
    pseudonymousId: string | null;
    displayName: string;
    attributionLabel: string;
    schoolId: string | null;
    schoolName: string | null;
    studentType: "SCHOOL_STUDENT" | "PRIVATE_STUDENT";
    publicityPreference: "FULL_NAME" | "FIRST_NAME_INITIAL" | "PSEUDONYM";
  };
  publicityConsent: {
    verified: boolean;
    consentReference: string | null;
    consentCapturedAt: string | null;
    guardianApproved: boolean;
  };
  media: ShowcaseMediaAsset[];
  submittedBy: {
    adminId: string;
    adminName: string;
    adminEmail: string | null;
  };
  submittedAt: string;
  status: ShowcaseSubmissionStatus;
  editorialNotes: string;
  reviewDecisionReason: string | null;
  reviewedBy: {
    adminUid: string;
    adminName: string;
    reviewedAt: string;
  } | null;
  publishedPortfolioId: string | null;
  publishedPortfolioSlug?: string | null;
  publishedUrl?: string | null;
  publishedAt: string | null;
  publishedBy: {
    adminUid: string;
    adminName: string;
  } | null;
  auditHistory: ShowcaseAuditEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ShowcaseSubmissionStatusResponse {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  submissionId: string;
  sourceProjectId: string;
  status: ShowcaseSubmissionStatus;
  reviewerResponse: string | null;
  updatedAt: string;
  publishedUrl?: string | null;
  publishedAt?: string | null;
}

export type CloudinaryUploadScope =
  | "build_buds_student_project"
  | "build_buds_profile_media"
  | "jbs_showcase_media"
  | "jbs_official_site_media";

export interface SignedCloudinaryUploadRequest {
  scope: CloudinaryUploadScope;
  resourceType: "image" | "video";
  mimeType: string;
  fileSizeBytes: number;
  ownerId: string;
  projectId?: string | null;
  originalFilename?: string | null;
}

export interface SignedCloudinaryUploadResponse {
  apiVersion: typeof ECOSYSTEM_API_VERSION;
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  uploadPreset: string;
  publicId: string;
  resourceType: "image" | "video";
  allowedFormats: string[];
  maxFileSizeBytes: number;
  context: string;
  tags: string;
  ownershipTrackingId: string;
}

export interface BuildBudsCommunityStatisticsMetrics {
  registeredBuilders: number;
  verifiedJaystarblissBuilders: number;
  activeBuilders: {
    count: number;
    windowDays: number;
  };
  publishedProjects: {
    total: number;
    publicCount: number;
    privateHubCount: number;
  };
  approvedShowcases: {
    submittedCount: number;
    approvedCount: number;
    publishedCount: number;
  };
  schoolParticipation: {
    syncedApprovedSchoolsCount: number;
    activeParticipatingSchoolsCount: number;
    schoolLinkedBuildersCount: number;
  };
  activeDiscussionsCount?: number | null;
  pendingModerationCount?: number | null;
  generatedAt: string;
}

export interface BuildBudsCommunityStatistics {
  available: boolean;
  status: "LIVE" | "UNCONFIGURED" | "UNAVAILABLE";
  fetchedAt: string;
  sourceUrl: string | null;
  errorMessage: string | null;
  metrics: BuildBudsCommunityStatisticsMetrics | null;
}
