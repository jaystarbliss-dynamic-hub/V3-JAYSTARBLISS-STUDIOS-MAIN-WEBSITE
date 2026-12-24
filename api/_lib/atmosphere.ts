/**
 * Shared Seasonal & Special Event Atmosphere Configuration, Africa/Lagos Scheduling,
 * Route Coverage, Overlap Detection, and Adaptive Device Quality Rules for Jaystarbliss Studios.
 *
 * Shared cleanly between frontend UI, global atmosphere engine, Netlify backend, and unit tests.
 */

export type AtmosphereSeason = 'none' | 'winter' | 'spring' | 'summer' | 'autumn';

export type AtmosphereEvent =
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

export interface AtmospherePageCoverage {
  publicWebsite: boolean;
  studentPortal: boolean;
  parentPortal: boolean;
  tutorPortal: boolean;
  adminPortal: boolean;
  /** Keep Admin Settings workspace clean while editing unless explicitly enabled */
  disableInAdminSettings: boolean;
  /** Active Coding Lab 3D game & Blockly workspace excluded by default */
  includeCodingLab: boolean;
}

export interface AtmosphereScheduleEntry {
  id: string;
  label: string;
  kind: 'season' | 'event';
  season?: AtmosphereSeason;
  event?: AtmosphereEvent;
  /** ISO-8601 UTC or Africa/Lagos (+01:00) timestamp */
  activeFrom: string;
  /** ISO-8601 UTC or Africa/Lagos (+01:00) timestamp */
  activeUntil: string;
  priority: number;
  enabled: boolean;
  note?: string;
}

export interface AtmosphereConfig {
  atmosphereEnabled: boolean;
  activeSeason: AtmosphereSeason;
  activeEvent: AtmosphereEvent;
  intensity: AtmosphereIntensity;
  pageCoverage: AtmospherePageCoverage;
  reducedMotionDefault: boolean;
  /** Manual administrator selection takes priority over schedules when true */
  manualOverride: boolean;
  scheduleEnabled: boolean;
  schedules: AtmosphereScheduleEntry[];
  timezone: string;
  configurationVersion: number;
  updatedAt?: string;
  updatedBy?: string;
  updatedByEmail?: string;
}

export type AtmosphereRouteZone =
  | 'homepage'
  | 'public'
  | 'student_portal'
  | 'parent_portal'
  | 'tutor_portal'
  | 'school_portal'
  | 'admin_portal'
  | 'admin_settings'
  | 'coding_lab'
  | 'sensitive_workflow';

export const DEFAULT_ATMOSPHERE_TIMEZONE = 'Africa/Lagos';

export const VALID_SEASONS: readonly AtmosphereSeason[] = [
  'none',
  'winter',
  'spring',
  'summer',
  'autumn',
] as const;

export const VALID_EVENTS: readonly AtmosphereEvent[] = [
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
] as const;

export const VALID_INTENSITIES: readonly AtmosphereIntensity[] = [
  'subtle',
  'standard',
  'expressive',
] as const;

export const SEASON_METADATA: Record<
  AtmosphereSeason,
  { label: string; tagline: string; accentHex: string }
> = {
  none: {
    label: 'No Season',
    tagline: 'Standard Jaystarbliss Studios appearance with no seasonal weather.',
    accentHex: '#64748B',
  },
  winter: {
    label: 'Winter',
    tagline: 'Realistic snowfall with letter-contour accumulation, rolling snowballs, avalanches, and bottom melt.',
    accentHex: '#0EA5E9',
  },
  spring: {
    label: 'Spring',
    tagline: 'Organic wildflowers, sunflowers, roses, lilies, shrubs, and gentle butterflies blooming around bases.',
    accentHex: '#10B981',
  },
  summer: {
    label: 'Summer',
    tagline: 'Warm upper sunlight glow, swaying sword & elephant grass patches, and a playful 3D beach ball.',
    accentHex: '#F59E0B',
  },
  autumn: {
    label: 'Autumn',
    tagline: 'Drifting Canadian maple leaves settling on surfaces, withering sprigs, and a refined twilight sky.',
    accentHex: '#EA580C',
  },
};

export const EVENT_METADATA: Record<
  AtmosphereEvent,
  { label: string; tagline: string; accentHex: string; lunarNotice?: boolean }
> = {
  none: {
    label: 'None',
    tagline: 'No special event overlay active.',
    accentHex: '#64748B',
  },
  christmas: {
    label: 'Christmas',
    tagline: 'Evergreen pine sprigs, delicate hanging ornaments, miniature bells, and warm fairy lights.',
    accentHex: '#DC2626',
  },
  new_year: {
    label: 'New Year',
    tagline: 'Quiet distant celebratory fireworks, champagne starlight trails, and subtle metallic glints.',
    accentHex: '#6366F1',
  },
  valentines_day: {
    label: "Valentine's Day",
    tagline: 'Drifting blush & rose petals, delicate heart-bokeh motes, and refined floral corner ribbons.',
    accentHex: '#E11D48',
  },
  easter: {
    label: 'Easter',
    tagline: 'White lilies, soft spring blossoms, fluttering butterflies, sunrise warmth, and delicate pastel accents.',
    accentHex: '#A855F7',
  },
  ramadan_kareem: {
    label: 'Ramadan Kareem',
    tagline: 'Softly swaying brass lanterns, crescent motifs, geometric starlight, and serene evening glow.',
    accentHex: '#0F766E',
    lunarNotice: true,
  },
  eid_mubarak: {
    label: 'Eid Mubarak',
    tagline: 'Celebratory lanterns, graceful geometric arch motifs, crescent accents, and warm starlight.',
    accentHex: '#1D4ED8',
    lunarNotice: true,
  },
  mothers_day: {
    label: "Mother's Day",
    tagline: 'Roses, carnations, and peonies blossoming at corners with soft ribbons and drifting petals.',
    accentHex: '#DB2777',
  },
  fathers_day: {
    label: "Father's Day",
    tagline: 'Soaring origami paper gliders, refined compass motifs, fine geometric accents, and navy/copper warmth.',
    accentHex: '#1E3A8A',
  },
  boys_day: {
    label: "Boys' Day",
    tagline: 'Playful multicoloured paper planes, miniature kites, toy rockets with star trails, and lively shapes.',
    accentHex: '#0284C7',
  },
};

export const DEFAULT_ATMOSPHERE_CONFIG: AtmosphereConfig = {
  atmosphereEnabled: false,
  activeSeason: 'none',
  activeEvent: 'none',
  intensity: 'subtle',
  pageCoverage: {
    publicWebsite: true,
    studentPortal: true,
    parentPortal: true,
    tutorPortal: true,
    adminPortal: true,
    disableInAdminSettings: true,
    includeCodingLab: false,
  },
  reducedMotionDefault: false,
  manualOverride: true,
  scheduleEnabled: false,
  schedules: [],
  timezone: DEFAULT_ATMOSPHERE_TIMEZONE,
  configurationVersion: 1,
};

export function isValidSeason(val: unknown): val is AtmosphereSeason {
  return typeof val === 'string' && (VALID_SEASONS as readonly string[]).includes(val);
}

export function isValidEvent(val: unknown): val is AtmosphereEvent {
  return typeof val === 'string' && (VALID_EVENTS as readonly string[]).includes(val);
}

export function isValidIntensity(val: unknown): val is AtmosphereIntensity {
  return typeof val === 'string' && (VALID_INTENSITIES as readonly string[]).includes(val);
}

function parseIsoMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Sanitizes and normalizes an untrusted or partial AtmosphereConfig payload.
 * Guarantees valid enums, safe strings, bounded schedules, and defaults.
 */
export function sanitizeAtmosphereConfig(raw: unknown): AtmosphereConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawCoverage =
    src.pageCoverage && typeof src.pageCoverage === 'object'
      ? (src.pageCoverage as Record<string, unknown>)
      : {};

  const rawSchedules = Array.isArray(src.schedules) ? src.schedules : [];
  const schedules: AtmosphereScheduleEntry[] = [];
  const seenIds = new Set<string>();

  for (const item of rawSchedules.slice(0, 40)) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const fromMs = parseIsoMs(entry.activeFrom);
    const untilMs = parseIsoMs(entry.activeUntil);
    if (fromMs === null || untilMs === null || untilMs <= fromMs) continue;

    const kind = entry.kind === 'event' ? 'event' : 'season';
    const season = kind === 'season' && isValidSeason(entry.season) ? entry.season : undefined;
    const event = kind === 'event' && isValidEvent(entry.event) ? entry.event : undefined;
    if (kind === 'season' && (!season || season === 'none')) continue;
    if (kind === 'event' && (!event || event === 'none')) continue;

    const rawId = String(entry.id || `sched_${schedules.length + 1}`)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 48);
    const id = rawId && !seenIds.has(rawId) ? rawId : `sched_${schedules.length + 1}`;
    seenIds.add(id);

    const stripControl = (val: string) => {
      let out = '';
      for (let idx = 0; idx < val.length; idx += 1) {
        const code = val.charCodeAt(idx);
        if ((code >= 0 && code <= 31) || code === 127) continue;
        out += val[idx];
      }
      return out;
    };

    schedules.push({
      id,
      label: stripControl(
        String(entry.label || (kind === 'season' ? SEASON_METADATA[season!].label : EVENT_METADATA[event!].label))
      )
        .trim()
        .slice(0, 80),
      kind,
      ...(season ? { season } : {}),
      ...(event ? { event } : {}),
      activeFrom: new Date(fromMs).toISOString(),
      activeUntil: new Date(untilMs).toISOString(),
      priority: Number.isFinite(Number(entry.priority))
        ? Math.max(1, Math.min(100, Math.round(Number(entry.priority))))
        : 10,
      enabled: entry.enabled !== false,
      note: entry.note
        ? stripControl(String(entry.note))
            .trim()
            .slice(0, 160)
        : undefined,
    });
  }

  const tzRaw = String(src.timezone || DEFAULT_ATMOSPHERE_TIMEZONE).trim();
  const timezone = /^[A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?$/.test(tzRaw)
    ? tzRaw
    : DEFAULT_ATMOSPHERE_TIMEZONE;

  return {
    atmosphereEnabled: Boolean(src.atmosphereEnabled),
    activeSeason: isValidSeason(src.activeSeason) ? src.activeSeason : 'none',
    activeEvent: isValidEvent(src.activeEvent) ? src.activeEvent : 'none',
    intensity: isValidIntensity(src.intensity) ? src.intensity : 'subtle',
    pageCoverage: {
      publicWebsite: rawCoverage.publicWebsite !== false,
      studentPortal: rawCoverage.studentPortal !== false,
      parentPortal: rawCoverage.parentPortal !== false,
      tutorPortal: rawCoverage.tutorPortal !== false,
      adminPortal: rawCoverage.adminPortal !== false,
      disableInAdminSettings: rawCoverage.disableInAdminSettings !== false,
      includeCodingLab: rawCoverage.includeCodingLab === true,
    },
    reducedMotionDefault: Boolean(src.reducedMotionDefault),
    manualOverride: src.manualOverride !== false,
    scheduleEnabled: Boolean(src.scheduleEnabled),
    schedules,
    timezone,
    configurationVersion: Math.max(1, Math.round(Number(src.configurationVersion) || 1)),
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : undefined,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy.slice(0, 128) : undefined,
    updatedByEmail:
      typeof src.updatedByEmail === 'string' ? src.updatedByEmail.slice(0, 160) : undefined,
  };
}

export interface ScheduleOverlapWarning {
  kind: 'season' | 'event';
  firstId: string;
  secondId: string;
  winnerId: string;
  message: string;
}

/**
 * Detects overlapping enabled schedules of the same kind ('event' vs 'event', or 'season' vs 'season')
 * and reports which entry takes precedence (higher priority, then later activeFrom, then ID).
 */
export function detectScheduleOverlaps(
  schedules: AtmosphereScheduleEntry[]
): ScheduleOverlapWarning[] {
  const warnings: ScheduleOverlapWarning[] = [];
  const active = schedules.filter((s) => s.enabled);

  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.kind !== b.kind) continue;

      const aStart = Date.parse(a.activeFrom);
      const aEnd = Date.parse(a.activeUntil);
      const bStart = Date.parse(b.activeFrom);
      const bEnd = Date.parse(b.activeUntil);
      if (!Number.isFinite(aStart) || !Number.isFinite(bStart)) continue;

      if (aStart < bEnd && bStart < aEnd) {
        const winner = compareSchedulePrecedence(a, b) <= 0 ? a : b;
        const other = winner.id === a.id ? b : a;
        warnings.push({
          kind: a.kind,
          firstId: a.id,
          secondId: b.id,
          winnerId: winner.id,
          message: `Overlapping ${a.kind} schedules: "${winner.label}" takes precedence over "${other.label}".`,
        });
      }
    }
  }
  return warnings;
}

function compareSchedulePrecedence(a: AtmosphereScheduleEntry, b: AtmosphereScheduleEntry): number {
  if (b.priority !== a.priority) return b.priority - a.priority;
  const startDiff = Date.parse(b.activeFrom) - Date.parse(a.activeFrom);
  if (startDiff !== 0) return startDiff;
  return a.id.localeCompare(b.id);
}

export interface ResolvedAtmosphereState {
  enabled: boolean;
  season: AtmosphereSeason;
  event: AtmosphereEvent;
  intensity: AtmosphereIntensity;
  sourceSeason: 'manual' | 'schedule' | 'none';
  sourceEvent: 'manual' | 'schedule' | 'none';
  activeSeasonSchedule?: AtmosphereScheduleEntry | null;
  activeEventSchedule?: AtmosphereScheduleEntry | null;
}

/**
 * Resolves the effective active season and event at a given timestamp `nowMs`.
 * - Manual administrator override takes priority over scheduled items when `manualOverride` is true.
 * - Independent season schedules and event schedules compose cleanly without overriding each other.
 * - Never activates two unrelated events simultaneously.
 */
export function resolveEffectiveAtmosphere(
  config: AtmosphereConfig,
  nowMs: number = Date.now()
): ResolvedAtmosphereState {
  if (!config.atmosphereEnabled) {
    return {
      enabled: false,
      season: 'none',
      event: 'none',
      intensity: config.intensity,
      sourceSeason: 'none',
      sourceEvent: 'none',
      activeSeasonSchedule: null,
      activeEventSchedule: null,
    };
  }

  let season: AtmosphereSeason = config.activeSeason;
  let event: AtmosphereEvent = config.activeEvent;
  let sourceSeason: 'manual' | 'schedule' | 'none' = season !== 'none' ? 'manual' : 'none';
  let sourceEvent: 'manual' | 'schedule' | 'none' = event !== 'none' ? 'manual' : 'none';
  let activeSeasonSchedule: AtmosphereScheduleEntry | null = null;
  let activeEventSchedule: AtmosphereScheduleEntry | null = null;

  if (config.scheduleEnabled && config.schedules.length > 0) {
    const matchingSeasons = config.schedules
      .filter((s) => {
        if (!s.enabled || s.kind !== 'season' || !s.season || s.season === 'none') return false;
        const start = Date.parse(s.activeFrom);
        const end = Date.parse(s.activeUntil);
        return Number.isFinite(start) && Number.isFinite(end) && nowMs >= start && nowMs < end;
      })
      .sort(compareSchedulePrecedence);

    const matchingEvents = config.schedules
      .filter((s) => {
        if (!s.enabled || s.kind !== 'event' || !s.event || s.event === 'none') return false;
        const start = Date.parse(s.activeFrom);
        const end = Date.parse(s.activeUntil);
        return Number.isFinite(start) && Number.isFinite(end) && nowMs >= start && nowMs < end;
      })
      .sort(compareSchedulePrecedence);

    if (matchingSeasons.length > 0 && (!config.manualOverride || season === 'none')) {
      activeSeasonSchedule = matchingSeasons[0];
      season = activeSeasonSchedule.season!;
      sourceSeason = 'schedule';
    }

    if (matchingEvents.length > 0 && (!config.manualOverride || event === 'none')) {
      activeEventSchedule = matchingEvents[0];
      event = activeEventSchedule.event!;
      sourceEvent = 'schedule';
    }
  }

  return {
    enabled: season !== 'none' || event !== 'none',
    season,
    event,
    intensity: config.intensity,
    sourceSeason,
    sourceEvent,
    activeSeasonSchedule,
    activeEventSchedule,
  };
}

/**
 * Classifies a React Router pathname into its atmosphere coverage zone.
 */
export function classifyAtmosphereRouteZone(pathname: string): AtmosphereRouteZone {
  const path = String(pathname || '/').toLowerCase();

  if (path === '/' || path === '') return 'homepage';

  // Active Coding Lab & coding game canvas routes
  if (
    path === '/coding-lab' ||
    path.startsWith('/coding-lab/') ||
    path === '/coding-game' ||
    path.startsWith('/coding-game/') ||
    path.includes('/coding-lab')
  ) {
    return 'coding_lab';
  }

  // Sensitive workflows: authentication, registration, live exams, payments
  if (
    path === '/portal' ||
    path === '/login' ||
    path === '/register' ||
    path.startsWith('/portal/student/exams/') ||
    path.includes('/billing') ||
    path.includes('/privacy-request')
  ) {
    return 'sensitive_workflow';
  }

  if (path === '/admin/settings' || path.startsWith('/admin/settings/')) {
    return 'admin_settings';
  }
  if (path.startsWith('/admin')) {
    return 'admin_portal';
  }
  if (path.startsWith('/portal/student')) {
    return 'student_portal';
  }
  if (path.startsWith('/portal/parent')) {
    return 'parent_portal';
  }
  if (path.startsWith('/portal/staff') || path.startsWith('/portal/tutor')) {
    return 'tutor_portal';
  }
  if (path.startsWith('/portal/school')) {
    return 'school_portal';
  }

  return 'public';
}

/**
 * Determines whether the atmosphere layer should mount on a given route, and returns
 * a route-aware visual density multiplier (richest on homepage, restrained on portals & sensitive screens).
 */
export function evaluateAtmosphereRoutePolicy(
  config: AtmosphereConfig,
  pathname: string,
  isPreviewActive = false
): {
  allowed: boolean;
  zone: AtmosphereRouteZone;
  densityScale: number;
  allowTwilight: boolean;
  allowInteractive3D: boolean;
} {
  const zone = classifyAtmosphereRouteZone(pathname);
  const cov = config.pageCoverage;

  if (zone === 'coding_lab') {
    return {
      allowed: Boolean(cov.includeCodingLab),
      zone,
      densityScale: 0.45,
      allowTwilight: false,
      allowInteractive3D: false,
    };
  }

  if (zone === 'admin_settings') {
    // Allow preview inside Admin Settings when the admin explicitly clicks Live Preview,
    // otherwise honor `disableInAdminSettings` so editing stays distraction-free.
    const allowed = isPreviewActive ? true : cov.adminPortal && !cov.disableInAdminSettings;
    return {
      allowed,
      zone,
      densityScale: isPreviewActive ? 0.85 : 0.4,
      allowTwilight: isPreviewActive,
      allowInteractive3D: isPreviewActive,
    };
  }

  if (zone === 'sensitive_workflow') {
    const baseAllowed = pathname.toLowerCase().startsWith('/portal/student/exams/')
      ? false
      : cov.publicWebsite;
    return {
      allowed: baseAllowed,
      zone,
      densityScale: 0.35,
      allowTwilight: false,
      allowInteractive3D: false,
    };
  }

  if (zone === 'homepage') {
    return {
      allowed: cov.publicWebsite,
      zone,
      densityScale: 1.0,
      allowTwilight: true,
      allowInteractive3D: true,
    };
  }

  if (zone === 'public') {
    return {
      allowed: cov.publicWebsite,
      zone,
      densityScale: 0.85,
      allowTwilight: true,
      allowInteractive3D: true,
    };
  }

  if (zone === 'student_portal' || zone === 'school_portal') {
    return {
      allowed: cov.studentPortal,
      zone,
      densityScale: 0.58,
      allowTwilight: false,
      allowInteractive3D: false,
    };
  }

  if (zone === 'parent_portal') {
    return {
      allowed: cov.parentPortal,
      zone,
      densityScale: 0.55,
      allowTwilight: false,
      allowInteractive3D: false,
    };
  }

  if (zone === 'tutor_portal') {
    return {
      allowed: cov.tutorPortal,
      zone,
      densityScale: 0.55,
      allowTwilight: false,
      allowInteractive3D: false,
    };
  }

  // admin_portal
  return {
    allowed: cov.adminPortal,
    zone,
    densityScale: 0.48,
    allowTwilight: false,
    allowInteractive3D: false,
  };
}

/**
 * Computes coordinated particle & visual density budgets across Season + Event compositing
 * while respecting intensity and adaptive device hardware tier.
 */
export function computeAtmosphereBudgets(params: {
  season: AtmosphereSeason;
  event: AtmosphereEvent;
  intensity: AtmosphereIntensity;
  deviceTier: AtmosphereDeviceTier;
  routeDensityScale: number;
  reducedMotion: boolean;
}): {
  maxSnowParticles: number;
  maxLeaves: number;
  maxEventParticles: number;
  maxSurfaceAccumulators: number;
  enableGlyphSampling: boolean;
  enableBeachBall3D: boolean;
  intensityMultiplier: number;
} {
  if (params.reducedMotion) {
    return {
      maxSnowParticles: 0,
      maxLeaves: 0,
      maxEventParticles: 0,
      maxSurfaceAccumulators: 12,
      enableGlyphSampling: true,
      enableBeachBall3D: false,
      intensityMultiplier: 0.4,
    };
  }

  const intensityMul =
    params.intensity === 'expressive' ? 1.45 : params.intensity === 'standard' ? 1.0 : 0.65;
  const tierMul =
    params.deviceTier === 'high' ? 1.0 : params.deviceTier === 'medium' ? 0.7 : 0.42;

  // When both a season and an event are active, gently scale each down so combined visuals stay balanced
  const compositeShare = params.season !== 'none' && params.event !== 'none' ? 0.82 : 1.0;
  const combined = intensityMul * tierMul * Math.max(0.25, params.routeDensityScale) * compositeShare;

  return {
    maxSnowParticles: Math.max(24, Math.min(220, Math.round(135 * combined))),
    maxLeaves: Math.max(10, Math.min(72, Math.round(40 * combined))),
    maxEventParticles: Math.max(10, Math.min(80, Math.round(44 * combined))),
    maxSurfaceAccumulators: params.deviceTier === 'low' ? 10 : params.deviceTier === 'medium' ? 18 : 28,
    enableGlyphSampling: params.deviceTier !== 'low',
    enableBeachBall3D: params.season === 'summer' && params.deviceTier !== 'low',
    intensityMultiplier: intensityMul * params.routeDensityScale,
  };
}

/**
 * Formats an ISO timestamp for clear admin review in Africa/Lagos (or configured) timezone.
 */
export function formatAtmosphereTimestamp(
  iso: string,
  timezone: string = DEFAULT_ATMOSPHERE_TIMEZONE
): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Invalid date';
  try {
    return new Intl.DateTimeFormat('en-NG', {
      timeZone: timezone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toUTCString();
  }
}
