import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildStudentCodingLabReport,
  chunkIdsForFirestoreInQuery,
  classifyTutorLearnerCategory,
  filterTutorStudentReports,
  formatDurationSeconds,
  formatExactCompletionTimestamp,
  normalizeTimestampToIso,
  summarizeTutorCohort,
} from '../src/lib/tutorCodingLabAnalytics.ts';

test('classifyTutorLearnerCategory accurately distinguishes school vs private/individual learners', () => {
  assert.equal(
    classifyTutorLearnerCategory({
      collection: 'individualStudents',
      schoolId: '',
    }),
    'private'
  );

  assert.equal(
    classifyTutorLearnerCategory({
      collection: 'students',
      isPrivate: true,
      schoolId: 'school-ignored-when-private',
    }),
    'private'
  );

  assert.equal(
    classifyTutorLearnerCategory({
      collection: 'students',
      schoolId: 'individual',
    }),
    'private'
  );

  assert.equal(
    classifyTutorLearnerCategory({
      collection: 'students',
      schoolId: 'royal-oak-academy',
      schoolName: 'Royal Oak Academy',
    }),
    'school'
  );

  assert.equal(
    classifyTutorLearnerCategory({
      collection: 'students',
      schoolId: '',
      schoolName: 'St. Marys College',
    }),
    'school'
  );

  assert.equal(
    classifyTutorLearnerCategory({
      collection: 'students',
      schoolId: '',
      schoolName: '',
    }),
    'private'
  );
});

test('formatDurationSeconds and formatExactCompletionTimestamp include exact clock time (hours:minutes:seconds)', () => {
  assert.equal(formatDurationSeconds(null), '—');
  assert.equal(formatDurationSeconds(0), '—');
  assert.equal(formatDurationSeconds(42), '42s');
  assert.equal(formatDurationSeconds(60), '1m');
  assert.equal(formatDurationSeconds(125), '2m 5s');
  assert.equal(formatDurationSeconds(3660), '1h 1m');

  const nowMs = Date.parse('2026-12-14T15:30:00.000Z');
  const twoMinsAgoIso = '2026-12-14T15:27:45.000Z';
  const formattedToday = formatExactCompletionTimestamp(twoMinsAgoIso, {
    nowMs,
    includeSeconds: true,
    timeZone: 'UTC',
  });

  assert.equal(formattedToday.dateLabel, 'Today');
  assert.match(formattedToday.timeLabel, /3:27:45\s*PM/i);
  assert.match(formattedToday.fullLabel, /Today · 3:27:45\s*PM/i);
  assert.equal(formattedToday.relativeLabel, '2m ago');

  const earlierDate = formatExactCompletionTimestamp('2026-12-10T09:05:12.000Z', {
    nowMs,
    includeSeconds: true,
    timeZone: 'UTC',
  });
  assert.equal(earlierDate.dateLabel, 'Dec 10');
  assert.match(earlierDate.timeLabel, /9:05:12\s*AM/i);

  // Firestore Timestamp-like objects normalize cleanly
  assert.equal(
    normalizeTimestampToIso({ seconds: Math.floor(Date.parse(twoMinsAgoIso) / 1000) }),
    twoMinsAgoIso
  );
});

test('chunkIdsForFirestoreInQuery enforces Firestore 30-item IN limit, dedupes IDs, and honors maxIds live cap', () => {
  const ids = Array.from({ length: 105 }, (_, i) => `stu_${i + 1}`);
  ids.push('stu_1', 'stu_2', '', null, undefined);

  const liveChunks = chunkIdsForFirestoreInQuery(ids, { chunkSize: 30, maxIds: 90 });
  assert.equal(liveChunks.length, 3);
  assert.equal(liveChunks[0].length, 30);
  assert.equal(liveChunks[1].length, 30);
  assert.equal(liveChunks[2].length, 30);

  const allChunks = chunkIdsForFirestoreInQuery(ids, { chunkSize: 30 });
  assert.equal(allChunks.length, 4);
  assert.equal(allChunks[3].length, 15);
  assert.equal(
    allChunks.every((c) => c.length <= 30),
    true
  );
});

test('buildStudentCodingLabReport supports summary-only mode, live count updates (20 -> 21), and exact per-level timestamps', () => {
  const learner = {
    id: 'stu-1',
    uid: 'uid-stu-1',
    fullName: 'Ada Lovelace',
    className: 'Year 6',
    schoolId: 'oak-primary',
    schoolName: 'Oak Primary',
    programName: 'Young Coders',
    isSchoolStudent: true,
    learnerCategory: 'school',
  };

  // Before selecting student: summary-only hydration (zero completedLevels reads)
  const summaryOnly = buildStudentCodingLabReport({
    learner,
    progressDocId: 'uid-stu-1',
    detailsLoaded: false,
    progress: {
      studentUid: 'uid-stu-1',
      totalXp: 2000,
      completedCount: 20,
      masteredCount: 18,
      currentWorldNumber: 2,
      unlockedWorlds: [1, 2],
      completedLevelIds: Array.from({ length: 20 }, (_, i) => `w1-l${i + 1}`),
      lastCompletedAt: '2026-12-14T10:50:12.000Z',
      lastCompletedLevelTitle: 'Loop Bridge',
      updatedAt: '2026-12-14T10:50:12.000Z',
    },
  });

  assert.equal(summaryOnly.detailsLoaded, false);
  assert.equal(summaryOnly.completedCount, 20);
  assert.equal(summaryOnly.lastCompletedAt, '2026-12-14T10:50:12.000Z');
  assert.equal(summaryOnly.lastCompletedLevelTitle, 'Loop Bridge');

  // After student finishes Level 21 and tutor inspects details
  const hydratedLive = buildStudentCodingLabReport({
    learner,
    progressDocId: 'uid-stu-1',
    detailsLoaded: true,
    progress: {
      studentUid: 'uid-stu-1',
      totalXp: 2120,
      completedCount: 21,
      masteredCount: 19,
      currentWorldNumber: 2,
      unlockedWorlds: [1, 2],
      completedLevelIds: Array.from({ length: 21 }, (_, i) => `w1-l${i + 1}`),
      lastCompletedAt: '2026-12-14T10:54:18.000Z',
      lastCompletedLevelTitle: 'Pattern Loop',
      updatedAt: '2026-12-14T10:54:18.000Z',
    },
    completedRecords: [
      {
        levelId: 'w1-l1',
        levelTitle: 'First Steps',
        worldNumber: 1,
        chapterNumber: 1,
        levelNumber: 1,
        completed: true,
        mastered: true,
        bestStars: 3,
        bestBlocks: 4,
        bestSteps: 6,
        attempts: 1,
        retries: 0,
        lastDurationSeconds: 35,
        bestDurationSeconds: 35,
        firstCompletedAt: '2026-12-12T09:00:05.000Z',
        lastCompletedAt: '2026-12-12T09:00:05.000Z',
      },
      {
        levelId: 'w1-l21',
        levelTitle: 'Pattern Loop',
        worldNumber: 1,
        chapterNumber: 3,
        levelNumber: 21,
        completed: true,
        mastered: true,
        bestStars: 2,
        bestBlocks: 7,
        bestSteps: 10,
        attempts: 4,
        retries: 3,
        lastDurationSeconds: 110,
        bestDurationSeconds: 95,
        firstCompletedAt: '2026-12-14T10:54:18.000Z',
        lastCompletedAt: '2026-12-14T10:54:18.000Z',
      },
    ],
  });

  assert.equal(hydratedLive.detailsLoaded, true);
  assert.equal(hydratedLive.completedCount, 21);
  assert.equal(hydratedLive.lessons[0].levelId, 'w1-l21');
  assert.equal(hydratedLive.lessons[0].lastCompletedAt, '2026-12-14T10:54:18.000Z');
  assert.equal(hydratedLive.lessons[0].firstCompletedAt, '2026-12-14T10:54:18.000Z');
  assert.equal(hydratedLive.avgDurationSeconds, 73);
  assert.equal(hydratedLive.fastestDurationSeconds, 35);
  assert.equal(hydratedLive.slowestDurationSeconds, 110);
});

test('filterTutorStudentReports and summarizeTutorCohort filter school vs private cohorts accurately', () => {
  const schoolReport = buildStudentCodingLabReport({
    learner: {
      id: 's1',
      uid: 'u1',
      fullName: 'Chidi Obi',
      className: 'JSS 1',
      schoolId: 'greensprings',
      schoolName: 'Greensprings',
      programName: 'School Robotics',
      isSchoolStudent: true,
      learnerCategory: 'school',
    },
    progress: null,
    detailsLoaded: true,
    completedRecords: [
      {
        levelId: 'w1-l1',
        worldNumber: 1,
        chapterNumber: 1,
        levelNumber: 1,
        completed: true,
        mastered: true,
        bestStars: 3,
        bestBlocks: 4,
        bestSteps: 6,
        attempts: 1,
        retries: 0,
        lastDurationSeconds: 40,
        lastCompletedAt: '2026-12-13T09:00:00Z',
      },
    ],
  });

  const privateReport = buildStudentCodingLabReport({
    learner: {
      id: 'p1',
      uid: 'u2',
      fullName: 'Maya Chen',
      className: 'Private Coding',
      schoolId: '',
      schoolName: '',
      programName: '1-on-1 Coding',
      isSchoolStudent: false,
      learnerCategory: 'private',
    },
    progress: null,
    detailsLoaded: true,
    completedRecords: [
      {
        levelId: 'w1-l1',
        worldNumber: 1,
        chapterNumber: 1,
        levelNumber: 1,
        completed: true,
        mastered: true,
        bestStars: 3,
        bestBlocks: 4,
        bestSteps: 6,
        attempts: 3,
        retries: 2,
        lastDurationSeconds: 80,
        lastCompletedAt: '2026-12-14T09:00:00Z',
      },
      {
        levelId: 'w1-l2',
        worldNumber: 1,
        chapterNumber: 1,
        levelNumber: 2,
        completed: true,
        mastered: true,
        bestStars: 2,
        bestBlocks: 6,
        bestSteps: 8,
        attempts: 2,
        retries: 1,
        lastDurationSeconds: 100,
        lastCompletedAt: '2026-12-14T09:30:00Z',
      },
    ],
  });

  const allReports = [schoolReport, privateReport];
  assert.equal(filterTutorStudentReports(allReports, { category: 'all' }).length, 2);
  assert.equal(filterTutorStudentReports(allReports, { category: 'school' }).length, 1);
  assert.equal(filterTutorStudentReports(allReports, { category: 'private' }).length, 1);
  assert.equal(
    filterTutorStudentReports(allReports, { category: 'all', searchQuery: 'maya' })[0].learner
      .fullName,
    'Maya Chen'
  );
  assert.equal(
    filterTutorStudentReports(allReports, { category: 'school', schoolFilter: 'greensprings' })
      .length,
    1
  );

  const summary = summarizeTutorCohort(allReports);
  assert.equal(summary.totalStudents, 2);
  assert.equal(summary.schoolStudentsCount, 1);
  assert.equal(summary.privateStudentsCount, 1);
  assert.equal(summary.activeStudentsCount, 2);
  assert.equal(summary.totalLevelsCleared, 3);
  assert.equal(summary.avgRetriesPerLesson, 1);
  assert.equal(summary.avgDurationSeconds, 65);
});

test('Firestore quota safeguards: bounded queries, no cohort N+1 subcollection scans, no setInterval polling, and visibility pause', () => {
  const serviceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/codingLab/CodingLabGameService.ts'),
    'utf8'
  );
  const panelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/coding-lab/TutorCodingLabProgressPanel.tsx'),
    'utf8'
  );
  const studioSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/portal/CodingLabStudioPage.tsx'),
    'utf8'
  );

  // Hub completedLevels read must be bounded with limit(...)
  assert.equal(
    /getDocs\(collection\(db,\s*'codingLabProgress',\s*uid,\s*'completedLevels'\)\)/.test(
      serviceSrc
    ),
    false,
    'completedLevels query in fetchStudentCodingLabHubData must be bounded with limit(...)'
  );

  // Cohort live sync uses batched documentId() IN queries and caps live IDs
  assert.match(serviceSrc, /where\(documentId\(\),\s*'in',\s*chunk\)/);
  assert.match(serviceSrc, /MAX_LIVE_COHORT_PROGRESS_IDS\s*=\s*90/);

  // Live monitor panel must not use setInterval polling and must pause on hidden tab
  assert.equal(
    /setInterval\s*\(/.test(panelSrc),
    false,
    'TutorCodingLabProgressPanel must not use setInterval polling'
  );
  assert.match(panelSrc, /visibilitychange/);
  assert.match(panelSrc, /subscribeTutorCodingLabProgressSummaries/);
  assert.match(panelSrc, /subscribeStudentCompletedLevels/);

  // Studio page must lazy-load heavy tabs rather than fetching everything on default progress mount
  assert.match(studioSrc, /resourcesLoadedRef/);
  assert.match(studioSrc, /submissionsLoadedRef/);
});

test('codingLabMedia uses only local static image imports that exist in src/assets/images (no external stock URLs)', () => {
  const mediaFilePath = path.resolve(process.cwd(), 'src/lib/codingLabMedia.ts');
  const content = fs.readFileSync(mediaFilePath, 'utf8');

  assert.equal(
    /https?:\/\/images\.(pexels|unsplash)\.com/i.test(content),
    false,
    'codingLabMedia.ts must not contain external Pexels/Unsplash URLs'
  );

  const importRegex = /from\s+['"](\.\.\/assets\/images\/[^'"]+)['"]/g;
  const matches = [...content.matchAll(importRegex)];
  assert.ok(matches.length >= 6, 'Expected at least 6 local image imports in codingLabMedia.ts');

  for (const match of matches) {
    const relPath = match[1];
    const resolved = path.resolve(path.dirname(mediaFilePath), relPath);
    assert.ok(fs.existsSync(resolved), `Imported Coding Lab image does not exist: ${resolved}`);
    const stat = fs.statSync(resolved);
    assert.ok(stat.size > 10_000, `Imported Coding Lab image looks unexpectedly tiny: ${resolved}`);
  }
});
