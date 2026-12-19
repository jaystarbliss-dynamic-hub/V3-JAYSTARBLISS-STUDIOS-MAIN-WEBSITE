import crypto from 'crypto';
import type { Handler } from '@netlify/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  buildBrandedEmailHtml,
  escapeEmailHtml,
  sendResendEmail,
} from '../../api/_lib/email';

const CANONICAL_DOMAIN = 'https://jaystarblissstudios.com';
const CANONICAL_PRIVACY_EMAIL = 'privacy@jaystarblissstudios.com';
const DEFAULT_POLICY_VERSION = '2026.1';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ALLOWED_PRIVACY_REQUEST_TYPES = new Set([
  'ACCESS',
  'RECTIFICATION',
  'ERASURE',
  'OBJECTION',
  'PORTABILITY',
  'WITHDRAW_CONSENT',
  'COMPLAINT',
]);

const ALLOWED_CONSENT_CONTEXTS = new Set([
  'registration',
  'parent_enrollment',
  'school_partnership',
  'tutor_application',
  'contact_enquiry',
  'project_request',
  'newsletter',
  'cookie_preferences',
]);

const cleanText = (value: unknown, maxLength = 500): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const cleanEmail = (value: unknown): string => cleanText(value, 254).toLowerCase();

const hashEmailId = (email: string): string =>
  crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

const generateToken = (bytes = 24): string => crypto.randomBytes(bytes).toString('hex');

const generateReferenceCode = (): string =>
  `JBS-DSR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

const getBearerToken = (event: any): string => {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return typeof header === 'string' && header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : '';
};

const resolveAuthenticatedUser = async (
  event: any
): Promise<{ uid: string; email: string | null } | null> => {
  const token = getBearerToken(event);
  if (!token || !hasAdminAuth()) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const uid = String(decoded.uid || '').trim();
    if (!uid) return null;
    return {
      uid,
      email: decoded.email ? cleanEmail(decoded.email) : null,
    };
  } catch {
    return null;
  }
};

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method Not Allowed' }),
    };
  }

  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Invalid JSON request payload.' }),
    };
  }

  const action = cleanText(payload.action, 60);
  if (!action) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Missing compliance action.' }),
    };
  }

  if (!hasAdminDb()) {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        error: 'Compliance service database is currently unavailable. Please email privacy@jaystarblissstudios.com.',
      }),
    };
  }

  const nowIso = new Date().toISOString();

  try {
    // 1. REAL OPT-IN NEWSLETTER SUBSCRIPTION
    if (action === 'newsletter_subscribe') {
      const email = cleanEmail(payload.email);
      const marketingOptInAccepted = payload.marketingOptInAccepted === true;
      const policyVersion = cleanText(payload.policyVersion, 40) || DEFAULT_POLICY_VERSION;
      const source = cleanText(payload.source, 80) || 'footer_newsletter';

      if (!EMAIL_PATTERN.test(email)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Please enter a valid email address.' }),
        };
      }

      if (!marketingOptInAccepted) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            error: 'Explicit marketing consent is required to subscribe to our newsletter.',
          }),
        };
      }

      const subId = hashEmailId(email);
      const subRef = adminDb.collection('newsletterSubscriptions').doc(subId);
      const existingSnap = await subRef.get();
      const existingData = existingSnap.exists ? existingSnap.data() || {} : {};
      const alreadySubscribed = existingSnap.exists && existingData.status === 'SUBSCRIBED';
      const unsubscribeToken =
        typeof existingData.unsubscribeToken === 'string' && existingData.unsubscribeToken.length >= 24
          ? existingData.unsubscribeToken
          : generateToken(24);

      const batch = adminDb.batch();
      batch.set(
        subRef,
        {
          email,
          status: 'SUBSCRIBED',
          source,
          policyVersion,
          marketingOptInAccepted: true,
          unsubscribeToken,
          subscribedAt: existingData.subscribedAt || nowIso,
          resubscribedAt: alreadySubscribed ? existingData.resubscribedAt || null : nowIso,
          unsubscribedAt: null,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      const consentRef = adminDb.collection('legalConsentRecords').doc();
      batch.set(consentRef, {
        userId: null,
        email,
        userRole: 'visitor',
        consentContext: 'newsletter',
        policyVersion,
        acceptedDocuments: ['privacy_policy', 'marketing_newsletter'],
        optionalConsents: {
          marketingEmails: true,
          studentMediaShowcase: false,
          analyticsCookies: false,
          marketingCookies: false,
        },
        guardianAuthorityAttested: false,
        sourceRoute: source,
        acceptedAt: nowIso,
      });

      await batch.commit();

      if (!alreadySubscribed) {
        const unsubscribeUrl = `${CANONICAL_DOMAIN}/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;
        await sendResendEmail({
          to: email,
          subject: 'You are subscribed to Jaystarbliss Studios updates',
          html: buildBrandedEmailHtml({
            title: 'Newsletter Subscription Confirmed',
            previewText: 'Your opt-in subscription to Jaystarbliss Studios updates is confirmed.',
            messageLines: [
              'Thank you for opting in to Jaystarbliss Studios news, programme openings, and technology learning updates.',
              `You may withdraw consent and unsubscribe at any time using the button below, or by contacting ${CANONICAL_PRIVACY_EMAIL}.`,
            ],
            cta: {
              text: 'Manage or Unsubscribe',
              url: unsubscribeUrl,
            },
          }),
        }).catch(() => undefined);
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          alreadySubscribed,
          message: alreadySubscribed
            ? 'This email address is already subscribed to Jaystarbliss Studios updates.'
            : 'Thank you for subscribing. You can unsubscribe at any time from any email or via our Unsubscribe page.',
        }),
      };
    }

    // 2. NEWSLETTER UNSUBSCRIBE / MARKETING CONSENT WITHDRAWAL
    if (action === 'newsletter_unsubscribe') {
      const token = cleanText(payload.token, 128);
      const email = cleanEmail(payload.email);

      if (!token && !EMAIL_PATTERN.test(email)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            error: 'Please provide a valid email address or unsubscribe link token.',
          }),
        };
      }

      let matchedRef: FirebaseFirestore.DocumentReference | null = null;
      let matchedEmail = email;

      if (token) {
        const tokenSnap = await adminDb
          .collection('newsletterSubscriptions')
          .where('unsubscribeToken', '==', token)
          .limit(1)
          .get();
        if (!tokenSnap.empty) {
          matchedRef = tokenSnap.docs[0].ref;
          matchedEmail = cleanEmail(tokenSnap.docs[0].data()?.email) || matchedEmail;
        }
      }

      if (!matchedRef && EMAIL_PATTERN.test(email)) {
        const byHashRef = adminDb.collection('newsletterSubscriptions').doc(hashEmailId(email));
        const byHashSnap = await byHashRef.get();
        if (byHashSnap.exists) {
          matchedRef = byHashRef;
          matchedEmail = email;
        }
      }

      if (matchedRef) {
        await matchedRef.set(
          {
            status: 'UNSUBSCRIBED',
            marketingOptInAccepted: false,
            unsubscribedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      // Record consent withdrawal for auditability even if email wasn't found (privacy-preserving response)
      if (matchedEmail && EMAIL_PATTERN.test(matchedEmail)) {
        await adminDb
          .collection('legalConsentRecords')
          .add({
            userId: null,
            email: matchedEmail,
            userRole: 'visitor',
            consentContext: 'newsletter',
            policyVersion: DEFAULT_POLICY_VERSION,
            acceptedDocuments: ['marketing_newsletter_withdrawn'],
            optionalConsents: {
              marketingEmails: false,
              studentMediaShowcase: false,
              analyticsCookies: false,
              marketingCookies: false,
            },
            guardianAuthorityAttested: false,
            sourceRoute: '/unsubscribe',
            acceptedAt: nowIso,
          })
          .catch(() => undefined);
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          message:
            'Your marketing email preferences have been updated. You will no longer receive promotional newsletters from Jaystarbliss Studios.',
        }),
      };
    }

    // 3. DATA SUBJECT PRIVACY REQUEST (NDPA 2023 / GAID 2025)
    if (action === 'privacy_request') {
      const requestType = cleanText(payload.requestType, 40).toUpperCase();
      const requesterName = cleanText(payload.requesterName, 140);
      const requesterEmail = cleanEmail(payload.requesterEmail);
      const requesterRole = cleanText(payload.requesterRole, 60) || 'visitor';
      const studentOrAccountRef = cleanText(payload.studentOrAccountRef, 160) || null;
      const details = cleanText(payload.details, 3000);
      const policyVersion = cleanText(payload.policyVersion, 40) || DEFAULT_POLICY_VERSION;

      if (!ALLOWED_PRIVACY_REQUEST_TYPES.has(requestType)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Invalid privacy request type selected.' }),
        };
      }
      if (requesterName.length < 2) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Please provide your full name.' }),
        };
      }
      if (!EMAIL_PATTERN.test(requesterEmail)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Please provide a valid contact email address.' }),
        };
      }
      if (details.length < 15) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            error: 'Please include enough detail (at least 15 characters) so our privacy desk can verify and process your request.',
          }),
        };
      }

      const authUser = await resolveAuthenticatedUser(event);
      const referenceCode = generateReferenceCode();

      const requestDoc = {
        referenceCode,
        requestType,
        requesterName,
        requesterEmail,
        requesterRole,
        studentOrAccountRef,
        details,
        status: 'RECEIVED',
        policyVersion,
        userId: authUser?.uid || null,
        submittedAt: nowIso,
        updatedAt: nowIso,
      };

      await adminDb.collection('privacyRequests').doc(referenceCode).set(requestDoc);

      // Alert platform administrators
      const adminUsersSnap = await adminDb
        .collection('users')
        .where('role', 'in', ['ADMIN', 'SUPER_ADMIN', 'admin', 'superadmin', 'super_admin'])
        .get()
        .catch(() => ({ docs: [] } as any));

      const notifBatch = adminDb.batch();
      const adminEmails = new Set<string>([CANONICAL_PRIVACY_EMAIL]);
      for (const adminDoc of adminUsersSnap.docs || []) {
        const aData = adminDoc.data() || {};
        if (aData.email) adminEmails.add(cleanEmail(aData.email));
        const nRef = adminDb.collection('notifications').doc();
        notifBatch.set(nRef, {
          userId: adminDoc.id,
          recipientId: adminDoc.id,
          title: `Data Privacy Request (${referenceCode})`,
          message: `${requesterName} (${requesterRole}) submitted a ${requestType.replace(/_/g, ' ')} request.`,
          type: 'PRIVACY_REQUEST',
          referenceCode,
          read: false,
          actionUrl: '/admin/inquiries',
          actionText: 'Review Privacy Request',
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      await notifBatch.commit().catch(() => undefined);

      // Send requester acknowledgement email
      await sendResendEmail({
        to: requesterEmail,
        subject: `Privacy Request Received — Ref ${referenceCode} | Jaystarbliss Studios`,
        html: buildBrandedEmailHtml({
          title: `Privacy Request Logged (${referenceCode})`,
          greeting: `Hello ${escapeEmailHtml(requesterName)},`,
          messageLines: [
            `We have received your <strong>${escapeEmailHtml(requestType.replace(/_/g, ' '))}</strong> request under the Nigeria Data Protection Act (NDPA) 2023.`,
            'Our Data Protection Desk will verify your identity where necessary and respond without undue delay (ordinarily within 30 calendar days).',
            `You may follow up at any time by emailing ${CANONICAL_PRIVACY_EMAIL} and quoting reference <strong>${escapeEmailHtml(referenceCode)}</strong>.`,
          ],
          highlightBox: {
            title: 'Request Summary',
            items: [
              { label: 'Reference Code', value: escapeEmailHtml(referenceCode) },
              { label: 'Request Type', value: escapeEmailHtml(requestType.replace(/_/g, ' ')) },
              { label: 'Submitted', value: escapeEmailHtml(nowIso) },
            ],
          },
          cta: {
            text: 'View Privacy Policy',
            url: `${CANONICAL_DOMAIN}/privacy-policy`,
          },
        }),
      }).catch(() => undefined);

      // Notify privacy desk email
      for (const adminEmail of Array.from(adminEmails).slice(0, 4)) {
        await sendResendEmail({
          to: adminEmail,
          replyTo: requesterEmail,
          subject: `[NDPA DSR ${referenceCode}] ${requestType} — ${requesterName}`,
          html: buildBrandedEmailHtml({
            title: `New Data Privacy Request (${referenceCode})`,
            messageLines: [
              `A new data privacy request has been submitted through ${CANONICAL_DOMAIN}/privacy-request.`,
              escapeEmailHtml(details),
            ],
            highlightBox: {
              title: 'Requester Details',
              items: [
                { label: 'Reference', value: escapeEmailHtml(referenceCode) },
                { label: 'Name', value: escapeEmailHtml(requesterName) },
                { label: 'Email', value: escapeEmailHtml(requesterEmail) },
                { label: 'Role', value: escapeEmailHtml(requesterRole) },
                { label: 'Request Type', value: escapeEmailHtml(requestType) },
                { label: 'Account / Student Ref', value: escapeEmailHtml(studentOrAccountRef || 'Not provided') },
              ],
            },
            cta: {
              text: 'Open Admin Portal',
              url: `${CANONICAL_DOMAIN}/admin/inquiries`,
            },
          }),
        }).catch(() => undefined);
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          referenceCode,
          submittedAt: nowIso,
          message: `Your privacy request (${referenceCode}) has been logged with the Jaystarbliss Studios Data Protection Desk.`,
        }),
      };
    }

    // 4. AUDITABLE LEGAL CONSENT RECORDING
    if (action === 'record_consent') {
      const consentContext = cleanText(payload.consentContext, 60);
      if (!ALLOWED_CONSENT_CONTEXTS.has(consentContext)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Invalid consent context.' }),
        };
      }

      const authUser = await resolveAuthenticatedUser(event);
      const email = cleanEmail(payload.email || authUser?.email || '');
      const policyVersion = cleanText(payload.policyVersion, 40) || DEFAULT_POLICY_VERSION;
      const acceptedDocuments = Array.isArray(payload.acceptedDocuments)
        ? Array.from(
            new Set(
              payload.acceptedDocuments
                .map((d: unknown) => cleanText(d, 80))
                .filter(Boolean)
            )
          ).slice(0, 12)
        : ['privacy_policy', 'terms_of_service'];

      const optionalConsentsRaw =
        payload.optionalConsents && typeof payload.optionalConsents === 'object'
          ? payload.optionalConsents
          : {};

      const record = {
        userId: authUser?.uid || null,
        email: email && EMAIL_PATTERN.test(email) ? email : null,
        userRole: cleanText(payload.userRole, 40).toLowerCase() || 'visitor',
        consentContext,
        policyVersion,
        acceptedDocuments:
          acceptedDocuments.length > 0 ? acceptedDocuments : ['privacy_policy', 'terms_of_service'],
        optionalConsents: {
          marketingEmails: Boolean(optionalConsentsRaw.marketingEmails),
          studentMediaShowcase: Boolean(optionalConsentsRaw.studentMediaShowcase),
          analyticsCookies: Boolean(optionalConsentsRaw.analyticsCookies),
          marketingCookies: Boolean(optionalConsentsRaw.marketingCookies),
        },
        guardianAuthorityAttested: Boolean(payload.guardianAuthorityAttested),
        sourceRoute: cleanText(payload.sourceRoute, 180) || '/',
        acceptedAt: nowIso,
      };

      const docRef = await adminDb.collection('legalConsentRecords').add(record);
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, id: docRef.id, acceptedAt: nowIso }),
      };
    }

    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: `Unsupported compliance action: ${action}` }),
    };
  } catch (err) {
    console.error('Compliance center error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to process your compliance request right now. Please try again shortly.',
      }),
    };
  }
};
