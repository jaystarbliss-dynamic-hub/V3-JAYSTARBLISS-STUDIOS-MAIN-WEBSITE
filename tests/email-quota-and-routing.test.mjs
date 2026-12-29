import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isSyntheticOrPlaceholderEmail,
  validateDeliverableRecipientEmail,
  resolveDeliverableEmail,
  normalizeBillingResponsibility,
  resolveBillingEmailRecipient,
  resolveAcademicReportRecipients,
} from '../api/_lib/email-recipient-resolver.ts';
import {
  DEFAULT_EMAIL_QUOTA_CONFIG,
  createEmptyMonthlyUsage,
  evaluateQuotaForSend,
  isProviderQuotaExhaustedError,
  normalizeEmailQuotaConfig,
  saveEmailQuotaConfig,
  loadEmailQuotaConfig,
} from '../api/_lib/email-quota.ts';
import {
  buildBrandedPasswordResetUrl,
  sendResendEmail,
  sendPaymentConfirmationEmail,
  sendPaymentFailedEmail,
  sendAcademicReportEmail,
  sendPasswordResetEmailResend,
} from '../api/_lib/email.ts';
import {
  canRetryDeliveryRecord,
  evaluateNotificationDeliveryPolicy,
  getPriorityForEmailCategory,
} from '../api/_lib/notification-policy.ts';
import { requestBrandedPasswordReset } from '../api/_lib/password-reset-service.ts';
import { createAdminNotificationsDispatchHandler } from '../netlify/functions/admin-notifications-dispatch.ts';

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
        return { docs, empty: docs.length === 0, size: docs.length };
      },
    };
  }

  return {
    _store: store,
    collection(colName) {
      return {
        doc(id) {
          return makeDocRef(colName, id || `auto_${autoIdCounter++}`);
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
// 1. SYNTHETIC AUTH IDENTITY ISOLATION & DELIVERABLE EMAIL PRECEDENCE
// =============================================================================

test('Recipient Resolver: blocks synthetic student login emails and placeholders cleanly', () => {
  const blockedSamples = [
    'student_ada123@jaystarbliss.firebaseapp.com',
    'jdi_991@jaystarbliss.local',
    'learner01@jaystarbliss.internal',
    'user@example.com',
    'student_abc@students.jaystarbliss.com',
  ];
  for (const addr of blockedSamples) {
    assert.equal(isSyntheticOrPlaceholderEmail(addr), true, `Expected synthetic: ${addr}`);
    const check = validateDeliverableRecipientEmail(addr);
    assert.equal(check.valid, false, `Expected invalid deliverable: ${addr}`);
    assert.equal(check.isSyntheticAuthIdentity, true);
  }

  const real = validateDeliverableRecipientEmail('  Ada.Parent@Gmail.COM ');
  assert.equal(real.valid, true);
  assert.equal(real.normalized, 'ada.parent@gmail.com');
});

test('Recipient Resolver: prefers verifiedProfileEmail -> contactEmail -> googleEmail -> real email and ignores authEmail', () => {
  const res1 = resolveDeliverableEmail({
    authEmail: 'student_01@jaystarbliss.firebaseapp.com',
    email: 'student_01@jaystarbliss.firebaseapp.com',
    verifiedProfileEmail: 'Real.Student@gmail.com',
    contactEmail: 'backup@gmail.com',
  });
  assert.equal(res1.deliverable, true);
  assert.equal(res1.email, 'real.student@gmail.com');
  assert.equal(res1.source, 'verified_profile_email');

  const resSyntheticOnly = resolveDeliverableEmail({
    authEmail: 'student_02@jaystarbliss.firebaseapp.com',
    email: 'student_02@jaystarbliss.firebaseapp.com',
  });
  assert.equal(resSyntheticOnly.deliverable, false);
  assert.equal(resSyntheticOnly.email, null);
  assert.equal(resSyntheticOnly.skippedSyntheticEmail, 'student_02@jaystarbliss.firebaseapp.com');
});

// =============================================================================
// 2. BILLING RESPONSIBILITY ROUTING (SCHOOL vs PARENT vs SELF vs AMBIGUOUS)
// =============================================================================

test('Billing Router: routes strictly to the financially responsible party and suppresses ambiguous accounts', () => {
  // School-funded learner -> School Admin ONLY (never parent or student)
  const schoolFunded = resolveBillingEmailRecipient({
    billingResponsibility: 'SCHOOL_FUNDED',
    schoolContact: { uid: 'sch_admin_1', name: 'Grace Academy', contactEmail: 'bursar@graceacademy.edu.ng' },
    parentContact: { uid: 'par_1', name: 'Mrs Okoro', email: 'mrs.okoro@gmail.com' },
    studentContact: { uid: 'stu_1', name: 'Chidi', email: 'chidi@gmail.com' },
  });
  assert.equal(schoolFunded.responsibility, 'SCHOOL_FUNDED');
  assert.equal(schoolFunded.payerRole, 'school');
  assert.equal(schoolFunded.recipientEmail, 'bursar@graceacademy.edu.ng');
  assert.equal(schoolFunded.deliverable, true);

  // Parent-funded learner EVEN WHEN affiliated with a partner school -> Parent ONLY (never school admin)
  const parentFundedSchoolStudent = resolveBillingEmailRecipient({
    billingResponsibility: 'PARENT_FUNDED',
    schoolContact: { uid: 'sch_admin_1', name: 'Grace Academy', contactEmail: 'bursar@graceacademy.edu.ng' },
    parentContact: { uid: 'par_1', name: 'Mrs Okoro', email: 'mrs.okoro@gmail.com' },
    studentContact: { uid: 'stu_1', name: 'Chidi', email: 'student_chidi@jaystarbliss.firebaseapp.com' },
  });
  assert.equal(parentFundedSchoolStudent.responsibility, 'PARENT_FUNDED');
  assert.equal(parentFundedSchoolStudent.payerRole, 'parent');
  assert.equal(parentFundedSchoolStudent.recipientEmail, 'mrs.okoro@gmail.com');
  assert.equal(parentFundedSchoolStudent.deliverable, true);

  // Self-funded student with synthetic email -> safely skipped, never emailed
  const selfFundedSynthetic = resolveBillingEmailRecipient({
    billingResponsibility: 'STUDENT_SELF_FUNDED',
    accountType: 'INDIVIDUAL_STUDENT',
    studentContact: { uid: 'stu_2', name: 'Tunde', email: 'student_tunde@jaystarbliss.firebaseapp.com' },
  });
  assert.equal(selfFundedSynthetic.responsibility, 'STUDENT_SELF_FUNDED');
  assert.equal(selfFundedSynthetic.deliverable, false);
  assert.equal(selfFundedSynthetic.recipientEmail, null);

  // Ambiguous billing record (no explicit responsibility) -> suppressed + admin review
  const ambiguous = resolveBillingEmailRecipient({
    billingResponsibility: 'AMBIGUOUS',
    schoolContact: { uid: 'sch_admin_1', name: 'Grace Academy', email: 'bursar@graceacademy.edu.ng' },
    parentContact: { uid: 'par_1', name: 'Mrs Okoro', email: 'mrs.okoro@gmail.com' },
  });
  assert.equal(ambiguous.responsibility, 'AMBIGUOUS');
  assert.equal(ambiguous.deliverable, false);
  assert.equal(ambiguous.requiresAdminReview, true);
  assert.equal(normalizeBillingResponsibility({ billingSource: 'SCHOOL_BILLED' }), 'SCHOOL_FUNDED');
});

// =============================================================================
// 3. BRANDED PASSWORD RESET SERVICE, URL REWRITING & RATE LIMITING
// =============================================================================

test('Password Reset: builds branded /reset-password URL preserving oobCode without leaking to firebaseapp.com', () => {
  const firebaseLink =
    'https://jaystarbliss-studios.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=SECRET_CODE_123&apiKey=AIzaFake&lang=en';
  const branded = buildBrandedPasswordResetUrl(firebaseLink, 'https://jaystarbliss-studios.name.ng');
  assert.ok(branded.startsWith('https://jaystarbliss-studios.name.ng/reset-password?'));
  const parsed = new URL(branded);
  assert.equal(parsed.searchParams.get('mode'), 'resetPassword');
  assert.equal(parsed.searchParams.get('oobCode'), 'SECRET_CODE_123');
  assert.equal(parsed.searchParams.get('apiKey'), null);
});

test('Password Reset Service: Resend-first succeeds with fallback:false, non-existent account does not enumerate, synthetic blocked, rate-limit trips at 4th request, genuine Resend failure returns fallback:true', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_reset_key',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarbliss-studios.name.ng>',
      PUBLIC_APP_URL: 'https://jaystarbliss-studios.name.ng',
    },
    async () => {
      const db = createInMemoryFirestore();
      let sentHtml = '';
      let resendCalls = 0;

      const mockAuth = {
        async getUserByEmail(email) {
          if (email === 'missing@gmail.com') {
            const e = new Error('auth/user-not-found');
            e.code = 'auth/user-not-found';
            throw e;
          }
          return { uid: 'u_parent_1', displayName: 'Mrs Ade', email };
        },
        async generatePasswordResetLink() {
          return 'https://jaystarbliss.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=OOB_XYZ_999';
        },
      };

      const okFetch = async (_url, init) => {
        resendCalls += 1;
        const payload = JSON.parse(init.body);
        sentHtml = payload.html;
        return { ok: true, status: 200, json: async () => ({ id: `re_reset_${resendCalls}` }) };
      };

      // 1) Synthetic email blocked cleanly
      const synRes = await requestBrandedPasswordReset({
        email: 'student_01@jaystarbliss.firebaseapp.com',
        adminAuthOverride: mockAuth,
        dbOverride: db,
        fetchImpl: okFetch,
      });
      assert.equal(synRes.httpStatus, 200);
      assert.equal(synRes.accepted, false);
      assert.equal(synRes.fallback, false);
      assert.equal(resendCalls, 0);

      // 2) Missing account returns non-enumerating 200 with fallback:false (no Firebase fallback!)
      const missingRes = await requestBrandedPasswordReset({
        email: 'missing@gmail.com',
        adminAuthOverride: mockAuth,
        dbOverride: db,
        fetchImpl: okFetch,
      });
      assert.equal(missingRes.httpStatus, 200);
      assert.equal(missingRes.fallback, false);
      assert.equal(resendCalls, 0);

      // 3) Valid user sends branded /reset-password email via Resend with fallback:false
      const okRes = await requestBrandedPasswordReset({
        email: 'parent.ade@gmail.com',
        requesterIp: '198.51.100.10',
        adminAuthOverride: mockAuth,
        dbOverride: db,
        fetchImpl: okFetch,
      });
      assert.equal(okRes.httpStatus, 200);
      assert.equal(okRes.ok, true);
      assert.equal(okRes.fallback, false);
      assert.equal(resendCalls, 1);
      assert.ok(sentHtml.includes('https://jaystarbliss-studios.name.ng/reset-password?mode=resetPassword&amp;oobCode=OOB_XYZ_999'));

      // Verify oobCode was NEVER stored in emailDeliveries
      const deliveryDocs = Array.from(db._store.get('emailDeliveries')?.values() || []);
      assert.equal(deliveryDocs.length, 1);
      assert.equal(JSON.stringify(deliveryDocs[0]).includes('OOB_XYZ_999'), false);

      // 4) Rate limit allows up to 3 requests per 15 min per email, blocks 4th with 429 & fallback:false
      await requestBrandedPasswordReset({ email: 'parent.ade@gmail.com', requesterIp: '198.51.100.10', adminAuthOverride: mockAuth, dbOverride: db, fetchImpl: okFetch });
      await requestBrandedPasswordReset({ email: 'parent.ade@gmail.com', requesterIp: '198.51.100.10', adminAuthOverride: mockAuth, dbOverride: db, fetchImpl: okFetch });
      const rateLimitedRes = await requestBrandedPasswordReset({
        email: 'parent.ade@gmail.com',
        requesterIp: '198.51.100.10',
        adminAuthOverride: mockAuth,
        dbOverride: db,
        fetchImpl: okFetch,
      });
      assert.equal(rateLimitedRes.httpStatus, 429);
      assert.equal(rateLimitedRes.rateLimited, true);
      assert.equal(rateLimitedRes.fallback, false);

      // 5) Genuine Resend provider failure returns fallback:true so client may invoke Firebase recovery
      const failFetch = async () => ({
        ok: false,
        status: 503,
        json: async () => ({ message: 'Resend temporary outage' }),
      });
      const fallbackRes = await requestBrandedPasswordReset({
        email: 'another.user@gmail.com',
        requesterIp: '198.51.100.20',
        adminAuthOverride: mockAuth,
        dbOverride: db,
        fetchImpl: failFetch,
      });
      assert.equal(fallbackRes.httpStatus, 503);
      assert.equal(fallbackRes.fallback, true);
    }
  );
});

// =============================================================================
// 4. PAYMENT EMAIL PARAMETER INTEGRITY
// =============================================================================

test('Payment Emails: confirmation and failed payment helpers render verified learner/plan/amount/reason cleanly', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_pay_key',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarbliss-studios.name.ng>',
    },
    async () => {
      const db = createInMemoryFirestore();
      const captured = [];
      const mockFetch = async (_url, init) => {
        captured.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ id: `re_pay_${captured.length}` }) };
      };

      const conf = await sendPaymentConfirmationEmail({
        to: 'parent@gmail.com',
        recipientName: 'Mrs Bello',
        studentOrAccountName: 'Zainab Bello',
        programOrPlanName: 'Fullstack Web Engineering — Term 2',
        amountPaid: 45000,
        currency: 'NGN',
        reference: 'PAY_REF_9001',
        paidAtIso: '2026-12-20T10:30:00.000Z',
        billingPath: '/portal/parent/billing',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(conf.accepted, true);
      assert.equal(conf.category, 'payment_confirmation');
      assert.ok(captured[0].html.includes('Zainab Bello'));
      assert.ok(captured[0].html.includes('Fullstack Web Engineering'));
      assert.ok(captured[0].html.includes('45,000'));
      assert.ok(captured[0].html.includes('PAY_REF_9001'));

      const failed = await sendPaymentFailedEmail({
        to: 'parent@gmail.com',
        recipientName: 'Mrs Bello',
        programOrPlanName: 'Fullstack Web Engineering — Term 2',
        amountAttempted: 45000,
        currency: 'NGN',
        reference: 'PAY_REF_9002',
        reason: 'Insufficient funds on card',
        billingPath: '/portal/parent/billing',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(failed.accepted, true);
      assert.equal(failed.category, 'payment_failed');
      assert.ok(captured[1].html.includes('Insufficient funds on card'));
      assert.ok(captured[1].html.includes('PAY_REF_9002'));
    }
  );
});

// =============================================================================
// 5. AUTOMATIC ACADEMIC REPORT RECIPIENT ROUTING, LINK-FIRST & VERSIONED IDEMPOTENCY
// =============================================================================

test('Academic Reports: parent receives even when school-funded, synthetic student skipped, link-first default, versioned idempotency', async () => {
  // 1) Parent receives report even for school-funded child; school admin copied when requested
  const r1 = resolveAcademicReportRecipients({
    isInstitutionalSchoolReport: false,
    includeSchoolAdmin: true,
    parents: [{ uid: 'p1', name: 'Mr Okafor', email: 'okafor.dad@gmail.com' }],
    student: { uid: 's1', name: 'Emeka', email: 'student_emeka@jaystarbliss.firebaseapp.com' },
    schoolAdmin: { uid: 'sch1', name: 'Royal College', contactEmail: 'admin@royalcollege.edu.ng' },
  });
  assert.deepEqual(
    r1.recipients.map((x) => `${x.role}:${x.email}`),
    ['parent:okafor.dad@gmail.com', 'school:admin@royalcollege.edu.ng']
  );

  // 2) Independent learner with NO linked parent and synthetic email -> safely skipped
  const r2 = resolveAcademicReportRecipients({
    isInstitutionalSchoolReport: false,
    parents: [],
    student: { uid: 's2', name: 'Kemi', email: 'student_kemi@jaystarbliss.firebaseapp.com' },
  });
  assert.equal(r2.recipients.length, 0);
  assert.ok(r2.skippedReasons.length > 0);

  // 3) Independent learner with verified real email -> receives report
  const r3 = resolveAcademicReportRecipients({
    isInstitutionalSchoolReport: false,
    parents: [],
    student: {
      uid: 's3',
      name: 'Bola',
      email: 'student_bola@jaystarbliss.firebaseapp.com',
      verifiedProfileEmail: 'bola.dev@gmail.com',
    },
  });
  assert.deepEqual(
    r3.recipients.map((x) => `${x.role}:${x.email}`),
    ['student:bola.dev@gmail.com']
  );

  // 4) Policy: academic_report is mandatory P1 even when user opted out of optional emails
  const pol = evaluateNotificationDeliveryPolicy({
    category: 'academic_report',
    userPreferences: { emailNotifications: false, emailOptOut: true },
  });
  assert.equal(pol.rule.mandatory, true);
  assert.equal(pol.priority, 1);
  assert.equal(pol.sendEmail, true);

  // 5) Versioned idempotency + link-first (no inline attachment by default)
  await withEnv(
    {
      RESEND_API_KEY: 're_test_rep_key',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarbliss-studios.name.ng>',
    },
    async () => {
      const db = createInMemoryFirestore();
      const captured = [];
      const mockFetch = async (_url, init) => {
        captured.push({ headers: init.headers, body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ id: `re_rep_${captured.length}` }) };
      };

      const v1 = await sendAcademicReportEmail({
        to: 'okafor.dad@gmail.com',
        recipientName: 'Mr Okafor',
        recipientRole: 'parent',
        reportType: 'performance_report',
        reportId: 'rep_term1_001',
        reportRef: 'JDI-2026-001',
        reportVersion: 1,
        studentName: 'Emeka Okafor',
        periodLabel: 'Term 1 2026',
        overallPercentage: 91.5,
        overallGrade: 'A',
        portalPath: '/portal/parent',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(v1.accepted, true);
      assert.equal(v1.category, 'academic_report');
      assert.equal(captured[0].body.attachments, undefined);
      assert.ok(captured[0].headers['Idempotency-Key'].includes('_v1_'));

      const v2 = await sendAcademicReportEmail({
        to: 'okafor.dad@gmail.com',
        recipientName: 'Mr Okafor',
        recipientRole: 'parent',
        reportType: 'performance_report',
        reportId: 'rep_term1_001',
        reportRef: 'JDI-2026-001',
        reportVersion: 2,
        studentName: 'Emeka Okafor',
        periodLabel: 'Term 1 2026',
        overallPercentage: 93.0,
        overallGrade: 'A+',
        portalPath: '/portal/parent',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(v2.accepted, true);
      assert.ok(captured[1].headers['Idempotency-Key'].includes('_v2_'));
      assert.notEqual(captured[0].headers['Idempotency-Key'], captured[1].headers['Idempotency-Key']);
    }
  );
});

// =============================================================================
// 6. RESEND QUOTA ENGINE, PRIORITY PROTECTION (P0-P4), KILL-SWITCH & ADMIN API
// =============================================================================

test('Quota Engine: enforces priority protection (P4/P3/P2 deferred, P0/P1 protected), kill-switch, and warning thresholds', () => {
  assert.equal(getPriorityForEmailCategory('account_security'), 0);
  assert.equal(getPriorityForEmailCategory('payment_confirmation'), 1);
  assert.equal(getPriorityForEmailCategory('academic_report'), 1);
  assert.equal(getPriorityForEmailCategory('operational'), 2);
  assert.equal(getPriorityForEmailCategory('admin_notice'), 3);
  assert.equal(getPriorityForEmailCategory('general_broadcast'), 4);

  const config = normalizeEmailQuotaConfig({
    monthlyLimit: 1000,
    dailyLimit: 100,
    providerPlanVerified: true,
    providerPlanName: 'Confirmed Custom Plan',
    warningThresholds: [70, 85, 95],
    autoDeferAtPercent: { p4: 80, p3: 90, p2: 95 },
    suspendOptionalEmails: false,
  });

  // At 85% monthly usage: P4 deferred, P3 allowed, P0/P1 allowed; warning thresholds 70 & 85 trigger
  const usage85 = createEmptyMonthlyUsage('2026-12');
  usage85.totalSent = 850;
  const p4At85 = evaluateQuotaForSend({ config, usage: usage85, category: 'general_broadcast', priority: 4 });
  assert.equal(p4At85.decision, 'DEFER_QUOTA');
  assert.deepEqual(p4At85.triggeredWarningThresholds, [70, 85]);

  const p1At85 = evaluateQuotaForSend({ config, usage: usage85, category: 'payment_confirmation', priority: 1 });
  assert.equal(p1At85.decision, 'ALLOW');

  // At 96% monthly usage: P4, P3, P2 deferred; P0 & P1 still protected!
  const usage96 = createEmptyMonthlyUsage('2026-12');
  usage96.totalSent = 960;
  assert.equal(
    evaluateQuotaForSend({ config, usage: usage96, category: 'operational', priority: 2 }).decision,
    'DEFER_QUOTA'
  );
  assert.equal(
    evaluateQuotaForSend({ config, usage: usage96, category: 'account_security', priority: 0 }).decision,
    'ALLOW'
  );
  assert.equal(
    evaluateQuotaForSend({ config, usage: usage96, category: 'academic_report', priority: 1 }).decision,
    'ALLOW'
  );

  // Manual emergency kill-switch suspends P3 & P4 immediately while allowing P0/P1/P2
  const killConfig = normalizeEmailQuotaConfig({ ...config, suspendOptionalEmails: true });
  const usage10 = createEmptyMonthlyUsage('2026-12');
  usage10.totalSent = 100;
  assert.equal(
    evaluateQuotaForSend({ config: killConfig, usage: usage10, category: 'general_broadcast', priority: 4 }).decision,
    'DEFER_QUOTA'
  );
  assert.equal(
    evaluateQuotaForSend({ config: killConfig, usage: usage10, category: 'admin_notice', priority: 3 }).decision,
    'DEFER_QUOTA'
  );
  assert.equal(
    evaluateQuotaForSend({ config: killConfig, usage: usage10, category: 'payment_confirmation', priority: 1 }).decision,
    'ALLOW'
  );

  // Provider quota exhaustion detection & retry eligibility
  assert.equal(isProviderQuotaExhaustedError(429, 'Monthly quota exceeded for your plan'), true);
  assert.equal(isProviderQuotaExhaustedError(500, 'Internal error'), false);

  const retryDeferred = canRetryDeliveryRecord({
    status: 'DEFERRED_QUOTA',
    category: 'general_broadcast',
    retryTemplateData: { template: 'branded_notice', title: 'News', greeting: 'Hi', messageLines: ['Body'] },
  });
  assert.equal(retryDeferred.eligible, true);

  const retrySecurity = canRetryDeliveryRecord({
    status: 'FAILED',
    category: 'account_security',
    retryTemplateData: { template: 'branded_notice', title: 'Reset', greeting: 'Hi', messageLines: ['Body'] },
  });
  assert.equal(retrySecurity.eligible, false);
});

test('Quota Integration: sendResendEmail defers P4 cleanly when kill-switch active and persists DEFERRED_QUOTA without calling Resend', async () => {
  await withEnv(
    {
      RESEND_API_KEY: 're_test_quota_key',
      EMAIL_FROM: 'Jaystarbliss Studios <no-reply@jaystarbliss-studios.name.ng>',
    },
    async () => {
      const db = createInMemoryFirestore();
      await saveEmailQuotaConfig(
        db,
        normalizeEmailQuotaConfig({
          monthlyLimit: 3000,
          providerPlanVerified: true,
          providerPlanName: 'Verified Plan',
          suspendOptionalEmails: true,
        }),
        { email: 'admin@jaystarbliss-studios.name.ng' }
      );

      let fetchCalls = 0;
      const mockFetch = async () => {
        fetchCalls += 1;
        return { ok: true, status: 200, json: async () => ({ id: 're_ok' }) };
      };

      // P4 broadcast is deferred without touching Resend
      const broadcastRes = await sendResendEmail({
        to: 'parent@gmail.com',
        subject: 'Monthly Newsletter',
        html: '<p>News</p>',
        category: 'general_broadcast',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(broadcastRes.accepted, false);
      assert.equal(broadcastRes.status, 'DEFERRED_QUOTA');
      assert.equal(fetchCalls, 0);

      // P0 password reset still goes through immediately
      const resetRes = await sendPasswordResetEmailResend({
        to: 'parent@gmail.com',
        resetLink: 'https://jaystarbliss-studios.name.ng/reset-password?mode=resetPassword&oobCode=ABC123',
        recipientName: 'Parent',
        fetchImpl: mockFetch,
        dbOverride: db,
      });
      assert.equal(resetRes.accepted, true);
      assert.equal(fetchCalls, 1);
    }
  );
});

test('Admin Quota API: get_email_quota_overview reports providerPlanVerified:false by default and save_email_quota_config persists updates', async () => {
  const db = createInMemoryFirestore({
    users: {
      admin_1: { role: 'super_admin', email: 'admin@jaystarbliss-studios.name.ng', name: 'Director' },
    },
    billingSubscriptions: {
      sub_due_soon: {
        status: 'ACTIVE',
        nextDueDate: new Date(Date.now() + 3 * 86400_000).toISOString(),
      },
    },
  });

  const handler = createAdminNotificationsDispatchHandler({
    db,
    verifyIdToken: async () => ({
      uid: 'admin_1',
      email: 'admin@jaystarbliss-studios.name.ng',
      email_verified: true,
    }),
  });

  const getRes = await handler({
    httpMethod: 'POST',
    headers: { authorization: 'Bearer mock_token' },
    body: JSON.stringify({ action: 'get_email_quota_overview' }),
  });
  assert.equal(getRes.statusCode, 200);
  const overview = JSON.parse(getRes.body);
  assert.equal(overview.providerPlanVerified, false);
  assert.equal(overview.config.monthlyLimit, DEFAULT_EMAIL_QUOTA_CONFIG.monthlyLimit);
  assert.equal(overview.upcoming7DayRemindersEstimate, 1);
  assert.equal('resendApiKey' in overview, false);

  const saveRes = await handler({
    httpMethod: 'POST',
    headers: { authorization: 'Bearer mock_token' },
    body: JSON.stringify({
      action: 'save_email_quota_config',
      config: {
        monthlyLimit: 50000,
        dailyLimit: 2000,
        providerPlanVerified: true,
        providerPlanName: 'Resend Pro (Verified)',
        warningThresholds: [70, 85, 95],
        autoDeferAtPercent: { p4: 80, p3: 90, p2: 95 },
        suspendOptionalEmails: false,
      },
    }),
  });
  assert.equal(saveRes.statusCode, 200);
  const saved = await loadEmailQuotaConfig(db);
  assert.equal(saved.monthlyLimit, 50000);
  assert.equal(saved.providerPlanVerified, true);
});
