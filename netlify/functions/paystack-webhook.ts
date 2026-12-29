import type { Handler } from "@netlify/functions";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../../api/_lib/firebase-admin";
import {
  recordPaymentAttemptVerificationState,
  reconcileReversedCharge,
  reconcileSuccessfulCharge,
} from "../../api/_lib/payment-reconciliation";
import { verifyPaystackWebhookSignature } from "../../api/_lib/paystack-policy";
import {
  createPortalNotification,
  resolveDeliverableEmail,
  sendPaymentConfirmationEmail,
  sendPaymentFailedEmail,
} from "../../api/_lib/email";
import { allocateProgrammeTutorEarningsForPayment } from "../../api/_lib/programme-tutor-earnings-service";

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
  "SCHOOL_PROGRAMME_SELECTION_REQUIRED",
  "INVALID_SCHOOL_PROGRAMME_SELECTION",
  "SCHOOL_PROGRAMME_FREE_OR_COMPLIMENTARY",
  "SCHOOL_PROGRAMME_ALREADY_PAID",
  "SCHOOL_PROGRAMME_INACTIVE",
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

export interface PaystackWebhookHandlerDeps {
  db?: typeof adminDb;
  reconcileSuccessfulCharge?: typeof reconcileSuccessfulCharge;
  reconcileReversedCharge?: typeof reconcileReversedCharge;
  recordPaymentAttemptVerificationState?: typeof recordPaymentAttemptVerificationState;
  createPortalNotification?: typeof createPortalNotification;
  sendPaymentConfirmationEmail?: typeof sendPaymentConfirmationEmail;
  sendPaymentFailedEmail?: typeof sendPaymentFailedEmail;
  getEnv?: (key: "PAYSTACK_WEBHOOK_SECRET" | "PAYSTACK_SECRET_KEY") => string | undefined;
  now?: () => Date;
}

function collectWebhookHeaders(
  headers?: Record<string, string | undefined> | null,
  multiValueHeaders?: Record<string, string[] | undefined> | null
): Record<string, string | string[] | undefined> {
  const merged: Record<string, string | string[] | undefined> = {};
  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === "string") {
        merged[key.toLowerCase()] = value;
      }
    }
  }
  if (multiValueHeaders) {
    for (const [key, values] of Object.entries(multiValueHeaders)) {
      if (Array.isArray(values) && values.length > 0) {
        merged[key.toLowerCase()] = values;
      }
    }
  }
  return merged;
}

export function createPaystackWebhookHandler(deps: PaystackWebhookHandlerDeps = {}): Handler {
  const db = deps.db || adminDb;
  const runReconcileSuccessfulCharge = deps.reconcileSuccessfulCharge || reconcileSuccessfulCharge;
  const runReconcileReversedCharge = deps.reconcileReversedCharge || reconcileReversedCharge;
  const runRecordAttemptState =
    deps.recordPaymentAttemptVerificationState || recordPaymentAttemptVerificationState;
  const runCreatePortalNotification = deps.createPortalNotification || createPortalNotification;
  const runSendPaymentConfirmationEmail = deps.sendPaymentConfirmationEmail || sendPaymentConfirmationEmail;
  const runSendPaymentFailedEmail = deps.sendPaymentFailedEmail || sendPaymentFailedEmail;
  const getEnv = deps.getEnv || ((key) => process.env[key]);
  const getNow = deps.now || (() => new Date());

  return async (event) => {
    if (event.httpMethod !== "POST") return json(405, "Method Not Allowed");

    // 1. Read the exact raw webhook request body bytes BEFORE parsing JSON.
    const rawBodyBuffer = event.isBase64Encoded
      ? Buffer.from(event.body || "", "base64")
      : Buffer.from(event.body || "", "utf8");
    const rawBody = rawBodyBuffer.toString("utf8");

    const signatureCheck = verifyPaystackWebhookSignature({
      rawBody: rawBodyBuffer,
      headers: collectWebhookHeaders(event.headers, event.multiValueHeaders),
      webhookSecret: getEnv("PAYSTACK_WEBHOOK_SECRET"),
      secretKey: getEnv("PAYSTACK_SECRET_KEY"),
      now: getNow(),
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
    const webhookEventRef = db.collection("paystackWebhookEvents").doc(eventKey);
    const nowIso = getNow().toISOString();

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
            signatureMethod: signatureCheck.method,
            signatureKeyId: signatureCheck.keyId || null,
            signatureTimestamp: signatureCheck.timestamp ?? null,
            signatureFallbackFromPrimary: Boolean(signatureCheck.fallbackFromPrimary),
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
        const reconciled = await runReconcileSuccessfulCharge(data);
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

        if (errorCode === "PAYMENT_METADATA_INVALID") {
          // Handle recurring Paystack subscription renewal charges that carry plan_code + customer email without checkout metadata
          const renewalPlanCode = String(
            (typeof data.plan === "string" ? data.plan : data.plan?.plan_code) ||
              data.plan_object?.plan_code ||
              ""
          ).trim();
          const renewalEmail = String(data.customer?.email || "").trim().toLowerCase();
          if (renewalPlanCode && renewalEmail && reference) {
            const matchedSubSnap = await db
              .collection("billingSubscriptions")
              .where("paystackPlanCode", "==", renewalPlanCode)
              .limit(20)
              .get()
              .catch(() => null);
            const targetSubDoc = matchedSubSnap?.docs.find(
              (d) =>
                String(d.data()?.recipientEmail || "").trim().toLowerCase() === renewalEmail
            );
            if (targetSubDoc) {
              const subData = targetSubDoc.data() || {};
              const enrId = String(subData.programmeEnrollmentId || "").trim();
              const paidNaira = Math.round(Number(data.amount || 0)) / 100;
              const paidAtIso = data.paid_at
                ? new Date(data.paid_at).toISOString()
                : new Date().toISOString();
              const intervalDaysMap: Record<string, number> = {
                daily: 1,
                weekly: 7,
                monthly: 30,
                quarterly: 90,
                biannually: 180,
                annually: 365,
              };
              const intervalDays =
                intervalDaysMap[String(subData.billingInterval || "monthly").toLowerCase()] || 30;
              const nextEndIso = new Date(
                Date.now() + intervalDays * 86400000
              ).toISOString();

              const canonicalPayRef = db.collection("payments").doc(reference);
              const existingPay = await canonicalPayRef.get().catch(() => null);
              if (!existingPay?.exists) {
                await canonicalPayRef.set({
                  userId: subData.accountId || null,
                  schoolId: null,
                  billingContext: "STUDENT_PROGRAMME_ENROLLMENT",
                  billingResponsibility: "STUDENT_SELF_FUNDED",
                  programmeEnrollmentId: enrId || null,
                  subscriptionId: targetSubDoc.id,
                  programId: subData.programmeId || null,
                  programTitle: subData.programmeName || subData.planName || "Programme",
                  amount: paidNaira,
                  baseAmount: paidNaira,
                  currency: String(data.currency || "NGN").toUpperCase(),
                  status: "PAID",
                  reference,
                  email: renewalEmail,
                  isRecurringRenewal: true,
                  paystackPlanCode: renewalPlanCode,
                  verificationStatus: "PAYSTACK_WEBHOOK_RENEWAL",
                  paidAt: new Date(paidAtIso),
                  createdAt: new Date(),
                });
                await targetSubDoc.ref.set(
                  {
                    status: "ACTIVE",
                    subscriptionStatus: "ACTIVE",
                    currentPeriodEndAt: nextEndIso,
                    nextDueAt: nextEndIso,
                    lastSuccessfulPaymentAt: new Date(paidAtIso),
                    lastPaymentReference: reference,
                    updatedAt: new Date(),
                  },
                  { merge: true }
                );
                if (enrId) {
                  await db
                    .collection("programme_enrollments")
                    .doc(enrId)
                    .set(
                      {
                        enrollmentStatus: "ACTIVE",
                        applicationStatus: "active",
                        paymentStatus: "PAID",
                        subscriptionStatus: "ACTIVE",
                        paidThrough: nextEndIso,
                        nextDueDate: nextEndIso,
                        lastPaymentReference: reference,
                        lastPaidAt: new Date(paidAtIso),
                        updatedAt: new Date(),
                      },
                      { merge: true }
                    );
                }
                if (subData.accountId) {
                  const renewalPortal = await runCreatePortalNotification({
                    recipientId: String(subData.accountId),
                    sendEmail: false,
                    title: `Subscription Renewed: ${subData.programmeName || "Programme"}`,
                    message: `Your recurring payment of ₦${paidNaira.toLocaleString()} for ${subData.programmeName || "your programme"} succeeded. Access continues uninterrupted.`,
                    type: "SUBSCRIPTION_RENEWED",
                    data: { programmeEnrollmentId: enrId, reference, amount: paidNaira },
                  });
                  const subscriberEmail = resolveDeliverableEmail([
                    subData.recipientEmail,
                    renewalEmail,
                    data.customer?.email,
                  ]).email;
                  const renewalRole = String(subData.accountType || "student").toLowerCase();
                  const renewalBillingPath =
                    renewalRole === "school"
                      ? "/portal/school/payments"
                      : renewalRole === "parent"
                      ? "/portal/parent/payments"
                      : "/portal/student/payments";
                  if (subscriberEmail) {
                    await runSendPaymentConfirmationEmail({
                      to: subscriberEmail,
                      recipientName: String(subData.accountName || subData.studentName || "Valued Member"),
                      recipientUid: String(subData.accountId),
                      recipientRole: renewalRole,
                      studentOrAccountName: String(subData.studentName || subData.accountName || "Your Account"),
                      programOrPlanName: String(subData.programmeName || subData.planName || "Programme"),
                      amountPaid: paidNaira,
                      currency: String(data.currency || "NGN").toUpperCase(),
                      reference,
                      paidAtIso,
                      paidThroughLabel: nextEndIso
                        ? new Date(nextEndIso).toLocaleDateString("en-NG", { dateStyle: "long" })
                        : undefined,
                      paymentMethod: "Paystack Recurring Subscription",
                      isRenewal: true,
                      billingPath: renewalBillingPath,
                      relatedSubscriptionId: targetSubDoc.id,
                      idempotencyKey: `payment_receipt_${reference}`,
                    }).catch(() => undefined);
                  }
                }

                await allocateProgrammeTutorEarningsForPayment(db, {
                  paymentReference: reference,
                  programmeEnrollmentId: enrId || null,
                  programId: subData.programmeId || null,
                  programTitle: subData.programmeName || subData.planName || "Programme",
                  studentId: subData.studentId || subData.accountId || null,
                  studentName: subData.accountName || subData.studentName || renewalEmail || "Student",
                  payerId: subData.accountId || null,
                  payerRole: "student",
                  paidAmount: paidNaira,
                  contractAmount: Number(subData.amount || paidNaira),
                  currency: String(data.currency || "NGN").toUpperCase(),
                  paymentSource: "PAYSTACK_RECURRING_RENEWAL",
                  paidAt: paidAtIso,
                  isRenewal: true,
                }).catch((err) => {
                  console.error("[paystack-webhook] Programme tutor earnings allocation failed on renewal:", err);
                });
              }
              await webhookEventRef
                .set(
                  {
                    status: "PROCESSED",
                    processedAt: new Date().toISOString(),
                    note: "Recurring subscription renewal reconciled",
                    lastError: null,
                    updatedAt: new Date().toISOString(),
                  },
                  { merge: true }
                )
                .catch(() => undefined);
              return json(200, "Recurring renewal reconciled");
            }
          }
        }

        if (isTerminalValidationMismatch) {
          // Terminal validation mismatch (e.g. amount, currency, owner, or environment mismatch):
          // Log to treasuryLogs for audit review and acknowledge with 200 so Paystack does not retry forever.
          await db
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

    // =========================================================================
    // PAYSTACK RECURRING SUBSCRIPTION & INVOICE LIFECYCLE EVENTS
    // (Isolated strictly per programme — never affects other active programmes)
    // =========================================================================
    const findSubscriptionForRecurringEvent = async () => {
      const subCode = String(
        data.subscription_code || data.subscription?.subscription_code || ""
      ).trim();
      if (subCode) {
        const byCode = await db
          .collection("billingSubscriptions")
          .where("paystackSubscriptionCode", "==", subCode)
          .limit(1)
          .get()
          .catch(() => null);
        if (byCode && !byCode.empty) return byCode.docs[0];
      }
      const planCode = String(
        data.plan?.plan_code || data.subscription?.plan?.plan_code || ""
      ).trim();
      const customerEmail = String(data.customer?.email || "").trim().toLowerCase();
      if (planCode && customerEmail) {
        const byPlan = await db
          .collection("billingSubscriptions")
          .where("paystackPlanCode", "==", planCode)
          .limit(20)
          .get()
          .catch(() => null);
        const matched = byPlan?.docs.find(
          (d) =>
            String(d.data()?.recipientEmail || "").trim().toLowerCase() === customerEmail
        );
        if (matched) return matched;
      }
      return null;
    };

    if (eventType === "subscription.create") {
      const subDoc = await findSubscriptionForRecurringEvent();
      const subCode = String(data.subscription_code || "").trim();
      const emailToken = String(data.email_token || "").trim();
      const customerCode = String(data.customer?.customer_code || "").trim();
      const nextPaymentDate = data.next_payment_date
        ? new Date(data.next_payment_date).toISOString()
        : null;

      if (subDoc && subCode) {
        const subData = subDoc.data() || {};
        const enrId = String(subData.programmeEnrollmentId || "").trim();
        await subDoc.ref.set(
          {
            paystackSubscriptionCode: subCode,
            ...(emailToken ? { paystackEmailToken: emailToken } : {}),
            ...(customerCode ? { paystackCustomerCode: customerCode } : {}),
            ...(nextPaymentDate ? { nextDueAt: nextPaymentDate } : {}),
            subscriptionStatus: "ACTIVE",
            cancelAtPeriodEnd: false,
            updatedAt: new Date(),
          },
          { merge: true }
        );
        if (enrId) {
          await db
            .collection("programme_enrollments")
            .doc(enrId)
            .set(
              {
                paystackSubscriptionCode: subCode,
                ...(emailToken ? { paystackEmailToken: emailToken } : {}),
                ...(customerCode ? { paystackCustomerCode: customerCode } : {}),
                ...(nextPaymentDate ? { nextDueDate: nextPaymentDate } : {}),
                subscriptionStatus: "ACTIVE",
                cancelAtPeriodEnd: false,
                updatedAt: new Date(),
              },
              { merge: true }
            );
        }
      }
      await webhookEventRef
        .set({ status: "PROCESSED", processedAt: new Date().toISOString(), lastError: null }, { merge: true })
        .catch(() => undefined);
      return json(200, "Subscription created event processed");
    }

    if (eventType === "invoice.create" || eventType === "invoice.update") {
      const subDoc = await findSubscriptionForRecurringEvent();
      if (subDoc) {
        const subData = subDoc.data() || {};
        const enrId = String(subData.programmeEnrollmentId || "").trim();
        const invCode = String(data.invoice_code || data.id || `inv_cyc_${Date.now()}`).trim();
        const amountNaira = Math.round(Number(data.amount || 0)) / 100;
        const paid = Boolean(data.paid);
        await db
          .collection("invoices")
          .doc(`ps_${invCode}`)
          .set(
            {
              id: `ps_${invCode}`,
              invoiceNumber: invCode,
              programmeEnrollmentId: enrId || null,
              subscriptionId: subDoc.id,
              studentUid: subData.accountId || "",
              studentName: subData.accountName || "Student",
              studentEmail: subData.recipientEmail || "",
              programId: subData.programmeId || "",
              programTitle: subData.programmeName || subData.planName || "Programme",
              billingType: "RECURRING",
              billingInterval: subData.billingInterval || "monthly",
              currency: "NGN",
              amount: amountNaira,
              amountMinorUnits: Math.round(Number(data.amount || 0)),
              status: paid ? "PAID" : "ISSUED",
              dueDate: data.period_end ? new Date(data.period_end).toISOString().slice(0, 10) : null,
              updatedAt: new Date(),
              createdAt: new Date(),
            },
            { merge: true }
          );
      }
      await webhookEventRef
        .set({ status: "PROCESSED", processedAt: new Date().toISOString(), lastError: null }, { merge: true })
        .catch(() => undefined);
      return json(200, "Invoice lifecycle event processed");
    }

    if (eventType === "invoice.payment_failed") {
      const subDoc = await findSubscriptionForRecurringEvent();
      if (subDoc) {
        const subData = subDoc.data() || {};
        const enrId = String(subData.programmeEnrollmentId || "").trim();
        const invCode = String(data.invoice_code || data.id || `inv_fail_${Date.now()}`).trim();
        const graceDays = Math.max(0, Number(subData.gracePeriodDays ?? 7));
        const graceEndsIso = new Date(Date.now() + graceDays * 86400000).toISOString();

        // Update ONLY this programme's invoice, subscription, and enrolment (never touch other active programmes!)
        await db
          .collection("invoices")
          .doc(`ps_${invCode}`)
          .set(
            {
              id: `ps_${invCode}`,
              invoiceNumber: invCode,
              programmeEnrollmentId: enrId || null,
              subscriptionId: subDoc.id,
              studentUid: subData.accountId || "",
              programTitle: subData.programmeName || subData.planName || "Programme",
              status: "FAILED",
              updatedAt: new Date(),
            },
            { merge: true }
          );

        await subDoc.ref.set(
          {
            status: "GRACE_PERIOD",
            subscriptionStatus: "ATTENTION_REQUIRED",
            graceEndsAt: graceEndsIso,
            lastFailedPaymentAt: new Date().toISOString(),
            updatedAt: new Date(),
          },
          { merge: true }
        );

        if (enrId) {
          await db
            .collection("programme_enrollments")
            .doc(enrId)
            .set(
              {
                enrollmentStatus: "RENEWAL_DUE",
                applicationStatus: "awaiting_payment",
                paymentStatus: "RENEWAL_DUE",
                subscriptionStatus: "GRACE_PERIOD",
                invoiceStatus: "FAILED",
                updatedAt: new Date(),
              },
              { merge: true }
            );
        }

        if (subData.accountId) {
          const failPortal = await runCreatePortalNotification({
            recipientId: String(subData.accountId),
            sendEmail: false,
            title: `Renewal Payment Failed: ${subData.programmeName || "Programme"}`,
            message: `We could not process your recurring payment for ${subData.programmeName || "your programme"}. Please settle the renewal in Billing Center within ${graceDays} days to avoid interruption.`,
            type: "SUBSCRIPTION_PAYMENT_FAILED",
            data: { programmeEnrollmentId: enrId, invoiceCode: invCode, graceEndsAt: graceEndsIso },
          });
          const subscriberEmail = resolveDeliverableEmail([
            subData.recipientEmail,
            data.customer?.email,
          ]).email;
          const failedRole = String(subData.accountType || "student").toLowerCase();
          const failedBillingPath =
            failedRole === "school"
              ? "/portal/school/payments"
              : failedRole === "parent"
              ? "/portal/parent/payments"
              : "/portal/student/payments";
          if (subscriberEmail) {
            await runSendPaymentFailedEmail({
              to: subscriberEmail,
              recipientName: String(subData.accountName || subData.studentName || "Valued Member"),
              recipientUid: String(subData.accountId),
              recipientRole: failedRole,
              programOrPlanName: String(subData.programmeName || subData.planName || "Programme"),
              amount: Number(data.amount || 0) > 0 ? Math.round(Number(data.amount) / 100) : undefined,
              currency: String(data.currency || "NGN").toUpperCase(),
              reference: invCode || reference || subDoc.id,
              reason: String(data.gateway_response || `Recurring invoice charge could not be completed. Please pay within ${graceDays} days.`),
              isRecurringRenewal: true,
              billingPath: failedBillingPath,
              relatedSubscriptionId: subDoc.id,
              idempotencyKey: `payment_failed_inv_${invCode || reference || subDoc.id}`,
            }).catch(() => undefined);
          }
        }
      }
      await webhookEventRef
        .set({ status: "PROCESSED", processedAt: new Date().toISOString(), lastError: null }, { merge: true })
        .catch(() => undefined);
      return json(200, "Failed renewal handled with grace period");
    }

    if (eventType === "subscription.not_renew" || eventType === "subscription.disable") {
      const subDoc = await findSubscriptionForRecurringEvent();
      if (subDoc) {
        const subData = subDoc.data() || {};
        const enrId = String(subData.programmeEnrollmentId || "").trim();
        const nextSubStatus = eventType === "subscription.disable" ? "CANCELLED" : "NON_RENEWING";
        await subDoc.ref.set(
          {
            subscriptionStatus: nextSubStatus,
            cancelAtPeriodEnd: true,
            updatedAt: new Date(),
          },
          { merge: true }
        );
        if (enrId) {
          await db
            .collection("programme_enrollments")
            .doc(enrId)
            .set(
              {
                subscriptionStatus: nextSubStatus,
                cancelAtPeriodEnd: true,
                updatedAt: new Date(),
              },
              { merge: true }
            );
        }
      }
      await webhookEventRef
        .set({ status: "PROCESSED", processedAt: new Date().toISOString(), lastError: null }, { merge: true })
        .catch(() => undefined);
      return json(200, "Subscription non-renew/disable processed");
    }

    if (eventType === "charge.reversed" || eventType === "refund.processed") {
      const txPayload =
        eventType === "refund.processed" && data.transaction_reference
          ? { ...data, reference: data.transaction_reference, status: "reversed" }
          : { ...data, status: "reversed" };
      await runReconcileReversedCharge(txPayload, "paystack_webhook");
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
        await runRecordAttemptState({
          reference,
          txData: {
            ...data,
            status: eventType === "charge.abandoned" ? "abandoned" : "failed",
          },
          source: "paystack_webhook",
        });

        if (eventType === "charge.failed") {
          const attemptSnap = await db.collection("paystackPaymentAttempts").doc(reference).get().catch(() => null);
          const attemptData = attemptSnap?.exists ? attemptSnap.data() || {} : {};
          const payerUid = String(attemptData.userId || data.metadata?.userId || "").trim();
          const payerEmail = String(attemptData.email || data.customer?.email || "").trim();
          const payerRole = String(attemptData.role || data.metadata?.role || "parent").toLowerCase();
          const planTitle = String(attemptData.planName || data.metadata?.planName || data.metadata?.planId || "Jaystarbliss Tuition");
          const amountNaira = Number(data.amount || 0) > 0 ? Math.round(Number(data.amount) / 100) : Number(attemptData.customerTotal || attemptData.baseAmount || 0) || undefined;
          const failureReason = String(data.gateway_response || "Your bank or card issuer declined the transaction.");
          const billingPath = payerRole === "school" ? "/portal/school/payments" : payerRole === "student" ? "/portal/student/payments" : "/portal/parent/payments";

          let failNotifId: string | undefined;
          if (payerUid) {
            const pRes = await runCreatePortalNotification({
              recipientId: payerUid,
              sendEmail: false,
              title: "Payment Attempt Failed",
              message: `Your payment attempt for ${planTitle} (ref: ${reference}) did not succeed: ${failureReason}. You can retry safely from Billing Center.`,
              type: "PAYMENT_FAILED",
              actionUrl: billingPath,
              actionText: "Retry Payment",
              data: { reference, failureReason, amount: amountNaira || null },
            }).catch(() => null);
            failNotifId = pRes?.notificationId || undefined;
          }

          const resolvedFailedPayerEmail = resolveDeliverableEmail([payerEmail]).email;
          if (resolvedFailedPayerEmail) {
            await runSendPaymentFailedEmail({
              to: resolvedFailedPayerEmail,
              recipientName: String(attemptData.payerName || data.customer?.first_name || "Valued Member"),
              recipientUid: payerUid || undefined,
              recipientRole: payerRole,
              programOrPlanName: planTitle,
              amount: amountNaira,
              currency: String(data.currency || "NGN").toUpperCase(),
              reference,
              reason: failureReason,
              isRecurringRenewal: false,
              billingPath,
              idempotencyKey: `payment_failed_${reference}`,
            }).catch(() => undefined);
          }
        }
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

      const withdrawalQuery = await db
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
      const walletRef = db.collection("staffWallets").doc(staffId);
      const success = eventType === "transfer.success";
      let updatedInTx = false;

      await db.runTransaction(async (transaction) => {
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
        let staffEmail = resolveDeliverableEmail([outerWithdrawal.staffEmail, outerWithdrawal.email]).email;
        if (!staffEmail) {
          const staffSnap = await db.collection("users").doc(staffId).get().catch(() => null);
          const staffData = staffSnap?.exists ? staffSnap.data() || {} : {};
          staffEmail = resolveDeliverableEmail([staffData.verifiedProfileEmail, staffData.contactEmail, staffData.email]).email;
        }
        await runCreatePortalNotification({
          recipientId: staffId,
          email: staffEmail || undefined,
          recipientRole: "staff",
          category: "operational",
          sendEmail: Boolean(staffEmail),
          idempotencyKey: `wallet_wd_${withdrawalDoc.id}_${success ? "PAID" : "FAILED"}`,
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
}

export const handler: Handler = createPaystackWebhookHandler();

