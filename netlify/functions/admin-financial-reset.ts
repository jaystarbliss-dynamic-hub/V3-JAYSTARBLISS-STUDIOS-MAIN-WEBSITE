import type { Handler } from "@netlify/functions";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { adminAuth, adminDb, getAdminApp, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import { getUserRecord, normaliseRole } from "../../api/_lib/billing";
import { detectPaystackKeyEnvironment } from "../../api/_lib/paystack-policy";
import {
  DERIVED_BALANCE_COLLECTIONS,
  PAYMENT_NOTIFICATION_TYPES,
  PRESERVED_COLLECTIONS,
  PRESERVED_CONFIG_DOCS,
  TARGET_FINANCIAL_COLLECTIONS,
  buildCleanStaffWalletResetPayload,
  computePreviewSignature,
  hasNonZeroStaffWalletData,
  stripTestPaymentFieldsFromBillingObject,
  stripTestPaymentFieldsFromProgrammeEnrollment,
  stripTestPaymentFieldsFromSubscription,
  summarizeCollectionDocs,
  validateResetEnvironmentGuard,
  validateResetExecutionRequest,
  type CollectionInventorySummary,
  type FinancialResetInventory,
} from "../../api/_lib/financial-reset-core";

const tokenFromEvent = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const BATCH_LIMIT = 400;
const CUTOVER_LOCK_DOC_PATH = "systemSettings/financialCutoverReset";

function resolveActiveProjectId(): string {
  const fromApp = String((getAdminApp()?.options as any)?.projectId || "").trim();
  if (fromApp) return fromApp;
  return String(
    process.env.FIREBASE_PROJECT_ID ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCLOUD_PROJECT ||
      ""
  ).trim();
}

function serializeForBackup(value: any): any {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (typeof value?.seconds === "number") return new Date(value.seconds * 1000).toISOString();
  if (Array.isArray(value)) return value.map(serializeForBackup);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, serializeForBackup(v)])
    );
  }
  return value;
}

/**
 * Reads all documents from a Firestore collection using cursor-based pagination (`startAfter`)
 * so collections larger than 400 or 1,000 documents are completely scanned.
 */
async function scanCollectionPaginated(
  colName: string
): Promise<Array<{ id: string; data: Record<string, any> }>> {
  const results: Array<{ id: string; data: Record<string, any> }> = [];
  let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;

  while (true) {
    let q: FirebaseFirestore.Query = adminDb
      .collection(colName)
      .orderBy("__name__")
      .limit(BATCH_LIMIT);
    if (lastDoc) {
      q = q.startAfter(lastDoc);
    }
    const snap = await q.get();
    if (snap.empty) break;
    for (const d of snap.docs) {
      results.push({ id: d.id, data: d.data() || {} });
    }
    if (snap.docs.length < BATCH_LIMIT) break;
    lastDoc = snap.docs[snap.docs.length - 1];
  }

  return results;
}

async function scanInventory(): Promise<{
  inventory: FinancialResetInventory;
  rawDocsByCollection: Record<string, Array<{ id: string; data: Record<string, any> }>>;
}> {
  const activeProjectId = resolveActiveProjectId();
  const paystackKeyEnvironment = detectPaystackKeyEnvironment(process.env.PAYSTACK_SECRET_KEY);

  const lockSnap = await adminDb.doc(CUTOVER_LOCK_DOC_PATH).get().catch(() => null);
  const alreadyExecuted = Boolean(lockSnap?.exists && lockSnap.data()?.executed === true);

  const guard = validateResetEnvironmentGuard({
    activeProjectId,
    expectedProjectId: process.env.EXPECTED_FIREBASE_PROJECT_ID,
    expectedTestProjectId: process.env.EXPECTED_TEST_FIREBASE_PROJECT_ID,
    allowProductionResetFlag: process.env.ALLOW_PRODUCTION_FINANCIAL_RESET,
    allowResetFlag: process.env.ALLOW_TEST_FINANCIAL_RESET,
    paystackKeyEnvironment,
    alreadyExecuted,
    allowRepeatResetFlag: process.env.ALLOW_REPEAT_FINANCIAL_RESET,
    firebaseEnv: process.env.FIREBASE_ENV || process.env.APP_ENV || process.env.CONTEXT,
    nodeEnv: process.env.NODE_ENV,
  });

  const collections: CollectionInventorySummary[] = [];
  const rawDocsByCollection: Record<string, Array<{ id: string; data: Record<string, any> }>> = {};

  // 1. Financial transaction, attempt, webhook, & legacy backup collections (candidates for full deletion)
  for (const colName of TARGET_FINANCIAL_COLLECTIONS) {
    const entries = await scanCollectionPaginated(colName);
    rawDocsByCollection[colName] = entries;
    collections.push(
      summarizeCollectionDocs({
        collection: colName,
        action: "DELETE_DOCUMENTS",
        docs: entries.map((e) => e.data),
        notes:
          colName === "invoices"
            ? "Programme and recurring billing invoices & receipt references"
            : colName === "paystackPlans"
            ? "Cached Paystack test recurring plan codes (recreated cleanly under live keys)"
            : colName === "paystackPaymentAttempts"
            ? "Pre-reserved Paystack checkout attempt lifecycle records"
            : colName === "paystackWebhookEvents"
            ? "Paystack webhook delivery & idempotency state records"
            : colName === "financialResetBackups"
            ? "Legacy in-Firestore backup snapshots (migrated to external private backup)"
            : "Test transaction / payout / settlement / reminder history documents",
      })
    );
  }

  // 1b. Payment-related test notifications in `notifications`
  const allNotificationDocs = await scanCollectionPaginated("notifications");
  const paymentNotifications = allNotificationDocs.filter((e) => {
    const typeNorm = String(e.data.type || "").trim().toUpperCase();
    return PAYMENT_NOTIFICATION_TYPES.has(typeNorm) || e.id.startsWith("prog_active_");
  });
  rawDocsByCollection["notifications:payment_only"] = paymentNotifications;
  collections.push(
    summarizeCollectionDocs({
      collection: "notifications (payment alerts only)",
      action: "DELETE_DOCUMENTS",
      docs: paymentNotifications.map((e) => e.data),
      notes: "Deletes only test payment/wallet/withdrawal/renewal notifications while preserving non-payment notifications",
    })
  );

  // 2. Derived wallet balances (zeroed, preserving payout bank metadata)
  for (const colName of DERIVED_BALANCE_COLLECTIONS) {
    const allWalletDocs = await scanCollectionPaginated(colName);
    const affected = allWalletDocs.filter((e) => hasNonZeroStaffWalletData(e.data));
    rawDocsByCollection[colName] = affected;
    collections.push(
      summarizeCollectionDocs({
        collection: colName,
        action: "RESET_DERIVED_BALANCES",
        docs: affected.map((e) => e.data),
        notes: "Zeroes availableBalance, reservedBalance, lifetimeEarned, pendingPayoutBalance, totalWithdrawn while preserving tutor bank profile",
      })
    );
  }

  // 3. Embedded test payment history fields (documents preserved; contract config preserved; non-exempt returned to LOCKED/UNPAID)
  const hasEmbeddedBillingSettlement = (d: Record<string, any>) =>
    Boolean(
      d.billing &&
        (d.billing.lastPaidAt ||
          d.billing.paidAt ||
          d.billing.lastSuccessfulPaymentAt ||
          d.billing.lastPaymentReference ||
          d.billing.paymentReference ||
          Number(d.billing.amountPaid || 0) > 0 ||
          d.billing.paidThrough ||
          d.billing.lastPaidThrough ||
          String(d.billing.status || "").toUpperCase() === "PAID" ||
          String(d.billing.status || "").toUpperCase() === "PARTIALLY_PAID" ||
          (Array.isArray(d.billing.paymentHistory) && d.billing.paymentHistory.length > 0))
    );

  const embeddedChecks: Array<{
    collection: string;
    predicate: (d: Record<string, any>) => boolean;
    notes: string;
  }> = [
    {
      collection: "schools",
      predicate: (d) =>
        hasEmbeddedBillingSettlement(d) ||
        Number(d.amountPaid || 0) > 0 ||
        Boolean(d.lastPaidAt || d.paidAt || d.lastPaymentReference || d.paidThrough) ||
        String(d.paymentStatus || "").toUpperCase() === "PAID" ||
        String(d.paymentStatus || "").toUpperCase() === "PARTIALLY_PAID",
      notes:
        "Resets schools.billing settlement history to LOCKED/UNPAID (never ACTIVE for unpaid schools) while preserving school record & baseAmount/cycle/plan config",
    },
    {
      collection: "users",
      predicate: hasEmbeddedBillingSettlement,
      notes:
        "Resets users.billing settlement history to LOCKED/UNPAID while preserving user accounts & billing configuration",
    },
    {
      collection: "parents",
      predicate: hasEmbeddedBillingSettlement,
      notes:
        "Resets parents.billing settlement history to LOCKED/UNPAID while preserving parent accounts & linked children",
    },
    {
      collection: "individualStudents",
      predicate: (d) =>
        hasEmbeddedBillingSettlement(d) ||
        Boolean(
          d.lastPaidAt ||
            d.paidAt ||
            d.lastPaymentReference ||
            d.paymentReference ||
            d.invoiceIssued ||
            d.invoiceReference ||
            Number(d.amountPaid || 0) > 0 ||
            d.paidThrough ||
            String(d.paymentStatus || "").toUpperCase() === "PAID" ||
            String(d.paymentStatus || "").toUpperCase() === "PARTIALLY_PAID"
        ),
      notes: "Clears test payment timestamps/references/balances while preserving student accounts & classes",
    },
    {
      collection: "students",
      predicate: (d) =>
        hasEmbeddedBillingSettlement(d) ||
        Boolean(
          d.lastPaidAt ||
            d.paidAt ||
            d.lastPaymentReference ||
            d.paymentReference ||
            d.invoiceIssued ||
            d.invoiceReference ||
            Number(d.amountPaid || 0) > 0 ||
            d.paidThrough ||
            String(d.paymentStatus || "").toUpperCase() === "PAID" ||
            String(d.paymentStatus || "").toUpperCase() === "PARTIALLY_PAID"
        ),
      notes: "Clears test payment timestamps/references/balances while preserving student accounts & classes",
    },
    {
      collection: "programme_enrollments",
      predicate: (d) =>
        Boolean(
          d.lastPaidAt ||
            d.lastPaymentReference ||
            d.invoiceId ||
            d.paystackPlanCode ||
            d.paystackSubscriptionCode ||
            Number(d.amountPaid || 0) > 0 ||
            String(d.paymentStatus || "").toUpperCase() === "PAID" ||
            String(d.paymentStatus || "").toUpperCase() === "PARTIALLY_PAID" ||
            String(d.enrollmentStatus || "").toUpperCase() === "ACTIVE" ||
            (Array.isArray(d.paymentHistory) && d.paymentHistory.length > 0)
        ),
      notes:
        "Returns test-paid enrolments to APPROVED_AWAITING_PAYMENT / UNPAID while preserving enrolment & approvedFee",
    },
    {
      collection: "enrollment_requests",
      predicate: (d) =>
        Boolean(
          d.paymentReference ||
            String(d.paymentStatus || "").toUpperCase() === "PAID" ||
            String(d.paymentStatus || "").toUpperCase() === "PARTIALLY_PAID" ||
            d.paidAt
        ),
      notes: "Clears test paymentReference/paymentStatus while preserving enrolment request records",
    },
    {
      collection: "enrollmentRequests",
      predicate: (d) =>
        Boolean(
          d.paymentReference ||
            String(d.paymentStatus || "").toUpperCase() === "PAID" ||
            String(d.paymentStatus || "").toUpperCase() === "PARTIALLY_PAID" ||
            d.paidAt
        ),
      notes: "Clears test paymentReference/paymentStatus on camelCase enrollmentRequests",
    },
    {
      collection: "billingSubscriptions",
      predicate: (d) =>
        Boolean(
          d.lastSuccessfulPaymentAt ||
            d.lastPaidAt ||
            d.lastPaymentReference ||
            d.paymentReference ||
            d.paystackPlanCode ||
            d.paystackSubscriptionCode ||
            Number(d.amountPaid || 0) > 0 ||
            (!d.exemption?.exempt &&
              !d.exempt &&
              (String(d.status || "").toUpperCase() === "ACTIVE" ||
                String(d.status || "").toUpperCase() === "PARTIALLY_PAID"))
        ),
      notes:
        "Resets test payment settlement history on subscriptions and sets non-exempt subscriptions to LOCKED (never ACTIVE)",
    },
  ];

  for (const check of embeddedChecks) {
    const allDocs = await scanCollectionPaginated(check.collection);
    const affected = allDocs.filter((e) => check.predicate(e.data));
    rawDocsByCollection[`embedded:${check.collection}`] = affected;
    collections.push(
      summarizeCollectionDocs({
        collection: check.collection,
        action: "RESET_EMBEDDED_PAYMENT_FIELDS",
        docs: affected.map((e) => e.data),
        notes: check.notes,
      })
    );
  }

  const totalFinancialDocumentsToDelete = collections
    .filter((c) => c.action === "DELETE_DOCUMENTS")
    .reduce((sum, c) => sum + c.documentCount, 0);
  const totalDerivedWalletDocsToZero = collections
    .filter((c) => c.action === "RESET_DERIVED_BALANCES")
    .reduce((sum, c) => sum + c.documentCount, 0);
  const totalEmbeddedRecordsToClean = collections
    .filter((c) => c.action === "RESET_EMBEDDED_PAYMENT_FIELDS")
    .reduce((sum, c) => sum + c.documentCount, 0);
  const totalAggregateAmountNaira = Number(
    collections
      .filter((c) => c.action === "DELETE_DOCUMENTS")
      .reduce((sum, c) => sum + c.aggregateAmountNaira, 0)
      .toFixed(2)
  );

  const previewSignature = computePreviewSignature({
    activeProjectId: guard.activeProjectId,
    collections,
  });

  return {
    inventory: {
      activeProjectId: guard.activeProjectId,
      paystackKeyEnvironment,
      environmentLabel: guard.environmentLabel,
      guard,
      collections,
      totalFinancialDocumentsToDelete,
      totalDerivedWalletDocsToZero,
      totalEmbeddedRecordsToClean,
      totalAggregateAmountNaira,
      preservedCollections: PRESERVED_COLLECTIONS,
      preservedConfigDocs: PRESERVED_CONFIG_DOCS,
      previewSignature,
      generatedAt: new Date().toISOString(),
    },
    rawDocsByCollection,
  };
}

/**
 * Exports and verifies a private JSON backup file on the server filesystem outside live Firestore.
 * Aborts by throwing an error if the backup file cannot be written, read back, or parsed.
 */
async function writeAndVerifyExternalBackupFile(params: {
  operationId: string;
  actorUid: string;
  actorEmail: string;
  inventory: FinancialResetInventory;
  rawDocsByCollection: Record<string, Array<{ id: string; data: Record<string, any> }>>;
}): Promise<{
  backupFilePath: string;
  backupByteSize: number;
  backupSha256: string;
}> {
  const backupDir = String(
    process.env.FINANCIAL_RESET_BACKUP_DIR || "/tmp/jdh-financial-reset-backups"
  ).trim();
  await mkdir(backupDir, { recursive: true });

  const backupFilePath = path.join(backupDir, `${params.operationId}.json`);
  const serializedCollections: Record<string, Array<{ id: string; data: any }>> = {};
  for (const [key, docs] of Object.entries(params.rawDocsByCollection)) {
    serializedCollections[key] = docs.map((entry) => ({
      id: entry.id,
      data: serializeForBackup(entry.data),
    }));
  }

  const backupPayload = {
    operationId: params.operationId,
    activeProjectId: params.inventory.activeProjectId,
    paystackKeyEnvironment: params.inventory.paystackKeyEnvironment,
    environmentLabel: params.inventory.environmentLabel,
    createdByUid: params.actorUid,
    createdByEmail: params.actorEmail,
    previewSignature: params.inventory.previewSignature,
    createdAt: new Date().toISOString(),
    summary: {
      totalFinancialDocumentsToDelete: params.inventory.totalFinancialDocumentsToDelete,
      totalDerivedWalletDocsToZero: params.inventory.totalDerivedWalletDocsToZero,
      totalEmbeddedRecordsToClean: params.inventory.totalEmbeddedRecordsToClean,
      totalAggregateAmountNaira: params.inventory.totalAggregateAmountNaira,
    },
    collections: serializedCollections,
  };

  const jsonContent = JSON.stringify(backupPayload, null, 2);
  await writeFile(backupFilePath, jsonContent, "utf8");

  // Verify backup file exists, is non-empty, and parses cleanly
  const fileStat = await stat(backupFilePath);
  if (!fileStat.isFile() || fileStat.size <= 0) {
    throw new Error("External financial backup file verification failed: file is empty.");
  }

  const readBackRaw = await readFile(backupFilePath, "utf8");
  const parsedBack = JSON.parse(readBackRaw);
  if (
    !parsedBack ||
    parsedBack.operationId !== params.operationId ||
    parsedBack.previewSignature !== params.inventory.previewSignature
  ) {
    throw new Error("External financial backup file verification failed: integrity mismatch.");
  }

  const backupSha256 = createHash("sha256").update(readBackRaw, "utf8").digest("hex");

  return {
    backupFilePath,
    backupByteSize: fileStat.size,
    backupSha256,
  };
}

/**
 * Deletes legacy `financialResetBackups/{docId}/chunks/*` subcollection documents before deleting parent backup docs.
 */
async function deleteLegacyFirestoreBackups(
  backupDocs: Array<{ id: string; data: Record<string, any> }>
): Promise<number> {
  let deletedTotal = 0;
  for (const bDoc of backupDocs) {
    const chunksCol = adminDb.collection("financialResetBackups").doc(bDoc.id).collection("chunks");
    while (true) {
      const chunkSnap = await chunksCol.limit(BATCH_LIMIT).get();
      if (chunkSnap.empty) break;
      const batch = adminDb.batch();
      for (const cDoc of chunkSnap.docs) {
        batch.delete(cDoc.ref);
      }
      await batch.commit();
      deletedTotal += chunkSnap.docs.length;
      if (chunkSnap.docs.length < BATCH_LIMIT) break;
    }
  }
  return deletedTotal;
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, {
      error:
        "Firebase Admin SDK is not configured on the server. Controlled Financial Data Reset can only execute on the server.",
    });
  }

  try {
    const token = tokenFromEvent(event);
    if (!token) return json(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(token);
    const email = String(decoded.email || "").toLowerCase();
    const adminUser = await getUserRecord(decoded.uid, email);
    const adminRole = normaliseRole(adminUser.role);
    const isSuperAdmin = email === "johnrufai242@gmail.com" || adminRole === "superadmin";

    if (!isSuperAdmin) {
      return json(403, {
        error: "Superadmin authorization is strictly required for Controlled Test Financial Data Reset.",
      });
    }

    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "").toLowerCase();

    // =========================================================================
    // STAGE A: DRY RUN & SAFETY VERIFICATION (READ-ONLY — ZERO MODIFICATIONS)
    // =========================================================================
    if (action === "dry_run") {
      const { inventory } = await scanInventory();
      return json(200, {
        stage: "DRY_RUN",
        modifiedFirestore: false,
        inventory,
      });
    }

    // =========================================================================
    // STAGE B: CONTROLLED EXECUTION (EXTERNAL BACKUP + PAGINATED RESET + CUTOVER LOCK)
    // =========================================================================
    if (action === "execute") {
      const { inventory, rawDocsByCollection } = await scanInventory();
      const validation = validateResetExecutionRequest({
        isSuperAdmin,
        confirmationPhrase: String(body.confirmationPhrase || ""),
        confirmProjectId:
          body.confirmProjectId !== undefined ? String(body.confirmProjectId || "") : undefined,
        providedPreviewSignature: String(body.previewSignature || ""),
        freshPreviewSignature: inventory.previewSignature,
        previewGeneratedAt:
          typeof body.previewGeneratedAt === "string" ? body.previewGeneratedAt : undefined,
        guard: inventory.guard,
      });

      if (!validation.ok) {
        return json(400, {
          error: validation.error,
          guard: inventory.guard,
          freshPreviewSignature: inventory.previewSignature,
        });
      }

      const operationId = `finreset_${Date.now()}_${decoded.uid.slice(0, 8)}`;
      const nowIso = new Date().toISOString();

      // 1. Export & verify private external backup file BEFORE modifying or deleting any Firestore record
      const backupInfo = await writeAndVerifyExternalBackupFile({
        operationId,
        actorUid: decoded.uid,
        actorEmail: email,
        inventory,
        rawDocsByCollection,
      });

      // 2. Delete legacy in-Firestore `financialResetBackups` subcollection chunks first
      const legacyBackupDocs = rawDocsByCollection.financialResetBackups || [];
      const deletedBackupChunks = await deleteLegacyFirestoreBackups(legacyBackupDocs);

      // 3. Delete target financial transaction, attempt, webhook, & backup collections in paginated batches
      const deletedCounts: Record<string, number> = {};
      for (const colName of TARGET_FINANCIAL_COLLECTIONS) {
        const docs = rawDocsByCollection[colName] || [];
        let deleted = 0;
        for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
          const batch = adminDb.batch();
          const slice = docs.slice(i, i + BATCH_LIMIT);
          for (const item of slice) {
            batch.delete(adminDb.collection(colName).doc(item.id));
          }
          await batch.commit();
          deleted += slice.length;
        }
        deletedCounts[colName] = deleted;
      }
      if (deletedBackupChunks > 0) {
        deletedCounts["financialResetBackups.chunks"] = deletedBackupChunks;
      }

      // 3b. Delete payment-related test notifications
      const paymentNotifDocs = rawDocsByCollection["notifications:payment_only"] || [];
      let deletedPaymentNotifs = 0;
      for (let i = 0; i < paymentNotifDocs.length; i += BATCH_LIMIT) {
        const batch = adminDb.batch();
        const slice = paymentNotifDocs.slice(i, i + BATCH_LIMIT);
        for (const item of slice) {
          batch.delete(adminDb.collection("notifications").doc(item.id));
        }
        await batch.commit();
        deletedPaymentNotifs += slice.length;
      }
      deletedCounts["notifications:payment_only"] = deletedPaymentNotifs;

      // 4. Zero derived staff wallet balances while keeping bank payout profiles intact
      let zeroedWallets = 0;
      const walletDocs = rawDocsByCollection.staffWallets || [];
      for (let i = 0; i < walletDocs.length; i += BATCH_LIMIT) {
        const batch = adminDb.batch();
        const slice = walletDocs.slice(i, i + BATCH_LIMIT);
        for (const item of slice) {
          batch.set(
            adminDb.collection("staffWallets").doc(item.id),
            buildCleanStaffWalletResetPayload(operationId, nowIso),
            { merge: true }
          );
        }
        await batch.commit();
        zeroedWallets += slice.length;
      }

      // 5. Clean embedded test payment fields WITHOUT deleting operational docs or pricing config
      // CRITICAL (Part F8): Never set non-exempt payment-required accounts or subscriptions to ACTIVE!
      const cleanedEmbeddedCounts: Record<string, number> = {};

      const schoolDocs = rawDocsByCollection["embedded:schools"] || [];
      for (let i = 0; i < schoolDocs.length; i += BATCH_LIMIT) {
        const batch = adminDb.batch();
        for (const item of schoolDocs.slice(i, i + BATCH_LIMIT)) {
          const cleanedBilling = stripTestPaymentFieldsFromBillingObject(item.data.billing);
          const isExempt = Boolean(item.data.billing?.exempt === true);
          const currentOnboarding = String(item.data.onboardingStatus || "").toUpperCase();
          const preservedNonFinancialStatuses = new Set([
            "PENDING_APPROVAL",
            "UNDER_REVIEW",
            "MORE_INFO_REQUIRED",
            "REJECTED",
            "SUSPENDED",
          ]);
          const nextOnboardingStatus = isExempt
            ? currentOnboarding || "ACTIVE"
            : preservedNonFinancialStatuses.has(currentOnboarding)
            ? currentOnboarding
            : "APPROVED_AWAITING_PAYMENT";

          batch.set(
            adminDb.collection("schools").doc(item.id),
            {
              ...(cleanedBilling ? { billing: cleanedBilling } : {}),
              amountPaid: 0,
              lastPaidAt: null,
              paidAt: null,
              lastPaymentReference: null,
              paidThrough: null,
              paymentStatus: isExempt ? "EXEMPT" : "UNPAID",
              onboardingStatus: nextOnboardingStatus,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        await batch.commit();
      }
      cleanedEmbeddedCounts.schools = schoolDocs.length;

      for (const colName of ["users", "parents"] as const) {
        const docs = rawDocsByCollection[`embedded:${colName}`] || [];
        for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
          const batch = adminDb.batch();
          for (const item of docs.slice(i, i + BATCH_LIMIT)) {
            const cleanedBilling = stripTestPaymentFieldsFromBillingObject(item.data.billing);
            if (cleanedBilling) {
              batch.set(
                adminDb.collection(colName).doc(item.id),
                { billing: cleanedBilling, updatedAt: nowIso },
                { merge: true }
              );
            }
          }
          await batch.commit();
        }
        cleanedEmbeddedCounts[colName] = docs.length;
      }

      for (const colName of ["individualStudents", "students"] as const) {
        const docs = rawDocsByCollection[`embedded:${colName}`] || [];
        for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
          const batch = adminDb.batch();
          for (const item of docs.slice(i, i + BATCH_LIMIT)) {
            const cleanedBilling = stripTestPaymentFieldsFromBillingObject(item.data.billing);
            batch.set(
              adminDb.collection(colName).doc(item.id),
              {
                ...(cleanedBilling ? { billing: cleanedBilling } : {}),
                amountPaid: 0,
                remainingBalance: Number(item.data.tuitionFee ?? item.data.fee ?? 0),
                paymentStatus: "UNPAID",
                lastPaidAt: null,
                paidAt: null,
                lastPaymentReference: null,
                paymentReference: null,
                paidThrough: null,
                invoiceIssued: false,
                invoiceReference: null,
                paymentHistory: [],
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
          await batch.commit();
        }
        cleanedEmbeddedCounts[colName] = docs.length;
      }

      const enrollDocs = rawDocsByCollection["embedded:programme_enrollments"] || [];
      for (let i = 0; i < enrollDocs.length; i += BATCH_LIMIT) {
        const batch = adminDb.batch();
        for (const item of enrollDocs.slice(i, i + BATCH_LIMIT)) {
          batch.set(
            adminDb.collection("programme_enrollments").doc(item.id),
            {
              ...stripTestPaymentFieldsFromProgrammeEnrollment(item.data),
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        await batch.commit();
      }
      cleanedEmbeddedCounts.programme_enrollments = enrollDocs.length;

      for (const reqColName of ["enrollment_requests", "enrollmentRequests"] as const) {
        const reqDocs = rawDocsByCollection[`embedded:${reqColName}`] || [];
        for (let i = 0; i < reqDocs.length; i += BATCH_LIMIT) {
          const batch = adminDb.batch();
          for (const item of reqDocs.slice(i, i + BATCH_LIMIT)) {
            batch.set(
              adminDb.collection(reqColName).doc(item.id),
              {
                paymentReference: null,
                paymentStatus: "UNPAID",
                paidAt: null,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
          await batch.commit();
        }
        cleanedEmbeddedCounts[reqColName] = reqDocs.length;
      }

      const subDocs = rawDocsByCollection["embedded:billingSubscriptions"] || [];
      for (let i = 0; i < subDocs.length; i += BATCH_LIMIT) {
        const batch = adminDb.batch();
        for (const item of subDocs.slice(i, i + BATCH_LIMIT)) {
          batch.set(
            adminDb.collection("billingSubscriptions").doc(item.id),
            {
              ...stripTestPaymentFieldsFromSubscription(item.data),
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        await batch.commit();
      }
      cleanedEmbeddedCounts.billingSubscriptions = subDocs.length;

      // 6. Post-reset verification scan
      const verification: Record<string, number> = {};
      for (const colName of TARGET_FINANCIAL_COLLECTIONS) {
        const afterSnap = await adminDb.collection(colName).limit(5).get();
        verification[colName] = afterSnap.size;
      }

      // 7. Record single-execution cutover lock & lightweight permanent audit log (no raw deleted transaction payloads in Firestore)
      const executedByName = String(
        (adminUser as any)?.fullName || (adminUser as any)?.name || email
      );

      await adminDb.doc(CUTOVER_LOCK_DOC_PATH).set(
        {
          executed: true,
          operationId,
          activeProjectId: inventory.activeProjectId,
          executedByUid: decoded.uid,
          executedByEmail: email,
          backupFilePath: backupInfo.backupFilePath,
          backupSha256: backupInfo.backupSha256,
          executedAt: nowIso,
        },
        { merge: true }
      );

      const auditRecord = {
        operationId,
        action: "CONTROLLED_TEST_FINANCIAL_DATA_RESET",
        activeProjectId: inventory.activeProjectId,
        paystackKeyEnvironment: inventory.paystackKeyEnvironment,
        environmentLabel: inventory.environmentLabel,
        executedByUid: decoded.uid,
        executedByEmail: email,
        executedByName,
        previewSignature: inventory.previewSignature,
        backupDocId: backupInfo.backupFilePath,
        backupFilePath: backupInfo.backupFilePath,
        backupByteSize: backupInfo.backupByteSize,
        backupSha256: backupInfo.backupSha256,
        deletedCounts,
        zeroedWallets,
        cleanedEmbeddedCounts,
        postResetRemainingCounts: verification,
        preservedCollections: PRESERVED_COLLECTIONS,
        preservedConfigDocs: PRESERVED_CONFIG_DOCS,
        executedAt: nowIso,
      };

      await adminDb.collection("financialResetAuditLogs").doc(operationId).set(auditRecord);
      await adminDb.collection("adminAuditLogs").add({
        action: "CONTROLLED_TEST_FINANCIAL_DATA_RESET",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName: executedByName,
        targetType: "FINANCIAL_TEST_DATA",
        targetId: operationId,
        metadata: {
          activeProjectId: inventory.activeProjectId,
          deletedCounts,
          zeroedWallets,
          backupFilePath: backupInfo.backupFilePath,
          backupSha256: backupInfo.backupSha256,
        },
        createdAt: nowIso,
      });

      return json(200, {
        stage: "EXECUTED",
        operationId,
        backupDocId: backupInfo.backupFilePath,
        backupFilePath: backupInfo.backupFilePath,
        backupByteSize: backupInfo.backupByteSize,
        backupSha256: backupInfo.backupSha256,
        deletedCounts,
        zeroedWallets,
        cleanedEmbeddedCounts,
        postResetRemainingCounts: verification,
        executedAt: nowIso,
      });
    }

    // Read recent reset audit logs for transparency
    if (action === "list_audit_logs") {
      const snap = await adminDb.collection("financialResetAuditLogs").limit(25).get();
      const logs = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((a: any, b: any) =>
          String(b.executedAt || "").localeCompare(String(a.executedAt || ""))
        );
      return json(200, { logs });
    }

    return json(400, { error: "Unsupported action. Use dry_run, execute, or list_audit_logs." });
  } catch (err: any) {
    console.error("admin-financial-reset error:", err);
    return json(500, { error: err?.message || "Unable to complete financial reset operation." });
  }
};
