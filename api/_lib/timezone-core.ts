/**
 * Authoritative IANA Time-Zone & Event-Time Engine
 *
 * Shared pure module used across Netlify Functions, Firestore services,
 * React dashboards, calendars, live classrooms, notifications, and tests.
 *
 * Design guarantees:
 *  - Zero external dependencies: uses native ICU/IANA `Intl.DateTimeFormat`
 *    and `Intl.supportedValuesOf('timeZone')` available in Node 22+ and modern browsers.
 *  - Never hardcodes country UTC offsets or relies on ambiguous abbreviations (GMT/EST/PST/CET).
 *  - Canonical resolution order:
 *      1. Admin-enforced policy (only if explicitly enabled and visible)
 *      2. User explicitly saved IANA time zone
 *      3. Admin-assigned default IANA time zone for user
 *      4. Browser-detected IANA time zone (when appropriate)
 *      5. Organisation default (`Africa/Lagos`)
 *  - Deterministic DST policy:
 *      - Spring-forward nonexistent local time (gap): `GAP_SHIFTED_FORWARD`
 *        (advances by the DST jump amount, matching IANA/Temporal `compatible` disambiguation).
 *      - Fall-back ambiguous local time (overlap): `OVERLAP_EARLIER`
 *        (selects the earlier/first occurrence, e.g., BST before GMT / EDT before EST).
 *  - Legacy schedule compatibility:
 *      - Any record missing `scheduleTimeZone` / `startAt` / `endAt` is deterministically
 *        interpreted in `Africa/Lagos` (never the viewer's browser time zone).
 */

export const ORG_DEFAULT_TIME_ZONE = 'Africa/Lagos';

export type TimeZoneResolutionSource =
  | 'ADMIN_ENFORCED'
  | 'USER_SAVED'
  | 'ADMIN_DEFAULT'
  | 'BROWSER_DETECTED'
  | 'ORG_DEFAULT';

export type TimeZoneSource = TimeZoneResolutionSource;

export type DstAdjustmentKind = 'NONE' | 'GAP_SHIFTED_FORWARD' | 'OVERLAP_EARLIER';

export interface EffectiveTimeZoneResolution {
  timeZone: string;
  source: TimeZoneResolutionSource;
  canUserOverride: boolean;
  policyNotice?: string;
}

export interface TimeZoneOption {
  id: string;
  value: string;
  label: string;
  region: string;
  city: string;
  offsetLabel: string;
  offsetMinutes: number;
  searchText: string;
}

export interface ZonedWallClockResolution {
  instant: Date;
  utcMs: number;
  iso: string;
  timeZone: string;
  requestedDateKey: string;
  requestedTime24: string;
  resolvedDateKey: string;
  resolvedTime24: string;
  offsetMinutes: number;
  dstAdjustment: DstAdjustmentKind;
}

export interface ZonedInstantParts {
  timeZone: string;
  utcMs: number;
  iso: string;
  dateKey: string; // YYYY-MM-DD in target timeZone
  time24: string; // HH:mm in target timeZone
  time12: string; // h:mm AM/PM in target timeZone
  hour: number;
  minute: number;
  second: number;
  minutesSinceMidnight: number;
  dayOfWeek: string; // Monday..Sunday
  dayOfWeekShort: string; // Mon..Sun
  dayOfWeekIndex: number; // 0=Sunday..6=Saturday
  formattedDate: string; // e.g. "Mon, 23 Mar 2026"
  formattedDateLong: string; // e.g. "Monday, 23 March 2026"
  shortZoneName: string; // e.g. "WAT", "BST", "EDT", "GMT+1"
  offsetMinutes: number;
  offsetLabel: string; // e.g. "UTC+01:00"
}

export interface ResolvedScheduleInstants {
  startAt: Date | null;
  endAt: Date | null;
  startAtMs: number | null;
  endAtMs: number | null;
  startAtIso: string | null;
  endAtIso: string | null;
  scheduleTimeZone: string;
  isLegacyInferredTimeZone: boolean;
  usedExplicitInstants: boolean;
  durationMinutes: number;
  dstAdjustment: DstAdjustmentKind;
  sourceDateKey: string;
  sourceStartTime: string;
  sourceEndTime: string;
}

export interface ViewerScheduleTimeProjection {
  viewerTimeZone: string;
  scheduleTimeZone: string;
  sourceTimeZone: string;
  startAtIso: string | null;
  endAtIso: string | null;
  displayDate: string;
  displayEndDate: string;
  displayDayOfWeek: string;
  displayDayOfWeekShort: string;
  displayStartTime: string; // HH:mm in viewer TZ
  displayEndTime: string; // HH:mm in viewer TZ
  displayStartTime12: string; // h:mm AM/PM in viewer TZ
  displayEndTime12: string; // h:mm AM/PM in viewer TZ
  displayTimeRange12: string; // "3:00 PM – 4:00 PM"
  displayFormattedDate: string;
  displayFormattedDateLong: string;
  displayTimeZoneAbbr: string;
  displayOffsetLabel: string;
  sourceFormattedDate: string;
  sourceTimeRange12: string;
  sourceTimeZoneAbbr: string;
  dateDiffersFromSource: boolean;
  crossesMidnightInViewer: boolean;
  differsFromSourceTimeZone: boolean;
}

export type ProjectedScheduleTime = ViewerScheduleTimeProjection;

const DISALLOWED_TIMEZONE_ABBREVIATIONS = new Set([
  'GMT',
  'EST',
  'EDT',
  'CST',
  'CDT',
  'MST',
  'MDT',
  'PST',
  'PDT',
  'CET',
  'CEST',
  'EET',
  'EEST',
  'WET',
  'WEST',
  'WAT',
  'CAT',
  'EAT',
  'BST',
  'IST',
  'JST',
  'KST',
  'AEST',
  'AEDT',
  'ACST',
  'AWST',
  'AST',
  'ADT',
  'HST',
  'AKST',
  'AKDT',
  'NZST',
  'NZDT',
  'SGT',
  'HKT',
  'GST',
  'PKT',
  'MSK',
]);

export const PRIORITY_IANA_TIME_ZONES: readonly string[] = [
  'Africa/Lagos',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Africa/Accra',
  'Africa/Johannesburg',
  'Africa/Nairobi',
  'Africa/Cairo',
  'Pacific/Auckland',
  'UTC',
];

const WEEKDAY_NAMES_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_NAMES_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getCachedFormatter(
  cacheKey: string,
  locale: string,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  let fmt = formatterCache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    formatterCache.set(cacheKey, fmt);
  }
  return fmt;
}

/**
 * Validates that a value is a canonical IANA time-zone identifier
 * (e.g., `Africa/Lagos`, `Europe/London`, `America/New_York`, `UTC`).
 * Rejects ambiguous abbreviations such as `GMT`, `EST`, `PST`, `CET`, `WAT`, `BST`.
 */
export function isValidIanaTimeZone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (DISALLOWED_TIMEZONE_ABBREVIATIONS.has(trimmed.toUpperCase())) return false;
  // Require Area/Location format or canonical UTC
  if (trimmed !== 'UTC' && !trimmed.includes('/')) return false;
  if (/^[+-]\d/.test(trimmed) || /^UTC[+-]/i.test(trimmed) || /^GMT[+-]/i.test(trimmed)) {
    return false;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function normalizeIanaTimeZone(
  value: unknown,
  fallback: string = ORG_DEFAULT_TIME_ZONE
): string {
  if (isValidIanaTimeZone(value)) return value.trim();
  return isValidIanaTimeZone(fallback) ? fallback : ORG_DEFAULT_TIME_ZONE;
}

/**
 * Detects the current browser/runtime IANA time zone using `Intl` only
 * (never requests GPS or location permissions).
 */
export function detectBrowserTimeZone(): string | null {
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidIanaTimeZone(detected) ? detected : null;
  } catch {
    return null;
  }
}

/**
 * Canonical time-zone resolution precedence:
 * 1. Explicit administrator-enforced policy (only when adminEnforcedTimeZone === true)
 * 2. User explicitly saved IANA time zone
 * 3. Administrator-assigned default IANA time zone for user
 * 4. Browser-detected IANA time zone (where appropriate)
 * 5. Organisation default (`Africa/Lagos`)
 */
export function resolveEffectiveTimeZone(input: {
  userTimeZone?: string | null;
  adminAssignedTimeZone?: string | null;
  adminEnforcedTimeZone?: string | boolean | null;
  browserTimeZone?: string | null;
  orgDefaultTimeZone?: string | null;
  allowBrowserFallback?: boolean;
}): EffectiveTimeZoneResolution {
  const orgDefault = normalizeIanaTimeZone(input.orgDefaultTimeZone, ORG_DEFAULT_TIME_ZONE);
  const adminAssigned = isValidIanaTimeZone(input.adminAssignedTimeZone)
    ? input.adminAssignedTimeZone.trim()
    : null;
  const adminEnforcedZone = isValidIanaTimeZone(input.adminEnforcedTimeZone)
    ? String(input.adminEnforcedTimeZone).trim()
    : input.adminEnforcedTimeZone === true && adminAssigned
      ? adminAssigned
      : null;
  const userSaved = isValidIanaTimeZone(input.userTimeZone) ? input.userTimeZone.trim() : null;
  const browserTz =
    input.allowBrowserFallback === false
      ? null
      : isValidIanaTimeZone(input.browserTimeZone)
        ? input.browserTimeZone.trim()
        : null;

  if (adminEnforcedZone) {
    return {
      timeZone: adminEnforcedZone,
      source: 'ADMIN_ENFORCED',
      canUserOverride: false,
      policyNotice: `Enforced by administrator policy (${adminEnforcedZone}). Contact your administrator to request a change.`,
    };
  }

  if (userSaved) {
    return {
      timeZone: userSaved,
      source: 'USER_SAVED',
      canUserOverride: true,
    };
  }

  if (adminAssigned) {
    return {
      timeZone: adminAssigned,
      source: 'ADMIN_DEFAULT',
      canUserOverride: true,
    };
  }

  if (browserTz) {
    return {
      timeZone: browserTz,
      source: 'BROWSER_DETECTED',
      canUserOverride: true,
    };
  }

  return {
    timeZone: orgDefault,
    source: 'ORG_DEFAULT',
    canUserOverride: true,
  };
}

export function formatUtcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(offsetMinutes));
  const hours = String(Math.floor(abs / 60)).padStart(2, '0');
  const mins = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hours}:${mins}`;
}

export function formatTime24To12(time24: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(time24 || '').trim());
  if (!match) return String(time24 || '').trim() || '—';
  const h = Number(match[1]);
  const m = match[2];
  if (!Number.isFinite(h)) return time24;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${period}`;
}

interface RawZonedComponents {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekdayShort: string;
  shortZoneName: string;
}

function extractRawZonedComponents(utcMs: number, timeZone: string): RawZonedComponents {
  const tz = normalizeIanaTimeZone(timeZone);
  const fmt = getCachedFormatter(`parts:${tz}`, 'en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
    timeZoneName: 'short',
  });

  const parts = fmt.formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  let hour = Number(map.hour ?? 0);
  if (hour === 24) hour = 0;

  return {
    year: Number(map.year ?? 1970),
    month: Number(map.month ?? 1),
    day: Number(map.day ?? 1),
    hour,
    minute: Number(map.minute ?? 0),
    second: Number(map.second ?? 0),
    weekdayShort: map.weekday || 'Mon',
    shortZoneName: map.timeZoneName || tz,
  };
}

/**
 * Computes the exact UTC offset in minutes for an IANA time zone at a given UTC timestamp.
 * Handles positive/negative offsets, DST transitions, and half-hour / 45-minute zones
 * (e.g., `Asia/Kolkata` +330, `Asia/Kathmandu` +345, `America/St_Johns` -210/-150).
 */
export function getTimeZoneOffsetMinutesAtInstant(utcMs: number, timeZone: string): number {
  const truncatedSecMs = Math.floor(utcMs / 1000) * 1000;
  const c = extractRawZonedComponents(truncatedSecMs, timeZone);
  const zonedAsUtcMs = Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second);
  return Math.round((zonedAsUtcMs - truncatedSecMs) / 60_000);
}

/**
 * Parses a Firestore Timestamp, Date, ISO string, or epoch milliseconds into a valid `Date`.
 */
export function parseInstantLike(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Reject bare date-only strings here so callers do not accidentally treat YYYY-MM-DD as UTC midnight
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
    const d = new Date(trimmed);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        return d instanceof Date && Number.isFinite(d.getTime()) ? d : null;
      } catch {
        return null;
      }
    }
    const seconds =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
          ? obj._seconds
          : null;
    if (seconds !== null && Number.isFinite(seconds)) {
      const nanos =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
            ? obj._nanoseconds
            : 0;
      const d = new Date(seconds * 1000 + Math.floor(nanos / 1_000_000));
      return Number.isFinite(d.getTime()) ? d : null;
    }
  }
  return null;
}

/**
 * Converts a local wall-clock date (`YYYY-MM-DD`) and time (`HH:mm`) in an IANA time zone
 * into an exact UTC `Date` instant with deterministic DST gap/overlap handling.
 */
export function zonedWallClockToInstant(
  dateKey: string,
  time24: string,
  timeZone: string
): ZonedWallClockResolution | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(time24 || '').trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] || 0);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  // Verify calendar date actually exists (e.g., reject 2026-02-30)
  const checkDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() + 1 !== month ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const tz = normalizeIanaTimeZone(timeZone);
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);

  const matchesTarget = (utcMs: number): boolean => {
    const c = extractRawZonedComponents(utcMs, tz);
    return (
      c.year === year &&
      c.month === month &&
      c.day === day &&
      c.hour === hour &&
      c.minute === minute
    );
  };

  // Probe offsets centered around the approximate UTC instant (not naive UTC)
  // so every global offset from UTC-12 to UTC+14 brackets DST transitions cleanly.
  const approxOffset = getTimeZoneOffsetMinutesAtInstant(naiveUtcMs, tz);
  const approxUtcMs = naiveUtcMs - approxOffset * 60_000;
  const offBefore = getTimeZoneOffsetMinutesAtInstant(approxUtcMs - 4 * 3_600_000, tz);
  const offAfter = getTimeZoneOffsetMinutesAtInstant(approxUtcMs + 4 * 3_600_000, tz);

  const candBeforeMs = naiveUtcMs - offBefore * 60_000;
  const candAfterMs = naiveUtcMs - offAfter * 60_000;

  const matchBefore = matchesTarget(candBeforeMs);
  const matchAfter = matchesTarget(candAfterMs);

  let chosenMs: number;
  let dstAdjustment: DstAdjustmentKind = 'NONE';

  if (matchBefore && matchAfter) {
    if (candBeforeMs !== candAfterMs) {
      // Fall-back ambiguous overlap: deterministically select the earlier occurrence
      chosenMs = Math.min(candBeforeMs, candAfterMs);
      dstAdjustment = 'OVERLAP_EARLIER';
    } else {
      chosenMs = candBeforeMs;
    }
  } else if (matchBefore) {
    chosenMs = candBeforeMs;
  } else if (matchAfter) {
    chosenMs = candAfterMs;
  } else {
    // Also check iterative convergence once in case transition was unusual
    const offMid = getTimeZoneOffsetMinutesAtInstant(candBeforeMs, tz);
    const candMidMs = naiveUtcMs - offMid * 60_000;
    if (matchesTarget(candMidMs)) {
      chosenMs = candMidMs;
    } else {
      // Spring-forward nonexistent gap: deterministically advance by the gap using pre-transition offset
      // (standard Temporal "compatible" / Luxon behavior — e.g., 01:30 London spring-forward -> 02:30 BST)
      chosenMs = candBeforeMs;
      dstAdjustment = 'GAP_SHIFTED_FORWARD';
    }
  }

  const resolvedParts = extractRawZonedComponents(chosenMs, tz);
  const resolvedOffset = getTimeZoneOffsetMinutesAtInstant(chosenMs, tz);
  const resolvedDateKey = `${String(resolvedParts.year).padStart(4, '0')}-${String(resolvedParts.month).padStart(2, '0')}-${String(resolvedParts.day).padStart(2, '0')}`;
  const resolvedTime24 = `${String(resolvedParts.hour).padStart(2, '0')}:${String(resolvedParts.minute).padStart(2, '0')}`;
  const requestedTime24 = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const instant = new Date(chosenMs);

  return {
    instant,
    utcMs: chosenMs,
    iso: instant.toISOString(),
    timeZone: tz,
    requestedDateKey: dateKey,
    requestedTime24,
    resolvedDateKey,
    resolvedTime24,
    offsetMinutes: resolvedOffset,
    dstAdjustment,
  };
}

/**
 * Projects any absolute instant into calendar & wall-clock components in `timeZone`.
 */
export function instantToZonedParts(
  instantInput: Date | string | number,
  timeZone: string
): ZonedInstantParts {
  const date = instantInput instanceof Date ? instantInput : new Date(instantInput);
  const utcMs = Number.isFinite(date.getTime()) ? date.getTime() : Date.now();
  const tz = normalizeIanaTimeZone(timeZone);
  const c = extractRawZonedComponents(utcMs, tz);
  const offsetMinutes = getTimeZoneOffsetMinutesAtInstant(utcMs, tz);

  const dateKey = `${String(c.year).padStart(4, '0')}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
  const time24 = `${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
  const time12 = formatTime24To12(time24);

  // Derive exact day-of-week index from the resolved local calendar date (timezone-neutral noon UTC)
  const localNoonUtc = new Date(Date.UTC(c.year, c.month - 1, c.day, 12, 0, 0));
  const dayOfWeekIndex = localNoonUtc.getUTCDay();
  const dayOfWeek = WEEKDAY_NAMES_LONG[dayOfWeekIndex] || 'Monday';
  const dayOfWeekShort = WEEKDAY_NAMES_SHORT[dayOfWeekIndex] || c.weekdayShort || 'Mon';
  const monthShort = MONTH_NAMES_SHORT[c.month - 1] || '';
  const monthLong = MONTH_NAMES_LONG[c.month - 1] || '';

  return {
    timeZone: tz,
    utcMs,
    iso: new Date(utcMs).toISOString(),
    dateKey,
    time24,
    time12,
    hour: c.hour,
    minute: c.minute,
    second: c.second,
    minutesSinceMidnight: c.hour * 60 + c.minute,
    dayOfWeek,
    dayOfWeekShort,
    dayOfWeekIndex,
    formattedDate: `${dayOfWeekShort}, ${c.day} ${monthShort} ${c.year}`,
    formattedDateLong: `${dayOfWeek}, ${c.day} ${monthLong} ${c.year}`,
    shortZoneName: c.shortZoneName,
    offsetMinutes,
    offsetLabel: formatUtcOffsetLabel(offsetMinutes),
  };
}

export function getNowPartsInTimeZone(
  timeZone: string = ORG_DEFAULT_TIME_ZONE,
  now: Date = new Date()
): ZonedInstantParts {
  return instantToZonedParts(now, timeZone);
}

export function getDateKeyInTimeZone(
  instantInput: Date | string | number = new Date(),
  timeZone: string = ORG_DEFAULT_TIME_ZONE
): string {
  return instantToZonedParts(instantInput, timeZone).dateKey;
}

export function getTimeZoneAbbreviation(
  first: Date | string = ORG_DEFAULT_TIME_ZONE,
  second?: string | Date
): string {
  const referenceDate =
    first instanceof Date ? first : second instanceof Date ? second : new Date();
  const timeZone =
    typeof first === 'string'
      ? first
      : typeof second === 'string'
        ? second
        : ORG_DEFAULT_TIME_ZONE;
  return instantToZonedParts(referenceDate, timeZone).shortZoneName;
}

export function addCalendarDays(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (!match) return dateKey;
  const d = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays, 12, 0, 0)
  );
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function getWeekdayNameForDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (!match) return '';
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  return WEEKDAY_NAMES_LONG[d.getUTCDay()] || '';
}

export function formatCalendarDateKey(dateKey: string, longFormat = false): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (!match) return dateKey;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = utc.getUTCDay();
  if (longFormat) {
    return `${WEEKDAY_NAMES_LONG[dow]}, ${d} ${MONTH_NAMES_LONG[m - 1]} ${y}`;
  }
  return `${WEEKDAY_NAMES_SHORT[dow]}, ${d} ${MONTH_NAMES_SHORT[m - 1]} ${y}`;
}

function parseMinutesSimple(timeStr: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(timeStr || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Resolves the authoritative absolute start/end instants and original scheduling IANA
 * time zone for ANY class schedule record (modern or legacy).
 *
 * Legacy rule: records lacking `scheduleTimeZone` and `startAt`/`endAt` are interpreted
 * strictly in `Africa/Lagos` (never the viewer's browser time zone).
 */
export function resolveScheduleInstants(
  raw: Record<string, any> | null | undefined
): ResolvedScheduleInstants {
  const rec = raw || {};
  const explicitTzCandidate = rec.scheduleTimeZone || rec.sourceTimeZone || rec.timeZone;
  const hasExplicitTz = isValidIanaTimeZone(explicitTzCandidate);
  const scheduleTimeZone = hasExplicitTz
    ? String(explicitTzCandidate).trim()
    : ORG_DEFAULT_TIME_ZONE;

  const explicitStart =
    parseInstantLike(rec.startAt) || parseInstantLike(rec.startAtIso) || parseInstantLike(rec.startUtc);
  const explicitEnd =
    parseInstantLike(rec.endAt) || parseInstantLike(rec.endAtIso) || parseInstantLike(rec.endUtc);

  const sourceDateKey = String(rec.date || '').trim().slice(0, 10);
  const sourceStartTime = String(rec.startTime || '').trim();
  const sourceEndTime = String(rec.endTime || '').trim();

  if (explicitStart && explicitEnd && explicitEnd.getTime() > explicitStart.getTime()) {
    const startParts = instantToZonedParts(explicitStart, scheduleTimeZone);
    const endParts = instantToZonedParts(explicitEnd, scheduleTimeZone);
    return {
      startAt: explicitStart,
      endAt: explicitEnd,
      startAtMs: explicitStart.getTime(),
      endAtMs: explicitEnd.getTime(),
      startAtIso: explicitStart.toISOString(),
      endAtIso: explicitEnd.getTime() ? explicitEnd.toISOString() : null,
      scheduleTimeZone,
      isLegacyInferredTimeZone: !hasExplicitTz,
      usedExplicitInstants: true,
      durationMinutes: Math.max(1, Math.round((explicitEnd.getTime() - explicitStart.getTime()) / 60_000)),
      dstAdjustment: (rec.dstAdjustment as DstAdjustmentKind) || 'NONE',
      sourceDateKey: sourceDateKey || startParts.dateKey,
      sourceStartTime: sourceStartTime || startParts.time24,
      sourceEndTime: sourceEndTime || endParts.time24,
    };
  }

  // Derive from local date + startTime + endTime (or durationMinutes) in scheduleTimeZone
  const startResolved = zonedWallClockToInstant(sourceDateKey, sourceStartTime, scheduleTimeZone);
  if (!startResolved) {
    return {
      startAt: null,
      endAt: null,
      startAtMs: null,
      endAtMs: null,
      startAtIso: null,
      endAtIso: null,
      scheduleTimeZone,
      isLegacyInferredTimeZone: !hasExplicitTz,
      usedExplicitInstants: false,
      durationMinutes: Number(rec.durationMinutes || 60) || 60,
      dstAdjustment: 'NONE',
      sourceDateKey,
      sourceStartTime,
      sourceEndTime,
    };
  }

  const startMin = parseMinutesSimple(sourceStartTime);
  const endMin = parseMinutesSimple(sourceEndTime);
  let endInstant: Date;
  let dstAdjustment: DstAdjustmentKind = startResolved.dstAdjustment;

  if (endMin !== null && startMin !== null) {
    // Handle midnight-crossing session (e.g., 23:30 -> 00:30 next day in scheduleTimeZone)
    const endDateKey = endMin <= startMin ? addCalendarDays(sourceDateKey, 1) : sourceDateKey;
    const endResolved = zonedWallClockToInstant(endDateKey, sourceEndTime, scheduleTimeZone);
    if (endResolved && endResolved.utcMs > startResolved.utcMs) {
      endInstant = endResolved.instant;
      if (dstAdjustment === 'NONE' && endResolved.dstAdjustment !== 'NONE') {
        dstAdjustment = endResolved.dstAdjustment;
      }
    } else {
      const fallbackDur = Math.max(
        15,
        Number(rec.durationMinutes || (endMin > startMin ? endMin - startMin : 60)) || 60
      );
      endInstant = new Date(startResolved.utcMs + fallbackDur * 60_000);
    }
  } else {
    const fallbackDur = Math.max(15, Number(rec.durationMinutes || 60) || 60);
    endInstant = new Date(startResolved.utcMs + fallbackDur * 60_000);
  }

  return {
    startAt: startResolved.instant,
    endAt: endInstant,
    startAtMs: startResolved.utcMs,
    endAtMs: endInstant.getTime(),
    startAtIso: startResolved.iso,
    endAtIso: endInstant.toISOString(),
    scheduleTimeZone,
    isLegacyInferredTimeZone: !hasExplicitTz,
    usedExplicitInstants: false,
    durationMinutes: Math.max(1, Math.round((endInstant.getTime() - startResolved.utcMs) / 60_000)),
    dstAdjustment,
    sourceDateKey,
    sourceStartTime: startResolved.requestedTime24,
    sourceEndTime: sourceEndTime || instantToZonedParts(endInstant, scheduleTimeZone).time24,
  };
}

/**
 * Projects a schedule record's absolute instants into a viewer's effective IANA time zone.
 * Keeps date grouping, weekday, date label, and time range 100% consistent in the viewer's TZ.
 */
export function projectScheduleToViewerTimeZone(
  raw: Record<string, any>,
  viewerTimeZone: string = ORG_DEFAULT_TIME_ZONE
): ViewerScheduleTimeProjection {
  const viewerTz = normalizeIanaTimeZone(viewerTimeZone);
  const resolved = resolveScheduleInstants(raw);

  if (!resolved.startAt || !resolved.endAt) {
    const fallbackDate = String(raw?.date || '').slice(0, 10);
    const fallbackStart = String(raw?.startTime || '');
    const fallbackEnd = String(raw?.endTime || '');
    const fallbackRange = `${formatTime24To12(fallbackStart)}${fallbackEnd ? ` – ${formatTime24To12(fallbackEnd)}` : ''}`;
    return {
      viewerTimeZone: viewerTz,
      scheduleTimeZone: resolved.scheduleTimeZone,
      sourceTimeZone: resolved.scheduleTimeZone,
      startAtIso: null,
      endAtIso: null,
      displayDate: fallbackDate,
      displayEndDate: fallbackDate,
      displayDayOfWeek: getWeekdayNameForDateKey(fallbackDate),
      displayDayOfWeekShort: getWeekdayNameForDateKey(fallbackDate).slice(0, 3),
      displayStartTime: fallbackStart,
      displayEndTime: fallbackEnd,
      displayStartTime12: formatTime24To12(fallbackStart),
      displayEndTime12: formatTime24To12(fallbackEnd),
      displayTimeRange12: fallbackRange,
      displayFormattedDate: formatCalendarDateKey(fallbackDate, false),
      displayFormattedDateLong: formatCalendarDateKey(fallbackDate, true),
      displayTimeZoneAbbr: viewerTz,
      displayOffsetLabel: '',
      sourceFormattedDate: formatCalendarDateKey(fallbackDate, false),
      sourceTimeRange12: fallbackRange,
      sourceTimeZoneAbbr: resolved.scheduleTimeZone,
      dateDiffersFromSource: false,
      crossesMidnightInViewer: false,
      differsFromSourceTimeZone: viewerTz !== resolved.scheduleTimeZone,
    };
  }

  const viewerStart = instantToZonedParts(resolved.startAt, viewerTz);
  const viewerEnd = instantToZonedParts(resolved.endAt, viewerTz);
  const sourceStart = instantToZonedParts(resolved.startAt, resolved.scheduleTimeZone);
  const sourceEnd = instantToZonedParts(resolved.endAt, resolved.scheduleTimeZone);

  return {
    viewerTimeZone: viewerTz,
    scheduleTimeZone: resolved.scheduleTimeZone,
    sourceTimeZone: resolved.scheduleTimeZone,
    startAtIso: resolved.startAtIso,
    endAtIso: resolved.endAtIso,
    displayDate: viewerStart.dateKey,
    displayEndDate: viewerEnd.dateKey,
    displayDayOfWeek: viewerStart.dayOfWeek,
    displayDayOfWeekShort: viewerStart.dayOfWeekShort,
    displayStartTime: viewerStart.time24,
    displayEndTime: viewerEnd.time24,
    displayStartTime12: viewerStart.time12,
    displayEndTime12: viewerEnd.time12,
    displayTimeRange12: `${viewerStart.time12} – ${viewerEnd.time12}`,
    displayFormattedDate: viewerStart.formattedDate,
    displayFormattedDateLong: viewerStart.formattedDateLong,
    displayTimeZoneAbbr: viewerStart.shortZoneName,
    displayOffsetLabel: viewerStart.offsetLabel,
    sourceFormattedDate: sourceStart.formattedDate,
    sourceTimeRange12: `${sourceStart.time12} – ${sourceEnd.time12}`,
    sourceTimeZoneAbbr: sourceStart.shortZoneName,
    dateDiffersFromSource: viewerStart.dateKey !== sourceStart.dateKey,
    crossesMidnightInViewer: viewerEnd.dateKey !== viewerStart.dateKey,
    differsFromSourceTimeZone: viewerTz !== resolved.scheduleTimeZone,
  };
}

export interface RecurringExpansionOccurrence {
  date: string; // YYYY-MM-DD in scheduleTimeZone
  dayOfWeek: string;
  startTime: string; // HH:mm in scheduleTimeZone
  endTime: string; // HH:mm in scheduleTimeZone
  scheduleTimeZone: string;
  startAt: Date;
  endAt: Date;
  startAtIso: string;
  endAtIso: string;
  durationMinutes: number;
  dstAdjustment: DstAdjustmentKind;
  weekIndex: number;
}

const DAY_NAME_TO_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

/**
 * Expands a weekly recurring schedule anchored in `scheduleTimeZone`.
 * Preserves local wall-clock time across DST changes (e.g. every Monday at 16:00 Europe/London
 * stays 16:00 local time across UK GMT <-> BST transitions, with accurate UTC instants).
 */
export function expandWeeklyOccurrencesInTimeZone(params: {
  startDate: string;
  startTime: string;
  endTime: string;
  scheduleTimeZone: string;
  selectedDays?: string[];
  weeks: number;
}): RecurringExpansionOccurrence[] {
  const tz = normalizeIanaTimeZone(params.scheduleTimeZone);
  const startDate = String(params.startDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return [];

  const totalWeeks = Math.max(1, Math.min(52, Number(params.weeks || 1)));
  const startDayName = getWeekdayNameForDateKey(startDate);
  const startDayIdx = DAY_NAME_TO_INDEX[startDayName.toLowerCase()] ?? 1;

  const targetDayIndices: number[] =
    Array.isArray(params.selectedDays) && params.selectedDays.length > 0
      ? Array.from(
          new Set(
            params.selectedDays
              .map((d) => DAY_NAME_TO_INDEX[String(d || '').trim().toLowerCase()])
              .filter((idx) => typeof idx === 'number')
          )
        )
      : [startDayIdx];

  const results: RecurringExpansionOccurrence[] = [];
  const seenDateKeys = new Set<string>();

  for (let w = 0; w < totalWeeks; w++) {
    for (const dayIdx of targetDayIndices) {
      let dayOffset = dayIdx - startDayIdx;
      if (dayOffset < 0) dayOffset += 7;
      const dateKey = addCalendarDays(startDate, w * 7 + dayOffset);
      if (seenDateKeys.has(dateKey)) continue;
      seenDateKeys.add(dateKey);

      const resolved = resolveScheduleInstants({
        date: dateKey,
        startTime: params.startTime,
        endTime: params.endTime,
        scheduleTimeZone: tz,
      });
      if (!resolved.startAt || !resolved.endAt) continue;

      const resolvedStartParts = instantToZonedParts(resolved.startAt, tz);
      const resolvedEndParts = instantToZonedParts(resolved.endAt, tz);

      results.push({
        date: resolvedStartParts.dateKey,
        dayOfWeek: resolvedStartParts.dayOfWeek,
        startTime: resolvedStartParts.time24,
        endTime: resolvedEndParts.time24,
        scheduleTimeZone: tz,
        startAt: resolved.startAt,
        endAt: resolved.endAt,
        startAtIso: resolved.startAtIso!,
        endAtIso: resolved.endAtIso!,
        durationMinutes: resolved.durationMinutes,
        dstAdjustment: resolved.dstAdjustment,
        weekIndex: w + 1,
      });
    }
  }

  return results.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * Formats an absolute timestamp (e.g., exam start/end or assignment deadline with time)
 * in the viewer's effective time zone, while preserving genuinely date-only strings unshifted.
 */
export function formatTimeSensitiveEvent(
  value: unknown,
  viewerTimeZone: string = ORG_DEFAULT_TIME_ZONE,
  options?: { includeTimeZone?: boolean; dateOnly?: boolean }
): string {
  if (value === null || value === undefined || value === '') return '—';
  const str = typeof value === 'string' ? value.trim() : '';

  // Preserve genuinely date-only items (YYYY-MM-DD) without shifting across UTC
  if (options?.dateOnly || /^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const key = str.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(key) ? formatCalendarDateKey(key, false) : str || '—';
  }

  const parsed = parseInstantLike(value);
  if (!parsed) return str || '—';

  const parts = instantToZonedParts(parsed, viewerTimeZone);
  return options?.includeTimeZone === false
    ? `${parts.formattedDate} · ${parts.time12}`
    : `${parts.formattedDate} · ${parts.time12} (${parts.shortZoneName})`;
}

/**
 * Returns a searchable list of supported IANA time zones with current UTC offset labels.
 */
export function getSupportedTimeZoneOptions(referenceDate: Date = new Date()): TimeZoneOption[] {
  let rawZones: string[] = [];
  try {
    const intlAny = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intlAny.supportedValuesOf === 'function') {
      rawZones = intlAny.supportedValuesOf('timeZone').filter((tz) => isValidIanaTimeZone(tz));
    }
  } catch {
    rawZones = [];
  }

  const mergedSet = new Set<string>([...PRIORITY_IANA_TIME_ZONES, ...rawZones]);
  const refMs = referenceDate.getTime();
  const priorityOrder = new Map<string, number>();
  PRIORITY_IANA_TIME_ZONES.forEach((tz, idx) => priorityOrder.set(tz, idx));

  const options: TimeZoneOption[] = [];
  for (const tz of mergedSet) {
    if (!isValidIanaTimeZone(tz)) continue;
    const offsetMinutes = getTimeZoneOffsetMinutesAtInstant(refMs, tz);
    const offsetLabel = formatUtcOffsetLabel(offsetMinutes);
    const segments = tz.split('/');
    const region = segments.length > 1 ? segments[0].replace(/_/g, ' ') : 'Universal';
    const city = segments.slice(1).join(' / ').replace(/_/g, ' ') || tz;
    const label = `${tz} (${offsetLabel})`;
    options.push({
      id: tz,
      value: tz,
      label,
      region,
      city,
      offsetLabel,
      offsetMinutes,
      searchText: `${tz} ${region} ${city} ${offsetLabel}`.toLowerCase(),
    });
  }

  return options.sort((a, b) => {
    const pa = priorityOrder.has(a.value) ? priorityOrder.get(a.value)! : 9999;
    const pb = priorityOrder.has(b.value) ? priorityOrder.get(b.value)! : 9999;
    if (pa !== pb) return pa - pb;
    if (a.offsetMinutes !== b.offsetMinutes) return a.offsetMinutes - b.offsetMinutes;
    return a.value.localeCompare(b.value);
  });
}

export interface LegacyScheduleMigrationPlanItem {
  status: 'ALREADY_MIGRATED' | 'MIGRATE' | 'NEEDS_REVIEW';
  reason?: string;
  patch?: Record<string, unknown>;
}

/**
 * Pure, idempotent migration planner for legacy `classSchedules` documents.
 * Interprets records without an explicit time zone as `Africa/Lagos`, derives
 * authoritative `startAt`/`endAt` instants, and preserves original fields for traceability.
 */
export function planLegacyScheduleTimeZoneMigration(
  raw: Record<string, any>,
  now: Date = new Date()
): LegacyScheduleMigrationPlanItem {
  if (!raw || typeof raw !== 'object') {
    return { status: 'NEEDS_REVIEW', reason: 'Schedule document is empty or invalid.' };
  }

  const hasValidTz = isValidIanaTimeZone(raw.scheduleTimeZone);
  const existingStart = parseInstantLike(raw.startAt);
  const existingEnd = parseInstantLike(raw.endAt);

  if (
    hasValidTz &&
    existingStart &&
    existingEnd &&
    existingEnd.getTime() > existingStart.getTime() &&
    typeof raw.startAtIso === 'string' &&
    typeof raw.endAtIso === 'string'
  ) {
    return { status: 'ALREADY_MIGRATED' };
  }

  const dateKey = String(raw.date || '').trim().slice(0, 10);
  const startTime = String(raw.startTime || '').trim();
  const endTime = String(raw.endTime || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !/^\d{1,2}:\d{2}/.test(startTime)) {
    return {
      status: 'NEEDS_REVIEW',
      reason: `Malformed legacy schedule date/time (date="${dateKey}", startTime="${startTime}", endTime="${endTime}").`,
    };
  }

  const resolved = resolveScheduleInstants({
    ...raw,
    scheduleTimeZone: hasValidTz ? String(raw.scheduleTimeZone).trim() : ORG_DEFAULT_TIME_ZONE,
  });

  if (!resolved.startAt || !resolved.endAt || resolved.endAt.getTime() <= resolved.startAt.getTime()) {
    return {
      status: 'NEEDS_REVIEW',
      reason: `Could not derive valid start/end instants for date="${dateKey}" ${startTime}–${endTime}.`,
    };
  }

  const patch: Record<string, unknown> = {
    scheduleTimeZone: resolved.scheduleTimeZone,
    startAt: resolved.startAt,
    endAt: resolved.endAt,
    startAtIso: resolved.startAtIso,
    endAtIso: resolved.endAtIso,
    durationMinutes: resolved.durationMinutes,
    dstAdjustment: resolved.dstAdjustment,
    legacyOriginalTimeSnapshot: raw.legacyOriginalTimeSnapshot || {
      date: dateKey,
      startTime,
      endTime: endTime || resolved.sourceEndTime,
      inferredTimeZone: resolved.scheduleTimeZone,
    },
    timeZoneMigratedAt: now.toISOString(),
  };

  return {
    status: 'MIGRATE',
    patch,
  };
}

// =============================================================================
// WORKSTREAM C: RECURRING TIME-ANCHOR ENGINE (TUTOR VS STUDENT LOCAL TIME)
// =============================================================================

export type RecurrenceAnchorMode = 'TUTOR_LOCAL_TIME' | 'STUDENT_LOCAL_TIME';

export interface RecurrenceAnchorResolution {
  recurrenceAnchorMode: RecurrenceAnchorMode;
  recurrenceAnchorTimeZone: string;
  isGroupOrSchoolCohort: boolean;
}

export function isGroupOrSchoolScheduleTarget(targetType: unknown): boolean {
  const norm = String(targetType || '').trim().toUpperCase();
  return (
    norm === 'SCHOOL' ||
    norm === 'GROUP' ||
    norm === 'COHORT' ||
    norm === 'PUBLIC_GROUP' ||
    norm === 'CLASS'
  );
}

/**
 * Resolves the authoritative recurrence anchor mode and anchor IANA time zone.
 * School and group cohorts are strictly locked to `TUTOR_LOCAL_TIME` (organiser/tutor clock)
 * so shared learners are never split across DST shifts.
 */
export function resolveRecurrenceAnchorConfig(input: {
  targetType?: unknown;
  requestedAnchorMode?: unknown;
  requestedAnchorTimeZone?: unknown;
  scheduleTimeZone?: unknown;
  tutorTimeZone?: unknown;
  studentTimeZone?: unknown;
  orgDefaultTimeZone?: unknown;
}): RecurrenceAnchorResolution {
  const orgDefault = normalizeIanaTimeZone(input.orgDefaultTimeZone, ORG_DEFAULT_TIME_ZONE);
  const isGroupOrSchoolCohort = isGroupOrSchoolScheduleTarget(input.targetType);
  const rawMode = String(input.requestedAnchorMode || '').trim().toUpperCase();

  const recurrenceAnchorMode: RecurrenceAnchorMode = isGroupOrSchoolCohort
    ? 'TUTOR_LOCAL_TIME'
    : rawMode === 'STUDENT_LOCAL_TIME'
      ? 'STUDENT_LOCAL_TIME'
      : 'TUTOR_LOCAL_TIME';

  const explicitAnchorTz = isValidIanaTimeZone(input.requestedAnchorTimeZone)
    ? String(input.requestedAnchorTimeZone).trim()
    : null;
  const explicitScheduleTz = isValidIanaTimeZone(input.scheduleTimeZone)
    ? String(input.scheduleTimeZone).trim()
    : null;
  const tutorTz = isValidIanaTimeZone(input.tutorTimeZone) ? String(input.tutorTimeZone).trim() : null;
  const studentTz = isValidIanaTimeZone(input.studentTimeZone)
    ? String(input.studentTimeZone).trim()
    : null;

  let recurrenceAnchorTimeZone: string;
  if (isGroupOrSchoolCohort) {
    recurrenceAnchorTimeZone = explicitAnchorTz || explicitScheduleTz || tutorTz || orgDefault;
  } else if (recurrenceAnchorMode === 'STUDENT_LOCAL_TIME') {
    recurrenceAnchorTimeZone = explicitAnchorTz || studentTz || explicitScheduleTz || orgDefault;
  } else {
    recurrenceAnchorTimeZone = explicitAnchorTz || tutorTz || explicitScheduleTz || orgDefault;
  }

  return {
    recurrenceAnchorMode,
    recurrenceAnchorTimeZone,
    isGroupOrSchoolCohort,
  };
}

export interface AnchoredOccurrenceRecalculationItem {
  id: string;
  skippedReason?: 'TERMINAL_OR_PAST' | 'INVALID_WALL_CLOCK';
  patch?: {
    recurrenceAnchorMode: RecurrenceAnchorMode;
    recurrenceAnchorTimeZone: string;
    scheduleTimeZone: string;
    date: string;
    dayOfWeek: string;
    startTime: string;
    endTime: string;
    startAt: Date;
    endAt: Date;
    startAtIso: string;
    endAtIso: string;
    durationMinutes: number;
    dstAdjustment: DstAdjustmentKind;
  };
  previousStartAtIso: string | null;
  nextStartAtIso: string | null;
  instantShifted: boolean;
}

const TERMINAL_UNMODIFIABLE_STATUSES = new Set([
  'COMPLETED',
  'ATTENDED',
  'CANCELLED',
  'RESCHEDULED',
  'ABSENT',
  'NOT_COMPLETED',
]);

/**
 * Safely recalculates upcoming occurrences when a recurring series' anchor mode,
 * anchor time zone, or base wall-clock time changes. Past and terminal sessions
 * remain immutable.
 */
export function recalculateAnchoredOccurrences(params: {
  occurrences: Array<Record<string, any>>;
  anchorMode: RecurrenceAnchorMode;
  anchorTimeZone: string;
  baseStartTime?: string;
  baseEndTime?: string;
  targetType?: unknown;
  now?: Date;
}): AnchoredOccurrenceRecalculationItem[] {
  const now = params.now || new Date();
  const anchorTz = normalizeIanaTimeZone(params.anchorTimeZone, ORG_DEFAULT_TIME_ZONE);
  const results: AnchoredOccurrenceRecalculationItem[] = [];

  for (const raw of params.occurrences || []) {
    const id = String(raw?.id || '').trim();
    if (!id) continue;

    const statusUpper = String(raw?.status || 'SCHEDULED').trim().toUpperCase();
    const prevInstants = resolveScheduleInstants(raw);
    const prevStartIso = prevInstants.startAtIso;

    const isPast = prevInstants.endAtMs !== null && prevInstants.endAtMs <= now.getTime();
    if (TERMINAL_UNMODIFIABLE_STATUSES.has(statusUpper) || isPast) {
      results.push({
        id,
        skippedReason: 'TERMINAL_OR_PAST',
        previousStartAtIso: prevStartIso,
        nextStartAtIso: prevStartIso,
        instantShifted: false,
      });
      continue;
    }

    const effAnchorMode: RecurrenceAnchorMode = isGroupOrSchoolScheduleTarget(
      params.targetType ?? raw?.targetType
    )
      ? 'TUTOR_LOCAL_TIME'
      : params.anchorMode;

    const dateKey = String(raw?.date || prevInstants.sourceDateKey || '').trim().slice(0, 10);
    const startTime = String(params.baseStartTime || raw?.baseStartTime || raw?.startTime || '').trim();
    const endTime = String(params.baseEndTime || raw?.baseEndTime || raw?.endTime || '').trim();

    const nextInstants = resolveScheduleInstants({
      ...raw,
      date: dateKey,
      startTime,
      endTime,
      scheduleTimeZone: anchorTz,
      startAt: undefined,
      endAt: undefined,
      startAtIso: undefined,
      endAtIso: undefined,
    });

    if (!nextInstants.startAt || !nextInstants.endAt || !nextInstants.startAtIso || !nextInstants.endAtIso) {
      results.push({
        id,
        skippedReason: 'INVALID_WALL_CLOCK',
        previousStartAtIso: prevStartIso,
        nextStartAtIso: prevStartIso,
        instantShifted: false,
      });
      continue;
    }

    const startParts = instantToZonedParts(nextInstants.startAt, anchorTz);
    const endParts = instantToZonedParts(nextInstants.endAt, anchorTz);

    results.push({
      id,
      patch: {
        recurrenceAnchorMode: effAnchorMode,
        recurrenceAnchorTimeZone: anchorTz,
        scheduleTimeZone: anchorTz,
        date: startParts.dateKey,
        dayOfWeek: startParts.dayOfWeek,
        startTime: startParts.time24,
        endTime: endParts.time24,
        startAt: nextInstants.startAt,
        endAt: nextInstants.endAt,
        startAtIso: nextInstants.startAtIso,
        endAtIso: nextInstants.endAtIso,
        durationMinutes: nextInstants.durationMinutes,
        dstAdjustment: nextInstants.dstAdjustment,
      },
      previousStartAtIso: prevStartIso,
      nextStartAtIso: nextInstants.startAtIso,
      instantShifted: prevStartIso !== null && prevStartIso !== nextInstants.startAtIso,
    });
  }

  return results;
}

export interface AnchorDstTransitionPreview {
  hasDstShift: boolean;
  anchorTimeZone: string;
  otherTimeZone: string;
  transitionDate: string | null;
  initialTimeRange12: string;
  shiftedTimeRange12: string;
  summary: string;
}

/**
 * Computes whether keeping a recurring class pinned to `anchorTimeZone`
 * causes a local clock shift in `otherTimeZone` over the upcoming `weeks`.
 */
export function previewAnchorDstTransitions(params: {
  startDate: string;
  startTime: string;
  endTime: string;
  anchorTimeZone: string;
  otherTimeZone: string;
  weeks?: number;
}): AnchorDstTransitionPreview {
  const anchorTz = normalizeIanaTimeZone(params.anchorTimeZone, ORG_DEFAULT_TIME_ZONE);
  const otherTz = normalizeIanaTimeZone(params.otherTimeZone, ORG_DEFAULT_TIME_ZONE);
  const weeks = Math.max(2, Math.min(52, Number(params.weeks || 12)));

  const occs = expandWeeklyOccurrencesInTimeZone({
    startDate: params.startDate,
    startTime: params.startTime,
    endTime: params.endTime,
    scheduleTimeZone: anchorTz,
    weeks,
  });

  if (occs.length === 0) {
    return {
      hasDstShift: false,
      anchorTimeZone: anchorTz,
      otherTimeZone: otherTz,
      transitionDate: null,
      initialTimeRange12: '',
      shiftedTimeRange12: '',
      summary: '',
    };
  }

  const firstProj = projectScheduleToViewerTimeZone(occs[0], otherTz);
  const baseRange = `${firstProj.displayTimeRange12} (${firstProj.displayTimeZoneAbbr})`;

  for (let i = 1; i < occs.length; i += 1) {
    const proj = projectScheduleToViewerTimeZone(occs[i], otherTz);
    if (proj.displayStartTime !== firstProj.displayStartTime || proj.displayEndTime !== firstProj.displayEndTime) {
      const shiftedRange = `${proj.displayTimeRange12} (${proj.displayTimeZoneAbbr})`;
      return {
        hasDstShift: true,
        anchorTimeZone: anchorTz,
        otherTimeZone: otherTz,
        transitionDate: proj.displayDate,
        initialTimeRange12: baseRange,
        shiftedTimeRange12: shiftedRange,
        summary: `Because classes stay anchored in ${anchorTz}, ${otherTz} local time will shift from ${baseRange} to ${shiftedRange} starting ${proj.displayFormattedDate}.`,
      };
    }
  }

  return {
    hasDstShift: false,
    anchorTimeZone: anchorTz,
    otherTimeZone: otherTz,
    transitionDate: null,
    initialTimeRange12: baseRange,
    shiftedTimeRange12: baseRange,
    summary: `No daylight-saving clock shift affects ${otherTz} relative to ${anchorTz} during this window.`,
  };
}

