import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import {
  createPortalNotification,
  sendActionableNotificationEmail,
  sendParentEnrollmentStatusEmail,
} from '../../api/_lib/email';
import {
  doesStudentDocBelongToParentStrict,
  isSchoolStudentRecord,
} from '../../api/_lib/billing-responsibility';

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
const blocked = (value: unknown) => ['SUSPENDED', 'BANNED', 'DISABLED'].includes(String(value || 'ACTIVE').toUpperCase());

export const handler: Handler = async event => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  try {
    const token = bearer(event);
    if (!token) return json(401, { error: 'Authentication required.' });
    const decoded = await adminAuth.verifyIdToken(token);
    let body: any = {};
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Invalid request payload.' }); }

    const actorSnap = await adminDb.collection('users').doc(decoded.uid).get();
    if (!actorSnap.exists) return json(403, { error: 'Portal profile not found.' });
    const parent = actorSnap.data() || {};
    const role = String(parent.role || '').trim().toLowerCase();

    // Admin-authenticated action: notify parent of approval or rejection decision
    if (body.action === 'notify_decision') {
      const adminRoleSet = new Set([
        'admin', 'super_admin', 'superadmin', 'education_admin', 'finance_admin',
        'operations_admin', 'support_admin', 'director',
      ]);
      if (!adminRoleSet.has(role) || blocked(parent.accountStatus || parent.status)) {
        return json(403, { error: 'Only an active administrator can send enrollment decision notices.' });
      }
      const requestId = clean(body.requestId, 160);
      const decisionStatus = String(body.status || '').toLowerCase() === 'rejected' ? 'rejected' : 'approved';
      const notes = clean(body.notes, 600);
      if (!requestId) return json(400, { error: 'Enrollment request ID is required.' });

      const reqSnap = await adminDb.collection('enrollment_requests').doc(requestId).get();
      if (!reqSnap.exists) return json(404, { error: 'Enrollment request not found.' });
      const reqData = reqSnap.data() || {};
      const parentUid = clean(reqData.parentId, 160);
      let parentEmail = clean(reqData.parentEmail, 160).toLowerCase();
      let parentName = clean(reqData.parentName, 160) || 'Parent / Guardian';

      if (parentUid) {
        const pUserSnap = await adminDb.collection('users').doc(parentUid).get().catch(() => null);
        if (pUserSnap?.exists) {
          const pu = pUserSnap.data() || {};
          if (!parentEmail && pu.email) parentEmail = clean(pu.email, 160).toLowerCase();
          if (parentName === 'Parent / Guardian') parentName = clean(pu.fullName || pu.name || parentName, 160);
        }
      }

      const studentName = clean(reqData.studentName || 'your child', 160);
      const planName = clean(reqData.programTitle || reqData.plan || 'Jaystarbliss Programme', 200);
      const portalPath = decisionStatus === 'approved' ? '/portal/parent/payments' : '/portal/parent';

      let notifId: string | undefined;
      if (parentUid) {
        const pNotif = await createPortalNotification({
          recipientId: parentUid,
          title:
            decisionStatus === 'approved'
              ? `Enrollment Approved: ${studentName}`
              : `Enrollment Update: ${studentName}`,
          message:
            decisionStatus === 'approved'
              ? `Great news! ${studentName}'s enrollment for ${planName} has been approved. Open your Parent Portal to review next steps and billing.`
              : `Your enrollment request for ${studentName} (${planName}) was not approved at this time.${notes ? ` Note: ${notes}` : ''}`,
          type: decisionStatus === 'approved' ? 'ENROLLMENT_APPROVED' : 'ENROLLMENT_REJECTED',
          sendEmail: false,
          actionUrl: portalPath,
          actionText: decisionStatus === 'approved' ? 'Open Parent Portal' : 'View Portal',
          data: { requestId, status: decisionStatus, studentName, planName },
        }).catch(() => null);
        notifId = pNotif?.notificationId || undefined;
      }

      let emailRes: any = null;
      if (parentEmail) {
        emailRes = await sendParentEnrollmentStatusEmail({
          to: parentEmail,
          parentName,
          parentUid: parentUid || undefined,
          studentName,
          programName: planName,
          requestId,
          status: decisionStatus,
          reason: notes || undefined,
          portalPath,
          notificationId: notifId,
          idempotencyKey: `parent_enr_${decisionStatus}_${requestId}`,
        }).catch(() => null);
      }

      return json(200, {
        ok: true,
        status: decisionStatus,
        emailAccepted: Boolean(emailRes?.accepted),
        emailStatus: emailRes?.status || 'SKIPPED_NO_EMAIL',
        deliveryId: emailRes?.deliveryId || null,
      });
    }

    if (role !== 'parent' || blocked(parent.accountStatus || parent.status)) return json(403, { error: 'Only an active parent account can submit an enrollment request.' });
    const notifyGlobalAdmins = async (requestId: string, record: any) => {
      try {
        const users = await adminDb
          .collection('users')
          .where('role', 'in', ['admin', 'ADMIN', 'super_admin', 'SUPER_ADMIN', 'superadmin', 'SUPERADMIN'])
          .limit(30)
          .get();
        const admins = users.docs;
        const actionPath = '/admin/approvals?tab=enrollments';
        const message = String(record.parentName || 'A parent') + ' requested course enrollment for ' + String(record.studentName || 'a student') + (record.plan ? ' (' + String(record.plan) + ')' : '') + '.';
        const batch = adminDb.batch();
        for (const admin of admins) {
          const notification = adminDb.collection('notifications').doc('parent-enrollment-' + requestId + '-' + admin.id);
          batch.set(notification, {
            recipientId: admin.id,
            recipientType: 'specific_user',
            type: 'registration',
            priority: 'high',
            title: 'New parent course enrollment request',
            message,
            link: actionPath,
            actionUrl: actionPath,
            linkText: 'Review Enrollment',
            actionText: 'Review Enrollment',
            enrollmentRequestId: requestId,
            studentName: String(record.studentName || ''),
            plan: String(record.plan || ''),
            parentId: decoded.uid,
            readBy: [],
            read: false,
            timestamp: FieldValue.serverTimestamp(),
            createdAt: FieldValue.serverTimestamp(),
            senderName: 'Jaystarbliss Central',
            senderRole: 'System'
          });
        }
        if (admins.length) await batch.commit();

        await sendActionableNotificationEmail({
          title: 'New Parent Course Enrollment Request',
          message,
          category: 'Parent Course Enrollment',
          priority: 'high',
          details: [
            { label: 'Parent', value: String(record.parentName || record.parentEmail || 'Parent') },
            { label: 'Student', value: String(record.studentName || '—') },
            { label: 'Programme / Plan', value: String(record.plan || '—') },
          ],
          actionPath,
          actionText: 'Review Enrollment Request',
          notifyPlatformAdmins: true,
          replyTo: String(record.parentEmail || '') || undefined,
        }).catch((err) => console.warn('Parent enrollment email alert warning:', err));
      } catch (notificationError) {
        console.warn('Admin enrollment notification failed:', notificationError);
      }
    };
    if (body.action === 'notify_only') {
      const requestId = clean(body.requestId, 160);
      if (!requestId) return json(400, { error: 'Enrollment request ID is required.' });
      const requestSnap = await adminDb.collection('enrollment_requests').doc(requestId).get();
      if (!requestSnap.exists || String(requestSnap.data()?.parentId || '') !== decoded.uid) return json(404, { error: 'Enrollment request not found.' });
      await notifyGlobalAdmins(requestId, requestSnap.data() || {});
      return json(200, { ok: true });
    }
    const studentId = clean(body.studentId, 160);
    const programId = clean(body.programId, 160);
    const programSlug = clean(body.programSlug, 160);
    const programTitle = clean(body.programTitle, 200);
    const programBreadcrumb = clean(body.programBreadcrumb, 300);
    const notes = clean(body.notes, 1000);
    const parentEmailNorm = clean(parent.email || decoded.email || '', 160).toLowerCase();

    let studentName = clean(body.studentName);
    let studentAge = clean(body.studentAge, 40);
    let studentClass = clean(body.studentClass, 80);

    let verifiedChild: Record<string, any> | null = null;
    // If enrolling an existing linked child, STRICTLY verify parent-child relationship server-side
    if (studentId) {
      const [parentProfileSnap] = await Promise.all([
        adminDb.collection('parents').doc(decoded.uid).get().catch(() => null),
      ]);
      const explicitChildIds = new Set<string>();
      for (const source of [parent, parentProfileSnap?.exists ? parentProfileSnap.data() : null]) {
        if (!source) continue;
        const arr = [
          ...(Array.isArray(source.children) ? source.children : []),
          ...(Array.isArray(source.linkedStudentIds) ? source.linkedStudentIds : []),
          ...(Array.isArray(source.studentIds) ? source.studentIds : []),
        ];
        arr.forEach((item: any) => {
          const cid = String(item && typeof item === 'object' ? item.id || item.studentId : item || '').trim();
          if (cid) explicitChildIds.add(cid);
        });
      }

      for (const colName of ['individualStudents', 'students']) {
        const snap = await adminDb.collection(colName).doc(studentId).get().catch(() => null);
        if (!snap?.exists) continue;
        const sData = snap.data() || {};
        const isLinked = doesStudentDocBelongToParentStrict(sData, decoded.uid);
        if (!isLinked) {
          return json(403, {
            code: 'CHILD_NOT_LINKED_TO_PARENT',
            error: 'You can only submit programme enrolments for children verified as linked to your parent account.',
          });
        }
        verifiedChild = { id: snap.id, ...sData };
        break;
      }

      if (!verifiedChild) {
        return json(404, {
          code: 'LINKED_CHILD_NOT_FOUND',
          error: 'The selected child profile could not be found on your parent account.',
        });
      }

      studentName = clean(verifiedChild.fullName || verifiedChild.studentName || verifiedChild.name || studentName);
      studentClass = clean(verifiedChild.class || verifiedChild.grade || verifiedChild.classLevel || studentClass, 80);
      studentAge = clean(studentAge || verifiedChild.age || studentClass || 'Linked Learner', 40);
    }

    const selectedProgramIds = Array.isArray(body.selectedProgramIds)
      ? body.selectedProgramIds.map((id: unknown) => clean(id, 160)).filter(Boolean)
      : programId
      ? [programId]
      : [];
    const programPaths = Array.isArray(body.programPaths)
      ? body.programPaths.map((p: unknown) => clean(p, 240)).filter(Boolean)
      : programBreadcrumb
      ? [programBreadcrumb]
      : [];
    const deliveryType = clean(body.deliveryType || 'PUBLIC_GROUP', 60);
    const plan = clean(body.plan || programTitle || programPaths[0] || '', 180);
    const subjects = Array.isArray(body.subjects)
      ? body.subjects.map((subject: unknown) => clean(subject, 80)).filter(Boolean).slice(0, 12)
      : programPaths.slice(0, 12);

    if (!studentName || (!studentId && !studentAge) || (!plan && selectedProgramIds.length === 0)) {
      return json(400, { error: 'Student details and at least one selected programme or sub-programme are required.' });
    }

    // Prevent accidental duplicate active/pending requests for the same parent + child + programme
    if (studentId && (programId || selectedProgramIds.length === 1)) {
      const targetProgId = programId || selectedProgramIds[0];
      const existingSnap = await adminDb
        .collection('enrollment_requests')
        .where('parentId', '==', decoded.uid)
        .limit(100)
        .get()
        .catch(() => ({ docs: [] as any[] }));
      const duplicate = existingSnap.docs.find((d) => {
        const data = d.data() || {};
        const statusNorm = String(data.status || 'pending').toLowerCase();
        if (['rejected', 'cancelled', 'declined'].includes(statusNorm)) return false;
        const sameChild = String(data.studentId || '') === studentId;
        const sameProg =
          String(data.programId || '') === targetProgId ||
          (Array.isArray(data.selectedProgramIds) && data.selectedProgramIds.includes(targetProgId));
        return sameChild && sameProg;
      });
      if (duplicate) {
        return json(200, {
          alreadyExists: true,
          request: { id: duplicate.id, ...(duplicate.data() || {}) },
        });
      }
    }

    const now = new Date();
    const ref = adminDb.collection('enrollment_requests').doc();
    const record = {
      ...(studentId ? { studentId } : {}),
      studentName,
      studentAge: studentAge || studentClass || 'Linked Learner',
      ...(studentClass ? { studentClass } : {}),
      ...(programId ? { programId } : {}),
      ...(programSlug ? { programSlug } : {}),
      ...(programTitle ? { programTitle } : {}),
      ...(programBreadcrumb ? { programBreadcrumb } : {}),
      plan: plan || 'Pending Programme Confirmation',
      selectedProgramIds,
      assignedTrackIds: selectedProgramIds,
      programPaths,
      deliveryType,
      subjects,
      ...(notes ? { notes } : {}),
      parentId: decoded.uid,
      parentEmail: parentEmailNorm,
      parentName: clean(parent.name || parent.displayName || '', 160),
      ...(verifiedChild && isSchoolStudentRecord(verifiedChild)
        ? {
            affiliatedSchoolId: clean(verifiedChild.schoolId || '', 120) || null,
            affiliatedSchoolName: clean(verifiedChild.schoolName || '', 160) || null,
            isLinkedSchoolStudent: true,
          }
        : {}),
      billingResponsibility: 'PARENT_FUNDED',
      parentSelected: true,
      enrolledByParent: true,
      paymentStatus: 'UNPAID',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      source: clean(body.source || 'parent_portal', 60),
    };

    await ref.set(record);
    await adminDb.collection('activityLogs').add({
      actorId: decoded.uid,
      action: 'PARENT_ENROLLMENT_REQUEST_CREATED',
      targetId: ref.id,
      targetType: 'enrollment_request',
      timestamp: now,
      metadata: { studentId: studentId || null, studentName, plan, selectedProgramIds, subjects },
    });
    await notifyGlobalAdmins(ref.id, record);

    if (parentEmailNorm) {
      await sendParentEnrollmentStatusEmail({
        to: parentEmailNorm,
        parentName: clean(parent.fullName || parent.name || parent.displayName || 'Parent / Guardian', 160),
        parentUid: decoded.uid,
        studentName,
        programName: plan || 'Jaystarbliss Programme',
        requestId: ref.id,
        status: 'submitted',
        portalPath: '/portal/parent',
        idempotencyKey: `parent_enr_submitted_${ref.id}`,
      }).catch((err) => console.warn('Parent enrollment confirmation email warning:', err));
    }

    return json(201, { alreadyExists: false, request: { id: ref.id, ...record } });
  } catch (error) {
    console.error('Parent enrollment request error:', error);
    return json(500, { error: 'Unable to submit the enrollment request.' });
  }
};
