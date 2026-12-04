import type { Handler } from "@netlify/functions";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../../api/_lib/firebase-admin";
import {
  recordPaymentAttemptVerificationState,
  reconcileReversedCharge,
  reconcileSuccessfulCharge,
} from "../../api/_lib/payment-reconciliation";
import { verifyPaystackWebhookSignature } from "../../api/_lib/paystack-policy";
import { createPortalNotification } from "../../api/_lib/email";

const json = (statusCode: number, body: string) => ({
  statusCode,
  headers: {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  },
  body,
});

const TERMINAL_RECONCILIATION_ERROR_CODES = new Set([
  "PAYMENT_METADATA_INVALID",
  "PAYMENT_REFERENCE_MISMATCH",
  "PAYMENT_ENVIRONMENT_MISMATCH",
  "PAYMENT_OWNER_MISMATCH",
  "PAYMENT_USER_NOT_FOUND",
  "PAYMENT_ROLE_MISMATCH",
  "PAYMENT_ROLE_INVALID",
  "PAYMENT_PLAN_INVALID",
  "PAYMENT_PLAN_MISMATCH",
  "PAYMENT_CONTEXT_MISMATCH",
  "PAYMENT_PLAN_ROLE_MISMATCH",
  "PAYMENT_NOT_SUCCESSFUL",
  "PAYMENT_CURRENCY_MISMATCH",
  "PAYMENT_AMOUNT_MISMATCH",
  "PAYMENT_METADATA_AMOUNT_MISMATCH",
  "PAYMENT_STUDENT_OWNER_MISMATCH",
  "PAYMENT_SCHOOL_OWNER_MISMATCH",
  "PAYMENT_RESPONSIBILITY_MISMATCH",
  "PROGRAMME_ENROLLMENT_NOT_FOUND",
  "STUDENT_NOT_FOUND",
  "PAYMENT_ENROLLMENT_ROLE_INVALID",
  "ENROLLMENT_NOT_FOUND",
  "ENROLLMENT_OWNER_MISMATCH",
  "ENROLLMENT_PLAN_MISMATCH",
  "ENROLLMENT_ALREADY_PAID",
]);

function buildWebhookEventKey(eventType: string, data: Record<string, any>): string {
  const cleanEvent = String(eventType || "unknown")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_");
  const rawIdentifier = String(
    data?.reference || data?.transfer_code || data?.id || "no_ref"
  )
    .trim()
    .replace(/[^A-Za-z0-9._=-]/g, "_");
  return `${cleanEvent}__${rawIdentifier}`.slice(0, 180);
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, "Method Not Allowed");

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body || "", "base64").toString("utf8")
    : event.body || "";

  const signatureCheck = verifyPaystackWebhookSignature({
    rawBody,
    headers: (event.headers || {}) as Record<string, string | undefined>,
    webhookSecret: process.env.PAYSTACK_WEBHOOK_SECRET,
    secretKey: process.env.PAYSTACK_SECRET_KEY,
  });

  if (!signatureCheck.valid) {
    return json(401, "Invalid signature");
  }

  let payload: Record<string, any>;
  try {
    payload = JSON.parse(rawBody || "{}");
  } catch {
    return json(400, "Malformed JSON payload");
  }

  const eventType = String(payload.event || "").trim();
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};
  const reference = String(data.reference || "").trim();
  const eventKey = buildWebhookEventKey(eventType, data);
  const webhookEventRef = adminDb.collection("paystackWebhookEvents").doc(eventKey);
  const nowIso = new Date().toISOString();

  try {
    // Check if this webhook event was already processed
    const existingEventSnap = await webhookEventRef.get().catch(() => null);
    if (existingEventSnap?.exists) {
      const existingEvent = existingEventSnap.data() || {};
      if (String(existingEvent.status || "").toUpperCase() === "PROCESSED") {
        await webhookEventRef
          .set(
            {
              duplicateDeliveryCount: FieldValue.increment(1),
              lastDuplicateReceivedAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
        return json(200, "Event already processed");
      }
    }

    await webhookEventRef
      .set(
        {
          eventKey,
          eventType,
          reference: reference || null,
          paystackTransactionId: data.id || null,
          domain: data.domain || null,
          signatureHeaderUsed: signatureCheck.headerUsed,
          status: "PROCESSING",
          attemptCount: FieldValue.increment(1),
          lastAttemptAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      )
      .catch(() => undefined);

    if (eventType === "charge.success") {
      try {
        const reconciled = await reconcileSuccessfulCharge(data);
        await webhookEventRef
          .set(
            {
              status: "PROCESSED",
              processedAt: new Date().toISOString(),
              reconciledCreated: Boolean(reconciled.created),
              lastError: null,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          )
          .catch(() => undefined);
        return json(200, "Charge reconciled");
      } catch (error) {
        const errorCode = error instanceof Error ? error.message : "UNKNOWN_ERROR";
        const isTerminalValidationMismatch = TERMINAL_RECONCILIATION_ERROR_CODES.has(errorCode);

        await webhookEventRef
          .set(
            {
              status: isTerminalValidationMismatch ? "FAILED_TERMINAL" : "FAILED_RETRYABLE",
              lastError: errorCode,
              failedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          )
          .catch(() => undefined);

        if (isTerminalValidationMismatch) {
          // Terminal validation mismatch (e.g. amount, currency, owner, or environment mismatch):
          // Log to treasuryLogs for audit review and acknowledge with 200 so Paystack does not retry forever.
          await adminDb
            .collection("treasuryLogs")
            .add({
              type: "PAYSTACK_WEBHOOK_VALIDATION_REJECTED",
              eventType,
              reference: reference || null,
              errorCode,
              amountMinor: Number(data.amount || 0),
              currency: data.currency || null,
              domain: data.domain || null,
              createdAt: new Date(),
            })
            .catch(() => undefined);
          return json(200, "Terminal validation mismatch logged");
        }

        // Transient / retryable infrastructure failure: return HTTP 500 so Paystack retries delivery
        console.error("Retryable Paystack charge reconciliation error:", errorCode);
        return json(500, "Retryable charge reconciliation error");
      }
    }

    if (eventType === "charge.reversed" || eventType === "refund.processed") {
      const txPayload =
        eventType === "refund.processed" && data.transaction_reference
          ? { ...data, reference: data.transaction_reference, status: "reversed" }
          : { ...data, status: "reversed" };
      await reconcileReversedCharge(txPayload, "paystack_webhook");
      await webhookEventRef
        .set(
          {
            status: "PROCESSED",
            processedAt: new Date().toISOString(),
            lastError: null,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        )
        .catch(() => undefined);
      return json(200, "Charge reversal reconciled");
    }

    if (eventType === "charge.failed" || eventType === "charge.abandoned") {
      if (reference) {
        await recordPaymentAttemptVerificationState({
          reference,
          txData: {
            ...data,
            status: eventType === "charge.abandoned" ? "abandoned" : "failed",
          },
          source: "paystack_webhook",
        });
      }
      await webhookEventRef
        .set(
          {
            status: "PROCESSED",
            processedAt: new Date().toISOString(),
            lastError: null,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        )
        .catch(() => undefined);
      return json(200, "Attempt state updated");
    }

    if (["transfer.success", "transfer.failed", "transfer.reversed"].includes(eventType)) {
      const transfer = data;
      const transferReference = String(transfer.reference || "").trim();
      if (!transferReference) return json(200, "Event acknowledged");

      const withdrawalQuery = await adminDb
        .collection("walletWithdrawals")
        .where("transferReference", "==", transferReference)
        .limit(1)
        .get();
      if (withdrawalQuery.empty) {
        await webhookEventRef
          .set(
            {
              status: "PROCESSED",
              processedAt: new Date().toISOString(),
              note: "No matching walletWithdrawal found",
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          )
          .catch(() => undefined);
        return json(200, "Event acknowledged");
      }

      const withdrawalDoc = withdrawalQuery.docs[0];
      const outerWithdrawal = withdrawalDoc.data() || {};
      const staffId = String(outerWithdrawal.staffId || "");
      const amount = Number(outerWithdrawal.amount || 0);
      const walletRef = adminDb.collection("staffWallets").doc(staffId);
      const success = eventType === "transfer.success";
      let updatedInTx = false;

      await adminDb.runTransaction(async (transaction) => {
        const [freshWithdrawalSnap, walletSnap] = await Promise.all([
          transaction.get(withdrawalDoc.ref),
          transaction.get(walletRef),
        ]);
        if (!freshWithdrawalSnap.exists) return;
        const freshWithdrawal = freshWithdrawalSnap.data() || {};
        if (String(freshWithdrawal.status || "").toUpperCase() !== "PROCESSING") return;
        const wallet = walletSnap.exists ? walletSnap.data() || {} : {};
        const txAmount = Number(freshWithdrawal.amount || amount || 0);
        transaction.set(
          walletRef,
          {
            availableBalance: success
              ? Number(wallet.availableBalance || 0)
              : Number((Number(wallet.availableBalance || 0) + txAmount).toFixed(2)),
            reservedBalance: Number(
              Math.max(0, Number(wallet.reservedBalance || 0) - txAmount).toFixed(2)
            ),
            updatedAt: new Date(),
          },
          { merge: true }
        );
        transaction.update(withdrawalDoc.ref, {
          status: success ? "PAID" : "FAILED",
          providerStatus: String(transfer.status || eventType),
          providerTransferId: transfer.id || null,
          completedAt: new Date(),
          failureReason: success
            ? null
            : String(transfer.failure_reason || transfer.gateway_response || eventType),
          updatedAt: new Date(),
        });
        updatedInTx = true;
      });

      if (updatedInTx && staffId) {
        await createPortalNotification({
          recipientId: staffId,
          email: undefined,
          title: success ? "Wallet withdrawal paid" : "Wallet withdrawal failed",
          message: success
            ? `Your ₦${amount.toLocaleString()} staff wallet withdrawal has been paid to your verified bank account.`
            : `Your ₦${amount.toLocaleString()} staff wallet withdrawal could not be completed. The funds were returned to your available wallet balance.`,
          type: success ? "WALLET_WITHDRAWAL_PAID" : "WALLET_WITHDRAWAL_FAILED",
          data: { withdrawalId: withdrawalDoc.id, reference: transferReference, amount },
        });
      }

      await webhookEventRef
        .set(
          {
            status: "PROCESSED",
            processedAt: new Date().toISOString(),
            lastError: null,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        )
        .catch(() => undefined);
      return json(200, "Transfer event reconciled");
    }

    await webhookEventRef
      .set(
        {
          status: "PROCESSED",
          processedAt: new Date().toISOString(),
          lastError: null,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
      .catch(() => undefined);
    return json(200, "Event acknowledged");
  } catch (error) {
    console.error("Paystack webhook processing error:", error);
    await webhookEventRef
      .set(
        {
          status: "FAILED_RETRYABLE",
          lastError: error instanceof Error ? error.message : "WEBHOOK_INTERNAL_ERROR",
          failedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
      .catch(() => undefined);
    return json(500, "Webhook processing failed");
  }
};
