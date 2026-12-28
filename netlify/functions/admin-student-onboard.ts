import type { Handler } from '@netlify/functions';
import { createHash, randomBytes } from 'node:crypto';
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  getAdminDbPair,
} from '../../api/_lib/firebase-admin';
import {
  commitPrimaryAndReplicate,
  type PrimaryWriteItem,
} from '../../api/_lib/database-replication';
import { buildServerStudentAccessIndexEntry } from '../../api/_lib/student-login-compat.mjs';
import {
  buildBrandedEmailHtml,
  buildPlainTextEmail,
  RESEND_CONFIG,
  sendResendEmail,
  validateRecipientEmail,
} from '../../api/_lib/email';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const bearer = (event: any) => {
  const value = event.headers?.authorization || event.headers?.Authorization || '';
  return value.startsWith('Bearer ') ? value.slice(7) : '';
};
const clean = (value: unknown, max = 160) => String(value ?? '').trim().slice(0, max);
const blocked = (value: unknown) =>
  ['SUSPENDED', 'BANNED', 'DISABLED'].includes(String(value || 'ACTIVE').toUpperCase());
const hashCode = (value: string) =>
  createHash('sha256').update(value.trim().toUpperCase()).digest('hex');
const makeCode = () => `JBS-${randomBytes(5).toString('hex').toUpperCase()}`;
const makePassword = () => randomBytes(12).toString('base64url');

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  let createdUid = '';
  try {
    const token = bearer(event);
    if (!token) return json(401, { error: 'Authentication required.' });
    const decoded = await adminAuth.verifyIdToken(token);
    const adminSnap = await adminDb.collection('users').doc(decoded.uid).get();
    if (!adminSnap.exists) return json(403, { error: 'Admin profile not found.' });
    const admin = adminSnap.data() || {};
    const role = String(admin.role || '').trim().toLowerCase();
    const allowed = [
      'admin',
      'super_admin',
      'content_admin',
      'education_admin',
      'services_admin',
      'marketing_admin',
      'support_admin',
    ];
    if (!allowed.includes(role) || blocked(admin.accountStatus || admin.status)) {
      return json(403, { error: 'Only an active administrator can provision students.' });
    }

    let body: any = {};
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return json(400, { error: 'Invalid request payload.' });
    }
    const fullName = clean(body.fullName);
    const username = clean(body.username, 80).toLowerCase().replace(/\s+/g, '');
    const email = clean(body.email, 160).toLowerCase();
    const className = clean(body.class || body.grade || '', 80);
    const track = clean(body.track || '', 120);
    const programId = clean(body.programId || '', 160);
    const programName = clean(body.programName || '', 180);
    const selectedProgramIds = Array.isArray(body.selectedProgramIds)
      ? body.selectedProgramIds.map((x: unknown) => clean(x, 160)).filter(Boolean)
      : programId
      ? [programId]
      : [];
    const assignedProgramIds = Array.isArray(body.assignedProgramIds)
      ? body.assignedProgramIds.map((x: unknown) => clean(x, 160)).filter(Boolean)
      : selectedProgramIds;
    const enrolledRootProgramIds = Array.isArray(body.enrolledRootProgramIds)
      ? body.enrolledRootProgramIds.map((x: unknown) => clean(x, 160)).filter(Boolean)
      : [];
    const optionalProgramIds = Array.isArray(body.optionalProgramIds)
      ? body.optionalProgramIds.map((x: unknown) => clean(x, 160)).filter(Boolean)
      : [];
    const deliveryType = clean(body.deliveryType || 'PUBLIC_GROUP', 60);
    const agreedFee = typeof body.agreedFee === 'number' ? body.agreedFee : null;
    const subjects = Array.isArray(body.subjects)
      ? body.subjects
          .map((subject: unknown) => clean(subject, 80))
          .filter(Boolean)
          .slice(0, 12)
      : [];
    const schoolId = clean(body.schoolId || '', 160);
    const parentId = clean(body.parentId || '', 160);
    const requestedCode = clean(body.accessCode || body.passcode || '', 40);

    if (!fullName || !username)
      return json(400, { error: 'Student name and username are required.' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return json(400, { error: 'Enter a valid student email or leave it blank.' });
    if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(username))
      return json(400, {
        error:
          'Username must be 3–80 characters and use letters, numbers, dots, underscores, or hyphens.',
      });

    const duplicate = await adminDb
      .collection('individualStudents')
      .where('username', '==', username)
      .limit(1)
      .get();
    if (!duplicate.empty) return json(409, { error: 'That student username is already in use.' });
    const accessCode = String(requestedCode || makeCode()).trim().toUpperCase();
    if (accessCode.length < 8 || accessCode.length > 40)
      return json(400, { error: 'Student access code must be between 8 and 40 characters.' });
    const accessCodeHash = hashCode(accessCode);
    const codeDuplicate = await adminDb
      .collection('individualStudents')
      .where('accessCodeHash', '==', accessCodeHash)
      .limit(1)
      .get();
    if (!codeDuplicate.empty)
      return json(409, { error: 'That student access code is already in use.' });

    let resolvedSchool: any = null;
    let finalProgramId = programId || selectedProgramIds[0] || '';
    let finalProgramName = programName;

    if (schoolId) {
      const schoolSnap = await adminDb.collection('schools').doc(schoolId).get();
      if (
        !schoolSnap.exists ||
        blocked(schoolSnap.data()?.accountStatus || schoolSnap.data()?.status)
      ) {
        return json(400, { error: 'The selected school is not active.' });
      }
      resolvedSchool = schoolSnap.data();

      // Only inherit a school programme if it is explicitly marked isGeneralProgram === true (never guess schPrograms[0])
      if (!finalProgramId && selectedProgramIds.length === 0) {
        const schPrograms: any[] = Array.isArray(resolvedSchool.programs)
          ? resolvedSchool.programs
          : [];
        const explicitGeneral = schPrograms.find((p) => p.isGeneralProgram === true);
        if (explicitGeneral) {
          finalProgramId = explicitGeneral.id || explicitGeneral.programId || '';
          finalProgramName = finalProgramName || explicitGeneral.name || explicitGeneral.title || '';
          if (finalProgramId && !selectedProgramIds.includes(finalProgramId)) {
            selectedProgramIds.push(finalProgramId);
          }
        }
      }
    }
    if (parentId) {
      const parentSnap = await adminDb.collection('users').doc(parentId).get();
      if (
        !parentSnap.exists ||
        String(parentSnap.data()?.role || '').toLowerCase() !== 'parent' ||
        blocked(parentSnap.data()?.accountStatus || parentSnap.data()?.status)
      ) {
        return json(400, {
          error: 'The supplied parent account is not a valid active parent profile.',
        });
      }
    }

    if (email) {
      let existingEmailUser: any = null;
      try {
        existingEmailUser = await adminAuth.getUserByEmail(email);
      } catch (e: any) {
        if (e?.code !== 'auth/user-not-found') throw e;
      }
      if (existingEmailUser) {
        return json(409, {
          error: 'This email address is already registered. Duplicate emails are not allowed.',
        });
      }
      const emailKey = encodeURIComponent(email).replace(/\./g, '%2E');
      const [regSnap, userEmailSnap, parentEmailSnap] = await Promise.all([
        adminDb.collection('emailRegistry').doc(emailKey).get(),
        adminDb.collection('users').where('email', '==', email).limit(1).get(),
        adminDb.collection('parents').where('email', '==', email).limit(1).get(),
      ]);
      if (regSnap.exists || !userEmailSnap.empty || !parentEmailSnap.empty) {
        return json(409, {
          error: 'This email address is already registered. Duplicate emails are not allowed.',
        });
      }
    }

    const syntheticEmail = `student-${randomBytes(10).toString('hex')}@jbs-portal.local`;
    const authUser = await adminAuth.createUser({
      email: email || syntheticEmail,
      password: makePassword(),
      displayName: fullName,
      disabled: false,
    });
    createdUid = authUser.uid;
    if (email) {
      const emailKey = encodeURIComponent(email).replace(/\./g, '%2E');
      await adminDb.collection('emailRegistry').doc(emailKey).set(
        { email, ownerId: authUser.uid, role: 'STUDENT', claimedAt: new Date() },
        { merge: true }
      ).catch(() => undefined);
    }
    const studentRef = adminDb.collection('individualStudents').doc();
    const now = new Date();
    const schoolName = resolvedSchool
      ? resolvedSchool.name || resolvedSchool.schoolName || ''
      : '';

    const hasExplicitProgram = Boolean(
      finalProgramId || selectedProgramIds.length > 0 || finalProgramName
    );
    const pathwayStatus = hasExplicitProgram
      ? 'CONFIGURED'
      : 'PENDING_PROGRAMME_CONFIRMATION';
    const trackValue = hasExplicitProgram
      ? finalProgramName || track || null
      : 'Pending Programme Confirmation';

    const studentPayload = {
      fullName,
      studentName: fullName,
      name: fullName,
      username,
      email: email || null,
      accessCodeHash,
      subjects,
      class: className || null,
      grade: className || null,
      track: trackValue,
      pathwayStatus,
      programId: finalProgramId || null,
      programName: finalProgramName || null,
      selectedProgramIds,
      assignedProgramIds,
      assignedTrackIds: selectedProgramIds,
      enrolledRootProgramIds,
      optionalProgramIds,
      deliveryType,
      agreedFee,
      schoolId: schoolId || null,
      schoolName,
      parentId: parentId || null,
      firebaseUid: authUser.uid,
      userId: authUser.uid,
      portalAccessEnabled: true,
      accountStatus: 'ACTIVE',
      source: 'admin_onboarding',
      createdAt: now,
      updatedAt: now,
    };

    const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
    if (!primaryDb) {
      throw new Error('Authoritative primary database is unavailable.');
    }

    const adminAccessIndex = buildServerStudentAccessIndexEntry(studentRef.id, {
      ...studentPayload,
      accessCode,
      authEmail: authUser.email || '',
    });

    const userPayload = {
      email: authUser.email || null,
      name: fullName,
      role: 'student',
      studentDocId: studentRef.id,
      pathwayStatus,
      selectedProgramIds,
      assignedProgramIds,
      assignedTrackIds: selectedProgramIds,
      enrolledRootProgramIds,
      deliveryType,
      schoolId: schoolId || null,
      schoolName,
      parentId: parentId || null,
      portalAccessEnabled: true,
      accountStatus: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    };

    const writeItems: PrimaryWriteItem[] = [
      {
        collection: 'individualStudents',
        documentId: studentRef.id,
        operation: 'create',
        data: studentPayload,
        reason: 'admin_student_onboard',
      },
      {
        collection: 'students',
        documentId: studentRef.id,
        operation: 'create',
        data: studentPayload,
        merge: true,
        reason: 'admin_student_onboard',
      },
      {
        collection: 'users',
        documentId: authUser.uid,
        operation: 'create',
        data: userPayload,
        reason: 'admin_student_onboard_user',
      },
      ...(adminAccessIndex
        ? adminAccessIndex.codeHashes.map(
            (h): PrimaryWriteItem => ({
              collection: 'studentAccessIndex',
              documentId: h,
              operation: 'create',
              data: adminAccessIndex.payload,
              merge: true,
              reason: 'admin_student_onboard_index',
            })
          )
        : []),
    ];

    const replication = await commitPrimaryAndReplicate({
      primaryDb,
      secondaryDb,
      primaryDbId,
      secondaryDbId,
      items: writeItems,
      actorUid: decoded.uid,
    });

    if (hasExplicitProgram) {
      await primaryDb.collection('enrollments').add({
        studentId: studentRef.id,
        studentUid: authUser.uid,
        studentName: fullName,
        schoolId: schoolId || null,
        programId: finalProgramId || null,
        programName: finalProgramName || null,
        selectedProgramIds,
        assignedProgramIds,
        enrolledRootProgramIds,
        deliveryType,
        agreedFee,
        status: 'ACTIVE',
        source: 'admin_onboarding',
        enrolledBy: decoded.uid,
        enrolledAt: now,
        createdAt: now,
        updatedAt: now,
      });
    }

    await primaryDb.collection('activityLogs').add({
      actorId: decoded.uid,
      action: 'ADMIN_STUDENT_ONBOARDED',
      targetId: studentRef.id,
      targetType: 'student',
      schoolId: schoolId || null,
      timestamp: now,
      metadata: {
        username,
        class: className || null,
        parentId: parentId || null,
        programId: finalProgramId || null,
        selectedProgramIds,
        pathwayStatus,
        replicationStatus: replication.replicationStatus,
      },
    });
    // Send branded student welcome email if a real deliverable email was supplied (never stores accessCode in emailDeliveries)
    let welcomeEmailAccepted = false;
    let welcomeEmailStatus: string = 'SKIPPED_NO_EMAIL';
    const emailValidation = validateRecipientEmail(email);
    if (emailValidation.valid && emailValidation.normalized) {
      const welcomeParams = {
        title: 'Welcome to Jaystarbliss Studios Student Portal',
        previewText: `Your student account (@${username}) is ready.`,
        greeting: `Hello ${fullName},`,
        messageLines: [
          'Your Jaystarbliss Studios student portal profile has been provisioned and is ready for learning.',
          'Sign in to the Student Portal using your username and the access credentials provided by your administrator or parent.',
        ],
        highlightBox: {
          title: 'Student Profile Summary',
          items: [
            { label: 'Student Name', value: fullName },
            { label: 'Username', value: `@${username}` },
            ...(schoolName ? [{ label: 'Partner School', value: schoolName }] : []),
            ...(finalProgramName ? [{ label: 'Assigned Track', value: finalProgramName }] : []),
          ],
        },
        cta: {
          text: 'Open Student Portal',
          url: `${RESEND_CONFIG.portalUrl}`,
        },
        footerNote: 'For security, your access code is not included in automated email logs. Contact your administrator if you need it re-issued.',
      };
      const welcomeRes = await sendResendEmail({
        to: emailValidation.normalized,
        subject: 'Welcome to Jaystarbliss Studios — Student Portal Ready',
        html: buildBrandedEmailHtml(welcomeParams),
        text: buildPlainTextEmail(welcomeParams),
        category: 'admission',
        recipientUid: authUser.uid,
        recipientRole: 'student',
        idempotencyKey: `student_onboard_${studentRef.id}`,
        templateKey: 'student_onboard_welcome',
        retryTemplateData: {
          template: 'branded_notice',
          ...welcomeParams,
        },
      }).catch(() => null);
      welcomeEmailAccepted = Boolean(welcomeRes?.accepted);
      welcomeEmailStatus = welcomeRes?.status || 'FAILED';
    }

    return json(201, {
      student: {
        id: studentRef.id,
        fullName,
        username,
        class: className || null,
        schoolId: schoolId || null,
        pathwayStatus,
        portal: '/portal',
      },
      credentials: { username, accessCode, portal: '/portal' },
      welcomeEmailAccepted,
      welcomeEmailStatus,
      replicationStatus: replication.replicationStatus,
      replicationWarning: replication.warning,
    });
  } catch (error) {
    if (createdUid) {
      try {
        await adminAuth.deleteUser(createdUid);
      } catch (rollbackError) {
        console.error('Admin student Auth rollback failed:', rollbackError);
      }
    }
    console.error('Admin student onboarding error:', error);
    return json(500, {
      error: 'Unable to provision the student. No partial account should remain.',
    });
  }
};
