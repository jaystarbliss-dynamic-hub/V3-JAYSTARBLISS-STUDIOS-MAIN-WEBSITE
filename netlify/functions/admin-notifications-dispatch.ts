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
  type EmailAttachmentInput,
  type EmailDeliveryDbLike,
  type EmailSendResult,
  getReplyToEmail,
  getResendApiKey,
  getVerifiedEmailFrom,
  RESEND_CONFIG,
  retryEmailDeliveryFromRecord,
  sendResendEmail,
  validateEmailAttachments,
  validateRecipientEmail,
} from "../../api/_lib/email.ts";
import {
  AUTOMATED_EMAIL_EVENT_SLOTS,
  type EmailLayoutVariant,
  type EmailTemplateCategoryGroup,
  type EmailTemplateDefinition,
  interpolateTemplateTokens,
  sanitizeEmailImageUrl,
  SYSTEM_EMAIL_TEMPLATES,
  SYSTEM_EMAIL_TEMPLATES_BY_ID,
  type SystemEmailTemplateId,
  validateDefaultTemplateAssignment,
} from "../../api/_lib/email-templates.ts";
import {
  canRetryDeliveryRecord,
  type DeliveryChannelPreference,
  evaluateNotificationDeliveryPolicy,
  resolveEmailCategory,
} from "../../api/_lib/notification-policy.ts";
import { resolveDeliverableEmail } from "../../api/_lib/email-recipient-resolver.ts";
import {
  EMAIL_PRIORITY_META,
  getDayKeyUtc,
  getMonthKeyUtc,
  loadEmailQuotaConfig,
  loadMonthlyEmailUsage,
  normalizeEmailQuotaConfig,
  saveEmailQuotaConfig,
} from "../../api/_lib/email-quota.ts";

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

const VALID_LAYOUT_VARIANTS = new Set<EmailLayoutVariant>([
  "editorial_hero",
  "transactional_minimal",
  "billing_summary",
  "academic_report",
  "newsletter_feature",
]);

const CATEGORY_GROUP_LABELS: Record<EmailTemplateCategoryGroup, string> = {
  onboarding: "Onboarding & Welcome",
  admissions: "Admissions & Enrollment",
  billing: "Billing & Payments",
  academic: "Academic & Reports",
  announcements: "Announcements & Broadcasts",
  security: "Security & Authentication",
};

async function loadMergedTemplatesAndDefaults(db: EmailDeliveryDbLike): Promise<{
  templates: EmailTemplateDefinition[];
  templatesById: Record<string, EmailTemplateDefinition>;
  defaults: Record<string, string>;
}> {
  const [tplSnap, defaultsSnap] = await Promise.all([
    db.collection("emailTemplates").limit(200).get().catch(() => ({ docs: [] })),
    db.collection("emailTemplateSettings").doc("defaults").get().catch(() => null),
  ]);

  const byId: Record<string, EmailTemplateDefinition> = {};
  for (const sys of SYSTEM_EMAIL_TEMPLATES) {
    byId[sys.id] = { ...sys };
  }

  for (const d of tplSnap.docs || []) {
    const raw = d.data() || {};
    const existingSys = SYSTEM_EMAIL_TEMPLATES_BY_ID[d.id];
    const merged: EmailTemplateDefinition = existingSys
      ? {
          ...existingSys,
          ...raw,
          id: existingSys.id,
          systemKey: existingSys.systemKey,
          isSystem: true,
          lockedFromOverride: existingSys.lockedFromOverride,
          // Never allow security template to be downgraded to DRAFT or re-categorized
          status: existingSys.lockedFromOverride
            ? "PUBLISHED"
            : raw.status === "DRAFT"
            ? "DRAFT"
            : "PUBLISHED",
          categoryGroup: existingSys.categoryGroup,
          categoryLabel: existingSys.categoryLabel,
        }
      : {
          id: d.id,
          name: clean(raw.name || "Untitled Template", 120),
          categoryGroup: (CATEGORY_GROUP_LABELS[raw.categoryGroup as EmailTemplateCategoryGroup]
            ? raw.categoryGroup
            : "announcements") as EmailTemplateCategoryGroup,
          categoryLabel:
            CATEGORY_GROUP_LABELS[raw.categoryGroup as EmailTemplateCategoryGroup] ||
            "Announcements & Broadcasts",
          layoutVariant: VALID_LAYOUT_VARIANTS.has(raw.layoutVariant)
            ? raw.layoutVariant
            : "editorial_hero",
          recipientTypes: Array.isArray(raw.recipientTypes)
            ? raw.recipientTypes.map((r: any) => clean(r, 40)).filter(Boolean).slice(0, 6)
            : ["All"],
          description: clean(raw.description || "", 260),
          status: raw.status === "DRAFT" ? "DRAFT" : "PUBLISHED",
          isSystem: false,
          version: Math.max(1, Number(raw.version || 1)),
          subject: clean(raw.subject || "Update from Jaystarbliss Studios", 180),
          previewText: clean(raw.previewText || "", 180),
          eyebrow: clean(raw.eyebrow || "JAYSTARBLISS STUDIOS", 60),
          heading: clean(raw.heading || "Important Update", 180),
          greeting: clean(raw.greeting || "Dear {{recipientName}},", 120),
          bodyParagraphs: Array.isArray(raw.bodyParagraphs)
            ? raw.bodyParagraphs.map((p: any) => clean(p, 1500)).filter(Boolean).slice(0, 10)
            : [],
          heroImageUrl: sanitizeEmailImageUrl(raw.heroImageUrl) || undefined,
          heroImageAlt: clean(raw.heroImageAlt || "", 160) || undefined,
          accentColor: /^#[0-9a-fA-F]{6}$/.test(String(raw.accentColor || ""))
            ? String(raw.accentColor)
            : "#B91C1C",
          ctaText: clean(raw.ctaText || "", 80) || undefined,
          ctaUrl: clean(raw.ctaUrl || "", 240) || undefined,
          secondaryNote: clean(raw.secondaryNote || "", 400) || undefined,
          footerNote: clean(raw.footerNote || "Sent by Jaystarbliss Studios.", 300),
          updatedAt: raw.updatedAt ? toIsoSafe(raw.updatedAt) : undefined,
          updatedBy: clean(raw.updatedBy || "", 120) || undefined,
        };

    byId[merged.id] = merged;
  }

  const rawDefaults =
    defaultsSnap?.exists && typeof defaultsSnap.data()?.defaults === "object"
      ? (defaultsSnap.data()?.defaults as Record<string, string>)
      : {};

  const effectiveDefaults: Record<string, string> = {};
  for (const slot of AUTOMATED_EMAIL_EVENT_SLOTS) {
    if (slot.lockedSystemOnly) {
      effectiveDefaults[slot.eventKey] = slot.defaultTemplateId;
      continue;
    }
    const candidateId = rawDefaults[slot.eventKey] || slot.defaultTemplateId;
    const candidate = byId[candidateId];
    const check = validateDefaultTemplateAssignment(slot.eventKey, candidate);
    effectiveDefaults[slot.eventKey] = check.valid && candidate ? candidate.id : slot.defaultTemplateId;
  }

  const orderedSystemIds = SYSTEM_EMAIL_TEMPLATES.map((t) => t.id);
  const customTemplates = Object.values(byId)
    .filter((t) => !t.isSystem)
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  const templates = [...orderedSystemIds.map((id) => byId[id]), ...customTemplates];

  return { templates, templatesById: byId, defaults: effectiveDefaults };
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
      const resolvedEmail = resolveDeliverableEmail(u);
      addRecipient({
        uid: userSnap.id,
        name: clean(u.fullName || u.name || u.displayName || "User", 140),
        email: resolvedEmail.deliverable ? resolvedEmail.email : null,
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
      const resolvedEmail = resolveDeliverableEmail([
        userData?.verifiedProfileEmail,
        s.verifiedProfileEmail,
        userData?.contactEmail,
        s.contactEmail,
        userData?.googleEmail,
        s.email,
        userData?.email,
      ]);
      addRecipient({
        uid: linkedUid || studentDoc.id,
        name: clean(s.fullName || s.studentName || s.name || userData?.name || "Student", 140),
        email: resolvedEmail.deliverable ? resolvedEmail.email : null,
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
        const resolvedEmail = resolveDeliverableEmail(s);
        addRecipient({
          uid: clean(s.firebaseUid || s.userId || d.id, 160),
          name: clean(s.fullName || s.studentName || s.name || "Student", 140),
          email: resolvedEmail.deliverable ? resolvedEmail.email : null,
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

    const resolvedEmail = resolveDeliverableEmail(u);
    addRecipient({
      uid: d.id,
      name: clean(u.fullName || u.name || u.displayName || u.schoolName || "Member", 140),
      email: resolvedEmail.deliverable ? resolvedEmail.email : null,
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

        const selectedTemplateId = clean(body.templateId || "", 100);
        const requestedLayout = clean(body.layoutVariant || "", 40) as EmailLayoutVariant;
        const requestedEyebrow = clean(body.eyebrow || "", 80);
        const requestedPreviewText = clean(body.previewText || "", 180);
        const requestedGreeting = clean(body.greeting || "", 140);
        const requestedHeroImageUrl = sanitizeEmailImageUrl(body.heroImageUrl) || undefined;
        const requestedHeroImageAlt = clean(body.heroImageAlt || "", 160) || undefined;
        const requestedAccentColor = /^#[0-9a-fA-F]{6}$/.test(String(body.accentColor || ""))
          ? String(body.accentColor)
          : undefined;
        const requestedFooterNote = clean(body.footerNote || "", 320);
        const requestedSecondaryNote = clean(body.secondaryNote || "", 400);

        let validatedAttachments: EmailAttachmentInput[] = [];
        if (Array.isArray(body.attachments) && body.attachments.length > 0) {
          const attCheck = validateEmailAttachments(body.attachments);
          if (!attCheck.valid) {
            return json(400, { error: attCheck.error || "Invalid email attachment." });
          }
          validatedAttachments = attCheck.sanitized.map((a) => ({
            filename: a.filename,
            content: a.content,
            contentType: a.content_type,
          }));
        }

        let resolvedTemplate: EmailTemplateDefinition | null = null;
        if (selectedTemplateId) {
          const { templatesById } = await loadMergedTemplatesAndDefaults(db);
          resolvedTemplate = templatesById[selectedTemplateId] || null;
        }

        if (deliveryChannel === "portal_and_email") {
          const paragraphs = message
            .split(/\n+/)
            .map((p) => p.trim())
            .filter(Boolean);
          const priorityPrefix =
            priority === "urgent" ? "[URGENT] " : priority === "high" ? "[Important] " : "";

          const effectiveLayout: EmailLayoutVariant = VALID_LAYOUT_VARIANTS.has(requestedLayout)
            ? requestedLayout
            : resolvedTemplate?.layoutVariant || "editorial_hero";
          const effectiveEyebrow =
            requestedEyebrow || resolvedTemplate?.eyebrow || "STUDIO ANNOUNCEMENT";
          const effectiveHeroUrl = requestedHeroImageUrl ?? resolvedTemplate?.heroImageUrl;
          const effectiveHeroAlt =
            requestedHeroImageAlt || resolvedTemplate?.heroImageAlt || "Jaystarbliss Studios";
          const effectiveAccent = requestedAccentColor || resolvedTemplate?.accentColor || "#B91C1C";
          const effectiveFooter =
            requestedFooterNote ||
            resolvedTemplate?.footerNote ||
            "You are receiving this announcement from Jaystarbliss Studios Administration.";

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

            const tokenCtx = {
              recipientName: rec.name || "Member",
              schoolName: rec.schoolName || "",
            };
            const recipientIdemKey = `${dispatchId}_${rec.uid}`;
            const greetingText = requestedGreeting
              ? interpolateTemplateTokens(requestedGreeting, tokenCtx)
              : `Dear ${rec.name || "Member"},`;
            const personalizedParagraphs = paragraphs.map((p) =>
              interpolateTemplateTokens(p, tokenCtx)
            );

            const templateParams = {
              title: interpolateTemplateTokens(title, tokenCtx),
              eyebrow: effectiveEyebrow,
              layoutVariant: effectiveLayout,
              heroImageUrl: effectiveHeroUrl,
              heroImageAlt: effectiveHeroAlt,
              accentColor: effectiveAccent,
              previewText:
                requestedPreviewText || personalizedParagraphs[0]?.slice(0, 120) || title,
              greeting: greetingText,
              messageLines: personalizedParagraphs,
              highlightBox: {
                title: "Notice Details",
                items: [
                  { label: "Audience", value: resolved.audienceLabel },
                  { label: "Priority", value: priority.toUpperCase() },
                  { label: "Sent By", value: callerName },
                ],
              },
              secondaryNote: requestedSecondaryNote || resolvedTemplate?.secondaryNote,
              cta: {
                text: linkText || resolvedTemplate?.ctaText || "Open Jaystarbliss Portal",
                url: link || resolvedTemplate?.ctaUrl || `${RESEND_CONFIG.portalUrl}`,
              },
              footerNote: effectiveFooter,
            };

            emailsAttempted += 1;
            const res: EmailSendResult = await sendResendEmail({
              to: rec.email || "",
              subject: `${priorityPrefix}${interpolateTemplateTokens(title, tokenCtx)} — Jaystarbliss Studios`,
              html: buildBrandedEmailHtml(templateParams),
              text: buildPlainTextEmail(templateParams),
              attachments: validatedAttachments.length > 0 ? validatedAttachments : undefined,
              category,
              recipientUid: rec.uid,
              recipientRole: rec.role,
              notificationId: notifDocId,
              idempotencyKey: recipientIdemKey,
              templateKey: resolvedTemplate?.id || "admin_broadcast_notification",
              templateName: resolvedTemplate?.name || "Admin Broadcast Announcement",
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
        const roleFilter = clean(body.roleFilter || "ALL", 40).toLowerCase();
        const templateFilter = clean(body.templateFilter || "ALL", 80).toLowerCase();
        const dateFrom = clean(body.dateFrom || "", 40);
        const dateTo = clean(body.dateTo || "", 40);
        const searchTerm = clean(body.search || "", 120).toLowerCase();
        const limitNum = Math.min(200, Math.max(10, Number(body.limit || 100)));

        const snap = await db.collection("emailDeliveries").limit(450).get();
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
          const role = String(item.recipientRole || "").toLowerCase();
          const tpl = String(item.templateKey || "").toLowerCase();
          const createdIso = toIsoSafe(item.createdAt || item.lastAttemptAt);

          if (statusFilter !== "ALL") {
            if (statusFilter === "ACCEPTED_OR_SENT") {
              if (st !== "ACCEPTED" && st !== "SENT") return false;
            } else if (st !== statusFilter) {
              return false;
            }
          }
          if (categoryFilter !== "all" && categoryFilter !== "") {
            if (categoryFilter === "billing") {
              if (!["billing", "payment_confirmation", "payment_failed"].includes(cat)) return false;
            } else if (categoryFilter === "admission") {
              if (!["admission", "enrollment_status", "school_admin"].includes(cat)) return false;
            } else if (categoryFilter === "general") {
              if (!["general_broadcast", "admin_notice", "support_inquiry", "test"].includes(cat)) return false;
            } else if (categoryFilter === "security") {
              if (!["security", "account_security"].includes(cat)) return false;
            } else if (cat !== categoryFilter) {
              return false;
            }
          }
          if (roleFilter !== "all" && roleFilter !== "") {
            if (role !== roleFilter) return false;
          }
          if (templateFilter !== "all" && templateFilter !== "") {
            if (tpl !== templateFilter) return false;
          }
          if (dateFrom && createdIso < `${dateFrom}T00:00:00.000Z`) return false;
          if (dateTo && createdIso > `${dateTo}T23:59:59.999Z`) return false;

          if (searchTerm) {
            const hay = `${item.recipientEmail || ""} ${item.subject || ""} ${item.resendMessageId || ""} ${item.category || ""} ${item.recipientRole || ""} ${item.templateKey || ""} ${item.templateName || ""} ${item.lastError || ""}`.toLowerCase();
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
            openedAt: item.openedAt ? toIsoSafe(item.openedAt) : null,
            clickedAt: item.clickedAt ? toIsoSafe(item.clickedAt) : null,
            openCount: Number(item.openCount || 0),
            clickCount: Number(item.clickCount || 0),
            attachmentCount: Number(item.attachmentCount || 0),
            attachmentNames: Array.isArray(item.attachmentNames) ? item.attachmentNames : [],
            bounceInfo: item.bounceInfo || null,
            complaintInfo: item.complaintInfo || null,
            lastError: item.lastError || null,
            notificationId: item.notificationId || null,
            relatedPaymentId: item.relatedPaymentId || null,
            relatedSubscriptionId: item.relatedSubscriptionId || null,
            templateKey: item.templateKey || null,
            templateName:
              item.templateName ||
              (item.templateKey && SYSTEM_EMAIL_TEMPLATES_BY_ID[item.templateKey]?.name) ||
              null,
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

        const requestedTemplateId = clean(body.templateId || "", 100);
        let testTpl: EmailTemplateDefinition | null = null;
        if (requestedTemplateId) {
          const { templatesById } = await loadMergedTemplatesAndDefaults(db);
          testTpl = templatesById[requestedTemplateId] || null;
        }

        const nowLabel = new Date().toLocaleString("en-NG", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Africa/Lagos",
        });

        const tokenCtx = { recipientName: callerName, schoolName: "Jaystarbliss Partner Academy" };
        const templateParams = testTpl
          ? {
              title: interpolateTemplateTokens(testTpl.heading, tokenCtx),
              eyebrow: testTpl.eyebrow,
              layoutVariant: testTpl.layoutVariant,
              heroImageUrl: testTpl.heroImageUrl,
              heroImageAlt: testTpl.heroImageAlt,
              accentColor: testTpl.accentColor,
              previewText: interpolateTemplateTokens(testTpl.previewText || testTpl.subject, tokenCtx),
              greeting: interpolateTemplateTokens(testTpl.greeting, tokenCtx),
              messageLines: testTpl.bodyParagraphs.map((p) => interpolateTemplateTokens(p, tokenCtx)),
              highlightBox: testTpl.highlightBox || {
                title: "Test Preview Metadata",
                items: [
                  { label: "Template", value: testTpl.name },
                  { label: "Triggered By", value: callerEmail || callerUid },
                  { label: "Timestamp (Lagos)", value: nowLabel },
                ],
              },
              secondaryNote: testTpl.secondaryNote,
              cta: testTpl.ctaText
                ? {
                    text: testTpl.ctaText,
                    url: testTpl.ctaUrl || `${RESEND_CONFIG.publicAppUrl}/admin/notifications`,
                  }
                : undefined,
              footerNote: `${testTpl.footerNote} (Admin Preview Test)`,
            }
          : {
              title: "Jaystarbliss Studios Email System Verification",
              eyebrow: "SYSTEM VERIFICATION",
              layoutVariant: "transactional_minimal" as EmailLayoutVariant,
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
              footerNote:
                "Automated verification test sent from the Jaystarbliss Studios Admin Portal.",
            };

        const result = await sendResendEmail({
          to: requestedTo,
          subject: testTpl
            ? `[TEST] ${interpolateTemplateTokens(testTpl.subject, tokenCtx)}`
            : "Resend Email System Test — Jaystarbliss Studios",
          html: buildBrandedEmailHtml(templateParams),
          text: buildPlainTextEmail(templateParams),
          category: "test",
          recipientUid: callerUid,
          recipientRole: "admin",
          templateKey: testTpl?.id || "admin_test_email",
          templateName: testTpl?.name || "Admin Test Email",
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

      // =======================================================================
      // ACTION 6: LIST EMAIL TEMPLATES & AUTOMATED DEFAULTS
      // =======================================================================
      if (action === "list_templates") {
        const { templates, defaults } = await loadMergedTemplatesAndDefaults(db);
        return json(200, {
          success: true,
          templates,
          defaults,
          eventSlots: AUTOMATED_EMAIL_EVENT_SLOTS,
        });
      }

      // =======================================================================
      // ACTION 7: SAVE (CREATE / UPDATE / DUPLICATE) STRUCTURED EMAIL TEMPLATE
      // =======================================================================
      if (action === "save_template") {
        const rawTpl = body.template && typeof body.template === "object" ? body.template : body;
        const requestedId = clean(rawTpl.id || "", 80)
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, "_");
        const isExistingSystem = Boolean(requestedId && SYSTEM_EMAIL_TEMPLATES_BY_ID[requestedId]);
        const sysBase = isExistingSystem ? SYSTEM_EMAIL_TEMPLATES_BY_ID[requestedId] : null;

        if (sysBase?.lockedFromOverride) {
          return json(403, {
            error:
              "The Account Security & Password Reset template is protected by system policy and cannot be modified.",
          });
        }

        const name = clean(rawTpl.name || "", 120);
        const subject = clean(rawTpl.subject || "", 180);
        const heading = clean(rawTpl.heading || "", 180);
        if (!name || !subject || !heading) {
          return json(400, {
            error: "Template name, subject line, and main heading are required.",
          });
        }

        const rawCategory = clean(rawTpl.categoryGroup || "announcements", 40) as EmailTemplateCategoryGroup;
        const categoryGroup: EmailTemplateCategoryGroup = sysBase
          ? sysBase.categoryGroup
          : CATEGORY_GROUP_LABELS[rawCategory] && rawCategory !== "security"
          ? rawCategory
          : "announcements";

        const rawLayout = clean(rawTpl.layoutVariant || "editorial_hero", 40) as EmailLayoutVariant;
        const layoutVariant: EmailLayoutVariant = VALID_LAYOUT_VARIANTS.has(rawLayout)
          ? rawLayout
          : sysBase?.layoutVariant || "editorial_hero";

        const bodyParagraphs: string[] = Array.isArray(rawTpl.bodyParagraphs)
          ? rawTpl.bodyParagraphs.map((p: any) => clean(p, 1500)).filter(Boolean).slice(0, 10)
          : String(rawTpl.bodyText || "")
              .split(/\n+/)
              .map((p) => clean(p, 1500))
              .filter(Boolean)
              .slice(0, 10);

        if (bodyParagraphs.length === 0) {
          return json(400, { error: "Template must contain at least one body paragraph." });
        }

        const rawHeroUrl = clean(rawTpl.heroImageUrl || "", 600);
        let heroImageUrl: string | undefined;
        if (rawHeroUrl) {
          const safeHero = sanitizeEmailImageUrl(rawHeroUrl);
          if (!safeHero) {
            return json(400, {
              error: "Hero image URL must be a valid public HTTPS image link.",
            });
          }
          heroImageUrl = safeHero;
        }

        const templateId =
          requestedId ||
          `custom_${name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_|_$/g, "")
            .slice(0, 36)}_${randomUUID().slice(0, 6)}`;

        const existingSnap = await db.collection("emailTemplates").doc(templateId).get().catch(() => null);
        const prevVersion = existingSnap?.exists
          ? Number(existingSnap.data()?.version || sysBase?.version || 1)
          : sysBase?.version || 0;

        const nowIso = new Date().toISOString();
        const savedRecord: EmailTemplateDefinition = {
          id: templateId,
          ...(sysBase?.systemKey ? { systemKey: sysBase.systemKey } : {}),
          name,
          categoryGroup,
          categoryLabel: CATEGORY_GROUP_LABELS[categoryGroup],
          layoutVariant,
          recipientTypes: Array.isArray(rawTpl.recipientTypes)
            ? rawTpl.recipientTypes.map((r: any) => clean(r, 40)).filter(Boolean).slice(0, 6)
            : sysBase?.recipientTypes || ["All"],
          description: clean(rawTpl.description || sysBase?.description || "", 260),
          status: rawTpl.status === "DRAFT" ? "DRAFT" : "PUBLISHED",
          isSystem: Boolean(sysBase),
          version: prevVersion + 1,
          subject,
          previewText: clean(rawTpl.previewText || "", 180),
          eyebrow: clean(rawTpl.eyebrow || sysBase?.eyebrow || "JAYSTARBLISS STUDIOS", 60),
          heading,
          greeting: clean(rawTpl.greeting || "Dear {{recipientName}},", 120),
          bodyParagraphs,
          ...(heroImageUrl ? { heroImageUrl } : {}),
          ...(heroImageUrl ? { heroImageAlt: clean(rawTpl.heroImageAlt || name, 160) } : {}),
          accentColor: /^#[0-9a-fA-F]{6}$/.test(String(rawTpl.accentColor || ""))
            ? String(rawTpl.accentColor)
            : sysBase?.accentColor || "#B91C1C",
          ...(clean(rawTpl.ctaText || "", 80)
            ? {
                ctaText: clean(rawTpl.ctaText, 80),
                ctaUrl: clean(rawTpl.ctaUrl || "/portal", 240),
              }
            : {}),
          ...(clean(rawTpl.secondaryNote || "", 400)
            ? { secondaryNote: clean(rawTpl.secondaryNote, 400) }
            : {}),
          footerNote: clean(
            rawTpl.footerNote || sysBase?.footerNote || "Sent by Jaystarbliss Studios.",
            300
          ),
          updatedAt: nowIso,
          updatedBy: callerEmail || callerName,
        };

        // Prevent unpublishing a template that is currently active as an automated default
        if (savedRecord.status === "DRAFT") {
          const { defaults } = await loadMergedTemplatesAndDefaults(db);
          const inUseSlot = Object.entries(defaults).find(([, tplId]) => tplId === templateId);
          if (inUseSlot) {
            return json(400, {
              error: `Cannot set this template to Draft while it is the active default for "${inUseSlot[0]}". Reassign that default first.`,
            });
          }
        }

        await db.collection("emailTemplates").doc(templateId).set(savedRecord);
        await db
          .collection("adminAuditLogs")
          .add({
            action: "ADMIN_EMAIL_TEMPLATE_SAVED",
            actorUid: callerUid,
            actorEmail: callerEmail,
            actorName: callerName,
            templateId,
            templateName: savedRecord.name,
            version: savedRecord.version,
            status: savedRecord.status,
            createdAt: nowIso,
          })
          .catch(() => undefined);

        return json(200, {
          success: true,
          template: savedRecord,
        });
      }

      // =======================================================================
      // ACTION 8: SET TEMPLATE STATUS (PUBLISHED / DRAFT)
      // =======================================================================
      if (action === "set_template_status") {
        const templateId = clean(body.templateId || "", 100);
        const nextStatus = clean(body.status || "", 20).toUpperCase() === "DRAFT" ? "DRAFT" : "PUBLISHED";
        if (!templateId) {
          return json(400, { error: "templateId is required." });
        }
        const { templatesById, defaults } = await loadMergedTemplatesAndDefaults(db);
        const target = templatesById[templateId];
        if (!target) {
          return json(404, { error: "Template not found." });
        }
        if (target.lockedFromOverride) {
          return json(403, { error: "Protected security templates must remain Published." });
        }
        if (nextStatus === "DRAFT") {
          const inUseSlot = Object.entries(defaults).find(([, tplId]) => tplId === templateId);
          if (inUseSlot) {
            return json(400, {
              error: `This template is currently assigned as the default for "${inUseSlot[0]}". Choose another default first before moving it to Draft.`,
            });
          }
        }

        const updated: EmailTemplateDefinition = {
          ...target,
          status: nextStatus,
          version: (target.version || 1) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: callerEmail || callerName,
        };
        await db.collection("emailTemplates").doc(templateId).set(updated);
        return json(200, { success: true, template: updated });
      }

      // =======================================================================
      // ACTION 9: DELETE CUSTOM TEMPLATE (SYSTEM TEMPLATES ARE PROTECTED)
      // =======================================================================
      if (action === "delete_custom_template") {
        const templateId = clean(body.templateId || "", 100);
        if (!templateId) {
          return json(400, { error: "templateId is required." });
        }
        if (SYSTEM_EMAIL_TEMPLATES_BY_ID[templateId]) {
          return json(400, {
            error: "System email templates cannot be deleted. You may customize or duplicate them instead.",
          });
        }
        const { defaults } = await loadMergedTemplatesAndDefaults(db);
        const inUseSlot = Object.entries(defaults).find(([, tplId]) => tplId === templateId);
        if (inUseSlot) {
          return json(400, {
            error: `Cannot delete this template while it is assigned as the default for "${inUseSlot[0]}". Reassign that default first.`,
          });
        }
        const ref = db.collection("emailTemplates").doc(templateId) as any;
        if (typeof ref.delete === "function") {
          await ref.delete();
        } else {
          await ref.set({ deleted: true, status: "DRAFT", updatedAt: new Date().toISOString() }, { merge: true });
        }
        return json(200, { success: true, deletedId: templateId });
      }

      // =======================================================================
      // ACTION 10: SET AUTOMATED DEFAULT TEMPLATE FOR A WORKFLOW SLOT
      // =======================================================================
      if (action === "set_template_default") {
        const eventKey = clean(body.eventKey || "", 80) as SystemEmailTemplateId;
        const templateId = clean(body.templateId || "", 100);
        if (!eventKey || !templateId) {
          return json(400, { error: "eventKey and templateId are required." });
        }
        const { templatesById, defaults } = await loadMergedTemplatesAndDefaults(db);
        const candidate = templatesById[templateId];
        const validation = validateDefaultTemplateAssignment(eventKey, candidate);
        if (!validation.valid) {
          return json(400, { error: validation.reason || "Invalid template default assignment." });
        }

        const nextDefaults = { ...defaults, [eventKey]: templateId };
        const nowIso = new Date().toISOString();
        await db.collection("emailTemplateSettings").doc("defaults").set(
          {
            defaults: nextDefaults,
            updatedAt: nowIso,
            updatedBy: callerEmail || callerName,
          },
          { merge: true }
        );

        await db
          .collection("adminAuditLogs")
          .add({
            action: "ADMIN_EMAIL_DEFAULT_TEMPLATE_UPDATED",
            actorUid: callerUid,
            actorEmail: callerEmail,
            actorName: callerName,
            eventKey,
            templateId,
            templateName: candidate?.name || templateId,
            createdAt: nowIso,
          })
          .catch(() => undefined);

        return json(200, {
          success: true,
          eventKey,
          templateId,
          defaults: nextDefaults,
        });
      }

      // =======================================================================
      // ACTION 11: EMAIL REPORTING & ANALYTICS (REAL EMAIL DELIVERIES DATA)
      // =======================================================================
      if (action === "get_email_analytics") {
        const range = clean(body.range || "30d", 16).toLowerCase();
        const nowMs = Date.now();
        const daysMap: Record<string, number> = { "7d": 7, "30d": 30, "90d": 90 };
        const cutoffMs = daysMap[range] ? nowMs - daysMap[range] * 86400_000 : 0;

        const snap = await db.collection("emailDeliveries").limit(1000).get();
        const rawDocs = (snap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));

        const docs = rawDocs.filter((doc: any) => {
          if (!cutoffMs) return true;
          const ts = Date.parse(toIsoSafe(doc.createdAt || doc.lastAttemptAt));
          return !Number.isNaN(ts) && ts >= cutoffMs;
        });

        const totals = {
          total: docs.length,
          accepted: 0,
          sent: 0,
          delivered: 0,
          delayed: 0,
          failed: 0,
          bounced: 0,
          complained: 0,
          suppressed: 0,
          skippedNoEmail: 0,
          deferredQuota: 0,
          rateLimited: 0,
          retriedCount: 0,
          openedCount: 0,
          clickedCount: 0,
          openTrackingObserved: false,
          clickTrackingObserved: false,
        };

        const categoryMap = new Map<
          string,
          { category: string; total: number; accepted: number; delivered: number; failed: number; bounced: number }
        >();
        const templateMap = new Map<
          string,
          { templateKey: string; templateName: string; total: number; accepted: number; delivered: number; failed: number }
        >();
        const reasonMap = new Map<string, number>();
        const dailyMap = new Map<string, { date: string; accepted: number; delivered: number; failed: number }>();

        for (const item of docs) {
          const st = String(item.status || "").toUpperCase();
          const isAcceptedOrBetter = ["ACCEPTED", "SENT", "DELIVERED", "DELAYED"].includes(st);
          const isFailedLike = ["FAILED", "BOUNCED", "COMPLAINED"].includes(st);

          if (st === "ACCEPTED") totals.accepted += 1;
          else if (st === "SENT") totals.sent += 1;
          else if (st === "DELIVERED") totals.delivered += 1;
          else if (st === "DELAYED") totals.delayed += 1;
          else if (st === "FAILED") totals.failed += 1;
          else if (st === "BOUNCED") totals.bounced += 1;
          else if (st === "COMPLAINED") totals.complained += 1;
          else if (st === "SUPPRESSED") totals.suppressed += 1;
          else if (st === "SKIPPED_NO_EMAIL") totals.skippedNoEmail += 1;
          else if (st === "DEFERRED_QUOTA") totals.deferredQuota += 1;
          else if (st === "RATE_LIMITED") totals.rateLimited += 1;

          if (Number(item.attemptCount || 0) > 1) totals.retriedCount += 1;
          if (Number(item.openCount || 0) > 0 || item.openedAt) {
            totals.openedCount += 1;
            totals.openTrackingObserved = true;
          }
          if (Number(item.clickCount || 0) > 0 || item.clickedAt) {
            totals.clickedCount += 1;
            totals.clickTrackingObserved = true;
          }

          // Category bucket
          const cat = String(item.category || "general_broadcast").toLowerCase();
          const catEntry = categoryMap.get(cat) || {
            category: cat,
            total: 0,
            accepted: 0,
            delivered: 0,
            failed: 0,
            bounced: 0,
          };
          catEntry.total += 1;
          if (isAcceptedOrBetter) catEntry.accepted += 1;
          if (st === "DELIVERED") catEntry.delivered += 1;
          if (st === "FAILED") catEntry.failed += 1;
          if (st === "BOUNCED" || st === "COMPLAINED") catEntry.bounced += 1;
          categoryMap.set(cat, catEntry);

          // Template bucket
          const tplKey = String(item.templateKey || "unspecified");
          const tplName =
            item.templateName ||
            SYSTEM_EMAIL_TEMPLATES_BY_ID[tplKey]?.name ||
            tplKey.replace(/_/g, " ");
          const tplEntry = templateMap.get(tplKey) || {
            templateKey: tplKey,
            templateName: tplName,
            total: 0,
            accepted: 0,
            delivered: 0,
            failed: 0,
          };
          tplEntry.total += 1;
          if (isAcceptedOrBetter) tplEntry.accepted += 1;
          if (st === "DELIVERED") tplEntry.delivered += 1;
          if (isFailedLike) tplEntry.failed += 1;
          templateMap.set(tplKey, tplEntry);

          // Failure / bounce reasons
          if (isFailedLike || st === "SUPPRESSED") {
            const rawReason = clean(
              item.lastError ||
                (typeof item.bounceInfo === "object" ? item.bounceInfo?.message : item.bounceInfo) ||
                st,
              120
            );
            reasonMap.set(rawReason, (reasonMap.get(rawReason) || 0) + 1);
          }

          // Daily time series
          const iso = toIsoSafe(item.createdAt || item.lastAttemptAt);
          const dateKey = iso.slice(0, 10);
          if (dateKey && dateKey !== "1970-01-01") {
            const day = dailyMap.get(dateKey) || {
              date: dateKey,
              accepted: 0,
              delivered: 0,
              failed: 0,
            };
            if (isAcceptedOrBetter) day.accepted += 1;
            if (st === "DELIVERED") day.delivered += 1;
            if (isFailedLike) day.failed += 1;
            dailyMap.set(dateKey, day);
          }
        }

        const byCategory = Array.from(categoryMap.values()).sort((a, b) => b.total - a.total);
        const byTemplate = Array.from(templateMap.values())
          .sort((a, b) => b.total - a.total)
          .slice(0, 12);
        const failureReasons = Array.from(reasonMap.entries())
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8);
        const dailySeries = Array.from(dailyMap.values())
          .sort((a, b) => a.date.localeCompare(b.date))
          .slice(-30);

        return json(200, {
          success: true,
          range,
          totals,
          byCategory,
          byTemplate,
          failureReasons,
          dailySeries,
        });
      }

      // =======================================================================
      // ACTION 12: EMAIL QUOTA & OPERATIONS OVERVIEW (LIVE USAGE + FORECAST)
      // =======================================================================
      if (action === "get_email_quota_overview") {
        const now = new Date();
        const currentMonthKey = getMonthKeyUtc(now);
        const todayKey = getDayKeyUtc(now);

        const [config, currentMonthUsage, usageHistorySnap, subsSnap] = await Promise.all([
          loadEmailQuotaConfig(db),
          loadMonthlyEmailUsage(db, currentMonthKey),
          db.collection("emailMonthlyUsage").limit(12).get().catch(() => ({ docs: [] })),
          db.collection("billingSubscriptions").limit(500).get().catch(() => ({ docs: [] })),
        ]);

        const history = (usageHistorySnap.docs || [])
          .map((d: any) => ({ monthKey: d.id, ...(d.data() || {}) }))
          .sort((a: any, b: any) => String(b.monthKey || "").localeCompare(String(a.monthKey || "")))
          .slice(0, 6);

        // Estimate upcoming 7-day scheduled billing reminders from active subscriptions
        const nowMs = now.getTime();
        const in14DaysMs = nowMs + 14 * 86400_000;
        let upcoming7DayRemindersEstimate = 0;
        for (const d of subsSnap.docs || []) {
          const s = d.data() || {};
          const st = String(s.status || "").toUpperCase();
          if (["CANCELLED", "ARCHIVED", "COMPLETED", "FREE_EXEMPT", "WAIVED"].includes(st)) continue;
          const dueMs = Date.parse(toIsoSafe(s.nextDueDate || s.dueDate));
          if (!Number.isNaN(dueMs) && dueMs >= nowMs - 7 * 86400_000 && dueMs <= in14DaysMs) {
            upcoming7DayRemindersEstimate += 1;
          }
        }

        const topTriggers = Object.entries(currentMonthUsage.byTrigger || {})
          .map(([trigger, count]) => ({ trigger, count: Number(count || 0) }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 10);

        const monthlyUsed = Number(currentMonthUsage.totalSent || 0);
        const dailyUsed = Number(currentMonthUsage.byDay?.[todayKey] || 0);
        const remainingAllowance =
          config.monthlyLimit !== null ? Math.max(0, config.monthlyLimit - monthlyUsed) : null;
        const usagePercent =
          config.monthlyLimit !== null && config.monthlyLimit > 0
            ? Math.min(100, Math.round((monthlyUsed / config.monthlyLimit) * 1000) / 10)
            : null;

        const senderInfo = getVerifiedEmailFrom();

        return json(200, {
          success: true,
          currentMonthKey,
          todayKey,
          config,
          currentMonthUsage,
          dailyUsed,
          monthlyUsed,
          remainingAllowance,
          usagePercent,
          upcoming7DayRemindersEstimate,
          topTriggers,
          history,
          priorityMeta: EMAIL_PRIORITY_META,
          resendConfigured: Boolean(getResendApiKey()),
          verifiedSenderConfigured: Boolean(senderInfo.from && !senderInfo.error),
          verifiedSenderAddress: senderInfo.from || null,
          providerPlanVerified: Boolean(config.providerPlanVerified),
        });
      }

      // =======================================================================
      // ACTION 13: SAVE EMAIL QUOTA POLICY & KILL-SWITCH (ADMIN ONLY)
      // =======================================================================
      if (action === "save_email_quota_config") {
        const incoming = body.config && typeof body.config === "object" ? body.config : body;
        const normalized = normalizeEmailQuotaConfig({
          monthlyLimit: incoming.monthlyLimit,
          dailyLimit: incoming.dailyLimit,
          providerPlanVerified: Boolean(incoming.providerPlanVerified),
          providerPlanName: clean(incoming.providerPlanName || "", 120),
          warningThresholds: incoming.warningThresholds,
          autoDeferAtPercent: incoming.autoDeferAtPercent,
          suspendOptionalEmails: Boolean(incoming.suspendOptionalEmails),
          categoryBudgets: incoming.categoryBudgets,
          adminAlertEmails: incoming.adminAlertEmails,
        });

        const saved = await saveEmailQuotaConfig(
          db,
          normalized,
          { email: callerEmail || callerName, uid: callerUid }
        );

        await db
          .collection("adminAuditLogs")
          .add({
            action: "ADMIN_EMAIL_QUOTA_POLICY_UPDATED",
            actorUid: callerUid,
            actorEmail: callerEmail,
            actorName: callerName,
            monthlyLimit: saved.monthlyLimit,
            dailyLimit: saved.dailyLimit,
            providerPlanVerified: saved.providerPlanVerified,
            suspendOptionalEmails: saved.suspendOptionalEmails,
            warningThresholds: saved.warningThresholds,
            autoDeferAtPercent: saved.autoDeferAtPercent,
            createdAt: new Date().toISOString(),
          })
          .catch(() => undefined);

        return json(200, {
          success: true,
          config: saved,
          message: "Email quota policy saved.",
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
