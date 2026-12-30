import { adminDb } from './firebase-admin.ts';
import {
  ORG_DEFAULT_TIME_ZONE,
  isValidIanaTimeZone,
  resolveEffectiveTimeZone,
} from './timezone-core.ts';
import {
  sendScheduleLifecycleNotificationEmail,
  type ScheduleLifecycleRecipient,
} from './email.ts';
import { validateDeliverableRecipientEmail } from './email-recipient-resolver.ts';
import type { ScheduleNotificationKind } from './schedule-notification-helper.ts';

const asStr = (v: unknown) => String(v ?? '').trim();

async function getOrgDefaultTimeZone(): Promise<string> {
  try {
    const gs = await adminDb.collection('settings').doc('global').get();
    const raw = gs.exists ? gs.data()?.defaultSchedulingTimeZone : null;
    return isValidIanaTimeZone(raw) ? String(raw).trim() : ORG_DEFAULT_TIME_ZONE;
  } catch {
    return ORG_DEFAULT_TIME_ZONE;
  }
}

async function resolveUserTimeZone(
  record: Record<string, any> | null | undefined,
  orgDefaultTz: string
): Promise<string> {
  if (!record) return orgDefaultTz;
  return resolveEffectiveTimeZone({
    userTimeZone: record.timeZone || null,
    adminAssignedTimeZone: record.adminAssignedTimeZone || null,
    adminEnforcedTimeZone: record.adminEnforcedTimeZone ?? null,
    allowBrowserFallback: false,
    orgDefaultTimeZone: orgDefaultTz,
  }).timeZone;
}

export async function resolveParticipantsForSchedule(
  schedule: Record<string, any>,
  orgDefaultTz?: string
): Promise<ScheduleLifecycleRecipient[]> {
  const defaultTz = orgDefaultTz || (await getOrgDefaultTimeZone());
  const recipients: ScheduleLifecycleRecipient[] = [];
  const seen = new Set<string>();

  const pushRecipient = (r: ScheduleLifecycleRecipient) => {
    const key = asStr(r.uid || r.email).toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    recipients.push(r);
  };

  // Tutor
  const tutorId = asStr(schedule.tutorId);
  if (tutorId) {
    const tUserSnap = await adminDb.collection('users').doc(tutorId).get().catch(() => null);
    const tUser = tUserSnap?.exists ? (tUserSnap.data() || {}) : null;
    let tEmail = asStr(schedule.tutorEmail || tUser?.email);
    let tTz = await resolveUserTimeZone(tUser, defaultTz);
    if (!tUser) {
      const tDocSnap = await adminDb.collection('tutors').doc(tutorId).get().catch(() => null);
      if (tDocSnap?.exists) {
        const td = tDocSnap.data() || {};
        if (!tEmail) tEmail = asStr(td.email);
        tTz = await resolveUserTimeZone(td, defaultTz);
      }
    }
    const emailCheck = validateDeliverableRecipientEmail(tEmail);
    pushRecipient({
      uid: tutorId,
      name: asStr(schedule.tutorName || tUser?.fullName || tUser?.name || 'Assigned Tutor'),
      email: emailCheck.valid ? emailCheck.normalized : null,
      role: 'tutor',
      timeZone: tTz,
      portalPath: '/portal/staff',
    });
  }

  const targetUpper = asStr(schedule.targetType).toUpperCase();
  const isSchoolCohort = targetUpper === 'SCHOOL' || targetUpper === 'GROUP' || targetUpper === 'COHORT';

  if (!isSchoolCohort) {
    const studentId = asStr(schedule.studentId);
    const parentId = asStr(schedule.parentId);
    let studentDoc: Record<string, any> | null = null;
    if (studentId) {
      for (const col of ['individualStudents', 'students', 'users']) {
        const snap = await adminDb.collection(col).doc(studentId).get().catch(() => null);
        if (snap?.exists) {
          studentDoc = { id: snap.id, ...(snap.data() || {}) };
          break;
        }
      }
    }

    const numericAge = Number(studentDoc?.age);
    const isMinor =
      Boolean(studentDoc?.isMinor || studentDoc?.minor) ||
      (Number.isFinite(numericAge) && numericAge > 0 && numericAge < 18) ||
      Boolean(parentId || schedule.parentEmail);

    if (parentId || schedule.parentEmail || studentDoc?.guardianEmail || studentDoc?.parentEmail) {
      const pSnap = parentId ? await adminDb.collection('users').doc(parentId).get().catch(() => null) : null;
      const pUser = pSnap?.exists ? (pSnap.data() || {}) : null;
      const pEmailRaw = asStr(
        pUser?.verifiedProfileEmail ||
          pUser?.email ||
          schedule.parentEmail ||
          studentDoc?.guardianEmail ||
          studentDoc?.parentEmail
      );
      const pCheck = validateDeliverableRecipientEmail(pEmailRaw);
      const pTz = await resolveUserTimeZone(pUser || studentDoc, defaultTz);
      pushRecipient({
        uid: parentId || null,
        name: asStr(schedule.parentName || pUser?.fullName || pUser?.name || studentDoc?.parentName || 'Parent / Guardian'),
        email: pCheck.valid ? pCheck.normalized : null,
        role: 'parent',
        timeZone: pTz,
        portalPath: '/portal/parent',
      });
    }

    if (studentId) {
      const stuUid = asStr(studentDoc?.uid || studentId);
      const sUserSnap = stuUid ? await adminDb.collection('users').doc(stuUid).get().catch(() => null) : null;
      const sUser = sUserSnap?.exists ? (sUserSnap.data() || {}) : null;
      const sEmailRaw = asStr(
        sUser?.verifiedProfileEmail ||
          studentDoc?.verifiedContactEmail ||
          studentDoc?.email ||
          schedule.studentEmail
      );
      const sCheck = validateDeliverableRecipientEmail(sEmailRaw);
      const sTz = await resolveUserTimeZone(sUser || studentDoc, defaultTz);
      pushRecipient({
        uid: stuUid || null,
        name: asStr(schedule.studentName || studentDoc?.fullName || studentDoc?.name || 'Student'),
        email: !isMinor && sCheck.valid ? sCheck.normalized : null,
        role: 'student',
        timeZone: sTz,
        portalPath: '/portal/student',
      });
    }
  } else if (schedule.schoolId) {
    const schoolId = asStr(schedule.schoolId);
    const schoolSnap = await adminDb.collection('schools').doc(schoolId).get().catch(() => null);
    if (schoolSnap?.exists) {
      const sd = schoolSnap.data() || {};
      const emailCheck = validateDeliverableRecipientEmail(sd.contactEmail || sd.email);
      const sTz = await resolveUserTimeZone(sd, defaultTz);
      pushRecipient({
        uid: asStr(sd.adminUid || sd.uid) || null,
        name: asStr(sd.name || schedule.schoolName || 'School Administrator'),
        email: emailCheck.valid ? emailCheck.normalized : null,
        role: 'school',
        timeZone: sTz,
        portalPath: '/portal/school',
      });
    }
  }

  return recipients;
}

/**
 * Non-fatal dispatcher for Workstream H schedule lifecycle notifications
 * (`CONFIRMATION`, `CANCELLATION`, `RESCHEDULED`, `TIME_ANCHOR_SHIFT`).
 */
export async function dispatchScheduleLifecycleNotificationsSafe(params: {
  schedule: Record<string, any>;
  kind: ScheduleNotificationKind;
  reason?: string;
  replacementSummary?: string;
  revisionToken?: string;
}): Promise<void> {
  try {
    const recipients = await resolveParticipantsForSchedule(params.schedule);
    if (recipients.length === 0) return;
    await sendScheduleLifecycleNotificationEmail({
      schedule: params.schedule,
      kind: params.kind,
      recipients,
      reason: params.reason,
      replacementSummary: params.replacementSummary,
      revisionToken: params.revisionToken,
    });
  } catch (err) {
    console.warn('[ScheduleLifecycleNotifications] Non-fatal dispatch warning:', err);
  }
}
