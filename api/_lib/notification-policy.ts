/**
 * Notification Delivery Policy & Email Delivery State Machine
 *
 * Defines which categories send both portal + email vs portal-only,
 * enforces mandatory vs optional communication preferences, and governs
 * canonical delivery statuses and transient-only retry eligibility.
 *
 * Pure module with zero Firebase / DOM imports so it can be reused by
 * Netlify functions, frontend types, and unit tests.
 */

import type { EmailPriority } from "./email-quota.ts";

export type EmailCategory =
  | "billing"
  | "payment_confirmation"
  | "payment_failed"
  | "payment_reminder"
  | "account_restriction"
  | "admission"
  | "enrollment_status"
  | "academic_report"
  | "academic"
  | "schedule_change"
  | "operational"
  | "welcome_signup"
  | "admin_notice"
  | "school_admin"
  | "account_security"
  | "general_broadcast"
  | "marketing"
  | "support_inquiry"
  | "test";

export type EmailDeliveryStatus =
  | "QUEUED"
  | "PROCESSING"
  | "ACCEPTED"
  | "SENT"
  | "DELIVERED"
  | "DELAYED"
  | "FAILED"
  | "DEFERRED_QUOTA"
  | "RATE_LIMITED"
  | "BOUNCED"
  | "COMPLAINED"
  | "SUPPRESSED"
  | "SKIPPED_NO_EMAIL";

export type DeliveryChannelPreference = "portal_and_email" | "portal_only";

export interface NotificationPolicyRule {
  category: EmailCategory;
  /** Operational quota priority tier: 0=Security, 1=Core Business, 2=Operational, 3=Optional Info/Admin, 4=Broadcast/Marketing. */
  priority: EmailPriority;
  defaultChannel: DeliveryChannelPreference;
  /** Mandatory transactional/security/billing notifications cannot be opted out by marketing/announcement toggles. */
  mandatory: boolean;
  /** Whether a user's optional announcement/marketing opt-out suppresses email delivery. */
  respectsOptionalOptOut: boolean;
  /** Maximum automatic + manual retry attempts permitted for transient failures. */
  maxAttempts: number;
  /** Whether the email body contains one-time sensitive links/credentials and must never be cached for manual retry. */
  containsSensitiveCredentials?: boolean;
}

export const NOTIFICATION_DELIVERY_POLICIES: Record<EmailCategory, NotificationPolicyRule> = {
  account_security: {
    category: "account_security",
    priority: 0,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 2,
    containsSensitiveCredentials: true,
  },
  billing: {
    category: "billing",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  payment_confirmation: {
    category: "payment_confirmation",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  payment_failed: {
    category: "payment_failed",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  payment_reminder: {
    category: "payment_reminder",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  account_restriction: {
    category: "account_restriction",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  admission: {
    category: "admission",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  enrollment_status: {
    category: "enrollment_status",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  academic_report: {
    category: "academic_report",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  school_admin: {
    category: "school_admin",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  welcome_signup: {
    category: "welcome_signup",
    priority: 2,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  operational: {
    category: "operational",
    priority: 2,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  support_inquiry: {
    category: "support_inquiry",
    priority: 2,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  schedule_change: {
    category: "schedule_change",
    priority: 1,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 3,
  },
  academic: {
    category: "academic",
    priority: 3,
    defaultChannel: "portal_and_email",
    mandatory: false,
    respectsOptionalOptOut: true,
    maxAttempts: 3,
  },
  admin_notice: {
    category: "admin_notice",
    priority: 3,
    defaultChannel: "portal_and_email",
    mandatory: false,
    respectsOptionalOptOut: true,
    maxAttempts: 3,
  },
  general_broadcast: {
    category: "general_broadcast",
    priority: 4,
    defaultChannel: "portal_and_email",
    mandatory: false,
    respectsOptionalOptOut: true,
    maxAttempts: 3,
  },
  marketing: {
    category: "marketing",
    priority: 4,
    defaultChannel: "portal_only",
    mandatory: false,
    respectsOptionalOptOut: true,
    maxAttempts: 2,
  },
  test: {
    category: "test",
    priority: 2,
    defaultChannel: "portal_and_email",
    mandatory: true,
    respectsOptionalOptOut: false,
    maxAttempts: 1,
  },
};

export function getPriorityForEmailCategory(category: EmailCategory | string | null | undefined): EmailPriority {
  const resolved = resolveEmailCategory(category);
  return NOTIFICATION_DELIVERY_POLICIES[resolved]?.priority ?? 3;
}

export interface UserCommunicationPreferences {
  emailAnnouncements?: boolean;
  marketingEmails?: boolean;
  emailOptOut?: boolean;
  unsubscribeAllOptional?: boolean;
  optionalAnnouncementEmails?: boolean;
  academicEmails?: boolean;
  notificationPreferences?: {
    emailAnnouncements?: boolean;
    optionalAnnouncementEmails?: boolean;
    marketingEmails?: boolean;
    email?: boolean;
    academic?: boolean;
  };
}

export interface PolicyEvaluationResult {
  category: EmailCategory;
  priority: EmailPriority;
  rule: NotificationPolicyRule;
  createPortalNotification: boolean;
  sendEmail: boolean;
  skipReason?: "CHANNEL_PORTAL_ONLY" | "USER_OPTED_OUT_OPTIONAL";
}

/**
 * Infers canonical EmailCategory from legacy notification types or explicit category strings.
 */
export function resolveEmailCategory(
  explicitCategory?: string | null,
  legacyNotificationType?: string | null
): EmailCategory {
  const raw = String(explicitCategory || "").trim().toLowerCase();
  if (raw && raw in NOTIFICATION_DELIVERY_POLICIES) {
    return raw as EmailCategory;
  }

  const token = `${raw} ${String(legacyNotificationType || "").trim().toLowerCase()}`;

  if (
    token.includes("password") ||
    token.includes("security") ||
    token.includes("temp_password") ||
    token.includes("reset")
  ) {
    return "account_security";
  }
  if (
    token.includes("payment_failed") ||
    token.includes("renewal_failed") ||
    token.includes("charge_failed") ||
    token.includes("invoice_failed")
  ) {
    return "payment_failed";
  }
  if (
    token.includes("payment_confirm") ||
    token.includes("payment_receipt") ||
    token.includes("manual_payment_verified") ||
    token.includes("renewal_confirm") ||
    token.includes("subscription_renewed") ||
    token.includes("student_payment") ||
    token.includes("payment_received")
  ) {
    return "payment_confirmation";
  }
  if (token.includes("lockdown") || token.includes("restriction") || token.includes("access_restriction")) {
    return "account_restriction";
  }
  if (
    token.includes("payment_reminder") ||
    token.includes("due_reminder") ||
    token.includes("due_today") ||
    token.includes("pre_due") ||
    token.includes("grace")
  ) {
    return "payment_reminder";
  }
  if (
    token.includes("withdrawal") ||
    token.includes("wallet") ||
    token.includes("tutor_subject") ||
    token.includes("deadline_summary") ||
    token.includes("payment_query") ||
    token.includes("billing_query")
  ) {
    return "operational";
  }
  if (
    token.includes("billing") ||
    token.includes("payment") ||
    token.includes("subscription") ||
    token.includes("invoice")
  ) {
    return "billing";
  }
  if (
    token.includes("academic_report") ||
    token.includes("performance_report") ||
    token.includes("progress_report") ||
    token.includes("school_report")
  ) {
    return "academic_report";
  }
  if (token.includes("welcome_signup")) {
    return "welcome_signup";
  }
  if (
    token.includes("admission") ||
    token.includes("school_partnership") ||
    token.includes("school_onboarding")
  ) {
    return "admission";
  }
  if (
    token.includes("enrollment") ||
    token.includes("enrolment") ||
    token.includes("registration") ||
    token.includes("application")
  ) {
    return "enrollment_status";
  }
  if (token.includes("school_admin") || token.includes("school")) {
    return "school_admin";
  }
  if (
    token.includes("schedule_change") ||
    token.includes("timezone_adjustment") ||
    token.includes("dst_shift") ||
    token.includes("dst_adjustment") ||
    token.includes("class_rescheduled") ||
    token.includes("class_cancelled") ||
    token.includes("class_confirmation") ||
    token.includes("class_confirmed") ||
    token.includes("time_anchor")
  ) {
    return "schedule_change";
  }
  if (
    token.includes("academic") ||
    token.includes("exam") ||
    token.includes("assignment") ||
    token.includes("class") ||
    token.includes("report")
  ) {
    return "academic";
  }
  if (token.includes("inquiry") || token.includes("support") || token.includes("contact")) {
    return "support_inquiry";
  }
  if (token.includes("marketing") || token.includes("newsletter") || token.includes("promo")) {
    return "marketing";
  }
  if (token.includes("test")) {
    return "test";
  }
  if (token.includes("admin") || token.includes("system")) {
    return "admin_notice";
  }
  return "general_broadcast";
}

/**
 * Checks whether a user has opted out of optional announcement/marketing emails.
 * Mandatory emails (billing, payment confirmation, security, admission, official academic reports)
 * are NEVER suppressed by optional communication preferences.
 */
export function hasUserOptedOutOfOptionalEmails(
  prefs?: UserCommunicationPreferences | Record<string, any> | null
): boolean {
  if (!prefs || typeof prefs !== "object") return false;
  if (prefs.emailOptOut === true || prefs.unsubscribeAllOptional === true) return true;
  if (prefs.emailAnnouncements === false || prefs.optionalAnnouncementEmails === false) return true;
  if (prefs.marketingEmails === false && prefs.emailAnnouncements !== true) return true;
  const nested = prefs.notificationPreferences;
  if (nested && typeof nested === "object") {
    if (
      nested.email === false ||
      nested.emailAnnouncements === false ||
      nested.optionalAnnouncementEmails === false
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates whether a notification should write to portal and/or dispatch email.
 */
export function evaluateNotificationDeliveryPolicy(params: {
  category?: EmailCategory | string | null;
  legacyType?: string | null;
  requestedChannel?: DeliveryChannelPreference | null;
  userPreferences?: UserCommunicationPreferences | Record<string, any> | null;
  isPortalOnlyEvent?: boolean;
}): PolicyEvaluationResult {
  const category = resolveEmailCategory(params.category, params.legacyType);
  const rule = NOTIFICATION_DELIVERY_POLICIES[category];
  const effectiveChannel: DeliveryChannelPreference =
    params.isPortalOnlyEvent
      ? "portal_only"
      : params.requestedChannel || rule.defaultChannel;

  if (effectiveChannel === "portal_only") {
    return {
      category,
      priority: rule.priority,
      rule,
      createPortalNotification: true,
      sendEmail: false,
      skipReason: "CHANNEL_PORTAL_ONLY",
    };
  }

  // Mandatory notifications ALWAYS bypass optional announcement/marketing opt-outs
  if (!rule.mandatory && rule.respectsOptionalOptOut && hasUserOptedOutOfOptionalEmails(params.userPreferences)) {
    return {
      category,
      priority: rule.priority,
      rule,
      createPortalNotification: true,
      sendEmail: false,
      skipReason: "USER_OPTED_OUT_OPTIONAL",
    };
  }

  return {
    category,
    priority: rule.priority,
    rule,
    createPortalNotification: true,
    sendEmail: true,
  };
}

export const PERMANENT_NON_RETRYABLE_STATUSES = new Set<EmailDeliveryStatus>([
  "ACCEPTED",
  "SENT",
  "DELIVERED",
  "BOUNCED",
  "COMPLAINED",
  "SUPPRESSED",
  "SKIPPED_NO_EMAIL",
]);

export function isPermanentDeliveryStatus(status: unknown): boolean {
  return PERMANENT_NON_RETRYABLE_STATUSES.has(
    String(status || "").toUpperCase() as EmailDeliveryStatus
  );
}

/**
 * Classifies whether a Resend HTTP status code / error represents a transient
 * failure that is safe to retry vs a permanent validation/auth/recipient failure.
 */
export function isRetryableResendStatus(httpStatus: number, errorMessage?: string): boolean {
  if (httpStatus === 0 || httpStatus === 408 || httpStatus === 429) return true;
  if (httpStatus >= 500 && httpStatus <= 599) return true;
  const msg = String(errorMessage || "").toLowerCase();
  if (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("network") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("rate limit") ||
    msg.includes("temporarily unavailable")
  ) {
    return true;
  }
  return false;
}

export interface RetryEligibilityResult {
  eligible: boolean;
  reason?: string;
}

/**
 * Determines whether a persisted `emailDeliveries` record is eligible for manual
 * administrator retry. Blocks retries for bounces, complaints, suppressed addresses,
 * invalid emails, already-accepted/delivered emails, sensitive credential emails,
 * or records that exhausted retry limits. Permits retrying FAILED, DEFERRED_QUOTA,
 * and RATE_LIMITED records with safe retry metadata.
 */
export function canRetryDeliveryRecord(
  record: Record<string, any> | null | undefined,
  maxAttemptsOverride?: number
): RetryEligibilityResult {
  if (!record || typeof record !== "object") {
    return { eligible: false, reason: "Delivery record not found." };
  }
  const status = String(record.status || "").toUpperCase() as EmailDeliveryStatus;
  if (status === "BOUNCED") {
    return { eligible: false, reason: "Permanently bounced addresses cannot be retried." };
  }
  if (status === "COMPLAINED") {
    return { eligible: false, reason: "Spam-complained addresses cannot be retried." };
  }
  if (status === "SUPPRESSED") {
    return { eligible: false, reason: "Suppressed addresses cannot be retried." };
  }
  if (status === "SKIPPED_NO_EMAIL") {
    return { eligible: false, reason: "Recipient has no valid deliverable email address." };
  }
  if (status === "ACCEPTED" || status === "SENT" || status === "DELIVERED") {
    return { eligible: false, reason: "Email was already accepted or delivered by Resend." };
  }
  if (status === "PROCESSING" || status === "QUEUED") {
    return { eligible: false, reason: "Email is already queued or currently processing." };
  }
  if (status !== "FAILED" && status !== "DEFERRED_QUOTA" && status !== "RATE_LIMITED") {
    return { eligible: false, reason: `Status ${status || "UNKNOWN"} is not eligible for retry.` };
  }
  if (record.retryable === false) {
    return {
      eligible: false,
      reason: "This failure is permanent (e.g. invalid recipient or configuration) and cannot be retried.",
    };
  }
  if (record.containsSensitiveCredentials === true || record.category === "account_security") {
    return {
      eligible: false,
      reason: "Security/credential emails cannot be retried from delivery history; issue a fresh reset link instead.",
    };
  }
  const category = resolveEmailCategory(record.category);
  const maxAttempts = maxAttemptsOverride ?? NOTIFICATION_DELIVERY_POLICIES[category]?.maxAttempts ?? 3;
  const attempts = Number(record.attemptCount || 0);
  if (status === "FAILED" && attempts >= maxAttempts) {
    return {
      eligible: false,
      reason: `Maximum retry attempts (${maxAttempts}) reached.`,
    };
  }
  if (!record.retryTemplateData && !record.retrySafeSummary) {
    return {
      eligible: false,
      reason: "Delivery record does not contain safe retry metadata.",
    };
  }
  return { eligible: true };
}
