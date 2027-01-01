import { createHash, randomUUID } from "node:crypto";
import { adminDb, hasAdminDb } from "./firebase-admin.ts";
import {
  type DeliveryChannelPreference,
  type EmailCategory,
  type EmailDeliveryStatus,
  evaluateNotificationDeliveryPolicy,
  getPriorityForEmailCategory,
  isRetryableResendStatus,
  resolveEmailCategory,
  type UserCommunicationPreferences,
} from "./notification-policy.ts";
import {
  type EmailLayoutVariant,
  type EmailTemplateDefinition,
  type SystemEmailTemplateId,
  renderJaystarblissEmailHtml,
  renderJaystarblissEmailText,
  resolveEffectiveTemplateForEvent,
  resolveJaystarblissLogoUrl,
  SYSTEM_EMAIL_TEMPLATES_BY_ID,
} from "./email-templates.ts";
import {
  validateDeliverableRecipientEmail,
  resolveDeliverableEmail,
  isSyntheticOrPlaceholderEmail,
} from "./email-recipient-resolver.ts";
import {
  type EmailPriority,
  evaluateQuotaForSend,
  getDayKeyUtc,
  getMonthKeyUtc,
  isProviderQuotaExhaustedError,
  loadEmailQuotaConfig,
  loadMonthlyEmailUsage,
  recordMonthlyEmailUsageOutcome,
} from "./email-quota.ts";
import {
  evaluateScheduleNotificationEligibility,
  formatScheduleNotificationContent,
  type ScheduleNotificationKind,
} from "./schedule-notification-helper.ts";

export { resolveDeliverableEmail, isSyntheticOrPlaceholderEmail };

const CANONICAL_APP_URL = "https://jaystarblissstudios.com";

function resolvePublicAppUrl(): string {
  const raw = String(process.env.PUBLIC_APP_URL || process.env.URL || CANONICAL_APP_URL).trim();
  return raw.replace(/\/+$/, "") || CANONICAL_APP_URL;
}

export function getResendApiKey(): string {
  return String(process.env.RESEND_API_KEY || "").trim();
}

export function getReplyToEmail(): string {
  return String(process.env.EMAIL_REPLY_TO || "jaystarblissstudios@gmail.com").trim();
}

/**
 * Validates and resolves the verified sender identity from `EMAIL_FROM`.
 * NEVER falls back to `onboarding@resend.dev`.
 */
export function getVerifiedEmailFrom(): { from: string | null; error?: string } {
  const raw = String(process.env.EMAIL_FROM || "").trim();
  if (!raw) {
    return {
      from: null,
      error:
        "EMAIL_FROM is not configured. Set EMAIL_FROM to a verified Jaystarbliss Studios sender address (e.g. Jaystarbliss Studios <noreply@jaystarblissstudios.com>).",
    };
  }
  const lowered = raw.toLowerCase();
  if (lowered.includes("onboarding@resend.dev")) {
    return {
      from: null,
      error:
        "EMAIL_FROM cannot use Resend's sandbox sender (onboarding@resend.dev). Configure a verified domain sender address.",
    };
  }
  // Extract address inside <...> or bare address
  const angleMatch = raw.match(/<([^>]+)>/);
  const addr = (angleMatch ? angleMatch[1] : raw).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
    return {
      from: null,
      error: "EMAIL_FROM does not contain a valid sender email address.",
    };
  }
  return { from: raw };
}

/**
 * Dynamic configuration facade preserving backward compatibility for all callers
 * while reading environment variables live at runtime (never caching stale values
 * or falling back to onboarding@resend.dev).
 */
export const RESEND_CONFIG = {
  get defaultFrom(): string {
    return getVerifiedEmailFrom().from || "";
  },
  get supportEmail(): string {
    return getReplyToEmail();
  },
  get platformAdminEmail(): string {
    return String(
      process.env.BILLING_ADMIN_EMAIL ||
        process.env.PLATFORM_ADMIN_EMAIL ||
        "jstarblissstudios@gmail.com"
    ).trim();
  },
  get billingTestAdminEmail(): string {
    return String(process.env.BILLING_TEST_ADMIN_EMAIL || "johnrufai@gmail.com").trim();
  },
  get publicAppUrl(): string {
    return resolvePublicAppUrl();
  },
  get portalUrl(): string {
    return `${resolvePublicAppUrl()}/portal`;
  },
  brandName: "Jaystarbliss Studios",
  brandColor: "#dc2626", // Brand Red 600
  brandDark: "#0f172a", // Slate 900
};

export interface EmailValidationResult {
  valid: boolean;
  normalized: string | null;
  reason?: string;
}

/**
 * Strictly validates recipient email addresses and rejects placeholders,
 * `.local` and `*.firebaseapp.com` synthetic student login identities, and malformed addresses.
 * Delegates to the single canonical validator in `email-recipient-resolver.ts`.
 */
export function validateRecipientEmail(raw: unknown): EmailValidationResult {
  const checked = validateDeliverableRecipientEmail(raw);
  return {
    valid: checked.valid,
    normalized: checked.normalized,
    reason: checked.reason,
  };
}

export function isDeliverableEmail(raw: unknown): boolean {
  return validateRecipientEmail(raw).valid;
}

/**
 * Converts a Firebase Auth `generatePasswordResetLink()` URL into a branded
 * Jaystarbliss Studios `/reset-password?mode=resetPassword&oobCode=...` URL so
 * users complete password resets on the branded website while keeping Firebase
 * Auth `verifyPasswordResetCode` / `confirmPasswordReset` security intact.
 *
 * Falls back safely to the original Firebase action link if `oobCode` cannot be extracted.
 */
export function buildBrandedPasswordResetUrl(
  firebaseActionLink: string,
  publicAppUrl?: string
): string {
  const raw = String(firebaseActionLink || "").trim();
  if (!raw) return raw;
  try {
    const parsed = new URL(raw);
    const oobCode = parsed.searchParams.get("oobCode");
    if (!oobCode) return raw;
    const mode = parsed.searchParams.get("mode") || "resetPassword";
    const lang = parsed.searchParams.get("lang");
    const base = String(publicAppUrl || resolvePublicAppUrl()).replace(/\/+$/, "");
    const branded = new URL(`${base}/reset-password`);
    branded.searchParams.set("mode", mode);
    branded.searchParams.set("oobCode", oobCode);
    if (lang) branded.searchParams.set("lang", lang);
    return branded.toString();
  } catch {
    return raw;
  }
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeSafeUrl(raw: unknown): string {
  const str = String(raw ?? "").trim();
  if (!str) return `${resolvePublicAppUrl()}/portal`;
  if (str.startsWith("/")) {
    return `${resolvePublicAppUrl()}${str}`;
  }
  try {
    const parsed = new URL(str);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Fall back to canonical portal URL
  }
  return `${resolvePublicAppUrl()}/portal`;
}

export function normalizeSuppressionKey(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

function buildDeliveryDocId(idempotencyKey?: string): string {
  if (idempotencyKey && idempotencyKey.trim()) {
    const hash = createHash("sha256").update(idempotencyKey.trim()).digest("hex").slice(0, 32);
    return `ed_${hash}`;
  }
  return `ed_${randomUUID().replace(/-/g, "")}`;
}

export interface EmailDeliveryDbLike {
  collection: (name: string) => any;
}

export interface EmailAttachmentInput {
  filename: string;
  /** Base64-encoded file content (without data: URI prefix) */
  content: string;
  contentType?: string;
}

export const ALLOWED_EMAIL_ATTACHMENT_MIME_TYPES = new Set([
  "application/pdf",
  "text/csv",
  "image/png",
  "image/jpeg",
]);

export const MAX_EMAIL_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB per attachment
export const MAX_EMAIL_ATTACHMENTS_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MB total
export const MAX_EMAIL_ATTACHMENTS_COUNT = 3;

export function sanitizeAttachmentFilename(raw: unknown): string {
  const cleaned = String(raw || "attachment.pdf")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\.\.+/g, ".")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
  return (cleaned || "attachment.pdf").slice(0, 140);
}

export function validateEmailAttachments(
  attachments?: EmailAttachmentInput[] | null
): {
  valid: boolean;
  sanitized: Array<{ filename: string; content: string; content_type?: string }>;
  names: string[];
  error?: string;
} {
  if (!attachments || attachments.length === 0) {
    return { valid: true, sanitized: [], names: [] };
  }
  if (attachments.length > MAX_EMAIL_ATTACHMENTS_COUNT) {
    return {
      valid: false,
      sanitized: [],
      names: [],
      error: `Maximum of ${MAX_EMAIL_ATTACHMENTS_COUNT} attachments allowed per email.`,
    };
  }

  let totalBytes = 0;
  const sanitized: Array<{ filename: string; content: string; content_type?: string }> = [];
  const names: string[] = [];

  for (const att of attachments) {
    const filename = sanitizeAttachmentFilename(att?.filename);
    const mime = String(att?.contentType || "application/pdf").trim().toLowerCase();
    if (!ALLOWED_EMAIL_ATTACHMENT_MIME_TYPES.has(mime)) {
      return {
        valid: false,
        sanitized: [],
        names: [],
        error: `Unsupported attachment MIME type (${mime}). Allowed: PDF, CSV, PNG, JPEG.`,
      };
    }

    const rawContent = String(att?.content || "").trim().replace(/^data:[^;]+;base64,/, "");
    if (!rawContent || !/^[A-Za-z0-9+/=\r\n]+$/.test(rawContent)) {
      return {
        valid: false,
        sanitized: [],
        names: [],
        error: `Attachment "${filename}" must provide valid base64 content.`,
      };
    }

    const decodedBytes = Buffer.byteLength(rawContent, "base64");
    if (decodedBytes <= 0) {
      return {
        valid: false,
        sanitized: [],
        names: [],
        error: `Attachment "${filename}" is empty.`,
      };
    }
    if (decodedBytes > MAX_EMAIL_ATTACHMENT_BYTES) {
      return {
        valid: false,
        sanitized: [],
        names: [],
        error: `Attachment "${filename}" exceeds the 5 MB per-file limit.`,
      };
    }

    totalBytes += decodedBytes;
    if (totalBytes > MAX_EMAIL_ATTACHMENTS_TOTAL_BYTES) {
      return {
        valid: false,
        sanitized: [],
        names: [],
        error: "Combined attachments exceed the 10 MB total email limit.",
      };
    }

    sanitized.push({
      filename,
      content: rawContent.replace(/\s+/g, ""),
      content_type: mime,
    });
    names.push(filename);
  }

  return { valid: true, sanitized, names };
}

export interface RetrySafeTemplateData {
  template: "branded_notice" | "programme_admission" | "payment_receipt" | "payment_failed" | "direct_message";
  title: string;
  previewText?: string;
  eyebrow?: string;
  priority?: "normal" | "high" | "urgent";
  layoutVariant?: EmailLayoutVariant;
  heroImageUrl?: string;
  heroImageAlt?: string;
  accentColor?: string;
  statusTone?: "neutral" | "success" | "warning" | "danger" | "info";
  greeting?: string;
  messageLines: string[];
  highlightBox?: {
    title: string;
    items: Array<{ label: string; value: string }>;
  };
  cta?: {
    text: string;
    url: string;
  };
  secondaryNote?: string;
  footerNote?: string;
}

export interface SendEmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
  /** Validated optional file attachments (PDF, CSV, PNG, JPEG — max 5 MB each / 10 MB total). Never persisted raw in Firestore. */
  attachments?: EmailAttachmentInput[] | null;
  /** Tracking & policy metadata */
  category?: EmailCategory | string;
  /** Operational quota priority override (defaults to category's canonical P0-P4 priority) */
  priority?: EmailPriority;
  /** Bypass quota checks only for internal quota-warning alerts or explicit operator overrides */
  bypassQuotaCheck?: boolean;
  recipientUid?: string | null;
  recipientRole?: string | null;
  notificationId?: string | null;
  eventId?: string | null;
  relatedPaymentId?: string | null;
  relatedSubscriptionId?: string | null;
  relatedReportId?: string | null;
  relatedAdmissionId?: string | null;
  idempotencyKey?: string | null;
  templateKey?: string | null;
  templateName?: string | null;
  containsSensitiveCredentials?: boolean;
  retryTemplateData?: RetrySafeTemplateData | null;
  /** Skip checking `emailSuppressions` only for explicit administrative overrides (never for bounces/complaints in normal flow) */
  ignoreSuppression?: boolean;
  /** Skip Firestore tracking (e.g. unit testing pure transport) */
  skipTracking?: boolean;
  /** Internal / testing overrides */
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
  maxTransientRetries?: number;
  retryBaseDelayMs?: number;
  existingDeliveryId?: string;
}

export interface EmailSendResult {
  /** Backward-compatible flag: true ONLY when Resend accepted the message (or idempotently already accepted/delivered). */
  success: boolean;
  /** Explicit Resend acceptance flag — distinct from confirmed DELIVERED webhook status. */
  accepted: boolean;
  /** Backward-compatible Resend message ID. */
  id?: string;
  resendMessageId?: string | null;
  deliveryId?: string | null;
  status: EmailDeliveryStatus;
  recipient: string;
  category: EmailCategory;
  priority?: EmailPriority;
  error?: string;
  quotaDeferReason?: string;
  quotaExhausted?: boolean;
  retryable?: boolean;
  deduplicated?: boolean;
  attemptCount?: number;
}

export interface BrandedEmailTemplateParams {
  title: string;
  previewText?: string;
  eyebrow?: string;
  priority?: "normal" | "high" | "urgent";
  layoutVariant?: EmailLayoutVariant;
  heroImageUrl?: string;
  heroImageAlt?: string;
  accentColor?: string;
  statusTone?: "neutral" | "success" | "warning" | "danger" | "info";
  greeting?: string;
  messageLines: string[];
  highlightBox?: {
    title: string;
    items: Array<{ label: string; value: string }>;
  };
  cta?: {
    text: string;
    url: string;
  };
  secondaryNote?: string;
  footerNote?: string;
  unsubscribeUrl?: string;
}

/**
 * Loads admin-configured automated template defaults and custom published templates
 * safely from Firestore. Falls back gracefully to system templates on any lookup miss.
 */
export async function resolveAdminConfiguredTemplate(
  eventKey: SystemEmailTemplateId,
  dbOverride?: EmailDeliveryDbLike | null
): Promise<EmailTemplateDefinition> {
  const fallback =
    SYSTEM_EMAIL_TEMPLATES_BY_ID[eventKey] ||
    SYSTEM_EMAIL_TEMPLATES_BY_ID.general_announcement;
  const db = dbOverride !== undefined ? dbOverride : hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null;
  if (!db) return fallback;

  try {
    const defaultsSnap = await db.collection("emailTemplateSettings").doc("defaults").get();
    const defaultsMap = (defaultsSnap?.exists ? defaultsSnap.data()?.defaults : null) as
      | Record<string, string>
      | null;
    const assignedId = defaultsMap?.[eventKey];
    if (!assignedId) return fallback;

    const storedTemplates: Record<string, EmailTemplateDefinition> = {};
    if (SYSTEM_EMAIL_TEMPLATES_BY_ID[assignedId]) {
      // Check if admin edited a system template override in Firestore
      const overrideSnap = await db.collection("emailTemplates").doc(assignedId).get();
      if (overrideSnap?.exists) {
        storedTemplates[assignedId] = {
          ...SYSTEM_EMAIL_TEMPLATES_BY_ID[assignedId],
          ...(overrideSnap.data() || {}),
          id: assignedId,
        } as EmailTemplateDefinition;
      }
    } else {
      const customSnap = await db.collection("emailTemplates").doc(assignedId).get();
      if (customSnap?.exists) {
        storedTemplates[assignedId] = {
          ...(customSnap.data() || {}),
          id: assignedId,
        } as EmailTemplateDefinition;
      }
    }

    return resolveEffectiveTemplateForEvent(eventKey, defaultsMap, storedTemplates);
  } catch {
    return fallback;
  }
}

/**
 * Generates a responsive, accessible, Jaystarbliss Studios branded HTML email
 * using the central 21-template design system, real hosted logo, and strict HTML escaping.
 */
export function buildBrandedEmailHtml(params: BrandedEmailTemplateParams): string {
  const publicAppUrl = resolvePublicAppUrl();
  return renderJaystarblissEmailHtml({
    title: params.title,
    previewText: params.previewText,
    eyebrow: params.eyebrow,
    priority: params.priority,
    layoutVariant: params.layoutVariant || "editorial_hero",
    heroImageUrl: params.heroImageUrl,
    heroImageAlt: params.heroImageAlt,
    accentColor: params.accentColor,
    statusTone: params.statusTone,
    greeting: params.greeting,
    messageLines: params.messageLines,
    highlightBox: params.highlightBox,
    cta: params.cta
      ? {
          text: params.cta.text,
          url: sanitizeSafeUrl(params.cta.url),
        }
      : undefined,
    secondaryNote: params.secondaryNote,
    footerNote: params.footerNote,
    publicAppUrl,
    logoUrl: resolveJaystarblissLogoUrl(publicAppUrl),
    supportEmail: getReplyToEmail(),
    unsubscribeUrl: params.unsubscribeUrl,
  });
}
export function buildPlainTextEmail(params: BrandedEmailTemplateParams): string {
  const publicAppUrl = resolvePublicAppUrl();
  return renderJaystarblissEmailText({
    title: params.title,
    previewText: params.previewText,
    eyebrow: params.eyebrow,
    priority: params.priority,
    layoutVariant: params.layoutVariant,
    greeting: params.greeting,
    messageLines: params.messageLines,
    highlightBox: params.highlightBox,
    cta: params.cta
      ? {
          text: params.cta.text,
          url: sanitizeSafeUrl(params.cta.url),
        }
      : undefined,
    secondaryNote: params.secondaryNote,
    footerNote: params.footerNote,
    publicAppUrl,
    supportEmail: getReplyToEmail(),
  });
}

function getDbForTracking(options: SendEmailOptions): EmailDeliveryDbLike | null {
  if (options.skipTracking) return null;
  if (options.dbOverride !== undefined) return options.dbOverride;
  return hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null;
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSafeDeliveryMetadata(params: {
  deliveryId: string;
  recipientEmail: string;
  recipientUid?: string | null;
  recipientRole?: string | null;
  category: EmailCategory;
  priority?: EmailPriority;
  subject: string;
  status: EmailDeliveryStatus;
  attemptCount: number;
  nowIso: string;
  notificationId?: string | null;
  eventId?: string | null;
  relatedPaymentId?: string | null;
  relatedSubscriptionId?: string | null;
  relatedReportId?: string | null;
  relatedAdmissionId?: string | null;
  idempotencyKey?: string | null;
  templateKey?: string | null;
  templateName?: string | null;
  attachmentNames?: string[];
  containsSensitiveCredentials?: boolean;
  retryable: boolean;
  retryTemplateData?: RetrySafeTemplateData | null;
  resendMessageId?: string | null;
  lastError?: string | null;
  quotaDeferReason?: string | null;
  acceptedAt?: string | null;
}) {
  // NEVER store passwords, reset links, temp credentials, API keys, raw attachments, or full raw HTML bodies
  const safeRetryPayload =
    params.containsSensitiveCredentials || params.category === "account_security"
      ? null
      : params.retryTemplateData || null;

  return {
    deliveryId: params.deliveryId,
    recipientUid: params.recipientUid || null,
    recipientEmail: params.recipientEmail,
    recipientRole: params.recipientRole || null,
    category: params.category,
    priority: params.priority ?? getPriorityForEmailCategory(params.category),
    subject: String(params.subject || "").slice(0, 240),
    provider: "resend",
    resendMessageId: params.resendMessageId || null,
    status: params.status,
    attemptCount: params.attemptCount,
    lastAttemptAt: params.nowIso,
    acceptedAt: params.acceptedAt || null,
    deliveredAt: null,
    bounceInfo: null,
    complaintInfo: null,
    lastError: params.lastError ? String(params.lastError).slice(0, 500) : null,
    quotaDeferReason: params.quotaDeferReason || null,
    notificationId: params.notificationId || null,
    eventId: params.eventId || null,
    relatedPaymentId: params.relatedPaymentId || null,
    relatedSubscriptionId: params.relatedSubscriptionId || null,
    relatedReportId: params.relatedReportId || null,
    relatedAdmissionId: params.relatedAdmissionId || null,
    idempotencyKey: params.idempotencyKey || null,
    templateKey: params.templateKey || null,
    templateName: params.templateName || null,
    attachmentCount: params.attachmentNames ? params.attachmentNames.length : 0,
    attachmentNames: params.attachmentNames && params.attachmentNames.length > 0 ? params.attachmentNames : [],
    containsSensitiveCredentials: Boolean(
      params.containsSensitiveCredentials || params.category === "account_security"
    ),
    retryable: params.retryable,
    retryTemplateData: safeRetryPayload,
    updatedAt: params.nowIso,
  };
}

/**
 * Emits a deduplicated portal notification (and optional high-priority alert email)
 * to platform admins when monthly Resend quota crosses a warning threshold or hits
 * a hard provider limit. Never loops recursively because `bypassQuotaCheck: true`.
 */
async function emitQuotaAdminAlert(params: {
  db: EmailDeliveryDbLike;
  monthKey: string;
  alertKey: string;
  title: string;
  message: string;
  sendAlertEmail: boolean;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  try {
    const alertDocId = `quota_alert_${params.alertKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const alertRef = params.db.collection("adminAuditLogs").doc(alertDocId);
    const existing = await alertRef.get().catch(() => null);
    if (existing?.exists) return;

    const nowIso = new Date().toISOString();
    await alertRef
      .set(
        {
          type: "EMAIL_QUOTA_ALERT",
          monthKey: params.monthKey,
          alertKey: params.alertKey,
          title: params.title,
          message: params.message,
          createdAt: nowIso,
        },
        { merge: true }
      )
      .catch(() => undefined);

    // Create portal notification for primary admin audit visibility
    await params.db
      .collection("notifications")
      .doc(`notif_${alertDocId}`)
      .set(
        {
          recipientId: "admin",
          recipientRole: "admin",
          title: params.title,
          message: params.message,
          type: "EMAIL_QUOTA_ALERT",
          category: "admin_notice",
          read: false,
          actionUrl: "/admin/notifications",
          createdAt: nowIso,
        },
        { merge: true }
      )
      .catch(() => undefined);

    if (params.sendAlertEmail && getResendApiKey() && getVerifiedEmailFrom().from) {
      const primaryAdmin = RESEND_CONFIG.platformAdminEmail;
      if (isDeliverableEmail(primaryAdmin)) {
        const templateParams: BrandedEmailTemplateParams = {
          title: params.title,
          eyebrow: "EMAIL QUOTA ALERT",
          layoutVariant: "transactional_minimal",
          statusTone: "warning",
          accentColor: "#B91C1C",
          previewText: params.message.slice(0, 120),
          greeting: "Hello Platform Administrator,",
          messageLines: [params.message],
          cta: {
            text: "Open Email Quota & Operations",
            url: sanitizeSafeUrl("/admin/notifications"),
          },
          footerNote: "Automated Resend quota safeguard from Jaystarbliss Studios.",
        };
        await sendResendEmail({
          to: primaryAdmin,
          subject: `[Jaystarbliss Email Quota] ${params.title}`,
          html: buildBrandedEmailHtml(templateParams),
          text: buildPlainTextEmail(templateParams),
          category: "operational",
          priority: 0,
          bypassQuotaCheck: true,
          idempotencyKey: `quota_alert_email_${params.alertKey}`,
          templateKey: "email_quota_alert",
          fetchImpl: params.fetchImpl,
          dbOverride: params.db,
        }).catch(() => undefined);
      }
    }
  } catch {
    // Quota alerting must never break primary email flow
  }
}

/**
 * Core Resend transactional email dispatcher with:
 *  - Verified sender enforcement (no `onboarding@resend.dev` fallback)
 *  - Strict recipient validation (rejects `.local`, invalid, placeholder emails)
 *  - Suppression check (`emailSuppressions`)
 *  - Per-event idempotency (`Idempotency-Key` header + Firestore `emailDeliveries` dedup)
 *  - Transient-only exponential backoff retry (never retries 4xx/permanent errors)
 *  - Safe Firestore `emailDeliveries` lifecycle persistence
 */
export async function sendResendEmail(options: SendEmailOptions): Promise<EmailSendResult> {
  const category = resolveEmailCategory(options.category, options.templateKey);
  const priority: EmailPriority = options.priority ?? getPriorityForEmailCategory(category);
  const rawRecipient = Array.isArray(options.to) ? options.to[0] || "" : options.to || "";
  const validation = validateRecipientEmail(rawRecipient);
  const db = getDbForTracking(options);
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const idempotencyKey = options.idempotencyKey ? String(options.idempotencyKey).trim() : null;
  const deliveryId = options.existingDeliveryId || buildDeliveryDocId(idempotencyKey || undefined);

  // 1. Reject invalid / placeholder / synthetic `.local` & `*.firebaseapp.com` email addresses
  if (!validation.valid || !validation.normalized) {
    const errorMsg = validation.reason || "Recipient has no valid email address.";
    if (db) {
      await db
        .collection("emailDeliveries")
        .doc(deliveryId)
        .set(
          {
            ...buildSafeDeliveryMetadata({
              deliveryId,
              recipientEmail: String(rawRecipient || "").trim().toLowerCase(),
              recipientUid: options.recipientUid,
              recipientRole: options.recipientRole,
              category,
              priority,
              subject: options.subject,
              status: "SKIPPED_NO_EMAIL",
              attemptCount: 0,
              nowIso,
              notificationId: options.notificationId,
              eventId: options.eventId,
              relatedPaymentId: options.relatedPaymentId,
              relatedSubscriptionId: options.relatedSubscriptionId,
              relatedReportId: options.relatedReportId,
              relatedAdmissionId: options.relatedAdmissionId,
              idempotencyKey,
              templateKey: options.templateKey,
              containsSensitiveCredentials: options.containsSensitiveCredentials,
              retryable: false,
              retryTemplateData: null,
              lastError: errorMsg,
            }),
            createdAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
      await recordMonthlyEmailUsageOutcome(db, {
        category,
        priority,
        outcome: "SKIPPED_NO_EMAIL",
        triggerKey: options.templateKey || category,
        now: nowDate,
      }).catch(() => undefined);
    }
    return {
      success: false,
      accepted: false,
      deliveryId,
      resendMessageId: null,
      status: "SKIPPED_NO_EMAIL",
      recipient: String(rawRecipient || ""),
      category,
      priority,
      error: errorMsg,
      retryable: false,
      attemptCount: 0,
    };
  }

  const recipientEmail = validation.normalized;
  let existingAttemptCount = 0;

  // 2. Idempotency check against persisted `emailDeliveries` (prevents duplicate emails on retries/webhooks/reruns)
  if (db && (idempotencyKey || options.existingDeliveryId)) {
    try {
      const existingSnap = await db.collection("emailDeliveries").doc(deliveryId).get();
      if (existingSnap?.exists) {
        const existing = existingSnap.data() || {};
        existingAttemptCount = Number(existing.attemptCount || 0);
        const existingStatus = String(existing.status || "").toUpperCase() as EmailDeliveryStatus;
        if (
          existingStatus === "ACCEPTED" ||
          existingStatus === "SENT" ||
          existingStatus === "DELIVERED"
        ) {
          return {
            success: true,
            accepted: true,
            id: existing.resendMessageId || undefined,
            resendMessageId: existing.resendMessageId || null,
            deliveryId,
            status: existingStatus,
            recipient: recipientEmail,
            category,
            deduplicated: true,
            retryable: false,
            attemptCount: existingAttemptCount,
          };
        }
        if (
          !options.ignoreSuppression &&
          (existingStatus === "BOUNCED" ||
            existingStatus === "COMPLAINED" ||
            existingStatus === "SUPPRESSED")
        ) {
          return {
            success: false,
            accepted: false,
            deliveryId,
            resendMessageId: existing.resendMessageId || null,
            status: existingStatus,
            recipient: recipientEmail,
            category,
            error: `Delivery blocked because prior attempt is ${existingStatus}.`,
            retryable: false,
            attemptCount: existingAttemptCount,
          };
        }
      }
    } catch {
      // Proceed cautiously if lookup transiently fails
    }
  }

  // 3. Check recipient suppression list (`emailSuppressions`)
  if (db && !options.ignoreSuppression) {
    try {
      const suppSnap = await db
        .collection("emailSuppressions")
        .doc(normalizeSuppressionKey(recipientEmail))
        .get();
      if (suppSnap?.exists && suppSnap.data()?.active !== false) {
        const suppReason = String(suppSnap.data()?.reason || "SUPPRESSED").toUpperCase();
        const errorMsg = `Recipient email is suppressed (${suppReason}) due to prior bounce or spam complaint.`;
        await db
          .collection("emailDeliveries")
          .doc(deliveryId)
          .set(
            {
              ...buildSafeDeliveryMetadata({
                deliveryId,
                recipientEmail,
                recipientUid: options.recipientUid,
                recipientRole: options.recipientRole,
                category,
                priority,
                subject: options.subject,
                status: "SUPPRESSED",
                attemptCount: existingAttemptCount,
                nowIso,
                notificationId: options.notificationId,
                eventId: options.eventId,
                relatedPaymentId: options.relatedPaymentId,
                relatedSubscriptionId: options.relatedSubscriptionId,
                relatedReportId: options.relatedReportId,
                relatedAdmissionId: options.relatedAdmissionId,
                idempotencyKey,
                templateKey: options.templateKey,
                containsSensitiveCredentials: options.containsSensitiveCredentials,
                retryable: false,
                retryTemplateData: null,
                lastError: errorMsg,
              }),
              createdAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
        await recordMonthlyEmailUsageOutcome(db, {
          category,
          priority,
          outcome: "SUPPRESSED",
          triggerKey: options.templateKey || category,
          now: nowDate,
        }).catch(() => undefined);

        return {
          success: false,
          accepted: false,
          deliveryId,
          resendMessageId: null,
          status: "SUPPRESSED",
          recipient: recipientEmail,
          category,
          priority,
          error: errorMsg,
          retryable: false,
          attemptCount: existingAttemptCount,
        };
      }
    } catch {
      // Ignore suppression read errors so transactional mail is not blocked by transient DB hiccups
    }
  }

  // 3b. Quota & Priority Policy Enforcement (protects P0/P1 critical emails under Resend limits)
  let quotaEvalResult: ReturnType<typeof evaluateQuotaForSend> | null = null;
  let quotaConfigRef: Awaited<ReturnType<typeof loadEmailQuotaConfig>> | null = null;
  if (db && !options.bypassQuotaCheck) {
    try {
      const monthKeyNow = getMonthKeyUtc(nowDate);
      const dayKeyNow = getDayKeyUtc(nowDate);
      const [quotaConfig, usageRecord] = await Promise.all([
        loadEmailQuotaConfig(db),
        loadMonthlyEmailUsage(db, monthKeyNow),
      ]);
      quotaConfigRef = quotaConfig;
      quotaEvalResult = evaluateQuotaForSend({
        config: quotaConfig,
        usage: usageRecord,
        priority,
        category,
        dayKey: dayKeyNow,
      });

      if (quotaEvalResult.decision !== "ALLOW") {
        const deferReason = quotaEvalResult.reason || "Deferred by Resend email quota policy.";
        await db
          .collection("emailDeliveries")
          .doc(deliveryId)
          .set(
            {
              ...buildSafeDeliveryMetadata({
                deliveryId,
                recipientEmail,
                recipientUid: options.recipientUid,
                recipientRole: options.recipientRole,
                category,
                priority,
                subject: options.subject,
                status: "DEFERRED_QUOTA",
                attemptCount: existingAttemptCount,
                nowIso,
                notificationId: options.notificationId,
                eventId: options.eventId,
                relatedPaymentId: options.relatedPaymentId,
                relatedSubscriptionId: options.relatedSubscriptionId,
                relatedReportId: options.relatedReportId,
                relatedAdmissionId: options.relatedAdmissionId,
                idempotencyKey,
                templateKey: options.templateKey,
                templateName: options.templateName || null,
                containsSensitiveCredentials: options.containsSensitiveCredentials,
                retryable: !options.containsSensitiveCredentials && category !== "account_security",
                retryTemplateData: options.retryTemplateData,
                lastError: deferReason,
                quotaDeferReason: quotaEvalResult.decision,
              }),
              createdAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);

        await recordMonthlyEmailUsageOutcome(db, {
          category,
          priority,
          outcome: "DEFERRED_QUOTA",
          triggerKey: options.templateKey || category,
          now: nowDate,
          markHardLimitAlerted: quotaEvalResult.decision === "BLOCK_HARD_LIMIT",
        }).catch(() => undefined);

        if (quotaEvalResult.decision === "BLOCK_HARD_LIMIT") {
          const monthKey = getMonthKeyUtc(nowDate);
          await emitQuotaAdminAlert({
            db,
            monthKey,
            alertKey: `quota_hard_limit_${monthKey}`,
            title: "Email Sending Quota Limit Reached",
            message: `${deferReason} Optional emails are deferred. Review your Resend quota configuration in Admin Email Operations.`,
            sendAlertEmail: false,
            fetchImpl: options.fetchImpl,
          });
        }

        return {
          success: false,
          accepted: false,
          deliveryId,
          resendMessageId: null,
          status: "DEFERRED_QUOTA",
          recipient: recipientEmail,
          category,
          priority,
          error: deferReason,
          quotaDeferReason: quotaEvalResult.decision,
          retryable: !options.containsSensitiveCredentials && category !== "account_security",
          attemptCount: existingAttemptCount,
        };
      }
    } catch {
      // Never block P0/P1 transactional emails due to transient quota-doc read hiccups
    }
  }

  // 4. Verify Resend API key and verified EMAIL_FROM sender (no onboarding@resend.dev fallback)
  const apiKey = getResendApiKey();
  if (!apiKey) {
    const errorMsg =
      "RESEND_API_KEY is not configured on the server. Configure RESEND_API_KEY in your environment variables.";
    if (db) {
      await db
        .collection("emailDeliveries")
        .doc(deliveryId)
        .set(
          {
            ...buildSafeDeliveryMetadata({
              deliveryId,
              recipientEmail,
              recipientUid: options.recipientUid,
              recipientRole: options.recipientRole,
              category,
              subject: options.subject,
              status: "FAILED",
              attemptCount: existingAttemptCount + 1,
              nowIso,
              notificationId: options.notificationId,
              relatedPaymentId: options.relatedPaymentId,
              relatedSubscriptionId: options.relatedSubscriptionId,
              idempotencyKey,
              templateKey: options.templateKey,
              containsSensitiveCredentials: options.containsSensitiveCredentials,
              retryable: true,
              retryTemplateData: options.retryTemplateData,
              lastError: errorMsg,
            }),
            createdAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
    }
    return {
      success: false,
      accepted: false,
      deliveryId,
      resendMessageId: null,
      status: "FAILED",
      recipient: recipientEmail,
      category,
      error: errorMsg,
      retryable: true,
      attemptCount: existingAttemptCount + 1,
    };
  }

  const fromCheck = options.from
    ? options.from.toLowerCase().includes("onboarding@resend.dev")
      ? {
          from: null,
          error:
            "Sender address cannot use Resend's sandbox sender (onboarding@resend.dev). Configure a verified domain sender.",
        }
      : { from: options.from }
    : getVerifiedEmailFrom();

  if (!fromCheck.from) {
    const errorMsg = fromCheck.error || "EMAIL_FROM is not configured with a verified sender.";
    if (db) {
      await db
        .collection("emailDeliveries")
        .doc(deliveryId)
        .set(
          {
            ...buildSafeDeliveryMetadata({
              deliveryId,
              recipientEmail,
              recipientUid: options.recipientUid,
              recipientRole: options.recipientRole,
              category,
              subject: options.subject,
              status: "FAILED",
              attemptCount: existingAttemptCount + 1,
              nowIso,
              notificationId: options.notificationId,
              relatedPaymentId: options.relatedPaymentId,
              relatedSubscriptionId: options.relatedSubscriptionId,
              idempotencyKey,
              templateKey: options.templateKey,
              containsSensitiveCredentials: options.containsSensitiveCredentials,
              retryable: false,
              retryTemplateData: options.retryTemplateData,
              lastError: errorMsg,
            }),
            createdAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
    }
    return {
      success: false,
      accepted: false,
      deliveryId,
      resendMessageId: null,
      status: "FAILED",
      recipient: recipientEmail,
      category,
      error: errorMsg,
      retryable: false,
      attemptCount: existingAttemptCount + 1,
    };
  }

  // 5. Write initial PROCESSING state to Firestore outbox
  if (db) {
    await db
      .collection("emailDeliveries")
      .doc(deliveryId)
      .set(
        {
          ...buildSafeDeliveryMetadata({
            deliveryId,
            recipientEmail,
            recipientUid: options.recipientUid,
            recipientRole: options.recipientRole,
            category,
            subject: options.subject,
            status: "PROCESSING",
            attemptCount: existingAttemptCount,
            nowIso,
            notificationId: options.notificationId,
            relatedPaymentId: options.relatedPaymentId,
            relatedSubscriptionId: options.relatedSubscriptionId,
            idempotencyKey,
            templateKey: options.templateKey,
            containsSensitiveCredentials: options.containsSensitiveCredentials,
            retryable: true,
            retryTemplateData: options.retryTemplateData,
          }),
          ...(existingAttemptCount === 0 ? { createdAt: nowIso } : {}),
        },
        { merge: true }
      )
      .catch(() => undefined);
  }

  // 5b. Validate optional attachments (strict MIME allowlist & size cap; never persisted raw)
  const attachmentCheck = validateEmailAttachments(options.attachments);
  if (!attachmentCheck.valid) {
    const attError = attachmentCheck.error || "Invalid email attachment.";
    return {
      success: false,
      accepted: false,
      deliveryId,
      resendMessageId: null,
      status: "FAILED",
      recipient: recipientEmail,
      category,
      error: attError,
      retryable: false,
      attemptCount: existingAttemptCount,
    };
  }

  // 6. Send via Resend API with per-event Idempotency-Key & transient-only retry
  const fetchFn = options.fetchImpl || fetch;
  const maxRetries = Math.max(0, Math.min(3, options.maxTransientRetries ?? 2));
  const baseDelayMs = options.retryBaseDelayMs ?? 250;
  const replyTo = options.replyTo && isDeliverableEmail(options.replyTo)
    ? options.replyTo.trim()
    : getReplyToEmail();

  const payload: Record<string, unknown> = {
    from: fromCheck.from,
    to: [recipientEmail],
    subject: options.subject,
    html: options.html,
    reply_to: replyTo,
  };
  if (options.text) payload.text = options.text;
  if (attachmentCheck.sanitized.length > 0) {
    payload.attachments = attachmentCheck.sanitized;
  }
  const mergedTags = [
    ...(options.tags || []),
    { name: "category", value: category.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) },
    ...(options.templateKey
      ? [{ name: "template", value: String(options.templateKey).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) }]
      : []),
  ];
  payload.tags = mergedTags;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (idempotencyKey) {
    // Resend supports Idempotency-Key header up to 256 chars
    headers["Idempotency-Key"] = idempotencyKey.slice(0, 250);
  }

  let attempts = existingAttemptCount;
  let lastError = "Email delivery failed.";
  let lastRetryable = false;
  let providerQuotaExhausted = false;

  for (let retryIdx = 0; retryIdx <= maxRetries; retryIdx++) {
    attempts += 1;
    const attemptIso = new Date().toISOString();
    try {
      const response = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const responseData = (await response.json().catch(() => ({}))) as Record<string, any>;

      if (response.ok && responseData?.id) {
        const resendId = String(responseData.id);
        if (db) {
          await db
            .collection("emailDeliveries")
            .doc(deliveryId)
            .set(
              {
                ...buildSafeDeliveryMetadata({
                  deliveryId,
                  recipientEmail,
                  recipientUid: options.recipientUid,
                  recipientRole: options.recipientRole,
                  category,
                  priority,
                  subject: options.subject,
                  status: "ACCEPTED",
                  attemptCount: attempts,
                  nowIso: attemptIso,
                  acceptedAt: attemptIso,
                  notificationId: options.notificationId,
                  eventId: options.eventId,
                  relatedPaymentId: options.relatedPaymentId,
                  relatedSubscriptionId: options.relatedSubscriptionId,
                  relatedReportId: options.relatedReportId,
                  relatedAdmissionId: options.relatedAdmissionId,
                  idempotencyKey,
                  templateKey: options.templateKey,
                  templateName: options.templateName || null,
                  attachmentNames: attachmentCheck.names,
                  containsSensitiveCredentials: options.containsSensitiveCredentials,
                  retryable: false,
                  retryTemplateData: options.retryTemplateData,
                  resendMessageId: resendId,
                  lastError: null,
                }),
                ...(existingAttemptCount === 0 ? { createdAt: nowIso } : {}),
              },
              { merge: true }
            )
            .catch(() => undefined);

          await recordMonthlyEmailUsageOutcome(db, {
            category,
            priority,
            outcome: "ACCEPTED",
            triggerKey: options.templateKey || category,
            now: nowDate,
            triggeredWarningThresholds: quotaEvalResult?.triggeredWarningThresholds,
          }).catch(() => undefined);

          if (
            quotaEvalResult &&
            quotaEvalResult.triggeredWarningThresholds.length > 0 &&
            (quotaConfigRef?.warningThresholds?.length || 0) > 0
          ) {
            const monthKey = getMonthKeyUtc(nowDate);
            const highestThreshold = Math.max(...quotaEvalResult.triggeredWarningThresholds);
            const pctDisplay = quotaEvalResult.usagePercent ?? highestThreshold;
            await emitQuotaAdminAlert({
              db,
              monthKey,
              alertKey: `quota_warning_${monthKey}_${highestThreshold}`,
              title: `Email Usage Reached ${highestThreshold}% of Configured Monthly Allowance`,
              message: `Monthly Resend email usage has reached ${pctDisplay}% (${quotaEvalResult.monthlyUsed + 1} / ${quotaEvalResult.monthlyLimit}) in ${monthKey}. Optional broadcasts and non-critical alerts will automatically defer at higher thresholds to protect password resets, payments, and academic reports.`,
              sendAlertEmail: true,
              fetchImpl: options.fetchImpl,
            });
          }
        }

        return {
          success: true,
          accepted: true,
          id: resendId,
          resendMessageId: resendId,
          deliveryId,
          status: "ACCEPTED",
          recipient: recipientEmail,
          category,
          priority,
          retryable: false,
          attemptCount: attempts,
        };
      }

      lastError =
        String(responseData?.message || responseData?.error || "").trim() ||
        `Resend API rejected request (HTTP ${response.status}).`;

      // Detect provider monthly/daily quota exhaustion immediately — do NOT burn retries
      if (isProviderQuotaExhaustedError(response.status, lastError)) {
        providerQuotaExhausted = true;
        lastRetryable = true;
        break;
      }

      lastRetryable = isRetryableResendStatus(response.status, lastError);

      // Permanent provider 4xx error — do NOT retry
      if (!lastRetryable || retryIdx === maxRetries) {
        break;
      }

      await sleep(baseDelayMs * Math.pow(2, retryIdx));
    } catch (err: any) {
      lastError = String(err?.message || "Network error while contacting Resend API.");
      lastRetryable = isRetryableResendStatus(0, lastError);
      if (!lastRetryable || retryIdx === maxRetries) {
        break;
      }
      await sleep(baseDelayMs * Math.pow(2, retryIdx));
    }
  }

  const finalIso = new Date().toISOString();
  const finalStatus: EmailDeliveryStatus = providerQuotaExhausted ? "DEFERRED_QUOTA" : "FAILED";
  console.error("[Email] Resend delivery failed:", {
    deliveryId,
    category,
    priority,
    recipientDomain: recipientEmail.split("@")[1] || "unknown",
    retryable: lastRetryable,
    quotaExhausted: providerQuotaExhausted,
    attempts,
    error: lastError,
  });

  if (db) {
    await db
      .collection("emailDeliveries")
      .doc(deliveryId)
      .set(
        {
          ...buildSafeDeliveryMetadata({
            deliveryId,
            recipientEmail,
            recipientUid: options.recipientUid,
            recipientRole: options.recipientRole,
            category,
            priority,
            subject: options.subject,
            status: finalStatus,
            attemptCount: attempts,
            nowIso: finalIso,
            notificationId: options.notificationId,
            eventId: options.eventId,
            relatedPaymentId: options.relatedPaymentId,
            relatedSubscriptionId: options.relatedSubscriptionId,
            relatedReportId: options.relatedReportId,
            relatedAdmissionId: options.relatedAdmissionId,
            idempotencyKey,
            templateKey: options.templateKey,
            templateName: options.templateName || null,
            attachmentNames: attachmentCheck.names,
            containsSensitiveCredentials: options.containsSensitiveCredentials,
            retryable: lastRetryable && !options.containsSensitiveCredentials && category !== "account_security",
            retryTemplateData: options.retryTemplateData,
            resendMessageId: null,
            lastError,
            quotaDeferReason: providerQuotaExhausted ? "PROVIDER_QUOTA_EXHAUSTED" : null,
          }),
          ...(existingAttemptCount === 0 ? { createdAt: nowIso } : {}),
        },
        { merge: true }
      )
      .catch(() => undefined);

    await recordMonthlyEmailUsageOutcome(db, {
      category,
      priority,
      outcome: providerQuotaExhausted ? "DEFERRED_QUOTA" : "FAILED",
      triggerKey: options.templateKey || category,
      now: nowDate,
      markHardLimitAlerted: providerQuotaExhausted,
    }).catch(() => undefined);

    if (providerQuotaExhausted) {
      const monthKey = getMonthKeyUtc(nowDate);
      await emitQuotaAdminAlert({
        db,
        monthKey,
        alertKey: `provider_quota_exhausted_${monthKey}`,
        title: "Resend Provider Quota Exhausted",
        message: `Resend rejected an outgoing email due to provider quota exhaustion: ${lastError}. Further optional emails should be paused or your Resend plan upgraded.`,
        sendAlertEmail: false,
        fetchImpl: options.fetchImpl,
      });
    }
  }

  return {
    success: false,
    accepted: false,
    deliveryId,
    resendMessageId: null,
    status: finalStatus,
    recipient: recipientEmail,
    category,
    priority,
    error: lastError,
    quotaExhausted: providerQuotaExhausted || undefined,
    quotaDeferReason: providerQuotaExhausted ? "PROVIDER_QUOTA_EXHAUSTED" : undefined,
    retryable: lastRetryable,
    attemptCount: attempts,
  };
}

export interface PortalNotification {
  recipientId: string;
  email?: string;
  recipientRole?: string;
  title: string;
  message: string;
  type: string;
  category?: EmailCategory | string;
  channel?: DeliveryChannelPreference;
  sendEmail?: boolean;
  userPreferences?: UserCommunicationPreferences | Record<string, any> | null;
  actionUrl?: string;
  actionText?: string;
  idempotencyKey?: string;
  relatedPaymentId?: string;
  relatedSubscriptionId?: string;
  notificationDocId?: string;
  data?: Record<string, unknown>;
  /** Testing overrides */
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}

export interface PortalNotificationResult {
  portalCreated: boolean;
  notificationId: string | null;
  emailAttempted: boolean;
  emailResult: EmailSendResult | null;
  policySkippedReason?: string;
}

/**
 * Persists a portal notification in Firestore AND dispatches a tracked Resend
 * email when policy + channel require it. Returns independent statuses for
 * portal creation and email acceptance so callers never conflate the two.
 */
export async function createPortalNotification(
  input: PortalNotification
): Promise<PortalNotificationResult> {
  const db = input.dbOverride ?? (hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null);
  const category = resolveEmailCategory(input.category, input.type);
  const requestedChannel: DeliveryChannelPreference | undefined =
    input.sendEmail === false
      ? "portal_only"
      : input.channel;

  const policy = evaluateNotificationDeliveryPolicy({
    category,
    legacyType: input.type,
    requestedChannel,
    userPreferences: input.userPreferences,
  });

  let portalCreated = false;
  let notificationId: string | null = null;

  if (db) {
    try {
      const notifPayload = {
        recipientId: input.recipientId,
        userId: input.recipientId,
        targetUid: input.recipientId,
        recipientType: "specific_user",
        title: input.title,
        message: input.message,
        type: input.type,
        category,
        link: input.actionUrl || "/portal",
        actionUrl: input.actionUrl || "/portal",
        linkText: input.actionText || "Open Portal",
        actionText: input.actionText || "Open Portal",
        data: input.data || {},
        read: false,
        readBy: [],
        createdAt: new Date(),
        timestamp: new Date(),
      };
      if (input.notificationDocId) {
        await db
          .collection("notifications")
          .doc(input.notificationDocId)
          .set(notifPayload, { merge: true });
        notificationId = input.notificationDocId;
      } else {
        const added = await db.collection("notifications").add(notifPayload);
        notificationId = added?.id || null;
      }
      portalCreated = true;
    } catch (err) {
      console.error("[Notifications] Failed to write portal notification:", err);
    }
  }

  if (!policy.sendEmail) {
    return {
      portalCreated,
      notificationId,
      emailAttempted: false,
      emailResult: null,
      policySkippedReason: policy.skipReason,
    };
  }

  if (!input.email) {
    return {
      portalCreated,
      notificationId,
      emailAttempted: false,
      emailResult: null,
      policySkippedReason: "NO_RECIPIENT_EMAIL_PROVIDED",
    };
  }

  const targetUrl = input.actionUrl ? sanitizeSafeUrl(input.actionUrl) : RESEND_CONFIG.portalUrl;
  const templateParams: BrandedEmailTemplateParams = {
    title: input.title,
    previewText: input.message.slice(0, 110),
    messageLines: input.message.split("\n").filter((l) => l.trim().length > 0),
    cta: {
      text: input.actionText || "Open Jaystarbliss Portal",
      url: targetUrl,
    },
    footerNote:
      "You are receiving this notification because of activity on your Jaystarbliss Studios account.",
  };

  const emailResult = await sendResendEmail({
    to: input.email,
    subject: `[Jaystarbliss Studios] ${input.title}`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category,
    recipientUid: input.recipientId,
    recipientRole: input.recipientRole || null,
    notificationId,
    relatedPaymentId: input.relatedPaymentId || null,
    relatedSubscriptionId: input.relatedSubscriptionId || null,
    idempotencyKey: input.idempotencyKey || (notificationId ? `portal_notif_${notificationId}` : undefined),
    templateKey: input.type,
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
    fetchImpl: input.fetchImpl,
    dbOverride: input.dbOverride,
  });

  return {
    portalCreated,
    notificationId,
    emailAttempted: true,
    emailResult,
  };
}

/**
 * Branded confirmation email sent immediately to prospective clients / partners.
 */
export async function sendClientInquiryConfirmation(params: {
  to?: string;
  clientEmail?: string;
  clientName: string;
  serviceCategory?: string;
  inquiryType?: string;
  subject?: string;
  summary?: string;
  message?: string;
  referenceId?: string;
  idempotencyKey?: string;
}) {
  const to = String(params.to || params.clientEmail || "").trim();
  const { clientName, referenceId } = params;
  const serviceCategory =
    String(params.serviceCategory || params.inquiryType || params.subject || "General Inquiry").trim();
  const summary = String(params.summary || params.message || "").trim() || undefined;

  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Applicant / Client", value: clientName },
    { label: "Service Category", value: serviceCategory },
    ...(params.subject && params.subject !== serviceCategory
      ? [{ label: "Subject", value: params.subject }]
      : []),
    { label: "Status", value: "Received & Assigned to Review Desk" },
  ];
  if (referenceId) {
    highlightItems.unshift({ label: "Reference ID", value: referenceId });
  }

  const templateParams: BrandedEmailTemplateParams = {
    title: "We Have Received Your Request",
    previewText: `Thank you for reaching out to Jaystarbliss Studios regarding ${serviceCategory}.`,
    greeting: `Hello ${clientName || "Valued Client"},`,
    messageLines: [
      `Thank you for contacting Jaystarbliss Studios regarding ${serviceCategory}.`,
      "Our team has received your submission and is currently reviewing your requirements. A dedicated specialist from our studio will respond to you directly via email or WhatsApp within 24 business hours.",
      ...(summary ? [`Your Submitted Note: "${summary}"`] : []),
    ],
    highlightBox: {
      title: "Request Summary",
      items: highlightItems,
    },
    cta: {
      text: "Explore Jaystarbliss Studios",
      url: resolvePublicAppUrl(),
    },
    footerNote: `Need an immediate response? Reply directly to this email or contact us at ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to,
    subject: `Request Received: ${params.subject || serviceCategory} — Jaystarbliss Studios`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "support_inquiry",
    templateKey: "client_inquiry_confirmation",
    idempotencyKey:
      params.idempotencyKey || (referenceId ? `inquiry_confirm_${referenceId}` : undefined),
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
  });
}

/**
 * Branded direct email sent by an authenticated Jaystarbliss administrator.
 */
export async function sendDirectClientEmail(params: {
  to: string;
  recipientName?: string;
  recipientUid?: string;
  recipientRole?: string;
  subject: string;
  message: string;
  senderName?: string;
  actionText?: string;
  actionUrl?: string;
  category?: EmailCategory | string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const { to, recipientName, subject, message, senderName, actionText, actionUrl } = params;
  const paragraphs = message
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const templateParams: BrandedEmailTemplateParams = {
    title: subject,
    previewText: paragraphs[0]?.slice(0, 120) || subject,
    greeting: recipientName ? `Dear ${recipientName},` : "Hello,",
    messageLines: paragraphs,
    cta: actionUrl
      ? { text: actionText || "View Details", url: actionUrl }
      : undefined,
    footerNote: senderName
      ? `Sent by ${senderName} on behalf of Jaystarbliss Studios. You can reply directly to this email.`
      : "You can reply directly to this email if you have any questions.",
  };

  return sendResendEmail({
    to,
    subject,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: params.category || "admin_notice",
    recipientUid: params.recipientUid || null,
    recipientRole: params.recipientRole || null,
    idempotencyKey: params.idempotencyKey || undefined,
    templateKey: "direct_client_email",
    retryTemplateData: {
      template: "direct_message",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Branded Password Reset Email delivered via Resend.
 * Reads safe admin-editable wording from the `account_security` template while
 * strictly locking the one-time reset CTA link, expiry notice, and security disclaimer.
 * NEVER persists the reset link or sensitive token into `emailDeliveries`.
 */
export async function sendPasswordResetEmailResend(params: {
  to: string;
  resetLink: string;
  recipientName?: string;
  recipientUid?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const { to, resetLink, recipientName, recipientUid } = params;
  const resolvedTpl = await resolveAdminConfiguredTemplate("account_security", params.dbOverride);

  const safeCustomIntro =
    Array.isArray(resolvedTpl.bodyParagraphs) &&
    resolvedTpl.bodyParagraphs[0] &&
    !resolvedTpl.bodyParagraphs[0].includes("{{")
      ? String(resolvedTpl.bodyParagraphs[0]).trim()
      : "We received a request to reset the password for your Jaystarbliss Studios Portal account.";

  // Security-critical paragraphs and reset link URL are ALWAYS system-locked
  const lockedSecurityLines = [
    safeCustomIntro,
    "Click the button below to choose a new password. For your security, this password reset link is single-use and will expire automatically after 1 hour.",
    "If you did not request a password reset, you can safely ignore this email — your password will remain unchanged and your account stays secure.",
  ];

  const safeHeading =
    resolvedTpl.heading && !resolvedTpl.heading.includes("{{")
      ? resolvedTpl.heading
      : "Reset Your Portal Password";

  const safeSubject =
    resolvedTpl.subject && !resolvedTpl.subject.includes("{{")
      ? resolvedTpl.subject
      : "Reset Your Password — Jaystarbliss Studios Portal";

  const templateParams: BrandedEmailTemplateParams = {
    title: safeHeading,
    eyebrow: resolvedTpl.eyebrow || "ACCOUNT SECURITY",
    layoutVariant: "transactional_minimal",
    statusTone: "neutral",
    accentColor: resolvedTpl.accentColor || "#0F172A",
    previewText:
      resolvedTpl.previewText && !resolvedTpl.previewText.includes("{{")
        ? resolvedTpl.previewText
        : "You requested a password reset for your Jaystarbliss Studios portal account.",
    greeting: recipientName ? `Hello ${recipientName},` : "Hello,",
    messageLines: lockedSecurityLines,
    cta: {
      text: resolvedTpl.ctaText && !resolvedTpl.ctaText.includes("{{") ? resolvedTpl.ctaText : "Set New Password",
      // ALWAYS locked to the live generated reset URL
      url: resetLink,
    },
    footerNote:
      resolvedTpl.footerNote && !resolvedTpl.footerNote.includes("{{")
        ? resolvedTpl.footerNote
        : `If you need assistance accessing your account, please reply to this email or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to,
    subject: safeSubject,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "account_security",
    priority: 0,
    recipientUid: recipientUid || null,
    templateKey: "account_security",
    templateName: resolvedTpl.name || "Account Security & Password Reset",
    containsSensitiveCredentials: true,
    retryTemplateData: null,
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Branded Programme Admission Approval & Fee Notification Email.
 */
export async function sendProgrammeAdmissionEmail(params: {
  to: string;
  studentName: string;
  studentUid?: string;
  programTitle: string;
  enrollmentId: string;
  approvedFee: number;
  remainingBalance: number;
  billingCycle?: string;
  allowDepositAccess?: boolean;
  depositAmount?: number;
  currency?: string;
  adminNotes?: string;
  notificationId?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const currencySymbol =
    params.currency === "USD" ? "$" : params.currency === "GBP" ? "£" : "₦";
  const formattedFee = `${currencySymbol}${Number(params.approvedFee || 0).toLocaleString()}`;
  const formattedBalance = `${currencySymbol}${Number(params.remainingBalance ?? params.approvedFee ?? 0).toLocaleString()}`;
  const billingUrl = `${resolvePublicAppUrl()}/portal/student/payments?enrollmentId=${encodeURIComponent(params.enrollmentId)}`;

  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Applicant Name", value: params.studentName },
    { label: "Approved Programme", value: params.programTitle },
    { label: "Tuition Fee", value: formattedFee },
    { label: "Outstanding Balance", value: formattedBalance },
    { label: "Billing Cycle", value: params.billingCycle || "Per Term / Cohort" },
  ];

  if (params.allowDepositAccess && params.depositAmount && params.depositAmount > 0) {
    highlightItems.push({
      label: "Minimum Deposit to Unlock",
      value: `${currencySymbol}${Number(params.depositAmount).toLocaleString()}`,
    });
  }

  const messageLines: string[] = [
    `Congratulations! Your application to enrol in ${params.programTitle} at Jaystarbliss Studios has been officially reviewed and approved by our Admissions Office.`,
    `Your approved tuition fee for this programme is ${formattedFee}. To activate full access to this programme in your student portal, please sign in and complete your payment in the Billing section.`,
  ];

  if (params.allowDepositAccess && params.depositAmount && params.depositAmount > 0) {
    messageLines.push(
      `Installment option enabled: You may pay the full balance or start with an initial deposit of ${currencySymbol}${Number(params.depositAmount).toLocaleString()} to unlock learning access immediately.`
    );
  }
  if (params.adminNotes && params.adminNotes.trim()) {
    messageLines.push(`Admissions Office Note: ${params.adminNotes.trim()}`);
  }

  const resolvedTpl = await resolveAdminConfiguredTemplate("admission_approved", params.dbOverride);

  const templateParams: BrandedEmailTemplateParams = {
    title: `Admission Approved — ${params.programTitle}`,
    eyebrow: resolvedTpl.eyebrow || "ADMISSIONS OFFICE",
    layoutVariant: resolvedTpl.layoutVariant || "editorial_hero",
    heroImageUrl: resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    accentColor: resolvedTpl.accentColor || "#B91C1C",
    statusTone: "success",
    previewText: `Congratulations ${params.studentName}! Your application for ${params.programTitle} has been approved.`,
    greeting: `Dear ${params.studentName || "Student"},`,
    messageLines,
    highlightBox: {
      title: "Official Admission & Fee Summary",
      items: highlightItems,
    },
    cta: {
      text: resolvedTpl.ctaText || "Open Billing & Complete Payment",
      url: billingUrl,
    },
    footerNote:
      resolvedTpl.footerNote ||
      `Need assistance with your enrolment or tuition? Reply to this email or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to: params.to,
    subject: `Admission Approved: ${params.programTitle} — Jaystarbliss Studios`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "admission",
    recipientUid: params.studentUid || null,
    recipientRole: "student",
    notificationId: params.notificationId || null,
    idempotencyKey: params.idempotencyKey || `prog_admission_${params.enrollmentId}`,
    templateKey: resolvedTpl.id || "admission_approved",
    templateName: resolvedTpl.name || "Programme Admission Approval",
    retryTemplateData: {
      template: "programme_admission",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Branded Payment Confirmation & Receipt Email sent AFTER trusted server-side
 * payment verification (Paystack verify, Paystack webhook, or verified manual settlement).
 */
export async function sendPaymentConfirmationEmail(params: {
  to: string;
  recipientUid?: string;
  recipientName: string;
  recipientRole: "parent" | "student" | "school" | string;
  studentOrAccountName: string;
  programOrPlanName: string;
  amountPaid: number;
  baseAmount?: number;
  transactionFee?: number;
  remainingBalance?: number;
  currency?: string;
  reference: string;
  paidAtIso: string;
  paidThroughLabel?: string | null;
  paymentMethod?: string;
  isRenewal?: boolean;
  relatedSubscriptionId?: string | null;
  billingPath?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const symbol = params.currency === "USD" ? "$" : params.currency === "GBP" ? "£" : "₦";
  const totalFormatted = `${symbol}${Number(params.amountPaid || 0).toLocaleString()}`;
  const dateFormatted = new Date(params.paidAtIso).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const billingPath =
    params.billingPath ||
    (params.recipientRole === "school"
      ? "/portal/school/payments"
      : params.recipientRole === "parent"
      ? "/portal/parent/payments"
      : "/portal/student/payments");

  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Account / Learner", value: params.studentOrAccountName },
    { label: "Programme / Plan", value: params.programOrPlanName },
    { label: "Amount Paid", value: totalFormatted },
    { label: "Currency", value: String(params.currency || "NGN").toUpperCase() },
    { label: "Payment Reference", value: params.reference },
    { label: "Payment Date", value: dateFormatted },
    {
      label: "Status",
      value:
        params.remainingBalance && params.remainingBalance > 0
          ? `Partially Paid (${symbol}${Number(params.remainingBalance).toLocaleString()} remaining)`
          : "Verified & Paid",
    },
  ];

  if (params.baseAmount && params.transactionFee && params.transactionFee > 0) {
    highlightItems.splice(3, 0, {
      label: "Tuition / Fee Breakdown",
      value: `${symbol}${Number(params.baseAmount).toLocaleString()} + ${symbol}${Number(params.transactionFee).toLocaleString()} gateway fee`,
    });
  }
  if (params.paidThroughLabel) {
    highlightItems.push({ label: "Paid Through", value: params.paidThroughLabel });
  }
  if (params.paymentMethod) {
    highlightItems.push({ label: "Payment Channel", value: params.paymentMethod });
  }

  const title = params.isRenewal
    ? `Subscription Renewal Confirmed — ${params.programOrPlanName}`
    : `Payment Receipt & Confirmation — ${params.programOrPlanName}`;

  const receiptEventKey: SystemEmailTemplateId = params.isRenewal
    ? "subscription_renewed"
    : "payment_receipt";
  const resolvedTpl = await resolveAdminConfiguredTemplate(receiptEventKey, params.dbOverride);

  const templateParams: BrandedEmailTemplateParams = {
    title,
    eyebrow: resolvedTpl.eyebrow || (params.isRenewal ? "SUBSCRIPTION RENEWED" : "OFFICIAL RECEIPT"),
    layoutVariant: resolvedTpl.layoutVariant || "transactional_minimal",
    statusTone: "success",
    accentColor: resolvedTpl.accentColor || "#15803D",
    previewText: `Your payment of ${totalFormatted} (Ref: ${params.reference}) has been verified.`,
    greeting: `Dear ${params.recipientName || "Valued Member"},`,
    messageLines: [
      params.isRenewal
        ? `Thank you! Your recurring subscription renewal of ${totalFormatted} for ${params.studentOrAccountName} (${params.programOrPlanName}) has been verified and your active access period has been extended.`
        : `Thank you! Your payment of ${totalFormatted} for ${params.studentOrAccountName} (${params.programOrPlanName}) has been verified by Jaystarbliss Studios.`,
      "You can view your full billing history and download official receipts anytime inside your portal Billing Center.",
    ],
    highlightBox: {
      title: "Official Payment Receipt",
      items: highlightItems,
    },
    cta: {
      text: resolvedTpl.ctaText || "View Billing History & Receipts",
      url: sanitizeSafeUrl(billingPath),
    },
    footerNote: `Please retain reference ${params.reference} for your records. For billing support, reply to this email or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to: params.to,
    subject: `[Jaystarbliss Studios] ${title}`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "payment_confirmation",
    recipientUid: params.recipientUid || null,
    recipientRole: params.recipientRole,
    relatedPaymentId: params.reference,
    relatedSubscriptionId: params.relatedSubscriptionId || null,
    idempotencyKey: params.idempotencyKey || `payment_receipt_${params.reference}`,
    templateKey: resolvedTpl.id || receiptEventKey,
    templateName: resolvedTpl.name || "Official Payment Receipt",
    retryTemplateData: {
      template: "payment_receipt",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Branded Failed Payment / Failed Renewal Notification Email sent AFTER verified
 * gateway failure (`charge.failed` or `invoice.payment_failed`).
 */
export async function sendPaymentFailedEmail(params: {
  to: string;
  recipientUid?: string;
  recipientName: string;
  recipientRole: "parent" | "student" | "school" | string;
  programOrPlanName: string;
  amount?: number;
  currency?: string;
  reference: string;
  reason?: string;
  isRecurringRenewal?: boolean;
  relatedSubscriptionId?: string | null;
  billingPath?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const symbol = params.currency === "USD" ? "$" : params.currency === "GBP" ? "£" : "₦";
  const amountFormatted =
    params.amount && params.amount > 0 ? `${symbol}${Number(params.amount).toLocaleString()}` : null;
  const billingPath =
    params.billingPath ||
    (params.recipientRole === "school"
      ? "/portal/school/payments"
      : params.recipientRole === "parent"
      ? "/portal/parent/payments"
      : "/portal/student/payments");

  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Programme / Plan", value: params.programOrPlanName },
    ...(amountFormatted ? [{ label: "Amount", value: amountFormatted }] : []),
    { label: "Reference", value: params.reference },
    { label: "Status", value: params.isRecurringRenewal ? "Renewal Payment Failed" : "Payment Unsuccessful" },
    {
      label: "Gateway Note",
      value: params.reason || "Transaction could not be completed by your bank or card issuer.",
    },
  ];

  const title = params.isRecurringRenewal
    ? `Action Required: Renewal Payment Failed — ${params.programOrPlanName}`
    : `Payment Unsuccessful — ${params.programOrPlanName}`;

  const resolvedTpl = await resolveAdminConfiguredTemplate("payment_failed", params.dbOverride);

  const templateParams: BrandedEmailTemplateParams = {
    title,
    eyebrow: resolvedTpl.eyebrow || "PAYMENT UNSUCCESSFUL",
    layoutVariant: resolvedTpl.layoutVariant || "transactional_minimal",
    statusTone: "danger",
    accentColor: resolvedTpl.accentColor || "#B91C1C",
    previewText: `Your payment attempt (${params.reference}) could not be completed.`,
    greeting: `Dear ${params.recipientName || "Valued Member"},`,
    messageLines: [
      params.isRecurringRenewal
        ? `We were unable to process your scheduled renewal payment${amountFormatted ? ` of ${amountFormatted}` : ""} for ${params.programOrPlanName}.`
        : `Your recent payment attempt${amountFormatted ? ` of ${amountFormatted}` : ""} for ${params.programOrPlanName} was not completed.`,
      "Please sign in to your Billing Center to review your payment method and retry payment so your learning access continues without interruption.",
    ],
    highlightBox: {
      title: "Failed Payment Summary",
      items: highlightItems,
    },
    cta: {
      text: resolvedTpl.ctaText || "Open Billing Center & Retry Payment",
      url: sanitizeSafeUrl(billingPath),
    },
    footerNote: `If your bank debited your account despite this notice, please reply with reference ${params.reference} so our Billing Team can assist promptly.`,
  };

  return sendResendEmail({
    to: params.to,
    subject: `[Jaystarbliss Studios] ${title}`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "payment_failed",
    recipientUid: params.recipientUid || null,
    recipientRole: params.recipientRole,
    relatedPaymentId: params.reference,
    relatedSubscriptionId: params.relatedSubscriptionId || null,
    idempotencyKey: params.idempotencyKey || `payment_failed_${params.reference}`,
    templateKey: resolvedTpl.id || "payment_failed",
    templateName: resolvedTpl.name || "Failed Transaction Notice",
    retryTemplateData: {
      template: "payment_failed",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Branded Parent Course Enrollment status update email (submitted, approved, rejected).
 */
export async function sendParentEnrollmentStatusEmail(params: {
  to: string;
  parentUid?: string;
  parentName: string;
  studentName: string;
  programName: string;
  requestId: string;
  status: "submitted" | "approved" | "rejected";
  reason?: string;
  portalPath?: string;
  notificationId?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const statusTitles: Record<typeof params.status, string> = {
    submitted: `Enrollment Request Received — ${params.studentName}`,
    approved: `Enrollment Approved — ${params.studentName}`,
    rejected: `Enrollment Request Update — ${params.studentName}`,
  };
  const statusLabels: Record<typeof params.status, string> = {
    submitted: "Submitted (Under Admissions Review)",
    approved: "Approved",
    rejected: "Not Approved",
  };
  const messageLines: string[] =
    params.status === "submitted"
      ? [
          `Thank you! We have received your course enrollment request for ${params.studentName} (${params.programName}).`,
          "Our Admissions Team is reviewing the request and will notify you by email and in your Parent Portal once approved.",
        ]
      : params.status === "approved"
      ? [
          `Great news! Your course enrollment request for ${params.studentName} (${params.programName}) has been approved.`,
          "Please sign in to your Parent Portal to view student onboarding details and complete any applicable tuition payment.",
        ]
      : [
          `We have reviewed your course enrollment request for ${params.studentName} (${params.programName}). Unfortunately, it was not approved at this time.`,
          ...(params.reason ? [`Admissions Note: ${params.reason}`] : []),
          "You may reply to this email or contact our Admissions Desk if you would like to discuss alternative options.",
        ];

  const enrollEventKey: SystemEmailTemplateId =
    params.status === "approved"
      ? "admission_approved"
      : params.status === "rejected"
      ? "admission_rejected"
      : "enrollment_update";
  const resolvedTpl = await resolveAdminConfiguredTemplate(enrollEventKey, params.dbOverride);

  const templateParams: BrandedEmailTemplateParams = {
    title: statusTitles[params.status],
    eyebrow: resolvedTpl.eyebrow || "ENROLLMENT UPDATE",
    layoutVariant:
      resolvedTpl.layoutVariant ||
      (params.status === "rejected" ? "transactional_minimal" : "editorial_hero"),
    heroImageUrl: params.status === "rejected" ? undefined : resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    statusTone:
      params.status === "approved"
        ? "success"
        : params.status === "rejected"
        ? "neutral"
        : "info",
    previewText: `${params.studentName} — ${params.programName}: ${statusLabels[params.status]}`,
    greeting: `Dear ${params.parentName || "Parent / Guardian"},`,
    messageLines,
    highlightBox: {
      title: "Enrollment Summary",
      items: [
        { label: "Learner", value: params.studentName },
        { label: "Programme / Track", value: params.programName },
        { label: "Status", value: statusLabels[params.status] },
      ],
    },
    cta: {
      text: params.status === "approved" ? "Open Parent Portal" : "View Enrollment Status",
      url: sanitizeSafeUrl(params.portalPath || "/portal/parent"),
    },
    footerNote: `Questions about your child's enrollment? Reply directly to this email or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to: params.to,
    subject: `[Jaystarbliss Studios] ${statusTitles[params.status]}`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "enrollment_status",
    recipientUid: params.parentUid || null,
    recipientRole: "parent",
    notificationId: params.notificationId || null,
    idempotencyKey: params.idempotencyKey || `parent_enrollment_${params.requestId}_${params.status}`,
    templateKey: resolvedTpl.id || enrollEventKey,
    templateName: resolvedTpl.name || "Enrollment Status Update",
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Branded School Onboarding / Approval Welcome Email.
 * Uses an expiring password-setup link where applicable and NEVER stores
 * any password or reset link in `emailDeliveries`.
 */
export async function sendSchoolOnboardingEmail(params: {
  to: string;
  schoolAdminUid?: string;
  contactName: string;
  schoolName: string;
  schoolId: string;
  schoolCode: string;
  approvedProgramsSummary?: string;
  initialFee?: number;
  billingCycle?: string;
  passwordSetupLink?: string | null;
  portalPath?: string;
  notificationId?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const hasSetupLink = Boolean(params.passwordSetupLink);
  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Partner School", value: params.schoolName },
    { label: "School Code", value: params.schoolCode },
    ...(params.approvedProgramsSummary
      ? [{ label: "Approved Programmes", value: params.approvedProgramsSummary }]
      : []),
    ...(params.initialFee !== undefined && params.initialFee > 0
      ? [
          {
            label: "Initial Programme Fee",
            value: `₦${Number(params.initialFee).toLocaleString()}${params.billingCycle ? ` (${params.billingCycle})` : ""}`,
          },
        ]
      : []),
  ];

  const messageLines: string[] = [
    `Welcome to Jaystarbliss Studios! Your institutional School Portal account for ${params.schoolName} is ready.`,
    ...(params.initialFee !== undefined && params.initialFee > 0
      ? [
          "Please sign in to your School Portal Billing Center to review and complete your initial programme payment and unlock learner onboarding, curriculum resources, assessments, and lab access.",
        ]
      : [
          "You can now sign in to your School Portal to manage learners, schedules, curriculum resources, and institutional billing.",
        ]),
    ...(hasSetupLink
      ? [
          "Click the secure setup button below to set your personal administrator password. For security, this setup link expires automatically.",
        ]
      : []),
    `Note: Your institutional school code (${params.schoolCode}) is for institutional operations and exams — it is not your login password.`,
  ];

  const ctaUrl = params.passwordSetupLink
    ? params.passwordSetupLink
    : sanitizeSafeUrl(params.portalPath || "/portal/school/payments");

  const resolvedTpl = await resolveAdminConfiguredTemplate("school_onboarding", params.dbOverride);

  const templateParams: BrandedEmailTemplateParams = {
    title: `School Partnership Ready — ${params.schoolName}`,
    eyebrow: resolvedTpl.eyebrow || "INSTITUTIONAL PARTNERSHIP",
    layoutVariant: resolvedTpl.layoutVariant || "editorial_hero",
    heroImageUrl: resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    accentColor: resolvedTpl.accentColor || "#B91C1C",
    previewText: `Your Jaystarbliss Studios School Portal for ${params.schoolName} is ready.`,
    greeting: `Dear ${params.contactName || "School Administrator"},`,
    messageLines,
    highlightBox: {
      title: "School Portal Details",
      items: highlightItems,
    },
    cta: {
      text: hasSetupLink ? "Set Your Password & Open Portal" : "Open School Portal",
      url: ctaUrl,
    },
    footerNote:
      resolvedTpl.footerNote ||
      `Need help getting started? Reply directly to this email or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to: params.to,
    subject: `School Partnership Approved — ${params.schoolName} | Jaystarbliss Studios`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: hasSetupLink ? "account_security" : "admission",
    recipientUid: params.schoolAdminUid || null,
    recipientRole: "school",
    notificationId: params.notificationId || null,
    idempotencyKey: params.idempotencyKey || `school_onboard_${params.schoolId}`,
    templateKey: resolvedTpl.id || "school_onboarding",
    templateName: resolvedTpl.name || "School Administrator Welcome",
    containsSensitiveCredentials: hasSetupLink,
    retryTemplateData: hasSetupLink
      ? null
      : {
          template: "branded_notice",
          ...templateParams,
        },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Resolves active platform administrator email addresses from Firestore `users`
 * (and always includes the configured primary platform admin email).
 */
export async function resolvePlatformAdminEmails(
  dbOverride?: EmailDeliveryDbLike | null
): Promise<string[]> {
  const emails = new Set<string>();
  const primaryCheck = validateRecipientEmail(RESEND_CONFIG.platformAdminEmail);
  if (primaryCheck.valid && primaryCheck.normalized) {
    emails.add(primaryCheck.normalized);
  }

  const db = dbOverride ?? (hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null);
  if (db) {
    try {
      const snap = await db
        .collection("users")
        .where("role", "in", [
          "admin",
          "ADMIN",
          "super_admin",
          "SUPER_ADMIN",
          "superadmin",
          "SUPERADMIN",
          "education_admin",
          "EDUCATION_ADMIN",
          "finance_admin",
          "FINANCE_ADMIN",
        ])
        .limit(30)
        .get();
      for (const docSnap of snap.docs || []) {
        const data = docSnap.data() || {};
        const status = String(data.accountStatus || data.status || "ACTIVE").toUpperCase();
        if (["DISABLED", "SUSPENDED", "BANNED"].includes(status)) continue;
        const checked = validateRecipientEmail(data.email);
        if (checked.valid && checked.normalized) {
          emails.add(checked.normalized);
        }
      }
    } catch (err) {
      console.warn("[Email] Could not resolve admin emails from Firestore:", err);
    }
  }

  return Array.from(emails);
}

/**
 * Resolves billing administrator email recipients with strict separation between
 * production (`jstarblissstudios@gmail.com` + active billing/platform admins) and
 * explicit test/staging mode (`johnrufai@gmail.com`).
 *
 * Production real parent financial alerts NEVER route to the test recipient unless
 * `BILLING_NOTIFICATION_MODE=test` is explicitly set in a non-production environment.
 */
export async function resolveBillingAdminNotificationRecipients(
  dbOverride?: EmailDeliveryDbLike | null
): Promise<{ mode: "production" | "test"; primaryEmail: string; emails: string[] }> {
  const modeEnv = String(process.env.BILLING_NOTIFICATION_MODE || "").trim().toLowerCase();
  const netlifyContext = String(process.env.CONTEXT || "").trim().toLowerCase();
  const isExplicitTestMode =
    modeEnv === "test" ||
    modeEnv === "staging" ||
    (netlifyContext !== "production" &&
      netlifyContext !== "" &&
      String(process.env.ALLOW_TEST_BILLING_EMAIL || "").toLowerCase() === "true");

  if (isExplicitTestMode) {
    const testCheck = validateRecipientEmail(RESEND_CONFIG.billingTestAdminEmail);
    const primaryTest = testCheck.valid && testCheck.normalized ? testCheck.normalized : "johnrufai@gmail.com";
    return {
      mode: "test",
      primaryEmail: primaryTest,
      emails: [primaryTest],
    };
  }

  const emails = new Set<string>();
  const primaryCheck = validateRecipientEmail(RESEND_CONFIG.platformAdminEmail);
  const primaryEmail =
    primaryCheck.valid && primaryCheck.normalized
      ? primaryCheck.normalized
      : "jstarblissstudios@gmail.com";
  emails.add(primaryEmail);

  const activeAdmins = await resolvePlatformAdminEmails(dbOverride);
  for (const addr of activeAdmins) {
    emails.add(addr);
  }

  return {
    mode: "production",
    primaryEmail,
    emails: Array.from(emails),
  };
}

export const escapeEmailHtml = escapeHtml;

export interface ActionableEmailParams {
  to?: string | string[];
  notifyPlatformAdmins?: boolean;
  schoolId?: string | null;
  recipientUids?: string[];
  recipientName?: string;
  title: string;
  message: string;
  category?: string;
  priority?: "normal" | "high" | "urgent";
  details?: Array<{ label: string; value: string }>;
  actionPath?: string;
  actionText?: string;
  replyTo?: string;
  footerNote?: string;
  idempotencyKeyPrefix?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}

/**
 * Dispatches actionable operational/notification emails INDIVIDUALLY per recipient
 * (NEVER grouping multiple recipients into a single `to:` header).
 */
export async function sendActionableNotificationEmail(params: ActionableEmailParams): Promise<{
  success: boolean;
  id?: string;
  error?: string;
  recipients: string[];
  results: EmailSendResult[];
}> {
  const recipientSet = new Set<string>();
  if (params.to) {
    const list = Array.isArray(params.to) ? params.to : [params.to];
    for (const addr of list) {
      const checked = validateRecipientEmail(addr);
      if (checked.valid && checked.normalized) recipientSet.add(checked.normalized);
    }
  }
  if (params.notifyPlatformAdmins) {
    const adminEmails = await resolvePlatformAdminEmails(params.dbOverride);
    adminEmails.forEach((email) => recipientSet.add(email));
  }

  const db = params.dbOverride ?? (hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null);
  if (db && params.schoolId) {
    try {
      const schoolSnap = await db.collection("schools").doc(params.schoolId).get();
      if (schoolSnap?.exists) {
        const s = schoolSnap.data() || {};
        for (const candidate of [s.contactEmail, s.email, s.adminEmail]) {
          const checked = validateRecipientEmail(candidate);
          if (checked.valid && checked.normalized) recipientSet.add(checked.normalized);
        }
      }
      const schoolAdminsSnap = await db
        .collection("users")
        .where("schoolId", "==", params.schoolId)
        .limit(20)
        .get();
      for (const docSnap of schoolAdminsSnap.docs || []) {
        const u = docSnap.data() || {};
        const roleLower = String(u.role || "").toLowerCase();
        if (roleLower === "school" || roleLower === "school_admin" || roleLower === "schooladmin") {
          const checked = validateRecipientEmail(u.email);
          if (checked.valid && checked.normalized) recipientSet.add(checked.normalized);
        }
      }
    } catch (err) {
      console.warn("[Email] Could not resolve school admin emails:", err);
    }
  }

  if (db && Array.isArray(params.recipientUids) && params.recipientUids.length > 0) {
    const uniqueUids = Array.from(new Set(params.recipientUids.map((u) => String(u || "").trim()).filter(Boolean))).slice(0, 50);
    await Promise.all(
      uniqueUids.map(async (uid) => {
        try {
          const uSnap = await db.collection("users").doc(uid).get();
          if (uSnap?.exists) {
            const checked = validateRecipientEmail(uSnap.data()?.email);
            if (checked.valid && checked.normalized) recipientSet.add(checked.normalized);
          }
        } catch {
          // Ignore individual lookup errors
        }
      })
    );
  }

  const recipients = Array.from(recipientSet);
  if (recipients.length === 0) {
    return {
      success: false,
      error: "No valid recipient emails resolved.",
      recipients: [],
      results: [],
    };
  }

  const actionUrl = sanitizeSafeUrl(params.actionPath || "/portal");
  const priorityTag =
    params.priority === "urgent"
      ? "[URGENT] "
      : params.priority === "high"
      ? "[Action Required] "
      : "";

  const category = resolveEmailCategory(params.category);
  const templateParams: BrandedEmailTemplateParams = {
    title: params.title,
    priority: params.priority,
    previewText: params.message.slice(0, 120),
    greeting: params.recipientName ? `Hello ${params.recipientName},` : "Hello,",
    messageLines: params.message.split(/\n+/).filter((l) => l.trim().length > 0),
    highlightBox:
      params.details && params.details.length > 0
        ? {
            title: params.category || "Notification Details",
            items: params.details,
          }
        : undefined,
    cta: {
      text: params.actionText || "Open in Jaystarbliss Portal",
      url: actionUrl,
    },
    footerNote:
      params.footerNote ||
      "This alert was sent automatically by Jaystarbliss Studios so you can review and act promptly.",
  };

  const html = buildBrandedEmailHtml(templateParams);
  const text = buildPlainTextEmail(templateParams);
  const subject = `${priorityTag}${params.title} — Jaystarbliss Studios`;

  // Send INDIVIDUAL messages per recipient (never CC/BCC/multi-To exposure)
  const results: EmailSendResult[] = [];
  for (const recipient of recipients) {
    const perRecipientIdem = params.idempotencyKeyPrefix
      ? `${params.idempotencyKeyPrefix}_${normalizeSuppressionKey(recipient).slice(0, 16)}`
      : undefined;
    const res = await sendResendEmail({
      to: recipient,
      subject,
      html,
      text,
      replyTo: params.replyTo,
      category,
      idempotencyKey: perRecipientIdem,
      templateKey: "actionable_notification",
      retryTemplateData: {
        template: "branded_notice",
        ...templateParams,
      },
      fetchImpl: params.fetchImpl,
      dbOverride: params.dbOverride,
    });
    results.push(res);
  }

  const firstSuccess = results.find((r) => r.accepted);
  const failed = results.filter((r) => !r.accepted);

  return {
    success: results.length > 0 && failed.length === 0,
    id: firstSuccess?.id,
    error: failed.length > 0 ? failed[0]?.error : undefined,
    recipients,
    results,
  };
}

/**
 * Sends an immediate internal alert to platform administrators when a new
 * client inquiry, consultation request, or partnership submission arrives.
 */
export async function sendAdminInquiryAlert(params: {
  clientName: string;
  clientEmail: string;
  clientPhone?: string;
  serviceCategory?: string;
  inquiryType?: string;
  subject?: string;
  summary?: string;
  message?: string;
  referenceId?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const serviceCategory =
    String(params.serviceCategory || params.inquiryType || params.subject || "General Inquiry").trim();
  const summary = String(params.summary || params.message || "").trim() || undefined;

  return sendActionableNotificationEmail({
    notifyPlatformAdmins: true,
    title: `New Client Inquiry: ${params.subject || serviceCategory}`,
    message: `${params.clientName} (${params.clientEmail}) submitted a new ${serviceCategory} inquiry.${
      summary ? `\n\nMessage: ${summary}` : ""
    }`,
    category: "support_inquiry",
    priority: "high",
    details: [
      { label: "Client Name", value: params.clientName },
      { label: "Email", value: params.clientEmail },
      ...(params.clientPhone ? [{ label: "Phone / WhatsApp", value: params.clientPhone }] : []),
      { label: "Category", value: serviceCategory },
      ...(params.subject && params.subject !== serviceCategory
        ? [{ label: "Subject", value: params.subject }]
        : []),
      ...(params.referenceId ? [{ label: "Reference ID", value: params.referenceId }] : []),
    ],
    actionPath: "/admin/inquiries",
    actionText: "Review Inquiry in Admin Panel",
    replyTo: params.clientEmail,
    idempotencyKeyPrefix: params.referenceId ? `admin_inquiry_${params.referenceId}` : undefined,
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

export type SubscriptionReminderAccountType =
  | "SCHOOL"
  | "PARENT"
  | "STUDENT_SELF_FUNDED"
  | "INDIVIDUAL_STUDENT"
  | "SCHOOL_STUDENT_LOCKDOWN"
  | "PARENT_CHILD_LOCKDOWN";

export type SubscriptionReminderStage =
  | "PRE_DUE_7D"
  | "DUE_TODAY"
  | "LOCKDOWN_ACTIVATED";

/**
 * Branded subscription & billing due reminder email covering:
 *  - PRE_DUE_7D (7 days before due date)
 *  - DUE_TODAY (due today / 7-day grace period start)
 *  - LOCKDOWN_ACTIVATED (grace period expired / portal restricted)
 */
export async function sendSubscriptionReminderEmail(params: {
  to: string;
  recipientUid?: string;
  recipientName: string;
  accountType: SubscriptionReminderAccountType;
  stage: SubscriptionReminderStage;
  accountLabel: string;
  planOrProgrammeName: string;
  childName?: string | null;
  amountDue: number;
  currency?: string;
  dueDateFormatted: string;
  graceEndsAtFormatted: string;
  billingPath: string;
  relatedSubscriptionId?: string | null;
  notificationId?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const isSchoolStudentLockdown = params.accountType === "SCHOOL_STUDENT_LOCKDOWN";
  const isParentChildLockdown = params.accountType === "PARENT_CHILD_LOCKDOWN";
  const isNonPayerStudentLockdown = isSchoolStudentLockdown || isParentChildLockdown;

  const symbol = params.currency === "USD" ? "$" : params.currency === "GBP" ? "£" : "₦";
  const amountFormatted = `${symbol}${Number(params.amountDue || 0).toLocaleString()}`;
  const billingUrl = sanitizeSafeUrl(params.billingPath || "/portal");

  const stageTitle = isSchoolStudentLockdown
    ? `School Portal Access Temporarily Restricted — ${params.planOrProgrammeName}`
    : isParentChildLockdown
    ? `Learning Portal Access Temporarily Restricted — ${params.planOrProgrammeName}`
    : params.stage === "PRE_DUE_7D"
    ? `Upcoming Renewal Reminder (7 Days) — ${params.planOrProgrammeName}`
    : params.stage === "DUE_TODAY"
    ? `Payment Due Today (7-Day Grace Period Active) — ${params.planOrProgrammeName}`
    : `Portal Access Restricted — Payment Overdue (${params.planOrProgrammeName})`;

  const messageLines: string[] = isSchoolStudentLockdown
    ? [
        `Access to your school-sponsored classes and assessments for ${params.planOrProgrammeName} (${params.accountLabel}) has been temporarily restricted.`,
        `Please contact your school administrator for further information regarding institutional access.`,
      ]
    : isParentChildLockdown
    ? [
        `Access to ${params.planOrProgrammeName} (${params.accountLabel}) has been temporarily restricted.`,
        `Please contact your parent or guardian for more information about restoring your programme access.`,
      ]
    : params.stage === "PRE_DUE_7D"
    ? [
        `This is a friendly reminder that your subscription for ${params.planOrProgrammeName} (${params.accountLabel}) is due in 7 days on ${params.dueDateFormatted} (Africa/Lagos).`,
        `Amount Due: ${amountFormatted}. Renewing on or before the due date ensures uninterrupted access to classes, assessments, and Coding Lab.`,
      ]
    : params.stage === "DUE_TODAY"
    ? [
        `Your subscription payment of ${amountFormatted} for ${params.planOrProgrammeName} (${params.accountLabel}) is due today (${params.dueDateFormatted}).`,
        `A 7-day grace period is now active through ${params.graceEndsAtFormatted}. Please complete payment before the grace period expires to prevent automatic portal restriction.`,
      ]
    : [
        `The 7-day grace period for ${params.planOrProgrammeName} (${params.accountLabel}) expired on ${params.graceEndsAtFormatted}, and portal access has been temporarily restricted.`,
        `Please settle the outstanding balance of ${amountFormatted} in your Billing Center to restore full learning access immediately.`,
      ];

  const highlightItems: Array<{ label: string; value: string }> = isNonPayerStudentLockdown
    ? [
        { label: "Account", value: params.accountLabel },
        ...(params.childName ? [{ label: "Learner", value: params.childName }] : []),
        { label: "Programme", value: params.planOrProgrammeName },
        { label: "Access Status", value: "Temporarily Restricted" },
      ]
    : [
        { label: "Account", value: params.accountLabel },
        ...(params.childName ? [{ label: "Learner", value: params.childName }] : []),
        { label: "Programme / Plan", value: params.planOrProgrammeName },
        { label: "Amount Due", value: amountFormatted },
        { label: "Due Date", value: params.dueDateFormatted },
        { label: "Grace Period Ends", value: params.graceEndsAtFormatted },
      ];

  const recipientRole =
    params.accountType === "SCHOOL"
      ? "school"
      : params.accountType === "PARENT"
      ? "parent"
      : "student";

  const subEventKey: SystemEmailTemplateId =
    params.stage === "PRE_DUE_7D"
      ? "payment_reminder"
      : params.stage === "DUE_TODAY"
      ? "payment_due_today"
      : "access_restriction";
  const resolvedTpl = await resolveAdminConfiguredTemplate(subEventKey, params.dbOverride);

  const templateParams: BrandedEmailTemplateParams = {
    title: stageTitle,
    eyebrow:
      resolvedTpl.eyebrow ||
      (params.stage === "LOCKDOWN_ACTIVATED"
        ? "ACCESS RESTRICTION"
        : params.stage === "DUE_TODAY"
        ? "PAYMENT DUE TODAY"
        : "BILLING REMINDER"),
    layoutVariant:
      resolvedTpl.layoutVariant ||
      (params.stage === "LOCKDOWN_ACTIVATED" ? "transactional_minimal" : "billing_summary"),
    statusTone:
      params.stage === "LOCKDOWN_ACTIVATED"
        ? "danger"
        : params.stage === "DUE_TODAY"
        ? "warning"
        : "info",
    previewText: isNonPayerStudentLockdown
      ? `${params.planOrProgrammeName} — Portal access temporarily restricted`
      : `${params.planOrProgrammeName} — ${amountFormatted} due ${params.dueDateFormatted}`,
    greeting: `Dear ${params.recipientName || "Valued Member"},`,
    messageLines,
    highlightBox: {
      title: isNonPayerStudentLockdown ? "Portal Access Summary" : "Subscription Billing Summary",
      items: highlightItems,
    },
    ...(isNonPayerStudentLockdown
      ? {}
      : {
          cta: {
            text: params.stage === "LOCKDOWN_ACTIVATED" ? "Pay Now & Restore Access" : "Open Billing Center",
            url: billingUrl,
          },
        }),
    footerNote: isSchoolStudentLockdown
      ? `Please reach out to your school administrator or contact ${getReplyToEmail()} for general support.`
      : isParentChildLockdown
      ? `Please contact your parent or guardian for account updates.`
      : `Need assistance or have already paid via bank transfer? Reply to this email or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to: params.to,
    subject: `[Jaystarbliss Studios] ${stageTitle}`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: params.stage === "LOCKDOWN_ACTIVATED" ? "account_restriction" : "payment_reminder",
    priority: 1,
    recipientUid: params.recipientUid || null,
    recipientRole,
    relatedSubscriptionId: params.relatedSubscriptionId || null,
    idempotencyKey: params.idempotencyKey || undefined,
    templateKey: resolvedTpl.id || subEventKey,
    templateName: resolvedTpl.name || stageTitle,
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

/**
 * Re-renders a safe retry template from an `emailDeliveries` document and re-attempts
 * Resend delivery via the central service.
 */
export async function retryEmailDeliveryFromRecord(params: {
  record: Record<string, any>;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}): Promise<EmailSendResult> {
  const { record } = params;
  const templateData = record.retryTemplateData as RetrySafeTemplateData | null | undefined;
  const recipientEmail = String(record.recipientEmail || "").trim().toLowerCase();
  const category = resolveEmailCategory(record.category);

  if (!templateData) {
    return {
      success: false,
      accepted: false,
      deliveryId: String(record.deliveryId || ""),
      resendMessageId: null,
      status: "FAILED",
      recipient: recipientEmail,
      category,
      error: "No safe retry template data is stored for this email.",
      retryable: false,
    };
  }

  const html = buildBrandedEmailHtml(templateData);
  const text = buildPlainTextEmail(templateData);
  const nextAttempt = Number(record.attemptCount || 0) + 1;

  return sendResendEmail({
    to: recipientEmail,
    subject: String(record.subject || templateData.title),
    html,
    text,
    category,
    recipientUid: record.recipientUid || null,
    recipientRole: record.recipientRole || null,
    notificationId: record.notificationId || null,
    relatedPaymentId: record.relatedPaymentId || null,
    relatedSubscriptionId: record.relatedSubscriptionId || null,
    // Derive a unique Resend retry key while updating the SAME deliveryId record in Firestore
    idempotencyKey: `${record.idempotencyKey || record.deliveryId}_retry_${nextAttempt}`,
    existingDeliveryId: String(record.deliveryId),
    templateKey: record.templateKey || templateData.template,
    retryTemplateData: templateData,
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

// =============================================================================
// BRANDED NEW-USER WELCOME SIGN-UP EMAIL (PARENT / STUDENT / TUTOR / SCHOOL)
// =============================================================================
export async function sendWelcomeSignupEmail(params: {
  to: string;
  uid: string;
  recipientName: string;
  role: "parent" | "student" | "tutor" | "school" | string;
  username?: string;
  programInterest?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const normRole = String(params.role || "student").trim().toLowerCase();
  const roleEventKey: SystemEmailTemplateId =
    normRole === "parent"
      ? "parent_onboarding"
      : normRole === "tutor" || normRole === "staff"
      ? "tutor_onboarding"
      : normRole === "school"
      ? "school_onboarding"
      : "welcome_signup";

  const resolvedTpl = await resolveAdminConfiguredTemplate(roleEventKey, params.dbOverride);

  const roleLabel =
    normRole === "parent"
      ? "Parent / Guardian"
      : normRole === "tutor" || normRole === "staff"
      ? "Faculty / Tutor Applicant"
      : normRole === "school"
      ? "Partner School"
      : "Independent Student";

  const portalPath =
    normRole === "parent"
      ? "/portal/parent"
      : normRole === "tutor" || normRole === "staff"
      ? "/portal/staff"
      : normRole === "school"
      ? "/portal/school"
      : "/portal/student";

  const nextStepText =
    normRole === "parent"
      ? "Verify your email address, sign in to your Parent Portal, and add your child's profile to enrol in programmes."
      : normRole === "tutor" || normRole === "staff"
      ? "Our Academic Operations desk is reviewing your faculty credentials and will notify you once your teaching profile is verified."
      : normRole === "school"
      ? "Sign in to your School Portal to coordinate classes, track student progress, and view official academic reports."
      : "Verify your email address and sign in to your Student Portal to follow your programme onboarding and upcoming sessions.";

  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Account Type", value: roleLabel },
    { label: "Registered Email", value: params.to },
    ...(params.username ? [{ label: "Username", value: `@${params.username}` }] : []),
    ...(params.programInterest ? [{ label: "Programme Interest", value: params.programInterest }] : []),
    { label: "Status", value: "Account Created" },
  ];

  const heading =
    resolvedTpl.heading && !resolvedTpl.heading.includes("{{")
      ? resolvedTpl.heading
      : `Welcome to Jaystarbliss Studios, ${params.recipientName || "Friend"}`;

  const templateParams: BrandedEmailTemplateParams = {
    title: heading,
    eyebrow: resolvedTpl.eyebrow || "WELCOME TO JAYSTARBLISS",
    layoutVariant: resolvedTpl.layoutVariant || "editorial_hero",
    heroImageUrl: resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    accentColor: resolvedTpl.accentColor || "#B91C1C",
    previewText:
      resolvedTpl.previewText ||
      `Thank you for signing up with Jaystarbliss Studios, ${params.recipientName || ""}!`.trim(),
    greeting: `Hello ${params.recipientName || "there"},`,
    messageLines: [
      `Thank you for signing up with Jaystarbliss Studios! We are excited to welcome you as a ${roleLabel}.`,
      nextStepText,
      "Please check your inbox for your email verification link so your account remains secure and receives all important studio updates.",
    ],
    highlightBox: {
      title: "Your Account Details",
      items: highlightItems,
    },
    cta: {
      text: resolvedTpl.ctaText || "Open Your Jaystarbliss Portal",
      url: sanitizeSafeUrl(portalPath),
    },
    footerNote:
      resolvedTpl.footerNote ||
      `Welcome aboard! Reply directly to this email anytime or contact ${getReplyToEmail()}.`,
  };

  return sendResendEmail({
    to: params.to,
    subject:
      resolvedTpl.subject && !resolvedTpl.subject.includes("{{")
        ? resolvedTpl.subject
        : `Welcome to Jaystarbliss Studios — Thank You for Signing Up`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "welcome_signup",
    priority: 2,
    recipientUid: params.uid,
    recipientRole: normRole,
    idempotencyKey: params.idempotencyKey || `welcome_signup_${params.uid}`,
    templateKey: resolvedTpl.id || roleEventKey,
    templateName: resolvedTpl.name || "Welcome Sign-Up Email",
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

// =============================================================================
// ACADEMIC PERFORMANCE REPORT EMAIL DELIVERY (WITH OPTIONAL PDF ATTACHMENT)
// =============================================================================
export async function sendAcademicReportEmail(params: {
  to: string;
  recipientUid?: string | null;
  recipientName: string;
  recipientRole: "parent" | "student" | "school" | string;
  reportType: "performance_report" | "school_report";
  reportId: string;
  reportRef: string;
  reportVersion?: number;
  studentName: string;
  periodLabel: string;
  programName?: string;
  className?: string;
  overallPercentage?: number | null;
  overallGrade?: string | null;
  classification?: string | null;
  attendanceRate?: number | null;
  tutorRemarks?: string | null;
  portalPath: string;
  /** Optional verified restricted Google Drive URL (only included if explicitly verified & non-public-guess) */
  driveUrl?: string | null;
  /** Optional PDF attachment — opt-in only; link-first delivery is the default to conserve bandwidth and reliability */
  attachment?: EmailAttachmentInput | null;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const eventKey: SystemEmailTemplateId =
    params.reportType === "school_report" ? "school_report" : "performance_report";
  const resolvedTpl = await resolveAdminConfiguredTemplate(eventKey, params.dbOverride);

  const scoreSummary =
    params.overallPercentage !== null && params.overallPercentage !== undefined
      ? `${Number(params.overallPercentage).toFixed(1)}%${params.overallGrade ? ` (Grade ${params.overallGrade})` : ""}`
      : "Recorded in Portal";

  const versionTag =
    typeof params.reportVersion === "number" && params.reportVersion > 1
      ? ` (Revised v${params.reportVersion})`
      : "";

  const safeDriveUrl =
    params.driveUrl && /^https:\/\/(drive|docs)\.google\.com\//i.test(String(params.driveUrl).trim())
      ? String(params.driveUrl).trim()
      : null;

  const highlightItems: Array<{ label: string; value: string }> = [
    { label: "Report Reference", value: `${params.reportRef}${versionTag}` },
    { label: "Learner", value: params.studentName },
    { label: "Academic Period", value: params.periodLabel },
    ...(params.programName ? [{ label: "Programme", value: params.programName }] : []),
    ...(params.className ? [{ label: "Class / Cohort", value: params.className }] : []),
    { label: "Overall Score & Grade", value: scoreSummary },
    ...(params.classification ? [{ label: "Standing", value: params.classification }] : []),
    ...(params.attendanceRate !== null && params.attendanceRate !== undefined
      ? [{ label: "Attendance Rate", value: `${Number(params.attendanceRate).toFixed(0)}%` }]
      : []),
  ];

  const messageLines: string[] = [
    `An official academic performance report (${params.reportRef}${versionTag}) for ${params.studentName} covering ${params.periodLabel} has been officially published by Jaystarbliss Dynamic Institute.`,
    params.attachment
      ? "A copy of the official PDF report is attached to this email, and you can also inspect the verified digital record anytime inside your authenticated portal."
      : "Please sign in to your authenticated Jaystarbliss Studios portal using the secure link below to review the full performance breakdown, tutor remarks, and download the official PDF.",
    ...(safeDriveUrl
      ? [`You may also open the authorized report copy via your assigned archive link: ${safeDriveUrl}`]
      : []),
  ];

  const title =
    params.reportType === "school_report"
      ? `Institutional Performance Report — ${params.studentName} (${params.periodLabel})`
      : `Official Academic Performance Report — ${params.studentName}`;

  const templateParams: BrandedEmailTemplateParams = {
    title,
    eyebrow: resolvedTpl.eyebrow || "OFFICIAL PERFORMANCE REPORT",
    layoutVariant: resolvedTpl.layoutVariant || "academic_report",
    heroImageUrl: resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    accentColor: resolvedTpl.accentColor || "#0F172A",
    previewText: `Official academic report (${params.reportRef}) for ${params.studentName} — ${scoreSummary}.`,
    greeting: `Dear ${params.recipientName || "Recipient"},`,
    messageLines,
    highlightBox: {
      title: "Verified Academic Summary",
      items: highlightItems,
    },
    secondaryNote: params.tutorRemarks
      ? `Tutor Remarks: "${params.tutorRemarks.slice(0, 480)}"`
      : undefined,
    cta: {
      text: resolvedTpl.ctaText || "View Official Report in Portal",
      url: sanitizeSafeUrl(params.portalPath),
    },
    footerNote:
      resolvedTpl.footerNote ||
      "This academic record is confidential and shared only with authorized learners, parents/guardians, or partner school administrators.",
  };

  const versionSuffix = `v${Math.max(1, Number(params.reportVersion || 1))}`;
  const roleSlug = String(params.recipientRole || "recipient").toLowerCase().replace(/[^a-z0-9_-]/g, "");

  return sendResendEmail({
    to: params.to,
    subject: `${title}${versionTag} — Jaystarbliss Studios`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    attachments: params.attachment ? [params.attachment] : undefined,
    category: "academic_report",
    priority: 1,
    recipientUid: params.recipientUid || null,
    recipientRole: params.recipientRole,
    relatedReportId: params.reportId,
    idempotencyKey:
      params.idempotencyKey ||
      `academic_report_${params.reportId}_${versionSuffix}_${roleSlug}_${normalizeSuppressionKey(params.to).slice(0, 12)}`,
    templateKey: resolvedTpl.id || eventKey,
    templateName: resolvedTpl.name || "Academic Performance Report",
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

// =============================================================================
// RETAINED: PUBLIC NEWSLETTER WELCOME EMAIL HELPER
// =============================================================================
export async function sendNewsletterWelcomeEmail(params: {
  to: string;
  name?: string;
  unsubscribeUrl?: string;
}) {
  const resolvedTpl = await resolveAdminConfiguredTemplate("newsletter");
  const templateParams: BrandedEmailTemplateParams = {
    title: "Welcome to Jaystarbliss Studios Updates",
    eyebrow: resolvedTpl.eyebrow || "JAYSTARBLISS DISPATCH",
    layoutVariant: resolvedTpl.layoutVariant || "newsletter_feature",
    heroImageUrl: resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    accentColor: resolvedTpl.accentColor || "#B91C1C",
    previewText: "Thank you for subscribing to Jaystarbliss Studios digital literacy news and studio updates.",
    greeting: params.name ? `Hello ${params.name},` : "Hello,",
    messageLines: [
      "Thank you for subscribing to Jaystarbliss Studios updates! You will receive curated announcements on upcoming cohorts, coding workshops, and digital literacy programmes for learners of all ages worldwide.",
      "You can opt out at any time using the link below.",
    ],
    cta: params.unsubscribeUrl
      ? { text: "Manage Subscription", url: params.unsubscribeUrl }
      : { text: "Visit Jaystarbliss Studios", url: resolvePublicAppUrl() },
    unsubscribeUrl: params.unsubscribeUrl,
    footerNote: `Sent with care by Jaystarbliss Studios (${getReplyToEmail()}).`,
  };

  return sendResendEmail({
    to: params.to,
    subject: "Welcome to Jaystarbliss Studios Updates",
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "general_broadcast",
    templateKey: resolvedTpl.id || "newsletter",
    templateName: resolvedTpl.name || "Editorial Newsletter & Showcase",
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
  });
}

// =============================================================================
// WORKSTREAM D & H: SCHEDULE TIME-ZONE / DST ADJUSTMENT & LIFECYCLE EMAILS
// =============================================================================

export async function sendClassTimezoneAdjustmentEmail(params: {
  to: string;
  recipientUid?: string | null;
  recipientName: string;
  recipientRole: "parent" | "student" | "tutor" | "school" | string;
  scheduleId: string;
  scheduleGroupId: string;
  classTitle: string;
  programName: string;
  studentName?: string;
  tutorName?: string;
  previousDateLabel: string;
  previousLocalTimeRange: string;
  newDateLabel: string;
  newLocalTimeRange: string;
  anchorTimeZone: string;
  anchorLocalTimeRange: string;
  recipientTimeZone: string;
  portalPath?: string;
  idempotencyKey: string;
  fetchImpl?: typeof fetch;
  dbOverride?: EmailDeliveryDbLike | null;
}) {
  const resolvedTpl = await resolveAdminConfiguredTemplate("class_timezone_adjustment", params.dbOverride);
  const title = `Class Time Adjustment Notice: ${params.classTitle}`;
  const greetingName = params.recipientName || "Valued Member";

  const templateParams: BrandedEmailTemplateParams = {
    title,
    eyebrow: resolvedTpl.eyebrow || "SCHEDULE TIME-ZONE NOTICE",
    layoutVariant: resolvedTpl.layoutVariant || "transactional_minimal",
    heroImageUrl: resolvedTpl.heroImageUrl,
    heroImageAlt: resolvedTpl.heroImageAlt,
    accentColor: resolvedTpl.accentColor || "#B91C1C",
    statusTone: "warning",
    previewText: `${params.classTitle}: local start time shifts to ${params.newLocalTimeRange} starting ${params.newDateLabel}.`,
    greeting: `Dear ${greetingName},`,
    messageLines: [
      `Due to a seasonal daylight-saving clock change, upcoming sessions for ${params.classTitle} (${params.programName}) will start at a shifted local time in your time zone (${params.recipientTimeZone}).`,
      `Your previous local slot was ${params.previousLocalTimeRange}. Starting ${params.newDateLabel}, your local class time becomes ${params.newLocalTimeRange}, while the anchored programme schedule stays fixed at ${params.anchorLocalTimeRange}.`,
      "Please check your portal schedule before joining your next session.",
    ],
    highlightBox: {
      title: "Updated Local Timetable Details",
      items: [
        { label: "Class / Programme", value: `${params.classTitle} (${params.programName})` },
        ...(params.studentName ? [{ label: "Learner", value: params.studentName }] : []),
        ...(params.tutorName ? [{ label: "Assigned Tutor", value: params.tutorName }] : []),
        { label: "Previous Local Time", value: `${params.previousLocalTimeRange}` },
        { label: "New Local Time", value: `${params.newLocalTimeRange} (${params.recipientTimeZone})` },
        { label: "Effective From", value: params.newDateLabel },
        { label: "Anchored Reference", value: params.anchorLocalTimeRange },
      ],
    },
    cta: {
      text: resolvedTpl.ctaText || "View Updated Timetable",
      url: sanitizeSafeUrl(params.portalPath || "/portal"),
    },
    footerNote:
      resolvedTpl.footerNote ||
      "This mandatory timetable adjustment notice ensures you never miss a live class during seasonal clock changes.",
  };

  return sendResendEmail({
    to: params.to,
    subject: `[Jaystarbliss Studios] ${title}`,
    html: buildBrandedEmailHtml(templateParams),
    text: buildPlainTextEmail(templateParams),
    category: "schedule_change",
    priority: 1,
    recipientUid: params.recipientUid || null,
    recipientRole: String(params.recipientRole || "student").toLowerCase(),
    idempotencyKey: params.idempotencyKey,
    templateKey: resolvedTpl.id || "class_timezone_adjustment",
    templateName: resolvedTpl.name || "Class Time-Zone & DST Clock Shift Alert",
    retryTemplateData: {
      template: "branded_notice",
      ...templateParams,
    },
    fetchImpl: params.fetchImpl,
    dbOverride: params.dbOverride,
  });
}

export interface ScheduleLifecycleRecipient {
  uid?: string | null;
  name: string;
  email?: string | null;
  role: "parent" | "student" | "tutor" | "school";
  timeZone?: string | null;
  portalPath?: string;
}

/**
 * Dispatches mandatory schedule lifecycle notifications (portal + email) individually
 * for confirmed sessions, cancellations, reschedules, and anchor/time changes.
 * Non-fatal: individual recipient delivery issues never break schedule mutations.
 */
export async function sendScheduleLifecycleNotificationEmail(params: {
  schedule: Record<string, any>;
  kind: ScheduleNotificationKind;
  recipients: ScheduleLifecycleRecipient[];
  reason?: string;
  replacementSummary?: string;
  revisionToken?: string;
  dbOverride?: EmailDeliveryDbLike | null;
  fetchImpl?: typeof fetch;
}): Promise<{ dispatchedCount: number; skippedCount: number }> {
  let dispatchedCount = 0;
  let skippedCount = 0;
  const seenRecipientKeys = new Set<string>();
  const now = new Date();
  const scheduleId = String(params.schedule?.id || "schedule");

  for (const recipient of params.recipients || []) {
    const emailCheck = validateRecipientEmail(recipient.email);
    const dedupeIdentity =
      (recipient.uid && String(recipient.uid).trim()) ||
      (emailCheck.normalized && emailCheck.normalized) ||
      "";
    if (!dedupeIdentity || seenRecipientKeys.has(dedupeIdentity.toLowerCase())) {
      skippedCount += 1;
      continue;
    }
    seenRecipientKeys.add(dedupeIdentity.toLowerCase());

    const elig = evaluateScheduleNotificationEligibility(
      params.schedule,
      dedupeIdentity,
      params.kind,
      now
    );
    if (!elig.eligible) {
      skippedCount += 1;
      continue;
    }

    const formatted = formatScheduleNotificationContent(
      params.schedule,
      recipient.timeZone,
      dedupeIdentity,
      params.kind
    );
    const rev = params.revisionToken
      ? `_${String(params.revisionToken).replace(/[^a-zA-Z0-9_-]/g, "_")}`
      : "";
    const dedupeKey = `${elig.dedupeKey}${rev}`;

    const portalPath =
      recipient.portalPath ||
      (recipient.role === "tutor"
        ? "/portal/staff"
        : recipient.role === "parent"
        ? "/portal/parent"
        : recipient.role === "school"
        ? "/portal/school"
        : "/portal/student");

    const title = String(params.schedule?.title || params.schedule?.programName || "Class Session").trim();
    const extraLine = params.replacementSummary
      ? `New schedule details: ${params.replacementSummary}.`
      : params.reason
      ? `Details: ${params.reason}`
      : "";

    const bodyLines = [
      formatted.summaryLine,
      ...(extraLine ? [extraLine] : []),
      "All dates and times above are displayed in your local portal time zone.",
    ];

    if (recipient.uid) {
      await createPortalNotification({
        recipientId: String(recipient.uid),
        title: formatted.subject,
        message: [formatted.summaryLine, extraLine].filter(Boolean).join(" "),
        type: "schedule_change",
        category: "schedule_change",
        actionUrl: portalPath,
        actionText: "Open Class Schedule",
        notificationDocId: dedupeKey,
        sendEmail: false,
        data: {
          scheduleId,
          scheduleGroupId: params.schedule?.scheduleGroupId || null,
          kind: params.kind,
          recipientTimeZone: formatted.recipientTimeZone,
        },
        dbOverride: params.dbOverride,
      }).catch(() => null);
    }

    if (emailCheck.valid && emailCheck.normalized) {
      const templateParams: BrandedEmailTemplateParams = {
        title: formatted.subject,
        eyebrow:
          params.kind === "CANCELLATION"
            ? "CLASS CANCELLED"
            : params.kind === "RESCHEDULED"
            ? "CLASS RESCHEDULED"
            : params.kind === "CONFIRMATION"
            ? "CLASS CONFIRMED"
            : "TIMETABLE UPDATE",
        layoutVariant: "transactional_minimal",
        statusTone:
          params.kind === "CANCELLATION"
            ? "danger"
            : params.kind === "RESCHEDULED" || params.kind === "TIME_ANCHOR_SHIFT"
            ? "warning"
            : "info",
        previewText: formatted.summaryLine,
        greeting: `Hello ${recipient.name || "there"},`,
        messageLines: bodyLines,
        highlightBox: {
          title: "Class Schedule Summary",
          items: [
            { label: "Session", value: title },
            { label: "Date (Your Time Zone)", value: formatted.recipientDateLabel },
            {
              label: "Time (Your Time Zone)",
              value: `${formatted.recipientTimeRange} (${formatted.recipientTimeZone})`,
            },
            ...(formatted.differsFromSourceTimeZone
              ? [
                  {
                    label: "Anchored Time",
                    value: `${formatted.sourceDateLabel}, ${formatted.sourceTimeRange} (${formatted.sourceTimeZone})`,
                  },
                ]
              : []),
            ...(params.replacementSummary ? [{ label: "Updated Slot", value: params.replacementSummary }] : []),
          ],
        },
        cta: {
          text: "Open Class Schedule",
          url: sanitizeSafeUrl(portalPath),
        },
        footerNote:
          "You received this mandatory timetable notice because your class schedule was confirmed or updated.",
      };

      await sendResendEmail({
        to: emailCheck.normalized,
        subject: `[Jaystarbliss Studios] ${formatted.subject}`,
        html: buildBrandedEmailHtml(templateParams),
        text: buildPlainTextEmail(templateParams),
        category: "schedule_change",
        priority: 1,
        recipientUid: recipient.uid || null,
        recipientRole: recipient.role,
        idempotencyKey: dedupeKey,
        templateKey: "academic_notification",
        templateName: formatted.subject,
        retryTemplateData: {
          template: "branded_notice",
          ...templateParams,
        },
        fetchImpl: params.fetchImpl,
        dbOverride: params.dbOverride,
      }).catch(() => null);
    }

    dispatchedCount += 1;
  }

  return { dispatchedCount, skippedCount };
}
