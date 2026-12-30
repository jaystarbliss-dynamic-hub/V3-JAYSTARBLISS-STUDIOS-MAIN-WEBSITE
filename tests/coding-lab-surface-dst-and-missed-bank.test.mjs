import test from 'node:test';
import assert from 'node:assert/strict';

import {
  VSCODE_PALETTES,
  CODING_LAB_PYTHON_BUILTINS,
  tokenizeCodeLine,
  getLanguageDisplayName,
} from '../src/components/coding-lab/code-surface/themes.ts';

import {
  resolveRecurrenceAnchorConfig,
  recalculateAnchoredOccurrences,
  previewAnchorDstTransitions,
} from '../api/_lib/timezone-core.ts';

import {
  buildDstTransitionAlertKey,
  detectUpcomingDstShiftForRecipient,
} from '../api/_lib/dst-alert-core.ts';

import {
  NOTIFICATION_DELIVERY_POLICIES,
  evaluateNotificationDeliveryPolicy,
} from '../api/_lib/notification-policy.ts';

import {
  evaluateScheduleNotificationEligibility,
  formatScheduleNotificationContent,
} from '../api/_lib/schedule-notification-helper.ts';

import {
  classifyAbsenceEligibility,
  deriveSessionsPerBillingCycle,
  getWeekWindowMondayToSunday,
  isDateWithinSameWeek,
  resolveEntitlementYearWindow,
  evaluateMissedClassBankState,
  calculateComplimentaryBillingDeferral,
} from '../api/_lib/missed-class-core.ts';

import {
  syncAttendanceToMissedClassBank,
  markSameWeekMakeUpDelivered,
  reverseOrConvertLedgerEntry,
  applyComplimentaryBillingExtension,
  ALLOWANCES_COLLECTION,
  LEDGER_COLLECTION,
  COMPLIMENTARY_AWARDS_COLLECTION,
} from '../api/_lib/missed-class-service.ts';

import {
  allocateProgrammeTutorEarningsForPayment,
} from '../api/_lib/programme-tutor-earnings-service.ts';

function createMockAdminDb(seed = {}) {
  const collections = new Map();
  let autoIdSeq = 1;

  for (const [colName, docs] of Object.entries(seed)) {
    const map = new Map();
    for (const [docId, val] of Object.entries(docs)) {
      map.set(docId, structuredClone(val));
    }
    collections.set(colName, map);
  }

  function getColMap(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function makeDocRef(colName, id) {
    return {
      id,
      async get() {
        const map = getColMap(colName);
        const exists = map.has(id);
        return {
          id,
          exists,
          data: () => (exists ? structuredClone(map.get(id)) : undefined),
          ref: this,
        };
      },
      async set(data, opts) {
        const map = getColMap(colName);
        if (opts?.merge && map.has(id)) {
          map.set(id, { ...structuredClone(map.get(id)), ...structuredClone(data) });
        } else {
          map.set(id, structuredClone(data));
        }
      },
      async update(data) {
        const map = getColMap(colName);
        map.set(id, { ...(structuredClone(map.get(id)) || {}), ...structuredClone(data) });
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
            if (f.op === 'in' && Array.isArray(f.value)) return f.value.includes(v);
            return true;
          });
        }
        if (maxLimit !== null) entries = entries.slice(0, maxLimit);
        const docs = entries.map(([id, data]) => ({
          id,
          exists: true,
          data: () => structuredClone(data),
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
      const pendingWrites = [];
      const tx = {
        async get(target) {
          return target.get();
        },
        set(ref, data, opts) {
          pendingWrites.push({ op: 'set', ref, data: structuredClone(data), opts });
        },
        update(ref, data) {
          pendingWrites.push({ op: 'update', ref, data: structuredClone(data) });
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
    },
  };
}

// =============================================================================
// 1. Coding Lab VS Code Surface (Themes & Syntax Tokenizer)
// =============================================================================

test('Coding Lab VS Code palettes & syntax tokenizer produce distinct dark/light token roles across languages', () => {
  assert.equal(VSCODE_PALETTES.dark.editorBg, '#1E1E1E');
  assert.equal(VSCODE_PALETTES.light.editorBg, '#FFFFFF');
  for (const mode of ['dark', 'light']) {
    for (const role of ['keyword', 'control', 'function', 'string', 'number', 'comment', 'operator', 'property', 'type', 'punct', 'plain']) {
      assert.ok(VSCODE_PALETTES[mode].tokens[role]?.startsWith('#'), `Missing hex color for ${mode}.${role}`);
    }
  }

  assert.equal(getLanguageDisplayName('python-lab'), 'Python');
  assert.equal(getLanguageDisplayName('javascript'), 'JavaScript');
  assert.equal(getLanguageDisplayName('html'), 'HTML');
  assert.equal(getLanguageDisplayName('css'), 'CSS');
  assert.equal(getLanguageDisplayName('json'), 'JSON');
  assert.ok(CODING_LAB_PYTHON_BUILTINS.includes('move_forward'));

  const pyTokens = tokenizeCodeLine('for i in range(3): move_forward(2) # patrol', 'python-lab');
  assert.ok(pyTokens.some((t) => t.role === 'control' && t.text === 'for'));
  assert.ok(pyTokens.some((t) => t.role === 'function' && t.text === 'move_forward'));
  assert.ok(pyTokens.some((t) => t.role === 'number' && t.text === '3'));
  assert.ok(pyTokens.some((t) => t.role === 'comment' && t.text.includes('# patrol')));

  const jsonTokens = tokenizeCodeLine('{"score": 100, "passed": true}', 'json');
  assert.ok(jsonTokens.some((t) => t.role === 'property' && t.text === '"score"'));
  assert.ok(jsonTokens.some((t) => t.role === 'number' && t.text === '100'));
  assert.ok(jsonTokens.some((t) => t.role === 'keyword' && t.text === 'true'));

  const jsTokens = tokenizeCodeLine('const greet = (name) => "Hello";', 'javascript');
  assert.ok(jsTokens.some((t) => t.role === 'keyword' && t.text === 'const'));
  assert.ok(jsTokens.some((t) => t.role === 'string' && t.text === '"Hello"'));

  const htmlTokens = tokenizeCodeLine('<button class="btn">Run</button>', 'html');
  assert.ok(htmlTokens.some((t) => t.role === 'keyword' && t.text === '<button'));
  assert.ok(htmlTokens.some((t) => t.role === 'property' && t.text === 'class'));

  const cssTokens = tokenizeCodeLine('.panel { padding: 12px; }', 'css');
  assert.ok(cssTokens.some((t) => t.role === 'property' && t.text === 'padding'));
  assert.ok(cssTokens.some((t) => t.role === 'number' && t.text === '12px'));
});

// =============================================================================
// 2. Workstream C — Recurring Timezone Anchors
// =============================================================================

test('Workstream C: School cohorts lock anchor to TUTOR_LOCAL_TIME while private classes allow STUDENT_LOCAL_TIME', () => {
  const schoolAnchor = resolveRecurrenceAnchorConfig({
    targetType: 'SCHOOL',
    requestedAnchorMode: 'STUDENT_LOCAL_TIME',
    tutorTimeZone: 'Africa/Lagos',
    studentTimeZone: 'America/New_York',
  });
  assert.equal(schoolAnchor.isGroupOrSchoolCohort, true);
  assert.equal(schoolAnchor.recurrenceAnchorMode, 'TUTOR_LOCAL_TIME');
  assert.equal(schoolAnchor.recurrenceAnchorTimeZone, 'Africa/Lagos');

  const privateStudentAnchor = resolveRecurrenceAnchorConfig({
    targetType: 'INDIVIDUAL',
    requestedAnchorMode: 'STUDENT_LOCAL_TIME',
    tutorTimeZone: 'Africa/Lagos',
    studentTimeZone: 'Europe/London',
  });
  assert.equal(privateStudentAnchor.isGroupOrSchoolCohort, false);
  assert.equal(privateStudentAnchor.recurrenceAnchorMode, 'STUDENT_LOCAL_TIME');
  assert.equal(privateStudentAnchor.recurrenceAnchorTimeZone, 'Europe/London');

  // Recalculation preserves past/completed sessions & updates upcoming sessions to student's anchor zone
  const recalc = recalculateAnchoredOccurrences({
    occurrences: [
      {
        id: 'past-occ',
        date: '2026-01-12',
        startTime: '17:00',
        endTime: '18:00',
        scheduleTimeZone: 'Africa/Lagos',
        status: 'COMPLETED',
      },
      {
        id: 'future-winter-occ',
        date: '2026-03-16',
        startTime: '17:00',
        endTime: '18:00',
        scheduleTimeZone: 'Africa/Lagos',
        status: 'SCHEDULED',
      },
      {
        id: 'future-bst-occ',
        date: '2026-04-06',
        startTime: '17:00',
        endTime: '18:00',
        scheduleTimeZone: 'Africa/Lagos',
        status: 'SCHEDULED',
      },
    ],
    anchorMode: 'STUDENT_LOCAL_TIME',
    anchorTimeZone: 'Europe/London',
    baseStartTime: '17:00',
    baseEndTime: '18:00',
    targetType: 'INDIVIDUAL',
    now: new Date('2026-03-01T00:00:00Z'),
  });

  assert.equal(recalc[0].skippedReason, 'TERMINAL_OR_PAST');
  assert.equal(recalc[1].patch?.scheduleTimeZone, 'Europe/London');
  assert.equal(recalc[1].patch?.startAtIso, '2026-03-16T17:00:00.000Z'); // GMT UTC+0
  assert.equal(recalc[2].patch?.startAtIso, '2026-04-06T16:00:00.000Z'); // BST UTC+1!

  // DST Transition preview between Lagos (constant UTC+1) and London (GMT->BST on Mar 29, 2026)
  const lagosNoShift = previewAnchorDstTransitions({
    startDate: '2026-03-16',
    startTime: '17:00',
    endTime: '18:00',
    anchorTimeZone: 'Africa/Lagos',
    otherTimeZone: 'Africa/Lagos',
    weeks: 6,
  });
  assert.equal(lagosNoShift.hasDstShift, false);

  const londonShift = previewAnchorDstTransitions({
    startDate: '2026-03-16',
    startTime: '17:00',
    endTime: '18:00',
    anchorTimeZone: 'Africa/Lagos',
    otherTimeZone: 'Europe/London',
    weeks: 6,
  });
  assert.equal(londonShift.hasDstShift, true);
  assert.equal(londonShift.transitionDate, '2026-03-30');
});

// =============================================================================
// 3. Workstream D & H — DST Alerts & Schedule Notification Policy
// =============================================================================

test('Workstream D & H: DST shift alert fires ONLY for affected zones, dedupes deterministically, and mandatory schedule_change policy bypasses optional opt-outs', () => {
  const now = new Date('2026-03-20T09:00:00Z');
  const series = [
    {
      id: 's-1',
      scheduleGroupId: 'grp-dst-1',
      title: 'Python Mentorship',
      date: '2026-03-16',
      startTime: '17:00',
      endTime: '18:00',
      scheduleTimeZone: 'Africa/Lagos',
      status: 'COMPLETED',
    },
    {
      id: 's-2',
      scheduleGroupId: 'grp-dst-1',
      title: 'Python Mentorship',
      date: '2026-03-23',
      startTime: '17:00',
      endTime: '18:00',
      scheduleTimeZone: 'Africa/Lagos',
      status: 'SCHEDULED',
    },
    {
      id: 's-3',
      scheduleGroupId: 'grp-dst-1',
      title: 'Python Mentorship',
      date: '2026-03-30',
      startTime: '17:00',
      endTime: '18:00',
      scheduleTimeZone: 'Africa/Lagos',
      status: 'SCHEDULED',
    },
  ];

  // Lagos tutor has NO DST shift relative to Lagos anchor
  const lagosAlert = detectUpcomingDstShiftForRecipient({
    seriesSchedules: series,
    recipientTimeZone: 'Africa/Lagos',
    recipientKey: 'tutor-lagos',
    now,
    windowDays: 21,
  });
  assert.equal(lagosAlert, null);

  // London parent DOES experience a 60-minute local shift on 2026-03-30 (GMT -> BST)
  const londonAlert = detectUpcomingDstShiftForRecipient({
    seriesSchedules: series,
    recipientTimeZone: 'Europe/London',
    recipientKey: 'parent-london',
    now,
    windowDays: 21,
  });
  assert.ok(londonAlert);
  assert.equal(londonAlert.transitionDate, '2026-03-30');
  assert.equal(londonAlert.shiftMinutes, 60);
  assert.equal(
    londonAlert.dedupeKey,
    buildDstTransitionAlertKey({
      scheduleGroupId: 'grp-dst-1',
      recipientKey: 'parent-london',
      transitionDate: londonAlert.transitionDate,
      previousLocalTimeRange: londonAlert.previousLocalTimeRange,
      newLocalTimeRange: londonAlert.newLocalTimeRange,
    })
  );

  // Notification policy: schedule_change is mandatory & bypasses optional marketing/announcement opt-outs
  assert.equal(NOTIFICATION_DELIVERY_POLICIES.schedule_change.mandatory, true);
  assert.equal(NOTIFICATION_DELIVERY_POLICIES.schedule_change.respectsOptionalOptOut, false);
  const optedOutScheduleDelivery = evaluateNotificationDeliveryPolicy({
    category: 'schedule_change',
    userPreferences: { marketingEmails: false, announcements: false },
  });
  assert.equal(optedOutScheduleDelivery.sendEmail, true);

  const optedOutBroadcastDelivery = evaluateNotificationDeliveryPolicy({
    category: 'general_broadcast',
    userPreferences: { marketingEmails: false, announcements: false },
  });
  assert.equal(optedOutBroadcastDelivery.sendEmail, false);

  // TIME_ANCHOR_SHIFT & DST_TRANSITION eligibility
  assert.equal(evaluateScheduleNotificationEligibility(series[1], 'parent-london', 'TIME_ANCHOR_SHIFT').eligible, true);
  assert.equal(evaluateScheduleNotificationEligibility({ ...series[1], status: 'CONFLICTED' }, 'parent-london', 'DST_TRANSITION').eligible, false);
  const formattedAnchor = formatScheduleNotificationContent(series[1], 'Europe/London', 'parent-london', 'TIME_ANCHOR_SHIFT');
  assert.ok(formattedAnchor.subject.includes('Class Time Anchor Updated'));
});

// =============================================================================
// 4. Workstream F — Missed Class Bank, Same-Week Recovery & Complimentary Make-Up Month
// =============================================================================

test('Workstream F pure engine: eligibility, same-week Mon-Sun window, cap & complimentary award lifecycle, reversals, and billing deferral', () => {
  assert.equal(classifyAbsenceEligibility({ attendanceStatus: 'ABSENT', absenceReasonCode: 'STUDENT_NO_SHOW' }).eligible, false);
  assert.equal(classifyAbsenceEligibility({ attendanceStatus: 'ABSENT', absenceReasonCode: 'STUDENT_LATE_CANCELLATION' }).eligible, false);
  assert.equal(classifyAbsenceEligibility({ attendanceStatus: 'EXCUSED', absenceReasonCode: 'STUDENT_EXCUSED' }).eligible, true);
  assert.equal(classifyAbsenceEligibility({ attendanceStatus: 'ABSENT', absenceReasonCode: 'TUTOR_CANCELLED' }).eligible, true);
  assert.equal(classifyAbsenceEligibility({ attendanceStatus: 'ABSENT', absenceReasonCode: 'STUDIO_CANCELLED' }).isDisruption, true);

  const derived = deriveSessionsPerBillingCycle({ sessionsPerWeek: 2, billingCycle: 'monthly' });
  assert.equal(derived.annualCap, 8);
  const overridden = deriveSessionsPerBillingCycle({
    sessionsPerWeek: 2,
    billingCycle: 'monthly',
    annualAllowanceCapOverride: 5,
  });
  assert.equal(overridden.annualCap, 5);
  assert.equal(overridden.source, 'ADMIN_OVERRIDE');

  // Same-week Mon-Sun window
  const week = getWeekWindowMondayToSunday('2026-06-17'); // Wednesday
  assert.equal(week.weekStartKey, '2026-06-15'); // Monday
  assert.equal(week.weekEndKey, '2026-06-21'); // Sunday
  assert.equal(isDateWithinSameWeek('2026-06-15', '2026-06-21'), true);
  assert.equal(isDateWithinSameWeek('2026-06-22', '2026-06-17'), false); // Next Monday

  // Anniversary window clamps Feb 29 cleanly
  const win = resolveEntitlementYearWindow({ anchorDateKey: '2024-02-29', occurrenceDateKey: '2026-03-05' });
  assert.equal(win.windowStartKey, '2026-02-28');

  // Bank evaluation: cap=2, 1 same-week delivered (waived), 1 no-show (forfeited), 2 credited -> EARNED once, 3rd eligible -> FORFEITED
  const baseEntry = (id, date, overrides = {}) => ({
    id,
    allowanceId: 'mcb_1',
    studentId: 'stu-1',
    studentName: 'Zoe',
    enrollmentId: 'enr-1',
    enrollmentKey: 'enr-1',
    entitlementYearKey: '2026-01-01__2026-12-31',
    programId: 'prog-1',
    programTitle: 'Python',
    scheduleId: `sched-${id}`,
    occurrenceDateKey: date,
    scheduleTimeZone: 'Africa/Lagos',
    weekStartKey: '2026-05-04',
    weekEndKey: '2026-05-10',
    attendanceStatus: 'EXCUSED',
    absenceReasonCode: 'STUDENT_EXCUSED',
    eligibleForBank: true,
    isDisruption: false,
    sameWeekReplacementRequested: false,
    status: 'MISSED_CLASS_CREDITED',
    createdAt: '2026-05-01T10:00:00Z',
    updatedAt: '2026-05-01T10:00:00Z',
    ...overrides,
  });

  const eval1 = evaluateMissedClassBankState({
    allowanceId: 'mcb_1',
    studentId: 'stu-1',
    studentName: 'Zoe',
    enrollmentId: 'enr-1',
    enrollmentKey: 'enr-1',
    entitlementYearKey: '2026-01-01__2026-12-31',
    programId: 'prog-1',
    programTitle: 'Python',
    annualCap: 2,
    entries: [
      baseEntry('e1', '2026-05-04', { status: 'SAME_WEEK_MAKEUP_DELIVERED' }),
      baseEntry('e2', '2026-05-06', { eligibleForBank: false, attendanceStatus: 'ABSENT', absenceReasonCode: 'STUDENT_NO_SHOW', forfeitReason: 'STUDENT_NO_SHOW_INELIGIBLE' }),
      baseEntry('e3', '2026-05-11'),
      baseEntry('e4', '2026-05-18'),
      baseEntry('e5', '2026-05-25'),
    ],
    nowIso: '2026-05-25T12:00:00Z',
  });

  assert.equal(eval1.sameWeekDeliveredCount, 1);
  assert.equal(eval1.creditedCount, 2);
  assert.equal(eval1.remainingAllowance, 0);
  assert.equal(eval1.forfeitedCount, 2); // e2 (no-show) + e5 (annual cap exhausted)
  assert.equal(eval1.entries.find((e) => e.id === 'e5')?.forfeitReason, 'ANNUAL_CAP_EXHAUSTED');
  assert.equal(eval1.awardAction, 'AWARD_NEW');
  assert.equal(eval1.updatedAward?.status, 'EARNED');

  // Reversal of e4 drops creditedCount to 1 (<2) -> revokes EARNED award!
  const evalAfterReversal = evaluateMissedClassBankState({
    allowanceId: 'mcb_1',
    studentId: 'stu-1',
    studentName: 'Zoe',
    enrollmentId: 'enr-1',
    enrollmentKey: 'enr-1',
    entitlementYearKey: '2026-01-01__2026-12-31',
    programId: 'prog-1',
    programTitle: 'Python',
    annualCap: 2,
    entries: [
      baseEntry('e1', '2026-05-04', { status: 'SAME_WEEK_MAKEUP_DELIVERED' }),
      baseEntry('e3', '2026-05-11'),
      baseEntry('e4', '2026-05-18', { status: 'REVERSED' }),
    ],
    existingAward: eval1.updatedAward,
    nowIso: '2026-05-26T12:00:00Z',
  });
  assert.equal(evalAfterReversal.creditedCount, 1);
  assert.equal(evalAfterReversal.awardAction, 'REVOKE_EARNED');
  assert.equal(evalAfterReversal.updatedAward?.status, 'REVOKED');

  // Non-cash billing deferral extends due date cleanly without fake cash
  const deferral = calculateComplimentaryBillingDeferral({
    currentDueAtIso: '2026-07-01T12:00:00.000Z',
    billingCycle: 'monthly',
    timeZone: 'Africa/Lagos',
    now: new Date('2026-06-20T12:00:00.000Z'),
  });
  assert.equal(deferral.nextDueDateKey, '2026-07-31');
  assert.equal(deferral.extensionDays, 30);
});

test('Workstream F Firestore integration: attendance sync, same-week waiver, complimentary deferral & zero duplicate tutor payout', async () => {
  const db = createMockAdminDb({
    individualStudents: {
      'stu-1': {
        fullName: 'Joanna Udofia',
        parentId: 'parent-1',
        tutorId: 'tutor-1',
        programId: 'prog-web',
        programName: 'Web Development',
        sessionsPerWeek: 2,
      },
    },
    programme_enrollments: {
      'enr-1': {
        studentId: 'stu-1',
        parentId: 'parent-1',
        tutorId: 'tutor-1',
        programId: 'prog-web',
        programTitle: 'Web Development',
        billingCycle: 'monthly',
        sessionsPerBillingCycle: 2, // Low cap of 2 to exercise threshold end-to-end
        startDate: '2026-01-01',
        nextDueDate: '2026-08-01T23:59:59.000Z',
        status: 'ACTIVE',
      },
    },
    billingSubscriptions: {
      'sub-1': {
        studentId: 'stu-1',
        programmeEnrollmentId: 'enr-1',
        programId: 'prog-web',
        billingCycle: 'monthly',
        status: 'ACTIVE',
        nextDueAt: '2026-08-01T23:59:59.000Z',
      },
    },
    classSchedules: {
      'sched-1': {
        studentId: 'stu-1',
        programId: 'prog-web',
        programName: 'Web Development',
        tutorId: 'tutor-1',
        date: '2026-07-06',
        startTime: '16:00',
        endTime: '17:00',
        scheduleTimeZone: 'Africa/Lagos',
        status: 'SCHEDULED',
      },
      'sched-2': {
        studentId: 'stu-1',
        programId: 'prog-web',
        programName: 'Web Development',
        tutorId: 'tutor-1',
        date: '2026-07-13',
        startTime: '16:00',
        endTime: '17:00',
        scheduleTimeZone: 'Africa/Lagos',
        status: 'SCHEDULED',
      },
      'sched-3': {
        studentId: 'stu-1',
        programId: 'prog-web',
        programName: 'Web Development',
        tutorId: 'tutor-1',
        date: '2026-07-20',
        startTime: '16:00',
        endTime: '17:00',
        scheduleTimeZone: 'Africa/Lagos',
        status: 'SCHEDULED',
      },
    },
  });

  // 1. Excused miss with sameWeekReplacementRequested on sched-1 -> pending
  const r1 = await syncAttendanceToMissedClassBank(db, {
    studentId: 'stu-1',
    scheduleId: 'sched-1',
    occurrenceDateKey: '2026-07-06',
    attendanceStatus: 'EXCUSED',
    absenceReasonCode: 'STUDENT_EXCUSED',
    sameWeekReplacementRequested: true,
    actorUid: 'tutor-1',
  });
  assert.equal(r1.synced, true);
  assert.equal(r1.entryStatus, 'SAME_WEEK_MAKEUP_PENDING');
  assert.equal(r1.creditedCount, 0);

  // Mark same-week recovery delivered within same week (2026-07-09 Thu) -> waived!
  const ledgerDocs = await db.collection(LEDGER_COLLECTION).get();
  const entry1Id = ledgerDocs.docs[0].id;
  const swRes = await markSameWeekMakeUpDelivered(db, {
    entryId: entry1Id,
    replacementDateKey: '2026-07-09',
    startTime: '15:00',
    endTime: '16:00',
    tutorId: 'tutor-1',
    actor: { uid: 'tutor-1', name: 'Tutor', role: 'TUTOR' },
  });
  assert.equal(swRes.evaluation.creditedCount, 0);

  // 2. Two eligible unrecovered misses (sched-2, sched-3) hit cap=2 -> earn Complimentary Make-Up Month
  await syncAttendanceToMissedClassBank(db, {
    studentId: 'stu-1',
    scheduleId: 'sched-2',
    occurrenceDateKey: '2026-07-13',
    attendanceStatus: 'EXCUSED',
    absenceReasonCode: 'TUTOR_CANCELLED',
    actorUid: 'tutor-1',
  });
  const r3 = await syncAttendanceToMissedClassBank(db, {
    studentId: 'stu-1',
    scheduleId: 'sched-3',
    occurrenceDateKey: '2026-07-20',
    attendanceStatus: 'EXCUSED',
    absenceReasonCode: 'STUDIO_CANCELLED',
    actorUid: 'tutor-1',
  });
  assert.equal(r3.creditedCount, 2);
  assert.equal(r3.awardAction, 'AWARD_NEW');

  // Verify accrual rollback if sched-3 corrected back to PRESENT, then re-applied
  await syncAttendanceToMissedClassBank(db, {
    studentId: 'stu-1',
    scheduleId: 'sched-3',
    occurrenceDateKey: '2026-07-20',
    attendanceStatus: 'PRESENT',
    actorUid: 'tutor-1',
  });
  const awardsAfterRollback = await db.collection(COMPLIMENTARY_AWARDS_COLLECTION).get();
  assert.equal(awardsAfterRollback.docs[0].data().status, 'REVOKED');

  // Restore sched-3 miss via admin conversion back to eligible -> re-earns EARNED award
  await reverseOrConvertLedgerEntry(db, {
    entryId: (await db.collection(LEDGER_COLLECTION).get()).docs.find((d) => d.data().scheduleId === 'sched-3').id,
    operation: 'CONVERT',
    absenceReasonCode: 'STUDIO_CANCELLED',
    forceEligible: true,
    reason: 'Confirmed studio cancellation',
    actor: { uid: 'admin-1', name: 'Admin', role: 'ADMIN' },
  });

  const awardsSnap = await db.collection(COMPLIMENTARY_AWARDS_COLLECTION).get();
  const awardDoc = awardsSnap.docs[0];
  assert.equal(awardDoc.data().status, 'EARNED');

  // 3. Apply non-cash billing cycle deferral
  const defRes = await applyComplimentaryBillingExtension(db, {
    awardId: awardDoc.id,
    actor: { uid: 'admin-1', name: 'Admin', role: 'ADMIN' },
  });
  assert.equal(defRes.awardId, awardDoc.id);
  assert.equal(defRes.extensionDays, 30);
  const updatedAwardDoc = (await db.collection(COMPLIMENTARY_AWARDS_COLLECTION).doc(awardDoc.id).get()).data();
  assert.equal(updatedAwardDoc.status, 'APPLIED');
  assert.equal(updatedAwardDoc.redemptionMode, 'BILLING_CYCLE_EXTENSION');

  // Subscription due date extended without CANCELLED status and ZERO fake payments written
  const subAfter = (await db.collection('billingSubscriptions').doc('sub-1').get()).data();
  assert.equal(subAfter.status, 'ACTIVE');
  assert.equal(subAfter.nextDueAt > '2026-08-01T23:59:59.000Z', true);
  assert.equal((await db.collection('payments').get()).size, 0);

  // Allowance summary reflects applied award
  const allowanceSnap = await db.collection(ALLOWANCES_COLLECTION).get();
  assert.equal(allowanceSnap.docs[0].data().complimentaryAwardStatus, 'APPLIED');

  // 4. Tutor wallet payout service rejects complimentary / same-week make-up sessions cleanly
  const zeroPayout = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: 'makeup-ref-1',
    programId: 'prog-web',
    programTitle: 'Web Development',
    studentId: 'stu-1',
    paidAmount: 25000,
    paymentSource: 'COMPLIMENTARY_MAKEUP',
    isComplimentaryMakeUp: true,
    sessionBillingKind: 'COMPLIMENTARY_MAKEUP',
  });
  assert.equal(zeroPayout.allocated, false);
  assert.equal(zeroPayout.totalAllocatedAmount, 0);
  assert.equal(zeroPayout.records.length, 0);
});
