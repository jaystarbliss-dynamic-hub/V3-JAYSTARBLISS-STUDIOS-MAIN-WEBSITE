/**
 * Resend Quota Management, Priority Governance, and Rate-Limiting Engine.
 *
 * Designed so the platform NEVER invents a Resend subscription plan:
 * - If live provider quota is unverified, `providerPlanVerified` remains `false`
 *   and administrators supply/confirm their real monthly allowance in Admin Email Operations.
 * - Enforces Priority Tiers (P0–P4) so security and core business emails are protected
 *   when approaching monthly limits, while optional broadcasts and low-priority alerts
 *   are safely deferred (`DEFERRED_QUOTA`).
 */

import type { EmailCategory } from "./notification-policy.ts";

export type EmailPriority = 0 | 1 | 2 | 3 | 4;

export interface EmailPriorityMeta {
  priority: EmailPriority;
  code: `P${EmailPriority}`;
  label: string;
  description: string;
  protectedNearQuota: boolean;
}

export const EMAIL_PRIORITY_META: Record<EmailPriority, EmailPriorityMeta> = {
  0: {
    priority: 0,
    code: "P0",
    label: "Critical Security & Account Access",
    description: "Password resets, email verification, and critical account recovery.",
    protectedNearQuota: true,
  },
  1: {
    priority: 1,
    code: "P1",
    label: "Essential Business Transactions",
    description:
      "Verified payment receipts, failed payments, due/grace reminders, access restrictions, admissions, school onboarding, and official academic reports.",
    protectedNearQuota: true,
  },
  2: {
    priority: 2,
    code: "P2",
    label: "Important Operational",
    description:
      "Tutor assignments, subject reviews, wallet withdrawal alerts, payment queries, assessment deadline summaries, and actionable admin alerts.",
    protectedNearQuota: false,
  },
  3: {
    priority: 3,
    code: "P3",
    label: "Optional Admin & Informational",
    description: "Routine notices, optional academic updates, and non-urgent administrative alerts.",
    protectedNearQuota: false,
  },
  4: {
    priority: 4,
    code: "P4",
    label: "Optional Broadcasts & Marketing",
    description: "Announcements, newsletters, promotions, and bulk studio updates.",
    protectedNearQuota: false,
  },
};

export interface EmailQuotaConfig {
  /** Configurable monthly Resend allowance. Null means unconfigured (track usage without artificial hard cap unless set). */
  monthlyLimit: number | null;
  /** Optional daily guardrail cap (e.g., for Resend free-tier 100/day protection if configured by admin). */
  dailyLimit: number | null;
  /** Explicitly tracks whether an administrator confirmed this matches their real Resend account plan. */
  providerPlanVerified: boolean;
  /** Human label for the Resend plan supplied by admin (never invented automatically). */
  providerPlanName: string;
  /** Percentage thresholds that trigger idempotent administrator quota warnings (default: 70, 85, 95). */
  warningThresholds: number[];
  /** Auto-deferral percentage thresholds by lower priority tier (P0 and P1 remain protected up to 100%). */
  autoDeferAtPercent: {
    p4: number;
    p3: number;
    p2: number;
  };
  /** Manual kill-switch allowing admins to immediately pause optional P3/P4 emails. */
  suspendOptionalEmails: boolean;
  /** Optional per-category monthly soft/hard budgets (e.g. `{ general_broadcast: 500 }`). */
  categoryBudgets: Record<string, number>;
  /** Admin alert recipients when warning thresholds or hard limits are crossed. */
  adminAlertEmails: string[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface EmailMonthlyUsageRecord {
  monthKey: string; // YYYY-MM (UTC)
  totalSent: number;
  totalFailed: number;
  totalSuppressed: number;
  totalSkippedNoEmail: number;
  totalDeferredQuota: number;
  totalRateLimited: number;
  byPriority: Record<string, number>;
  byCategory: Record<string, number>;
  byTrigger: Record<string, number>;
  byDay: Record<string, number>;
  alertsSentThresholds: number[];
  hardLimitAlertSentAt?: string | null;
  updatedAt: string;
}

export interface QuotaEvaluationDecision {
  decision: "ALLOW" | "DEFER_QUOTA" | "BLOCK_HARD_LIMIT";
  priority: EmailPriority;
  category: EmailCategory;
  reason?: string;
  monthlyLimit: number | null;
  monthlyUsed: number;
  remainingAllowance: number | null;
  usagePercent: number | null;
  dailyLimit: number | null;
  dailyUsed: number;
  triggeredWarningThresholds: number[];
  isOptionalSuspended: boolean;
}

export const DEFAULT_EMAIL_QUOTA_CONFIG: EmailQuotaConfig = {
  monthlyLimit: null,
  dailyLimit: null,
  providerPlanVerified: false,
  providerPlanName: "Unverified — configure your real Resend plan allowance",
  warningThresholds: [70, 85, 95],
  autoDeferAtPercent: {
    p4: 85,
    p3: 90,
    p2: 95,
  },
  suspendOptionalEmails: false,
  categoryBudgets: {},
  adminAlertEmails: [],
};

export function getMonthKeyUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function getDayKeyUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function createEmptyMonthlyUsage(monthKey: string): EmailMonthlyUsageRecord {
  return {
    monthKey,
    totalSent: 0,
    totalFailed: 0,
    totalSuppressed: 0,
    totalSkippedNoEmail: 0,
    totalDeferredQuota: 0,
    totalRateLimited: 0,
    byPriority: { P0: 0, P1: 0, P2: 0, P3: 0, P4: 0 },
    byCategory: {},
    byTrigger: {},
    byDay: {},
    alertsSentThresholds: [],
    hardLimitAlertSentAt: null,
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeEmailQuotaConfig(raw?: Record<string, any> | null): EmailQuotaConfig {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_EMAIL_QUOTA_CONFIG,
      warningThresholds: [...DEFAULT_EMAIL_QUOTA_CONFIG.warningThresholds],
      autoDeferAtPercent: { ...DEFAULT_EMAIL_QUOTA_CONFIG.autoDeferAtPercent },
      categoryBudgets: {},
      adminAlertEmails: [],
    };
  }

  const parsedMonthly =
    raw.monthlyLimit === null || raw.monthlyLimit === "" || raw.monthlyLimit === undefined
      ? null
      : Math.max(1, Math.floor(Number(raw.monthlyLimit)));
  const parsedDaily =
    raw.dailyLimit === null || raw.dailyLimit === "" || raw.dailyLimit === undefined
      ? null
      : Math.max(1, Math.floor(Number(raw.dailyLimit)));

  const thresholds = Array.isArray(raw.warningThresholds)
    ? Array.from(
        new Set(
          raw.warningThresholds
            .map((v: unknown) => Math.round(Number(v)))
            .filter((n: number) => Number.isFinite(n) && n >= 10 && n <= 100)
        )
      ).sort((a, b) => a - b)
    : [...DEFAULT_EMAIL_QUOTA_CONFIG.warningThresholds];

  const rawDefer = raw.autoDeferAtPercent && typeof raw.autoDeferAtPercent === "object" ? raw.autoDeferAtPercent : {};
  const clampPct = (val: unknown, fallback: number) => {
    const n = Math.round(Number(val));
    return Number.isFinite(n) && n >= 10 && n <= 100 ? n : fallback;
  };

  const categoryBudgets: Record<string, number> = {};
  if (raw.categoryBudgets && typeof raw.categoryBudgets === "object") {
    for (const [k, v] of Object.entries(raw.categoryBudgets)) {
      const n = Math.floor(Number(v));
      if (k && Number.isFinite(n) && n >= 0) {
        categoryBudgets[String(k).trim().toLowerCase()] = n;
      }
    }
  }

  const adminAlertEmails = Array.isArray(raw.adminAlertEmails)
    ? Array.from(
        new Set(
          raw.adminAlertEmails
            .map((e: unknown) => String(e || "").trim().toLowerCase())
            .filter((e: string) => e.includes("@"))
        )
      ).slice(0, 10)
    : [];

  return {
    monthlyLimit: Number.isFinite(parsedMonthly as number) ? parsedMonthly : null,
    dailyLimit: Number.isFinite(parsedDaily as number) ? parsedDaily : null,
    providerPlanVerified: Boolean(raw.providerPlanVerified),
    providerPlanName:
      String(raw.providerPlanName || "").trim().slice(0, 120) ||
      DEFAULT_EMAIL_QUOTA_CONFIG.providerPlanName,
    warningThresholds: thresholds.length > 0 ? thresholds : [70, 85, 95],
    autoDeferAtPercent: {
      p4: clampPct(rawDefer.p4, 85),
      p3: clampPct(rawDefer.p3, 90),
      p2: clampPct(rawDefer.p2, 95),
    },
    suspendOptionalEmails: Boolean(raw.suspendOptionalEmails),
    categoryBudgets,
    adminAlertEmails,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
    updatedBy: typeof raw.updatedBy === "string" ? raw.updatedBy : undefined,
  };
}

/**
 * Pure policy evaluation for whether an email send should proceed, be deferred to
 * preserve quota for critical emails, or be blocked at hard limit.
 */
export function evaluateQuotaForSend(params: {
  config: EmailQuotaConfig;
  usage: EmailMonthlyUsageRecord;
  priority: EmailPriority;
  category: EmailCategory;
  dayKey?: string;
}): QuotaEvaluationDecision {
  const { config, usage, priority, category } = params;
  const dayKey = params.dayKey || getDayKeyUtc();
  const monthlyUsed = Math.max(0, Number(usage.totalSent || 0));
  const dailyUsed = Math.max(0, Number(usage.byDay?.[dayKey] || 0));
  const monthlyLimit = config.monthlyLimit;
  const dailyLimit = config.dailyLimit;

  const usagePercent =
    monthlyLimit && monthlyLimit > 0 ? Number(((monthlyUsed / monthlyLimit) * 100).toFixed(2)) : null;
  const remainingAllowance =
    monthlyLimit && monthlyLimit > 0 ? Math.max(0, monthlyLimit - monthlyUsed) : null;

  const alreadySentThresholds = new Set(Array.isArray(usage.alertsSentThresholds) ? usage.alertsSentThresholds : []);
  const triggeredWarningThresholds: number[] = [];
  if (usagePercent !== null) {
    for (const threshold of config.warningThresholds) {
      if (usagePercent >= threshold && !alreadySentThresholds.has(threshold)) {
        triggeredWarningThresholds.push(threshold);
      }
    }
  }

  // 1. Manual admin suspension of optional emails (P3 & P4)
  if (config.suspendOptionalEmails && priority >= 3) {
    return {
      decision: "DEFER_QUOTA",
      priority,
      category,
      reason: `Optional ${EMAIL_PRIORITY_META[priority].code} emails (${category}) are currently paused by administrator quota settings.`,
      monthlyLimit,
      monthlyUsed,
      remainingAllowance,
      usagePercent,
      dailyLimit,
      dailyUsed,
      triggeredWarningThresholds,
      isOptionalSuspended: true,
    };
  }

  // 2. Per-category budget cap (applies to P2–P4; never blocks P0 security or P1 core transactions)
  const catBudget = config.categoryBudgets?.[category];
  if (typeof catBudget === "number" && catBudget >= 0 && priority >= 2) {
    const catUsed = Math.max(0, Number(usage.byCategory?.[category] || 0));
    if (catUsed >= catBudget) {
      return {
        decision: "DEFER_QUOTA",
        priority,
        category,
        reason: `Monthly category budget for "${category}" (${catUsed}/${catBudget}) has been reached.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance,
        usagePercent,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
  }

  // 3. Hard monthly limit reached
  if (monthlyLimit && monthlyLimit > 0 && monthlyUsed >= monthlyLimit) {
    // Even at 100% of configured soft allowance, defer P2–P4; allow P0 only if provider has not hard-rejected,
    // or block P1–P4 cleanly if configured monthly limit is exhausted.
    if (priority >= 1) {
      return {
        decision: priority >= 2 ? "DEFER_QUOTA" : "BLOCK_HARD_LIMIT",
        priority,
        category,
        reason: `Configured monthly email quota (${monthlyUsed}/${monthlyLimit}) has been exhausted.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance: 0,
        usagePercent: 100,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
  }

  // 4. Daily limit guardrail (protects P0/P1 up to daily cap; defers P2–P4 at 85% of daily cap)
  if (dailyLimit && dailyLimit > 0) {
    const dailyPct = (dailyUsed / dailyLimit) * 100;
    if (dailyUsed >= dailyLimit && priority >= 1) {
      return {
        decision: priority >= 2 ? "DEFER_QUOTA" : "BLOCK_HARD_LIMIT",
        priority,
        category,
        reason: `Configured daily email limit (${dailyUsed}/${dailyLimit}) has been reached.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance,
        usagePercent,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
    if (priority === 4 && dailyPct >= 80) {
      return {
        decision: "DEFER_QUOTA",
        priority,
        category,
        reason: `Daily email usage (${Math.round(dailyPct)}%) reached the P4 deferral threshold to protect critical transactional emails.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance,
        usagePercent,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
  }

  // 5. Graduated monthly priority protection (P0 and P1 remain protected up to 100%)
  if (usagePercent !== null) {
    if (priority === 4 && usagePercent >= config.autoDeferAtPercent.p4) {
      return {
        decision: "DEFER_QUOTA",
        priority,
        category,
        reason: `Monthly email usage (${usagePercent.toFixed(1)}%) reached ${config.autoDeferAtPercent.p4}%; P4 broadcasts/marketing are automatically deferred to preserve quota for critical emails.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance,
        usagePercent,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
    if (priority === 3 && usagePercent >= config.autoDeferAtPercent.p3) {
      return {
        decision: "DEFER_QUOTA",
        priority,
        category,
        reason: `Monthly email usage (${usagePercent.toFixed(1)}%) reached ${config.autoDeferAtPercent.p3}%; P3 optional emails are automatically deferred to preserve quota for P0/P1 emails.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance,
        usagePercent,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
    if (priority === 2 && usagePercent >= config.autoDeferAtPercent.p2) {
      return {
        decision: "DEFER_QUOTA",
        priority,
        category,
        reason: `Monthly email usage (${usagePercent.toFixed(1)}%) reached ${config.autoDeferAtPercent.p2}%; P2 operational emails are deferred to reserve remaining allowance for P0 security and P1 transactions.`,
        monthlyLimit,
        monthlyUsed,
        remainingAllowance,
        usagePercent,
        dailyLimit,
        dailyUsed,
        triggeredWarningThresholds,
        isOptionalSuspended: config.suspendOptionalEmails,
      };
    }
  }

  return {
    decision: "ALLOW",
    priority,
    category,
    monthlyLimit,
    monthlyUsed,
    remainingAllowance,
    usagePercent,
    dailyLimit,
    dailyUsed,
    triggeredWarningThresholds,
    isOptionalSuspended: config.suspendOptionalEmails,
  };
}

/**
 * Detects whether a Resend API error indicates provider-side quota exhaustion
 * (daily or monthly limit reached) so we do NOT enter a blind retry loop.
 */
export function isProviderQuotaExhaustedError(httpStatus: number, message?: string): boolean {
  const msg = String(message || "").toLowerCase();
  if (
    msg.includes("quota") ||
    msg.includes("daily email sending limit") ||
    msg.includes("monthly email sending limit") ||
    msg.includes("exceeded your") ||
    msg.includes("plan limit")
  ) {
    return true;
  }
  return httpStatus === 429 && (msg.includes("limit") || msg.includes("quota"));
}

export interface QuotaDbLike {
  collection: (name: string) => any;
}

export async function loadEmailQuotaConfig(db: QuotaDbLike | null | undefined): Promise<EmailQuotaConfig> {
  if (!db) return normalizeEmailQuotaConfig(null);
  try {
    const snap = await db.collection("emailQuotaConfig").doc("global").get();
    if (snap?.exists) {
      return normalizeEmailQuotaConfig(snap.data() || {});
    }
  } catch {
    // Fall back to safe defaults if config doc does not exist yet
  }
  return normalizeEmailQuotaConfig(null);
}

export async function saveEmailQuotaConfig(
  db: QuotaDbLike,
  patch: Partial<EmailQuotaConfig>,
  actor: { email?: string; uid?: string }
): Promise<EmailQuotaConfig> {
  const current = await loadEmailQuotaConfig(db);
  const merged = normalizeEmailQuotaConfig({
    ...current,
    ...patch,
    autoDeferAtPercent: {
      ...current.autoDeferAtPercent,
      ...(patch.autoDeferAtPercent || {}),
    },
    updatedAt: new Date().toISOString(),
    updatedBy: actor.email || actor.uid || "admin",
  });
  await db.collection("emailQuotaConfig").doc("global").set(merged, { merge: true });
  return merged;
}

export async function loadMonthlyEmailUsage(
  db: QuotaDbLike | null | undefined,
  monthKey: string = getMonthKeyUtc()
): Promise<EmailMonthlyUsageRecord> {
  if (!db) return createEmptyMonthlyUsage(monthKey);
  try {
    const snap = await db.collection("emailMonthlyUsage").doc(monthKey).get();
    if (snap?.exists) {
      const d = snap.data() || {};
      return {
        ...createEmptyMonthlyUsage(monthKey),
        ...d,
        monthKey,
        byPriority: { P0: 0, P1: 0, P2: 0, P3: 0, P4: 0, ...(d.byPriority || {}) },
        byCategory: { ...(d.byCategory || {}) },
        byTrigger: { ...(d.byTrigger || {}) },
        byDay: { ...(d.byDay || {}) },
        alertsSentThresholds: Array.isArray(d.alertsSentThresholds) ? d.alertsSentThresholds : [],
      };
    }
  } catch {
    // Return empty baseline
  }
  return createEmptyMonthlyUsage(monthKey);
}

export async function recordMonthlyEmailUsageOutcome(
  db: QuotaDbLike | null | undefined,
  params: {
    outcome: "ACCEPTED" | "FAILED" | "SUPPRESSED" | "SKIPPED_NO_EMAIL" | "DEFERRED_QUOTA" | "RATE_LIMITED";
    priority: EmailPriority;
    category: EmailCategory;
    triggerKey?: string | null;
    now?: Date;
    triggeredWarningThresholds?: number[];
    markHardLimitAlerted?: boolean;
  }
): Promise<EmailMonthlyUsageRecord | null> {
  if (!db) return null;
  const now = params.now || new Date();
  const monthKey = getMonthKeyUtc(now);
  const dayKey = getDayKeyUtc(now);
  const priorityCode = `P${params.priority}`;
  const trigger = String(params.triggerKey || params.category || "unspecified")
    .trim()
    .replace(/[^a-zA-Z0-9_:-]/g, "_")
    .slice(0, 80);

  try {
    const current = await loadMonthlyEmailUsage(db, monthKey);
    if (params.outcome === "ACCEPTED") {
      current.totalSent += 1;
      current.byPriority[priorityCode] = (current.byPriority[priorityCode] || 0) + 1;
      current.byCategory[params.category] = (current.byCategory[params.category] || 0) + 1;
      current.byTrigger[trigger] = (current.byTrigger[trigger] || 0) + 1;
      current.byDay[dayKey] = (current.byDay[dayKey] || 0) + 1;
    } else if (params.outcome === "FAILED") {
      current.totalFailed += 1;
    } else if (params.outcome === "SUPPRESSED") {
      current.totalSuppressed += 1;
    } else if (params.outcome === "SKIPPED_NO_EMAIL") {
      current.totalSkippedNoEmail += 1;
    } else if (params.outcome === "DEFERRED_QUOTA") {
      current.totalDeferredQuota += 1;
    } else if (params.outcome === "RATE_LIMITED") {
      current.totalRateLimited += 1;
    }

    if (Array.isArray(params.triggeredWarningThresholds) && params.triggeredWarningThresholds.length > 0) {
      const merged = new Set([...current.alertsSentThresholds, ...params.triggeredWarningThresholds]);
      current.alertsSentThresholds = Array.from(merged).sort((a, b) => a - b);
    }
    if (params.markHardLimitAlerted) {
      current.hardLimitAlertSentAt = now.toISOString();
    }
    current.updatedAt = now.toISOString();

    await db.collection("emailMonthlyUsage").doc(monthKey).set(current, { merge: true });
    return current;
  } catch {
    return null;
  }
}

/**
 * Simple sliding-window rate limiter backed by `emailRateLimits/{key}`.
 * Used for password resets, verification resends, repeated user triggers,
 * and bulk broadcast pacing.
 */
export async function checkEmailRateLimit(
  db: QuotaDbLike | null | undefined,
  rateKey: string,
  options: { windowSeconds: number; maxRequests: number; nowMs?: number }
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number; count: number }> {
  const nowMs = options.nowMs ?? Date.now();
  const windowMs = Math.max(1000, options.windowSeconds * 1000);
  const maxReq = Math.max(1, options.maxRequests);

  if (!db) {
    return { allowed: true, remaining: maxReq - 1, retryAfterSeconds: 0, count: 1 };
  }

  const safeDocId = rateKey.replace(/[^a-zA-Z0-9_:-]/g, "_").slice(0, 140);
  try {
    const ref = db.collection("emailRateLimits").doc(safeDocId);
    const snap = await ref.get();
    const existing = snap?.exists ? snap.data() || {} : {};
    const priorTimestamps: number[] = Array.isArray(existing.timestamps)
      ? existing.timestamps.filter((t: unknown) => typeof t === "number" && nowMs - t < windowMs)
      : [];

    if (priorTimestamps.length >= maxReq) {
      const oldest = Math.min(...priorTimestamps);
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        count: priorTimestamps.length,
      };
    }

    const nextTimestamps = [...priorTimestamps, nowMs];
    await ref.set(
      {
        key: safeDocId,
        timestamps: nextTimestamps,
        windowSeconds: options.windowSeconds,
        maxRequests: maxReq,
        updatedAt: new Date(nowMs).toISOString(),
      },
      { merge: true }
    );

    return {
      allowed: true,
      remaining: Math.max(0, maxReq - nextTimestamps.length),
      retryAfterSeconds: 0,
      count: nextTimestamps.length,
    };
  } catch {
    // Fail open on transient Firestore lookup errors so critical security emails are not broken
    return { allowed: true, remaining: maxReq - 1, retryAfterSeconds: 0, count: 1 };
  }
}
