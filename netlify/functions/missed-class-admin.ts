import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  applyComplimentaryBillingExtension,
  configureMissedClassAllowanceCap,
  listMissedClassBankForScope,
  markSameWeekMakeUpDelivered,
  reverseOrConvertLedgerEntry,
  scheduleComplimentaryMakeUpMonth,
} from '../../api/_lib/missed-class-service';
import type { AbsenceReasonCode } from '../../api/_lib/missed-class-core';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const ADMIN_ROLES = new Set([
  'ADMIN',
  'SUPER_ADMIN',
  'SUPERADMIN',
  'EDUCATION_ADMIN',
  'FINANCE_ADMIN',
  'SERVICES_ADMIN',
  'OPERATIONS_ADMIN',
  'CONTENT_ADMIN',
  'SUPPORT_ADMIN',
  'DIRECTOR',
  'PROPRIETOR',
]);

const STAFF_ROLES = new Set(['TUTOR', 'STAFF', 'INSTRUCTOR', 'FACULTY', 'TEACHER']);

const extractToken = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

const asStr = (v: unknown) => String(v ?? '').trim();

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);

  try {
    const rawToken = extractToken(event);
    if (!rawToken) return json(401, { error: 'Authentication required.' });

    const decoded = await adminAuth.verifyIdToken(rawToken);
    const uid = decoded.uid;
    const [userSnap, adminSnap] = await Promise.all([
      adminDb.collection('users').doc(uid).get(),
      adminDb.collection('admins').doc(uid).get().catch(() => null),
    ]);

    const userData = userSnap.exists ? userSnap.data() || {} : {};
    const roleUpper = asStr(userData.role || (decoded as any).role).toUpperCase();
    const isAdmin = Boolean(adminSnap?.exists) || ADMIN_ROLES.has(roleUpper);
    const isStaff = STAFF_ROLES.has(roleUpper);
    const isParent = roleUpper === 'PARENT';

    if (event.httpMethod === 'GET') {
      const requestedStudentId = asStr(event.queryStringParameters?.studentId);

      if (isAdmin) {
        const data = await listMissedClassBankForScope(adminDb, {
          isAdmin: !requestedStudentId,
          studentIds: requestedStudentId ? [requestedStudentId] : undefined,
        });
        return json(200, { ok: true, ...data });
      }

      if (isStaff) {
        const data = await listMissedClassBankForScope(adminDb, {
          tutorId: uid,
          studentIds: requestedStudentId ? [requestedStudentId] : undefined,
        });
        return json(200, { ok: true, ...data });
      }

      if (isParent) {
        const childIds = new Set<string>();
        const [sSnap, iSnap, eSnap] = await Promise.all([
          adminDb.collection('students').where('parentId', '==', uid).limit(50).get().catch(() => null),
          adminDb.collection('individualStudents').where('parentId', '==', uid).limit(50).get().catch(() => null),
          adminDb.collection('programme_enrollments').where('parentId', '==', uid).limit(50).get().catch(() => null),
        ]);
        sSnap?.docs?.forEach((d) => childIds.add(d.id));
        iSnap?.docs?.forEach((d) => childIds.add(d.id));
        eSnap?.docs?.forEach((d) => {
          const ed = d.data() || {};
          if (ed.studentId) childIds.add(asStr(ed.studentId));
          if (ed.studentDocId) childIds.add(asStr(ed.studentDocId));
        });
        const scopedIds =
          requestedStudentId && childIds.has(requestedStudentId)
            ? [requestedStudentId]
            : Array.from(childIds);
        const data = await listMissedClassBankForScope(adminDb, {
          parentId: uid,
          studentIds: scopedIds,
        });
        return json(200, { ok: true, ...data });
      }

      // Student / Independent scholar
      const ownIds = new Set<string>([uid]);
      if (userData.studentDocId) ownIds.add(asStr(userData.studentDocId));
      if (userData.studentId) ownIds.add(asStr(userData.studentId));
      const [sSnap, iSnap] = await Promise.all([
        adminDb.collection('students').where('firebaseUid', '==', uid).limit(10).get().catch(() => null),
        adminDb.collection('individualStudents').where('firebaseUid', '==', uid).limit(10).get().catch(() => null),
      ]);
      sSnap?.docs?.forEach((d) => ownIds.add(d.id));
      iSnap?.docs?.forEach((d) => ownIds.add(d.id));

      const data = await listMissedClassBankForScope(adminDb, {
        studentIds: Array.from(ownIds),
      });
      return json(200, { ok: true, ...data });
    }

    if (event.httpMethod !== 'POST') {
      return json(405, { error: 'Method not allowed.' });
    }

    const body = JSON.parse(event.body || '{}');
    const action = asStr(body.action).toLowerCase();
    const actor = {
      uid,
      name: asStr(userData.fullName || userData.name || decoded.email || 'Staff'),
      role: roleUpper || (isAdmin ? 'ADMIN' : 'STAFF'),
    };

    if (action === 'mark_same_week_delivered') {
      if (!isAdmin && !isStaff) {
        return json(403, { error: 'Only administrators or assigned tutors may record same-week make-up delivery.' });
      }
      const entryId = asStr(body.entryId);
      if (!entryId) return json(400, { error: 'entryId is required.' });
      const res = await markSameWeekMakeUpDelivered(adminDb, {
        entryId,
        replacementDateKey: body.replacementDateKey ? asStr(body.replacementDateKey) : null,
        startTime: body.startTime ? asStr(body.startTime) : null,
        endTime: body.endTime ? asStr(body.endTime) : null,
        tutorId: body.tutorId ? asStr(body.tutorId) : null,
        tutorName: body.tutorName ? asStr(body.tutorName) : null,
        meetingLink: body.meetingLink ? asStr(body.meetingLink) : null,
        allowOutOfWeekOverride: isAdmin && Boolean(body.allowOutOfWeekOverride),
        reason: body.reason ? asStr(body.reason) : undefined,
        actor,
      });
      return json(200, { ok: true, ...res });
    }

    if (!isAdmin) {
      return json(403, { error: 'Administrator privileges are required for this Missed Class Bank action.' });
    }

    if (action === 'configure_allowance') {
      const allowanceId = asStr(body.allowanceId);
      if (!allowanceId) return json(400, { error: 'allowanceId is required.' });
      const rawOverride = body.annualAllowanceCapOverride;
      const parsed =
        rawOverride === null || rawOverride === '' || rawOverride === undefined
          ? null
          : Number(rawOverride);
      if (parsed !== null && (!Number.isFinite(parsed) || parsed < 1 || parsed > 100)) {
        return json(400, { error: 'Annual allowance cap override must be between 1 and 100 sessions.' });
      }
      const res = await configureMissedClassAllowanceCap(adminDb, {
        allowanceId,
        annualAllowanceCapOverride: parsed,
        reason: asStr(body.reason) || 'Administrator cap update',
        actor,
      });
      return json(200, { ok: true, ...res });
    }

    if (action === 'reverse_or_convert_entry') {
      const entryId = asStr(body.entryId);
      const operation = asStr(body.operation).toUpperCase() === 'CONVERT' ? 'CONVERT' : 'REVERSE';
      const reason = asStr(body.reason);
      if (!entryId || !reason) {
        return json(400, { error: 'entryId and an audit reason are required.' });
      }
      const res = await reverseOrConvertLedgerEntry(adminDb, {
        entryId,
        operation,
        absenceReasonCode: body.absenceReasonCode ? (asStr(body.absenceReasonCode) as AbsenceReasonCode) : undefined,
        forceEligible: Boolean(body.forceEligible),
        reason,
        actor,
      });
      return json(200, { ok: true, ...res });
    }

    if (action === 'schedule_complimentary_makeup') {
      const awardId = asStr(body.awardId);
      const startDate = asStr(body.startDate);
      const startTime = asStr(body.startTime);
      const endTime = asStr(body.endTime);
      if (!awardId || !startDate || !startTime || !endTime) {
        return json(400, { error: 'awardId, startDate, startTime, and endTime are required.' });
      }
      const res = await scheduleComplimentaryMakeUpMonth(adminDb, {
        awardId,
        startDate,
        startTime,
        endTime,
        selectedDays: Array.isArray(body.selectedDays) ? body.selectedDays.map(String) : undefined,
        weeks: body.weeks ? Number(body.weeks) : 4,
        tutorId: body.tutorId ? asStr(body.tutorId) : undefined,
        tutorName: body.tutorName ? asStr(body.tutorName) : undefined,
        meetingLink: body.meetingLink ? asStr(body.meetingLink) : undefined,
        deliveryMode: body.deliveryMode === 'physical' ? 'physical' : 'online',
        locationRoom: body.locationRoom ? asStr(body.locationRoom) : undefined,
        scheduleTimeZone: body.scheduleTimeZone ? asStr(body.scheduleTimeZone) : undefined,
        actor,
      });
      return json(200, { ok: true, ...res });
    }

    if (action === 'apply_billing_extension') {
      const awardId = asStr(body.awardId);
      if (!awardId) return json(400, { error: 'awardId is required.' });
      const res = await applyComplimentaryBillingExtension(adminDb, {
        awardId,
        subscriptionId: body.subscriptionId ? asStr(body.subscriptionId) : null,
        reason: body.reason ? asStr(body.reason) : undefined,
        actor,
      });
      return json(200, { ok: true, ...res });
    }

    return json(400, { error: `Unknown Missed Class Bank action "${action}".` });
  } catch (err: any) {
    console.error('missed-class-admin error:', err);
    return json(400, { error: err?.message || 'Unable to process Missed Class Bank request.' });
  }
};
