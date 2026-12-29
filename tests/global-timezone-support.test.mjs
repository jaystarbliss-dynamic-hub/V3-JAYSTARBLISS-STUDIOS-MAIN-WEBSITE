import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ORG_DEFAULT_TIME_ZONE,
  isValidIanaTimeZone,
  resolveEffectiveTimeZone,
  zonedWallClockToInstant,
  instantToZonedParts,
  resolveScheduleInstants,
  projectScheduleToViewerTimeZone,
  expandWeeklyOccurrencesInTimeZone,
  formatTimeSensitiveEvent,
  planLegacyScheduleTimeZoneMigration,
  getSupportedTimeZoneOptions,
} from '../api/_lib/timezone-core.ts';
import {
  resolveAuthoritativeScheduleStatus,
  normalizeScheduleForViewer,
} from '../api/_lib/schedule-link-planner.ts';
import {
  formatScheduleNotificationContent,
} from '../api/_lib/schedule-notification-helper.ts';

test('IANA time-zone validation accepts canonical zones and rejects abbreviations/invalid strings', () => {
  assert.equal(isValidIanaTimeZone('Africa/Lagos'), true);
  assert.equal(isValidIanaTimeZone('Europe/London'), true);
  assert.equal(isValidIanaTimeZone('America/New_York'), true);
  assert.equal(isValidIanaTimeZone('America/Los_Angeles'), true);
  assert.equal(isValidIanaTimeZone('Asia/Kolkata'), true);
  assert.equal(isValidIanaTimeZone('Asia/Kathmandu'), true);

  // Reject raw abbreviations and garbage
  assert.equal(isValidIanaTimeZone('GMT'), false);
  assert.equal(isValidIanaTimeZone('EST'), false);
  assert.equal(isValidIanaTimeZone('PST'), false);
  assert.equal(isValidIanaTimeZone('CET'), false);
  assert.equal(isValidIanaTimeZone('WAT'), false);
  assert.equal(isValidIanaTimeZone('BST'), false);
  assert.equal(isValidIanaTimeZone('UTC+1'), false);
  assert.equal(isValidIanaTimeZone('Not/A_Zone'), false);
  assert.equal(isValidIanaTimeZone(''), false);
  assert.equal(isValidIanaTimeZone(null), false);
});

test('Time-zone precedence resolution: enforced > user preference > admin default > browser > org default', () => {
  // 1. Admin enforced policy takes top priority and disables user override with visible notice
  const enforced = resolveEffectiveTimeZone({
    adminEnforcedTimeZone: 'Europe/London',
    userTimeZone: 'America/New_York',
    adminAssignedTimeZone: 'Asia/Dubai',
    browserTimeZone: 'America/Los_Angeles',
    orgDefaultTimeZone: 'Africa/Lagos',
  });
  assert.equal(enforced.timeZone, 'Europe/London');
  assert.equal(enforced.source, 'ADMIN_ENFORCED');
  assert.equal(enforced.canUserOverride, false);
  assert.ok(enforced.policyNotice && enforced.policyNotice.includes('Europe/London'));

  // 2. Student/user manual preference overrides admin-assigned default (unless enforced)
  const studentOverride = resolveEffectiveTimeZone({
    userTimeZone: 'America/New_York',
    adminAssignedTimeZone: 'Europe/London',
    browserTimeZone: 'Asia/Dubai',
    orgDefaultTimeZone: 'Africa/Lagos',
  });
  assert.equal(studentOverride.timeZone, 'America/New_York');
  assert.equal(studentOverride.source, 'USER_SAVED');
  assert.equal(studentOverride.canUserOverride, true);

  // 3. Admin-assigned default applies when user has not saved a personal preference
  const adminDefault = resolveEffectiveTimeZone({
    adminAssignedTimeZone: 'Europe/Paris',
    browserTimeZone: 'America/Los_Angeles',
    orgDefaultTimeZone: 'Africa/Lagos',
  });
  assert.equal(adminDefault.timeZone, 'Europe/Paris');
  assert.equal(adminDefault.source, 'ADMIN_DEFAULT');
  assert.equal(adminDefault.canUserOverride, true);

  // 4. Browser detected zone applies when neither user preference nor admin default exists
  const browser = resolveEffectiveTimeZone({
    browserTimeZone: 'America/Los_Angeles',
    orgDefaultTimeZone: 'Africa/Lagos',
  });
  assert.equal(browser.timeZone, 'America/Los_Angeles');
  assert.equal(browser.source, 'BROWSER_DETECTED');

  // 5. Organisation default fallback (Africa/Lagos)
  const fallback = resolveEffectiveTimeZone({});
  assert.equal(fallback.timeZone, ORG_DEFAULT_TIME_ZONE);
  assert.equal(fallback.source, 'ORG_DEFAULT');
});

test('Africa/Lagos conversion across Europe/London, America/New_York, America/Los_Angeles, Europe/Paris, Asia/Dubai (winter & summer)', () => {
  // Winter date: 2026-01-15 16:00–17:00 Africa/Lagos (UTC+1 => 15:00–16:00 UTC)
  const winterClass = {
    date: '2026-01-15',
    startTime: '16:00',
    endTime: '17:00',
    scheduleTimeZone: 'Africa/Lagos',
  };

  const wLondon = projectScheduleToViewerTimeZone(winterClass, 'Europe/London'); // UTC+0
  const wNewYork = projectScheduleToViewerTimeZone(winterClass, 'America/New_York'); // UTC-5
  const wLA = projectScheduleToViewerTimeZone(winterClass, 'America/Los_Angeles'); // UTC-8
  const wParis = projectScheduleToViewerTimeZone(winterClass, 'Europe/Paris'); // UTC+1
  const wDubai = projectScheduleToViewerTimeZone(winterClass, 'Asia/Dubai'); // UTC+4

  assert.equal(wLondon.displayStartTime, '15:00');
  assert.equal(wLondon.displayEndTime, '16:00');
  assert.equal(wNewYork.displayStartTime, '10:00');
  assert.equal(wNewYork.displayEndTime, '11:00');
  assert.equal(wLA.displayStartTime, '07:00');
  assert.equal(wLA.displayEndTime, '08:00');
  assert.equal(wParis.displayStartTime, '16:00');
  assert.equal(wParis.displayEndTime, '17:00');
  assert.equal(wDubai.displayStartTime, '19:00');
  assert.equal(wDubai.displayEndTime, '20:00');

  // Every viewer observes the EXACT same underlying UTC instant
  assert.equal(wLondon.startAtIso, '2026-01-15T15:00:00.000Z');
  assert.equal(wNewYork.startAtIso, wLondon.startAtIso);
  assert.equal(wLA.startAtIso, wLondon.startAtIso);
  assert.equal(wParis.startAtIso, wLondon.startAtIso);
  assert.equal(wDubai.startAtIso, wLondon.startAtIso);

  // Summer date (DST active in UK/US/EU): 2026-07-15 16:00–17:00 Africa/Lagos (still UTC+1 => 15:00–16:00 UTC)
  const summerClass = {
    date: '2026-07-15',
    startTime: '16:00',
    endTime: '17:00',
    scheduleTimeZone: 'Africa/Lagos',
  };
  const sLondon = projectScheduleToViewerTimeZone(summerClass, 'Europe/London'); // BST UTC+1
  const sNewYork = projectScheduleToViewerTimeZone(summerClass, 'America/New_York'); // EDT UTC-4
  const sLA = projectScheduleToViewerTimeZone(summerClass, 'America/Los_Angeles'); // PDT UTC-7
  const sParis = projectScheduleToViewerTimeZone(summerClass, 'Europe/Paris'); // CEST UTC+2

  assert.equal(sLondon.displayStartTime, '16:00');
  assert.equal(sNewYork.displayStartTime, '11:00');
  assert.equal(sLA.displayStartTime, '08:00');
  assert.equal(sParis.displayStartTime, '17:00');
  assert.equal(sLondon.startAtIso, sNewYork.startAtIso);
});

test('Half-hour and 45-minute offset zones (Asia/Kolkata +05:30, Asia/Kathmandu +05:45)', () => {
  const session = {
    date: '2026-04-10',
    startTime: '14:00',
    endTime: '15:00',
    scheduleTimeZone: 'Africa/Lagos', // 13:00–14:00 UTC
  };

  const kolkata = projectScheduleToViewerTimeZone(session, 'Asia/Kolkata'); // 18:30–19:30 IST
  const kathmandu = projectScheduleToViewerTimeZone(session, 'Asia/Kathmandu'); // 18:45–19:45 NPT

  assert.equal(kolkata.displayStartTime, '18:30');
  assert.equal(kolkata.displayEndTime, '19:30');
  assert.equal(kathmandu.displayStartTime, '18:45');
  assert.equal(kathmandu.displayEndTime, '19:45');
  assert.equal(kolkata.startAtIso, '2026-04-10T13:00:00.000Z');
  assert.equal(kathmandu.startAtIso, '2026-04-10T13:00:00.000Z');

  // Round-trip: class scheduled IN Asia/Kolkata
  const inIndia = {
    date: '2026-04-10',
    startTime: '18:30',
    endTime: '19:30',
    scheduleTimeZone: 'Asia/Kolkata',
  };
  const backToLagos = projectScheduleToViewerTimeZone(inIndia, 'Africa/Lagos');
  assert.equal(backToLagos.displayStartTime, '14:00');
  assert.equal(backToLagos.displayEndTime, '15:00');
  assert.equal(backToLagos.startAtIso, '2026-04-10T13:00:00.000Z');
});

test('Cross-midnight conversion updates calendar date and weekday accurately in both directions', () => {
  // Backward midnight crossing: Monday 2026-02-02 00:30–01:30 Africa/Lagos (Sun 23:30 UTC)
  // In America/New_York (UTC-5): Sunday 2026-02-01 18:30–19:30
  const earlyMondayLagos = {
    date: '2026-02-02',
    startTime: '00:30',
    endTime: '01:30',
    scheduleTimeZone: 'Africa/Lagos',
  };
  const nyView = projectScheduleToViewerTimeZone(earlyMondayLagos, 'America/New_York');
  assert.equal(nyView.displayDate, '2026-02-01');
  assert.equal(nyView.displayDayOfWeek, 'Sunday');
  assert.equal(nyView.displayStartTime, '18:30');
  assert.equal(nyView.dateDiffersFromSource, true);

  // Forward midnight crossing: Friday 2026-02-06 23:00–23:45 Africa/Lagos (22:00 UTC)
  // In Asia/Dubai (UTC+4): Saturday 2026-02-07 02:00–02:45
  const lateFridayLagos = {
    date: '2026-02-06',
    startTime: '23:00',
    endTime: '23:45',
    scheduleTimeZone: 'Africa/Lagos',
  };
  const dubaiView = projectScheduleToViewerTimeZone(lateFridayLagos, 'Asia/Dubai');
  assert.equal(dubaiView.displayDate, '2026-02-07');
  assert.equal(dubaiView.displayDayOfWeek, 'Saturday');
  assert.equal(dubaiView.displayStartTime, '02:00');
  assert.equal(dubaiView.dateDiffersFromSource, true);
});

test('DST spring-forward gap and fall-back overlap policies are deterministic', () => {
  // US Spring forward: 2026-03-08 02:00 jumps to 03:00 in America/New_York
  // 02:30 does not exist -> deterministically shifts forward to 03:30 EDT (07:30 UTC)
  const gap = zonedWallClockToInstant('2026-03-08', '02:30', 'America/New_York');
  assert.equal(gap.dstAdjustment, 'GAP_SHIFTED_FORWARD');
  assert.equal(gap.resolvedTime24, '03:30');
  assert.equal(gap.instant.toISOString(), '2026-03-08T07:30:00.000Z');

  // US Fall back: 2026-11-01 01:30 occurs twice in America/New_York (05:30 UTC EDT & 06:30 UTC EST)
  // Policy: deterministically choose earlier occurrence (05:30 UTC)
  const overlap = zonedWallClockToInstant('2026-11-01', '01:30', 'America/New_York');
  assert.equal(overlap.dstAdjustment, 'OVERLAP_EARLIER');
  assert.equal(overlap.resolvedTime24, '01:30');
  assert.equal(overlap.instant.toISOString(), '2026-11-01T05:30:00.000Z');
});

test('Recurring weekly schedule preserves local wall-clock time across DST transition', () => {
  // UK clocks spring forward on Sunday 2026-03-29 (GMT -> BST)
  // Recurring Mondays 17:00–18:00 Europe/London starting 2026-03-16 for 4 weeks
  const occs = expandWeeklyOccurrencesInTimeZone({
    startDate: '2026-03-16',
    selectedDays: ['Monday'],
    startTime: '17:00',
    endTime: '18:00',
    scheduleTimeZone: 'Europe/London',
    weeks: 4,
  });

  assert.equal(occs.length, 4);
  // Week 1 (2026-03-16 GMT) & Week 2 (2026-03-23 GMT): 17:00 London = 17:00 UTC = 18:00 Lagos
  assert.equal(occs[0].date, '2026-03-16');
  assert.equal(occs[0].startTime, '17:00');
  assert.equal(occs[0].startAtIso, '2026-03-16T17:00:00.000Z');

  assert.equal(occs[1].date, '2026-03-23');
  assert.equal(occs[1].startTime, '17:00');
  assert.equal(occs[1].startAtIso, '2026-03-23T17:00:00.000Z');

  // Week 3 (2026-03-30 BST) & Week 4 (2026-04-06 BST): STILL 17:00 London, now 16:00 UTC = 17:00 Lagos
  assert.equal(occs[2].date, '2026-03-30');
  assert.equal(occs[2].startTime, '17:00');
  assert.equal(occs[2].startAtIso, '2026-03-30T16:00:00.000Z');

  const week2InLagos = projectScheduleToViewerTimeZone(occs[1], 'Africa/Lagos');
  const week3InLagos = projectScheduleToViewerTimeZone(occs[2], 'Africa/Lagos');
  assert.equal(week2InLagos.displayStartTime, '18:00');
  assert.equal(week3InLagos.displayStartTime, '17:00');
});

test('Legacy schedules without scheduleTimeZone/startAt/endAt default strictly to Africa/Lagos and migrate idempotently', () => {
  const legacyDoc = {
    id: 'legacy-1',
    date: '2025-11-10',
    startTime: '15:00',
    endTime: '16:30',
    status: 'COMPLETED',
  };

  // Resolved instant must always treat legacy doc as Africa/Lagos (UTC+1 -> 14:00–15:30 UTC)
  const resolved = resolveScheduleInstants(legacyDoc);
  assert.equal(resolved.isLegacyInferredTimeZone, true);
  assert.equal(resolved.scheduleTimeZone, 'Africa/Lagos');
  assert.equal(resolved.startAtIso, '2025-11-10T14:00:00.000Z');
  assert.equal(resolved.endAtIso, '2025-11-10T15:30:00.000Z');

  // Viewing legacy doc from London shows 14:00–15:30 GMT (same instant)
  const londonProjection = projectScheduleToViewerTimeZone(legacyDoc, 'Europe/London');
  assert.equal(londonProjection.displayStartTime, '14:00');
  assert.equal(londonProjection.displayEndTime, '15:30');

  // Migration plan first pass produces patch; second pass on migrated record is a no-op
  const firstPlan = planLegacyScheduleTimeZoneMigration(legacyDoc);
  assert.equal(firstPlan.status, 'MIGRATE');
  assert.equal(firstPlan.patch?.scheduleTimeZone, 'Africa/Lagos');
  assert.equal(firstPlan.patch?.startAtIso, '2025-11-10T14:00:00.000Z');

  const migratedDoc = { ...legacyDoc, ...firstPlan.patch };
  const secondPlan = planLegacyScheduleTimeZoneMigration(migratedDoc);
  assert.equal(secondPlan.status, 'ALREADY_MIGRATED');
  assert.equal(secondPlan.patch, undefined);
});

test('Authoritative status calculation uses exact absolute instants regardless of scheduling time zone', () => {
  // Class scheduled in America/New_York: 2026-06-10 10:00–11:00 EDT (14:00–15:00 UTC)
  const nyClass = {
    id: 'ny-status-1',
    date: '2026-06-10',
    startTime: '10:00',
    endTime: '11:00',
    scheduleTimeZone: 'America/New_York',
    status: 'SCHEDULED',
  };

  const before = resolveAuthoritativeScheduleStatus(nyClass, new Date('2026-06-10T13:59:00.000Z'));
  const during = resolveAuthoritativeScheduleStatus(nyClass, new Date('2026-06-10T14:30:00.000Z'));
  const after = resolveAuthoritativeScheduleStatus(nyClass, new Date('2026-06-10T15:00:00.000Z'));

  assert.equal(before.effectiveStatus, 'SCHEDULED');
  assert.equal(during.effectiveStatus, 'ONGOING');
  assert.equal(during.isLiveNow, true);
  assert.equal(after.effectiveStatus, 'COMPLETED');
  assert.equal(after.isAutoCompleted, true);
  assert.equal(after.completionSource, 'AUTOMATIC');
});

test('Date-only fields remain unshifted across time zones while timestamped events convert properly', () => {
  const dateOnlyLA = formatTimeSensitiveEvent('2026-09-01', 'America/Los_Angeles');
  const dateOnlyTokyo = formatTimeSensitiveEvent('2026-09-01', 'Asia/Tokyo');
  assert.equal(dateOnlyLA, dateOnlyTokyo);
  assert.ok(dateOnlyLA.includes('1 Sep 2026'));

  const deadlineInstant = formatTimeSensitiveEvent('2026-09-01T01:00:00.000Z', 'America/New_York');
  assert.ok(deadlineInstant.includes('31 Aug 2026')); // 9:00 PM EDT previous evening
  assert.ok(deadlineInstant.includes('9:00 PM'));
});

test('Schedule notification formatting adapts to recipient IANA time zone and notes original zone', () => {
  const sched = {
    id: 'sched-notif-1',
    title: 'Python Robotics Lab',
    date: '2026-01-20',
    startTime: '16:00',
    endTime: '17:00',
    scheduleTimeZone: 'Africa/Lagos',
  };
  const formatted = formatScheduleNotificationContent(
    sched,
    'America/New_York',
    'student-1',
    'REMINDER'
  );
  assert.equal(formatted.recipientTimeZone, 'America/New_York');
  assert.equal(formatted.sourceTimeZone, 'Africa/Lagos');
  assert.equal(formatted.differsFromSourceTimeZone, true);
  assert.ok(formatted.summaryLine.includes('10:00 AM'));
  assert.ok(formatted.summaryLine.includes('Africa/Lagos'));

  // Viewer projection in normalizeScheduleForViewer matches
  const viewerNormalized = normalizeScheduleForViewer(sched, {
    nowOrLagos: new Date('2026-01-19T12:00:00.000Z'),
    viewerTimeZone: 'America/New_York',
  });
  assert.equal(viewerNormalized.displayStartTime, '10:00');
  assert.equal(viewerNormalized.viewerTimeZone, 'America/New_York');
  assert.ok(getSupportedTimeZoneOptions().some((z) => z.value === 'Africa/Lagos'));
});
