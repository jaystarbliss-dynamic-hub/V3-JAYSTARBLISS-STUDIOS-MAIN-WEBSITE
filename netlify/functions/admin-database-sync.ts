import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getDefaultAdminDb,
  getLegacyNamedAdminDb,
  hasAdminAuth,
  DEFAULT_DATABASE_ID,
  LEGACY_NAMED_DATABASE_ID,
} from "../../api/_lib/firebase-admin";
import { buildServerStudentAccessIndexEntry } from "../../api/_lib/student-login-compat.mjs";
import {
  ALL_SYNC_COLLECTIONS,
  isQuotaError,
  planCollectionSync,
  type CollectionSyncResult,
  type MirrorSyncDirection,
} from "../../src/lib/databaseSync";

const json = (statusCode: number, body: Record<string, any>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const ALLOWED_SYNC_SET = new Set<string>(ALL_SYNC_COLLECTIONS);
const KNOWN_SUPER_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

const WRITE_BATCH_SIZE = 350;

function extractBearer(event: any): string {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

async function verifySuperAdmin(
  token: string,
  defaultDb: FirebaseFirestore.Firestore | null,
  legacyDb: FirebaseFirestore.Firestore | null
): Promise<{ uid: string; email: string } | null> {
  if (!token) return null;
  const decoded = await adminAuth.verifyIdToken(token);
  const email = String(decoded.email || "").toLowerCase().trim();
  if (
    KNOWN_SUPER_ADMIN_EMAILS.has(email) ||
    decoded.super_admin === true ||
    decoded.role === "SUPER_ADMIN"
  ) {
    return { uid: decoded.uid, email };
  }

  const dbs = [defaultDb, legacyDb].filter(Boolean) as FirebaseFirestore.Firestore[];
  for (const dbInst of dbs) {
    try {
      const [uSnap, aSnap] = await Promise.all([
        dbInst.collection("users").doc(decoded.uid).get().catch(() => null),
        dbInst.collection("admins").doc(decoded.uid).get().catch(() => null),
      ]);
      const uRole = String(uSnap?.data()?.role || "").toUpperCase();
      const aRole = String(aSnap?.data()?.role || "").toUpperCase();
      if (
        uRole === "SUPER_ADMIN" ||
        uRole === "SUPERADMIN" ||
        aRole === "SUPER_ADMIN" ||
        aRole === "SUPERADMIN" ||
        aSnap?.exists
      ) {
        return { uid: decoded.uid, email };
      }
    } catch {
      // try next DB
    }
  }
  return null;
}

async function commitBatchedWrites(
  targetDb: FirebaseFirestore.Firestore,
  colName: string,
  writes: Array<{ id: string; data: Record<string, any> }>
): Promise<number> {
  let committed = 0;
  for (let i = 0; i < writes.length; i += WRITE_BATCH_SIZE) {
    const chunk = writes.slice(i, i + WRITE_BATCH_SIZE);
    const batch = targetDb.batch();
    for (const item of chunk) {
      batch.set(targetDb.collection(colName).doc(item.id), item.data, { merge: true });
    }
    await batch.commit();
    committed += chunk.length;
  }
  return committed;
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth()) {
    return json(503, { fallback: true, error: "Firebase Admin SDK is not configured on this server." });
  }

  const defaultDb = getDefaultAdminDb();
  const legacyDb = getLegacyNamedAdminDb();
  if (!defaultDb || !legacyDb) {
    return json(503, { fallback: true, error: "Both Firestore Admin databases are not available." });
  }

  try {
    const token = extractBearer(event);
    const adminUser = await verifySuperAdmin(token, defaultDb, legacyDb);
    if (!adminUser) {
      return json(403, { error: "Super Administrator access is required." });
    }

    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "mirror").trim();

    if (action === "status") {
      const probeCollections = [
        "users",
        "students",
        "individualStudents",
        "studentAccessIndex",
        "jdiExams",
        "jdiExamAttempts",
        "schools",
        "payments",
      ];
      const countCollection = async (dbInst: FirebaseFirestore.Firestore, colName: string) => {
        try {
          const agg = await dbInst.collection(colName).count().get();
          return { count: Number(agg.data().count || 0), quota: false, error: "" };
        } catch (err: any) {
          return {
            count: -1,
            quota: isQuotaError(err),
            error: String(err?.message || err || "read error"),
          };
        }
      };

      const rows = await Promise.all(
        probeCollections.map(async (colName) => {
          const [def, leg] = await Promise.all([
            countCollection(defaultDb, colName),
            countCollection(legacyDb, colName),
          ]);
          return {
            collection: colName,
            defaultCount: def.count,
            legacyCount: leg.count,
            defaultQuotaHit: def.quota,
            legacyQuotaHit: leg.quota,
          };
        })
      );

      return json(200, {
        ok: true,
        defaultDatabaseId: DEFAULT_DATABASE_ID,
        legacyDatabaseId: LEGACY_NAMED_DATABASE_ID,
        defaultQuotaHit: rows.some((r) => r.defaultQuotaHit),
        legacyQuotaHit: rows.some((r) => r.legacyQuotaHit),
        counts: rows,
      });
    }

    if (action === "rebuild_student_access_index") {
      const mergedStudents = new Map<string, Record<string, any>>();
      let quotaHit = false;
      const errors: string[] = [];

      const readStudentsFromDb = async (dbInst: FirebaseFirestore.Firestore, label: string) => {
        for (const colName of ["individualStudents", "students"] as const) {
          try {
            const snap = await dbInst.collection(colName).get();
            snap.docs.forEach((d) => {
              const prev = mergedStudents.get(d.id) || {};
              const next = d.data() || {};
              mergedStudents.set(d.id, {
                ...prev,
                ...next,
                accessCode: next.accessCode || prev.accessCode || next.passcode || prev.passcode || next.code || prev.code || "",
                accessCodeHash: next.accessCodeHash || prev.accessCodeHash || "",
                username: next.username || prev.username || next.studentUsername || prev.studentUsername || "",
              });
            });
          } catch (err: any) {
            if (isQuotaError(err)) quotaHit = true;
            errors.push(`${label}/${colName}: ${err?.message || String(err)}`);
          }
        }
      };

      await Promise.all([
        readStudentsFromDb(defaultDb, "(default)"),
        readStudentsFromDb(legacyDb, "AI Shared Quota"),
      ]);

      const indexWrites = new Map<string, Record<string, any>>();
      let indexedStudents = 0;
      let skippedNoCode = 0;

      for (const [studentDocId, data] of mergedStudents.entries()) {
        const entry = buildServerStudentAccessIndexEntry(studentDocId, data);
        if (!entry) {
          skippedNoCode += 1;
          continue;
        }
        indexedStudents += 1;
        for (const codeHash of entry.codeHashes) {
          indexWrites.set(codeHash, entry.payload);
        }
      }

      const writeList = Array.from(indexWrites.entries()).map(([id, data]) => ({ id, data }));
      let wroteDefault = 0;
      let wroteLegacy = 0;

      if (writeList.length > 0) {
        try {
          wroteDefault = await commitBatchedWrites(defaultDb, "studentAccessIndex", writeList);
        } catch (err: any) {
          if (isQuotaError(err)) quotaHit = true;
          errors.push(`(default) index write: ${err?.message || String(err)}`);
        }
        try {
          wroteLegacy = await commitBatchedWrites(legacyDb, "studentAccessIndex", writeList);
        } catch (err: any) {
          if (isQuotaError(err)) quotaHit = true;
          errors.push(`AI Shared Quota index write: ${err?.message || String(err)}`);
        }
      }

      return json(200, {
        ok: !quotaHit && (wroteDefault > 0 || wroteLegacy > 0 || writeList.length === 0),
        totalStudentsFound: mergedStudents.size,
        indexedStudents,
        skippedNoCode,
        hashDocsPrepared: writeList.length,
        wroteDefault,
        wroteLegacy,
        quotaHit,
        errors,
      });
    }

    // Default action: 'mirror' a bounded batch of collections (including server-only collections)
    const rawDirection = String(body.direction || "both").trim();
    const direction: MirrorSyncDirection =
      rawDirection === "legacy-to-default" || rawDirection === "default-to-legacy"
        ? rawDirection
        : "both";
    const requestedCollections: string[] = Array.isArray(body.collections)
      ? body.collections
          .map((c: unknown) => String(c || "").trim())
          .filter((c: string) => ALLOWED_SYNC_SET.has(c))
          .slice(0, 12)
      : [];

    if (requestedCollections.length === 0) {
      return json(400, { error: "Provide at least one valid collection to mirror." });
    }

    let copiedToDefault = 0;
    let copiedToLegacy = 0;
    let mergedCount = 0;
    let skippedIdentical = 0;
    let checkedDocs = 0;
    let quotaHit = false;
    const errors: string[] = [];
    const collectionResults: CollectionSyncResult[] = [];

    for (const colName of requestedCollections) {
      let defDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
      let legDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
      let defErr = "";
      let legErr = "";
      let defQuota = false;
      let legQuota = false;

      await Promise.all([
        defaultDb
          .collection(colName)
          .get()
          .then((snap) => {
            defDocs = snap.docs;
          })
          .catch((err: any) => {
            defErr = err?.message || String(err);
            defQuota = isQuotaError(err);
          }),
        legacyDb
          .collection(colName)
          .get()
          .then((snap) => {
            legDocs = snap.docs;
          })
          .catch((err: any) => {
            legErr = err?.message || String(err);
            legQuota = isQuotaError(err);
          }),
      ]);

      if (defQuota || legQuota) {
        quotaHit = true;
        const which = defQuota && legQuota ? "both databases" : defQuota ? "(default)" : "AI Shared Quota";
        errors.push(`${colName}: daily quota reached on ${which}`);
        collectionResults.push({
          collection: colName,
          defaultCount: defDocs.length,
          legacyCount: legDocs.length,
          copiedToDefault: 0,
          copiedToLegacy: 0,
          mergedCount: 0,
          skippedIdentical: 0,
          error: `Quota reached on ${which}`,
        });
        break;
      }

      if (defErr || legErr) {
        const errMsg = [defErr && `(default) ${defErr}`, legErr && `AI Shared ${legErr}`]
          .filter(Boolean)
          .join("; ");
        errors.push(`${colName}: ${errMsg}`);
        collectionResults.push({
          collection: colName,
          defaultCount: defDocs.length,
          legacyCount: legDocs.length,
          copiedToDefault: 0,
          copiedToLegacy: 0,
          mergedCount: 0,
          skippedIdentical: 0,
          error: errMsg,
        });
        continue;
      }

      const defaultMap = new Map<string, Record<string, any>>();
      defDocs.forEach((d) => defaultMap.set(d.id, d.data() || {}));
      const legacyMap = new Map<string, Record<string, any>>();
      legDocs.forEach((d) => legacyMap.set(d.id, d.data() || {}));

      const plan = planCollectionSync(defaultMap, legacyMap, direction);
      checkedDocs += new Set([...defaultMap.keys(), ...legacyMap.keys()]).size;

      let colDef = 0;
      let colLeg = 0;
      let colErr: string | undefined;

      try {
        if (plan.toDefault.length > 0) {
          colDef = await commitBatchedWrites(defaultDb, colName, plan.toDefault);
        }
        if (plan.toLegacy.length > 0) {
          colLeg = await commitBatchedWrites(legacyDb, colName, plan.toLegacy);
        }
      } catch (writeErr: any) {
        colErr = writeErr?.message || String(writeErr);
        errors.push(`${colName} write: ${colErr}`);
        if (isQuotaError(writeErr)) {
          quotaHit = true;
        }
      }

      copiedToDefault += colDef;
      copiedToLegacy += colLeg;
      mergedCount += plan.mergedCount;
      skippedIdentical += plan.identicalCount;

      collectionResults.push({
        collection: colName,
        defaultCount: defaultMap.size,
        legacyCount: legacyMap.size,
        copiedToDefault: colDef,
        copiedToLegacy: colLeg,
        mergedCount: plan.mergedCount,
        skippedIdentical: plan.identicalCount,
        ...(colErr ? { error: colErr } : {}),
      });

      if (quotaHit) break;
    }

    return json(200, {
      ok: !quotaHit,
      copiedToDefault,
      copiedToLegacy,
      mergedCount,
      skippedIdentical,
      checkedDocs,
      collectionsChecked: collectionResults.length,
      collectionResults,
      errors,
      quotaHit,
    });
  } catch (err: any) {
    console.error("[admin-database-sync] Error:", err);
    return json(500, { error: err?.message || "Server database sync failed." });
  }
};
