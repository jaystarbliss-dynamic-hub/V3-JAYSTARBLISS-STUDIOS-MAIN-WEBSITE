import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATMOSPHERE_EVENTS,
  ATMOSPHERE_SEASONS,
  computeAtmosphereBudgets,
  DEFAULT_ATMOSPHERE_CONFIG,
  detectScheduleOverlaps,
  evaluateAtmosphereRoutePolicy,
  resolveEffectiveAtmosphere,
  sanitizeAtmosphereConfig,
} from '../api/_lib/atmosphere.ts';
import {
  computeSnowmanHeight,
  growSnowballRadiusFromSnowMass,
  isStackTopTooLarge,
  resolveFallingSnowballSnowmanImpact,
  resolveSnowballStackDrop,
  shouldTriggerShelfOverflow,
} from '../src/components/atmosphere/engines/winterSnowPhysics.ts';

test('Atmosphere catalog exposes all 4 seasons + none and all 9 special events + none', () => {
  assert.equal(ATMOSPHERE_SEASONS.length, 5);
  assert.equal(ATMOSPHERE_EVENTS.length, 10);
  const ramadan = ATMOSPHERE_EVENTS.find((e) => e.id === 'ramadan_kareem');
  const eid = ATMOSPHERE_EVENTS.find((e) => e.id === 'eid_mubarak');
  assert.equal(ramadan?.lunarVariable, true);
  assert.equal(eid?.lunarVariable, true);
});

test('Sanitizer rejects invalid seasons/events and enforces subtle default & Africa/Lagos timezone', () => {
  const sanitized = sanitizeAtmosphereConfig({
    enabled: true,
    activeSeason: 'monsoon_hack',
    activeEvent: 'fake_banner',
    intensity: 'extreme',
    timezone: 'UTC',
  });
  assert.equal(sanitized.activeSeason, 'none');
  assert.equal(sanitized.activeEvent, 'none');
  assert.equal(sanitized.intensity, 'subtle');
  assert.equal(sanitized.timezone, 'Africa/Lagos');
  assert.equal(sanitized.coverage.codingLabGameplay, false);
});

test('Emergency global disable overrides everything including active schedules', () => {
  const cfg = sanitizeAtmosphereConfig({
    ...DEFAULT_ATMOSPHERE_CONFIG,
    enabled: true,
    emergencyDisable: true,
    activeSeason: 'winter',
    activeEvent: 'christmas',
  });
  const resolved = resolveEffectiveAtmosphere(cfg, new Date('2026-12-25T12:00:00+01:00'));
  assert.equal(resolved.active, false);
  assert.equal(resolved.source, 'emergency_disable');
});

test('Schedule resolution honors Africa/Lagos dates, priority tie-breaking, and manual override priority', () => {
  const cfg = sanitizeAtmosphereConfig({
    ...DEFAULT_ATMOSPHERE_CONFIG,
    enabled: true,
    manualOverridePriority: false,
    activeSeason: 'autumn',
    schedules: [
      {
        id: 'winter_base',
        label: 'Winter Season',
        enabled: true,
        season: 'winter',
        event: 'none',
        intensity: 'subtle',
        startAt: '2026-12-01',
        endAt: '2026-12-31',
        priority: 10,
      },
      {
        id: 'xmas_peak',
        label: 'Christmas Peak',
        enabled: true,
        season: 'winter',
        event: 'christmas',
        intensity: 'standard',
        startAt: '2026-12-20',
        endAt: '2026-12-26',
        priority: 25,
      },
    ],
  });

  const overlaps = detectScheduleOverlaps(cfg.schedules);
  assert.equal(overlaps.length, 1);

  const onChristmas = resolveEffectiveAtmosphere(cfg, new Date('2026-12-25T10:00:00+01:00'));
  assert.equal(onChristmas.active, true);
  assert.equal(onChristmas.source, 'schedule');
  assert.equal(onChristmas.event, 'christmas');
  assert.equal(onChristmas.matchedScheduleId, 'xmas_peak');

  const withManualOverride = resolveEffectiveAtmosphere(
    { ...cfg, manualOverridePriority: true },
    new Date('2026-12-25T10:00:00+01:00')
  );
  assert.equal(withManualOverride.source, 'manual');
  assert.equal(withManualOverride.season, 'autumn');
});

test('Route coverage policy excludes exams, auth, admin settings, and Coding Lab by default', () => {
  const cov = DEFAULT_ATMOSPHERE_CONFIG.coverage;
  assert.equal(evaluateAtmosphereRoutePolicy({ pathname: '/', coverage: cov }).allowed, true);
  assert.equal(evaluateAtmosphereRoutePolicy({ pathname: '/portal/student', coverage: cov }).allowed, true);
  assert.equal(evaluateAtmosphereRoutePolicy({ pathname: '/coding-lab', coverage: cov }).allowed, false);
  assert.equal(evaluateAtmosphereRoutePolicy({ pathname: '/portal/student/exams', coverage: cov }).allowed, false);
  assert.equal(evaluateAtmosphereRoutePolicy({ pathname: '/admin/settings', coverage: cov }).allowed, false);
  assert.equal(
    evaluateAtmosphereRoutePolicy({ pathname: '/admin/settings', coverage: cov, isLivePreview: true }).allowed,
    true
  );
});

test('GPU budgets throttle DPR/FPS and disable 3D beach ball while a primary 3D scene is active or reduced motion is on', () => {
  const normal = computeAtmosphereBudgets({
    intensity: 'standard',
    deviceTier: 'high',
    reducedMotion: false,
    primary3DActive: false,
  });
  const with3D = computeAtmosphereBudgets({
    intensity: 'standard',
    deviceTier: 'high',
    reducedMotion: false,
    primary3DActive: true,
  });
  assert.equal(normal.enable3DBeachBall, true);
  assert.equal(with3D.enable3DBeachBall, false);
  assert.equal(with3D.maxDpr, 1);
  assert.ok(with3D.targetFps <= 30);
});

test('Winter snow stacking creates 2-ball snowman, upgrades to 3-ball snowman, and collapses on 4th ball', () => {
  const baseBall = {
    id: 1,
    x: 200,
    y: 400,
    vx: 0,
    vy: 0,
    radius: 15,
    rotation: 0,
    surfaceId: 'surface-1',
    shelfYOffset: 0,
    isDragged: false,
  };
  const secondBall = {
    ...baseBall,
    id: 2,
    x: 206,
    y: 382,
    radius: 13,
  };

  // 1. Drop 2nd snowball onto 1st -> creates 2-tier snowman
  const created = resolveSnowballStackDrop({
    droppedBall: secondBall,
    otherBalls: [baseBall],
    snowmen: [],
    nextSnowmanId: 101,
  });
  assert.equal(created.kind, 'created_snowman');
  assert.equal(created.snowman.tiers, 2);
  assert.equal(created.consumedTargetBallId, 1);
  assert.ok(computeSnowmanHeight(created.snowman.tierRadii) > 35);

  // 2. Drop 3rd snowball onto the 2-tier snowman -> upgrades to 3-tier snowman
  const thirdBall = { ...baseBall, id: 3, x: 202, y: 365, radius: 12 };
  const upgraded = resolveSnowballStackDrop({
    droppedBall: thirdBall,
    otherBalls: [],
    snowmen: [created.snowman],
    nextSnowmanId: 102,
  });
  assert.equal(upgraded.kind, 'upgraded_snowman');
  assert.equal(upgraded.nextTiers, 3);
  assert.equal(upgraded.nextTierRadii.length, 3);

  const threeTierSnowman = {
    ...created.snowman,
    tiers: 3,
    tierRadii: upgraded.nextTierRadii,
  };

  // 3. Attempting to stack a 4th snowball collapses the entire snowman into cascading snow
  const fourthBall = { ...baseBall, id: 4, x: 200, y: 340, radius: 11 };
  const collapsed = resolveSnowballStackDrop({
    droppedBall: fourthBall,
    otherBalls: [],
    snowmen: [threeTierSnowman],
    nextSnowmanId: 103,
  });
  assert.equal(collapsed.kind, 'collapsed_snowman');
  assert.equal(collapsed.snowmanId, threeTierSnowman.id);
  assert.ok(collapsed.burstClumpCount >= 12);
});

test('Shelf overflow avalanche triggers once snow depth exceeds load limit within clump cap', () => {
  assert.equal(shouldTriggerShelfOverflow(10, 18, 4), false);
  assert.equal(shouldTriggerShelfOverflow(19, 18, 4), true);
  assert.equal(shouldTriggerShelfOverflow(24, 18, 42, 42), false);
});

test('Snowballs NEVER grow without touching snow and grow strictly in proportion to harvested snow mass', () => {
  assert.equal(growSnowballRadiusFromSnowMass(12, 0), 12);
  assert.equal(growSnowballRadiusFromSnowMass(12, -3), 12);
  const smallGain = growSnowballRadiusFromSnowMass(12, 4);
  const bigGain = growSnowballRadiusFromSnowMass(12, 30);
  assert.ok(smallGain > 12 && smallGain < bigGain);
  assert.ok(bigGain <= 48);
  assert.equal(growSnowballRadiusFromSnowMass(47, 500), 48);
});

test('Falling snowball upgrades 2-tier snowman when properly smaller, collapses when oversized, and smashes 3-tier snowman', () => {
  const twoTier = {
    id: 10,
    x: 300,
    baseY: 760,
    surfaceId: null,
    shelfYOffset: 0,
    tierRadii: [22, 16],
    tiers: 2,
    animPhase: 0,
    smilePulse: 0,
    turnAngle: 0,
    wavePhase: 0,
  };
  const fallingProperHead = {
    id: 11,
    x: 304,
    y: 710,
    vx: 0,
    vy: 180,
    radius: 12,
    rotation: 0,
    surfaceId: null,
    shelfYOffset: 0,
    isDragged: false,
  };
  const fallingHugeBall = {
    ...fallingProperHead,
    id: 12,
    radius: 26,
  };

  // Properly smaller falling snowball upgrades 2-tier snowman -> 3 tiers
  const upgradeHit = resolveFallingSnowballSnowmanImpact({
    fallingBall: fallingProperHead,
    snowmen: [twoTier],
  });
  assert.equal(upgradeHit.kind, 'upgraded_snowman');
  assert.equal(upgradeHit.nextTiers, 3);
  assert.deepEqual(upgradeHit.nextTierRadii, [22, 16, 12]);

  // Oversized falling snowball (bigger than middle/base) collapses 2-tier snowman!
  const topHeavyHit = resolveFallingSnowballSnowmanImpact({
    fallingBall: fallingHugeBall,
    snowmen: [twoTier],
  });
  assert.equal(topHeavyHit.kind, 'smashed_snowman');
  assert.equal(topHeavyHit.reason, 'top_heavier_than_below');

  // Any falling snowball hitting complete 3-tier snowman -> SMASHES him!
  const completeThreeTier = {
    ...twoTier,
    tiers: 3,
    tierRadii: upgradeHit.nextTierRadii,
  };
  const smashHit = resolveFallingSnowballSnowmanImpact({
    fallingBall: fallingHugeBall,
    snowmen: [completeThreeTier],
  });
  assert.equal(smashHit.kind, 'smashed_snowman');
  assert.equal(smashHit.snowmanId, completeThreeTier.id);
  assert.equal(smashHit.reason, 'too_many_tiers');
  assert.ok(smashHit.burstClumpCount >= 20);
});

test('Stacking a bigger snowball on top of a smaller base or middle section collapses immediately', () => {
  assert.equal(isStackTopTooLarge(12, [20, 15]), false);
  assert.equal(isStackTopTooLarge(17, [20, 15]), true); // head bigger than middle
  assert.equal(isStackTopTooLarge(23, [20, 15]), true); // head bigger than base
  assert.equal(isStackTopTooLarge(18, [14]), true); // 2nd ball bigger than base

  const smallBase = {
    id: 30,
    x: 240,
    y: 500,
    vx: 0,
    vy: 0,
    radius: 14,
    rotation: 0,
    surfaceId: null,
    shelfYOffset: 0,
    isDragged: false,
  };
  const biggerTop = { ...smallBase, id: 31, y: 480, radius: 20 };

  // Dropping bigger ball onto smaller base -> collapses into snow heap
  const badBaseStack = resolveSnowballStackDrop({
    droppedBall: biggerTop,
    otherBalls: [smallBase],
    snowmen: [],
    nextSnowmanId: 201,
  });
  assert.equal(badBaseStack.kind, 'collapsed_ball_stack');
  assert.equal(badBaseStack.consumedTargetBallId, smallBase.id);
  assert.equal(badBaseStack.reason, 'top_heavier_than_below');

  // Dropping head larger than middle section (even if smaller than base) -> collapses snowman!
  const twoTier = {
    id: 202,
    x: 320,
    baseY: 600,
    surfaceId: null,
    shelfYOffset: 0,
    tierRadii: [26, 16],
    tiers: 2,
    animPhase: 0,
    smilePulse: 0,
    turnAngle: 0,
    wavePhase: 0,
  };
  const oversizedHead = {
    ...smallBase,
    id: 32,
    x: 320,
    y: 530,
    radius: 20, // smaller than base 26, but BIGGER than middle 16!
  };
  const badHeadStack = resolveSnowballStackDrop({
    droppedBall: oversizedHead,
    otherBalls: [],
    snowmen: [twoTier],
    nextSnowmanId: 203,
  });
  assert.equal(badHeadStack.kind, 'collapsed_snowman');
  assert.equal(badHeadStack.snowmanId, twoTier.id);
  assert.equal(badHeadStack.reason, 'top_heavier_than_below');
});


