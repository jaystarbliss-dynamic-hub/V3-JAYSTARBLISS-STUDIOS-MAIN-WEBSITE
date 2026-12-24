import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_BUILTIN_CODING_LAB_LEVELS } from '../api/_lib/coding-lab-game/curriculum.ts';
import {
  clampDraggingPosition,
  evaluateSkybirdRouteEligibility,
  isGenuineResumableSession,
  rectsOverlap,
  resolveSkybirdLauncherAction,
  resolveSnappedLauncherGeometry,
} from '../src/services/skybirdLauncherCore.ts';

test('Skybird Quick Launcher route coverage excludes Coding Lab, Exams, Login, and Admin views', () => {
  const eligibleRoutes = [
    '/',
    '/about',
    '/programs',
    '/programs/robotics',
    '/portfolio',
    '/contact',
    '/portal/student',
    '/portal/student/courses',
    '/portal/parent',
    '/portal/parent/learning-tracks',
    '/portal/staff',
    '/portal/school',
  ];

  for (const route of eligibleRoutes) {
    const res = evaluateSkybirdRouteEligibility({ pathname: route });
    assert.equal(res.eligible, true, `Expected ${route} to be eligible`);
  }

  const excludedRoutes = [
    '/coding-lab',
    '/coding-lab/',
    '/coding-lab/assessment/attempt-99',
    '/coding-game',
    '/coding-game/preview',
    '/portal',
    '/login',
    '/register',
    '/admin',
    '/admin/settings',
    '/portal/student/exams/exam-42',
    '/portal/student/assessments',
  ];

  for (const route of excludedRoutes) {
    const res = evaluateSkybirdRouteEligibility({ pathname: route });
    assert.equal(res.eligible, false, `Expected ${route} to be excluded`);
  }

  assert.equal(
    evaluateSkybirdRouteEligibility({ pathname: '/', codingLabActive: true }).eligible,
    false
  );
  assert.equal(
    evaluateSkybirdRouteEligibility({ pathname: '/portfolio', modalBlocking: true }).eligible,
    false
  );
});

test('Skybird Quick Launcher derives Scenario A-D actions from real progress and never fakes resume state', () => {
  const levels = ALL_BUILTIN_CODING_LAB_LEVELS;
  assert.ok(levels.length >= 20, 'Built-in curriculum should contain playable levels');

  // Scenario A1: Unauthenticated guest on public website
  const guestAction = resolveSkybirdLauncherAction({
    isAuthenticated: false,
    allLevels: levels,
    completedLevelIds: [],
  });
  assert.equal(guestAction.scenario, 'guest');
  assert.equal(guestAction.ctaLabel, 'Play Coding Game Now');
  assert.equal(guestAction.targetUrl, '/coding-lab');
  assert.equal(guestAction.isResumable, false);

  // Scenario A2: Guest requires sign-in preserves Coding Lab return destination
  const guestAuthAction = resolveSkybirdLauncherAction({
    isAuthenticated: false,
    allLevels: levels,
    completedLevelIds: levels.slice(0, 20).map((l) => l.id),
  });
  assert.equal(guestAuthAction.requiresAuth, true);
  assert.ok(guestAuthAction.targetUrl.includes('/portal?'));
  assert.ok(guestAuthAction.targetUrl.includes('returnTo=%2Fcoding-lab'));

  // Scenario B: Authenticated student with completed Level 1 & no active unfinished session
  const firstLevel = levels[0];
  const secondLevel = levels[1];
  const nextAction = resolveSkybirdLauncherAction({
    uid: 'student-1',
    isAuthenticated: true,
    allLevels: levels,
    completedLevelIds: [firstLevel.id],
    unlockedWorlds: [1],
    activeSession: null,
  });
  assert.equal(nextAction.scenario, 'next_challenge');
  assert.equal(nextAction.ctaLabel, 'Play Coding Game Now');
  assert.equal(nextAction.targetLevelId, secondLevel.id);
  assert.notEqual(nextAction.targetLevelId, firstLevel.id);
  assert.equal(nextAction.targetUrl, `/coding-lab?challengeId=${encodeURIComponent(secondLevel.id)}`);

  // Scenario C: Genuine unfinished session for Level 2 -> Resume Coding Game
  const resumeDraft = {
    uid: 'student-1',
    levelId: secondLevel.id,
    levelNumber: secondLevel.levelNumber,
    globalLevelNumber: secondLevel.globalLevelNumber,
    worldNumber: secondLevel.worldNumber,
    levelTitle: secondLevel.title,
    hasEdits: true,
    updatedAt: new Date().toISOString(),
  };
  assert.equal(isGenuineResumableSession(resumeDraft, [firstLevel.id], levels), true);
  const resumeAction = resolveSkybirdLauncherAction({
    uid: 'student-1',
    isAuthenticated: true,
    allLevels: levels,
    completedLevelIds: [firstLevel.id],
    unlockedWorlds: [1],
    activeSession: resumeDraft,
  });
  assert.equal(resumeAction.scenario, 'resumable_session');
  assert.equal(resumeAction.ctaLabel, 'Resume Coding Game');
  assert.equal(resumeAction.isResumable, true);
  assert.equal(
    resumeAction.targetUrl,
    `/coding-lab?challengeId=${encodeURIComponent(secondLevel.id)}&resume=1`
  );

  // If Level 2 is already completed, NEVER offer Resume Coding Game for Level 2!
  assert.equal(isGenuineResumableSession(resumeDraft, [firstLevel.id, secondLevel.id], levels), false);
  const afterCompleteAction = resolveSkybirdLauncherAction({
    uid: 'student-1',
    isAuthenticated: true,
    allLevels: levels,
    completedLevelIds: [firstLevel.id, secondLevel.id],
    unlockedWorlds: [1],
    activeSession: resumeDraft,
  });
  assert.equal(afterCompleteAction.scenario, 'next_challenge');
  assert.equal(afterCompleteAction.ctaLabel, 'Play Coding Game Now');
  assert.notEqual(afterCompleteAction.targetLevelId, secondLevel.id);

  // Scenario D: All levels completed routes cleanly to Arcade/Creator exploration
  const allCompletedAction = resolveSkybirdLauncherAction({
    uid: 'student-1',
    isAuthenticated: true,
    allLevels: levels,
    completedLevelIds: levels.map((l) => l.id),
    unlockedWorlds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    activeSession: null,
  });
  assert.equal(allCompletedAction.scenario, 'all_completed');
  assert.equal(allCompletedAction.targetUrl, '/coding-lab?view=arcade');
});

test('Skybird Quick Launcher snaps horizontally, opens inward, avoids obstacles, and adapts across viewports', () => {
  const whatsappBox = {
    left: 1348,
    top: 806,
    right: 1440,
    bottom: 900,
    width: 92,
    height: 94,
  };

  // Dragging near bottom-right near WhatsApp snaps to right edge, avoids overlap, opens panel inward left
  const rightSnap = resolveSnappedLauncherGeometry({
    x: 1350,
    y: 825,
    viewportWidth: 1440,
    viewportHeight: 900,
    iconSize: 58,
    forbiddenRects: [whatsappBox],
  });
  assert.equal(rightSnap.edge, 'right');
  assert.equal(rightSnap.panelSide, 'left');
  assert.equal(
    rectsOverlap(
      {
        left: rightSnap.x,
        top: rightSnap.y,
        right: rightSnap.x + 58,
        bottom: rightSnap.y + 58,
        width: 58,
        height: 58,
      },
      whatsappBox,
      8
    ),
    false,
    'Launcher should shift clear of FloatingWhatsApp button'
  );

  // Dragging past horizontal center to the left snaps cleanly to left edge & opens panel right
  const leftSnap = resolveSnappedLauncherGeometry({
    x: 190,
    y: 420,
    viewportWidth: 1440,
    viewportHeight: 900,
    iconSize: 58,
    forbiddenRects: [whatsappBox],
  });
  assert.equal(leftSnap.edge, 'left');
  assert.equal(leftSnap.panelSide, 'right');

  // Normalized saved ratio adapts seamlessly from desktop (1440x900) to compact mobile (375x667)
  const mobileResized = resolveSnappedLauncherGeometry({
    savedPosition: {
      edge: leftSnap.edge,
      yRatio: leftSnap.yRatio,
      updatedAt: new Date().toISOString(),
    },
    viewportWidth: 375,
    viewportHeight: 667,
    iconSize: 52,
    edgeMargin: 12,
    topSafeMargin: 74,
    bottomSafeMargin: 18,
  });
  assert.equal(mobileResized.edge, 'left');
  assert.equal(mobileResized.x, 12);
  assert.ok(mobileResized.y >= 74 && mobileResized.y <= 667 - 52 - 18);

  // Free-drag clamping respects safe-area insets
  const clamped = clampDraggingPosition({
    x: -40,
    y: 9999,
    viewportWidth: 375,
    viewportHeight: 667,
    iconSize: 52,
    margin: 8,
    safeInsets: { top: 20, right: 0, bottom: 34, left: 0 },
  });
  assert.equal(clamped.x, 8);
  assert.equal(clamped.y, 667 - 52 - 8 - 34);
});

test('SecurePortalLogin preserves /coding-lab and /coding-game returnTo destinations', () => {
  const loginSource = fs.readFileSync(
    path.resolve('src/pages/SecurePortalLogin.tsx'),
    'utf-8'
  );
  assert.ok(loginSource.includes("safeReturn === '/coding-lab'"));
  assert.ok(loginSource.includes("safeReturn === '/coding-game'"));

  const launcherSource = fs.readFileSync(
    path.resolve('src/components/coding-lab/SkybirdQuickLauncher.tsx'),
    'utf-8'
  );
  assert.ok(launcherSource.includes('prefers-reduced-motion: reduce'));
  assert.ok(launcherSource.includes('AUTO_COLLAPSE_DELAY_MS = 4000'));
});
