import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  recordPaymentAttemptVerificationState,
  reconcileReversedCharge,
  reconcileSuccessfulCharge,
} from "../../api/_lib/payment-reconciliation";
import {
  classifyPaystackVerifyApiResult,
  detectPaystackKeyEnvironment,
  isValidPaystackReferenceFormat,
  mapPaystackTransactionStatus,
  validatePaystackEnvironmentMatch,
} from "../../api/_lib/paystack-policy";
import { resolveDeliverableEmail, sendPaymentFailedEmail } from "../../api/_lib/email";

const getToken = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  },
  body: JSON.stringify(body),
});

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });
  try {
    const token = getToken(event);
    if (!token) return json(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(token);

    const parsedBody = JSON.parse(event.body || "{}");
    const reference = String(parsedBody.reference || "").trim();
    if (!reference || reference.length > 200 || !isValidPaystackReferenceFormat(reference)) {
      return json(400, {
        verified: false,
        status: "failed",
        applicationStatus: "FAILED",
        retryable: false,
        error: "A valid payment reference is required.",
      });
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const keyEnv = detectPaystackKeyEnvironment(secretKey);
    if (keyEnv === "unconfigured" || keyEnv === "invalid") {
      return json(503, {
        verified: false,
        status: "verification_unavailable",
        applicationStatus: "VERIFICATION_UNAVAILABLE",
        retryable: true,
        reference,
        message:
          "Payment could not be verified right now because the gateway verification service is not configured. Please click Retry Verification or wait for webhook confirmation — do not pay again.",
        error: "Payment verification service is temporarily unavailable.",
      });
    }

    // Check if already reconciled in `payments/{reference}` for fast idempotent return
    const existingPaymentSnap = await adminDb
      .collection("payments")
      .doc(reference)
      .get()
      .catch(() => null);
    if (existingPaymentSnap?.exists) {
      const existingPayment = existingPaymentSnap.data() || {};
      const ownerUid = String(existingPayment.userId || "").trim();
      if (ownerUid && ownerUid !== decoded.uid) {
        return json(403, {
          verified: false,
          status: "failed",
          applicationStatus: "FAILED",
          retryable: false,
          code: "PAYMENT_OWNER_MISMATCH",
          error: "This transaction does not belong to the authenticated user.",
        });
      }
      const existingStatus = String(existingPayment.status || "").toUpperCase();
      if (existingStatus === "REVERSED") {
        return json(402, {
          verified: false,
          status: "reversed",
          applicationStatus: "REVERSED",
          retryable: false,
          reference,
          message:
            "This transaction was reversed or refunded by the payment processor and is flagged for financial review.",
          error: "This transaction was reversed or refunded.",
        });
      }
      if (existingStatus === "PAID" || existingStatus === "SUCCESSFUL") {
        return json(200, {
          verified: true,
          status: "verified",
          applicationStatus: "SUCCESSFUL",
          retryable: false,
          reference,
          alreadyRecorded: true,
          payment: {
            baseAmount: existingPayment.baseAmount,
            transactionFee: existingPayment.transactionFee,
            customerTotal: existingPayment.customerTotal,
            paymentMethod: existingPayment.paymentMethod,
            paidAt: existingPayment.paidAt || new Date().toISOString(),
            planName: existingPayment.plan || "Tuition Settlement",
            studentName: existingPayment.studentName || null,
          },
        });
      }
    }

    // Call Paystack authoritative verification endpoint: GET https://api.paystack.co/transaction/verify/{reference}
    let httpStatus: number | undefined;
    let networkError = false;
    let data: any = null;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${secretKey}`,
          },
          signal: controller.signal,
        }
      );
      clearTimeout(timeoutId);
      httpStatus = response.status;
      data = await response.json().catch(() => null);
    } catch {
      networkError = true;
    }

    const classification = classifyPaystackVerifyApiResult({
      httpStatus,
      networkError,
      responseBody: data,
    });

    if (!classification.serviceAvailable) {
      // CRITICAL: Never mark the payment attempt as FAILED on a verification service error!
      return json(503, {
        verified: false,
        status: "verification_unavailable",
        applicationStatus: "VERIFICATION_UNAVAILABLE",
        retryable: true,
        reference,
        message: `${classification.reason} Please wait a moment and click Retry Verification — do not pay again.`,
        error: classification.reason,
      });
    }

    const txData = data.data || {};
    const verifiedReference = String(txData.reference || "").trim();
    if (!verifiedReference || verifiedReference !== reference) {
      return json(400, {
        verified: false,
        status: "failed",
        applicationStatus: "FAILED",
        retryable: false,
        reference,
        code: "PAYMENT_REFERENCE_MISMATCH",
        error: "Paystack transaction reference does not match the requested reference.",
      });
    }

    const envMatch = validatePaystackEnvironmentMatch({
      secretKey,
      transactionDomain: txData.domain,
    });
    if (!envMatch.matches) {
      return json(400, {
        verified: false,
        status: "failed",
        applicationStatus: "FAILED",
        retryable: false,
        reference,
        code: "PAYMENT_ENVIRONMENT_MISMATCH",
        error: envMatch.reason || "Paystack transaction environment does not match server mode.",
      });
    }

    // Verify ownership against metadata or pre-reserved attempt record before mutating attempt state
    const metaUserId = String(txData.metadata?.userId || "").trim();
    if (metaUserId && metaUserId !== decoded.uid) {
      return json(403, {
        verified: false,
        status: "failed",
        applicationStatus: "FAILED",
        retryable: false,
        reference,
        code: "PAYMENT_OWNER_MISMATCH",
        error: "Payment ownership could not be verified for this account.",
      });
    }

    const mappedStatus = mapPaystackTransactionStatus(txData.status);

    if (mappedStatus.applicationStatus === "PENDING") {
      await recordPaymentAttemptVerificationState({
        reference,
        txData,
        source: "portal_return",
        userId: decoded.uid,
      });
      return json(202, {
        verified: false,
        status: "pending",
        applicationStatus: "PENDING",
        retryable: true,
        reference,
        message: mappedStatus.userMessage,
      });
    }

    if (mappedStatus.applicationStatus === "ABANDONED") {
      await recordPaymentAttemptVerificationState({
        reference,
        txData,
        source: "portal_return",
        userId: decoded.uid,
      });
      return json(402, {
        verified: false,
        status: "abandoned",
        applicationStatus: "ABANDONED",
        retryable: false,
        reference,
        message: mappedStatus.userMessage,
        error: mappedStatus.userMessage,
      });
    }

    if (mappedStatus.applicationStatus === "FAILED") {
      await recordPaymentAttemptVerificationState({
        reference,
        txData,
        source: "portal_return",
        userId: decoded.uid,
      });

      const userSnap = await adminDb.collection("users").doc(decoded.uid).get().catch(() => null);
      const userData = userSnap?.exists ? userSnap.data() || {} : {};
      const payerEmail = resolveDeliverableEmail([
        userData.verifiedProfileEmail,
        userData.contactEmail,
        userData.email,
        decoded.email,
        txData.customer?.email,
      ]).email;
      const payerRole = String(userData.role || txData.metadata?.role || "parent").toLowerCase();
      const billingPath =
        payerRole === "school"
          ? "/portal/school/payments"
          : payerRole === "student"
          ? "/portal/student/payments"
          : "/portal/parent/payments";

      if (payerEmail) {
        await sendPaymentFailedEmail({
          to: payerEmail,
          recipientName: String(userData.fullName || userData.name || "Valued Member"),
          recipientUid: decoded.uid,
          recipientRole: payerRole,
          programOrPlanName: String(txData.metadata?.planName || txData.metadata?.planId || "Jaystarbliss Tuition"),
          amount: Number(txData.amount || 0) > 0 ? Math.round(Number(txData.amount) / 100) : undefined,
          currency: String(txData.currency || "NGN").toUpperCase(),
          reference,
          reason: String(txData.gateway_response || mappedStatus.userMessage),
          isRecurringRenewal: false,
          billingPath,
          idempotencyKey: `payment_failed_${reference}`,
        }).catch(() => undefined);
      }

      return json(402, {
        verified: false,
        status: "failed",
        applicationStatus: "FAILED",
        retryable: false,
        reference,
        message: txData.gateway_response
          ? `Paystack reported that this transaction failed (${txData.gateway_response}).`
          : mappedStatus.userMessage,
        error: txData.gateway_response || mappedStatus.userMessage,
      });
    }

    if (mappedStatus.applicationStatus === "REVERSED") {
      await reconcileReversedCharge(txData, "portal_return");
      return json(402, {
        verified: false,
        status: "reversed",
        applicationStatus: "REVERSED",
        retryable: false,
        reference,
        message: mappedStatus.userMessage,
        error: mappedStatus.userMessage,
      });
    }

    if (mappedStatus.applicationStatus === "UNKNOWN") {
      await recordPaymentAttemptVerificationState({
        reference,
        txData,
        source: "portal_return",
        userId: decoded.uid,
      });
      return json(202, {
        verified: false,
        status: "unknown",
        applicationStatus: "UNKNOWN",
        retryable: true,
        reference,
        message: mappedStatus.userMessage,
        error: mappedStatus.userMessage,
      });
    }

    // mappedStatus.applicationStatus === "SUCCESSFUL"
    const result = await reconcileSuccessfulCharge(txData, decoded.uid);
    return json(200, {
      verified: true,
      status: "verified",
      applicationStatus: "SUCCESSFUL",
      retryable: false,
      reference,
      alreadyRecorded: !result.created,
      payment: result.payment
        ? {
            baseAmount: result.payment.baseAmount,
            transactionFee: result.payment.transactionFee,
            customerTotal: result.payment.customerTotal,
            paymentMethod: result.payment.paymentMethod,
            paidAt: result.payment.paidAt || txData.paid_at || new Date().toISOString(),
            planName: result.payment.plan || txData.metadata?.planName || "Tuition Settlement",
            studentName: result.payment.studentName || txData.metadata?.studentName || null,
          }
        : null,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const errors: Record<string, [number, string]> = {
      PAYMENT_METADATA_INVALID: [400, "Payment metadata could not be verified."],
      PAYMENT_REFERENCE_MISMATCH: [400, "Paystack transaction reference does not match the requested reference."],
      PAYMENT_ENVIRONMENT_MISMATCH: [400, "Paystack transaction environment does not match configured server environment."],
      PAYMENT_OWNER_MISMATCH: [403, "Payment ownership could not be verified."],
      PAYMENT_USER_NOT_FOUND: [403, "The paying portal account could not be verified."],
      PAYMENT_ROLE_MISMATCH: [403, "Payment role does not match the portal account."],
      PAYMENT_ROLE_INVALID: [403, "This portal account cannot complete this payment."],
      PAYMENT_PLAN_INVALID: [400, "The payment plan is no longer active."],
      PAYMENT_PLAN_MISMATCH: [400, "The verified payment plan does not match the expected plan."],
      PAYMENT_CONTEXT_MISMATCH: [400, "The verified payment context does not match the expected target."],
      PAYMENT_PLAN_ROLE_MISMATCH: [400, "The selected payment plan is not valid for this portal."],
      PAYMENT_NOT_SUCCESSFUL: [402, "Payment transaction was not completed successfully."],
      PAYMENT_CURRENCY_MISMATCH: [400, "Payment currency must be NGN to reconcile this tuition charge."],
      PAYMENT_AMOUNT_MISMATCH: [400, "The verified Paystack amount does not reconcile with the configured base fee and gateway fee."],
      PAYMENT_METADATA_AMOUNT_MISMATCH: [400, "The payment metadata amount does not match the configured base fee."],
      PAYMENT_STUDENT_OWNER_MISMATCH: [403, "The selected student is not linked to this account."],
      PAYMENT_SCHOOL_OWNER_MISMATCH: [403, "The payment school could not be verified."],
      PAYMENT_RESPONSIBILITY_MISMATCH: [403, "This enrolment is not configured for student self-funded payment."],
      SCHOOL_PROGRAMME_SELECTION_REQUIRED: [400, "Please select at least one outstanding school programme to pay for."],
      INVALID_SCHOOL_PROGRAMME_SELECTION: [400, "One or more selected school programmes do not belong to this school."],
      SCHOOL_PROGRAMME_FREE_OR_COMPLIMENTARY: [400, "Free or active complimentary school programmes cannot be billed via Paystack."],
      SCHOOL_PROGRAMME_ALREADY_PAID: [409, "One or more selected school programmes have already been paid in full."],
      SCHOOL_PROGRAMME_INACTIVE: [400, "One or more selected school programmes are inactive or completed and cannot be billed."],
      PROGRAMME_ENROLLMENT_NOT_FOUND: [404, "The linked programme enrolment could not be found."],
      STUDENT_NOT_FOUND: [404, "The linked student record could not be found."],
      PAYMENT_ENROLLMENT_ROLE_INVALID: [400, "Enrollment-linked payments must come from a parent portal."],
      ENROLLMENT_NOT_FOUND: [404, "Linked enrollment request could not be found."],
      ENROLLMENT_OWNER_MISMATCH: [403, "Payment is not authorized for this enrollment request."],
      ENROLLMENT_PLAN_MISMATCH: [400, "Payment plan does not match the linked enrollment request."],
      ENROLLMENT_ALREADY_PAID: [409, "This enrollment request has already been paid."],
    };
    if (errors[code]) {
      return json(errors[code][0], {
        verified: false,
        status: "failed",
        applicationStatus: "FAILED",
        retryable: false,
        error: errors[code][1],
        code,
      });
    }
    console.error("Payment verification error:", error);
    return json(503, {
      verified: false,
      status: "verification_unavailable",
      applicationStatus: "VERIFICATION_UNAVAILABLE",
      retryable: true,
      message:
        "Payment could not be verified right now due to a temporary server error. Please click Retry Verification — do not pay again.",
      error: "Unable to verify payment right now.",
    });
  }
};
