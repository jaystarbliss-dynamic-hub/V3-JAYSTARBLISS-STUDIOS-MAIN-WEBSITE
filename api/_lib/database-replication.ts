import { createHash, randomUUID } from "node:crypto";
import { FieldPath } from "firebase-admin/firestore";
import {
  ALL_SYNC_COLLECTIONS,
  deepEqualDocs,
  extractDocTimestampMillis,
} from "../../src/lib/databaseSync.ts";
import {
  getAdminDbForId,
  getAuthoritativePrimaryDatabaseId,
  getSecondaryReplicaDatabaseId,
  isConfiguredDatabaseId,
} from "./firebase-admin.ts";
import { buildServerStudentAccessIndexEntry } from "./student-login-compat.mjs";

export const REPLICATION_OUTBOX_COLLECTION = "replicationOutbox";
export const REPLICATION_DEAD_LETTER_COLLECTION = "replicationDeadLetter";
export const REPLICATION_STATE_COLLECTION = "replicationState";
export const REPLICATION_LOCKS_COLLECTION = "replicationLocks";
export const REPLICATION_CHECKPOINTS_COLLECTION = "replicationCheckpoints";
export const REPLICATION_CONFLICTS_COLLECTION = "replicationConflicts";

export const REPLICATION_STATE_DOC_ID = "global";
export const REPLICATION_LOCK_DOC_ID = "processor";

export const SYSTEM_REPLICATION_COLLECTIONS = new Set<string>([
  REPLICATION_OUTBOX_COLLECTION,
  REPLICATION_DEAD_LETTER_COLLECTION,
  REPLICATION_STATE_COLLECTION,
  REPLICATION_LOCKS_COLLECTION,
  REPLICATION_CHECKPOINTS_COLLECTION,
  REPLICATION_CONFLICTS_COLLECTION,
]);

export const CONFLICT_SENSITIVE_FIELDS = new Set<string>([
  "amountPaid",
  "remainingBalance",
  "balance",
  "totalPaid",
  "paymentStatus",
  "score",
  "totalScore",
  "percentage",
  "grade",
  "grades",
  "finalGrade",
  "accessCodeHash",
  "accountStatus",
  "enrollmentStatus",
  "status",
  "role",
  "isDisabled",
  "active",
]);

export type ReplicationOperation = "create" | "update" | "delete";
export type ReplicationEventStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "dead_letter"
  | "conflict";

export type ReplicationErrorCategory =
  | "quota_daily"
  | "quota_billing"
  | "quota_rate"
  | "unavailable"
  | "network"
  | "permission"
  | "validation"
  | "conflict"
  | "unknown";

export type ConflictPolicy = "primary_wins_with_audit" | "preserve_conflict_for_review";

export interface ReplicationOutboxEvent {
  eventId: string;
  dedupeKey: string;
  sourceDatabaseId: string;
  targetDatabaseId: string;
  collection: string;
  documentId: string;
  operation: ReplicationOperation;
  sourceVersion: number;
  sourceUpdatedAt: string;
  createdAt: string;
  status: ReplicationEventStatus;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: number;
  lastError: string | null;
  lastErrorCategory: ReplicationErrorCategory | null;
  completedAt: string | null;
  checksum: string | null;
  tombstone: boolean;
  actorUid?: string | null;
  reason?: string | null;
}

export interface ReplicationStateDocument {
  authoritativePrimaryDbId: string;
  secondaryReplicaDbId: string;
  paused: boolean;
  pausedReason: string | null;
  pausedAt: string | null;
  pausedByUid: string | null;
  quotaCooldownUntil: number;
  lastQuotaError: string | null;
  lastQuotaErrorCategory: ReplicationErrorCategory | null;
  lastQuotaErrorAt: string | null;
  lastEnqueuedAt: string | null;
  lastRunAt: string | null;
  lastSuccessfulReplicationAt: string | null;
  lastReconciliationAt: string | null;
  lastReconciliationSummary: Record<string, unknown> | null;
  lastBatchSummary: Record<string, unknown> | null;
  updatedAt: string;
}

export interface ReplicationErrorClassification {
  category: ReplicationErrorCategory;
  shouldHaltBatch: boolean;
  shouldPause: boolean;
  shouldDeadLetterImmediately: boolean;
  cooldownMs: number;
  sanitizedMessage: string;
}

export interface ReplicationWriteResult {
  primaryCommitted: boolean;
  replicationStatus: "synced" | "pending_replication" | "conflict" | "skipped_disabled";
  queuedEventIds: string[];
  syncedCount: number;
  pendingCount: number;
  warning: string | null;
}

export interface BatchProcessOptions {
  primaryDb: any;
  secondaryDb: any | null;
  primaryDbId?: string;
  secondaryDbId?: string;
  maxEvents?: number;
  timeBudgetMs?: number;
  leaseDurationMs?: number;
  ownerId?: string;
  conflictPolicy?: ConflictPolicy;
  ignorePause?: boolean;
  ignoreCooldown?: boolean;
  nowFn?: () => number;
}

export interface BatchProcessSummary {
  acquiredLock: boolean;
  skippedReason: string | null;
  processed: number;
  completed: number;
  skippedIdentical: number;
  deleted: number;
  retried: number;
  deadLettered: number;
  conflicts: number;
  haltedByQuota: boolean;
  haltedByUnavailable: boolean;
  haltedByTimeBudget: boolean;
  quotaCategory: ReplicationErrorCategory | null;
  durationMs: number;
  errors: string[];
}

const VALID_COLLECTION_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BATCH_SIZE = 25;
const MAX_BATCH_SIZE = 100;
const DEFAULT_TIME_BUDGET_MS = 7500;
const MAX_TIME_BUDGET_MS = 20000;
const DEFAULT_LEASE_MS = 60_000;
const RECONCILE_MAX_PAGE_SIZE = 100;

/**
 * Strips raw secrets, access codes, passwords, or JWTs from error/log text before storing in Firestore.
 */
export function redactSensitiveText(input: unknown): string {
  const raw = String(input ?? "").trim();
  if (!raw) return "";
  return raw
    .replace(/\bJBS-[A-Z0-9-]{4,}\b/gi, "[REDACTED_CODE]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]")
    .replace(
      /(accessCode|password|passcode|secret|privateKey|token|authorization)\s*[:=]\s*["']?[^\s,"'}]+["']?/gi,
      "$1=[REDACTED]"
    )
    .slice(0, 500);
}

export function classifyReplicationError(err: unknown): ReplicationErrorClassification {
  const obj = (err && typeof err === "object" ? err : {}) as Record<string, any>;
  const codeNum = typeof obj.code === "number" ? obj.code : Number.NaN;
  const codeStr = String(obj.code || "").toLowerCase();
  const rawMsg = String(obj.message || obj.details || err || "");
  const msg = rawMsg.toLowerCase();
  const sanitizedMessage = redactSensitiveText(rawMsg || codeStr || "Unknown replication error");

  if (
    msg.includes("billing") ||
    msg.includes("payment required") ||
    msg.includes("spending limit") ||
    msg.includes("account disabled")
  ) {
    return {
      category: "quota_billing",
      shouldHaltBatch: true,
      shouldPause: true,
      shouldDeadLetterImmediately: false,
      cooldownMs: 60 * 60 * 1000,
      sanitizedMessage,
    };
  }

  if (
    codeNum === 8 ||
    codeStr === "resource-exhausted" ||
    codeStr === "8" ||
    msg.includes("resource_exhausted") ||
    msg.includes("resource-exhausted") ||
    msg.includes("quota exceeded") ||
    msg.includes("daily quota") ||
    msg.includes("free tier")
  ) {
    return {
      category: "quota_daily",
      shouldHaltBatch: true,
      shouldPause: false,
      shouldDeadLetterImmediately: false,
      cooldownMs: 15 * 60 * 1000,
      sanitizedMessage,
    };
  }

  if (
    codeNum === 10 ||
    codeStr === "aborted" ||
    msg.includes("429") ||
    msg.includes("too many requests") ||
    msg.includes("rate limit") ||
    msg.includes("contention")
  ) {
    return {
      category: "quota_rate",
      shouldHaltBatch: true,
      shouldPause: false,
      shouldDeadLetterImmediately: false,
      cooldownMs: 60 * 1000,
      sanitizedMessage,
    };
  }

  if (
    codeNum === 14 ||
    codeNum === 4 ||
    codeStr === "unavailable" ||
    codeStr === "deadline-exceeded" ||
    msg.includes("unavailable") ||
    msg.includes("deadline exceeded") ||
    msg.includes("503") ||
    msg.includes("secondary database handle is unavailable")
  ) {
    return {
      category: "unavailable",
      shouldHaltBatch: true,
      shouldPause: false,
      shouldDeadLetterImmediately: false,
      cooldownMs: 2 * 60 * 1000,
      sanitizedMessage,
    };
  }

  if (
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("enotfound") ||
    msg.includes("socket hang up") ||
    msg.includes("network") ||
    msg.includes("fetch failed")
  ) {
    return {
      category: "network",
      shouldHaltBatch: true,
      shouldPause: false,
      shouldDeadLetterImmediately: false,
      cooldownMs: 60 * 1000,
      sanitizedMessage,
    };
  }

  if (
    codeNum === 7 ||
    codeNum === 16 ||
    codeStr === "permission-denied" ||
    codeStr === "unauthenticated" ||
    msg.includes("permission denied") ||
    msg.includes("insufficient permissions")
  ) {
    return {
      category: "permission",
      shouldHaltBatch: false,
      shouldPause: false,
      shouldDeadLetterImmediately: true,
      cooldownMs: 0,
      sanitizedMessage,
    };
  }

  if (
    codeNum === 3 ||
    codeStr === "invalid-argument" ||
    msg.includes("malformed") ||
    msg.includes("invalid document") ||
    msg.includes("invalid collection") ||
    msg.includes("unsupported database")
  ) {
    return {
      category: "validation",
      shouldHaltBatch: false,
      shouldPause: false,
      shouldDeadLetterImmediately: true,
      cooldownMs: 0,
      sanitizedMessage,
    };
  }

  return {
    category: "unknown",
    shouldHaltBatch: false,
    shouldPause: false,
    shouldDeadLetterImmediately: false,
    cooldownMs: 0,
    sanitizedMessage,
  };
}

function canonicalizeForHash(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === undefined) return "__undefined__";
  if (value === null) return null;
  if (typeof value === "number") return Number.isNaN(value) ? "__NaN__" : value;
  if (typeof value !== "object") return value;
  const obj = value as Record<string, any>;
  if (seen.has(obj)) return "[Circular]";
  seen.add(obj);
  if (obj instanceof Date) return { __ts: obj.getTime() };
  if (typeof obj.toMillis === "function") {
    try {
      return { __ts: obj.toMillis() };
    } catch {
      // fall through
    }
  }
  if (typeof obj.seconds === "number" && typeof obj.nanoseconds === "number" && Object.keys(obj).length <= 3) {
    return { __ts: obj.seconds * 1000 + Math.floor(obj.nanoseconds / 1e6) };
  }
  if (typeof obj._seconds === "number" && typeof obj._nanoseconds === "number" && Object.keys(obj).length <= 3) {
    return { __ts: obj._seconds * 1000 + Math.floor(obj._nanoseconds / 1e6) };
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => canonicalizeForHash(item, seen));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) {
      out[key] = canonicalizeForHash(obj[key], seen);
    }
  }
  return out;
}

export function computeDocumentChecksum(data: Record<string, any> | null | undefined): string | null {
  if (!data || typeof data !== "object") return null;
  const serialized = JSON.stringify(canonicalizeForHash(data));
  return createHash("sha256").update(serialized).digest("hex");
}

export function computeReplicationDedupeKey(input: {
  sourceDatabaseId: string;
  targetDatabaseId: string;
  collection: string;
  documentId: string;
  operation: ReplicationOperation;
  sourceVersion: number;
  checksum: string | null;
}): string {
  const payload = [
    input.sourceDatabaseId,
    input.targetDatabaseId,
    input.collection,
    input.documentId,
    input.operation,
    String(input.sourceVersion),
    input.checksum || "none",
  ].join("|");
  return createHash("sha256").update(payload).digest("hex").slice(0, 40);
}

export function validateReplicationTarget(collection: string, documentId: string): { valid: boolean; reason?: string } {
  const col = String(collection || "").trim();
  const id = String(documentId || "").trim();
  if (!col || !VALID_COLLECTION_RE.test(col)) {
    return { valid: false, reason: `Malformed or invalid collection name "${redactSensitiveText(col)}"` };
  }
  if (SYSTEM_REPLICATION_COLLECTIONS.has(col)) {
    return { valid: false, reason: `System replication collection "${col}" cannot be replicated` };
  }
  if (!id || id.length > 512 || id.includes("/")) {
    return { valid: false, reason: "Malformed document ID" };
  }
  return { valid: true };
}

export function calculateBackoffMs(attemptCount: number): number {
  const safeAttempt = Math.max(1, Math.floor(attemptCount));
  return Math.min(30 * 60 * 1000, 15_000 * Math.pow(2, safeAttempt - 1));
}

export function defaultReplicationState(
  primaryDbId: string = getAuthoritativePrimaryDatabaseId(),
  secondaryDbId: string = getSecondaryReplicaDatabaseId()
): ReplicationStateDocument {
  return {
    authoritativePrimaryDbId: primaryDbId,
    secondaryReplicaDbId: secondaryDbId,
    paused: false,
    pausedReason: null,
    pausedAt: null,
    pausedByUid: null,
    quotaCooldownUntil: 0,
    lastQuotaError: null,
    lastQuotaErrorCategory: null,
    lastQuotaErrorAt: null,
    lastEnqueuedAt: null,
    lastRunAt: null,
    lastSuccessfulReplicationAt: null,
    lastReconciliationAt: null,
    lastReconciliationSummary: null,
    lastBatchSummary: null,
    updatedAt: new Date().toISOString(),
  };
}

export async function readReplicationState(
  primaryDb: any,
  primaryDbId: string = getAuthoritativePrimaryDatabaseId(),
  secondaryDbId: string = getSecondaryReplicaDatabaseId()
): Promise<ReplicationStateDocument> {
  const fallback = defaultReplicationState(primaryDbId, secondaryDbId);
  if (!primaryDb) return fallback;
  try {
    const snap = await primaryDb.collection(REPLICATION_STATE_COLLECTION).doc(REPLICATION_STATE_DOC_ID).get();
    if (!snap.exists) return fallback;
    return {
      ...fallback,
      ...(snap.data() || {}),
      authoritativePrimaryDbId: primaryDbId,
      secondaryReplicaDbId: secondaryDbId,
    };
  } catch {
    return fallback;
  }
}

export async function patchReplicationState(
  primaryDb: any,
  patch: Partial<ReplicationStateDocument>
): Promise<void> {
  if (!primaryDb) return;
  await primaryDb
    .collection(REPLICATION_STATE_COLLECTION)
    .doc(REPLICATION_STATE_DOC_ID)
    .set(
      {
        ...patch,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
}

/**
 * Enqueues a single incremental replication event in `replicationOutbox` on the
 * authoritative primary database. Uses deterministic dedupeKey-based IDs so duplicate
 * delivery attempts remain idempotent.
 */
export async function enqueueReplicationEvent(params: {
  primaryDb: any;
  collection: string;
  documentId: string;
  operation: ReplicationOperation;
  sourceDatabaseId?: string;
  targetDatabaseId?: string;
  sourceVersion?: number;
  sourceUpdatedAt?: string;
  checksum?: string | null;
  actorUid?: string | null;
  reason?: string | null;
  maxAttempts?: number;
  nowMs?: number;
}): Promise<{ event: ReplicationOutboxEvent; deduplicated: boolean }> {
  const validation = validateReplicationTarget(params.collection, params.documentId);
  if (!validation.valid) {
    throw new Error(validation.reason || "Invalid replication target");
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const sourceDatabaseId = params.sourceDatabaseId || getAuthoritativePrimaryDatabaseId();
  const targetDatabaseId = params.targetDatabaseId || getSecondaryReplicaDatabaseId();
  if (sourceDatabaseId === targetDatabaseId) {
    throw new Error("Source and target databases must be distinct for replication.");
  }

  const sourceVersion =
    typeof params.sourceVersion === "number" && Number.isFinite(params.sourceVersion)
      ? params.sourceVersion
      : nowMs;
  const sourceUpdatedAt = params.sourceUpdatedAt || nowIso;
  const checksum = params.operation === "delete" ? null : params.checksum ?? null;
  const dedupeKey = computeReplicationDedupeKey({
    sourceDatabaseId,
    targetDatabaseId,
    collection: params.collection,
    documentId: params.documentId,
    operation: params.operation,
    sourceVersion,
    checksum,
  });

  const eventRef = params.primaryDb.collection(REPLICATION_OUTBOX_COLLECTION).doc(dedupeKey);
  const existingSnap = await eventRef.get();
  if (existingSnap.exists) {
    const existing = existingSnap.data() as ReplicationOutboxEvent;
    if (
      existing.status === "pending" ||
      existing.status === "processing" ||
      existing.status === "completed"
    ) {
      return { event: existing, deduplicated: true };
    }
  }

  const event: ReplicationOutboxEvent = {
    eventId: dedupeKey,
    dedupeKey,
    sourceDatabaseId,
    targetDatabaseId,
    collection: params.collection,
    documentId: params.documentId,
    operation: params.operation,
    sourceVersion,
    sourceUpdatedAt,
    createdAt: nowIso,
    status: "pending",
    attemptCount: 0,
    maxAttempts: Math.max(1, Math.min(10, params.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)),
    nextAttemptAt: nowMs,
    lastError: null,
    lastErrorCategory: null,
    completedAt: null,
    checksum,
    tombstone: params.operation === "delete",
    actorUid: params.actorUid ? String(params.actorUid).slice(0, 128) : null,
    reason: params.reason ? redactSensitiveText(params.reason).slice(0, 160) : null,
  };

  await eventRef.set(event);
  await patchReplicationState(params.primaryDb, {
    authoritativePrimaryDbId: sourceDatabaseId,
    secondaryReplicaDbId: targetDatabaseId,
    lastEnqueuedAt: nowIso,
  }).catch(() => undefined);

  return { event, deduplicated: false };
}

export interface ConflictDetectionResult {
  hasConflict: boolean;
  conflictingFields: string[];
  sourceUpdatedMs: number;
  targetUpdatedMs: number;
}

export function detectProtectedFieldConflict(
  sourceData: Record<string, any>,
  targetData: Record<string, any> | null | undefined,
  sourceUpdatedFallbackMs = 0
): ConflictDetectionResult {
  if (!targetData) {
    return { hasConflict: false, conflictingFields: [], sourceUpdatedMs: sourceUpdatedFallbackMs, targetUpdatedMs: 0 };
  }
  const sourceUpdatedMs = extractDocTimestampMillis(sourceData) || sourceUpdatedFallbackMs;
  const targetUpdatedMs = extractDocTimestampMillis(targetData);

  // Only flag conflict when target is strictly newer than source (>1s tolerance)
  // AND protected academic/financial/credential fields diverge.
  if (targetUpdatedMs <= sourceUpdatedMs + 1000) {
    return { hasConflict: false, conflictingFields: [], sourceUpdatedMs, targetUpdatedMs };
  }

  const conflictingFields: string[] = [];
  for (const field of CONFLICT_SENSITIVE_FIELDS) {
    if (!(field in sourceData) && !(field in targetData)) continue;
    if (!deepEqualDocs({ v: sourceData[field] }, { v: targetData[field] })) {
      conflictingFields.push(field);
    }
  }

  return {
    hasConflict: conflictingFields.length > 0,
    conflictingFields,
    sourceUpdatedMs,
    targetUpdatedMs,
  };
}

export interface SingleApplyResult {
  outcome:
    | "applied"
    | "skipped_identical"
    | "deleted"
    | "already_deleted"
    | "conflict_recorded_and_overwritten"
    | "conflict_preserved"
    | "dead_lettered";
  conflictFields?: string[];
  errorCategory?: ReplicationErrorCategory;
  errorMessage?: string;
}

/**
 * Applies a single outbox event idempotently from primaryDb to secondaryDb.
 * Always reads the authoritative document from primaryDb so stale payloads cannot
 * overwrite newer state and secrets are never duplicated inside outbox documents.
 */
export async function applySingleReplicationEvent(params: {
  primaryDb: any;
  secondaryDb: any | null;
  event: ReplicationOutboxEvent;
  conflictPolicy?: ConflictPolicy;
  nowMs?: number;
}): Promise<SingleApplyResult> {
  const { primaryDb, secondaryDb, event } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const conflictPolicy: ConflictPolicy = params.conflictPolicy || "primary_wins_with_audit";

  const validation = validateReplicationTarget(event?.collection, event?.documentId);
  if (
    !validation.valid ||
    !event?.eventId ||
    !["create", "update", "delete"].includes(String(event?.operation || ""))
  ) {
    const reason = validation.reason || "Malformed replication event payload";
    await moveEventToDeadLetter(primaryDb, event, "validation", reason, nowIso);
    return { outcome: "dead_lettered", errorCategory: "validation", errorMessage: reason };
  }

  if (!secondaryDb) {
    throw new Error("Secondary database handle is unavailable.");
  }

  const primaryRef = primaryDb.collection(event.collection).doc(event.documentId);
  const secondaryRef = secondaryDb.collection(event.collection).doc(event.documentId);

  if (event.operation === "delete" || event.tombstone) {
    const targetSnap = await secondaryRef.get();
    if (!targetSnap.exists) {
      await markEventCompleted(primaryDb, event.eventId, nowIso);
      return { outcome: "already_deleted" };
    }
    await secondaryRef.delete();
    await markEventCompleted(primaryDb, event.eventId, nowIso);
    return { outcome: "deleted" };
  }

  const sourceSnap = await primaryRef.get();
  if (!sourceSnap.exists) {
    // Primary doc was deleted before replication ran: propagate deletion cleanly.
    const targetSnap = await secondaryRef.get();
    if (targetSnap.exists) {
      await secondaryRef.delete();
      await markEventCompleted(primaryDb, event.eventId, nowIso);
      return { outcome: "deleted" };
    }
    await markEventCompleted(primaryDb, event.eventId, nowIso);
    return { outcome: "already_deleted" };
  }

  const sourceData = (sourceSnap.data() || {}) as Record<string, any>;
  const targetSnap = await secondaryRef.get();
  const targetData = targetSnap.exists ? ((targetSnap.data() || {}) as Record<string, any>) : null;

  if (targetData && deepEqualDocs(sourceData, targetData)) {
    await markEventCompleted(primaryDb, event.eventId, nowIso);
    return { outcome: "skipped_identical" };
  }

  const conflict = detectProtectedFieldConflict(
    sourceData,
    targetData,
    Date.parse(event.sourceUpdatedAt || "") || event.sourceVersion || 0
  );

  if (conflict.hasConflict) {
    const conflictId = `${event.collection}__${event.documentId}__${event.eventId.slice(0, 12)}`;
    await primaryDb
      .collection(REPLICATION_CONFLICTS_COLLECTION)
      .doc(conflictId)
      .set({
        conflictId,
        eventId: event.eventId,
        collection: event.collection,
        documentId: event.documentId,
        sourceDatabaseId: event.sourceDatabaseId,
        targetDatabaseId: event.targetDatabaseId,
        conflictingFields: conflict.conflictingFields,
        sourceUpdatedAt: conflict.sourceUpdatedMs ? new Date(conflict.sourceUpdatedMs).toISOString() : null,
        targetUpdatedAt: conflict.targetUpdatedMs ? new Date(conflict.targetUpdatedMs).toISOString() : null,
        policyApplied: conflictPolicy,
        resolved: conflictPolicy === "primary_wins_with_audit",
        detectedAt: nowIso,
      });

    if (conflictPolicy === "preserve_conflict_for_review") {
      await primaryDb
        .collection(REPLICATION_OUTBOX_COLLECTION)
        .doc(event.eventId)
        .set(
          {
            status: "conflict",
            lastError: `Conflict on protected fields: ${conflict.conflictingFields.join(", ")}`,
            lastErrorCategory: "conflict",
            updatedAt: nowIso,
          },
          { merge: true }
        );
      return { outcome: "conflict_preserved", conflictFields: conflict.conflictingFields };
    }

    await secondaryRef.set(sourceData);
    await markEventCompleted(primaryDb, event.eventId, nowIso);
    return { outcome: "conflict_recorded_and_overwritten", conflictFields: conflict.conflictingFields };
  }

  // Exact authoritative replacement (non-merge) so field deletions propagate faithfully.
  await secondaryRef.set(sourceData);
  await markEventCompleted(primaryDb, event.eventId, nowIso);
  return { outcome: "applied" };
}

async function markEventCompleted(primaryDb: any, eventId: string, nowIso: string): Promise<void> {
  await primaryDb
    .collection(REPLICATION_OUTBOX_COLLECTION)
    .doc(eventId)
    .set(
      {
        status: "completed",
        completedAt: nowIso,
        lastError: null,
        lastErrorCategory: null,
      },
      { merge: true }
    );
}

async function moveEventToDeadLetter(
  primaryDb: any,
  event: Partial<ReplicationOutboxEvent>,
  category: ReplicationErrorCategory,
  sanitizedError: string,
  nowIso: string
): Promise<void> {
  const safeId = String(event?.eventId || randomUUID()).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
  await primaryDb
    .collection(REPLICATION_DEAD_LETTER_COLLECTION)
    .doc(safeId)
    .set({
      eventId: safeId,
      collection: redactSensitiveText(event?.collection || "unknown"),
      documentId: redactSensitiveText(event?.documentId || "unknown"),
      operation: event?.operation || "unknown",
      sourceDatabaseId: event?.sourceDatabaseId || getAuthoritativePrimaryDatabaseId(),
      targetDatabaseId: event?.targetDatabaseId || getSecondaryReplicaDatabaseId(),
      attemptCount: Number(event?.attemptCount || 0) + 1,
      lastError: redactSensitiveText(sanitizedError),
      lastErrorCategory: category,
      deadLetteredAt: nowIso,
      originalCreatedAt: event?.createdAt || nowIso,
    });

  if (event?.eventId) {
    await primaryDb
      .collection(REPLICATION_OUTBOX_COLLECTION)
      .doc(event.eventId)
      .set(
        {
          status: "dead_letter",
          attemptCount: Number(event.attemptCount || 0) + 1,
          lastError: redactSensitiveText(sanitizedError),
          lastErrorCategory: category,
        },
        { merge: true }
      )
      .catch(() => undefined);
  }
}

export interface PrimaryWriteItem {
  collection: string;
  documentId: string;
  operation: ReplicationOperation;
  data?: Record<string, any>;
  merge?: boolean;
  reason?: string;
}

/**
 * Authoritative primary write + outbox enqueue + bounded fast-path single-doc replication.
 *
 * Guarantees:
 * - Primary write failure ALWAYS throws (never hidden or swallowed).
 * - Successful primary write ALWAYS enqueues durable outbox events for incremental catch-up.
 * - If secondary is available and not paused/in quota cooldown, attempts immediate bounded replication.
 * - If secondary fails (unavailable, quota, timeout), primary stays committed, outbox retains pending
 *   events with backoff/cooldown, and honest `replicationStatus: "pending_replication"` is returned.
 */
export async function commitPrimaryAndReplicate(params: {
  primaryDb?: any;
  secondaryDb?: any | null;
  primaryDbId?: string;
  secondaryDbId?: string;
  items: PrimaryWriteItem[];
  actorUid?: string | null;
  conflictPolicy?: ConflictPolicy;
  skipFastPath?: boolean;
  nowMs?: number;
}): Promise<ReplicationWriteResult> {
  const primaryDbId = params.primaryDbId || getAuthoritativePrimaryDatabaseId();
  const secondaryDbId = params.secondaryDbId || getSecondaryReplicaDatabaseId();
  const primaryDb = params.primaryDb ?? getAdminDbForId(primaryDbId);
  const secondaryDb =
    params.secondaryDb !== undefined ? params.secondaryDb : getAdminDbForId(secondaryDbId);

  if (!primaryDb) {
    throw new Error(`Authoritative primary database "${primaryDbId}" is unavailable.`);
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 1. Validate all target items before committing anything
  for (const item of params.items) {
    const v = validateReplicationTarget(item.collection, item.documentId);
    if (!v.valid) {
      throw new Error(v.reason || "Invalid replication write target");
    }
  }

  // 2. Commit authoritatively to primary DB (fails loudly if primary fails)
  for (const item of params.items) {
    const ref = primaryDb.collection(item.collection).doc(item.documentId);
    if (item.operation === "delete") {
      await ref.delete();
    } else {
      await ref.set(item.data || {}, item.merge ? { merge: true } : undefined);
    }
  }

  // 3. Enqueue durable outbox events on primary
  const queuedEvents: ReplicationOutboxEvent[] = [];
  for (let i = 0; i < params.items.length; i++) {
    const item = params.items[i];
    const { event } = await enqueueReplicationEvent({
      primaryDb,
      collection: item.collection,
      documentId: item.documentId,
      operation: item.operation,
      sourceDatabaseId: primaryDbId,
      targetDatabaseId: secondaryDbId,
      sourceVersion: nowMs + i,
      sourceUpdatedAt: nowIso,
      checksum: item.operation === "delete" ? null : computeDocumentChecksum(item.data),
      actorUid: params.actorUid,
      reason: item.reason,
      nowMs,
    });
    queuedEvents.push(event);
  }

  if (params.skipFastPath) {
    return {
      primaryCommitted: true,
      replicationStatus: "pending_replication",
      queuedEventIds: queuedEvents.map((e) => e.eventId),
      syncedCount: 0,
      pendingCount: queuedEvents.length,
      warning: "Primary record saved. Replica sync queued for background processing.",
    };
  }

  // 4. Respect pause / quota cooldown before attempting fast-path secondary apply
  const state = await readReplicationState(primaryDb, primaryDbId, secondaryDbId);
  if (state.paused) {
    return {
      primaryCommitted: true,
      replicationStatus: "pending_replication",
      queuedEventIds: queuedEvents.map((e) => e.eventId),
      syncedCount: 0,
      pendingCount: queuedEvents.length,
      warning: "Saved to primary database. Replication is currently paused; change is queued for catch-up.",
    };
  }
  if (state.quotaCooldownUntil > nowMs) {
    return {
      primaryCommitted: true,
      replicationStatus: "pending_replication",
      queuedEventIds: queuedEvents.map((e) => e.eventId),
      syncedCount: 0,
      pendingCount: queuedEvents.length,
      warning: "Saved to primary database. Replica is in quota cooldown; change is queued for later sync.",
    };
  }
  if (!secondaryDb) {
    return {
      primaryCommitted: true,
      replicationStatus: "pending_replication",
      queuedEventIds: queuedEvents.map((e) => e.eventId),
      syncedCount: 0,
      pendingCount: queuedEvents.length,
      warning: "Saved to primary database. Standby replica is currently unavailable; change is queued for catch-up.",
    };
  }

  // 5. Fast-path bounded apply to secondary replica
  let syncedCount = 0;
  let conflictCount = 0;
  let lastWarning: string | null = null;

  for (const event of queuedEvents) {
    try {
      const res = await applySingleReplicationEvent({
        primaryDb,
        secondaryDb,
        event,
        conflictPolicy: params.conflictPolicy,
        nowMs,
      });
      if (res.outcome === "conflict_preserved") {
        conflictCount += 1;
        lastWarning = "Primary saved, but replica conflict requires administrator review.";
      } else {
        syncedCount += 1;
      }
    } catch (err) {
      const classified = classifyReplicationError(err);
      const nextAttemptAt = nowMs + Math.max(classified.cooldownMs, calculateBackoffMs(1));
      await primaryDb
        .collection(REPLICATION_OUTBOX_COLLECTION)
        .doc(event.eventId)
        .set(
          {
            status: "pending",
            attemptCount: 1,
            nextAttemptAt,
            lastError: classified.sanitizedMessage,
            lastErrorCategory: classified.category,
          },
          { merge: true }
        )
        .catch(() => undefined);

      if (classified.category.startsWith("quota_")) {
        await patchReplicationState(primaryDb, {
          quotaCooldownUntil: nowMs + classified.cooldownMs,
          lastQuotaError: classified.sanitizedMessage,
          lastQuotaErrorCategory: classified.category,
          lastQuotaErrorAt: nowIso,
          ...(classified.shouldPause
            ? { paused: true, pausedReason: "Auto-paused due to replica billing/quota error", pausedAt: nowIso }
            : {}),
        }).catch(() => undefined);
      }

      lastWarning =
        classified.category.startsWith("quota_")
          ? "Saved to primary database. Replica quota limit reached; change is queued for catch-up."
          : "Saved to primary database. Replica sync is pending background retry.";
      break;
    }
  }

  if (syncedCount > 0) {
    await patchReplicationState(primaryDb, {
      lastSuccessfulReplicationAt: nowIso,
    }).catch(() => undefined);
  }

  const pendingCount = queuedEvents.length - syncedCount - conflictCount;
  const replicationStatus =
    conflictCount > 0 ? "conflict" : pendingCount > 0 ? "pending_replication" : "synced";

  return {
    primaryCommitted: true,
    replicationStatus,
    queuedEventIds: queuedEvents.map((e) => e.eventId),
    syncedCount,
    pendingCount,
    warning: lastWarning,
  };
}

/**
 * Convenience wrapper to enqueue & fast-path replicate documents that were already
 * committed to primaryDb (e.g. inside an existing complex endpoint).
 */
export async function replicateAlreadyCommittedPrimaryItems(params: {
  primaryDb?: any;
  secondaryDb?: any | null;
  primaryDbId?: string;
  secondaryDbId?: string;
  items: Array<{
    collection: string;
    documentId: string;
    operation: ReplicationOperation;
    checksum?: string | null;
    reason?: string;
  }>;
  actorUid?: string | null;
  conflictPolicy?: ConflictPolicy;
  skipFastPath?: boolean;
  nowMs?: number;
}): Promise<ReplicationWriteResult> {
  const primaryDbId = params.primaryDbId || getAuthoritativePrimaryDatabaseId();
  const secondaryDbId = params.secondaryDbId || getSecondaryReplicaDatabaseId();
  const primaryDb = params.primaryDb ?? getAdminDbForId(primaryDbId);
  const secondaryDb =
    params.secondaryDb !== undefined ? params.secondaryDb : getAdminDbForId(secondaryDbId);

  if (!primaryDb) {
    return {
      primaryCommitted: false,
      replicationStatus: "skipped_disabled",
      queuedEventIds: [],
      syncedCount: 0,
      pendingCount: 0,
      warning: "Primary database handle unavailable for replication enqueue.",
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const queuedEvents: ReplicationOutboxEvent[] = [];

  for (let i = 0; i < params.items.length; i++) {
    const item = params.items[i];
    const { event } = await enqueueReplicationEvent({
      primaryDb,
      collection: item.collection,
      documentId: item.documentId,
      operation: item.operation,
      sourceDatabaseId: primaryDbId,
      targetDatabaseId: secondaryDbId,
      sourceVersion: nowMs + i,
      sourceUpdatedAt: nowIso,
      checksum: item.checksum ?? null,
      actorUid: params.actorUid,
      reason: item.reason,
      nowMs,
    });
    queuedEvents.push(event);
  }

  if (params.skipFastPath) {
    return {
      primaryCommitted: true,
      replicationStatus: "pending_replication",
      queuedEventIds: queuedEvents.map((e) => e.eventId),
      syncedCount: 0,
      pendingCount: queuedEvents.length,
      warning: null,
    };
  }

  const state = await readReplicationState(primaryDb, primaryDbId, secondaryDbId);
  if (state.paused || state.quotaCooldownUntil > nowMs || !secondaryDb) {
    return {
      primaryCommitted: true,
      replicationStatus: "pending_replication",
      queuedEventIds: queuedEvents.map((e) => e.eventId),
      syncedCount: 0,
      pendingCount: queuedEvents.length,
      warning: state.paused
        ? "Replication is paused; change queued in outbox."
        : !secondaryDb
          ? "Standby replica unavailable; change queued in outbox."
          : "Replica in quota cooldown; change queued in outbox.",
    };
  }

  let syncedCount = 0;
  let conflictCount = 0;
  let warning: string | null = null;

  for (const event of queuedEvents) {
    try {
      const res = await applySingleReplicationEvent({
        primaryDb,
        secondaryDb,
        event,
        conflictPolicy: params.conflictPolicy,
        nowMs,
      });
      if (res.outcome === "conflict_preserved") {
        conflictCount += 1;
        warning = "Replica conflict recorded for admin review.";
      } else {
        syncedCount += 1;
      }
    } catch (err) {
      const classified = classifyReplicationError(err);
      await primaryDb
        .collection(REPLICATION_OUTBOX_COLLECTION)
        .doc(event.eventId)
        .set(
          {
            status: "pending",
            attemptCount: 1,
            nextAttemptAt: nowMs + Math.max(classified.cooldownMs, calculateBackoffMs(1)),
            lastError: classified.sanitizedMessage,
            lastErrorCategory: classified.category,
          },
          { merge: true }
        )
        .catch(() => undefined);

      if (classified.category.startsWith("quota_")) {
        await patchReplicationState(primaryDb, {
          quotaCooldownUntil: nowMs + classified.cooldownMs,
          lastQuotaError: classified.sanitizedMessage,
          lastQuotaErrorCategory: classified.category,
          lastQuotaErrorAt: nowIso,
          ...(classified.shouldPause
            ? { paused: true, pausedReason: "Auto-paused on replica billing/quota error", pausedAt: nowIso }
            : {}),
        }).catch(() => undefined);
      }
      warning = "Primary saved; replica catch-up queued.";
      break;
    }
  }

  if (syncedCount > 0) {
    await patchReplicationState(primaryDb, { lastSuccessfulReplicationAt: nowIso }).catch(() => undefined);
  }

  const pendingCount = queuedEvents.length - syncedCount - conflictCount;
  return {
    primaryCommitted: true,
    replicationStatus:
      conflictCount > 0 ? "conflict" : pendingCount > 0 ? "pending_replication" : "synced",
    queuedEventIds: queuedEvents.map((e) => e.eventId),
    syncedCount,
    pendingCount,
    warning,
  };
}

/**
 * Acquires a transactional lease lock in `replicationLocks/processor`.
 * Safely steals expired leases from interrupted/crashed workers.
 */
async function acquireProcessorLease(
  primaryDb: any,
  ownerId: string,
  leaseDurationMs: number,
  nowMs: number
): Promise<boolean> {
  const lockRef = primaryDb.collection(REPLICATION_LOCKS_COLLECTION).doc(REPLICATION_LOCK_DOC_ID);
  const leaseUntil = nowMs + leaseDurationMs;

  if (typeof primaryDb.runTransaction === "function") {
    return primaryDb.runTransaction(async (tx: any) => {
      const snap = await tx.get(lockRef);
      if (snap.exists) {
        const data = snap.data() || {};
        const existingUntil = Number(data.leaseUntil || 0);
        if (existingUntil > nowMs && data.ownerId && data.ownerId !== ownerId) {
          return false;
        }
      }
      tx.set(lockRef, {
        ownerId,
        acquiredAt: new Date(nowMs).toISOString(),
        leaseUntil,
      });
      return true;
    });
  }

  // Fallback for minimal mock DBs without runTransaction
  const snap = await lockRef.get();
  if (snap.exists) {
    const data = snap.data() || {};
    if (Number(data.leaseUntil || 0) > nowMs && data.ownerId && data.ownerId !== ownerId) {
      return false;
    }
  }
  await lockRef.set({
    ownerId,
    acquiredAt: new Date(nowMs).toISOString(),
    leaseUntil,
  });
  return true;
}

async function releaseProcessorLease(primaryDb: any, ownerId: string): Promise<void> {
  try {
    const lockRef = primaryDb.collection(REPLICATION_LOCKS_COLLECTION).doc(REPLICATION_LOCK_DOC_ID);
    const snap = await lockRef.get();
    if (snap.exists && snap.data()?.ownerId === ownerId) {
      await lockRef.set({ ownerId: null, leaseUntil: 0, releasedAt: new Date().toISOString() }, { merge: true });
    }
  } catch {
    // Lease will expire naturally after leaseDurationMs
  }
}

async function fetchDuePendingOutboxEvents(
  primaryDb: any,
  maxEvents: number,
  nowMs: number
): Promise<ReplicationOutboxEvent[]> {
  const col = primaryDb.collection(REPLICATION_OUTBOX_COLLECTION);
  try {
    const snap = await col
      .where("status", "==", "pending")
      .where("nextAttemptAt", "<=", nowMs)
      .orderBy("nextAttemptAt", "asc")
      .limit(maxEvents)
      .get();
    return (snap.docs || []).map((d: any) => ({ eventId: d.id, ...(d.data() || {}) }));
  } catch {
    // Fallback before composite index finishes building: bounded pending query + in-memory filter
    const snap = await col.where("status", "==", "pending").limit(Math.min(200, maxEvents * 3)).get();
    const all = (snap.docs || []).map((d: any) => ({ eventId: d.id, ...(d.data() || {}) })) as ReplicationOutboxEvent[];
    return all
      .filter((e) => Number(e.nextAttemptAt || 0) <= nowMs)
      .sort((a, b) => Number(a.nextAttemptAt || 0) - Number(b.nextAttemptAt || 0))
      .slice(0, maxEvents);
  }
}

/**
 * Bounded, lease-locked outbox batch processor with time budget, exponential backoff,
 * dead-letter routing, and immediate quota circuit-breaker.
 */
export async function processReplicationOutboxBatch(
  options: BatchProcessOptions
): Promise<BatchProcessSummary> {
  const nowFn = options.nowFn ?? Date.now;
  const startMs = nowFn();
  const maxEvents = Math.max(1, Math.min(MAX_BATCH_SIZE, options.maxEvents ?? DEFAULT_BATCH_SIZE));
  const timeBudgetMs = Math.max(500, Math.min(MAX_TIME_BUDGET_MS, options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS));
  const leaseDurationMs = Math.max(10_000, options.leaseDurationMs ?? DEFAULT_LEASE_MS);
  const ownerId = options.ownerId || `worker_${randomUUID().slice(0, 12)}`;
  const primaryDbId = options.primaryDbId || getAuthoritativePrimaryDatabaseId();
  const secondaryDbId = options.secondaryDbId || getSecondaryReplicaDatabaseId();

  const summary: BatchProcessSummary = {
    acquiredLock: false,
    skippedReason: null,
    processed: 0,
    completed: 0,
    skippedIdentical: 0,
    deleted: 0,
    retried: 0,
    deadLettered: 0,
    conflicts: 0,
    haltedByQuota: false,
    haltedByUnavailable: false,
    haltedByTimeBudget: false,
    quotaCategory: null,
    durationMs: 0,
    errors: [],
  };

  if (!options.primaryDb) {
    summary.skippedReason = "Authoritative primary database unavailable";
    summary.durationMs = Math.max(0, nowFn() - startMs);
    return summary;
  }

  const state = await readReplicationState(options.primaryDb, primaryDbId, secondaryDbId);
  if (state.paused && !options.ignorePause) {
    summary.skippedReason = state.pausedReason || "Replication is paused";
    summary.durationMs = Math.max(0, nowFn() - startMs);
    return summary;
  }

  if (state.quotaCooldownUntil > startMs && !options.ignoreCooldown) {
    summary.skippedReason = `Quota cooldown active until ${new Date(state.quotaCooldownUntil).toISOString()}`;
    summary.durationMs = Math.max(0, nowFn() - startMs);
    return summary;
  }

  const acquired = await acquireProcessorLease(options.primaryDb, ownerId, leaseDurationMs, startMs);
  if (!acquired) {
    summary.skippedReason = "Another replication worker currently holds the active lease";
    summary.durationMs = Math.max(0, nowFn() - startMs);
    return summary;
  }
  summary.acquiredLock = true;

  try {
    const events = await fetchDuePendingOutboxEvents(options.primaryDb, maxEvents, startMs);
    if (events.length === 0) {
      await patchReplicationState(options.primaryDb, {
        lastRunAt: new Date(nowFn()).toISOString(),
        lastBatchSummary: { ...summary, processed: 0 },
      }).catch(() => undefined);
      summary.durationMs = Math.max(0, nowFn() - startMs);
      return summary;
    }

    for (const event of events) {
      const currentMs = nowFn();
      if (currentMs - startMs >= timeBudgetMs) {
        summary.haltedByTimeBudget = true;
        break;
      }

      const eventRef = options.primaryDb.collection(REPLICATION_OUTBOX_COLLECTION).doc(event.eventId);
      await eventRef.set({ status: "processing" }, { merge: true }).catch(() => undefined);

      summary.processed += 1;
      try {
        const result = await applySingleReplicationEvent({
          primaryDb: options.primaryDb,
          secondaryDb: options.secondaryDb,
          event,
          conflictPolicy: options.conflictPolicy,
          nowMs: currentMs,
        });

        if (result.outcome === "applied" || result.outcome === "conflict_recorded_and_overwritten") {
          summary.completed += 1;
          if (result.outcome === "conflict_recorded_and_overwritten") summary.conflicts += 1;
        } else if (result.outcome === "skipped_identical") {
          summary.completed += 1;
          summary.skippedIdentical += 1;
        } else if (result.outcome === "deleted" || result.outcome === "already_deleted") {
          summary.completed += 1;
          summary.deleted += 1;
        } else if (result.outcome === "conflict_preserved") {
          summary.conflicts += 1;
        } else if (result.outcome === "dead_lettered") {
          summary.deadLettered += 1;
        }
      } catch (err) {
        const classified = classifyReplicationError(err);
        const errNowMs = nowFn();
        const errNowIso = new Date(errNowMs).toISOString();
        const nextAttemptCount = Number(event.attemptCount || 0) + 1;
        const maxAttempts = Number(event.maxAttempts || DEFAULT_MAX_ATTEMPTS);
        summary.errors.push(`${event.collection}/${event.documentId}: ${classified.sanitizedMessage}`);

        if (classified.shouldDeadLetterImmediately || nextAttemptCount >= maxAttempts) {
          await moveEventToDeadLetter(
            options.primaryDb,
            { ...event, attemptCount: Number(event.attemptCount || 0) },
            classified.category,
            classified.sanitizedMessage,
            errNowIso
          );
          summary.deadLettered += 1;
          continue;
        }

        const backoff = Math.max(classified.cooldownMs, calculateBackoffMs(nextAttemptCount));
        await eventRef.set(
          {
            status: "pending",
            attemptCount: nextAttemptCount,
            nextAttemptAt: errNowMs + backoff,
            lastError: classified.sanitizedMessage,
            lastErrorCategory: classified.category,
          },
          { merge: true }
        );
        summary.retried += 1;

        if (classified.category.startsWith("quota_")) {
          summary.haltedByQuota = true;
          summary.quotaCategory = classified.category;
          await patchReplicationState(options.primaryDb, {
            quotaCooldownUntil: errNowMs + classified.cooldownMs,
            lastQuotaError: classified.sanitizedMessage,
            lastQuotaErrorCategory: classified.category,
            lastQuotaErrorAt: errNowIso,
            ...(classified.shouldPause
              ? { paused: true, pausedReason: "Auto-paused on billing/quota error", pausedAt: errNowIso }
              : {}),
          }).catch(() => undefined);
          break;
        }

        if (classified.shouldHaltBatch) {
          summary.haltedByUnavailable = true;
          break;
        }
      }
    }

    const endIso = new Date(nowFn()).toISOString();
    summary.durationMs = Math.max(0, nowFn() - startMs);
    await patchReplicationState(options.primaryDb, {
      lastRunAt: endIso,
      ...(summary.completed > 0 ? { lastSuccessfulReplicationAt: endIso } : {}),
      lastBatchSummary: {
        processed: summary.processed,
        completed: summary.completed,
        skippedIdentical: summary.skippedIdentical,
        deleted: summary.deleted,
        retried: summary.retried,
        deadLettered: summary.deadLettered,
        conflicts: summary.conflicts,
        haltedByQuota: summary.haltedByQuota,
        haltedByTimeBudget: summary.haltedByTimeBudget,
      },
    }).catch(() => undefined);

    return summary;
  } finally {
    await releaseProcessorLease(options.primaryDb, ownerId);
  }
}

async function safeCountQuery(queryRef: any): Promise<number> {
  if (!queryRef) return 0;
  try {
    if (typeof queryRef.count === "function") {
      const agg = await queryRef.count().get();
      const val = agg?.data?.()?.count;
      if (typeof val === "number") return val;
    }
  } catch {
    // Fall back to bounded select("__name__") if count() unavailable in mock/emulator
  }
  try {
    const bounded = typeof queryRef.limit === "function" ? queryRef.limit(500) : queryRef;
    const snap = await bounded.get();
    return Array.isArray(snap?.docs) ? snap.docs.length : 0;
  } catch {
    return 0;
  }
}

async function probeDatabaseConnectivity(db: any): Promise<{
  available: boolean;
  error: string | null;
  errorCategory: ReplicationErrorCategory | null;
}> {
  if (!db) {
    return {
      available: false,
      error: "Database handle not initialized",
      errorCategory: "unavailable",
    };
  }
  try {
    await db.collection("settings").doc("global").get();
    return { available: true, error: null, errorCategory: null };
  } catch (err) {
    const classified = classifyReplicationError(err);
    return {
      available: false,
      error: classified.sanitizedMessage,
      errorCategory: classified.category,
    };
  }
}

export interface ReplicationHealthSnapshot {
  authoritativePrimaryDbId: string;
  secondaryReplicaDbId: string;
  primary: { available: boolean; error: string | null; errorCategory: ReplicationErrorCategory | null };
  secondary: { available: boolean; error: string | null; errorCategory: ReplicationErrorCategory | null };
  paused: boolean;
  pausedReason: string | null;
  quotaCooldownUntil: number;
  inQuotaCooldown: boolean;
  lastQuotaError: string | null;
  lastQuotaErrorCategory: ReplicationErrorCategory | null;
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
}

/**
 * Lightweight, read-efficient health summary.
 * NEVER scans user collections; uses single-doc reads and count() aggregations only.
 */
export async function getReplicationHealth(params: {
  primaryDb: any;
  secondaryDb: any | null;
  primaryDbId?: string;
  secondaryDbId?: string;
  nowMs?: number;
}): Promise<ReplicationHealthSnapshot> {
  const nowMs = params.nowMs ?? Date.now();
  const primaryDbId = params.primaryDbId || getAuthoritativePrimaryDatabaseId();
  const secondaryDbId = params.secondaryDbId || getSecondaryReplicaDatabaseId();

  const [primaryProbe, secondaryProbe, state] = await Promise.all([
    probeDatabaseConnectivity(params.primaryDb),
    probeDatabaseConnectivity(params.secondaryDb),
    readReplicationState(params.primaryDb, primaryDbId, secondaryDbId),
  ]);

  let pending = 0;
  let processing = 0;
  let failed = 0;
  let conflict = 0;
  let deadLetter = 0;
  let unresolvedConflicts = 0;
  let oldestPendingCreatedAt: string | null = null;
  let activeLease = { active: false, ownerId: null as string | null, leaseUntil: 0 };

  if (params.primaryDb && primaryProbe.available) {
    const outboxCol = params.primaryDb.collection(REPLICATION_OUTBOX_COLLECTION);
    const deadCol = params.primaryDb.collection(REPLICATION_DEAD_LETTER_COLLECTION);
    const conflictsCol = params.primaryDb.collection(REPLICATION_CONFLICTS_COLLECTION);

    const [pCount, procCount, fCount, cCount, dlCount, uConfCount, lockSnap] = await Promise.all([
      safeCountQuery(outboxCol.where("status", "==", "pending")),
      safeCountQuery(outboxCol.where("status", "==", "processing")),
      safeCountQuery(outboxCol.where("status", "==", "failed")),
      safeCountQuery(outboxCol.where("status", "==", "conflict")),
      safeCountQuery(deadCol),
      safeCountQuery(conflictsCol.where("resolved", "==", false)),
      params.primaryDb
        .collection(REPLICATION_LOCKS_COLLECTION)
        .doc(REPLICATION_LOCK_DOC_ID)
        .get()
        .catch(() => null),
    ]);

    pending = pCount;
    processing = procCount;
    failed = fCount;
    conflict = cCount;
    deadLetter = dlCount;
    unresolvedConflicts = uConfCount;

    if (lockSnap?.exists) {
      const lockData = lockSnap.data() || {};
      const leaseUntil = Number(lockData.leaseUntil || 0);
      activeLease = {
        active: leaseUntil > nowMs && Boolean(lockData.ownerId),
        ownerId: lockData.ownerId || null,
        leaseUntil,
      };
    }

    if (pending > 0) {
      try {
        const oldestSnap = await outboxCol
          .where("status", "==", "pending")
          .orderBy("createdAt", "asc")
          .limit(1)
          .get();
        const first = oldestSnap.docs?.[0]?.data?.();
        if (first?.createdAt) oldestPendingCreatedAt = String(first.createdAt);
      } catch {
        // Fallback before composite index deploys: bounded small peek
        try {
          const sampleSnap = await outboxCol.where("status", "==", "pending").limit(25).get();
          const createdDates = (sampleSnap.docs || [])
            .map((d: any) => String(d.data()?.createdAt || ""))
            .filter(Boolean)
            .sort();
          oldestPendingCreatedAt = createdDates[0] || null;
        } catch {
          // ignore
        }
      }
    }
  }

  const oldestMs = oldestPendingCreatedAt ? Date.parse(oldestPendingCreatedAt) : 0;
  const replicationLagMs = oldestMs > 0 && nowMs > oldestMs ? nowMs - oldestMs : 0;

  return {
    authoritativePrimaryDbId: primaryDbId,
    secondaryReplicaDbId: secondaryDbId,
    primary: primaryProbe,
    secondary: secondaryProbe,
    paused: Boolean(state.paused),
    pausedReason: state.pausedReason || null,
    quotaCooldownUntil: Number(state.quotaCooldownUntil || 0),
    inQuotaCooldown: Number(state.quotaCooldownUntil || 0) > nowMs,
    lastQuotaError: state.lastQuotaError || null,
    lastQuotaErrorCategory: state.lastQuotaErrorCategory || null,
    lastQuotaErrorAt: state.lastQuotaErrorAt || null,
    lastEnqueuedAt: state.lastEnqueuedAt || null,
    lastRunAt: state.lastRunAt || null,
    lastSuccessfulReplicationAt: state.lastSuccessfulReplicationAt || null,
    lastReconciliationAt: state.lastReconciliationAt || null,
    lastReconciliationSummary: state.lastReconciliationSummary || null,
    counts: {
      pending,
      processing,
      failed,
      conflict,
      deadLetter,
      unresolvedConflicts,
    },
    oldestPendingCreatedAt,
    replicationLagMs,
    activeLease,
    checkedAt: new Date(nowMs).toISOString(),
  };
}

export async function setReplicationPaused(params: {
  primaryDb: any;
  paused: boolean;
  reason?: string | null;
  actorUid?: string | null;
  clearCooldown?: boolean;
}): Promise<ReplicationStateDocument> {
  const nowIso = new Date().toISOString();
  await patchReplicationState(params.primaryDb, {
    paused: params.paused,
    pausedReason: params.paused ? redactSensitiveText(params.reason || "Paused by Super Admin") : null,
    pausedAt: params.paused ? nowIso : null,
    pausedByUid: params.paused ? params.actorUid || null : null,
    ...(params.clearCooldown ? { quotaCooldownUntil: 0 } : {}),
  });
  return readReplicationState(params.primaryDb);
}

export async function retryFailedReplicationEvents(params: {
  primaryDb: any;
  limit?: number;
  includeDeadLetter?: boolean;
  nowMs?: number;
}): Promise<{ requeued: number; fromDeadLetter: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const cap = Math.max(1, Math.min(100, params.limit ?? 50));
  let requeued = 0;
  let fromDeadLetter = 0;

  const outboxCol = params.primaryDb.collection(REPLICATION_OUTBOX_COLLECTION);
  for (const status of ["failed", "pending"] as const) {
    const snap = await outboxCol.where("status", "==", status).limit(cap).get();
    for (const docSnap of snap.docs || []) {
      const data = docSnap.data() || {};
      if (status === "pending" && Number(data.nextAttemptAt || 0) <= nowMs) continue;
      await docSnap.ref.set(
        {
          status: "pending",
          nextAttemptAt: nowMs,
          lastError: null,
          lastErrorCategory: null,
        },
        { merge: true }
      );
      requeued += 1;
      if (requeued >= cap) break;
    }
    if (requeued >= cap) break;
  }

  if (params.includeDeadLetter && requeued < cap) {
    const dlSnap = await params.primaryDb
      .collection(REPLICATION_DEAD_LETTER_COLLECTION)
      .limit(cap - requeued)
      .get();
    for (const docSnap of dlSnap.docs || []) {
      const data = docSnap.data() || {};
      const valid = validateReplicationTarget(data.collection, data.documentId);
      if (!valid.valid) continue;
      await outboxCol.doc(docSnap.id).set(
        {
          eventId: docSnap.id,
          dedupeKey: docSnap.id,
          sourceDatabaseId: data.sourceDatabaseId || getAuthoritativePrimaryDatabaseId(),
          targetDatabaseId: data.targetDatabaseId || getSecondaryReplicaDatabaseId(),
          collection: data.collection,
          documentId: data.documentId,
          operation: data.operation || "update",
          sourceVersion: nowMs,
          sourceUpdatedAt: new Date(nowMs).toISOString(),
          createdAt: data.originalCreatedAt || new Date(nowMs).toISOString(),
          status: "pending",
          attemptCount: 0,
          maxAttempts: DEFAULT_MAX_ATTEMPTS,
          nextAttemptAt: nowMs,
          lastError: null,
          lastErrorCategory: null,
          completedAt: null,
          checksum: null,
          tombstone: data.operation === "delete",
        },
        { merge: true }
      );
      await docSnap.ref.delete();
      fromDeadLetter += 1;
      requeued += 1;
    }
  }

  // Clear quota cooldown when admin explicitly triggers a retry
  await patchReplicationState(params.primaryDb, { quotaCooldownUntil: 0 }).catch(() => undefined);

  return { requeued, fromDeadLetter };
}

export async function inspectReplicationQueue(params: {
  primaryDb: any;
  limit?: number;
}): Promise<{
  pending: ReplicationOutboxEvent[];
  deadLetter: Record<string, any>[];
  conflicts: Record<string, any>[];
}> {
  const cap = Math.max(1, Math.min(50, params.limit ?? 20));
  const [pendingSnap, dlSnap, conflictSnap] = await Promise.all([
    params.primaryDb
      .collection(REPLICATION_OUTBOX_COLLECTION)
      .where("status", "in", ["pending", "processing", "failed", "conflict"])
      .limit(cap)
      .get()
      .catch(() => ({ docs: [] })),
    params.primaryDb
      .collection(REPLICATION_DEAD_LETTER_COLLECTION)
      .limit(cap)
      .get()
      .catch(() => ({ docs: [] })),
    params.primaryDb
      .collection(REPLICATION_CONFLICTS_COLLECTION)
      .where("resolved", "==", false)
      .limit(cap)
      .get()
      .catch(() => ({ docs: [] })),
  ]);

  return {
    pending: (pendingSnap.docs || []).map((d: any) => ({ eventId: d.id, ...(d.data() || {}) })),
    deadLetter: (dlSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
    conflicts: (conflictSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
  };
}

/**
 * Estimates reconciliation cost using Firestore count() aggregation ONLY (no doc scans).
 */
export async function estimateReconciliationCost(params: {
  primaryDb: any;
  secondaryDb: any | null;
  collections: string[];
}): Promise<{
  collections: Array<{
    collection: string;
    primaryCount: number;
    secondaryCount: number;
    estimatedDocReads: number;
  }>;
  totalEstimatedDocReads: number;
}> {
  const allowedSet = new Set(ALL_SYNC_COLLECTIONS);
  const safeCollections = params.collections
    .filter((c) => allowedSet.has(c) && !SYSTEM_REPLICATION_COLLECTIONS.has(c))
    .slice(0, 15);

  const results: Array<{
    collection: string;
    primaryCount: number;
    secondaryCount: number;
    estimatedDocReads: number;
  }> = [];

  for (const col of safeCollections) {
    const [primaryCount, secondaryCount] = await Promise.all([
      safeCountQuery(params.primaryDb.collection(col)),
      params.secondaryDb ? safeCountQuery(params.secondaryDb.collection(col)) : Promise.resolve(0),
    ]);
    results.push({
      collection: col,
      primaryCount,
      secondaryCount,
      estimatedDocReads: primaryCount + secondaryCount,
    });
  }

  return {
    collections: results,
    totalEstimatedDocReads: results.reduce((sum, r) => sum + r.estimatedDocReads, 0),
  };
}

export interface ReconciliationPageResult {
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

/**
 * Controlled, single-collection, cursor-paginated reconciliation tool.
 * - Never scans multiple collections in a single call.
 * - Strictly caps pageSize <= 100.
 * - Defaults to dryRun: true.
 * - Persists resumable checkpoint in `replicationCheckpoints/{jobId}`.
 * - Halts cleanly on quota error without losing progress.
 */
export async function runReconciliationPage(params: {
  primaryDb: any;
  secondaryDb: any | null;
  collection: string;
  pageSize?: number;
  cursor?: string | null;
  dryRun?: boolean;
  applyRepairs?: boolean;
  confirmReconciliation?: boolean;
  jobId?: string | null;
  actorUid?: string | null;
}): Promise<ReconciliationPageResult> {
  const allowedSet = new Set(ALL_SYNC_COLLECTIONS);
  if (!allowedSet.has(params.collection) || SYSTEM_REPLICATION_COLLECTIONS.has(params.collection)) {
    throw new Error(`Collection "${params.collection}" is not eligible for reconciliation.`);
  }
  if (!params.primaryDb || !params.secondaryDb) {
    throw new Error("Both primary and secondary databases must be available for reconciliation.");
  }

  const dryRun = params.applyRepairs ? false : params.dryRun !== false;
  if (!dryRun && !params.confirmReconciliation) {
    throw new Error("Applying reconciliation repairs requires explicit confirmation (confirmReconciliation: true).");
  }

  const pageSize = Math.max(1, Math.min(RECONCILE_MAX_PAGE_SIZE, Number(params.pageSize || 50)));
  const jobId =
    (params.jobId && String(params.jobId).trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80)) ||
    `reconcile_${params.collection}_${Date.now()}`;

  const result: ReconciliationPageResult = {
    jobId,
    collection: params.collection,
    dryRun,
    pageSize,
    processedOnPage: 0,
    identicalCount: 0,
    missingOnSecondary: [],
    driftedDocIds: [],
    repairedCount: 0,
    queuedCount: 0,
    nextCursor: null,
    completed: false,
    haltedByQuota: false,
    error: null,
  };

  try {
    let q: any = params.primaryDb.collection(params.collection).orderBy(FieldPath.documentId()).limit(pageSize);
    if (params.cursor) {
      q = q.startAfter(params.cursor);
    }
    const primarySnap = await q.get();
    const docs = primarySnap.docs || [];
    result.processedOnPage = docs.length;

    if (docs.length === 0) {
      result.completed = true;
    } else {
      const lastDocId = docs[docs.length - 1].id;
      result.nextCursor = docs.length === pageSize ? lastDocId : null;
      result.completed = docs.length < pageSize;

      // Batch-fetch matching document IDs from secondary (1 roundtrip when getAll is available)
      const secRefs = docs.map((d: any) => params.secondaryDb.collection(params.collection).doc(d.id));
      let secSnaps: any[];
      if (typeof params.secondaryDb.getAll === "function") {
        secSnaps = await params.secondaryDb.getAll(...secRefs);
      } else {
        secSnaps = await Promise.all(secRefs.map((ref: any) => ref.get()));
      }

      const secMap = new Map<string, Record<string, any> | null>();
      for (const s of secSnaps) {
        secMap.set(s.id, s.exists ? (s.data() || {}) : null);
      }

      for (const pDoc of docs) {
        const pData = pDoc.data() || {};
        const sData = secMap.get(pDoc.id);
        if (!sData) {
          result.missingOnSecondary.push(pDoc.id);
        } else if (deepEqualDocs(pData, sData)) {
          result.identicalCount += 1;
          continue;
        } else {
          result.driftedDocIds.push(pDoc.id);
        }

        if (!dryRun) {
          const { event } = await enqueueReplicationEvent({
            primaryDb: params.primaryDb,
            collection: params.collection,
            documentId: pDoc.id,
            operation: sData ? "update" : "create",
            checksum: computeDocumentChecksum(pData),
            actorUid: params.actorUid,
            reason: `reconciliation:${jobId}`,
          });
          result.queuedCount += 1;
          try {
            await applySingleReplicationEvent({
              primaryDb: params.primaryDb,
              secondaryDb: params.secondaryDb,
              event,
              conflictPolicy: "primary_wins_with_audit",
            });
            result.repairedCount += 1;
          } catch (applyErr) {
            const classified = classifyReplicationError(applyErr);
            if (classified.category.startsWith("quota_")) {
              result.haltedByQuota = true;
              result.error = classified.sanitizedMessage;
              result.completed = false;
              break;
            }
            result.error = classified.sanitizedMessage;
          }
        }
      }
    }
  } catch (err) {
    const classified = classifyReplicationError(err);
    result.haltedByQuota = classified.category.startsWith("quota_");
    result.error = classified.sanitizedMessage;
    result.completed = false;
  }

  const nowIso = new Date().toISOString();
  await params.primaryDb
    .collection(REPLICATION_CHECKPOINTS_COLLECTION)
    .doc(jobId)
    .set(
      {
        jobId,
        type: "reconciliation",
        collection: params.collection,
        dryRun,
        cursor: result.nextCursor,
        processedOnPage: result.processedOnPage,
        identicalCount: result.identicalCount,
        missingCount: result.missingOnSecondary.length,
        driftedCount: result.driftedDocIds.length,
        repairedCount: result.repairedCount,
        completed: result.completed,
        haltedByQuota: result.haltedByQuota,
        error: result.error,
        updatedAt: nowIso,
      },
      { merge: true }
    )
    .catch(() => undefined);

  await patchReplicationState(params.primaryDb, {
    lastReconciliationAt: nowIso,
    lastReconciliationSummary: {
      jobId,
      collection: params.collection,
      dryRun,
      processedOnPage: result.processedOnPage,
      missingCount: result.missingOnSecondary.length,
      driftedCount: result.driftedDocIds.length,
      repairedCount: result.repairedCount,
      completed: result.completed,
    },
  }).catch(() => undefined);

  return result;
}

export function hashStudentAccessCodeServer(code: string): string {
  return createHash("sha256")
    .update(String(code || "").trim().toUpperCase())
    .digest("hex");
}

export interface AccessIndexRebuildPageResult {
  jobId: string;
  sourceCollection: "individualStudents" | "students";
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

/**
 * Controlled, resumable, cursor-paginated rebuild of `studentAccessIndex` from
 * authoritative primary DB student records. Strictly caps pageSize <= 100 and never
 * leaks raw access codes in logs, doc IDs, or checkpoints.
 */
export async function runAccessIndexRebuildPage(params: {
  primaryDb: any;
  secondaryDb: any | null;
  sourceCollection: "individualStudents" | "students";
  pageSize?: number;
  cursor?: string | null;
  jobId?: string | null;
  actorUid?: string | null;
}): Promise<AccessIndexRebuildPageResult> {
  if (!params.primaryDb) {
    throw new Error("Authoritative primary database is unavailable.");
  }
  const sourceCollection =
    params.sourceCollection === "students" ? "students" : "individualStudents";
  const pageSize = Math.max(1, Math.min(RECONCILE_MAX_PAGE_SIZE, Number(params.pageSize || 50)));
  const jobId =
    (params.jobId && String(params.jobId).trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80)) ||
    `access_index_${sourceCollection}_${Date.now()}`;

  const out: AccessIndexRebuildPageResult = {
    jobId,
    sourceCollection,
    pageSize,
    scannedDocs: 0,
    indexedPrimary: 0,
    replicatedToSecondary: 0,
    queuedForSecondary: 0,
    skippedNoCode: 0,
    nextCursor: null,
    completed: false,
    haltedByQuota: false,
    error: null,
  };

  try {
    let q: any = params.primaryDb
      .collection(sourceCollection)
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (params.cursor) {
      q = q.startAfter(params.cursor);
    }
    const snap = await q.get();
    const docs = snap.docs || [];
    out.scannedDocs = docs.length;

    if (docs.length === 0) {
      out.completed = true;
    } else {
      out.nextCursor = docs.length === pageSize ? docs[docs.length - 1].id : null;
      out.completed = docs.length < pageSize;

      for (const docSnap of docs) {
        const d = docSnap.data() || {};
        const built = buildServerStudentAccessIndexEntry(docSnap.id, {
          ...d,
          registrationType:
            d.registrationType ||
            (sourceCollection === "students" ? "school" : "individual"),
        });

        if (!built || built.codeHashes.length === 0) {
          out.skippedNoCode += 1;
          continue;
        }

        const indexPayload = {
          ...built.payload,
          updatedAt: new Date().toISOString(),
        };

        const repRes = await commitPrimaryAndReplicate({
          primaryDb: params.primaryDb,
          secondaryDb: params.secondaryDb,
          items: built.codeHashes.map((hash) => ({
            collection: "studentAccessIndex",
            documentId: hash,
            operation: "update" as const,
            data: indexPayload,
            merge: true,
            reason: `rebuild_access_index:${jobId}`,
          })),
          actorUid: params.actorUid,
        });

        out.indexedPrimary += 1;
        out.replicatedToSecondary += repRes.syncedCount;
        out.queuedForSecondary += repRes.pendingCount;
      }
    }
  } catch (err) {
    const classified = classifyReplicationError(err);
    out.haltedByQuota = classified.category.startsWith("quota_");
    out.error = classified.sanitizedMessage;
    out.completed = false;
  }

  await params.primaryDb
    .collection(REPLICATION_CHECKPOINTS_COLLECTION)
    .doc(jobId)
    .set(
      {
        jobId,
        type: "access_index_rebuild",
        sourceCollection,
        cursor: out.nextCursor,
        scannedDocs: out.scannedDocs,
        indexedPrimary: out.indexedPrimary,
        replicatedToSecondary: out.replicatedToSecondary,
        queuedForSecondary: out.queuedForSecondary,
        completed: out.completed,
        haltedByQuota: out.haltedByQuota,
        error: out.error,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    )
    .catch(() => undefined);

  return out;
}

export function isValidConfiguredDb(dbId?: string | null): boolean {
  return isConfiguredDatabaseId(dbId);
}
