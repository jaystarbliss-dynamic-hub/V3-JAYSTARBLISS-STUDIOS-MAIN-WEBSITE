import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar,
  Clock,
  UserCheck,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Radio,
  AlertCircle,
  RotateCcw,
  XCircle,
  History,
  Search,
  GraduationCap,
  Video,
  List,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { getEffectiveAuth } from '../../utils/impersonation';
import UnifiedMonthlyCalendar, { type CalendarScheduleItem } from './UnifiedMonthlyCalendar';
import {
  formatDateKeyFriendly,
  getLagosDayOfWeek,
  getLagosNowParts,
  resolveAuthoritativeScheduleStatus,
  resolveOccurrenceMeetingLink,
} from '../../lib/scheduleEngine';

export interface ClassScheduleItem {
  id: string;
  scheduleGroupId?: string;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  tutorName?: string;
  tutorId?: string;
  status: string;
  completionSource?: string | null;
  schoolId?: string;
  schoolName?: string;
  programId?: string;
  programName?: string;
  classLevel?: string;
  classLevels?: string[];
  deliveryMode?: string;
  locationRoom?: string;
  meetingLink?: string;
  defaultMeetingLink?: string;
  linkSource?: 'INHERITED' | 'CUSTOM';
  absenceReason?: string;
  rescheduleReason?: string;
  rescheduledDate?: string;
  cancellationReason?: string;
  notCompletedReason?: string;
}

export interface SchoolProgramItem {
  id: string;
  name: string;
  description?: string;
  level?: string;
  schedule?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  durationMode?: 'fixed_dates' | 'admin_controlled';
  completedAt?: string;
  assignedTutors?: Array<{
    tutorId: string;
    tutorName: string;
    role?: string;
  }>;
  isGeneralProgram?: boolean;
  hasEdclub?: boolean;
  hasResources?: boolean;
}

export interface GroupedSession {
  sessionKey: string;
  scheduleGroupId?: string;
  date: string;
  formattedDate: string;
  dayName: string;
  startTime: string;
  endTime: string;
  title: string;
  programName: string;
  programId?: string;
  tutorName?: string;
  deliveryMode?: string;
  locationRoom?: string;
  meetingLink?: string;
  linkSource?: 'INHERITED' | 'CUSTOM';
  overallStatus: string;
  classRangeBadge: string;
  classLevels: string[];
  occurrences: ClassScheduleItem[];
  isLiveNow: boolean;
  isAutoCompleted: boolean;
}

interface SchoolClassScheduleTimelineProps {
  schoolId: string;
  schoolName: string;
  programs: SchoolProgramItem[];
  schedules: ClassScheduleItem[];
  onRefresh?: () => void;
  readOnly?: boolean;
}

export const SchoolClassScheduleTimeline: React.FC<SchoolClassScheduleTimelineProps> = ({
  schoolId: _schoolId,
  schoolName,
  programs = [],
  schedules = [],
  onRefresh,
  readOnly = false,
}) => {
  const { toast } = useToast();
  const effective = getEffectiveAuth();

  // Can current user update status? (Only Tutors, Staff, and Admins can update status. School Admin & Students are Read-Only)
  const canManageStatus =
    !readOnly && ['admin', 'tutor', 'staff', 'superadmin'].includes(effective.effectiveRole.toLowerCase());

  const [viewMode, setViewMode] = useState<'CALENDAR' | 'LIST'>('CALENDAR');
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => getLagosNowParts().dateKey);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('ALL');
  const [viewTab, setViewTab] = useState<'UPCOMING' | 'HISTORY'>('UPCOMING');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClassFilter] = useState<string>('ALL');
  const [expandedSessionKeys, setExpandedSessionKeys] = useState<Record<string, boolean>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [statusModal, setStatusModal] = useState<{
    occurrenceIds: string[];
    newStatus: string;
    reason: string;
    newDate: string;
    newStartTime: string;
    newEndTime: string;
  } | null>(null);
  const [, setClockTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const submitStatusMutation = async (
    occurrenceIds: string[],
    newStatus: string,
    extra: { reason?: string; newDate?: string; newStartTime?: string; newEndTime?: string } = {}
  ) => {
    if (!canManageStatus) {
      toast.error('Only assigned tutors and platform administrators can update class session status.');
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      toast.error('Your session has expired. Please sign in again.');
      return;
    }
    const targetId = occurrenceIds[0];
    setUpdatingId(targetId);
    try {
      const token = await currentUser.getIdToken();
      await Promise.all(
        occurrenceIds.map(async (id) => {
          const response = await fetch('/.netlify/functions/class-schedule-status', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              scheduleId: id,
              status: newStatus,
              ...(extra.reason ? { reason: extra.reason } : {}),
              ...(extra.newDate ? { newDate: extra.newDate } : {}),
              ...(extra.newStartTime ? { newStartTime: extra.newStartTime } : {}),
              ...(extra.newEndTime ? { newEndTime: extra.newEndTime } : {}),
            }),
          });
          if (!response.ok) {
            const errPayload = await response.json().catch(() => ({}));
            throw new Error(errPayload?.error || 'Unable to update session status.');
          }
        })
      );
      toast.success(`Class session status marked as ${newStatus}.`);
      setStatusModal(null);
      if (onRefresh) onRefresh();
    } catch (e) {
      console.error('Update status error:', e);
      toast.error(e instanceof Error ? e.message : 'Unable to update session status.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleUpdateStatus = async (occurrenceIds: string[], newStatus: string) => {
    if (!canManageStatus) {
      toast.error('Only assigned tutors and platform administrators can update class session status.');
      return;
    }
    const upper = String(newStatus || '').toUpperCase();
    if (['CANCELLED', 'ABSENT', 'NOT_COMPLETED', 'RESCHEDULED'].includes(upper)) {
      const firstOcc = schedules.find((s) => s.id === occurrenceIds[0]);
      setStatusModal({
        occurrenceIds,
        newStatus: upper,
        reason: '',
        newDate: firstOcc?.date || getLagosNowParts().dateKey,
        newStartTime: firstOcc?.startTime || '09:00',
        newEndTime: firstOcc?.endTime || '10:00',
      });
      return;
    }
    await submitStatusMutation(occurrenceIds, upper);
  };

  const toggleExpand = (key: string) => {
    setExpandedSessionKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const activePrograms = useMemo(() => {
    return programs.filter((p) => p.status !== 'COMPLETED' && p.status !== 'HISTORICAL');
  }, [programs]);

  // All grouped sessions across all dates (before Upcoming vs History split)
  const allGroupedSessions = useMemo(() => {
    const lagosNow = getLagosNowParts();
    const todayStr = lagosNow.dateKey;

    const filteredRaw = schedules.filter((item) => {
      if (selectedProgramId !== 'ALL') {
        const matchProgId = item.programId === selectedProgramId;
        const selectedProg = programs.find((p) => p.id === selectedProgramId);
        const matchProgName =
          selectedProg?.name &&
          item.programName &&
          item.programName.toLowerCase() === selectedProg.name.toLowerCase();
        const matchTitle =
          selectedProg?.name &&
          item.title &&
          item.title.toLowerCase().includes(selectedProg.name.toLowerCase());
        if (!matchProgId && !matchProgName && !matchTitle) return false;
      }

      if (selectedClassFilter !== 'ALL') {
        const itemClasses = item.classLevels?.length ? item.classLevels : [item.classLevel || ''];
        if (!itemClasses.some((c) => c.toLowerCase() === selectedClassFilter.toLowerCase())) {
          return false;
        }
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = item.title?.toLowerCase().includes(q);
        const matchTutor = item.tutorName?.toLowerCase().includes(q);
        const matchClass =
          item.classLevel?.toLowerCase().includes(q) ||
          (item.classLevels || []).some((c) => c.toLowerCase().includes(q));
        const matchDate = item.date?.toLowerCase().includes(q);
        if (!matchTitle && !matchTutor && !matchClass && !matchDate) return false;
      }

      return true;
    });

    const sessionMap = new Map<string, GroupedSession>();

    filteredRaw.forEach((item) => {
      const itemDate = item.date || todayStr;
      const startTime = item.startTime || '09:00';
      const endTime = item.endTime || '10:00';
      const programName = item.programName || item.title || 'Curriculum Session';

      const groupKey = `${itemDate}_${
        item.scheduleGroupId || `${programName}_${startTime}_${endTime}_${item.tutorName || ''}`
      }`;

      if (!sessionMap.has(groupKey)) {
        const formattedDate = itemDate ? formatDateKeyFriendly(String(itemDate).slice(0, 10)) : itemDate;
        const dayName = itemDate ? getLagosDayOfWeek(String(itemDate).slice(0, 10)) : '';

        const resolvedItemLink = resolveOccurrenceMeetingLink(item as unknown as Record<string, unknown>);
        sessionMap.set(groupKey, {
          sessionKey: groupKey,
          scheduleGroupId: item.scheduleGroupId,
          date: itemDate,
          formattedDate,
          dayName,
          startTime,
          endTime,
          title: item.title || programName,
          programName,
          programId: item.programId,
          tutorName: item.tutorName,
          deliveryMode: item.deliveryMode || 'online',
          locationRoom: item.locationRoom || '',
          meetingLink: resolvedItemLink.effectiveLink || undefined,
          linkSource: resolvedItemLink.linkSource,
          overallStatus: item.status || 'SCHEDULED',
          classRangeBadge: item.classLevel || 'All Classes',
          classLevels: [],
          occurrences: [],
          isLiveNow: false,
          isAutoCompleted: false,
        });
      }

      const session = sessionMap.get(groupKey)!;
      session.occurrences.push(item);
      const times = session.occurrences
        .flatMap((o) => [o.startTime, o.endTime])
        .filter(Boolean)
        .sort();
      if (times.length) {
        session.startTime = times[0];
        session.endTime = times[times.length - 1];
      }

      if (item.classLevel && !session.classLevels.includes(item.classLevel)) {
        session.classLevels.push(item.classLevel);
      }
      if (Array.isArray(item.classLevels)) {
        item.classLevels.forEach((lvl) => {
          if (lvl && !session.classLevels.includes(lvl)) {
            session.classLevels.push(lvl);
          }
        });
      }
    });

    return Array.from(sessionMap.values()).map((sess) => {
      sess.classLevels.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

      if (sess.classLevels.length > 1) {
        const first = sess.classLevels[0];
        const last = sess.classLevels[sess.classLevels.length - 1];
        if (sess.classLevels.length >= 3 && first.startsWith('Year') && last.startsWith('Year')) {
          sess.classRangeBadge = `${first} – ${last} (${sess.classLevels.length} Classes)`;
        } else if (
          sess.classLevels.length >= 3 &&
          first.startsWith('JSS') &&
          last.startsWith('JSS')
        ) {
          sess.classRangeBadge = `${first} – ${last} (${sess.classLevels.length} Classes)`;
        } else {
          sess.classRangeBadge = `${sess.classLevels.join(', ')} (${sess.classLevels.length} Classes)`;
        }
      } else if (sess.classLevels.length === 1) {
        sess.classRangeBadge = sess.classLevels[0];
      }

      // Authoritative Africa/Lagos status check
      const resolvedStatuses = sess.occurrences.map((o) =>
        resolveAuthoritativeScheduleStatus(o as unknown as Record<string, unknown>, lagosNow)
      );
      const anyCancelled = resolvedStatuses.some((r) => r.status === 'CANCELLED');
      const anyRescheduled = resolvedStatuses.some((r) => r.status === 'RESCHEDULED');
      const anyNotCompleted = resolvedStatuses.some((r) => r.status === 'NOT_COMPLETED');
      const anyAbsent = resolvedStatuses.some((r) => r.status === 'ABSENT');
      const anyOngoing = resolvedStatuses.some((r) => r.status === 'ONGOING');
      const allCompleted =
        resolvedStatuses.length > 0 &&
        resolvedStatuses.every((r) => r.status === 'COMPLETED' || r.status === 'ATTENDED');

      sess.isLiveNow = false;
      sess.isAutoCompleted = false;

      if (anyCancelled) {
        sess.overallStatus = 'CANCELLED';
      } else if (anyRescheduled) {
        sess.overallStatus = 'RESCHEDULED';
      } else if (anyNotCompleted) {
        sess.overallStatus = 'NOT_COMPLETED';
      } else if (anyAbsent) {
        sess.overallStatus = 'ABSENT';
      } else if (anyOngoing) {
        sess.overallStatus = 'ONGOING';
        sess.isLiveNow = true;
      } else if (allCompleted) {
        sess.overallStatus = 'COMPLETED';
        sess.isAutoCompleted = resolvedStatuses.some((r) => r.isAutomaticallyCompleted);
      } else {
        sess.overallStatus = 'SCHEDULED';
      }

      return sess;
    });
  }, [schedules, selectedProgramId, programs, selectedClassFilter, searchQuery]);

  // Consolidated items for UnifiedMonthlyCalendar
  const calendarItems = useMemo<CalendarScheduleItem[]>(() => {
    return allGroupedSessions
      .filter((s) => s.overallStatus !== 'RESCHEDULED')
      .map((s) => ({
        id: s.sessionKey,
        scheduleGroupId: s.scheduleGroupId,
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
        title: s.title,
        programName: s.programName,
        programId: s.programId,
        tutorName: s.tutorName,
        schoolName,
        classLevel: s.classRangeBadge,
        classLevels: s.classLevels,
        deliveryMode: s.deliveryMode || 'online',
        locationRoom: s.locationRoom || '',
        meetingLink: s.meetingLink,
        linkSource: s.linkSource === 'CUSTOM' ? 'CUSTOM_OVERRIDE' : 'INHERITED',
        status: s.overallStatus,
        completionSource: s.isAutoCompleted ? 'AUTOMATIC' : null,
        isAutomaticallyCompleted: s.isAutoCompleted,
      }));
  }, [allGroupedSessions, schoolName]);

  // Grouped Day Sessions for List Mode (filtered by Upcoming vs History tab)
  const groupedDaySessions = useMemo(() => {
    const todayStr = getLagosNowParts().dateKey;

    const filteredByTab = allGroupedSessions.filter((sess) => {
      const isDone =
        sess.overallStatus === 'COMPLETED' ||
        sess.overallStatus === 'ATTENDED' ||
        sess.overallStatus === 'NOT_COMPLETED' ||
        sess.overallStatus === 'CANCELLED' ||
        sess.overallStatus === 'ABSENT' ||
        sess.overallStatus === 'RESCHEDULED';
      const isPast = sess.date < todayStr && sess.overallStatus !== 'ONGOING';

      if (viewTab === 'UPCOMING') {
        if (sess.overallStatus === 'ONGOING') return true;
        if (isDone || isPast) return false;
        return sess.overallStatus === 'SCHEDULED';
      } else {
        if (sess.overallStatus === 'ONGOING') return false;
        return isDone || isPast;
      }
    });

    filteredByTab.sort((a, b) => {
      const dateA = `${a.date}T${a.startTime}`;
      const dateB = `${b.date}T${b.startTime}`;
      return viewTab === 'UPCOMING' ? dateA.localeCompare(dateB) : dateB.localeCompare(dateA);
    });

    const dateGroups: Array<{
      date: string;
      formattedDate: string;
      dayName: string;
      sessions: GroupedSession[];
    }> = [];

    filteredByTab.forEach((sess) => {
      let group = dateGroups.find((g) => g.date === sess.date);
      if (!group) {
        group = {
          date: sess.date,
          formattedDate: sess.formattedDate,
          dayName: sess.dayName,
          sessions: [],
        };
        dateGroups.push(group);
      }
      group.sessions.push(sess);
    });

    return dateGroups;
  }, [allGroupedSessions, viewTab]);

  const liveSession = useMemo(() => {
    const todayStr = getLagosNowParts().dateKey;
    return (
      allGroupedSessions.find(
        (s) => s.isLiveNow && s.overallStatus === 'ONGOING' && s.date === todayStr
      ) || null
    );
  }, [allGroupedSessions]);

  const renderStatusBadge = (status: string, isAutoCompleted = false) => {
    switch (status) {
      case 'ONGOING':
        return (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#B91C1C] dark:text-red-400">
            <Radio size={12} /> Live Now / In Session
          </span>
        );
      case 'COMPLETED':
      case 'ATTENDED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-[#1E293B] dark:text-slate-200">
            <CheckCircle2 size={12} /> {isAutoCompleted ? 'Completed (Auto)' : 'Completed'}
          </span>
        );
      case 'NOT_COMPLETED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-orange-600 dark:text-orange-400">
            <XCircle size={12} /> Not Completed
          </span>
        );
      case 'ABSENT':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-[#B91C1C] dark:text-red-400">
            <XCircle size={12} /> Absent
          </span>
        );
      case 'RESCHEDULED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-[#1E293B] dark:text-slate-300">
            <RotateCcw size={12} /> Rescheduled
          </span>
        );
      case 'CANCELLED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">
            <AlertCircle size={12} /> Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-slate-600 dark:text-slate-300">
            <Clock size={12} /> Scheduled
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* LIVE / ONGOING CLASS BANNER */}
      {liveSession && (
        <section className="relative overflow-hidden rounded-xl bg-[#1E293B] text-white p-5 sm:p-6 border-l-4 border-[#B91C1C]">
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-red-300">
                  <Radio size={13} /> LIVE CLASS IN SESSION
                </span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-300 font-medium">{liveSession.formattedDate}</span>
              </div>

              <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                {liveSession.title}
              </h2>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                <span className="font-semibold text-white">
                  Cohort: {liveSession.classRangeBadge}
                </span>
                <span className="font-mono text-red-300 font-semibold tabular-nums">
                  {liveSession.startTime} – {liveSession.endTime}
                </span>
                {liveSession.tutorName && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                    <UserCheck size={14} className="text-red-300" /> Assigned Faculty:{' '}
                    {liveSession.tutorName}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {liveSession.meetingLink && (
                <a
                  href={liveSession.meetingLink}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <Video size={15} />
                  <span>Join Live Classroom</span>
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      {/* PROGRAMME SELECTION & TIMETABLE HEADER */}
      <div className="bg-white dark:bg-[#111827] rounded-xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2.5">
              <Calendar size={18} className="text-[#B91C1C] shrink-0" />
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#1E293B] dark:text-white tracking-tight">
                  Institutional Class Timetable &amp; Schedule
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Monthly calendar, cohort ranges, assigned faculty, and session statuses for{' '}
                  {schoolName}.
                </p>
              </div>
            </div>
          </div>

          {/* Calendar vs List Mode Switcher + Upcoming vs History Tab */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('CALENDAR')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  viewMode === 'CALENDAR'
                    ? 'bg-[#B91C1C] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Calendar size={13} />
                <span>Calendar</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('LIST')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  viewMode === 'LIST'
                    ? 'bg-[#B91C1C] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List size={13} />
                <span>List</span>
              </button>
            </div>

            {viewMode === 'LIST' && (
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setViewTab('UPCOMING')}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                    viewTab === 'UPCOMING'
                      ? 'bg-white dark:bg-slate-800 text-[#B91C1C] shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Clock size={13} />
                  <span>Upcoming &amp; Active</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('HISTORY')}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                    viewTab === 'HISTORY'
                      ? 'bg-white dark:bg-slate-800 text-[#B91C1C] shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <History size={13} />
                  <span>Schedule History</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Assigned Programmes Filter Selector Strip */}
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-2.5">
            Filter by Assigned Programme Track
          </span>

          {activePrograms.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 bg-slate-50/50 dark:bg-slate-900/40">
              No active programmes currently configured for {schoolName}.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedProgramId('ALL')}
                className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer ${
                  selectedProgramId === 'ALL'
                    ? 'border-[#1E293B] bg-[#1E293B] text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                }`}
              >
                <span>All School Programmes</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    selectedProgramId === 'ALL' ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  ({schedules.length})
                </span>
              </button>

              {activePrograms.map((prog) => {
                const isSelected = selectedProgramId === prog.id;
                const progSchedules = schedules.filter(
                  (s) =>
                    s.programId === prog.id ||
                    (prog.name &&
                      s.programName &&
                      s.programName.toLowerCase() === prog.name.toLowerCase()) ||
                    (prog.name &&
                      s.title &&
                      s.title.toLowerCase().includes(prog.name.toLowerCase()))
                );
                const leadTutor = prog.assignedTutors?.[0]?.tutorName;

                return (
                  <button
                    key={prog.id}
                    type="button"
                    onClick={() => setSelectedProgramId(prog.id)}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer ${
                      isSelected
                        ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                    }`}
                  >
                    <span>{prog.name}</span>
                    {leadTutor && (
                      <span
                        className={`hidden sm:inline text-[10px] ${
                          isSelected ? 'text-red-100' : 'text-slate-400'
                        }`}
                      >
                        · {leadTutor}
                      </span>
                    )}
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isSelected ? 'text-red-100' : 'text-slate-400'
                      }`}
                    >
                      ({progSchedules.length})
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* MONTHLY CALENDAR MODE OR CHRONOLOGICAL LIST MODE */}
      {viewMode === 'CALENDAR' ? (
        <UnifiedMonthlyCalendar
          schedules={calendarItems}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          selectedDateKey={selectedDateKey}
          onSelectDateKey={setSelectedDateKey}
          emptyDayMessage={`No classes scheduled for ${schoolName} on this date.`}
        />
      ) : (
        <div className="bg-white dark:bg-[#111827] rounded-xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-[#1E293B] dark:text-white flex items-center gap-2">
                <GraduationCap size={16} className="text-[#B91C1C]" />
                <span>
                  {selectedProgramId === 'ALL'
                    ? 'All Class Schedules'
                    : `Class Schedule for ${
                        programs.find((p) => p.id === selectedProgramId)?.name ||
                        'Selected Programme'
                      }`}
                </span>
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                  · {groupedDaySessions.reduce((acc, g) => acc + g.sessions.length, 0)}{' '}
                  {viewTab === 'UPCOMING' ? 'upcoming' : 'historical'} sessions
                </span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Consolidated daily schedule: expand a session row to inspect individual class cohorts.
              </p>
            </div>

            <div className="relative w-full sm:w-60">
              <Search
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                size={13}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by topic, tutor..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
              />
            </div>
          </div>

          {groupedDaySessions.length === 0 ? (
            <div className="text-center py-14 px-4 bg-slate-50/50 dark:bg-slate-900/40 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
              <Calendar size={28} className="mx-auto text-slate-300 dark:text-slate-600" />
              <h4 className="font-bold text-sm text-slate-700 dark:text-slate-300">
                {viewTab === 'UPCOMING'
                  ? 'No upcoming class schedules found'
                  : 'No past schedule history found'}
              </h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {selectedProgramId === 'ALL'
                  ? 'No timetable entries have been scheduled for this school.'
                  : 'No sessions are currently scheduled for the selected programme track.'}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {groupedDaySessions.map((group) => (
                <div key={group.date} className="space-y-2.5">
                  <div className="flex items-center gap-3">
                    <div className="text-xs font-bold text-[#1E293B] dark:text-white inline-flex items-center gap-2">
                      <Calendar size={14} className="text-[#B91C1C]" />
                      <span>{group.formattedDate}</span>
                    </div>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900/40">
                    {group.sessions.map((session) => {
                      const isExpanded = Boolean(expandedSessionKeys[session.sessionKey]);
                      const hasMultipleClasses = session.classLevels.length > 1;

                      return (
                        <div
                          key={session.sessionKey}
                          className={`p-4 transition-colors ${
                            session.overallStatus === 'ONGOING'
                              ? 'bg-red-50/40 dark:bg-red-950/15 border-l-2 border-[#B91C1C]'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                          }`}
                        >
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            <div className="flex items-start sm:items-center gap-4 min-w-0">
                              <div className="text-slate-700 dark:text-slate-300 font-mono text-xs font-semibold shrink-0 min-w-[100px] tabular-nums">
                                <span className="block text-[10px] uppercase text-slate-400 font-sans">
                                  Time Slot
                                </span>
                                {session.startTime} – {session.endTime}
                              </div>

                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                                  <span className="font-bold text-[#B91C1C] dark:text-red-400">
                                    {session.classRangeBadge}
                                  </span>
                                  {session.programName && (
                                    <>
                                      <span className="text-slate-300 dark:text-slate-700">·</span>
                                      <span className="font-medium text-slate-600 dark:text-slate-300">
                                        {session.programName}
                                      </span>
                                    </>
                                  )}
                                  <span className="text-slate-300 dark:text-slate-700">·</span>
                                  {renderStatusBadge(
                                    session.overallStatus,
                                    session.isAutoCompleted
                                  )}
                                </div>

                                <h4 className="text-sm font-bold text-[#1E293B] dark:text-white mt-1 tracking-tight">
                                  {session.title}
                                </h4>

                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-slate-600 dark:text-slate-300">
                                  <span className="inline-flex items-center gap-1.5 font-medium">
                                    <UserCheck
                                      size={13}
                                      className="text-[#1E293B] dark:text-slate-400 shrink-0"
                                    />
                                    <span>Faculty:</span>
                                    <strong className="font-semibold text-[#1E293B] dark:text-white">
                                      {session.tutorName || 'Faculty Instructor Assigned'}
                                    </strong>
                                  </span>

                                  {session.meetingLink && (
                                    <span className="inline-flex items-center gap-1.5">
                                      <a
                                        href={session.meetingLink}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-[#B91C1C] dark:text-red-400 font-semibold hover:underline inline-flex items-center gap-1 text-[11px]"
                                      >
                                        <ExternalLink size={12} /> Join Classroom
                                      </a>
                                      {session.linkSource === 'CUSTOM' && (
                                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                                          Custom Date Link
                                        </span>
                                      )}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 self-end lg:self-center shrink-0">
                              {hasMultipleClasses && (
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleExpand(session.sessionKey)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                >
                                  <span>
                                    {isExpanded
                                      ? 'Hide Cohort Breakdown'
                                      : `Cohorts (${session.classLevels.length})`}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronDown size={14} />
                                  ) : (
                                    <ChevronRight size={14} />
                                  )}
                                </button>
                              )}

                              {canManageStatus ? (
                                <select
                                  disabled={Boolean(updatingId)}
                                  value={session.overallStatus}
                                  onChange={(e) =>
                                    handleUpdateStatus(
                                      session.occurrences.map((o) => o.id),
                                      e.target.value
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                                >
                                  <option value="SCHEDULED">Scheduled</option>
                                  <option value="ONGOING">Live Now</option>
                                  <option value="COMPLETED">Completed</option>
                                  <option value="NOT_COMPLETED">Not Completed</option>
                                  <option value="ABSENT">Absent</option>
                                  <option value="RESCHEDULED">Rescheduled</option>
                                  <option value="CANCELLED">Cancelled</option>
                                </select>
                              ) : null}
                            </div>
                          </div>

                          {hasMultipleClasses && isExpanded && (
                            <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 rounded-lg px-3.5 py-2.5">
                              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wider pb-2">
                                <span>
                                  Class Cohort Breakdown ({session.classLevels.length} Classes)
                                </span>
                                {canManageStatus && (
                                  <span className="text-[10px] text-slate-400">
                                    Tutor Status Control Active
                                  </span>
                                )}
                              </div>

                              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                                {session.classLevels.map((lvl) => {
                                  const matchingOcc = session.occurrences.find(
                                    (o) => o.classLevel === lvl
                                  );
                                  const occStatus = matchingOcc
                                    ? resolveAuthoritativeScheduleStatus(
                                        matchingOcc as unknown as Record<string, unknown>,
                                        getLagosNowParts()
                                      ).status
                                    : session.overallStatus;
                                  const occTime =
                                    matchingOcc?.startTime && matchingOcc?.endTime
                                      ? `${matchingOcc.startTime} – ${matchingOcc.endTime}`
                                      : `${session.startTime} – ${session.endTime}`;
                                  const occLink = matchingOcc
                                    ? resolveOccurrenceMeetingLink(
                                        matchingOcc as unknown as Record<string, unknown>
                                      )
                                    : null;

                                  return (
                                    <div
                                      key={lvl}
                                      className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        <span className="font-bold text-[#B91C1C] dark:text-red-400 w-20 shrink-0">
                                          {lvl}
                                        </span>
                                        <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                          {occTime}
                                        </span>
                                        <span className="text-slate-700 dark:text-slate-300 truncate">
                                          {session.title}
                                        </span>
                                        {occLink?.effectiveLink && (
                                          <a
                                            href={occLink.effectiveLink}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="text-[#B91C1C] dark:text-red-400 font-semibold hover:underline inline-flex items-center gap-1 text-[11px] shrink-0"
                                          >
                                            <ExternalLink size={11} />
                                            {occLink.linkSource === 'CUSTOM'
                                              ? 'Custom Link'
                                              : 'Join'}
                                          </a>
                                        )}
                                      </div>

                                      <div className="shrink-0 flex items-center gap-2">
                                        {canManageStatus && matchingOcc ? (
                                          <select
                                            value={occStatus}
                                            onChange={(e) =>
                                              handleUpdateStatus([matchingOcc.id], e.target.value)
                                            }
                                            className="text-[11px] font-semibold py-1 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                          >
                                            <option value="SCHEDULED">Scheduled</option>
                                            <option value="ONGOING">Live</option>
                                            <option value="COMPLETED">Completed</option>
                                            <option value="NOT_COMPLETED">Not Completed</option>
                                            <option value="ABSENT">Absent</option>
                                            <option value="RESCHEDULED">Rescheduled</option>
                                            <option value="CANCELLED">Cancelled</option>
                                          </select>
                                        ) : (
                                          renderStatusBadge(occStatus, session.isAutoCompleted)
                                        )}
                                      </div>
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
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {statusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!statusModal.reason.trim()) {
                toast.error('Please provide a reason for this status update.');
                return;
              }
              if (
                statusModal.newStatus === 'RESCHEDULED' &&
                (!statusModal.newDate ||
                  !statusModal.newStartTime ||
                  !statusModal.newEndTime ||
                  statusModal.newEndTime <= statusModal.newStartTime)
              ) {
                toast.error('Please provide a valid new date and time range.');
                return;
              }
              void submitStatusMutation(statusModal.occurrenceIds, statusModal.newStatus, {
                reason: statusModal.reason.trim(),
                newDate: statusModal.newDate,
                newStartTime: statusModal.newStartTime,
                newEndTime: statusModal.newEndTime,
              });
            }}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-xl"
          >
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Mark Class Session as {statusModal.newStatus.replace('_', ' ')}
            </h3>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                Reason (required)
              </label>
              <textarea
                rows={3}
                value={statusModal.reason}
                onChange={(e) =>
                  setStatusModal((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
                }
                placeholder="Provide clear context for students, parents, and school administrators..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-white"
              />
            </div>

            {statusModal.newStatus === 'RESCHEDULED' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">New Date</label>
                  <input
                    type="date"
                    value={statusModal.newDate}
                    onChange={(e) =>
                      setStatusModal((prev) => (prev ? { ...prev, newDate: e.target.value } : prev))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Start</label>
                  <input
                    type="time"
                    value={statusModal.newStartTime}
                    onChange={(e) =>
                      setStatusModal((prev) =>
                        prev ? { ...prev, newStartTime: e.target.value } : prev
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">End</label>
                  <input
                    type="time"
                    value={statusModal.newEndTime}
                    onChange={(e) =>
                      setStatusModal((prev) =>
                        prev ? { ...prev, newEndTime: e.target.value } : prev
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusModal(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(updatingId)}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold disabled:opacity-50"
              >
                {updatingId ? 'Saving...' : 'Confirm Status'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default SchoolClassScheduleTimeline;
