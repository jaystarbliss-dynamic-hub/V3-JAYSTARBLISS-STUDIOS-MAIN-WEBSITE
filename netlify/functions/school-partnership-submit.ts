import type { Handler } from '@netlify/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { sendActionableNotificationEmail } from '../../api/_lib/email';
import { CANONICAL_CLASSES, normalizeClassName } from '../../api/_lib/school-programme-entitlement';

const cleanText = (value: unknown, maxLength = 500): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const cleanEmail = (value: unknown): string => cleanText(value, 254).toLowerCase();

const cleanStringList = (value: unknown, maxItems = 25, itemMaxLength = 140): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => cleanText(item, itemMaxLength))
        .filter(Boolean)
        .slice(0, maxItems)
    : [];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const getBearerToken = (event: any): string => {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const payload = JSON.parse(event.body || '{}');
    const schoolName = cleanText(payload.schoolName, 180);
    const name = cleanText(payload.name, 140);
    const email = cleanEmail(payload.email);
    const phone = cleanText(payload.phone, 40);
    const role = cleanText(payload.role, 120) || 'School Representative';
    const address = cleanText(payload.address, 240);
    const addressCity = cleanText(payload.addressCity, 180);
    const state = cleanText(payload.state, 120);
    const deliveryTier = cleanText(payload.deliveryTier, 120);
    const estimatedStudents = cleanText(payload.estimatedStudents, 80);
    const preferredDays = cleanText(payload.preferredDays, 180);
    const additionalRequirements = cleanText(
      payload.additionalRequirements || payload.otherRelevantInfo || payload.message,
      2000
    );
    const programIds = cleanStringList(payload.programIds);
    const programsOfInterest = cleanStringList(payload.programsOfInterest);
    const rawTargetClasses = cleanStringList(payload.targetClasses, 20, 60);
    const targetClasses = Array.from(
      new Set(
        rawTargetClasses
          .map((c) => normalizeClassName(c, ''))
          .filter((c) => Boolean(c) && CANONICAL_CLASSES.includes(c as any))
      )
    );

    if (!schoolName || !name || !email || !phone || (!addressCity && !address)) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          error: 'Please complete all required school, administrator, contact, and location fields.',
        }),
      };
    }

    if (!EMAIL_PATTERN.test(email)) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Please enter a valid official email address.' }),
      };
    }

    if (programIds.length === 0 && programsOfInterest.length === 0) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Please select at least one requested programme.' }),
      };
    }

    if (!hasAdminAuth() || !hasAdminDb()) {
      return {
        statusCode: 503,
        headers,
        body: JSON.stringify({
          error: 'Server authentication service is unavailable.',
          fallbackAllowed: true,
        }),
      };
    }

    // Verify the applicant's Firebase ID token — never trust an arbitrary UID from the request body
    const token = getBearerToken(event);
    if (!token) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({
          error: 'Authentication token is required to register a school partnership account.',
        }),
      };
    }

    let decodedToken: { uid: string; email?: string; email_verified?: boolean };
    try {
      decodedToken = await adminAuth.verifyIdToken(token);
    } catch {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({
          error: 'Your authentication session could not be verified. Please sign in and try again.',
        }),
      };
    }

    const applicantUid = String(decodedToken.uid || '').trim();
    const tokenEmail = cleanEmail(decodedToken.email);
    if (!applicantUid || !tokenEmail) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ error: 'Authenticated account is missing a valid UID or email.' }),
      };
    }

    if (tokenEmail !== email) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({
          error: 'The authenticated account email must match the submitted school administrator email address.',
        }),
      };
    }

    const nowIso = new Date().toISOString();

    // Idempotency lookup: check if this applicant already has an inquiry or application record
    const [existingAppSnap, existingByUidSnap, existingByEmailSnap, existingUserSnap] =
      await Promise.all([
        adminDb.collection('schoolPartnershipApplications').doc(applicantUid).get(),
        adminDb
          .collection('inquiries')
          .where('applicantUid', '==', applicantUid)
          .limit(5)
          .get()
          .catch(() => ({ docs: [] } as any)),
        adminDb
          .collection('inquiries')
          .where('email', '==', email)
          .limit(5)
          .get()
          .catch(() => ({ docs: [] } as any)),
        adminDb.collection('users').doc(applicantUid).get(),
      ]);

    const existingUserData = existingUserSnap.exists ? existingUserSnap.data() || {} : {};
    const existingAppData = existingAppSnap.exists ? existingAppSnap.data() || {} : {};

    // Preserve advanced lifecycle status if already approved or active
    const existingLifecycle = String(
      existingAppData.applicationStatus ||
        existingUserData.onboardingStatus ||
        existingUserData.applicationStatus ||
        ''
    )
      .trim()
      .toUpperCase();

    const preservedStatus =
      existingLifecycle === 'ACTIVE' || existingLifecycle === 'APPROVED_AWAITING_PAYMENT'
        ? existingLifecycle
        : 'PENDING_APPROVAL';

    const matchedInquiryDoc =
      (existingByUidSnap.docs || []).find(
        (d: any) => d.data()?.type === 'SCHOOL_PARTNERSHIP_PROPOSAL'
      ) ||
      (existingByEmailSnap.docs || []).find(
        (d: any) => d.data()?.type === 'SCHOOL_PARTNERSHIP_PROPOSAL'
      ) ||
      null;

    const inquiryRef = matchedInquiryDoc
      ? adminDb.collection('inquiries').doc(matchedInquiryDoc.id)
      : adminDb.collection('inquiries').doc(`sp_${applicantUid}`);

    const locationSummary = [address, addressCity, state].filter(Boolean).join(', ');

    const inquiryPayload: Record<string, any> = {
      type: 'SCHOOL_PARTNERSHIP_PROPOSAL',
      applicantUid,
      schoolName,
      name,
      email,
      phone,
      role,
      address,
      addressCity: addressCity || locationSummary,
      state,
      locationSummary,
      deliveryTier,
      estimatedStudents,
      preferredDays,
      targetClasses,
      programIds,
      programsOfInterest: programsOfInterest.length > 0 ? programsOfInterest : programIds,
      additionalRequirements,
      otherRelevantInfo: additionalRequirements,
      message: additionalRequirements || `School Partnership Application from ${schoolName}`,
      applicationStatus: preservedStatus,
      onboardingStatus: preservedStatus,
      status:
        preservedStatus === 'ACTIVE' || preservedStatus === 'APPROVED_AWAITING_PAYMENT'
          ? 'CONVERTED'
          : 'NEW',
      source: 'school-partnership-v2',
      emailVerified: Boolean(decodedToken.email_verified),
      updatedAt: FieldValue.serverTimestamp(),
      ...(matchedInquiryDoc ? {} : { createdAt: FieldValue.serverTimestamp(), submittedAtIso: nowIso }),
    };

    const applicationPayload: Record<string, any> = {
      id: applicantUid,
      applicantUid,
      inquiryId: inquiryRef.id,
      schoolName,
      adminName: name,
      adminEmail: email,
      adminRole: role,
      phone,
      address,
      addressCity: addressCity || locationSummary,
      state,
      locationSummary,
      estimatedStudents,
      preferredDays,
      deliveryTier,
      targetClasses,
      requestedProgramIds: programIds,
      requestedPrograms: programsOfInterest.length > 0 ? programsOfInterest : programIds,
      additionalRequirements,
      applicationStatus: preservedStatus,
      onboardingStatus: preservedStatus,
      schoolId: existingAppData.schoolId || existingUserData.schoolId || null,
      updatedAt: nowIso,
      ...(existingAppSnap.exists ? {} : { createdAt: nowIso }),
    };

    const userPayload: Record<string, any> = {
      uid: applicantUid,
      name,
      fullName: name,
      displayName: name,
      email,
      phone,
      position: role,
      schoolName,
      address,
      addressCity: addressCity || locationSummary,
      state,
      role: existingUserData.role && String(existingUserData.role).toUpperCase() !== 'SCHOOL_APPLICANT'
        ? existingUserData.role
        : 'SCHOOL',
      accountStatus: preservedStatus === 'ACTIVE' ? 'ACTIVE' : preservedStatus,
      onboardingStatus: preservedStatus,
      applicationStatus: preservedStatus,
      partnershipInquiryId: inquiryRef.id,
      updatedAt: nowIso,
      ...(existingUserSnap.exists ? {} : { createdAt: nowIso }),
    };

    const batch = adminDb.batch();
    batch.set(inquiryRef, inquiryPayload, { merge: true });
    batch.set(
      adminDb.collection('schoolPartnershipApplications').doc(applicantUid),
      applicationPayload,
      { merge: true }
    );
    batch.set(adminDb.collection('users').doc(applicantUid), userPayload, { merge: true });
    await batch.commit();

    // Notify platform administrators only on initial submission (avoid spam on idempotent retries)
    if (!matchedInquiryDoc) {
      const adminUsersSnap = await adminDb
        .collection('users')
        .where('role', 'in', ['ADMIN', 'SUPER_ADMIN', 'admin', 'superadmin', 'super_admin'])
        .get()
        .catch(() => ({ docs: [] } as any));

      const notifTitle = 'New School Partnership Application';
      const notifMsg = `${schoolName} (${name} — ${role}) has registered a school administrator account and submitted a partnership application requesting ${(programsOfInterest.length ? programsOfInterest : programIds).join(', ')}.`;

      const notifyBatch = adminDb.batch();

      for (const adminDoc of adminUsersSnap.docs || []) {
        const nRef = adminDb.collection('notifications').doc();
        notifyBatch.set(nRef, {
          userId: adminDoc.id,
          recipientId: adminDoc.id,
          title: notifTitle,
          message: notifMsg,
          type: 'SCHOOL_PARTNERSHIP_PROPOSAL',
          read: false,
          inquiryId: inquiryRef.id,
          applicantUid,
          actionUrl: '/admin/inquiries',
          actionText: 'Review Partnership Application',
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      await notifyBatch.commit().catch(() => undefined);

      await sendActionableNotificationEmail({
        notifyPlatformAdmins: true,
        title: `${notifTitle} — ${schoolName}`,
        message: `${notifMsg}\n\nTarget Classes: ${targetClasses.join(', ') || 'Not specified'}\nEstimated Learners: ${estimatedStudents || 'Not specified'}\nLocation: ${locationSummary}`,
        category: 'admission',
        priority: 'high',
        details: [
          { label: 'School', value: schoolName },
          { label: 'Contact', value: `${name} (${role})` },
          { label: 'Email', value: email },
          { label: 'Estimated Learners', value: String(estimatedStudents || 'Not specified') },
        ],
        actionPath: '/admin/inquiries',
        actionText: 'Review & Configure Programmes',
        replyTo: email,
        idempotencyKeyPrefix: `school_partnership_submit_${inquiryRef.id}`,
      }).catch((e) => console.warn('Email notify failed:', e));
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        id: inquiryRef.id,
        applicantUid,
        applicationStatus: preservedStatus,
        idempotent: Boolean(matchedInquiryDoc),
      }),
    };
  } catch (err) {
    console.error('School partnership registration error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        error: err instanceof Error ? err.message : 'Unable to submit school partnership application.',
      }),
    };
  }
};
