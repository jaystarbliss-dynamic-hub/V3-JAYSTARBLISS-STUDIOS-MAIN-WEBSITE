import type { Handler } from '@netlify/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { randomBytes } from 'node:crypto';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { buildBrandedPasswordResetUrl, createPortalNotification, RESEND_CONFIG, sendSchoolOnboardingEmail } from '../../api/_lib/email';
import { getUserRecord, isActiveRecord, isPrivilegedRole, normaliseRole } from '../../api/_lib/billing';
import { normalizeSchoolProgrammeRecord } from '../../api/_lib/school-programme-entitlement';
import { buildCanonicalSubscriptionWritePayload } from '../../api/_lib/subscription-service';
import { notifyBuildBudsSchoolLifecycle } from '../../api/_lib/ecosystem/firestore-adapters';

const getToken = (event: any) => {
  const h = event.headers?.authorization || event.headers?.Authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });

  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, {
      error: 'Firebase Admin SDK is not configured on this server.',
      fallbackAllowed: true,
    });
  }

  try {
    const token = getToken(event);
    if (!token) return json(401, { error: 'Authentication required.' });

    const decoded = await adminAuth.verifyIdToken(token);
    const adminEmail = String(decoded.email || '').toLowerCase();
    const adminUser = await getUserRecord(decoded.uid, adminEmail);
    const adminRole = normaliseRole(adminUser.role);
    const isSuperAdmin = adminEmail === 'johnrufai242@gmail.com' || adminRole === 'superadmin';
    if (!isSuperAdmin && (!isPrivilegedRole(adminRole) || !isActiveRecord(adminUser))) {
      return json(403, { error: 'Administrator privileges are required.' });
    }

    const body = JSON.parse(event.body || '{}');
    const inquiryId = String(body.inquiryId || '').trim();
    const action = String(body.action || 'approve').trim().toLowerCase();

    if (!inquiryId) return json(400, { error: 'Inquiry ID is required.' });

    const inquiryRef = adminDb.collection('inquiries').doc(inquiryId);
    const inquirySnap = await inquiryRef.get();
    if (!inquirySnap.exists) return json(404, { error: 'Partnership application not found.' });

    const inquiry = inquirySnap.data() || {};
    const email = String(inquiry.email || '').trim().toLowerCase();
    const schoolName = String(body.schoolName || inquiry.schoolName || 'Partner School').trim();
    const contactName = String(body.contactName || inquiry.name || 'School Coordinator').trim();
    const now = new Date();
    const nowIso = now.toISOString();

    // Handle Rejection Action
    if (action === 'reject') {
      const rejectionReason = String(body.rejectionReason || 'Your application was not approved at this time.').trim();
      const applicantUid = String(inquiry.applicantUid || '').trim();

      const rejectBatch = adminDb.batch();
      rejectBatch.set(
        inquiryRef,
        {
          status: 'ARCHIVED',
          applicationStatus: 'REJECTED',
          onboardingStatus: 'REJECTED',
          rejectionReason,
          rejectedBy: decoded.uid,
          rejectedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      if (applicantUid) {
        rejectBatch.set(
          adminDb.collection('users').doc(applicantUid),
          {
            onboardingStatus: 'REJECTED',
            applicationStatus: 'REJECTED',
            accountStatus: 'REJECTED',
            rejectionReason,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        rejectBatch.set(
          adminDb.collection('schoolPartnershipApplications').doc(applicantUid),
          {
            applicationStatus: 'REJECTED',
            onboardingStatus: 'REJECTED',
            rejectionReason,
            rejectedBy: decoded.uid,
            rejectedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      await rejectBatch.commit();

      if (applicantUid || email) {
        await createPortalNotification({
          recipientId: applicantUid || inquiryId,
          email: email || undefined,
          recipientRole: 'school',
          category: 'admission',
          sendEmail: Boolean(email),
          idempotencyKey: `school_partnership_rejected_${inquiryId}`,
          title: `School Partnership Application Update — ${schoolName}`,
          message: `Thank you for applying to the Jaystarbliss School Partnership Programme. Status: Rejected. Note: ${rejectionReason}`,
          type: 'SCHOOL_PARTNERSHIP_REJECTED',
          data: { inquiryId, schoolName, status: 'REJECTED' },
        }).catch(() => undefined);
      }

      return json(200, {
        ok: true,
        status: 'REJECTED',
        inquiryId,
      });
    }

    // Validate Approved Programmes
    const rawApprovedPrograms = Array.isArray(body.approvedPrograms) ? body.approvedPrograms : [];
    if (rawApprovedPrograms.length === 0) {
      return json(400, {
        error: 'At least one approved programme must be configured before approving a school partnership.',
      });
    }

    const estimatedLearnersCount = Math.max(
      1,
      Number(String(body.estimatedLearnersCount || inquiry.estimatedStudents || '50').replace(/[^0-9]/g, '')) || 50
    );

    const approvedPrograms = rawApprovedPrograms.map((rawProg: any, idx: number) => {
      const normalized = normalizeSchoolProgrammeRecord(
        {
          ...rawProg,
          // CRITICAL: Coding Lab is strictly opt-in; default false unless explicitly enabled
          hasCodingLab: Boolean(rawProg?.hasCodingLab === true),
        },
        idx
      );
      return normalized;
    });

    // Compute total institutional invoice fee across approved programmes
    const totalApprovedFee = approvedPrograms.reduce((sum: number, prog: any) => {
      if (prog.billingModel === 'per_head') {
        return sum + Math.max(0, Number(prog.amountPerHead || 0)) * estimatedLearnersCount;
      }
      return sum + Math.max(0, Number(prog.baseFee || 0));
    }, 0);

    const billingCycle = String(
      body.billingCycle || approvedPrograms[0]?.billingFrequency || 'termly'
    ).toLowerCase();
    const durationWeeks = billingCycle === 'monthly' ? 4 : billingCycle === 'annual' ? 48 : 12;
    const paymentMode = String(
      body.paymentMode || approvedPrograms[0]?.defaultPaymentMode || 'advance_termly'
    );

    if (!email) {
      return json(400, { error: 'Inquiry does not contain a valid administrator email address.' });
    }

    // Step 1: Resolve existing applicant Firebase UID (never duplicate if account exists)
    let userUid = String(inquiry.applicantUid || '').trim();
    let reusedExistingAccount = false;
    let passwordSetupLink = '';

    if (userUid) {
      try {
        await adminAuth.getUser(userUid);
        reusedExistingAccount = true;
      } catch {
        userUid = '';
      }
    }

    if (!userUid) {
      try {
        const existingUser = await adminAuth.getUserByEmail(email);
        userUid = existingUser.uid;
        reusedExistingAccount = true;
      } catch (err: any) {
        if (err?.code === 'auth/user-not-found') {
          // Legacy inquiry fallback: create account only if applicant had not registered an account
          const tempPassword = `Jsb!${randomBytes(12).toString('base64url')}`;
          const created = await adminAuth.createUser({
            email,
            password: tempPassword,
            displayName: contactName,
            emailVerified: true,
          });
          userUid = created.uid;
          reusedExistingAccount = false;
          const rawSetupLink = await adminAuth
            .generatePasswordResetLink(email, {
              url: `${RESEND_CONFIG.publicAppUrl}/reset-password`,
              handleCodeInApp: false,
            })
            .catch(() => '');
          passwordSetupLink = rawSetupLink
            ? buildBrandedPasswordResetUrl(rawSetupLink, RESEND_CONFIG.publicAppUrl)
            : `${RESEND_CONFIG.publicAppUrl}/portal`;
        } else {
          throw err;
        }
      }
    }

    const schoolId = String(
      inquiry.schoolId ||
        body.schoolId ||
        `sch_${schoolName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}_${Date.now().toString().slice(-4)}`
    ).trim();
    const schoolCode = `JSB-${schoolName
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4)
      .padEnd(4, 'X')}-${Math.floor(1000 + Math.random() * 9000)}`;

    const planSummaryName =
      approvedPrograms.map((p: any) => p.name).join(' + ') || 'School Learning Partnership';

    // School starts in APPROVED_AWAITING_PAYMENT and LOCKED billing state until initial payment is verified
    const initialBillingPayload = {
      planId: 'school_partnership_plan',
      planName: planSummaryName,
      baseAmount: totalApprovedFee,
      amountPaid: 0,
      remainingBalance: totalApprovedFee,
      cycle: billingCycle,
      durationWeeks,
      mode: paymentMode,
      allowedModes: ['advance_termly', 'advance_monthly', 'post_termly', 'post_monthly'],
      status: 'LOCKED',
      initialPaymentRequired: true,
      nextDueDate: nowIso,
      notes: String(body.billingNotes || 'Initial programme payment required to activate school operations.').trim(),
      updatedAt: nowIso,
      updatedBy: decoded.uid,
    };

    const schoolData: Record<string, any> = {
      id: schoolId,
      schoolId,
      schoolCode,
      code: schoolCode,
      name: schoolName,
      schoolName,
      coordinator: contactName,
      contactName,
      contactRole: inquiry.role || 'Principal',
      email,
      contactEmail: email,
      phone: inquiry.phone || '',
      address: inquiry.address || '',
      addressCity: inquiry.addressCity || '',
      state: inquiry.state || '',
      deliveryTier: inquiry.deliveryTier || 'Standard Partnership',
      plan: planSummaryName,
      estimatedStudents: inquiry.estimatedStudents || String(estimatedLearnersCount),
      labDays: inquiry.preferredDays || 'Mon - Fri',
      targetClasses: Array.isArray(inquiry.targetClasses) ? inquiry.targetClasses : [],
      programsOfInterest: approvedPrograms.map((p: any) => p.name),
      programIds: approvedPrograms.map((p: any) => p.id),
      programs: approvedPrograms,
      billing: initialBillingPayload,
      status: 'APPROVED_AWAITING_PAYMENT',
      onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
      partnershipStatus: 'APPROVED_AWAITING_PAYMENT',
      paymentStatus: 'UNPAID',
      adminUid: userUid,
      inquiryId,
      approvedBy: decoded.uid,
      approvedAt: nowIso,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    const subId = `school_${schoolId}`;
    const pastGraceIso = new Date(now.getTime() - 60 * 1000).toISOString();
    const canonicalSubPayload = {
      ...buildCanonicalSubscriptionWritePayload({
        id: subId,
        accountType: 'SCHOOL',
        accountId: schoolId,
        accountName: schoolName,
        recipientEmail: email,
        schoolId,
        billingResponsibility: 'SCHOOL',
        status: 'LOCKED',
        planId: 'school_partnership_plan',
        planName: planSummaryName,
        amount: totalApprovedFee,
        amountPaid: 0,
        remainingBalance: totalApprovedFee,
        currency: 'NGN',
        billingCycle,
        durationWeeks,
        currentPeriodStartAt: nowIso,
        currentPeriodEndAt: nowIso,
        nextDueAt: nowIso,
        gracePeriodDays: 0,
        graceEndsAt: pastGraceIso,
      }),
      lockdownActivatedAt: nowIso,
      onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
      initialPaymentRequired: true,
    };

    const restrictionId = `initial_payment_school_${schoolId}`;
    const paymentRestrictionRecord = {
      restrictionId,
      targetAccountId: schoolId,
      targetAccountType: 'SCHOOL',
      accountName: schoolName,
      schoolId,
      relatedSubscriptionId: subId,
      restrictionType: 'AUTOMATED_PAYMENT_LOCKDOWN',
      status: 'ACTIVE',
      isActive: true,
      reasonCode: 'INSTITUTIONAL_SUBSCRIPTION_OVERDUE',
      reasonLabel: 'Initial Programme Payment Required',
      customReason: 'Initial programme payment is required to activate approved school partnership operations.',
      userFacingMessage: `Your school partnership for ${schoolName} has been approved and your programmes (${planSummaryName}) are configured. Please complete your initial programme payment of ₦${totalApprovedFee.toLocaleString()} in the Billing Center to unlock learner onboarding, resources, assessments, and Coding Lab.`,
      internalAdminNote: 'Automatically applied on partnership approval awaiting initial payment settlement.',
      effectiveAt: nowIso,
      expiresAt: null,
      cascadesToLinkedLearners: true,
      appliedByUid: decoded.uid,
      appliedByEmail: adminEmail,
      appliedByName: String((adminUser as any)?.fullName || (adminUser as any)?.name || adminEmail),
      appliedAt: nowIso,
      updatedAt: nowIso,
    };

    const batch = adminDb.batch();
    batch.set(adminDb.collection('schools').doc(schoolId), schoolData, { merge: true });
    batch.set(
      adminDb.collection('users').doc(userUid),
      {
        uid: userUid,
        name: contactName,
        fullName: contactName,
        email,
        phone: inquiry.phone || '',
        role: 'SCHOOL',
        schoolId,
        schoolCode,
        schoolName,
        accountStatus: 'ACTIVE',
        onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
        applicationStatus: 'APPROVED_AWAITING_PAYMENT',
        billing: initialBillingPayload,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    batch.set(
      adminDb.collection('schoolPartnershipApplications').doc(userUid),
      {
        id: userUid,
        applicantUid: userUid,
        inquiryId,
        schoolId,
        schoolCode,
        schoolName,
        applicationStatus: 'APPROVED_AWAITING_PAYMENT',
        onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
        approvedPrograms,
        totalApprovedFee,
        approvedBy: decoded.uid,
        approvedAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    batch.set(adminDb.collection('billingSubscriptions').doc(subId), canonicalSubPayload, {
      merge: true,
    });
    batch.set(
      adminDb.collection('accountRestrictions').doc(restrictionId),
      paymentRestrictionRecord,
      { merge: true }
    );
    batch.set(
      inquiryRef,
      {
        status: 'CONVERTED',
        applicationStatus: 'APPROVED_AWAITING_PAYMENT',
        onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
        schoolId,
        schoolCode,
        applicantUid: userUid,
        approvedPrograms,
        totalApprovedFee,
        approvedBy: decoded.uid,
        approvedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    const auditRef = adminDb.collection('activityLogs').doc();
    batch.set(auditRef, {
      action: 'SCHOOL_PARTNERSHIP_APPROVED',
      actorUid: decoded.uid,
      actorEmail: adminEmail,
      schoolId,
      schoolName,
      applicantUid: userUid,
      inquiryId,
      reusedExistingAccount,
      approvedProgramCount: approvedPrograms.length,
      approvedProgramNames: approvedPrograms.map((p: any) => p.name),
      codingLabEnabledPrograms: approvedPrograms.filter((p: any) => p.hasCodingLab).map((p: any) => p.name),
      totalApprovedFee,
      onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
      createdAt: nowIso,
    });

    await batch.commit();

    // Send in-app portal notification (without sensitive password setup link or duplicate email)
    const notifTitle = `School Partnership Approved — ${schoolName}`;
    const portalNotifBody = `Congratulations ${contactName}! Your school partnership application for ${schoolName} has been approved.\n\nApproved Programmes: ${planSummaryName}\nSchool Code: ${schoolCode}\nInitial Programme Fee: ₦${totalApprovedFee.toLocaleString()} (${billingCycle})\n\nYour School Billing Center is now open. Please sign in to your School Portal and complete your initial programme payment in the Billing Center to activate learner onboarding, curriculum resources, assessments, and lab access.`;

    const portalNotifRes = await createPortalNotification({
      recipientId: userUid,
      title: notifTitle,
      message: portalNotifBody,
      type: 'SCHOOL_PARTNERSHIP_APPROVED',
      sendEmail: false,
      actionUrl: '/portal/school/payments',
      actionText: 'Open School Billing Center',
      data: {
        schoolId,
        schoolCode,
        inquiryId,
        onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
        totalApprovedFee,
        actionUrl: '/portal/school/payments',
      },
    }).catch(() => null);

    // Send a single authoritative onboarding email via central Resend service
    const emailRes = await sendSchoolOnboardingEmail({
      to: email,
      contactName,
      schoolName,
      schoolCode,
      schoolId,
      schoolAdminUid: userUid,
      approvedProgramsSummary: planSummaryName,
      initialFee: totalApprovedFee,
      billingCycle,
      passwordSetupLink: passwordSetupLink || undefined,
      portalPath: '/portal/school/payments',
      notificationId: portalNotifRes?.notificationId || undefined,
      idempotencyKey: `school_partnership_approved_${schoolId}`,
    }).catch((e) => {
      console.warn('School partnership approval email failed:', e);
      return null;
    });

    await notifyBuildBudsSchoolLifecycle({
      eventType: 'school.approved',
      schoolId,
      rawSchool: {
        id: schoolId,
        name: schoolName,
        schoolCode,
        address: inquiry.address || '',
        addressCity: inquiry.addressCity || '',
        state: inquiry.state || '',
        status: 'ACTIVE',
        onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
        updatedAt: nowIso,
      },
    });

    return json(200, {
      ok: true,
      schoolId,
      schoolCode,
      userUid,
      reusedExistingAccount,
      emailAccepted: Boolean(emailRes?.accepted),
      emailStatus: emailRes?.status || 'FAILED',
      emailDeliveryId: emailRes?.deliveryId || null,
      emailResendMessageId: emailRes?.resendMessageId || null,
      onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
      approvedPrograms,
      totalApprovedFee,
      passwordSetupLink: passwordSetupLink || null,
    });
  } catch (err) {
    console.error('Approve school partnership error:', err);
    return json(500, {
      error: err instanceof Error ? err.message : 'Approval failed.',
    });
  }
};
