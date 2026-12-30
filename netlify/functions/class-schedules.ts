import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { enforceEntitlementOrLock } from '../../api/_lib/subscription-service';
import { getLagosDateKey } from '../../api/_lib/subscription-core';
import {
  type MeetingLinkUpdateScope,
  type ScheduleDeleteScope,
  buildRescheduleReplacementPayload,
  getLagosDayOfWeek,
  getLagosNowParts,
  isValidDateKey,
  isValidTime24,
  parseTimeToMinutes,
  planAutomaticCompletionReconciliation,
  planOccurrenceLinkUpdates,
  planScheduleDeletion,
  resolveAuthoritativeScheduleStatus,
  validateMeetingLinkUrl,
  validateStatusTransitionRequest,
} from '../../api/_lib/schedule-link-planner';
import {
  canTutorAccessScheduleRecord,
  classifyScheduleApiError,
  filterAndNormalizeSchedulesForViewer,
  generateWeeklyDateKey,
  isUserAccountDisabled,
  normStr,
  resolveScheduleViewerRole,
  type ParentChildIdentity,
  type SchoolAuthScope,
  type StudentMatchIdentity,
  type TutorAuthScope,
  type TutorMatchIdentity,
} from '../../api/_lib/class-schedules-core';
import {
  ORG_DEFAULT_TIME_ZONE,
  expandWeeklyOccurrencesInTimeZone,
  isValidIanaTimeZone,
  normalizeIanaTimeZone,
  recalculateAnchoredOccurrences,
  resolveEffectiveTimeZone,
  resolveRecurrenceAnchorConfig,
} from '../../api/_lib/timezone-core';
import {
  createScheduleOccurrencesWithConflictSafety,
  releaseScheduleSlotLocks,
  rescheduleOccurrenceWithConflictSafety,
  resolveScheduleConflict,
  scanAndBackfillLegacySchedules,
  updateScheduleWithConflictSafety,
  type ConflictResolutionAction,
} from '../../api/_lib/schedule-conflict-service';
import { dispatchScheduleLifecycleNotificationsSafe } from '../../api/_lib/schedule-lifecycle-notifications';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const classes = [
  'Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Year 6',
  'JSS 1', 'JSS 2', 'JSS 3', 'SS1', 'SS2', 'SS3',
];

const tokenFrom = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

const requireUser = async (event: any) => {
  const token = tokenFrom(event);
  if (!token) throw new Error('AUTH_REQUIRED');
  const decoded = await adminAuth.verifyIdToken(token);
  const snap = await adminDb.collection('users').doc(decoded.uid).get();
  const user = snap.exists ? (snap.data() || {}) : {};
  if (isUserAccountDisabled(user)) {
    throw new Error('ACCOUNT_DISABLED');
  }
  return { decoded, user, uid: decoded.uid };
};

const normalizeClasses = (body: any) => {
  const raw = Array.isArray(body.classLevels)
    ? body.classLevels
    : body.classLevel
      ? [body.classLevel]
      : [];
  return Array.from(
    new Set(raw.map((v: any) => String(v).trim()).filter((v: string) => classes.includes(v)))
  );
};

const chunkValues = <T,>(items: T[], size = 10): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
};

const collectDocsIntoMap = async (
  queries: Array<Promise<FirebaseFirestore.QuerySnapshot | null>>
): Promise<Array<Record<string, any>>> => {
  const map = new Map<string, Record<string, any>>();
  const snaps = await Promise.all(queries);
  for (const snap of snaps) {
    if (!snap || snap.empty) continue;
    for (const d of snap.docs) {
      if (!map.has(d.id)) {
        map.set(d.id, { id: d.id, ...d.data() });
      }
    }
  }
  return Array.from(map.values());
};

const resolveTutorIdentity = async (uid: string, decoded: any, user: any): Promise<TutorMatchIdentity> => {
  const ids = new Set<string>([uid]);
  const names = new Set<string>();
  const emails = new Set<string>();

  [user.name, user.fullName, user.displayName].forEach((v) => {
    if (v) names.add(normStr(v));
  });
  [user.email, decoded?.email].forEach((v) => {
    if (v) emails.add(normStr(v));
  });
  ['tutorId', 'staffId', 'facultyId', 'firebaseUid'].forEach((key) => {
    if (user[key]) ids.add(String(user[key]));
  });

  const email = normStr(user.email || decoded?.email);
  if (email) {
    const tutorSnap = await adminDb
      .collection('tutors')
      .where('email', '==', user.email || decoded?.email)
      .limit(3)
      .get()
      .catch(() => null);
    tutorSnap?.docs.forEach((d) => {
      ids.add(d.id);
      const data = d.data() || {};
      [data.tutorId, data.staffId, data.firebaseUid, data.uid].forEach((v) => {
        if (v) ids.add(String(v));
      });
      [data.name, data.fullName, data.displayName].forEach((v) => {
        if (v) names.add(normStr(v));
      });
      if (data.email) emails.add(normStr(data.email));
    });
  }

  return { ids, names, emails };
};

const resolveTutorScope = async (
  uid: string,
  user: any,
  identity: TutorMatchIdentity
): Promise<TutorAuthScope> => {
  const schoolIds = new Set<string>();
  const studentIds = new Set<string>();
  const add = (set: Set<string>, values: any[]) =>
    values.filter(Boolean).forEach((v) => set.add(String(v).trim()));

  add(schoolIds, [
    user.schoolId,
    ...(Array.isArray(user.schoolIds) ? user.schoolIds : []),
    ...(Array.isArray(user.assignedSchoolIds) ? user.assignedSchoolIds : []),
  ]);
  add(studentIds, [
    user.studentId,
    ...(Array.isArray(user.assignedStudentIds) ? user.assignedStudentIds : []),
  ]);

  const assignmentFields = ['tutorId', 'staffId', 'assignedTutorId', 'assignedStaffId', 'instructorId'];
  const idBatches = chunkValues(Array.from(identity.ids).filter(Boolean), 10);
  const studentQueries: Array<Promise<any>> = [];
  for (const field of assignmentFields) {
    for (const batch of idBatches) {
      studentQueries.push(
        adminDb.collection('students').where(field, 'in', batch).limit(300).get().catch(() => null)
      );
      studentQueries.push(
        adminDb.collection('individualStudents').where(field, 'in', batch).limit(300).get().catch(() => null)
      );
    }
  }
  const studentSnaps = await Promise.all(studentQueries);
  studentSnaps.forEach((snap) => {
    snap?.docs?.forEach((d: any) => {
      const data = d.data() || {};
      studentIds.add(d.id);
      if (data.schoolId) schoolIds.add(String(data.schoolId).trim());
    });
  });

  const schoolsSnap = await adminDb.collection('schools').limit(500).get().catch(() => null);
  schoolsSnap?.docs.forEach((d) => {
    const data = d.data() || {};
    const direct = assignmentFields.some((field) => identity.ids.has(String(data[field] || '').trim()));
    const assigned = [data.assignedTutors, data.tutors].some(
      (list) =>
        Array.isArray(list) &&
        list.some((t: any) => {
          if (typeof t === 'string') return identity.ids.has(t.trim()) || identity.names.has(normStr(t));
          const tid = String(t?.id || t?.uid || t?.tutorId || t?.staffId || '').trim();
          return (
            (tid && identity.ids.has(tid)) ||
            identity.emails.has(normStr(t?.email)) ||
            identity.names.has(normStr(t?.name || t?.tutorName))
          );
        })
    );
    if (direct || assigned) schoolIds.add(d.id);
  });

  // Also check tutor_subjects / staff collections for explicit school assignments
  for (const tid of Array.from(identity.ids).slice(0, 3)) {
    const [tDoc, sDoc] = await Promise.all([
      adminDb.collection('tutors').doc(tid).get().catch(() => null),
      adminDb.collection('staff').doc(tid).get().catch(() => null),
    ]);
    for (const docSnap of [tDoc, sDoc]) {
      if (!docSnap?.exists) continue;
      const d = docSnap.data() || {};
      add(schoolIds, [
        d.schoolId,
        ...(Array.isArray(d.schoolIds) ? d.schoolIds : []),
        ...(Array.isArray(d.assignedSchoolIds) ? d.assignedSchoolIds : []),
      ]);
      add(studentIds, [
        d.studentId,
        ...(Array.isArray(d.assignedStudentIds) ? d.assignedStudentIds : []),
      ]);
    }
  }

  return { schoolIds, studentIds };
};

const resolveVerifiedSchoolScope = async (
  uid: string,
  decoded: any,
  user: any
): Promise<SchoolAuthScope> => {
  const schoolIds = new Set<string>();
  const schoolNames = new Set<string>();

  const candidateSchoolIds = [
    user.schoolId,
    user.school_id,
    user.schoolDocId,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  candidateSchoolIds.forEach((id) => schoolIds.add(id));
  [user.schoolName, user.institutionName].forEach((v) => {
    if (v) schoolNames.add(normStr(v));
  });

  const directSchoolSnap = await adminDb.collection('schools').doc(uid).get().catch(() => null);
  if (directSchoolSnap?.exists) {
    schoolIds.add(directSchoolSnap.id);
    const d = directSchoolSnap.data() || {};
    if (d.name || d.schoolName) schoolNames.add(normStr(d.name || d.schoolName));
  }

  for (const sid of candidateSchoolIds) {
    const sSnap = await adminDb.collection('schools').doc(sid).get().catch(() => null);
    if (sSnap?.exists) {
      schoolIds.add(sSnap.id);
      const d = sSnap.data() || {};
      if (d.name || d.schoolName) schoolNames.add(normStr(d.name || d.schoolName));
    }
  }

  const email = String(user.email || decoded?.email || '').trim();
  const schoolQueries: Array<Promise<any>> = [
    adminDb.collection('schools').where('adminUid', '==', uid).limit(5).get().catch(() => null),
    adminDb.collection('schools').where('firebaseUid', '==', uid).limit(5).get().catch(() => null),
    adminDb.collection('schools').where('userId', '==', uid).limit(5).get().catch(() => null),
  ];
  if (email) {
    schoolQueries.push(
      adminDb.collection('schools').where('contactEmail', '==', email).limit(5).get().catch(() => null),
      adminDb.collection('schools').where('email', '==', email).limit(5).get().catch(() => null)
    );
  }
  const matchedSchools = await Promise.all(schoolQueries);
  matchedSchools.forEach((snap) => {
    snap?.docs?.forEach((d: any) => {
      schoolIds.add(d.id);
      const data = d.data() || {};
      if (data.name || data.schoolName) schoolNames.add(normStr(data.name || data.schoolName));
    });
  });

  const normalizedIds = new Set<string>(Array.from(schoolIds).map(normStr));
  // Preserve both exact and lowercase IDs for matching against normalized and raw queries
  schoolIds.forEach((id) => normalizedIds.add(id));
  return { schoolIds: normalizedIds, schoolNames };
};

const resolveStudentIdentity = async (
  uid: string,
  decoded: any,
  user: any
): Promise<StudentMatchIdentity> => {
  const ids = new Set<string>([uid]);
  const emails = new Set<string>();
  const schoolIds = new Set<string>();
  const schoolNames = new Set<string>();
  const classesForStudent = new Set<string>();
  const programIds = new Set<string>();
  const programNames = new Set<string>();

  const rawEmails = [user.email, decoded?.email].filter(Boolean).map((v) => String(v).trim());
  rawEmails.forEach((email) => emails.add(normStr(email)));
  ['studentId', 'studentDocId', 'individualStudentId', 'studentRecordId', 'linkedStudentId'].forEach((key) => {
    if (user[key]) ids.add(String(user[key]).trim());
  });

  const absorb = (doc: any) => {
    const data = doc.data ? doc.data() : doc;
    if (doc.id) ids.add(String(doc.id));
    [data.id, data.studentId, data.studentDocId, data.individualStudentId, data.firebaseUid, data.uid, data.linkedStudentId].forEach(
      (v) => {
        if (v) ids.add(String(v).trim());
      }
    );
    [data.email, data.studentEmail, data.parentEmail].forEach((v) => {
      if (v) emails.add(normStr(v));
    });
    if (data.schoolId) schoolIds.add(String(data.schoolId).trim());
    [data.schoolName, data.school].forEach((v) => {
      if (v) schoolNames.add(normStr(v));
    });
    [data.class, data.grade, data.classLevel, data.year, data.level].forEach((v) => {
      if (v) classesForStudent.add(normStr(v));
    });
    [data.programId, data.assignedProgramId, data.programmeId].forEach((v) => {
      if (v) programIds.add(normStr(v));
    });
    [data.programName, data.programmeName, data.program, data.plan, data.track, data.programTitle].forEach((v) => {
      if (v) programNames.add(normStr(v));
    });
    if (Array.isArray(data.programs)) {
      data.programs.forEach((p: any) => {
        if (typeof p === 'string' && p.trim()) programNames.add(normStr(p));
        else if (p && typeof p === 'object') {
          if (p.id) programIds.add(normStr(p.id));
          if (p.name || p.title) programNames.add(normStr(p.name || p.title));
        }
      });
    }
    if (Array.isArray(data.subjects)) {
      data.subjects.forEach((s: any) => {
        if (typeof s === 'string' && s.trim()) programNames.add(normStr(s));
      });
    }
  };

  const lookups: Promise<any>[] = [
    adminDb.collection('students').doc(uid).get().catch(() => null),
    adminDb.collection('individualStudents').doc(uid).get().catch(() => null),
    adminDb.collection('students').where('firebaseUid', '==', uid).limit(5).get().catch(() => null),
    adminDb.collection('individualStudents').where('firebaseUid', '==', uid).limit(5).get().catch(() => null),
  ];
  for (const id of Array.from(ids)) {
    if (id === uid) continue;
    lookups.push(
      adminDb.collection('students').doc(id).get().catch(() => null),
      adminDb.collection('individualStudents').doc(id).get().catch(() => null)
    );
  }
  for (const email of rawEmails) {
    lookups.push(
      adminDb.collection('students').where('email', '==', email).limit(5).get().catch(() => null),
      adminDb.collection('individualStudents').where('email', '==', email).limit(5).get().catch(() => null)
    );
  }

  const snapshots = await Promise.all(lookups);
  snapshots.forEach((snap) => {
    if (!snap) return;
    if (Array.isArray(snap.docs)) {
      snap.docs.forEach((doc: any) => absorb(doc));
    } else if (snap.exists) {
      absorb(snap);
    }
  });

  if (user.schoolId) schoolIds.add(String(user.schoolId).trim());
  if (user.schoolName) schoolNames.add(normStr(user.schoolName));
  [user.class, user.grade, user.classLevel].forEach((v) => {
    if (v) classesForStudent.add(normStr(v));
  });
  if (user.programId) programIds.add(normStr(user.programId));
  [user.programName, user.plan, user.track].forEach((v) => {
    if (v) programNames.add(normStr(v));
  });

  return { ids, emails, schoolIds, schoolNames, classes: classesForStudent, programIds, programNames };
};

const resolveParentChildrenIdentities = async (
  uid: string,
  decoded: any,
  user: any,
  lockedChildSet: Set<string>
): Promise<ParentChildIdentity[]> => {
  const emailValues = Array.from(
    new Set(
      [user.email, decoded?.email]
        .filter(Boolean)
        .flatMap((v) => {
          const raw = String(v).trim();
          return [raw, raw.toLowerCase()];
        })
        .filter(Boolean)
    )
  );
  const childDocs = new Map<string, any>();

  const lookups: Promise<any>[] = [
    adminDb.collection('parents').doc(uid).get().catch(() => null),
  ];
  for (const field of ['parentId', 'parentUid', 'parentUserId', 'guardianId']) {
    lookups.push(
      adminDb.collection('students').where(field, '==', uid).limit(25).get().catch(() => null),
      adminDb.collection('individualStudents').where(field, '==', uid).limit(25).get().catch(() => null)
    );
  }
  for (const email of emailValues) {
    lookups.push(
      adminDb.collection('students').where('parentEmail', '==', email).limit(25).get().catch(() => null),
      adminDb.collection('individualStudents').where('parentEmail', '==', email).limit(25).get().catch(() => null),
      adminDb.collection('students').where('guardianEmail', '==', email).limit(25).get().catch(() => null),
      adminDb.collection('individualStudents').where('guardianEmail', '==', email).limit(25).get().catch(() => null)
    );
  }

  const results = await Promise.all(lookups);
  const explicitChildIds = new Set<string>();
  const collectChildRef = (c: any) => {
    const cid = typeof c === 'string' ? c : c?.id || c?.studentId || c?.uid;
    if (cid) explicitChildIds.add(String(cid).trim());
  };
  const collectParentArrays = (data: any) => {
    if (!data) return;
    for (const key of ['children', 'linkedStudentIds', 'linkedStudentUids', 'studentIds']) {
      if (Array.isArray(data[key])) data[key].forEach(collectChildRef);
    }
  };
  collectParentArrays(user);

  const mergeChildDoc = (docId: string, data: any) => {
    const prev = childDocs.get(docId) || {};
    childDocs.set(docId, { ...prev, ...data });
  };

  results.forEach((res) => {
    if (!res) return;
    if (Array.isArray(res.docs)) {
      res.docs.forEach((d: any) => mergeChildDoc(d.id, d.data() || {}));
    } else if (res.exists) {
      collectParentArrays(res.data() || {});
    }
  });

  const emailLowerSet = new Set(emailValues.map((e) => e.toLowerCase()));
  const studentBelongsToParent = (data: any): boolean => {
    if (!data || typeof data !== 'object') return false;
    const statusNorm = String(data.status || data.accountStatus || '').trim().toLowerCase();
    if (
      data.deleted === true ||
      data.isDeleted === true ||
      data.archived === true ||
      data.unlinkedFromParent === true ||
      Boolean(data.deletedAt) ||
      ['deleted', 'archived', 'unlinked', 'removed'].includes(statusNorm)
    ) {
      return false;
    }
    const pIds = [data.parentId, data.parentUid, data.parentUserId, data.guardianId]
      .map((v) => String(v || '').trim())
      .filter(Boolean);
    if (pIds.includes(uid)) return true;
    if (pIds.some((id) => !id.includes('@') && id !== uid)) return false;
    const dEmail = String(data.parentEmail || data.guardianEmail || '').trim().toLowerCase();
    return Boolean(dEmail && emailLowerSet.has(dEmail));
  };

  for (const cid of explicitChildIds) {
    const [sDoc, iDoc] = await Promise.all([
      adminDb.collection('students').doc(cid).get().catch(() => null),
      adminDb.collection('individualStudents').doc(cid).get().catch(() => null),
    ]);
    if (sDoc?.exists && studentBelongsToParent(sDoc.data())) mergeChildDoc(sDoc.id, sDoc.data() || {});
    if (iDoc?.exists && studentBelongsToParent(iDoc.data())) mergeChildDoc(iDoc.id, iDoc.data() || {});
  }

  const childIdentities: ParentChildIdentity[] = [];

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

    [data.id, data.studentId, data.studentDocId, data.individualStudentId, data.firebaseUid, data.uid, data.linkedStudentId].forEach(
      (v) => {
        if (v) ids.add(String(v).trim());
      }
    );
    [data.email, data.studentEmail].forEach((v) => {
      if (v) emails.add(normStr(v));
    });
    if (data.schoolId) schoolIds.add(String(data.schoolId).trim());
    [data.schoolName, data.school].forEach((v) => {
      if (v) schoolNames.add(normStr(v));
    });
    [data.class, data.grade, data.classLevel, data.year, data.level].forEach((v) => {
      if (v) classesForChild.add(normStr(v));
    });
    [data.programId, data.assignedProgramId, data.programmeId].forEach((v) => {
      if (v) programIds.add(normStr(v));
    });
    [data.programName, data.programmeName, data.program, data.plan, data.track, data.programTitle].forEach((v) => {
      if (v) programNames.add(normStr(v));
    });
    if (Array.isArray(data.subjects)) {
      data.subjects.forEach((s: any) => {
        if (typeof s === 'string' && s.trim()) programNames.add(normStr(s));
      });
    }

    childIdentities.push({
      childId: docId,
      childName: String(data.name || data.fullName || data.studentName || 'Student'),
      identity: {
        ids,
        emails,
        schoolIds,
        schoolNames,
        classes: classesForChild,
        programIds,
        programNames,
      },
    });
  }

  return childIdentities;
};

/**
 * Executes role-scoped Firestore queries against `classSchedules` so no role triggers
 * an unfiltered full-collection read. Applies optional `fromDate` / `toDate` bounds cleanly.
 */
async function queryScopedSchedules(params: {
  viewerRole: ReturnType<typeof resolveScheduleViewerRole>;
  uid: string;
  userEmail?: string;
  schoolScope?: SchoolAuthScope;
  studentIdentity?: StudentMatchIdentity;
  parentChildren?: ParentChildIdentity[];
  tutorIdentity?: TutorMatchIdentity;
  tutorScope?: TutorAuthScope;
  adminFilters?: { schoolId?: string; studentId?: string; tutorId?: string };
  fromDate?: string;
  toDate?: string;
  limit: number;
}): Promise<Array<Record<string, any>>> {
  const col = adminDb.collection('classSchedules');
  const applyDateBounds = (q: FirebaseFirestore.Query): FirebaseFirestore.Query => {
    let next = q;
    if (params.fromDate && isValidDateKey(params.fromDate)) {
      next = next.where('date', '>=', params.fromDate);
    }
    if (params.toDate && isValidDateKey(params.toDate)) {
      next = next.where('date', '<=', params.toDate);
    }
    return next;
  };

  const perQueryLimit = Math.max(50, Math.min(500, params.limit * 2));
  const queries: Array<Promise<FirebaseFirestore.QuerySnapshot | null>> = [];

  if (params.viewerRole === 'SCHOOL') {
    const rawSchoolIds = Array.from(params.schoolScope?.schoolIds || []).filter(Boolean);
    for (const batch of chunkValues(rawSchoolIds, 10)) {
      queries.push(
        applyDateBounds(col.where('schoolId', 'in', batch))
          .orderBy('date', 'asc')
          .limit(perQueryLimit)
          .get()
          .catch(() => col.where('schoolId', 'in', batch).limit(perQueryLimit).get().catch(() => null))
      );
    }
    return collectDocsIntoMap(queries);
  }

  if (params.viewerRole === 'STUDENT' || params.viewerRole === 'INDIVIDUAL_STUDENT') {
    const idList = Array.from(params.studentIdentity?.ids || [params.uid]).filter(Boolean);
    for (const batch of chunkValues(idList, 10)) {
      queries.push(
        applyDateBounds(col.where('studentId', 'in', batch))
          .orderBy('date', 'asc')
          .limit(perQueryLimit)
          .get()
          .catch(() => col.where('studentId', 'in', batch).limit(perQueryLimit).get().catch(() => null))
      );
    }
    const emailList = Array.from(params.studentIdentity?.emails || []).filter(Boolean);
    for (const batch of chunkValues(emailList, 10)) {
      queries.push(col.where('studentEmail', 'in', batch).limit(perQueryLimit).get().catch(() => null));
    }
    const schoolIdList = Array.from(params.studentIdentity?.schoolIds || []).filter(Boolean);
    for (const batch of chunkValues(schoolIdList, 10)) {
      queries.push(
        applyDateBounds(col.where('schoolId', 'in', batch))
          .orderBy('date', 'asc')
          .limit(perQueryLimit)
          .get()
          .catch(() => col.where('schoolId', 'in', batch).limit(perQueryLimit).get().catch(() => null))
      );
    }
    return collectDocsIntoMap(queries);
  }

  if (params.viewerRole === 'PARENT') {
    queries.push(
      applyDateBounds(col.where('parentId', '==', params.uid))
        .orderBy('date', 'asc')
        .limit(perQueryLimit)
        .get()
        .catch(() => col.where('parentId', '==', params.uid).limit(perQueryLimit).get().catch(() => null))
    );
    if (params.userEmail) {
      queries.push(col.where('parentEmail', '==', params.userEmail).limit(perQueryLimit).get().catch(() => null));
    }
    const allChildIds = Array.from(
      new Set(
        (params.parentChildren || []).flatMap((c) => Array.from(c.identity.ids)).filter(Boolean)
      )
    );
    for (const batch of chunkValues(allChildIds, 10)) {
      queries.push(col.where('studentId', 'in', batch).limit(perQueryLimit).get().catch(() => null));
    }
    const allChildSchoolIds = Array.from(
      new Set(
        (params.parentChildren || []).flatMap((c) => Array.from(c.identity.schoolIds)).filter(Boolean)
      )
    );
    for (const batch of chunkValues(allChildSchoolIds, 10)) {
      queries.push(col.where('schoolId', 'in', batch).limit(perQueryLimit).get().catch(() => null));
    }
    return collectDocsIntoMap(queries);
  }

  if (params.viewerRole === 'TUTOR') {
    const tutorIds = Array.from(params.tutorIdentity?.ids || [params.uid]).filter(Boolean);
    for (const batch of chunkValues(tutorIds, 10)) {
      queries.push(
        applyDateBounds(col.where('tutorId', 'in', batch))
          .orderBy('date', 'asc')
          .limit(perQueryLimit)
          .get()
          .catch(() => col.where('tutorId', 'in', batch).limit(perQueryLimit).get().catch(() => null))
      );
      queries.push(col.where('createdByUid', 'in', batch).limit(perQueryLimit).get().catch(() => null));
      queries.push(col.where('staffId', 'in', batch).limit(perQueryLimit).get().catch(() => null));
    }
    if (params.userEmail) {
      queries.push(col.where('tutorEmail', '==', params.userEmail).limit(perQueryLimit).get().catch(() => null));
    }
    const schoolIds = Array.from(params.tutorScope?.schoolIds || []).filter(Boolean);
    for (const batch of chunkValues(schoolIds, 10)) {
      queries.push(col.where('schoolId', 'in', batch).limit(perQueryLimit).get().catch(() => null));
    }
    const studentIds = Array.from(params.tutorScope?.studentIds || []).filter(Boolean);
    for (const batch of chunkValues(studentIds, 10)) {
      queries.push(col.where('studentId', 'in', batch).limit(perQueryLimit).get().catch(() => null));
    }
    return collectDocsIntoMap(queries);
  }

  // ADMIN (explicitly bounded + filter-scoped)
  let adminQuery: FirebaseFirestore.Query = col;
  if (params.adminFilters?.schoolId) {
    adminQuery = adminQuery.where('schoolId', '==', params.adminFilters.schoolId);
  } else if (params.adminFilters?.studentId) {
    adminQuery = adminQuery.where('studentId', '==', params.adminFilters.studentId);
  } else if (params.adminFilters?.tutorId) {
    adminQuery = adminQuery.where('tutorId', '==', params.adminFilters.tutorId);
  }
  const snap = await applyDateBounds(adminQuery)
    .orderBy('date', 'asc')
    .limit(Math.max(100, Math.min(1000, params.limit * 2)))
    .get()
    .catch(() => adminQuery.limit(Math.max(100, Math.min(1000, params.limit * 2))).get());
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  try {
    const entitlementGuard = await enforceEntitlementOrLock(event);
    if (entitlementGuard.ok === false) return entitlementGuard.response;
    const lockedChildSet = new Set(entitlementGuard.entitlement.lockedChildIds || []);

    const { decoded, user, uid } = await requireUser(event);
    const viewerRole = resolveScheduleViewerRole(user.role);
    if (!viewerRole) {
      return json(403, {
        error: 'Your account role is not authorized to access class schedules.',
        code: 'ROLE_FORBIDDEN',
      });
    }

    const isAdminUser = viewerRole === 'ADMIN';
    const isTutorUser = viewerRole === 'TUTOR';
    const method = event.httpMethod || 'GET';
    const params = event.queryStringParameters || {};

    if (method === 'GET') {
      const requestedSchoolId = String(params.schoolId || '').trim();
      const requestedStudentId = String(params.studentId || '').trim();
      const requestedTutorId = String(params.tutorId || '').trim();
      const fromDate = String(params.fromDate || '').trim();
      const toDate = String(params.toDate || '').trim();
      const statusFilter = String(params.status || '').trim().toUpperCase();
      const limit = Math.max(1, Math.min(500, Number(params.limit || 250)));
      const cursor = params.cursor ? String(params.cursor).trim() : null;

      let schoolScope: SchoolAuthScope | undefined;
      let studentIdentity: StudentMatchIdentity | undefined;
      let parentChildren: ParentChildIdentity[] | undefined;
      let tutorIdentity: TutorMatchIdentity | undefined;
      let tutorScope: TutorAuthScope | undefined;

      if (viewerRole === 'SCHOOL') {
        schoolScope = await resolveVerifiedSchoolScope(uid, decoded, user);
        if (
          requestedSchoolId &&
          !schoolScope.schoolIds.has(requestedSchoolId) &&
          !schoolScope.schoolIds.has(normStr(requestedSchoolId))
        ) {
          return json(403, {
            error: 'Cross-school schedule access is not permitted.',
            code: 'CROSS_SCHOOL_ACCESS_DENIED',
          });
        }
      } else if (viewerRole === 'STUDENT' || viewerRole === 'INDIVIDUAL_STUDENT') {
        studentIdentity = await resolveStudentIdentity(uid, decoded, user);
      } else if (viewerRole === 'PARENT') {
        parentChildren = await resolveParentChildrenIdentities(uid, decoded, user, lockedChildSet);
      } else if (isTutorUser) {
        tutorIdentity = await resolveTutorIdentity(uid, decoded, user);
        tutorScope = await resolveTutorScope(uid, user, tutorIdentity);
      }

      const rawRecords = await queryScopedSchedules({
        viewerRole,
        uid,
        userEmail: String(user.email || decoded?.email || '').trim(),
        schoolScope,
        studentIdentity,
        parentChildren,
        tutorIdentity,
        tutorScope,
        adminFilters: isAdminUser
          ? {
              schoolId: requestedSchoolId || undefined,
              studentId: requestedStudentId || undefined,
              tutorId: requestedTutorId || undefined,
            }
          : undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        limit,
      });

      const nowDate = new Date();
      const lagosNow = getLagosNowParts(nowDate);

      const filteredResult = filterAndNormalizeSchedulesForViewer({
        viewerRole,
        uid,
        userEmail: String(user.email || decoded?.email || '').trim(),
        viewerTimeZone: await (async () => {
          let orgDefault = ORG_DEFAULT_TIME_ZONE;
          try {
            const gs = await adminDb.collection('settings').doc('global').get();
            const rawOrgTz = gs.exists ? gs.data()?.defaultSchedulingTimeZone : null;
            if (isValidIanaTimeZone(rawOrgTz)) orgDefault = rawOrgTz;
          } catch {
            // Keep default Africa/Lagos
          }
          let adminAssignedTz = user.adminAssignedTimeZone || null;
          let adminEnforcedTz: string | boolean | null = user.adminEnforcedTimeZone ?? null;
          if ((!adminAssignedTz || !adminEnforcedTz) && user.studentDocId) {
            const sDoc = await adminDb
              .collection('individualStudents')
              .doc(String(user.studentDocId))
              .get()
              .catch(() => null);
            if (sDoc?.exists) {
              if (!adminAssignedTz) adminAssignedTz = sDoc.data()?.adminAssignedTimeZone || null;
              if (!adminEnforcedTz) adminEnforcedTz = sDoc.data()?.adminEnforcedTimeZone ?? null;
            }
          }
          return resolveEffectiveTimeZone({
            userTimeZone: user.timeZone || null,
            adminAssignedTimeZone: adminAssignedTz,
            adminEnforcedTimeZone: adminEnforcedTz,
            browserTimeZone: params.viewerTimeZone || params.timeZone || null,
            orgDefaultTimeZone: orgDefault,
          }).timeZone;
        })(),
        includeConflicted: isAdminUser && String(params.includeConflicted || '').toLowerCase() === 'true',
        rawRecords,
        schoolScope,
        studentIdentity,
        parentChildren,
        lockedChildIds: lockedChildSet,
        tutorIdentity,
        tutorScope,
        adminFilters: isAdminUser
          ? {
              schoolId: requestedSchoolId || undefined,
              studentId: requestedStudentId || undefined,
              tutorId: requestedTutorId || undefined,
            }
          : undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        statusFilter: statusFilter || undefined,
        limit,
        cursor,
        now: nowDate,
      });

      // Idempotent automatic completion reconciliation ONLY across this viewer's authorized active schedules
      const authorizedRawById = new Map(rawRecords.map((r) => [String(r.id), r]));
      const authorizedCandidates = filteredResult.schedules
        .map((s) => authorizedRawById.get(s.id))
        .filter((r): r is Record<string, any> => Boolean(r)) as any[];
      const reconciliationPatches = planAutomaticCompletionReconciliation(authorizedCandidates, nowDate);
      if (reconciliationPatches.length > 0) {
        try {
          let batch = adminDb.batch();
          let writes = 0;
          for (const patch of reconciliationPatches) {
            const ref = adminDb.collection('classSchedules').doc(patch.id);
            batch.set(
              ref,
              {
                status: patch.status,
                completionSource: patch.completionSource,
                completedAt: patch.completedAt,
                updatedAt: nowDate,
              },
              { merge: true }
            );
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

      const groups = new Map<string, any>();
      filteredResult.schedules.forEach((r) => {
        const gid = String(r.scheduleGroupId || r.id);
        if (!groups.has(gid)) {
          groups.set(gid, {
            scheduleGroupId: gid,
            targetType: r.targetType || 'SCHOOL',
            schoolId: r.associations.schoolId,
            schoolName: r.associations.schoolName,
            studentId: r.associations.studentId,
            studentName: r.associations.studentName,
            parentId: r.associations.parentId,
            title: r.title,
            programId: r.programId,
            programName: r.programName,
            tutorId: r.associations.tutorId,
            tutorName: r.associations.tutorName,
            scheduleTimeZone: r.scheduleTimeZone,
            startDate: (r as any).startDate || r.date,
            startTime: r.startTime,
            endTime: r.endTime,
            recurring: (r as any).recurring !== false,
            deliveryMode: r.deliveryMode,
            locationRoom: r.locationRoom,
            weeks: (r as any).occurrenceTotal || 1,
            classLevels: r.associations.classLevels,
            occurrences: [],
          });
        }
        groups.get(gid).occurrences.push(r);
      });

      return json(200, {
        schedules: filteredResult.schedules,
        ...(isAdminUser ? { conflictedSchedules: filteredResult.conflictedSchedules } : {}),
        effectiveTimeZone: filteredResult.effectiveTimeZone,
        orgDefaultTimeZone: ORG_DEFAULT_TIME_ZONE,
        groups: Array.from(groups.values()),
        classes,
        pagination: filteredResult.pagination,
        viewerRole,
        lagosNow,
      });
    }

    if (method === 'POST') {
      if (!isAdminUser && !isTutorUser) {
        return json(403, { error: 'Only authorised administrators and faculty can create class schedules.' });
      }
      const body = JSON.parse(event.body || '{}');
      const actorName = String(user.name || user.fullName || user.displayName || decoded.email || 'Faculty').trim();
      const actor = { uid, name: actorName, role: viewerRole };
      const nowDate = new Date();

      let orgDefaultTimeZone = ORG_DEFAULT_TIME_ZONE;
      try {
        const gs = await adminDb.collection('settings').doc('global').get();
        const rawOrgTz = gs.exists ? gs.data()?.defaultSchedulingTimeZone : null;
        if (isValidIanaTimeZone(rawOrgTz)) orgDefaultTimeZone = rawOrgTz;
      } catch {
        // Keep Africa/Lagos default
      }

      const rawScheduleTz = body.scheduleTimeZone || body.timeZone;
      if (rawScheduleTz && !isValidIanaTimeZone(rawScheduleTz)) {
        return json(400, { error: `Invalid IANA scheduling time zone "${String(rawScheduleTz)}".` });
      }
      const scheduleTimeZone = normalizeIanaTimeZone(rawScheduleTz, orgDefaultTimeZone);

      // Batch custom occurrences pathway (used by AdminClassSchedules multi-day/slot-group timetables)
      if (Array.isArray(body.occurrences) && body.occurrences.length > 0) {
        if (!isAdminUser) {
          return json(403, { error: 'Batch custom occurrence creation requires administrator privileges.' });
        }
        const batchGroupId =
          String(body.scheduleGroupId || '').trim() || adminDb.collection('classSchedules').doc().id;
        const prepared: Array<Record<string, any>> = [];
        for (const item of body.occurrences.slice(0, 200)) {
          const itemDate = String(item?.date || '').trim();
          const itemStart = String(item?.startTime || '').trim();
          const itemEnd = String(item?.endTime || '').trim();
          if (!isValidDateKey(itemDate) || !isValidTime24(itemStart) || !isValidTime24(itemEnd)) {
            return json(400, { error: 'Each occurrence requires valid date (YYYY-MM-DD), startTime, and endTime.' });
          }
          const itemTz = isValidIanaTimeZone(item?.scheduleTimeZone)
            ? String(item.scheduleTimeZone).trim()
            : scheduleTimeZone;
          const itemLinkCheck = validateMeetingLinkUrl(String(item?.meetingLink || ''));
          if (String(item?.meetingLink || '').trim() && !itemLinkCheck.valid) {
            return json(400, { error: itemLinkCheck.error || 'Please provide a valid HTTPS meeting link.' });
          }
          const itemMode = String(item?.deliveryMode || 'online').toLowerCase() === 'physical' ? 'physical' : 'online';
          const occId = String(item?.id || '').trim() || adminDb.collection('classSchedules').doc().id;
          const anchorCfg = resolveRecurrenceAnchorConfig({
            targetType: item?.targetType,
            requestedAnchorMode: item?.recurrenceAnchorMode ?? body.recurrenceAnchorMode,
            requestedAnchorTimeZone: item?.recurrenceAnchorTimeZone ?? body.recurrenceAnchorTimeZone ?? itemTz,
            scheduleTimeZone: itemTz,
            orgDefaultTimeZone,
          });
          prepared.push({
            ...item,
            id: occId,
            scheduleGroupId: String(item?.scheduleGroupId || batchGroupId),
            scheduleTimeZone: anchorCfg.recurrenceAnchorTimeZone,
            recurrenceAnchorMode: anchorCfg.recurrenceAnchorMode,
            recurrenceAnchorTimeZone: anchorCfg.recurrenceAnchorTimeZone,
            baseStartTime: String(item?.baseStartTime || itemStart),
            baseEndTime: String(item?.baseEndTime || itemEnd),
            deliveryMode: itemMode,
            meetingLink: itemMode === 'online' ? itemLinkCheck.normalizedUrl : '',
            defaultMeetingLink: itemMode === 'online' ? itemLinkCheck.normalizedUrl : '',
            linkSource: item?.linkSource || 'INHERITED',
            platform: itemMode === 'online' ? itemLinkCheck.platform : 'In-Person',
            createdBy: uid,
            createdByUid: uid,
            createdByName: actorName,
            createdByRole: viewerRole,
            createdAt: nowDate,
            updatedAt: nowDate,
          });
        }

        const result = await createScheduleOccurrencesWithConflictSafety(adminDb, {
          occurrences: prepared,
          actor,
          conflictSource: 'CREATION',
          quarantineOnConflict: body.quarantineOnConflict !== false,
          defaultTimeZone: scheduleTimeZone,
        });

        const firstConfirmedBatch = prepared.find((_, i) => result.outcomes[i]?.status === 'SCHEDULED');
        if (firstConfirmedBatch && body.sendConfirmationNotification !== false) {
          await dispatchScheduleLifecycleNotificationsSafe({
            schedule: firstConfirmedBatch,
            kind: 'CONFIRMATION',
            revisionToken: batchGroupId,
          });
        }

        return json(201, {
          created: true,
          scheduleGroupId: batchGroupId,
          occurrences: prepared.length,
          scheduledCount: result.scheduledCount,
          conflictedCount: result.conflictedCount,
          conflictedOccurrences: result.conflictedOccurrences,
          outcomes: result.outcomes,
          scheduleTimeZone,
        });
      }

      const targetType = String(body.targetType || 'SCHOOL').toUpperCase();
      const title = String(body.title || '').trim();
      const tutorId = isAdminUser ? String(body.tutorId || '').trim() : uid;
      const tutorName = isAdminUser ? String(body.tutorName || '').trim() : String(body.tutorName || actorName).trim();
      const extraTutorIds: string[] = Array.isArray(body.tutorIds)
        ? body.tutorIds.map((v: any) => String(v || '').trim()).filter(Boolean)
        : [];
      const coTutorIds: string[] = Array.isArray(body.coTutorIds)
        ? body.coTutorIds.map((v: any) => String(v || '').trim()).filter(Boolean)
        : [];
      const startDate = String(body.startDate || body.date || '').trim();
      const startTime = String(body.startTime || '').trim();
      const endTime = String(body.endTime || '').trim();
      const deliveryMode = String(body.deliveryMode || 'online').toLowerCase() === 'physical' ? 'physical' : 'online';
      const locationRoom = deliveryMode === 'physical' ? String(body.locationRoom || '').trim() : '';
      const durationMinutes = Number(body.durationMinutes || 0) || undefined;
      const recurring = body.recurring !== false;
      const weeks = Math.min(52, Math.max(1, Number(body.weeks || 12)));
      const selectedDays: string[] | undefined = Array.isArray(body.selectedDays)
        ? body.selectedDays.map((v: any) => String(v || '').trim()).filter(Boolean)
        : undefined;

      if (!title || !startDate || !startTime || !endTime) {
        return json(400, { error: 'Title, start date, start time, and end time are required.' });
      }
      if (!isValidDateKey(startDate)) {
        return json(400, { error: 'Start date must be a valid YYYY-MM-DD date.' });
      }
      if (!isValidTime24(startTime) || !isValidTime24(endTime) || parseTimeToMinutes(endTime) <= parseTimeToMinutes(startTime)) {
        return json(400, { error: 'Valid startTime and endTime (with endTime after startTime) are required.' });
      }

      const initialLinkCheck = validateMeetingLinkUrl(String(body.meetingLink || ''));
      if (String(body.meetingLink || '').trim() && !initialLinkCheck.valid) {
        return json(400, { error: initialLinkCheck.error || 'Please provide a valid HTTPS meeting link.' });
      }
      const initialLink = deliveryMode === 'online' ? initialLinkCheck.normalizedUrl : '';
      const initialPlatform = deliveryMode === 'online' ? initialLinkCheck.platform : 'In-Person';

      if (isTutorUser) {
        const identity = await resolveTutorIdentity(uid, decoded, user);
        const tutorScope = await resolveTutorScope(uid, user, identity);
        if (targetType === 'STUDENT' || targetType === 'INDIVIDUAL' || targetType === 'PRIVATE') {
          const sid = String(body.studentId || '').trim();
          if (!sid || !tutorScope.studentIds.has(sid)) {
            return json(403, { error: 'You are not assigned to schedule sessions for this student.' });
          }
        } else {
          const schId = String(body.schoolId || '').trim();
          if (!schId || !tutorScope.schoolIds.has(schId)) {
            return json(403, { error: 'You are not assigned to schedule sessions for this school.' });
          }
        }
      }

      const anchorCfg = resolveRecurrenceAnchorConfig({
        targetType,
        requestedAnchorMode: body.recurrenceAnchorMode,
        requestedAnchorTimeZone: body.recurrenceAnchorTimeZone || scheduleTimeZone,
        scheduleTimeZone,
        orgDefaultTimeZone,
      });
      const effectiveSeriesTimeZone = anchorCfg.recurrenceAnchorTimeZone;

      const groupId = String(body.scheduleGroupId || '').trim() || adminDb.collection('classSchedules').doc().id;
      const count = recurring ? weeks : 1;
      const expanded = expandWeeklyOccurrencesInTimeZone({
        startDate,
        startTime,
        endTime,
        scheduleTimeZone: effectiveSeriesTimeZone,
        selectedDays: recurring ? selectedDays : undefined,
        weeks: count,
      });

      const occurrencesToCreate: Array<Record<string, any>> = [];
      const commonBase = {
        scheduleGroupId: groupId,
        title,
        programId: String(body.programId || ''),
        programName: String(body.programName || title),
        tutorId,
        tutorName,
        ...(extraTutorIds.length ? { tutorIds: Array.from(new Set([tutorId, ...extraTutorIds].filter(Boolean))) } : {}),
        ...(coTutorIds.length ? { coTutorIds } : {}),
        tutorEmail: String(user.email || decoded?.email || ''),
        deliveryMode,
        locationRoom,
        ...(durationMinutes ? { durationMinutes } : {}),
        meetingLink: initialLink,
        defaultMeetingLink: initialLink,
        linkSource: 'INHERITED',
        platform: initialPlatform,
        ...(initialLink
          ? {
              meetingLinkUpdatedByUid: uid,
              meetingLinkUpdatedByName: actorName,
              meetingLinkUpdatedAt: nowDate,
            }
          : {}),
        startDate,
        scheduleTimeZone: effectiveSeriesTimeZone,
        recurrenceAnchorMode: anchorCfg.recurrenceAnchorMode,
        recurrenceAnchorTimeZone: effectiveSeriesTimeZone,
        baseStartTime: startTime,
        baseEndTime: endTime,
        recurring,
        recurrence: recurring ? 'WEEKLY' : 'ONCE',
        ...(selectedDays?.length ? { selectedDays } : {}),
        occurrenceTotal: expanded.length,
        createdBy: uid,
        createdByUid: uid,
        createdByName: actorName,
        createdByRole: viewerRole,
        createdAt: nowDate,
        updatedAt: nowDate,
      };

      if (targetType === 'STUDENT' || targetType === 'INDIVIDUAL' || targetType === 'PRIVATE' || targetType === 'PARENT') {
        const studentId = String(body.studentId || '').trim();
        if (!studentId && !body.studentName) {
          return json(400, { error: 'Private student name or student ID is required.' });
        }
        expanded.forEach((slot, idx) => {
          const ref = adminDb.collection('classSchedules').doc();
          occurrencesToCreate.push({
            ...commonBase,
            id: ref.id,
            targetType: targetType === 'PARENT' ? 'PARENT' : 'STUDENT',
            studentId,
            studentName: String(body.studentName || ''),
            parentId: String(body.parentId || ''),
            parentName: String(body.parentName || ''),
            parentEmail: String(body.parentEmail || ''),
            studentEmail: String(body.studentEmail || ''),
            date: slot.date,
            dayOfWeek: slot.dayOfWeek,
            startTime: slot.startTime,
            endTime: slot.endTime,
            startAt: slot.startAt,
            endAt: slot.endAt,
            startAtIso: slot.startAtIso,
            endAtIso: slot.endAtIso,
            dstAdjustment: slot.dstAdjustment,
            occurrenceNumber: idx + 1,
          });
        });
      } else {
        const schoolId = String(body.schoolId || '').trim();
        const schoolName = String(body.schoolName || '').trim();
        const rawClassLevels = Array.isArray(body.classLevels)
          ? body.classLevels.map((v: any) => String(v || '').trim()).filter(Boolean)
          : body.classLevel
            ? [String(body.classLevel).trim()]
            : [];
        const classLevels = rawClassLevels.length > 0 ? rawClassLevels : normalizeClasses(body);
        if (!schoolId || !classLevels.length) {
          return json(400, { error: 'School and at least one class level are required for school schedules.' });
        }
        const schoolSnap = await adminDb.collection('schools').doc(schoolId).get();
        const resolvedSchoolName = schoolName || String(schoolSnap.data()?.name || 'School');
        const combinedSingleDoc = body.combineClasses !== false;

        expanded.forEach((slot, idx) => {
          if (combinedSingleDoc) {
            const ref = adminDb.collection('classSchedules').doc();
            occurrencesToCreate.push({
              ...commonBase,
              id: ref.id,
              targetType: 'SCHOOL',
              schoolId,
              schoolName: resolvedSchoolName,
              classLevel: classLevels.join(', '),
              classLevels,
              date: slot.date,
              dayOfWeek: slot.dayOfWeek,
              startTime: slot.startTime,
              endTime: slot.endTime,
              startAt: slot.startAt,
              endAt: slot.endAt,
              startAtIso: slot.startAtIso,
              endAtIso: slot.endAtIso,
              dstAdjustment: slot.dstAdjustment,
              occurrenceNumber: idx + 1,
            });
          } else {
            for (const classLevel of classLevels) {
              const ref = adminDb.collection('classSchedules').doc();
              occurrencesToCreate.push({
                ...commonBase,
                id: ref.id,
                targetType: 'SCHOOL',
                schoolId,
                schoolName: resolvedSchoolName,
                classLevel,
                classLevels,
                date: slot.date,
                dayOfWeek: slot.dayOfWeek,
                startTime: slot.startTime,
                endTime: slot.endTime,
                startAt: slot.startAt,
                endAt: slot.endAt,
                startAtIso: slot.startAtIso,
                endAtIso: slot.endAtIso,
                dstAdjustment: slot.dstAdjustment,
                occurrenceNumber: idx + 1,
              });
            }
          }
        });
      }

      const result = await createScheduleOccurrencesWithConflictSafety(adminDb, {
        occurrences: occurrencesToCreate,
        actor,
        conflictSource: 'CREATION',
        quarantineOnConflict: body.quarantineOnConflict !== false,
        defaultTimeZone: effectiveSeriesTimeZone,
      });

      const firstConfirmed = occurrencesToCreate.find((_, i) => result.outcomes[i]?.status === 'SCHEDULED');
      if (firstConfirmed && body.sendConfirmationNotification !== false) {
        await dispatchScheduleLifecycleNotificationsSafe({
          schedule: firstConfirmed,
          kind: 'CONFIRMATION',
          revisionToken: groupId,
        });
      }

      return json(201, {
        created: true,
        scheduleGroupId: groupId,
        occurrences: occurrencesToCreate.length,
        scheduledCount: result.scheduledCount,
        conflictedCount: result.conflictedCount,
        conflictedOccurrences: result.conflictedOccurrences,
        outcomes: result.outcomes,
        scheduleTimeZone: effectiveSeriesTimeZone,
        recurrenceAnchorMode: anchorCfg.recurrenceAnchorMode,
        recurrenceAnchorTimeZone: anchorCfg.recurrenceAnchorTimeZone,
      });
    }

    if (method === 'PATCH') {
      if (!isAdminUser && !isTutorUser) {
        return json(403, { error: 'Only assigned tutors and authorized administrators may update class schedules.' });
      }
      const body = JSON.parse(event.body || '{}');
      const action = String(body.action || '').trim().toLowerCase();
      const scheduleId = String(body.scheduleId || '').trim();
      const scheduleGroupId = String(body.scheduleGroupId || '').trim();
      const status = String(body.status || '').toUpperCase();
      const actorName = String(user.name || user.fullName || user.displayName || decoded.email || 'Faculty').trim();
      const actor = { uid, name: actorName, role: viewerRole };

      if (action === 'resolve_conflict') {
        if (!isAdminUser) {
          return json(403, { error: 'Only administrators may resolve class scheduling conflicts.' });
        }
        if (!scheduleId) {
          return json(400, { error: 'scheduleId is required to resolve a scheduling conflict.' });
        }
        const resolutionAction = String(body.resolutionAction || '').trim().toUpperCase() as ConflictResolutionAction;
        if (
          ![
            'CHANGE_TUTOR',
            'CHANGE_TIME',
            'DISCARD_PROPOSED_EDIT',
            'CANCEL_CLASS',
            'REVALIDATE_AND_ACTIVATE',
          ].includes(resolutionAction)
        ) {
          return json(400, { error: `Invalid conflict resolution action "${resolutionAction}".` });
        }
        const res = await resolveScheduleConflict(adminDb, {
          scheduleId,
          action: resolutionAction,
          actor,
          tutorId: body.tutorId ? String(body.tutorId).trim() : undefined,
          tutorName: body.tutorName ? String(body.tutorName).trim() : undefined,
          tutorIds: Array.isArray(body.tutorIds) ? body.tutorIds.map(String) : undefined,
          date: body.date ? String(body.date).trim() : undefined,
          startTime: body.startTime ? String(body.startTime).trim() : undefined,
          endTime: body.endTime ? String(body.endTime).trim() : undefined,
          scheduleTimeZone: body.scheduleTimeZone ? String(body.scheduleTimeZone).trim() : undefined,
          cancellationReason: body.cancellationReason ? String(body.cancellationReason).trim() : undefined,
        });
        return json(res.resolved ? 200 : 409, res as unknown as Record<string, unknown>);
      }

      if (action === 'migrate_legacy_schedules') {
        if (!isAdminUser) {
          return json(403, { error: 'Only administrators may run legacy schedule migration and conflict scanning.' });
        }
        const result = await scanAndBackfillLegacySchedules(adminDb, {
          actor,
          dryRun: Boolean(body.dryRun),
          limit: body.limit ? Number(body.limit) : 500,
        });
        return json(200, { ok: true, ...result });
      }

      if (action === 'update_meeting_link') {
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

        if (isTutorUser) {
          const identity = await resolveTutorIdentity(uid, decoded, user);
          const tutorScope = await resolveTutorScope(uid, user, identity);
          for (const entry of candidateDocs.values()) {
            if (!canTutorAccessScheduleRecord(entry.data, identity, tutorScope)) {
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
            updatedByRole: viewerRole,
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
        if (isTutorUser) {
          const identity = await resolveTutorIdentity(uid, decoded, user);
          const tutorScope = await resolveTutorScope(uid, user, identity);
          if (!canTutorAccessScheduleRecord(record, identity, tutorScope)) {
            return json(403, { error: 'You are not authorised to edit this class schedule.' });
          }
        }

        if (status) {
          const validation = validateStatusTransitionRequest({
            existing: record,
            scheduleId,
            status,
            reason:
              body.reason ??
              body.absenceReason ??
              body.cancellationReason ??
              body.rescheduleReason ??
              body.notCompletedReason,
            newDate: body.newDate ?? body.rescheduledDate,
            newStartTime: body.newStartTime ?? body.rescheduledStartTime,
            newEndTime: body.newEndTime ?? body.rescheduledEndTime,
            newTimeZone: body.newTimeZone ?? body.scheduleTimeZone,
          });
          if (validation.ok === false) {
            return json(validation.statusCode, { error: validation.error });
          }
          if (validation.idempotent) {
            return json(200, { updated: true, idempotent: true, scheduleId, status: validation.status });
          }

          const nowDate = new Date();
          const auditFields = {
            previousStatus: String(record.status || 'SCHEDULED').toUpperCase(),
            statusUpdatedAt: nowDate,
            statusUpdatedBy: uid,
            statusUpdatedByName: actorName,
            statusUpdatedByRole: viewerRole,
            updatedAt: nowDate,
            updatedBy: uid,
          };

          if (validation.status === 'RESCHEDULED' && validation.replacementId) {
            const replacementPayload = buildRescheduleReplacementPayload({
              sourceSchedule: record,
              sourceId: scheduleId,
              replacementId: validation.replacementId,
              newDate: validation.newDate!,
              newStartTime: validation.newStartTime!,
              newEndTime: validation.newEndTime!,
              newTimeZone: validation.newTimeZone,
              reason: validation.reason,
              now: nowDate,
            });
            const reschedResult = await rescheduleOccurrenceWithConflictSafety(adminDb, {
              sourceScheduleId: scheduleId,
              sourceRecord: record,
              replacementPayload,
              sourceAuditFields: auditFields,
              reason: validation.reason,
              actor,
            });
            if (!reschedResult.ok) {
              return json(409, {
                error: reschedResult.summary || 'Target reschedule slot conflicts with an existing class.',
                conflictDetected: true,
                conflicts: reschedResult.conflicts,
                preservedActiveBooking: true,
              });
            }
            await dispatchScheduleLifecycleNotificationsSafe({
              schedule: { ...record, id: scheduleId, status: 'RESCHEDULED', rescheduledToId: validation.replacementId },
              kind: 'RESCHEDULED',
              reason: validation.reason,
              replacementSummary: `${validation.newDate} ${validation.newStartTime}–${validation.newEndTime} (${validation.newTimeZone || record.scheduleTimeZone || 'Africa/Lagos'})`,
              revisionToken: validation.replacementId,
            });
            return json(200, {
              updated: true,
              scheduleId,
              status: 'RESCHEDULED',
              replacementId: validation.replacementId,
            });
          }

          const updateData: Record<string, any> = { status: validation.status, ...auditFields };
          if (validation.status === 'ABSENT') updateData.absenceReason = validation.reason;
          if (validation.status === 'CANCELLED') updateData.cancellationReason = validation.reason;
          if (validation.status === 'NOT_COMPLETED') {
            updateData.notCompletedReason = validation.reason;
            updateData.completionSource = 'TUTOR_OVERRIDE';
          }
          if (validation.status === 'COMPLETED') {
            updateData.completionSource = 'MANUAL';
            updateData.completedAt = nowDate;
          }
          if (['CANCELLED', 'ABSENT', 'NOT_COMPLETED'].includes(validation.status)) {
            await releaseScheduleSlotLocks(adminDb, { id: scheduleId, ...record });
          }
          await ref.set(updateData, { merge: true });
          if (validation.status === 'CANCELLED') {
            await dispatchScheduleLifecycleNotificationsSafe({
              schedule: { ...record, id: scheduleId, status: 'CANCELLED' },
              kind: 'CANCELLATION',
              reason: validation.reason,
            });
          }
          return json(200, { updated: true, scheduleId, status: validation.status });
        }

        const editable: any = {};
        ['title', 'programName', 'programId', 'startTime', 'endTime', 'meetingLink', 'date', 'startDate', 'deliveryMode', 'locationRoom'].forEach(
          (key) => {
            if (body[key] !== undefined) editable[key] = String(body[key]).trim();
          }
        );
        if (body.scheduleTimeZone !== undefined) {
          const nextTz = String(body.scheduleTimeZone || '').trim();
          if (!isValidIanaTimeZone(nextTz)) {
            return json(400, { error: `Invalid IANA scheduling time zone "${nextTz}".` });
          }
          editable.scheduleTimeZone = nextTz;
        }
        if (editable.date !== undefined) {
          if (!isValidDateKey(editable.date)) {
            return json(400, { error: 'Date must be a valid YYYY-MM-DD value.' });
          }
          editable.dayOfWeek = getLagosDayOfWeek(editable.date);
        }
        const effectiveStart = editable.startTime || record.startTime;
        const effectiveEnd = editable.endTime || record.endTime;
        if (editable.startTime !== undefined && !isValidTime24(editable.startTime)) {
          return json(400, { error: 'startTime must use HH:mm format.' });
        }
        if (editable.endTime !== undefined && !isValidTime24(editable.endTime)) {
          return json(400, { error: 'endTime must use HH:mm format.' });
        }
        if (
          (editable.startTime !== undefined || editable.endTime !== undefined) &&
          parseTimeToMinutes(effectiveEnd) <= parseTimeToMinutes(effectiveStart)
        ) {
          return json(400, { error: 'endTime must be after startTime.' });
        }

        if (body.durationMinutes !== undefined) editable.durationMinutes = Number(body.durationMinutes) || 60;
        if (body.classLevel !== undefined) editable.classLevel = String(body.classLevel).trim();
        if (Array.isArray(body.classLevels)) editable.classLevels = normalizeClasses(body);
        if (editable.meetingLink !== undefined) {
          const check = validateMeetingLinkUrl(editable.meetingLink);
          if (editable.meetingLink && !check.valid) {
            return json(400, { error: check.error || 'Please provide a valid HTTPS meeting URL.' });
          }
          editable.meetingLink = check.normalizedUrl;
          editable.platform = check.platform;
          editable.linkSource = 'CUSTOM_OVERRIDE';
        }
        if (isAdminUser && body.tutorId !== undefined) editable.tutorId = String(body.tutorId || '').trim();
        if (isAdminUser && body.tutorName !== undefined) editable.tutorName = String(body.tutorName || '').trim();
        if (isAdminUser && Array.isArray(body.tutorIds)) {
          editable.tutorIds = body.tutorIds.map((v: any) => String(v || '').trim()).filter(Boolean);
        }
        if (!Object.keys(editable).length) return json(400, { error: 'No editable schedule fields were supplied.' });

        const safeEdit = await updateScheduleWithConflictSafety(adminDb, {
          scheduleId,
          patch: editable,
          actor,
        });

        if (safeEdit.conflictDetected) {
          return json(409, {
            updated: false,
            error: safeEdit.summary || 'This schedule change conflicts with another active booking.',
            conflictDetected: true,
            preservedActiveBooking: safeEdit.preservedActiveBooking,
            conflicts: safeEdit.conflicts,
            pendingConflictEdit: safeEdit.pendingConflictEdit || null,
            scheduleId,
            status: safeEdit.status,
          });
        }
        if (
          editable.date !== undefined ||
          editable.startTime !== undefined ||
          editable.endTime !== undefined ||
          editable.scheduleTimeZone !== undefined
        ) {
          const updatedSnap = await ref.get().catch(() => null);
          const updatedSchedule = updatedSnap?.exists ? { id: scheduleId, ...(updatedSnap.data() || {}) } : { ...record, ...editable, id: scheduleId };
          await dispatchScheduleLifecycleNotificationsSafe({
            schedule: updatedSchedule,
            kind: 'TIME_ANCHOR_SHIFT',
            revisionToken: String(updatedSchedule.startAtIso || `${updatedSchedule.date}_${updatedSchedule.startTime}`),
          });
        }
        return json(200, { updated: true, scheduleId, changed: 1, status: safeEdit.status });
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
      if (isTutorUser) {
        const identity = await resolveTutorIdentity(uid, decoded, user);
        const tutorScope = await resolveTutorScope(uid, user, identity);
        const unauthorized = groupSnap.docs.some((d) => !canTutorAccessScheduleRecord(d.data() || {}, identity, tutorScope));
        if (unauthorized) return json(403, { error: 'You are not authorised to edit this recurring schedule.' });
      }

      const first = groupSnap.docs[0].data() || {};
      const updateData: any = {
        updatedAt: new Date(),
        updatedBy: uid,
        updatedByUid: uid,
        updatedByName: actorName,
        updatedByRole: viewerRole,
      };
      ['title', 'programName', 'programId', 'startTime', 'endTime', 'meetingLink', 'deliveryMode', 'locationRoom'].forEach(
        (key) => {
          if (body[key] !== undefined) updateData[key] = String(body[key]).trim();
        }
      );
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
        if (updateData.meetingLink && !check.valid) {
          return json(400, { error: check.error || 'Please provide a valid HTTPS meeting URL.' });
        }
        updateData.meetingLink = check.normalizedUrl;
        updateData.defaultMeetingLink = check.normalizedUrl;
        updateData.platform = check.platform;
      }
      if (body.weeks !== undefined) {
        updateData.occurrenceTotal = Math.min(52, Math.max(1, Number(body.weeks || first.occurrenceTotal || 1)));
      }
      if (body.scheduleTimeZone !== undefined) {
        const nextTz = String(body.scheduleTimeZone || '').trim();
        if (!isValidIanaTimeZone(nextTz)) {
          return json(400, { error: `Invalid IANA scheduling time zone "${nextTz}".` });
        }
        updateData.scheduleTimeZone = nextTz;
      }
      const anchorChanged = body.recurrenceAnchorMode !== undefined || body.recurrenceAnchorTimeZone !== undefined;
      if (anchorChanged) {
        const anchorCfg = resolveRecurrenceAnchorConfig({
          targetType: first.targetType,
          requestedAnchorMode: body.recurrenceAnchorMode ?? first.recurrenceAnchorMode,
          requestedAnchorTimeZone:
            body.recurrenceAnchorTimeZone ?? body.scheduleTimeZone ?? first.recurrenceAnchorTimeZone ?? first.scheduleTimeZone,
          scheduleTimeZone: updateData.scheduleTimeZone ?? first.scheduleTimeZone,
        });
        updateData.recurrenceAnchorMode = anchorCfg.recurrenceAnchorMode;
        updateData.recurrenceAnchorTimeZone = anchorCfg.recurrenceAnchorTimeZone;
        updateData.scheduleTimeZone = anchorCfg.recurrenceAnchorTimeZone;
      }
      if (isAdminUser) {
        if (body.tutorId !== undefined) updateData.tutorId = String(body.tutorId || '').trim();
        if (body.tutorName !== undefined) updateData.tutorName = String(body.tutorName || '').trim();
      }
      if (Object.keys(updateData).length <= 5) {
        return json(400, { error: 'No recurring schedule changes were supplied.' });
      }

      const selectedIdSet = new Set<string>(
        Array.isArray(body.selectedOccurrenceIds)
          ? body.selectedOccurrenceIds.map((v: any) => String(v || '').trim()).filter(Boolean)
          : []
      );
      if (scheduleId) selectedIdSet.add(scheduleId);
      const nowObj = new Date();
      const lagosNow = getLagosNowParts(nowObj);
      const affectsAvailability = Boolean(
        updateData.startTime !== undefined ||
          updateData.endTime !== undefined ||
          updateData.scheduleTimeZone !== undefined ||
          updateData.recurrenceAnchorMode !== undefined ||
          updateData.recurrenceAnchorTimeZone !== undefined ||
          updateData.tutorId !== undefined ||
          updateData.deliveryMode !== undefined ||
          updateData.locationRoom !== undefined
      );

      let changed = 0;
      let conflictedCount = 0;
      const conflictedIds: string[] = [];
      let sampleShiftedSchedule: Record<string, any> | null = null;

      if (affectsAvailability) {
        const targetDocs = groupSnap.docs.filter((d) => {
          const rec = d.data() || {};
          const resolved = resolveAuthoritativeScheduleStatus(rec, lagosNow);
          const recDate = String(rec.date || '').slice(0, 10);
          const isPastOrCompleted =
            ['COMPLETED', 'ATTENDED', 'NOT_COMPLETED'].includes(resolved.status) ||
            (recDate && recDate < lagosNow.dateKey);
          if (isPastOrCompleted && d.id !== scheduleId) return false;
          if (editScope === 'SELECTED_FUTURE' && !selectedIdSet.has(d.id)) return false;
          if (editScope === 'FUTURE_FROM_DATE' && anchorDate && recDate < anchorDate) return false;
          return true;
        });

        const recalcById = new Map<string, ReturnType<typeof recalculateAnchoredOccurrences>[number]>();
        if (anchorChanged || updateData.scheduleTimeZone) {
          const recalcItems = recalculateAnchoredOccurrences({
            occurrences: targetDocs.map((d) => ({ id: d.id, ...(d.data() || {}) })),
            anchorMode: updateData.recurrenceAnchorMode || first.recurrenceAnchorMode || 'TUTOR_LOCAL_TIME',
            anchorTimeZone:
              updateData.recurrenceAnchorTimeZone ||
              updateData.scheduleTimeZone ||
              first.recurrenceAnchorTimeZone ||
              first.scheduleTimeZone ||
              ORG_DEFAULT_TIME_ZONE,
            baseStartTime: updateData.startTime,
            baseEndTime: updateData.endTime,
            targetType: first.targetType,
            now: nowObj,
          });
          for (const item of recalcItems) {
            recalcById.set(item.id, item);
          }
        }

        for (const d of targetDocs) {
          const recalc = recalcById.get(d.id);
          const perDocPatch = recalc?.patch ? { ...updateData, ...recalc.patch } : updateData;

          const safeRes = await updateScheduleWithConflictSafety(adminDb, {
            scheduleId: d.id,
            patch: perDocPatch,
            actor,
          });
          if (safeRes.conflictDetected) {
            conflictedCount += 1;
            conflictedIds.push(d.id);
          } else if (safeRes.updated) {
            changed += 1;
            if (!sampleShiftedSchedule && (recalc?.instantShifted || updateData.startTime !== undefined || updateData.scheduleTimeZone !== undefined)) {
              sampleShiftedSchedule = { id: d.id, ...(d.data() || {}), ...perDocPatch };
            }
          }
        }

        if (sampleShiftedSchedule && changed > 0) {
          await dispatchScheduleLifecycleNotificationsSafe({
            schedule: sampleShiftedSchedule,
            kind: 'TIME_ANCHOR_SHIFT',
            revisionToken: `${resolvedGroupId}_${String(updateData.scheduleTimeZone || '')}_${String(updateData.startTime || '')}`,
          });
        }

        return json(200, {
          updated: changed > 0,
          changed,
          conflictedCount,
          conflictedIds,
          scheduleGroupId: resolvedGroupId,
          editScope,
        });
      }

      let batch = adminDb.batch();
      let writes = 0;
      for (const d of groupSnap.docs) {
        const rec = d.data() || {};
        const resolved = resolveAuthoritativeScheduleStatus(rec, lagosNow);
        const recDate = String(rec.date || '').slice(0, 10);
        const isPastOrCompleted =
          ['COMPLETED', 'ATTENDED', 'NOT_COMPLETED'].includes(resolved.status) ||
          (recDate && recDate < lagosNow.dateKey);
        if (isPastOrCompleted && d.id !== scheduleId) continue;

        if (editScope === 'SELECTED_FUTURE' && !selectedIdSet.has(d.id)) continue;
        if (editScope === 'FUTURE_FROM_DATE' && anchorDate && recDate < anchorDate) continue;

        batch.set(d.ref, updateData, { merge: true });
        writes++;
        changed++;
        if (writes >= 450) {
          await batch.commit();
          batch = adminDb.batch();
          writes = 0;
        }
      }
      if (writes) await batch.commit();
      return json(200, { updated: true, changed, conflictedCount: 0, scheduleGroupId: resolvedGroupId, editScope });
    }

    if (method === 'DELETE') {
      if (!isAdminUser && !isTutorUser) {
        return json(403, { error: 'Only administrators and assigned tutors may delete class schedules.' });
      }
      const body = event.body ? JSON.parse(event.body || '{}') : {};
      const scheduleId = String(body.scheduleId || params.scheduleId || '').trim();
      const scheduleGroupId = String(body.scheduleGroupId || params.scheduleGroupId || '').trim();
      const scope = String(
        body.scope || params.scope || (scheduleGroupId && !scheduleId ? 'SERIES' : 'SINGLE')
      ).toUpperCase() as ScheduleDeleteScope;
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
        gSnap.docs.forEach((d) => candidateDocs.set(d.id, { ref: d.ref, data: d.data() || {} }));
      }

      for (const extraId of selectedIds) {
        if (candidateDocs.has(extraId)) continue;
        const snap = await adminDb.collection('classSchedules').doc(extraId).get();
        if (snap.exists) candidateDocs.set(snap.id, { ref: snap.ref, data: snap.data() || {} });
      }

      if (!candidateDocs.size) {
        return json(404, { error: 'No matching class schedule sessions were found to delete.' });
      }

      if (isTutorUser) {
        const identity = await resolveTutorIdentity(uid, decoded, user);
        const tutorScope = await resolveTutorScope(uid, user, identity);
        for (const entry of candidateDocs.values()) {
          if (!canTutorAccessScheduleRecord(entry.data, identity, tutorScope)) {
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
        attSnap?.docs.forEach((d) => {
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
        await releaseScheduleSlotLocks(adminDb, { id: idToDelete, ...entry.data });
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
    console.error('Class schedules API error:', error);
    const classified = classifyScheduleApiError(error);
    return json(classified.statusCode, {
      error: classified.message,
      code: classified.code,
    });
  }
};
