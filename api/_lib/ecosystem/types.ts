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
  | "IDENTITY_LINK_REQUIRED"
  | "IDENTITY_LINK_REVOKED"
  | "IDENTITY_LINK_UID_MISMATCH"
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

export type IdentityLinkStatus =
  | "PENDING_JAYSTARBLISS_APPROVAL"
  | "ADDITIONAL_VERIFICATION_REQUESTED"
  | "APPROVED_SYNC_PENDING"
  | "ACTIVE"
  | "REJECTED"
  | "SYNC_FAILED"
  | "REVOKED";

export type IdentityLinkSyncStatus =
  | "NOT_SYNCED"
  | "PENDING_ACK"
  | "SYNCHRONIZED"
  | "FAILED";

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
  jaystarblissStudentId: string | null;
  studentId: string | null;
  pseudonymousId: string | null;
  identityStatus: IdentityLinkStatus | "NOT_LINKED" | "UNVERIFIED";
  privateHubAccess: boolean;
  explicitPrivateHubGrant: boolean;
  schoolAffiliationOnly: boolean;
  entitlementStatus: PrivateHubEntitlementStatus;
  entitlementLastUpdatedAt: string | null;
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
  buildBudsUid: string;
  pseudonymousId: string;
  issuedAt: string;
  expiresAt: string;
  consumed: boolean;
  consumedAt: string | null;
  consumedByService: string | null;
}

export interface PortalHandoffTokenRecord {
  tokenHash: string;
  jaystarblissStudentId: string;
  jaystarblissUid: string;
  buildBudsUid: string;
  destinationPath: string;
  issuedAt: string;
  expiresAt: string;
  consumed: boolean;
  consumedAt: string | null;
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
    buildBudsUid: string;
    pseudonymousId: string;
    displayName: string;
    schoolId: string | null;
    schoolName: string | null;
    schoolAffiliationActive: boolean;
    verificationStatus: "VERIFIED";
    identityStatus: IdentityLinkStatus;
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
  linkStatus?: IdentityLinkStatus;
  approvalRequestId?: string | null;
  approvedBySuperAdminUid?: string | null;
  approvedBySuperAdminName?: string | null;
  approvedAt?: string | null;
  syncStatus?: IdentityLinkSyncStatus;
  buildBudsAcknowledgedAt?: string | null;
  revokedByUid?: string | null;
  revokedReason?: string | null;
  privateHubEligible: boolean;
  entitlementStatus: PrivateHubEntitlementStatus;
  linkedAt: string;
  lastVerifiedAt: string;
  lastSsoAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
}

export interface BuildBudsIdentityLinkRequestRecord {
  requestId: string;
  requestType?: "link" | "unlink";
  buildBudsUid: string;
  buildBudsDisplayName: string;
  buildBudsEmail: string | null;
  jaystarblissStudentId: string;
  jaystarblissUid: string | null;
  studentDisplayName: string;
  schoolId: string | null;
  schoolName: string | null;
  studentVerificationStatus: "VERIFIED" | "UNVERIFIED" | "SUSPENDED";
  verificationEvidence: {
    matchMethod: string;
    summary: string;
    submittedIndicators: string[];
  };
  requestedByBuildBudsAdmin: {
    adminId: string;
    adminName: string;
    adminEmail?: string | null;
  };
  requestedAt: string;
  reviewedBy: {
    adminUid: string;
    adminName: string;
    adminEmail?: string | null;
  } | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  status: IdentityLinkStatus;
  syncStatus: IdentityLinkSyncStatus;
  syncEventId?: string | null;
  lastSyncError?: string | null;
  buildBudsAcknowledgedAt: string | null;
  decisionHistory: Array<{
    at: string;
    actorUid: string;
    actorName: string;
    actorSystem: "build-buds" | "jaystarbliss-studios";
    action: string;
    fromStatus: IdentityLinkStatus | null;
    toStatus: IdentityLinkStatus;
    note?: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface EcosystemIdentityAuditLogRecord {
  auditId: string;
  action:
    | "STUDENT_SEARCH_PERFORMED"
    | "IDENTITY_LINK_REQUEST_SUBMITTED"
    | "IDENTITY_LINK_APPROVED"
    | "IDENTITY_LINK_REJECTED"
    | "IDENTITY_LINK_VERIFICATION_REQUESTED"
    | "IDENTITY_LINK_CREATED"
    | "IDENTITY_LINK_SYNC_ATTEMPTED"
    | "IDENTITY_LINK_SYNC_ACKNOWLEDGED"
    | "IDENTITY_LINK_SYNC_FAILED"
    | "IDENTITY_LINK_SYNC_RETRIED"
    | "IDENTITY_LINK_REPLACEMENT_REQUESTED"
    | "IDENTITY_LINK_UNLINK_REQUEST_SUBMITTED"
    | "IDENTITY_LINK_UNLINKED"
    | "IDENTITY_LINK_REVOKED";
  actorUid: string;
  actorName: string;
  actorRole: string;
  actorSystem: "build-buds" | "jaystarbliss-studios";
  requestId: string | null;
  jaystarblissStudentId: string | null;
  jaystarblissUid: string | null;
  buildBudsUid: string | null;
  previousStatus: string | null;
  resultingStatus: string | null;
  reason: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface BuildBudsStudentSearchCandidate {
  jaystarblissStudentId: string;
  displayName: string;
  schoolId: string | null;
  schoolName: string | null;
  verificationStatus: "VERIFIED" | "UNVERIFIED";
  maskedEmail: string | null;
  alreadyLinked: boolean;
  existingLinkStatus: IdentityLinkStatus | "NOT_LINKED";
  accountRestrictionState: "ACTIVE" | "RESTRICTED" | "SUSPENDED";
  sourceCollection: "students" | "individualStudents";
}

export interface BuildBudsShareDestination {
  id: string;
  type: "community_feed" | "channel" | "group";
  label: string;
  visibility: "public" | "restricted" | "private";
  requiresPrivateHub: boolean;
}

export type EcosystemSyncEventType =
  | "school.approved"
  | "school.updated"
  | "school.suspended"
  | "school.deaffiliated"
  | "school.reactivated"
  | "identity_link.approved"
  | "identity_link.revoked"
  | "identity_link.rejected"
  | "identity_link.verification_requested"
  // Legacy aliases remain available for already queued events.
  | "student.identity_link_approved"
  | "student.identity_link_revoked"
  | "student.entitlement_updated"
  | "student.suspended"
  | "student.revoked"
  | "student.entitlement_restored"
  | "student.session.logout"
  | "showcase.status_updated";

export type EcosystemSyncEntityType = "school" | "student" | "showcase" | "identity_link";

export type EcosystemSyncDeliveryStatus =
  | "PENDING"
  | "DELIVERED"
  | "FAILED"
  | "SKIPPED_UNCONFIGURED";

export interface EcosystemSyncEventRecord {
  eventId: string;
  deliveryId?: string;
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
  nextRetryAt?: string | null;
  deliveredAt: string | null;
  acknowledgedAt?: string | null;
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
