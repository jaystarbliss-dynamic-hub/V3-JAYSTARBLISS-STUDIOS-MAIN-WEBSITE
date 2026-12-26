import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin.ts";
import {
  type EmailAttachmentInput,
  type EmailDeliveryDbLike,
  sendAcademicReportEmail,
  validateEmailAttachments,
  validateRecipientEmail,
} from "../../api/_lib/email.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(body),
});

const getBearer = (event: any) => {
  const value = event.headers?.authorization || event.headers?.Authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
};

const clean = (val: unknown, max = 200) => String(val ?? "").trim().slice(0, max);

const PLATFORM_ADMIN_ROLES = new Set([
  "admin",
  "super_admin",
  "superadmin",
  "education_admin",
  "academic_admin",
  "academic_support_admin",
  "operations_admin",
  "director",
]);

const KNOWN_PLATFORM_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

function normalizeRole(raw: unknown): string {
  const r = String(raw || "").trim().toLowerCase();
  if (["school", "school_admin", "schooladmin", "institution"].includes(r)) return "school";
  if (["staff", "tutor", "instructor", "faculty", "teacher"].includes(r)) return "staff";
  if (["student", "individual_student", "learner"].includes(r)) return "student";
  if (["parent", "guardian"].includes(r)) return "parent";
  return r || "user";
}

interface ResolvedTarget {
  email: string;
  name: string;
  uid: string | null;
  role: "parent" | "student" | "school";
  reportType: "performance_report" | "school_report";
  portalPath: string;
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader((event.headers || {}) as Record<string, string | undefined>);

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, { error: "Server authentication or database service is unavailable." });
  }

  try {
    const token = getBearer(event);
    if (!token) {
      return json(401, { error: "Authentication required." });
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const callerUid = decoded.uid;
    const callerEmail = String(decoded.email || "").trim().toLowerCase();

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid JSON payload." });
    }

    const reportId = clean(body.reportId || "", 160);
    const recipientMode = clean(body.recipientMode || "auto", 30).toLowerCase();
    if (!reportId) {
      return json(400, { error: "reportId is required." });
    }

    const [callerUserSnap, callerAdminSnap, reportSnap] = await Promise.all([
      adminDb.collection("users").doc(callerUid).get().catch(() => null),
      adminDb.collection("admins").doc(callerUid).get().catch(() => null),
      adminDb.collection("academicPerformanceReports").doc(reportId).get(),
    ]);

    if (!reportSnap.exists) {
      return json(404, { error: "Academic performance report was not found." });
    }

    const report: Record<string, any> = { id: reportSnap.id, ...(reportSnap.data() || {}) };
    if (String(report.status || "").toUpperCase() !== "ISSUED") {
      return json(400, {
        error: "Only officially ISSUED academic performance reports may be emailed.",
      });
    }

    const callerData = callerUserSnap?.exists ? callerUserSnap.data() || {} : {};
    const callerRoleRaw = String(callerData.role || "").trim().toLowerCase();
    const callerRole = normalizeRole(callerRoleRaw);
    const callerBlocked = ["DISABLED", "SUSPENDED", "BANNED", "DELETED"].includes(
      String(callerData.accountStatus || callerData.status || "ACTIVE").toUpperCase()
    );
    if (callerBlocked) {
      return json(403, { error: "Your account is not permitted to perform this action." });
    }

    const isPlatformAdmin =
      KNOWN_PLATFORM_ADMIN_EMAILS.has(callerEmail) ||
      Boolean(callerAdminSnap?.exists) ||
      PLATFORM_ADMIN_ROLES.has(callerRoleRaw);
    const isStaffTutor = callerRole === "staff" && (
      !report.tutorId || report.tutorId === callerUid || isPlatformAdmin
    );
    const callerSchoolId = clean(callerData.schoolId || "", 160);
    const isAuthorizedSchoolAdmin =
      callerRole === "school" &&
      Boolean(report.schoolId) &&
      (callerSchoolId === report.schoolId || callerUid === report.schoolId);

    const parentIds: string[] = Array.isArray(report.parentIds)
      ? report.parentIds.map((id: any) => String(id))
      : report.parentId
      ? [String(report.parentId)]
      : [];
    const isAuthorizedParent = callerRole === "parent" && parentIds.includes(callerUid);
    const isAuthorizedStudent =
      callerRole === "student" &&
      (report.studentUid === callerUid || report.studentId === callerUid || report.learnerUid === callerUid);

    if (
      !isPlatformAdmin &&
      !isStaffTutor &&
      !isAuthorizedSchoolAdmin &&
      !isAuthorizedParent &&
      !isAuthorizedStudent
    ) {
      return json(403, {
        error: "You are not authorized to email this official academic performance report.",
      });
    }

    // Validate optional PDF attachment safely (<= 5MB, PDF only)
    let validatedPdfAttachment: EmailAttachmentInput | null = null;
    if (body.pdfAttachment && typeof body.pdfAttachment === "object") {
      const check = validateEmailAttachments([
        {
          filename: clean(body.pdfAttachment.filename || `${report.reportRef || report.id}.pdf`, 140),
          content: String(body.pdfAttachment.content || ""),
          contentType: "application/pdf",
        },
      ]);
      if (!check.valid) {
        return json(400, { error: check.error || "Invalid PDF attachment." });
      }
      const first = check.sanitized[0];
      validatedPdfAttachment = first
        ? {
            filename: first.filename,
            content: first.content,
            contentType: first.content_type,
          }
        : null;
    }

    // Resolve authoritative recipients from Firestore (never trust arbitrary browser emails)
    const targets: ResolvedTarget[] = [];
    const seenEmails = new Set<string>();
    const addTarget = (target: ResolvedTarget) => {
      const check = validateRecipientEmail(target.email);
      if (!check.valid || !check.normalized || seenEmails.has(check.normalized)) return;
      seenEmails.add(check.normalized);
      targets.push({ ...target, email: check.normalized });
    };

    if (isAuthorizedParent && !isPlatformAdmin && !isStaffTutor) {
      // Parent can send their own child's report to their own verified email
      addTarget({
        email: callerData.email || callerEmail,
        name: clean(callerData.fullName || callerData.name || "Parent / Guardian", 120),
        uid: callerUid,
        role: "parent",
        reportType: "performance_report",
        portalPath: "/portal/parent",
      });
    } else if (isAuthorizedStudent && !isPlatformAdmin && !isStaffTutor) {
      // Student can send their own report to their own verified email
      addTarget({
        email: callerData.email || callerEmail,
        name: clean(callerData.fullName || callerData.name || report.studentName || "Student", 120),
        uid: callerUid,
        role: "student",
        reportType: "performance_report",
        portalPath: "/portal/student",
      });
    } else if (isAuthorizedSchoolAdmin && !isPlatformAdmin && !isStaffTutor) {
      // School admin can email their own school's report to their own verified school contact
      addTarget({
        email: callerData.email || callerEmail,
        name: clean(callerData.fullName || callerData.name || report.schoolName || "School Administrator", 120),
        uid: callerUid,
        role: "school",
        reportType: "school_report",
        portalPath: "/portal/school",
      });
    } else {
      // Platform Admin or Assigned Tutor: resolve parent(s), student, and/or school admin
      const includeParent = recipientMode === "auto" || recipientMode === "parent" || recipientMode === "all";
      const includeStudent = recipientMode === "auto" || recipientMode === "student" || recipientMode === "all";
      const includeSchool = recipientMode === "school" || recipientMode === "all";

      if (includeParent && parentIds.length > 0) {
        for (const pId of parentIds.slice(0, 4)) {
          const pSnap = await adminDb.collection("users").doc(pId).get().catch(() => null);
          if (pSnap?.exists) {
            const pData = pSnap.data() || {};
            if (pData.email) {
              addTarget({
                email: pData.email,
                name: clean(pData.fullName || pData.name || "Parent / Guardian", 120),
                uid: pSnap.id,
                role: "parent",
                reportType: "performance_report",
                portalPath: "/portal/parent",
              });
            }
          }
        }
      }

      if (includeStudent) {
        const studentDocId = clean(report.studentUid || report.studentId || "", 160);
        let studentEmail = clean(report.studentEmail || "", 180);
        let studentName = clean(report.studentName || "Student", 120);
        if (!studentEmail && studentDocId) {
          const [uSnap, indSnap, stdSnap] = await Promise.all([
            adminDb.collection("users").doc(studentDocId).get().catch(() => null),
            adminDb.collection("individualStudents").doc(studentDocId).get().catch(() => null),
            adminDb.collection("students").doc(studentDocId).get().catch(() => null),
          ]);
          const docData = uSnap?.exists
            ? uSnap.data()
            : indSnap?.exists
            ? indSnap.data()
            : stdSnap?.exists
            ? stdSnap.data()
            : null;
          if (docData?.email) studentEmail = String(docData.email);
          if (docData?.fullName || docData?.name) {
            studentName = clean(docData.fullName || docData.name, 120);
          }
        }
        if (studentEmail) {
          addTarget({
            email: studentEmail,
            name: studentName,
            uid: studentDocId || null,
            role: "student",
            reportType: "performance_report",
            portalPath: "/portal/student",
          });
        }
      }

      if (includeSchool && report.schoolId) {
        const schoolSnap = await adminDb.collection("schools").doc(String(report.schoolId)).get().catch(() => null);
        if (schoolSnap?.exists) {
          const sData = schoolSnap.data() || {};
          const sEmail = sData.contactEmail || sData.email;
          if (sEmail) {
            addTarget({
              email: sEmail,
              name: clean(sData.contactName || sData.name || report.schoolName || "School Administrator", 120),
              uid: clean(sData.adminUid || schoolSnap.id, 160),
              role: "school",
              reportType: "school_report",
              portalPath: "/portal/school",
            });
          }
        }
      }
    }

    if (targets.length === 0) {
      return json(400, {
        error:
          "No valid verified email address was found for the authorized recipient(s) of this report.",
      });
    }

    const db = adminDb as unknown as EmailDeliveryDbLike;
    const deliveries: Array<{
      recipientEmail: string;
      recipientRole: string;
      accepted: boolean;
      status: string;
      deliveryId?: string;
      resendMessageId?: string | null;
      error?: string;
    }> = [];

    const nowKey = new Date().toISOString().slice(0, 16); // prevents rapid double-click duplicates within same minute while allowing deliberate re-sends later
    for (const target of targets) {
      const res = await sendAcademicReportEmail({
        to: target.email,
        recipientUid: target.uid,
        recipientName: target.name,
        recipientRole: target.role,
        reportType: target.reportType,
        reportId: report.id,
        reportRef: clean(report.reportRef || report.referenceCode || report.id, 80),
        studentName: clean(report.studentName || "Learner", 140),
        periodLabel: clean(
          report.reportingPeriodLabel || report.periodLabel || report.termLabel || "Current Period",
          120
        ),
        programName: clean(report.programName || report.courseName || "", 140) || undefined,
        className: clean(report.className || report.cohortName || "", 120) || undefined,
        overallPercentage:
          report.overallPercentage !== undefined && report.overallPercentage !== null
            ? Number(report.overallPercentage)
            : report.metrics?.overallPercentage !== undefined
            ? Number(report.metrics.overallPercentage)
            : null,
        overallGrade: clean(report.overallGrade || report.metrics?.overallGrade || "", 20) || null,
        classification:
          clean(report.performanceClassification || report.classification || "", 60) || null,
        attendanceRate:
          report.attendanceRate !== undefined && report.attendanceRate !== null
            ? Number(report.attendanceRate)
            : report.metrics?.attendanceRate !== undefined
            ? Number(report.metrics.attendanceRate)
            : null,
        tutorRemarks: clean(report.tutorRemarks || report.summaryRemarks || "", 500) || null,
        portalPath: target.portalPath,
        attachment: validatedPdfAttachment,
        idempotencyKey: `acad_rep_${report.id}_${target.role}_${nowKey}`,
        dbOverride: db,
      });

      deliveries.push({
        recipientEmail: target.email,
        recipientRole: target.role,
        accepted: res.accepted,
        status: res.status,
        deliveryId: res.deliveryId,
        resendMessageId: res.resendMessageId,
        error: res.error,
      });
    }

    const acceptedCount = deliveries.filter((d) => d.accepted).length;
    return json(acceptedCount > 0 ? 200 : 502, {
      success: acceptedCount > 0,
      acceptedCount,
      totalRecipients: deliveries.length,
      attachedPdf: Boolean(validatedPdfAttachment),
      deliveries,
      message:
        acceptedCount > 0
          ? `Official report email accepted by Resend for ${acceptedCount} recipient${acceptedCount === 1 ? "" : "s"}.`
          : deliveries[0]?.error || "Email delivery could not be accepted by Resend.",
    });
  } catch (err: any) {
    console.error("[send-academic-report-email] Error:", err);
    return json(500, { error: err?.message || "Internal server error sending academic report email." });
  }
};
