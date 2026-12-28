export type AtmosphereSeasonId = 'none' | 'winter' | 'spring' | 'summer' | 'autumn';

export type AtmosphereEventId =
  | 'none'
  | 'christmas'
  | 'new_year'
  | 'valentines_day'
  | 'easter'
  | 'ramadan_kareem'
  | 'eid_mubarak'
  | 'mothers_day'
  | 'fathers_day'
  | 'boys_day';

export type AtmosphereIntensity = 'subtle' | 'standard' | 'expressive';
export type AtmosphereDeviceTier = 'low' | 'medium' | 'high';
export type AtmosphereDefaultAppearance = 'auto' | 'light' | 'dark';

export interface AtmosphereCoverageConfig {
  publicWebsite: boolean;
  studentPortal: boolean;
  parentPortal: boolean;
  tutorPortal: boolean;
  adminPortal: boolean;
  codingLabGameplay: boolean;
  disableInAdminSettings: boolean;
}

export interface AtmosphereScheduleEntry {
  id: string;
  label: string;
  enabled: boolean;
  season: AtmosphereSeasonId;
  event: AtmosphereEventId;
  intensity: AtmosphereIntensity;
  /** Optional explicit default colour theme override for this scheduled window ('auto' uses season/event default) */
  defaultAppearance?: AtmosphereDefaultAppearance;
  /** ISO date-time or YYYY-MM-DD in Africa/Lagos timezone */
  startAt: string;
  /** ISO date-time or YYYY-MM-DD in Africa/Lagos timezone */
  endAt: string;
  priority: number;
}

export interface AtmosphereConfig {
  enabled: boolean;
  emergencyDisable: boolean;
  manualOverridePriority: boolean;
  activeSeason: AtmosphereSeasonId;
  activeEvent: AtmosphereEventId;
  intensity: AtmosphereIntensity;
  /** Optional explicit default colour theme override ('auto' uses configured/recommended season & event defaults) */
  defaultAppearance?: AtmosphereDefaultAppearance;
  /** Optional admin overrides for each season's recommended default appearance */
  seasonDefaultAppearances?: Partial<Record<AtmosphereSeasonId, AtmosphereDefaultAppearance>>;
  /** Optional admin overrides for each event's recommended default appearance */
  eventDefaultAppearances?: Partial<Record<AtmosphereEventId, AtmosphereDefaultAppearance>>;
  timezone: 'Africa/Lagos';
  coverage: AtmosphereCoverageConfig;
  schedules: AtmosphereScheduleEntry[];
  updatedAt: string;
  updatedBy?: string;
}

export interface ResolvedAtmosphereState {
  active: boolean;
  season: AtmosphereSeasonId;
  event: AtmosphereEventId;
  intensity: AtmosphereIntensity;
  /** Recommended default site-wide appearance for users on Automatic mode ('auto' falls back to device preference) */
  recommendedAppearance: AtmosphereDefaultAppearance;
  source: 'disabled' | 'emergency_disable' | 'manual' | 'schedule';
  matchedScheduleId: string | null;
  matchedScheduleLabel: string | null;
}

export interface ScheduleOverlapWarning {
  entryAId: string;
  entryBId: string;
  message: string;
}

export interface AtmosphereRenderBudgets {
  particleScale: number;
  maxParticles: number;
  maxFoliageAnchors: number;
  enable3DBeachBall: boolean;
  targetFps: number;
  maxDpr: number;
}

export const ATMOSPHERE_SEASONS: Array<{
  id: AtmosphereSeasonId;
  label: string;
  defaultAppearance: AtmosphereDefaultAppearance;
  appearanceReason: string;
  description: string;
}> = [
  {
    id: 'none',
    label: 'None (Normal)',
    defaultAppearance: 'auto',
    appearanceReason: 'Follows each visitor’s device colour theme when no seasonal atmosphere is active.',
    description: 'Standard Jaystarbliss appearance with no seasonal overlay.',
  },
  {
    id: 'winter',
    label: 'Winter',
    defaultAppearance: 'dark',
    appearanceReason: 'White falling snow, snow crests, and drifting flakes stand out crisply against a dark surface.',
    description: 'Soft falling snow, heading & card snow crests, rolling snowballs, and gentle melting drifts.',
  },
  {
    id: 'spring',
    label: 'Spring',
    defaultAppearance: 'light',
    appearanceReason: 'A bright, airy appearance complements sprouting foliage, pastel blossoms, and butterflies.',
    description: 'Animated sprouting stems, unfolding leaves, blooming garden flowers, drifting petals, and butterflies.',
  },
  {
    id: 'summer',
    label: 'Summer',
    defaultAppearance: 'light',
    appearanceReason: 'Warm sunlit rays and summer greenery feel vibrant and crisp in Light Mode.',
    description: 'Warm sunlit rays, swaying summer grass & shrubs, gentle shimmer, and a procedural 3D beach ball.',
  },
  {
    id: 'autumn',
    label: 'Autumn',
    defaultAppearance: 'dark',
    appearanceReason: 'Deep evening surfaces highlight warm amber twilight, copper, and burgundy maple leaves.',
    description: 'Drifting Canadian maple leaves in burnt orange, copper, and burgundy with soft amber twilight.',
  },
];

export const ATMOSPHERE_EVENTS: Array<{
  id: AtmosphereEventId;
  label: string;
  defaultAppearance: AtmosphereDefaultAppearance;
  appearanceReason: string;
  lunarVariable?: boolean;
  description: string;
}> = [
  {
    id: 'none',
    label: 'None',
    defaultAppearance: 'auto',
    appearanceReason: 'Defers to the active season or device theme.',
    description: 'No special event visual motifs.',
  },
  {
    id: 'christmas',
    label: 'Christmas',
    defaultAppearance: 'dark',
    appearanceReason: 'White falling snow, pine accents, and glowing fairy lights shine vividly against a dark backdrop.',
    description: 'Pine sprigs, ornaments, bells, and warm fairy light twinkles.',
  },
  {
    id: 'new_year',
    label: 'New Year',
    defaultAppearance: 'dark',
    appearanceReason: 'A night-sky dark appearance complements fireworks bursts and festive sparkles.',
    description: 'Festive sparkles, distant fireworks bursts, and celebratory ribbons.',
  },
  {
    id: 'valentines_day',
    label: "Valentine's Day",
    defaultAppearance: 'light',
    appearanceReason: 'A warm, bright appearance complements rose petals, soft heart motes, and blush silk ribbons.',
    description: 'Soft rose petals, delicate heart motes, and blush silk ribbons.',
  },
  {
    id: 'easter',
    label: 'Easter',
    defaultAppearance: 'light',
    appearanceReason: 'A brighter, softer appearance complements white lilies, spring blossoms, and pastel accents.',
    description: 'White lilies, spring blossoms, fluttering butterflies, and pastel egg accents.',
  },
  {
    id: 'ramadan_kareem',
    label: 'Ramadan Kareem',
    defaultAppearance: 'dark',
    appearanceReason: 'A deeper evening appearance complements glowing lanterns, crescents, and twinkling stars.',
    lunarVariable: true,
    description: 'Swinging glowing lanterns, crescents, twinkling stars, and geometric arch accents (schedule dates manually each lunar year).',
  },
  {
    id: 'eid_mubarak',
    label: 'Eid Mubarak',
    defaultAppearance: 'light',
    appearanceReason: 'A bright, celebratory daylight appearance complements festive golden accents and crescents.',
    lunarVariable: true,
    description: 'Celebratory golden lanterns, crescents, sparkles, and geometric arch accents (schedule dates manually each lunar year).',
  },
  {
    id: 'mothers_day',
    label: "Mother's Day",
    defaultAppearance: 'light',
    appearanceReason: 'A soft, bright appearance complements blooming roses, carnations, peonies, and drifting petals.',
    description: 'Blooming roses, carnations, peonies, and soft drifting petals.',
  },
  {
    id: 'fathers_day',
    label: "Father's Day",
    defaultAppearance: 'light',
    appearanceReason: 'A crisp, clean light canvas complements paper gliders, compass motifs, and geometric lines.',
    description: 'Clean paper gliders, minimalist compass motifs, and crisp geometric lines.',
  },
  {
    id: 'boys_day',
    label: "Boys' Day",
    defaultAppearance: 'light',
    appearanceReason: 'A bright, energetic daylight appearance complements colourful kites, paper planes, and stars.',
    description: 'Colourful paper planes, kites, playful toy rockets, and bright stars.',
  },
];

const VALID_SEASONS = new Set<AtmosphereSeasonId>(['none', 'winter', 'spring', 'summer', 'autumn']);
const VALID_EVENTS = new Set<AtmosphereEventId>([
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
const VALID_INTENSITIES = new Set<AtmosphereIntensity>(['subtle', 'standard', 'expressive']);
const VALID_APPEARANCES = new Set<AtmosphereDefaultAppearance>(['auto', 'light', 'dark']);

export function getBuiltinSeasonAppearance(season: AtmosphereSeasonId): AtmosphereDefaultAppearance {
  return ATMOSPHERE_SEASONS.find((s) => s.id === season)?.defaultAppearance || 'auto';
}

export function getBuiltinEventAppearance(event: AtmosphereEventId): AtmosphereDefaultAppearance {
  return ATMOSPHERE_EVENTS.find((e) => e.id === event)?.defaultAppearance || 'auto';
}

export function getConfiguredSeasonAppearance(
  season: AtmosphereSeasonId,
  config?: Pick<AtmosphereConfig, 'seasonDefaultAppearances'> | null
): AtmosphereDefaultAppearance {
  if (season === 'none') return 'auto';
  const override = config?.seasonDefaultAppearances?.[season];
  if (override && VALID_APPEARANCES.has(override)) {
    return override;
  }
  return getBuiltinSeasonAppearance(season);
}

export function getConfiguredEventAppearance(
  event: AtmosphereEventId,
  config?: Pick<AtmosphereConfig, 'eventDefaultAppearances'> | null
): AtmosphereDefaultAppearance {
  if (event === 'none') return 'auto';
  const override = config?.eventDefaultAppearances?.[event];
  if (override && VALID_APPEARANCES.has(override)) {
    return override;
  }
  return getBuiltinEventAppearance(event);
}

export function resolveAtmosphereRecommendedAppearance(params: {
  active: boolean;
  season: AtmosphereSeasonId;
  event: AtmosphereEventId;
  override?: AtmosphereDefaultAppearance;
  config?: Pick<AtmosphereConfig, 'seasonDefaultAppearances' | 'eventDefaultAppearances'> | null;
}): AtmosphereDefaultAppearance {
  if (!params.active) return 'auto';
  if (params.override === 'light' || params.override === 'dark') {
    return params.override;
  }
  if (params.event !== 'none') {
    const eventAppearance = getConfiguredEventAppearance(params.event, params.config);
    if (eventAppearance === 'light' || eventAppearance === 'dark') {
      return eventAppearance;
    }
  }
  if (params.season !== 'none') {
    const seasonAppearance = getConfiguredSeasonAppearance(params.season, params.config);
    if (seasonAppearance === 'light' || seasonAppearance === 'dark') {
      return seasonAppearance;
    }
  }
  return 'auto';
}

export function getActiveAtmosphereThemeLabel(resolved: Pick<ResolvedAtmosphereState, 'active' | 'season' | 'event' | 'matchedScheduleLabel'>): string | null {
  if (!resolved.active) return null;
  if (resolved.event !== 'none') {
    const ev = ATMOSPHERE_EVENTS.find((e) => e.id === resolved.event);
    if (ev) return ev.label;
  }
  if (resolved.season !== 'none') {
    const sn = ATMOSPHERE_SEASONS.find((s) => s.id === resolved.season);
    if (sn) return sn.label;
  }
  return resolved.matchedScheduleLabel || null;
}

export const DEFAULT_ATMOSPHERE_CONFIG: AtmosphereConfig = {
  enabled: false,
  emergencyDisable: false,
  manualOverridePriority: true,
  activeSeason: 'none',
  activeEvent: 'none',
  intensity: 'subtle',
  defaultAppearance: 'auto',
  seasonDefaultAppearances: {},
  eventDefaultAppearances: {},
  timezone: 'Africa/Lagos',
  coverage: {
    publicWebsite: true,
    studentPortal: true,
    parentPortal: true,
    tutorPortal: true,
    adminPortal: false,
    codingLabGameplay: false,
    disableInAdminSettings: true,
  },
  schedules: [],
  updatedAt: '',
};

export function sanitizeAtmosphereConfig(raw: unknown, updatedBy?: string): AtmosphereConfig {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const rawCoverage = input.coverage && typeof input.coverage === 'object' ? input.coverage : {};

  const activeSeason: AtmosphereSeasonId = VALID_SEASONS.has(input.activeSeason)
    ? input.activeSeason
    : 'none';
  const activeEvent: AtmosphereEventId = VALID_EVENTS.has(input.activeEvent)
    ? input.activeEvent
    : 'none';
  const intensity: AtmosphereIntensity = VALID_INTENSITIES.has(input.intensity)
    ? input.intensity
    : 'subtle';
  const defaultAppearance: AtmosphereDefaultAppearance = VALID_APPEARANCES.has(input.defaultAppearance)
    ? input.defaultAppearance
    : 'auto';

  const seasonDefaultAppearances: Partial<Record<AtmosphereSeasonId, AtmosphereDefaultAppearance>> = {};
  if (input.seasonDefaultAppearances && typeof input.seasonDefaultAppearances === 'object') {
    for (const [k, v] of Object.entries(input.seasonDefaultAppearances)) {
      if (k !== 'none' && VALID_SEASONS.has(k as AtmosphereSeasonId) && VALID_APPEARANCES.has(v as AtmosphereDefaultAppearance)) {
        seasonDefaultAppearances[k as AtmosphereSeasonId] = v as AtmosphereDefaultAppearance;
      }
    }
  }

  const eventDefaultAppearances: Partial<Record<AtmosphereEventId, AtmosphereDefaultAppearance>> = {};
  if (input.eventDefaultAppearances && typeof input.eventDefaultAppearances === 'object') {
    for (const [k, v] of Object.entries(input.eventDefaultAppearances)) {
      if (k !== 'none' && VALID_EVENTS.has(k as AtmosphereEventId) && VALID_APPEARANCES.has(v as AtmosphereDefaultAppearance)) {
        eventDefaultAppearances[k as AtmosphereEventId] = v as AtmosphereDefaultAppearance;
      }
    }
  }

  const rawSchedules = Array.isArray(input.schedules) ? input.schedules.slice(0, 30) : [];
  const schedules: AtmosphereScheduleEntry[] = rawSchedules
    .filter((s: unknown) => Boolean(s && typeof s === 'object'))
    .map((s: Record<string, any>, idx: number) => ({
      id: String(s.id || `sched_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `sched_${idx + 1}`,
      label: String(s.label || 'Scheduled Atmosphere').trim().slice(0, 80),
      enabled: Boolean(s.enabled),
      season: VALID_SEASONS.has(s.season) ? s.season : 'none',
      event: VALID_EVENTS.has(s.event) ? s.event : 'none',
      intensity: VALID_INTENSITIES.has(s.intensity) ? s.intensity : 'subtle',
      ...(VALID_APPEARANCES.has(s.defaultAppearance) ? { defaultAppearance: s.defaultAppearance as AtmosphereDefaultAppearance } : {}),
      startAt: String(s.startAt || '').trim().slice(0, 40),
      endAt: String(s.endAt || '').trim().slice(0, 40),
      priority: Number.isFinite(Number(s.priority)) ? Math.max(0, Math.min(100, Math.round(Number(s.priority)))) : 10,
    }))
    .filter((s) => Boolean(s.startAt && s.endAt));

  return {
    enabled: Boolean(input.enabled),
    emergencyDisable: Boolean(input.emergencyDisable),
    manualOverridePriority: input.manualOverridePriority !== false,
    activeSeason,
    activeEvent,
    intensity,
    defaultAppearance,
    seasonDefaultAppearances,
    eventDefaultAppearances,
    timezone: 'Africa/Lagos',
    coverage: {
      publicWebsite: rawCoverage.publicWebsite !== false,
      studentPortal: rawCoverage.studentPortal !== false,
      parentPortal: rawCoverage.parentPortal !== false,
      tutorPortal: rawCoverage.tutorPortal !== false,
      adminPortal: Boolean(rawCoverage.adminPortal),
      codingLabGameplay: Boolean(rawCoverage.codingLabGameplay),
      disableInAdminSettings: rawCoverage.disableInAdminSettings !== false,
    },
    schedules,
    updatedAt: typeof input.updatedAt === 'string' && input.updatedAt ? input.updatedAt : new Date().toISOString(),
    ...(updatedBy ? { updatedBy: String(updatedBy).slice(0, 120) } : input.updatedBy ? { updatedBy: String(input.updatedBy).slice(0, 120) } : {}),
  };
}

/**
 * Parses a date or datetime string interpreted in Africa/Lagos (UTC+1, no DST) into UTC epoch ms.
 */
export function parseLagosTimestampMs(raw: string, isEndOfDay = false): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  // Plain YYYY-MM-DD -> Lagos midnight or 23:59:59.999
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const suffix = isEndOfDay ? 'T23:59:59.999+01:00' : 'T00:00:00.000+01:00';
    const ms = Date.parse(`${s}${suffix}`);
    return Number.isFinite(ms) ? ms : null;
  }
  // If string already has timezone offset or Z, parse directly; otherwise assume +01:00 (Africa/Lagos)
  if (/(Z|[+-]\d{2}:\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }
  const normalized = s.includes('T') ? s : s.replace(' ', 'T');
  const ms = Date.parse(`${normalized}+01:00`);
  return Number.isFinite(ms) ? ms : null;
}

export function detectScheduleOverlaps(schedules: AtmosphereScheduleEntry[]): ScheduleOverlapWarning[] {
  const enabled = schedules.filter((s) => s.enabled);
  const warnings: ScheduleOverlapWarning[] = [];

  for (let i = 0; i < enabled.length; i += 1) {
    const a = enabled[i];
    const aStart = parseLagosTimestampMs(a.startAt, false);
    const aEnd = parseLagosTimestampMs(a.endAt, true);
    if (aStart === null || aEnd === null || aEnd < aStart) continue;

    for (let j = i + 1; j < enabled.length; j += 1) {
      const b = enabled[j];
      const bStart = parseLagosTimestampMs(b.startAt, false);
      const bEnd = parseLagosTimestampMs(b.endAt, true);
      if (bStart === null || bEnd === null || bEnd < bStart) continue;

      if (aStart <= bEnd && bStart <= aEnd) {
        warnings.push({
          entryAId: a.id,
          entryBId: b.id,
          message: `"${a.label}" overlaps with "${b.label}". Higher priority wins (tie broken by latest start date).`,
        });
      }
    }
  }
  return warnings;
}

/**
 * Resolves the authoritative live Season, Special Event, and Intensity at a given instant.
 * Precedence:
 * 1. Emergency Global Disable -> always off.
 * 2. Master Enable off -> off.
 * 3. If manualOverridePriority is true and a manual season/event is chosen -> manual wins.
 * 4. Otherwise active matching schedule (in Africa/Lagos) with highest priority wins.
 * 5. Fallback to manual season/event if selected.
 */
export function resolveEffectiveAtmosphere(
  config: AtmosphereConfig,
  nowDate: Date = new Date()
): ResolvedAtmosphereState {
  if (config.emergencyDisable) {
    return {
      active: false,
      season: 'none',
      event: 'none',
      intensity: config.intensity,
      recommendedAppearance: 'auto',
      source: 'emergency_disable',
      matchedScheduleId: null,
      matchedScheduleLabel: null,
    };
  }

  if (!config.enabled) {
    return {
      active: false,
      season: 'none',
      event: 'none',
      intensity: config.intensity,
      recommendedAppearance: 'auto',
      source: 'disabled',
      matchedScheduleId: null,
      matchedScheduleLabel: null,
    };
  }

  const hasManualChoice = config.activeSeason !== 'none' || config.activeEvent !== 'none';
  if (config.manualOverridePriority && hasManualChoice) {
    return {
      active: true,
      season: config.activeSeason,
      event: config.activeEvent,
      intensity: config.intensity,
      recommendedAppearance: resolveAtmosphereRecommendedAppearance({
        active: true,
        season: config.activeSeason,
        event: config.activeEvent,
        override: config.defaultAppearance,
        config,
      }),
      source: 'manual',
      matchedScheduleId: null,
      matchedScheduleLabel: null,
    };
  }

  const nowMs = nowDate.getTime();
  const activeSchedules = (config.schedules || [])
    .filter((s) => s.enabled && (s.season !== 'none' || s.event !== 'none'))
    .map((s) => ({
      entry: s,
      startMs: parseLagosTimestampMs(s.startAt, false),
      endMs: parseLagosTimestampMs(s.endAt, true),
    }))
    .filter(
      (item): item is { entry: AtmosphereScheduleEntry; startMs: number; endMs: number } =>
        item.startMs !== null &&
        item.endMs !== null &&
        item.endMs >= item.startMs &&
        nowMs >= item.startMs &&
        nowMs <= item.endMs
    )
    .sort((a, b) => {
      if (b.entry.priority !== a.entry.priority) return b.entry.priority - a.entry.priority;
      return b.startMs - a.startMs;
    });

  if (activeSchedules.length > 0) {
    const winner = activeSchedules[0].entry;
    return {
      active: true,
      season: winner.season,
      event: winner.event,
      intensity: winner.intensity,
      recommendedAppearance: resolveAtmosphereRecommendedAppearance({
        active: true,
        season: winner.season,
        event: winner.event,
        override: winner.defaultAppearance,
        config,
      }),
      source: 'schedule',
      matchedScheduleId: winner.id,
      matchedScheduleLabel: winner.label,
    };
  }

  if (hasManualChoice) {
    return {
      active: true,
      season: config.activeSeason,
      event: config.activeEvent,
      intensity: config.intensity,
      recommendedAppearance: resolveAtmosphereRecommendedAppearance({
        active: true,
        season: config.activeSeason,
        event: config.activeEvent,
        override: config.defaultAppearance,
        config,
      }),
      source: 'manual',
      matchedScheduleId: null,
      matchedScheduleLabel: null,
    };
  }

  return {
    active: false,
    season: 'none',
    event: 'none',
    intensity: config.intensity,
    recommendedAppearance: 'auto',
    source: 'disabled',
    matchedScheduleId: null,
    matchedScheduleLabel: null,
  };
}

/**
 * Determines whether visual atmosphere effects are allowed on a specific route.
 * Exams, assessments, and critical auth/payment routes are strictly excluded.
 */
export function evaluateAtmosphereRoutePolicy(params: {
  pathname: string;
  coverage: AtmosphereCoverageConfig;
  codingLabOverlayActive?: boolean;
  isLivePreview?: boolean;
}): { allowed: boolean; reason: string } {
  const path = String(params.pathname || '/').trim().toLowerCase();

  if (path.includes('/exam') || path.includes('/assessment') || path.includes('/checkout') || path.includes('/payment')) {
    return { allowed: false, reason: 'critical_assessment_or_payment' };
  }

  if (params.isLivePreview) {
    return { allowed: true, reason: 'admin_live_preview' };
  }

  if (path.startsWith('/admin/settings') && params.coverage.disableInAdminSettings) {
    return { allowed: false, reason: 'admin_settings_disabled' };
  }

  if (params.codingLabOverlayActive || path.startsWith('/coding-lab') || path.startsWith('/coding-game')) {
    return params.coverage.codingLabGameplay
      ? { allowed: true, reason: 'coding_lab_enabled' }
      : { allowed: false, reason: 'coding_lab_disabled' };
  }

  if (path.startsWith('/admin') || path.startsWith('/portal/admin') || path.startsWith('/portal/school-admin')) {
    return params.coverage.adminPortal
      ? { allowed: true, reason: 'admin_portal_enabled' }
      : { allowed: false, reason: 'admin_portal_disabled' };
  }

  if (path.startsWith('/portal/student')) {
    return params.coverage.studentPortal
      ? { allowed: true, reason: 'student_portal_enabled' }
      : { allowed: false, reason: 'student_portal_disabled' };
  }

  if (path.startsWith('/portal/parent')) {
    return params.coverage.parentPortal
      ? { allowed: true, reason: 'parent_portal_enabled' }
      : { allowed: false, reason: 'parent_portal_disabled' };
  }

  if (path.startsWith('/portal/staff') || path.startsWith('/portal/tutor')) {
    return params.coverage.tutorPortal
      ? { allowed: true, reason: 'tutor_portal_enabled' }
      : { allowed: false, reason: 'tutor_portal_disabled' };
  }

  if (path === '/portal' || path === '/login' || path === '/register') {
    return { allowed: false, reason: 'auth_form_excluded' };
  }

  return params.coverage.publicWebsite
    ? { allowed: true, reason: 'public_website_enabled' }
    : { allowed: false, reason: 'public_website_disabled' };
}

export function computeAtmosphereBudgets(params: {
  intensity: AtmosphereIntensity;
  deviceTier: AtmosphereDeviceTier;
  reducedMotion: boolean;
  primary3DActive: boolean;
}): AtmosphereRenderBudgets {
  if (params.reducedMotion) {
    return {
      particleScale: 0.2,
      maxParticles: 16,
      maxFoliageAnchors: 4,
      enable3DBeachBall: false,
      targetFps: 20,
      maxDpr: 1,
    };
  }

  const intensityMult =
    params.intensity === 'expressive' ? 1.45 : params.intensity === 'standard' ? 1.0 : 0.62;
  const tierBase =
    params.deviceTier === 'high' ? 88 : params.deviceTier === 'medium' ? 56 : 32;
  const primary3DScale = params.primary3DActive ? 0.6 : 1.0;

  return {
    particleScale: intensityMult * primary3DScale,
    maxParticles: Math.max(16, Math.round(tierBase * intensityMult * primary3DScale)),
    maxFoliageAnchors:
      params.deviceTier === 'low' ? 6 : params.deviceTier === 'medium' ? 10 : 14,
    enable3DBeachBall: !params.primary3DActive && params.deviceTier !== 'low',
    targetFps: params.primary3DActive ? 30 : params.deviceTier === 'low' ? 36 : 55,
    maxDpr: params.primary3DActive || params.deviceTier === 'low' ? 1 : 1.5,
  };
}
