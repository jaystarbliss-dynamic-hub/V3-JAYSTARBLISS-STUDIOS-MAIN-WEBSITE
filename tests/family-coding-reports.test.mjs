import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildFamilyLinkUpdatePlan,
  buildFamilyUnlinkUpdatePlan,
  isLearnerLinkedToParent,
  resolveFamilyLearnerScope,
} from '../src/lib/familyLinkingPlanner.ts';
import {
  buildAdminCodingLabReportRecord,
  classifyAdminCodingLabSegment,
  computeAdminMonthlyCodingLabAnalytics,
  filterAdminCodingLabReports,
  getRecentMonthOptions,
} from '../src/lib/adminCodingLabAnalytics.ts';
import { buildStudentCodingLabReport } from '../src/lib/tutorCodingLabAnalytics.ts';
import {
  createParentChildDeduplicator,
  doesStudentDocBelongToParent,
  namesAreCompatible,
} from '../src/lib/parentChildHelpers.ts';

test('Family linking transfers Private learner billing to parent while preserving School learner identity', () => {
  const privateLearner = {
    id: 'ind-101',
    docSource: 'individualStudents',
    individualStudentDocId: 'ind-101',
    firebaseUid: 'uid-ind-101',
    fullName: 'Adaeze Nwosu',
    studentType: 'personal',
    registrationType: 'individual',
  };

  assert.equal(resolveFamilyLearnerScope(privateLearner), 'PRIVATE');
  assert.equal(isLearnerLinkedToParent(privateLearner), false);

  const linkPlan = buildFamilyLinkUpdatePlan({
    learner: privateLearner,
    parent: {
      uid: 'parent-500',
      fullName: 'Mrs. Nwosu',
      email: 'mrs.nwosu@example.com',
      phone: '08000000001',
    },
    actorUid: 'admin-1',
    actorName: 'Admin One',
    nowIso: '2026-12-16T10:00:00.000Z',
  });

  assert.equal(linkPlan.learnerScope, 'PRIVATE');
  assert.equal(linkPlan.learnerPatch.parentId, 'parent-500');
  assert.equal(linkPlan.learnerPatch.managedByParent, true);
  assert.equal(linkPlan.learnerPatch.registrationType, 'parent');
  assert.equal(linkPlan.learnerPatch.billingResponsibility, 'PARENT_FUNDED');
  assert.equal(linkPlan.userDocPatch.isIndependent, false);
  assert.equal(linkPlan.shouldTransferOpenEnrollmentsToParent, true);
  assert.deepEqual(linkPlan.parentChildUidsToAdd.sort(), ['ind-101', 'uid-ind-101'].sort());

  const unlinkPlan = buildFamilyUnlinkUpdatePlan({
    learner: { ...privateLearner, parentId: 'parent-500' },
    actorUid: 'admin-1',
    nowIso: '2026-12-16T12:00:00.000Z',
  });
  assert.equal(unlinkPlan.learnerScope, 'PRIVATE');
  assert.equal(unlinkPlan.learnerPatch.parentId, null);
  assert.equal(unlinkPlan.learnerPatch.isIndependent, true);
  assert.equal(unlinkPlan.learnerPatch.billingResponsibility, 'STUDENT_SELF_FUNDED');
  assert.equal(unlinkPlan.shouldRestoreEnrollmentsToSelfFunded, true);

  // School learner linked to a mom/parent preserves schoolId, schoolName & studentType === 'school'
  const schoolLearner = {
    id: 'std-202',
    docSource: 'students',
    studentsDocId: 'std-202',
    firebaseUid: 'uid-std-202',
    fullName: 'Chidi Obi',
    schoolId: 'sch-sunrise',
    schoolName: 'Sunrise Academy',
    studentType: 'school',
    registrationType: 'school',
  };

  assert.equal(resolveFamilyLearnerScope(schoolLearner), 'SCHOOL');

  const schoolLinkPlan = buildFamilyLinkUpdatePlan({
    learner: schoolLearner,
    parent: {
      uid: 'parent-777',
      fullName: 'Mrs. Obi',
      email: 'mom.obi@example.com',
    },
  });
  assert.equal(schoolLinkPlan.learnerScope, 'SCHOOL');
  assert.equal(schoolLinkPlan.learnerPatch.studentType, 'school');
  assert.equal(schoolLinkPlan.learnerPatch.registrationType, 'school');
  assert.equal(schoolLinkPlan.learnerPatch.schoolId, 'sch-sunrise');
  assert.equal(schoolLinkPlan.learnerPatch.schoolName, 'Sunrise Academy');
  assert.equal(schoolLinkPlan.learnerPatch.parentId, 'parent-777');
  assert.equal(schoolLinkPlan.learnerPatch.parentCanMonitor, true);
  assert.equal(schoolLinkPlan.learnerPatch.parentCanPayOutsideServices, true);
  assert.equal(schoolLinkPlan.shouldTransferOpenEnrollmentsToParent, false);
});

test('Admin Coding Lab analytics classifies segments and computes monthly usage & highest level accurately', () => {
  const segSchool = classifyAdminCodingLabSegment({
    schoolId: 'sch-1',
    schoolName: 'Corona School',
    studentType: 'school',
    parentId: 'parent-1',
  });
  assert.deepEqual(segSchool, { segment: 'school', hasParent: true });

  const segIndiv = classifyAdminCodingLabSegment({
    sourceCollection: 'individualStudents',
    schoolId: '',
  });
  assert.deepEqual(segIndiv, { segment: 'private_individual', hasParent: false });

  const segParentPriv = classifyAdminCodingLabSegment({
    sourceCollection: 'individualStudents',
    parentId: 'parent-9',
    managedByParent: true,
  });
  assert.deepEqual(segParentPriv, { segment: 'private_parent', hasParent: true });

  const learnerSchool = {
    id: 's1',
    uid: 'u1',
    fullName: 'Amaka Eze',
    className: 'Grade 5',
    schoolId: 'sch-1',
    schoolName: 'Corona School',
    programName: 'Coding & Robotics',
    isSchoolStudent: true,
    learnerCategory: 'school',
    segment: 'school',
    hasParent: true,
    parentId: 'p1',
    parentName: 'Mrs. Eze',
  };

  const learnerIndiv = {
    id: 's2',
    uid: 'u2',
    fullName: 'Tobi Ade',
    className: 'Individual Track',
    schoolId: 'private',
    schoolName: 'Private · Individual',
    programName: 'Game Coding',
    isSchoolStudent: false,
    learnerCategory: 'private',
    segment: 'private_individual',
    hasParent: false,
    email: 'tobi@example.com',
  };

  const learnerParentPriv = {
    id: 's3',
    uid: 'u3',
    fullName: 'Zainab Bello',
    className: 'Grade 3',
    schoolId: 'private',
    schoolName: 'Private · Parent-Linked',
    programName: 'STEM Lab',
    isSchoolStudent: false,
    learnerCategory: 'private',
    segment: 'private_parent',
    hasParent: true,
    parentId: 'p3',
    parentName: 'Alhaji Bello',
  };

  const recSchool = buildAdminCodingLabReportRecord({
    learner: learnerSchool,
    progress: {
      studentUid: 'u1',
      curriculumVersion: 'v2',
      totalXp: 350,
      completedCount: 15,
      masteredCount: 10,
      completedLevelIds: [],
      masteredConcepts: [],
      unlockedWorlds: [1, 2],
      currentWorldNumber: 2,
      selectedHero: 'explorer_bot',
      activeLearningPathIds: [],
      lastCompletedLevelId: 'v2-w2-c1-l5',
      lastCompletedLevelTitle: 'World 2 Gate',
      lastCompletedAt: '2026-12-10T14:22:00.000Z',
    },
  });

  const recIndiv = buildAdminCodingLabReportRecord({
    learner: learnerIndiv,
    progress: {
      studentUid: 'u2',
      curriculumVersion: 'v2',
      totalXp: 90,
      completedCount: 4,
      masteredCount: 3,
      completedLevelIds: [],
      masteredConcepts: [],
      unlockedWorlds: [1],
      currentWorldNumber: 1,
      selectedHero: 'explorer_bot',
      activeLearningPathIds: [],
      lastCompletedLevelId: 'w1-l4',
      lastCompletedAt: '2026-12-08T09:10:00.000Z',
    },
  });

  const recParentPriv = buildAdminCodingLabReportRecord({
    learner: learnerParentPriv,
    progress: null,
  });

  const allRecords = [recSchool, recIndiv, recParentPriv];

  // Audience filters
  assert.equal(filterAdminCodingLabReports(allRecords, { audience: 'all' }).length, 3);
  assert.equal(filterAdminCodingLabReports(allRecords, { audience: 'school' }).length, 1);
  assert.equal(filterAdminCodingLabReports(allRecords, { audience: 'private_all' }).length, 2);
  assert.equal(
    filterAdminCodingLabReports(allRecords, { audience: 'private_individual' }).length,
    1
  );
  assert.equal(filterAdminCodingLabReports(allRecords, { audience: 'private_parent' }).length, 1);

  const runs = [
    {
      runId: 'r1',
      studentUid: 'u1',
      levelId: 'v2-w2-c1-l4',
      levelTitle: 'Lava Step',
      worldNumber: 2,
      chapterNumber: 1,
      levelNumber: 4,
      passed: true,
      stars: 3,
      durationSeconds: 24,
      retriesBeforePass: 0,
      createdAtIso: '2026-12-10T14:20:00.000Z',
      dateKey: '2026-12-10',
      monthKey: '2026-12',
    },
    {
      runId: 'r2',
      studentUid: 'u1',
      levelId: 'v2-w2-c1-l5',
      levelTitle: 'World 2 Gate',
      worldNumber: 2,
      chapterNumber: 1,
      levelNumber: 5,
      passed: true,
      stars: 2,
      durationSeconds: 31,
      retriesBeforePass: 1,
      createdAtIso: '2026-12-10T14:22:00.000Z',
      dateKey: '2026-12-10',
      monthKey: '2026-12',
    },
  ];

  const monthly = computeAdminMonthlyCodingLabAnalytics({
    records: allRecords,
    gameRuns: runs,
    monthKey: '2026-12',
  });

  assert.equal(monthly.totalLearners, 3);
  assert.equal(monthly.allTimeActiveLearners, 2);
  // 2 runs for u1 + 1 fallback December completion for u2
  assert.equal(monthly.monthlyUsageCount, 3);
  assert.equal(monthly.monthlyActiveLearnersCount, 2);
  assert.equal(monthly.dailyActivitySeries.length, 31);
  assert.equal(monthly.dailyActivitySeries[9].dateKey, '2026-12-10');
  assert.equal(monthly.dailyActivitySeries[9].runs, 2);
  assert.equal(monthly.dailyActivitySeries[7].dateKey, '2026-12-08');
  assert.equal(monthly.dailyActivitySeries[7].runs, 1);
  assert.equal(monthly.highestLevelReached?.learnerName, 'Amaka Eze');
  assert.equal(monthly.highestLevelReached?.worldNumber, 2);
  assert.equal(monthly.totalLevelsCleared, 19);

  const months = getRecentMonthOptions(6, new Date('2026-12-16T00:00:00.000Z'));
  assert.equal(months[0].monthKey, '2026-12');
  assert.equal(months.length, 6);
});

test('UI and routing enforce strict billing transfer, report privacy, Parent Coding Lab, and Admin oversight', () => {
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.match(appSrc, /isManagedByParent\)\s*\{\s*if\s*\(active\)\s*setDecision\("deny"\)/);
  assert.match(appSrc, /path="coding-lab"\s+element=\{<ParentCodingLabPage\s*\/>\}/);

  const examsSrc = fs.readFileSync(path.resolve('src/pages/portal/StudentExaminations.tsx'), 'utf8');
  assert.match(examsSrc, /\{!studentInfo\.hasLinkedParent && \(/);
  assert.match(examsSrc, /\{!studentInfo\.schoolId && \(/);
  assert.match(examsSrc, /IndividualStudentProgressReportsSection/);

  const portalLayoutSrc = fs.readFileSync(path.resolve('src/components/portal/PortalLayout.tsx'), 'utf8');
  assert.match(portalLayoutSrc, /\/portal\/parent\/coding-lab/);
  assert.match(portalLayoutSrc, /studentHasLinkedParent/);

  const studioSrc = fs.readFileSync(path.resolve('src/pages/portal/CodingLabStudioPage.tsx'), 'utf8');
  assert.match(studioSrc, /AdminCodingLabAnalyticsPanel/);
});

test('Parent child identity matching rejects polluted tokens, incompatible names, and wrong-parent records', () => {
  const amanullah = {
    fullName: 'Amanullah Adeniyi',
    parentId: 'parent-aminat',
    parentEmail: 'anney4real@yahoo.com',
    accessCode: 'N/A',
    userId: 'shared-legacy-uid',
    studentId: 'STU-001',
    status: 'active',
  };
  const robinson = {
    fullName: 'Robinson Ogeh',
    parentId: 'parent-other',
    parentEmail: 'anney4real@yahoo.com', // stale polluted email
    accessCode: 'N/A',
    userId: 'shared-legacy-uid',
    studentId: 'STU-001',
    username: 'okemena',
    status: 'active',
  };

  assert.equal(namesAreCompatible(amanullah, robinson), false);
  assert.equal(namesAreCompatible(amanullah, { fullName: 'Amanullah A. Adeniyi' }), true);

  // Strict ownership check rejects Robinson even with matching stale email
  assert.equal(doesStudentDocBelongToParent(amanullah, 'parent-aminat', 'anney4real@yahoo.com'), true);
  assert.equal(doesStudentDocBelongToParent(robinson, 'parent-aminat', 'anney4real@yahoo.com'), false);
  assert.equal(doesStudentDocBelongToParent(robinson, 'parent-other', ''), true);

  // Deduplicator never merges incompatible students sharing placeholder/polluted fields
  const deduper = createParentChildDeduplicator();
  deduper.add('doc-amanullah', amanullah);
  deduper.add('doc-robinson', robinson);
  const results = deduper.values();
  assert.equal(results.length, 2);
  assert.deepEqual(
    results.map((r) => r.fullName).sort(),
    ['Amanullah Adeniyi', 'Robinson Ogeh']
  );

  // Even if two records collide on the same linkedStudentId, incompatible names must NOT merge
  const collisionDeduper = createParentChildDeduplicator();
  collisionDeduper.add('doc-a', { ...amanullah, linkedStudentId: 'collided-id' });
  collisionDeduper.add('doc-b', { ...robinson, linkedStudentId: 'collided-id' });
  assert.equal(collisionDeduper.values().length, 2);
});

