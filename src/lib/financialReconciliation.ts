import { auth, db } from './firebase';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  updateDoc,
  addDoc,
  where,
} from 'firebase/firestore';
import {
  MIN_TUTOR_WITHDRAWAL_NGN,
  applyExternalPayoutWalletDelta,
  applyReversalWalletDelta,
  buildExternalPayoutLedgerRecord,
  buildReversingLedgerRecord,
  buildTutorVisibleExternalPayoutRecord,
  computeReconciliationSummary,
  fromKobo,
  normalizePaymentReference,
  validateExternalPayoutInput,
  type ExternalPayoutInput,
  type FinancialLedgerEntry,
  type PaystackTransferOrTxnSummary,
  type ReconciliationSummary,
} from '../../api/_lib/financial-reconciliation-core';

export {
  MIN_TUTOR_WITHDRAWAL_NGN,
  sanitizeLedgerEntryForTutor,
  validateTutorWithdrawalAmount,
  type ExternalPayoutInput,
  type FinancialLedgerEntry,
  type PaystackTransferOrTxnSummary,
  type ReconciliationSummary,
} from '../../api/_lib/financial-reconciliation-core';

export interface TutorWalletLiabilityRow {
  id: string;
  name: string;
  email: string;
  availableBalance: number;
  reservedBalance: number;
  lifetimeEarned: number;
  totalExternalPayouts: number;
}

export interface ReconciliationAuditEntry {
  id: string;
  action: string;
  actorName: string;
  actorEmail: string;
  tutorName?: string;
  amountNaira?: number;
  paymentReference?: string;
  reason?: string;
  createdAt: string;
  [key: string]: any;
}

export interface ReconciliationOverviewResponse {
  summary: ReconciliationSummary;
  ledgerEntries: FinancialLedgerEntry[];
  tutorWallets: TutorWalletLiabilityRow[];
  paystackItems: PaystackTransferOrTxnSummary[];
  auditLogs: ReconciliationAuditEntry[];
  syncedAt: string;
  usedFallback?: boolean;
}

const plainTimestamp = (val: any): any => {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (typeof val?.seconds === 'number') return new Date(val.seconds * 1000).toISOString();
  return val;
};

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  return user.getIdToken();
}

async function loadOverviewViaFirestoreFallback(): Promise<ReconciliationOverviewResponse> {
  const [ledgerSnap, walletsSnap, withdrawalsSnap, paymentsSnap, tutorsSnap, staffSnap, auditSnap] =
    await Promise.all([
      getDocs(query(collection(db, 'financialLedgerEntries'), limit(200))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'staffWallets'), limit(200))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'walletWithdrawals'), limit(200))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'payments'), limit(350))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'users'), where('role', 'in', ['TUTOR', 'tutor', 'INSTRUCTOR', 'instructor']), limit(150))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'users'), where('role', 'in', ['STAFF', 'staff']), limit(150))).catch(() => ({ docs: [] as any[] })),
      getDocs(query(collection(db, 'adminAuditLogs'), where('category', '==', 'FINANCIAL_RECONCILIATION'), limit(60))).catch(() => ({ docs: [] as any[] })),
    ]);

  const ledgerEntries = ledgerSnap.docs
    .map((d: any) => ({ id: d.id, ...d.data(), createdAt: plainTimestamp(d.data().createdAt) }))
    .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()) as FinancialLedgerEntry[];

  const walletsById = new Map<string, any>();
  walletsSnap.docs.forEach((d: any) => walletsById.set(d.id, { id: d.id, ...d.data() }));

  const tutorMap = new Map<string, TutorWalletLiabilityRow>();
  [...tutorsSnap.docs, ...staffSnap.docs].forEach((d: any) => {
    const u = d.data() || {};
    const w = walletsById.get(d.id) || {};
    tutorMap.set(d.id, {
      id: d.id,
      name: String(u.fullName || u.name || u.displayName || u.email || d.id),
      email: String(u.email || ''),
      availableBalance: Number(w.availableBalance || 0),
      reservedBalance: Number(w.reservedBalance || 0),
      lifetimeEarned: Number(w.lifetimeEarned || 0),
      totalExternalPayouts: Number(w.totalExternalPayouts || 0),
    });
  });

  walletsById.forEach((w, id) => {
    if (!tutorMap.has(id)) {
      tutorMap.set(id, {
        id,
        name: String(w.staffName || id),
        email: '',
        availableBalance: Number(w.availableBalance || 0),
        reservedBalance: Number(w.reservedBalance || 0),
        lifetimeEarned: Number(w.lifetimeEarned || 0),
        totalExternalPayouts: Number(w.totalExternalPayouts || 0),
      });
    }
  });

  const tutorWallets = Array.from(tutorMap.values()).sort((a, b) => b.availableBalance - a.availableBalance);
  const payments = paymentsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
  const withdrawals = withdrawalsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
  const auditLogs = auditSnap.docs
    .map((d: any) => ({ id: d.id, ...d.data(), createdAt: plainTimestamp(d.data().createdAt) }))
    .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()) as ReconciliationAuditEntry[];

  const summary = computeReconciliationSummary({
    paystackConnected: false,
    paystackError:
      'Live Paystack balance sync requires the deployed server function with PAYSTACK_SECRET_KEY configured. Portal ledger and external payouts remain fully operational.',
    paystackAvailableBalanceKobo: null,
    payments,
    withdrawals,
    ledgerEntries,
    tutorWallets,
    paystackItems: [],
  });

  return {
    summary,
    ledgerEntries,
    tutorWallets,
    paystackItems: [],
    auditLogs,
    syncedAt: new Date().toISOString(),
    usedFallback: true,
  };
}

export async function fetchFinancialReconciliationOverview(): Promise<ReconciliationOverviewResponse> {
  try {
    const token = await getBearerToken();
    const response = await fetch('/.netlify/functions/admin-financial-reconciliation', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const text = await response.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (response.ok && parsed && !parsed.fallback && parsed.summary) {
      return parsed as ReconciliationOverviewResponse;
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(parsed?.error || 'Administrator privileges are required.');
    }
  } catch (err) {
    if (err instanceof Error && /Administrator privileges|Authentication required/i.test(err.message)) {
      throw err;
    }
  }
  return loadOverviewViaFirestoreFallback();
}

export async function recordExternalTutorPayout(
  input: ExternalPayoutInput
): Promise<{ recorded: boolean; entry: FinancialLedgerEntry; newTutorAvailableBalance: number }> {
  const validation = validateExternalPayoutInput(input);
  if (!validation.valid) {
    throw new Error(validation.error || 'Please check the external payout details.');
  }

  try {
    const token = await getBearerToken();
    const response = await fetch('/.netlify/functions/admin-financial-reconciliation', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'record_external_payout',
        ...input,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && !data.fallback) {
      return data;
    }
    if (!data.fallback && response.status >= 400 && response.status < 500) {
      throw new Error(data.error || 'Unable to record external payout.');
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|JSON/i.test(err.message)) {
      throw err;
    }
  }

  // Authenticated Firestore transaction fallback (NEVER initiates Paystack transfer)
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const nowIso = new Date().toISOString();
  const entryId = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const withdrawalId = `extw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const refLockRef = doc(db, 'financialLedgerRefs', validation.normalizedReference);
  const walletRef = doc(db, 'staffWallets', input.tutorId);
  const ledgerRef = doc(db, 'financialLedgerEntries', entryId);
  const withdrawalRef = doc(db, 'walletWithdrawals', withdrawalId);

  const txResult = await runTransaction(db, async (tx) => {
    const [refSnap, walletSnap] = await Promise.all([tx.get(refLockRef), tx.get(walletRef)]);
    if (refSnap.exists()) {
      throw new Error('This payment reference has already been recorded. Duplicate payouts are blocked.');
    }
    const walletData = walletSnap.exists() ? walletSnap.data() || {} : {};
    const currentAvailable = Number(walletData.availableBalance || 0);
    const delta = applyExternalPayoutWalletDelta({
      currentAvailableNaira: currentAvailable,
      amountKobo: validation.amountKobo,
      allowOverdraftAdjustment: Boolean(input.allowOverdraftAdjustment),
    });

    const record = buildExternalPayoutLedgerRecord({
      id: entryId,
      linkedWithdrawalId: withdrawalId,
      input,
      actor: {
        uid: user.uid,
        email: user.email || '',
        name: user.displayName || user.email || 'Administrator',
      },
      nowIso,
    });
    const tutorPayout = buildTutorVisibleExternalPayoutRecord(record);
    const prevExtTotal = Number(walletData.totalExternalPayouts || 0);

    tx.set(refLockRef, {
      normalizedReference: validation.normalizedReference,
      ledgerEntryId: entryId,
      tutorId: input.tutorId,
      createdAt: nowIso,
      createdByUid: user.uid,
    });
    tx.set(ledgerRef, record);
    tx.set(withdrawalRef, tutorPayout);
    tx.set(
      walletRef,
      {
        staffId: input.tutorId,
        staffName: record.tutorName,
        availableBalance: delta.nextAvailableNaira,
        totalExternalPayouts: fromKobo(Math.round(prevExtTotal * 100) + validation.amountKobo),
        lastExternalPayoutAt: validation.paymentDateIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    return { entry: record, nextBalance: delta.nextAvailableNaira };
  });

  await addDoc(collection(db, 'adminAuditLogs'), {
    category: 'FINANCIAL_RECONCILIATION',
    action: 'RECORD_EXTERNAL_PAYOUT',
    actorUid: user.uid,
    actorEmail: user.email || '',
    actorName: user.displayName || user.email || 'Administrator',
    ledgerEntryId: entryId,
    tutorId: input.tutorId,
    tutorName: txResult.entry.tutorName || input.tutorName || 'Tutor',
    amountKobo: validation.amountKobo,
    amountNaira: fromKobo(validation.amountKobo),
    paymentReference: input.paymentReference.trim(),
    paymentMethod: input.paymentMethod,
    paystackTransferTriggered: false,
    createdAt: nowIso,
  }).catch(() => undefined);

  return {
    recorded: true,
    entry: txResult.entry,
    newTutorAvailableBalance: txResult.nextBalance,
  };
}

export async function reverseFinancialLedgerEntry(params: {
  entryId: string;
  reason: string;
}): Promise<{ reversed: boolean; reversalEntry: FinancialLedgerEntry; newTutorAvailableBalance: number }> {
  const cleanReason = String(params.reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('Provide a reversal reason of at least 3 characters.');
  }

  try {
    const token = await getBearerToken();
    const response = await fetch('/.netlify/functions/admin-financial-reconciliation', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'reverse_ledger_entry',
        entryId: params.entryId,
        reason: cleanReason,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && !data.fallback) {
      return data;
    }
    if (!data.fallback && response.status >= 400 && response.status < 500) {
      throw new Error(data.error || 'Unable to reverse ledger entry.');
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|JSON/i.test(err.message)) {
      throw err;
    }
  }

  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const nowIso = new Date().toISOString();
  const reversalId = `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const origRef = doc(db, 'financialLedgerEntries', params.entryId);
  const revRef = doc(db, 'financialLedgerEntries', reversalId);

  let revRecord: FinancialLedgerEntry | null = null;
  let nextBal = 0;

  await runTransaction(db, async (tx) => {
    const origSnap = await tx.get(origRef);
    if (!origSnap.exists()) throw new Error('Ledger entry not found.');
    const origData = { id: origSnap.id, ...origSnap.data() } as FinancialLedgerEntry;
    if (origData.status === 'REVERSED') throw new Error('This ledger entry has already been reversed.');

    const walletRef = doc(db, 'staffWallets', origData.tutorId);
    const walletSnap = await tx.get(walletRef);
    const walletData = walletSnap.exists() ? walletSnap.data() || {} : {};
    const restored = applyReversalWalletDelta({
      currentAvailableNaira: Number(walletData.availableBalance || 0),
      amountKobo: origData.amountKobo,
    });
    nextBal = restored.nextAvailableNaira;

    revRecord = buildReversingLedgerRecord({
      id: reversalId,
      originalEntry: origData,
      reason: cleanReason,
      actor: {
        uid: user.uid,
        email: user.email || '',
        name: user.displayName || user.email || 'Administrator',
      },
      nowIso,
    });

    tx.set(revRef, revRecord);
    tx.update(origRef, {
      status: 'REVERSED',
      reversedByEntryId: reversalId,
      reversedAt: nowIso,
      reversalReason: cleanReason,
      updatedAt: nowIso,
    });

    if (origData.linkedWithdrawalId) {
      const wRef = doc(db, 'walletWithdrawals', origData.linkedWithdrawalId);
      const wSnap = await tx.get(wRef);
      if (wSnap.exists()) {
        tx.update(wRef, { status: 'REVERSED', reversedAt: nowIso, updatedAt: nowIso });
      }
    }

    const prevExtTotal = Number(walletData.totalExternalPayouts || 0);
    tx.set(
      walletRef,
      {
        availableBalance: restored.nextAvailableNaira,
        totalExternalPayouts: fromKobo(Math.max(0, Math.round(prevExtTotal * 100) - origData.amountKobo)),
        updatedAt: nowIso,
      },
      { merge: true }
    );
  });

  await addDoc(collection(db, 'adminAuditLogs'), {
    category: 'FINANCIAL_RECONCILIATION',
    action: 'REVERSE_EXTERNAL_PAYOUT',
    actorUid: user.uid,
    actorEmail: user.email || '',
    actorName: user.displayName || user.email || 'Administrator',
    originalEntryId: params.entryId,
    reversalEntryId: reversalId,
    reason: cleanReason,
    createdAt: nowIso,
  }).catch(() => undefined);

  return { reversed: true, reversalEntry: revRecord!, newTutorAvailableBalance: nextBal };
}

export async function matchLedgerEntryToPaystack(params: {
  entryId: string;
  paystackReference: string;
}): Promise<void> {
  const cleanRef = String(params.paystackReference || '').trim();
  if (!cleanRef) throw new Error('Enter a Paystack reference to match.');

  try {
    const token = await getBearerToken();
    const response = await fetch('/.netlify/functions/admin-financial-reconciliation', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'match_paystack_record',
        entryId: params.entryId,
        paystackReference: cleanRef,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && !data.fallback) return;
    if (!data.fallback && response.status >= 400 && response.status < 500) {
      throw new Error(data.error || 'Unable to match Paystack record.');
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|JSON/i.test(err.message)) {
      throw err;
    }
  }

  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'financialLedgerEntries', params.entryId), {
    reconciliationStatus: 'MATCHED',
    matchedPaystackReference: cleanRef,
    matchedPaystackReferenceNormalized: normalizePaymentReference(cleanRef),
    matchedAt: nowIso,
    matchedByUid: user.uid,
    updatedAt: nowIso,
  });
}
