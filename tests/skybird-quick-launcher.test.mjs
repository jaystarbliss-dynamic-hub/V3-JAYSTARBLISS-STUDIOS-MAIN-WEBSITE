import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDismissSkybirdOnRoute,
  computeExpandedPanelGeometry,
  isIntentionalDrag,
  isSkybirdHomepage,
  isSkybirdRouteEligible,
  isSkybirdVisibleOnRoute,
  resolvePositionFromNormalized,
  resolveSkybirdPromptState,
  snapLauncherPosition,
} from '../src/services/skybirdLauncherCore.ts';

test('Skybird route eligibility allows public and student/tutor portals and excludes Coding Lab, auth, parent, school, admin, and exams', () => {
  assert.equal(isSkybirdRouteEligible('/'), true);
  assert.equal(isSkybirdRouteEligible('/programs'), true);
  assert.equal(isSkybirdRouteEligible('/portal/student'), true);
  assert.equal(isSkybirdRouteEligible('/portal/staff'), true);

  assert.equal(isSkybirdRouteEligible('/portal/parent'), false);
  assert.equal(isSkybirdRouteEligible('/portal/parent/learning-tracks'), false);
  assert.equal(isSkybirdRouteEligible('/portal/school'), false);
  assert.equal(isSkybirdRouteEligible('/portal/school/roster'), false);
  assert.equal(isSkybirdRouteEligible('/portal/school-admin'), false);

  assert.equal(isSkybirdRouteEligible('/coding-lab'), false);
  assert.equal(isSkybirdRouteEligible('/coding-lab/play'), false);
  assert.equal(isSkybirdRouteEligible('/coding-game'), false);
  assert.equal(isSkybirdRouteEligible('/portal'), false);
  assert.equal(isSkybirdRouteEligible('/register'), false);
  assert.equal(isSkybirdRouteEligible('/admin/settings'), false);
  assert.equal(isSkybirdRouteEligible('/portal/student/exams'), false);
  assert.equal(isSkybirdRouteEligible('/', true), false);
});

test('Scenario A: New visitor sees adventure prompt and Play Coding Game Now', () => {
  const res = resolveSkybirdPromptState({
    isAuthenticated: false,
    hasResumableSession: false,
  });
  assert.equal(res.scenario, 'visitor');
  assert.equal(res.headline, 'Ready for an adventure?');
  assert.equal(res.buttonLabel, 'Play Coding Game Now');
  assert.equal(res.targetPath, '/coding-game');
});

test('Scenario B: Authenticated student without resumable session sees next challenge prompt', () => {
  const res = resolveSkybirdPromptState({
    isAuthenticated: true,
    hasResumableSession: false,
    nextLevelId: 'w1-l4',
    nextLevelTitle: 'Create Detour',
    nextWorldNumber: 1,
    nextLevelNumber: 4,
  });
  assert.equal(res.scenario, 'next_challenge');
  assert.equal(res.headline, 'Your next challenge is waiting!');
  assert.equal(res.buttonLabel, 'Play Coding Game Now');
  assert.match(res.subtext, /World 1 · Level 4/);
  assert.equal(res.targetPath, '/coding-lab?view=map');
});

test('Scenario C: Student with genuine unfinished session sees Resume Coding Game', () => {
  const res = resolveSkybirdPromptState({
    isAuthenticated: true,
    hasResumableSession: true,
    resumableLevelId: 'w1-l4',
    resumableLevelTitle: 'Create Detour',
    resumableWorldNumber: 1,
    resumableLevelNumber: 4,
    completedLevelIds: ['w1-l1', 'w1-l2', 'w1-l3'],
  });
  assert.equal(res.scenario, 'resume_session');
  assert.equal(res.headline, 'Welcome back! Ready to continue?');
  assert.equal(res.buttonLabel, 'Resume Coding Game');
  assert.equal(res.targetPath, '/coding-lab?resume=1');
});

test('Scenario D: Completed level is never treated as a fake resumable session', () => {
  const res = resolveSkybirdPromptState({
    isAuthenticated: true,
    hasResumableSession: true,
    resumableLevelId: 'w1-l4',
    resumableLevelTitle: 'Create Detour',
    completedLevelIds: ['w1-l1', 'w1-l2', 'w1-l3', 'w1-l4'],
    nextLevelId: 'w1-l5',
    nextLevelTitle: 'Loop Bridge',
    nextWorldNumber: 1,
    nextLevelNumber: 5,
  });
  assert.equal(res.scenario, 'next_challenge');
  assert.equal(res.buttonLabel, 'Play Coding Game Now');
  assert.match(res.subtext, /Level 5/);
});

test('Smart edge snapping clamps inside viewport, snaps to nearest edge, and avoids reserved WhatsApp zone', () => {
  const rightSnap = snapLauncherPosition({
    x: 1180,
    y: 740,
    viewportWidth: 1280,
    viewportHeight: 800,
    launcherSize: 60,
    reservedRects: [{ left: 1184, top: 704, right: 1280, bottom: 800 }],
  });
  assert.equal(rightSnap.side, 'right');
  assert.equal(rightSnap.expandDirection, 'left');
  assert.ok(rightSnap.y + 60 <= 704, 'Should nudge above bottom-right WhatsApp button');

  const leftSnap = snapLauncherPosition({
    x: -50,
    y: 10,
    viewportWidth: 1280,
    viewportHeight: 800,
    launcherSize: 60,
  });
  assert.equal(leftSnap.side, 'left');
  assert.equal(leftSnap.expandDirection, 'right');
  assert.ok(leftSnap.x >= 16);
  assert.ok(leftSnap.y >= 78);
});

test('Expanded panel always opens inward and stays inside mobile and desktop viewports', () => {
  const rightAnchor = resolvePositionFromNormalized({
    normalized: { side: 'right', yRatio: 0.9 },
    viewportWidth: 375,
    viewportHeight: 667,
  });
  const panel = computeExpandedPanelGeometry({
    anchor: rightAnchor,
    viewportWidth: 375,
    viewportHeight: 667,
  });
  assert.equal(panel.openDirection, 'left');
  assert.ok(panel.x >= 14);
  assert.ok(panel.x + panel.width <= 375 - 14);
  assert.ok(panel.y >= 74);
});

test('Drag threshold distinguishes tap/click from intentional drag', () => {
  assert.equal(isIntentionalDrag(2, 3), false);
  assert.equal(isIntentionalDrag(8, 2), true);
  assert.equal(isIntentionalDrag(0, -10), true);
});

test('Skybird is never dismissible on homepage / and stays visible even if hidden on another route', () => {
  assert.equal(isSkybirdHomepage('/'), true);
  assert.equal(isSkybirdHomepage('/projects'), false);

  assert.equal(canDismissSkybirdOnRoute('/'), false);
  assert.equal(canDismissSkybirdOnRoute('/programs'), true);

  // Even when dismissedInSession is true, returning to homepage / shows Skybird again
  assert.equal(isSkybirdVisibleOnRoute('/', true), true);
  // On non-homepage eligible routes, session dismissal hides Skybird
  assert.equal(isSkybirdVisibleOnRoute('/programs', true), false);
  assert.equal(isSkybirdVisibleOnRoute('/programs', false), true);
  // On ineligible routes (Coding Lab, login), Skybird never renders
  assert.equal(isSkybirdVisibleOnRoute('/coding-lab', false), false);
  assert.equal(isSkybirdVisibleOnRoute('/portal', false), false);
});

test('Skybird slim horizontal bar provides concise contextual copy for visitor and resumable sessions', () => {
  const visitor = resolveSkybirdPromptState({
    isAuthenticated: false,
    hasResumableSession: false,
  });
  assert.match(visitor.slimPrompt, /try the coding game now/i);
  assert.equal(visitor.slimActionLabel, 'Play Now');

  const resume = resolveSkybirdPromptState({
    isAuthenticated: true,
    hasResumableSession: true,
    resumableLevelId: 'w1-l4',
    resumableLevelTitle: 'Create Detour',
    resumableWorldNumber: 1,
    resumableLevelNumber: 4,
    completedLevelIds: ['w1-l1', 'w1-l2', 'w1-l3'],
  });
  assert.match(resume.slimPrompt, /Continue from Level 4/);
  assert.equal(resume.slimActionLabel, 'Resume');
});

