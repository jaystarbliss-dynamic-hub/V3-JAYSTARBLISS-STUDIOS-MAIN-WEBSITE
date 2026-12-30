/**
 * Pure Daylight-Saving & Time-Zone Transition Shift Scanner (Workstream D)
 *
 * Detects upcoming occurrences in a recurring class series whose local wall-clock time
 * in a specific participant's IANA time zone shifts due to a seasonal DST transition in
 * either the anchor time zone or the participant's local time zone.
 *
 * Design guarantees:
 *  - Participants whose local clock and anchor zone experience NO offset shift
 *    (e.g., Lagos <-> Lagos WAT constant UTC+1) NEVER receive spurious DST alerts.
 *  - Generates deterministic deduplication IDs tied to `(scheduleGroupId, recipientKey, transitionDate, previousTime, newTime)`
 *    so repeated scheduled runs are 100% idempotent.
 */

import {
  ORG_DEFAULT_TIME_ZONE,
  getTimeZoneOffsetMinutesAtInstant,
  instantToZonedParts,
  normalizeIanaTimeZone,
  projectScheduleToViewerTimeZone,
  resolveScheduleInstants,
  type RecurrenceAnchorMode,
} from "./timezone-core.ts";
import { isScheduleActiveEligible } from "./schedule-link-planner.ts";

export interface DstShiftDetectionItem {
  dedupeKey: string;
  scheduleGroupId: string;
  scheduleId: string;
  title: string;
  programName: string;
  anchorTimeZone: string;
  anchorMode: RecurrenceAnchorMode;
  recipientTimeZone: string;
  transitionDate: string;
  previousDateLabel: string;
  previousLocalTimeRange: string;
  previousTimeZoneAbbr: string;
  newDateLabel: string;
  newLocalTimeRange: string;
  newTimeZoneAbbr: string;
  anchorLocalTimeRange: string;
  shiftMinutes: number;
  summary: string;
}

export function buildDstTransitionAlertKey(params: {
  scheduleGroupId: string;
  recipientKey: string;
  transitionDate: string;
  previousLocalTimeRange: string;
  newLocalTimeRange: string;
}): string {
  const clean = (v: string) =>
    String(v || "none")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  return [
    "dst_shift",
    clean(params.scheduleGroupId).slice(0, 48),
    clean(params.recipientKey).slice(0, 48),
    clean(params.transitionDate),
    clean(params.previousLocalTimeRange),
    clean(params.newLocalTimeRange),
  ].join("__");
}

/**
 * Given all occurrences in a recurring schedule group (`scheduleGroupId`), evaluates
 * whether any upcoming session within `windowDays` (default 21) shifts in `recipientTimeZone`
 * compared to the baseline established by earlier active sessions in the same series.
 */
export function detectUpcomingDstShiftForRecipient(params: {
  seriesSchedules: Array<Record<string, any>>;
  recipientTimeZone: string;
  recipientKey: string;
  now?: Date;
  windowDays?: number;
}): DstShiftDetectionItem | null {
  const now = params.now || new Date();
  const windowDays = Math.max(1, Math.min(60, Number(params.windowDays || 21)));
  const windowEndMs = now.getTime() + windowDays * 86_400_000;
  const recipientTz = normalizeIanaTimeZone(params.recipientTimeZone, ORG_DEFAULT_TIME_ZONE);

  const hydrated = (params.seriesSchedules || [])
    .map((raw) => {
      const instants = resolveScheduleInstants(raw);
      return { raw, instants };
    })
    .filter(
      ({ raw, instants }) =>
        instants.startAt &&
        instants.endAt &&
        instants.startAtMs !== null &&
        (isScheduleActiveEligible(raw) || instants.endAtMs! <= now.getTime()) &&
        !["CANCELLED", "RESCHEDULED"].includes(String(raw.status || "").toUpperCase())
    )
    .sort((a, b) => (a.instants.startAtMs || 0) - (b.instants.startAtMs || 0));

  if (hydrated.length < 2) return null;

  const upcomingInWindow = hydrated.filter(
    ({ raw, instants }) =>
      instants.startAtMs! > now.getTime() &&
      instants.startAtMs! <= windowEndMs &&
      isScheduleActiveEligible(raw)
  );
  if (upcomingInWindow.length === 0) return null;

  // Determine the baseline occurrence just before the upcoming window (or earliest occurrence in series)
  const firstUpcomingMs = upcomingInWindow[0].instants.startAtMs!;
  const beforeUpcoming = hydrated.filter(({ instants }) => instants.startAtMs! < firstUpcomingMs);
  const baselineEntry = beforeUpcoming.length > 0 ? beforeUpcoming[beforeUpcoming.length - 1] : upcomingInWindow[0];

  const baseRec = baselineEntry.raw;
  const baseProj = projectScheduleToViewerTimeZone(baseRec, recipientTz);
  const baseAnchorParts = instantToZonedParts(baselineEntry.instants.startAt!, baseProj.scheduleTimeZone);
  const baseRecipientOffset = getTimeZoneOffsetMinutesAtInstant(baselineEntry.instants.startAtMs!, recipientTz);
  const baseAnchorOffset = getTimeZoneOffsetMinutesAtInstant(
    baselineEntry.instants.startAtMs!,
    baseProj.scheduleTimeZone
  );

  for (const { raw, instants } of upcomingInWindow) {
    if (instants.startAtMs === baselineEntry.instants.startAtMs) continue;
    const nextProj = projectScheduleToViewerTimeZone(raw, recipientTz);
    const nextRecipientOffset = getTimeZoneOffsetMinutesAtInstant(instants.startAtMs!, recipientTz);
    const nextAnchorOffset = getTimeZoneOffsetMinutesAtInstant(instants.startAtMs!, nextProj.scheduleTimeZone);

    // Did either the recipient's local start/end wall-clock shift OR did the offset gap change?
    const localTimeChanged =
      nextProj.displayStartTime !== baseProj.displayStartTime ||
      nextProj.displayEndTime !== baseProj.displayEndTime;
    const relativeOffsetChanged =
      nextRecipientOffset - nextAnchorOffset !== baseRecipientOffset - baseAnchorOffset;

    if (!localTimeChanged && !relativeOffsetChanged) {
      continue;
    }

    const shiftMinutes =
      nextRecipientOffset - nextAnchorOffset - (baseRecipientOffset - baseAnchorOffset);
    const scheduleGroupId = String(raw.scheduleGroupId || raw.id || "series");
    const scheduleId = String(raw.id || "");
    const title = String(raw.title || raw.programName || "Class Session").trim();
    const programName = String(raw.programName || title).trim();
    const anchorMode: RecurrenceAnchorMode =
      String(raw.recurrenceAnchorMode || "").toUpperCase() === "STUDENT_LOCAL_TIME"
        ? "STUDENT_LOCAL_TIME"
        : "TUTOR_LOCAL_TIME";
    const anchorTz = normalizeIanaTimeZone(
      raw.recurrenceAnchorTimeZone || nextProj.scheduleTimeZone,
      ORG_DEFAULT_TIME_ZONE
    );

    const previousLocalTimeRange = `${baseProj.displayTimeRange12} (${baseProj.displayTimeZoneAbbr})`;
    const newLocalTimeRange = `${nextProj.displayTimeRange12} (${nextProj.displayTimeZoneAbbr})`;
    const anchorLocalTimeRange = `${nextProj.sourceTimeRange12} (${nextProj.sourceTimeZoneAbbr} · ${anchorTz})`;

    const dedupeKey = buildDstTransitionAlertKey({
      scheduleGroupId,
      recipientKey: params.recipientKey,
      transitionDate: nextProj.displayDate,
      previousLocalTimeRange,
      newLocalTimeRange,
    });

    return {
      dedupeKey,
      scheduleGroupId,
      scheduleId,
      title,
      programName,
      anchorTimeZone: anchorTz,
      anchorMode,
      recipientTimeZone: recipientTz,
      transitionDate: nextProj.displayDate,
      previousDateLabel: `${baseProj.displayFormattedDate} (${baseAnchorParts.shortZoneName})`,
      previousLocalTimeRange,
      previousTimeZoneAbbr: baseProj.displayTimeZoneAbbr,
      newDateLabel: nextProj.displayFormattedDateLong,
      newLocalTimeRange,
      newTimeZoneAbbr: nextProj.displayTimeZoneAbbr,
      anchorLocalTimeRange,
      shiftMinutes,
      summary: `Due to a seasonal clock change around ${nextProj.displayFormattedDate}, "${title}" will move from ${previousLocalTimeRange} to ${newLocalTimeRange} in your ${recipientTz} local time (still anchored at ${anchorLocalTimeRange}).`,
    };
  }

  return null;
}
