import type { Handler } from "@netlify/functions";
import { createHash } from "node:crypto";
import { adminDb, applyRequestDatabaseHeader, hasAdminDb } from "../../api/_lib/firebase-admin.ts";
import { normalizeSuppressionKey, type EmailDeliveryDbLike } from "../../api/_lib/email.ts";
import {
  mapResendWebhookEventToDeliveryUpdate,
  type ResendWebhookEventPayload,
  verifyResendWebhookSignature,
} from "../../api/_lib/resend-webhook-core.ts";

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  },
  body: JSON.stringify(body),
});

export interface ResendWebhookDeps {
  db?: EmailDeliveryDbLike | null;
  getWebhookSecret?: () => string;
  nowMs?: () => number;
}

export function createResendWebhookHandler(deps: ResendWebhookDeps = {}): Handler {
  return async (event) => {
    applyRequestDatabaseHeader((event.headers || {}) as Record<string, string | undefined>);

    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method Not Allowed" });
    }

    const secret = String(
      deps.getWebhookSecret ? deps.getWebhookSecret() : process.env.RESEND_WEBHOOK_SECRET || ""
    ).trim();

    if (!secret) {
      console.error("[resend-webhook] RESEND_WEBHOOK_SECRET is not configured.");
      return json(503, { error: "Webhook signing secret is not configured." });
    }

    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || "", "base64").toString("utf8")
      : String(event.body || "");

    const verification = verifyResendWebhookSignature({
      rawBody,
      headers: (event.headers || {}) as Record<string, string | undefined>,
      secret,
      nowMs: deps.nowMs ? deps.nowMs() : Date.now(),
    });

    if (!verification.valid) {
      return json(401, {
        error: verification.error || "Invalid webhook signature.",
        code: verification.code || "INVALID_SIGNATURE",
      });
    }

    let payload: ResendWebhookEventPayload;
    try {
      payload = JSON.parse(rawBody || "{}") as ResendWebhookEventPayload;
    } catch {
      return json(400, { error: "Malformed JSON payload." });
    }

    const db: EmailDeliveryDbLike | null =
      deps.db !== undefined ? deps.db : hasAdminDb() ? (adminDb as unknown as EmailDeliveryDbLike) : null;

    if (!db) {
      return json(503, { error: "Database unavailable for webhook processing." });
    }

    const nowIso = new Date(deps.nowMs ? deps.nowMs() : Date.now()).toISOString();
    const rawEventId =
      verification.svixId ||
      createHash("sha256")
        .update(`${payload.type || "unknown"}:${payload.data?.email_id || ""}:${payload.created_at || rawBody}`)
        .digest("hex");
    const safeEventDocId = `rwh_${createHash("sha256").update(rawEventId).digest("hex").slice(0, 32)}`;

    // 1. Deduplicate webhook events safely (Resend/Svix may retry webhook deliveries)
    const eventRef = db.collection("resendWebhookEvents").doc(safeEventDocId);
    const existingEventSnap = await eventRef.get();
    if (existingEventSnap?.exists) {
      return json(200, {
        received: true,
        duplicate: true,
        eventId: rawEventId,
      });
    }

    // Record event receipt immediately (stores ONLY safe metadata, no raw sensitive body)
    const initialMapped = mapResendWebhookEventToDeliveryUpdate(payload, null, nowIso);
    await eventRef.set(
      {
        eventId: rawEventId,
        eventType: initialMapped.eventType,
        resendMessageId: initialMapped.resendMessageId,
        recipientDomain: initialMapped.recipientEmail
          ? initialMapped.recipientEmail.split("@")[1] || null
          : null,
        processedAt: nowIso,
        status: initialMapped.recognized ? "PROCESSED" : "IGNORED_UNRECOGNIZED",
      },
      { merge: true }
    );

    if (!initialMapped.recognized) {
      return json(200, {
        received: true,
        ignored: true,
        eventType: initialMapped.eventType,
      });
    }

    let matchedDeliveries = 0;

    if (initialMapped.resendMessageId) {
      const deliveriesSnap = await db
        .collection("emailDeliveries")
        .where("resendMessageId", "==", initialMapped.resendMessageId)
        .limit(5)
        .get();

      for (const docSnap of deliveriesSnap.docs || []) {
        const existingData = docSnap.data() || {};
        const computed = mapResendWebhookEventToDeliveryUpdate(payload, existingData, nowIso);
        await docSnap.ref.set(computed.patch, { merge: true });
        matchedDeliveries += 1;

        // Also synchronize programme_enrollments delivery status if applicable
        if (
          existingData.templateKey === "programme_admission_approved" &&
          existingData.idempotencyKey &&
          String(existingData.idempotencyKey).startsWith("prog_admission_") &&
          computed.nextStatus
        ) {
          const enrollmentId = String(existingData.idempotencyKey).slice("prog_admission_".length);
          if (enrollmentId) {
            await db
              .collection("programme_enrollments")
              .doc(enrollmentId)
              .set(
                {
                  emailDeliveryStatus: computed.nextStatus,
                  emailDeliveryUpdatedAt: nowIso,
                  ...(computed.patch.lastError ? { emailDeliveryError: computed.patch.lastError } : {}),
                },
                { merge: true }
              )
              .catch(() => undefined);
          }
        }
      }
    }

    // 2. Record permanent bounces / spam complaints / provider suppressions so future mail respects suppression
    if (initialMapped.shouldSuppressRecipient && initialMapped.recipientEmail) {
      const suppKey = normalizeSuppressionKey(initialMapped.recipientEmail);
      await db
        .collection("emailSuppressions")
        .doc(suppKey)
        .set(
          {
            email: initialMapped.recipientEmail,
            reason: initialMapped.suppressionReason || "SUPPRESSED",
            active: true,
            sourceEventId: rawEventId,
            sourceResendMessageId: initialMapped.resendMessageId,
            updatedAt: nowIso,
            createdAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
    }

    return json(200, {
      received: true,
      eventId: rawEventId,
      eventType: initialMapped.eventType,
      resendMessageId: initialMapped.resendMessageId,
      matchedDeliveries,
      suppressed: Boolean(initialMapped.shouldSuppressRecipient && initialMapped.recipientEmail),
    });
  };
}

export const handler: Handler = createResendWebhookHandler();
