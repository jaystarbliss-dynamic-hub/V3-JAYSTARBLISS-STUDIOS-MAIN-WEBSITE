import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import { getUserRecord, isPrivilegedRole, normaliseRole } from "../../api/_lib/billing";
import {
  classifyProgrammeBillingSource,
  doesStudentDocBelongToParentStrict,
  resolveCatalogProgramFee,
} from "../../api/_lib/billing-responsibility";
import { resolveCanonicalProgrammeFee } from "../../api/_lib/parent-billing-resolver";
import {
  findDuplicateActivePaymentQuery,
  generatePaymentQueryRef,
  validateAdminQueryUpdate,
  validateParentPaymentQueryInput,
  type PaymentQueryActivityEntry,
} from "../../api/_lib/billing-queries-core";
import {
  createPortalNotification,
  resolveBillingAdminNotificationRecipients,
  sendActionableNotificationEmail,
} from "../../api/_lib/email";

const tokenFromEvent = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const plainIso = (v: any): string | null => {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  if (typeof v.toDate === "function") return v.toDate().toISOString();
  if (typeof v.seconds === "number") return new Date(v.seconds * 1000).toISOString();
  if (typeof v._seconds === "number") return new Date(v._seconds * 1000).toISOString();
  return null;
};

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);

  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });

  try {
    if (!hasAdminAuth || !hasAdminDb) {
      return json(503, { error: "Billing query service is temporarily unavailable." });
    }

    const token = tokenFromEvent(event);
    if (!token) return json(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(token);
    const actor = await getUserRecord(decoded.uid);
    const role = normaliseRole(actor?.role || (decoded as any).role);
    const isAdmin = isPrivilegedRole(role);
    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "").trim();

    // ------------------------------------------------------------------
    // 1. LIST QUERIES (Parent sees ONLY own queries; Admin sees all)
    // ------------------------------------------------------------------
    if (action === "list_queries") {
      const statusFilter = String(body.status || "ALL").trim().toUpperCase();
      const parentIdFilter = String(body.parentId || "").trim();

      let docs: any[] = [];
      if (isAdmin) {
        if (parentIdFilter) {
          const snap = await adminDb
            .collection("billingPaymentQueries")
            .where("parentUid", "==", parentIdFilter)
            .limit(100)
            .get();
          docs = snap.docs;
        } else {
          const snap = await adminDb
            .collection("billingPaymentQueries")
            .orderBy("createdAt", "desc")
            .limit(150)
            .get()
            .catch(async () => {
              const fallback = await adminDb.collection("billingPaymentQueries").limit(150).get();
              return fallback;
            });
          docs = snap.docs;
        }
      } else {
        const snap = await adminDb
          .collection("billingPaymentQueries")
          .where("parentUid", "==", decoded.uid)
          .limit(100)
          .get();
        docs = snap.docs;
      }

      let queries = docs.map((d) => {
        const q = d.data() || {};
        return {
          id: d.id,
          queryRef: q.queryRef || generatePaymentQueryRef(d.id),
          parentUid: q.parentUid || "",
          parentName: q.parentName || "",
          parentEmail: q.parentEmail || "",
          childId: q.childId || "",
          studentName: q.studentName || "",
          programId: q.programId || "",
          programmeEnrollmentId: q.programmeEnrollmentId || null,
          programName: q.programName || "",
          billingItemRef: q.billingItemRef || null,
          relatedPaymentReference: q.relatedPaymentReference || null,
          currentAgreedAmount: Number(q.currentAgreedAmount || 0),
          amountPaidAtQuery: Number(q.amountPaidAtQuery || 0),
          remainingBalanceAtQuery: Number(q.remainingBalanceAtQuery || 0),
          expectedAmount: q.expectedAmount ?? null,
          reason: q.reason || "OTHER",
          reasonLabel: q.reasonLabel || q.reason || "Billing concern",
          description: q.description || "",
          evidenceUrl: q.evidenceUrl || null,
          status: q.status || "OPEN",
          assignedAdminUid: q.assignedAdminUid || null,
          assignedAdminName: q.assignedAdminName || null,
          adminResponse: q.adminResponse || null,
          resolutionOutcome: q.resolutionOutcome || null,
          activityHistory: Array.isArray(q.activityHistory) ? q.activityHistory : [],
          createdAt: plainIso(q.createdAt),
          updatedAt: plainIso(q.updatedAt),
          resolvedAt: plainIso(q.resolvedAt),
        };
      });

      if (statusFilter && statusFilter !== "ALL") {
        queries = queries.filter((q) => String(q.status).toUpperCase() === statusFilter);
      }

      queries.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      return json(200, { queries });
    }

    // ------------------------------------------------------------------
    // 2. SUBMIT QUERY (Authenticated Parent — strict server verification)
    // ------------------------------------------------------------------
    if (action === "submit_query") {
      if (role !== "parent" && !isAdmin) {
        return json(403, { error: "Only verified parents or guardians can submit family payment queries." });
      }

      const childId = String(body.childId || "").trim();
      const programId = String(body.programId || "").trim();
      const programmeEnrollmentId = body.programmeEnrollmentId ? String(body.programmeEnrollmentId).trim() : null;
      const billingItemRef = body.billingItemRef ? String(body.billingItemRef).trim().slice(0, 140) : null;
      const relatedPaymentReference = body.relatedPaymentReference
        ? String(body.relatedPaymentReference).trim().slice(0, 120)
        : null;

      // Load student from authoritative collections and verify strict parent ownership
      const [indSnap, stdSnap, parentProfSnap] = await Promise.all([
        adminDb.collection("individualStudents").doc(childId).get().catch(() => null),
        adminDb.collection("students").doc(childId).get().catch(() => null),
        adminDb.collection("parents").doc(decoded.uid).get().catch(() => null),
      ]);
      const studentSnap = indSnap?.exists ? indSnap : stdSnap?.exists ? stdSnap : null;
      if (!studentSnap?.exists) {
        return json(404, { error: "Student record was not found." });
      }
      const studentData = { id: studentSnap.id, ...(studentSnap.data() || {}) };
      const parentProfile = parentProfSnap?.exists ? parentProfSnap.data() || {} : {};
      const parentEmail = String(actor?.email || decoded.email || parentProfile.email || "").trim().toLowerCase();
      const parentName = String(actor?.fullName || actor?.name || parentProfile.fullName || parentProfile.name || "Parent");

      const parentChildIds = new Set<string>([
        ...(Array.isArray(parentProfile.children) ? parentProfile.children : []),
        ...(Array.isArray(actor?.children) ? actor.children : []),
      ].map((c: any) => String(typeof c === "string" ? c : c?.id || c?.studentId || "").trim()).filter(Boolean));

      const ownsChild =
        isAdmin ||
        doesStudentDocBelongToParentStrict(studentData, {
          parentUid: decoded.uid,
          parentEmail,
          explicitChildIds: parentChildIds,
        });

      if (!ownsChild) {
        return json(403, { error: "You are not authorised to submit a payment query for this student." });
      }

      // Resolve authoritative enrolment, billing source, and current agreed amount from Firestore
      let enrolmentRecord: Record<string, any> | null = null;
      if (programmeEnrollmentId) {
        const enrSnap = await adminDb.collection("programme_enrollments").doc(programmeEnrollmentId).get().catch(() => null);
        if (enrSnap?.exists) {
          enrolmentRecord = { id: enrSnap.id, ...(enrSnap.data() || {}) };
        }
      }
      if (!enrolmentRecord && Array.isArray((studentData as any).enrolledPrograms)) {
        enrolmentRecord =
          (studentData as any).enrolledPrograms.find(
            (ep: any) =>
              ep &&
              typeof ep === "object" &&
              ((programId && String(ep.programId || ep.id || "") === programId) ||
                (body.programName &&
                  String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() ===
                    String(body.programName).trim().toLowerCase()))
          ) || null;
      }

      const billingSource = classifyProgrammeBillingSource(enrolmentRecord, studentData);
      const validation = validateParentPaymentQueryInput({
        childId,
        programId,
        programmeEnrollmentId,
        programName: body.programName,
        billingSource,
        reason: body.reason,
        description: body.description,
        expectedAmount: body.expectedAmount,
        evidenceUrl: body.evidenceUrl,
        relatedPaymentReference,
      });

      if (!validation.valid) {
        return json(400, { error: validation.error || "Invalid payment query submission." });
      }

      // Duplicate open-query guard
      const existingSnap = await adminDb
        .collection("billingPaymentQueries")
        .where("parentUid", "==", decoded.uid)
        .limit(40)
        .get()
        .catch(() => ({ docs: [] as any[] }));
      const duplicate = findDuplicateActivePaymentQuery(
        existingSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
        {
          parentUid: decoded.uid,
          childId,
          programmeEnrollmentId,
          programId,
          reason: validation.normalizedReason!,
        }
      );
      if (duplicate) {
        return json(409, {
          error: `An open payment query (${duplicate.queryRef || generatePaymentQueryRef(duplicate.id)}) already exists for this programme and concern. Our billing team is reviewing it.`,
          existingQueryId: duplicate.id,
          existingQueryRef: duplicate.queryRef || generatePaymentQueryRef(duplicate.id),
        });
      }

      // Server-side authoritative fee lookup (never trust client-submitted amount!)
      let catalogFee = 0;
      const effectiveProgId = String(enrolmentRecord?.programId || programId || (studentData as any).currentProgramId || (studentData as any).programId || "");
      if (effectiveProgId && effectiveProgId !== "core_program") {
        const pSnap = await adminDb.collection("programs").doc(effectiveProgId).get().catch(() => null);
        if (pSnap?.exists) {
          catalogFee = resolveCatalogProgramFee(pSnap.data(), enrolmentRecord?.teachingMode || (studentData as any).teachingMode);
        }
      }
      const feeResolved = resolveCanonicalProgrammeFee({
        record: enrolmentRecord || studentData,
        catalogFee,
        billingSource,
      });
      const authoritativeAgreedAmount = feeResolved.agreedFee;
      const authoritativeAmountPaid = Math.max(0, Number(enrolmentRecord?.amountPaid ?? (studentData as any).amountPaid ?? 0));
      const authoritativeRemaining = Math.max(0, authoritativeAgreedAmount - authoritativeAmountPaid);
      const studentName = String((studentData as any).fullName || (studentData as any).studentName || (studentData as any).name || "Student");
      const programName = String(
        enrolmentRecord?.programTitle ||
          enrolmentRecord?.programName ||
          enrolmentRecord?.title ||
          body.programName ||
          (studentData as any).programTitle ||
          (studentData as any).track ||
          "Enrolled Programme"
      );

      const nowIso = new Date().toISOString();
      const docRef = adminDb.collection("billingPaymentQueries").doc();
      const queryRef = generatePaymentQueryRef(docRef.id);

      const initialActivity: PaymentQueryActivityEntry = {
        timestamp: nowIso,
        actorRole: "PARENT",
        actorUid: decoded.uid,
        actorName: parentName,
        action: "QUERY_SUBMITTED",
        status: "OPEN",
        note: validation.description!,
      };

      const record = {
        queryRef,
        parentUid: decoded.uid,
        parentName,
        parentEmail,
        childId,
        studentName,
        programId: effectiveProgId || "core_program",
        programmeEnrollmentId: programmeEnrollmentId || null,
        programName,
        billingItemRef,
        relatedPaymentReference,
        currentAgreedAmount: authoritativeAgreedAmount,
        amountPaidAtQuery: authoritativeAmountPaid,
        remainingBalanceAtQuery: authoritativeRemaining,
        expectedAmount: validation.expectedAmount ?? null,
        reason: validation.normalizedReason!,
        reasonLabel: validation.reasonLabel!,
        description: validation.description!,
        evidenceUrl: validation.evidenceUrl || null,
        status: "OPEN",
        assignedAdminUid: null,
        assignedAdminName: null,
        adminResponse: null,
        resolutionOutcome: null,
        activityHistory: [initialActivity],
        createdAt: nowIso,
        updatedAt: nowIso,
        resolvedAt: null,
      };

      await docRef.set(record);

      // Audit log entry (never modifies invoices/payments!)
      await adminDb.collection("adminAuditLogs").add({
        action: "PAYMENT_QUERY_SUBMITTED",
        targetAccountId: decoded.uid,
        targetId: docRef.id,
        parentId: decoded.uid,
        childId,
        actorUid: decoded.uid,
        actorName: parentName,
        summary: `Parent submitted payment query ${queryRef} for ${studentName} (${programName}): ${validation.reasonLabel}`,
        details: {
          queryId: docRef.id,
          queryRef,
          parentId: decoded.uid,
          childId,
          programId: effectiveProgId,
          programmeEnrollmentId,
          currentAgreedAmount: authoritativeAgreedAmount,
          expectedAmount: validation.expectedAmount ?? null,
          reason: validation.normalizedReason,
        },
        createdAt: nowIso,
      });

      // Notify billing administrators (portal notification + Resend email)
      const adminRecipients = await resolveBillingAdminNotificationRecipients();
      let portalNotificationCreated = false;
      let emailAccepted = false;

      try {
        const portalRes = await createPortalNotification({
          recipientId: "ADMIN_BILLING",
          type: "PAYMENT_QUERY_SUBMITTED",
          title: `Payment Query ${queryRef}: ${studentName}`,
          message: `${parentName} queried ₦${authoritativeAgreedAmount.toLocaleString("en-NG")} for ${programName} (${validation.reasonLabel}).`,
          actionUrl: `/admin/billing?view=payments&subtab=queries&queryId=${docRef.id}`,
          actionText: "Review Payment Query",
          sendEmail: false,
          data: {
            queryId: docRef.id,
            queryRef,
            parentUid: decoded.uid,
            childId,
          },
        });
        portalNotificationCreated = Boolean(portalRes?.portalCreated || portalRes?.notificationId);
      } catch (err) {
        console.warn("Payment query portal notification notice:", err);
      }

      if (adminRecipients.emails.length > 0) {
        try {
          const mailRes = await sendActionableNotificationEmail({
            to: adminRecipients.emails,
            category: "payment_query",
            title: `Payment Query ${queryRef} — ${studentName} (${programName})`,
            message: `${parentName} (${parentEmail}) has submitted a billing query regarding ${studentName}'s tuition for ${programName}. Reason: ${validation.reasonLabel}. Explanation: ${validation.description}`,
            actionPath: `/admin/billing?view=payments&subtab=queries&queryId=${docRef.id}`,
            actionText: "Review in Billing Queries",
            priority: "high",
            details: [
              { label: "Query Reference", value: queryRef },
              { label: "Parent", value: `${parentName} (${parentEmail})` },
              { label: "Student", value: studentName },
              { label: "Programme", value: programName },
              { label: "Current Agreed Amount", value: `₦${authoritativeAgreedAmount.toLocaleString("en-NG")}` },
              ...(validation.expectedAmount !== null && validation.expectedAmount !== undefined
                ? [{ label: "Parent Expected Amount", value: `₦${validation.expectedAmount.toLocaleString("en-NG")}` }]
                : []),
              { label: "Reason", value: validation.reasonLabel! },
            ],
            replyTo: parentEmail || undefined,
            idempotencyKeyPrefix: `pq_submit_${docRef.id}`,
          });
          emailAccepted = Boolean(mailRes?.success);
        } catch (err) {
          console.warn("Payment query admin email notice:", err);
        }
      }

      return json(200, {
        ok: true,
        query: { id: docRef.id, ...record },
        delivery: {
          portalNotificationCreated,
          emailAccepted,
          mode: adminRecipients.mode,
        },
      });
    }

    // ------------------------------------------------------------------
    // 3. UPDATE QUERY (Admin only — never auto-mutates invoices/payments)
    // ------------------------------------------------------------------
    if (action === "update_query") {
      if (!isAdmin) {
        return json(403, { error: "Only authorised administrators can update or resolve payment queries." });
      }

      const queryId = String(body.queryId || "").trim();
      if (!queryId) return json(400, { error: "queryId is required." });

      const queryRefDoc = adminDb.collection("billingPaymentQueries").doc(queryId);
      const snap = await queryRefDoc.get();
      if (!snap.exists) return json(404, { error: "Payment query not found." });

      const existing = snap.data() || {};
      const validation = validateAdminQueryUpdate({
        nextStatus: body.status || existing.status,
        adminResponse: body.adminResponse,
        resolutionOutcome: body.resolutionOutcome,
      });
      if (!validation.valid) {
        return json(400, { error: validation.error || "Invalid query update." });
      }

      const nowIso = new Date().toISOString();
      const actorName = String(actor?.fullName || actor?.name || actor?.email || decoded.email || "Administrator");
      const nextStatus = validation.normalizedStatus!;
      const isClosing = nextStatus === "RESOLVED" || nextStatus === "REJECTED";

      const activityEntry: PaymentQueryActivityEntry = {
        timestamp: nowIso,
        actorRole: "ADMIN",
        actorUid: decoded.uid,
        actorName,
        action: `STATUS_${nextStatus}`,
        status: nextStatus,
        note: validation.adminResponse || validation.resolutionOutcome || `Status changed to ${nextStatus}`,
      };

      const existingHistory = Array.isArray(existing.activityHistory) ? existing.activityHistory : [];
      const updatePayload: Record<string, any> = {
        status: nextStatus,
        assignedAdminUid: body.takeOwnership === true || !existing.assignedAdminUid ? decoded.uid : existing.assignedAdminUid,
        assignedAdminName: body.takeOwnership === true || !existing.assignedAdminName ? actorName : existing.assignedAdminName,
        adminResponse: validation.adminResponse ?? existing.adminResponse ?? null,
        resolutionOutcome: validation.resolutionOutcome ?? existing.resolutionOutcome ?? null,
        activityHistory: [...existingHistory, activityEntry],
        updatedAt: nowIso,
        ...(isClosing ? { resolvedAt: nowIso } : {}),
      };

      await queryRefDoc.set(updatePayload, { merge: true });

      // Audit log
      await adminDb.collection("adminAuditLogs").add({
        action: "PAYMENT_QUERY_UPDATED",
        targetAccountId: existing.parentUid || queryId,
        targetId: queryId,
        parentId: existing.parentUid || null,
        childId: existing.childId || null,
        actorUid: decoded.uid,
        actorName,
        summary: `Updated payment query ${existing.queryRef || queryId} to ${nextStatus}`,
        details: {
          queryId,
          queryRef: existing.queryRef,
          previousStatus: existing.status,
          nextStatus,
          adminResponse: validation.adminResponse,
          resolutionOutcome: validation.resolutionOutcome,
        },
        createdAt: nowIso,
      });

      // Notify parent on material status or response updates
      const materialStatusChange =
        nextStatus !== existing.status || Boolean(validation.adminResponse && validation.adminResponse !== existing.adminResponse);
      let portalNotificationCreated = false;
      let emailAccepted = false;

      if (materialStatusChange && existing.parentUid) {
        const statusHuman =
          nextStatus === "IN_REVIEW"
            ? "In Review"
            : nextStatus === "AWAITING_PARENT"
              ? "Information Requested"
              : nextStatus === "RESOLVED"
                ? "Resolved"
                : nextStatus === "REJECTED"
                  ? "Closed / Declined"
                  : "Updated";

        try {
          const pNotif = await createPortalNotification({
            recipientId: existing.parentUid,
            type: "PAYMENT_QUERY_UPDATED",
            title: `Billing Query ${existing.queryRef || ""} — ${statusHuman}`,
            message:
              validation.adminResponse ||
              `Your payment query for ${existing.studentName} (${existing.programName}) is now ${statusHuman}.`,
            actionUrl: "/portal/parent/billing",
            actionText: "View Billing Center",
            sendEmail: false,
            data: {
              queryId,
              queryRef: existing.queryRef,
              status: nextStatus,
            },
          });
          portalNotificationCreated = Boolean(pNotif?.portalCreated || pNotif?.notificationId);
        } catch (err) {
          console.warn("Parent payment query portal notification notice:", err);
        }

        if (existing.parentEmail && ["AWAITING_PARENT", "RESOLVED", "REJECTED", "IN_REVIEW"].includes(nextStatus)) {
          try {
            const mailRes = await sendActionableNotificationEmail({
              to: [existing.parentEmail],
              category: "payment_query_update",
              title: `Update on Your Billing Query ${existing.queryRef || ""}`,
              message:
                validation.adminResponse ||
                `Our billing team has updated your query for ${existing.studentName} (${existing.programName}) to ${statusHuman}.`,
              actionPath: "/portal/parent/billing",
              actionText: "Open Billing Center",
              priority: nextStatus === "AWAITING_PARENT" ? "high" : "normal",
              details: [
                { label: "Query Reference", value: existing.queryRef || queryId },
                { label: "Student", value: existing.studentName || "Student" },
                { label: "Programme", value: existing.programName || "Programme" },
                { label: "Status", value: statusHuman },
                ...(validation.resolutionOutcome ? [{ label: "Outcome", value: validation.resolutionOutcome }] : []),
              ],
              idempotencyKeyPrefix: `pq_update_${queryId}_${nextStatus}_${nowIso.slice(0, 13)}`,
            });
            emailAccepted = Boolean(mailRes?.success);
          } catch (err) {
            console.warn("Parent payment query email notice:", err);
          }
        }
      }

      return json(200, {
        ok: true,
        query: { id: queryId, ...existing, ...updatePayload },
        delivery: {
          portalNotificationCreated,
          emailAccepted,
        },
      });
    }

    return json(400, { error: "Unsupported payment query action." });
  } catch (err: any) {
    console.error("billing-queries error:", err);
    return json(500, { error: err?.message || "Unable to process billing payment query." });
  }
};
