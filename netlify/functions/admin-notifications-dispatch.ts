import type { Handler } from "@netlify/functions";
import { randomUUID } from "node:crypto";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin.ts";
import {
  buildBrandedEmailHtml,
  buildPlainTextEmail,
  type EmailDeliveryDbLike,
  type EmailSendResult,
  getReplyToEmail,
  RESEND_CONFIG,
  retryEmailDeliveryFromRecord,
  sendResendEmail,
  validateRecipientEmail,
} from "../../api/_lib/email.ts";
import {
  canRetryDeliveryRecord,
  type DeliveryChannelPreference,
  evaluateNotificationDeliveryPolicy,
  resolveEmailCategory,
} from "../../api/_lib/notification-policy.ts";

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

const clean = (value: unknown, max = 300) => String(value ?? "").trim().slice(0, max);

const PLATFORM_ADMIN_ROLES = new Set([
  "admin",
  "super_admin",
  "superadmin",
  "education_admin",
  "finance_admin",
  "billing_admin",
  "content_admin",
  "cms_admin",
  "services_admin",
  "marketing_admin",
  "support_admin",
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

export interface ResolvedAudienceRecipient {
  uid: string;
  name: string;
  email: string | null;
  role: string;
  schoolId?: string | null;
  schoolName?: string | null;
  userPreferences?: Record<string, any> | null;
}

export interface AdminDispatchDeps {
  db?: EmailDeliveryDbLike | null;
  verifyIdToken?: (token: string) => Promise<{ uid: string; email?: string; email_verified?: boolean; name?: string }>;
  fetchImpl?: typeof fetch;
}

function isAccountBlocked(data: Record<string, any> | undefined | null): boolean {
  if (!data) return false;
  const st = String(data.accountStatus || data.status || "ACTIVE").toUpperCase();
  return ["DISABLED", "SUSPENDED", "BANNED", "DELETED", "ARCHIVED"].includes(st);
}

function normalizeUserRole(raw: unknown): string {
  const r = String(raw || "").trim().toLowerCase();
  if (["school", "school_admin", "schooladmin", "institution"].includes(r)) return "school";
  if (["staff", "tutor", "instructor", "faculty", "teacher"].includes(r)) return "staff";
  if (["student", "individual_student", "learner"].includes(r)) return "student";
  if (["parent", "guardian"].includes(r)) return "parent";
  return r || "user";
}

function toIsoSafe(val: any): string {
  if (!val) return new Date(0).toISOString();
  if (typeof val === "string") return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val?.toDate === "function") {
    try {
      return val.toDate().toISOString();
    } catch {
      return new Date(0).toISOString();
    }
  }
  return new Date(0).toISOString();
}

export function isApprovedAdminTestRecipient(
  candidateEmail: string,
  callerEmail: string,
  callerEmailVerified: boolean
): { allowed: boolean; reason?: string } {
  const checked = validateRecipientEmail(candidateEmail);
  if (!checked.valid || !checked.normalized) {
    return { allowed: false, reason: checked.reason || "Invalid test recipient email." };
  }
  const normalized = checked.normalized;
  const normalizedCaller = String(callerEmail || "").trim().toLowerCase();
  const supportEmail = getReplyToEmail().toLowerCase();

  const allowlist = new Set<string>([supportEmail]);
  if (normalizedCaller && callerEmailVerified) {
    allowlist.add(normalizedCaller);
  }
  if (KNOWN_PLATFORM_ADMIN_EMAILS.has(normalizedCaller)) {
    allowlist.add(normalizedCaller);
  }
  const envAllow = String(process.env.EMAIL_TEST_ALLOWLIST || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  envAllow.forEach((e) => allowlist.add(e));

  if (!allowlist.has(normalized)) {
    return {
      allowed: false,
      reason:
        "For safety, admin test emails can only be sent to your own verified administrator email, the official support address, or an address in EMAIL_TEST_ALLOWLIST.",
    };
  }
  return { allowed: true };
}

/**
 * Resolves recipients authoritatively from Firestore records on the server.
 * NEVER trusts browser-supplied email lists or role claims.
 */
export async function resolveAudienceRecipients(
  db: EmailDeliveryDbLike,
  params: {
    recipientType: string;
    targetId?: string;
    schoolId?: string;
  }
): Promise<{
  recipients: ResolvedAudienceRecipient[];
  audienceLabel: string;
  portalTargetRole: string;
  resolvedSchoolName?: string;
}> {
  const recipientType = clean(params.recipientType || "all", 40).toLowerCase();
  const targetId = clean(params.targetId || "", 160);
  const schoolId = clean(params.schoolId || (recipientType === "school" || recipientType === "school_students" ? targetId : ""), 160);

  const byKey = new Map<string, ResolvedAudienceRecipient>();
  const addRecipient = (rec: ResolvedAudienceRecipient) => {
    const key = rec.uid ? `uid:${rec.uid}` : rec.email ? `email:${rec.email}` : "";
    if (!key) return;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, rec);
    } else if (!existing.email && rec.email) {
      byKey.set(key, { ...existing, email: rec.email });
    }
  };

  // Specific individual targets
  if (recipientType === "specific_parent" || recipientType === "specific_staff") {
    if (!targetId) {
      return { recipients: [], audienceLabel: "Selected User", portalTargetRole: recipientType === "specific_parent" ? "parent" : "staff" };
    }
    const userSnap = await db.collection("users").doc(targetId).get();
    if (userSnap?.exists && !isAccountBlocked(userSnap.data())) {
      const u = userSnap.data() || {};
      const emailCheck = validateRecipientEmail(u.email);
      addRecipient({
        uid: userSnap.id,
        name: clean(u.fullName || u.name || u.displayName || "User", 140),
        email: emailCheck.valid ? emailCheck.normalized : null,
        role: normalizeUserRole(u.role),
        userPreferences: u.notificationPreferences || u,
      });
    }
    const list = Array.from(byKey.values());
    return {
      recipients: list,
      audienceLabel: list[0]?.name || "Selected User",
      portalTargetRole: recipientType === "specific_parent" ? "parent" : "staff",
    };
  }

  if (recipientType === "specific_student") {
    if (!targetId) {
      return { recipients: [], audienceLabel: "Selected Student", portalTargetRole: "student" };
    }
    const [userSnap, indSnap, stdSnap] = await Promise.all([
      db.collection("users").doc(targetId).get().catch(() => null),
      db.collection("individualStudents").doc(targetId).get().catch(() => null),
      db.collection("students").doc(targetId).get().catch(() => null),
    ]);
    const studentDoc = indSnap?.exists ? indSnap : stdSnap?.exists ? stdSnap : userSnap?.exists ? userSnap : null;
    if (studentDoc && !isAccountBlocked(studentDoc.data())) {
      const s = studentDoc.data() || {};
      const linkedUid = clean(s.firebaseUid || s.userId || studentDoc.id, 160);
      let userData: Record<string, any> | null = userSnap?.exists ? userSnap.data() || {} : null;
      if (!userData && linkedUid && linkedUid !== targetId) {
        const linkedSnap = await db.collection("users").doc(linkedUid).get().catch(() => null);
        if (linkedSnap?.exists) userData = linkedSnap.data() || {};
      }
      const candidateEmail = s.email || userData?.email || null;
      const emailCheck = validateRecipientEmail(candidateEmail);
      addRecipient({
        uid: linkedUid || studentDoc.id,
        name: clean(s.fullName || s.studentName || s.name || userData?.name || "Student", 140),
        email: emailCheck.valid ? emailCheck.normalized : null,
        role: "student",
        schoolId: clean(s.schoolId || "", 120) || null,
        schoolName: clean(s.schoolName || "", 160) || null,
        userPreferences: userData?.notificationPreferences || userData || s,
      });
    }
    const list = Array.from(byKey.values());
    return {
      recipients: list,
      audienceLabel: list[0]?.name || "Selected Student",
      portalTargetRole: "student",
    };
  }

  if (recipientType === "school") {
    if (!schoolId) {
      return { recipients: [], audienceLabel: "Selected School", portalTargetRole: "school" };
    }
    const [schoolSnap, schoolUsersSnap] = await Promise.all([
      db.collection("schools").doc(schoolId).get().catch(() => null),
      db.collection("users").where("schoolId", "==", schoolId).limit(40).get().catch(() => ({ docs: [] })),
    ]);
    const schoolData = schoolSnap?.exists ? schoolSnap.data() || {} : null;
    const resolvedSchoolName = clean(schoolData?.name || schoolData?.schoolName || "Partner School", 160);

    if (schoolData && !isAccountBlocked(schoolData)) {
      const adminUid = clean(schoolData.adminUid || schoolId, 160);
      const emailCheck = validateRecipientEmail(schoolData.contactEmail || schoolData.email);
      addRecipient({
        uid: adminUid,
        name: clean(schoolData.contactName || schoolData.coordinator || resolvedSchoolName, 140),
        email: emailCheck.valid ? emailCheck.normalized : null,
        role: "school",
        schoolId,
        schoolName: resolvedSchoolName,
      });
    }

    for (const d of schoolUsersSnap.docs || []) {
      const u = d.data() || {};
      if (isAccountBlocked(u)) continue;
      if (normalizeUserRole(u.role) !== "school") continue;
      const emailCheck = validateRecipientEmail(u.email);
      addRecipient({
        uid: d.id,
        name: clean(u.fullName || u.name || resolvedSchoolName, 140),
        email: emailCheck.valid ? emailCheck.normalized : null,
        role: "school",
        schoolId,
        schoolName: resolvedSchoolName,
        userPreferences: u.notificationPreferences || u,
      });
    }

    return {
      recipients: Array.from(byKey.values()),
      audienceLabel: `${resolvedSchoolName} (School Admin)`,
      portalTargetRole: "school",
      resolvedSchoolName,
    };
  }

  if (recipientType === "school_students") {
    if (!schoolId) {
      return { recipients: [], audienceLabel: "School Students", portalTargetRole: "student" };
    }
    const [schoolSnap, indSnap, stdSnap] = await Promise.all([
      db.collection("schools").doc(schoolId).get().catch(() => null),
      db.collection("individualStudents").where("schoolId", "==", schoolId).limit(500).get().catch(() => ({ docs: [] })),
      db.collection("students").where("schoolId", "==", schoolId).limit(500).get().catch(() => ({ docs: [] })),
    ]);
    const resolvedSchoolName = clean(
      schoolSnap?.exists ? schoolSnap.data()?.name || schoolSnap.data()?.schoolName : "Partner School",
      160
    );

    for (const snap of [indSnap, stdSnap]) {
      for (const d of snap.docs || []) {
        const s = d.data() || {};
        if (isAccountBlocked(s)) continue;
        const emailCheck = validateRecipientEmail(s.email);
        addRecipient({
          uid: clean(s.firebaseUid || s.userId || d.id, 160),
          name: clean(s.fullName || s.studentName || s.name || "Student", 140),
          email: emailCheck.valid ? emailCheck.normalized : null,
          role: "student",
          schoolId,
          schoolName: resolvedSchoolName,
          userPreferences: s,
        });
      }
    }

    return {
      recipients: Array.from(byKey.values()),
      audienceLabel: `Students of ${resolvedSchoolName}`,
      portalTargetRole: "student",
      resolvedSchoolName,
    };
  }

  // Group broadcasts
  const usersSnap = await db.collection("users").limit(1500).get();
  const wantAll = recipientType === "all";
  const wantParents = wantAll || recipientType === "all_parents";
  const wantStudents = wantAll || recipientType === "all_students";
  const wantStaff = wantAll || recipientType === "all_staff";
  const wantSchools = wantAll || recipientType === "all_schools";

  for (const d of usersSnap.docs || []) {
    const u = d.data() || {};
    if (isAccountBlocked(u)) continue;
    const normRole = normalizeUserRole(u.role);
    const include =
      (wantParents && normRole === "parent") ||
      (wantStudents && normRole === "student") ||
      (wantStaff && normRole === "staff") ||
      (wantSchools && normRole === "school");
    if (!include) continue;

    const emailCheck = validateRecipientEmail(u.email);
    addRecipient({
      uid: d.id,
      name: clean(u.fullName || u.name || u.displayName || u.schoolName || "Member", 140),
      email: emailCheck.valid ? emailCheck.normalized : null,
      role: normRole,
      schoolId: clean(u.schoolId || "", 120) || null,
      schoolName: clean(u.schoolName || "", 160) || null,
      userPreferences: u.notificationPreferences || u,
    });
  }

  if (wantSchools) {
    const schoolsSnap = await db.collection("schools").limit(500).get().catch(() => ({ docs: [] }));
    for (const d of schoolsSnap.docs || []) {
      const s = d.data() || {};
      if (isAccountBlocked(s)) continue;
      const emailCheck = validateRecipientEmail(s.contactEmail || s.email);
      addRecipient({
        uid: clean(s.adminUid || d.id, 160),
        name: clean(s.contactName || s.name || s.schoolName || "Partner School", 140),
        email: emailCheck.valid ? emailCheck.normalized : null,
        role: "school",
        schoolId: d.id,
        schoolName: clean(s.name || s.schoolName || "", 160) || null,
      });
    }
  }

  const labelMap: Record<string, string> = {
    all: "Everyone (All Active Portal Users)",
    all_parents: "All Parents & Guardians",
    all_students: "All Students",
    all_staff: "All Staff & Tutors",
    all_schools: "All Partner School Administrators",
  };
  const roleMap: Record<string, string> = {
    all: "all",
    all_parents: "parent",
    all_students: "student",
    all_staff: "staff",
    all_schools: "school",
  };

  return {
    recipients: Array.from(byKey.values()),
    audienceLabel: labelMap[recipientType] || recipientType,
    portalTargetRole: roleMap[recipientType] || "all",
  };
}

export function createAdminNotificationsDispatchHandler(deps: AdminDispatchDeps = {}): Handler {
  return async (event) => {
    applyRequestDatabaseHeader((event.headers || {}) as Record<string, string | undefined>);
    if (event.httpMethod === "OPTIONS") {
      return { statusCode: 204, headers: CORS_HEADERS, body: "" };
    }
    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method Not Allowed" });
    }

    const db: EmailDeliveryDbLike | null =
      deps.db !== undefined ? deps.db : hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null;
    if (!db || (!deps.verifyIdToken && !hasAdminAuth())) {
      return json(503, { error: "Server authentication or database service is unavailable." });
    }

    try {
      const token = getBearer(event);
      if (!token) {
        return json(401, { error: "Authentication required." });
      }

      const decoded = deps.verifyIdToken
        ? await deps.verifyIdToken(token)
        : await adminAuth.verifyIdToken(token);
      const callerUid = decoded.uid;
      const callerEmail = String(decoded.email || "").trim().toLowerCase();
      const callerEmailVerified = Boolean((decoded as any).email_verified);

      const [callerUserSnap, callerAdminSnap] = await Promise.all([
        db.collection("users").doc(callerUid).get().catch(() => null),
        db.collection("admins").doc(callerUid).get().catch(() => null),
      ]);
      const callerData = callerUserSnap?.exists ? callerUserSnap.data() || {} : {};
      const callerRole = String(callerData.role || "").trim().toLowerCase();
      const callerName = clean(
        callerData.fullName || callerData.name || decoded.name || callerEmail || "Administrator",
        120
      );

      const isAuthorizedAdmin =
        (KNOWN_PLATFORM_ADMIN_EMAILS.has(callerEmail) ||
          Boolean(callerAdminSnap?.exists) ||
          PLATFORM_ADMIN_ROLES.has(callerRole)) &&
        !isAccountBlocked(callerData);

      if (!isAuthorizedAdmin) {
        return json(403, { error: "Active platform administrator privileges are required." });
      }

      let body: Record<string, any> = {};
      try {
        body = JSON.parse(event.body || "{}");
      } catch {
        return json(400, { error: "Invalid JSON payload." });
      }

      const action = clean(body.action, 60).toLowerCase();

      // =======================================================================
      // ACTION 1: ESTIMATE AUDIENCE (for confirmation dialog before broadcast)
      // =======================================================================
      if (action === "estimate_audience") {
        const recipientType = clean(body.recipientType || "all", 40);
        const category = resolveEmailCategory(body.category || body.type);
        const deliveryChannel: DeliveryChannelPreference =
          body.deliveryChannel === "portal_only" ? "portal_only" : "portal_and_email";

        const resolved = await resolveAudienceRecipients(db, {
          recipientType,
          targetId: clean(body.targetId, 160),
          schoolId: clean(body.schoolId, 160),
        });

        let deliverableEmailCount = 0;
        let skippedNoEmailCount = 0;
        let optedOutOptionalCount = 0;

        for (const rec of resolved.recipients) {
          const policy = evaluateNotificationDeliveryPolicy({
            category,
            requestedChannel: deliveryChannel,
            userPreferences: rec.userPreferences,
          });
          if (!policy.sendEmail) {
            if (policy.skipReason === "USER_OPTED_OUT_OPTIONAL") optedOutOptionalCount += 1;
            continue;
          }
          if (rec.email) deliverableEmailCount += 1;
          else skippedNoEmailCount += 1;
        }

        return json(200, {
          success: true,
          audienceLabel: resolved.audienceLabel,
          totalRecipients: resolved.recipients.length,
          deliverableEmailCount: deliveryChannel === "portal_only" ? 0 : deliverableEmailCount,
          skippedNoEmailCount: deliveryChannel === "portal_only" ? 0 : skippedNoEmailCount,
          optedOutOptionalCount: deliveryChannel === "portal_only" ? 0 : optedOutOptionalCount,
          deliveryChannel,
          category,
        });
      }

      // =======================================================================
      // ACTION 2: DISPATCH ADMIN NOTIFICATION (PORTAL + INDIVIDUAL RESEND EMAILS)
      // =======================================================================
      if (action === "dispatch_notification") {
        const title = clean(body.title, 200);
        const message = clean(body.message, 5000);
        const recipientType = clean(body.recipientType || "all", 40).toLowerCase();
        const targetId = clean(body.targetId, 160);
        const schoolId = clean(body.schoolId, 160);
        const priority = ["normal", "high", "urgent"].includes(String(body.priority || "").toLowerCase())
          ? (String(body.priority).toLowerCase() as "normal" | "high" | "urgent")
          : "normal";
        const type = clean(body.type || "announcement", 60);
        const category = resolveEmailCategory(body.category || type, type);
        const deliveryChannel: DeliveryChannelPreference =
          body.deliveryChannel === "portal_only" ? "portal_only" : "portal_and_email";
        const link = clean(body.link, 300);
        const linkText = clean(body.linkText, 80);
        const clientDispatchKey = clean(body.dispatchId || body.idempotencyKey, 120);
        const dispatchId = clientDispatchKey || `adm_bc_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

        if (!title || !message) {
          return json(400, { error: "Notification title and message are required." });
        }

        const resolved = await resolveAudienceRecipients(db, {
          recipientType,
          targetId,
          schoolId,
        });

        if (resolved.recipients.length === 0) {
          return json(400, {
            error: "No active recipients were found for the selected audience.",
          });
        }

        // Write portal notification record(s) with deterministic ID to prevent duplicate clicks
        const now = new Date();
        const notifDocId = `bc_${dispatchId}`;
        const isSpecificUser = ["specific_parent", "specific_student", "specific_staff"].includes(recipientType);
        const primaryRecipient = resolved.recipients[0];

        const notifPayload: Record<string, unknown> = {
          title,
          message,
          type,
          category,
          priority,
          recipientType,
          targetRole: resolved.portalTargetRole,
          deliveryChannel,
          dispatchId,
          read: false,
          readBy: [],
          timestamp: now,
          createdAt: now,
          senderUid: callerUid,
          senderName: callerName,
          senderRole: "Administrator",
          link: link || "/portal",
          actionUrl: link || "/portal",
          linkText: linkText || (link ? "View Details" : "Open Portal"),
          actionText: linkText || (link ? "View Details" : "Open Portal"),
          targetName: resolved.audienceLabel,
          ...(isSpecificUser && primaryRecipient
            ? {
                recipientId: primaryRecipient.uid,
                targetUid: primaryRecipient.uid,
                userId: primaryRecipient.uid,
              }
            : {}),
          ...(recipientType === "school" || recipientType === "school_students"
            ? {
                schoolId: schoolId || targetId,
                schoolName: resolved.resolvedSchoolName || "",
              }
            : {}),
        };

        await db.collection("notifications").doc(notifDocId).set(notifPayload, { merge: true });
        const portalNotificationsCreated = 1;

        // Dispatch individual emails via central Resend service if channel includes email
        let emailsAttempted = 0;
        let emailsAccepted = 0;
        let emailsFailed = 0;
        let emailsSkippedNoEmail = 0;
        let emailsSkippedOptOut = 0;
        let emailsSuppressed = 0;
        const failures: Array<{
          recipientName: string;
          recipientEmail: string | null;
          status: string;
          error: string;
        }> = [];
        const deliveryIds: string[] = [];

        if (deliveryChannel === "portal_and_email") {
          const paragraphs = message
            .split(/\n+/)
            .map((p) => p.trim())
            .filter(Boolean);
          const priorityPrefix =
            priority === "urgent" ? "[URGENT] " : priority === "high" ? "[Important] " : "";

          for (const rec of resolved.recipients) {
            const policy = evaluateNotificationDeliveryPolicy({
              category,
              legacyType: type,
              requestedChannel: deliveryChannel,
              userPreferences: rec.userPreferences,
            });

            if (!policy.sendEmail) {
              if (policy.skipReason === "USER_OPTED_OUT_OPTIONAL") {
                emailsSkippedOptOut += 1;
              }
              continue;
            }

            const recipientIdemKey = `${dispatchId}_${rec.uid}`;
            const templateParams = {
              title,
              previewText: paragraphs[0]?.slice(0, 120) || title,
              greeting: `Dear ${rec.name || "Member"},`,
              messageLines: paragraphs,
              highlightBox: {
                title: "Notice Details",
                items: [
                  { label: "Audience", value: resolved.audienceLabel },
                  { label: "Priority", value: priority.toUpperCase() },
                  { label: "Sent By", value: callerName },
                ],
              },
              cta: {
                text: linkText || "Open Jaystarbliss Portal",
                url: link || `${RESEND_CONFIG.portalUrl}`,
              },
              footerNote:
                "You are receiving this announcement from Jaystarbliss Studios Administration.",
            };

            emailsAttempted += 1;
            const res: EmailSendResult = await sendResendEmail({
              to: rec.email || "",
              subject: `${priorityPrefix}${title} — Jaystarbliss Studios`,
              html: buildBrandedEmailHtml(templateParams),
              text: buildPlainTextEmail(templateParams),
              category,
              recipientUid: rec.uid,
              recipientRole: rec.role,
              notificationId: notifDocId,
              idempotencyKey: recipientIdemKey,
              templateKey: "admin_broadcast_notification",
              retryTemplateData: {
                template: "branded_notice",
                ...templateParams,
              },
              fetchImpl: deps.fetchImpl,
              dbOverride: db,
            });

            if (res.deliveryId) deliveryIds.push(res.deliveryId);

            if (res.accepted) {
              emailsAccepted += 1;
            } else if (res.status === "SKIPPED_NO_EMAIL") {
              emailsSkippedNoEmail += 1;
            } else if (res.status === "SUPPRESSED") {
              emailsSuppressed += 1;
              failures.push({
                recipientName: rec.name,
                recipientEmail: rec.email,
                status: res.status,
                error: res.error || "Recipient address is suppressed.",
              });
            } else {
              emailsFailed += 1;
              failures.push({
                recipientName: rec.name,
                recipientEmail: rec.email,
                status: res.status,
                error: res.error || "Email delivery failed.",
              });
            }
          }
        }

        const emailDispatchSummary = {
          deliveryChannel,
          totalRecipients: resolved.recipients.length,
          portalNotificationsCreated,
          emailsAttempted,
          emailsAccepted,
          emailsFailed,
          emailsSkippedNoEmail,
          emailsSkippedOptOut,
          emailsSuppressed,
          updatedAt: new Date().toISOString(),
        };

        await db
          .collection("notifications")
          .doc(notifDocId)
          .set({ emailDispatchSummary }, { merge: true })
          .catch(() => undefined);

        await db
          .collection("adminAuditLogs")
          .add({
            action: "ADMIN_NOTIFICATION_DISPATCHED",
            actorUid: callerUid,
            actorEmail: callerEmail,
            actorName: callerName,
            notificationId: notifDocId,
            recipientType,
            audienceLabel: resolved.audienceLabel,
            category,
            deliveryChannel,
            ...emailDispatchSummary,
            createdAt: new Date().toISOString(),
          })
          .catch(() => undefined);

        return json(200, {
          success: true,
          dispatchId,
          notificationId: notifDocId,
          audienceLabel: resolved.audienceLabel,
          ...emailDispatchSummary,
          deliveryIds: deliveryIds.slice(0, 50),
          failures: failures.slice(0, 25),
        });
      }

      // =======================================================================
      // ACTION 3: LIST EMAIL DELIVERIES (Admin Email Management Centre)
      // =======================================================================
      if (action === "list_email_deliveries") {
        const statusFilter = clean(body.statusFilter || "ALL", 40).toUpperCase();
        const categoryFilter = clean(body.categoryFilter || "ALL", 40).toLowerCase();
        const searchTerm = clean(body.search || "", 120).toLowerCase();
        const limitNum = Math.min(200, Math.max(10, Number(body.limit || 100)));

        const snap = await db.collection("emailDeliveries").limit(350).get();
        const allDocs = (snap.docs || []).map((d: any) => ({
          id: d.id,
          ...(d.data() || {}),
        }));

        allDocs.sort((a: any, b: any) =>
          toIsoSafe(b.createdAt || b.lastAttemptAt).localeCompare(
            toIsoSafe(a.createdAt || a.lastAttemptAt)
          )
        );

        const summary = {
          total: allDocs.length,
          queued: 0,
          accepted: 0,
          sent: 0,
          delivered: 0,
          delayed: 0,
          failed: 0,
          bounced: 0,
          complained: 0,
          suppressed: 0,
          skippedNoEmail: 0,
        };

        for (const item of allDocs) {
          const st = String(item.status || "").toUpperCase();
          if (st === "QUEUED" || st === "PROCESSING") summary.queued += 1;
          else if (st === "ACCEPTED") summary.accepted += 1;
          else if (st === "SENT") summary.sent += 1;
          else if (st === "DELIVERED") summary.delivered += 1;
          else if (st === "DELAYED") summary.delayed += 1;
          else if (st === "FAILED") summary.failed += 1;
          else if (st === "BOUNCED") summary.bounced += 1;
          else if (st === "COMPLAINED") summary.complained += 1;
          else if (st === "SUPPRESSED") summary.suppressed += 1;
          else if (st === "SKIPPED_NO_EMAIL") summary.skippedNoEmail += 1;
        }

        const filtered = allDocs.filter((item: any) => {
          const st = String(item.status || "").toUpperCase();
          const cat = String(item.category || "").toLowerCase();
          if (statusFilter !== "ALL") {
            if (statusFilter === "ACCEPTED_OR_SENT") {
              if (st !== "ACCEPTED" && st !== "SENT") return false;
            } else if (st !== statusFilter) {
              return false;
            }
          }
          if (categoryFilter !== "ALL") {
            if (categoryFilter === "billing") {
              if (!["billing", "payment_confirmation", "payment_failed"].includes(cat)) return false;
            } else if (categoryFilter === "admission") {
              if (!["admission", "enrollment_status", "school_admin"].includes(cat)) return false;
            } else if (categoryFilter === "general") {
              if (!["general_broadcast", "admin_notice", "support_inquiry", "test"].includes(cat)) return false;
            } else if (cat !== categoryFilter) {
              return false;
            }
          }
          if (searchTerm) {
            const hay = `${item.recipientEmail || ""} ${item.subject || ""} ${item.resendMessageId || ""} ${item.category || ""} ${item.recipientRole || ""} ${item.lastError || ""}`.toLowerCase();
            if (!hay.includes(searchTerm)) return false;
          }
          return true;
        });

        const deliveries = filtered.slice(0, limitNum).map((item: any) => {
          const retryCheck = canRetryDeliveryRecord(item);
          return {
            deliveryId: item.deliveryId || item.id,
            recipientUid: item.recipientUid || null,
            recipientEmail: item.recipientEmail || "",
            recipientRole: item.recipientRole || null,
            category: item.category || "general_broadcast",
            subject: item.subject || "",
            provider: item.provider || "resend",
            resendMessageId: item.resendMessageId || null,
            status: item.status || "FAILED",
            attemptCount: Number(item.attemptCount || 0),
            lastAttemptAt: toIsoSafe(item.lastAttemptAt || item.createdAt),
            acceptedAt: item.acceptedAt ? toIsoSafe(item.acceptedAt) : null,
            deliveredAt: item.deliveredAt ? toIsoSafe(item.deliveredAt) : null,
            bounceInfo: item.bounceInfo || null,
            complaintInfo: item.complaintInfo || null,
            lastError: item.lastError || null,
            notificationId: item.notificationId || null,
            relatedPaymentId: item.relatedPaymentId || null,
            relatedSubscriptionId: item.relatedSubscriptionId || null,
            templateKey: item.templateKey || null,
            createdAt: toIsoSafe(item.createdAt),
            canRetry: retryCheck.eligible,
            retryBlockedReason: retryCheck.eligible ? null : retryCheck.reason || null,
          };
        });

        return json(200, {
          success: true,
          summary,
          deliveries,
          totalMatched: filtered.length,
        });
      }

      // =======================================================================
      // ACTION 4: RETRY ELIGIBLE FAILED EMAIL
      // =======================================================================
      if (action === "retry_email_delivery") {
        const deliveryId = clean(body.deliveryId, 160);
        if (!deliveryId) {
          return json(400, { error: "deliveryId is required." });
        }
        const docSnap = await db.collection("emailDeliveries").doc(deliveryId).get();
        if (!docSnap?.exists) {
          return json(404, { error: "Email delivery record was not found." });
        }
        const record = { deliveryId: docSnap.id, ...(docSnap.data() || {}) };
        const eligibility = canRetryDeliveryRecord(record);
        if (!eligibility.eligible) {
          return json(400, {
            error: eligibility.reason || "This email is not eligible for retry.",
            status: record.status,
            retryBlocked: true,
          });
        }

        const retryResult = await retryEmailDeliveryFromRecord({
          record,
          fetchImpl: deps.fetchImpl,
          dbOverride: db,
        });

        await db
          .collection("adminAuditLogs")
          .add({
            action: "ADMIN_EMAIL_RETRY",
            actorUid: callerUid,
            actorEmail: callerEmail,
            actorName: callerName,
            deliveryId,
            recipientEmail: record.recipientEmail || null,
            accepted: retryResult.accepted,
            status: retryResult.status,
            resendMessageId: retryResult.resendMessageId || null,
            error: retryResult.error || null,
            createdAt: new Date().toISOString(),
          })
          .catch(() => undefined);

        return json(retryResult.accepted ? 200 : 502, {
          success: retryResult.accepted,
          accepted: retryResult.accepted,
          deliveryId: retryResult.deliveryId,
          resendMessageId: retryResult.resendMessageId,
          status: retryResult.status,
          attemptCount: retryResult.attemptCount,
          error: retryResult.error || null,
        });
      }

      // =======================================================================
      // ACTION 5: SECURE ADMIN TEST EMAIL
      // =======================================================================
      if (action === "send_test_email") {
        const requestedTo = clean(body.to || callerEmail, 180).toLowerCase();
        const allowCheck = isApprovedAdminTestRecipient(
          requestedTo,
          callerEmail,
          callerEmailVerified
        );
        if (!allowCheck.allowed) {
          return json(403, { error: allowCheck.reason });
        }

        const nowLabel = new Date().toLocaleString("en-NG", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Africa/Lagos",
        });

        const templateParams = {
          title: "Jaystarbliss Studios Email System Verification",
          previewText: "Production Resend transactional email configuration verified.",
          greeting: `Hello ${callerName},`,
          messageLines: [
            "This test email confirms that your Jaystarbliss Studios server-side Resend integration is connected and accepting transactional mail.",
            "Delivery lifecycle updates (sent, delivered, bounced, complained) will automatically synchronize in your Email Delivery Centre once the Resend webhook is configured.",
          ],
          highlightBox: {
            title: "Verification Details",
            items: [
              { label: "Triggered By", value: callerEmail || callerUid },
              { label: "Recipient", value: requestedTo },
              { label: "Timestamp (Lagos)", value: nowLabel },
              { label: "Portal URL", value: RESEND_CONFIG.portalUrl },
            ],
          },
          cta: {
            text: "Open Admin Notifications",
            url: `${RESEND_CONFIG.publicAppUrl}/admin/notifications`,
          },
          footerNote: "Automated verification test sent from the Jaystarbliss Studios Admin Portal.",
        };

        const result = await sendResendEmail({
          to: requestedTo,
          subject: "Resend Email System Test — Jaystarbliss Studios",
          html: buildBrandedEmailHtml(templateParams),
          text: buildPlainTextEmail(templateParams),
          category: "test",
          recipientUid: callerUid,
          recipientRole: "admin",
          templateKey: "admin_test_email",
          fetchImpl: deps.fetchImpl,
          dbOverride: db,
        });

        if (!result.accepted) {
          return json(502, {
            success: false,
            accepted: false,
            deliveryId: result.deliveryId,
            status: result.status,
            error: result.error || "Resend rejected the test email.",
          });
        }

        return json(200, {
          success: true,
          accepted: true,
          deliveryId: result.deliveryId,
          resendMessageId: result.resendMessageId,
          status: result.status,
          recipient: result.recipient,
          message: `Test email accepted by Resend for ${result.recipient} (Message ID: ${result.resendMessageId}).`,
        });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    } catch (err: any) {
      console.error("[admin-notifications-dispatch] Error:", err);
      return json(500, {
        error: err?.message || "Internal server error processing notification dispatch.",
      });
    }
  };
}

export const handler: Handler = createAdminNotificationsDispatchHandler();
