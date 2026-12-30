import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { enforceEntitlementOrLock } from '../../api/_lib/subscription-service';
import {
  buildRescheduleReplacementPayload,
  validateStatusTransitionRequest,
} from '../../api/_lib/schedule-link-planner';
import {
  canTutorAccessScheduleRecord,
  classifyScheduleApiError,
  isUserAccountDisabled,
  normStr,
  resolveScheduleViewerRole,
  type TutorAuthScope,
  type TutorMatchIdentity,
} from '../../api/_lib/class-schedules-core';
import {
  releaseScheduleSlotLocks,
  rescheduleOccurrenceWithConflictSafety,
} from '../../api/_lib/schedule-conflict-service';
import { dispatchScheduleLifecycleNotificationsSafe } from '../../api/_lib/schedule-lifecycle-notifications';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const tokenFrom = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

async function resolveTutorAuthContext(uid: string, decoded: any, user: Record<string, any>): Promise<{
  identity: TutorMatchIdentity;
  scope: TutorAuthScope;
}> {
  const ids = new Set<string>([uid]);
  const names = new Set<string>();
  const emails = new Set<string>();
  const schoolIds = new Set<string>();
  const studentIds = new Set<string>();

  [user.tutorId, user.staffId, user.facultyId, user.firebaseUid].forEach((v) => {
    if (v) ids.add(String(v).trim());
  });
  [user.name, user.fullName, user.displayName].forEach((v) => {
    if (v) names.add(normStr(v));
  });
  [decoded?.email, user.email].forEach((v) => {
    if (v) emails.add(normStr(v));
  });
  [
    user.schoolId,
    ...(Array.isArray(user.schoolIds) ? user.schoolIds : []),
    ...(Array.isArray(user.assignedSchoolIds) ? user.assignedSchoolIds : []),
  ]
    .filter(Boolean)
    .forEach((v) => schoolIds.add(String(v).trim()));
  [
    user.studentId,
    ...(Array.isArray(user.assignedStudentIds) ? user.assignedStudentIds : []),
  ]
    .filter(Boolean)
    .forEach((v) => studentIds.add(String(v).trim()));

  const email = String(user.email || decoded?.email || '').trim();
  if (email) {
    const tutorSnap = await adminDb.collection('tutors').where('email', '==', email).limit(3).get().catch(() => null);
    tutorSnap?.docs.forEach((d) => {
      ids.add(d.id);
      const data = d.data() || {};
      [data.tutorId, data.staffId, data.firebaseUid, data.uid].forEach((v) => {
        if (v) ids.add(String(v).trim());
      });
      if (data.schoolId) schoolIds.add(String(data.schoolId).trim());
      if (Array.isArray(data.schoolIds)) {
        data.schoolIds.forEach((sid: any) => sid && schoolIds.add(String(sid).trim()));
      }
      if (Array.isArray(data.assignedSchoolIds)) {
        data.assignedSchoolIds.forEach((sid: any) => sid && schoolIds.add(String(sid).trim()));
      }
    });
  }

  // Check students / individualStudents directly assigned to this tutor
  const assignmentFields = ['tutorId', 'staffId', 'assignedTutorId', 'assignedStaffId', 'instructorId'];
  for (const field of assignmentFields) {
    const [sSnap, iSnap] = await Promise.all([
      adminDb.collection('students').where(field, '==', uid).limit(200).get().catch(() => null),
      adminDb.collection('individualStudents').where(field, '==', uid).limit(200).get().catch(() => null),
    ]);
    [sSnap, iSnap].forEach((snap) => {
      snap?.docs.forEach((d) => {
        studentIds.add(d.id);
        const data = d.data() || {};
        if (data.schoolId) schoolIds.add(String(data.schoolId).trim());
      });
    });
  }

  return {
    identity: { ids, names, emails },
    scope: { schoolIds, studentIds },
  };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  try {
    const entitlementGuard = await enforceEntitlementOrLock(event);
    if (entitlementGuard.ok === false) return entitlementGuard.response;

    const token = tokenFrom(event);
    if (!token) return json(401, { error: 'Authentication required.', code: 'UNAUTHENTICATED' });
    const decoded = await adminAuth.verifyIdToken(token);
    const userSnap = await adminDb.collection('users').doc(decoded.uid).get();
    const user = userSnap.exists ? userSnap.data() || {} : {};
    if (isUserAccountDisabled(user)) {
      return json(403, { error: 'Account is disabled or suspended.', code: 'ACCOUNT_DISABLED' });
    }

    const viewerRole = resolveScheduleViewerRole(user.role);
    if (viewerRole !== 'TUTOR' && viewerRole !== 'ADMIN') {
      return json(403, { error: 'You are not authorised to change class status.', code: 'ROLE_FORBIDDEN' });
    }

    const body = JSON.parse(event.body || '{}');
    const scheduleId = String(body.scheduleId || '').trim();
    if (!scheduleId) {
      return json(400, { error: 'scheduleId is required.' });
    }

    const scheduleRef = adminDb.collection('classSchedules').doc(scheduleId);
    const scheduleSnap = await scheduleRef.get();
    if (!scheduleSnap.exists) return json(404, { error: 'Class session not found.' });
    const schedule = scheduleSnap.data() || {};

    if (viewerRole === 'TUTOR') {
      const { identity, scope } = await resolveTutorAuthContext(decoded.uid, decoded, user);
      const owns = canTutorAccessScheduleRecord(schedule, identity, scope);
      if (!owns) {
        return json(403, { error: 'This class is not assigned to you.', code: 'FORBIDDEN' });
      }
    }

    const nowDate = new Date();
    const validation = validateStatusTransitionRequest({
      existing: schedule,
      scheduleId,
      status: body.status,
      reason: body.reason,
      newDate: body.newDate ?? body.rescheduledDate,
      newStartTime: body.newStartTime ?? body.rescheduledStartTime,
      newEndTime: body.newEndTime ?? body.rescheduledEndTime,
      newTimeZone: body.newTimeZone ?? body.scheduleTimeZone,
      now: nowDate,
    });

    if (validation.ok === false) {
      return json(validation.statusCode, { error: validation.error });
    }

    if (validation.idempotent) {
      return json(200, {
        ok: true,
        idempotent: true,
        scheduleId,
        status: validation.status,
        ...(validation.replacementId ? { replacementId: validation.replacementId } : {}),
      });
    }

    const actorName = String(
      user.name || user.fullName || user.displayName || decoded.email || 'Authorized Faculty'
    ).trim();
    const actor = { uid: decoded.uid, name: actorName, role: viewerRole };
    const previousStatus = String(schedule.status || 'SCHEDULED').toUpperCase();
    const actorAudit = {
      previousStatus,
      statusUpdatedAt: nowDate,
      statusUpdatedBy: decoded.uid,
      statusUpdatedByName: actorName,
      statusUpdatedByRole: viewerRole,
      updatedAt: nowDate,
      updatedBy: decoded.uid,
    };

    if (validation.status === 'RESCHEDULED') {
      const replacementId = validation.replacementId!;
      const replacementPayload = buildRescheduleReplacementPayload({
        sourceSchedule: schedule,
        sourceId: scheduleId,
        replacementId,
        newDate: validation.newDate!,
        newStartTime: validation.newStartTime!,
        newEndTime: validation.newEndTime!,
        newTimeZone: validation.newTimeZone,
        reason: validation.reason,
        now: nowDate,
      });

      const reschedResult = await rescheduleOccurrenceWithConflictSafety(adminDb, {
        sourceScheduleId: scheduleId,
        sourceRecord: schedule,
        replacementPayload,
        sourceAuditFields: actorAudit,
        reason: validation.reason,
        actor,
      });
      if (!reschedResult.ok) {
        return json(409, {
          error:
            reschedResult.summary ||
            'Target reschedule date/time conflicts with an existing confirmed class.',
          conflictDetected: true,
          conflicts: reschedResult.conflicts,
          preservedActiveBooking: true,
        });
      }
      await dispatchScheduleLifecycleNotificationsSafe({
        schedule: { ...schedule, id: scheduleId, status: 'RESCHEDULED', rescheduledToId: replacementId },
        kind: 'RESCHEDULED',
        reason: validation.reason,
        replacementSummary: `${validation.newDate} ${validation.newStartTime}–${validation.newEndTime} (${validation.newTimeZone || schedule.scheduleTimeZone || 'Africa/Lagos'})`,
        revisionToken: replacementId,
      });

      return json(200, {
        ok: true,
        status: 'RESCHEDULED',
        previousStatus,
        replacementId,
        replacementDate: validation.newDate,
        replacementStartTime: validation.newStartTime,
        replacementEndTime: validation.newEndTime,
      });
    }

    const update: Record<string, unknown> = {
      status: validation.status,
      ...actorAudit,
    };
    if (validation.status === 'ABSENT') update.absenceReason = validation.reason;
    if (validation.status === 'CANCELLED') update.cancellationReason = validation.reason;
    if (validation.status === 'NOT_COMPLETED') {
      update.notCompletedReason = validation.reason;
      update.completionSource = 'TUTOR_OVERRIDE';
    }
    if (validation.status === 'COMPLETED') {
      update.completionSource = 'MANUAL';
      update.completedAt = nowDate;
    }

    if (['CANCELLED', 'ABSENT', 'NOT_COMPLETED'].includes(validation.status)) {
      await releaseScheduleSlotLocks(adminDb, { id: scheduleId, ...schedule });
    }

    await scheduleRef.set(update, { merge: true });
    if (validation.status === 'CANCELLED') {
      await dispatchScheduleLifecycleNotificationsSafe({
        schedule: { ...schedule, id: scheduleId, status: 'CANCELLED' },
        kind: 'CANCELLATION',
        reason: validation.reason,
      });
    }
    return json(200, {
      ok: true,
      scheduleId,
      status: validation.status,
      previousStatus,
    });
  } catch (error) {
    console.error('class-schedule-status error:', error);
    const classified = classifyScheduleApiError(error);
    return json(classified.statusCode, {
      error: classified.message,
      code: classified.code,
    });
  }
};
