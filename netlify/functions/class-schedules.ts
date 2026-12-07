import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb } from '../../api/_lib/firebase-admin';
import { enforceEntitlementOrLock } from '../../api/_lib/subscription-service';
import { getLagosDateKey } from '../../api/_lib/subscription-core';
import {
  type MeetingLinkUpdateScope,
  type ScheduleDeleteScope,
  getLagosNowParts,
  planAutomaticCompletionReconciliation,
  planOccurrenceLinkUpdates,
  planScheduleDeletion,
  resolveAuthoritativeScheduleStatus,
  validateMeetingLinkUrl,
} from '../../api/_lib/schedule-link-planner';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

const classes = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Year 6', 'JSS 1', 'JSS 2', 'JSS 3', 'SS1', 'SS2', 'SS3'];
const statuses = ['SCHEDULED', 'ONGOING', 'COMPLETED', 'ATTENDED', 'ABSENT', 'CANCELLED', 'RESCHEDULED', 'NOT_COMPLETED'];
const adminRoles = ['ADMIN', 'SUPER_ADMIN', 'EDUCATION_ADMIN', 'CMS_ADMIN'];
const tutorRoles = ['TUTOR', 'STAFF', 'INSTRUCTOR', 'FACULTY'];

const tokenFrom = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
};

const requireUser = async (event: any) => {
  const token = tokenFrom(event);
  if (!token) throw new Error('AUTH_REQUIRED');
  const decoded = await adminAuth.verifyIdToken(token);
  const snap = await adminDb.collection('users').doc(decoded.uid).get();
  return { decoded, user: snap.exists ? (snap.data() || {}) : {}, uid: decoded.uid };
};

const isAdmin = (role: any) => adminRoles.includes(String(role || '').toUpperCase());
const isTutor = (role: any) => tutorRoles.includes(String(role || '').toUpperCase());

const normalizeClasses = (body: any) => {
  const raw = Array.isArray(body.classLevels) ? body.classLevels : body.classLevel ? [body.classLevel] : [];
  return Array.from(new Set(raw.map((v: any) => String(v).trim()).filter((v: string) => classes.includes(v))));
};

const dateFor = (startDate: string, index: number) => {
  const d = new Date(`${startDate}T00:00:00`);
  d.setDate(d.getDate() + index * 7);
  return d.toISOString().slice(0, 10);
};

const normalize = (value: any) => String(value || '').trim().toLowerCase();

const resolveTutorIdentity = async (uid: string, user: any) => {
  const ids = new Set<string>([uid]);
  const names = new Set<string>();
  const emails = new Set<string>();

  [user.name, user.fullName, user.displayName].forEach(v => { if (v) names.add(normalize(v)); });
  if (user.email) emails.add(normalize(user.email));
  ['tutorId', 'staffId', 'facultyId', 'firebaseUid'].forEach(key => { if (user[key]) ids.add(String(user[key])); });

  const email = normalize(user.email);
  if (email) {
    const tutorSnap = await adminDb.collection('tutors').where('email', '==', user.email).limit(3).get().catch(() => null);
    tutorSnap?.docs.forEach(d => {
      ids.add(d.id);
      const data = d.data() || {};
      [data.tutorId, data.staffId, data.firebaseUid, data.uid].forEach(v => { if (v) ids.add(String(v)); });
      [data.name, data.fullName, data.displayName].forEach(v => { if (v) names.add(normalize(v)); });
      if (data.email) emails.add(normalize(data.email));
    });
  }

  return { ids, names, emails };
};

const canTutorAccessRecord = (record: any, identity: { ids: Set<string>; names: Set<string>; emails: Set<string> }) => {
  if (record.tutorId && identity.ids.has(String(record.tutorId))) return true;
  if (record.createdByUid && identity.ids.has(String(record.createdByUid))) return true;
  if (record.createdBy && identity.ids.has(String(record.createdBy))) return true;
  if (record.tutorName && identity.names.has(normalize(record.tutorName))) return true;
  if (record.tutorEmail && identity.emails.has(normalize(record.tutorEmail))) return true;
  return false;
};

const resolveTutorScope = async (uid: string, user: any, _identity: { ids: Set<string>; names: Set<string>; emails: Set<string> }) => {
  const schoolIds = new Set<string>();
  const studentIds = new Set<string>();
  const add = (set: Set<string>, values: any[]) => values.filter(Boolean).forEach(v => set.add(String(v)));

  add(schoolIds, [user.schoolId, ...(Array.isArray(user.schoolIds) ? user.schoolIds : []), ...(Array.isArray(user.assignedSchoolIds) ? user.assignedSchoolIds : [])]);
  add(studentIds, [user.studentId, ...(Array.isArray(user.assignedStudentIds) ? user.assignedStudentIds : [])]);

  const assignmentFields = ['tutorId', 'staffId', 'assignedTutorId', 'assignedStaffId', 'instructorId'];
  for (const field of assignmentFields) {
    for (const collectionName of ['students', 'individualStudents']) {
      const snap = await adminDb.collection(collectionName).where(field, '==', uid).limit(500).get().catch(() => null);
      snap?.docs.forEach(d => {
        const data = d.data() || {};
        studentIds.add(d.id);
        if (data.schoolId) schoolIds.add(String(data.schoolId));
      });
    }
  }

  const schoolsSnap = await adminDb.collection('schools').limit(500).get().catch(() => null);
  schoolsSnap?.docs.forEach(d => {
    const data = d.data() || {};
    const direct = assignmentFields.some(field => String(data[field] || '') === uid);
    const assigned = [data.assignedTutors, data.tutors].some(list => Array.isArray(list) && list.some((t: any) => {
      if (typeof t === 'string') return t === uid;
      return String(t?.id || t?.uid || t?.tutorId || t?.staffId || '') === uid || normalize(t?.email) === normalize(user.email);
    }));
    if (direct || assigned) schoolIds.add(d.id);
  });

  return { schoolIds, studentIds };
};

const resolveStudentIdentity = async (uid: string, decoded: any, user: any) => {
  const ids = new Set<string>([uid]);
  const emails = new Set<string>();
  const schoolIds = new Set<string>();
  const schoolNames = new Set<string>();
  const classesForStudent = new Set<string>();
  const programIds = new Set<string>();
  const programNames = new Set<string>();

  const emailValues = [user.email, decoded?.email].filter(Boolean).map(normalize);
  emailValues.forEach(email => emails.add(email));
  ['studentId', 'studentDocId', 'individualStudentId', 'studentRecordId'].forEach(key => {
    if (user[key]) ids.add(String(user[key]));
  });

  const absorb = (doc: any) => {
    const data = doc.data() || {};
    ids.add(doc.id);
    [data.id, data.studentId, data.studentDocId, data.individualStudentId, data.firebaseUid, data.uid].forEach(v => {
      if (v) ids.add(String(v));
    });
    [data.email, data.parentEmail].forEach(v => {
      if (v) emails.add(normalize(v));
    });
    [data.schoolId].forEach(v => {
      if (v) schoolIds.add(String(v));
    });
    [data.schoolName, data.school].forEach(v => {
      if (v) schoolNames.add(normalize(v));
    });
    [data.class, data.grade, data.classLevel, data.year, data.level].forEach(v => {
      if (v) classesForStudent.add(normalize(v));
    });
    [data.programId, data.assignedProgramId, data.programmeId].forEach(v => {
      if (v) programIds.add(normalize(v));
    });
    [data.programName, data.programmeName, data.program, data.plan, data.track, data.programTitle].forEach(v => {
      if (v) programNames.add(normalize(v));
    });
    if (Array.isArray(data.subjects)) {
      data.subjects.forEach((s: any) => {
        if (typeof s === 'string' && s.trim()) programNames.add(normalize(s));
      });
    }
  };

  const lookups: Promise<any>[] = [];
  lookups.push(adminDb.collection('students').where('firebaseUid', '==', uid).limit(5).get().catch(() => null));
  lookups.push(adminDb.collection('individualStudents').where('firebaseUid', '==', uid).limit(5).get().catch(() => null));
  for (const email of emailValues) {
    lookups.push(adminDb.collection('students').where('email', '==', email).limit(5).get().catch(() => null));
    lookups.push(adminDb.collection('individualStudents').where('email', '==', email).limit(5).get().catch(() => null));
  }

  const snapshots = await Promise.all(lookups);
  snapshots.forEach(snapshot => snapshot?.docs?.forEach((doc: any) => absorb(doc)));

  if (user.schoolId) schoolIds.add(String(user.schoolId));
  if (user.schoolName) schoolNames.add(normalize(user.schoolName));
  [user.class, user.grade, user.classLevel].forEach(v => { if (v) classesForStudent.add(normalize(v)); });
  [user.programId].forEach(v => { if (v) programIds.add(normalize(v)); });
  [user.programName, user.plan, user.track].forEach(v => { if (v) programNames.add(normalize(v)); });

  return { ids, emails, schoolIds, schoolNames, classes: classesForStudent, programIds, programNames };
};

const matchesStudentIdentityRecord = (r: any, identity: {
  ids: Set<string>;
  emails: Set<string>;
  schoolIds: Set<string>;
  schoolNames: Set<string>;
  classes: Set<string>;
  programIds: Set<string>;
  programNames: Set<string>;
}) => {
  const target = normalize(r.targetType);
  const recordStudentId = String(r.studentId || '').trim();
  const recordStudentEmail = normalize(r.studentEmail);
  const isPrivateTarget = ['student', 'individual', 'private', 'parent'].includes(target) || Boolean(recordStudentId);

  if (isPrivateTarget && !r.schoolId) {
    return (
      (recordStudentId && identity.ids.has(recordStudentId)) ||
      (recordStudentEmail && identity.emails.has(recordStudentEmail))
    );
  }

  if (identity.schoolIds.size === 0 && identity.schoolNames.size === 0) return false;

  const recordSchoolId = String(r.schoolId || '').trim();
  const recordSchoolName = normalize(r.schoolName);
  const schoolMatch =
    (recordSchoolId && identity.schoolIds.has(recordSchoolId)) ||
    (recordSchoolName && identity.schoolNames.has(recordSchoolName));
  if (!schoolMatch) return false;

  const rProgId = normalize(r.programId || r.programmeId);
  const rProgName = normalize(r.programName || r.programmeName);
  if ((rProgId || rProgName) && (identity.programIds.size > 0 || identity.programNames.size > 0)) {
    let progOk = false;
    if (rProgId && identity.programIds.has(rProgId)) progOk = true;
    if (rProgName && identity.programNames.has(rProgName)) progOk = true;
    if (!progOk && rProgName) {
      for (const enrolledProg of identity.programNames) {
        if (enrolledProg.includes(rProgName) || rProgName.includes(enrolledProg)) {
          progOk = true;
          break;
        }
      }
    }
    if (!progOk) return false;
  }

  const recordClasses = Array.isArray(r.classLevels)
    ? r.classLevels.map((value: any) => normalize(value))
    : r.classLevel && normalize(r.classLevel) !== 'all classes' ? [normalize(r.classLevel)] : [];

  if (!recordClasses.length || identity.classes.size === 0) return true;
  return recordClasses.some((level: string) => identity.classes.has(level));
};

const resolveParentChildrenIdentities = async (uid: string, decoded: any, user: any, lockedChildSet: Set<string>) => {
  const emailValues = [user.email, decoded?.email].filter(Boolean).map(normalize);
  const childDocs = new Map<string, any>();

  const lookups: Promise<any>[] = [
    adminDb.collection('students').where('parentId', '==', uid).limit(25).get().catch(() => null),
    adminDb.collection('individualStudents').where('parentId', '==', uid).limit(25).get().catch(() => null),
    adminDb.collection('parents').doc(uid).get().catch(() => null),
  ];
  for (const email of emailValues) {
    lookups.push(adminDb.collection('students').where('parentEmail', '==', email).limit(25).get().catch(() => null));
    lookups.push(adminDb.collection('individualStudents').where('parentEmail', '==', email).limit(25).get().catch(() => null));
  }

  const results = await Promise.all(lookups);
  const explicitChildIds = new Set<string>();
  const collectChildRef = (c: any) => {
    const cid = typeof c === 'string' ? c : (c?.id || c?.studentId || c?.uid);
    if (cid) explicitChildIds.add(String(cid));
  };
  if (Array.isArray(user.children)) user.children.forEach(collectChildRef);
  if (Array.isArray(user.studentIds)) user.studentIds.forEach(collectChildRef);

  results.forEach(res => {
    if (!res) return;
    if (Array.isArray(res.docs)) {
      res.docs.forEach((d: any) => childDocs.set(d.id, d.data() || {}));
    } else if (res.exists) {
      const pData = res.data() || {};
      if (Array.isArray(pData.children)) pData.children.forEach(collectChildRef);
      if (Array.isArray(pData.studentIds)) pData.studentIds.forEach(collectChildRef);
    }
  });

  for (const cid of explicitChildIds) {
    if (childDocs.has(cid)) continue;
    const [sDoc, iDoc] = await Promise.all([
      adminDb.collection('students').doc(cid).get().catch(() => null),
      adminDb.collection('individualStudents').doc(cid).get().catch(() => null),
    ]);
    if (sDoc?.exists) childDocs.set(sDoc.id, sDoc.data() || {});
    else if (iDoc?.exists) childDocs.set(iDoc.id, iDoc.data() || {});
  }

  const childIdentities: Array<{
    childId: string;
    childName: string;
    identity: {
      ids: Set<string>;
      emails: Set<string>;
      schoolIds: Set<string>;
      schoolNames: Set<string>;
      classes: Set<string>;
      programIds: Set<string>;
      programNames: Set<string>;
    };
  }> = [];

  for (const [docId, data] of childDocs.entries()) {
    if (lockedChildSet.has(docId) || (data.studentId && lockedChildSet.has(String(data.studentId)))) {
      continue;
    }
    const ids = new Set<string>([docId]);
    const emails = new Set<string>();
    const schoolIds = new Set<string>();
    const schoolNames = new Set<string>();
    const classesForChild = new Set<string>();
    const programIds = new Set<string>();
    const programNames = new Set<string>();

    [data.id, data.studentId, data.studentDocId, data.individualStudentId, data.firebaseUid, data.uid].forEach(v => {
      if (v) ids.add(String(v));
    });
    [data.email].forEach(v => { if (v) emails.add(normalize(v)); });
    if (data.schoolId) schoolIds.add(String(data.schoolId));
    [data.schoolName, data.school].forEach(v => { if (v) schoolNames.add(normalize(v)); });
    [data.class, data.grade, data.classLevel, data.year, data.level].forEach(v => {
      if (v) classesForChild.add(normalize(v));
    });
    [data.programId, data.assignedProgramId, data.programmeId].forEach(v => {
      if (v) programIds.add(normalize(v));
    });
    [data.programName, data.programmeName, data.program, data.plan, data.track, data.programTitle].forEach(v => {
      if (v) programNames.add(normalize(v));
    });
    if (Array.isArray(data.subjects)) {
      data.subjects.forEach((s: any) => {
        if (typeof s === 'string' && s.trim()) programNames.add(normalize(s));
      });
    }

    childIdentities.push({
      childId: docId,
      childName: String(data.name || data.fullName || data.studentName || 'Student'),
      identity: { ids, emails, schoolIds, schoolNames, classes: classesForChild, programIds, programNames },
    });
  }

  return childIdentities;
};

const loadRecords = async () => {
  const snap = await adminDb.collection('classSchedules').limit(4000).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
};

export const handler: Handler = async event => {
  try {
    const entitlementGuard = await enforceEntitlementOrLock(event);
    if (!entitlementGuard.ok) return entitlementGuard.response;
    const lockedChildSet = new Set(entitlementGuard.entitlement.lockedChildIds || []);

    const { decoded, user, uid } = await requireUser(event);
    const role = String(user.role || '').toUpperCase();
    const method = event.httpMethod || 'GET';
    const params = event.queryStringParameters || {};

    if (method === 'GET') {
      const requestedSchoolId = String(params.schoolId || '').trim();
      const requestedStudentId = String(params.studentId || '').trim();
      const requestedTutorId = String(params.tutorId || '').trim();
      let records = await loadRecords();

      if (role === 'SCHOOL') {
        let schoolId = String(user.schoolId || '').trim();
        let schoolName = String(user.schoolName || user.name || '').trim();
        if (!schoolId) {
          const byUid = await adminDb.collection('schools').doc(uid).get();
          if (byUid.exists) { schoolId = byUid.id; schoolName = String(byUid.data()?.name || schoolName); }
          else if (user.email) {
            const byEmail = await adminDb.collection('schools').where('contactEmail', '==', user.email).limit(1).get();
            if (!byEmail.empty) { schoolId = byEmail.docs[0].id; schoolName = String(byEmail.docs[0].data()?.name || schoolName); }
          }
        }
        const sid = normalize(schoolId), sname = normalize(schoolName);
        records = records.filter((r: any) => {
          const rid = normalize(r.schoolId), rn = normalize(r.schoolName);
          return (sid && (rid === sid || rid === normalize(uid))) || (sname && rn && (rn === sname || rn.includes(sname) || sname.includes(rn))) || (requestedSchoolId && rid === normalize(requestedSchoolId));
        });
      } else if (role === 'STUDENT') {
        const identity = await resolveStudentIdentity(uid, decoded, user);
        records = records.filter((r: any) => matchesStudentIdentityRecord(r, identity));
      } else if (role === 'PARENT') {
        const childIdentities = await resolveParentChildrenIdentities(uid, decoded, user, lockedChildSet);
        records = records.filter((r: any) => {
          if (lockedChildSet.size > 0 && r.studentId && lockedChildSet.has(String(r.studentId))) return false;
          const matchesParentDirect = String(r.parentId || '') === uid || normalize(r.parentEmail) === normalize(user.email);
          if (matchesParentDirect) return true;
          return childIdentities.some(child => matchesStudentIdentityRecord(r, child.identity));
        });
      } else if (isTutor(role)) {
        const identity = await resolveTutorIdentity(uid, user);
        const scope = await resolveTutorScope(uid, user, identity);
        records = records.filter((r: any) => {
          if (canTutorAccessRecord(r, identity)) return true;
          if (r.schoolId && scope.schoolIds.has(String(r.schoolId || ''))) return true;
          if (r.studentId && scope.studentIds.has(String(r.studentId || ''))) return true;
          return false;
        });
      } else if (isAdmin(role)) {
        if (requestedSchoolId) records = records.filter((r: any) => String(r.schoolId || '') === requestedSchoolId);
        if (requestedStudentId) records = records.filter((r: any) => String(r.studentId || '') === requestedStudentId);
        if (requestedTutorId) records = records.filter((r: any) => String(r.tutorId || '') === requestedTutorId);
      }

      // Idempotent automatic completion reconciliation in Africa/Lagos timezone
      const nowDate = new Date();
      const lagosNow = getLagosNowParts(nowDate);
      const reconciliationPatches = planAutomaticCompletionReconciliation(records, nowDate);
      if (reconciliationPatches.length > 0) {
        try {
          let batch = adminDb.batch();
          let writes = 0;
          for (const patch of reconciliationPatches) {
            const ref = adminDb.collection('classSchedules').doc(patch.id);
            batch.set(ref, {
              status: patch.status,
              completionSource: patch.completionSource,
              completedAt: patch.completedAt,
              updatedAt: nowDate,
            }, { merge: true });
            writes++;
            if (writes >= 450) {
              await batch.commit();
              batch = adminDb.batch();
              writes = 0;
            }
          }
          if (writes > 0) await batch.commit();
        } catch (reconcileErr) {
          console.warn('Auto-completion persistence warning:', reconcileErr);
        }
      }

      records = records.map((r: any) => {
        const resolved = resolveAuthoritativeScheduleStatus(r, lagosNow);
        return {
          ...r,
          status: resolved.status,
          completionSource: resolved.completionSource || r.completionSource || null,
          isAutomaticallyCompleted: resolved.isAutomaticallyCompleted,
        };
      });

      records.sort((a: any, b: any) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.startTime || '').localeCompare(String(b.startTime || '')));
      const groups = new Map<string, any>();
      records.forEach((r: any) => {
        const gid = String(r.scheduleGroupId || r.id);
        if (!groups.has(gid)) {
          groups.set(gid, {
            scheduleGroupId: gid,
            targetType: r.targetType || 'SCHOOL', schoolId: r.schoolId, schoolName: r.schoolName,
            studentId: r.studentId, studentName: r.studentName, parentId: r.parentId,
            title: r.title, programId: r.programId, programName: r.programName,
            tutorId: r.tutorId, tutorName: r.tutorName, startDate: r.startDate || r.date,
            startTime: r.startTime, endTime: r.endTime, recurring: r.recurring !== false,
            deliveryMode: r.deliveryMode || 'online', locationRoom: r.locationRoom || '',
            weeks: r.occurrenceTotal || 1, classLevels: Array.isArray(r.classLevels) ? r.classLevels : r.classLevel ? [r.classLevel] : [], occurrences: []
          });
        }
        groups.get(gid).occurrences.push(r);
      });
      return json(200, { schedules: records, groups: Array.from(groups.values()), classes });
    }

    if (method === 'POST') {
      if (!isAdmin(role) && !isTutor(role)) return json(403, { error: 'Only authorised administrators and faculty can create class schedules.' });
      const body = JSON.parse(event.body || '{}');
      const targetType = String(body.targetType || 'SCHOOL').toUpperCase();
      const title = String(body.title || '').trim();
      const tutorId = String(body.tutorId || (isTutor(role) ? uid : '')).trim();
      const tutorName = String(body.tutorName || (isTutor(role) ? (user.name || user.displayName || 'Faculty') : '')).trim();
      const startDate = String(body.startDate || body.date || '').trim();
      const startTime = String(body.startTime || '').trim();
      const endTime = String(body.endTime || '').trim();
      const deliveryMode = String(body.deliveryMode || 'online').toLowerCase() === 'physical' ? 'physical' : 'online';
      const locationRoom = String(body.locationRoom || '').trim();
      const durationMinutes = Number(body.durationMinutes || 0) || undefined;
      const recurring = body.recurring !== false;
      const weeks = Math.min(52, Math.max(1, Number(body.weeks || 52)));
      if (!title || !startDate || !startTime || !endTime) return json(400, { error: 'Title, start date, start time, and end time are required.' });
      const groupId = adminDb.collection('classSchedules').doc().id;
      const count = recurring ? weeks : 1;
      let batch = adminDb.batch(); let writes = 0;
      const commitIfNeeded = async () => { if (writes >= 450) { await batch.commit(); batch = adminDb.batch(); writes = 0; } };

      const initialLinkCheck = validateMeetingLinkUrl(String(body.meetingLink || ''));
      if (String(body.meetingLink || '').trim() && !initialLinkCheck.valid) {
        return json(400, { error: initialLinkCheck.error || 'Please provide a valid HTTPS meeting link.' });
      }
      const initialLink = initialLinkCheck.normalizedUrl;
      const initialPlatform = initialLinkCheck.platform;
      const actorName = String(user.name || user.fullName || user.displayName || decoded.email || 'Faculty').trim();
      const nowDate = new Date();

      if (targetType === 'STUDENT') {
        const studentId = String(body.studentId || '').trim();
        if (!studentId && !body.studentName) return json(400, { error: 'Private student name or student ID is required.' });
        for (let i = 0; i < count; i++) {
          const ref = adminDb.collection('classSchedules').doc();
          batch.set(ref, {
            scheduleGroupId: groupId, targetType: 'STUDENT', studentId, studentName: String(body.studentName || ''), parentId: String(body.parentId || ''), studentEmail: String(body.studentEmail || ''),
            title, programId: String(body.programId || ''), programName: String(body.programName || title), tutorId, tutorName,
            deliveryMode, locationRoom, ...(durationMinutes ? { durationMinutes } : {}),
            meetingLink: initialLink, defaultMeetingLink: initialLink, linkSource: 'INHERITED', platform: initialPlatform,
            ...(initialLink ? { meetingLinkUpdatedByUid: uid, meetingLinkUpdatedByName: actorName, meetingLinkUpdatedAt: nowDate } : {}),
            date: dateFor(startDate, i), startDate, startTime, endTime, status: 'SCHEDULED', recurring, recurrence: recurring ? 'WEEKLY' : 'ONCE', occurrenceNumber: i + 1, occurrenceTotal: count, createdBy: uid, createdByUid: uid, createdAt: nowDate, updatedAt: nowDate
          }); writes++; await commitIfNeeded();
        }
      } else {
        const schoolId = String(body.schoolId || '').trim();
        const schoolName = String(body.schoolName || '').trim();
        const classLevels = normalizeClasses(body);
        if (!schoolId || !classLevels.length) return json(400, { error: 'School and at least one class level are required for school schedules.' });
        const schoolSnap = await adminDb.collection('schools').doc(schoolId).get();
        const resolvedSchoolName = schoolName || String(schoolSnap.data()?.name || 'School');
        for (let i = 0; i < count; i++) for (const classLevel of classLevels) {
          const ref = adminDb.collection('classSchedules').doc();
          batch.set(ref, {
            scheduleGroupId: groupId, targetType: 'SCHOOL', schoolId, schoolName: resolvedSchoolName, classLevel, classLevels,
            title, programId: String(body.programId || ''), programName: String(body.programName || title), tutorId, tutorName,
            deliveryMode, locationRoom, ...(durationMinutes ? { durationMinutes } : {}),
            meetingLink: initialLink, defaultMeetingLink: initialLink, linkSource: 'INHERITED', platform: initialPlatform,
            ...(initialLink ? { meetingLinkUpdatedByUid: uid, meetingLinkUpdatedByName: actorName, meetingLinkUpdatedAt: nowDate } : {}),
            date: dateFor(startDate, i), startDate, startTime, endTime, status: 'SCHEDULED', recurring,
            recurrence: recurring ? 'WEEKLY' : 'ONCE', occurrenceNumber: i + 1, occurrenceTotal: count, createdBy: uid, createdByUid: uid, createdAt: nowDate, updatedAt: nowDate
          }); writes++; await commitIfNeeded();
        }
      }
      if (writes) await batch.commit();
      return json(201, { created: true, scheduleGroupId: groupId, occurrences: count });
    }

    if (method === 'PATCH') {
      const body = JSON.parse(event.body || '{}');
      const action = String(body.action || '').trim().toLowerCase();
      const scheduleId = String(body.scheduleId || '').trim();
      const scheduleGroupId = String(body.scheduleGroupId || '').trim();
      const status = String(body.status || '').toUpperCase();
      const actorName = String(user.name || user.fullName || user.displayName || decoded.email || 'Faculty').trim();

      // Dedicated Per-Session / Scoped / Date-Range Meeting Link Manager
      if (action === 'update_meeting_link') {
        if (!isAdmin(role) && !isTutor(role)) {
          return json(403, { error: 'Only assigned tutors and authorized administrators may change class meeting links.' });
        }

        const scope = String(body.scope || 'SINGLE').toUpperCase() as MeetingLinkUpdateScope;
        if (!['SINGLE', 'SELECTED_FUTURE', 'DATE_RANGE', 'ALL_FUTURE_INHERITED', 'ALL_FUTURE', 'RESET_TO_DEFAULT'].includes(scope)) {
          return json(400, { error: 'Invalid meeting link update scope.' });
        }

        const rawLink = String(body.meetingLink ?? '');
        if (scope !== 'RESET_TO_DEFAULT' && rawLink.trim()) {
          const check = validateMeetingLinkUrl(rawLink);
          if (!check.valid) return json(400, { error: check.error || 'Please provide a valid HTTPS meeting URL.' });
        }

        const selectedIds: string[] = Array.isArray(body.selectedOccurrenceIds)
          ? body.selectedOccurrenceIds.map((v: any) => String(v || '').trim()).filter(Boolean)
          : [];

        let targetGroupId = scheduleGroupId;
        const candidateDocs = new Map<string, { ref: any; data: Record<string, any> }>();

        if (scheduleId) {
          const ref = adminDb.collection('classSchedules').doc(scheduleId);
          const snap = await ref.get();
          if (!snap.exists) return json(404, { error: 'Class schedule occurrence not found.' });
          const rec = snap.data() || {};
          candidateDocs.set(snap.id, { ref, data: rec });
          if (!targetGroupId && rec.scheduleGroupId) targetGroupId = String(rec.scheduleGroupId);
        }

        if (scope !== 'SINGLE' && scope !== 'RESET_TO_DEFAULT') {
          if (targetGroupId) {
            const gSnap = await adminDb.collection('classSchedules').where('scheduleGroupId', '==', targetGroupId).get();
            gSnap.docs.forEach((d) => candidateDocs.set(d.id, { ref: d.ref, data: d.data() || {} }));
          }
          for (const extraId of selectedIds) {
            if (candidateDocs.has(extraId)) continue;
            const snap = await adminDb.collection('classSchedules').doc(extraId).get();
            if (snap.exists) candidateDocs.set(snap.id, { ref: snap.ref, data: snap.data() || {} });
          }
        }

        if (!candidateDocs.size) {
          return json(404, { error: 'No matching class schedule occurrences were found.' });
        }

        if (isTutor(role) && !isAdmin(role)) {
          const identity = await resolveTutorIdentity(uid, user);
          const tutorScope = await resolveTutorScope(uid, user, identity);
          for (const entry of candidateDocs.values()) {
            const hasAccess =
              canTutorAccessRecord(entry.data, identity) ||
              (entry.data.schoolId && tutorScope.schoolIds.has(String(entry.data.schoolId)));
            if (!hasAccess) {
              return json(403, { error: 'You can only manage meeting links for classes assigned to you.' });
            }
          }
        }

        const occurrences = Array.from(candidateDocs.entries()).map(([id, entry]) => ({
          id,
          ...entry.data,
        }));

        const nowDate = new Date();
        const plan = planOccurrenceLinkUpdates({
          occurrences,
          targetOccurrenceId: scheduleId || undefined,
          selectedOccurrenceIds: selectedIds,
          startDate: body.startDate ? String(body.startDate).trim() : undefined,
          endDate: body.endDate ? String(body.endDate).trim() : undefined,
          preserveCustomInDateRange: Boolean(body.preserveCustomInDateRange),
          scope,
          newLink: rawLink,
          nowLagosDateKey: getLagosDateKey(nowDate),
        });

        let batch = adminDb.batch();
        let writes = 0;
        for (const patch of plan.patches) {
          const entry = candidateDocs.get(patch.id);
          if (!entry) continue;
          const payload: Record<string, any> = {
            meetingLink: patch.meetingLink,
            linkSource: patch.linkSource,
            platform: patch.platform,
            meetingLinkUpdatedByUid: uid,
            meetingLinkUpdatedByName: actorName,
            meetingLinkUpdatedAt: nowDate,
            updatedBy: uid,
            updatedByUid: uid,
            updatedByName: actorName,
            updatedAt: nowDate,
          };
          if (patch.defaultMeetingLink !== undefined) {
            payload.defaultMeetingLink = patch.defaultMeetingLink;
          }
          batch.set(entry.ref, payload, { merge: true });
          writes += 1;
          if (writes >= 450) {
            await batch.commit();
            batch = adminDb.batch();
            writes = 0;
          }
        }
        if (writes > 0) await batch.commit();

        return json(200, {
          updated: true,
          scope,
          updatedCount: plan.patches.length,
          skippedHistoricalCount: plan.skippedHistoricalCount,
          skippedCustomOverrideCount: plan.skippedCustomOverrideCount,
          normalizedUrl: plan.normalizedUrl,
          platform: plan.platform,
        });
      }

      const editScope = String(body.editScope || (scheduleId && !scheduleGroupId ? 'SINGLE' : 'SERIES')).toUpperCase();

      if (scheduleId && (editScope === 'SINGLE' || status)) {
        const ref = adminDb.collection('classSchedules').doc(scheduleId);
        const snap = await ref.get();
        if (!snap.exists) return json(404, { error: 'Class schedule occurrence not found.' });
        const record = snap.data() || {};
        let authorised = isAdmin(role);
        if (isTutor(role)) {
          const identity = await resolveTutorIdentity(uid, user);
          const tutorScope = await resolveTutorScope(uid, user, identity);
          authorised =
            canTutorAccessRecord(record, identity) ||
            Boolean(record.schoolId && tutorScope.schoolIds.has(String(record.schoolId)));
        }
        if (!authorised) return json(403, { error: 'You are not authorised to edit this class schedule.' });

        if (status) {
          if (!statuses.includes(status)) return json(400, { error: 'A valid schedule status is required.' });
          const updateData: any = { status, updatedAt: new Date(), updatedBy: uid };
          if (status === 'ABSENT') updateData.absenceReason = String(body.absenceReason || body.reason || 'Absent').trim();
          if (status === 'NOT_COMPLETED') {
            const notCompletedReason = String(body.notCompletedReason || body.reason || '').trim();
            if (!notCompletedReason) return json(400, { error: 'A reason is required when marking a class as Not Completed.' });
            updateData.notCompletedReason = notCompletedReason;
            updateData.completionSource = 'TUTOR_OVERRIDE';
          }
          if (status === 'COMPLETED') {
            updateData.completionSource = 'MANUAL';
            updateData.completedAt = new Date();
          }
          if (status === 'RESCHEDULED') {
            updateData.rescheduleReason = String(body.rescheduleReason || body.reason || 'Rescheduled').trim();
            updateData.rescheduledDate = String(body.rescheduledDate || body.newDate || '').trim();
            updateData.rescheduledStartTime = String(body.rescheduledStartTime || body.newStartTime || '').trim();
            updateData.rescheduledEndTime = String(body.rescheduledEndTime || body.newEndTime || '').trim();
          }
          if (status === 'CANCELLED') updateData.cancellationReason = String(body.cancellationReason || body.reason || 'Cancelled').trim();
          await ref.set(updateData, { merge: true });
          return json(200, { updated: true, scheduleId, status });
        }

        const editable: any = {};
        ['title', 'programName', 'programId', 'startTime', 'endTime', 'meetingLink', 'date', 'startDate', 'deliveryMode', 'locationRoom'].forEach(key => {
          if (body[key] !== undefined) editable[key] = String(body[key]).trim();
        });
        if (body.durationMinutes !== undefined) editable.durationMinutes = Number(body.durationMinutes) || 60;
        if (body.classLevel !== undefined) editable.classLevel = String(body.classLevel).trim();
        if (Array.isArray(body.classLevels)) editable.classLevels = normalizeClasses(body);
        if (editable.meetingLink !== undefined) {
          const check = validateMeetingLinkUrl(editable.meetingLink);
          if (editable.meetingLink && !check.valid) return json(400, { error: check.error || 'Please provide a valid HTTPS meeting URL.' });
          editable.meetingLink = check.normalizedUrl;
          editable.platform = check.platform;
          editable.linkSource = 'CUSTOM_OVERRIDE';
        }
        if (isAdmin(role) && body.tutorId !== undefined) editable.tutorId = String(body.tutorId || '').trim();
        if (isAdmin(role) && body.tutorName !== undefined) editable.tutorName = String(body.tutorName || '').trim();
        if (!Object.keys(editable).length) return json(400, { error: 'No editable schedule fields were supplied.' });
        editable.updatedAt = new Date(); editable.updatedBy = uid;
        await ref.set(editable, { merge: true });
        return json(200, { updated: true, scheduleId, changed: 1 });
      }

      let resolvedGroupId = scheduleGroupId;
      let anchorDate = String(body.fromDate || '').trim();
      if (!resolvedGroupId && scheduleId) {
        const snap = await adminDb.collection('classSchedules').doc(scheduleId).get();
        if (snap.exists) {
          resolvedGroupId = String(snap.data()?.scheduleGroupId || '');
          if (!anchorDate) anchorDate = String(snap.data()?.date || '');
        }
      }
      if (!resolvedGroupId) return json(400, { error: 'A recurring schedule group is required.' });
      const groupSnap = await adminDb.collection('classSchedules').where('scheduleGroupId', '==', resolvedGroupId).get();
      if (groupSnap.empty) return json(404, { error: 'Recurring schedule not found.' });
      if (!isAdmin(role) && !isTutor(role)) return json(403, { error: 'Only administrators and assigned tutors can edit schedules.' });
      if (isTutor(role)) {
        const identity = await resolveTutorIdentity(uid, user);
        const tutorScope = await resolveTutorScope(uid, user, identity);
        const unauthorized = groupSnap.docs.some(d => {
          const rec = d.data() || {};
          return !canTutorAccessRecord(rec, identity) && !(rec.schoolId && tutorScope.schoolIds.has(String(rec.schoolId)));
        });
        if (unauthorized) return json(403, { error: 'You are not authorised to edit this recurring schedule.' });
      }

      const first = groupSnap.docs[0].data() || {};
      const updateData: any = { updatedAt: new Date(), updatedBy: uid };
      ['title', 'programName', 'programId', 'startTime', 'endTime', 'meetingLink', 'deliveryMode', 'locationRoom'].forEach(key => {
        if (body[key] !== undefined) updateData[key] = String(body[key]).trim();
      });
      if (body.durationMinutes !== undefined) updateData.durationMinutes = Number(body.durationMinutes) || 60;
      if (Array.isArray(body.classLevels) && body.classLevels.length > 0) {
        const normalizedLevels = normalizeClasses(body);
        if (normalizedLevels.length > 0) {
          updateData.classLevels = normalizedLevels;
          updateData.classLevel = normalizedLevels.join(', ');
        }
      }
      if (updateData.meetingLink !== undefined) {
        const check = validateMeetingLinkUrl(updateData.meetingLink);
        if (updateData.meetingLink && !check.valid) return json(400, { error: check.error || 'Please provide a valid HTTPS meeting URL.' });
        updateData.meetingLink = check.normalizedUrl;
        updateData.defaultMeetingLink = check.normalizedUrl;
        updateData.platform = check.platform;
      }
      if (body.weeks !== undefined) updateData.occurrenceTotal = Math.min(52, Math.max(1, Number(body.weeks || first.occurrenceTotal || 1)));
      if (isAdmin(role)) {
        if (body.tutorId !== undefined) updateData.tutorId = String(body.tutorId || '').trim();
        if (body.tutorName !== undefined) updateData.tutorName = String(body.tutorName || '').trim();
      }
      if (Object.keys(updateData).length <= 2) return json(400, { error: 'No recurring schedule changes were supplied.' });

      const selectedIdSet = new Set<string>(
        Array.isArray(body.selectedOccurrenceIds)
          ? body.selectedOccurrenceIds.map((v: any) => String(v || '').trim()).filter(Boolean)
          : []
      );
      if (scheduleId) selectedIdSet.add(scheduleId);
      const lagosNow = getLagosNowParts(new Date());

      let batch = adminDb.batch(); let writes = 0; let changed = 0;
      for (const d of groupSnap.docs) {
        const rec = d.data() || {};
        const resolved = resolveAuthoritativeScheduleStatus(rec, lagosNow);
        const recDate = String(rec.date || '').slice(0, 10);
        // Protect past completed sessions from series edits
        const isPastOrCompleted =
          ['COMPLETED', 'ATTENDED', 'NOT_COMPLETED'].includes(resolved.status) ||
          (recDate && recDate < lagosNow.dateKey);
        if (isPastOrCompleted && d.id !== scheduleId) continue;

        if (editScope === 'SELECTED_FUTURE' && !selectedIdSet.has(d.id)) continue;
        if (editScope === 'FUTURE_FROM_DATE' && anchorDate && recDate < anchorDate) continue;

        batch.set(d.ref, updateData, { merge: true }); writes++; changed++;
        if (writes >= 450) { await batch.commit(); batch = adminDb.batch(); writes = 0; }
      }
      if (writes) await batch.commit();
      return json(200, { updated: true, changed, scheduleGroupId: resolvedGroupId, editScope });
    }

    if (method === 'DELETE') {
      if (!isAdmin(role) && !isTutor(role)) {
        return json(403, { error: 'Only administrators and assigned tutors may delete class schedules.' });
      }
      const body = event.body ? JSON.parse(event.body || '{}') : {};
      const scheduleId = String(body.scheduleId || params.scheduleId || '').trim();
      const scheduleGroupId = String(body.scheduleGroupId || params.scheduleGroupId || '').trim();
      const scope = String(body.scope || params.scope || (scheduleGroupId && !scheduleId ? 'SERIES' : 'SINGLE')).toUpperCase() as ScheduleDeleteScope;
      const fromDate = String(body.fromDate || params.fromDate || '').trim();
      const selectedIds: string[] = Array.isArray(body.selectedOccurrenceIds)
        ? body.selectedOccurrenceIds.map((v: any) => String(v || '').trim()).filter(Boolean)
        : [];

      const candidateDocs = new Map<string, { ref: any; data: Record<string, any> }>();
      let resolvedGroupId = scheduleGroupId;

      if (scheduleId) {
        const ref = adminDb.collection('classSchedules').doc(scheduleId);
        const snap = await ref.get();
        if (snap.exists) {
          const data = snap.data() || {};
          candidateDocs.set(snap.id, { ref, data });
          if (!resolvedGroupId && data.scheduleGroupId) resolvedGroupId = String(data.scheduleGroupId);
        }
      }

      if (scope !== 'SINGLE' && resolvedGroupId) {
        const gSnap = await adminDb.collection('classSchedules').where('scheduleGroupId', '==', resolvedGroupId).get();
        gSnap.docs.forEach(d => candidateDocs.set(d.id, { ref: d.ref, data: d.data() || {} }));
      }

      for (const extraId of selectedIds) {
        if (candidateDocs.has(extraId)) continue;
        const snap = await adminDb.collection('classSchedules').doc(extraId).get();
        if (snap.exists) candidateDocs.set(snap.id, { ref: snap.ref, data: snap.data() || {} });
      }

      if (!candidateDocs.size) {
        return json(404, { error: 'No matching class schedule sessions were found to delete.' });
      }

      if (isTutor(role) && !isAdmin(role)) {
        const identity = await resolveTutorIdentity(uid, user);
        const tutorScope = await resolveTutorScope(uid, user, identity);
        for (const entry of candidateDocs.values()) {
          const allowed =
            canTutorAccessRecord(entry.data, identity) ||
            Boolean(entry.data.schoolId && tutorScope.schoolIds.has(String(entry.data.schoolId)));
          if (!allowed) {
            return json(403, { error: 'You can only delete class schedules assigned to you.' });
          }
        }
      }

      const candidateIds = Array.from(candidateDocs.keys());
      const occurrenceIdsWithAttendance = new Set<string>();
      for (let i = 0; i < candidateIds.length; i += 30) {
        const chunk = candidateIds.slice(i, i + 30);
        if (!chunk.length) continue;
        const attSnap = await adminDb.collection('attendance').where('scheduleId', 'in', chunk).get().catch(() => null);
        attSnap?.docs.forEach(d => {
          const sid = String(d.data()?.scheduleId || '');
          if (sid) occurrenceIdsWithAttendance.add(sid);
        });
      }

      const occurrences = Array.from(candidateDocs.entries()).map(([id, entry]) => ({
        id,
        ...entry.data,
      }));

      const plan = planScheduleDeletion({
        occurrences,
        targetOccurrenceId: scheduleId || undefined,
        selectedOccurrenceIds: selectedIds,
        fromDate: fromDate || undefined,
        scope,
        occurrenceIdsWithAttendance,
        now: new Date(),
      });

      let batch = adminDb.batch();
      let writes = 0;
      for (const idToDelete of plan.hardDeleteIds) {
        const entry = candidateDocs.get(idToDelete);
        if (!entry) continue;
        batch.delete(entry.ref);
        writes++;
        if (writes >= 450) {
          await batch.commit();
          batch = adminDb.batch();
          writes = 0;
        }
      }
      if (writes > 0) await batch.commit();

      return json(200, {
        deleted: true,
        scope,
        deletedCount: plan.deletedCount,
        protectedHistoricalCount: plan.protectedHistoricalCount,
        deletedIds: plan.hardDeleteIds,
        protectedIds: plan.protectedIds,
      });
    }

    return json(405, { error: 'Method Not Allowed' });
  } catch (error: any) {
    console.error('Class schedules error (engaging client fallback):', error);
    return json(200, { schedules: [], fallback: true, error: 'Server handler unavailable; using client resolver.' });
  }
};
