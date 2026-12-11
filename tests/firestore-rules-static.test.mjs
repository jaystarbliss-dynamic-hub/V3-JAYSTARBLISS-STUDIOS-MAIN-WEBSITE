import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
const rules = fs.readFileSync(rulesPath, 'utf8');
const indexesJson = JSON.parse(fs.readFileSync(indexesPath, 'utf8'));

function extractMatchBlock(source, matchHeader) {
  const idx = source.indexOf(matchHeader);
  assert.ok(idx >= 0, `Could not find ${matchHeader} in firestore.rules`);
  const braceStart = source.indexOf('{', idx + matchHeader.length - 1);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(idx, i + 1);
    }
  }
  throw new Error(`Unclosed block for ${matchHeader}`);
}

test('hasStaffSchoolAccess strictly verifies the requested schoolId (never ignores parameter)', () => {
  const fnBlock = extractMatchBlock(rules, 'function hasStaffSchoolAccess(schoolId)');
  assert.ok(fnBlock.includes("schoolId != null && schoolId != ''"));
  assert.ok(fnBlock.includes(".get('schoolId', '') == schoolId"));
  assert.ok(fnBlock.includes('get(/databases/$(database)/documents/schools/$(schoolId))'));
});

test('match /classSchedules/{scheduleId} enforces RBAC, active account, ownership, HTTPS links & historical delete protection', () => {
  const schedBlock = extractMatchBlock(rules, 'match /classSchedules/{scheduleId} {');
  assert.equal(
    /\|\|\s*isAuth\(\s*\)/.test(schedBlock),
    false,
    'classSchedules rule MUST NOT contain any open || isAuth() bypass'
  );
  assert.ok(schedBlock.includes('isActiveUserRecord()'));
  assert.ok(schedBlock.includes('canTutorAccessSchedule(resource.data)'));
  assert.ok(schedBlock.includes('canParentReadSchedule(resource.data)'));
  assert.ok(schedBlock.includes('canStudentReadSchedule(resource.data)'));
  assert.ok(schedBlock.includes('isValidClassSchedulePayload(request.resource.data)'));

  // Immutable ownership/target keys protected on tutor updates
  for (const key of ['tutorId', 'schoolId', 'studentId', 'parentId', 'createdByUid']) {
    assert.ok(schedBlock.includes(`'${key}'`), `Tutor update guard must protect ${key}`);
  }

  // School updates cannot tamper with meeting links or authoritative status
  for (const restricted of ['meetingLink', 'defaultMeetingLink', 'status', 'completionSource']) {
    assert.ok(schedBlock.includes(`'${restricted}'`), `School update guard must protect ${restricted}`);
  }

  // Non-admin deletes block historical / attended records
  assert.ok(
    schedBlock.includes("!(resource.data.get('status', 'SCHEDULED') in ['COMPLETED', 'ATTENDED', 'ABSENT', 'NOT_COMPLETED'])")
  );
});

test('isValidClassSchedulePayload enforces HTTPS-only meeting links and canonical statuses', () => {
  const payloadFn = extractMatchBlock(rules, 'function isValidClassSchedulePayload(data)');
  assert.ok(payloadFn.includes("data.meetingLink.matches('^https://.*')"));
  assert.ok(payloadFn.includes("data.defaultMeetingLink.matches('^https://.*')"));
  for (const status of [
    'SCHEDULED',
    'ONGOING',
    'COMPLETED',
    'ATTENDED',
    'ABSENT',
    'CANCELLED',
    'RESCHEDULED',
    'NOT_COMPLETED',
  ]) {
    assert.ok(payloadFn.includes(`'${status}'`));
  }
});

test('firestore.indexes.json includes composite date indexes for classSchedules scoped queries', () => {
  const schedIndexes = (indexesJson.indexes || []).filter(
    (idx) => idx.collectionGroup === 'classSchedules'
  );
  const firstFields = schedIndexes.map((idx) =>
    idx.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',')
  );
  for (const expected of [
    'schoolId:ASCENDING,date:ASCENDING',
    'studentId:ASCENDING,date:ASCENDING',
    'parentId:ASCENDING,date:ASCENDING',
    'tutorId:ASCENDING,date:ASCENDING',
    'scheduleGroupId:ASCENDING,date:ASCENDING',
  ]) {
    assert.ok(firstFields.includes(expected), `Missing composite index ${expected}`);
  }
});
