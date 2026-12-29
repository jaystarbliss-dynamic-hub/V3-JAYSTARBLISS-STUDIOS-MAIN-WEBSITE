/**
 * Centralized deliverable-email validation & authoritative recipient resolution.
 *
 * Strictly separates internal Firebase authentication identifiers (`authEmail`,
 * synthetic student login addresses) from real deliverable contact emails,
 * while also enforcing billing-ownership and academic-report recipient boundaries.
 */

export interface DeliverableEmailValidationResult {
  valid: boolean;
  normalized: string | null;
  reason?: string;
  isSyntheticAuthIdentity?: boolean;
}

const BLOCKED_EMAIL_DOMAINS = new Set([
  "local",
  "localhost",
  "invalid",
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "student.jaystarbliss.local",
  "jbs-portal.local",
  "jaystarbliss.local",
  "jaystarbliss-studios.firebaseapp.com",
]);

const SYNTHETIC_DOMAIN_SUFFIXES = [
  ".local",
  ".invalid",
  ".localhost",
  ".internal",
  ".firebaseapp.com",
];

const PLACEHOLDER_LOCAL_PARTS = new Set([
  "none",
  "null",
  "undefined",
  "n/a",
  "na",
  "noemail",
  "no-email",
  "no_email",
  "placeholder",
  "fake",
  "test",
  "dummy",
]);

const SYNTHETIC_STUDENT_LOCAL_PATTERNS = [
  /^student[_-][a-z0-9._-]+$/i,
  /^std[_-][a-z0-9._-]+$/i,
];

/**
 * Detects internal/synthetic Firebase login identities or non-deliverable placeholder addresses.
 * Note: This ONLY filters email delivery targets — it NEVER modifies Firebase auth accounts,
 * usernames, UIDs, or student access-code login flows.
 */
export function isSyntheticOrPlaceholderEmail(raw: unknown): boolean {
  const trimmed = String(raw ?? "").trim().toLowerCase();
  if (!trimmed) return true;
  const parts = trimmed.split("@");
  if (parts.length !== 2) return true;
  const [localPart, domain] = parts;
  if (!localPart || !domain) return true;

  if (BLOCKED_EMAIL_DOMAINS.has(domain)) return true;
  if (SYNTHETIC_DOMAIN_SUFFIXES.some((suffix) => domain.endsWith(suffix))) return true;

  if (
    PLACEHOLDER_LOCAL_PARTS.has(localPart) &&
    (domain.includes("jaystarbliss") || domain.includes("jbs") || domain.includes("example") || domain.includes("test"))
  ) {
    return true;
  }

  // Explicitly catch synthetic student auth patterns on internal/app domains
  if (
    (domain.includes("jaystarbliss") || domain.includes("firebaseapp") || domain.includes("jbs-portal")) &&
    SYNTHETIC_STUDENT_LOCAL_PATTERNS.some((rx) => rx.test(localPart))
  ) {
    return true;
  }

  return false;
}

/**
 * Strictly validates that an email address is syntactically valid AND represents
 * a real deliverable contact inbox (not a synthetic auth ID or placeholder).
 */
export function validateDeliverableRecipientEmail(raw: unknown): DeliverableEmailValidationResult {
  const trimmed = String(raw ?? "").trim().toLowerCase();
  if (!trimmed) {
    return { valid: false, normalized: null, reason: "Recipient email is missing." };
  }
  if (trimmed.length > 254 || /\s/.test(trimmed)) {
    return { valid: false, normalized: null, reason: "Recipient email format is invalid." };
  }
  const parts = trimmed.split("@");
  if (parts.length !== 2) {
    return { valid: false, normalized: null, reason: "Recipient email format is invalid." };
  }
  const [localPart, domain] = parts;
  if (!localPart || !domain || !domain.includes(".")) {
    return { valid: false, normalized: null, reason: "Recipient email domain is invalid." };
  }
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(localPart)) {
    return { valid: false, normalized: null, reason: "Recipient email contains invalid characters." };
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)) {
    return { valid: false, normalized: null, reason: "Recipient email domain contains invalid characters." };
  }

  if (
    BLOCKED_EMAIL_DOMAINS.has(domain) ||
    SYNTHETIC_DOMAIN_SUFFIXES.some((suffix) => domain.endsWith(suffix))
  ) {
    return {
      valid: false,
      normalized: null,
      reason: `Non-deliverable synthetic or reserved domain (${domain}).`,
      isSyntheticAuthIdentity: true,
    };
  }

  if (isSyntheticOrPlaceholderEmail(trimmed)) {
    return {
      valid: false,
      normalized: null,
      reason: "Synthetic login identity or placeholder email address rejected.",
      isSyntheticAuthIdentity: true,
    };
  }

  return { valid: true, normalized: trimmed };
}

export interface ContactEmailRecordLike {
  verifiedProfileEmail?: unknown;
  verifiedContactEmail?: unknown;
  contactEmail?: unknown;
  billingEmail?: unknown;
  googleEmail?: unknown;
  email?: unknown;
  authEmail?: unknown;
  profileEmailVerified?: unknown;
  emailVerified?: unknown;
}

export interface ResolvedDeliverableEmailResult {
  deliverable: boolean;
  email: string | null;
  source:
    | "verified_profile_email"
    | "verified_contact_email"
    | "contact_email"
    | "billing_email"
    | "google_email"
    | "primary_email"
    | "candidate_list"
    | "none";
  reason?: string;
  skippedSyntheticEmail?: string | null;
}

/**
 * Resolves the highest-confidence real deliverable email from either a user/profile
 * record or an ordered list of candidate addresses.
 *
 * Priority order on a profile object:
 * 1. verifiedProfileEmail / verifiedContactEmail (explicitly verified real contact inbox)
 * 2. contactEmail / billingEmail
 * 3. googleEmail (real linked Google identity)
 * 4. email (ONLY if not synthetic/placeholder — `authEmail` is intentionally ignored)
 */
export function resolveDeliverableEmail(
  source: ContactEmailRecordLike | Array<unknown> | string | null | undefined,
  options?: { requireVerified?: boolean }
): ResolvedDeliverableEmailResult {
  if (!source) {
    return { deliverable: false, email: null, source: "none", reason: "No email record provided." };
  }

  let skippedSyntheticEmail: string | null = null;

  if (typeof source === "string") {
    const check = validateDeliverableRecipientEmail(source);
    if (check.valid && check.normalized) {
      return { deliverable: true, email: check.normalized, source: "primary_email" };
    }
    return {
      deliverable: false,
      email: null,
      source: "none",
      reason: check.reason || "No deliverable email found.",
      skippedSyntheticEmail: check.isSyntheticAuthIdentity ? source.trim().toLowerCase() : null,
    };
  }

  if (Array.isArray(source)) {
    for (const candidate of source) {
      if (!candidate) continue;
      const check = validateDeliverableRecipientEmail(candidate);
      if (check.valid && check.normalized) {
        return { deliverable: true, email: check.normalized, source: "candidate_list" };
      }
      if (check.isSyntheticAuthIdentity && !skippedSyntheticEmail) {
        skippedSyntheticEmail = String(candidate).trim().toLowerCase();
      }
    }
    return {
      deliverable: false,
      email: null,
      source: "none",
      reason: skippedSyntheticEmail
        ? "Only synthetic/internal login email was present; no real contact email configured."
        : "No valid deliverable email address found.",
      skippedSyntheticEmail,
    };
  }

  const orderedEntries: Array<{
    value: unknown;
    source: ResolvedDeliverableEmailResult["source"];
    verified?: boolean;
  }> = [
    {
      value: source.verifiedProfileEmail,
      source: "verified_profile_email",
      verified: true,
    },
    {
      value: source.verifiedContactEmail,
      source: "verified_contact_email",
      verified: true,
    },
    {
      value: source.contactEmail,
      source: "contact_email",
      verified: Boolean(source.profileEmailVerified || source.emailVerified),
    },
    {
      value: source.billingEmail,
      source: "billing_email",
      verified: Boolean(source.profileEmailVerified || source.emailVerified),
    },
    {
      value: source.googleEmail,
      source: "google_email",
      verified: true,
    },
    {
      value: source.email,
      source: "primary_email",
      verified: Boolean(source.profileEmailVerified || source.emailVerified),
    },
  ];

  for (const entry of orderedEntries) {
    if (!entry.value) continue;
    if (options?.requireVerified && !entry.verified) continue;
    const check = validateDeliverableRecipientEmail(entry.value);
    if (check.valid && check.normalized) {
      return {
        deliverable: true,
        email: check.normalized,
        source: entry.source,
      };
    }
    if (check.isSyntheticAuthIdentity && !skippedSyntheticEmail) {
      skippedSyntheticEmail = String(entry.value).trim().toLowerCase();
    }
  }

  return {
    deliverable: false,
    email: null,
    source: "none",
    reason: skippedSyntheticEmail
      ? "Account only has a synthetic login email and no deliverable contact email."
      : options?.requireVerified
      ? "No verified real email address is linked to this account."
      : "No valid deliverable contact email found.",
    skippedSyntheticEmail,
  };
}

// ============================================================================
// AUTHORITATIVE BILLING RECIPIENT RESOLUTION (SECTION 4)
// ============================================================================

export type CanonicalBillingResponsibility =
  | "SCHOOL_FUNDED"
  | "PARENT_FUNDED"
  | "STUDENT_SELF_FUNDED"
  | "FREE_OR_SPONSORED"
  | "AMBIGUOUS";

export interface BillingRecipientResolutionInput {
  /** Authoritative subscription or enrolment responsibility string (e.g., SCHOOL, SCHOOL_FUNDED, PARENT, PARENT_FUNDED, STUDENT_SELF_FUNDED) */
  billingResponsibility?: unknown;
  /** Account type on subscription/enrolment (e.g., SCHOOL, PARENT, PARENT_CHILD, INDIVIDUAL_STUDENT, STUDENT_SELF_FUNDED_PROGRAMME) */
  accountType?: unknown;
  /** Optional explicit billingSource from programme-level override (SCHOOL_BILLED, PARENT_BILLED, FREE_OR_SPONSORED) */
  billingSource?: unknown;
  /** Linked school billing/admin contact record */
  schoolContact?: {
    uid?: string | null;
    name?: string | null;
    billingEmail?: unknown;
    contactEmail?: unknown;
    email?: unknown;
  } | null;
  /** Linked parent/guardian contact record */
  parentContact?: {
    uid?: string | null;
    name?: string | null;
    verifiedProfileEmail?: unknown;
    contactEmail?: unknown;
    email?: unknown;
  } | null;
  /** Student contact record (only used for STUDENT_SELF_FUNDED) */
  studentContact?: {
    uid?: string | null;
    name?: string | null;
    verifiedProfileEmail?: unknown;
    verifiedContactEmail?: unknown;
    contactEmail?: unknown;
    googleEmail?: unknown;
    email?: unknown;
    isMinor?: boolean;
    age?: number | null;
  } | null;
  /** Subscription-stored recipient email (used as secondary candidate ONLY for matching payer role) */
  subscriptionRecipientEmail?: unknown;
}

export interface BillingRecipientResolutionResult {
  responsibility: CanonicalBillingResponsibility;
  payerRole: "school" | "parent" | "student" | "none";
  deliverable: boolean;
  recipientUid: string | null;
  recipientEmail: string | null;
  recipientName: string;
  requiresAdminReview: boolean;
  reason?: string;
}

/**
 * Normalizes raw billing responsibility strings from subscriptions, enrolments,
 * and billing source overrides into a canonical funding responsibility.
 */
export function normalizeBillingResponsibility(params: {
  billingResponsibility?: unknown;
  accountType?: unknown;
  billingSource?: unknown;
}): CanonicalBillingResponsibility {
  const src = String(params.billingSource || "").trim().toUpperCase();
  const resp = String(params.billingResponsibility || "").trim().toUpperCase();
  const acct = String(params.accountType || "").trim().toUpperCase();

  if (
    src === "FREE_OR_SPONSORED" ||
    src === "COMPLIMENTARY" ||
    resp === "FREE" ||
    resp === "COMPLIMENTARY" ||
    resp === "EXEMPT"
  ) {
    return "FREE_OR_SPONSORED";
  }

  // Explicit per-programme billingSource takes top priority when set
  if (src === "PARENT_BILLED" || src === "PARENT_FUNDED") return "PARENT_FUNDED";
  if (src === "SCHOOL_BILLED" || src === "SCHOOL_FUNDED") return "SCHOOL_FUNDED";
  if (src === "STUDENT_SELF_FUNDED" || src === "SELF_FUNDED") return "STUDENT_SELF_FUNDED";

  // Explicit billingResponsibility field
  if (resp === "PARENT" || resp === "PARENT_FUNDED" || resp === "PARENT_BILLED" || resp === "GUARDIAN") {
    return "PARENT_FUNDED";
  }
  if (resp === "SCHOOL" || resp === "SCHOOL_FUNDED" || resp === "SCHOOL_BILLED" || resp === "INSTITUTIONAL") {
    return "SCHOOL_FUNDED";
  }
  if (resp === "STUDENT_SELF_FUNDED" || resp === "SELF_FUNDED" || resp === "INDEPENDENT_STUDENT") {
    return "STUDENT_SELF_FUNDED";
  }

  // Account type fallback
  if (acct === "SCHOOL") return "SCHOOL_FUNDED";
  if (acct === "PARENT" || acct === "PARENT_CHILD") return "PARENT_FUNDED";
  if (acct === "STUDENT_SELF_FUNDED_PROGRAMME" || acct === "STUDENT_SELF_FUNDED") {
    return "STUDENT_SELF_FUNDED";
  }
  if (resp === "STUDENT" || acct === "INDIVIDUAL_STUDENT") {
    return "STUDENT_SELF_FUNDED";
  }

  return "AMBIGUOUS";
}

/**
 * Resolves the authoritative billing email recipient per programme/subscription:
 * - SCHOOL_FUNDED -> school billing/admin contact ONLY (never parent or student synthetic email)
 * - PARENT_FUNDED -> parent's verified email ONLY (even if the student is also affiliated with a school)
 * - STUDENT_SELF_FUNDED -> independent student's verified real email ONLY (minor fallback to guardian if linked; skip safely if none)
 * - AMBIGUOUS -> do NOT guess; flag `requiresAdminReview: true` and keep in-app only
 */
export function resolveBillingEmailRecipient(
  input: BillingRecipientResolutionInput
): BillingRecipientResolutionResult {
  const responsibility = normalizeBillingResponsibility({
    billingResponsibility: input.billingResponsibility,
    accountType: input.accountType,
    billingSource: input.billingSource,
  });

  if (responsibility === "FREE_OR_SPONSORED") {
    return {
      responsibility,
      payerRole: "none",
      deliverable: false,
      recipientUid: null,
      recipientEmail: null,
      recipientName: "",
      requiresAdminReview: false,
      reason: "Programme is complimentary or sponsored; no billing email required.",
    };
  }

  if (responsibility === "SCHOOL_FUNDED") {
    const resolved = resolveDeliverableEmail([
      input.schoolContact?.billingEmail,
      input.schoolContact?.contactEmail,
      input.schoolContact?.email,
      input.subscriptionRecipientEmail,
    ]);
    const name = String(input.schoolContact?.name || "School Administrator").trim();
    return {
      responsibility,
      payerRole: "school",
      deliverable: resolved.deliverable,
      recipientUid: input.schoolContact?.uid ? String(input.schoolContact.uid) : null,
      recipientEmail: resolved.email,
      recipientName: name,
      requiresAdminReview: !resolved.deliverable,
      reason: resolved.deliverable
        ? undefined
        : resolved.reason || "School billing/administrative email is missing or invalid.",
    };
  }

  if (responsibility === "PARENT_FUNDED") {
    const resolved = resolveDeliverableEmail([
      input.parentContact?.verifiedProfileEmail,
      input.parentContact?.contactEmail,
      input.parentContact?.email,
      input.subscriptionRecipientEmail,
    ]);
    const name = String(input.parentContact?.name || "Parent / Guardian").trim();
    return {
      responsibility,
      payerRole: "parent",
      deliverable: resolved.deliverable,
      recipientUid: input.parentContact?.uid ? String(input.parentContact.uid) : null,
      recipientEmail: resolved.email,
      recipientName: name,
      requiresAdminReview: !resolved.deliverable,
      reason: resolved.deliverable
        ? undefined
        : resolved.reason || "Linked parent/guardian has no valid deliverable email address.",
    };
  }

  if (responsibility === "STUDENT_SELF_FUNDED") {
    const isMinor =
      Boolean(input.studentContact?.isMinor) ||
      (typeof input.studentContact?.age === "number" &&
        Number.isFinite(input.studentContact.age) &&
        input.studentContact.age > 0 &&
        input.studentContact.age < 18);

    // If explicitly a minor with a linked parent/guardian, prefer parent contact for financial billing
    if (isMinor && input.parentContact) {
      const parentResolved = resolveDeliverableEmail([
        input.parentContact.verifiedProfileEmail,
        input.parentContact.contactEmail,
        input.parentContact.email,
      ]);
      if (parentResolved.deliverable && parentResolved.email) {
        return {
          responsibility,
          payerRole: "parent",
          deliverable: true,
          recipientUid: input.parentContact.uid ? String(input.parentContact.uid) : null,
          recipientEmail: parentResolved.email,
          recipientName: String(input.parentContact.name || "Parent / Guardian").trim(),
          requiresAdminReview: false,
        };
      }
    }

    const studentResolved = resolveDeliverableEmail({
      verifiedProfileEmail: input.studentContact?.verifiedProfileEmail,
      verifiedContactEmail: input.studentContact?.verifiedContactEmail,
      contactEmail: input.studentContact?.contactEmail,
      googleEmail: input.studentContact?.googleEmail,
      email: input.studentContact?.email || input.subscriptionRecipientEmail,
    });
    const name = String(input.studentContact?.name || "Student").trim();
    return {
      responsibility,
      payerRole: "student",
      deliverable: studentResolved.deliverable,
      recipientUid: input.studentContact?.uid ? String(input.studentContact.uid) : null,
      recipientEmail: studentResolved.email,
      recipientName: name,
      requiresAdminReview: false,
      reason: studentResolved.deliverable
        ? undefined
        : studentResolved.reason || "Independent student has no verified real email address; skipping email safely.",
    };
  }

  return {
    responsibility: "AMBIGUOUS",
    payerRole: "none",
    deliverable: false,
    recipientUid: null,
    recipientEmail: null,
    recipientName: "",
    requiresAdminReview: true,
    reason:
      "Billing responsibility is ambiguous or unconfigured. Email suppressed to prevent misrouting; flagged for administrator review.",
  };
}

// ============================================================================
// AUTHORITATIVE ACADEMIC REPORT RECIPIENT RESOLUTION (SECTION 12.2)
// ============================================================================

export interface AcademicReportRecipientCandidate {
  role: "parent" | "student" | "school";
  uid: string | null;
  name: string;
  email: string;
}

export interface AcademicReportRecipientInput {
  isInstitutionalSchoolReport?: boolean;
  includeSchoolAdmin?: boolean;
  parents?: Array<{
    uid?: string | null;
    name?: string | null;
    verifiedProfileEmail?: unknown;
    contactEmail?: unknown;
    email?: unknown;
  }>;
  student?: {
    uid?: string | null;
    name?: string | null;
    verifiedProfileEmail?: unknown;
    verifiedContactEmail?: unknown;
    contactEmail?: unknown;
    googleEmail?: unknown;
    email?: unknown;
  } | null;
  schoolAdmin?: {
    uid?: string | null;
    name?: string | null;
    contactEmail?: unknown;
    email?: unknown;
  } | null;
}

/**
 * Resolves verified recipients for officially issued academic reports:
 * - Linked parent(s) receive the report even if the learner's programme is school-funded.
 * - Independent learner with NO linked parent receives the report only if they have a real verified email.
 * - Institutional/school reports (or school-scoped reports with `includeSchoolAdmin`) route to the school admin contact.
 * - Synthetic student emails are NEVER returned.
 */
export function resolveAcademicReportRecipients(
  input: AcademicReportRecipientInput
): {
  recipients: AcademicReportRecipientCandidate[];
  skippedReasons: string[];
} {
  const recipients: AcademicReportRecipientCandidate[] = [];
  const skippedReasons: string[] = [];
  const seenEmails = new Set<string>();

  const pushUnique = (rec: AcademicReportRecipientCandidate) => {
    const key = rec.email.trim().toLowerCase();
    if (!key || seenEmails.has(key)) return;
    seenEmails.add(key);
    recipients.push({ ...rec, email: key });
  };

  // Institutional / school-level report
  if (input.isInstitutionalSchoolReport) {
    if (input.schoolAdmin) {
      const res = resolveDeliverableEmail([input.schoolAdmin.contactEmail, input.schoolAdmin.email]);
      if (res.deliverable && res.email) {
        pushUnique({
          role: "school",
          uid: input.schoolAdmin.uid ? String(input.schoolAdmin.uid) : null,
          name: String(input.schoolAdmin.name || "School Administrator").trim(),
          email: res.email,
        });
      } else {
        skippedReasons.push(res.reason || "School administrator has no valid deliverable email.");
      }
    } else {
      skippedReasons.push("No school administrator contact configured for institutional report.");
    }
    return { recipients, skippedReasons };
  }

  // Individual learner report: check linked parents first (applies even if school-funded)
  const linkedParents = Array.isArray(input.parents) ? input.parents : [];
  let hasLinkedParentRecord = false;
  for (const parent of linkedParents) {
    if (!parent) continue;
    if (parent.uid || parent.email || parent.contactEmail || parent.verifiedProfileEmail) {
      hasLinkedParentRecord = true;
    }
    const res = resolveDeliverableEmail({
      verifiedProfileEmail: parent.verifiedProfileEmail,
      contactEmail: parent.contactEmail,
      email: parent.email,
    });
    if (res.deliverable && res.email) {
      pushUnique({
        role: "parent",
        uid: parent.uid ? String(parent.uid) : null,
        name: String(parent.name || "Parent / Guardian").trim(),
        email: res.email,
      });
    } else if (parent.uid || parent.email) {
      skippedReasons.push(
        `Linked parent (${parent.name || parent.uid || "Guardian"}) skipped: ${res.reason || "no deliverable email"}`
      );
    }
  }

  // Independent learner (no linked parent) -> send to verified student email only
  if (!hasLinkedParentRecord && input.student) {
    const stuRes = resolveDeliverableEmail({
      verifiedProfileEmail: input.student.verifiedProfileEmail,
      verifiedContactEmail: input.student.verifiedContactEmail,
      contactEmail: input.student.contactEmail,
      googleEmail: input.student.googleEmail,
      email: input.student.email,
    });
    if (stuRes.deliverable && stuRes.email) {
      pushUnique({
        role: "student",
        uid: input.student.uid ? String(input.student.uid) : null,
        name: String(input.student.name || "Learner").trim(),
        email: stuRes.email,
      });
    } else {
      skippedReasons.push(
        stuRes.reason || "Independent learner has no verified deliverable email (synthetic auth email excluded)."
      );
    }
  }

  // Optional school admin copy when explicitly authorized for school-enrolled learner reports
  if (input.includeSchoolAdmin && input.schoolAdmin) {
    const schRes = resolveDeliverableEmail([input.schoolAdmin.contactEmail, input.schoolAdmin.email]);
    if (schRes.deliverable && schRes.email) {
      pushUnique({
        role: "school",
        uid: input.schoolAdmin.uid ? String(input.schoolAdmin.uid) : null,
        name: String(input.schoolAdmin.name || "School Administrator").trim(),
        email: schRes.email,
      });
    } else {
      skippedReasons.push(schRes.reason || "School administrator has no deliverable email.");
    }
  }

  return { recipients, skippedReasons };
}
