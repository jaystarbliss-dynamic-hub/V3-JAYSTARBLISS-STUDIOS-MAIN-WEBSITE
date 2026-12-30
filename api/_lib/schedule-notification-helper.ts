/**
 * Authoritative Schedule Notification & Reminder Helper.
 *
 * Enforces two platform-wide invariants:
 * 1. Conflicted, draft, pending-confirmation, cancelled, or rescheduled classes
 *    MUST NEVER trigger normal class confirmation or reminder notifications.
 * 2. Every schedule notification/email renders the class date and time in the
 *    recipient's effective IANA time zone (with the original scheduling time zone
 *    noted when different) and generates deterministic deduplication keys so
 *    cancellation/rescheduling alerts are never sent twice.
 */

import {
  ORG_DEFAULT_TIME_ZONE,
  isValidIanaTimeZone,
  projectScheduleToViewerTimeZone,
} from "./timezone-core.ts";
import {
  isConflictedSchedule,
  isScheduleActiveEligible,
} from "./schedule-link-planner.ts";

export type ScheduleNotificationKind =
  | "CONFIRMATION"
  | "REMINDER"
  | "CANCELLATION"
  | "RESCHEDULED"
  | "TIME_ANCHOR_SHIFT"
  | "DST_TRANSITION"
  | "CONFLICT_ADMIN_ALERT";

export interface ScheduleNotificationEligibility {
  eligible: boolean;
  reason: string;
  dedupeKey: string;
}

export interface FormattedScheduleNotification {
  subject: string;
  summaryLine: string;
  recipientTimeZone: string;
  sourceTimeZone: string;
  recipientDateLabel: string;
  recipientTimeRange: string;
  sourceDateLabel: string;
  sourceTimeRange: string;
  differsFromSourceTimeZone: boolean;
  dedupeKey: string;
}

export function buildScheduleNotificationDedupeId(
  scheduleId: string,
  recipientId: string,
  kind: ScheduleNotificationKind,
  revisionToken?: string
): string {
  const cleanSched = String(scheduleId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
  const cleanRecip = String(recipientId || "recipient").replace(/[^a-zA-Z0-9_-]/g, "_");
  const cleanRev = revisionToken
    ? `__${String(revisionToken).replace(/[^a-zA-Z0-9_-]/g, "_")}`
    : "";
  return `sched_notif__${kind.toLowerCase()}__${cleanSched}__${cleanRecip}${cleanRev}`;
}

/**
 * Authoritative guard deciding whether a schedule notification/reminder may be sent.
 */
export function evaluateScheduleNotificationEligibility(
  schedule: Record<string, any> & {
    id?: string;
    date?: string;
    startTime?: string;
    endTime?: string;
    startAt?: unknown;
    endAt?: unknown;
    rescheduledToId?: string;
    updatedAt?: unknown;
  },
  recipientId: string,
  kind: ScheduleNotificationKind,
  _now: Date = new Date()
): ScheduleNotificationEligibility {
  const scheduleId = String(schedule.id || "unknown");
  const revToken =
    kind === "RESCHEDULED"
      ? String(schedule.rescheduledToId || schedule.date || "")
      : String(schedule.date || "");
  const dedupeKey = buildScheduleNotificationDedupeId(scheduleId, recipientId, kind, revToken);

  if (kind === "CONFLICT_ADMIN_ALERT") {
    const conflicted = isConflictedSchedule(schedule) || Boolean((schedule as Record<string, unknown>).hasPendingConflict);
    return {
      eligible: conflicted,
      reason: conflicted ? "Schedule has an unresolved conflict for admin review." : "Schedule has no unresolved conflict.",
      dedupeKey,
    };
  }

  if (kind === "CONFIRMATION" || kind === "REMINDER" || kind === "TIME_ANCHOR_SHIFT" || kind === "DST_TRANSITION") {
    if (!isScheduleActiveEligible(schedule)) {
      return {
        eligible: false,
        reason: isConflictedSchedule(schedule)
          ? "Suppressed: schedule is conflicted and not confirmed."
          : "Suppressed: schedule is not active-eligible for normal class notifications.",
        dedupeKey,
      };
    }
    return {
      eligible: true,
      reason: "Active confirmed schedule eligible for notification.",
      dedupeKey,
    };
  }

  if (kind === "CANCELLATION") {
    const rawStatus = String(schedule.status || "").trim().toUpperCase();
    if (rawStatus !== "CANCELLED") {
      return {
        eligible: false,
        reason: "Schedule status is not CANCELLED.",
        dedupeKey,
      };
    }
    return {
      eligible: true,
      reason: "Confirmed class cancellation eligible for one-time participant notice.",
      dedupeKey,
    };
  }

  if (kind === "RESCHEDULED") {
    const rawStatus = String(schedule.status || "").trim().toUpperCase();
    if (rawStatus !== "RESCHEDULED") {
      return {
        eligible: false,
        reason: "Schedule status is not RESCHEDULED.",
        dedupeKey,
      };
    }
    return {
      eligible: true,
      reason: "Rescheduled class eligible for one-time participant notice.",
      dedupeKey,
    };
  }

  return {
    eligible: false,
    reason: "Unsupported schedule notification type.",
    dedupeKey,
  };
}

/**
 * Formats a schedule notification or email summary in the recipient's effective IANA time zone.
 */
export function formatScheduleNotificationContent(
  schedule: Record<string, any> & {
    id?: string;
    title?: string;
    programTitle?: string;
    tutorName?: string;
  },
  recipientTimeZone: string | null | undefined,
  recipientId: string,
  kind: ScheduleNotificationKind
): FormattedScheduleNotification {
  const safeRecipientTz = isValidIanaTimeZone(recipientTimeZone)
    ? String(recipientTimeZone).trim()
    : ORG_DEFAULT_TIME_ZONE;
  const projection = projectScheduleToViewerTimeZone(schedule, safeRecipientTz);
  const title = String(schedule.title || schedule.programTitle || "Class Session").trim();
  const dedupeKey = buildScheduleNotificationDedupeId(
    String(schedule.id || "unknown"),
    recipientId,
    kind,
    projection.displayDate
  );

  const localLine = `${projection.displayFormattedDate}, ${projection.displayTimeRange12} (${projection.viewerTimeZone} · ${projection.displayTimeZoneAbbr})`;
  const sourceNote = projection.differsFromSourceTimeZone
    ? ` [Scheduled: ${projection.sourceFormattedDate}, ${projection.sourceTimeRange12} ${projection.scheduleTimeZone}]`
    : "";

  let subject = `Class Update: ${title}`;
  let summaryLine = `${title} — ${localLine}${sourceNote}`;

  if (kind === "CONFIRMATION") {
    subject = `Class Confirmed: ${title}`;
    summaryLine = `Your class "${title}" is confirmed for ${localLine}.${sourceNote}`;
  } else if (kind === "REMINDER") {
    subject = `Upcoming Class Reminder: ${title}`;
    summaryLine = `Reminder: "${title}" starts on ${localLine}.${sourceNote}`;
  } else if (kind === "CANCELLATION") {
    subject = `Class Cancelled: ${title}`;
    summaryLine = `"${title}" originally scheduled for ${localLine} has been cancelled.${sourceNote}`;
  } else if (kind === "RESCHEDULED") {
    subject = `Class Rescheduled: ${title}`;
    summaryLine = `"${title}" originally scheduled for ${localLine} has been rescheduled.${sourceNote}`;
  } else if (kind === "TIME_ANCHOR_SHIFT") {
    subject = `Class Time Anchor Updated: ${title}`;
    summaryLine = `Updated timetable time for "${title}": ${localLine}.${sourceNote}`;
  } else if (kind === "DST_TRANSITION") {
    subject = `Class Time Adjustment Notice: ${title}`;
    summaryLine = `Upcoming seasonal daylight-saving time change adjusts "${title}" to ${localLine}.${sourceNote}`;
  } else if (kind === "CONFLICT_ADMIN_ALERT") {
    subject = `Scheduling Conflict Requires Review: ${title}`;
    summaryLine = `Action required: "${title}" (${localLine}) has a scheduling conflict.${sourceNote}`;
  }

  return {
    subject,
    summaryLine,
    recipientTimeZone: projection.viewerTimeZone,
    sourceTimeZone: projection.scheduleTimeZone,
    recipientDateLabel: projection.displayFormattedDate,
    recipientTimeRange: projection.displayTimeRange12,
    sourceDateLabel: projection.sourceFormattedDate,
    sourceTimeRange: projection.sourceTimeRange12,
    differsFromSourceTimeZone: projection.differsFromSourceTimeZone,
    dedupeKey,
  };
}
