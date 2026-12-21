import type { Config } from "@netlify/functions";
import { getAdminDbPair } from "../../api/_lib/firebase-admin";
import {
  REPLICATION_OUTBOX_COLLECTION,
  processReplicationOutboxBatch,
  readReplicationState,
} from "../../api/_lib/database-replication";

/**
 * Lightweight scheduled incremental replication drainer.
 *
 * Quota-efficiency guarantees:
 * - Reads only `replicationState/global` first (1 read). If paused or in quota cooldown, exits immediately.
 * - Peeks at most 1 pending outbox doc before acquiring lease; if queue is empty, exits with 0 writes.
 * - Processes at most 25 events per invocation within a 7.5-second time budget.
 * - Halts immediately on any quota or availability error and engages cooldown.
 */
export default async () => {
  const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
  if (!primaryDb) {
    return new Response(
      JSON.stringify({ ok: false, skipped: true, reason: "Authoritative primary DB unavailable" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  const nowMs = Date.now();
  const state = await readReplicationState(primaryDb, primaryDbId, secondaryDbId);
  if (state.paused) {
    return new Response(
      JSON.stringify({ ok: true, skipped: true, reason: state.pausedReason || "Replication paused" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
  if (state.quotaCooldownUntil > nowMs) {
    return new Response(
      JSON.stringify({
        ok: true,
        skipped: true,
        reason: `Quota cooldown active until ${new Date(state.quotaCooldownUntil).toISOString()}`,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  // Fast 1-doc idle check to avoid unnecessary lock writes when nothing is queued
  try {
    const peek = await primaryDb
      .collection(REPLICATION_OUTBOX_COLLECTION)
      .where("status", "==", "pending")
      .limit(1)
      .get();
    if (peek.empty) {
      return new Response(
        JSON.stringify({ ok: true, skipped: true, reason: "No pending replication events" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  } catch {
    // Fall through to processor which handles fallback queries cleanly
  }

  const summary = await processReplicationOutboxBatch({
    primaryDb,
    secondaryDb,
    primaryDbId,
    secondaryDbId,
    maxEvents: 25,
    timeBudgetMs: 7500,
    ownerId: `scheduled_worker_${nowMs}`,
  });

  return new Response(JSON.stringify({ ok: true, summary }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

// Runs every 15 minutes (96 invocations/day; ~2 Firestore reads when idle)
export const config: Config = { schedule: "*/15 * * * *" };
