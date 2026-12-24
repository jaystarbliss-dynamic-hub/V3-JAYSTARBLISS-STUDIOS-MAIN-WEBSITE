import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_ATMOSPHERE_CONFIG,
  DEFAULT_ATMOSPHERE_TIMEZONE,
  EVENT_METADATA,
  SEASON_METADATA,
  VALID_EVENTS,
  VALID_SEASONS,
  computeAtmosphereBudgets,
  detectScheduleOverlaps,
  evaluateAtmosphereRoutePolicy,
  resolveEffectiveAtmosphere,
  sanitizeAtmosphereConfig,
} from '../api/_lib/atmosphere.ts';

test('all 4 seasons + none and all 9 special events + none are defined with metadata', () => {
  assert.deepEqual(VALID_SEASONS, ['none', 'winter', 'spring', 'summer', 'autumn']);
  assert.deepEqual(VALID_EVENTS, [
    'none',
    'christmas',
    'new_year',
    'valentines_day',
    'easter',
    'ramadan_kareem',
    'eid_mubarak',
    'mothers_day',
    'fathers_day',
    'boys_day',
  ]);
  for (const s of VALID_SEASONS) {
    assert.ok(SEASON_METADATA[s]?.label, `Missing metadata for season ${s}`);
  }
  for (const ev of VALID_EVENTS) {
    assert.ok(EVENT_METADATA[ev]?.label, `Missing metadata for event ${ev}`);
  }
  assert.equal(EVENT_METADATA.ramadan_kareem.lunarNotice, true);
  assert.equal(EVENT_METADATA.eid_mubarak.lunarNotice, true);
  assert.equal(DEFAULT_ATMOSPHERE_CONFIG.atmosphereEnabled, false);
  assert.equal(DEFAULT_ATMOSPHERE_CONFIG.intensity, 'subtle');
  assert.equal(DEFAULT_ATMOSPHERE_CONFIG.timezone, DEFAULT_ATMOSPHERE_TIMEZONE);
});

test('sanitizeAtmosphereConfig rejects invalid enums, inverted schedules, and unsafe strings', () => {
  const sanitized = sanitizeAtmosphereConfig({
    atmosphereEnabled: true,
    activeSeason: 'monsoon_hack',
    activeEvent: 'unknown_event',
    intensity: 'extreme_max',
    timezone: 'Invalid TZ!!',
    schedules: [
      {
        id: 'bad_inverted',
        label: 'Inverted Window',
        kind: 'event',
        event: 'christmas',
        activeFrom: '2026-12-26T00:00:00Z',
        activeUntil: '2026-12-20T00:00:00Z',
        priority: 50,
      },
      {
        id: 'good_eid',
        label: 'Eid\u0000 Window',
        kind: 'event',
        event: 'eid_mubarak',
        activeFrom: '2026-03-19T00:00:00+01:00',
        activeUntil: '2026-03-22T23:59:00+01:00',
        priority: 999,
      },
    ],
  });

  assert.equal(sanitized.activeSeason, 'none');
  assert.equal(sanitized.activeEvent, 'none');
  assert.equal(sanitized.intensity, 'subtle');
  assert.equal(sanitized.timezone, 'Africa/Lagos');
  assert.equal(sanitized.schedules.length, 1);
  assert.equal(sanitized.schedules[0].id, 'good_eid');
  assert.equal(sanitized.schedules[0].label, 'Eid Window');
  assert.equal(sanitized.schedules[0].priority, 100);
});

test('resolveEffectiveAtmosphere composes Season + Event simultaneously and enforces precedence', () => {
  const nowMs = Date.parse('2026-12-24T12:00:00+01:00');

  // 1. Disabled globally returns none even when schedules match
  const disabled = resolveEffectiveAtmosphere(
    {
      ...DEFAULT_ATMOSPHERE_CONFIG,
      atmosphereEnabled: false,
      activeSeason: 'winter',
      activeEvent: 'christmas',
    },
    nowMs
  );
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.season, 'none');
  assert.equal(disabled.event, 'none');

  // 2. Active scheduled Season + scheduled Event compose simultaneously without overriding each other
  const scheduled = resolveEffectiveAtmosphere(
    {
      ...DEFAULT_ATMOSPHERE_CONFIG,
      atmosphereEnabled: true,
      activeSeason: 'none',
      activeEvent: 'none',
      manualOverride: true,
      scheduleEnabled: true,
      schedules: [
        {
          id: 'winter_2026',
          label: 'Winter Season',
          kind: 'season',
          season: 'winter',
          activeFrom: '2026-12-01T00:00:00+01:00',
          activeUntil: '2027-02-28T23:59:00+01:00',
          priority: 10,
          enabled: true,
        },
        {
          id: 'christmas_2026',
          label: 'Christmas',
          kind: 'event',
          event: 'christmas',
          activeFrom: '2026-12-20T00:00:00+01:00',
          activeUntil: '2026-12-27T23:59:00+01:00',
          priority: 30,
          enabled: true,
        },
        {
          id: 'new_year_early',
          label: 'New Year Overlap',
          kind: 'event',
          event: 'new_year',
          activeFrom: '2026-12-23T00:00:00+01:00',
          activeUntil: '2027-01-03T23:59:00+01:00',
          priority: 15,
          enabled: true,
        },
      ],
    },
    nowMs
  );

  assert.equal(scheduled.enabled, true);
  assert.equal(scheduled.season, 'winter');
  assert.equal(scheduled.event, 'christmas'); // Higher priority (30 > 15) wins deterministically
  assert.equal(scheduled.sourceSeason, 'schedule');
  assert.equal(scheduled.sourceEvent, 'schedule');

  // 3. Manual override beats active schedule when manualOverride === true
  const overridden = resolveEffectiveAtmosphere(
    {
      ...DEFAULT_ATMOSPHERE_CONFIG,
      atmosphereEnabled: true,
      activeSeason: 'autumn',
      activeEvent: 'boys_day',
      manualOverride: true,
      scheduleEnabled: true,
      schedules: [
        {
          id: 'christmas_2026',
          label: 'Christmas',
          kind: 'event',
          event: 'christmas',
          activeFrom: '2026-12-20T00:00:00+01:00',
          activeUntil: '2026-12-27T23:59:00+01:00',
          priority: 90,
          enabled: true,
        },
      ],
    },
    nowMs
  );
  assert.equal(overridden.season, 'autumn');
  assert.equal(overridden.event, 'boys_day');
  assert.equal(overridden.sourceEvent, 'manual');
});

test('detectScheduleOverlaps flags overlapping events but permits simultaneous Season + Event', () => {
  const warnings = detectScheduleOverlaps([
    {
      id: 'w1',
      label: 'Winter',
      kind: 'season',
      season: 'winter',
      activeFrom: '2026-12-01T00:00:00Z',
      activeUntil: '2027-01-31T00:00:00Z',
      priority: 10,
      enabled: true,
    },
    {
      id: 'e1',
      label: 'Christmas',
      kind: 'event',
      event: 'christmas',
      activeFrom: '2026-12-20T00:00:00Z',
      activeUntil: '2026-12-28T00:00:00Z',
      priority: 30,
      enabled: true,
    },
    {
      id: 'e2',
      label: 'New Year',
      kind: 'event',
      event: 'new_year',
      activeFrom: '2026-12-27T00:00:00Z',
      activeUntil: '2027-01-03T00:00:00Z',
      priority: 20,
      enabled: true,
    },
  ]);

  // Only e1 vs e2 should warn (w1 is a season and composes with e1/e2)
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, 'event');
  assert.equal(warnings[0].winnerId, 'e1');
});

test('evaluateAtmosphereRoutePolicy protects exams, Coding Lab, Admin Settings, and scales portal density', () => {
  const cfg = { ...DEFAULT_ATMOSPHERE_CONFIG, atmosphereEnabled: true };

  const home = evaluateAtmosphereRoutePolicy(cfg, '/');
  assert.equal(home.allowed, true);
  assert.equal(home.densityScale, 1.0);
  assert.equal(home.allowTwilight, true);
  assert.equal(home.allowInteractive3D, true);

  const student = evaluateAtmosphereRoutePolicy(cfg, '/portal/student');
  assert.equal(student.allowed, true);
  assert.ok(student.densityScale < 0.65);
  assert.equal(student.allowTwilight, false);
  assert.equal(student.allowInteractive3D, false);

  const codingLabDefault = evaluateAtmosphereRoutePolicy(cfg, '/coding-lab');
  assert.equal(codingLabDefault.allowed, false);

  const codingLabOptIn = evaluateAtmosphereRoutePolicy(
    { ...cfg, pageCoverage: { ...cfg.pageCoverage, includeCodingLab: true } },
    '/coding-lab'
  );
  assert.equal(codingLabOptIn.allowed, true);

  const liveExam = evaluateAtmosphereRoutePolicy(cfg, '/portal/student/exams/exam-123');
  assert.equal(liveExam.allowed, false);

  const adminSettingsNormal = evaluateAtmosphereRoutePolicy(cfg, '/admin/settings', false);
  assert.equal(adminSettingsNormal.allowed, false);

  const adminSettingsPreview = evaluateAtmosphereRoutePolicy(cfg, '/admin/settings', true);
  assert.equal(adminSettingsPreview.allowed, true);
});

test('computeAtmosphereBudgets respects reducedMotion and adaptive device tiers', () => {
  const reduced = computeAtmosphereBudgets({
    season: 'summer',
    event: 'christmas',
    intensity: 'expressive',
    deviceTier: 'high',
    routeDensityScale: 1,
    reducedMotion: true,
  });
  assert.equal(reduced.maxSnowParticles, 0);
  assert.equal(reduced.maxLeaves, 0);
  assert.equal(reduced.maxEventParticles, 0);
  assert.equal(reduced.enableBeachBall3D, false);

  const lowTier = computeAtmosphereBudgets({
    season: 'summer',
    event: 'none',
    intensity: 'standard',
    deviceTier: 'low',
    routeDensityScale: 1,
    reducedMotion: false,
  });
  assert.equal(lowTier.enableGlyphSampling, false);
  assert.equal(lowTier.enableBeachBall3D, false);

  const highTierSummer = computeAtmosphereBudgets({
    season: 'summer',
    event: 'none',
    intensity: 'standard',
    deviceTier: 'high',
    routeDensityScale: 1,
    reducedMotion: false,
  });
  assert.equal(highTierSummer.enableBeachBall3D, true);
  assert.equal(highTierSummer.enableGlyphSampling, true);
});

test('security and visual-only invariants hold across rules, backend, and event renderer', () => {
  const root = process.cwd();
  const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.match(rulesSrc, /match \/settings\/\{document=\*\*\}[\s\S]*allow write:\s*if\s*isAnyAdmin\(\)/);

  const fnSrc = fs.readFileSync(path.join(root, 'netlify/functions/admin-atmosphere.ts'), 'utf8');
  assert.match(fnSrc, /verifyIdToken/);
  assert.match(fnSrc, /verifyAuthoritativeAdmin/);
  assert.match(fnSrc, /activityLogs/);
  assert.match(fnSrc, /sanitizeAtmosphereConfig/);

  // Event renderer must strictly use visual motifs — ZERO canvas text greeting banners!
  const eventEngineSrc = fs.readFileSync(
    path.join(root, 'src/components/atmosphere/engines/eventEffectsEngine.ts'),
    'utf8'
  );
  assert.equal(/fillText|strokeText/.test(eventEngineSrc), false);
});

test('Hero 3D orb and 3D overlays remain resilient and visible across all seasons', () => {
  const root = process.cwd();
  const globeSrc = fs.readFileSync(path.join(root, 'src/components/home/LogoGlobe.tsx'), 'utf8');
  const orbitSrc = fs.readFileSync(path.join(root, 'src/components/home/GalaxyOrbit.tsx'), 'utf8');
  const octSrc = fs.readFileSync(path.join(root, 'src/components/portal/ThreeOctagonLogo.tsx'), 'utf8');
  const registrySrc = fs.readFileSync(
    path.join(root, 'src/components/atmosphere/domSurfaceRegistry.ts'),
    'utf8'
  );
  const ballSrc = fs.readFileSync(
    path.join(root, 'src/components/atmosphere/SummerBeachBall3D.tsx'),
    'utf8'
  );

  // Hero 3D orb renders fallback until painted and handles WebGL context loss/restoration + resize
  assert.match(globeSrc, /<LogoGlobeFallback \/>/);
  assert.match(globeSrc, /webglcontextlost/);
  assert.match(globeSrc, /webglcontextrestored/);
  assert.match(globeSrc, /ResizeObserver/);
  assert.match(globeSrc, /data-atmosphere-ignore="true"/);

  // GalaxyOrbit renders LogoGlobeFallback for Suspense & ErrorBoundary
  assert.match(orbitSrc, /Suspense fallback=\{<LogoGlobeFallback \/>\}/);
  assert.match(orbitSrc, /GlobeErrorBoundary/);
  assert.match(orbitSrc, /data-atmosphere-ignore="true"/);

  // ThreeOctagonLogo recovers from WebGL context loss cleanly
  assert.match(octSrc, /webglcontextlost/);
  assert.match(octSrc, /webglcontextrestored/);
  assert.match(octSrc, /loadedTexture\?\.dispose\(\)/);

  // Seasonal DOM surface registry ignores Hero 3D orb & ping halos
  assert.match(registrySrc, /\[data-atmosphere-ignore="true"\]/);
  assert.match(registrySrc, /animate-ping/);

  // Summer 3D Beach Ball disposes RoomEnvironment and handles context loss without starving Hero orb
  assert.match(ballSrc, /roomEnv\.dispose\(\)/);
  assert.match(ballSrc, /webglcontextlost/);
});

