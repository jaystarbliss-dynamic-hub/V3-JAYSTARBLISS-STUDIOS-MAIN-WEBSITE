import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sendResendEmail,
  sendPaymentConfirmationEmail,
  sendPaymentFailedEmail,
  sendProgrammeAdmissionEmail,
  sendSchoolOnboardingEmail,
  sendPasswordResetEmailResend,
  sendWelcomeSignupEmail,
  sendAcademicReportEmail,
  validateEmailAttachments,
  validateRecipientEmail,
  normalizeSuppressionKey,
  retryEmailDeliveryFromRecord,
} from '../api/_lib/email.ts';
import {
  SYSTEM_EMAIL_TEMPLATES,
  AUTOMATED_EMAIL_EVENT_SLOTS,
  renderJaystarblissEmailHtml,
  renderJaystarblissEmailText,
  sanitizeEmailImageUrl,
  validateDefaultTemplateAssignment,
  resolveEffectiveTemplateForEvent,
} from '../api/_lib/email-templates.ts';
import {
  evaluateNotificationDeliveryPolicy,
  canRetryDeliveryRecord,
} from '../api/_lib/notification-policy.ts';
import {
  computeResendWebhookSignature,
  verifyResendWebhookSignature,
  resolveMonotonicDeliveryStatus,
} from '../api/_lib/resend-webhook-core.ts';
import { createResendWebhookHandler } from '../netlify/functions/resend-webhook.ts';
import { createAdminNotificationsDispatchHandler } from '../netlify/functions/admin-notifications-dispatch.ts';

/**
 * Lightweight in-memory Firestore double supporting collections, docs, queries, and merge writes.
 * Ensures zero live network or database calls during automated tests.
 */
function createInMemoryFirestore(initial = {}) {
  const store = new Map();
  let autoIdCounter = 1;

  for (const [colName, docsObj] of Object.entries(initial)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docsObj)) {
      colMap.set(id, structuredClone(data));
    }
    store.set(colName, colMap);
  }

  function ensureCol(name) {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  }

  function makeDocRef(colName, id) {
    return {
      id,
      async get() {
        const col = ensureCol(colName);
        if (!col.has(id)) {
          return { id, exists: false, data: () => undefined };
        }
        const raw = col.get(id);
        return { id, exists: true, data: () => structuredClone(raw) };
      },
      async set(data, opts) {
        const col = ensureCol(colName);
        if (opts?.merge && col.has(id)) {
          col.set(id, { ...col.get(id), ...structuredClone(data) });
        } else {
          col.set(id, structuredClone(data));
        }
      },
    };
  }

  function makeQuery(colName, filters = [], maxLimit = Infinity) {
    return {
      where(field, op, value) {
        return makeQuery(colName, [...filters, { field, op, value }], maxLimit);
      },
      limit(n) {
        return makeQuery(colName, filters, n);
      },
      async get() {
        const col = ensureCol(colName);
        let docs = Array.from(col.entries()).map(([id, data]) => ({
          id,
          ref: makeDocRef(colName, id),
          exists: true,
          data: () => structuredClone(data),
        }));
        for (const f of filters) {
          docs = docs.filter((d) => {
            const val = d.data()[f.field];
            if (f.op === '==') return val === f.value;
            if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(val);
            return true;
          });
        }
        docs = docs.slice(0, maxLimit);
        return {
          docs,
          empty: docs.length === 0,
          size: docs.length,
        };
      },
    };
  }

  return {
    _store: store,
    collection(colName) {
      return {
        doc(id) {
          const docId = id || `auto_${autoIdCounter++}`;
          return makeDocRef(colName, docId);
        },
        async add(data) {
          const docId = `auto_${autoIdCounter++}`;
          const ref = makeDocRef(colName, docId);
          await ref.set(data);
          return ref;
        },
        where(field, op, value) {
          return makeQuery(colName, [{ field, op, value }]);
        },
        limit(n) {
          return makeQuery(colName, [], n);
        },
        async get() {
          return makeQuery(colName).get();
        },
      };
    },
  };
}

function withEnv(overrides, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(overrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

// =============================================================================
// 1. CENTRAL EMAIL SERVICE TESTS
// =============================================================================

test('Email Service: valid send returns ACCEPTED, sends Idempotency-Key & Reply-To, and persists emailDeliveries', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_mock_key_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
      EMAIL_REPLY_TO: 'jaystarblissstudios@gmail.com',
    },
    async () => {
      const db = createInMemoryFirestore();
      const captured = [];
      const mockFetch = async (url, init) => {
        captured.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 're_msg_001' }),
        };
      };

      const res = await sendResendEmail({
        to: 'Parent@Jaystar-Mail.ORG',
        subject: 'Welcome Notice',
        html: '<p>Hello</p>',
        text: 'Hello',
        category: 'admin_notice',
        recipientUid: 'parent_1',
        recipientRole: 'parent',
        idempotencyKey: 'idem_valid_send_1',
        fetchImpl: mockFetch,
        dbOverride: db,
      });

      assert.equal(res.accepted, true);
      assert.equal(res.status, 'ACCEPTED');
      assert.equal(res.resendMessageId, 're_msg_001');
      assert.equal(res.recipient, 'parent@jaystar-mail.org');
      assert.equal(captured.length, 1);
      assert.equal(captured[0].headers['Idempotency-Key'], 'idem_valid_send_1');
      assert.equal(captured[0].body.reply_to, 'jaystarblissstudios@gmail.com');
      assert.equal(captured[0].body.from, 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>');

      const stored = db._store.get('emailDeliveries').get(res.deliveryId);
      assert.ok(stored, 'emailDeliveries record must be stored');
      assert.equal(stored.status, 'ACCEPTED');
      assert.equal(stored.resendMessageId, 're_msg_001');
      assert.equal(stored.html, undefined, 'Raw HTML must never be persisted in emailDeliveries');
    }
  );
});

test('Email Service: missing RESEND_API_KEY, missing EMAIL_FROM, and onboarding@resend.dev all fail cleanly', async () => {
  const db = createInMemoryFirestore();
  let fetchCalled = 0;
  const mockFetch = async () => {
    fetchCalled += 1;
    return { ok: true, status: 200, json: async () => ({ id: 'should_not_happen' }) };
  };

  // Missing RESEND_API_KEY
  await withEnv(
    {
      RESEND_API_KEY: undefined,
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
    },
    async () => {
      const r = await sendResendEmail({
        to: 'user@jaystar-mail.org',
        subject: 'Test',
        html: '<p>Test</p>',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(r.accepted, false);
      assert.equal(r.status, 'FAILED');
      assert.match(r.error, /RESEND_API_KEY/i);
    }
  );

  // Missing EMAIL_FROM
  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: undefined,
    },
    async () => {
      const r = await sendResendEmail({
        to: 'user@jaystar-mail.org',
        subject: 'Test',
        html: '<p>Test</p>',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(r.accepted, false);
      assert.equal(r.status, 'FAILED');
      assert.match(r.error, /EMAIL_FROM/i);
    }
  );

  // Unverified onboarding@resend.dev rejected
  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss <onboarding@resend.dev>',
    },
    async () => {
      const r = await sendResendEmail({
        to: 'user@jaystar-mail.org',
        subject: 'Test',
        html: '<p>Test</p>',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(r.accepted, false);
      assert.equal(r.status, 'FAILED');
      assert.match(r.error, /onboarding@resend\.dev/i);
    }
  );

  assert.equal(fetchCalled, 0, 'Resend API must never be called when configuration is invalid');
});

test('Email Service: invalid and synthetic .local recipients are rejected as SKIPPED_NO_EMAIL', async () => {
  assert.equal(validateRecipientEmail('').valid, false);
  assert.equal(validateRecipientEmail('student123@student.jaystarbliss.local').valid, false);
  assert.equal(validateRecipientEmail('cadet@jbs-portal.local').valid, false);
  assert.equal(validateRecipientEmail('placeholder@example.invalid').valid, false);
  assert.equal(validateRecipientEmail('demo@example.com').valid, false);
  assert.equal(validateRecipientEmail('not-an-email').valid, false);

  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
    },
    async () => {
      const db = createInMemoryFirestore();
      let called = 0;
      const res = await sendResendEmail({
        to: 'student-abc@jbs-portal.local',
        subject: 'Synthetic test',
        html: '<p>Hi</p>',
        fetchImpl: async () => {
          called += 1;
          return { ok: true, status: 200, json: async () => ({ id: 'bad' }) };
        },
        dbOverride: db,
      });
      assert.equal(res.accepted, false);
      assert.equal(res.status, 'SKIPPED_NO_EMAIL');
      assert.equal(called, 0);
    }
  );
});

test('Email Service: transient 5xx errors retry and succeed, while permanent 4xx errors do NOT retry', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
    },
    async () => {
      const db = createInMemoryFirestore();

      // Transient 503 then 200
      let transientCalls = 0;
      const transientRes = await sendResendEmail({
        to: 'parent@jaystar-mail.org',
        subject: 'Transient Retry Test',
        html: '<p>Hi</p>',
        maxAttempts: 3,
        retryBaseDelayMs: 5,
        fetchImpl: async () => {
          transientCalls += 1;
          if (transientCalls === 1) {
            return { ok: false, status: 503, json: async () => ({ message: 'Temporary outage' }) };
          }
          return { ok: true, status: 200, json: async () => ({ id: 're_retry_ok' }) };
        },
        dbOverride: db,
      });
      assert.equal(transientRes.accepted, true);
      assert.equal(transientCalls, 2);
      assert.equal(transientRes.resendMessageId, 're_retry_ok');

      // Permanent 422 must fail immediately with 1 attempt
      let permCalls = 0;
      const permRes = await sendResendEmail({
        to: 'parent@jaystar-mail.org',
        subject: 'Permanent 4xx Test',
        html: '<p>Hi</p>',
        maxAttempts: 3,
        retryBaseDelayMs: 5,
        fetchImpl: async () => {
          permCalls += 1;
          return { ok: false, status: 422, json: async () => ({ message: 'Validation failed' }) };
        },
        dbOverride: db,
      });
      assert.equal(permRes.accepted, false);
      assert.equal(permRes.status, 'FAILED');
      assert.equal(permCalls, 1, 'Permanent 4xx error must NEVER retry');
    }
  );
});

test('Email Service: duplicate idempotencyKey deduplicates and suppressed recipients return SUPPRESSED', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
    },
    async () => {
      const suppressedKey = normalizeSuppressionKey('bounced@jaystar-mail.org');
      const db = createInMemoryFirestore({
        emailSuppressions: {
          [suppressedKey]: {
            email: 'bounced@jaystar-mail.org',
            reason: 'HARD_BOUNCE',
            active: true,
          },
        },
      });

      let calls = 0;
      const mockFetch = async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => ({ id: `re_msg_${calls}` }) };
      };

      // First send
      const first = await sendResendEmail({
        to: 'payer@jaystar-mail.org',
        subject: 'Receipt',
        html: '<p>Paid</p>',
        idempotencyKey: 'payment_receipt_REF123',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(first.accepted, true);
      assert.equal(calls, 1);

      // Duplicate send with same idempotencyKey
      const second = await sendResendEmail({
        to: 'payer@jaystar-mail.org',
        subject: 'Receipt',
        html: '<p>Paid</p>',
        idempotencyKey: 'payment_receipt_REF123',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(second.accepted, true);
      assert.equal(second.deduplicated, true);
      assert.equal(second.resendMessageId, first.resendMessageId);
      assert.equal(calls, 1, 'Duplicate idempotency key must not issue a second Resend API request');

      // Suppressed address blocked before Resend API
      const supRes = await sendResendEmail({
        to: 'bounced@jaystar-mail.org',
        subject: 'Should be suppressed',
        html: '<p>Hello</p>',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(supRes.accepted, false);
      assert.equal(supRes.status, 'SUPPRESSED');
      assert.equal(calls, 1, 'Suppressed address must not call Resend');
    }
  );
});

// =============================================================================
// 2. NOTIFICATION POLICY & ADMIN DISPATCH TESTS
// =============================================================================

test('Policy: mandatory billing ignores optional opt-out, while optional broadcast respects opt-out', () => {
  const optedOutUser = { marketingEmails: false, optionalAnnouncementEmails: false };

  const billingPolicy = evaluateNotificationDeliveryPolicy({
    category: 'billing',
    requestedChannel: 'portal_and_email',
    userPreferences: optedOutUser,
  });
  assert.equal(billingPolicy.sendEmail, true, 'Mandatory billing emails must never be suppressed by optional opt-out');

  const broadcastPolicy = evaluateNotificationDeliveryPolicy({
    category: 'general_broadcast',
    requestedChannel: 'portal_and_email',
    userPreferences: optedOutUser,
  });
  assert.equal(broadcastPolicy.sendEmail, false);
  assert.equal(broadcastPolicy.skipReason, 'USER_OPTED_OUT_OPTIONAL');
});

test('Admin Dispatch: sends individual Resend emails per recipient (never CC/BCC), supports portal_only, and enforces RBAC & test allowlist', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
      EMAIL_REPLY_TO: 'jaystarblissstudios@gmail.com',
    },
    async () => {
      const db = createInMemoryFirestore({
        users: {
          admin_1: { role: 'super_admin', name: 'Chief Admin', email: 'chief@jaystarblissstudios.com', accountStatus: 'ACTIVE' },
          parent_1: { role: 'parent', name: 'Ada Parent', email: 'ada@jaystar-mail.org', accountStatus: 'ACTIVE' },
          parent_2: { role: 'parent', name: 'Tunde Parent', email: 'tunde@jaystar-mail.org', accountStatus: 'ACTIVE' },
          parent_3: { role: 'parent', name: 'Opted Out', email: 'optout@jaystar-mail.org', accountStatus: 'ACTIVE', notificationPreferences: { optionalAnnouncementEmails: false } },
          student_synth: { role: 'student', name: 'Local Student', email: 'std@jbs-portal.local', accountStatus: 'ACTIVE' },
          regular_parent: { role: 'parent', name: 'Non Admin', email: 'nonadmin@jaystar-mail.org', accountStatus: 'ACTIVE' },
        },
      });

      const sentPayloads = [];
      const mockFetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        sentPayloads.push(body);
        return { ok: true, status: 200, json: async () => ({ id: `re_bc_${sentPayloads.length}` }) };
      };

      const handler = createAdminNotificationsDispatchHandler({
        db,
        fetchImpl: mockFetch,
        verifyIdToken: async (token) => {
          if (token === 'admin_tok') {
            return { uid: 'admin_1', email: 'chief@jaystarblissstudios.com', email_verified: true };
          }
          return { uid: 'regular_parent', email: 'nonadmin@jaystar-mail.org', email_verified: true };
        },
      });

      // 1. Unauthorized non-admin caller rejected (403)
      const forbiddenRes = await handler({
        httpMethod: 'POST',
        headers: { authorization: 'Bearer user_tok' },
        body: JSON.stringify({ action: 'dispatch_notification', title: 'Hi', message: 'World' }),
      });
      assert.equal(forbiddenRes.statusCode, 403);

      // 2. Broadcast to all_parents sends individual Resend emails (1 recipient per call, no CC/BCC)
      const bcRes = await handler({
        httpMethod: 'POST',
        headers: { authorization: 'Bearer admin_tok' },
        body: JSON.stringify({
          action: 'dispatch_notification',
          recipientType: 'all_parents',
          title: 'Term Calendar Update',
          message: 'Classes resume next Monday at 9am.',
          category: 'broadcast',
          deliveryChannel: 'portal_and_email',
        }),
      });
      assert.equal(bcRes.statusCode, 200);
      const bcJson = JSON.parse(bcRes.body);
      assert.equal(bcJson.portalNotificationsCreated, 1);
      assert.equal(bcJson.emailsAccepted, 3); // ada, tunde, nonadmin
      assert.equal(bcJson.emailsSkippedOptOut, 1); // parent_3
      assert.equal(sentPayloads.length, 3);
      for (const p of sentPayloads) {
        const recipients = Array.isArray(p.to) ? p.to : [p.to];
        assert.equal(recipients.length, 1, 'Broadcast must send individual 1-recipient emails, never multi-recipient batches');
        assert.equal(p.cc, undefined, 'Broadcast must never use CC');
        assert.equal(p.bcc, undefined, 'Broadcast must never use BCC');
      }

      // 3. Portal-only dispatch creates portal notification without calling Resend
      const countBefore = sentPayloads.length;
      const portalOnlyRes = await handler({
        httpMethod: 'POST',
        headers: { authorization: 'Bearer admin_tok' },
        body: JSON.stringify({
          action: 'dispatch_notification',
          recipientType: 'all_parents',
          title: 'Portal Only Notice',
          message: 'Visible only inside portal.',
          deliveryChannel: 'portal_only',
        }),
      });
      assert.equal(portalOnlyRes.statusCode, 200);
      const portalOnlyJson = JSON.parse(portalOnlyRes.body);
      assert.equal(portalOnlyJson.portalNotificationsCreated, 1);
      assert.equal(portalOnlyJson.emailsAttempted, 0);
      assert.equal(sentPayloads.length, countBefore);

      // 4. Test email blocks arbitrary third-party address (403)
      const blockedTestRes = await handler({
        httpMethod: 'POST',
        headers: { authorization: 'Bearer admin_tok' },
        body: JSON.stringify({
          action: 'send_test_email',
          to: 'random.stranger@outside.com',
        }),
      });
      assert.equal(blockedTestRes.statusCode, 403);

      // 5. Test email allows admin's own verified email
      const okTestRes = await handler({
        httpMethod: 'POST',
        headers: { authorization: 'Bearer admin_tok' },
        body: JSON.stringify({
          action: 'send_test_email',
          to: 'chief@jaystarblissstudios.com',
        }),
      });
      assert.equal(okTestRes.statusCode, 200);
      assert.equal(JSON.parse(okTestRes.body).accepted, true);
    }
  );
});

test('Retry Eligibility: allows retry on FAILED with retryTemplateData, blocks BOUNCED/COMPLAINED/SUPPRESSED/max-attempts/credentials', async () => {
  assert.equal(canRetryDeliveryRecord({ status: 'BOUNCED', attemptCount: 1, retryTemplateData: { template: 'branded_notice' } }).eligible, false);
  assert.equal(canRetryDeliveryRecord({ status: 'COMPLAINED', attemptCount: 1, retryTemplateData: { template: 'branded_notice' } }).eligible, false);
  assert.equal(canRetryDeliveryRecord({ status: 'SUPPRESSED', attemptCount: 1, retryTemplateData: { template: 'branded_notice' } }).eligible, false);
  assert.equal(canRetryDeliveryRecord({ status: 'FAILED', attemptCount: 5, retryTemplateData: { template: 'branded_notice' } }).eligible, false);
  assert.equal(canRetryDeliveryRecord({ status: 'FAILED', attemptCount: 1, containsSensitiveCredentials: true, retryTemplateData: { template: 'branded_notice' } }).eligible, false);
  assert.equal(canRetryDeliveryRecord({ status: 'FAILED', attemptCount: 1, retryTemplateData: { template: 'branded_notice', title: 'Hi', messageLines: ['Body'] } }).eligible, true);

  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
    },
    async () => {
      const db = createInMemoryFirestore();
      const record = {
        deliveryId: 'del_failed_1',
        recipientEmail: 'parent@jaystar-mail.org',
        subject: 'Tuition Reminder',
        category: 'billing',
        status: 'FAILED',
        attemptCount: 1,
        retryTemplateData: {
          template: 'branded_notice',
          title: 'Tuition Reminder',
          greeting: 'Dear Parent,',
          messageLines: ['Your invoice is due.'],
        },
      };
      await db.collection('emailDeliveries').doc('del_failed_1').set(record);

      const retried = await retryEmailDeliveryFromRecord({
        record,
        dbOverride: db,
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ id: 're_retried_99' }) }),
      });
      assert.equal(retried.accepted, true);
      assert.equal(retried.resendMessageId, 're_retried_99');
    }
  );
});

// =============================================================================
// 3. RESEND WEBHOOK VERIFICATION & LIFECYCLE TESTS
// =============================================================================

test('Resend Webhook: verifies Svix signatures, deduplicates events, preserves monotonic status, and suppresses bounces/complaints', async () => {
  const secretRaw = Buffer.from('super_secret_webhook_signing_key_32b').toString('base64');
  const webhookSecret = `whsec_${secretRaw}`;

  await withEnv({ RESEND_WEBHOOK_SECRET: webhookSecret }, async () => {
    const db = createInMemoryFirestore({
      emailDeliveries: {
        del_1: {
          deliveryId: 'del_1',
          recipientEmail: 'parent@jaystar-mail.org',
          resendMessageId: 're_live_100',
          status: 'ACCEPTED',
          attemptCount: 1,
        },
        del_2: {
          deliveryId: 'del_2',
          recipientEmail: 'badbox@jaystar-mail.org',
          resendMessageId: 're_live_200',
          status: 'ACCEPTED',
          attemptCount: 1,
        },
      },
    });

    const webhookHandler = createResendWebhookHandler({ db });
    const nowTs = Math.floor(Date.now() / 1000);

    const makeSignedEvent = (svixId, payloadObj, ts = nowTs, overrideSig) => {
      const rawBody = JSON.stringify(payloadObj);
      const sig = overrideSig || computeResendWebhookSignature(
        svixId,
        String(ts),
        rawBody,
        webhookSecret
      );
      return {
        httpMethod: 'POST',
        headers: {
          'svix-id': svixId,
          'svix-timestamp': String(ts),
          'svix-signature': sig,
        },
        body: rawBody,
      };
    };

    // 1. Invalid signature rejected (401)
    const badSigRes = await webhookHandler(
      makeSignedEvent('msg_bad_sig', { type: 'email.delivered', data: { email_id: 're_live_100' } }, nowTs, 'v1,invalidSignatureBase64==')
    );
    assert.equal(badSigRes.statusCode, 401);

    // 2. Expired timestamp rejected (401)
    const expiredRes = await webhookHandler(
      makeSignedEvent('msg_old', { type: 'email.delivered', data: { email_id: 're_live_100' } }, nowTs - 600)
    );
    assert.equal(expiredRes.statusCode, 401);

    // 3. Valid email.delivered updates status to DELIVERED
    const delivRes = await webhookHandler(
      makeSignedEvent('msg_deliv_1', {
        type: 'email.delivered',
        created_at: new Date().toISOString(),
        data: { email_id: 're_live_100', to: ['parent@jaystar-mail.org'] },
      })
    );
    assert.equal(delivRes.statusCode, 200);
    assert.equal(db._store.get('emailDeliveries').get('del_1').status, 'DELIVERED');

    // 4. Duplicate svix-id safely ignored
    const dupRes = await webhookHandler(
      makeSignedEvent('msg_deliv_1', {
        type: 'email.delivered',
        data: { email_id: 're_live_100', to: ['parent@jaystar-mail.org'] },
      })
    );
    assert.equal(dupRes.statusCode, 200);
    assert.equal(JSON.parse(dupRes.body).duplicate, true);

    // 5. Out-of-order email.sent after DELIVERED does NOT downgrade status
    const outOfOrderRes = await webhookHandler(
      makeSignedEvent('msg_sent_late', {
        type: 'email.sent',
        data: { email_id: 're_live_100', to: ['parent@jaystar-mail.org'] },
      })
    );
    assert.equal(outOfOrderRes.statusCode, 200);
    assert.equal(db._store.get('emailDeliveries').get('del_1').status, 'DELIVERED');
    assert.equal(resolveMonotonicDeliveryStatus('DELIVERED', 'SENT'), 'DELIVERED');

    // 6. email.bounced updates status to BOUNCED and records suppression
    const bounceRes = await webhookHandler(
      makeSignedEvent('msg_bounce_1', {
        type: 'email.bounced',
        data: {
          email_id: 're_live_200',
          to: ['badbox@jaystar-mail.org'],
          bounce: { type: 'Permanent', message: 'Mailbox does not exist' },
        },
      })
    );
    assert.equal(bounceRes.statusCode, 200);
    assert.equal(db._store.get('emailDeliveries').get('del_2').status, 'BOUNCED');
    const supKey = normalizeSuppressionKey('badbox@jaystar-mail.org');
    const supDoc = db._store.get('emailSuppressions').get(supKey);
    assert.ok(supDoc, 'Hard bounce must create an emailSuppressions record');
    assert.equal(supDoc.active, true);
  });

  // Missing webhook secret fails closed (503)
  await withEnv({ RESEND_WEBHOOK_SECRET: undefined }, async () => {
    const webhookHandler = createResendWebhookHandler({ db: createInMemoryFirestore() });
    const res = await webhookHandler({
      httpMethod: 'POST',
      headers: { 'svix-id': 'x', 'svix-timestamp': '1', 'svix-signature': 'v1,abc' },
      body: '{}',
    });
    assert.equal(res.statusCode, 503);
  });
});

// =============================================================================
// 4. PAYMENT, ADMISSIONS & SECURITY TEMPLATE / SENSITIVE DATA TESTS
// =============================================================================

test('Payments, Admissions & Security: idempotent receipts and zero sensitive credentials persisted in emailDeliveries', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_123',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarblissstudios.com>',
    },
    async () => {
      const db = createInMemoryFirestore();
      let calls = 0;
      const mockFetch = async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => ({ id: `re_tx_${calls}` }) };
      };

      // Payment confirmation receipt idempotency (simulating paystack-verify + paystack-webhook)
      const p1 = await sendPaymentConfirmationEmail({
        to: 'parent@jaystar-mail.org',
        recipientName: 'Mrs. Ade',
        planOrProgrammeName: 'Robotics Mastery',
        amountPaid: 45000,
        reference: 'REF_PAY_9001',
        idempotencyKey: 'payment_receipt_REF_PAY_9001',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      const p2 = await sendPaymentConfirmationEmail({
        to: 'parent@jaystar-mail.org',
        recipientName: 'Mrs. Ade',
        planOrProgrammeName: 'Robotics Mastery',
        amountPaid: 45000,
        reference: 'REF_PAY_9001',
        idempotencyKey: 'payment_receipt_REF_PAY_9001',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(p1.accepted, true);
      assert.equal(p2.deduplicated, true);
      assert.equal(calls, 1);

      // Failed payment notice
      const failRes = await sendPaymentFailedEmail({
        to: 'parent@jaystar-mail.org',
        recipientName: 'Mrs. Ade',
        planOrProgrammeName: 'Robotics Mastery',
        amountAttempted: 45000,
        reference: 'REF_FAIL_9002',
        failureReason: 'Insufficient Funds',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(failRes.accepted, true);

      // Programme admission email
      const admRes = await sendProgrammeAdmissionEmail({
        to: 'learner@jaystar-mail.org',
        studentName: 'Chidi Okeke',
        studentUid: 'stu_1',
        programTitle: 'Full-Stack Web Engineering',
        enrollmentId: 'enr_55',
        approvedFee: 60000,
        remainingBalance: 60000,
        billingCycle: 'Per Term',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(admRes.accepted, true);

      // School onboarding email with password setup link MUST NOT store the link in emailDeliveries
      const secretSetupLink = 'https://jaystarblissstudios.com/__/auth/action?oobCode=SECRET_ONE_TIME_TOKEN_XYZ';
      const schoolRes = await sendSchoolOnboardingEmail({
        to: 'principal@school.edu.ng',
        contactName: 'Principal Bello',
        schoolName: 'Apex Academy',
        schoolCode: 'APEX-123',
        schoolId: 'sch_1',
        passwordSetupLink: secretSetupLink,
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(schoolRes.accepted, true);
      const schoolDelivery = db._store.get('emailDeliveries').get(schoolRes.deliveryId);
      assert.equal(schoolDelivery.containsSensitiveCredentials, true);
      assert.equal(JSON.stringify(schoolDelivery).includes('SECRET_ONE_TIME_TOKEN_XYZ'), false, 'Password setup link must NEVER be persisted in emailDeliveries');

      // Password reset email MUST NOT store the reset link in emailDeliveries
      const resetRes = await sendPasswordResetEmailResend({
        to: 'user@jaystar-mail.org',
        resetLink: 'https://jaystarblissstudios.com/__/auth/action?oobCode=RESET_SECRET_999',
        recipientName: 'Test User',
        recipientUid: 'u_1',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(resetRes.accepted, true);
      const resetDelivery = db._store.get('emailDeliveries').get(resetRes.deliveryId);
      assert.equal(resetDelivery.containsSensitiveCredentials, true);
      assert.equal(JSON.stringify(resetDelivery).includes('RESET_SECRET_999'), false, 'Reset link must NEVER be persisted in emailDeliveries');
    }
  );
});

test('verifyResendWebhookSignature validates direct pure unit helper cleanly', () => {
  const secret = `whsec_${Buffer.from('unit_test_secret_key').toString('base64')}`;
  const rawBody = '{"type":"email.sent","data":{"email_id":"re_1"}}';
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = computeResendWebhookSignature('svix_1', ts, rawBody, secret);

  const ok = verifyResendWebhookSignature({
    rawBody,
    headers: { 'svix-id': 'svix_1', 'svix-timestamp': ts, 'svix-signature': sig },
    secret,
  });
  assert.equal(ok.valid, true);
});

// =============================================================================
// 5. JAYSTARBLISS EMAIL DESIGN SYSTEM, 21 TEMPLATES, DEFAULTS & ATTACHMENTS
// =============================================================================

test('Email Design System: exports all 22 system templates with hosted logo, XSS escaping, and HTTPS image validation', () => {
  assert.equal(SYSTEM_EMAIL_TEMPLATES.length, 22);
  assert.equal(AUTOMATED_EMAIL_EVENT_SLOTS.length, 22);

  const ids = new Set(SYSTEM_EMAIL_TEMPLATES.map((t) => t.id));
  assert.equal(ids.size, 22);
  assert.ok(ids.has('welcome_signup'));
  assert.ok(ids.has('performance_report'));
  assert.ok(ids.has('account_security'));

  const rendered = renderJaystarblissEmailHtml({
    layoutVariant: 'editorial_hero',
    eyebrow: 'WELCOME',
    title: 'Welcome <script>alert(1)</script> to Studio',
    greeting: 'Hello Ada,',
    messageLines: ['Great to have you <img src=x onerror=alert(1)> onboard.'],
    heroImageUrl: 'https://images.pexels.com/photos/3861969/pexels-photo-3861969.jpeg?auto=compress&cs=tinysrgb&w=1200',
    cta: { text: 'Open Portal', url: '/portal' },
  });
  assert.ok(rendered.includes('https://jaystarblissstudios.com/logo.png'));
  assert.equal(rendered.includes('<script>'), false);
  assert.equal(rendered.includes('<img src=x'), false);
  assert.ok(rendered.includes('&lt;script&gt;'));
  assert.ok(rendered.includes('&lt;img src=x'));

  assert.equal(sanitizeEmailImageUrl('http://insecure.example/img.png'), null);
  assert.equal(sanitizeEmailImageUrl('javascript:alert(1)'), null);
  assert.ok(sanitizeEmailImageUrl('https://res.cloudinary.com/jaystarbliss/image/upload/v1/test.jpg'));
});

test('Automated Default Template Validation: enforces published status, category matching, and locks account_security', () => {
  const customOnboardingPublished = {
    ...SYSTEM_EMAIL_TEMPLATES.find((t) => t.id === 'welcome_signup'),
    id: 'custom_welcome_v2',
    name: 'Custom Welcome V2',
    isSystem: false,
    status: 'PUBLISHED',
  };
  assert.equal(validateDefaultTemplateAssignment('welcome_signup', customOnboardingPublished).valid, true);

  const customDraft = { ...customOnboardingPublished, status: 'DRAFT' };
  assert.equal(validateDefaultTemplateAssignment('welcome_signup', customDraft).valid, false);

  const billingTemplate = SYSTEM_EMAIL_TEMPLATES.find((t) => t.id === 'payment_receipt');
  assert.equal(validateDefaultTemplateAssignment('welcome_signup', billingTemplate).valid, false);

  // Security template is locked and cannot be overridden
  assert.equal(validateDefaultTemplateAssignment('account_security', customOnboardingPublished).valid, false);

  const effective = resolveEffectiveTemplateForEvent(
    'welcome_signup',
    { welcome_signup: 'custom_welcome_v2' },
    { custom_welcome_v2: customOnboardingPublished }
  );
  assert.equal(effective.id, 'custom_welcome_v2');

  const effectiveSecurity = resolveEffectiveTemplateForEvent(
    'account_security',
    { account_security: 'custom_welcome_v2' },
    { custom_welcome_v2: customOnboardingPublished }
  );
  assert.equal(effectiveSecurity.id, 'account_security');
});

test('Email Attachments Validation: allows PDF/CSV/PNG/JPG <= 5MB and rejects unsafe types or oversized files', () => {
  const smallPdf = Buffer.from('%PDF-1.4 sample report').toString('base64');
  const ok = validateEmailAttachments([
    { filename: 'JDI_TRM_001.pdf', content: smallPdf, contentType: 'application/pdf' },
  ]);
  assert.equal(ok.valid, true);
  assert.equal(ok.sanitized.length, 1);

  const badMime = validateEmailAttachments([
    { filename: 'malware.exe', content: smallPdf, contentType: 'application/x-msdownload' },
  ]);
  assert.equal(badMime.valid, false);

  const oversized = Buffer.alloc(5 * 1024 * 1024 + 64, 65).toString('base64');
  const tooBig = validateEmailAttachments([
    { filename: 'huge.pdf', content: oversized, contentType: 'application/pdf' },
  ]);
  assert.equal(tooBig.valid, false);
});

test('sendWelcomeSignupEmail & sendAcademicReportEmail: send via Resend, honor idempotency, and never persist raw PDF bytes in Firestore', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_key_123',
      EMAIL_FROM: 'Jaystarbliss Studios <noreply@jaystarblissstudios.com>',
      PUBLIC_APP_URL: 'https://jaystarblissstudios.com',
    },
    async () => {
      const db = createInMemoryFirestore();
      const capturedPayloads = [];
      const mockFetch = async (_url, init) => {
        capturedPayloads.push(JSON.parse(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: `re_msg_${capturedPayloads.length}` }),
        };
      };

      const welcome1 = await sendWelcomeSignupEmail({
        to: 'newparent@jaystar-mail.org',
        uid: 'uid_welcome_1',
        recipientName: 'Chinedu Okafor',
        role: 'parent',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(welcome1.accepted, true);
      assert.equal(capturedPayloads.length, 1);

      // Idempotent retry on same uid should NOT send duplicate welcome email
      const welcome2 = await sendWelcomeSignupEmail({
        to: 'newparent@jaystar-mail.org',
        uid: 'uid_welcome_1',
        recipientName: 'Chinedu Okafor',
        role: 'parent',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(welcome2.accepted, true);
      assert.equal(capturedPayloads.length, 1);

      // Academic performance report email with PDF attachment
      const pdfContentBase64 = Buffer.from('%PDF-1.4-CONFIDENTIAL-BYTES-XYZ').toString('base64');
      const reportRes = await sendAcademicReportEmail({
        to: 'newparent@jaystar-mail.org',
        recipientUid: 'uid_welcome_1',
        recipientName: 'Chinedu Okafor',
        recipientRole: 'parent',
        reportType: 'performance_report',
        reportId: 'rep_101',
        reportRef: 'JDI-TRM-2026-001',
        studentName: 'Tobi Okafor',
        periodLabel: 'Term 1 2026',
        overallPercentage: 91.5,
        overallGrade: 'A+',
        classification: 'Distinction',
        portalPath: '/portal/parent',
        attachment: {
          filename: 'JDI-TRM-2026-001.pdf',
          content: pdfContentBase64,
          contentType: 'application/pdf',
        },
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(reportRes.accepted, true);
      assert.equal(capturedPayloads.length, 2);
      assert.equal(capturedPayloads[1].attachments.length, 1);
      assert.equal(capturedPayloads[1].attachments[0].filename, 'JDI-TRM-2026-001.pdf');

      const storedDelivery = db._store.get('emailDeliveries').get(reportRes.deliveryId);
      assert.equal(storedDelivery.attachmentCount, 1);
      assert.deepEqual(storedDelivery.attachmentNames, ['JDI-TRM-2026-001.pdf']);
      assert.equal(
        JSON.stringify(storedDelivery).includes(pdfContentBase64),
        false,
        'Raw PDF attachment bytes must NEVER be persisted in emailDeliveries'
      );
    }
  );
});

test('Admin Dispatch API: supports list_templates, save_template, set_template_default, and get_email_analytics', async () => {
  const db = createInMemoryFirestore({
    users: {
      admin_1: { role: 'super_admin', email: 'admin@jaystarbliss.com', fullName: 'Studio Admin' },
    },
    admins: {
      admin_1: { active: true },
    },
    emailDeliveries: {
      d1: {
        deliveryId: 'd1',
        recipientEmail: 'p1@jaystar-mail.org',
        category: 'admission',
        templateKey: 'welcome_signup',
        templateName: 'Welcome Sign-Up Email',
        status: 'DELIVERED',
        attemptCount: 1,
        openCount: 1,
        createdAt: new Date().toISOString(),
      },
      d2: {
        deliveryId: 'd2',
        recipientEmail: 'p2@jaystar-mail.org',
        category: 'billing',
        templateKey: 'payment_receipt',
        status: 'FAILED',
        attemptCount: 2,
        lastError: 'Temporary provider timeout',
        createdAt: new Date().toISOString(),
      },
    },
  });

  const handler = createAdminNotificationsDispatchHandler({
    db,
    verifyIdToken: async () => ({
      uid: 'admin_1',
      email: 'admin@jaystarbliss.com',
      email_verified: true,
    }),
  });

  const call = async (bodyObj) => {
    const res = await handler({
      httpMethod: 'POST',
      headers: { authorization: 'Bearer test_token' },
      body: JSON.stringify(bodyObj),
    });
    return { statusCode: res.statusCode, data: JSON.parse(res.body) };
  };

  // 1. list_templates returns all 22 system templates + defaults
  const listed = await call({ action: 'list_templates' });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.data.templates.length, 22);
  assert.equal(listed.data.defaults.welcome_signup, 'welcome_signup');

  // 2. save_template creates a new custom onboarding template
  const saved = await call({
    action: 'save_template',
    template: {
      name: 'Festive Welcome Sign-Up',
      categoryGroup: 'onboarding',
      layoutVariant: 'editorial_hero',
      status: 'PUBLISHED',
      subject: 'Welcome to Jaystarbliss Studios!',
      heading: 'Welcome to the Studio',
      bodyParagraphs: ['Thank you for joining Jaystarbliss Studios.'],
    },
  });
  assert.equal(saved.statusCode, 200);
  const customId = saved.data.template.id;
  assert.ok(customId.startsWith('custom_'));

  // 3. set_template_default assigns custom onboarding template to welcome_signup
  const defRes = await call({
    action: 'set_template_default',
    eventKey: 'welcome_signup',
    templateId: customId,
  });
  assert.equal(defRes.statusCode, 200);
  assert.equal(defRes.data.defaults.welcome_signup, customId);

  // 4. Attempting to override account_security is rejected (400)
  const lockedRes = await call({
    action: 'set_template_default',
    eventKey: 'account_security',
    templateId: customId,
  });
  assert.equal(lockedRes.statusCode, 400);

  // 5. get_email_analytics aggregates real delivery records accurately
  const analyticsRes = await call({ action: 'get_email_analytics', range: '30d' });
  assert.equal(analyticsRes.statusCode, 200);
  assert.equal(analyticsRes.data.totals.total, 2);
  assert.equal(analyticsRes.data.totals.delivered, 1);
  assert.equal(analyticsRes.data.totals.failed, 1);
  assert.equal(analyticsRes.data.totals.openedCount, 1);
  assert.equal(analyticsRes.data.totals.retriedCount, 1);
});

test('Email Templates: all 22 system templates include HTTPS imagery, centered borderless logo stack, and Digital Literacy positioning', () => {
  assert.equal(SYSTEM_EMAIL_TEMPLATES.length, 22);

  for (const tpl of SYSTEM_EMAIL_TEMPLATES) {
    assert.ok(
      tpl.heroImageUrl && tpl.heroImageUrl.startsWith('https://'),
      `Template ${tpl.id} must define a public HTTPS heroImageUrl`
    );
    assert.ok(
      tpl.heroImageAlt && tpl.heroImageAlt.trim().length > 0,
      `Template ${tpl.id} must define heroImageAlt`
    );

    const html = renderJaystarblissEmailHtml({
      layoutVariant: tpl.layoutVariant,
      eyebrow: tpl.eyebrow,
      title: tpl.heading,
      greeting: tpl.greeting,
      messageLines: tpl.bodyParagraphs,
      heroImageUrl: tpl.heroImageUrl,
      heroImageAlt: tpl.heroImageAlt,
      highlightBox: tpl.highlightBox,
      cta: tpl.ctaText && tpl.ctaUrl ? { text: tpl.ctaText, url: tpl.ctaUrl } : undefined,
      footerNote: tpl.footerNote,
    });

    // Logo must be centered block-level with NO white border box
    assert.ok(
      html.includes('display:block;margin:0 auto 10px auto;'),
      `Template ${tpl.id} (${tpl.layoutVariant}) must center-stack the logo as first block element`
    );
    assert.ok(
      !html.includes('background-color:#FFFFFF;padding:2px;'),
      `Template ${tpl.id} (${tpl.layoutVariant}) must not wrap the logo in a white border box`
    );

    // Hero image must be rendered in ALL layout variants
    assert.ok(
      html.includes(tpl.heroImageUrl.replace(/&/g, '&amp;')),
      `Template ${tpl.id} (${tpl.layoutVariant}) must render its heroImageUrl in HTML`
    );

    // Outdated positioning must never appear
    assert.ok(
      !/Digital Innovation &amp; STEM Education/i.test(html),
      `Template ${tpl.id} must not include outdated Digital Innovation & STEM Education copy`
    );
    assert.ok(
      html.includes('Digital Literacy for All Ages'),
      `Template ${tpl.id} footer must reflect Digital Literacy for All Ages`
    );
    assert.ok(
      !html.includes('Global Learning (HQ: Lagos, Nigeria)'),
      `Template ${tpl.id} footer must not contain Global Learning (HQ: Lagos, Nigeria)`
    );
  }
});

test('Email Templates: removes Notice Details box from all 5 layout variants and renders priority unboxed in HTML & plain text', () => {
  const layouts = [
    'transactional_minimal',
    'billing_summary',
    'academic_report',
    'newsletter_feature',
    'editorial_hero',
  ];
  const priorities = [
    { value: 'urgent', label: 'Priority: Urgent' },
    { value: 'high', label: 'Priority: High' },
    { value: 'normal', label: 'Priority: Normal' },
  ];

  for (const layoutVariant of layouts) {
    for (const { value: priority, label } of priorities) {
      const input = {
        layoutVariant,
        eyebrow: 'Official Academy Communication',
        title: 'Mid-Term Schedule Update',
        greeting: 'Hello Parent,',
        messageLines: ['Classes resume next Monday at 9:00 AM.'],
        priority,
        // Even if legacy callers pass a Notice Details highlight box, it must be suppressed
        highlightBox: {
          title: 'Notice Details',
          items: [
            { label: 'Priority', value: priority.toUpperCase() },
            { label: 'Category', value: 'Academic' },
          ],
        },
        footerNote: 'Thank you for partnering with Jaystarbliss Studios.',
      };

      const html = renderJaystarblissEmailHtml(input);
      const text = renderJaystarblissEmailText(input);

      assert.ok(
        !/Notice Details/i.test(html),
        `${layoutVariant} (${priority}) HTML must not render a Notice Details box`
      );
      assert.ok(
        !/Notice Details/i.test(text),
        `${layoutVariant} (${priority}) plain text must not include Notice Details`
      );
      assert.ok(
        html.includes(label),
        `${layoutVariant} (${priority}) HTML must display unboxed "${label}"`
      );
      assert.ok(
        text.includes(label),
        `${layoutVariant} (${priority}) plain text must display "${label}"`
      );

      // Ensure the priority line is rendered as plain typographic text, NOT inside a bordered/background box
      const priorityMatch = html.match(/<div[^>]*>[^<]*Priority:\s*(Urgent|High|Normal)[^<]*<\/div>/i);
      assert.ok(
        priorityMatch,
        `${layoutVariant} (${priority}) priority must be rendered in a clean standalone unboxed <div> line`
      );
      const tag = priorityMatch[0];
      assert.ok(
        !/border\s*:|background(?:-color)?\s*:/i.test(tag),
        `${layoutVariant} (${priority}) priority element must NOT have box border or background styling: ${tag}`
      );
    }
  }
});

test('Admin Notifications Dispatch: sends priority unboxed and never injects Notice Details box into outgoing email HTML', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_valid_key',
      EMAIL_FROM: 'Jaystarbliss Studios <notifications@jaystarblissstudios.com>',
      EMAIL_REPLY_TO: 'support@jaystarblissstudios.com',
    },
    async () => {
      const sentPayloads = [];
      const db = createInMemoryFirestore({
        users: {
          admin_notice_test: {
            role: 'admin',
            email: 'admin@jaystarblissstudios.com',
            name: 'Academy Admin',
            accountStatus: 'ACTIVE',
          },
          parent_notice_1: {
            role: 'parent',
            email: 'parent.notice@jaystar-mail.org',
            name: 'Amara Okonkwo',
            accountStatus: 'ACTIVE',
          },
        },
        notifications: {},
        emailDeliveries: {},
        emailSuppressions: {},
      });

      const handler = createAdminNotificationsDispatchHandler({
        db,
        verifyIdToken: async () => ({
          uid: 'admin_notice_test',
          email: 'admin@jaystarblissstudios.com',
          email_verified: true,
        }),
        fetchImpl: async (_url, init) => {
          sentPayloads.push(JSON.parse(init.body));
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: `re_notice_${sentPayloads.length}` }),
          };
        },
      });

      const res = await handler({
        httpMethod: 'POST',
        headers: { authorization: 'Bearer test-token' },
        body: JSON.stringify({
          action: 'dispatch_notification',
          recipientType: 'all_parents',
          deliveryChannel: 'portal_and_email',
          category: 'broadcast',
          priority: 'urgent',
          title: 'Important Studio Timing Update',
          message: 'Saturday coding sessions will start 30 minutes earlier this week.',
        }),
      });

      assert.equal(res.statusCode, 200);
      assert.equal(sentPayloads.length, 1);
      assert.ok(!/Notice Details/i.test(sentPayloads[0].html), 'Dispatched HTML must not include Notice Details');
      assert.ok(!/Notice Details/i.test(sentPayloads[0].text), 'Dispatched text must not include Notice Details');
      assert.ok(sentPayloads[0].html.includes('Priority: Urgent'), 'Dispatched HTML must show Priority: Urgent');
      assert.ok(sentPayloads[0].text.includes('Priority: Urgent'), 'Dispatched text must show Priority: Urgent');
    }
  );
});




