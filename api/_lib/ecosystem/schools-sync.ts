import crypto from "node:crypto";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_CONTRACT_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type BuildBudsSchoolDirectoryItem,
  type BuildBudsSchoolsResponse,
  type EcosystemSyncEntityType,
  type EcosystemSyncEventRecord,
  type EcosystemSyncEventType,
  type SchoolAffiliationStatus,
} from "./types.ts";
import {
  getBuildBudsWebhookKeys,
  isSafePublicHttpsUrl,
  logEcosystemEvent,
  sanitizePlainText,
  sha256Hex,
  signWebhookPayload,
} from "./security.ts";

export interface RawSchoolDoc {
  id: string;
  name?: string;
  schoolName?: string;
  schoolCode?: string;
  code?: string;
  logoUrl?: string;
  logo?: string;
  avatarUrl?: string;
  address?: string;
  addressCity?: string;
  city?: string;
  state?: string;
  status?: string;
  accountStatus?: string;
  onboardingStatus?: string;
  partnershipStatus?: string;
  updatedAt?: unknown;
  createdAt?: unknown;
  // Sensitive fields that MUST NEVER be leaked to Build Buds
  email?: unknown;
  contactEmail?: unknown;
  phone?: unknown;
  billing?: unknown;
  adminUid?: unknown;
  contactName?: unknown;
  notes?: unknown;
}

export function normalizeIsoTimestamp(value: unknown, fallbackIso?: string): string {
  if (!value) return fallbackIso || new Date(0).toISOString();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === "object" && value !== null) {
    const maybe = value as { toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof maybe.toDate === "function") {
      const d = maybe.toDate();
      if (d instanceof Date && Number.isFinite(d.getTime())) return d.toISOString();
    }
    const secs = typeof maybe._seconds === "number" ? maybe._seconds : maybe.seconds;
    if (typeof secs === "number") {
      return new Date(secs * 1000).toISOString();
    }
  }
  return fallbackIso || new Date(0).toISOString();
}

/**
 * Determines authoritative school affiliation status from Jaystarbliss `schools` document fields.
 * Returns null for pending, draft, or rejected schools so unapproved schools NEVER appear in Build Buds.
 */
export function classifySchoolAffiliationStatus(raw: RawSchoolDoc): SchoolAffiliationStatus | null {
  const status = String(raw.status || "").trim().toUpperCase();
  const accountStatus = String(raw.accountStatus || "").trim().toUpperCase();
  const onboardingStatus = String(raw.onboardingStatus || "").trim().toUpperCase();
  const partnershipStatus = String(raw.partnershipStatus || "").trim().toUpperCase();

  // Never include pending or rejected partnership applications
  const pendingOrRejected = new Set([
    "PENDING",
    "PENDING_APPROVAL",
    "UNDER_REVIEW",
    "REJECTED",
    "DECLINED",
    "DRAFT",
    "UNAPPROVED",
  ]);
  if (
    pendingOrRejected.has(status) ||
    pendingOrRejected.has(onboardingStatus) ||
    pendingOrRejected.has(partnershipStatus)
  ) {
    return null;
  }

  // De-affiliated / terminated / archived
  const deaffiliatedStates = new Set([
    "DE_AFFILIATED",
    "DEAFFILIATED",
    "TERMINATED",
    "REVOKED",
    "ARCHIVED",
    "DELETED",
    "INACTIVE",
  ]);
  if (
    deaffiliatedStates.has(status) ||
    deaffiliatedStates.has(partnershipStatus) ||
    deaffiliatedStates.has(onboardingStatus)
  ) {
    return "DE_AFFILIATED";
  }

  // Suspended / disabled / banned
  const suspendedStates = new Set(["SUSPENDED", "DISABLED", "BANNED", "LOCKED"]);
  if (
    suspendedStates.has(status) ||
    suspendedStates.has(accountStatus) ||
    suspendedStates.has(partnershipStatus)
  ) {
    return "SUSPENDED";
  }

  // Approved and active
  const approvedStates = new Set([
    "ACTIVE",
    "APPROVED",
    "APPROVED_ACTIVE",
    "APPROVED_AWAITING_PAYMENT",
    "ONBOARDED",
  ]);
  if (
    approvedStates.has(status) ||
    approvedStates.has(onboardingStatus) ||
    approvedStates.has(partnershipStatus)
  ) {
    return "APPROVED_ACTIVE";
  }

  return null;
}

/**
 * Projects ONLY approved safe public display fields for Build Buds.
 * Strictly strips contact emails, phone numbers, billing data, admin UIDs, and internal notes.
 */
export function projectSchoolForBuildBuds(raw: RawSchoolDoc): BuildBudsSchoolDirectoryItem | null {
  const affiliationStatus = classifySchoolAffiliationStatus(raw);
  if (!affiliationStatus) return null;

  const schoolName = sanitizePlainText(raw.name || raw.schoolName || "", 180);
  if (!schoolName) return null;

  const candidateLogo = sanitizePlainText(raw.logoUrl || raw.logo || raw.avatarUrl || "", 1024);
  const logoUrl = candidateLogo && isSafePublicHttpsUrl(candidateLogo) ? candidateLogo : null;

  return {
    schoolId: sanitizePlainText(raw.id, 128),
    schoolName,
    schoolCode: sanitizePlainText(raw.schoolCode || raw.code || "", 64) || null,
    logoUrl,
    location: {
      address: sanitizePlainText(raw.address || "", 240) || null,
      city: sanitizePlainText(raw.addressCity || raw.city || "", 120) || null,
      state: sanitizePlainText(raw.state || "", 120) || null,
    },
    affiliationStatus,
    updatedAt: normalizeIsoTimestamp(raw.updatedAt || raw.createdAt),
    sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
  };
}

export function buildSchoolsDirectoryResponse(params: {
  rawSchools: RawSchoolDoc[];
  limit?: number;
  cursor?: string | null;
  updatedSince?: string | null;
  includeInactive?: boolean;
  now?: Date;
}): BuildBudsSchoolsResponse {
  const now = params.now ?? new Date();
  const limit = Math.max(1, Math.min(100, Number(params.limit || 50)));
  const includeInactive = Boolean(params.includeInactive);
  const updatedSinceMs = params.updatedSince ? Date.parse(params.updatedSince) : NaN;
  const hasUpdatedSince = Number.isFinite(updatedSinceMs);

  const projected = params.rawSchools
    .map(projectSchoolForBuildBuds)
    .filter((item): item is BuildBudsSchoolDirectoryItem => Boolean(item))
    .filter((item) => (includeInactive ? true : item.affiliationStatus === "APPROVED_ACTIVE"))
    .filter((item) => (hasUpdatedSince ? Date.parse(item.updatedAt) >= updatedSinceMs : true))
    .sort((a, b) => a.schoolId.localeCompare(b.schoolId));

  let startIndex = 0;
  if (params.cursor) {
    const idx = projected.findIndex((s) => s.schoolId === params.cursor);
    if (idx >= 0) startIndex = idx + 1;
  }

  const page = projected.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < projected.length;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].schoolId : null;

  return {
    apiVersion: ECOSYSTEM_API_VERSION,
    contractVersion: ECOSYSTEM_CONTRACT_VERSION,
    sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
    schools: page,
    pagination: {
      limit,
      hasMore,
      nextCursor,
      returnedCount: page.length,
    },
    syncMeta: {
      updatedSince: hasUpdatedSince ? new Date(updatedSinceMs).toISOString() : null,
      includeInactive,
      generatedAt: now.toISOString(),
    },
  };
}

export interface SyncEventStore {
  getEventById?(eventId: string): Promise<EcosystemSyncEventRecord | null>;
  getEventByIdempotencyKey(idempotencyKey: string): Promise<EcosystemSyncEventRecord | null>;
  saveEvent(record: EcosystemSyncEventRecord): Promise<void>;
  listRetryableEvents(limit?: number): Promise<EcosystemSyncEventRecord[]>;
  updateIntegrationSyncState(update: {
    lastSyncAttemptAt: string;
    lastSuccessfulSyncAt?: string;
    lastSuccessfulSchoolSyncAt?: string;
    lastSyncError?: string | null;
    lastEventType?: EcosystemSyncEventType;
  }): Promise<void>;
}

export class InMemorySyncEventStore implements SyncEventStore {
  public events = new Map<string, EcosystemSyncEventRecord>();
  public byIdempotencyKey = new Map<string, string>();
  public integrationState: Record<string, unknown> = {};

  async getEventById(eventId: string): Promise<EcosystemSyncEventRecord | null> {
    return this.events.get(eventId) || null;
  }

  async getEventByIdempotencyKey(idempotencyKey: string): Promise<EcosystemSyncEventRecord | null> {
    const id = this.byIdempotencyKey.get(idempotencyKey);
    return id ? this.events.get(id) || null : null;
  }

  async saveEvent(record: EcosystemSyncEventRecord): Promise<void> {
    this.events.set(record.eventId, { ...record });
    this.byIdempotencyKey.set(record.idempotencyKey, record.eventId);
  }

  async listRetryableEvents(limit = 25): Promise<EcosystemSyncEventRecord[]> {
    return Array.from(this.events.values())
      .filter((e) => (e.status === "FAILED" || e.status === "PENDING") && e.attempts < e.maxAttempts)
      .slice(0, limit);
  }

  async updateIntegrationSyncState(update: {
    lastSyncAttemptAt: string;
    lastSuccessfulSyncAt?: string;
    lastSuccessfulSchoolSyncAt?: string;
    lastSyncError?: string | null;
    lastEventType?: EcosystemSyncEventType;
  }): Promise<void> {
    this.integrationState = { ...this.integrationState, ...update };
  }
}

export type WebhookFetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

function computeNextRetryAt(attempts: number, now: Date): string {
  const backoffSeconds = Math.min(3600, Math.max(30, Math.pow(2, Math.max(0, attempts - 1)) * 30));
  return new Date(now.getTime() + backoffSeconds * 1000).toISOString();
}

export async function dispatchSyncEventRecord(params: {
  record: EcosystemSyncEventRecord;
  store: SyncEventStore;
  fetchFn?: WebhookFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
  nonceOverride?: string;
}): Promise<EcosystemSyncEventRecord> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  // The Build Buds receiver is a stable, first-party endpoint. Keep the URL
  // overridable for staging/custom deployments, but never silently skip production
  // identity/school events just because this non-secret URL was omitted in Netlify.
  const configuredWebhookUrl = String(env.BUILD_BUDS_WEBHOOK_URL || "").trim();
  const buildBudsBaseUrl = String(
    env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com"
  ).trim().replace(/\\/+$/, "");
  const webhookUrl =
    configuredWebhookUrl ||
    `${buildBudsBaseUrl}/api/v1/integrations/jaystarbliss/webhooks`;
  const { current: webhookKey } = getBuildBudsWebhookKeys(env);
  const deliveryId = params.record.deliveryId || params.record.eventId;

  if (!webhookUrl || !webhookKey) {
    const skipped: EcosystemSyncEventRecord = {
      ...params.record,
      deliveryId,
      status: "SKIPPED_UNCONFIGURED",
      lastAttemptAt: nowIso,
      nextRetryAt: null,
      lastError: "BUILD_BUDS_WEBHOOK_SECRET is not configured.",
      updatedAt: nowIso,
    };
    await params.store.saveEvent(skipped);
    await params.store.updateIntegrationSyncState({
      lastSyncAttemptAt: nowIso,
      lastSyncError: skipped.lastError,
      lastEventType: skipped.eventType,
    });
    return skipped;
  }

  if (!isSafePublicHttpsUrl(webhookUrl, { allowHttpLocalhost: env.NODE_ENV === "test" })) {
    const nextAttempts = params.record.attempts + 1;
    const invalidUrl: EcosystemSyncEventRecord = {
      ...params.record,
      deliveryId,
      status: "FAILED",
      attempts: nextAttempts,
      lastAttemptAt: nowIso,
      nextRetryAt: nextAttempts < params.record.maxAttempts ? computeNextRetryAt(nextAttempts, now) : null,
      lastError: "Configured BUILD_BUDS_WEBHOOK_URL failed HTTPS/SSRF validation.",
      updatedAt: nowIso,
    };
    await params.store.saveEvent(invalidUrl);
    await params.store.updateIntegrationSyncState({
      lastSyncAttemptAt: nowIso,
      lastSyncError: invalidUrl.lastError,
      lastEventType: invalidUrl.eventType,
    });
    return invalidUrl;
  }

  const envelope = {
    apiVersion: ECOSYSTEM_API_VERSION,
    eventId: params.record.eventId,
    deliveryId,
    idempotencyKey: params.record.idempotencyKey,
    sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
    targetApp: params.record.targetApp,
    eventType: params.record.eventType,
    entityType: params.record.entityType,
    entityId: params.record.entityId,
    occurredAt: params.record.createdAt,
    payload: params.record.payload,
  };
  const rawBody = JSON.stringify(envelope);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const nonce = params.nonceOverride || crypto.randomBytes(16).toString("hex");
  const signature = signWebhookPayload({
    secret: webhookKey.secret,
    timestamp,
    nonce,
    eventId: params.record.eventId,
    serviceId: ECOSYSTEM_SOURCE_SYSTEM,
    keyId: webhookKey.keyId,
    rawBody,
  });

  const fetcher: WebhookFetchFn =
    params.fetchFn ||
    (async (url, init) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        return {
          ok: res.ok,
          status: res.status,
          text: () => res.text(),
        };
      } finally {
        clearTimeout(timeout);
      }
    });

  try {
    const res = await fetcher(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-JBS-API-Version": ECOSYSTEM_API_VERSION,
        "X-JBS-Service-Id": ECOSYSTEM_SOURCE_SYSTEM,
        "X-JBS-Key-Id": webhookKey.keyId,
        "X-JBS-Event": params.record.eventType,
        "X-JBS-Event-Id": envelope.eventId,
        "X-JBS-Delivery-Id": envelope.eventId,
        "X-JBS-Timestamp": timestamp,
        "X-JBS-Nonce": nonce,
        "X-JBS-Signature": signature,
        "X-Idempotency-Key": params.record.idempotencyKey,
      },
      body: rawBody,
    });

    const responseText = await res.text().catch(() => "");
    let parsedAckBody: Record<string, unknown> | null = null;
    if (responseText && responseText.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(responseText);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedAckBody = parsed as Record<string, unknown>;
        }
      } catch {
        parsedAckBody = null;
      }
    }

    const explicitlyRejected =
      parsedAckBody !== null &&
      (parsedAckBody.acknowledged === false ||
        parsedAckBody.ok === false ||
        parsedAckBody.success === false);

    if (res.ok && !explicitlyRejected) {
      const explicitlyAcknowledged = Boolean(
        parsedAckBody &&
          (parsedAckBody.acknowledged === true ||
            parsedAckBody.status === "acknowledged" ||
            parsedAckBody.synced === true)
      );
      const delivered: EcosystemSyncEventRecord = {
        ...params.record,
        deliveryId,
        status: "DELIVERED",
        attempts: params.record.attempts + 1,
        lastAttemptAt: nowIso,
        nextRetryAt: null,
        deliveredAt: nowIso,
        acknowledgedAt: explicitlyAcknowledged ? nowIso : params.record.acknowledgedAt || null,
        lastHttpStatus: res.status,
        lastError: null,
        updatedAt: nowIso,
      };
      await params.store.saveEvent(delivered);
      await params.store.updateIntegrationSyncState({
        lastSyncAttemptAt: nowIso,
        lastSuccessfulSyncAt: nowIso,
        ...(delivered.entityType === "school" ? { lastSuccessfulSchoolSyncAt: nowIso } : {}),
        lastSyncError: null,
        lastEventType: delivered.eventType,
      });
      return delivered;
    }

    const errText = sanitizePlainText(
      (parsedAckBody && typeof parsedAckBody.error === "string" ? parsedAckBody.error : responseText) || "",
      240
    );
    const nextAttempts = params.record.attempts + 1;
    const failed: EcosystemSyncEventRecord = {
      ...params.record,
      deliveryId,
      status: "FAILED",
      attempts: nextAttempts,
      lastAttemptAt: nowIso,
      nextRetryAt: nextAttempts < params.record.maxAttempts ? computeNextRetryAt(nextAttempts, now) : null,
      lastHttpStatus: res.status,
      lastError: explicitlyRejected
        ? `Build Buds webhook rejected acknowledgement (HTTP ${res.status})${errText ? `: ${errText}` : ""}`
        : `Build Buds webhook responded with HTTP ${res.status}${errText ? `: ${errText}` : ""}`,
      updatedAt: nowIso,
    };
    await params.store.saveEvent(failed);
    await params.store.updateIntegrationSyncState({
      lastSyncAttemptAt: nowIso,
      lastSyncError: failed.lastError,
      lastEventType: failed.eventType,
    });
    return failed;
  } catch (err: any) {
    const nextAttempts = params.record.attempts + 1;
    const failed: EcosystemSyncEventRecord = {
      ...params.record,
      deliveryId,
      status: "FAILED",
      attempts: nextAttempts,
      lastAttemptAt: nowIso,
      nextRetryAt: nextAttempts < params.record.maxAttempts ? computeNextRetryAt(nextAttempts, now) : null,
      lastHttpStatus: null,
      lastError: sanitizePlainText(err?.message || "Network error delivering sync webhook", 240),
      updatedAt: nowIso,
    };
    await params.store.saveEvent(failed);
    await params.store.updateIntegrationSyncState({
      lastSyncAttemptAt: nowIso,
      lastSyncError: failed.lastError,
      lastEventType: failed.eventType,
    });
    logEcosystemEvent("error", "sync_webhook_delivery_failed", {
      eventId: failed.eventId,
      deliveryId,
      eventType: failed.eventType,
      entityId: failed.entityId,
      attempts: failed.attempts,
      error: failed.lastError,
    });
    return failed;
  }
}

export async function enqueueAndDispatchSyncEvent(params: {
  eventType: EcosystemSyncEventType;
  entityType: EcosystemSyncEntityType;
  entityId: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  store: SyncEventStore;
  fetchFn?: WebhookFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
  nonceOverride?: string;
}): Promise<{ deduplicated: boolean; record: EcosystemSyncEventRecord }> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const idempotencyKey =
    params.idempotencyKey ||
    `sync_${sha256Hex(`${params.eventType}:${params.entityType}:${params.entityId}:${JSON.stringify(params.payload)}`).slice(0, 24)}`;

  const existing = await params.store.getEventByIdempotencyKey(idempotencyKey);
  if (existing && existing.status === "DELIVERED") {
    return { deduplicated: true, record: existing };
  }

  const eventId = existing?.eventId || `evt_${crypto.randomBytes(10).toString("hex")}`;
  const record: EcosystemSyncEventRecord = existing || {
    eventId,
    deliveryId: `dlv_${eventId}`,
    idempotencyKey,
    targetApp: BUILD_BUDS_APP_ID,
    eventType: params.eventType,
    entityType: params.entityType,
    entityId: params.entityId,
    payload: params.payload,
    status: "PENDING",
    attempts: 0,
    maxAttempts: 5,
    lastAttemptAt: null,
    nextRetryAt: null,
    deliveredAt: null,
    acknowledgedAt: null,
    lastHttpStatus: null,
    lastError: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await params.store.saveEvent(record);
  const delivered = await dispatchSyncEventRecord({
    record,
    store: params.store,
    fetchFn: params.fetchFn,
    env: params.env,
    now,
    nonceOverride: params.nonceOverride,
  });

  return { deduplicated: Boolean(existing), record: delivered };
}

export async function retryFailedSyncEvents(params: {
  store: SyncEventStore;
  fetchFn?: WebhookFetchFn;
  env?: NodeJS.ProcessEnv;
  limit?: number;
  now?: Date;
}): Promise<{ attempted: number; delivered: number; failed: number; records: EcosystemSyncEventRecord[] }> {
  const retryable = await params.store.listRetryableEvents(params.limit || 25);
  const results: EcosystemSyncEventRecord[] = [];
  let delivered = 0;
  let failed = 0;

  for (const record of retryable) {
    const updated = await dispatchSyncEventRecord({
      record,
      store: params.store,
      fetchFn: params.fetchFn,
      env: params.env,
      now: params.now,
    });
    results.push(updated);
    if (updated.status === "DELIVERED") delivered += 1;
    else failed += 1;
  }

  return {
    attempted: retryable.length,
    delivered,
    failed,
    records: results,
  };
}
