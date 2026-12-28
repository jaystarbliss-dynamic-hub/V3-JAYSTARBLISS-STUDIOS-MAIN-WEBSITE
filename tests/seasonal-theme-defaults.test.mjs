import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ATMOSPHERE_SEASONS,
  ATMOSPHERE_EVENTS,
  DEFAULT_ATMOSPHERE_CONFIG,
  getBuiltinSeasonAppearance,
  getBuiltinEventAppearance,
  getConfiguredSeasonAppearance,
  getConfiguredEventAppearance,
  resolveAtmosphereRecommendedAppearance,
  resolveEffectiveAtmosphere,
  sanitizeAtmosphereConfig,
  getActiveAtmosphereThemeLabel,
} from '../api/_lib/atmosphere.ts';

test('Every seasonal atmosphere and special event defines a recommended default appearance and rationale', () => {
  for (const season of ATMOSPHERE_SEASONS) {
    assert.ok(['auto', 'light', 'dark'].includes(season.defaultAppearance), `Season ${season.id} must have a valid defaultAppearance`);
    assert.ok(season.appearanceReason.length > 10, `Season ${season.id} must explain its appearance choice`);
  }
  for (const event of ATMOSPHERE_EVENTS) {
    assert.ok(['auto', 'light', 'dark'].includes(event.defaultAppearance), `Event ${event.id} must have a valid defaultAppearance`);
    assert.ok(event.appearanceReason.length > 10, `Event ${event.id} must explain its appearance choice`);
  }

  assert.equal(getBuiltinSeasonAppearance('none'), 'auto');
  assert.equal(getBuiltinSeasonAppearance('winter'), 'dark');
  assert.equal(getBuiltinSeasonAppearance('autumn'), 'dark');
  assert.equal(getBuiltinSeasonAppearance('spring'), 'light');
  assert.equal(getBuiltinSeasonAppearance('summer'), 'light');

  assert.equal(getBuiltinEventAppearance('none'), 'auto');
  assert.equal(getBuiltinEventAppearance('christmas'), 'dark');
  assert.equal(getBuiltinEventAppearance('new_year'), 'dark');
  assert.equal(getBuiltinEventAppearance('ramadan_kareem'), 'dark');
  assert.equal(getBuiltinEventAppearance('easter'), 'light');
  assert.equal(getBuiltinEventAppearance('valentines_day'), 'light');
  assert.equal(getBuiltinEventAppearance('eid_mubarak'), 'light');
  assert.equal(getBuiltinEventAppearance('mothers_day'), 'light');
  assert.equal(getBuiltinEventAppearance('fathers_day'), 'light');
  assert.equal(getBuiltinEventAppearance('boys_day'), 'light');
});

test('resolveEffectiveAtmosphere resolves recommendedAppearance with proper precedence', () => {
  const base = {
    ...DEFAULT_ATMOSPHERE_CONFIG,
    enabled: true,
    emergencyDisable: false,
    manualOverridePriority: true,
  };

  // Christmas -> Dark
  const christmasState = resolveEffectiveAtmosphere({
    ...base,
    activeSeason: 'winter',
    activeEvent: 'christmas',
  });
  assert.equal(christmasState.active, true);
  assert.equal(christmasState.recommendedAppearance, 'dark');
  assert.equal(getActiveAtmosphereThemeLabel(christmasState), 'Christmas');

  // Easter -> Light even if winter season were accidentally left selected (event takes precedence over season)
  const easterState = resolveEffectiveAtmosphere({
    ...base,
    activeSeason: 'winter',
    activeEvent: 'easter',
  });
  assert.equal(easterState.recommendedAppearance, 'light');
  assert.equal(getActiveAtmosphereThemeLabel(easterState), 'Easter');

  // Admin manual override of defaultAppearance takes precedence over event/season recommendation
  const overriddenEaster = resolveEffectiveAtmosphere({
    ...base,
    activeSeason: 'spring',
    activeEvent: 'easter',
    defaultAppearance: 'dark',
  });
  assert.equal(overriddenEaster.recommendedAppearance, 'dark');

  // Per-event configurable default override
  const configuredValentine = resolveEffectiveAtmosphere({
    ...base,
    activeEvent: 'valentines_day',
    eventDefaultAppearances: { valentines_day: 'dark' },
  });
  assert.equal(configuredValentine.recommendedAppearance, 'dark');
  assert.equal(getConfiguredEventAppearance('valentines_day', configuredValentine.active ? { eventDefaultAppearances: { valentines_day: 'dark' } } : null), 'dark');

  // Per-season configurable default override
  assert.equal(getConfiguredSeasonAppearance('winter', { seasonDefaultAppearances: { winter: 'light' } }), 'light');

  // Disabled or emergency disabled always returns 'auto' so users fall back to device preference
  const disabledState = resolveEffectiveAtmosphere({
    ...base,
    enabled: false,
    activeEvent: 'christmas',
  });
  assert.equal(disabledState.active, false);
  assert.equal(disabledState.recommendedAppearance, 'auto');

  const emergencyState = resolveEffectiveAtmosphere({
    ...base,
    emergencyDisable: true,
    activeEvent: 'christmas',
  });
  assert.equal(emergencyState.active, false);
  assert.equal(emergencyState.recommendedAppearance, 'auto');
});

test('Scheduled seasonal atmospheres apply per-schedule appearance override or built-in recommendation', () => {
  const config = sanitizeAtmosphereConfig({
    enabled: true,
    emergencyDisable: false,
    manualOverridePriority: false,
    activeSeason: 'none',
    activeEvent: 'none',
    schedules: [
      {
        id: 'ramadan-window',
        label: 'Ramadan Nights',
        enabled: true,
        season: 'none',
        event: 'ramadan_kareem',
        intensity: 'standard',
        startAt: '2026-03-01',
        endAt: '2026-03-30',
        priority: 20,
      },
      {
        id: 'eid-custom-dark',
        label: 'Eid Evening Gala',
        enabled: true,
        season: 'none',
        event: 'eid_mubarak',
        intensity: 'expressive',
        defaultAppearance: 'dark',
        startAt: '2026-04-01',
        endAt: '2026-04-05',
        priority: 30,
      },
    ],
  });

  const ramadanResolved = resolveEffectiveAtmosphere(config, new Date('2026-03-15T12:00:00+01:00'));
  assert.equal(ramadanResolved.source, 'schedule');
  assert.equal(ramadanResolved.event, 'ramadan_kareem');
  assert.equal(ramadanResolved.recommendedAppearance, 'dark');

  const eidResolved = resolveEffectiveAtmosphere(config, new Date('2026-04-02T12:00:00+01:00'));
  assert.equal(eidResolved.source, 'schedule');
  assert.equal(eidResolved.event, 'eid_mubarak');
  assert.equal(eidResolved.recommendedAppearance, 'dark');
});

test('sanitizeAtmosphereConfig remains backward-compatible with legacy Firestore docs and filters invalid values', () => {
  const legacy = sanitizeAtmosphereConfig({
    enabled: true,
    activeSeason: 'winter',
    activeEvent: 'christmas',
    intensity: 'standard',
  });
  assert.equal(legacy.defaultAppearance, 'auto');
  assert.deepEqual(legacy.seasonDefaultAppearances, {});
  assert.deepEqual(legacy.eventDefaultAppearances, {});

  const invalid = sanitizeAtmosphereConfig({
    enabled: true,
    activeSeason: 'winter',
    defaultAppearance: 'neon-pink',
    seasonDefaultAppearances: { winter: 'light', none: 'dark', fake: 'dark' },
    eventDefaultAppearances: { christmas: 'invalid', easter: 'dark' },
  });
  assert.equal(invalid.defaultAppearance, 'auto');
  assert.deepEqual(invalid.seasonDefaultAppearances, { winter: 'light' });
  assert.deepEqual(invalid.eventDefaultAppearances, { easter: 'dark' });

  assert.equal(
    resolveAtmosphereRecommendedAppearance({
      active: false,
      season: 'winter',
      event: 'christmas',
      override: 'dark',
    }),
    'auto'
  );
});

test('Zero-FOUC boot script in index.html respects cached seasonal default theme for Automatic mode without overriding manual choices', () => {
  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.match(indexHtml, /jaystarbliss_seasonal_default_theme/);
  assert.match(indexHtml, /jaystarbliss_theme_source/);

  const themeContextSrc = fs.readFileSync(path.resolve('src/contexts/ThemeContext.tsx'), 'utf8');
  assert.match(themeContextSrc, /export function resolveEffectiveThemeMode/);
  assert.match(themeContextSrc, /activeThemeSource:\s*'manual'/);
  assert.match(themeContextSrc, /activeThemeSource:\s*'seasonal'/);
  assert.match(themeContextSrc, /activeThemeSource:\s*'device'/);
  assert.match(themeContextSrc, /activeThemeSource:\s*'preview'/);
});
