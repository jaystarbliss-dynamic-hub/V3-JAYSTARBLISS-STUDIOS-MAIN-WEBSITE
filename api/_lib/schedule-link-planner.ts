/**
 * Pure Per-Session Class Meeting Link Planner, Authoritative Status Engine & Calendar Grid Builder
 *
 * Shared by Netlify Functions (`class-schedules.ts`, `class-schedule-status.ts`),
 * client scheduling (`scheduleEngine.ts`), portal calendar components, and automated test suites.
 *
 * Guarantees:
 * - Tutors can set a default meeting link on recurring schedule groups, custom single-session links,
 *   selected dates, or bounded date ranges (weekly / monthly links).
 * - Editing a single occurrence NEVER changes unrelated or historical occurrences.
 * - Updating future defaults NEVER overwrites historical/past or completed class links.
 * - Authoritative Africa/Lagos automatic completion marks past scheduled sessions COMPLETED
 *   once their endTime has passed, while respecting explicit overrides (CANCELLED, RESCHEDULED,
 *   ABSENT, NOT_COMPLETED) and NEVER fabricating individual student attendance records.
 * - Deleting a single session or recurring series NEVER hard-deletes completed sessions or
 *   sessions with recorded attendance.
 */

export type MeetingLinkSource = "INHERITED" | "CUSTOM";

export type MeetingLinkUpdateScope =
  | "SINGLE"
  | "SELECTED_FUTURE"
  | "DATE_RANGE"
  | "ALL_FUTURE_INHERITED"
  | "ALL_FUTURE"
  | "RESET_TO_DEFAULT";

export const AUTHORITATIVE_SCHEDULE_STATUSES = [
  "SCHEDULED",
  "ONGOING",
  "COMPLETED",
  "ATTENDED",
  "ABSENT",
  "CANCELLED",
  "RESCHEDULED",
  "NOT_COMPLETED",
] as const;

export type AuthoritativeScheduleStatus = (typeof AUTHORITATIVE_SCHEDULE_STATUSES)[number];

const AUTHORITATIVE_STATUS_SET = new Set<string>(AUTHORITATIVE_SCHEDULE_STATUSES);

export function isValidScheduleStatus(value: unknown): value is AuthoritativeScheduleStatus {
  return AUTHORITATIVE_STATUS_SET.has(String(value || "").trim().toUpperCase());
}

export function isValidDateKey(value: unknown): boolean {
  const s = String(value || "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function isValidTime24(value: unknown): boolean {
  const s = String(value || "").trim();
  const match = /^(\d{2}):(\d{2})$/.exec(s);
  if (!match) return false;
  const hour = Number(match[1]);
  const min = Number(match[2]);
  return hour >= 0 && hour <= 23 && min >= 0 && min <= 59;
}

const WEEKDAY_NAMES_UTC = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/**
 * Pure calendar weekday computation for a YYYY-MM-DD key using UTC noon.
 * Never drifts across browser/server timezones.
 */
export function getLagosDayOfWeek(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return "";
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return WEEKDAY_NAMES_UTC[dt.getUTCDay()] || "";
}

/**
 * Pure calendar date arithmetic on YYYY-MM-DD keys (immune to local/DST shifts).
 */
export function addDaysToDateKey(dateKey: string, days: number): string {
  if (!isValidDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

/**
 * Returns the Monday YYYY-MM-DD key of the ISO week containing `dateKey`.
 */
export function getMondayDateKey(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const day = dt.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  return addDaysToDateKey(dateKey, offset);
}

/**
 * Formats a YYYY-MM-DD key into a friendly date (e.g. "Thursday, 22nd April 2026")
 * without browser-local timezone drift.
 */
export function formatDateKeyFriendly(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return String(dateKey || "");
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dayName = WEEKDAY_NAMES_UTC[dt.getUTCDay()] || "";
  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const monthName = monthNames[m - 1] || "";
  const suffix =
    d >= 11 && d <= 13
      ? "th"
      : ["th", "st", "nd", "rd", "th", "th", "th", "th", "th", "th"][d % 10];
  return `${dayName}, ${d}${suffix} ${monthName} ${y}`;
}

export type ScheduleDeleteScope =
  | "SINGLE"
  | "SELECTED_FUTURE"
  | "FUTURE_FROM_DATE"
  | "SERIES";

export type ScheduleEditScope =
  | "SINGLE"
  | "SELECTED_FUTURE"
  | "FUTURE_FROM_DATE"
  | "SERIES";

export interface ScheduleOccurrenceLinkView {
  id: string;
  scheduleGroupId?: string | null;
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  status?: string | null;
  completionSource?: "AUTOMATIC" | "MANUAL" | "TUTOR_OVERRIDE" | string | null;
  notCompletedReason?: string | null;
  meetingLink?: string | null;
  defaultMeetingLink?: string | null;
  linkSource?: MeetingLinkSource | string | null;
  platform?: string | null;
  tutorId?: string | null;
  tutorName?: string | null;
  tutorEmail?: string | null;
  archivedAt?: unknown;
  isArchived?: boolean | null;
}

export interface MeetingLinkValidationResult {
  valid: boolean;
  normalizedUrl: string;
  platform: string;
  error?: string;
}

export interface LagosNowParts {
  dateKey: string; // YYYY-MM-DD in Africa/Lagos
  timeStr: string; // HH:mm in Africa/Lagos
  minutesOfDay: number;
}

export function getLagosNowParts(now: Date = new Date()): LagosNowParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }
  const year = map.year || "2026";
  const month = map.month || "01";
  const day = map.day || "01";
  let hourNum = Number(map.hour || "0");
  if (hourNum === 24) hourNum = 0;
  const minNum = Number(map.minute || "0");
  const dateKey = `${year}-${month}-${day}`;
  const timeStr = `${String(hourNum).padStart(2, "0")}:${String(minNum).padStart(2, "0")}`;
  return {
    dateKey,
    timeStr,
    minutesOfDay: hourNum * 60 + minNum,
  };
}

export function parseTimeToMinutes(rawTime?: string | null, fallbackMinutes = 9 * 60): number {
  const trimmed = String(rawTime || "").trim();
  const match24 = trimmed.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match24) return fallbackMinutes;
  let hours = Number(match24[1]);
  const mins = Number(match24[2]);
  const meridiem = match24[3]?.toUpperCase();
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  hours = Math.max(0, Math.min(23, hours));
  return hours * 60 + Math.max(0, Math.min(59, mins));
}

const EXPLICIT_NON_AUTO_STATUSES = new Set<AuthoritativeScheduleStatus>([
  "CANCELLED",
  "RESCHEDULED",
  "ABSENT",
  "NOT_COMPLETED",
  "ATTENDED",
]);

export interface ResolvedScheduleStatusInfo {
  storedStatus: string;
  status: AuthoritativeScheduleStatus;
  effectiveStatus: AuthoritativeScheduleStatus;
  isLiveNow: boolean;
  isAutoCompleted: boolean;
  isAutomaticallyCompleted: boolean;
  completionSource: "AUTOMATIC" | "MANUAL" | "TUTOR_OVERRIDE" | null;
  needsReconciliationWrite: boolean;
}

/**
 * Single authoritative class-status resolver across the entire platform.
 *
 * Rules (Africa/Lagos):
 * - Respects explicit tutor/admin overrides: CANCELLED, RESCHEDULED, ABSENT, NOT_COMPLETED, ATTENDED.
 * - Respects already-stored COMPLETED sessions (preserving AUTOMATIC vs MANUAL completionSource).
 * - For SCHEDULED or ONGOING sessions, compares scheduled date + [startTime, endTime) against Africa/Lagos time:
 *   - If date < lagosDateKey, OR (date === lagosDateKey && lagosMinutes >= endMinutes),
 *     the session is automatically COMPLETED (`completionSource: "AUTOMATIC"`).
 *   - If date === lagosDateKey && startMinutes <= lagosMinutes < endMinutes,
 *     the session is ONGOING (`isLiveNow: true`).
 *   - If date > lagosDateKey (or today before startTime), the session is SCHEDULED.
 * - Automatic completion NEVER fabricates individual attendance records (`ATTENDED` stays distinct).
 */
export function resolveAuthoritativeScheduleStatus(
  occurrence: Partial<ScheduleOccurrenceLinkView>,
  nowOrLagos?: Date | LagosNowParts
): ResolvedScheduleStatusInfo {
  const lagos =
    nowOrLagos && typeof (nowOrLagos as LagosNowParts).dateKey === "string"
      ? (nowOrLagos as LagosNowParts)
      : getLagosNowParts((nowOrLagos as Date) || new Date());

  const rawStored = String(occurrence.status || "SCHEDULED").trim().toUpperCase();
  const storedStatus = rawStored || "SCHEDULED";
  const occDate = String(occurrence.date || "").trim().slice(0, 10);

  if (EXPLICIT_NON_AUTO_STATUSES.has(storedStatus as AuthoritativeScheduleStatus)) {
    const eff = storedStatus as AuthoritativeScheduleStatus;
    return {
      storedStatus,
      status: eff,
      effectiveStatus: eff,
      isLiveNow: false,
      isAutoCompleted: false,
      isAutomaticallyCompleted: false,
      completionSource:
        storedStatus === "NOT_COMPLETED"
          ? "TUTOR_OVERRIDE"
          : (occurrence.completionSource as any) || "MANUAL",
      needsReconciliationWrite: false,
    };
  }

  if (storedStatus === "COMPLETED") {
    const isAuto = String(occurrence.completionSource || "").toUpperCase() === "AUTOMATIC";
    return {
      storedStatus,
      status: "COMPLETED",
      effectiveStatus: "COMPLETED",
      isLiveNow: false,
      isAutoCompleted: isAuto,
      isAutomaticallyCompleted: isAuto,
      completionSource: isAuto ? "AUTOMATIC" : "MANUAL",
      needsReconciliationWrite: false,
    };
  }

  if (!occDate) {
    return {
      storedStatus,
      status: "SCHEDULED",
      effectiveStatus: "SCHEDULED",
      isLiveNow: false,
      isAutoCompleted: false,
      isAutomaticallyCompleted: false,
      completionSource: null,
      needsReconciliationWrite: false,
    };
  }

  const startMins = parseTimeToMinutes(occurrence.startTime, 9 * 60);
  const parsedEndMins = parseTimeToMinutes(occurrence.endTime, Math.min(23 * 60 + 59, startMins + 60));
  const endMins = parsedEndMins > startMins ? parsedEndMins : Math.min(23 * 60 + 59, startMins + 60);

  if (occDate < lagos.dateKey || (occDate === lagos.dateKey && lagos.minutesOfDay >= endMins)) {
    return {
      storedStatus,
      status: "COMPLETED",
      effectiveStatus: "COMPLETED",
      isLiveNow: false,
      isAutoCompleted: true,
      isAutomaticallyCompleted: true,
      completionSource: "AUTOMATIC",
      needsReconciliationWrite: storedStatus !== "COMPLETED",
    };
  }

  if (
    occDate === lagos.dateKey &&
    lagos.minutesOfDay >= startMins &&
    lagos.minutesOfDay < endMins
  ) {
    return {
      storedStatus,
      status: "ONGOING",
      effectiveStatus: "ONGOING",
      isLiveNow: true,
      isAutoCompleted: false,
      isAutomaticallyCompleted: false,
      completionSource: null,
      needsReconciliationWrite: false,
    };
  }

  return {
    storedStatus,
    status: "SCHEDULED",
    effectiveStatus: "SCHEDULED",
    isLiveNow: false,
    isAutoCompleted: false,
    isAutomaticallyCompleted: false,
    completionSource: null,
    needsReconciliationWrite: storedStatus === "ONGOING" && occDate > lagos.dateKey,
  };
}

export interface AutoCompletionReconciliationPatch {
  id: string;
  status: "COMPLETED" | "SCHEDULED";
  completionSource: "AUTOMATIC" | null;
  completedAt: string | null;
}

/**
 * Computes idempotent server-side reconciliation patches for past SCHEDULED/ONGOING sessions
 * whose end time has passed in Africa/Lagos time.
 */
export function planAutomaticCompletionReconciliation(
  occurrences: ScheduleOccurrenceLinkView[],
  now: Date = new Date()
): AutoCompletionReconciliationPatch[] {
  const lagos = getLagosNowParts(now);
  const nowIso = now.toISOString();
  const patches: AutoCompletionReconciliationPatch[] = [];

  for (const occ of occurrences) {
    if (!occ?.id || occ.isArchived || occ.archivedAt) continue;
    const resolved = resolveAuthoritativeScheduleStatus(occ, lagos);
    if (!resolved.needsReconciliationWrite) continue;
    if (resolved.effectiveStatus === "COMPLETED") {
      patches.push({
        id: occ.id,
        status: "COMPLETED",
        completionSource: "AUTOMATIC",
        completedAt: nowIso,
      });
    } else if (resolved.effectiveStatus === "SCHEDULED" && resolved.storedStatus === "ONGOING") {
      patches.push({
        id: occ.id,
        status: "SCHEDULED",
        completionSource: null,
        completedAt: null,
      });
    }
  }

  return patches;
}

export function validateMeetingLinkUrl(rawUrl: string): MeetingLinkValidationResult {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: "", platform: "Online Class" };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      valid: false,
      normalizedUrl: "",
      platform: "Online Class",
      error: "Please enter a valid HTTPS meeting link (Microsoft Teams, Google Meet, Zoom, etc.).",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      normalizedUrl: "",
      platform: "Online Class",
      error: "Meeting links must use HTTPS for learner security.",
    };
  }

  if (!parsed.hostname || !parsed.hostname.includes(".")) {
    return {
      valid: false,
      normalizedUrl: "",
      platform: "Online Class",
      error: "Please enter a valid meeting domain.",
    };
  }

  const host = parsed.hostname.toLowerCase();
  let platform = "Online Class";
  if (host.includes("teams.microsoft.com") || host.includes("teams.live.com")) {
    platform = "Microsoft Teams";
  } else if (host.includes("meet.google.com")) {
    platform = "Google Meet";
  } else if (host.includes("zoom.us") || host.includes("zoom.com")) {
    platform = "Zoom";
  } else if (host.includes("webex.com")) {
    platform = "Webex";
  } else if (host.includes("jitsi") || host.includes("meet.jit.si")) {
    platform = "Jitsi Meet";
  } else if (host.includes("whereby.com")) {
    platform = "Whereby";
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    platform,
  };
}

/**
 * Resolves the exact link and link source for a single scheduled occurrence.
 * Always returns the occurrence-specific link (or inherited default for that occurrence),
 * never blindly using another week's link.
 */
export function resolveOccurrenceMeetingLink(occurrence: Partial<ScheduleOccurrenceLinkView>): {
  url: string;
  effectiveLink: string;
  linkSource: MeetingLinkSource;
  source: "CUSTOM_OVERRIDE" | "INHERITED";
  defaultMeetingLink: string;
  platform: string;
  isOverridden: boolean;
} {
  const defaultLink = String(occurrence.defaultMeetingLink || "").trim();
  const explicitLink = String(occurrence.meetingLink || "").trim();
  const declaredSource = String(occurrence.linkSource || "").trim().toUpperCase();

  if (declaredSource === "CUSTOM" || declaredSource === "CUSTOM_OVERRIDE") {
    const val = validateMeetingLinkUrl(explicitLink);
    return {
      url: explicitLink,
      effectiveLink: explicitLink,
      linkSource: "CUSTOM",
      source: "CUSTOM_OVERRIDE",
      defaultMeetingLink: defaultLink,
      platform: String(occurrence.platform || val.platform || "Online Class"),
      isOverridden: Boolean(explicitLink && (!defaultLink || explicitLink !== defaultLink)),
    };
  }

  if (explicitLink && defaultLink && explicitLink !== defaultLink) {
    const val = validateMeetingLinkUrl(explicitLink);
    return {
      url: explicitLink,
      effectiveLink: explicitLink,
      linkSource: "CUSTOM",
      source: "CUSTOM_OVERRIDE",
      defaultMeetingLink: defaultLink,
      platform: String(occurrence.platform || val.platform || "Online Class"),
      isOverridden: true,
    };
  }

  const effective = explicitLink || defaultLink;
  const val = validateMeetingLinkUrl(effective);
  return {
    url: effective,
    effectiveLink: effective,
    linkSource: "INHERITED",
    source: "INHERITED",
    defaultMeetingLink: defaultLink || explicitLink,
    platform: String(occurrence.platform || val.platform || "Online Class"),
    isOverridden: false,
  };
}

const HISTORICAL_STATUSES = new Set([
  "COMPLETED",
  "ATTENDED",
  "ABSENT",
  "CANCELLED",
  "NOT_COMPLETED",
]);

export function isHistoricalOccurrence(
  occurrence: Partial<ScheduleOccurrenceLinkView>,
  nowLagosDateKey: string
): boolean {
  const status = String(occurrence.status || "SCHEDULED").trim().toUpperCase();
  if (HISTORICAL_STATUSES.has(status)) return true;
  const occDate = String(occurrence.date || "").trim().slice(0, 10);
  if (!occDate) return false;
  return occDate < nowLagosDateKey;
}

export interface PlannedOccurrencePatch {
  id: string;
  meetingLink: string;
  defaultMeetingLink?: string;
  linkSource: MeetingLinkSource;
  platform: string;
}

/**
 * Pure planner that computes exact per-occurrence Firestore patches for meeting links
 * while strictly guaranteeing historical sessions are never overwritten.
 * Supports:
 * - SINGLE
 * - SELECTED_FUTURE
 * - DATE_RANGE (weekly / monthly / bounded custom date range)
 * - ALL_FUTURE_INHERITED
 * - ALL_FUTURE
 * - RESET_TO_DEFAULT
 */
export function planOccurrenceLinkUpdates(params: {
  occurrences: ScheduleOccurrenceLinkView[];
  targetOccurrenceId?: string;
  selectedOccurrenceIds?: string[];
  scope: MeetingLinkUpdateScope;
  newLink: string;
  nowLagosDateKey: string;
  startDate?: string;
  endDate?: string;
  preserveCustomInDateRange?: boolean;
}): {
  patches: PlannedOccurrencePatch[];
  skippedHistoricalCount: number;
  skippedCustomOverrideCount: number;
  platform: string;
  normalizedUrl: string;
} {
  const validation = validateMeetingLinkUrl(params.newLink);
  if (params.scope !== "RESET_TO_DEFAULT" && params.newLink.trim() && !validation.valid) {
    throw new Error(validation.error || "Invalid meeting link URL.");
  }

  const normalizedUrl = validation.normalizedUrl;
  const platform = validation.platform;
  const patches: PlannedOccurrencePatch[] = [];
  let skippedHistoricalCount = 0;
  let skippedCustomOverrideCount = 0;

  if (params.scope === "SINGLE") {
    const target = params.occurrences.find((o) => o.id === params.targetOccurrenceId);
    if (!target) {
      return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
    }
    if (isHistoricalOccurrence(target, params.nowLagosDateKey)) {
      skippedHistoricalCount += 1;
      return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
    }
    const existingDefault = String(target.defaultMeetingLink || target.meetingLink || "").trim();
    const isSameAsDefault = Boolean(existingDefault && normalizedUrl === existingDefault);
    patches.push({
      id: target.id,
      meetingLink: normalizedUrl,
      ...(target.defaultMeetingLink !== undefined ? { defaultMeetingLink: existingDefault } : {}),
      linkSource: isSameAsDefault ? "INHERITED" : "CUSTOM",
      platform,
    });
    return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
  }

  if (params.scope === "RESET_TO_DEFAULT") {
    const target = params.occurrences.find((o) => o.id === params.targetOccurrenceId);
    if (!target) {
      return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
    }
    if (isHistoricalOccurrence(target, params.nowLagosDateKey)) {
      skippedHistoricalCount += 1;
      return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
    }
    const defaultLink = String(target.defaultMeetingLink || "").trim();
    const defVal = validateMeetingLinkUrl(defaultLink);
    patches.push({
      id: target.id,
      meetingLink: defVal.normalizedUrl,
      defaultMeetingLink: defVal.normalizedUrl,
      linkSource: "INHERITED",
      platform: defVal.platform,
    });
    return {
      patches,
      skippedHistoricalCount,
      skippedCustomOverrideCount,
      platform: defVal.platform,
      normalizedUrl: defVal.normalizedUrl,
    };
  }

  if (params.scope === "SELECTED_FUTURE") {
    const selectedSet = new Set(params.selectedOccurrenceIds || []);
    if (params.targetOccurrenceId) selectedSet.add(params.targetOccurrenceId);

    for (const occ of params.occurrences) {
      if (!selectedSet.has(occ.id)) continue;
      if (isHistoricalOccurrence(occ, params.nowLagosDateKey)) {
        skippedHistoricalCount += 1;
        continue;
      }
      const existingDefault = String(occ.defaultMeetingLink || "").trim();
      patches.push({
        id: occ.id,
        meetingLink: normalizedUrl,
        ...(existingDefault ? { defaultMeetingLink: existingDefault } : {}),
        linkSource: existingDefault && normalizedUrl === existingDefault ? "INHERITED" : "CUSTOM",
        platform,
      });
    }
    return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
  }

  if (params.scope === "DATE_RANGE") {
    const rangeStart = String(params.startDate || "").trim().slice(0, 10);
    const rangeEnd = String(params.endDate || "").trim().slice(0, 10);
    if (!rangeStart || !rangeEnd || rangeEnd < rangeStart) {
      throw new Error("A valid start date and end date are required for a date-range link update.");
    }

    for (const occ of params.occurrences) {
      const occDate = String(occ.date || "").trim().slice(0, 10);
      if (!occDate || occDate < rangeStart || occDate > rangeEnd) continue;
      if (isHistoricalOccurrence(occ, params.nowLagosDateKey)) {
        skippedHistoricalCount += 1;
        continue;
      }
      const resolved = resolveOccurrenceMeetingLink(occ);
      if (params.preserveCustomInDateRange && resolved.linkSource === "CUSTOM" && resolved.isOverridden) {
        skippedCustomOverrideCount += 1;
        continue;
      }
      const existingDefault = String(occ.defaultMeetingLink || "").trim();
      patches.push({
        id: occ.id,
        meetingLink: normalizedUrl,
        ...(existingDefault ? { defaultMeetingLink: existingDefault } : {}),
        linkSource: existingDefault && normalizedUrl === existingDefault ? "INHERITED" : "CUSTOM",
        platform,
      });
    }
    return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
  }

  // ALL_FUTURE_INHERITED or ALL_FUTURE
  const preserveCustom = params.scope === "ALL_FUTURE_INHERITED";
  for (const occ of params.occurrences) {
    if (isHistoricalOccurrence(occ, params.nowLagosDateKey)) {
      skippedHistoricalCount += 1;
      continue;
    }
    const resolved = resolveOccurrenceMeetingLink(occ);
    if (preserveCustom && resolved.linkSource === "CUSTOM" && resolved.isOverridden) {
      // Update the stored defaultMeetingLink for future reference, but preserve the tutor's custom link for this week/month
      skippedCustomOverrideCount += 1;
      continue;
    }
    patches.push({
      id: occ.id,
      meetingLink: normalizedUrl,
      defaultMeetingLink: normalizedUrl,
      linkSource: "INHERITED",
      platform,
    });
  }

  return { patches, skippedHistoricalCount, skippedCustomOverrideCount, platform, normalizedUrl };
}

export interface PlannedScheduleDeletion {
  hardDeleteIds: string[];
  protectedHistoricalIds: string[];
  protectedIds: string[];
  deletedCount: number;
  protectedHistoricalCount: number;
}

/**
 * Pure deletion planner (Section 11).
 * Protects any historical/completed session or any session that has recorded attendance
 * from ever being hard-deleted, preserving academic and attendance history.
 */
export function planScheduleDeletion(params: {
  occurrences: ScheduleOccurrenceLinkView[];
  scope: ScheduleDeleteScope;
  targetOccurrenceId?: string;
  selectedOccurrenceIds?: string[];
  fromDate?: string;
  nowLagosDateKey?: string;
  now?: Date;
  occurrenceIdsWithAttendance?: Set<string>;
}): PlannedScheduleDeletion {
  const attendanceSet = params.occurrenceIdsWithAttendance || new Set<string>();
  const lagosNow = params.nowLagosDateKey
    ? { dateKey: params.nowLagosDateKey, timeStr: "00:00", minutesOfDay: 0 }
    : getLagosNowParts(params.now || new Date());
  const hardDeleteIds: string[] = [];
  const protectedHistoricalIds: string[] = [];

  const isProtected = (occ: ScheduleOccurrenceLinkView): boolean => {
    if (attendanceSet.has(occ.id)) return true;
    const resolved = resolveAuthoritativeScheduleStatus(occ, lagosNow);
    if (
      resolved.effectiveStatus === "COMPLETED" ||
      resolved.effectiveStatus === "ATTENDED" ||
      resolved.effectiveStatus === "ABSENT" ||
      resolved.effectiveStatus === "NOT_COMPLETED"
    ) {
      return true;
    }
    const occDate = String(occ.date || "").trim().slice(0, 10);
    if (occDate && occDate < lagosNow.dateKey) {
      return true;
    }
    return false;
  };

  let candidates: ScheduleOccurrenceLinkView[] = [];
  if (params.scope === "SINGLE") {
    const target = params.occurrences.find((o) => o.id === params.targetOccurrenceId);
    if (target) candidates = [target];
  } else if (params.scope === "SELECTED_FUTURE") {
    const sel = new Set(params.selectedOccurrenceIds || []);
    if (params.targetOccurrenceId) sel.add(params.targetOccurrenceId);
    candidates = params.occurrences.filter((o) => sel.has(o.id));
  } else if (params.scope === "FUTURE_FROM_DATE") {
    const minDate = String(params.fromDate || lagosNow.dateKey).trim().slice(0, 10);
    candidates = params.occurrences.filter((o) => {
      const d = String(o.date || "").trim().slice(0, 10);
      return Boolean(d && d >= minDate);
    });
  } else {
    // SERIES
    candidates = params.occurrences.slice();
  }

  for (const occ of candidates) {
    if (isProtected(occ)) {
      protectedHistoricalIds.push(occ.id);
    } else {
      hardDeleteIds.push(occ.id);
    }
  }

  return {
    hardDeleteIds,
    protectedHistoricalIds,
    protectedIds: protectedHistoricalIds,
    deletedCount: hardDeleteIds.length,
    protectedHistoricalCount: protectedHistoricalIds.length,
  };
}

export interface CalendarDayCell {
  dateKey: string; // YYYY-MM-DD
  year: number;
  month: number; // 0-indexed (0 = Jan .. 11 = Dec)
  dayOfMonth: number;
  dayOfWeekIndex: number; // 0 = Monday .. 6 = Sunday
  weekdayIndex: number; // 0 = Monday .. 6 = Sunday
  inCurrentMonth: boolean;
  isCurrentMonth: boolean;
  isToday: boolean;
  isPast: boolean;
}

export interface MonthlyCalendarGrid {
  year: number;
  month: number; // 0-indexed
  monthLabel: string;
  weeks: CalendarDayCell[][]; // 5 or 6 rows × 7 columns (Monday-first)
  allCells: CalendarDayCell[];
  cells: CalendarDayCell[];
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function formatDateKeyUTC(year: number, monthZeroIndexed: number, day: number): string {
  const d = new Date(Date.UTC(year, monthZeroIndexed, day, 12, 0, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate()
  ).padStart(2, "0")}`;
}

/**
 * Generates a Monday-first 7-column monthly calendar grid (5 or 6 rows depending on the month).
 */
export function buildMonthlyCalendarGrid(
  year: number,
  monthZeroIndexed: number,
  todayDateKey: string = getLagosNowParts().dateKey
): MonthlyCalendarGrid {
  const firstOfMonth = new Date(Date.UTC(year, monthZeroIndexed, 1, 12, 0, 0));
  const normalizedYear = firstOfMonth.getUTCFullYear();
  const normalizedMonth = firstOfMonth.getUTCMonth();

  // Convert JS UTC day (0=Sun..6=Sat) to Monday-first index (0=Mon..6=Sun)
  const firstDayJs = firstOfMonth.getUTCDay();
  const leadingDays = (firstDayJs + 6) % 7;

  const daysInMonth = new Date(Date.UTC(normalizedYear, normalizedMonth + 1, 0, 12, 0, 0)).getUTCDate();
  const totalRequiredCells = leadingDays + daysInMonth;
  const rowCount = Math.ceil(totalRequiredCells / 7); // 4, 5, or 6 rows (minimum 5 for standard monthly feel)
  const finalRowCount = Math.max(5, rowCount);
  const totalCells = finalRowCount * 7;

  const allCells: CalendarDayCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - leadingDays + 1;
    const cellDate = new Date(Date.UTC(normalizedYear, normalizedMonth, dayOffset, 12, 0, 0));
    const cYear = cellDate.getUTCFullYear();
    const cMonth = cellDate.getUTCMonth();
    const cDay = cellDate.getUTCDate();
    const dateKey = formatDateKeyUTC(cYear, cMonth, cDay);
    const inCurrentMonth = cMonth === normalizedMonth && cYear === normalizedYear;
    const weekdayIndex = i % 7;

    allCells.push({
      dateKey,
      year: cYear,
      month: cMonth,
      dayOfMonth: cDay,
      dayOfWeekIndex: weekdayIndex,
      weekdayIndex,
      inCurrentMonth,
      isCurrentMonth: inCurrentMonth,
      isToday: dateKey === todayDateKey,
      isPast: dateKey < todayDateKey,
    });
  }

  const weeks: CalendarDayCell[][] = [];
  for (let r = 0; r < finalRowCount; r += 1) {
    weeks.push(allCells.slice(r * 7, (r + 1) * 7));
  }

  return {
    year: normalizedYear,
    month: normalizedMonth,
    monthLabel: `${MONTH_NAMES[normalizedMonth]} ${normalizedYear}`,
    weeks,
    allCells,
    cells: allCells,
  };
}

export type ScheduleViewerScope =
  | "ADMIN"
  | "TUTOR"
  | "SCHOOL"
  | "PARENT"
  | "STUDENT"
  | "INDIVIDUAL_STUDENT";

export type ScheduleClassification =
  | "UPCOMING"
  | "ONGOING"
  | "COMPLETED"
  | "HISTORICAL_EXCEPTION";

export interface NormalizedScheduleRecord {
  id: string;
  scheduleGroupId: string;
  targetType: string;
  title: string;
  programId: string;
  programName: string;
  viewerScope: ScheduleViewerScope;
  date: string;
  dayOfWeek: string;
  formattedDate: string;
  startTime: string;
  endTime: string;
  lagosNow: LagosNowParts;
  storedStatus: string;
  status: AuthoritativeScheduleStatus;
  isLiveNow: boolean;
  isAutoCompleted: boolean;
  isAutomaticallyCompleted: boolean;
  completionSource: "AUTOMATIC" | "MANUAL" | "TUTOR_OVERRIDE" | null;
  classification: ScheduleClassification;
  isUpcoming: boolean;
  isCompleted: boolean;
  isHistoricalException: boolean;
  deliveryMode: "online" | "physical";
  locationRoom: string;
  meetingLink: string;
  defaultMeetingLink: string;
  linkSource: MeetingLinkSource;
  platform: string;
  isLinkOverridden: boolean;
  isValidHttpsLink: boolean;
  rescheduleRelationship: {
    rescheduledFromId: string | null;
    rescheduledFromDate: string | null;
    rescheduledToDate: string | null;
    rescheduledToStartTime: string | null;
    rescheduledToEndTime: string | null;
    replacementId: string | null;
    rescheduleReason: string | null;
  };
  associations: {
    schoolId: string | null;
    schoolName: string | null;
    classLevel: string | null;
    classLevels: string[];
    studentId: string | null;
    studentName: string | null;
    parentId: string | null;
    parentName: string | null;
    tutorId: string | null;
    tutorName: string | null;
    matchedChildIds: string[];
    matchedChildNames: string[];
  };
}

const EXCEPTION_STATUSES = new Set<AuthoritativeScheduleStatus>([
  "CANCELLED",
  "RESCHEDULED",
  "ABSENT",
  "NOT_COMPLETED",
]);

export function classifyAuthoritativeSchedule(
  status: AuthoritativeScheduleStatus
): ScheduleClassification {
  if (status === "ONGOING") return "ONGOING";
  if (status === "COMPLETED" || status === "ATTENDED") return "COMPLETED";
  if (EXCEPTION_STATUSES.has(status)) return "HISTORICAL_EXCEPTION";
  return "UPCOMING";
}

/**
 * Normalizes any raw Firestore/API schedule document into the canonical contract
 * consumed identically by APIs, Student, Individual Student, Parent, School, Tutor, and Admin dashboards.
 */
export function normalizeScheduleForViewer<T extends Record<string, any>>(
  raw: T,
  options?: {
    viewerScope?: ScheduleViewerScope;
    nowOrLagos?: Date | LagosNowParts;
    matchedChildIds?: string[];
    matchedChildNames?: string[];
  }
): T & NormalizedScheduleRecord {
  const lagosNow =
    options?.nowOrLagos && typeof (options.nowOrLagos as LagosNowParts).dateKey === "string"
      ? (options.nowOrLagos as LagosNowParts)
      : getLagosNowParts((options?.nowOrLagos as Date) || new Date());

  const date = String(raw.date || "").trim().slice(0, 10);
  const startTime = String(raw.startTime || raw.daySessionStartTime || "").trim();
  const endTime = String(raw.endTime || raw.daySessionEndTime || "").trim();
  const resolvedStatus = resolveAuthoritativeScheduleStatus(
    {
      id: String(raw.id || ""),
      date,
      startTime,
      endTime,
      status: raw.status,
      completionSource: raw.completionSource,
      notCompletedReason: raw.notCompletedReason,
      archivedAt: raw.archivedAt,
      isArchived: raw.isArchived,
    },
    lagosNow
  );

  const linkInfo = resolveOccurrenceMeetingLink({
    id: String(raw.id || ""),
    meetingLink: raw.meetingLink,
    defaultMeetingLink: raw.defaultMeetingLink,
    linkSource: raw.linkSource,
    platform: raw.platform,
  });
  const deliveryMode =
    String(raw.deliveryMode || "online").trim().toLowerCase() === "physical"
      ? "physical"
      : "online";
  const linkValidation = validateMeetingLinkUrl(linkInfo.effectiveLink);
  const safeHttpsLink =
    deliveryMode === "online" && linkInfo.effectiveLink && linkValidation.valid
      ? linkValidation.normalizedUrl
      : "";

  const classification = classifyAuthoritativeSchedule(resolvedStatus.effectiveStatus);
  const classLevels = Array.isArray(raw.classLevels)
    ? raw.classLevels.map((v: unknown) => String(v || "").trim()).filter(Boolean)
    : raw.classLevel
      ? [String(raw.classLevel).trim()]
      : [];

  const matchedChildIds = Array.from(
    new Set([
      ...(Array.isArray(raw.matchedChildIds) ? raw.matchedChildIds.map(String) : []),
      ...(options?.matchedChildIds || []),
    ].filter(Boolean))
  );
  const matchedChildNames = Array.from(
    new Set([
      ...(Array.isArray(raw.matchedChildNames) ? raw.matchedChildNames.map(String) : []),
      ...(options?.matchedChildNames || []),
    ].filter(Boolean))
  );

  const replacementId =
    raw.replacementId
      ? String(raw.replacementId)
      : raw.rescheduledToDate && raw.rescheduledToStartTime
        ? `${String(raw.id || "")}-rescheduled-${String(raw.rescheduledToDate)}-${String(
            raw.rescheduledToStartTime
          ).replace(":", "")}`
        : null;

  return {
    ...raw,
    id: String(raw.id || ""),
    scheduleGroupId: String(raw.scheduleGroupId || raw.id || ""),
    targetType: String(raw.targetType || (raw.schoolId ? "SCHOOL" : "STUDENT")).toUpperCase(),
    title: String(raw.title || raw.programName || "Class Session").trim(),
    programId: String(raw.programId || raw.programmeId || "").trim(),
    programName: String(raw.programName || raw.programmeName || raw.title || "").trim(),
    viewerScope: options?.viewerScope || "STUDENT",
    date,
    dayOfWeek: String(raw.dayOfWeek || "").trim() || getLagosDayOfWeek(date),
    formattedDate: formatDateKeyFriendly(date),
    startTime,
    endTime,
    lagosNow,
    storedStatus: resolvedStatus.storedStatus,
    status: resolvedStatus.effectiveStatus,
    isLiveNow: resolvedStatus.isLiveNow,
    isAutoCompleted: resolvedStatus.isAutoCompleted,
    isAutomaticallyCompleted: resolvedStatus.isAutomaticallyCompleted,
    completionSource: resolvedStatus.completionSource,
    classification,
    isUpcoming: classification === "UPCOMING",
    isCompleted: classification === "COMPLETED",
    isHistoricalException: classification === "HISTORICAL_EXCEPTION",
    deliveryMode,
    locationRoom: deliveryMode === "physical" ? String(raw.locationRoom || "").trim() : "",
    meetingLink: safeHttpsLink,
    defaultMeetingLink:
      linkInfo.defaultMeetingLink && validateMeetingLinkUrl(linkInfo.defaultMeetingLink).valid
        ? validateMeetingLinkUrl(linkInfo.defaultMeetingLink).normalizedUrl
        : "",
    linkSource: linkInfo.linkSource,
    platform: deliveryMode === "physical" ? "In-Person" : linkInfo.platform,
    isLinkOverridden: linkInfo.isOverridden,
    isValidHttpsLink: Boolean(safeHttpsLink),
    rescheduleRelationship: {
      rescheduledFromId: raw.rescheduledFromId ? String(raw.rescheduledFromId) : null,
      rescheduledFromDate: raw.rescheduledFromDate ? String(raw.rescheduledFromDate) : null,
      rescheduledToDate: raw.rescheduledToDate ? String(raw.rescheduledToDate) : null,
      rescheduledToStartTime: raw.rescheduledToStartTime
        ? String(raw.rescheduledToStartTime)
        : raw.rescheduledStartTime
          ? String(raw.rescheduledStartTime)
          : null,
      rescheduledToEndTime: raw.rescheduledToEndTime
        ? String(raw.rescheduledToEndTime)
        : raw.rescheduledEndTime
          ? String(raw.rescheduledEndTime)
          : null,
      replacementId,
      rescheduleReason: raw.rescheduleReason
        ? String(raw.rescheduleReason)
        : raw.rescheduledReason
          ? String(raw.rescheduledReason)
          : null,
    },
    associations: {
      schoolId: raw.schoolId ? String(raw.schoolId) : null,
      schoolName: raw.schoolName ? String(raw.schoolName) : null,
      classLevel: classLevels[0] || (raw.classLevel ? String(raw.classLevel) : null),
      classLevels,
      studentId: raw.studentId ? String(raw.studentId) : null,
      studentName: raw.studentName ? String(raw.studentName) : null,
      parentId: raw.parentId ? String(raw.parentId) : null,
      parentName: raw.parentName ? String(raw.parentName) : null,
      tutorId: raw.tutorId ? String(raw.tutorId) : null,
      tutorName: raw.tutorName ? String(raw.tutorName) : null,
      matchedChildIds,
      matchedChildNames,
    },
    matchedChildIds,
    matchedChildNames,
  };
}

export const REASON_REQUIRED_STATUSES = new Set<AuthoritativeScheduleStatus>([
  "ABSENT",
  "CANCELLED",
  "RESCHEDULED",
  "NOT_COMPLETED",
]);

export interface ValidatedStatusTransition {
  ok: true;
  status: AuthoritativeScheduleStatus;
  reason: string;
  idempotent: boolean;
  newDate?: string;
  newStartTime?: string;
  newEndTime?: string;
  replacementId?: string;
}

export interface RejectedStatusTransition {
  ok: false;
  statusCode: number;
  error: string;
}

/**
 * Pure validator for schedule status transitions and rescheduling.
 * Guarantees strict allowlisting, required reasons, date/time validity, and idempotency.
 */
export function validateStatusTransitionRequest(params: {
  existing: Record<string, any>;
  scheduleId: string;
  status: unknown;
  reason?: unknown;
  newDate?: unknown;
  newStartTime?: unknown;
  newEndTime?: unknown;
  now?: Date;
}): ValidatedStatusTransition | RejectedStatusTransition {
  const rawStatus = String(params.status || "").trim().toUpperCase();
  if (!isValidScheduleStatus(rawStatus)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid schedule status "${rawStatus || ""}".`,
    };
  }
  const status = rawStatus as AuthoritativeScheduleStatus;
  const reason = String(params.reason || "").trim();

  if (REASON_REQUIRED_STATUSES.has(status) && reason.length < 2) {
    return {
      ok: false,
      statusCode: 400,
      error: `A descriptive reason is required when marking a class ${status.toLowerCase().replace(/_/g, " ")}.`,
    };
  }

  const existingStatus = String(params.existing?.status || "SCHEDULED").trim().toUpperCase();

  if (status === "RESCHEDULED") {
    const newDate = String(params.newDate || "").trim();
    const newStartTime = String(params.newStartTime || "").trim();
    const newEndTime = String(params.newEndTime || "").trim();

    if (!isValidDateKey(newDate)) {
      return { ok: false, statusCode: 400, error: "A valid reschedule date (YYYY-MM-DD) is required." };
    }
    if (!isValidTime24(newStartTime) || !isValidTime24(newEndTime)) {
      return { ok: false, statusCode: 400, error: "Valid start and end times (HH:mm) are required." };
    }
    if (parseTimeToMinutes(newEndTime) <= parseTimeToMinutes(newStartTime)) {
      return { ok: false, statusCode: 400, error: "Rescheduled end time must be after start time." };
    }
    if (
      newDate === String(params.existing?.date || "").trim() &&
      newStartTime === String(params.existing?.startTime || "").trim() &&
      newEndTime === String(params.existing?.endTime || "").trim()
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: "The rescheduled class must move to a different date or time slot.",
      };
    }

    const lagosNow = getLagosNowParts(params.now || new Date());
    if (
      newDate < lagosNow.dateKey ||
      (newDate === lagosNow.dateKey && parseTimeToMinutes(newEndTime) <= lagosNow.minutesOfDay)
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: "Rescheduled session must be scheduled in an active or future Africa/Lagos time slot.",
      };
    }

    const replacementId = `${params.scheduleId}-rescheduled-${newDate}-${newStartTime.replace(":", "")}`;
    const alreadySameReschedule =
      existingStatus === "RESCHEDULED" &&
      String(params.existing?.rescheduledToDate || "") === newDate &&
      String(params.existing?.rescheduledToStartTime || "") === newStartTime &&
      String(params.existing?.rescheduledToEndTime || "") === newEndTime;

    return {
      ok: true,
      status,
      reason,
      idempotent: alreadySameReschedule,
      newDate,
      newStartTime,
      newEndTime,
      replacementId,
    };
  }

  const existingReason =
    status === "ABSENT"
      ? String(params.existing?.absenceReason || "")
      : status === "CANCELLED"
        ? String(params.existing?.cancellationReason || "")
        : status === "NOT_COMPLETED"
          ? String(params.existing?.notCompletedReason || "")
          : "";

  const idempotent =
    existingStatus === status &&
    (!REASON_REQUIRED_STATUSES.has(status) || existingReason.trim() === reason);

  return {
    ok: true,
    status,
    reason,
    idempotent,
  };
}

/**
 * Builds a clean replacement occurrence payload without leaking stale historical fields
 * (absenceReason, cancellationReason, completedAt, previous reschedule targets, etc.).
 */
export function buildRescheduleReplacementPayload(params: {
  sourceSchedule: Record<string, any>;
  sourceId: string;
  replacementId: string;
  newDate: string;
  newStartTime: string;
  newEndTime: string;
  reason: string;
  now?: Date;
}): Record<string, any> {
  const now = params.now || new Date();
  const cleanSource = { ...params.sourceSchedule };
  const staleFields = [
    "absenceReason",
    "cancellationReason",
    "notCompletedReason",
    "completionSource",
    "completedAt",
    "rescheduledToDate",
    "rescheduledToStartTime",
    "rescheduledToEndTime",
    "rescheduledDate",
    "rescheduledStartTime",
    "rescheduledEndTime",
    "rescheduleReason",
    "replacementId",
    "statusUpdatedAt",
    "statusUpdatedBy",
    "statusUpdatedByName",
    "statusUpdatedByRole",
    "previousStatus",
    "subClassStatuses",
    "holidayWeek",
  ];
  for (const field of staleFields) {
    delete cleanSource[field];
  }

  return {
    ...cleanSource,
    id: params.replacementId,
    date: params.newDate,
    dayOfWeek: getLagosDayOfWeek(params.newDate),
    startTime: params.newStartTime,
    endTime: params.newEndTime,
    daySessionStartTime: params.newStartTime,
    daySessionEndTime: params.newEndTime,
    status: "SCHEDULED",
    rescheduledFromId: params.sourceId,
    rescheduledFromDate: String(params.sourceSchedule.date || ""),
    rescheduledReason: params.reason,
    createdAt: now,
    updatedAt: now,
  };
}
