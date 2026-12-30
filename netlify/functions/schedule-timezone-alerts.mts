import type { Config, Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  ORG_DEFAULT_TIME_ZONE,
  isValidIanaTimeZone,
  resolveEffectiveTimeZone,
} from '../../api/_lib/timezone-core';
import { detectUpcomingDstShiftForRecipient } from '../../api/_lib/dst-alert-core';
import {
  createPortalNotification,
  sendClassTimezoneAdjustmentEmail,
} from '../../api/_lib/email';
import { validateDeliverableRecipientEmail } from '../../api/_lib/email-recipient-resolver';
import { isUserAccountDisabled, resolveScheduleViewerRole } from '../../api/_lib/class-schedules-core';

export const config: Config = {
  schedule: '0 6 * * *',
};

const asStr = (v: unknown) => String(v ?? '').trim();

interface ParticipantTarget {
  recipientKey: string;
  uid: string | null;
  role: 'parent' | 'student' | 'tutor' | 'school';
  name: string;
  email: string | null;
  timeZone: string;
  portalPath: string;
}

async function loadUserRecord(uid: string | null | undefined) {
  const clean = asStr(uid);
  if (!clean) return null;
  const snap = await adminDb.collection('users').doc(clean).get().catch(() => null);
  return snap?.exists ? { id: snap.id, ...(snap.data() || {}) } as Record<string, any> : null;
}

async function resolveParticipantTimeZone(record: Record<string, any> | null, orgDefaultTz: string): Promise<string> {
  if (!record) return orgDefaultTz;
  return resolveEffectiveTimeZone({
    userTimeZone: record.timeZone || null,
    adminAssignedTimeZone: record.adminAssignedTimeZone || null,
    adminEnforcedTimeZone: record.adminEnforcedTimeZone ?? null,
    allowBrowserFallback: false,
    orgDefaultTimeZone: orgDefaultTz,
  }).timeZone;
}

async function collectSeriesParticipants(
  sampleSchedule: Record<string, any>,
  orgDefaultTz: string
): Promise<ParticipantTarget[]> {
  const targets: ParticipantTarget[] = [];
  const seen = new Set<string>();

  const pushTarget = (t: ParticipantTarget) => {
    const key = t.recipientKey.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    targets.push(t);
  };

  // 1. Tutor participant
  const tutorUid = asStr(sampleSchedule.tutorId);
  if (tutorUid) {
    const tutorUser = await loadUserRecord(tutorUid);
    let tutorEmail = asStr(sampleSchedule.tutorEmail || tutorUser?.email);
    let tutorTz = await resolveParticipantTimeZone(tutorUser, orgDefaultTz);
    if (!tutorUser) {
      const tSnap = await adminDb.collection('tutors').doc(tutorUid).get().catch(() => null);
      if (tSnap?.exists) {
        const td = tSnap.data() || {};
        if (!tutorEmail) tutorEmail = asStr(td.email);
        tutorTz = await resolveParticipantTimeZone(td, orgDefaultTz);
      }
    }
    const emailCheck = validateDeliverableRecipientEmail(tutorEmail);
    pushTarget({
      recipientKey: `tutor_${tutorUid}`,
      uid: tutorUid,
      role: 'tutor',
      name: asStr(sampleSchedule.tutorName || tutorUser?.fullName || tutorUser?.name || 'Assigned Tutor'),
      email: emailCheck.valid ? emailCheck.normalized : null,
      timeZone: tutorTz,
      portalPath: '/portal/staff',
    });
  }

  // 2. Private / Parent-linked student + minor-aware guardian
  const targetType = asStr(sampleSchedule.targetType).toUpperCase();
  if (targetType !== 'SCHOOL' && targetType !== 'GROUP') {
    const studentId = asStr(sampleSchedule.studentId);
    const parentId = asStr(sampleSchedule.parentId);
    let studentDoc: Record<string, any> | null = null;
    if (studentId) {
      for (const col of ['individualStudents', 'students', 'users']) {
        const sSnap = await adminDb.collection(col).doc(studentId).get().catch(() => null);
        if (sSnap?.exists) {
          studentDoc = { id: sSnap.id, ...(sSnap.data() || {}) };
          break;
        }
      }
    }

    const numericAge = Number(studentDoc?.age);
    const isMinor =
      Boolean(studentDoc?.isMinor || studentDoc?.minor) ||
      (Number.isFinite(numericAge) && numericAge > 0 && numericAge < 18) ||
      Boolean(parentId || sampleSchedule.parentEmail);

    if (parentId || sampleSchedule.parentEmail || studentDoc?.parentEmail || studentDoc?.guardianEmail) {
      const parentUser = await loadUserRecord(parentId);
      const rawParentEmail = asStr(
        parentUser?.verifiedProfileEmail ||
          parentUser?.email ||
          sampleSchedule.parentEmail ||
          studentDoc?.guardianEmail ||
          studentDoc?.parentEmail
      );
      const parentEmailCheck = validateDeliverableRecipientEmail(rawParentEmail);
      const parentTz = await resolveParticipantTimeZone(parentUser || studentDoc, orgDefaultTz);
      pushTarget({
        recipientKey: parentId ? `parent_${parentId}` : `parent_${rawParentEmail}`,
        uid: parentId || null,
        role: 'parent',
        name: asStr(
          sampleSchedule.parentName ||
            parentUser?.fullName ||
            parentUser?.name ||
            studentDoc?.parentName ||
            'Parent / Guardian'
        ),
        email: parentEmailCheck.valid ? parentEmailCheck.normalized : null,
        timeZone: parentTz,
        portalPath: '/portal/parent',
      });
    }

    if (studentId) {
      const studentUser = studentDoc?.uid ? await loadUserRecord(studentDoc.uid) : await loadUserRecord(studentId);
      const studentTz = await resolveParticipantTimeZone(studentUser || studentDoc, orgDefaultTz);
      const rawStuEmail = asStr(
        studentUser?.verifiedProfileEmail ||
          studentDoc?.verifiedContactEmail ||
          studentDoc?.email ||
          sampleSchedule.studentEmail
      );
      const stuEmailCheck = validateDeliverableRecipientEmail(rawStuEmail);
      // For minors with a parent/guardian email, keep portal alert on student profile and send email only if not synthetic and not minor-suppressed
      const sendEmailToStudent = !isMinor && stuEmailCheck.valid;
      pushTarget({
        recipientKey: `student_${studentId}`,
        uid: asStr(studentUser?.id || studentDoc?.uid || studentId) || null,
        role: 'student',
        name: asStr(sampleSchedule.studentName || studentDoc?.fullName || studentDoc?.name || 'Learner'),
        email: sendEmailToStudent ? stuEmailCheck.normalized : null,
        timeZone: studentTz,
        portalPath: '/portal/student',
      });
    }
  } else if (sampleSchedule.schoolId) {
    // 3. School cohort admin contact
    const schoolId = asStr(sampleSchedule.schoolId);
    const schoolSnap = await adminDb.collection('schools').doc(schoolId).get().catch(() => null);
    if (schoolSnap?.exists) {
      const sData = schoolSnap.data() || {};
      const sEmailCheck = validateDeliverableRecipientEmail(sData.contactEmail || sData.email);
      const sTz = await resolveParticipantTimeZone(sData, orgDefaultTz);
      pushTarget({
        recipientKey: `school_${schoolId}`,
        uid: asStr(sData.adminUid || sData.uid) || null,
        role: 'school',
        name: asStr(sData.name || sampleSchedule.schoolName || 'School Administrator'),
        email: sEmailCheck.valid ? sEmailCheck.normalized : null,
        timeZone: sTz,
        portalPath: '/portal/school',
      });
    }
  }

  return targets;
}

export async function runDstTransitionAlertScan(options?: {
  dryRun?: boolean;
  windowDays?: number;
  now?: Date;
}) {
  const dryRun = Boolean(options?.dryRun);
  const now = options?.now || new Date();
  const windowDays = Math.max(1, Math.min(45, Number(options?.windowDays || 21)));

  let orgDefaultTz = ORG_DEFAULT_TIME_ZONE;
  try {
    const gs = await adminDb.collection('settings').doc('global').get();
    const rawOrg = gs.exists ? gs.data()?.defaultSchedulingTimeZone : null;
    if (isValidIanaTimeZone(rawOrg)) orgDefaultTz = rawOrg;
  } catch {
    // Keep Africa/Lagos default
  }

  const snap = await adminDb
    .collection('classSchedules')
    .where('status', '==', 'SCHEDULED')
    .limit(1000)
    .get()
    .catch(() => adminDb.collection('classSchedules').limit(1000).get());

  const byGroup = new Map<string, Array<Record<string, any>>>();
  for (const docSnap of snap.docs || []) {
    const rec: Record<string, any> = { id: docSnap.id, ...(docSnap.data() || {}) };
    if (rec.recurring === false) continue;
    const gid = asStr(rec.scheduleGroupId || rec.id);
    if (!gid) continue;
    const list = byGroup.get(gid) || [];
    list.push(rec);
    byGroup.set(gid, list);
  }

  let scannedGroups = 0;
  let shiftsDetected = 0;
  let alertsDispatched = 0;
  let skippedDuplicate = 0;
  const previewItems: Array<Record<string, any>> = [];

  for (const [groupId, seriesSchedules] of byGroup.entries()) {
    if (seriesSchedules.length < 2) continue;
    scannedGroups += 1;

    const participants = await collectSeriesParticipants(seriesSchedules[0], orgDefaultTz);
    for (const participant of participants) {
      const shift = detectUpcomingDstShiftForRecipient({
        seriesSchedules,
        recipientTimeZone: participant.timeZone,
        recipientKey: participant.recipientKey,
        now,
        windowDays,
      });
      if (!shift) continue;
      shiftsDetected += 1;

      const logRef = adminDb.collection('dstNotificationLogs').doc(shift.dedupeKey);
      const existingLog = await logRef.get().catch(() => null);
      if (existingLog?.exists) {
        skippedDuplicate += 1;
        continue;
      }

      previewItems.push({
        dedupeKey: shift.dedupeKey,
        scheduleGroupId: groupId,
        recipientKey: participant.recipientKey,
        role: participant.role,
        recipientTimeZone: shift.recipientTimeZone,
        previousLocalTimeRange: shift.previousLocalTimeRange,
        newLocalTimeRange: shift.newLocalTimeRange,
        transitionDate: shift.transitionDate,
      });

      if (dryRun) continue;

      // Claim idempotency key before dispatching email
      await logRef.set({
        dedupeKey: shift.dedupeKey,
        scheduleGroupId: shift.scheduleGroupId,
        scheduleId: shift.scheduleId,
        recipientKey: participant.recipientKey,
        recipientUid: participant.uid,
        recipientRole: participant.role,
        recipientTimeZone: shift.recipientTimeZone,
        transitionDate: shift.transitionDate,
        previousLocalTimeRange: shift.previousLocalTimeRange,
        newLocalTimeRange: shift.newLocalTimeRange,
        sentAt: now.toISOString(),
      });

      if (participant.uid) {
        await createPortalNotification({
          recipientId: participant.uid,
          title: `Time-Zone Clock Change Alert: ${shift.title}`,
          message: shift.summary,
          type: 'timezone_adjustment',
          category: 'schedule_change',
          actionUrl: participant.portalPath,
          actionText: 'Open Updated Timetable',
          notificationDocId: shift.dedupeKey,
          sendEmail: false,
          data: {
            scheduleGroupId: shift.scheduleGroupId,
            transitionDate: shift.transitionDate,
            previousLocalTimeRange: shift.previousLocalTimeRange,
            newLocalTimeRange: shift.newLocalTimeRange,
          },
        }).catch(() => null);
      }

      if (participant.email) {
        await sendClassTimezoneAdjustmentEmail({
          to: participant.email,
          recipientUid: participant.uid,
          recipientName: participant.name,
          recipientRole: participant.role,
          scheduleId: shift.scheduleId,
          scheduleGroupId: shift.scheduleGroupId,
          classTitle: shift.title,
          programName: shift.programName,
          studentName: asStr(seriesSchedules[0]?.studentName) || undefined,
          tutorName: asStr(seriesSchedules[0]?.tutorName) || undefined,
          previousDateLabel: shift.previousDateLabel,
          previousLocalTimeRange: shift.previousLocalTimeRange,
          newDateLabel: shift.newDateLabel,
          newLocalTimeRange: shift.newLocalTimeRange,
          anchorTimeZone: shift.anchorTimeZone,
          anchorLocalTimeRange: shift.anchorLocalTimeRange,
          recipientTimeZone: shift.recipientTimeZone,
          portalPath: participant.portalPath,
          idempotencyKey: shift.dedupeKey,
        }).catch(() => null);
      }

      alertsDispatched += 1;
    }
  }

  return {
    ok: true,
    dryRun,
    windowDays,
    scannedGroups,
    shiftsDetected,
    alertsDispatched,
    skippedDuplicate,
    previewItems: previewItems.slice(0, 50),
  };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader((event?.headers || {}) as Record<string, string | undefined>);

  // Allow scheduled Netlify invocations cleanly; require Admin auth for manual HTTP triggers
  const isHttpTrigger = Boolean(event?.httpMethod);
  let dryRun = false;
  let windowDays = 21;

  if (isHttpTrigger) {
    if (event.httpMethod !== 'POST' && event.httpMethod !== 'GET') {
      return {
        statusCode: 405,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Method Not Allowed' }),
      };
    }

    const header = event.headers?.authorization || event.headers?.Authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Administrator authentication is required.' }),
      };
    }

    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const userSnap = await adminDb.collection('users').doc(decoded.uid).get();
      const user = userSnap.exists ? userSnap.data() || {} : {};
      if (isUserAccountDisabled(user) || resolveScheduleViewerRole(user.role) !== 'ADMIN') {
        return {
          statusCode: 403,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Administrator privileges required.' }),
        };
      }
      const body = event.body ? JSON.parse(event.body || '{}') : {};
      dryRun = Boolean(body?.dryRun ?? event.queryStringParameters?.dryRun === 'true');
      if (body?.windowDays) windowDays = Number(body.windowDays) || 21;
    } catch {
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Invalid or expired authentication token.' }),
      };
    }
  }

  const result = await runDstTransitionAlertScan({ dryRun, windowDays });
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(result),
  };
};
