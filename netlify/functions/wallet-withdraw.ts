import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  getPaymentConfig,
  getUserRecord,
  normaliseRole,
  isStaffRole,
  isPrivilegedRole,
  isActiveRecord,
  calculateWithdrawalFee,
} from "../../api/_lib/billing";
import {
  createPortalNotification,
  resolveDeliverableEmail,
  resolvePlatformAdminEmails,
} from "../../api/_lib/email";

const tokenFromEvent = (event: any) => {
  const h = event.headers?.authorization || event.headers?.Authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  },
  body: JSON.stringify(body),
});

const roundNaira = (val: unknown): number => {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(2));
};

/**
 * Classifies whether a Paystack transfer rejection is caused by platform-side payout
 * constraints (e.g., Paystack merchant transfer balance not yet funded, starter business
 * transfer limit, OTP requirement, or temporary Paystack gateway outage) rather than
 * an invalid tutor bank account.
 */
export function isPlatformPayoutQueueCondition(
  httpStatus: number,
  providerMessage: string,
  providerStatus?: string
): boolean {
  const msg = String(providerMessage || "").toLowerCase();
  const st = String(providerStatus || "").toUpperCase();
  if (st === "OTP") return true;
  if (httpStatus >= 500 || httpStatus === 429 || httpStatus === 0) return true;
  return (
    msg.includes("balance is not enough") ||
    msg.includes("insufficient") ||
    msg.includes("starter business") ||
    msg.includes("third party payout") ||
    msg.includes("third-party payout") ||
    msg.includes("transfer is disabled") ||
    msg.includes("transfers are not enabled") ||
    msg.includes("cannot initiate third party") ||
    msg.includes("otp") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("service unavailable")
  );
}

async function safeNotify(payload: Parameters<typeof createPortalNotification>[0]) {
  try {
    await Promise.race([
      createPortalNotification(payload),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch (err) {
    console.warn("[wallet-withdraw] Non-blocking notification warning:", err);
  }
}

async function notifyPlatformAdminsOfQueuedWithdrawal(params: {
  withdrawalId: string;
  staffName: string;
  grossAmount: number;
  serviceFee: number;
  netAmount: number;
  bankName: string;
  accountName: string;
  bankLast4: string;
  transferReference: string;
  diagnostic: string;
}) {
  try {
    const adminSnap = await adminDb
      .collection("users")
      .where("role", "in", ["SUPER_ADMIN", "ADMIN", "super_admin", "admin"])
      .limit(10)
      .get()
      .catch(() => ({ docs: [] as any[] }));

    const notified = new Set<string>();
    const tasks: Promise<unknown>[] = [];

    for (const d of adminSnap.docs) {
      const u = d.data() || {};
      if (!isActiveRecord(u)) continue;
      const adminEmail = resolveDeliverableEmail([u.verifiedProfileEmail, u.contactEmail, u.email]).email;
      notified.add(d.id);
      tasks.push(
        safeNotify({
          recipientId: d.id,
          email: adminEmail || undefined,
          recipientRole: "admin",
          category: "operational",
          sendEmail: Boolean(adminEmail),
          idempotencyKey: `wallet_wd_admin_queue_${params.withdrawalId}_${d.id}`,
          title: `Staff withdrawal queued for treasury payout (₦${params.netAmount.toLocaleString()})`,
          message: `${params.staffName} requested ₦${params.grossAmount.toLocaleString()} (net ₦${params.netAmount.toLocaleString()} after ₦${params.serviceFee.toLocaleString()} fee) to ${params.accountName}${params.bankName ? ` (${params.bankName})` : ""} ending ${params.bankLast4}. Instant Paystack transfer was queued (${params.diagnostic}). Open Admin Billing to retry Paystack or mark paid after manual transfer.`,
          type: "ADMIN_WITHDRAWAL_QUEUE",
          data: {
            withdrawalId: params.withdrawalId,
            transferReference: params.transferReference,
            grossAmount: params.grossAmount,
            netAmount: params.netAmount,
            staffName: params.staffName,
          },
        })
      );
    }

    if (notified.size === 0) {
      const platformAdminEmails = await resolvePlatformAdminEmails();
      const primaryAdminEmail = platformAdminEmails[0] || undefined;
      tasks.push(
        safeNotify({
          recipientId: "admin_treasury",
          email: primaryAdminEmail,
          recipientRole: "admin",
          category: "operational",
          sendEmail: Boolean(primaryAdminEmail),
          idempotencyKey: `wallet_wd_admin_queue_${params.withdrawalId}_primary`,
          title: `Staff withdrawal queued for treasury payout (₦${params.netAmount.toLocaleString()})`,
          message: `${params.staffName} requested ₦${params.grossAmount.toLocaleString()} (net ₦${params.netAmount.toLocaleString()}) to ${params.accountName} ending ${params.bankLast4}. Ref: ${params.transferReference}.`,
          type: "ADMIN_WITHDRAWAL_QUEUE",
          data: { withdrawalId: params.withdrawalId, transferReference: params.transferReference },
        })
      );
    }

    await Promise.all(tasks);
  } catch (err) {
    console.warn("[wallet-withdraw] Admin queue alert warning:", err);
  }
}

async function releaseReservation(withdrawalId: string, staffId: string, amount: number, reason: string, status: "FAILED" | "CANCELLED" = "FAILED") {
  const walletRef = adminDb.collection("staffWallets").doc(staffId);
  const withdrawalRef = adminDb.collection("walletWithdrawals").doc(withdrawalId);
  await adminDb.runTransaction(async (transaction) => {
    const [walletSnap, withdrawalSnap] = await Promise.all([
      transaction.get(walletRef),
      transaction.get(withdrawalRef),
    ]);
    if (!withdrawalSnap.exists) return;
    const wData = withdrawalSnap.data() || {};
    const currentStatus = String(wData.status || "").toUpperCase();
    if (!["PROCESSING", "PENDING_ADMIN_PAYOUT"].includes(currentStatus)) return;
    const wallet = walletSnap.exists ? walletSnap.data() || {} : {};
    const nextAvailable = roundNaira(roundNaira(wallet.availableBalance ?? wallet.balance ?? 0) + amount);
    const nextReserved = roundNaira(Math.max(0, roundNaira(wallet.reservedBalance ?? 0) - amount));
    transaction.set(
      walletRef,
      {
        availableBalance: nextAvailable,
        reservedBalance: nextReserved,
        updatedAt: new Date(),
      },
      { merge: true }
    );
    transaction.update(withdrawalRef, {
      status,
      failureReason: reason,
      refundedToWalletAt: new Date(),
      updatedAt: new Date(),
    });
  });
}

async function finaliseSuccessfulWithdrawal(
  withdrawalId: string,
  staffId: string,
  amount: number,
  serviceFee: number,
  extraFields: Record<string, unknown> = {}
) {
  const walletRef = adminDb.collection("staffWallets").doc(staffId);
  const withdrawalRef = adminDb.collection("walletWithdrawals").doc(withdrawalId);
  await adminDb.runTransaction(async (transaction) => {
    const [walletSnap, withdrawalSnap] = await Promise.all([
      transaction.get(walletRef),
      transaction.get(withdrawalRef),
    ]);
    if (!withdrawalSnap.exists) return;
    const wData = withdrawalSnap.data() || {};
    const currentStatus = String(wData.status || "").toUpperCase();
    if (!["PROCESSING", "PENDING_ADMIN_PAYOUT"].includes(currentStatus)) return;
    const wallet = walletSnap.exists ? walletSnap.data() || {} : {};
    const nextReserved = roundNaira(Math.max(0, roundNaira(wallet.reservedBalance ?? 0) - amount));
    transaction.set(
      walletRef,
      {
        reservedBalance: nextReserved,
        updatedAt: new Date(),
      },
      { merge: true }
    );
    transaction.update(withdrawalRef, {
      status: "PAID",
      paidAt: new Date(),
      serviceFee,
      netAmount: roundNaira(amount - serviceFee),
      updatedAt: new Date(),
      ...extraFields,
    });
  });
}

async function attemptPaystackTransfer(params: {
  accountName: string;
  accountNumber: string;
  bankCode: string;
  netAmount: number;
  transferReference: string;
  reason: string;
  existingRecipientCode?: string;
}): Promise<
  | { ok: true; recipientCode: string; transferCode: string | null; transferId: string | number | null; transferStatus: string; providerMessage: string | null }
  | { ok: false; stage: "recipient" | "transfer"; httpStatus: number; message: string; transferStatus?: string; recipientCode?: string }
> {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return {
      ok: false,
      stage: "transfer",
      httpStatus: 503,
      message: "Automatic Paystack transfer gateway is not configured.",
    };
  }

  let recipientCode = String(params.existingRecipientCode || "").trim();
  if (!recipientCode) {
    try {
      const recipientResponse = await fetch("https://api.paystack.co/transferrecipient", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "nuban",
          name: params.accountName,
          account_number: params.accountNumber,
          bank_code: params.bankCode,
          currency: "NGN",
        }),
      });
      const recipientData = await recipientResponse.json().catch(() => ({}));
      if (!recipientResponse.ok || !recipientData.status || !recipientData.data?.recipient_code) {
        return {
          ok: false,
          stage: "recipient",
          httpStatus: recipientResponse.status,
          message: String(recipientData.message || "The payout bank account could not be registered with Paystack."),
        };
      }
      recipientCode = String(recipientData.data.recipient_code);
    } catch {
      return {
        ok: false,
        stage: "recipient",
        httpStatus: 0,
        message: "Paystack recipient service temporarily unreachable.",
      };
    }
  }

  try {
    const transferResponse = await fetch("https://api.paystack.co/transfer", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source: "balance",
        amount: Math.round(params.netAmount * 100),
        recipient: recipientCode,
        reference: params.transferReference,
        reason: params.reason,
        currency: "NGN",
      }),
    });
    const transferData = await transferResponse.json().catch(() => ({}));
    const transferStatus = String(transferData.data?.status || "").toUpperCase();

    if (!transferResponse.ok || !transferData.status) {
      return {
        ok: false,
        stage: "transfer",
        httpStatus: transferResponse.status,
        message: String(transferData.message || "Paystack transfer could not be initiated."),
        transferStatus,
        recipientCode,
      };
    }

    if (transferStatus === "OTP") {
      return {
        ok: false,
        stage: "transfer",
        httpStatus: 409,
        message: "Paystack transfer OTP confirmation is enabled on the merchant account.",
        transferStatus: "OTP",
        recipientCode,
      };
    }

    return {
      ok: true,
      recipientCode,
      transferCode: transferData.data?.transfer_code || null,
      transferId: transferData.data?.id || null,
      transferStatus: transferStatus || "PENDING",
      providerMessage: transferData.message || null,
    };
  } catch {
    return {
      ok: false,
      stage: "transfer",
      httpStatus: 0,
      message: "Paystack transfer service temporarily unreachable.",
      recipientCode,
    };
  }
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });
  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, { error: "Wallet service is temporarily unavailable." });
  }

  try {
    const token = tokenFromEvent(event);
    if (!token) return json(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(token);
    const user = await getUserRecord(decoded.uid, decoded.email);
    const role = normaliseRole(user.role);
    if (!isActiveRecord(user)) {
      return json(403, { error: "Your account is not active." });
    }

    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "").toLowerCase().trim();

    // =========================================================================
    // ADMIN PAYOUT & TREASURY ACTIONS (Privileged Roles Only)
    // =========================================================================
    if (
      ["mark_withdrawal_paid", "reject_withdrawal", "retry_paystack_payout", "admin_disburse"].includes(
        action
      )
    ) {
      if (!isPrivilegedRole(role)) {
        return json(403, { error: "Only Platform Administrators can manage treasury disbursements." });
      }

      if (action === "mark_withdrawal_paid") {
        const withdrawalId = String(body.withdrawalId || "").trim();
        const externalReference = String(body.externalReference || body.reference || "").trim().slice(0, 120);
        const adminNote = String(body.adminNote || body.note || "").trim().slice(0, 500);
        if (!withdrawalId) return json(400, { error: "withdrawalId is required." });

        const snap = await adminDb.collection("walletWithdrawals").doc(withdrawalId).get();
        if (!snap.exists) return json(404, { error: "Withdrawal request not found." });
        const w = snap.data() || {};
        const st = String(w.status || "").toUpperCase();
        if (st === "PAID") return json(200, { ok: true, alreadyPaid: true, status: "PAID" });
        if (!["PENDING_ADMIN_PAYOUT", "PROCESSING"].includes(st)) {
          return json(409, { error: `Cannot mark a ${st} withdrawal as paid.` });
        }

        const gross = roundNaira(w.grossAmount ?? w.amount ?? 0);
        const serviceFee = roundNaira(w.serviceFee ?? 0);
        const net = roundNaira(w.netAmount ?? gross - serviceFee);

        await finaliseSuccessfulWithdrawal(withdrawalId, String(w.staffId), gross, serviceFee, {
          payoutMode: "MANUAL_TREASURY_SETTLEMENT",
          providerStatus: "PAID_MANUALLY",
          externalReference: externalReference || w.transferReference || withdrawalId,
          adminNote: adminNote || "Settled manually from Jaystarbliss treasury.",
          settledBy: decoded.uid,
          settledByEmail: decoded.email || "",
        });

        await safeNotify({
          recipientId: String(w.staffId),
          email: w.staffEmail || undefined,
          title: "Withdrawal paid to your bank account",
          message: `Your withdrawal of ₦${gross.toLocaleString()} (net ₦${net.toLocaleString()}) to ${w.accountName || "your verified account"} ending ${w.bankLast4 || "****"} has been settled.${externalReference ? ` Reference: ${externalReference}.` : ""}`,
          type: "WALLET_WITHDRAWAL",
          data: { withdrawalId, status: "PAID", grossAmount: gross, netAmount: net, externalReference },
        });

        return json(200, { ok: true, status: "PAID", withdrawalId });
      }

      if (action === "reject_withdrawal") {
        const withdrawalId = String(body.withdrawalId || "").trim();
        const reason = String(body.reason || "Cancelled by administration — funds returned to wallet.").trim().slice(0, 500);
        if (!withdrawalId) return json(400, { error: "withdrawalId is required." });

        const snap = await adminDb.collection("walletWithdrawals").doc(withdrawalId).get();
        if (!snap.exists) return json(404, { error: "Withdrawal request not found." });
        const w = snap.data() || {};
        const st = String(w.status || "").toUpperCase();
        if (!["PENDING_ADMIN_PAYOUT", "PROCESSING"].includes(st)) {
          return json(409, { error: `Cannot cancel a ${st} withdrawal.` });
        }

        const gross = roundNaira(w.grossAmount ?? w.amount ?? 0);
        await releaseReservation(withdrawalId, String(w.staffId), gross, reason, "CANCELLED");

        await safeNotify({
          recipientId: String(w.staffId),
          email: w.staffEmail || undefined,
          title: "Withdrawal returned to your wallet",
          message: `Your ₦${gross.toLocaleString()} withdrawal request was cancelled and the full amount has been restored to your available wallet balance. Note: ${reason}`,
          type: "WALLET_WITHDRAWAL",
          data: { withdrawalId, status: "CANCELLED", grossAmount: gross },
        });

        return json(200, { ok: true, status: "CANCELLED", withdrawalId });
      }

      if (action === "retry_paystack_payout") {
        const withdrawalId = String(body.withdrawalId || "").trim();
        if (!withdrawalId) return json(400, { error: "withdrawalId is required." });

        const wRef = adminDb.collection("walletWithdrawals").doc(withdrawalId);
        const snap = await wRef.get();
        if (!snap.exists) return json(404, { error: "Withdrawal request not found." });
        const w = snap.data() || {};
        const st = String(w.status || "").toUpperCase();
        if (!["PENDING_ADMIN_PAYOUT", "PROCESSING"].includes(st)) {
          return json(409, { error: `Cannot retry a ${st} withdrawal.` });
        }

        const walletSnap = await adminDb.collection("staffWallets").doc(String(w.staffId)).get();
        const wallet = walletSnap.exists ? walletSnap.data() || {} : {};
        const accountNumber = String(w.bankAccountNumber || wallet.bankAccountNumber || "").replace(/\D/g, "");
        const bankCode = String(w.bankCode || wallet.bankCode || "").trim();
        const accountName = String(w.accountName || wallet.bankAccountName || w.staffName || "Staff").trim();
        if (!/^\d{10}$/.test(accountNumber) || !bankCode) {
          return json(400, { error: "Missing verified bank account details on this withdrawal." });
        }

        const gross = roundNaira(w.grossAmount ?? w.amount ?? 0);
        const serviceFee = roundNaira(w.serviceFee ?? 0);
        const net = roundNaira(w.netAmount ?? gross - serviceFee);
        const retryRef = `jbs_${withdrawalId}_${Date.now().toString(36)}`.slice(0, 50).toLowerCase();

        const transferResult = await attemptPaystackTransfer({
          accountName,
          accountNumber,
          bankCode,
          netAmount: net,
          transferReference: retryRef,
          reason: "Jaystarbliss Studios staff wallet withdrawal",
          existingRecipientCode: w.recipientCode || undefined,
        });

        if (!transferResult.ok) {
          await wRef.update({
            adminDiagnostic: transferResult.message,
            lastRetryAt: new Date(),
            updatedAt: new Date(),
          });
          return json(409, {
            error: `Paystack transfer could not be completed yet: ${transferResult.message}. You can fund your Paystack balance and retry, or transfer manually and click Mark Paid.`,
          });
        }

        await wRef.update({
          status: "PROCESSING",
          payoutMode: "PAYSTACK_INSTANT",
          transferReference: retryRef,
          recipientCode: transferResult.recipientCode,
          transferCode: transferResult.transferCode,
          transferId: transferResult.transferId,
          providerStatus: transferResult.transferStatus,
          providerMessage: transferResult.providerMessage,
          retriedBy: decoded.uid,
          updatedAt: new Date(),
        });

        if (transferResult.transferStatus === "SUCCESS") {
          await finaliseSuccessfulWithdrawal(withdrawalId, String(w.staffId), gross, serviceFee, {
            providerStatus: "SUCCESS",
          });
        }

        return json(200, {
          ok: true,
          status: transferResult.transferStatus === "SUCCESS" ? "PAID" : "PROCESSING",
          withdrawalId,
        });
      }

      if (action === "admin_disburse") {
        const amount = roundNaira(body.amount);
        const accountNumber = String(body.accountNumber || "").replace(/\D/g, "");
        const bankCode = String(body.bankCode || "").trim();
        const accountName = String(body.accountName || "Treasury Settlement").trim();
        const bankName = String(body.bankName || "").trim();
        if (amount <= 0) return json(400, { error: "Enter a valid disbursement amount." });
        if (!/^\d{10}$/.test(accountNumber) || !bankCode) {
          return json(400, { error: "Enter a valid 10-digit account number and bank code." });
        }

        const disbRef = adminDb.collection("walletWithdrawals").doc();
        const transferReference = `jbs_tr_${disbRef.id}`.slice(0, 50).toLowerCase();
        const transferResult = await attemptPaystackTransfer({
          accountName,
          accountNumber,
          bankCode,
          netAmount: amount,
          transferReference,
          reason: "Jaystarbliss Studios treasury disbursement",
        });

        if (!transferResult.ok) {
          return json(409, {
            error: `Paystack disbursement could not be initiated: ${transferResult.message}`,
          });
        }

        await disbRef.set({
          staffId: decoded.uid,
          staffName: `${String((user as Record<string, any>).name || (user as Record<string, any>).fullName || decoded.email || "Admin")} (Treasury)`,
          source: "ADMIN_TREASURY_DISBURSAL",
          amount,
          grossAmount: amount,
          serviceFee: 0,
          netAmount: amount,
          currency: "NGN",
          status: transferResult.transferStatus === "SUCCESS" ? "PAID" : "PROCESSING",
          transferReference,
          recipientCode: transferResult.recipientCode,
          transferCode: transferResult.transferCode,
          transferId: transferResult.transferId,
          providerStatus: transferResult.transferStatus,
          bankCode,
          bankName,
          bankLast4: accountNumber.slice(-4),
          accountName,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        return json(200, {
          submitted: true,
          withdrawalId: disbRef.id,
          status: transferResult.transferStatus === "SUCCESS" ? "PAID" : "PROCESSING",
        });
      }
    }

    // =========================================================================
    // STAFF / TUTOR WALLET ACTIONS
    // =========================================================================
    if (!isStaffRole(role) && !isPrivilegedRole(role)) {
      return json(403, { error: "Only active tutors and staff can use the staff wallet." });
    }

    const walletRef = adminDb.collection("staffWallets").doc(decoded.uid);

    if (action === "save_bank") {
      const accountNumber = String(body.accountNumber || "").replace(/\D/g, "");
      const bankCode = String(body.bankCode || "").trim();
      const bankName = String(body.bankName || "").trim();
      if (!/^\d{10}$/.test(accountNumber) || !/^\d{3,6}$/.test(bankCode)) {
        return json(400, { error: "Enter a valid 10-digit account number and bank code." });
      }
      if (!process.env.PAYSTACK_SECRET_KEY) {
        return json(503, { error: "Bank verification gateway is not configured." });
      }
      const r = await fetch(
        `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
        { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } }
      );
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.status || !d.data?.account_name) {
        return json(400, { error: d.message || "The bank account could not be verified." });
      }
      await walletRef.set(
        {
          bankAccountName: String(d.data.account_name),
          bankCode,
          ...(bankName ? { bankName } : {}),
          bankAccountNumber: accountNumber,
          bankAccountLast4: accountNumber.slice(-4),
          bankDetailsVerified: true,
          bankDetailsUpdatedAt: new Date(),
          updatedAt: new Date(),
        },
        { merge: true }
      );
      return json(200, {
        saved: true,
        accountName: d.data.account_name,
        last4: accountNumber.slice(-4),
      });
    }

    if (action === "withdraw") {
      const grossAmount = roundNaira(body.amount);
      if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
        return json(400, { error: "Enter a valid withdrawal amount." });
      }

      const config = await getPaymentConfig();
      const minimum = Number(config.minimumWithdrawalAmount || 1000);
      if (grossAmount < minimum) {
        return json(400, { error: `Minimum withdrawal is ₦${minimum.toLocaleString()}.` });
      }

      const fee = calculateWithdrawalFee(grossAmount, config.withdrawalFeePolicy);
      if (fee.netAmount <= 0) {
        return json(400, { error: "The configured withdrawal fee is greater than the requested amount." });
      }

      const requestedBankName = String(body.bankName || "").trim();
      const withdrawalRef = adminDb.collection("walletWithdrawals").doc();
      const transferReference = `jbs_${withdrawalRef.id}`.slice(0, 50).toLowerCase();

      const reservation = await adminDb.runTransaction(async (transaction) => {
        const [walletSnap, userSnap] = await Promise.all([
          transaction.get(walletRef),
          transaction.get(adminDb.collection("users").doc(decoded.uid)),
        ]);
        const wallet = walletSnap.exists ? walletSnap.data() || {} : {};
        const profile = userSnap.exists ? userSnap.data() || {} : {};

        const available = roundNaira(wallet.availableBalance ?? wallet.balance ?? 0);
        const reserved = roundNaira(wallet.reservedBalance ?? 0);

        // Guard against 0.001 floating-point drift on exact full-balance withdrawals
        if (available + 0.001 < grossAmount) {
          throw Object.assign(new Error("INSUFFICIENT_BALANCE"), { availableBalance: available });
        }

        const verifiedAccountNumber = String(wallet.bankAccountNumber || "").replace(/\D/g, "");
        const verifiedBankCode = String(wallet.bankCode || "").trim();
        if (!wallet.bankDetailsVerified || !/^\d{10}$/.test(verifiedAccountNumber) || !verifiedBankCode) {
          throw new Error("BANK_DETAILS_REQUIRED");
        }

        const nextAvailable = roundNaira(Math.max(0, available - grossAmount));
        const nextReserved = roundNaira(reserved + grossAmount);
        const resolvedBankName = requestedBankName || String(wallet.bankName || "").trim();
        const staffName = String(profile.name || profile.fullName || profile.displayName || decoded.email || "Staff").trim();
        const accountName = String(wallet.bankAccountName || staffName).trim();

        transaction.set(
          walletRef,
          {
            availableBalance: nextAvailable,
            reservedBalance: nextReserved,
            ...(resolvedBankName ? { bankName: resolvedBankName } : {}),
            updatedAt: new Date(),
          },
          { merge: true }
        );

        transaction.create(withdrawalRef, {
          staffId: decoded.uid,
          staffName,
          staffEmail: decoded.email || profile.email || "",
          amount: grossAmount,
          grossAmount,
          serviceFee: fee.serviceFee,
          netAmount: fee.netAmount,
          currency: "NGN",
          status: "PROCESSING",
          payoutMode: "PAYSTACK_INSTANT",
          transferReference,
          bankName: resolvedBankName,
          bankLast4: wallet.bankAccountLast4 || verifiedAccountNumber.slice(-4),
          bankCode: verifiedBankCode,
          bankAccountNumber: verifiedAccountNumber,
          accountName,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        return {
          staffName,
          grossAmount,
          serviceFee: fee.serviceFee,
          netAmount: fee.netAmount,
          bankCode: verifiedBankCode,
          bankName: resolvedBankName,
          accountNumber: verifiedAccountNumber,
          accountName,
          bankLast4: wallet.bankAccountLast4 || verifiedAccountNumber.slice(-4),
        };
      });

      // Attempt automatic Paystack Transfer
      const transferResult = await attemptPaystackTransfer({
        accountName: reservation.accountName,
        accountNumber: reservation.accountNumber,
        bankCode: reservation.bankCode,
        netAmount: reservation.netAmount,
        transferReference,
        reason: "Jaystarbliss Studios staff wallet withdrawal",
      });

      if (!transferResult.ok) {
        const shouldQueueForTreasury =
          transferResult.stage === "transfer" ||
          isPlatformPayoutQueueCondition(
            transferResult.httpStatus,
            transferResult.message,
            transferResult.transferStatus
          );

        if (shouldQueueForTreasury) {
          // Platform-side payout constraint (e.g. Paystack merchant transfer balance not yet funded,
          // starter-business limit, OTP enabled, or gateway timeout):
          // Keep tutor's reservation intact and queue for admin treasury settlement — NEVER return a
          // misleading 502 "Your balance is not enough" message to the tutor!
          await withdrawalRef.update({
            status: "PENDING_ADMIN_PAYOUT",
            payoutMode: "TREASURY_QUEUE",
            ...(transferResult.recipientCode ? { recipientCode: transferResult.recipientCode } : {}),
            providerStatus: "QUEUED_FOR_TREASURY",
            providerMessage: "Queued for treasury disbursement",
            adminDiagnostic: transferResult.message,
            queuedAt: new Date(),
            updatedAt: new Date(),
          });

          await Promise.all([
            safeNotify({
              recipientId: decoded.uid,
              email: resolveDeliverableEmail([decoded.email]).email || undefined,
              recipientRole: "staff",
              category: "operational",
              sendEmail: Boolean(resolveDeliverableEmail([decoded.email]).email),
              idempotencyKey: `wallet_wd_${withdrawalRef.id}_PENDING_ADMIN_PAYOUT`,
              title: "Withdrawal request received (Queued for payout)",
              message: `Your ₦${reservation.grossAmount.toLocaleString()} withdrawal request (net ₦${reservation.netAmount.toLocaleString()} after ₦${reservation.serviceFee.toLocaleString()} fee) to ${reservation.accountName}${reservation.bankName ? ` (${reservation.bankName})` : ""} ending ${reservation.bankLast4} has been received and queued for treasury disbursement. Your funds are safely reserved and you will be notified as soon as payment settles.`,
              type: "WALLET_WITHDRAWAL",
              data: {
                withdrawalId: withdrawalRef.id,
                reference: transferReference,
                status: "PENDING_ADMIN_PAYOUT",
                grossAmount: reservation.grossAmount,
                serviceFee: reservation.serviceFee,
                netAmount: reservation.netAmount,
              },
            }),
            notifyPlatformAdminsOfQueuedWithdrawal({
              withdrawalId: withdrawalRef.id,
              staffName: reservation.staffName,
              grossAmount: reservation.grossAmount,
              serviceFee: reservation.serviceFee,
              netAmount: reservation.netAmount,
              bankName: reservation.bankName,
              accountName: reservation.accountName,
              bankLast4: reservation.bankLast4,
              transferReference,
              diagnostic: transferResult.message,
            }),
          ]);

          return json(200, {
            submitted: true,
            queuedForTreasury: true,
            withdrawalId: withdrawalRef.id,
            status: "PENDING_ADMIN_PAYOUT",
            grossAmount: reservation.grossAmount,
            serviceFee: reservation.serviceFee,
            netAmount: reservation.netAmount,
            message: `Your withdrawal request of ₦${reservation.grossAmount.toLocaleString()} has been received and queued for treasury disbursement to your verified bank account ending ${reservation.bankLast4}.`,
          });
        }

        // Invalid recipient / bad bank details before transfer — release funds cleanly and return 400
        await releaseReservation(
          withdrawalRef.id,
          decoded.uid,
          reservation.grossAmount,
          transferResult.message
        );
        return json(400, {
          error:
            "Your destination bank account could not be verified for transfer. Your wallet balance has not been deducted — please re-verify your bank account details and try again.",
        });
      }

      // Paystack instant transfer initiated successfully
      await withdrawalRef.update({
        recipientCode: transferResult.recipientCode,
        transferCode: transferResult.transferCode,
        transferId: transferResult.transferId,
        providerStatus: transferResult.transferStatus,
        providerMessage: transferResult.providerMessage,
        updatedAt: new Date(),
      });

      if (transferResult.transferStatus === "SUCCESS") {
        await finaliseSuccessfulWithdrawal(
          withdrawalRef.id,
          decoded.uid,
          reservation.grossAmount,
          reservation.serviceFee
        );
      }

      await safeNotify({
        recipientId: decoded.uid,
        email: resolveDeliverableEmail([decoded.email]).email || undefined,
        recipientRole: "staff",
        category: "operational",
        sendEmail: Boolean(resolveDeliverableEmail([decoded.email]).email),
        idempotencyKey: `wallet_wd_${withdrawalRef.id}_${transferResult.transferStatus === "SUCCESS" ? "PAID" : "PROCESSING"}`,
        title: "Staff withdrawal initiated",
        message: `Your ₦${reservation.grossAmount.toLocaleString()} withdrawal has a ₦${reservation.serviceFee.toLocaleString()} service fee. ₦${reservation.netAmount.toLocaleString()} is being transferred to your verified account ending ${reservation.bankLast4}.`,
        type: "WALLET_WITHDRAWAL",
        data: {
          withdrawalId: withdrawalRef.id,
          reference: transferReference,
          grossAmount: reservation.grossAmount,
          serviceFee: reservation.serviceFee,
          netAmount: reservation.netAmount,
        },
      });

      return json(200, {
        submitted: true,
        queuedForTreasury: false,
        withdrawalId: withdrawalRef.id,
        status: transferResult.transferStatus === "SUCCESS" ? "PAID" : transferResult.transferStatus || "PROCESSING",
        grossAmount: reservation.grossAmount,
        serviceFee: reservation.serviceFee,
        netAmount: reservation.netAmount,
        message: `Withdrawal of ₦${reservation.grossAmount.toLocaleString()} initiated to your verified account ending ${reservation.bankLast4}.`,
      });
    }

    return json(400, { error: "Unsupported wallet action." });
  } catch (error: any) {
    const code = error instanceof Error ? error.message : "";
    if (code === "INSUFFICIENT_BALANCE") {
      const avail = typeof error?.availableBalance === "number" ? error.availableBalance : null;
      return json(400, {
        error:
          avail !== null
            ? `Your available wallet balance (₦${avail.toLocaleString()}) is not enough for this withdrawal.`
            : "Your available wallet balance is not enough for this withdrawal.",
      });
    }
    if (code === "BANK_DETAILS_REQUIRED") {
      return json(400, {
        error: "Save and verify your bank account before requesting a withdrawal.",
      });
    }
    console.error("Wallet action failed:", error);
    return json(500, { error: "Unable to complete the wallet request right now. Please try again." });
  }
};
