import React, { useMemo, useState, useEffect } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  List,
  MapPin,
  Plus,
  School,
  User,
  Users,
  Video,
  X,
  CheckCircle2,
  AlertCircle,
  Link2,
} from 'lucide-react';
import {
  buildMonthlyCalendarGrid,
  formatTimeRange12h,
  formatTime12h,
  getDateKeyInTimeZone,
  getLagosNowParts,
  getTimeZoneAbbreviation,
  isConflictedSchedule,
  isScheduleVisibleToNonAdmin,
  isValidIanaTimeZone,
  projectScheduleToViewerTimeZone,
  resolveAuthoritativeScheduleStatus,
  resolveOccurrenceMeetingLink,
  validateMeetingLink,
} from '../../lib/scheduleEngine';
import { useTimeZone } from '../../contexts/TimeZoneContext';

export interface CalendarScheduleItem {
  id: string;
  scheduleGroupId?: string;
  title?: string;
  programId?: string;
  programName?: string;
  date: string;
  dayOfWeek?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
  status?: string;
  completionSource?: string | null;
  isAutomaticallyCompleted?: boolean;
  targetType?: string;
  schoolId?: string;
  schoolName?: string;
  studentId?: string;
  studentName?: string;
  matchedChildNames?: string[];
  matchedChildIds?: string[];
  classLevel?: string;
  classLevels?: string[];
  tutorId?: string;
  tutorName?: string;
  deliveryMode?: 'online' | 'physical' | string;
  locationRoom?: string;
  meetingLink?: string;
  defaultMeetingLink?: string;
  linkSource?: string;
  platform?: string;
  absenceReason?: string;
  cancellationReason?: string;
  rescheduleReason?: string;
  notCompletedReason?: string;
  rescheduledToDate?: string;
  rescheduledToStartTime?: string;
  rescheduledToEndTime?: string;
  attendanceRecorded?: boolean;
  attendanceCount?: number;
  [key: string]: any;
}

export interface UnifiedMonthlyCalendarProps {
  schedules: CalendarScheduleItem[];
  viewMode?: 'CALENDAR' | 'LIST';
  onViewModeChange?: (mode: 'CALENDAR' | 'LIST') => void;
  selectedDateKey?: string;
  onSelectDateKey?: (dateKey: string) => void;
  onCreateOnDate?: (dateKey: string) => void;
  renderSessionActions?: (session: CalendarScheduleItem) => React.ReactNode;
  showAttendanceBadge?: boolean;
  attendanceScheduleIds?: Set<string>;
  emptyDayMessage?: string;
  headerActionsSlot?: React.ReactNode;
  accentTheme?: 'dark' | 'light';
  /** Optional explicit viewer IANA time zone; defaults to active user's TimeZoneContext. */
  viewerTimeZone?: string;
  /** When false (default), CONFLICTED/DRAFT/PENDING_CONFIRMATION items are strictly excluded. */
  allowUnconfirmedDisplay?: boolean;
}

const WEEKDAYS_FULL = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAYS_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function getScheduleStatusPresentation(session: CalendarScheduleItem) {
  const lagosNow = getLagosNowParts();
  const resolved = resolveAuthoritativeScheduleStatus(session as Record<string, unknown>, lagosNow);
  const status = resolved.status;
  const isAutoCompleted =
    status === 'COMPLETED' &&
    (resolved.completionSource === 'AUTOMATIC' ||
      session.completionSource === 'AUTOMATIC' ||
      resolved.isAutomaticallyCompleted);

  switch (status) {
    case 'ONGOING':
      return {
        status,
        label: 'Live / Ongoing',
        shortLabel: 'LIVE',
        dotClass: 'bg-emerald-500 animate-pulse',
        textClass: 'text-emerald-600 dark:text-emerald-400',
        pillClass: 'text-emerald-600 dark:text-emerald-400',
        cellChipClass:
          'bg-emerald-50 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-500/40',
      };
    case 'COMPLETED':
      return {
        status: 'COMPLETED',
        label: isAutoCompleted ? 'Completed (Auto)' : 'Completed',
        shortLabel: 'Done',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-600 dark:text-emerald-400',
        pillClass: 'text-emerald-600 dark:text-emerald-400',
        cellChipClass:
          'bg-emerald-50/80 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-500/30',
      };
    case 'ATTENDED':
      return {
        status: 'ATTENDED',
        label: 'Attended',
        shortLabel: 'Attended',
        dotClass: 'bg-teal-500',
        textClass: 'text-teal-600 dark:text-teal-400',
        pillClass: 'text-teal-600 dark:text-teal-400',
        cellChipClass:
          'bg-teal-50/80 dark:bg-teal-500/15 text-teal-800 dark:text-teal-200 border-teal-200 dark:border-teal-500/30',
      };
    case 'NOT_COMPLETED':
      return {
        status,
        label: 'Not Completed',
        shortLabel: 'Not Held',
        dotClass: 'bg-slate-400',
        textClass: 'text-slate-600 dark:text-slate-400',
        pillClass: 'text-slate-600 dark:text-slate-400',
        cellChipClass:
          'bg-slate-100 dark:bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-500/30',
      };
    case 'ABSENT':
      return {
        status,
        label: 'Absent',
        shortLabel: 'Absent',
        dotClass: 'bg-rose-500',
        textClass: 'text-rose-600 dark:text-rose-400',
        pillClass: 'text-rose-600 dark:text-rose-400',
        cellChipClass:
          'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-500/30',
      };
    case 'CANCELLED':
      return {
        status,
        label: 'Cancelled',
        shortLabel: 'Cancelled',
        dotClass: 'bg-rose-500',
        textClass: 'text-rose-600 dark:text-rose-400',
        pillClass: 'text-rose-600 dark:text-rose-400',
        cellChipClass:
          'bg-rose-50/70 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-500/30 line-through opacity-80',
      };
    case 'RESCHEDULED':
      return {
        status,
        label: 'Rescheduled',
        shortLabel: 'Moved',
        dotClass: 'bg-indigo-500',
        textClass: 'text-indigo-600 dark:text-indigo-400',
        pillClass: 'text-indigo-600 dark:text-indigo-400',
        cellChipClass:
          'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border-indigo-200 dark:border-indigo-500/30',
      };
    case 'CONFLICTED':
      return {
        status,
        label: 'Conflict Pending Review',
        shortLabel: 'Conflict',
        dotClass: 'bg-red-600',
        textClass: 'text-red-600 dark:text-red-400',
        pillClass: 'text-red-600 dark:text-red-400',
        cellChipClass:
          'bg-red-50 dark:bg-red-500/20 text-red-700 dark:text-red-200 border-red-200 dark:border-red-500/40',
      };
    case 'DRAFT':
    case 'PENDING_CONFIRMATION':
      return {
        status,
        label: 'Pending Confirmation',
        shortLabel: 'Pending',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-600 dark:text-amber-400',
        pillClass: 'text-amber-600 dark:text-amber-400',
        cellChipClass:
          'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-500/30',
      };
    default:
      return {
        status: 'SCHEDULED',
        label: 'Upcoming',
        shortLabel: 'Upcoming',
        dotClass: 'bg-sky-500',
        textClass: 'text-sky-600 dark:text-sky-400',
        pillClass: 'text-sky-600 dark:text-sky-400',
        cellChipClass:
          'bg-sky-50 dark:bg-sky-500/20 text-sky-800 dark:text-sky-100 border-sky-200 dark:border-sky-500/35 hover:border-sky-400',
      };
  }
}

export const UnifiedMonthlyCalendar: React.FC<UnifiedMonthlyCalendarProps> = ({
  schedules,
  viewMode = 'CALENDAR',
  onViewModeChange,
  selectedDateKey: controlledSelectedDateKey,
  onSelectDateKey,
  onCreateOnDate,
  renderSessionActions,
  showAttendanceBadge = false,
  attendanceScheduleIds,
  emptyDayMessage = 'No classes scheduled for this date.',
  headerActionsSlot,
  viewerTimeZone: viewerTimeZoneProp,
  allowUnconfirmedDisplay = false,
}) => {
  const { effectiveTimeZone } = useTimeZone();
  const activeTimeZone = isValidIanaTimeZone(viewerTimeZoneProp)
    ? String(viewerTimeZoneProp).trim()
    : effectiveTimeZone;
  const activeTzAbbr = useMemo(
    () => getTimeZoneAbbreviation(new Date(), activeTimeZone),
    [activeTimeZone]
  );

  const todayDateKey = useMemo(
    () => getDateKeyInTimeZone(new Date(), activeTimeZone),
    [activeTimeZone]
  );

  const initialYearMonth = useMemo(() => {
    const [y, m] = todayDateKey.split('-').map(Number);
    return { year: y || new Date().getFullYear(), month: (m || 1) - 1 };
  }, [todayDateKey]);

  const [currentYear, setCurrentYear] = useState<number>(initialYearMonth.year);
  const [currentMonth, setCurrentMonth] = useState<number>(initialYearMonth.month);
  const [internalSelectedDate, setInternalSelectedDate] = useState<string>(todayDateKey);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [hoveredDateKey, setHoveredDateKey] = useState<string | null>(null);

  const selectedDateKey = controlledSelectedDateKey ?? internalSelectedDate;

  const setSelectedDate = (dateKey: string, openMobileDrawer = false) => {
    setInternalSelectedDate(dateKey);
    onSelectDateKey?.(dateKey);
    if (openMobileDrawer) {
      setMobileSheetOpen(true);
    }
  };

  // Project schedules into the viewer's IANA time zone and group by viewer-local date key
  const schedulesByDate = useMemo(() => {
    const map = new Map<string, CalendarScheduleItem[]>();
    schedules.forEach((rawItem) => {
      if (!allowUnconfirmedDisplay && !isScheduleVisibleToNonAdmin(rawItem as Record<string, unknown>)) {
        return;
      }
      const projection = projectScheduleToViewerTimeZone(rawItem, activeTimeZone);
      const projectedItem: CalendarScheduleItem = {
        ...rawItem,
        displayDate: projection.displayDate,
        displayEndDate: projection.displayEndDate,
        displayDayOfWeek: projection.displayDayOfWeek,
        displayStartTime: projection.displayStartTime,
        displayEndTime: projection.displayEndTime,
        displayTimeRange12: projection.displayTimeRange12,
        displayFormattedDate: projection.displayFormattedDate,
        displayTimeZone: projection.viewerTimeZone,
        displayTimeZoneAbbr: projection.displayTimeZoneAbbr,
        sourceTimeZone: projection.sourceTimeZone,
        sourceTimeZoneAbbr: projection.sourceTimeZoneAbbr,
        sourceFormattedDate: projection.sourceFormattedDate,
        sourceTimeRange12: projection.sourceTimeRange12,
        differsFromSourceTimeZone: projection.differsFromSourceTimeZone,
        dateDiffersFromSource: projection.dateDiffersFromSource,
        startAtIso: projection.startAtIso || rawItem.startAtIso,
        endAtIso: projection.endAtIso || rawItem.endAtIso,
      };
      const dateKey = String(projectedItem.displayDate || rawItem.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
      if (!map.has(dateKey)) map.set(dateKey, []);
      map.get(dateKey)!.push(projectedItem);
    });
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.startAtIso && b.startAtIso) {
          return String(a.startAtIso).localeCompare(String(b.startAtIso));
        }
        return String(a.displayStartTime || a.startTime || '').localeCompare(
          String(b.displayStartTime || b.startTime || '')
        );
      });
    }
    return map;
  }, [schedules, activeTimeZone, allowUnconfirmedDisplay]);

  useEffect(() => {
    if (controlledSelectedDateKey && /^\d{4}-\d{2}-\d{2}$/.test(controlledSelectedDateKey)) {
      const [y, m] = controlledSelectedDateKey.split('-').map(Number);
      if (y && m) {
        setCurrentYear(y);
        setCurrentMonth(m - 1);
      }
    }
  }, [controlledSelectedDateKey]);

  const calendarGrid = useMemo(
    () => buildMonthlyCalendarGrid(currentYear, currentMonth, todayDateKey),
    [currentYear, currentMonth, todayDateKey]
  );

  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentYear((y) => y - 1);
      setCurrentMonth(11);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentYear((y) => y + 1);
      setCurrentMonth(0);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleGoToday = () => {
    const [y, m] = todayDateKey.split('-').map(Number);
    if (y && m) {
      setCurrentYear(y);
      setCurrentMonth(m - 1);
    }
    setSelectedDate(todayDateKey, false);
  };

  const selectedDaySessions = useMemo(
    () => schedulesByDate.get(selectedDateKey) || [],
    [schedulesByDate, selectedDateKey]
  );

  const formattedSelectedDate = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDateKey)) return selectedDateKey;
    return new Date(`${selectedDateKey}T12:00:00Z`).toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }, [selectedDateKey]);

  const monthTotalSessions = useMemo(() => {
    const prefix = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    let count = 0;
    for (const [dateKey, items] of schedulesByDate.entries()) {
      if (dateKey.startsWith(prefix)) count += items.length;
    }
    return count;
  }, [schedulesByDate, currentYear, currentMonth]);

  const renderSessionDetailCard = (session: CalendarScheduleItem) => {
    const statusInfo = getScheduleStatusPresentation(session);
    const isUnconfirmedOrConflicted =
      isConflictedSchedule(session as Record<string, unknown>) ||
      statusInfo.status === 'CONFLICTED' ||
      statusInfo.status === 'DRAFT' ||
      statusInfo.status === 'PENDING_CONFIRMATION';
    const resolvedLink = isUnconfirmedOrConflicted
      ? { url: '', source: 'NONE', platform: '' }
      : resolveOccurrenceMeetingLink(session as Record<string, unknown>);
    const linkCheck = validateMeetingLink(resolvedLink.url);
    const hasValidLink = Boolean(!isUnconfirmedOrConflicted && resolvedLink.url && linkCheck.valid);
    const isPhysical = String(session.deliveryMode || 'online').toLowerCase() === 'physical';
    const isCancelledOrNotHeld =
      statusInfo.status === 'CANCELLED' ||
      statusInfo.status === 'NOT_COMPLETED' ||
      isUnconfirmedOrConflicted;
    const hasAttendance =
      Boolean(session.attendanceRecorded) ||
      Boolean(session.attendanceCount && session.attendanceCount > 0) ||
      Boolean(attendanceScheduleIds?.has(session.id));

    const classLevelsList =
      Array.isArray(session.classLevels) && session.classLevels.length > 0
        ? session.classLevels
        : session.classLevel
          ? [session.classLevel]
          : [];

    const childNames =
      Array.isArray(session.matchedChildNames) && session.matchedChildNames.length > 0
        ? session.matchedChildNames
        : session.studentName
          ? [session.studentName]
          : [];

    return (
      <div
        key={session.id}
        className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0d111a]/95 p-3.5 transition-all hover:border-slate-300 dark:hover:border-white/20"
      >
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${statusInfo.textClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${statusInfo.dotClass}`} />
                {statusInfo.label}
              </span>

              <span className="text-slate-300 dark:text-slate-700">·</span>

              {isPhysical ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  <MapPin className="h-3 w-3 text-sky-500" /> Physical Class
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-300">
                  <Video className="h-3 w-3" />{' '}
                  {resolvedLink.platform || session.platform || 'Live Class'}
                </span>
              )}

              {resolvedLink.source === 'CUSTOM_OVERRIDE' && !isPhysical && (
                <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-200">
                  <Link2 className="h-2.5 w-2.5" /> Custom Date Link
                </span>
              )}

              {showAttendanceBadge && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                    hasAttendance
                      ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {hasAttendance ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" /> Attendance recorded
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-3 w-3" /> Attendance pending
                    </>
                  )}
                </span>
              )}
            </div>

            <h4 className="mt-1.5 text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug">
              {session.title || session.programName || 'Scheduled Class Session'}
            </h4>
            {session.programName && session.title && session.programName !== session.title && (
              <p className="text-xs font-semibold text-[#e11d48] mt-0.5">{session.programName}</p>
            )}
          </div>

          {/* Join Class Action */}
          {!isPhysical && (
            <div className="shrink-0">
              {hasValidLink && !isCancelledOrNotHeld ? (
                <a
                  href={linkCheck.normalizedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#e11d48] px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#be123c]"
                >
                  <Video className="h-3.5 w-3.5" />
                  Join Class
                  <ExternalLink className="h-3 w-3 opacity-80" />
                </a>
              ) : isCancelledOrNotHeld ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.03] px-3 py-1.5 text-[11px] font-semibold text-slate-500">
                  Session {statusInfo.shortLabel}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Meeting link pending
                </span>
              )}
            </div>
          )}
        </div>

        {/* Metadata Grid */}
        <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span>
                {session.displayTimeRange12 ||
                  formatTimeRange12h(
                    session.displayStartTime || session.startTime,
                    session.displayEndTime || session.endTime
                  )}{' '}
                <span className="text-[10px] font-mono text-slate-400">
                  ({session.displayTimeZoneAbbr || activeTzAbbr})
                </span>
                {session.durationMinutes ? ` · ${session.durationMinutes} mins` : ''}
              </span>
            </div>
            {session.differsFromSourceTimeZone && session.sourceTimeRange12 && (
              <span className="pl-5 text-[10px] text-slate-400">
                Scheduled: {session.dateDiffersFromSource ? `${session.sourceFormattedDate}, ` : ''}
                {session.sourceTimeRange12} ({session.sourceTimeZone})
              </span>
            )}
          </div>

          {session.tutorName && (
            <div className="flex items-center gap-2">
              <User className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span className="truncate">
                Tutor:{' '}
                <strong className="text-slate-900 dark:text-white font-semibold">
                  {session.tutorName}
                </strong>
              </span>
            </div>
          )}

          {childNames.length > 0 && (
            <div className="flex items-center gap-2">
              <Users className="h-3.5 w-3.5 text-sky-500 shrink-0" />
              <span className="truncate">
                Student:{' '}
                <strong className="text-sky-700 dark:text-sky-200 font-semibold">
                  {childNames.join(', ')}
                </strong>
              </span>
            </div>
          )}

          {session.schoolName && (
            <div className="flex items-center gap-2">
              <School className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span className="truncate">
                {session.schoolName}
                {classLevelsList.length > 0 ? ` • ${classLevelsList.join(', ')}` : ''}
              </span>
            </div>
          )}

          {!session.schoolName && classLevelsList.length > 0 && (
            <div className="flex items-center gap-2">
              <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span className="truncate">Class: {classLevelsList.join(', ')}</span>
            </div>
          )}

          {isPhysical && session.locationRoom && (
            <div className="flex items-center gap-2 sm:col-span-2">
              <MapPin className="h-3.5 w-3.5 text-sky-500 shrink-0" />
              <span>
                Venue / Classroom:{' '}
                <strong className="text-slate-900 dark:text-white">{session.locationRoom}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Status / Exception Reasons */}
        {(session.cancellationReason ||
          session.rescheduleReason ||
          session.absenceReason ||
          session.notCompletedReason) && (
          <div className="mt-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
            {session.cancellationReason && (
              <p>
                <span className="font-semibold text-rose-600 dark:text-rose-300">
                  Cancellation reason:
                </span>{' '}
                {session.cancellationReason}
              </p>
            )}
            {session.rescheduleReason && (
              <p>
                <span className="font-semibold text-indigo-600 dark:text-indigo-300">
                  Rescheduled:
                </span>{' '}
                {session.rescheduleReason}
                {session.rescheduledToDate
                  ? ` (Moved to ${session.rescheduledToDate} ${session.rescheduledToStartTime || ''})`
                  : ''}
              </p>
            )}
            {session.absenceReason && (
              <p>
                <span className="font-semibold text-rose-600 dark:text-rose-300">
                  Absence note:
                </span>{' '}
                {session.absenceReason}
              </p>
            )}
            {session.notCompletedReason && (
              <p>
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Not completed reason:
                </span>{' '}
                {session.notCompletedReason}
              </p>
            )}
          </div>
        )}

        {/* Custom Actions Slot (Tutor / Admin management actions) */}
        {renderSessionActions && (
          <div className="mt-3 border-t border-slate-200 dark:border-white/10 pt-2.5 flex flex-wrap items-center gap-2">
            {renderSessionActions(session)}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Compact Google Calendar-Inspired Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d111a] px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={handleGoToday}
            className="rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-white transition hover:bg-slate-100 dark:hover:bg-white/[0.09] cursor-pointer"
          >
            Today
          </button>

          <div className="flex items-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-0.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Previous month"
              className="rounded-lg p-1 text-slate-600 dark:text-slate-300 transition hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Next month"
              className="rounded-lg p-1 text-slate-600 dark:text-slate-300 transition hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-baseline gap-2">
            <h2 className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white">
              {calendarGrid.monthLabel}
            </h2>
            <span className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-2 py-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {monthTotalSessions} {monthTotalSessions === 1 ? 'session' : 'sessions'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {headerActionsSlot}

          {onViewModeChange && (
            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-[#070a10] p-1">
              <button
                type="button"
                onClick={() => onViewModeChange('CALENDAR')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-bold transition cursor-pointer ${
                  viewMode === 'CALENDAR'
                    ? 'bg-[#e11d48] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                Calendar
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange('LIST')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-bold transition cursor-pointer ${
                  viewMode === 'LIST'
                    ? 'bg-[#e11d48] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Calendar Layout: Compact 7-Column Monthly Grid + Desktop Day Details Side Panel */}
      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12 items-start">
        {/* 7-Column Monthly Grid (keep-mobile-grid ensures true 7-column grid on mobile phones) */}
        <div className="xl:col-span-8 overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0f17] shadow-xs">
          {/* Weekday Headers (Mon–Sun) */}
          <div className="grid grid-cols-7 keep-mobile-grid border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#101622]">
            {WEEKDAYS_FULL.map((day, idx) => (
              <div
                key={day}
                className="py-2 text-center text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
              >
                <span className="hidden sm:inline">{day}</span>
                <span className="sm:hidden">{WEEKDAYS_SHORT[idx]}</span>
              </div>
            ))}
          </div>

          {/* Week Rows */}
          <div className="divide-y divide-slate-200 dark:divide-white/10">
            {calendarGrid.weeks.map((week, weekIdx) => (
              <div
                key={weekIdx}
                className="grid grid-cols-7 keep-mobile-grid divide-x divide-slate-200 dark:divide-white/10"
              >
                {week.map((cell) => {
                  const daySessions = schedulesByDate.get(cell.dateKey) || [];
                  const isSelected = cell.dateKey === selectedDateKey;
                  const visibleDesktopSessions = daySessions.slice(0, 2);
                  const overflowCount = Math.max(
                    0,
                    daySessions.length - visibleDesktopSessions.length
                  );

                  return (
                    <div
                      key={cell.dateKey}
                      onMouseEnter={() => daySessions.length > 0 && setHoveredDateKey(cell.dateKey)}
                      onMouseLeave={() =>
                        setHoveredDateKey((prev) => (prev === cell.dateKey ? null : prev))
                      }
                      onClick={() => {
                        const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
                        setSelectedDate(cell.dateKey, isMobile);
                      }}
                      className={`group relative flex flex-col justify-between p-1 sm:p-1.5 min-h-[48px] sm:min-h-[72px] lg:min-h-[78px] cursor-pointer select-none transition-colors ${
                        !cell.isCurrentMonth
                          ? 'bg-slate-50/80 dark:bg-[#070a0f]/75 text-slate-400 dark:text-slate-600'
                          : 'bg-white dark:bg-[#0b0f17] text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                      } ${
                        isSelected
                          ? 'ring-2 ring-inset ring-[#e11d48] bg-rose-50/40 dark:bg-[#e11d48]/[0.05]'
                          : cell.isToday
                            ? 'bg-sky-50/60 dark:bg-sky-500/[0.04]'
                            : ''
                      }`}
                    >
                      {/* Top Row: Day Number + Tutor Quick Add */}
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`inline-flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[11px] sm:text-xs font-bold transition ${
                            cell.isToday
                              ? 'bg-[#e11d48] text-white shadow-xs'
                              : isSelected
                                ? 'bg-slate-900 dark:bg-white/15 text-white'
                                : cell.isCurrentMonth
                                  ? 'text-slate-800 dark:text-slate-200'
                                  : 'text-slate-400 dark:text-slate-600'
                          }`}
                        >
                          {cell.dayOfMonth}
                        </span>

                        {onCreateOnDate && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCreateOnDate(cell.dateKey);
                            }}
                            title={`Create class on ${cell.dateKey}`}
                            className="hidden sm:inline-flex h-4 w-4 items-center justify-center rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 opacity-0 transition group-hover:opacity-100 hover:border-[#e11d48]/50 hover:bg-[#e11d48] hover:text-white cursor-pointer"
                          >
                            <Plus className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>

                      {/* Desktop Compact Class Blocks inside cell */}
                      <div className="mt-1 hidden sm:flex flex-col gap-0.5 overflow-hidden">
                        {visibleDesktopSessions.map((session) => {
                          const st = getScheduleStatusPresentation(session);
                          const childLabel =
                            Array.isArray(session.matchedChildNames) &&
                            session.matchedChildNames.length > 0
                              ? session.matchedChildNames[0]
                              : '';
                          return (
                            <div
                              key={session.id}
                              className={`flex items-center gap-1 truncate rounded border px-1.5 py-0.5 text-[10px] font-semibold transition ${st.cellChipClass}`}
                              title={`${formatTime12h(session.displayStartTime || session.startTime)} ${activeTzAbbr} • ${
                                session.title || session.programName || 'Class'
                              }${childLabel ? ` (${childLabel})` : ''}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dotClass}`}
                              />
                              <span className="shrink-0 font-bold">
                                {formatTime12h(session.displayStartTime || session.startTime).replace(':00 ', ' ')}
                              </span>
                              <span className="truncate">
                                {childLabel ? `[${childLabel.split(' ')[0]}] ` : ''}
                                {session.title || session.programName || 'Class'}
                              </span>
                            </div>
                          );
                        })}

                        {overflowCount > 0 && (
                          <div className="rounded bg-slate-100 dark:bg-white/[0.06] px-1 py-0.5 text-center text-[9px] font-bold text-slate-600 dark:text-slate-300">
                            +{overflowCount} more
                          </div>
                        )}
                      </div>

                      {/* Mobile Compact Class Dots + Count Indicator */}
                      {daySessions.length > 0 && (
                        <div className="mt-1 flex sm:hidden items-center justify-center gap-0.5">
                          <div className="flex items-center gap-0.5">
                            {daySessions.slice(0, 3).map((s) => {
                              const st = getScheduleStatusPresentation(s);
                              return (
                                <span
                                  key={s.id}
                                  className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`}
                                />
                              );
                            })}
                          </div>
                          {daySessions.length > 1 && (
                            <span className="text-[9px] font-extrabold text-slate-600 dark:text-slate-300">
                              {daySessions.length}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Desktop Hover Quick Preview Popover */}
                      {hoveredDateKey === cell.dateKey && daySessions.length > 0 && !isSelected && (
                        <div className="pointer-events-none absolute left-1/2 bottom-full z-30 mb-1.5 hidden w-60 -translate-x-1/2 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#090d14]/95 p-2.5 shadow-xl backdrop-blur-md lg:block">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {new Date(`${cell.dateKey}T12:00:00`).toLocaleDateString('en-GB', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                            })}{' '}
                            • {daySessions.length} {daySessions.length === 1 ? 'Class' : 'Classes'}
                          </p>
                          <div className="mt-1.5 space-y-1">
                            {daySessions.slice(0, 4).map((s) => {
                              const st = getScheduleStatusPresentation(s);
                              return (
                                <div
                                  key={s.id}
                                  className="flex items-center justify-between gap-2 text-[11px] text-slate-800 dark:text-slate-200"
                                >
                                  <span className="truncate font-semibold">
                                    {s.title || s.programName || 'Class'}
                                  </span>
                                  <span className="shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                                    {formatTime12h(s.displayStartTime || s.startTime)} ({st.shortLabel})
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Status Legend Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0d121c] px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-sky-500" /> Upcoming
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Live / Completed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-indigo-500" /> Rescheduled
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-slate-400" /> Not Completed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-500" /> Cancelled / Absent
              </span>
            </div>
            <span className="text-[10px] font-mono text-slate-500">
              Timezone: {activeTimeZone} ({activeTzAbbr})
            </span>
          </div>
        </div>

        {/* Selected Date Details Side Panel (Desktop & Tablet) */}
        <div className="xl:col-span-4 flex flex-col rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0f17] p-4 shadow-xs">
          <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-white/10 pb-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#e11d48]">
                {selectedDateKey === todayDateKey ? 'Today • Selected Date' : 'Selected Date'}
              </p>
              <h3 className="mt-0.5 text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {formattedSelectedDate}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedDaySessions.length}{' '}
                {selectedDaySessions.length === 1 ? 'scheduled session' : 'scheduled sessions'}
              </p>
            </div>

            {onCreateOnDate && (
              <button
                type="button"
                onClick={() => onCreateOnDate(selectedDateKey)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#e11d48] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#be123c] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Class
              </button>
            )}
          </div>

          <div className="mt-3 flex-1 space-y-2.5 overflow-y-auto max-h-[480px] pr-1">
            {selectedDaySessions.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.01] px-4 py-10 text-center">
                <CalendarIcon className="h-7 w-7 text-slate-400 dark:text-slate-600 mb-2" />
                <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">
                  {emptyDayMessage}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Select another date on the calendar
                  {onCreateOnDate ? ' or click Add Class to schedule a session.' : '.'}
                </p>
              </div>
            ) : (
              selectedDaySessions.map((session) => renderSessionDetailCard(session))
            )}
          </div>
        </div>
      </div>

      {/* Mobile Day Details Bottom Sheet Drawer */}
      {mobileSheetOpen && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/75 backdrop-blur-sm sm:hidden">
          <div className="flex-1" onClick={() => setMobileSheetOpen(false)} />
          <div className="max-h-[84vh] overflow-y-auto rounded-t-3xl border-t border-slate-200 dark:border-white/15 bg-white dark:bg-[#0b0f17] p-4 shadow-2xl">
            <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-slate-300 dark:bg-white/20" />
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-white/10 pb-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#e11d48]">
                  {selectedDateKey === todayDateKey ? 'Today' : 'Selected Day'}
                </p>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {formattedSelectedDate}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedDaySessions.length}{' '}
                  {selectedDaySessions.length === 1 ? 'session' : 'sessions'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {onCreateOnDate && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileSheetOpen(false);
                      onCreateOnDate(selectedDateKey);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#e11d48] px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileSheetOpen(false)}
                  aria-label="Close day details"
                  className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 p-2 text-slate-600 dark:text-slate-300"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-3 space-y-3 pb-4">
              {selectedDaySessions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/10 py-8 text-center">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    {emptyDayMessage}
                  </p>
                </div>
              ) : (
                selectedDaySessions.map((session) => renderSessionDetailCard(session))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UnifiedMonthlyCalendar;
