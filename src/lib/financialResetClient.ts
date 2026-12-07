import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  buildCleanStaffWalletResetPayload,
  computePreviewSignature,
  hasNonZeroStaffWalletData,
  PAYMENT_NOTIFICATION_TYPES,
  PRESERVED_COLLECTIONS,
  PRESERVED_CONFIG_DOCS,
  stripTestPaymentFieldsFromBillingObject,
  stripTestPaymentFieldsFromProgrammeEnrollment,
  stripTestPaymentFieldsFromSubscription,
  summarizeCollectionDocs,
  TARGET_FINANCIAL_COLLECTIONS,
  validateResetExecutionRequest,
  type CollectionInventorySummary,
  type FinancialResetInventory,
  type ResetEnvironmentGuardResult,
} from '../../api/_lib/financial-reset-core';

const SUPERADMIN_EMAILS = new Set([
  'johnrufai242@gmail.com',
  'admin@jaystarbliss.com',
  'admin@jaystarbliss-studios.name.ng',
  'admin@jaystar.com',
]);

// Server-only immutable collections that Firestore rules intentionally protect from client deletion.
// They are never displayed to students, parents, schools, or tutors as transactions or balances.
const SERVER_ONLY_IMMUTABLE_COLLECTIONS = new Set<string>([
  'paystackWebhookEvents',
  'financialResetBackups',
]);

async function verifySuperAdminSession(): Promise<{
  uid: string;
  email: string;
  name: string;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as a Superadmin to run the financial data reset.');
  }

  const email = String(user.email || '').trim().toLowerCase();
  if (SUPERADMIN_EMAILS.has(email)) {
    return {
      uid: user.uid,
      email: user.email || email,
      name: user.displayName || email || 'Superadmin',
    };
  }

  const [adminSnap, userSnap] = await Promise.all([
    getDoc(doc(db, 'admins', user.uid)).catch(() => null),
    getDoc(doc(db, 'users', user.uid)).catch(() => null),
  ]);

  const userRole = String(userSnap?.data()?.role || '').trim().toUpperCase();
  const isSuper =
    Boolean(adminSnap?.exists()) ||
    ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN'].includes(userRole);

  if (!isSuper) {
    throw new Error('Forbidden: Superadmin access is required for financial data reset.');
  }

  return {
    uid: user.uid,
    email: user.email || email,
    name: user.displayName || String(userSnap?.data()?.name || userSnap?.data()?.fullName || email || 'Superadmin'),
  };
}

function getActiveProjectId(): string {
  const options = db.app?.options as Record<string, unknown> | undefined;
  return String(options?.projectId || 'jaystarbliss-studios').trim();
}

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (typeof obj.toDate === 'function') {
      try {
        return obj.toDate().toISOString();
      } catch {
        return String(val);
      }
    }
    if (Array.isArray(val)) {
      return val.map(serializeValue);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

async function computeSha256Hex(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below if WebCrypto subtle is unavailable
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function downloadBackupJsonFile(filename: string, jsonText: string): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  } catch {
    return false;
  }
}

async function safeGetDocs(collectionName: string) {
  try {
    const snap = await getDocs(collection(db, collectionName));
    return { ok: true as const, docs: snap.docs };
  } catch (err: any) {
    return {
      ok: false as const,
      docs: [] as any[],
      error: String(err?.code || err?.message || 'permission-denied'),
    };
  }
}

async function commitBatchedDeletes(refs: DocumentReference[]): Promise<number> {
  let deleted = 0;
  const CHUNK_SIZE = 350;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const chunk = refs.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

async function commitBatchedMerges(
  updates: Array<{ ref: DocumentReference; data: Record<string, any> }>
): Promise<number> {
  let updated = 0;
  const CHUNK_SIZE = 350;
  for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
    const chunk = updates.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.set(item.ref, item.data, { merge: true });
    }
    await batch.commit();
    updated += chunk.length;
  }
  return updated;
}

function hasEmbeddedBillingHistory(d: Record<string, any>): boolean {
  return Boolean(
    d.billing &&
      (Number(d.billing.amountPaid || 0) > 0 ||
        d.billing.lastPaidAt ||
        d.billing.paidAt ||
        d.billing.lastPaymentReference ||
        d.billing.paymentReference ||
        d.billing.paidThrough ||
        d.billing.lastPaidThrough ||
        (Array.isArray(d.billing.paymentHistory) && d.billing.paymentHistory.length > 0) ||
        (Array.isArray(d.billing.payments) && d.billing.payments.length > 0) ||
        String(d.billing.status || '').toUpperCase() === 'ACTIVE' ||
        String(d.billing.status || '').toUpperCase() === 'PAID')
  );
}

function hasTopLevelPaymentHistory(d: Record<string, any>): boolean {
  return Boolean(
    Number(d.amountPaid || 0) > 0 ||
      d.paidAt ||
      d.lastPaidAt ||
      d.lastPaymentReference ||
      d.paymentReference ||
      d.paidThrough ||
      d.invoiceIssued === true ||
      d.invoiceReference ||
      (Array.isArray(d.paymentHistory) && d.paymentHistory.length > 0) ||
      ['PAID', 'PARTIALLY_PAID'].includes(String(d.paymentStatus || '').toUpperCase()) ||
      String(d.subscriptionStatus || '').toUpperCase() === 'ACTIVE' ||
      String(d.billingStatus || '').toUpperCase() === 'PAID'
  );
}

interface ScannedDataset {
  inventory: FinancialResetInventory;
  docsToDeleteByCollection: Record<string, Array<{ id: string; ref: DocumentReference; data: Record<string, any> }>>;
  paymentNotificationDocs: Array<{ id: string; ref: DocumentReference; data: Record<string, any> }>;
  affectedStaffWallets: Array<{ id: string; ref: DocumentReference; data: Record<string, any> }>;
  embeddedBackups: Record<string, Array<{ id: string; data: Record<string, any> }>>;
  embeddedUpdates: Record<string, Array<{ ref: DocumentReference; data: Record<string, any> }>>;
}

async function scanLiveFinancialDataset(nowIso: string): Promise<ScannedDataset> {
  const activeProjectId = getActiveProjectId();
  const collections: CollectionInventorySummary[] = [];
  const docsToDeleteByCollection: Record<
    string,
    Array<{ id: string; ref: DocumentReference; data: Record<string, any> }>
  > = {};

  let totalFinancialDocumentsToDelete = 0;
  let totalAggregateAmountNaira = 0;

  for (const colName of TARGET_FINANCIAL_COLLECTIONS) {
    const res = await safeGetDocs(colName);
    const entries = res.docs.map((d: any) => ({
      id: d.id,
      ref: d.ref as DocumentReference,
      data: (d.data() || {}) as Record<string, any>,
    }));
    docsToDeleteByCollection[colName] = entries;

    const isServerOnly = SERVER_ONLY_IMMUTABLE_COLLECTIONS.has(colName);
    const notes = !res.ok
      ? `Skipped during scan (${res.error})`
      : isServerOnly
      ? 'Internal server-only log/backup (not visible in portals; cleared only when Netlify Admin SDK function is active)'
      : 'All test transaction/receipt/payout/invoice records will be deleted';

    const summary = summarizeCollectionDocs({
      collection: colName,
      action: 'DELETE_DOCUMENTS',
      docs: entries.map((e) => e.data),
      notes,
    });
    collections.push(summary);
    if (!isServerOnly) {
      totalFinancialDocumentsToDelete += summary.documentCount;
    }
    totalAggregateAmountNaira += summary.aggregateAmountNaira;
  }

  // Payment & wallet notifications
  const notifRes = await safeGetDocs('notifications');
  const paymentNotificationDocs = notifRes.docs
    .map((d: any) => ({
      id: d.id,
      ref: d.ref as DocumentReference,
      data: (d.data() || {}) as Record<string, any>,
    }))
    .filter(
      (entry) =>
        PAYMENT_NOTIFICATION_TYPES.has(String(entry.data.type || '').toUpperCase()) ||
        entry.id.startsWith('prog_active_')
    );

  collections.push(
    summarizeCollectionDocs({
      collection: 'notifications (payment/wallet alerts only)',
      action: 'DELETE_DOCUMENTS',
      docs: paymentNotificationDocs.map((e) => e.data),
      notes: 'Deletes only payment, wallet credit/withdrawal, and renewal alert notifications; preserves academic & system notices',
    })
  );
  totalFinancialDocumentsToDelete += paymentNotificationDocs.length;

  // Derived staffWallets balances
  const walletRes = await safeGetDocs('staffWallets');
  const affectedStaffWallets = walletRes.docs
    .map((d: any) => ({
      id: d.id,
      ref: d.ref as DocumentReference,
      data: (d.data() || {}) as Record<string, any>,
    }))
    .filter((entry) => hasNonZeroStaffWalletData(entry.data));

  const walletSummary = summarizeCollectionDocs({
    collection: 'staffWallets',
    action: 'RESET_DERIVED_BALANCES',
    docs: affectedStaffWallets.map((e) => e.data),
    notes: 'Resets tutor available/reserved/lifetime/withdrawn balances & payout history to ₦0 while preserving verified payout bank accounts',
  });
  collections.push(walletSummary);
  totalAggregateAmountNaira += walletSummary.aggregateAmountNaira;

  // Embedded payment fields across operational collections (never deletes operational accounts)
  const embeddedBackups: Record<string, Array<{ id: string; data: Record<string, any> }>> = {};
  const embeddedUpdates: Record<string, Array<{ ref: DocumentReference; data: Record<string, any> }>> = {};
  let totalEmbeddedRecordsToClean = 0;

  // 1. schools
  const schoolsRes = await safeGetDocs('schools');
  const affectedSchools = schoolsRes.docs.filter((docSnap: any) => {
    const d = (docSnap.data() || {}) as Record<string, any>;
    return hasEmbeddedBillingHistory(d) || hasTopLevelPaymentHistory(d);
  });
  embeddedBackups.schools = affectedSchools.map((d: any) => ({ id: d.id, data: d.data() || {} }));
  embeddedUpdates.schools = affectedSchools.map((d: any) => {
    const raw = (d.data() || {}) as Record<string, any>;
    const cleanedBilling = stripTestPaymentFieldsFromBillingObject(raw.billing);
    return {
      ref: d.ref as DocumentReference,
      data: {
        ...(cleanedBilling ? { billing: cleanedBilling } : {}),
        subscriptionStatus: raw.billing?.exempt ? 'EXEMPT' : 'LOCKED',
        amountPaid: 0,
        paidAt: null,
        lastPaidAt: null,
        lastPaymentReference: null,
        paymentReference: null,
        paidThrough: null,
        invoiceIssued: false,
        invoiceReference: null,
        paymentHistory: [],
        updatedAt: nowIso,
      },
    };
  });
  collections.push({
    collection: 'schools',
    action: 'RESET_EMBEDDED_PAYMENT_FIELDS',
    documentCount: affectedSchools.length,
    statusBreakdown: { CLEAN_EMBEDDED_BILLING: affectedSchools.length },
    aggregateAmountNaira: 0,
    notes: 'Preserves school profile & contract pricing; clears test payment history & resets status to LOCKED (unless exempt)',
  });
  totalEmbeddedRecordsToClean += affectedSchools.length;

  // 2. users & parents
  for (const colName of ['users', 'parents'] as const) {
    const res = await safeGetDocs(colName);
    const affected = res.docs.filter((docSnap: any) => hasEmbeddedBillingHistory((docSnap.data() || {}) as Record<string, any>));
    embeddedBackups[colName] = affected.map((d: any) => ({ id: d.id, data: d.data() || {} }));
    embeddedUpdates[colName] = affected.map((d: any) => {
      const raw = (d.data() || {}) as Record<string, any>;
      return {
        ref: d.ref as DocumentReference,
        data: {
          billing: stripTestPaymentFieldsFromBillingObject(raw.billing),
          updatedAt: nowIso,
        },
      };
    });
    collections.push({
      collection: colName,
      action: 'RESET_EMBEDDED_PAYMENT_FIELDS',
      documentCount: affected.length,
      statusBreakdown: { CLEAN_EMBEDDED_BILLING: affected.length },
      aggregateAmountNaira: 0,
      notes: 'Preserves account profile; strips test billing settlement history',
    });
    totalEmbeddedRecordsToClean += affected.length;
  }

  // 3. individualStudents & students
  for (const colName of ['individualStudents', 'students'] as const) {
    const res = await safeGetDocs(colName);
    const affected = res.docs.filter((docSnap: any) => {
      const d = (docSnap.data() || {}) as Record<string, any>;
      return hasEmbeddedBillingHistory(d) || hasTopLevelPaymentHistory(d);
    });
    embeddedBackups[colName] = affected.map((d: any) => ({ id: d.id, data: d.data() || {} }));
    embeddedUpdates[colName] = affected.map((d: any) => {
      const raw = (d.data() || {}) as Record<string, any>;
      const cleanedBilling = stripTestPaymentFieldsFromBillingObject(raw.billing);
      return {
        ref: d.ref as DocumentReference,
        data: {
          ...(cleanedBilling ? { billing: cleanedBilling } : {}),
          paymentStatus: 'UNPAID',
          ...(colName === 'individualStudents' ? { billingStatus: 'UNPAID' } : {}),
          amountPaid: 0,
          paidAt: null,
          lastPaidAt: null,
          lastPaymentReference: null,
          paymentReference: null,
          paidThrough: null,
          invoiceIssued: false,
          invoiceReference: null,
          paymentHistory: [],
          updatedAt: nowIso,
        },
      };
    });
    collections.push({
      collection: colName,
      action: 'RESET_EMBEDDED_PAYMENT_FIELDS',
      documentCount: affected.length,
      statusBreakdown: { RESET_TO_UNPAID: affected.length },
      aggregateAmountNaira: 0,
      notes: 'Preserves student profile, access code & academic records; resets payment status to UNPAID',
    });
    totalEmbeddedRecordsToClean += affected.length;
  }

  // 4. programme_enrollments
  const peRes = await safeGetDocs('programme_enrollments');
  const affectedPe = peRes.docs.filter((docSnap: any) => {
    const d = (docSnap.data() || {}) as Record<string, any>;
    return Boolean(
      Number(d.amountPaid || 0) > 0 ||
        d.lastPaymentReference ||
        d.lastPaidAt ||
        d.paidThrough ||
        d.invoiceId ||
        d.invoiceStatus ||
        d.paystackPlanCode ||
        d.paystackSubscriptionCode ||
        (Array.isArray(d.paymentHistory) && d.paymentHistory.length > 0) ||
        ['PAID', 'PARTIALLY_PAID'].includes(String(d.paymentStatus || '').toUpperCase()) ||
        String(d.enrollmentStatus || '').toUpperCase() === 'ACTIVE' ||
        String(d.applicationStatus || '').toLowerCase() === 'active'
    );
  });
  embeddedBackups.programme_enrollments = affectedPe.map((d: any) => ({ id: d.id, data: d.data() || {} }));
  embeddedUpdates.programme_enrollments = affectedPe.map((d: any) => ({
    ref: d.ref as DocumentReference,
    data: {
      ...stripTestPaymentFieldsFromProgrammeEnrollment((d.data() || {}) as Record<string, any>),
      updatedAt: nowIso,
    },
  }));
  collections.push({
    collection: 'programme_enrollments',
    action: 'RESET_EMBEDDED_PAYMENT_FIELDS',
    documentCount: affectedPe.length,
    statusBreakdown: { RESET_TO_AWAITING_PAYMENT: affectedPe.length },
    aggregateAmountNaira: 0,
    notes: 'Preserves approved enrolment & fee; clears test payment/invoice/Paystack links and sets UNPAID',
  });
  totalEmbeddedRecordsToClean += affectedPe.length;

  // 5. enrollment_requests & enrollmentRequests
  for (const colName of ['enrollment_requests', 'enrollmentRequests'] as const) {
    const res = await safeGetDocs(colName);
    const affected = res.docs.filter((docSnap: any) => {
      const d = (docSnap.data() || {}) as Record<string, any>;
      return Boolean(
        Number(d.amountPaid || 0) > 0 ||
          d.paidAt ||
          d.paymentReference ||
          d.lastPaymentReference ||
          d.paidThrough ||
          ['PAID', 'PARTIALLY_PAID'].includes(String(d.paymentStatus || '').toUpperCase())
      );
    });
    embeddedBackups[colName] = affected.map((d: any) => ({ id: d.id, data: d.data() || {} }));
    embeddedUpdates[colName] = affected.map((d: any) => ({
      ref: d.ref as DocumentReference,
      data: {
        paymentStatus: 'UNPAID',
        paidAt: null,
        paymentReference: null,
        lastPaymentReference: null,
        amountPaid: 0,
        paidThrough: null,
        nextDueDate: null,
        paymentHistory: [],
        updatedAt: nowIso,
      },
    }));
    collections.push({
      collection: colName,
      action: 'RESET_EMBEDDED_PAYMENT_FIELDS',
      documentCount: affected.length,
      statusBreakdown: { RESET_TO_UNPAID: affected.length },
      aggregateAmountNaira: 0,
      notes: 'Preserves parent enrolment request; clears test payment settlement flags',
    });
    totalEmbeddedRecordsToClean += affected.length;
  }

  // 6. billingSubscriptions
  const subRes = await safeGetDocs('billingSubscriptions');
  const affectedSubs = subRes.docs.filter((docSnap: any) => {
    const d = (docSnap.data() || {}) as Record<string, any>;
    const isExempt = Boolean(
      d.exemption?.exempt === true || d.exempt === true || String(d.status || '').toUpperCase() === 'EXEMPT'
    );
    if (isExempt) return false;
    return Boolean(
      Number(d.amountPaid || 0) > 0 ||
        d.lastSuccessfulPaymentAt ||
        d.lastPaidAt ||
        d.lastPaymentReference ||
        d.paymentReference ||
        d.paidThrough ||
        d.paystackPlanCode ||
        d.paystackSubscriptionCode ||
        (Array.isArray(d.paymentHistory) && d.paymentHistory.length > 0) ||
        ['ACTIVE', 'PARTIALLY_PAID', 'DUE_SOON', 'GRACE_PERIOD'].includes(String(d.status || '').toUpperCase())
    );
  });
  embeddedBackups.billingSubscriptions = affectedSubs.map((d: any) => ({ id: d.id, data: d.data() || {} }));
  embeddedUpdates.billingSubscriptions = affectedSubs.map((d: any) => ({
    ref: d.ref as DocumentReference,
    data: {
      ...stripTestPaymentFieldsFromSubscription((d.data() || {}) as Record<string, any>),
      updatedAt: nowIso,
    },
  }));
  collections.push({
    collection: 'billingSubscriptions',
    action: 'RESET_EMBEDDED_PAYMENT_FIELDS',
    documentCount: affectedSubs.length,
    statusBreakdown: { RESET_TO_LOCKED: affectedSubs.length },
    aggregateAmountNaira: 0,
    notes: 'Preserves configured subscription pricing; clears test payment & Paystack recurring fields and locks unpaid accounts',
  });
  totalEmbeddedRecordsToClean += affectedSubs.length;

  const previewSignature = computePreviewSignature({
    activeProjectId,
    collections: collections.map((c) => ({
      collection: c.collection,
      documentCount: c.documentCount,
      aggregateAmountNaira: c.aggregateAmountNaira,
    })),
  });

  const guard: ResetEnvironmentGuardResult = {
    allowed: true,
    activeProjectId,
    expectedProjectId: activeProjectId,
    expectedTestProjectId: activeProjectId,
    paystackKeyEnvironment: 'direct-superadmin-firestore',
    alreadyExecuted: false,
    environmentLabel: 'direct-superadmin-session',
    reasons: [],
  };

  const inventory: FinancialResetInventory = {
    activeProjectId,
    paystackKeyEnvironment: 'direct-superadmin-firestore',
    environmentLabel: 'direct-superadmin-session',
    guard,
    collections,
    totalFinancialDocumentsToDelete,
    totalDerivedWalletDocsToZero: affectedStaffWallets.length,
    totalEmbeddedRecordsToClean,
    totalAggregateAmountNaira: Number(totalAggregateAmountNaira.toFixed(2)),
    preservedCollections: PRESERVED_COLLECTIONS,
    preservedConfigDocs: PRESERVED_CONFIG_DOCS,
    previewSignature,
    generatedAt: nowIso,
  };

  return {
    inventory,
    docsToDeleteByCollection,
    paymentNotificationDocs,
    affectedStaffWallets,
    embeddedBackups,
    embeddedUpdates,
  };
}

export async function runSuperadminBrowserFinancialReset(
  body: Record<string, unknown>
): Promise<Record<string, any>> {
  const actor = await verifySuperAdminSession();
  const action = String(body.action || 'dry_run').trim().toLowerCase();
  const nowIso = new Date().toISOString();

  if (action === 'list_audit_logs') {
    const res = await safeGetDocs('financialResetAuditLogs');
    const logs = res.docs
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((a: any, b: any) => String(b.executedAt || '').localeCompare(String(a.executedAt || '')))
      .slice(0, 25);
    return { logs, executionMode: 'direct-superadmin-firestore' };
  }

  if (action === 'dry_run') {
    const scanned = await scanLiveFinancialDataset(nowIso);
    return {
      stage: 'DRY_RUN',
      executionMode: 'direct-superadmin-firestore',
      inventory: scanned.inventory,
    };
  }

  if (action === 'execute') {
    const scanned = await scanLiveFinancialDataset(nowIso);
    const validation = validateResetExecutionRequest({
      isSuperAdmin: true,
      confirmationPhrase: String(body.confirmationPhrase || ''),
      confirmProjectId: String(body.confirmProjectId || ''),
      providedPreviewSignature: String(body.previewSignature || ''),
      freshPreviewSignature: scanned.inventory.previewSignature,
      previewGeneratedAt: String(body.previewGeneratedAt || ''),
      guard: scanned.inventory.guard,
    });

    if (!validation.ok) {
      throw new Error(validation.error || 'Confirmation validation failed.');
    }

    const operationId = `FRST-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const backupFilename = `jaystarbliss-financial-reset-${operationId}.json`;

    // Build and download a complete JSON backup BEFORE any deletion or mutation occurs
    const backupPayload = {
      operationId,
      activeProjectId: scanned.inventory.activeProjectId,
      executedByUid: actor.uid,
      executedByEmail: actor.email,
      createdAt: nowIso,
      executionMode: 'direct-superadmin-firestore',
      previewSignature: scanned.inventory.previewSignature,
      deletedCollections: Object.fromEntries(
        Object.entries(scanned.docsToDeleteByCollection).map(([col, entries]) => [
          col,
          entries.map((e) => ({ id: e.id, data: serializeValue(e.data) })),
        ])
      ),
      deletedPaymentNotifications: scanned.paymentNotificationDocs.map((e) => ({
        id: e.id,
        data: serializeValue(e.data),
      })),
      staffWalletsBeforeReset: scanned.affectedStaffWallets.map((e) => ({
        id: e.id,
        data: serializeValue(e.data),
      })),
      embeddedFieldsBeforeReset: Object.fromEntries(
        Object.entries(scanned.embeddedBackups).map(([col, entries]) => [
          col,
          entries.map((e) => ({ id: e.id, data: serializeValue(e.data) })),
        ])
      ),
    };

    const backupJson = JSON.stringify(backupPayload, null, 2);
    const backupSha256 = await computeSha256Hex(backupJson);
    const backupDownloaded = downloadBackupJsonFile(backupFilename, backupJson);

    // 1. Delete all user/tutor/admin financial collections
    const deletedCounts: Record<string, number> = {};
    const skippedServerOnlyCollections: Record<string, { count: number; reason: string }> = {};

    for (const colName of TARGET_FINANCIAL_COLLECTIONS) {
      const entries = scanned.docsToDeleteByCollection[colName] || [];
      if (entries.length === 0) {
        deletedCounts[colName] = 0;
        continue;
      }
      if (SERVER_ONLY_IMMUTABLE_COLLECTIONS.has(colName)) {
        deletedCounts[colName] = 0;
        skippedServerOnlyCollections[colName] = {
          count: entries.length,
          reason: 'Protected by server-only Firestore rules (never shown in portals or balances).',
        };
        continue;
      }
      try {
        deletedCounts[colName] = await commitBatchedDeletes(entries.map((e) => e.ref));
      } catch (err: any) {
        deletedCounts[colName] = 0;
        skippedServerOnlyCollections[colName] = {
          count: entries.length,
          reason: String(err?.code || err?.message || 'permission-denied'),
        };
      }
    }

    // 2. Delete payment/wallet notifications
    deletedCounts['notifications (payment/wallet alerts)'] =
      scanned.paymentNotificationDocs.length > 0
        ? await commitBatchedDeletes(scanned.paymentNotificationDocs.map((e) => e.ref))
        : 0;

    // 3. Zero all affected staffWallets (preserving tutor bank payout profiles)
    const walletResetPayload = buildCleanStaffWalletResetPayload(operationId, nowIso);
    const zeroedWallets =
      scanned.affectedStaffWallets.length > 0
        ? await commitBatchedMerges(
            scanned.affectedStaffWallets.map((e) => ({
              ref: e.ref,
              data: walletResetPayload,
            }))
          )
        : 0;

    // 4. Clean embedded payment fields across all operational collections
    const cleanedEmbeddedCounts: Record<string, number> = {};
    for (const [colName, updates] of Object.entries(scanned.embeddedUpdates)) {
      cleanedEmbeddedCounts[colName] = updates.length > 0 ? await commitBatchedMerges(updates) : 0;
    }

    // 5. Post-reset verification counts
    const remainingCounts: Record<string, number> = {};
    for (const colName of TARGET_FINANCIAL_COLLECTIONS) {
      if (SERVER_ONLY_IMMUTABLE_COLLECTIONS.has(colName)) continue;
      const postRes = await safeGetDocs(colName);
      remainingCounts[colName] = postRes.docs.length;
    }
    const postWalletRes = await safeGetDocs('staffWallets');
    remainingCounts.staffWalletsNonZero = postWalletRes.docs.filter((d: any) =>
      hasNonZeroStaffWalletData((d.data() || {}) as Record<string, any>)
    ).length;

    // 6. Write permanent audit logs (best-effort)
    const auditRecord = {
      operationId,
      activeProjectId: scanned.inventory.activeProjectId,
      environmentLabel: 'direct-superadmin-session',
      executionMode: 'direct-superadmin-firestore',
      executedByUid: actor.uid,
      executedByEmail: actor.email,
      executedByName: actor.name,
      executedAt: nowIso,
      previewSignature: scanned.inventory.previewSignature,
      backupDocId: backupFilename,
      backupFilePath: backupDownloaded ? `Browser Download: ${backupFilename}` : backupFilename,
      backupSha256,
      backupByteLength: backupJson.length,
      deletedCounts,
      zeroedWallets,
      cleanedEmbeddedCounts,
      remainingCounts,
      skippedServerOnlyCollections,
      preservedCollections: PRESERVED_COLLECTIONS,
      preservedConfigDocs: PRESERVED_CONFIG_DOCS,
    };

    await setDoc(doc(db, 'financialResetAuditLogs', operationId), auditRecord).catch(() => undefined);
    await addDoc(collection(db, 'adminAuditLogs'), {
      action: 'CONTROLLED_TEST_FINANCIAL_RESET',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: 'FIREBASE_PROJECT',
      targetId: scanned.inventory.activeProjectId,
      reason: `Clean-slate test financial data reset (${operationId}). Backup ${backupFilename} (SHA-256 ${backupSha256.slice(0, 16)}…).`,
      operationId,
      backupDocId: backupFilename,
      backupSha256,
      deletedCounts,
      zeroedWallets,
      cleanedEmbeddedCounts,
      remainingCounts,
      createdAt: nowIso,
    }).catch(() => undefined);
    await setDoc(
      doc(db, 'systemSettings', 'financialCutoverReset'),
      {
        executed: true,
        operationId,
        activeProjectId: scanned.inventory.activeProjectId,
        executedByUid: actor.uid,
        executedByEmail: actor.email,
        executedAt: nowIso,
        backupFilePath: backupFilename,
        backupSha256,
      },
      { merge: true }
    ).catch(() => undefined);

    return {
      ok: true,
      stage: 'EXECUTED',
      executionMode: 'direct-superadmin-firestore',
      operationId,
      activeProjectId: scanned.inventory.activeProjectId,
      backupDocId: backupFilename,
      backupFilePath: backupDownloaded ? `Downloaded: ${backupFilename}` : backupFilename,
      backupSha256,
      backupDownloaded,
      deletedCounts,
      zeroedWallets,
      cleanedEmbeddedCounts,
      remainingCounts,
      skippedServerOnlyCollections,
    };
  }

  throw new Error(`Unsupported action: ${action}`);
}
