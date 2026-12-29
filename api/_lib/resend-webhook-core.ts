/**
 * Pure Resend / Svix Webhook Signature Verification & Event Status Mapping
 *
 * Implements standard Svix webhook HMAC-SHA256 verification used by Resend:
 *   - Headers: `svix-id`, `svix-timestamp`, `svix-signature` (fallback: `webhook-id`, `webhook-timestamp`, `webhook-signature`)
 *   - Signed payload: `${svixId}.${svixTimestamp}.${rawBody}`
 *   - Secret: `RESEND_WEBHOOK_SECRET` (strips optional `whsec_` prefix and base64-decodes)
 *   - Constant-time signature verification via `crypto.timingSafeEqual`
 *   - Replay protection tolerance window (±5 minutes by default)
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { EmailDeliveryStatus } from "./notification-policy.ts";

export interface WebhookSignatureVerificationInput {
  rawBody: string;
  headers: Record<string, string | undefined>;
  secret: string;
  nowMs?: number;
  toleranceSeconds?: number;
}

export interface WebhookSignatureVerificationResult {
  valid: boolean;
  svixId?: string;
  timestampSeconds?: number;
  error?: string;
  code?:
    | "MISSING_SECRET"
    | "MISSING_HEADERS"
    | "INVALID_TIMESTAMP"
    | "TIMESTAMP_EXPIRED"
    | "INVALID_SIGNATURE";
}

function getHeaderCaseInsensitive(
  headers: Record<string, string | undefined>,
  ...names: string[]
): string {
  const entries = Object.entries(headers || {});
  for (const name of names) {
    const target = name.toLowerCase();
    for (const [k, v] of entries) {
      if (k.toLowerCase() === target && typeof v === "string" && v.trim()) {
        return v.trim();
      }
    }
  }
  return "";
}

function decodeWebhookSecret(secret: string): Buffer {
  const trimmed = String(secret || "").trim();
  if (trimmed.startsWith("whsec_")) {
    return Buffer.from(trimmed.slice("whsec_".length), "base64");
  }
  return Buffer.from(trimmed, "utf8");
}

/**
 * Generates a valid Svix/Resend v1 signature header value for testing or verification.
 */
export function computeResendWebhookSignature(
  svixId: string,
  svixTimestamp: string | number,
  rawBody: string,
  secret: string
): string {
  const key = decodeWebhookSecret(secret);
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const digest = createHmac("sha256", key).update(signedContent, "utf8").digest("base64");
  return `v1,${digest}`;
}

export function verifyResendWebhookSignature(
  input: WebhookSignatureVerificationInput
): WebhookSignatureVerificationResult {
  const secret = String(input.secret || "").trim();
  if (!secret) {
    return {
      valid: false,
      code: "MISSING_SECRET",
      error: "RESEND_WEBHOOK_SECRET is not configured on this server.",
    };
  }

  const svixId = getHeaderCaseInsensitive(input.headers, "svix-id", "webhook-id");
  const svixTimestamp = getHeaderCaseInsensitive(
    input.headers,
    "svix-timestamp",
    "webhook-timestamp"
  );
  const svixSignature = getHeaderCaseInsensitive(
    input.headers,
    "svix-signature",
    "webhook-signature"
  );

  if (!svixId || !svixTimestamp || !svixSignature) {
    return {
      valid: false,
      code: "MISSING_HEADERS",
      error: "Missing required Resend/Svix signature headers.",
    };
  }

  const parsedTs = Number(svixTimestamp);
  if (!Number.isFinite(parsedTs) || parsedTs <= 0) {
    return {
      valid: false,
      code: "INVALID_TIMESTAMP",
      error: "Invalid webhook signature timestamp.",
    };
  }

  const toleranceSeconds = input.toleranceSeconds ?? 300;
  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - parsedTs) > toleranceSeconds) {
    return {
      valid: false,
      code: "TIMESTAMP_EXPIRED",
      error: "Webhook signature timestamp is outside the permitted replay window.",
    };
  }

  const key = decodeWebhookSecret(secret);
  const signedContent = `${svixId}.${svixTimestamp}.${input.rawBody}`;
  const expectedBytes = createHmac("sha256", key)
    .update(signedContent, "utf8")
    .digest();

  // Svix sends space-delimited signatures like: "v1,<base64> v1,<base64_prev>"
  const candidates = svixSignature
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    const commaIdx = candidate.indexOf(",");
    if (commaIdx <= 0) continue;
    const version = candidate.slice(0, commaIdx);
    const sigBase64 = candidate.slice(commaIdx + 1);
    if (version !== "v1" || !sigBase64) continue;
    try {
      const candidateBytes = Buffer.from(sigBase64, "base64");
      if (
        candidateBytes.length === expectedBytes.length &&
        timingSafeEqual(candidateBytes, expectedBytes)
      ) {
        return {
          valid: true,
          svixId,
          timestampSeconds: parsedTs,
        };
      }
    } catch {
      // Ignore malformed candidate and check remaining signatures
    }
  }

  return {
    valid: false,
    code: "INVALID_SIGNATURE",
    error: "Webhook signature verification failed.",
  };
}

export interface ResendWebhookEventPayload {
  type?: string;
  created_at?: string;
  data?: {
    email_id?: string;
    id?: string;
    from?: string;
    to?: string[] | string;
    subject?: string;
    created_at?: string;
    bounce?: {
      type?: string;
      subType?: string;
      message?: string;
    };
    complaint?: {
      type?: string;
      message?: string;
    };
    failed?: {
      reason?: string;
    };
    click?: {
      link?: string;
      timestamp?: string;
    };
    [key: string]: unknown;
  };
}

export interface MappedWebhookDeliveryUpdate {
  recognized: boolean;
  eventType: string;
  resendMessageId: string | null;
  recipientEmail: string | null;
  nextStatus?: EmailDeliveryStatus;
  shouldSuppressRecipient: boolean;
  suppressionReason?: "BOUNCED" | "COMPLAINED" | "SUPPRESSED";
  patch: Record<string, unknown>;
}

const STATUS_PRIORITY: Record<EmailDeliveryStatus, number> = {
  QUEUED: 10,
  PROCESSING: 20,
  ACCEPTED: 30,
  SENT: 40,
  DELAYED: 45,
  DELIVERED: 60,
  FAILED: 70,
  DEFERRED_QUOTA: 72,
  RATE_LIMITED: 72,
  BOUNCED: 90,
  COMPLAINED: 95,
  SUPPRESSED: 100,
  SKIPPED_NO_EMAIL: 100,
};

/**
 * Resolves the safe non-corrupting status transition when out-of-order Resend
 * webhook events arrive (e.g., `email.sent` arriving after `email.delivered`,
 * or `email.bounced` overriding `email.sent`/`email.delivered`).
 */
export function resolveMonotonicDeliveryStatus(
  currentStatus: unknown,
  incomingStatus: EmailDeliveryStatus
): EmailDeliveryStatus {
  const current = String(currentStatus || "").toUpperCase() as EmailDeliveryStatus;
  if (!current || !(current in STATUS_PRIORITY)) {
    return incomingStatus;
  }
  // Bounced / complained / suppressed always take precedence over sent/delivered/delayed
  if (
    incomingStatus === "BOUNCED" ||
    incomingStatus === "COMPLAINED" ||
    incomingStatus === "SUPPRESSED"
  ) {
    return incomingStatus;
  }
  // Never downgrade terminal problem states back to sent/delivered/delayed
  if (current === "BOUNCED" || current === "COMPLAINED" || current === "SUPPRESSED") {
    return current;
  }
  // Delivered is stronger than sent/delayed/accepted
  if (current === "DELIVERED" && (incomingStatus === "SENT" || incomingStatus === "DELAYED" || incomingStatus === "ACCEPTED")) {
    return current;
  }
  return STATUS_PRIORITY[incomingStatus] >= STATUS_PRIORITY[current]
    ? incomingStatus
    : current;
}

export function mapResendWebhookEventToDeliveryUpdate(
  payload: ResendWebhookEventPayload,
  existingRecord?: Record<string, any> | null,
  receivedAtIso: string = new Date().toISOString()
): MappedWebhookDeliveryUpdate {
  const eventType = String(payload?.type || "").trim().toLowerCase();
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const resendMessageId =
    String(data.email_id || data.id || "").trim() || null;
  const rawTo = Array.isArray(data.to) ? data.to[0] : data.to;
  const recipientEmail =
    typeof rawTo === "string" && rawTo.trim() ? rawTo.trim().toLowerCase() : null;
  const eventTimestamp = String(payload?.created_at || data.created_at || receivedAtIso);

  const basePatch: Record<string, unknown> = {
    lastWebhookEventType: eventType,
    lastWebhookEventAt: eventTimestamp,
    updatedAt: receivedAtIso,
  };

  switch (eventType) {
    case "email.sent": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "SENT");
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: false,
        patch: {
          ...basePatch,
          status: nextStatus,
          sentAt: existingRecord?.sentAt || eventTimestamp,
        },
      };
    }
    case "email.delivered": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "DELIVERED");
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: false,
        patch: {
          ...basePatch,
          status: nextStatus,
          deliveredAt: eventTimestamp,
          retryable: false,
          lastError: null,
        },
      };
    }
    case "email.delivery_delayed": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "DELAYED");
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: false,
        patch: {
          ...basePatch,
          status: nextStatus,
          delayedAt: eventTimestamp,
        },
      };
    }
    case "email.bounced": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "BOUNCED");
      const bounceType = String(data.bounce?.type || "permanent").toLowerCase();
      const isPermanentBounce =
        bounceType !== "transient" && bounceType !== "soft";
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: isPermanentBounce,
        suppressionReason: isPermanentBounce ? "BOUNCED" : undefined,
        patch: {
          ...basePatch,
          status: nextStatus,
          bouncedAt: eventTimestamp,
          retryable: false,
          bounceInfo: {
            type: data.bounce?.type || "Permanent",
            subType: data.bounce?.subType || null,
            message: String(data.bounce?.message || "Email bounced by recipient server.").slice(0, 500),
            recordedAt: receivedAtIso,
          },
          lastError: String(data.bounce?.message || "Recipient email bounced.").slice(0, 500),
        },
      };
    }
    case "email.complained": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "COMPLAINED");
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: true,
        suppressionReason: "COMPLAINED",
        patch: {
          ...basePatch,
          status: nextStatus,
          complainedAt: eventTimestamp,
          retryable: false,
          complaintInfo: {
            type: data.complaint?.type || "spam_complaint",
            message: String(data.complaint?.message || "Recipient marked email as spam.").slice(0, 500),
            recordedAt: receivedAtIso,
          },
          lastError: "Recipient reported this email as spam (suppressed from future non-mandatory mail).",
        },
      };
    }
    case "email.failed": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "FAILED");
      const reason = String(
        data.failed?.reason || "Resend reported delivery failure."
      ).slice(0, 500);
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: false,
        patch: {
          ...basePatch,
          status: nextStatus,
          failedAt: eventTimestamp,
          lastError: reason,
        },
      };
    }
    case "email.suppressed": {
      const nextStatus = resolveMonotonicDeliveryStatus(existingRecord?.status, "SUPPRESSED");
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        nextStatus,
        shouldSuppressRecipient: true,
        suppressionReason: "SUPPRESSED",
        patch: {
          ...basePatch,
          status: nextStatus,
          suppressedAt: eventTimestamp,
          retryable: false,
          lastError: "Recipient address is suppressed by email provider.",
        },
      };
    }
    case "email.opened": {
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        shouldSuppressRecipient: false,
        patch: {
          ...basePatch,
          openedAt: existingRecord?.openedAt || eventTimestamp,
          lastOpenedAt: eventTimestamp,
          openCount: Number(existingRecord?.openCount || 0) + 1,
        },
      };
    }
    case "email.clicked": {
      return {
        recognized: true,
        eventType,
        resendMessageId,
        recipientEmail,
        shouldSuppressRecipient: false,
        patch: {
          ...basePatch,
          clickedAt: existingRecord?.clickedAt || eventTimestamp,
          lastClickedAt: eventTimestamp,
          clickCount: Number(existingRecord?.clickCount || 0) + 1,
        },
      };
    }
    default:
      return {
        recognized: false,
        eventType,
        resendMessageId,
        recipientEmail,
        shouldSuppressRecipient: false,
        patch: basePatch,
      };
  }
}
