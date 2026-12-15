import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_INSTALL_REMINDER_STATE,
  MAYBE_LATER_COOLDOWN_MS,
  applyInstallDismissAction,
  markInstallStateInstalled,
  shouldShowInstallReminder,
  isIosSafariUserAgent,
} from '../src/lib/pwaInstallState.ts';
import {
  PORTAL_TOUR_VERSION,
  buildPortalTourSteps,
  filterStepsToAvailableTargets,
  computeSpotlightTooltipPosition,
  shouldShowPortalTour,
} from '../src/lib/portalTour.ts';

test('PWA Install Reminder: Close (X) behaves identically to Maybe Later (temporary), NEVER permanent', () => {
  const now = Date.parse('2026-12-15T10:00:00.000Z');

  const afterClose = applyInstallDismissAction(DEFAULT_INSTALL_REMINDER_STATE, 'close', now);
  const afterMaybeLater = applyInstallDismissAction(DEFAULT_INSTALL_REMINDER_STATE, 'maybe_later', now);

  assert.equal(afterClose.permanentDismissed, false);
  assert.equal(afterClose.dismissedUntilMs, now + MAYBE_LATER_COOLDOWN_MS);
  assert.deepEqual(
    { permanentDismissed: afterClose.permanentDismissed, dismissedUntilMs: afterClose.dismissedUntilMs },
    { permanentDismissed: afterMaybeLater.permanentDismissed, dismissedUntilMs: afterMaybeLater.dismissedUntilMs }
  );

  // Hidden during cooldown
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: false,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal/student',
      state: afterClose,
      nowMs: now + 60_000,
    }),
    false
  );

  // Re-appears after cooldown expires
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: false,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal/student',
      state: afterClose,
      nowMs: now + MAYBE_LATER_COOLDOWN_MS + 1000,
    }),
    true
  );

  // Don't Show Again permanently suppresses even far in the future
  const afterPermanent = applyInstallDismissAction(DEFAULT_INSTALL_REMINDER_STATE, 'dont_show_again', now);
  assert.equal(afterPermanent.permanentDismissed, true);
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: false,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal/student',
      state: afterPermanent,
      nowMs: now + MAYBE_LATER_COOLDOWN_MS * 10,
    }),
    false
  );

  // Genuine installed state suppresses reminder
  const afterInstalled = markInstallStateInstalled(DEFAULT_INSTALL_REMINDER_STATE, now);
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: true,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal/student',
      state: DEFAULT_INSTALL_REMINDER_STATE,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: false,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal/student',
      state: afterInstalled,
      nowMs: now,
    }),
    false
  );

  // Suppressed on exam and login routes
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: false,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal/student/exam/123',
      state: DEFAULT_INSTALL_REMINDER_STATE,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    shouldShowInstallReminder({
      isInstalled: false,
      canNativePrompt: true,
      isIosSafari: false,
      pathname: '/portal',
      state: DEFAULT_INSTALL_REMINDER_STATE,
      nowMs: now,
    }),
    false
  );

  // iOS Safari detection
  assert.equal(
    isIosSafariUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'),
    true
  );
  assert.equal(
    isIosSafariUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1'),
    false
  );
});

test('Cookie consent keeps all optional categories off before affirmative user consent and enforces gating', () => {
  const consentSrc = fs.readFileSync(path.resolve('src/lib/legalConsent.ts'), 'utf8');
  assert.match(consentSrc, /necessary:\s*true,\s*preferences:\s*false,\s*analytics:\s*false,\s*marketing:\s*false/);
  assert.match(consentSrc, /export function applyCookieConsentGating/);
  assert.match(consentSrc, /export function openCookiePreferencesDialog/);

  const managerSrc = fs.readFileSync(path.resolve('src/components/legal/CookieConsentManager.tsx'), 'utf8');
  assert.match(managerSrc, /prefers-reduced-motion: reduce/);
  assert.match(managerSrc, /Accept All/);
  assert.match(managerSrc, /Reject Optional/);
  assert.match(managerSrc, /Manage Preferences/);
  assert.match(managerSrc, /Preferences &amp; Experience|Preferences & Experience/);
});

test('Interactive Portal Guide filters strictly by role, scope, and live DOM targets', () => {
  const financeAdminSteps = buildPortalTourSteps({ role: 'admin', adminScope: 'FINANCE_ADMIN' });
  assert.ok(financeAdminSteps.some((s) => s.id === 'admin-billing'));
  assert.equal(financeAdminSteps.some((s) => s.id === 'admin-programs'), false);

  const cmsAdminSteps = buildPortalTourSteps({ role: 'admin', adminScope: 'CMS_ADMIN' });
  assert.ok(cmsAdminSteps.some((s) => s.id === 'admin-programs'));
  assert.equal(cmsAdminSteps.some((s) => s.id === 'admin-billing'), false);

  const studentNoLabNoBilling = buildPortalTourSteps({
    role: 'student',
    includeCodingLab: false,
    canAccessStudentBilling: false,
  });
  assert.equal(studentNoLabNoBilling.some((s) => s.id === 'student-coding-lab'), false);
  assert.equal(studentNoLabNoBilling.some((s) => s.id === 'student-payments'), false);

  // Filter steps to available DOM targets
  const filtered = filterStepsToAvailableTargets(financeAdminSteps, (id) =>
    id === 'admin-nav-dashboard' || id === 'admin-nav-billing'
  );
  assert.deepEqual(
    filtered.map((s) => s.id),
    ['admin-dashboard', 'admin-billing']
  );

  // Spotlight tooltip clamps cleanly within viewport
  const rightPos = computeSpotlightTooltipPosition({
    targetRect: { top: 120, left: 16, width: 220, height: 40 },
    cardWidth: 400,
    cardHeight: 320,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(rightPos.placement, 'right');
  assert.ok(rightPos.left >= 250);
  assert.ok(rightPos.top >= 16);

  // Version-aware completion check
  assert.equal(
    shouldShowPortalTour({
      userDoc: { portalTourVersion: PORTAL_TOUR_VERSION, onboardingTourEligible: true },
    }),
    false
  );
  assert.equal(
    shouldShowPortalTour({
      userDoc: { portalTourVersion: 'v1', onboardingTourEligible: true },
      isImpersonating: false,
    }),
    true
  );
  assert.equal(
    shouldShowPortalTour({
      userDoc: { portalTourVersion: 'v1', onboardingTourEligible: true },
      isImpersonating: true,
    }),
    false
  );
});
