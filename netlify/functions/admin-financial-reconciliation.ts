import type { Handler } from "@netlify/functions";
import { randomUUID } from "node:crypto";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  getUserRecord,
  isActiveRecord,
  isPrivilegedRole,
  normaliseRole,
} from "../../api/_lib/billing";
import {
  applyExternalPayoutWalletDelta,
  applyReversalWalletDelta,
  buildExternalPayoutLedgerRecord,
  buildReversingLedgerRecord,
  buildTutorVisibleExternalPayoutRecord,
  computeReconciliationSummary,
  fromKobo,
  normalizePaymentReference,
  validateExternalPayoutInput,
  type FinancialLedgerEntry,
  type PaystackTransferOrTxnSummary,
} from "../../api/_lib/financial-reconciliation-core";

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const tokenFromEvent = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

const plain = (value: any): any => {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (typeof value?.seconds === "number") return new Date(value.seconds * 1000).toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
};

async function fetchLivePaystackSnapshot(): Promise<{
  connected: boolean;
  error: string | null;
  availableBalanceKobo: number | null;
  pendingBalanceKobo: number | null;
  items: PaystackTransferOrTxnSummary[];
}> {
  const secretKey = String(process.env.PAYSTACK_SECRET_KEY || "").trim();
  if (!secretKey) {
    return {
      connected: false,
      error:
        "PAYSTACK_SECRET_KEY is not configured in the server environment. Live Paystack balances and transfers cannot be fetched until configured.",
      availableBalanceKobo: null,
      pendingBalanceKobo: null,
      items: [],
    };
  }

  const headers = {
    Authorization: `Bearer ${secretKey}`,
    "Content-Type": "application/json",
  };

  try {
    const [balRes, txRes, trfRes] = await Promise.all([
      fetch("https://api.paystack.co/balance", { headers }),
      fetch("https://api.paystack.co/transaction?perPage=40", { headers }),
      fetch("https://api.paystack.co/transfer?perPage=40", { headers }),
    ]);

    const balJson: any = await balRes.json().catch(() => ({}));
    if (!balRes.ok || !balJson?.status) {
      return {
        connected: false,
        error: String(balJson?.message || `Paystack balance request failed (HTTP ${balRes.status}).`),
        availableBalanceKobo: null,
        pendingBalanceKobo: null,
        items: [],
      };
    }

    const balances: any[] = Array.isArray(balJson.data) ? balJson.data : [];
    const ngnBalance =
      balances.find((b) => String(b?.currency || "").toUpperCase() === "NGN") || balances[0];
    const availableBalanceKobo =
      ngnBalance && Number.isFinite(Number(ngnBalance.balance))
        ? Math.round(Number(ngnBalance.balance))
        : 0;

    const txJson: any = txRes.ok ? await txRes.json().catch(() => ({})) : {};
    const trfJson: any = trfRes.ok ? await trfRes.json().catch(() => ({})) : {};

    const items: PaystackTransferOrTxnSummary[] = [];
    if (Array.isArray(txJson?.data)) {
      for (const tx of txJson.data) {
        const kobo = Math.round(Number(tx?.amount || 0));
        items.push({
          id: String(tx?.id || tx?.reference || randomUUID()),
          kind: "transaction",
          reference: String(tx?.reference || ""),
          amountKobo: kobo,
          amountNaira: fromKobo(kobo),
          status: String(tx?.status || "unknown").toUpperCase(),
          currency: String(tx?.currency || "NGN").toUpperCase(),
          channel: String(tx?.channel || "paystack"),
          counterparty: String(tx?.customer?.email || tx?.customer?.first_name || "Customer"),
          paidAt: tx?.paid_at ? String(tx.paid_at) : null,
          createdAt: tx?.created_at ? String(tx.created_at) : null,
        });
      }
    }

    if (Array.isArray(trfJson?.data)) {
      for (const trf of trfJson.data) {
        const kobo = Math.round(Number(trf?.amount || 0));
        items.push({
          id: String(trf?.id || trf?.transfer_code || trf?.reference || randomUUID()),
          kind: "transfer",
          reference: String(trf?.reference || trf?.transfer_code || ""),
          amountKobo: kobo,
          amountNaira: fromKobo(kobo),
          status: String(trf?.status || "unknown").toUpperCase(),
          currency: String(trf?.currency || "NGN").toUpperCase(),
          channel: "paystack_transfer",
          counterparty: String(trf?.recipient?.name || trf?.recipient?.details?.account_name || "Transfer Recipient"),
          paidAt: trf?.updatedAt ? String(trf.updatedAt) : null,
          createdAt: trf?.createdAt ? String(trf.createdAt) : null,
        });
      }
    }

    return {
      connected: true,
      error: null,
      availableBalanceKobo,
      pendingBalanceKobo: null,
      items,
    };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof Error ? err.message : "Unable to reach Paystack API.",
      availableBalanceKobo: null,
      pendingBalanceKobo: null,
      items: [],
    };
  }
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (!["GET", "POST"].includes(event.httpMethod)) {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(200, { fallback: true, reason: "ADMIN_SDK_UNAVAILABLE" });
  }

  try {
    const token = tokenFromEvent(event);
    if (!token) return json(401, { error: "Authentication required." });

    const decoded = await adminAuth.verifyIdToken(token);
    const email = String(decoded.email || "").toLowerCase();
    const adminUser = await getUserRecord(decoded.uid, email);
    const adminRole = normaliseRole(adminUser.role);
    const isSuperAdmin = email === "johnrufai242@gmail.com" || adminRole === "superadmin";

    if (!isSuperAdmin && (!isPrivilegedRole(adminRole) || !isActiveRecord(adminUser))) {
      return json(403, { error: "Administrator privileges are required for financial reconciliation." });
    }

    const actor = {
      uid: decoded.uid,
      email,
      name: String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Administrator"),
    };

    const body = event.httpMethod === "POST" ? JSON.parse(event.body || "{}") : {};
    const action =
      event.httpMethod === "GET"
        ? "get_reconciliation_overview"
        : String(body.action || "get_reconciliation_overview").toLowerCase();

    if (action === "get_reconciliation_overview") {
      const [
        paystackSnapshot,
        ledgerSnap,
        walletsSnap,
        withdrawalsSnap,
        paymentsSnap,
        tutorsSnap,
        staffSnap,
        auditSnap,
      ] = await Promise.all([
        fetchLivePaystackSnapshot(),
        adminDb.collection("financialLedgerEntries").limit(200).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("staffWallets").limit(200).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("walletWithdrawals").limit(200).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("payments").limit(400).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("users").where("role", "in", ["TUTOR", "tutor", "INSTRUCTOR", "instructor"]).limit(150).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("users").where("role", "in", ["STAFF", "staff"]).limit(150).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("adminAuditLogs").where("category", "==", "FINANCIAL_RECONCILIATION").limit(60).get().catch(() => ({ docs: [] as any[] })),
      ]);

      const ledgerEntries = ledgerSnap.docs
        .map((d: any) => ({ id: d.id, ...plain(d.data()) }))
        .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      const walletsById = new Map<string, any>();
      walletsSnap.docs.forEach((d: any) => {
        walletsById.set(d.id, { id: d.id, ...plain(d.data()) });
      });

      const tutorMap = new Map<string, any>();
      [...tutorsSnap.docs, ...staffSnap.docs].forEach((d: any) => {
        const u = plain(d.data()) || {};
        const wallet = walletsById.get(d.id) || {};
        tutorMap.set(d.id, {
          id: d.id,
          name: String(u.fullName || u.name || u.displayName || u.email || d.id),
          email: String(u.email || ""),
          availableBalance: Number(wallet.availableBalance || 0),
          reservedBalance: Number(wallet.reservedBalance || 0),
          lifetimeEarned: Number(wallet.lifetimeEarned || 0),
          totalExternalPayouts: Number(wallet.totalExternalPayouts || 0),
        });
      });

      // Ensure wallets without a matching tutor user doc are still included in liabilities
      walletsById.forEach((wallet, walletId) => {
        if (!tutorMap.has(walletId)) {
          tutorMap.set(walletId, {
            id: walletId,
            name: String(wallet.staffName || walletId),
            email: "",
            availableBalance: Number(wallet.availableBalance || 0),
            reservedBalance: Number(wallet.reservedBalance || 0),
            lifetimeEarned: Number(wallet.lifetimeEarned || 0),
            totalExternalPayouts: Number(wallet.totalExternalPayouts || 0),
          });
        }
      });

      const tutorWallets = Array.from(tutorMap.values()).sort(
        (a, b) => b.availableBalance - a.availableBalance
      );

      const payments = paymentsSnap.docs.map((d: any) => ({ id: d.id, ...plain(d.data()) }));
      const withdrawals = withdrawalsSnap.docs.map((d: any) => ({ id: d.id, ...plain(d.data()) }));

      const summary = computeReconciliationSummary({
        paystackConnected: paystackSnapshot.connected,
        paystackError: paystackSnapshot.error,
        paystackAvailableBalanceKobo: paystackSnapshot.availableBalanceKobo,
        paystackPendingBalanceKobo: paystackSnapshot.pendingBalanceKobo,
        payments,
        withdrawals,
        ledgerEntries,
        tutorWallets,
        paystackItems: paystackSnapshot.items,
      });

      const auditLogs = auditSnap.docs
        .map((d: any) => ({ id: d.id, ...plain(d.data()) }))
        .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      return json(200, {
        summary,
        ledgerEntries,
        tutorWallets,
        paystackItems: paystackSnapshot.items,
        auditLogs,
        syncedAt: new Date().toISOString(),
      });
    }

    if (action === "record_external_payout") {
      // CRITICAL: Recording an external payout NEVER initiates a Paystack transfer.
      const validation = validateExternalPayoutInput({
        tutorId: body.tutorId,
        tutorName: body.tutorName,
        tutorEmail: body.tutorEmail,
        amountNaira: Number(body.amountNaira ?? body.amount),
        paymentDate: body.paymentDate,
        paymentReference: body.paymentReference,
        paymentMethod: body.paymentMethod,
        reason: body.reason,
        internalNotes: body.internalNotes,
        matchedPaystackReference: body.matchedPaystackReference,
        allowOverdraftAdjustment: Boolean(body.allowOverdraftAdjustment),
      });

      if (!validation.valid) {
        return json(400, { error: validation.error || "Invalid external payout payload." });
      }

      const tutorId = String(body.tutorId).trim();
      const entryId = `ext_${Date.now()}_${randomUUID().slice(0, 8)}`;
      const withdrawalId = `extw_${Date.now()}_${randomUUID().slice(0, 8)}`;
      const refLockRef = adminDb.collection("financialLedgerRefs").doc(validation.normalizedReference);
      const walletRef = adminDb.collection("staffWallets").doc(tutorId);
      const userRef = adminDb.collection("users").doc(tutorId);
      const ledgerRef = adminDb.collection("financialLedgerEntries").doc(entryId);
      const withdrawalRef = adminDb.collection("walletWithdrawals").doc(withdrawalId);
      const auditRef = adminDb.collection("adminAuditLogs").doc();

      let createdEntry: FinancialLedgerEntry | null = null;
      let nextWalletBalance = 0;

      await adminDb.runTransaction(async (transaction) => {
        const [refLockSnap, walletSnap, userSnap] = await Promise.all([
          transaction.get(refLockRef),
          transaction.get(walletRef),
          transaction.get(userRef),
        ]);

        if (refLockSnap.exists) {
          throw new Error("DUPLICATE_PAYMENT_REFERENCE");
        }

        const userData = userSnap.exists ? userSnap.data() || {} : {};
        const walletData = walletSnap.exists ? walletSnap.data() || {} : {};
        const resolvedTutorName = String(
          body.tutorName || userData.fullName || userData.name || userData.displayName || walletData.staffName || userData.email || "Tutor"
        ).trim();
        const resolvedTutorEmail = String(body.tutorEmail || userData.email || "").trim().toLowerCase();

        const currentAvailable = Number(walletData.availableBalance || 0);
        const delta = applyExternalPayoutWalletDelta({
          currentAvailableNaira: currentAvailable,
          amountKobo: validation.amountKobo,
          allowOverdraftAdjustment: Boolean(body.allowOverdraftAdjustment),
        });
        nextWalletBalance = delta.nextAvailableNaira;

        const nowIso = new Date().toISOString();
        const ledgerRecord = buildExternalPayoutLedgerRecord({
          id: entryId,
          linkedWithdrawalId: withdrawalId,
          input: {
            tutorId,
            tutorName: resolvedTutorName,
            tutorEmail: resolvedTutorEmail,
            amountNaira: fromKobo(validation.amountKobo),
            paymentDate: validation.paymentDateIso,
            paymentReference: String(body.paymentReference).trim(),
            paymentMethod: String(body.paymentMethod).trim(),
            reason: String(body.reason).trim(),
            internalNotes: String(body.internalNotes || "").trim(),
            matchedPaystackReference: body.matchedPaystackReference
              ? String(body.matchedPaystackReference).trim()
              : undefined,
          },
          actor,
          nowIso,
        });

        const tutorPayoutRecord = buildTutorVisibleExternalPayoutRecord(ledgerRecord);
        const prevExternalTotal = Number(walletData.totalExternalPayouts || 0);

        transaction.create(refLockRef, {
          normalizedReference: validation.normalizedReference,
          ledgerEntryId: entryId,
          tutorId,
          createdAt: nowIso,
          createdByUid: actor.uid,
        });

        transaction.create(ledgerRef, ledgerRecord);
        transaction.create(withdrawalRef, tutorPayoutRecord);
        transaction.set(
          walletRef,
          {
            staffId: tutorId,
            staffName: resolvedTutorName,
            availableBalance: delta.nextAvailableNaira,
            totalExternalPayouts: fromKobo(
              Math.round(prevExternalTotal * 100) + validation.amountKobo
            ),
            lastExternalPayoutAt: validation.paymentDateIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );

        transaction.create(auditRef, {
          category: "FINANCIAL_RECONCILIATION",
          action: "RECORD_EXTERNAL_PAYOUT",
          actorUid: actor.uid,
          actorEmail: actor.email,
          actorName: actor.name,
          ledgerEntryId: entryId,
          tutorId,
          tutorName: resolvedTutorName,
          amountKobo: validation.amountKobo,
          amountNaira: ledgerRecord.amountNaira,
          paymentReference: ledgerRecord.paymentReference,
          paymentMethod: ledgerRecord.paymentMethod,
          previousWalletBalance: currentAvailable,
          newWalletBalance: delta.nextAvailableNaira,
          paystackTransferTriggered: false,
          createdAt: nowIso,
        });

        createdEntry = ledgerRecord;
      });

      return json(200, {
        recorded: true,
        paystackTransferTriggered: false,
        entry: createdEntry,
        newTutorAvailableBalance: nextWalletBalance,
      });
    }

    if (action === "reverse_ledger_entry") {
      const entryId = String(body.entryId || "").trim();
      const reason = String(body.reason || "").trim();
      if (!entryId) return json(400, { error: "Ledger entry ID is required." });
      if (reason.length < 3) return json(400, { error: "Provide a clear reason for reversing this entry." });

      const originalRef = adminDb.collection("financialLedgerEntries").doc(entryId);
      const reversalId = `rev_${Date.now()}_${randomUUID().slice(0, 8)}`;
      const reversalRef = adminDb.collection("financialLedgerEntries").doc(reversalId);
      const auditRef = adminDb.collection("adminAuditLogs").doc();

      let reversalEntry: FinancialLedgerEntry | null = null;
      let restoredWalletBalance = 0;

      await adminDb.runTransaction(async (transaction) => {
        const origSnap = await transaction.get(originalRef);
        if (!origSnap.exists) throw new Error("LEDGER_ENTRY_NOT_FOUND");
        const origData = { id: origSnap.id, ...plain(origSnap.data()) } as FinancialLedgerEntry;
        if (origData.status === "REVERSED") throw new Error("ENTRY_ALREADY_REVERSED");
        if (origData.entryType !== "EXTERNAL_PAYOUT") {
          throw new Error("ONLY_EXTERNAL_PAYOUTS_CAN_BE_REVERSED");
        }

        const walletRef = adminDb.collection("staffWallets").doc(origData.tutorId);
        const walletSnap = await transaction.get(walletRef);
        const walletData = walletSnap.exists ? walletSnap.data() || {} : {};
        const currentAvailable = Number(walletData.availableBalance || 0);
        const restored = applyReversalWalletDelta({
          currentAvailableNaira: currentAvailable,
          amountKobo: origData.amountKobo,
        });
        restoredWalletBalance = restored.nextAvailableNaira;

        const nowIso = new Date().toISOString();
        const revRecord = buildReversingLedgerRecord({
          id: reversalId,
          originalEntry: origData,
          reason,
          actor,
          nowIso,
        });

        transaction.create(reversalRef, revRecord);
        transaction.update(originalRef, {
          status: "REVERSED",
          reversedByEntryId: reversalId,
          reversedAt: nowIso,
          reversalReason: reason,
          updatedAt: nowIso,
        });

        if (origData.linkedWithdrawalId) {
          const wRef = adminDb.collection("walletWithdrawals").doc(origData.linkedWithdrawalId);
          const wSnap = await transaction.get(wRef);
          if (wSnap.exists) {
            transaction.update(wRef, {
              status: "REVERSED",
              reversedAt: nowIso,
              updatedAt: nowIso,
            });
          }
        }

        const prevExternalTotal = Number(walletData.totalExternalPayouts || 0);
        transaction.set(
          walletRef,
          {
            availableBalance: restored.nextAvailableNaira,
            totalExternalPayouts: fromKobo(
              Math.max(0, Math.round(prevExternalTotal * 100) - origData.amountKobo)
            ),
            updatedAt: nowIso,
          },
          { merge: true }
        );

        transaction.create(auditRef, {
          category: "FINANCIAL_RECONCILIATION",
          action: "REVERSE_EXTERNAL_PAYOUT",
          actorUid: actor.uid,
          actorEmail: actor.email,
          actorName: actor.name,
          originalEntryId: origData.id,
          reversalEntryId: reversalId,
          tutorId: origData.tutorId,
          tutorName: origData.tutorName,
          amountKobo: origData.amountKobo,
          amountNaira: origData.amountNaira,
          reason,
          previousWalletBalance: currentAvailable,
          newWalletBalance: restored.nextAvailableNaira,
          createdAt: nowIso,
        });

        reversalEntry = revRecord;
      });

      return json(200, {
        reversed: true,
        originalEntryId: entryId,
        reversalEntry,
        newTutorAvailableBalance: restoredWalletBalance,
      });
    }

    if (action === "match_paystack_record") {
      const entryId = String(body.entryId || "").trim();
      const paystackReference = String(body.paystackReference || "").trim();
      if (!entryId || !paystackReference) {
        return json(400, { error: "Both ledger entry ID and Paystack reference are required." });
      }
      const normRef = normalizePaymentReference(paystackReference);
      const nowIso = new Date().toISOString();
      const entryRef = adminDb.collection("financialLedgerEntries").doc(entryId);
      const entrySnap = await entryRef.get();
      if (!entrySnap.exists) {
        return json(404, { error: "Ledger entry not found." });
      }
      await entryRef.update({
        reconciliationStatus: "MATCHED",
        matchedPaystackReference: paystackReference,
        matchedPaystackReferenceNormalized: normRef,
        matchedAt: nowIso,
        matchedByUid: actor.uid,
        updatedAt: nowIso,
      });
      await adminDb.collection("adminAuditLogs").add({
        category: "FINANCIAL_RECONCILIATION",
        action: "MATCH_PAYSTACK_RECORD",
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorName: actor.name,
        ledgerEntryId: entryId,
        matchedPaystackReference: paystackReference,
        createdAt: nowIso,
      });
      return json(200, { matched: true, entryId, matchedPaystackReference: paystackReference });
    }

    return json(400, { error: `Unsupported reconciliation action: ${action}` });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "DUPLICATE_PAYMENT_REFERENCE") {
      return json(409, { error: "This payment reference has already been recorded. Duplicate payouts are blocked." });
    }
    if (code === "INSUFFICIENT_TUTOR_PAYABLE_BALANCE") {
      return json(400, {
        error: "Payout amount exceeds the tutor's available payable balance. Enable overdraft adjustment only if correcting an off-portal advance.",
      });
    }
    if (code === "LEDGER_ENTRY_NOT_FOUND") {
      return json(404, { error: "Ledger entry could not be found." });
    }
    if (code === "ENTRY_ALREADY_REVERSED") {
      return json(409, { error: "This ledger entry has already been reversed." });
    }
    console.error("Financial reconciliation error:", error);
    return json(500, { error: error instanceof Error ? error.message : "Financial reconciliation request failed." });
  }
};
