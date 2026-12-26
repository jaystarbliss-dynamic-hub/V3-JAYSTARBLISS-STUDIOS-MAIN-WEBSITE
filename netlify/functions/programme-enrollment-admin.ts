import type { Handler } from "@netlify/functions";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  buildBrandedEmailHtml,
  buildPlainTextEmail,
  RESEND_CONFIG,
  sendProgrammeAdmissionEmail,
  sendResendEmail,
  validateRecipientEmail,
} from "../../api/_lib/email";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const PRIVILEGED_ADMIN_ROLES = new Set([
  "ADMIN",
  "SUPER_ADMIN",
  "SUPERADMIN",
  "EDUCATION_ADMIN",
  "FINANCE_ADMIN",
  "CONTENT_ADMIN",
  "SERVICES_ADMIN",
  "MARKETING_ADMIN",
  "SUPPORT_ADMIN",
  "OPERATIONS_ADMIN",
  "DIRECTOR",
  "PROPRIETOR",
]);

const KNOWN_PLATFORM_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

export function isPlatformEnrollmentAdminRole(roleRaw: unknown, emailRaw?: unknown): boolean {
  const email = String(emailRaw || "").toLowerCase().trim();
  if (email && KNOWN_PLATFORM_ADMIN_EMAILS.has(email)) return true;
  const role = String(roleRaw || "").toUpperCase().trim();
  if (!role || role === "SCHOOL_ADMIN" || role === "SCHOOLADMIN" || role === "SCHOOL") {
    return false;
  }
  return PRIVILEGED_ADMIN_ROLES.has(role);
}

function jsonResponse(statusCode: number, body: Record<string, unknown>) {
  return {
    statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify(body),
  };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const idToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!idToken) {
      return jsonResponse(401, { error: "Missing Authorization Bearer token." });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const callerUid = decoded.uid;
    const callerEmail = String(decoded.email || "").toLowerCase().trim();

    // Verify caller has platform-admin privileges (explicitly excluding SCHOOL_ADMIN)
    let callerRole = String((decoded as any).role || "");
    let callerName = String(decoded.name || callerEmail || "Administrator");
    let authorized = isPlatformEnrollmentAdminRole(callerRole, callerEmail);
    if (!authorized) {
      const [userSnap, adminDocSnap] = await Promise.all([
        adminDb.collection("users").doc(callerUid).get(),
        adminDb.collection("admins").doc(callerUid).get(),
      ]);
      if (userSnap.exists) {
        const uData = userSnap.data() || {};
        callerRole = String(uData.role || "");
        callerName = String(uData.fullName || uData.name || callerName);
      }
      authorized = adminDocSnap.exists || isPlatformEnrollmentAdminRole(callerRole, callerEmail);
    }
    if (!authorized) {
      return jsonResponse(403, { error: "Platform administrator privileges are required for this action." });
    }

    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "").trim();
    const enrollmentId = String(body.enrollmentId || "").trim();

    if (!enrollmentId) {
      return jsonResponse(400, { error: "enrollmentId is required." });
    }

    const enrollRef = adminDb.collection("programme_enrollments").doc(enrollmentId);
    const enrollSnap = await enrollRef.get();
    if (!enrollSnap.exists) {
      return jsonResponse(404, { error: "Programme enrolment record not found." });
    }

    const current = enrollSnap.data() || {};

    // =========================================================================
    // ACTION 0A: MARK APPLICATION UNDER REVIEW
    // =========================================================================
    if (action === "mark_under_review") {
      await enrollRef.set(
        {
          applicationStatus: "under_review",
          reviewedBy: callerUid,
          reviewedByName: callerName,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      const recipientUid = String(current.studentUid || "").trim();
      if (recipientUid) {
        await adminDb
          .collection("notifications")
          .doc(`prog_review_${enrollmentId}`)
          .set(
            {
              userId: recipientUid,
              recipientId: recipientUid,
              targetUid: recipientUid,
              recipientType: "specific_user",
              title: `Application Under Review: ${current.programTitle || "Programme"}`,
              message: `Admissions has started reviewing your application for ${current.programTitle || "your programme"}. We will notify you as soon as a decision is ready.`,
              type: "registration",
              subType: "PROGRAMME_APPLICATION_UNDER_REVIEW",
              enrollmentId,
              programId: current.programId || "",
              link: "/portal/student/courses?tab=applications",
              actionUrl: "/portal/student/courses?tab=applications",
              linkText: "View Application",
              actionText: "View Application",
              read: false,
              readBy: [],
              timestamp: FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
      }

      return jsonResponse(200, {
        success: true,
        enrollmentId,
        applicationStatus: "under_review",
      });
    }

    // =========================================================================
    // ACTION 0B: REQUEST ADDITIONAL INFORMATION / CHANGES FROM APPLICANT
    // =========================================================================
    if (action === "request_changes") {
      const note = String(body.changesRequestedNote || body.note || "").trim().slice(0, 1500);
      if (!note) {
        return jsonResponse(400, { error: "Please provide details on what changes or information are needed." });
      }

      await enrollRef.set(
        {
          applicationStatus: "changes_requested",
          changesRequestedNote: note,
          reviewedBy: callerUid,
          reviewedByName: callerName,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      const recipientUid = String(current.studentUid || "").trim();
      if (recipientUid) {
        await adminDb
          .collection("notifications")
          .doc(`prog_changes_${enrollmentId}`)
          .set(
            {
              userId: recipientUid,
              recipientId: recipientUid,
              targetUid: recipientUid,
              recipientType: "specific_user",
              title: `Action Needed: ${current.programTitle || "Programme"} Application`,
              message: note,
              type: "registration",
              subType: "PROGRAMME_APPLICATION_CHANGES_REQUESTED",
              priority: "high",
              enrollmentId,
              programId: current.programId || "",
              link: "/portal/student/courses?tab=applications",
              actionUrl: "/portal/student/courses?tab=applications",
              linkText: "View Request",
              actionText: "View Request",
              read: false,
              readBy: [],
              timestamp: FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
      }

      return jsonResponse(200, {
        success: true,
        enrollmentId,
        applicationStatus: "changes_requested",
      });
    }

    // =========================================================================
    // ACTION 0C: SEND PROGRAMME AGREEMENT FOR ELECTRONIC SIGNATURE
    // =========================================================================
    const createAndSendProgrammeAgreement = async (opts: {
      title?: string;
      bodyHtml?: string;
      dueDate?: string;
    }) => {
      const agreementId = String(current.agreementId || `prog_agr_${enrollmentId}`);
      const nowIso = new Date().toISOString();
      const title =
        String(opts.title || "").trim() ||
        `Programme Enrolment Agreement — ${current.programTitle || "Programme"}`;
      const contentHtml =
        String(opts.bodyHtml || "").trim() ||
        `<p>This Programme Enrolment Agreement confirms the enrolment terms for <strong>${
          current.studentName || "Student"
        }</strong> in <strong>${
          current.programTitle || "the selected programme"
        }</strong> at Jaystarbliss Studios.</p><p>By signing electronically, the student confirms their enrolment details, commits to programme attendance and academic conduct standards, and agrees to complete any applicable tuition invoice to activate full learning access.</p>`;

      const agrRef = adminDb.collection("agreements").doc(agreementId);
      const agrSnap = await agrRef.get();
      const existingAgr = agrSnap.exists ? agrSnap.data() || {} : {};
      const existingVersions = Array.isArray(existingAgr.versions) ? existingAgr.versions : [];
      const versionNumber = existingVersions.length + 1;

      await agrRef.set(
        {
          id: agreementId,
          title,
          category: "ENROLLMENT_AGREEMENT",
          status: "SENT",
          recipientType: "STUDENT",
          recipientId: String(current.studentUid || ""),
          recipientName: String(current.studentName || "Student"),
          recipientEmail: String(current.studentEmail || "").toLowerCase(),
          programmeEnrollmentId: enrollmentId,
          programId: String(current.programId || ""),
          programTitle: String(current.programTitle || "Programme"),
          contentHtml,
          effectiveDate: nowIso.slice(0, 10),
          expiryDate: String(opts.dueDate || "").trim(),
          versions: [
            ...existingVersions,
            {
              versionNumber,
              title,
              category: "ENROLLMENT_AGREEMENT",
              status: "SENT",
              contentHtml,
              createdBy: callerUid,
              createdByName: callerName,
              createdAt: nowIso,
            },
          ],
          auditLog: [
            ...(Array.isArray(existingAgr.auditLog) ? existingAgr.auditLog : []),
            {
              action: "SENT_FOR_PROGRAMME_ENROLLMENT",
              actorId: callerUid,
              actorName: callerName,
              actorRole: callerRole || "ADMIN",
              note: `Sent programme agreement for ${current.programTitle || enrollmentId}`,
              timestamp: nowIso,
            },
          ],
          createdBy: existingAgr.createdBy || callerUid,
          createdAt: existingAgr.createdAt || nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await enrollRef.set(
        {
          requiresAgreement: true,
          agreementStatus: "sent",
          agreementId,
          applicationStatus: "agreement_awaiting_signature",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      const invRef = adminDb.collection("invoices").doc(`inv_prog_${enrollmentId}`);
      const invSnap = await invRef.get();
      if (invSnap.exists && String(invSnap.data()?.status || "").toUpperCase() !== "PAID") {
        await invRef.set(
          { status: "AWAITING_AGREEMENT", updatedAt: FieldValue.serverTimestamp() },
          { merge: true }
        );
      }

      const recipientUid = String(current.studentUid || "").trim();
      if (recipientUid) {
        await adminDb
          .collection("notifications")
          .doc(`prog_agr_sent_${enrollmentId}`)
          .set(
            {
              userId: recipientUid,
              recipientId: recipientUid,
              targetUid: recipientUid,
              recipientType: "specific_user",
              title: `Agreement Ready to Sign: ${current.programTitle || "Programme"}`,
              message: `Please review and electronically sign "${title}" in your Agreements section to unlock payment and activation.`,
              type: "agreement",
              subType: "PROGRAMME_AGREEMENT_SENT",
              priority: "high",
              enrollmentId,
              agreementId,
              programId: current.programId || "",
              link: "/portal/student/agreements",
              actionUrl: "/portal/student/agreements",
              linkText: "Review & Sign Agreement",
              actionText: "Review & Sign Agreement",
              read: false,
              readBy: [],
              timestamp: FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
      }

      return agreementId;
    };

    if (action === "send_agreement") {
      const agreementId = await createAndSendProgrammeAgreement({
        title: body.agreementTitle,
        bodyHtml: body.agreementHtml,
        dueDate: body.dueDate,
      });
      return jsonResponse(200, {
        success: true,
        enrollmentId,
        agreementId,
        agreementStatus: "sent",
      });
    }

    // =========================================================================
    // ACTION 1: APPROVE PROGRAMME APPLICATION & SET AUTHORITATIVE FEE TERMS
    // =========================================================================
    if (action === "approve") {
      const paymentRequired = body.paymentRequired !== false;
      const approvedFee = paymentRequired ? Math.round(Number(body.approvedFee)) : 0;
      if (paymentRequired && (!Number.isFinite(approvedFee) || approvedFee <= 0)) {
        return jsonResponse(400, {
          error: "A valid positive approvedFee amount is required for paid programmes.",
        });
      }

      const billingCycle = String(body.billingCycle || current.billingCycle || "Per Term / Cohort").trim();
      const rawBillingType = String(body.billingType || current.billingType || "").toUpperCase();
      const billingType: "ONE_TIME" | "RECURRING" =
        paymentRequired &&
        (rawBillingType === "RECURRING" ||
          (!rawBillingType && (billingCycle === "monthly" || billingCycle === "termly")))
          ? "RECURRING"
          : "ONE_TIME";
      const validIntervals = new Set(["daily", "weekly", "monthly", "quarterly", "biannually", "annually"]);
      const rawInterval = String(body.billingInterval || current.billingInterval || "monthly").toLowerCase();
      const billingInterval =
        billingType === "RECURRING"
          ? validIntervals.has(rawInterval)
            ? rawInterval
            : "monthly"
          : null;
      const setupFee = paymentRequired ? Math.max(0, Math.round(Number(body.setupFee || 0))) : 0;
      const billingCycleCount =
        billingType === "RECURRING" && Number(body.billingCycleCount) > 0
          ? Math.floor(Number(body.billingCycleCount))
          : null;
      const gracePeriodDays = Math.max(0, Math.floor(Number(body.gracePeriodDays ?? 7)));
      const durationWeeks = Number(body.durationWeeks || current.durationWeeks || 8) || 8;
      const allowDepositAccess = paymentRequired && billingType === "ONE_TIME" && Boolean(body.allowDepositAccess);
      const depositAmount = allowDepositAccess ? Math.round(Number(body.depositAmount || 0)) : 0;
      const adminNotes = String(body.adminNotes || "").trim();
      const feeSource = String(body.feeSource || current.feeSource || "ADMIN_APPROVED").trim();
      const requiresAgreement =
        body.requiresAgreement !== undefined
          ? Boolean(body.requiresAgreement)
          : Boolean(current.requiresAgreement);
      const dueDateIso =
        String(body.dueDate || "").trim() ||
        new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

      if (allowDepositAccess && (depositAmount <= 0 || depositAmount >= approvedFee)) {
        return jsonResponse(400, {
          error: "Deposit amount must be greater than 0 and less than the total approved fee.",
        });
      }

      const alreadyPaid = Math.max(0, Number(current.amountPaid || 0));
      const remainingBalance = paymentRequired ? Math.max(0, approvedFee - alreadyPaid) : 0;
      const agreementAlreadySigned = String(current.agreementStatus || "").toLowerCase() === "signed";
      const waitingOnAgreement = requiresAgreement && !agreementAlreadySigned;

      const nextStatus =
        !paymentRequired && !waitingOnAgreement
          ? "ACTIVE"
          : remainingBalance === 0 && alreadyPaid > 0 && !waitingOnAgreement
          ? "ACTIVE"
          : alreadyPaid > 0
          ? "PARTIALLY_PAID"
          : "APPROVED_AWAITING_PAYMENT";
      const nextApplicationStatus =
        nextStatus === "ACTIVE"
          ? "active"
          : waitingOnAgreement
          ? "agreement_awaiting_signature"
          : "awaiting_payment";
      const nextPaymentStatus =
        !paymentRequired || (remainingBalance === 0 && alreadyPaid > 0)
          ? "PAID"
          : alreadyPaid > 0
          ? "PARTIALLY_PAID"
          : "UNPAID";

      const invoiceId = paymentRequired ? `inv_prog_${enrollmentId}` : null;
      const invoiceStatus = paymentRequired
        ? waitingOnAgreement
          ? "AWAITING_AGREEMENT"
          : remainingBalance === 0
          ? "PAID"
          : "ISSUED"
        : "WAIVED_FREE";

      const nowIso = new Date().toISOString();
      const pricingSnapshot = {
        paymentRequired,
        billingType,
        billingInterval,
        currency: String(current.currency || "NGN").toUpperCase(),
        fee: approvedFee,
        amountMinorUnits: Math.round(approvedFee * 100),
        setupFee,
        setupFeeMinorUnits: Math.round(setupFee * 100),
        billingCycleCount,
        gracePeriodDays,
        lockedAt: nowIso,
        lockedBy: callerUid,
      };

      const approvalUpdate: Record<string, unknown> = {
        approvedFee,
        amountMinorUnits: Math.round(approvedFee * 100),
        setupFee,
        setupFeeMinorUnits: Math.round(setupFee * 100),
        remainingBalance,
        paymentRequired,
        billingType,
        billingInterval,
        billingCycle,
        billingCycleCount,
        gracePeriodDays,
        durationWeeks,
        allowDepositAccess,
        depositAmount,
        feeSource,
        adminNotes,
        requiresAgreement,
        agreementStatus: requiresAgreement
          ? agreementAlreadySigned
            ? "signed"
            : current.agreementStatus === "sent"
            ? "sent"
            : "not_sent"
          : "not_required",
        invoiceId,
        invoiceStatus,
        invoiceDueDate: dueDateIso,
        pricingSnapshot,
        enrollmentStatus: nextStatus,
        applicationStatus: nextApplicationStatus,
        paymentStatus: nextPaymentStatus,
        billingResponsibility: "STUDENT_SELF_FUNDED",
        approvedBy: callerUid,
        approvedByName: callerName,
        approvedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      await enrollRef.set(approvalUpdate, { merge: true });

      // Create or update authoritative invoice document for paid programmes
      if (invoiceId && paymentRequired) {
        await adminDb
          .collection("invoices")
          .doc(invoiceId)
          .set(
            {
              id: invoiceId,
              invoiceNumber: `INV-PROG-${enrollmentId.slice(0, 8).toUpperCase()}`,
              programmeEnrollmentId: enrollmentId,
              studentUid: String(current.studentUid || ""),
              studentDocId: String(current.studentDocId || current.studentUid || ""),
              studentName: String(current.studentName || "Student"),
              studentEmail: String(current.studentEmail || "").toLowerCase(),
              programId: String(current.programId || ""),
              programTitle: String(current.programTitle || "Programme"),
              billingType,
              billingInterval,
              currency: String(current.currency || "NGN").toUpperCase(),
              amount: approvedFee,
              amountMinorUnits: Math.round(approvedFee * 100),
              setupFee,
              setupFeeMinorUnits: Math.round(setupFee * 100),
              amountPaid: alreadyPaid,
              remainingBalance,
              status: invoiceStatus,
              dueDate: dueDateIso,
              issuedAt: nowIso,
              issuedBy: callerUid,
              issuedByName: callerName,
              updatedAt: FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
      }

      // Optionally send the programme agreement right away during approval
      let sentAgreementId: string | null = current.agreementId ? String(current.agreementId) : null;
      if (waitingOnAgreement && body.sendAgreementNow === true) {
        sentAgreementId = await createAndSendProgrammeAgreement({
          title: body.agreementTitle,
          bodyHtml: body.agreementHtml,
          dueDate: dueDateIso,
        });
      }

      // Permanent audit trail for admission approval
      await adminDb.collection("adminAuditLogs").add({
        action: "PROGRAMME_ENROLLMENT_APPROVED",
        actorUid: callerUid,
        actorEmail: callerEmail,
        actorName: callerName,
        targetType: "PROGRAMME_ENROLLMENT",
        targetId: enrollmentId,
        metadata: {
          studentUid: current.studentUid || null,
          studentName: current.studentName || null,
          programId: current.programId || null,
          programTitle: current.programTitle || null,
          paymentRequired,
          approvedFee,
          setupFee,
          billingType,
          billingInterval,
          remainingBalance,
          invoiceId,
          requiresAgreement,
          agreementId: sentAgreementId,
          previousStatus: current.enrollmentStatus || null,
          newStatus: nextStatus,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      // Idempotent in-app notification using deterministic doc ID
      const notifId = `prog_adm_${enrollmentId}`;
      const recipientUid = String(current.studentUid || "").trim();
      const recipientDocId = String(current.studentDocId || "").trim();
      const targetPath = waitingOnAgreement
        ? "/portal/student/agreements"
        : nextStatus === "ACTIVE"
        ? "/portal/student/courses"
        : `/portal/student/payments?enrollmentId=${encodeURIComponent(enrollmentId)}`;
      const notifPayloadBase = {
        title: `Admission Approved: ${current.programTitle || "Programme"}`,
        message: waitingOnAgreement
          ? `Your application for ${current.programTitle || "your programme"} has been approved. Please review and electronically sign your programme agreement to unlock payment.`
          : nextStatus === "ACTIVE"
          ? `Your application for ${current.programTitle || "your programme"} has been approved and activated! Open your Learning Tracks to begin.`
          : `Your application for ${current.programTitle || "your programme"} has been approved (Tuition Fee: ₦${approvedFee.toLocaleString()}${
              billingType === "RECURRING" && billingInterval ? ` / ${billingInterval}` : ""
            }). Click below to open your Billing section and complete payment to activate access.`,
        type: "billing",
        subType: "PROGRAMME_ADMISSION_APPROVED",
        priority: "high",
        enrollmentId,
        invoiceId,
        programId: current.programId || "",
        link: targetPath,
        actionUrl: targetPath,
        linkText: waitingOnAgreement
          ? "Review & Sign Agreement"
          : nextStatus === "ACTIVE"
          ? "Open Learning Tracks"
          : "Open Billing & Pay Now",
        actionText: waitingOnAgreement
          ? "Review & Sign Agreement"
          : nextStatus === "ACTIVE"
          ? "Open Learning Tracks"
          : "Open Billing & Pay Now",
        senderName: callerName || "Jaystarbliss Admissions",
        senderRole: "Admissions Office",
        read: false,
        readBy: [],
        timestamp: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      };
      if (recipientUid) {
        await adminDb
          .collection("notifications")
          .doc(notifId)
          .set(
            {
              ...notifPayloadBase,
              userId: recipientUid,
              recipientId: recipientUid,
              targetUid: recipientUid,
              recipientType: "specific_user",
            },
            { merge: true }
          );
      }
      if (recipientDocId && recipientDocId !== recipientUid) {
        await adminDb
          .collection("notifications")
          .doc(`${notifId}_doc`)
          .set(
            {
              ...notifPayloadBase,
              userId: recipientDocId,
              recipientId: recipientDocId,
              targetUid: recipientUid || recipientDocId,
              recipientType: "specific_user",
            },
            { merge: true }
          );
      }

      // Send branded admission email AFTER persisting approval (never roll back on email failure)
      const recipientEmail = String(current.studentEmail || "").trim();
      let emailDeliveryStatus: "ACCEPTED" | "FAILED" | "SKIPPED_NO_EMAIL" | "SUPPRESSED" = "SKIPPED_NO_EMAIL";
      let emailDeliveryError: string | null = null;
      let emailDeliveryId: string | null = null;
      let emailResendMessageId: string | null = null;

      const emailValidation = validateRecipientEmail(recipientEmail);
      if (emailValidation.valid && emailValidation.normalized) {
        const emailResult = await sendProgrammeAdmissionEmail({
          to: emailValidation.normalized,
          studentName: String(current.studentName || "Student"),
          studentUid: recipientUid || undefined,
          programTitle: String(current.programTitle || "Programme"),
          enrollmentId,
          approvedFee,
          remainingBalance,
          billingCycle:
            billingType === "RECURRING" && billingInterval
              ? `Recurring (${billingInterval})`
              : billingCycle,
          allowDepositAccess,
          depositAmount,
          currency: String(current.currency || "NGN"),
          adminNotes,
          notificationId: notifId,
        });

        emailDeliveryId = emailResult.deliveryId || null;
        emailResendMessageId = emailResult.resendMessageId || null;
        if (emailResult.accepted) {
          emailDeliveryStatus = "ACCEPTED";
        } else if (emailResult.status === "SUPPRESSED") {
          emailDeliveryStatus = "SUPPRESSED";
          emailDeliveryError = emailResult.error || "Recipient address is suppressed.";
        } else {
          emailDeliveryStatus = "FAILED";
          emailDeliveryError = emailResult.error || "Email provider failed to accept message.";
        }
      }

      await enrollRef.set(
        {
          emailDeliveryStatus,
          emailDeliveryError,
          emailDeliveryId,
          emailResendMessageId,
          emailLastAttemptAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      return jsonResponse(200, {
        success: true,
        enrollmentId,
        enrollmentStatus: nextStatus,
        applicationStatus: nextApplicationStatus,
        invoiceId,
        invoiceStatus,
        agreementId: sentAgreementId,
        approvedFee,
        remainingBalance,
        billingType,
        billingInterval,
        emailSent: emailDeliveryStatus === "ACCEPTED",
        emailAccepted: emailDeliveryStatus === "ACCEPTED",
        emailDeliveryId,
        emailResendMessageId,
        emailError: emailDeliveryError,
        emailDeliveryStatus,
        emailDeliveryError,
      });
    }

    // =========================================================================
    // ACTION 2: REJECT PROGRAMME APPLICATION
    // =========================================================================
    if (action === "reject") {
      const reason = String(
        body.rejectionReason || body.reason || "Application not approved at this time."
      ).trim();
      const adminNotes = String(body.adminNotes || current.adminNotes || "").trim();

      await enrollRef.set(
        {
          enrollmentStatus: "REJECTED",
          applicationStatus: "rejected",
          rejectionReason: reason,
          adminNotes,
          reviewedBy: callerUid,
          reviewedByName: callerName,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // Void any unpaid invoice linked to this rejected application
      const invRef = adminDb.collection("invoices").doc(`inv_prog_${enrollmentId}`);
      const invSnap = await invRef.get();
      if (invSnap.exists && String(invSnap.data()?.status || "").toUpperCase() !== "PAID") {
        await invRef.set(
          { status: "VOID", updatedAt: FieldValue.serverTimestamp() },
          { merge: true }
        );
      }

      await adminDb.collection("adminAuditLogs").add({
        action: "PROGRAMME_ENROLLMENT_REJECTED",
        actorUid: callerUid,
        actorEmail: callerEmail,
        actorName: callerName,
        targetType: "PROGRAMME_ENROLLMENT",
        targetId: enrollmentId,
        metadata: {
          studentUid: current.studentUid || null,
          studentName: current.studentName || null,
          programId: current.programId || null,
          programTitle: current.programTitle || null,
          rejectionReason: reason,
          previousStatus: current.enrollmentStatus || null,
        },
        createdAt: new Date().toISOString(),
      }).catch(() => undefined);

      const recipientUid = String(current.studentUid || "").trim();
      if (recipientUid) {
        await adminDb
          .collection("notifications")
          .doc(`prog_rej_${enrollmentId}`)
          .set(
            {
              userId: recipientUid,
              recipientId: recipientUid,
              targetUid: recipientUid,
              recipientType: "specific_user",
              title: `Programme Application Update: ${current.programTitle || "Programme"}`,
              message: reason,
              type: "registration",
              subType: "PROGRAMME_APPLICATION_REJECTED",
              enrollmentId,
              link: "/portal/student/courses?tab=applications",
              actionUrl: "/portal/student/courses?tab=applications",
              read: false,
              readBy: [],
              timestamp: FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
      }

      // Send polite branded rejection email if student has a deliverable email
      const rejectionEmail = String(current.studentEmail || "").trim();
      const rejectionEmailCheck = validateRecipientEmail(rejectionEmail);
      let rejectionEmailAccepted = false;
      if (rejectionEmailCheck.valid && rejectionEmailCheck.normalized) {
        const rejParams = {
          title: `Programme Application Update — ${current.programTitle || "Programme"}`,
          previewText: `Update on your ${current.programTitle || "Jaystarbliss"} application.`,
          greeting: `Dear ${current.studentName || "Applicant"},`,
          messageLines: [
            `Thank you for applying for ${current.programTitle || "a Jaystarbliss Studios programme"}.`,
            `After review by our Admissions Office, your application could not be approved at this time: ${reason}`,
            "You may review feedback or explore other cohorts and programmes inside your Student Portal.",
          ],
          highlightBox: {
            title: "Application Details",
            items: [
              { label: "Programme", value: String(current.programTitle || "Programme") },
              { label: "Status", value: "Not Approved" },
              ...(adminNotes ? [{ label: "Admissions Note", value: adminNotes }] : []),
            ],
          },
          cta: {
            text: "View Applications in Portal",
            url: `${RESEND_CONFIG.publicAppUrl}/portal/student/courses?tab=applications`,
          },
        };
        const rejRes = await sendResendEmail({
          to: rejectionEmailCheck.normalized,
          subject: `Application Update: ${current.programTitle || "Programme"} — Jaystarbliss Studios`,
          html: buildBrandedEmailHtml(rejParams),
          text: buildPlainTextEmail(rejParams),
          category: "enrollment_status",
          recipientUid: recipientUid || undefined,
          recipientRole: "student",
          notificationId: `prog_rej_${enrollmentId}`,
          idempotencyKey: `prog_rejection_${enrollmentId}`,
          templateKey: "programme_application_rejected",
          retryTemplateData: {
            template: "branded_notice",
            ...rejParams,
          },
        }).catch(() => null);
        rejectionEmailAccepted = Boolean(rejRes?.accepted);
      }

      return jsonResponse(200, {
        success: true,
        enrollmentId,
        enrollmentStatus: "REJECTED",
        applicationStatus: "rejected",
        emailAccepted: rejectionEmailAccepted,
      });
    }

    // =========================================================================
    // ACTION 3: RETRY ADMISSION EMAIL DELIVERY
    // =========================================================================
    if (action === "retry_email") {
      const recipientEmail = String(body.overrideEmail || current.studentEmail || "").trim();
      const emailCheck = validateRecipientEmail(recipientEmail);
      if (!emailCheck.valid || !emailCheck.normalized) {
        return jsonResponse(400, {
          error: emailCheck.reason || "Student does not have a valid email address on file for email delivery.",
        });
      }

      const approvedFee = Number(current.approvedFee || 0);
      const remainingBalance = Number(current.remainingBalance ?? approvedFee);

      const emailResult = await sendProgrammeAdmissionEmail({
        to: emailCheck.normalized,
        studentName: String(current.studentName || "Student"),
        studentUid: String(current.studentUid || "").trim() || undefined,
        programTitle: String(current.programTitle || "Programme"),
        enrollmentId,
        approvedFee,
        remainingBalance,
        billingCycle: String(current.billingCycle || "Per Term / Cohort"),
        allowDepositAccess: Boolean(current.allowDepositAccess),
        depositAmount: Number(current.depositAmount || 0),
        currency: String(current.currency || "NGN"),
        adminNotes: String(current.adminNotes || ""),
        idempotencyKey: `prog_adm_retry_${enrollmentId}_${Date.now()}`,
      });

      const emailDeliveryStatus = emailResult.accepted
        ? "ACCEPTED"
        : emailResult.status === "SUPPRESSED"
        ? "SUPPRESSED"
        : "FAILED";
      const emailDeliveryError = emailResult.accepted
        ? null
        : emailResult.error || "Email delivery retry failed.";

      await enrollRef.set(
        {
          emailDeliveryStatus,
          emailDeliveryError,
          emailDeliveryId: emailResult.deliveryId || null,
          emailResendMessageId: emailResult.resendMessageId || null,
          emailLastAttemptAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      return jsonResponse(200, {
        success: emailResult.accepted,
        emailSent: emailResult.accepted,
        emailAccepted: emailResult.accepted,
        emailDeliveryId: emailResult.deliveryId || null,
        emailResendMessageId: emailResult.resendMessageId || null,
        emailError: emailDeliveryError,
        emailDeliveryStatus,
        emailDeliveryError,
      });
    }

    return jsonResponse(400, { error: `Unsupported action: ${action}` });
  } catch (err: any) {
    console.error("programme-enrollment-admin error:", err);
    return jsonResponse(500, {
      error: err?.message || "Internal server error processing programme enrolment.",
    });
  }
};
