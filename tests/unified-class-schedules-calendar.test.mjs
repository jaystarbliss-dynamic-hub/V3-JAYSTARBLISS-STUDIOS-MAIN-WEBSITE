import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyCalendarGrid,
  getLagosNowParts,
  planAutomaticCompletionReconciliation,
  planOccurrenceLinkUpdates,
  planScheduleDeletion,
  resolveAuthoritativeScheduleStatus,
  resolveOccurrenceMeetingLink,
  validateMeetingLinkUrl,
} from '../api/_lib/schedule-link-planner.ts';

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
