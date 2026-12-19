import type { Handler } from "@netlify/functions";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import { detectPaystackKeyEnvironment } from "../../api/_lib/paystack-policy";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const ADMIN_ROLES = new Set([
  "ADMIN",
  "SUPER_ADMIN",
  "SUPERADMIN",
  "FINANCE_ADMIN",
  "EDUCATION_ADMIN",
  "OPERATIONS_ADMIN",
]);

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(body),
});

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const idToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!idToken) {
      return json(401, { error: "Authentication required." });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const callerUid = decoded.uid;

    const userSnap = await adminDb.collection("users").doc(callerUid).get().catch(() => null);
    const userRole = String((userSnap?.data()?.role ?? (decoded as any).role) || "")
      .trim()
      .toUpperCase();
    const isAdmin = ADMIN_ROLES.has(userRole);

    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "status").trim().toLowerCase();
    const programmeEnrollmentId = String(body.programmeEnrollmentId || "").trim();
    if (!programmeEnrollmentId) {
      return json(400, { error: "programmeEnrollmentId is required." });
    }

    const enrollRef = adminDb.collection("programme_enrollments").doc(programmeEnrollmentId);
    const enrollSnap = await enrollRef.get();
    if (!enrollSnap.exists) {
      return json(404, { error: "Programme enrolment record not found." });
    }
    const enrollment = enrollSnap.data() || {};

    if (!isAdmin && String(enrollment.studentUid || "") !== callerUid) {
      return json(403, { error: "You are not authorised to manage this subscription." });
    }

    const subId = `prog_enr_${programmeEnrollmentId}`;
    const subRef = adminDb.collection("billingSubscriptions").doc(subId);
    const subSnap = await subRef.get().catch(() => null);
    const subscription = subSnap?.exists ? subSnap.data() || {} : {};

    if (action === "status") {
      const invId = String(enrollment.invoiceId || `inv_prog_${programmeEnrollmentId}`);
      const invSnap = await adminDb.collection("invoices").doc(invId).get().catch(() => null);
      return json(200, {
        success: true,
        programmeEnrollmentId,
        enrollmentStatus: enrollment.enrollmentStatus || null,
        billingType: enrollment.billingType || "ONE_TIME",
        billingInterval: enrollment.billingInterval || null,
        subscriptionStatus:
          subscription.subscriptionStatus || enrollment.subscriptionStatus || subscription.status || null,
        cancelAtPeriodEnd: Boolean(
          subscription.cancelAtPeriodEnd || enrollment.cancelAtPeriodEnd
        ),
        paystackSubscriptionCode:
          subscription.paystackSubscriptionCode || enrollment.paystackSubscriptionCode || null,
        nextDueDate: subscription.nextDueAt || enrollment.nextDueDate || null,
        invoice: invSnap?.exists ? invSnap.data() : null,
      });
    }

    if (action === "cancel") {
      const paystackSubscriptionCode = String(
        subscription.paystackSubscriptionCode || enrollment.paystackSubscriptionCode || ""
      ).trim();
      const paystackEmailToken = String(
        subscription.paystackEmailToken || enrollment.paystackEmailToken || ""
      ).trim();
      const secretKey = String(process.env.PAYSTACK_SECRET_KEY || "").trim();
      const keyEnv = detectPaystackKeyEnvironment(secretKey);

      let paystackDisabled = false;
      let paystackNote: string | null = null;

      if (paystackSubscriptionCode && paystackEmailToken && (keyEnv === "live" || keyEnv === "test")) {
        const psRes = await fetch("https://api.paystack.co/subscription/disable", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            code: paystackSubscriptionCode,
            token: paystackEmailToken,
          }),
        });
        const psJson = await psRes.json().catch(() => ({}));
        if (psRes.ok && psJson?.status) {
          paystackDisabled = true;
        } else {
          paystackNote = String(psJson?.message || "Paystack disable call returned non-OK.");
        }
      }

      const nowIso = new Date().toISOString();
      const reason = String(body.reason || "Cancelled by account holder in Billing Center")
        .trim()
        .slice(0, 400);

      // Update ONLY this programme's subscription & enrolment; other active programmes remain untouched
      await Promise.all([
        enrollRef.set(
          {
            subscriptionStatus: "NON_RENEWING",
            cancelAtPeriodEnd: true,
            cancelledAt: nowIso,
            cancelledBy: callerUid,
            cancellationReason: reason,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        ),
        subRef.set(
          {
            subscriptionStatus: "NON_RENEWING",
            cancelAtPeriodEnd: true,
            cancelledAt: nowIso,
            cancelledBy: callerUid,
            cancellationReason: reason,
            paystackDisabled,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      // Notify student of cancellation confirmation
      const studentUid = String(enrollment.studentUid || "").trim();
      if (studentUid) {
        await adminDb
          .collection("notifications")
          .doc(`prog_sub_cancel_${programmeEnrollmentId}`)
          .set(
            {
              userId: studentUid,
              recipientId: studentUid,
              targetUid: studentUid,
              recipientType: "specific_user",
              type: "billing",
              subType: "SUBSCRIPTION_CANCELLED",
              title: `Auto-Renewal Cancelled: ${enrollment.programTitle || "Programme"}`,
              message: `Automatic renewal for ${enrollment.programTitle || "your programme"} has been turned off. You will keep access until the end of your current paid period.`,
              link: "/portal/student/payments",
              actionUrl: "/portal/student/payments",
              read: false,
              readBy: [],
              timestamp: FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          )
          .catch(() => undefined);
      }

      return json(200, {
        success: true,
        programmeEnrollmentId,
        subscriptionStatus: "NON_RENEWING",
        cancelAtPeriodEnd: true,
        paystackDisabled,
        paystackNote,
      });
    }

    return json(400, { error: `Unsupported action: ${action}` });
  } catch (error: any) {
    console.error("paystack-subscription error:", error);
    return json(500, {
      error: error?.message || "Unable to process subscription action.",
    });
  }
};
