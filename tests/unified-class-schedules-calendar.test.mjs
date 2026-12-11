import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMonthlyCalendarGrid,
  buildRescheduleReplacementPayload,
  classifyAuthoritativeSchedule,
  getLagosNowParts,
  normalizeScheduleForViewer,
  planAutomaticCompletionReconciliation,
  planOccurrenceLinkUpdates,
  planScheduleDeletion,
  resolveAuthoritativeScheduleStatus,
  resolveOccurrenceMeetingLink,
  validateMeetingLinkUrl,
  validateStatusTransitionRequest,
} from '../api/_lib/schedule-link-planner.ts';
import {
  canTutorAccessScheduleRecord,
  classifyScheduleApiError,
  filterAndNormalizeSchedulesForViewer,
  generateWeeklyDateKey,
  isUserAccountDisabled,
  matchesStudentIdentityRecord,
  matchesVerifiedSchoolRecord,
  resolveScheduleViewerRole,
} from '../api/_lib/class-schedules-core.ts';

test('1. Calendar Grid: buildMonthlyCalendarGrid generates Monday-first 7-column monthly grid', () => {
  // December 2026: Dec 1, 2026 is a Tuesday -> Monday Nov 30, 2026 is the first cell
  const dec2026 = buildMonthlyCalendarGrid(2026, 11, '2026-12-07');
  assert.equal(dec2026.monthLabel, 'December 2026');
  assert.equal(dec2026.weeks.length, 5);
  for (const week of dec2026.weeks) {
    assert.equal(week.length, 7);
  }
  assert.equal(dec2026.weeks[0][0].dateKey, '2026-11-30');
  assert.equal(dec2026.weeks[0][0].isCurrentMonth, false);
  assert.equal(dec2026.weeks[0][1].dateKey, '2026-12-01');
  assert.equal(dec2026.weeks[0][1].isCurrentMonth, true);

  const todayCell = dec2026.cells.find((c) => c.dateKey === '2026-12-07');
  assert.ok(todayCell);
  assert.equal(todayCell.isToday, true);
  assert.equal(todayCell.weekdayIndex, 0); // Monday

  // March 2026 starts on Sunday (Mar 1) -> requires 6 week rows in a Monday-first calendar
  const mar2026 = buildMonthlyCalendarGrid(2026, 2, '2026-03-15');
  assert.equal(mar2026.weeks.length, 6);
  assert.equal(mar2026.cells.length, 42);
  assert.equal(mar2026.weeks[0][6].dateKey, '2026-03-01');
});

test('2. Authoritative Africa/Lagos Automatic Completion & Tutor NOT_COMPLETED Override', () => {
  // Reference time: 2026-12-07 at 15:00 Africa/Lagos (14:00 UTC)
  const refInstant = new Date('2026-12-07T14:00:00.000Z');
  const lagosNow = getLagosNowParts(refInstant);
  assert.equal(lagosNow.dateKey, '2026-12-07');
  assert.equal(lagosNow.minutesOfDay, 15 * 60);

  // Future date class remains SCHEDULED
  const futureClass = resolveAuthoritativeScheduleStatus(
    { id: 'c-future', date: '2026-12-10', startTime: '10:00', endTime: '11:00', status: 'SCHEDULED' },
    lagosNow
  );
  assert.equal(futureClass.status, 'SCHEDULED');
  assert.equal(futureClass.isAutomaticallyCompleted, false);

  // Today's class later today remains SCHEDULED
  const laterToday = resolveAuthoritativeScheduleStatus(
    { id: 'c-later', date: '2026-12-07', startTime: '16:00', endTime: '17:00', status: 'SCHEDULED' },
    lagosNow
  );
  assert.equal(laterToday.status, 'SCHEDULED');

  // Today's class currently in window becomes ONGOING
  const liveNow = resolveAuthoritativeScheduleStatus(
    { id: 'c-live', date: '2026-12-07', startTime: '14:30', endTime: '15:30', status: 'SCHEDULED' },
    lagosNow
  );
  assert.equal(liveNow.status, 'ONGOING');

  // Today's class whose endTime (14:00) has passed becomes automatically COMPLETED
  const endedToday = resolveAuthoritativeScheduleStatus(
    { id: 'c-ended-today', date: '2026-12-07', startTime: '13:00', endTime: '14:00', status: 'SCHEDULED' },
    lagosNow
  );
  assert.equal(endedToday.status, 'COMPLETED');
  assert.equal(endedToday.completionSource, 'AUTOMATIC');
  assert.equal(endedToday.isAutomaticallyCompleted, true);

  // Past date class with SCHEDULED status automatically becomes COMPLETED
  const pastDay = resolveAuthoritativeScheduleStatus(
    { id: 'c-past', date: '2026-12-05', startTime: '16:00', endTime: '17:00', status: 'SCHEDULED' },
    lagosNow
  );
  assert.equal(pastDay.status, 'COMPLETED');
  assert.equal(pastDay.completionSource, 'AUTOMATIC');
  assert.equal(pastDay.isAutomaticallyCompleted, true);

  // Cancelled, Rescheduled, Absent, and NOT_COMPLETED are never overwritten by automatic completion
  for (const protectedStatus of ['CANCELLED', 'RESCHEDULED', 'ABSENT', 'NOT_COMPLETED']) {
    const res = resolveAuthoritativeScheduleStatus(
      { id: `c-${protectedStatus}`, date: '2026-12-01', startTime: '10:00', endTime: '11:00', status: protectedStatus },
      lagosNow
    );
    assert.equal(res.status, protectedStatus);
    assert.equal(res.isAutomaticallyCompleted, false);
  }
});

test('3. Automatic Completion Reconciliation plans idempotent patches without fabricating attendance', () => {
  const refInstant = new Date('2026-12-07T14:00:00.000Z');
  const occurrences = [
    { id: 'past-unmarked', date: '2026-12-06', startTime: '10:00', endTime: '11:00', status: 'SCHEDULED' },
    { id: 'past-already-completed', date: '2026-12-06', startTime: '10:00', endTime: '11:00', status: 'COMPLETED', completionSource: 'AUTOMATIC' },
    { id: 'past-cancelled', date: '2026-12-06', startTime: '10:00', endTime: '11:00', status: 'CANCELLED' },
    { id: 'past-not-completed', date: '2026-12-06', startTime: '10:00', endTime: '11:00', status: 'NOT_COMPLETED' },
    { id: 'future-scheduled', date: '2026-12-09', startTime: '10:00', endTime: '11:00', status: 'SCHEDULED' },
  ];

  const patches = planAutomaticCompletionReconciliation(occurrences, refInstant);
  assert.equal(patches.length, 1);
  assert.equal(patches[0].id, 'past-unmarked');
  assert.equal(patches[0].status, 'COMPLETED');
  assert.equal(patches[0].completionSource, 'AUTOMATIC');
});

test('4. Meeting Link Scopes: SINGLE, DATE_RANGE (Weekly/Monthly), ALL_FUTURE_INHERITED & RESET_TO_DEFAULT', () => {
  const seriesOccurrences = [
    {
      id: 'occ-1-past',
      scheduleGroupId: 'grp-1',
      date: '2026-12-01',
      status: 'COMPLETED',
      meetingLink: 'https://meet.google.com/old-default',
      defaultMeetingLink: 'https://meet.google.com/old-default',
      linkSource: 'INHERITED',
    },
    {
      id: 'occ-2-week1',
      scheduleGroupId: 'grp-1',
      date: '2026-12-08',
      status: 'SCHEDULED',
      meetingLink: 'https://meet.google.com/old-default',
      defaultMeetingLink: 'https://meet.google.com/old-default',
      linkSource: 'INHERITED',
    },
    {
      id: 'occ-3-week1-custom',
      scheduleGroupId: 'grp-1',
      date: '2026-12-10',
      status: 'SCHEDULED',
      meetingLink: 'https://zoom.us/j/999111222',
      defaultMeetingLink: 'https://meet.google.com/old-default',
      linkSource: 'CUSTOM_OVERRIDE',
    },
    {
      id: 'occ-4-week2',
      scheduleGroupId: 'grp-1',
      date: '2026-12-15',
      status: 'SCHEDULED',
      meetingLink: 'https://meet.google.com/old-default',
      defaultMeetingLink: 'https://meet.google.com/old-default',
      linkSource: 'INHERITED',
    },
  ];

  // A. Weekly DATE_RANGE with preserveCustomInDateRange = true
  const weeklyPlan = planOccurrenceLinkUpdates({
    occurrences: seriesOccurrences,
    scope: 'DATE_RANGE',
    startDate: '2026-12-07',
    endDate: '2026-12-13',
    preserveCustomInDateRange: true,
    newLink: 'https://teams.microsoft.com/l/meetup-join/week1',
    nowLagosDateKey: '2026-12-07',
  });
  assert.equal(weeklyPlan.patches.length, 1);
  assert.equal(weeklyPlan.patches[0].id, 'occ-2-week1');
  assert.equal(weeklyPlan.patches[0].linkSource, 'CUSTOM');
  assert.equal(weeklyPlan.patches[0].platform, 'Microsoft Teams');
  assert.equal(weeklyPlan.skippedCustomOverrideCount, 1);

  // B. Monthly DATE_RANGE overwriting custom in range when preserveCustomInDateRange = false
  const monthlyPlan = planOccurrenceLinkUpdates({
    occurrences: seriesOccurrences,
    scope: 'DATE_RANGE',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    preserveCustomInDateRange: false,
    newLink: 'https://meet.google.com/december-link',
    nowLagosDateKey: '2026-12-07',
  });
  // Past completed occ-1-past is skipped; occ-2, occ-3, occ-4 are updated
  assert.equal(monthlyPlan.skippedHistoricalCount, 1);
  assert.deepEqual(
    monthlyPlan.patches.map((p) => p.id),
    ['occ-2-week1', 'occ-3-week1-custom', 'occ-4-week2']
  );

  // C. ALL_FUTURE_INHERITED updates only inherited future occurrences and skips custom overrides & past completed
  const futureInheritedPlan = planOccurrenceLinkUpdates({
    occurrences: seriesOccurrences,
    scope: 'ALL_FUTURE_INHERITED',
    newLink: 'https://meet.google.com/new-series-default',
    nowLagosDateKey: '2026-12-07',
  });
  assert.equal(futureInheritedPlan.skippedHistoricalCount, 1);
  assert.equal(futureInheritedPlan.skippedCustomOverrideCount, 1);
  assert.deepEqual(
    futureInheritedPlan.patches.map((p) => p.id),
    ['occ-2-week1', 'occ-4-week2']
  );

  // D. RESET_TO_DEFAULT reverts a custom override back to defaultMeetingLink
  const resetPlan = planOccurrenceLinkUpdates({
    occurrences: seriesOccurrences,
    targetOccurrenceId: 'occ-3-week1-custom',
    scope: 'RESET_TO_DEFAULT',
    newLink: '',
    nowLagosDateKey: '2026-12-07',
  });
  assert.equal(resetPlan.patches.length, 1);
  assert.equal(resetPlan.patches[0].id, 'occ-3-week1-custom');
  assert.equal(resetPlan.patches[0].linkSource, 'INHERITED');
  assert.equal(resetPlan.patches[0].meetingLink, 'https://meet.google.com/old-default');
});

test('5. Safe Schedule Deletion: planScheduleDeletion deletes future sessions while protecting completed & attendance-recorded history', () => {
  const refInstant = new Date('2026-12-07T14:00:00.000Z');
  const occurrences = [
    { id: 's-past-completed', date: '2026-12-01', startTime: '10:00', endTime: '11:00', status: 'COMPLETED' },
    { id: 's-future-with-attendance', date: '2026-12-08', startTime: '10:00', endTime: '11:00', status: 'SCHEDULED' },
    { id: 's-future-1', date: '2026-12-10', startTime: '10:00', endTime: '11:00', status: 'SCHEDULED' },
    { id: 's-future-2', date: '2026-12-17', startTime: '10:00', endTime: '11:00', status: 'SCHEDULED' },
  ];

  // Series delete with attendance recorded on s-future-with-attendance
  const seriesDelete = planScheduleDeletion({
    occurrences,
    scope: 'SERIES',
    occurrenceIdsWithAttendance: new Set(['s-future-with-attendance']),
    now: refInstant,
  });

  assert.deepEqual(seriesDelete.hardDeleteIds, ['s-future-1', 's-future-2']);
  assert.deepEqual(seriesDelete.protectedIds, ['s-past-completed', 's-future-with-attendance']);
  assert.equal(seriesDelete.deletedCount, 2);
  assert.equal(seriesDelete.protectedHistoricalCount, 2);

  // Single session delete
  const singleDelete = planScheduleDeletion({
    occurrences,
    targetOccurrenceId: 's-future-1',
    scope: 'SINGLE',
    now: refInstant,
  });
  assert.deepEqual(singleDelete.hardDeleteIds, ['s-future-1']);
  assert.equal(singleDelete.deletedCount, 1);

  // Future from date delete
  const futureFromDateDelete = planScheduleDeletion({
    occurrences,
    fromDate: '2026-12-15',
    scope: 'FUTURE_FROM_DATE',
    now: refInstant,
  });
  assert.deepEqual(futureFromDateDelete.hardDeleteIds, ['s-future-2']);
});

test('6. Meeting Link Resolution & Validation', () => {
  const customResolved = resolveOccurrenceMeetingLink({
    meetingLink: 'https://zoom.us/j/123456',
    defaultMeetingLink: 'https://meet.google.com/abc-defg-hij',
    linkSource: 'CUSTOM_OVERRIDE',
  });
  assert.equal(customResolved.url, 'https://zoom.us/j/123456');
  assert.equal(customResolved.source, 'CUSTOM_OVERRIDE');
  assert.equal(customResolved.platform, 'Zoom');

  const invalidHttp = validateMeetingLinkUrl('http://insecure.example.com/room');
  assert.equal(invalidHttp.valid, false);
});

test('7. Backend Role Matrix & Account Disabled Checks', () => {
  assert.equal(resolveScheduleViewerRole('student'), 'STUDENT');
  assert.equal(resolveScheduleViewerRole('CADET'), 'STUDENT');
  assert.equal(resolveScheduleViewerRole('individual_student'), 'INDIVIDUAL_STUDENT');
  assert.equal(resolveScheduleViewerRole('INDIVIDUALSTUDENT'), 'INDIVIDUAL_STUDENT');
  assert.equal(resolveScheduleViewerRole('parent'), 'PARENT');
  assert.equal(resolveScheduleViewerRole('SCHOOL_ADMIN'), 'SCHOOL');
  assert.equal(resolveScheduleViewerRole('instructor'), 'TUTOR');
  assert.equal(resolveScheduleViewerRole('SUPER_ADMIN'), 'ADMIN');
  assert.equal(resolveScheduleViewerRole('UNKNOWN_ROLE'), null);
  assert.equal(resolveScheduleViewerRole(''), null);

  assert.equal(isUserAccountDisabled({ accountStatus: 'DISABLED' }), true);
  assert.equal(isUserAccountDisabled({ status: 'SUSPENDED' }), true);
  assert.equal(isUserAccountDisabled({ accountStatus: 'BANNED' }), true);
  assert.equal(isUserAccountDisabled({ accountStatus: 'ACTIVE', status: 'ACTIVE' }), false);
});

test('8. Tenant & Ownership Isolation for School, Student, and Tutor Scopes', () => {
  const schoolScope = {
    schoolIds: new Set(['sch-a']),
    schoolNames: new Set(['alpha academy']),
  };
  assert.equal(matchesVerifiedSchoolRecord({ schoolId: 'sch-a', schoolName: 'Other' }, schoolScope), true);
  assert.equal(matchesVerifiedSchoolRecord({ schoolId: 'sch-b', schoolName: 'Alpha Academy' }, schoolScope), false);

  const studentIdentity = {
    ids: new Set(['stu-1', 'uid-stu-1']),
    emails: new Set(['ada@example.com']),
    schoolIds: new Set(['sch-a']),
    schoolNames: new Set(['alpha academy']),
    classes: new Set(['jss 1']),
    programIds: new Set(['prog-robotics']),
    programNames: new Set(['robotics 101']),
  };
  assert.equal(
    matchesStudentIdentityRecord({ schoolId: 'sch-a', programId: 'prog-robotics', classLevels: ['JSS 1'] }, studentIdentity),
    true
  );
  assert.equal(
    matchesStudentIdentityRecord({ schoolId: 'sch-b', programId: 'prog-robotics', classLevels: ['JSS 1'] }, studentIdentity),
    false
  );
  assert.equal(
    matchesStudentIdentityRecord({ targetType: 'STUDENT', studentId: 'stu-2' }, studentIdentity),
    false
  );
  assert.equal(
    matchesStudentIdentityRecord({ targetType: 'STUDENT', studentId: 'stu-1' }, studentIdentity),
    true
  );

  const tutorIdentity = {
    ids: new Set(['tutor-1']),
    names: new Set(['mrs. bello']),
    emails: new Set(['bello@example.com']),
  };
  assert.equal(canTutorAccessScheduleRecord({ tutorId: 'tutor-1' }, tutorIdentity), true);
  assert.equal(canTutorAccessScheduleRecord({ tutorId: 'tutor-2', schoolId: 'sch-other' }, tutorIdentity), false);
});

test('9. Multi-Role Normalization, Parent Multi-Child Scoping, Locked Child Exclusion & Pagination', () => {
  const now = new Date('2026-12-07T14:00:00.000Z'); // 15:00 WAT
  const rawRecords = [
    {
      id: 'rec-2',
      date: '2026-12-08',
      startTime: '11:00',
      endTime: '12:00',
      status: 'SCHEDULED',
      studentId: 'child-1',
      studentName: 'Child One',
      meetingLink: 'https://meet.google.com/child-1',
    },
    {
      id: 'rec-1',
      date: '2026-12-08',
      startTime: '09:00',
      endTime: '10:00',
      status: 'SCHEDULED',
      schoolId: 'sch-a',
      meetingLink: 'https://zoom.us/j/123',
    },
    {
      id: 'rec-locked',
      date: '2026-12-08',
      startTime: '13:00',
      endTime: '14:00',
      status: 'SCHEDULED',
      studentId: 'child-locked',
      studentName: 'Locked Child',
    },
    {
      id: 'rec-archived',
      date: '2026-12-08',
      startTime: '15:00',
      endTime: '16:00',
      status: 'SCHEDULED',
      studentId: 'child-1',
      isArchived: true,
    },
  ];

  const parentView = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'PARENT',
    uid: 'parent-uid-1',
    userEmail: 'parent@example.com',
    rawRecords,
    lockedChildIds: new Set(['child-locked']),
    parentChildren: [
      {
        childId: 'child-1',
        childName: 'Child One',
        identity: {
          ids: new Set(['child-1']),
          emails: new Set(),
          schoolIds: new Set(['sch-a']),
          schoolNames: new Set(),
          classes: new Set(),
          programIds: new Set(),
          programNames: new Set(),
        },
      },
    ],
    limit: 1,
    now,
  });

  assert.equal(parentView.pagination.totalMatched, 2);
  assert.equal(parentView.pagination.hasMore, true);
  assert.equal(parentView.schedules.length, 1);
  assert.equal(parentView.schedules[0].id, 'rec-1');
  assert.deepEqual(parentView.schedules[0].matchedChildIds, ['child-1']);
  assert.deepEqual(parentView.schedules[0].matchedChildNames, ['Child One']);

  const page2 = filterAndNormalizeSchedulesForViewer({
    viewerRole: 'PARENT',
    uid: 'parent-uid-1',
    userEmail: 'parent@example.com',
    rawRecords,
    lockedChildIds: new Set(['child-locked']),
    parentChildren: [
      {
        childId: 'child-1',
        childName: 'Child One',
        identity: {
          ids: new Set(['child-1']),
          emails: new Set(),
          schoolIds: new Set(['sch-a']),
          schoolNames: new Set(),
          classes: new Set(),
          programIds: new Set(),
          programNames: new Set(),
        },
      },
    ],
    limit: 1,
    cursor: parentView.pagination.nextCursor,
    now,
  });
  assert.equal(page2.schedules.length, 1);
  assert.equal(page2.schedules[0].id, 'rec-2');
  assert.equal(page2.pagination.hasMore, false);
});

test('10. Africa/Lagos UTC+1 Midnight Boundary & Strict End-Time Completion', () => {
  // 23:30 UTC on 2026-12-07 is 00:30 WAT on 2026-12-08
  const lagosMidnightRollover = getLagosNowParts(new Date('2026-12-07T23:30:00.000Z'));
  assert.equal(lagosMidnightRollover.dateKey, '2026-12-08');
  assert.equal(lagosMidnightRollover.timeStr, '00:30');
  assert.equal(generateWeeklyDateKey('2026-12-08', 2), '2026-12-22');

  // At 14:59 WAT, a 14:00-15:00 class is ONGOING; at exact 15:00 WAT, it transitions to COMPLETED (AUTOMATIC)
  const at1459 = getLagosNowParts(new Date('2026-12-07T13:59:00.000Z'));
  const at1500 = getLagosNowParts(new Date('2026-12-07T14:00:00.000Z'));

  const liveNorm = normalizeScheduleForViewer(
    { id: 's-edge', date: '2026-12-07', startTime: '14:00', endTime: '15:00', status: 'SCHEDULED' },
    { nowOrLagos: at1459 }
  );
  assert.equal(liveNorm.status, 'ONGOING');
  assert.equal(liveNorm.isLiveNow, true);

  const exactEndNorm = normalizeScheduleForViewer(
    { id: 's-edge', date: '2026-12-07', startTime: '14:00', endTime: '15:00', status: 'SCHEDULED' },
    { nowOrLagos: at1500 }
  );
  assert.equal(exactEndNorm.status, 'COMPLETED');
  assert.equal(exactEndNorm.isLiveNow, false);
  assert.equal(exactEndNorm.completionSource, 'AUTOMATIC');
  assert.equal(classifyAuthoritativeSchedule('ATTENDED'), 'COMPLETED');
  assert.equal(classifyAuthoritativeSchedule('CANCELLED'), 'HISTORICAL_EXCEPTION');
});

test('11. Status Transition Validation, Clean Reschedule Replacement & Error Classification', () => {
  const now = new Date('2026-12-07T14:00:00.000Z'); // 15:00 WAT
  const existing = {
    id: 'occ-10',
    date: '2026-12-08',
    startTime: '10:00',
    endTime: '11:00',
    status: 'SCHEDULED',
    tutorId: 'tutor-1',
    absenceReason: 'stale-reason',
    cancellationReason: 'old-cancel',
  };

  // Reason is required for CANCELLED / ABSENT / NOT_COMPLETED / RESCHEDULED
  const missingReason = validateStatusTransitionRequest({
    existing,
    scheduleId: 'occ-10',
    status: 'CANCELLED',
    reason: '',
    now,
  });
  assert.equal(missingReason.ok, false);

  // Past slot reschedule is rejected
  const pastReschedule = validateStatusTransitionRequest({
    existing,
    scheduleId: 'occ-10',
    status: 'RESCHEDULED',
    reason: 'Tutor unwell',
    newDate: '2026-12-07',
    newStartTime: '13:00',
    newEndTime: '14:00',
    now,
  });
  assert.equal(pastReschedule.ok, false);

  const validReschedule = validateStatusTransitionRequest({
    existing,
    scheduleId: 'occ-10',
    status: 'RESCHEDULED',
    reason: 'School assembly',
    newDate: '2026-12-09',
    newStartTime: '12:00',
    newEndTime: '13:00',
    now,
  });
  assert.equal(validReschedule.ok, true);
  if (validReschedule.ok && validReschedule.replacementId) {
    const replacement = buildRescheduleReplacementPayload({
      sourceSchedule: existing,
      sourceId: 'occ-10',
      replacementId: validReschedule.replacementId,
      newDate: validReschedule.newDate,
      newStartTime: validReschedule.newStartTime,
      newEndTime: validReschedule.newEndTime,
      reason: validReschedule.reason,
      now,
    });
    assert.equal(replacement.status, 'SCHEDULED');
    assert.equal(replacement.rescheduledFromId, 'occ-10');
    assert.equal('absenceReason' in replacement, false);
    assert.equal('cancellationReason' in replacement, false);
  }

  assert.equal(classifyScheduleApiError(new Error('AUTH_REQUIRED')).statusCode, 401);
  assert.equal(classifyScheduleApiError(new Error('ACCOUNT_DISABLED')).statusCode, 403);
  assert.equal(classifyScheduleApiError(new SyntaxError('bad json')).statusCode, 400);
});

test('12. Zero unscoped full-collection classSchedules scans remain in src/', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const violations = [];
  const pattern = /getDocs\(\s*collection\(\s*db\s*,\s*['"]classSchedules['"]\s*\)\s*\)/;

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        if (pattern.test(content)) {
          violations.push(path.relative(process.cwd(), full));
        }
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(violations, []);
});

