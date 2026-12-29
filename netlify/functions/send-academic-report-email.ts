import type { Handler } from "@netlify/functions";
import { createHash } from "node:crypto";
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
import {
  resolveAcademicReportRecipients,
  resolveDeliverableEmail,
} from "../../api/_lib/email-recipient-resolver.ts";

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

type ReportSourceCollection = "academicPerformanceReports" | "tutorProgressReports";

function normalizeRole(raw: unknown): string {
  const r = String(raw || "").trim().toLowerCase();
  if (["school", "school_admin", "schooladmin", "institution"].includes(r)) return "school";
  if (["staff", "tutor", "instructor", "faculty", "teacher"].includes(r)) return "staff";
  if (["student", "individual_student", "learner"].includes(r)) return "student";
  if (["parent", "guardian"].includes(r)) return "parent";
  return r || "user";
}

function shortEmailHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 12);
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
    const recipientScope = clean(body.recipientScope || "", 40).toUpperCase();
    const automatic = body.automatic === true;
    const sourceCollectionRaw = clean(body.sourceCollection || "academicPerformanceReports", 60);
    const sourceCollection: ReportSourceCollection =
      sourceCollectionRaw === "tutorProgressReports"
        ? "tutorProgressReports"
        : "academicPerformanceReports";

    if (!reportId) {
      return json(400, { error: "reportId is required." });
    }

    const [callerUserSnap, callerAdminSnap, reportSnap] = await Promise.all([
      adminDb.collection("users").doc(callerUid).get().catch(() => null),
      adminDb.collection("admins").doc(callerUid).get().catch(() => null),
      adminDb.collection(sourceCollection).doc(reportId).get(),
    ]);

    if (!reportSnap.exists) {
      return json(404, { error: "Official academic report was not found." });
    }

    const report: Record<string, any> = { id: reportSnap.id, ...(reportSnap.data() || {}) };
    const reportStatus = String(report.status || "").toUpperCase();

    // STRICT PUBLICATION GUARD: never email DRAFT, REVIEWED, or unpublished reports
    if (sourceCollection === "academicPerformanceReports" && reportStatus !== "ISSUED") {
      return json(400, {
        error: "Only officially ISSUED academic performance reports may be emailed.",
      });
    }
    if (sourceCollection === "tutorProgressReports" && reportStatus !== "SENT") {
      return json(400, {
        error: "Only officially published (SENT) progress reports may be emailed.",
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

    const assignedTutorUid = clean(report.tutorId || report.tutorUid || "", 160);
    const isStaffTutor =
      callerRole === "staff" &&
      (!assignedTutorUid || assignedTutorUid === callerUid || isPlatformAdmin);

    const callerSchoolId = clean(callerData.schoolId || "", 160);
    const isAuthorizedSchoolAdmin =
      callerRole === "school" &&
      Boolean(report.schoolId) &&
      (callerSchoolId === report.schoolId || callerUid === report.schoolId);

    const parentIdsSet = new Set<string>();
    if (Array.isArray(report.parentIds)) {
      report.parentIds.forEach((id: any) => {
        const s = clean(id, 160);
        if (s) parentIdsSet.add(s);
      });
    }
    if (report.parentId) parentIdsSet.add(clean(report.parentId, 160));
    if (report.parentUid) parentIdsSet.add(clean(report.parentUid, 160));
    if (Array.isArray(report.deliveredRecipients)) {
      for (const rec of report.deliveredRecipients) {
        if (rec?.role === "PARENT" && rec?.uid) {
          parentIdsSet.add(clean(rec.uid, 160));
        }
      }
    }
    const parentIds = Array.from(parentIdsSet);

    const isAuthorizedParent = callerRole === "parent" && parentIds.includes(callerUid);
    const isAuthorizedStudent =
      callerRole === "student" &&
      (report.studentUid === callerUid ||
        report.studentId === callerUid ||
        report.learnerUid === callerUid);

    if (
      !isPlatformAdmin &&
      !isStaffTutor &&
      !isAuthorizedSchoolAdmin &&
      !isAuthorizedParent &&
      !isAuthorizedStudent
    ) {
      return json(403, {
        error: "You are not authorized to email this official academic report.",
      });
    }

    // Validate optional opt-in PDF attachment safely (<= 5MB, PDF only)
    // Link-first delivery is the default; attachments are only sent when explicitly provided.
    let validatedPdfAttachment: EmailAttachmentInput | null = null;
    if (body.pdfAttachment && typeof body.pdfAttachment === "object") {
      const check = validateEmailAttachments([
        {
          filename: clean(
            body.pdfAttachment.filename || `${report.reportRef || report.referenceNumber || report.id}.pdf`,
            140
          ),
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
    const skippedReasons: string[] = [];

    const addTarget = (target: ResolvedTarget) => {
      const check = validateRecipientEmail(target.email);
      if (!check.valid || !check.normalized || seenEmails.has(check.normalized)) {
        if (!check.valid && check.reason) skippedReasons.push(check.reason);
        return;
      }
      seenEmails.add(check.normalized);
      targets.push({ ...target, email: check.normalized });
    };

    if (isAuthorizedParent && !isPlatformAdmin && !isStaffTutor) {
      const resolved = resolveDeliverableEmail(callerData) || resolveDeliverableEmail(callerEmail);
      const emailToUse = resolved.deliverable ? resolved.email : callerEmail;
      if (emailToUse) {
        addTarget({
          email: emailToUse,
          name: clean(callerData.fullName || callerData.name || "Parent / Guardian", 120),
          uid: callerUid,
          role: "parent",
          reportType: "performance_report",
          portalPath: "/portal/parent",
        });
      }
    } else if (isAuthorizedStudent && !isPlatformAdmin && !isStaffTutor) {
      const resolved = resolveDeliverableEmail({
        verifiedProfileEmail: callerData.verifiedProfileEmail,
        verifiedContactEmail: callerData.verifiedContactEmail,
        contactEmail: callerData.contactEmail,
        googleEmail: callerData.googleEmail,
        email: callerData.email || callerEmail,
      });
      if (resolved.deliverable && resolved.email) {
        addTarget({
          email: resolved.email,
          name: clean(callerData.fullName || callerData.name || report.studentName || "Student", 120),
          uid: callerUid,
          role: "student",
          reportType: "performance_report",
          portalPath: "/portal/student/assessments",
        });
      } else if (resolved.reason) {
        skippedReasons.push(resolved.reason);
      }
    } else if (isAuthorizedSchoolAdmin && !isPlatformAdmin && !isStaffTutor) {
      const resolved = resolveDeliverableEmail([callerData.contactEmail, callerData.email, callerEmail]);
      if (resolved.deliverable && resolved.email) {
        addTarget({
          email: resolved.email,
          name: clean(
            callerData.fullName || callerData.name || report.schoolName || "School Administrator",
            120
          ),
          uid: callerUid,
          role: "school",
          reportType: "school_report",
          portalPath: "/portal/school",
        });
      }
    } else {
      // Platform Admin or Assigned Tutor: resolve authoritative parent(s), student, and/or school admin
      const studentDocId = clean(report.studentUid || report.studentId || report.learnerUid || "", 160);
      const [uSnap, indSnap, stdSnap] = studentDocId
        ? await Promise.all([
            adminDb.collection("users").doc(studentDocId).get().catch(() => null),
            adminDb.collection("individualStudents").doc(studentDocId).get().catch(() => null),
            adminDb.collection("students").doc(studentDocId).get().catch(() => null),
          ])
        : [null, null, null];

      const studentRecord = indSnap?.exists
        ? indSnap.data() || {}
        : stdSnap?.exists
        ? stdSnap.data() || {}
        : uSnap?.exists
        ? uSnap.data() || {}
        : {};
      const studentUserData = uSnap?.exists ? uSnap.data() || {} : {};

      // Supplement parentIds from student record if missing on report
      for (const candidateParentUid of [
        studentRecord.parentId,
        studentRecord.parentUid,
        studentUserData.parentId,
        studentUserData.parentUid,
      ]) {
        const pid = clean(candidateParentUid, 160);
        if (pid) parentIdsSet.add(pid);
      }
      const allParentIds = Array.from(parentIdsSet);

      const parentCandidates: Array<{
        uid?: string | null;
        name?: string | null;
        verifiedProfileEmail?: unknown;
        contactEmail?: unknown;
        email?: unknown;
      }> = [];

      for (const pId of allParentIds.slice(0, 4)) {
        const pSnap = await adminDb.collection("users").doc(pId).get().catch(() => null);
        if (pSnap?.exists) {
          const pData = pSnap.data() || {};
          parentCandidates.push({
            uid: pSnap.id,
            name: clean(pData.fullName || pData.name || "Parent / Guardian", 120),
            verifiedProfileEmail: pData.verifiedProfileEmail,
            contactEmail: pData.contactEmail,
            email: pData.email,
          });
        }
      }
      if (parentCandidates.length === 0 && (report.parentEmail || studentRecord.parentEmail)) {
        parentCandidates.push({
          uid: allParentIds[0] || null,
          name: clean(report.parentName || studentRecord.parentName || "Parent / Guardian", 120),
          email: report.parentEmail || studentRecord.parentEmail,
        });
      }

      const schoolId = clean(report.schoolId || studentRecord.schoolId || "", 160);
      let schoolAdminCandidate: {
        uid?: string | null;
        name?: string | null;
        contactEmail?: unknown;
        email?: unknown;
      } | null = null;
      if (schoolId) {
        const schoolSnap = await adminDb.collection("schools").doc(schoolId).get().catch(() => null);
        if (schoolSnap?.exists) {
          const sData = schoolSnap.data() || {};
          schoolAdminCandidate = {
            uid: clean(sData.adminUid || schoolSnap.id, 160),
            name: clean(sData.contactName || sData.name || report.schoolName || "School Administrator", 120),
            contactEmail: sData.contactEmail,
            email: sData.email,
          };
        }
      }

      const studentCandidate = {
        uid: studentDocId || null,
        name: clean(
          report.studentName ||
            studentRecord.fullName ||
            studentRecord.studentName ||
            studentUserData.fullName ||
            "Learner",
          120
        ),
        verifiedProfileEmail:
          studentUserData.verifiedProfileEmail || studentRecord.verifiedProfileEmail,
        verifiedContactEmail:
          studentUserData.verifiedContactEmail || studentRecord.verifiedContactEmail,
        contactEmail: studentUserData.contactEmail || studentRecord.contactEmail,
        googleEmail: studentUserData.googleEmail || studentRecord.googleEmail,
        email: report.studentEmail || studentUserData.email || studentRecord.email,
      };

      const effectiveScope = recipientScope || String(report.recipientScope || "").toUpperCase();
      const isInstitutionalOnly =
        recipientMode === "school" ||
        effectiveScope === "SCHOOL_ADMIN" ||
        (Boolean(schoolId) && report.reportType === "SCHOOL_INSTITUTIONAL");
      const includeSchoolAdmin =
        recipientMode === "school" ||
        recipientMode === "all" ||
        effectiveScope === "BOTH" ||
        (recipientMode === "auto" &&
          Boolean(schoolId) &&
          (String(report.reportType || "").startsWith("SCHOOL_") ||
            sourceCollection === "academicPerformanceReports"));

      if (recipientMode === "student") {
        // Explicit student-only dispatch — strictly requires a real verified student email (never synthetic)
        const resolved = resolveAcademicReportRecipients({
          isInstitutionalSchoolReport: false,
          includeSchoolAdmin: false,
          parents: [],
          student: studentCandidate,
          schoolAdmin: null,
        });
        skippedReasons.push(...resolved.skippedReasons);
        for (const rec of resolved.recipients) {
          addTarget({
            email: rec.email,
            name: rec.name,
            uid: rec.uid,
            role: rec.role,
            reportType: "performance_report",
            portalPath: "/portal/student/assessments",
          });
        }
      } else if (recipientMode === "parent") {
        const resolved = resolveAcademicReportRecipients({
          isInstitutionalSchoolReport: false,
          includeSchoolAdmin: false,
          parents: parentCandidates,
          student: null,
          schoolAdmin: null,
        });
        skippedReasons.push(...resolved.skippedReasons);
        for (const rec of resolved.recipients) {
          addTarget({
            email: rec.email,
            name: rec.name,
            uid: rec.uid,
            role: rec.role,
            reportType: "performance_report",
            portalPath: "/portal/parent",
          });
        }
      } else {
        // Authoritative automatic routing (auto / all / school):
        // - Linked parent(s) always receive even if learner is school-funded
        // - Independent learner receives ONLY if no linked parent AND verified real email
        // - School admin receives for school-scoped / institutional reports
        const resolved = resolveAcademicReportRecipients({
          isInstitutionalSchoolReport: isInstitutionalOnly,
          includeSchoolAdmin,
          parents: parentCandidates,
          student: studentCandidate,
          schoolAdmin: schoolAdminCandidate,
        });
        skippedReasons.push(...resolved.skippedReasons);
        for (const rec of resolved.recipients) {
          addTarget({
            email: rec.email,
            name: rec.name,
            uid: rec.uid,
            role: rec.role,
            reportType: rec.role === "school" ? "school_report" : "performance_report",
            portalPath:
              rec.role === "school"
                ? "/portal/school"
                : rec.role === "student"
                ? "/portal/student/assessments"
                : "/portal/parent",
          });
        }

        // If recipientMode === "all" and student also has a real deliverable email alongside a parent,
        // include the student as well (still strictly filtering out synthetic addresses).
        if (recipientMode === "all") {
          const stuEmailRes = resolveDeliverableEmail(studentCandidate);
          if (stuEmailRes.deliverable && stuEmailRes.email) {
            addTarget({
              email: stuEmailRes.email,
              name: studentCandidate.name,
              uid: studentCandidate.uid,
              role: "student",
              reportType: "performance_report",
              portalPath: "/portal/student/assessments",
            });
          }
        }
      }
    }

    if (targets.length === 0) {
      return json(automatic ? 200 : 400, {
        success: automatic,
        acceptedCount: 0,
        totalRecipients: 0,
        skippedNoEmail: true,
        skippedReasons,
        error: automatic
          ? undefined
          : "No valid deliverable email address was found for the authorized recipient(s) of this report.",
        message:
          "Official report was published in the portal, but no deliverable email address was configured for its authorized recipients (synthetic login emails are excluded).",
      });
    }

    const reportVersion = Math.max(
      1,
      Number(report.version || report.versionNumber || 1) || 1
    );
    const reportRef = clean(
      report.reportRef || report.referenceNumber || report.referenceCode || report.id,
      80
    );
    const periodLabel = clean(
      report.reportingPeriodLabel ||
        report.periodLabel ||
        report.reportingPeriod ||
        report.termLabel ||
        "Current Period",
      120
    );
    const programName =
      clean(report.programName || report.programmeName || report.courseName || "", 140) || undefined;
    const className =
      clean(report.className || report.studentClass || report.cohortName || "", 120) || undefined;
    const tutorRemarks =
      clean(
        report.tutorRemarks ||
          report.summaryRemarks ||
          report.summary ||
          report.structuredSections?.tutorFinalRemark ||
          "",
        500
      ) || null;
    const driveUrl = clean(report.driveUrl || report.archiveDriveUrl || "", 500) || null;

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

    const nowKey = new Date().toISOString().slice(0, 16);
    for (const target of targets) {
      // Automatic publication uses strict versioned idempotency so the same issued version
      // NEVER re-sends on retries or reloads, while an amended v2/v3 issuance DOES send.
      const idempotencyKey = automatic
        ? `academic_report_${sourceCollection}_${report.id}_v${reportVersion}_${target.role}_${shortEmailHash(target.email)}`
        : `acad_rep_${report.id}_v${reportVersion}_${target.role}_${nowKey}_${shortEmailHash(target.email)}`;

      const res = await sendAcademicReportEmail({
        to: target.email,
        recipientUid: target.uid,
        recipientName: target.name,
        recipientRole: target.role,
        reportType: target.reportType,
        reportId: report.id,
        reportRef,
        reportVersion,
        studentName: clean(report.studentName || "Learner", 140),
        periodLabel,
        programName,
        className,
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
        tutorRemarks,
        portalPath: target.portalPath,
        driveUrl,
        attachment: validatedPdfAttachment,
        idempotencyKey,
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
    const deferredCount = deliveries.filter((d) => d.status === "DEFERRED_QUOTA").length;

    // Persist non-sensitive delivery tracking metadata onto the report record
    if (acceptedCount > 0 || deferredCount > 0) {
      await adminDb
        .collection(sourceCollection)
        .doc(report.id)
        .set(
          {
            lastAutoEmailVersion: automatic ? reportVersion : report.lastAutoEmailVersion || reportVersion,
            lastEmailDispatchedAt: new Date().toISOString(),
            lastEmailDeliverySummary: {
              version: reportVersion,
              automatic,
              acceptedCount,
              deferredCount,
              totalRecipients: deliveries.length,
              attachedPdf: Boolean(validatedPdfAttachment),
            },
          },
          { merge: true }
        )
        .catch(() => undefined);
    }

    return json(acceptedCount > 0 || (automatic && deferredCount > 0) ? 200 : 502, {
      success: acceptedCount > 0,
      acceptedCount,
      deferredCount,
      totalRecipients: deliveries.length,
      reportVersion,
      attachedPdf: Boolean(validatedPdfAttachment),
      deliveries,
      skippedReasons,
      message:
        acceptedCount > 0
          ? `Official report email accepted by Resend for ${acceptedCount} recipient${acceptedCount === 1 ? "" : "s"}.`
          : deferredCount > 0
          ? "Official report was published in the portal; email delivery was deferred due to quota policy and can be retried from Admin Notifications."
          : deliveries[0]?.error || "Email delivery could not be accepted by Resend.",
    });
  } catch (err: any) {
    console.error("[send-academic-report-email] Error:", err);
    return json(500, { error: err?.message || "Internal server error sending academic report email." });
  }
};
