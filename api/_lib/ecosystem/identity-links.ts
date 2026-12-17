import crypto from "node:crypto";
import {
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type BuildBudsIdentityLinkRequestRecord,
  type BuildBudsStudentSearchCandidate,
  type EcosystemIdentityAuditLogRecord,
  type EcosystemIdentityLinkRecord,
  type IdentityLinkStatus,
  type IdentityLinkSyncStatus,
} from "./types.ts";
import {
  computePseudonymousStudentId,
  logEcosystemEvent,
  sanitizePlainText,
  sha256Hex,
} from "./security.ts";
import {
  evaluateStudentRecordPrivateHub,
  type AuthoritativeStudentRecord,
  type StudentAuthorityLookupAdapter,
} from "./private-hub.ts";
import {
  dispatchSyncEventRecord,
  enqueueAndDispatchSyncEvent,
  type SyncEventStore,
  type WebhookFetchFn,
} from "./schools-sync.ts";

export interface SuperAdminActor {
  adminUid: string;
  adminName: string;
  adminEmail?: string | null;
  role: string;
  isSuperAdmin: boolean;
}

export interface AtomicApproveIdentityLinkResult {
  status:
    | "APPROVED"
    | "ALREADY_APPROVED_IDEMPOTENT"
    | "STUDENT_ALREADY_LINKED_CONFLICT"
    | "BUILD_BUDS_UID_ALREADY_LINKED_CONFLICT"
    | "REQUEST_NOT_FOUND"
    | "INVALID_REQUEST_STATE";
  request?: BuildBudsIdentityLinkRequestRecord;
  link?: EcosystemIdentityLinkRecord;
  conflictMessage?: string;
}

export interface AtomicRevokeIdentityLinkResult {
  status: "REVOKED" | "ALREADY_REVOKED" | "NOT_FOUND";
  link?: EcosystemIdentityLinkRecord;
  request?: BuildBudsIdentityLinkRequestRecord | null;
}

export interface IdentityLinkStore {
  getRequestById(requestId: string): Promise<BuildBudsIdentityLinkRequestRecord | null>;
  listRequests(status?: IdentityLinkStatus | "all", limit?: number): Promise<BuildBudsIdentityLinkRequestRecord[]>;
  findPendingOrActiveRequestsForStudent(
    jaystarblissStudentId: string
  ): Promise<BuildBudsIdentityLinkRequestRecord[]>;
  findPendingOrActiveRequestsForBuildBudsUid(
    buildBudsUid: string
  ): Promise<BuildBudsIdentityLinkRequestRecord[]>;
  saveRequest(record: BuildBudsIdentityLinkRequestRecord): Promise<void>;

  getLinkByStudentId(jaystarblissStudentId: string): Promise<EcosystemIdentityLinkRecord | null>;
  getLinkByBuildBudsUid(buildBudsUid: string): Promise<EcosystemIdentityLinkRecord | null>;
  listLinks(limit?: number): Promise<EcosystemIdentityLinkRecord[]>;

  approveLinkAtomically(params: {
    requestId: string;
    actor: SuperAdminActor;
    linkRecord: EcosystemIdentityLinkRecord;
    reviewNote: string | null;
    nowIso: string;
  }): Promise<AtomicApproveIdentityLinkResult>;

  updateLinkAndRequestSyncState(params: {
    requestId: string | null;
    jaystarblissStudentId: string;
    nextStatus: IdentityLinkStatus;
    syncStatus: IdentityLinkSyncStatus;
    syncEventId?: string | null;
    lastSyncError?: string | null;
    buildBudsAcknowledgedAt?: string | null;
    nowIso: string;
  }): Promise<{
    request: BuildBudsIdentityLinkRequestRecord | null;
    link: EcosystemIdentityLinkRecord | null;
  }>;

  revokeLinkAtomically(params: {
    jaystarblissStudentId: string;
    requestId?: string | null;
    actor: SuperAdminActor;
    reason: string;
    nowIso: string;
  }): Promise<AtomicRevokeIdentityLinkResult>;

  appendAuditLog(entry: EcosystemIdentityAuditLogRecord): Promise<void>;
  listAuditLogs(limit?: number): Promise<EcosystemIdentityAuditLogRecord[]>;

  notifySuperAdmins?(params: {
    title: string;
    message: string;
    type: string;
    link?: string;
    metadata?: Record<string, string | number | boolean | null>;
  }): Promise<void>;
}

const ACTIVE_LINK_STATUSES = new Set<IdentityLinkStatus>([
  "APPROVED_SYNC_PENDING",
  "ACTIVE",
  "SYNC_FAILED",
]);

const PENDING_REQUEST_STATUSES = new Set<IdentityLinkStatus>([
  "PENDING_JAYSTARBLISS_APPROVAL",
  "ADDITIONAL_VERIFICATION_REQUESTED",
]);

export function isLinkUsableForStudent(link: EcosystemIdentityLinkRecord | null): boolean {
  if (!link) return false;
  if (!link.buildBudsUid) return false;
  if (link.revokedAt) return false;
  if (link.verificationStatus !== "VERIFIED") return false;
  const status = link.linkStatus || "ACTIVE";
  return status === "ACTIVE" || status === "APPROVED_SYNC_PENDING";
}

export function maskEmailAddress(email: string | null | undefined): string | null {
  const clean = sanitizePlainText(email || "", 200).toLowerCase();
  if (!clean || !clean.includes("@")) return null;
  const [local, domain] = clean.split("@");
  if (!local || !domain) return null;
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  const domainParts = domain.split(".");
  const domainRoot = domainParts[0] || "";
  const domainSuffix = domainParts.length > 1 ? `.${domainParts.slice(1).join(".")}` : "";
  const maskedDomain =
    domainRoot.length <= 2 ? `${domainRoot[0] || "*"}*` : `${domainRoot.slice(0, 2)}***`;
  return `${visible}***@${maskedDomain}${domainSuffix}`;
}

export class InMemoryIdentityLinkStore implements IdentityLinkStore {
  public requests = new Map<string, BuildBudsIdentityLinkRequestRecord>();
  public links = new Map<string, EcosystemIdentityLinkRecord>();
  public reverseIndex = new Map<string, { jaystarblissStudentId: string; buildBudsUid: string; active: boolean }>();
  public auditLogs: EcosystemIdentityAuditLogRecord[] = [];
  public superAdminNotifications: Array<{
    title: string;
    message: string;
    type: string;
    link?: string;
    metadata?: Record<string, string | number | boolean | null>;
  }> = [];

  async getRequestById(requestId: string): Promise<BuildBudsIdentityLinkRequestRecord | null> {
    const rec = this.requests.get(requestId);
    return rec ? { ...rec, decisionHistory: [...rec.decisionHistory] } : null;
  }

  async listRequests(
    status: IdentityLinkStatus | "all" = "all",
    limit = 100
  ): Promise<BuildBudsIdentityLinkRequestRecord[]> {
    return Array.from(this.requests.values())
      .filter((r) => (status === "all" ? true : r.status === status))
      .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
      .slice(0, limit)
      .map((r) => ({ ...r, decisionHistory: [...r.decisionHistory] }));
  }

  async findPendingOrActiveRequestsForStudent(
    jaystarblissStudentId: string
  ): Promise<BuildBudsIdentityLinkRequestRecord[]> {
    return Array.from(this.requests.values()).filter(
      (r) =>
        r.jaystarblissStudentId === jaystarblissStudentId &&
        (PENDING_REQUEST_STATUSES.has(r.status) || ACTIVE_LINK_STATUSES.has(r.status))
    );
  }

  async findPendingOrActiveRequestsForBuildBudsUid(
    buildBudsUid: string
  ): Promise<BuildBudsIdentityLinkRequestRecord[]> {
    return Array.from(this.requests.values()).filter(
      (r) =>
        r.buildBudsUid === buildBudsUid &&
        (PENDING_REQUEST_STATUSES.has(r.status) || ACTIVE_LINK_STATUSES.has(r.status))
    );
  }

  async saveRequest(record: BuildBudsIdentityLinkRequestRecord): Promise<void> {
    this.requests.set(record.requestId, {
      ...record,
      decisionHistory: [...record.decisionHistory],
    });
  }

  async getLinkByStudentId(jaystarblissStudentId: string): Promise<EcosystemIdentityLinkRecord | null> {
    const link = this.links.get(jaystarblissStudentId);
    return link ? { ...link } : null;
  }

  async getLinkByBuildBudsUid(buildBudsUid: string): Promise<EcosystemIdentityLinkRecord | null> {
    const hash = sha256Hex(buildBudsUid);
    const reverse = this.reverseIndex.get(hash);
    if (reverse && reverse.active) {
      const link = this.links.get(reverse.jaystarblissStudentId);
      if (link) return { ...link };
    }
    // Fallback scan for legacy seeded records in tests
    for (const link of this.links.values()) {
      if (link.buildBudsUid === buildBudsUid) return { ...link };
    }
    return null;
  }

  async listLinks(limit = 100): Promise<EcosystemIdentityLinkRecord[]> {
    return Array.from(this.links.values())
      .sort((a, b) => Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0"))
      .slice(0, limit)
      .map((l) => ({ ...l }));
  }

  async approveLinkAtomically(params: {
    requestId: string;
    actor: SuperAdminActor;
    linkRecord: EcosystemIdentityLinkRecord;
    reviewNote: string | null;
    nowIso: string;
  }): Promise<AtomicApproveIdentityLinkResult> {
    const req = this.requests.get(params.requestId);
    if (!req) return { status: "REQUEST_NOT_FOUND" };

    // Idempotent duplicate approval on same request
    if (ACTIVE_LINK_STATUSES.has(req.status)) {
      const existing = this.links.get(req.jaystarblissStudentId);
      if (existing && existing.buildBudsUid === req.buildBudsUid && existing.approvalRequestId === req.requestId) {
        return {
          status: "ALREADY_APPROVED_IDEMPOTENT",
          request: { ...req, decisionHistory: [...req.decisionHistory] },
          link: { ...existing },
        };
      }
    }

    if (!PENDING_REQUEST_STATUSES.has(req.status)) {
      return {
        status: "INVALID_REQUEST_STATE",
        request: { ...req, decisionHistory: [...req.decisionHistory] },
        conflictMessage: `Request cannot be approved from state '${req.status}'.`,
      };
    }

    const existingStudentLink = this.links.get(req.jaystarblissStudentId);
    if (
      existingStudentLink &&
      existingStudentLink.verificationStatus === "VERIFIED" &&
      !existingStudentLink.revokedAt &&
      existingStudentLink.buildBudsUid &&
      existingStudentLink.buildBudsUid !== req.buildBudsUid
    ) {
      return {
        status: "STUDENT_ALREADY_LINKED_CONFLICT",
        conflictMessage: `Jaystarbliss student '${req.jaystarblissStudentId}' is already linked to another Build Buds account.`,
      };
    }

    const reverseHash = sha256Hex(req.buildBudsUid);
    const existingReverse = this.reverseIndex.get(reverseHash);
    if (
      existingReverse &&
      existingReverse.active &&
      existingReverse.jaystarblissStudentId !== req.jaystarblissStudentId
    ) {
      return {
        status: "BUILD_BUDS_UID_ALREADY_LINKED_CONFLICT",
        conflictMessage: `Build Buds account '${req.buildBudsUid}' is already linked to another Jaystarbliss student.`,
      };
    }

    const nextLink: EcosystemIdentityLinkRecord = {
      ...params.linkRecord,
      jaystarblissStudentId: req.jaystarblissStudentId,
      buildBudsUid: req.buildBudsUid,
      verificationStatus: "VERIFIED",
      linkStatus: "APPROVED_SYNC_PENDING",
      approvalRequestId: req.requestId,
      approvedBySuperAdminUid: params.actor.adminUid,
      approvedBySuperAdminName: params.actor.adminName,
      approvedAt: params.nowIso,
      syncStatus: "PENDING_ACK",
      buildBudsAcknowledgedAt: null,
      revokedAt: null,
      revokedByUid: null,
      revokedReason: null,
      updatedAt: params.nowIso,
    };

    const nextRequest: BuildBudsIdentityLinkRequestRecord = {
      ...req,
      status: "APPROVED_SYNC_PENDING",
      syncStatus: "PENDING_ACK",
      reviewedBy: {
        adminUid: params.actor.adminUid,
        adminName: params.actor.adminName,
        adminEmail: params.actor.adminEmail || null,
      },
      reviewedAt: params.nowIso,
      reviewNote: params.reviewNote,
      decisionHistory: [
        ...req.decisionHistory,
        {
          at: params.nowIso,
          actorUid: params.actor.adminUid,
          actorName: params.actor.adminName,
          actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
          action: "APPROVED",
          fromStatus: req.status,
          toStatus: "APPROVED_SYNC_PENDING",
          note: params.reviewNote,
        },
      ],
      updatedAt: params.nowIso,
    };

    this.links.set(req.jaystarblissStudentId, nextLink);
    this.reverseIndex.set(reverseHash, {
      jaystarblissStudentId: req.jaystarblissStudentId,
      buildBudsUid: req.buildBudsUid,
      active: true,
    });
    this.requests.set(req.requestId, nextRequest);

    return {
      status: "APPROVED",
      request: { ...nextRequest, decisionHistory: [...nextRequest.decisionHistory] },
      link: { ...nextLink },
    };
  }

  async updateLinkAndRequestSyncState(params: {
    requestId: string | null;
    jaystarblissStudentId: string;
    nextStatus: IdentityLinkStatus;
    syncStatus: IdentityLinkSyncStatus;
    syncEventId?: string | null;
    lastSyncError?: string | null;
    buildBudsAcknowledgedAt?: string | null;
    nowIso: string;
  }): Promise<{
    request: BuildBudsIdentityLinkRequestRecord | null;
    link: EcosystemIdentityLinkRecord | null;
  }> {
    let updatedReq: BuildBudsIdentityLinkRequestRecord | null = null;
    let updatedLink: EcosystemIdentityLinkRecord | null = null;

    if (params.requestId) {
      const req = this.requests.get(params.requestId);
      if (req) {
        updatedReq = {
          ...req,
          status: params.nextStatus,
          syncStatus: params.syncStatus,
          syncEventId: params.syncEventId !== undefined ? params.syncEventId : req.syncEventId || null,
          lastSyncError: params.lastSyncError !== undefined ? params.lastSyncError : req.lastSyncError || null,
          buildBudsAcknowledgedAt:
            params.buildBudsAcknowledgedAt !== undefined
              ? params.buildBudsAcknowledgedAt
              : req.buildBudsAcknowledgedAt,
          updatedAt: params.nowIso,
        };
        this.requests.set(params.requestId, updatedReq);
      }
    }

    const link = this.links.get(params.jaystarblissStudentId);
    if (link) {
      updatedLink = {
        ...link,
        linkStatus: params.nextStatus,
        syncStatus: params.syncStatus,
        buildBudsAcknowledgedAt:
          params.buildBudsAcknowledgedAt !== undefined
            ? params.buildBudsAcknowledgedAt
            : link.buildBudsAcknowledgedAt || null,
        updatedAt: params.nowIso,
      };
      this.links.set(params.jaystarblissStudentId, updatedLink);
    }

    return { request: updatedReq, link: updatedLink };
  }

  async revokeLinkAtomically(params: {
    jaystarblissStudentId: string;
    requestId?: string | null;
    actor: SuperAdminActor;
    reason: string;
    nowIso: string;
  }): Promise<AtomicRevokeIdentityLinkResult> {
    const link = this.links.get(params.jaystarblissStudentId);
    const req = params.requestId
      ? this.requests.get(params.requestId) || null
      : link?.approvalRequestId
      ? this.requests.get(link.approvalRequestId) || null
      : null;

    if (!link && !req) return { status: "NOT_FOUND" };

    if (link && link.verificationStatus === "REVOKED" && link.linkStatus === "REVOKED") {
      return { status: "ALREADY_REVOKED", link: { ...link }, request: req ? { ...req } : null };
    }

    let updatedLink: EcosystemIdentityLinkRecord | undefined;
    if (link) {
      if (link.buildBudsUid) {
        const reverseHash = sha256Hex(link.buildBudsUid);
        this.reverseIndex.set(reverseHash, {
          jaystarblissStudentId: link.jaystarblissStudentId,
          buildBudsUid: link.buildBudsUid,
          active: false,
        });
      }
      updatedLink = {
        ...link,
        verificationStatus: "REVOKED",
        linkStatus: "REVOKED",
        syncStatus: "PENDING_ACK",
        revokedAt: params.nowIso,
        revokedByUid: params.actor.adminUid,
        revokedReason: params.reason,
        updatedAt: params.nowIso,
      };
      this.links.set(link.jaystarblissStudentId, updatedLink);
    }

    let updatedReq: BuildBudsIdentityLinkRequestRecord | null = null;
    if (req) {
      updatedReq = {
        ...req,
        status: "REVOKED",
        syncStatus: "PENDING_ACK",
        reviewNote: params.reason,
        decisionHistory: [
          ...req.decisionHistory,
          {
            at: params.nowIso,
            actorUid: params.actor.adminUid,
            actorName: params.actor.adminName,
            actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
            action: "REVOKED",
            fromStatus: req.status,
            toStatus: "REVOKED",
            note: params.reason,
          },
        ],
        updatedAt: params.nowIso,
      };
      this.requests.set(req.requestId, updatedReq);
    }

    return { status: "REVOKED", link: updatedLink, request: updatedReq };
  }

  async appendAuditLog(entry: EcosystemIdentityAuditLogRecord): Promise<void> {
    this.auditLogs.unshift({ ...entry });
  }

  async listAuditLogs(limit = 50): Promise<EcosystemIdentityAuditLogRecord[]> {
    return this.auditLogs.slice(0, limit).map((a) => ({ ...a }));
  }

  async notifySuperAdmins(params: {
    title: string;
    message: string;
    type: string;
    link?: string;
    metadata?: Record<string, string | number | boolean | null>;
  }): Promise<void> {
    this.superAdminNotifications.push({ ...params });
  }
}

function classifyRestrictionState(record: AuthoritativeStudentRecord): "ACTIVE" | "RESTRICTED" | "SUSPENDED" {
  const accountStatus = String(record.accountStatus || "ACTIVE").trim().toUpperCase();
  if (["DISABLED", "SUSPENDED", "BANNED", "DEACTIVATED", "DELETED", "ARCHIVED", "REVOKED"].includes(accountStatus)) {
    return "SUSPENDED";
  }
  const portal = String(record.portalAccessStatus || "active").trim().toLowerCase();
  if (record.isLocked || record.hasActiveRestriction || ["restricted", "revoked", "suspended"].includes(portal)) {
    return "RESTRICTED";
  }
  return "ACTIVE";
}

/**
 * Protected Build Buds official student search endpoint logic.
 * Returns minimal identity-matching fields only — never dumps full student databases or sensitive data.
 */
export async function searchOfficialStudentsForBuildBuds(params: {
  query: string;
  searchType?: string | null;
  schoolId?: string | null;
  limit?: number;
  requestedByAdminId?: string | null;
  requestedByAdminName?: string | null;
  studentAdapter: StudentAuthorityLookupAdapter;
  identityStore: IdentityLinkStore;
  now?: Date;
}): Promise<
  | {
      ok: true;
      data: {
        apiVersion: typeof ECOSYSTEM_API_VERSION;
        results: BuildBudsStudentSearchCandidate[];
        ambiguousMatchWarning: boolean;
        totalReturned: number;
      };
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const now = params.now ?? new Date();
  const query = sanitizePlainText(params.query || "", 120);
  const searchTypeRaw = sanitizePlainText(params.searchType || "auto", 32).toLowerCase();
  const searchType: "student_id" | "email" | "name" | "auto" =
    searchTypeRaw === "student_id" || searchTypeRaw === "email" || searchTypeRaw === "name"
      ? searchTypeRaw
      : "auto";
  const schoolId = params.schoolId ? sanitizePlainText(params.schoolId, 128) : null;
  const limit = Math.max(1, Math.min(10, Number(params.limit || 5) || 5));

  if (!query || query.length < 2) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SEARCH_QUERY",
      message: "Search query must be at least 2 characters.",
    };
  }

  let matchedRecords: AuthoritativeStudentRecord[] = [];
  if (params.studentAdapter.searchStudents) {
    matchedRecords = await params.studentAdapter.searchStudents({
      query,
      searchType,
      schoolId,
      limit,
    });
  } else {
    // Fallback to exact canonical ID lookup when adapter only implements exact lookups
    const exact = await params.studentAdapter.findStudentByCanonicalId(query);
    if (exact) matchedRecords = [exact];
  }

  const candidates: BuildBudsStudentSearchCandidate[] = [];
  for (const record of matchedRecords.slice(0, limit)) {
    const existingLink = await params.identityStore.getLinkByStudentId(record.canonicalStudentId);
    const existingLinkStatus = existingLink
      ? existingLink.linkStatus || (existingLink.verificationStatus === "REVOKED" ? "REVOKED" : "ACTIVE")
      : "NOT_LINKED";
    const alreadyLinked = Boolean(existingLink && isLinkUsableForStudent(existingLink));

    candidates.push({
      jaystarblissStudentId: record.canonicalStudentId,
      displayName: sanitizePlainText(record.displayName || record.fullName || "Jaystarbliss Student", 120),
      schoolId: record.schoolId,
      schoolName: record.schoolName,
      verificationStatus: record.isVerifiedOfficialStudent ? "VERIFIED" : "UNVERIFIED",
      maskedEmail: maskEmailAddress(record.email),
      alreadyLinked,
      existingLinkStatus,
      accountRestrictionState: classifyRestrictionState(record),
      sourceCollection: record.sourceCollection || "students",
    });
  }

  const ambiguousMatchWarning =
    (searchType === "name" || (searchType === "auto" && !query.includes("@"))) &&
    candidates.length > 1;

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "STUDENT_SEARCH_PERFORMED",
    actorUid: sanitizePlainText(params.requestedByAdminId || "build-buds-service", 128),
    actorName: sanitizePlainText(params.requestedByAdminName || "Build Buds Admin", 120),
    actorRole: "build_buds_admin",
    actorSystem: "build-buds",
    requestId: null,
    jaystarblissStudentId: candidates.length === 1 ? candidates[0].jaystarblissStudentId : null,
    jaystarblissUid: null,
    buildBudsUid: null,
    previousStatus: null,
    resultingStatus: null,
    reason: `Search type=${searchType} returned ${candidates.length} candidate(s).`,
    metadata: {
      searchType,
      schoolScoped: Boolean(schoolId),
      resultCount: candidates.length,
      ambiguousMatchWarning,
    },
    createdAt: now.toISOString(),
  });

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      results: candidates,
      ambiguousMatchWarning,
      totalReturned: candidates.length,
    },
  };
}

/**
 * Receives a Build Buds admin-initiated identity-link request and queues it for
 * authoritative Jaystarbliss Super Admin approval.
 */
export async function submitBuildBudsIdentityLinkRequest(params: {
  payload: Record<string, any>;
  studentAdapter: StudentAuthorityLookupAdapter;
  identityStore: IdentityLinkStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | { ok: true; statusCode: number; deduplicated: boolean; request: BuildBudsIdentityLinkRequestRecord }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const body = params.payload || {};

  const buildBudsUid = sanitizePlainText(body.buildBudsUid || "", 128);
  const buildBudsDisplayName = sanitizePlainText(body.buildBudsDisplayName || body.buildBudsName || "", 120);
  const buildBudsEmail = sanitizePlainText(body.buildBudsEmail || "", 200) || null;
  const jaystarblissStudentId = sanitizePlainText(body.jaystarblissStudentId || body.studentId || "", 128);

  const requestedBy = body.requestedByBuildBudsAdmin || body.requestedBy || {};
  const adminId = sanitizePlainText(requestedBy.adminId || requestedBy.uid || "", 128);
  const adminName = sanitizePlainText(requestedBy.adminName || requestedBy.name || "", 120);
  const adminEmail = sanitizePlainText(requestedBy.adminEmail || requestedBy.email || "", 200) || null;

  if (!buildBudsUid || !buildBudsDisplayName || !jaystarblissStudentId || !adminId || !adminName) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_IDENTITY_LINK_REQUEST",
      message:
        "buildBudsUid, buildBudsDisplayName, jaystarblissStudentId, and requestedByBuildBudsAdmin (adminId, adminName) are required.",
    };
  }

  // Re-fetch authoritative official student record on Jaystarbliss side
  const studentRecord = await params.studentAdapter.findStudentByCanonicalId(jaystarblissStudentId);
  if (!studentRecord || !studentRecord.isVerifiedOfficialStudent) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "OFFICIAL_STUDENT_NOT_FOUND",
      message: "Referenced Jaystarbliss official student record was not found or is unverified.",
    };
  }

  const restrictionState = classifyRestrictionState(studentRecord);
  if (restrictionState === "SUSPENDED") {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "STUDENT_ACCOUNT_SUSPENDED",
      message: "Suspended or disabled Jaystarbliss student accounts cannot be linked to Build Buds.",
    };
  }

  // Enforce 1-to-1 uniqueness against active canonical links
  const [existingStudentLink, existingBuildBudsLink, studentRequests, buildBudsRequests] =
    await Promise.all([
      params.identityStore.getLinkByStudentId(studentRecord.canonicalStudentId),
      params.identityStore.getLinkByBuildBudsUid(buildBudsUid),
      params.identityStore.findPendingOrActiveRequestsForStudent(studentRecord.canonicalStudentId),
      params.identityStore.findPendingOrActiveRequestsForBuildBudsUid(buildBudsUid),
    ]);

  // Exact match already linked -> idempotent response
  if (
    existingStudentLink &&
    isLinkUsableForStudent(existingStudentLink) &&
    existingStudentLink.buildBudsUid === buildBudsUid
  ) {
    const matchingReq = studentRequests.find((r) => r.buildBudsUid === buildBudsUid);
    if (matchingReq) {
      return { ok: true, statusCode: 200, deduplicated: true, request: matchingReq };
    }
  }

  if (existingStudentLink && isLinkUsableForStudent(existingStudentLink)) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "STUDENT_ALREADY_LINKED",
      message:
        "This Jaystarbliss student is already linked to a Build Buds account. A Super Admin must revoke the existing link first.",
    };
  }

  if (
    existingBuildBudsLink &&
    isLinkUsableForStudent(existingBuildBudsLink) &&
    existingBuildBudsLink.jaystarblissStudentId !== studentRecord.canonicalStudentId
  ) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "BUILD_BUDS_ACCOUNT_ALREADY_LINKED",
      message:
        "This Build Buds account is already linked to another Jaystarbliss student. A Super Admin must revoke the existing link first.",
    };
  }

  // Idempotent duplicate pending request for exact same pair
  const exactPending = studentRequests.find(
    (r) => r.buildBudsUid === buildBudsUid && PENDING_REQUEST_STATUSES.has(r.status)
  );
  if (exactPending) {
    return { ok: true, statusCode: 200, deduplicated: true, request: exactPending };
  }

  // Reject conflicting pending request on either side
  if (studentRequests.some((r) => PENDING_REQUEST_STATUSES.has(r.status))) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "CONFLICTING_PENDING_STUDENT_REQUEST",
      message: "There is already a pending Build Buds identity-link request for this Jaystarbliss student.",
    };
  }

  if (buildBudsRequests.some((r) => PENDING_REQUEST_STATUSES.has(r.status))) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "CONFLICTING_PENDING_BUILD_BUDS_REQUEST",
      message: "There is already a pending identity-link request for this Build Buds account.",
    };
  }

  const evidenceRaw = body.verificationEvidence || {};
  const matchMethod = sanitizePlainText(evidenceRaw.matchMethod || body.matchMethod || "admin_verified_search", 64);
  const summary = sanitizePlainText(
    evidenceRaw.summary || body.verificationNote || "Submitted by Build Buds administrator for Jaystarbliss Super Admin approval.",
    500
  );
  const submittedIndicators = Array.isArray(evidenceRaw.submittedIndicators)
    ? evidenceRaw.submittedIndicators
        .map((item: unknown) => sanitizePlainText(item, 120))
        .filter(Boolean)
        .slice(0, 10)
    : [];

  const requestId =
    sanitizePlainText(body.requestId || "", 96) || `ilr_${crypto.randomBytes(10).toString("hex")}`;

  const requestRecord: BuildBudsIdentityLinkRequestRecord = {
    requestId,
    buildBudsUid,
    buildBudsDisplayName,
    buildBudsEmail,
    jaystarblissStudentId: studentRecord.canonicalStudentId,
    jaystarblissUid: studentRecord.firebaseUid,
    studentDisplayName: sanitizePlainText(
      studentRecord.displayName || studentRecord.fullName || "Jaystarbliss Student",
      120
    ),
    schoolId: studentRecord.schoolId,
    schoolName: studentRecord.schoolName,
    studentVerificationStatus: "VERIFIED",
    verificationEvidence: {
      matchMethod,
      summary,
      submittedIndicators,
    },
    requestedByBuildBudsAdmin: {
      adminId,
      adminName,
      adminEmail,
    },
    requestedAt: nowIso,
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    status: "PENDING_JAYSTARBLISS_APPROVAL",
    syncStatus: "NOT_SYNCED",
    syncEventId: null,
    lastSyncError: null,
    buildBudsAcknowledgedAt: null,
    decisionHistory: [
      {
        at: nowIso,
        actorUid: adminId,
        actorName: adminName,
        actorSystem: "build-buds",
        action: "SUBMITTED",
        fromStatus: null,
        toStatus: "PENDING_JAYSTARBLISS_APPROVAL",
        note: summary,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await params.identityStore.saveRequest(requestRecord);

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "IDENTITY_LINK_REQUEST_SUBMITTED",
    actorUid: adminId,
    actorName: adminName,
    actorRole: "build_buds_admin",
    actorSystem: "build-buds",
    requestId: requestRecord.requestId,
    jaystarblissStudentId: requestRecord.jaystarblissStudentId,
    jaystarblissUid: requestRecord.jaystarblissUid,
    buildBudsUid: requestRecord.buildBudsUid,
    previousStatus: null,
    resultingStatus: requestRecord.status,
    reason: summary,
    createdAt: nowIso,
  });

  if (params.identityStore.notifySuperAdmins) {
    await params.identityStore
      .notifySuperAdmins({
        title: "Build Buds Identity-Link Approval Needed",
        message: `${adminName} requested linking Build Buds account "${buildBudsDisplayName}" to official student ${requestRecord.studentDisplayName} (${requestRecord.jaystarblissStudentId}).`,
        type: "build_buds_identity_link",
        link: "/admin/ecosystem?tab=identity-links",
        metadata: {
          requestId: requestRecord.requestId,
          jaystarblissStudentId: requestRecord.jaystarblissStudentId,
          buildBudsUid: requestRecord.buildBudsUid,
        },
      })
      .catch(() => undefined);
  }

  return { ok: true, statusCode: 201, deduplicated: false, request: requestRecord };
}

/**
 * Queues a Build Buds admin's unlink request for Jaystarbliss Super Admin approval.
 * The requesting Build Buds admin can never revoke the canonical link directly.
 */
export async function submitBuildBudsIdentityUnlinkRequest(params: {
  payload: Record<string, any>;
  identityStore: IdentityLinkStore;
  now?: Date;
}): Promise<
  | { ok: true; statusCode: number; deduplicated: boolean; request: BuildBudsIdentityLinkRequestRecord }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const body = params.payload || {};
  const buildBudsUid = sanitizePlainText(body.buildBudsUid || "", 128);
  const jaystarblissStudentId = sanitizePlainText(
    body.jaystarblissStudentId || body.studentId || "",
    128
  );
  const reason =
    sanitizePlainText(body.reason || body.adminNote || "", 300) ||
    "Build Buds administrator requested identity unlink for Jaystarbliss Super Admin review.";
  const requestedBy = body.requestedByBuildBudsAdmin || body.requestedBy || {};
  const adminId = sanitizePlainText(requestedBy.adminId || requestedBy.uid || "", 128);
  const adminName = sanitizePlainText(requestedBy.adminName || requestedBy.name || "", 120);
  const adminEmail = sanitizePlainText(requestedBy.adminEmail || requestedBy.email || "", 200) || null;
  const requestId =
    sanitizePlainText(body.requestId || "", 96) || `ilr_unlink_${crypto.randomBytes(10).toString("hex")}`;

  if (!buildBudsUid || !jaystarblissStudentId || !adminId || !adminName) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_IDENTITY_UNLINK_REQUEST",
      message:
        "buildBudsUid, jaystarblissStudentId, and requestedByBuildBudsAdmin (adminId, adminName) are required.",
    };
  }

  const [studentLink, buildBudsLink, studentRequests, buildBudsRequests] = await Promise.all([
    params.identityStore.getLinkByStudentId(jaystarblissStudentId),
    params.identityStore.getLinkByBuildBudsUid(buildBudsUid),
    params.identityStore.findPendingOrActiveRequestsForStudent(jaystarblissStudentId),
    params.identityStore.findPendingOrActiveRequestsForBuildBudsUid(buildBudsUid),
  ]);

  if (
    !studentLink ||
    !buildBudsLink ||
    !isLinkUsableForStudent(studentLink) ||
    !isLinkUsableForStudent(buildBudsLink) ||
    studentLink.buildBudsUid !== buildBudsUid ||
    buildBudsLink.jaystarblissStudentId !== jaystarblissStudentId
  ) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "ACTIVE_IDENTITY_LINK_REQUIRED",
      message: "An active matching Jaystarbliss ↔ Build Buds identity link is required before requesting unlink.",
    };
  }

  const existingPending = studentRequests.find(
    (request) =>
      request.requestType === "unlink" &&
      request.buildBudsUid === buildBudsUid &&
      PENDING_REQUEST_STATUSES.has(request.status)
  );
  if (existingPending) {
    return { ok: true, statusCode: 200, deduplicated: true, request: existingPending };
  }

  if (
    studentRequests.some((request) => PENDING_REQUEST_STATUSES.has(request.status)) ||
    buildBudsRequests.some((request) => PENDING_REQUEST_STATUSES.has(request.status))
  ) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "CONFLICTING_PENDING_IDENTITY_REQUEST",
      message: "Another identity-link change is already awaiting Jaystarbliss Super Admin review.",
    };
  }

  const request: BuildBudsIdentityLinkRequestRecord = {
    requestId,
    requestType: "unlink",
    buildBudsUid,
    buildBudsDisplayName: studentLink.displayName || "Build Buds Student",
    buildBudsEmail: null,
    jaystarblissStudentId,
    jaystarblissUid: studentLink.jaystarblissUid,
    studentDisplayName: studentLink.displayName || "Jaystarbliss Student",
    schoolId: studentLink.schoolId,
    schoolName: studentLink.schoolName,
    studentVerificationStatus: "VERIFIED",
    verificationEvidence: {
      matchMethod: "existing_approved_identity_link",
      summary: reason,
      submittedIndicators: ["existing_approved_identity_link", "admin_unlink_request"],
    },
    requestedByBuildBudsAdmin: { adminId, adminName, adminEmail },
    requestedAt: nowIso,
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    status: "PENDING_JAYSTARBLISS_APPROVAL",
    syncStatus: "NOT_SYNCED",
    syncEventId: null,
    lastSyncError: null,
    buildBudsAcknowledgedAt: null,
    decisionHistory: [
      {
        at: nowIso,
        actorUid: adminId,
        actorName: adminName,
        actorSystem: "build-buds",
        action: "UNLINK_REQUEST_SUBMITTED",
        fromStatus: null,
        toStatus: "PENDING_JAYSTARBLISS_APPROVAL",
        note: reason,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await params.identityStore.saveRequest(request);
  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "IDENTITY_LINK_UNLINK_REQUEST_SUBMITTED",
    actorUid: adminId,
    actorName: adminName,
    actorRole: "build_buds_admin",
    actorSystem: "build-buds",
    requestId,
    jaystarblissStudentId,
    jaystarblissUid: studentLink.jaystarblissUid,
    buildBudsUid,
    previousStatus: "ACTIVE",
    resultingStatus: "PENDING_JAYSTARBLISS_APPROVAL",
    reason,
    createdAt: nowIso,
  });

  if (params.identityStore.notifySuperAdmins) {
    await params.identityStore.notifySuperAdmins({
      title: "Build Buds Identity Unlink Approval Needed",
      message: `${adminName} requested unlinking Build Buds account "${studentLink.displayName}" from official student ${jaystarblissStudentId}. Review the request before revocation.`,
      type: "build_buds_identity_link",
      link: "/admin/ecosystem?tab=identity-links",
      metadata: { requestId, jaystarblissStudentId, buildBudsUid, requestType: "unlink" },
    }).catch(() => undefined);
  }

  return { ok: true, statusCode: 201, deduplicated: false, request };
}

/**
 * Super-Admin-only decision handler for Build Buds identity-link requests.
 * Enforces:
 * - Strict Super Admin RBAC
 * - Atomic 1-to-1 uniqueness on jaystarblissStudentId & buildBudsUid
 * - Strict separation from Private Hub entitlement (NEVER elevates privateHubEligible!)
 * - Durable sync lifecycle (APPROVED_SYNC_PENDING -> ACTIVE only after Build Buds acknowledgement)
 */
export async function reviewBuildBudsIdentityLinkRequest(params: {
  requestId: string;
  decision: "approve" | "reject" | "request_more_verification";
  reviewNote?: string | null;
  actor: SuperAdminActor;
  studentAdapter: StudentAuthorityLookupAdapter;
  identityStore: IdentityLinkStore;
  syncStore: SyncEventStore;
  fetchFn?: WebhookFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      request: BuildBudsIdentityLinkRequestRecord;
      link: EcosystemIdentityLinkRecord | null;
      syncDispatched: boolean;
      syncStatus: IdentityLinkSyncStatus;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const env = params.env || process.env;

  if (!params.actor.isSuperAdmin) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "SUPER_ADMIN_REQUIRED",
      message: "Only Jaystarbliss Super Admins can approve, reject, or review Build Buds identity-link requests.",
    };
  }

  const requestId = sanitizePlainText(params.requestId || "", 128);
  const reviewNote = sanitizePlainText(params.reviewNote || "", 500) || null;
  if (!requestId) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "REQUEST_ID_REQUIRED",
      message: "requestId is required.",
    };
  }

  const existingReq = await params.identityStore.getRequestById(requestId);
  if (!existingReq) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "IDENTITY_LINK_REQUEST_NOT_FOUND",
      message: "Identity-link request was not found.",
    };
  }

  // An unlink request requires explicit Jaystarbliss Super Admin approval.
  // Approval revokes the JBS mapping immediately and dispatches a signed Build Buds webhook.
  if (params.decision === "approve" && existingReq.requestType === "unlink") {
    const revoked = await unlinkOrRevokeIdentityLink({
      jaystarblissStudentId: existingReq.jaystarblissStudentId,
      requestId: existingReq.requestId,
      reason: reviewNote || "Unlink request approved by Jaystarbliss Super Admin.",
      actor: params.actor,
      identityStore: params.identityStore,
      syncStore: params.syncStore,
      fetchFn: params.fetchFn,
      env,
      now,
    });
    if ("errorCode" in revoked) return revoked;
    return {
      ok: true,
      request: revoked.request || existingReq,
      link: revoked.link,
      syncDispatched: true,
      syncStatus: revoked.syncStatus,
    };
  }

  // Handle REJECT or REQUEST_MORE_VERIFICATION
  if (params.decision === "reject" || params.decision === "request_more_verification") {
    if (!PENDING_REQUEST_STATUSES.has(existingReq.status)) {
      return {
        ok: false,
        statusCode: 409,
        errorCode: "INVALID_REQUEST_STATE",
        message: `Cannot apply '${params.decision}' to a request in state '${existingReq.status}'.`,
      };
    }

    if (!reviewNote) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: "REVIEW_NOTE_REQUIRED",
        message: "A clear explanation note is required when rejecting or requesting additional verification.",
      };
    }

    const nextStatus: IdentityLinkStatus =
      params.decision === "reject" ? "REJECTED" : "ADDITIONAL_VERIFICATION_REQUESTED";

    const updatedReq: BuildBudsIdentityLinkRequestRecord = {
      ...existingReq,
      status: nextStatus,
      reviewedBy: {
        adminUid: params.actor.adminUid,
        adminName: params.actor.adminName,
        adminEmail: params.actor.adminEmail || null,
      },
      reviewedAt: nowIso,
      reviewNote,
      decisionHistory: [
        ...existingReq.decisionHistory,
        {
          at: nowIso,
          actorUid: params.actor.adminUid,
          actorName: params.actor.adminName,
          actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
          action: params.decision === "reject" ? "REJECTED" : "VERIFICATION_REQUESTED",
          fromStatus: existingReq.status,
          toStatus: nextStatus,
          note: reviewNote,
        },
      ],
      updatedAt: nowIso,
    };

    await params.identityStore.saveRequest(updatedReq);
    await params.identityStore.appendAuditLog({
      auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
      action:
        params.decision === "reject"
          ? "IDENTITY_LINK_REJECTED"
          : "IDENTITY_LINK_VERIFICATION_REQUESTED",
      actorUid: params.actor.adminUid,
      actorName: params.actor.adminName,
      actorRole: params.actor.role,
      actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
      requestId: updatedReq.requestId,
      jaystarblissStudentId: updatedReq.jaystarblissStudentId,
      jaystarblissUid: updatedReq.jaystarblissUid,
      buildBudsUid: updatedReq.buildBudsUid,
      previousStatus: existingReq.status,
      resultingStatus: nextStatus,
      reason: reviewNote,
      createdAt: nowIso,
    });

    // Keep the Build Buds request queue consistent with the authoritative Super Admin decision.
    const decisionEventType =
      params.decision === "reject"
        ? "identity_link.rejected"
        : "identity_link.verification_requested";
    await enqueueAndDispatchSyncEvent({
      eventType: decisionEventType,
      entityType: "identity_link",
      entityId: updatedReq.requestId,
      idempotencyKey: `${decisionEventType}_${updatedReq.requestId}`,
      payload: {
        requestId: updatedReq.requestId,
        buildBudsUid: updatedReq.buildBudsUid,
        jaystarblissStudentId: updatedReq.jaystarblissStudentId,
        reason: reviewNote,
        decisionAt: nowIso,
        reviewedBy: {
          adminUid: params.actor.adminUid,
          adminName: params.actor.adminName,
        },
      },
      store: params.syncStore,
      fetchFn: params.fetchFn,
      env,
      now,
    });

    return {
      ok: true,
      request: updatedReq,
      link: null,
      syncDispatched: true,
      syncStatus: updatedReq.syncStatus,
    };
  }

  // Handle APPROVE: re-evaluate authoritative student live so we NEVER fabricate Private Hub access
  const liveStudent =
    (await params.studentAdapter.findStudentByCanonicalId(existingReq.jaystarblissStudentId)) ||
    (existingReq.jaystarblissUid
      ? await params.studentAdapter.findStudentByUid(existingReq.jaystarblissUid)
      : null);

  const liveEval = evaluateStudentRecordPrivateHub(liveStudent, { env, now });
  if (!liveStudent || !liveEval.verified || !liveEval.studentId) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: liveEval.reasonCode,
      message: "Student account is no longer an active verified Jaystarbliss student and cannot be approved for linking.",
    };
  }

  const candidateLink: EcosystemIdentityLinkRecord = {
    jaystarblissStudentId: liveEval.studentId,
    jaystarblissUid: liveStudent.firebaseUid || existingReq.jaystarblissUid || liveEval.studentId,
    pseudonymousId: liveEval.pseudonymousId || computePseudonymousStudentId(liveEval.studentId, env),
    buildBudsUid: existingReq.buildBudsUid,
    displayName: liveEval.displayName || existingReq.studentDisplayName,
    schoolId: liveEval.schoolId,
    schoolName: liveEval.schoolName,
    verificationStatus: "VERIFIED",
    linkStatus: "APPROVED_SYNC_PENDING",
    approvalRequestId: existingReq.requestId,
    approvedBySuperAdminUid: params.actor.adminUid,
    approvedBySuperAdminName: params.actor.adminName,
    approvedAt: nowIso,
    syncStatus: "PENDING_ACK",
    buildBudsAcknowledgedAt: null,
    // CRITICAL INVARIANT: Identity-link approval NEVER elevates Private Hub access!
    privateHubEligible: liveEval.privateHubEligible,
    entitlementStatus: liveEval.entitlementStatus,
    linkedAt: nowIso,
    lastVerifiedAt: nowIso,
    lastSsoAt: null,
    revokedAt: null,
    revokedByUid: null,
    revokedReason: null,
    updatedAt: nowIso,
  };

  const atomic = await params.identityStore.approveLinkAtomically({
    requestId: existingReq.requestId,
    actor: params.actor,
    linkRecord: candidateLink,
    reviewNote,
    nowIso,
  });

  if (atomic.status === "REQUEST_NOT_FOUND") {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "IDENTITY_LINK_REQUEST_NOT_FOUND",
      message: "Identity-link request was not found.",
    };
  }

  if (
    atomic.status === "STUDENT_ALREADY_LINKED_CONFLICT" ||
    atomic.status === "BUILD_BUDS_UID_ALREADY_LINKED_CONFLICT" ||
    atomic.status === "INVALID_REQUEST_STATE"
  ) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: atomic.status,
      message: atomic.conflictMessage || "Identity-link approval conflict detected.",
    };
  }

  const approvedRequest = atomic.request!;
  const approvedLink = atomic.link!;

  if (atomic.status === "ALREADY_APPROVED_IDEMPOTENT") {
    return {
      ok: true,
      request: approvedRequest,
      link: approvedLink,
      syncDispatched: false,
      syncStatus: approvedRequest.syncStatus,
    };
  }

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "IDENTITY_LINK_APPROVED",
    actorUid: params.actor.adminUid,
    actorName: params.actor.adminName,
    actorRole: params.actor.role,
    actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
    requestId: approvedRequest.requestId,
    jaystarblissStudentId: approvedLink.jaystarblissStudentId,
    jaystarblissUid: approvedLink.jaystarblissUid,
    buildBudsUid: approvedLink.buildBudsUid,
    previousStatus: existingReq.status,
    resultingStatus: "APPROVED_SYNC_PENDING",
    reason: reviewNote || "Approved by Jaystarbliss Super Admin",
    metadata: {
      privateHubEligibleAtApproval: approvedLink.privateHubEligible,
      entitlementStatusAtApproval: approvedLink.entitlementStatus,
    },
    createdAt: nowIso,
  });

  // Dispatch the canonical identity_link.approved event (Build Buds accepts legacy aliases too).
  const syncResult = await enqueueAndDispatchSyncEvent({
    eventType: "identity_link.approved",
    entityType: "identity_link",
    entityId: approvedRequest.requestId,
    idempotencyKey: `identity_link_approved_${approvedRequest.requestId}`,
    payload: {
      requestId: approvedRequest.requestId,
      jaystarblissStudentId: approvedLink.jaystarblissStudentId,
      jaystarblissUid: approvedLink.jaystarblissUid,
      pseudonymousId: approvedLink.pseudonymousId,
      buildBudsUid: approvedLink.buildBudsUid,
      displayName: approvedLink.displayName,
      schoolId: approvedLink.schoolId,
      schoolName: approvedLink.schoolName,
      linkStatus: "APPROVED_SYNC_PENDING",
      // Identity-link approval and Private Hub entitlement are separate decisions.
      identityStatus: approvedLink.privateHubEligible ? "active_private_hub" : "identity_verified",
      privateHubAccess: approvedLink.privateHubEligible,
      explicitPrivateHubGrant: approvedLink.privateHubEligible,
      entitlementStatus: approvedLink.entitlementStatus,
      approvedAt: nowIso,
      approvedBy: {
        adminUid: params.actor.adminUid,
        adminName: params.actor.adminName,
      },
    },
    store: params.syncStore,
    fetchFn: params.fetchFn,
    env,
    now,
  });

  const syncRec = syncResult.record;
  let nextStatus: IdentityLinkStatus = "APPROVED_SYNC_PENDING";
  let nextSyncStatus: IdentityLinkSyncStatus = "PENDING_ACK";
  let ackAt: string | null = null;
  let syncError: string | null = null;

  if (syncRec.status === "DELIVERED" && syncRec.acknowledgedAt) {
    nextStatus = "ACTIVE";
    nextSyncStatus = "SYNCHRONIZED";
    ackAt = syncRec.acknowledgedAt;
  } else if (syncRec.status === "FAILED" || syncRec.status === "SKIPPED_UNCONFIGURED") {
    nextStatus = "SYNC_FAILED";
    nextSyncStatus = "FAILED";
    syncError = syncRec.lastError || "Unable to deliver identity-link approval webhook to Build Buds.";
  }

  const synced = await params.identityStore.updateLinkAndRequestSyncState({
    requestId: approvedRequest.requestId,
    jaystarblissStudentId: approvedLink.jaystarblissStudentId,
    nextStatus,
    syncStatus: nextSyncStatus,
    syncEventId: syncRec.eventId,
    lastSyncError: syncError,
    buildBudsAcknowledgedAt: ackAt,
    nowIso,
  });

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action:
      nextSyncStatus === "SYNCHRONIZED"
        ? "IDENTITY_LINK_SYNC_ACKNOWLEDGED"
        : nextSyncStatus === "FAILED"
        ? "IDENTITY_LINK_SYNC_FAILED"
        : "IDENTITY_LINK_SYNC_ATTEMPTED",
    actorUid: params.actor.adminUid,
    actorName: params.actor.adminName,
    actorRole: params.actor.role,
    actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
    requestId: approvedRequest.requestId,
    jaystarblissStudentId: approvedLink.jaystarblissStudentId,
    jaystarblissUid: approvedLink.jaystarblissUid,
    buildBudsUid: approvedLink.buildBudsUid,
    previousStatus: "APPROVED_SYNC_PENDING",
    resultingStatus: nextStatus,
    reason: syncError || (ackAt ? "Build Buds acknowledged identity link synchronously." : "Awaiting Build Buds acknowledgement."),
    metadata: {
      syncEventId: syncRec.eventId,
      deliveryStatus: syncRec.status,
    },
    createdAt: nowIso,
  });

  if (nextSyncStatus === "FAILED" && params.identityStore.notifySuperAdmins) {
    await params.identityStore
      .notifySuperAdmins({
        title: "Build Buds Identity-Link Sync Failed",
        message: `Approved link for ${approvedLink.displayName} (${approvedLink.jaystarblissStudentId}) could not sync to Build Buds yet. Retry is available in Admin Ecosystem.`,
        type: "build_buds_identity_link",
        link: "/admin/ecosystem?tab=identity-links",
        metadata: {
          requestId: approvedRequest.requestId,
          syncEventId: syncRec.eventId,
        },
      })
      .catch(() => undefined);
  }

  return {
    ok: true,
    request: synced.request || approvedRequest,
    link: synced.link || approvedLink,
    syncDispatched: true,
    syncStatus: nextSyncStatus,
  };
}

/**
 * Signed acknowledgement callback from Build Buds confirming it applied an approved or revoked link.
 */
export async function acknowledgeIdentityLinkSync(params: {
  requestId: string;
  buildBudsUid?: string | null;
  jaystarblissStudentId?: string | null;
  acknowledged?: boolean;
  syncError?: string | null;
  identityStore: IdentityLinkStore;
  now?: Date;
}): Promise<
  | { ok: true; request: BuildBudsIdentityLinkRequestRecord; link: EcosystemIdentityLinkRecord | null }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const nowIso = (params.now ?? new Date()).toISOString();
  const requestId = sanitizePlainText(params.requestId || "", 128);
  if (!requestId) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "REQUEST_ID_REQUIRED",
      message: "requestId is required.",
    };
  }

  const req = await params.identityStore.getRequestById(requestId);
  if (!req) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "IDENTITY_LINK_REQUEST_NOT_FOUND",
      message: "Identity-link request was not found.",
    };
  }

  const suppliedBuildBudsUid = sanitizePlainText(params.buildBudsUid || "", 128);
  const suppliedStudentId = sanitizePlainText(params.jaystarblissStudentId || "", 128);
  if (suppliedBuildBudsUid && suppliedBuildBudsUid !== req.buildBudsUid) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "IDENTITY_LINK_UID_MISMATCH",
      message: "Supplied buildBudsUid does not match this identity-link request.",
    };
  }
  if (suppliedStudentId && suppliedStudentId !== req.jaystarblissStudentId) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "IDENTITY_LINK_STUDENT_MISMATCH",
      message: "Supplied jaystarblissStudentId does not match this identity-link request.",
    };
  }

  if (params.acknowledged === false) {
    const errMsg = sanitizePlainText(params.syncError || "Build Buds reported sync failure.", 300);
    const updated = await params.identityStore.updateLinkAndRequestSyncState({
      requestId: req.requestId,
      jaystarblissStudentId: req.jaystarblissStudentId,
      nextStatus: req.status === "REVOKED" ? "REVOKED" : "SYNC_FAILED",
      syncStatus: "FAILED",
      lastSyncError: errMsg,
      nowIso,
    });
    await params.identityStore.appendAuditLog({
      auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
      action: "IDENTITY_LINK_SYNC_FAILED",
      actorUid: "build-buds-service",
      actorName: "Build Buds",
      actorRole: "service",
      actorSystem: "build-buds",
      requestId: req.requestId,
      jaystarblissStudentId: req.jaystarblissStudentId,
      jaystarblissUid: req.jaystarblissUid,
      buildBudsUid: req.buildBudsUid,
      previousStatus: req.status,
      resultingStatus: updated.request?.status || "SYNC_FAILED",
      reason: errMsg,
      createdAt: nowIso,
    });
    return { ok: true, request: updated.request || req, link: updated.link };
  }

  if (!ACTIVE_LINK_STATUSES.has(req.status) && req.status !== "REVOKED") {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "INVALID_ACK_STATE",
      message: `Cannot acknowledge a request in state '${req.status}'.`,
    };
  }

  const nextStatus: IdentityLinkStatus = req.status === "REVOKED" ? "REVOKED" : "ACTIVE";
  const updated = await params.identityStore.updateLinkAndRequestSyncState({
    requestId: req.requestId,
    jaystarblissStudentId: req.jaystarblissStudentId,
    nextStatus,
    syncStatus: "SYNCHRONIZED",
    lastSyncError: null,
    buildBudsAcknowledgedAt: nowIso,
    nowIso,
  });

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "IDENTITY_LINK_SYNC_ACKNOWLEDGED",
    actorUid: "build-buds-service",
    actorName: "Build Buds",
    actorRole: "service",
    actorSystem: "build-buds",
    requestId: req.requestId,
    jaystarblissStudentId: req.jaystarblissStudentId,
    jaystarblissUid: req.jaystarblissUid,
    buildBudsUid: req.buildBudsUid,
    previousStatus: req.status,
    resultingStatus: nextStatus,
    reason: "Build Buds confirmed authoritative identity-link synchronization.",
    createdAt: nowIso,
  });

  return { ok: true, request: updated.request || req, link: updated.link };
}

/**
 * Super-Admin-only unlink / revoke operation.
 * Immediately fails closed in Jaystarbliss (blocks SSO, Private Hub, and sharing),
 * preserves historical audit trail, and dispatches revocation + logout webhooks to Build Buds.
 */
export async function unlinkOrRevokeIdentityLink(params: {
  jaystarblissStudentId?: string | null;
  requestId?: string | null;
  reason?: string | null;
  actor: SuperAdminActor;
  identityStore: IdentityLinkStore;
  syncStore: SyncEventStore;
  fetchFn?: WebhookFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      link: EcosystemIdentityLinkRecord | null;
      request: BuildBudsIdentityLinkRequestRecord | null;
      syncStatus: IdentityLinkSyncStatus;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const env = params.env || process.env;

  if (!params.actor.isSuperAdmin) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "SUPER_ADMIN_REQUIRED",
      message: "Only Jaystarbliss Super Admins can revoke or unlink an approved Build Buds identity mapping.",
    };
  }

  let studentId = sanitizePlainText(params.jaystarblissStudentId || "", 128);
  const requestId = sanitizePlainText(params.requestId || "", 128) || null;
  if (!studentId && requestId) {
    const req = await params.identityStore.getRequestById(requestId);
    if (req) studentId = req.jaystarblissStudentId;
  }

  if (!studentId) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "STUDENT_ID_REQUIRED",
      message: "jaystarblissStudentId or valid requestId is required.",
    };
  }

  const reason =
    sanitizePlainText(params.reason || "", 300) || "Identity link revoked by Jaystarbliss Super Admin.";

  const revoked = await params.identityStore.revokeLinkAtomically({
    jaystarblissStudentId: studentId,
    requestId,
    actor: params.actor,
    reason,
    nowIso,
  });

  if (revoked.status === "NOT_FOUND") {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "IDENTITY_LINK_NOT_FOUND",
      message: "No active or historical Build Buds identity link found for this student.",
    };
  }

  const link = revoked.link || null;
  const req = revoked.request || null;

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "IDENTITY_LINK_REVOKED",
    actorUid: params.actor.adminUid,
    actorName: params.actor.adminName,
    actorRole: params.actor.role,
    actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
    requestId: req?.requestId || link?.approvalRequestId || requestId,
    jaystarblissStudentId: studentId,
    jaystarblissUid: link?.jaystarblissUid || req?.jaystarblissUid || null,
    buildBudsUid: link?.buildBudsUid || req?.buildBudsUid || null,
    previousStatus: "ACTIVE",
    resultingStatus: "REVOKED",
    reason,
    createdAt: nowIso,
  });

  // Dispatch canonical identity_link.revoked + student.session.logout webhooks.
  const revokeSync = await enqueueAndDispatchSyncEvent({
    eventType: "identity_link.revoked",
    entityType: "identity_link",
    entityId: req?.requestId || studentId,
    idempotencyKey: `identity_link_revoked_${sha256Hex(`${studentId}:${link?.buildBudsUid || ""}:${nowIso}`).slice(0, 20)}`,
    payload: {
      requestId: req?.requestId || link?.approvalRequestId || null,
      jaystarblissStudentId: studentId,
      jaystarblissUid: link?.jaystarblissUid || req?.jaystarblissUid || null,
      buildBudsUid: link?.buildBudsUid || req?.buildBudsUid || null,
      identityStatus: "REVOKED",
      reason,
      revokedAt: nowIso,
      revokedBy: {
        adminUid: params.actor.adminUid,
        adminName: params.actor.adminName,
      },
    },
    store: params.syncStore,
    fetchFn: params.fetchFn,
    env,
    now,
  });

  await enqueueAndDispatchSyncEvent({
    eventType: "student.session.logout",
    entityType: "student",
    entityId: studentId,
    idempotencyKey: `identity_link_logout_${sha256Hex(`${studentId}:${nowIso}`).slice(0, 20)}`,
    payload: {
      jaystarblissStudentId: studentId,
      jaystarblissUid: link?.jaystarblissUid || req?.jaystarblissUid || null,
      buildBudsUid: link?.buildBudsUid || req?.buildBudsUid || null,
      reason,
      loggedOutAt: nowIso,
    },
    store: params.syncStore,
    fetchFn: params.fetchFn,
    env,
    now,
  });

  const syncRec = revokeSync.record;
  const syncStatus: IdentityLinkSyncStatus =
    syncRec.status === "DELIVERED" && syncRec.acknowledgedAt
      ? "SYNCHRONIZED"
      : syncRec.status === "DELIVERED"
      ? "PENDING_ACK"
      : "FAILED";

  const updated = await params.identityStore.updateLinkAndRequestSyncState({
    requestId: req?.requestId || null,
    jaystarblissStudentId: studentId,
    nextStatus: "REVOKED",
    syncStatus,
    syncEventId: syncRec.eventId,
    lastSyncError: syncRec.lastError,
    buildBudsAcknowledgedAt: syncRec.acknowledgedAt || null,
    nowIso,
  });

  logEcosystemEvent("info", "identity_link_revoked", {
    jaystarblissStudentId: studentId,
    syncStatus,
    syncEventId: syncRec.eventId,
  });

  return {
    ok: true,
    link: updated.link || link,
    request: updated.request || req,
    syncStatus,
  };
}

/**
 * Super-Admin-only safe idempotent retry for an identity-link approval or revocation sync webhook.
 * Never creates duplicate links or modifies the original approved decision.
 */
export async function retryIdentityLinkSync(params: {
  requestId: string;
  actor: SuperAdminActor;
  identityStore: IdentityLinkStore;
  syncStore: SyncEventStore;
  fetchFn?: WebhookFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      request: BuildBudsIdentityLinkRequestRecord;
      link: EcosystemIdentityLinkRecord | null;
      syncStatus: IdentityLinkSyncStatus;
      eventId: string;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const env = params.env || process.env;

  if (!params.actor.isSuperAdmin) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "SUPER_ADMIN_REQUIRED",
      message: "Only Jaystarbliss Super Admins can retry Build Buds identity-link synchronization.",
    };
  }

  const req = await params.identityStore.getRequestById(sanitizePlainText(params.requestId || "", 128));
  if (!req) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "IDENTITY_LINK_REQUEST_NOT_FOUND",
      message: "Identity-link request was not found.",
    };
  }

  if (req.status !== "APPROVED_SYNC_PENDING" && req.status !== "SYNC_FAILED" && req.status !== "REVOKED") {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "SYNC_RETRY_NOT_APPLICABLE",
      message: `Sync retry is not applicable for request in state '${req.status}'.`,
    };
  }

  let existingEvent =
    req.syncEventId && params.syncStore.getEventById
      ? await params.syncStore.getEventById(req.syncEventId)
      : null;

  if (!existingEvent && req.status !== "REVOKED") {
    existingEvent = await params.syncStore.getEventByIdempotencyKey(
      `identity_link_approved_${req.requestId}`
    );
  }

  let dispatchedEvent;
  if (existingEvent) {
    dispatchedEvent = await dispatchSyncEventRecord({
      record: existingEvent,
      store: params.syncStore,
      fetchFn: params.fetchFn,
      env,
      now,
    });
  } else {
    const link = await params.identityStore.getLinkByStudentId(req.jaystarblissStudentId);
    const eventType = req.status === "REVOKED" ? "identity_link.revoked" : "identity_link.approved";
    const enqueued = await enqueueAndDispatchSyncEvent({
      eventType,
      entityType: "identity_link",
      entityId: req.requestId,
      idempotencyKey:
        eventType === "identity_link.approved"
          ? `identity_link_approved_${req.requestId}`
          : `identity_link_revoked_retry_${req.requestId}`,
      payload: {
        requestId: req.requestId,
        jaystarblissStudentId: req.jaystarblissStudentId,
        jaystarblissUid: req.jaystarblissUid,
        pseudonymousId: link?.pseudonymousId || computePseudonymousStudentId(req.jaystarblissStudentId, env),
        buildBudsUid: req.buildBudsUid,
        displayName: req.studentDisplayName,
        schoolId: req.schoolId,
        schoolName: req.schoolName,
        linkStatus: req.status === "REVOKED" ? "REVOKED" : "APPROVED_SYNC_PENDING",
        identityStatus: req.status === "REVOKED"
          ? "suspended_or_revoked"
          : link?.privateHubEligible
            ? "active_private_hub"
            : "identity_verified",
        privateHubAccess: Boolean(link?.privateHubEligible),
        explicitPrivateHubGrant: Boolean(link?.privateHubEligible),
        entitlementStatus: link?.entitlementStatus || "INACTIVE_NOT_ENROLLED",
      },
      store: params.syncStore,
      fetchFn: params.fetchFn,
      env,
      now,
    });
    dispatchedEvent = enqueued.record;
  }

  let nextStatus: IdentityLinkStatus = req.status === "REVOKED" ? "REVOKED" : "APPROVED_SYNC_PENDING";
  let nextSyncStatus: IdentityLinkSyncStatus = "PENDING_ACK";
  if (dispatchedEvent.status === "DELIVERED" && dispatchedEvent.acknowledgedAt) {
    nextStatus = req.status === "REVOKED" ? "REVOKED" : "ACTIVE";
    nextSyncStatus = "SYNCHRONIZED";
  } else if (dispatchedEvent.status === "FAILED" || dispatchedEvent.status === "SKIPPED_UNCONFIGURED") {
    nextStatus = req.status === "REVOKED" ? "REVOKED" : "SYNC_FAILED";
    nextSyncStatus = "FAILED";
  }

  const updated = await params.identityStore.updateLinkAndRequestSyncState({
    requestId: req.requestId,
    jaystarblissStudentId: req.jaystarblissStudentId,
    nextStatus,
    syncStatus: nextSyncStatus,
    syncEventId: dispatchedEvent.eventId,
    lastSyncError: dispatchedEvent.lastError,
    buildBudsAcknowledgedAt: dispatchedEvent.acknowledgedAt || null,
    nowIso,
  });

  await params.identityStore.appendAuditLog({
    auditId: `aud_${crypto.randomBytes(10).toString("hex")}`,
    action: "IDENTITY_LINK_SYNC_RETRIED",
    actorUid: params.actor.adminUid,
    actorName: params.actor.adminName,
    actorRole: params.actor.role,
    actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
    requestId: req.requestId,
    jaystarblissStudentId: req.jaystarblissStudentId,
    jaystarblissUid: req.jaystarblissUid,
    buildBudsUid: req.buildBudsUid,
    previousStatus: req.status,
    resultingStatus: nextStatus,
    reason: dispatchedEvent.lastError || "Retried identity-link sync webhook.",
    metadata: {
      syncEventId: dispatchedEvent.eventId,
      deliveryStatus: dispatchedEvent.status,
    },
    createdAt: nowIso,
  });

  return {
    ok: true,
    request: updated.request || req,
    link: updated.link,
    syncStatus: nextSyncStatus,
    eventId: dispatchedEvent.eventId,
  };
}
