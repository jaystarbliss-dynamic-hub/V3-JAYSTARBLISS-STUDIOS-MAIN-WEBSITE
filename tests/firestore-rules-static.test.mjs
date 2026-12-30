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

test('server-only JDI exam and throttle collections deny all direct client access', () => {
  for (const col of [
    'match /jdiExams/{examId} {',
    'match /jdiExamAttempts/{attemptId} {',
    'match /jdiQuestionBank/{questionId} {',
    'match /jdiAttemptLimits/{limitId} {',
    'match /jdiPasscodeAttempts/{attemptId} {',
  ]) {
    const block = extractMatchBlock(rules, col);
    assert.ok(block.includes('allow read, write: if false;'), `${col} must be server-only`);
  }
});

test('jdiNotifications are private to the recipient and notifications enforce targetRole & admin-only updates', () => {
  const jdiBlock = extractMatchBlock(rules, 'match /jdiNotifications/{notificationId} {');
  assert.equal(jdiBlock.includes('isAnyAdmin()'), false, 'jdiNotifications must remain private even from admins');
  assert.ok(jdiBlock.includes("resource.data.get('recipientUid', '') == request.auth.uid"));

  const notifBlock = extractMatchBlock(rules, 'match /notifications/{notificationId} {');
  assert.equal(/allow read:\s*if\s+isAuth\(\);/.test(notifBlock), false, 'notifications must not allow blanket isAuth() reads');
  assert.ok(notifBlock.includes("notificationTargetRoleMatches(resource.data.get('targetRole', ''))"));
  assert.ok(notifBlock.includes('allow update, delete: if isNotificationAdmin() || isAnyAdmin();'));
});

test('schoolPasscodes blocks school users and students from direct client access', () => {
  const block = extractMatchBlock(rules, 'match /schoolPasscodes/{docId} {');
  assert.equal(block.includes('isSchoolUser()'), false, 'schoolPasscodes must not grant school users direct access');
  assert.equal(block.includes('isStaffOrTutor()'), false, 'schoolPasscodes must not grant staff direct access');
  assert.ok(block.includes('allow read, write: if isAnyAdmin();'));
});

test('codingLabAccessOverride is protected against non-Super-Admin writes across schools, students, individualStudents, and users', () => {
  for (const header of [
    'match /schools/{schoolId} {',
    'match /students/{studentId} {',
    'match /individualStudents/{studentId} {',
    'match /users/{userId} {',
  ]) {
    const block = extractMatchBlock(rules, header);
    assert.ok(
      block.includes("'codingLabAccessOverride'"),
      `${header} must protect codingLabAccessOverride from non-Super-Admin writes`
    );
  }
});

test('isParentOfStudent supports linked private and school children and Coding Lab progress access', () => {
  const fnBlock = extractMatchBlock(rules, 'function isParentOfStudent(studentId)');
  assert.ok(fnBlock.includes('individualStudents/$(studentId)'));
  assert.ok(fnBlock.includes('students/$(studentId)'));
  assert.ok(fnBlock.includes('parents/$(request.auth.uid)'));
  assert.ok(fnBlock.includes("get(stdPath).data.get('parentUid', '') == request.auth.uid"));

  const codingLabBlock = extractMatchBlock(rules, 'match /codingLabProgress/{studentUid} {');
  assert.ok(codingLabBlock.includes('isParentOfStudent(studentUid)'));
  assert.equal(
    /allow list:.*isParentOfStudent/.test(codingLabBlock),
    false,
    'Parents must use direct get on codingLabProgress/{studentUid}, not collection list'
  );
  const completedLevelsBlock = extractMatchBlock(codingLabBlock, 'match /completedLevels/{levelId} {');
  assert.ok(completedLevelsBlock.includes('isParentOfStudent(studentUid)'));
});

test('tutorProgressReports permits STUDENT_SELF only when unlinked from parents and never leaks via userParentId', () => {
  const block = extractMatchBlock(rules, 'match /tutorProgressReports/{reportId} {');
  assert.equal(
    block.includes('userParentId()'),
    false,
    'tutorProgressReports MUST NOT grant student reads via userParentId()'
  );
  assert.ok(block.includes("resource.data.get('recipientScope', '') == 'STUDENT_SELF'"));
  assert.ok(block.includes("resource.data.get('parentUid', '') == ''"));
  assert.ok(block.includes("resource.data.get('parentId', '') == ''"));
});

test('incremental replication collections deny all client writes and lock processor lease server-only', () => {
  for (const header of [
    'match /replicationOutbox/{eventId} {',
    'match /replicationDeadLetter/{eventId} {',
    'match /replicationState/{stateId} {',
    'match /replicationCheckpoints/{checkpointId} {',
    'match /replicationConflicts/{conflictId} {',
  ]) {
    const block = extractMatchBlock(rules, header);
    assert.ok(block.includes('allow read: if isSuperAdmin();'), `${header} must restrict reads to Super Admin`);
    assert.ok(block.includes('allow write: if false;'), `${header} must deny all client writes`);
  }

  const locksBlock = extractMatchBlock(rules, 'match /replicationLocks/{lockId} {');
  assert.ok(locksBlock.includes('allow read, write: if false;'), 'replicationLocks must be strictly server-only');

  const accessIndexBlock = extractMatchBlock(rules, 'match /studentAccessIndex/{codeHash} {');
  assert.ok(accessIndexBlock.includes('allow list: if false;'), 'studentAccessIndex must deny collection listing');
  assert.ok(accessIndexBlock.includes('isValidSha256Hash(codeHash)'), 'studentAccessIndex must enforce SHA-256 doc IDs');
});

test('firestore.indexes.json includes composite indexes for replicationOutbox queue processing', () => {
  const outboxIndexes = (indexesJson.indexes || []).filter(
    (idx) => idx.collectionGroup === 'replicationOutbox'
  );
  const shapes = outboxIndexes.map((idx) =>
    idx.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',')
  );
  assert.ok(shapes.includes('status:ASCENDING,nextAttemptAt:ASCENDING'), 'Missing status+nextAttemptAt index');
  assert.ok(shapes.includes('status:ASCENDING,createdAt:ASCENDING'), 'Missing status+createdAt index');
});

test('transactional email outbox, webhook events, and suppression collections deny all direct client access', () => {
  for (const header of [
    'match /emailDeliveries/{deliveryId} {',
    'match /resendWebhookEvents/{eventId} {',
    'match /emailSuppressions/{suppressionKey} {',
    'match /emailTemplates/{templateId} {',
    'match /emailTemplateSettings/{settingId} {',
  ]) {
    const block = extractMatchBlock(rules, header);
    assert.ok(block.includes('allow read, write: if false;'), `${header} must be strictly server-only`);
  }

  const emailIndexes = (indexesJson.indexes || []).filter(
    (idx) => idx.collectionGroup === 'emailDeliveries'
  );
  const shapes = emailIndexes.map((idx) =>
    idx.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',')
  );
  assert.ok(shapes.includes('status:ASCENDING,createdAt:DESCENDING'), 'Missing emailDeliveries status+createdAt index');
  assert.ok(shapes.includes('category:ASCENDING,createdAt:DESCENDING'), 'Missing emailDeliveries category+createdAt index');
});

test('settings collection is strictly admin-only while publicSettings holds intentionally public configuration', () => {
  const settingsBlock = extractMatchBlock(rules, 'match /settings/{document=**} {');
  assert.equal(
    /allow read:\s*if\s+true;/.test(settingsBlock),
    false,
    'settings/{document=**} MUST NOT allow unauthenticated public reads'
  );
  assert.ok(
    settingsBlock.includes('allow read, write: if isAnyAdmin();'),
    'settings/{document=**} must enforce admin-only reads and writes'
  );

  const publicSettingsBlock = extractMatchBlock(rules, 'match /publicSettings/{document=**} {');
  assert.ok(publicSettingsBlock.includes('allow read: if true;'));
  assert.ok(publicSettingsBlock.includes('allow write: if isAnyAdmin();'));
});

test('programInternalStaff and programs/{programId}/internal restrict tutor assignments to admins and assigned tutors only', () => {
  const staffBlock = extractMatchBlock(rules, 'match /programInternalStaff/{programId} {');
  assert.equal(
    /allow read:\s*if\s+true;/.test(staffBlock),
    false,
    'programInternalStaff MUST NOT be publicly readable'
  );
  assert.ok(staffBlock.includes('isAnyAdmin()'));
  assert.ok(staffBlock.includes("request.auth.uid in resource.data.get('assignedTutorIds', [])"));
  assert.ok(staffBlock.includes('allow write: if isAnyAdmin();'));

  assert.equal(
    rules.includes('match /programs/{document=**}'),
    false,
    'programs must not use wildcard {document=**} that exposes internal subcollections publicly'
  );
  const programsBlock = extractMatchBlock(rules, 'match /programs/{programId} {');
  const internalBlock = extractMatchBlock(programsBlock, 'match /internal/{docId} {');
  assert.ok(internalBlock.includes('isAnyAdmin()'));
  assert.ok(internalBlock.includes('allow write: if isAnyAdmin();'));
});

test('coding-lab-media server function never falls back to Firestore settings/cloudinary for API secrets', () => {
  const mediaFnPath = path.resolve(process.cwd(), 'netlify/functions/coding-lab-media.ts');
  const mediaSrc = fs.readFileSync(mediaFnPath, 'utf8');
  assert.equal(
    mediaSrc.includes("doc('settings/cloudinary')"),
    false,
    'coding-lab-media must not read settings/cloudinary from Firestore'
  );
  assert.equal(
    mediaSrc.includes('data.apiSecret'),
    false,
    'coding-lab-media must not read apiSecret from Firestore'
  );
  assert.ok(mediaSrc.includes('process.env.CLOUDINARY_API_KEY'));
  assert.ok(mediaSrc.includes('process.env.CLOUDINARY_API_SECRET'));
});

test('missed-class bank and DST notification collections enforce scoped reads and deny all client writes', () => {
  for (const header of [
    'match /missedClassAllowances/{allowanceId} {',
    'match /missedClassLedger/{entryId} {',
    'match /complimentaryMakeUpMonths/{awardId} {',
  ]) {
    const block = extractMatchBlock(rules, header);
    assert.ok(block.includes('canReadMissedClassRecord(resource.data)'), `${header} must use canReadMissedClassRecord`);
    assert.ok(block.includes('allow write: if false;'), `${header} must deny all client writes`);
  }

  for (const header of [
    'match /missedClassAuditLogs/{logId} {',
    'match /dstNotificationLogs/{logId} {',
  ]) {
    const block = extractMatchBlock(rules, header);
    assert.ok(block.includes('allow read: if isAnyAdmin();'), `${header} must restrict reads to admins`);
    assert.ok(block.includes('allow write: if false;'), `${header} must deny all client writes`);
  }
});
