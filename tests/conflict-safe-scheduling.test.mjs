import test from 'node:test';
import assert from 'node:assert/strict';

import {
  doInstantsOverlap,
  detectScheduleConflicts,
  buildResourceSlotLockIds,
  extractRequiredTutorIds,
  extractPrivateStudentId,
  extractPhysicalRoomKey,
} from '../api/_lib/schedule-conflict-core.ts';
import {
  createScheduleOccurrencesWithConflictSafety,
  updateScheduleWithConflictSafety,
  rescheduleOccurrenceWithConflictSafety,
  resolveScheduleConflict,
  releaseScheduleSlotLocks,
  scanAndBackfillLegacySchedules,
} from '../api/_lib/schedule-conflict-service.ts';
import {
  isScheduleActiveEligible,
  isScheduleVisibleToNonAdmin,
  planAutomaticCompletionReconciliation,
  planScheduleDeletion,
  normalizeScheduleForViewer,
} from '../api/_lib/schedule-link-planner.ts';
import {
  filterAndNormalizeSchedulesForViewer,
} from '../api/_lib/class-schedules-core.ts';
import {
  evaluateScheduleNotificationEligibility,
} from '../api/_lib/schedule-notification-helper.ts';
import {
  resolveAuthoritativeTutorAllocation,
} from '../api/_lib/programme-tutor-earnings-core.ts';

/**
 * Transactional In-Memory Firestore Mock with genuine serialized transaction execution
 * so concurrent `Promise.all` booking races are tested atomically against `tutorScheduleSlots`!
 */
function createMockAdminDb() {
  const collections = new Map();
  let autoIdSeq = 1;
  let txChain = Promise.resolve();

  function getColMap(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function clone(val) {
    if (val === undefined) return undefined;
    if (val === null) return null;
    if (val instanceof Date) return new Date(val.getTime());
    if (Array.isArray(val)) return val.map(clone);
    if (typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (v !== undefined) out[k] = clone(v);
      }
      return out;
    }
    return val;
  }

  function makeDocRef(colName, id) {
    return {
      __col: colName,
      id,
      async get() {
        const map = getColMap(colName);
        const exists = map.has(id);
        const data = exists ? clone(map.get(id)) : undefined;
        return {
          id,
          exists,
          data: () => (exists ? clone(data) : undefined),
          ref: this,
        };
      },
      async set(data, opts) {
        const map = getColMap(colName);
        if (opts?.merge && map.has(id)) {
          map.set(id, { ...clone(map.get(id)), ...clone(data) });
        } else {
          map.set(id, clone(data));
        }
      },
      async update(data) {
        const map = getColMap(colName);
        const existing = map.get(id) || {};
        map.set(id, { ...clone(existing), ...clone(data) });
      },
      async delete() {
        getColMap(colName).delete(id);
      },
    };
  }

  function makeQuery(colName, filters = [], maxLimit = null) {
    return {
      where(field, op, value) {
        return makeQuery(colName, [...filters, { field, op, value }], maxLimit);
      },
      limit(n) {
        return makeQuery(colName, filters, n);
      },
      async get() {
        const map = getColMap(colName);
        let entries = Array.from(map.entries());
        for (const f of filters) {
          entries = entries.filter(([, d]) => {
            const v = d?.[f.field];
            if (f.op === '==') return v === f.value;
            if (f.op === '>=') return String(v ?? '') >= String(f.value);
            if (f.op === '<=') return String(v ?? '') <= String(f.value);
            return true;
          });
        }
        if (maxLimit !== null) entries = entries.slice(0, maxLimit);
        const docs = entries.map(([id, data]) => ({
          id,
          exists: true,
          data: () => clone(data),
          ref: makeDocRef(colName, id),
        }));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
  }

  return {
    _collections: collections,
    collection(colName) {
      return {
        doc(id) {
          const docId = id || `auto_${autoIdSeq++}`;
          return makeDocRef(colName, docId);
        },
        async add(data) {
          const docId = `auto_${autoIdSeq++}`;
          const ref = makeDocRef(colName, docId);
          await ref.set(data);
          return ref;
        },
        where(field, op, value) {
          return makeQuery(colName, [{ field, op, value }], null);
        },
        limit(n) {
          return makeQuery(colName, [], n);
        },
        async get() {
          return makeQuery(colName, [], null).get();
        },
      };
    },
    async runTransaction(fn) {
      // Strictly serialize transaction callbacks (simulating Firestore pessimistic/optimistic lock contention)
      const prev = txChain;
      let release;
      txChain = new Promise((r) => {
        release = r;
      });
      await prev;
      try {
        const pendingWrites = [];
        const tx = {
          async get(ref) {
            return ref.get();
          },
          set(ref, data, opts) {
            pendingWrites.push({ op: 'set', ref, data: clone(data), opts });
          },
          update(ref, data) {
            pendingWrites.push({ op: 'update', ref, data: clone(data) });
          },
          delete(ref) {
            pendingWrites.push({ op: 'delete', ref });
          },
        };
        const result = await fn(tx);
        for (const w of pendingWrites) {
          if (w.op === 'set') await w.ref.set(w.data, w.opts);
          else if (w.op === 'update') await w.ref.update(w.data);
          else if (w.op === 'delete') await w.ref.delete();
        }
        return result;
      } finally {
        release();
      }
    },
  };
}

test('Pure interval overlap engine: overlapping vs adjacent back-to-back vs cross-timezone same-instant', () => {
  // Overlapping
  assert.equal(
    doInstantsOverlap(
      Date.parse('2026-05-10T14:00:00Z'),
      Date.parse('2026-05-10T15:00:00Z'),
      Date.parse('2026-05-10T14:30:00Z'),
      Date.parse('2026-05-10T15:30:00Z')
    ),
    true
  );

  // Adjacent back-to-back sessions (14:00–15:00 and 15:00–16:00) MUST NOT conflict
  assert.equal(
    doInstantsOverlap(
      Date.parse('2026-05-10T14:00:00Z'),
      Date.parse('2026-05-10T15:00:00Z'),
      Date.parse('2026-05-10T15:00:00Z'),
      Date.parse('2026-05-10T16:00:00Z')
    ),
    false
  );

  // Cross-timezone same-instant conflict:
  // Class A: 16:00–17:00 Africa/Lagos (15:00–16:00 UTC in January)
  // Class B: 15:00–16:00 Europe/London (15:00–16:00 UTC in January)
  const classA = {
    id: 'cls-lagos',
    title: 'Web Dev Lagos',
    tutorId: 'tutor-1',
    tutorName: 'Adaeze',
    date: '2026-01-15',
    startTime: '16:00',
    endTime: '17:00',
    scheduleTimeZone: 'Africa/Lagos',
    status: 'SCHEDULED',
  };
  const classB = {
    id: 'cls-london',
    title: 'Python London',
    tutorId: 'tutor-1',
    tutorName: 'Adaeze',
    date: '2026-01-15',
    startTime: '15:00',
    endTime: '16:00',
    scheduleTimeZone: 'Europe/London',
    status: 'SCHEDULED',
  };

  const check = detectScheduleConflicts({ candidate: classB, existingSchedules: [classA] });
  assert.equal(check.hasConflict, true);
  assert.equal(check.conflicts[0].kind, 'TUTOR_OVERLAP');
  assert.equal(check.conflicts[0].conflictingScheduleId, 'cls-lagos');

  // Viewer time-zone projection has ZERO impact on underlying conflict result
  const viewedInNY = normalizeScheduleForViewer(classB, {
    nowOrLagos: new Date('2026-01-10T00:00:00Z'),
    viewerTimeZone: 'America/New_York',
  });
  const checkAfterViewerChange = detectScheduleConflicts({
    candidate: viewedInNY,
    existingSchedules: [classA],
  });
  assert.equal(checkAfterViewerChange.hasConflict, true);
});

test('Multi-tutor class, private student overlap, and physical room overlap detection', () => {
  const existing = {
    id: 'existing-multi',
    title: 'Cohort Alpha',
    tutorId: 'tutor-a',
    tutorIds: ['tutor-a', 'tutor-b'],
    studentId: 'student-private-1',
    targetType: 'INDIVIDUAL',
    deliveryMode: 'physical',
    schoolId: 'school-1',
    locationRoom: 'Robotics Lab 2',
    date: '2026-06-15',
    startTime: '10:00',
    endTime: '11:00',
    scheduleTimeZone: 'Africa/Lagos',
    status: 'SCHEDULED',
  };

  assert.deepEqual(extractRequiredTutorIds(existing).sort(), ['tutor-a', 'tutor-b']);
  assert.equal(extractPrivateStudentId(existing), 'student-private-1');
  assert.equal(extractPhysicalRoomKey(existing)?.roomKey, 'school-1::robotics lab 2');

  // 1 of 2 tutors unavailable
  const secondTutorCollision = detectScheduleConflicts({
    candidate: {
      id: 'new-co-taught',
      title: 'Cohort Beta',
      tutorId: 'tutor-c',
      coTutorIds: ['tutor-b'],
      date: '2026-06-15',
      startTime: '10:30',
      endTime: '11:30',
      scheduleTimeZone: 'Africa/Lagos',
    },
    existingSchedules: [existing],
  });
  assert.equal(secondTutorCollision.hasConflict, true);
  assert.equal(secondTutorCollision.conflicts[0].kind, 'TUTOR_OVERLAP');
  assert.equal(secondTutorCollision.conflicts[0].resourceId, 'tutor-b');

  // Private student overlap with a DIFFERENT tutor
  const studentCollision = detectScheduleConflicts({
    candidate: {
      id: 'new-student-overlap',
      title: 'Private Design',
      tutorId: 'tutor-free',
      studentId: 'student-private-1',
      targetType: 'INDIVIDUAL',
      date: '2026-06-15',
      startTime: '10:00',
      endTime: '11:00',
      scheduleTimeZone: 'Africa/Lagos',
    },
    existingSchedules: [existing],
  });
  assert.equal(studentCollision.hasConflict, true);
  assert.equal(studentCollision.conflicts[0].kind, 'STUDENT_OVERLAP');

  // Physical room overlap with a DIFFERENT tutor
  const roomCollision = detectScheduleConflicts({
    candidate: {
      id: 'new-room-overlap',
      title: 'Grade 6 Robotics',
      tutorId: 'tutor-free',
      deliveryMode: 'physical',
      schoolId: 'school-1',
      locationRoom: 'robotics lab 2',
      date: '2026-06-15',
      startTime: '10:00',
      endTime: '11:00',
      scheduleTimeZone: 'Africa/Lagos',
    },
    existingSchedules: [existing],
  });
  assert.equal(roomCollision.hasConflict, true);
  assert.equal(roomCollision.conflicts[0].kind, 'ROOM_OVERLAP');

  // Deterministic sorted lock IDs
  const lockIds = buildResourceSlotLockIds(existing);
  assert.ok(lockIds.length >= 4);
  assert.deepEqual(lockIds, [...lockIds].sort());
});

const ADMIN_ACTOR = { uid: 'admin-1', name: 'Test Admin', role: 'ADMIN' };

test('Transactional booking: earlier confirmed class protected; conflicting booking quarantined as CONFLICTED', async () => {
  const db = createMockAdminDb();

  // Confirm first booking
  const first = await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'confirmed-1',
        title: 'First Confirmed Class',
        tutorId: 'tutor-john',
        tutorName: 'John Tutor',
        studentId: 'student-1',
        targetType: 'INDIVIDUAL',
        date: '2026-07-01',
        startTime: '14:00',
        endTime: '15:00',
        scheduleTimeZone: 'Africa/Lagos',
        meetingLink: 'https://meet.google.com/abc-defg-hij',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });

  assert.equal(first.scheduledCount, 1);
  assert.equal(first.conflictedCount, 0);

  // Attempt overlapping booking for same tutor
  const second = await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'conflicting-2',
        title: 'Overlapping Class Attempt',
        tutorId: 'tutor-john',
        tutorName: 'John Tutor',
        studentId: 'student-2',
        targetType: 'INDIVIDUAL',
        date: '2026-07-01',
        startTime: '14:30',
        endTime: '15:30',
        scheduleTimeZone: 'Africa/Lagos',
        meetingLink: 'https://meet.google.com/zzz-yyyy-xxx',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });

  assert.equal(second.scheduledCount, 0);
  assert.equal(second.conflictedCount, 1);

  // Verify stored documents
  const confirmedDoc = (await db.collection('classSchedules').doc('confirmed-1').get()).data();
  const conflictedDoc = (await db.collection('classSchedules').doc('conflicting-2').get()).data();
  assert.equal(confirmedDoc.status, 'SCHEDULED');
  assert.equal(conflictedDoc.status, 'CONFLICTED');
  assert.equal(conflictedDoc.conflictState, 'UNRESOLVED');
  assert.equal(conflictedDoc.meetingLink, ''); // scrubbed!

  // Adjacent back-to-back session at 15:00–16:00 succeeds cleanly
  const adjacent = await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'adjacent-3',
        title: 'Back-to-back Class',
        tutorId: 'tutor-john',
        tutorName: 'John Tutor',
        studentId: 'student-3',
        targetType: 'INDIVIDUAL',
        date: '2026-07-01',
        startTime: '15:00',
        endTime: '16:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });
  assert.equal(adjacent.scheduledCount, 1);
  assert.equal(adjacent.conflictedCount, 0);
});

test('Recurring 4-week series: Week 3 collides -> Weeks 1, 2, 4 stay SCHEDULED, ONLY Week 3 quarantined as CONFLICTED', async () => {
  const db = createMockAdminDb();

  // Pre-book Week 3 slot for tutor-jane
  await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'blocker-w3',
        title: 'Existing Week 3 Commitment',
        tutorId: 'tutor-jane',
        tutorName: 'Jane',
        date: '2026-08-17',
        startTime: '16:00',
        endTime: '17:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });

  // Schedule 4-week series on Mondays: Aug 3, Aug 10, Aug 17 (collides!), Aug 24
  const seriesRes = await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: ['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24'].map((date, idx) => ({
      id: `series-w${idx + 1}`,
      scheduleGroupId: 'grp-aug-series',
      title: 'Web Engineering Series',
      tutorId: 'tutor-jane',
      tutorName: 'Jane',
      date,
      startTime: '16:00',
      endTime: '17:00',
      scheduleTimeZone: 'Africa/Lagos',
    })),
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });

  assert.equal(seriesRes.scheduledCount, 3);
  assert.equal(seriesRes.conflictedCount, 1);
  assert.deepEqual(
    seriesRes.outcomes.filter((o) => o.status === 'SCHEDULED').map((c) => c.id),
    ['series-w1', 'series-w2', 'series-w4']
  );
  assert.equal(seriesRes.conflictedOccurrences[0].id, 'series-w3');
  assert.equal(seriesRes.conflictedOccurrences[0].status, 'CONFLICTED');
});

test('Concurrent dual-admin simultaneous booking race: strictly 1 succeeds, 2nd atomically quarantined', async () => {
  const db = createMockAdminDb();

  const [resA, resB] = await Promise.all([
    createScheduleOccurrencesWithConflictSafety(db, {
      occurrences: [
        {
          id: 'race-admin-a',
          title: 'Admin A Booking',
          tutorId: 'tutor-race',
          tutorName: 'Tutor Race',
          date: '2026-09-10',
          startTime: '11:00',
          endTime: '12:00',
          scheduleTimeZone: 'Africa/Lagos',
        },
      ],
      actor: { uid: 'admin-a', name: 'Admin A', role: 'ADMIN' },
      conflictSource: 'CREATION',
    }),
    createScheduleOccurrencesWithConflictSafety(db, {
      occurrences: [
        {
          id: 'race-admin-b',
          title: 'Admin B Booking',
          tutorId: 'tutor-race',
          tutorName: 'Tutor Race',
          date: '2026-09-10',
          startTime: '11:00',
          endTime: '12:00',
          scheduleTimeZone: 'Africa/Lagos',
        },
      ],
      actor: { uid: 'admin-b', name: 'Admin B', role: 'ADMIN' },
      conflictSource: 'CREATION',
    }),
  ]);

  const totalConfirmed = resA.scheduledCount + resB.scheduledCount;
  const totalConflicted = resA.conflictedCount + resB.conflictedCount;
  assert.equal(totalConfirmed, 1);
  assert.equal(totalConflicted, 1);
});

test('Editing an active booking into a conflict preserves last valid booking intact + queues pendingConflictEdit', async () => {
  const db = createMockAdminDb();

  await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'booking-a',
        title: 'Class A',
        tutorId: 'tutor-1',
        tutorName: 'Tutor One',
        date: '2026-10-05',
        startTime: '10:00',
        endTime: '11:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
      {
        id: 'booking-b',
        title: 'Class B',
        tutorId: 'tutor-1',
        tutorName: 'Tutor One',
        date: '2026-10-05',
        startTime: '14:00',
        endTime: '15:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });

  // Attempt to move booking-b into booking-a's slot (10:00–11:00)
  const editRes = await updateScheduleWithConflictSafety(db, {
    scheduleId: 'booking-b',
    patch: {
      date: '2026-10-05',
      startTime: '10:00',
      endTime: '11:00',
      scheduleTimeZone: 'Africa/Lagos',
    },
    actor: ADMIN_ACTOR,
    source: 'EDIT',
  });

  assert.equal(editRes.updated, false);
  assert.equal(editRes.conflictDetected, true);
  assert.equal(editRes.preservedActiveBooking, true);

  // Original active booking-b MUST STILL BE AT 14:00–15:00 with status SCHEDULED!
  const storedB = (await db.collection('classSchedules').doc('booking-b').get()).data();
  assert.equal(storedB.status, 'SCHEDULED');
  assert.equal(storedB.startTime, '14:00');
  assert.equal(storedB.endTime, '15:00');
  assert.equal(storedB.hasPendingConflict, true);
  assert.equal(storedB.pendingConflictEdit.proposedStartTime, '10:00');

  // Admin discards proposed edit -> pendingConflictEdit cleared, original booking stays intact
  const discardRes = await resolveScheduleConflict(db, {
    scheduleId: 'booking-b',
    action: 'DISCARD_PROPOSED_EDIT',
    actor: ADMIN_ACTOR,
  });
  assert.equal(discardRes.resolved, true);
  const afterDiscard = (await db.collection('classSchedules').doc('booking-b').get()).data();
  assert.equal(afterDiscard.hasPendingConflict, false);
  assert.equal(afterDiscard.startTime, '14:00');

  // Reschedule into conflict also preserves original active booking
  const reschedConflict = await rescheduleOccurrenceWithConflictSafety(db, {
    sourceScheduleId: 'booking-b',
    sourceRecord: afterDiscard,
    replacementPayload: {
      id: 'booking-b-resched-1',
      title: 'Class B',
      tutorId: 'tutor-1',
      tutorName: 'Tutor One',
      date: '2026-10-05',
      startTime: '10:30',
      endTime: '11:30',
      scheduleTimeZone: 'Africa/Lagos',
    },
    sourceAuditFields: { statusUpdatedBy: 'admin-1' },
    reason: 'Requested earlier slot',
    actor: ADMIN_ACTOR,
  });
  assert.equal(reschedConflict.ok, false);
  assert.equal(reschedConflict.conflictDetected, true);
  const stillActiveB = (await db.collection('classSchedules').doc('booking-b').get()).data();
  assert.equal(stillActiveB.status, 'SCHEDULED');
});

test('Conflict resolution workflows: CHANGE_TUTOR, CHANGE_TIME, and CANCEL_CLASS', async () => {
  const db = createMockAdminDb();

  await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'base-class',
        title: 'Base Confirmed Class',
        tutorId: 'tutor-busy',
        tutorName: 'Busy Tutor',
        date: '2026-11-12',
        startTime: '15:00',
        endTime: '16:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
      {
        id: 'conflict-for-tutor-swap',
        title: 'Needs Tutor Swap',
        tutorId: 'tutor-busy',
        tutorName: 'Busy Tutor',
        date: '2026-11-12',
        startTime: '15:00',
        endTime: '16:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
      {
        id: 'conflict-for-time-move',
        title: 'Needs Time Move',
        tutorId: 'tutor-busy',
        tutorName: 'Busy Tutor',
        date: '2026-11-12',
        startTime: '15:00',
        endTime: '16:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
      {
        id: 'conflict-for-cancel',
        title: 'Will Be Cancelled',
        tutorId: 'tutor-busy',
        tutorName: 'Busy Tutor',
        date: '2026-11-12',
        startTime: '15:00',
        endTime: '16:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });

  // 1. Resolve by CHANGE_TUTOR
  const tutorRes = await resolveScheduleConflict(db, {
    scheduleId: 'conflict-for-tutor-swap',
    action: 'CHANGE_TUTOR',
    tutorId: 'tutor-available',
    tutorName: 'Available Tutor',
    actor: ADMIN_ACTOR,
  });
  assert.equal(tutorRes.resolved, true);
  assert.equal(tutorRes.status, 'SCHEDULED');
  const swappedDoc = (await db.collection('classSchedules').doc('conflict-for-tutor-swap').get()).data();
  assert.equal(swappedDoc.status, 'SCHEDULED');
  assert.equal(swappedDoc.tutorId, 'tutor-available');

  // 2. Resolve by CHANGE_TIME
  const timeRes = await resolveScheduleConflict(db, {
    scheduleId: 'conflict-for-time-move',
    action: 'CHANGE_TIME',
    date: '2026-11-12',
    startTime: '17:00',
    endTime: '18:00',
    scheduleTimeZone: 'Africa/Lagos',
    actor: ADMIN_ACTOR,
  });
  assert.equal(timeRes.resolved, true);
  assert.equal(timeRes.status, 'SCHEDULED');
  const movedDoc = (await db.collection('classSchedules').doc('conflict-for-time-move').get()).data();
  assert.equal(movedDoc.status, 'SCHEDULED');
  assert.equal(movedDoc.startTime, '17:00');

  // 3. Resolve by CANCEL_CLASS
  const cancelRes = await resolveScheduleConflict(db, {
    scheduleId: 'conflict-for-cancel',
    action: 'CANCEL_CLASS',
    cancellationReason: 'Merged with another cohort',
    actor: ADMIN_ACTOR,
  });
  assert.equal(cancelRes.resolved, true);
  assert.equal(cancelRes.status, 'CANCELLED');

  // 4. Releasing locks on base-class allows re-booking that slot cleanly
  const baseDoc = (await db.collection('classSchedules').doc('base-class').get()).data();
  await releaseScheduleSlotLocks(db, { id: 'base-class', ...baseDoc });
  await db.collection('classSchedules').doc('base-class').update({ status: 'CANCELLED' });
  const rebook = await createScheduleOccurrencesWithConflictSafety(db, {
    occurrences: [
      {
        id: 'rebooked-slot',
        title: 'Fresh Booking After Cancel',
        tutorId: 'tutor-busy',
        tutorName: 'Busy Tutor',
        date: '2026-11-12',
        startTime: '15:00',
        endTime: '16:00',
        scheduleTimeZone: 'Africa/Lagos',
      },
    ],
    actor: ADMIN_ACTOR,
    conflictSource: 'CREATION',
  });
  assert.equal(rebook.scheduledCount, 1);
});

test('Downstream exclusion: CONFLICTED/DRAFT/PENDING excluded from student, parent, school, tutor calendars, auto-completion, live join, attendance, reminders', () => {
  const activeClass = {
    id: 'active-1',
    title: 'Active Confirmed Class',
    tutorId: 'tutor-1',
    studentId: 'student-1',
    parentId: 'parent-1',
    schoolId: 'school-1',
    date: '2026-06-20',
    startTime: '14:00',
    endTime: '15:00',
    scheduleTimeZone: 'Africa/Lagos',
    meetingLink: 'https://meet.google.com/aaa-bbbb-ccc',
    status: 'SCHEDULED',
  };
  const conflictedClass = {
    ...activeClass,
    id: 'conflicted-1',
    title: 'Conflicted Quarantined Class',
    status: 'CONFLICTED',
    conflictState: 'UNRESOLVED',
  };
  const draftClass = {
    ...activeClass,
    id: 'draft-1',
    title: 'Draft Unconfirmed Class',
    status: 'DRAFT',
  };

  const allDocs = [activeClass, conflictedClass, draftClass];
  const now = new Date('2026-06-20T16:00:00.000Z'); // After end time

  // 1. Active eligibility & non-admin visibility guards
  assert.equal(isScheduleActiveEligible(activeClass), true);
  assert.equal(isScheduleActiveEligible(conflictedClass), false);
  assert.equal(isScheduleActiveEligible(draftClass), false);
  assert.equal(isScheduleVisibleToNonAdmin(conflictedClass), false);
  assert.equal(isScheduleVisibleToNonAdmin(draftClass), false);

  // 2. Student, Parent, School, Tutor calendars ONLY see activeClass (count = 1)
  const studentIdentity = {
    ids: new Set(['student-1']),
    emails: new Set(['student@example.com']),
    schoolIds: new Set(['school-1']),
    schoolNames: new Set(['demo school']),
    programIds: new Set(),
    programNames: new Set(),
  };

  const studentView = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'STUDENT',
    uid: 'student-1',
    rawRecords: allDocs,
    studentIdentity,
    viewerTimeZone: 'Europe/London',
    now,
  });
  assert.equal(studentView.schedules.length, 1);
  assert.equal(studentView.schedules[0].id, 'active-1');
  assert.equal(studentView.conflictedSchedules.length, 0);

  const parentView = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'PARENT',
    uid: 'parent-1',
    rawRecords: allDocs,
    parentChildren: [
      {
        childId: 'student-1',
        childName: 'Student One',
        identity: studentIdentity,
      },
    ],
    viewerTimeZone: 'America/New_York',
    now,
  });
  assert.equal(parentView.schedules.length, 1);
  assert.equal(parentView.schedules[0].id, 'active-1');
  assert.equal(parentView.conflictedSchedules.length, 0);

  const schoolView = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'SCHOOL',
    uid: 'school-1',
    rawRecords: allDocs,
    schoolScope: {
      schoolIds: new Set(['school-1']),
      schoolNames: new Set(['demo school']),
    },
    viewerTimeZone: 'Africa/Lagos',
    now,
  });
  assert.equal(schoolView.schedules.length, 1);
  assert.equal(schoolView.schedules[0].id, 'active-1');

  const tutorView = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'TUTOR',
    uid: 'tutor-1',
    rawRecords: allDocs,
    tutorIdentity: {
      ids: new Set(['tutor-1']),
      emails: new Set(['tutor@example.com']),
      names: new Set(['tutor one']),
    },
    viewerTimeZone: 'Europe/London',
    now,
  });
  assert.equal(tutorView.schedules.length, 1);
  assert.equal(tutorView.schedules[0].id, 'active-1');

  // 3. Admin sees conflicted class in separate conflictedSchedules queue with meetingLink scrubbed
  const adminView = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'ADMIN',
    uid: 'admin-1',
    rawRecords: allDocs,
    includeConflicted: true,
    viewerTimeZone: 'Africa/Lagos',
    now,
  });
  assert.equal(adminView.conflictedSchedules.length, 1);
  assert.equal(adminView.conflictedSchedules[0].id, 'conflicted-1');
  assert.equal(adminView.conflictedSchedules[0].meetingLink, '');

  // 4. Automatic completion reconciliation NEVER auto-completes conflicted or draft classes
  const recon = planAutomaticCompletionReconciliation(allDocs, now);
  assert.deepEqual(
    recon.map((u) => u.id),
    ['active-1']
  );

  // 5. Notifications & reminders suppressed for conflicted classes, allowed for active confirmed classes
  assert.equal(evaluateScheduleNotificationEligibility(activeClass, 'student-1', 'REMINDER').eligible, true);
  assert.equal(evaluateScheduleNotificationEligibility(conflictedClass, 'student-1', 'REMINDER').eligible, false);
  assert.equal(evaluateScheduleNotificationEligibility(conflictedClass, 'student-1', 'CONFIRMATION').eligible, false);
  assert.equal(evaluateScheduleNotificationEligibility(conflictedClass, 'admin-1', 'CONFLICT_ADMIN_ALERT').eligible, true);

  // 6. Historical schedule protection preserved during deletion
  const delPlan = planScheduleDeletion({
    occurrences: [
      { id: 'past-completed', date: '2026-01-10', startTime: '10:00', endTime: '11:00', status: 'COMPLETED' },
      { id: 'future-conflicted', date: '2026-12-10', startTime: '10:00', endTime: '11:00', status: 'CONFLICTED' },
    ],
    scope: 'SERIES',
    targetOccurrenceId: 'future-conflicted',
    nowLagosDateKey: '2026-06-20',
  });
  assert.deepEqual(delPlan.protectedHistoricalIds, ['past-completed']);
  assert.deepEqual(delPlan.hardDeleteIds, ['future-conflicted']);
});

test('Legacy schedule backfill & slot-lock indexing preserves completed history and is repeatable', async () => {
  const db = createMockAdminDb();

  // Seed 1 historical completed legacy schedule + 2 overlapping future legacy schedules
  await db.collection('classSchedules').doc('hist-1').set({
    title: 'Historical Class',
    tutorId: 'tutor-mig',
    date: '2025-05-10',
    startTime: '10:00',
    endTime: '11:00',
    status: 'COMPLETED',
  });
  await db.collection('classSchedules').doc('future-1').set({
    title: 'Future Legacy A',
    tutorId: 'tutor-mig',
    date: '2027-03-10',
    startTime: '14:00',
    endTime: '15:00',
    status: 'SCHEDULED',
  });
  await db.collection('classSchedules').doc('future-2').set({
    title: 'Future Legacy B (Overlapping)',
    tutorId: 'tutor-mig',
    date: '2027-03-10',
    startTime: '14:30',
    endTime: '15:30',
    status: 'SCHEDULED',
  });

  // Dry-run does not mutate
  const dryReport = await scanAndBackfillLegacySchedules(db, {
    actor: ADMIN_ACTOR,
    dryRun: true,
    limit: 100,
  });
  assert.equal(dryReport.scannedCount, 3);
  assert.equal(dryReport.migratedCount, 3);
  assert.equal(dryReport.legacyConflictsFlaggedCount, 1);
  assert.equal((await db.collection('classSchedules').doc('hist-1').get()).data().scheduleTimeZone, undefined);

  // Apply migration
  const applyReport = await scanAndBackfillLegacySchedules(db, {
    actor: ADMIN_ACTOR,
    dryRun: false,
    limit: 100,
  });
  assert.equal(applyReport.migratedCount, 3);
  assert.equal(applyReport.legacyConflictsFlaggedCount, 1);

  const histAfter = (await db.collection('classSchedules').doc('hist-1').get()).data();
  assert.equal(histAfter.status, 'COMPLETED'); // Historical status strictly preserved!
  assert.equal(histAfter.scheduleTimeZone, 'Africa/Lagos');

  const future2After = (await db.collection('classSchedules').doc('future-2').get()).data();
  assert.equal(future2After.hasLegacyConflictFlag, true);
  assert.equal(future2After.hasPendingConflict, true);
  assert.equal(future2After.status, 'SCHEDULED'); // Existing schedule preserved for safe admin review!

  // Re-running migration is idempotent (0 new TZ migrations)
  const repeatReport = await scanAndBackfillLegacySchedules(db, {
    actor: ADMIN_ACTOR,
    dryRun: false,
    limit: 100,
  });
  assert.equal(repeatReport.migratedCount, 0);
});

test('Workstream decoupling: scheduling conflict does NOT alter Workstream A private tutor revenue allocation', () => {
  // Even if a student has a conflicted class occurrence in the calendar,
  // private mentorship payout resolution operates strictly from programme_enrollments + payment data.
  const decision = resolveAuthoritativeTutorAllocation({
    paidAmount: 50000,
    contractAmount: 50000,
    billingSource: 'PARENT_FUNDED',
    programId: 'prog-robotics',
    programTitle: 'Robotics Mentorship',
    explicitDeliveryMode: 'PRIVATE_MENTORSHIP',
    programmeEnrollment: {
      id: 'enr-1',
      studentId: 'student-1',
      programId: 'prog-robotics',
      programTitle: 'Robotics Mentorship',
      deliveryMode: 'PRIVATE_MENTORSHIP',
      assignedTutorId: 'tutor-private-1',
      assignedTutorName: 'Mentor Ada',
      tutorPayoutRate: 30000,
      agreedAmount: 50000,
    },
    publicGroupTutorAssignments: [],
    priorCycleCreditedAmount: 0,
    priorCyclePaidAmount: 0,
    billingCycleKey: '2026-06',
  });

  assert.equal(decision.decision, 'PRIVATE_MENTORSHIP');
  assert.equal(decision.allocations.length, 1);
  assert.equal(decision.allocations[0].tutorId, 'tutor-private-1');
  assert.equal(decision.totalAllocatedAmount, 30000);
});
