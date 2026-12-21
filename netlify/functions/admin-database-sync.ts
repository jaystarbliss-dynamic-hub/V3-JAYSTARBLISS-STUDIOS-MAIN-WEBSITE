import type { Handler } from "@netlify/functions";
import {
  DEFAULT_DATABASE_ID,
  InvalidDatabaseIdError,
  LEGACY_NAMED_DATABASE_ID,
  getActiveAdminDatabaseId,
  getAdminAuth,
  getAdminDbPair,
  runWithRequestDatabase,
} from "../../api/_lib/firebase-admin";
import {
  estimateReconciliationCost,
  getReplicationHealth,
  inspectReplicationQueue,
  processReplicationOutboxBatch,
  redactSensitiveText,
  retryFailedReplicationEvents,
  runAccessIndexRebuildPage,
  runReconciliationPage,
  setReplicationPaused,
} from "../../api/_lib/database-replication";
import { ALL_SYNC_COLLECTIONS, SYNC_COLLECTION_GROUPS } from "../../src/lib/databaseSync";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers,
  body: JSON.stringify(body),
});

function isSuperAdminProfile(data: Record<string, any> | undefined, email: string): boolean {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (cleanEmail === "jdbstudios2@gmail.com") return true;
  if (!data) return false;
  const role = String(data.role || "").trim().toLowerCase();
  const level = String(data.adminLevel || "").trim().toLowerCase();
  if (role === "super_admin" || role === "superadmin" || role === "owner") return true;
  if (role === "admin" && (level === "super_admin" || level === "superadmin" || !level)) return true;
  return false;
}

async function verifySuperAdmin(authHeader: string | undefined): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  const adminAuth = getAdminAuth();
  if (!adminAuth || !token) return null;

  const decoded = await adminAuth.verifyIdToken(token);
  const uid = decoded.uid;
  const email = String(decoded.email || "").toLowerCase();
  if (email === "jdbstudios2@gmail.com") return { uid, email };

  // Verify against authoritative primary DB first; fall back to secondary ONLY if primary is unreachable.
  const { primaryDb, secondaryDb } = getAdminDbPair();
  const candidates = [primaryDb, secondaryDb].filter(Boolean);
  for (const db of candidates) {
    try {
      const [userSnap, adminSnap] = await Promise.all([
        db!.collection("users").doc(uid).get(),
        db!.collection("admins").doc(uid).get(),
      ]);
      if (isSuperAdminProfile(userSnap.data(), email) || isSuperAdminProfile(adminSnap.data(), email)) {
        return { uid, email };
      }
      // If primary answered authoritatively and user is NOT super admin, do not fall through.
      if (db === primaryDb) {
        return null;
      }
    } catch {
      // Only try next candidate if this DB failed to respond
    }
  }
  return null;
}

export const handler: Handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { ok: false, error: "Method not allowed" });
  }

  try {
    return await runWithRequestDatabase(
      event.headers,
      async () => {
        const activeDatabaseId = getActiveAdminDatabaseId();

        const authHeader = event.headers?.authorization || event.headers?.Authorization;
        let caller: { uid: string; email: string } | null = null;
        try {
          caller = await verifySuperAdmin(authHeader);
        } catch (err: any) {
          return json(401, {
            ok: false,
            error: redactSensitiveText(err?.message || "Invalid authentication token"),
          });
        }
        if (!caller) {
          return json(403, { ok: false, error: "Super Admin authorization required." });
        }

        let body: Record<string, any> = {};
        try {
          body = event.body ? JSON.parse(event.body) : {};
        } catch {
          return json(400, { ok: false, error: "Invalid JSON payload." });
        }

        const action = String(body.action || "status").trim().toLowerCase();
        const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();

        // Hard-block legacy unrestricted full-collection mirroring
        if (action === "mirror") {
          return json(400, {
            ok: false,
            code: "FULL_MIRROR_DISABLED",
            error:
              "Unrestricted full-collection mirror sync is disabled to prevent Firestore quota exhaustion. " +
              "Use 'process_outbox' for incremental replication or 'reconcile_page' for confirmed, single-collection paginated reconciliation.",
            recommendedActions: ["status", "process_outbox", "estimate_reconciliation", "reconcile_page"],
          });
        }

        if (action === "status" || action === "health") {
          const health = await getReplicationHealth({
            primaryDb,
            secondaryDb,
            primaryDbId,
            secondaryDbId,
          });
          return json(200, {
            ok: true,
            action,
            activeDatabaseId,
            authoritativePrimaryDbId: primaryDbId,
            secondaryReplicaDbId: secondaryDbId,
            defaultDbAvailable:
              primaryDbId === DEFAULT_DATABASE_ID ? health.primary.available : health.secondary.available,
            legacyDbAvailable:
              primaryDbId === LEGACY_NAMED_DATABASE_ID ? health.primary.available : health.secondary.available,
            health,
            collectionsCount: ALL_SYNC_COLLECTIONS.length,
            groups: SYNC_COLLECTION_GROUPS.map((g) => ({
              id: g.id,
              label: g.label,
              description: g.description,
              collectionCount: g.collections.length,
              collections: g.collections,
            })),
          });
        }

        if (!primaryDb) {
          return json(503, {
            ok: false,
            code: "PRIMARY_DATABASE_UNAVAILABLE",
            error: `Authoritative primary database (${primaryDbId}) is not available.`,
          });
        }

        if (action === "process_outbox") {
          const maxEvents = Math.max(1, Math.min(100, Number(body.maxEvents || 25)));
          const timeBudgetMs = Math.max(1000, Math.min(15000, Number(body.timeBudgetMs || 7500)));
          const summary = await processReplicationOutboxBatch({
            primaryDb,
            secondaryDb,
            primaryDbId,
            secondaryDbId,
            maxEvents,
            timeBudgetMs,
            ownerId: `admin_${caller.uid.slice(0, 12)}_${Date.now()}`,
            ignoreCooldown: Boolean(body.ignoreCooldown),
            ignorePause: Boolean(body.ignorePause),
            conflictPolicy:
              body.conflictPolicy === "preserve_conflict_for_review"
                ? "preserve_conflict_for_review"
                : "primary_wins_with_audit",
          });
          return json(200, { ok: true, action, summary });
        }

        if (action === "pause_replication" || action === "resume_replication") {
          const paused = action === "pause_replication";
          const state = await setReplicationPaused({
            primaryDb,
            paused,
            reason: paused ? String(body.reason || "Paused by Super Admin") : null,
            actorUid: caller.uid,
            clearCooldown: !paused && Boolean(body.clearCooldown),
          });
          return json(200, { ok: true, action, state });
        }

        if (action === "retry_failed") {
          const result = await retryFailedReplicationEvents({
            primaryDb,
            limit: Math.max(1, Math.min(100, Number(body.limit || 50))),
            includeDeadLetter: Boolean(body.includeDeadLetter),
          });
          return json(200, { ok: true, action, ...result });
        }

        if (action === "inspect_queue") {
          const queue = await inspectReplicationQueue({
            primaryDb,
            limit: Math.max(1, Math.min(50, Number(body.limit || 20))),
          });
          return json(200, { ok: true, action, ...queue });
        }

        if (action === "estimate_reconciliation") {
          const requestedCollections: string[] = Array.isArray(body.collections)
            ? body.collections.map((c: unknown) => String(c || "").trim()).filter(Boolean)
            : body.collection
              ? [String(body.collection).trim()]
              : [];

          if (requestedCollections.length === 0) {
            return json(400, {
              ok: false,
              error: "Specify at least one collection to estimate reconciliation cost.",
            });
          }

          const estimate = await estimateReconciliationCost({
            primaryDb,
            secondaryDb,
            collections: requestedCollections,
          });
          return json(200, { ok: true, action, estimate });
        }

        if (action === "reconcile_page") {
          const collection = String(body.collection || "").trim();
          if (!collection) {
            return json(400, { ok: false, error: "A single collection name is required." });
          }
          const applyRepairs = Boolean(body.applyRepairs);
          const dryRun = applyRepairs ? false : body.dryRun !== false;
          if (!dryRun && body.confirmReconciliation !== true) {
            return json(400, {
              ok: false,
              code: "CONFIRMATION_REQUIRED",
              error: "Reconciliation repair writes require explicit confirmation (confirmReconciliation: true).",
            });
          }

          const page = await runReconciliationPage({
            primaryDb,
            secondaryDb,
            collection,
            pageSize: Math.max(1, Math.min(100, Number(body.pageSize || 50))),
            cursor: body.cursor ? String(body.cursor) : null,
            dryRun,
            applyRepairs,
            confirmReconciliation: body.confirmReconciliation === true,
            jobId: body.jobId ? String(body.jobId) : null,
            actorUid: caller.uid,
          });

          return json(200, { ok: !page.haltedByQuota, action, page });
        }

        if (action === "rebuild_student_access_index") {
          if (body.confirmRebuild !== true) {
            return json(400, {
              ok: false,
              code: "CONFIRMATION_REQUIRED",
              error:
                "Paginated student access directory rebuild requires explicit confirmation (confirmRebuild: true).",
            });
          }
          const sourceCollection =
            body.sourceCollection === "students" ? "students" : "individualStudents";
          const page = await runAccessIndexRebuildPage({
            primaryDb,
            secondaryDb,
            sourceCollection,
            pageSize: Math.max(1, Math.min(100, Number(body.pageSize || 50))),
            cursor: body.cursor ? String(body.cursor) : null,
            jobId: body.jobId ? String(body.jobId) : null,
            actorUid: caller.uid,
          });
          return json(200, {
            ok: !page.haltedByQuota,
            action,
            page,
            // Backwards-friendly summary fields for UI feedback
            indexedPrimary: page.indexedPrimary,
            replicatedToSecondary: page.replicatedToSecondary,
            queuedForSecondary: page.queuedForSecondary,
            completed: page.completed,
            nextCursor: page.nextCursor,
          });
        }

        return json(400, { ok: false, error: `Unsupported action "${action}".` });
      },
      { strict: true }
    );
  } catch (err: any) {
    if (err instanceof InvalidDatabaseIdError) {
      return json(400, { ok: false, code: err.code, error: err.message });
    }
    return json(500, {
      ok: false,
      error: redactSensitiveText(err?.message || "Unexpected database sync error."),
    });
  }
};
