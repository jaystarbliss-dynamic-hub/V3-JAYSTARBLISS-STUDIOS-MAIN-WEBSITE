import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Repeat,
  Save,
  School,
  Trash2,
  Umbrella,
  User,
  Users,
  Video,
  X,
  XCircle,
  AlertCircle,
  Calendar as CalendarIcon,
  List,
  Globe,
  Clock3,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { getEffectiveAuth } from '../../utils/impersonation';
import {
  academicApiWithFallback,
  fetchAcademicSchoolsFallback,
  fetchAcademicStudentsFallback,
} from '../../lib/academicFallback';
import { CANONICAL_CLASSES, classesMatch, normalizeClassList, normalizeClassName } from '../../lib/classes';
import UnifiedMonthlyCalendar, {
  type CalendarScheduleItem,
  getScheduleStatusPresentation,
} from './UnifiedMonthlyCalendar';
import {
  type AuthorizedSchoolOption,
  type MeetingLinkUpdateScope,
  type PrivateStudentOption,
  type ScheduleDeleteScope,
  SCHEDULE_DAYS_OF_WEEK,
  type TutorSchedulingScope,
  addMinutesToTime,
  calculateDurationMinutes,
  canTutorManageSchedule,
  deleteScheduleWithScope,
  formatDateKeyFriendly,
  getDateKeyInTimeZone,
  getLagosDateKey,
  getLagosDayOfWeek,
  getLagosNowParts,
  getMondayDateKey,
  isHistoricalOccurrence,
  isScheduleVisibleToNonAdmin,
  loadSchedulingDirectory,
  normalizeScheduleWithAuthoritativeStatus,
  planScheduleDeletion,
  resolveOccurrenceMeetingLink,
  updateScheduleMeetingLinkWithScope,
  validateMeetingLink,
} from '../../lib/scheduleEngine';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import {
  ORG_DEFAULT_TIME_ZONE,
  getSupportedTimeZoneOptions,
  previewAnchorDstTransitions,
  type RecurrenceAnchorMode,
} from '../../../api/_lib/timezone-core';
import {
  ABSENCE_REASON_LABELS,
  type AbsenceReasonCode,
} from '../../../api/_lib/missed-class-core';

export type Schedule = CalendarScheduleItem & {
  id: string;
  date: string;
  dayOfWeek?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
  title?: string;
  programName?: string;
  programId?: string;
  studentId?: string;
  studentName?: string;
  studentEmail?: string;
  parentId?: string;
  parentEmail?: string;
  parentName?: string;
  tutorId?: string;
  tutorName?: string;
  tutorEmail?: string;
  meetingLink?: string;
  defaultMeetingLink?: string;
  linkSource?: 'INHERITED' | 'CUSTOM' | 'CUSTOM_OVERRIDE' | string;
  meetingLinkUpdatedByUid?: string;
  meetingLinkUpdatedByName?: string;
  meetingLinkUpdatedAt?: string;
  platform?: string;
  schoolId?: string;
  schoolName?: string;
  classLevel?: string;
  classLevels?: string[];
  combinedClasses?: string[];
  targetType?: string;
  status?: string;
  completionSource?: string | null;
  isAutomaticallyCompleted?: boolean;
  deliveryMode?: string;
  locationRoom?: string;
  recurring?: boolean;
  selectedDays?: string[];
  cancellationReason?: string;
  absenceReason?: string;
  rescheduleReason?: string;
  notCompletedReason?: string;
  rescheduledToDate?: string;
  rescheduledToStartTime?: string;
  rescheduledToEndTime?: string;
  scheduleGroupId?: string;
  createdByUid?: string;
  createdByName?: string;
  createdByRole?: string;
  updatedByName?: string;
  updatedByRole?: string;
  scheduleTimeZone?: string;
  recurrenceAnchorMode?: RecurrenceAnchorMode;
  recurrenceAnchorTimeZone?: string;
};

type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';

type RosterAttendanceRow = {
  studentId: string;
  studentName: string;
  className: string;
  status: AttendanceStatus;
  notes: string;
  absenceReasonCode?: AbsenceReasonCode;
  sameWeekReplacementRequested?: boolean;
};

type EditScopeType = 'SINGLE' | 'SELECTED_FUTURE' | 'FUTURE_FROM_DATE' | 'SERIES';

const monday = (date: string) => getMondayDateKey(date);

const label = (date: string) => formatDateKeyFriendly(date);

const statusLabel = (status?: string) => {
  const upper = String(status || 'SCHEDULED').toUpperCase();
  if (upper === 'NOT_COMPLETED') return 'Not Completed';
  if (upper === 'UPCOMING_AND_ONGOING') return 'Upcoming & Ongoing';
  return upper
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

const needsReason = (status: string) =>
  ['ABSENT', 'RESCHEDULED', 'CANCELLED', 'NOT_COMPLETED'].includes(status);

const addDaysToDateStr = (dateStr: string, daysToAdd: number): string => {
  const parts = dateStr.split('-').map(Number);
  const utcDate = new Date(Date.UTC(parts[0], (parts[1] || 1) - 1, (parts[2] || 1) + daysToAdd, 12, 0, 0));
  return `${utcDate.getUTCFullYear()}-${String(utcDate.getUTCMonth() + 1).padStart(2, '0')}-${String(utcDate.getUTCDate()).padStart(2, '0')}`;
};

const getMonthBounds = (dateStr: string, monthOffset = 0): { startDate: string; endDate: string } => {
  const [y, m] = dateStr.split('-').map(Number);
  const first = new Date(Date.UTC(y || new Date().getFullYear(), (m || 1) - 1 + monthOffset, 1, 12, 0, 0));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0, 12, 0, 0));
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return { startDate: fmt(first), endDate: fmt(last) };
};

interface Props {
  tutorId?: string;
  tutorName?: string;
  assignedSchools?: any[];
  assignedStudents?: any[];
  initialSchoolFilter?: string;
  onBroadcastLiveLink?: () => void;
}

export const StaffClassSchedulesManager: React.FC<Props> = ({
  tutorId,
  tutorName,
  assignedSchools: propSchools,
  assignedStudents: propStudents,
  initialSchoolFilter = 'ALL',
  onBroadcastLiveLink,
}) => {
  const { toast } = useToast();
  const { effectiveTimeZone } = useTimeZone();
  const effective = getEffectiveAuth();
  const [rows, setRows] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [schools, setSchools] = useState<AuthorizedSchoolOption[]>([]);
  const [privateStudents, setPrivateStudents] = useState<PrivateStudentOption[]>([]);
  const [studioPrograms, setStudioPrograms] = useState<string[]>([]);
  const [tutorScope, setTutorScope] = useState<TutorSchedulingScope | null>(null);
  const [students, setStudents] = useState<any[]>([]);
  const [attendanceScheduleIds, setAttendanceScheduleIds] = useState<Set<string>>(new Set());

  // View & Filter State
  const [viewMode, setViewMode] = useState<'CALENDAR' | 'LIST'>('CALENDAR');
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() =>
    getDateKeyInTimeZone(new Date(), effectiveTimeZone)
  );
  const [selectedSchoolTab, setSelectedSchoolTab] = useState<string>(initialSchoolFilter);
  const [selectedPrivateStudentId, setSelectedPrivateStudentId] = useState<string>('ALL');
  const [selectedProgramFilter, setSelectedProgramFilter] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('UPCOMING_AND_ONGOING');
  const [createMenuOpen, setCreateMenuOpen] = useState<boolean>(false);

  // Edit Schedule Modal (Single / Selected Future / Future From Date / Series)
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [editScope, setEditScope] = useState<EditScopeType>('SINGLE');
  const [editSelectedIds, setEditSelectedIds] = useState<string[]>([]);
  const [form, setForm] = useState({
    date: '',
    startTime: '',
    durationMinutes: 60,
    endTime: '',
    title: '',
    programName: '',
    deliveryMode: 'online' as 'online' | 'physical',
    locationRoom: '',
    meetingLink: '',
    scheduleTimeZone: effectiveTimeZone || ORG_DEFAULT_TIME_ZONE,
    recurrenceAnchorMode: 'TUTOR_LOCAL_TIME' as RecurrenceAnchorMode,
  });

  // Delete Schedule Confirmation Modal
  const [deletingSchedule, setDeletingSchedule] = useState<Schedule | null>(null);
  const [deleteScope, setDeleteScope] = useState<ScheduleDeleteScope>('SINGLE');
  const [deleteSelectedIds, setDeleteSelectedIds] = useState<string[]>([]);
  const [deleteSaving, setDeleteSaving] = useState<boolean>(false);

  // Quick Meeting Link Modal (Per-Session / Selected Future / Date Range / Series Default)
  const [linkModalSchedule, setLinkModalSchedule] = useState<Schedule | null>(null);
  const [linkModalUrl, setLinkModalUrl] = useState('');
  const [linkModalScope, setLinkModalScope] = useState<MeetingLinkUpdateScope>('SINGLE');
  const [linkModalSelectedIds, setLinkModalSelectedIds] = useState<string[]>([]);
  const [linkModalStartDate, setLinkModalStartDate] = useState<string>('');
  const [linkModalEndDate, setLinkModalEndDate] = useState<string>('');
  const [linkModalPreserveCustom, setLinkModalPreserveCustom] = useState<boolean>(false);
  const [linkSaving, setLinkSaving] = useState(false);

  // Create Schedule / Timetable Modal (School & Program OR Private Student OR Single Session)
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState<{
    scheduleLevel: 'school' | 'private';
    schoolId: string;
    programId: string;
    programName: string;
    classScope: 'all' | 'range' | 'specific';
    rangeStart: string;
    rangeEnd: string;
    classLevels: string[];
    studentId: string;
    title: string;
    startDate: string;
    startTime: string;
    durationMinutes: number;
    endTime: string;
    recurring: boolean;
    selectedDays: string[];
    weeks: number;
    deliveryMode: 'online' | 'physical';
    locationRoom: string;
    meetingLink: string;
    scheduleTimeZone: string;
    recurrenceAnchorMode: RecurrenceAnchorMode;
  }>({
    scheduleLevel: 'private',
    schoolId: '',
    programId: '',
    programName: 'Coding for Kids',
    classScope: 'all',
    rangeStart: 'Grade 1',
    rangeEnd: 'Grade 6',
    classLevels: ['Grade 1', 'Grade 2', 'Grade 3'],
    studentId: '',
    title: '',
    startDate: new Date().toISOString().slice(0, 10),
    startTime: '16:00',
    durationMinutes: 60,
    endTime: '17:00',
    recurring: true,
    selectedDays: ['Monday', 'Wednesday'],
    weeks: 8,
    deliveryMode: 'online',
    locationRoom: '',
    meetingLink: '',
    scheduleTimeZone: effectiveTimeZone || ORG_DEFAULT_TIME_ZONE,
    recurrenceAnchorMode: 'TUTOR_LOCAL_TIME',
  });
  const tzOptions = useMemo(() => {
    const base = getSupportedTimeZoneOptions();
    const seen = new Set(base.map((opt) => opt.id));
    const extras = [effectiveTimeZone, createForm.scheduleTimeZone, form.scheduleTimeZone]
      .filter((tz): tz is string => Boolean(tz && !seen.has(tz)))
      .map((tz) => ({
        id: tz,
        value: tz,
        label: tz,
        region: tz.split('/')[0] || 'Universal',
        city: tz.split('/').slice(1).join(' / ') || tz,
        offsetLabel: '',
        offsetMinutes: 0,
        searchText: tz.toLowerCase(),
      }));
    return extras.length > 0 ? [...extras, ...base] : base;
  }, [effectiveTimeZone, createForm.scheduleTimeZone, form.scheduleTimeZone]);
  const [creatingSchedule, setCreatingSchedule] = useState(false);

  // Status / Reschedule / Not Completed Override Modal
  const [statusEditing, setStatusEditing] = useState<Schedule | null>(null);
  const [statusForm, setStatusForm] = useState({
    status: 'SCHEDULED',
    reason: '',
    newDate: '',
    newStartTime: '',
    newEndTime: '',
  });
  const [saving, setSaving] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [holidayWeek, setHolidayWeek] = useState<string | null>(null);
  const [holidayReason, setHolidayReason] = useState('Tutor holiday / no classes this week');

  // Session Attendance Modal State
  const [attendanceSession, setAttendanceSession] = useState<Schedule | null>(null);
  const [attendanceRoster, setAttendanceRoster] = useState<RosterAttendanceRow[]>([]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [attendanceSaving, setAttendanceSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const user = auth.currentUser;
      const token = user ? await user.getIdToken() : '';
      const uid = tutorId || effective.effectiveUid || sessionStorage.getItem('userId') || user?.uid || '';
      const rawName = tutorName || effective.effectiveName || sessionStorage.getItem('userName') || user?.displayName || '';
      const email = effective.effectiveEmail || sessionStorage.getItem('userEmail') || user?.email || '';

      const [dirData, fallbackSchools, fallbackStudents] = await Promise.all([
        loadSchedulingDirectory({
          role: 'tutor',
          uid,
          name: rawName,
          email,
        }),
        propSchools && propSchools.length
          ? Promise.resolve(propSchools)
          : fetchAcademicSchoolsFallback().catch(() => []),
        propStudents && propStudents.length
          ? Promise.resolve(propStudents)
          : fetchAcademicStudentsFallback().catch(() => []),
      ]);

      // Merge any prop/fallback schools into authorized schools list
      const schoolMap = new Map<string, AuthorizedSchoolOption>();
      dirData.schools.forEach((s) => schoolMap.set(s.id, s));
      fallbackSchools.forEach((fs: any) => {
        if (fs?.id && !schoolMap.has(fs.id)) {
          const rawProgs = Array.isArray(fs.programs) ? fs.programs : [];
          schoolMap.set(fs.id, {
            id: fs.id,
            name: fs.name || fs.schoolName || 'Partner School',
            programs:
              rawProgs.length > 0
                ? rawProgs.map((p: any, i: number) =>
                    typeof p === 'string'
                      ? { id: `prog-${i}`, name: p }
                      : { id: p.id || `prog-${i}`, name: p.name || p.title || 'Coding for Kids' }
                  )
                : [
                    { id: 'prog-coding', name: 'Coding for Kids' },
                    { id: 'prog-ai', name: 'AI Responsibility & Digital Literacy' },
                    { id: 'prog-robotics', name: 'Robotics & Embedded IoT' },
                  ],
          });
        }
      });

      const resolvedSchools = Array.from(schoolMap.values());
      setSchools(resolvedSchools);
      setPrivateStudents(dirData.privateStudents);
      setStudioPrograms(dirData.studioPrograms);
      setTutorScope({
        ...dirData.tutorScope,
        authorizedSchools: resolvedSchools,
      });
      setStudents(fallbackStudents);

      // Strictly scoped attendance queries (never unscoped collection scan)
      const resolvedSchoolIds = resolvedSchools.map((s) => s.id).filter(Boolean);
      const privateStudentIds = dirData.privateStudents.map((s) => s.id).filter(Boolean);
      const attQueries: Promise<any>[] = [];
      for (let i = 0; i < resolvedSchoolIds.length; i += 10) {
        attQueries.push(
          getDocs(
            query(
              collection(db, 'attendance'),
              where('schoolId', 'in', resolvedSchoolIds.slice(i, i + 10)),
              limit(200)
            )
          ).catch(() => ({ docs: [] } as any))
        );
      }
      for (let i = 0; i < privateStudentIds.length; i += 10) {
        attQueries.push(
          getDocs(
            query(
              collection(db, 'attendance'),
              where('studentId', 'in', privateStudentIds.slice(i, i + 10)),
              limit(150)
            )
          ).catch(() => ({ docs: [] } as any))
        );
      }

      // Authoritative /.netlify/functions/class-schedules primary with strictly scoped offline fallback
      let apiList: Schedule[] = [];
      let apiOk = false;
      if (token) {
        try {
          const r = await fetch(
            `/.netlify/functions/class-schedules?viewerTimeZone=${encodeURIComponent(effectiveTimeZone)}`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
          if (r.ok) {
            const data = await r.json();
            if (Array.isArray(data?.schedules)) {
              apiList = data.schedules;
              apiOk = true;
            }
          }
        } catch {
          // Fall through to scoped offline fallback below
        }
      }

      const firestoreList: Schedule[] = [];
      if (!apiOk) {
        const tutorIds = Array.from(
          new Set([uid, ...Array.from(dirData.tutorScope?.tutorIds || [])].map((v) => String(v || '').trim()).filter(Boolean))
        );
        const scopedQueries: Promise<any>[] = [];
        if (tutorIds.length > 0) {
          scopedQueries.push(
            getDocs(
              query(collection(db, 'classSchedules'), where('tutorId', 'in', tutorIds.slice(0, 10)), limit(150))
            ).catch(() => ({ docs: [] } as any))
          );
        }
        for (let i = 0; i < resolvedSchoolIds.length; i += 10) {
          scopedQueries.push(
            getDocs(
              query(collection(db, 'classSchedules'), where('schoolId', 'in', resolvedSchoolIds.slice(i, i + 10)), limit(150))
            ).catch(() => ({ docs: [] } as any))
          );
        }
        for (let i = 0; i < privateStudentIds.length; i += 10) {
          scopedQueries.push(
            getDocs(
              query(collection(db, 'classSchedules'), where('studentId', 'in', privateStudentIds.slice(i, i + 10)), limit(100))
            ).catch(() => ({ docs: [] } as any))
          );
        }
        const scopedSnaps = await Promise.all(scopedQueries);
        scopedSnaps.forEach((snap: any) => {
          snap?.docs?.forEach((d: any) => firestoreList.push({ id: d.id, ...d.data() } as Schedule));
        });
      }

      const attSnaps = await Promise.all(attQueries);
      const recordedScheduleIds = new Set<string>();
      attSnaps.forEach((snap: any) => {
        snap?.docs?.forEach((d: any) => {
          const sid = String(d.data()?.scheduleId || '').trim();
          if (sid) recordedScheduleIds.add(sid);
        });
      });
      setAttendanceScheduleIds(recordedScheduleIds);

      const mergedMap = new Map<string, Schedule>();
      [...apiList, ...firestoreList].forEach((s) => {
        if (s && s.id) mergedMap.set(s.id, s);
      });

      const enhancedScope: TutorSchedulingScope = {
        ...dirData.tutorScope,
        authorizedSchools: resolvedSchools,
      };

      const lagosNow = getLagosNowParts();
      const nameLower = rawName.toLowerCase().trim();
      const authorizedRows = Array.from(mergedMap.values())
        .filter((s) => {
          if (!isScheduleVisibleToNonAdmin(s)) return false;
          if (uid && (s.tutorId === uid || s.createdByUid === uid)) return true;
          if (nameLower && s.tutorName && s.tutorName.toLowerCase().trim() === nameLower) return true;
          return canTutorManageSchedule(s, enhancedScope);
        })
        .map((s) => ({
          ...normalizeScheduleWithAuthoritativeStatus(s, lagosNow, effectiveTimeZone),
          attendanceRecorded: recordedScheduleIds.has(s.id),
        }));

      setRows(authorizedRows);
    } catch (e) {
      console.warn('Tutor schedules failed:', e);
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [tutorId, tutorName, effective.effectiveUid, effective.effectiveName, effectiveTimeZone]);

  // Available programmes across loaded rows
  const availableProgramFilterOptions = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => {
      const p = String(r.programName || r.title || '').trim();
      if (p) set.add(p);
    });
    return Array.from(set).sort();
  }, [rows]);

  // Scope-filtered rows (by School / Private Learner / Programme)
  const audienceFilteredRows = useMemo(() => {
    const sorted = rows
      .slice()
      .sort(
        (a, b) =>
          String(a.date || '').localeCompare(String(b.date || '')) ||
          String(a.startTime || '').localeCompare(String(b.startTime || ''))
      );
    return sorted.filter((r) => {
      if (selectedProgramFilter !== 'ALL') {
        const p = String(r.programName || r.title || '').trim();
        if (p !== selectedProgramFilter) return false;
      }
      if (selectedSchoolTab === 'PRIVATE') {
        const isPrivateRow =
          !r.schoolId ||
          ['INDIVIDUAL', 'PRIVATE', 'STUDENT', 'PARENT'].includes(
            String(r.targetType || '').toUpperCase()
          );
        if (!isPrivateRow) return false;
        if (selectedPrivateStudentId !== 'ALL') {
          return String(r.studentId || '') === selectedPrivateStudentId;
        }
        return true;
      }
      if (selectedSchoolTab !== 'ALL') {
        return String(r.schoolId || '') === selectedSchoolTab;
      }
      return true;
    });
  }, [rows, selectedSchoolTab, selectedPrivateStudentId, selectedProgramFilter]);

  // Rows for Calendar View: show full month (all non-rescheduled when UPCOMING_AND_ONGOING or ALL is selected, or specific status when filtered)
  const calendarRows = useMemo(() => {
    return audienceFilteredRows.filter((r) => {
      const st = String(r.status || 'SCHEDULED').toUpperCase();
      if (filterStatus === 'UPCOMING_AND_ONGOING' || filterStatus === 'ALL') {
        return st !== 'RESCHEDULED';
      }
      if (filterStatus === 'COMPLETED') {
        return st === 'COMPLETED' || st === 'ATTENDED';
      }
      return st === filterStatus;
    });
  }, [audienceFilteredRows, filterStatus]);

  // Rows for List View: default UPCOMING_AND_ONGOING keeps completed history out of active upcoming list
  const listFilteredRows = useMemo(() => {
    return audienceFilteredRows.filter((r) => {
      const st = String(r.status || 'SCHEDULED').toUpperCase();
      if (filterStatus === 'UPCOMING_AND_ONGOING') {
        return st === 'SCHEDULED' || st === 'ONGOING';
      }
      if (filterStatus === 'ALL') {
        return true;
      }
      if (filterStatus === 'COMPLETED') {
        return st === 'COMPLETED' || st === 'ATTENDED';
      }
      return st === filterStatus;
    });
  }, [audienceFilteredRows, filterStatus]);

  const weeks = useMemo(() => {
    const map = new Map<string, Schedule[]>();
    listFilteredRows.forEach((r) => {
      if (!r.date) return;
      const w = monday(r.date);
      if (!map.has(w)) map.set(w, []);
      map.get(w)!.push(r);
    });
    return Array.from(map.entries());
  }, [listFilteredRows]);

  const counts = useMemo(
    () =>
      audienceFilteredRows.reduce((acc, r) => {
        const s = String(r.status || 'SCHEDULED').toUpperCase();
        acc[s] = (acc[s] || 0) + 1;
        if (s === 'SCHEDULED' || s === 'ONGOING') {
          acc.UPCOMING_AND_ONGOING = (acc.UPCOMING_AND_ONGOING || 0) + 1;
        }
        if (s === 'COMPLETED' || s === 'ATTENDED') {
          acc.COMPLETED_TOTAL = (acc.COMPLETED_TOTAL || 0) + 1;
        }
        return acc;
      }, {} as Record<string, number>),
    [audienceFilteredRows]
  );

  // Resolved class levels for School Schedule creation
  const resolvedCreateClasses = useMemo(() => {
    if (createForm.classScope === 'all') return [...CANONICAL_CLASSES];
    if (createForm.classScope === 'range') {
      const a = CANONICAL_CLASSES.indexOf(createForm.rangeStart as any);
      const b = CANONICAL_CLASSES.indexOf(createForm.rangeEnd as any);
      const startIdx = Math.max(0, Math.min(a, b));
      const endIdx = Math.max(a, b);
      return CANONICAL_CLASSES.slice(startIdx, endIdx + 1);
    }
    return createForm.classLevels;
  }, [createForm.classScope, createForm.rangeStart, createForm.rangeEnd, createForm.classLevels]);

  const openCreateScheduleModal = (
    defaultLevel?: 'school' | 'private',
    options?: { recurring?: boolean; prefillDate?: string }
  ) => {
    setCreateMenuOpen(false);
    const level =
      defaultLevel ||
      (selectedSchoolTab === 'PRIVATE'
        ? 'private'
        : schools.length > 0
        ? 'school'
        : 'private');

    const defaultSchool =
      selectedSchoolTab !== 'ALL' && selectedSchoolTab !== 'PRIVATE'
        ? schools.find((s) => s.id === selectedSchoolTab) || schools[0]
        : schools[0];
    const defaultSchoolProg = defaultSchool?.programs?.[0];
    const defaultPrivStudent =
      selectedPrivateStudentId !== 'ALL'
        ? privateStudents.find((s) => s.id === selectedPrivateStudentId) || privateStudents[0]
        : privateStudents[0];

    const startDate = options?.prefillDate || selectedDateKey || getLagosNowParts().dateKey;
    const dayOfWeekName = new Date(`${startDate}T12:00:00`).toLocaleDateString('en-US', {
      weekday: 'long',
    });
    const isRecurring = options?.recurring !== undefined ? options.recurring : true;

    setCreateForm({
      scheduleLevel: level,
      schoolId: defaultSchool?.id || '',
      programId: level === 'school' ? defaultSchoolProg?.id || '' : '',
      programName:
        level === 'school'
          ? defaultSchoolProg?.name || 'Coding for Kids'
          : defaultPrivStudent?.primaryProgram || 'Coding for Kids',
      classScope: 'all',
      rangeStart: 'Grade 1',
      rangeEnd: 'Grade 6',
      classLevels: ['Grade 1', 'Grade 2', 'Grade 3'],
      studentId: defaultPrivStudent?.id || '',
      title:
        level === 'school'
          ? defaultSchoolProg?.name || 'Coding for Kids'
          : defaultPrivStudent
          ? `${defaultPrivStudent.primaryProgram} – ${defaultPrivStudent.name}`
          : 'Private Coding Session',
      startDate,
      startTime: '16:00',
      durationMinutes: 60,
      endTime: '17:00',
      recurring: isRecurring,
      selectedDays: isRecurring ? [dayOfWeekName] : [dayOfWeekName],
      weeks: isRecurring ? 8 : 1,
      deliveryMode: 'online',
      locationRoom: '',
      meetingLink: '',
      scheduleTimeZone: effectiveTimeZone || ORG_DEFAULT_TIME_ZONE,
      recurrenceAnchorMode: 'TUTOR_LOCAL_TIME',
    });
    setShowCreateModal(true);
  };

  const handleCreateScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.startDate || !createForm.startTime || !createForm.endTime) {
      return toast.error('Please configure the class start date and time window.');
    }
    if (createForm.endTime <= createForm.startTime) {
      return toast.error('Class end time must be after the start time.');
    }

    if (createForm.deliveryMode === 'online' && createForm.meetingLink.trim()) {
      const linkCheck = validateMeetingLink(createForm.meetingLink);
      if (!linkCheck.valid) {
        return toast.error(linkCheck.error || 'Please enter a valid HTTPS meeting URL.');
      }
    }

    if (createForm.scheduleLevel === 'school' && !createForm.schoolId) {
      return toast.error('Please select an assigned partner school.');
    }
    if (createForm.scheduleLevel === 'school' && !createForm.programName.trim()) {
      return toast.error('Please select the program for this school schedule.');
    }
    if (createForm.scheduleLevel === 'private' && !createForm.studentId) {
      return toast.error('Please select an assigned private student.');
    }

    const activeDays = createForm.recurring
      ? createForm.selectedDays.length > 0
        ? createForm.selectedDays
        : [
            new Date(`${createForm.startDate}T12:00:00`).toLocaleDateString('en-US', {
              weekday: 'long',
            }),
          ]
      : [
          new Date(`${createForm.startDate}T12:00:00`).toLocaleDateString('en-US', {
            weekday: 'long',
          }),
        ];

    setCreatingSchedule(true);
    try {
      const user = auth.currentUser;
      const actorUid = tutorId || effective.effectiveUid || sessionStorage.getItem('userId') || user?.uid || '';
      const actorName =
        tutorName ||
        effective.effectiveName ||
        sessionStorage.getItem('userName') ||
        user?.displayName ||
        tutorScope?.tutorName ||
        'Assigned Tutor';
      const actorEmail =
        effective.effectiveEmail || sessionStorage.getItem('userEmail') || user?.email || '';

      const linkValidation = validateMeetingLink(createForm.meetingLink);
      const normalizedLink =
        createForm.deliveryMode === 'online' && createForm.meetingLink.trim()
          ? linkValidation.normalizedUrl
          : '';
      const platform = createForm.deliveryMode === 'online' ? linkValidation.platform : 'In-Person';
      const durationMinutes = calculateDurationMinutes(createForm.startTime, createForm.endTime);

      const numWeeks = createForm.recurring ? Math.max(1, Math.min(52, Number(createForm.weeks) || 8)) : 1;
      const selectedSchool = schools.find((s) => s.id === createForm.schoolId);
      const selectedStudent = privateStudents.find((s) => s.id === createForm.studentId);
      const effectiveScheduleTz = createForm.scheduleTimeZone || effectiveTimeZone || ORG_DEFAULT_TIME_ZONE;
      const effectiveAnchorMode: RecurrenceAnchorMode =
        createForm.scheduleLevel === 'school' ? 'TUTOR_LOCAL_TIME' : createForm.recurrenceAnchorMode;

      const token = user ? await user.getIdToken().catch(() => '') : '';
      if (token) {
        const targetClasses =
          createForm.scheduleLevel === 'school' ? normalizeClassList(resolvedCreateClasses) : [];
        const progTitle =
          createForm.programName.trim() ||
          (createForm.scheduleLevel === 'private' ? selectedStudent?.primaryProgram : '') ||
          'Coding for Kids';
        const sessionTitle =
          createForm.title.trim() ||
          (createForm.scheduleLevel === 'school'
            ? progTitle
            : `${progTitle} – ${selectedStudent?.name || 'Private Student'}`);

        const apiPayload = {
          targetType: createForm.scheduleLevel === 'school' ? 'SCHOOL' : 'INDIVIDUAL',
          title: sessionTitle,
          programId:
            createForm.programId || `prog-${progTitle.toLowerCase().replace(/\s+/g, '-')}`,
          programName: progTitle,
          tutorId: actorUid,
          tutorName: actorName,
          startDate: createForm.startDate,
          startTime: createForm.startTime,
          endTime: createForm.endTime,
          durationMinutes,
          recurring: createForm.recurring,
          weeks: numWeeks,
          selectedDays: activeDays,
          deliveryMode: createForm.deliveryMode,
          locationRoom: createForm.deliveryMode === 'physical' ? createForm.locationRoom.trim() : '',
          meetingLink: normalizedLink,
          scheduleTimeZone: effectiveScheduleTz,
          recurrenceAnchorMode: effectiveAnchorMode,
          recurrenceAnchorTimeZone: effectiveScheduleTz,
          ...(createForm.scheduleLevel === 'school'
            ? {
                schoolId: selectedSchool?.id || createForm.schoolId,
                schoolName: selectedSchool?.name || 'Partner School',
                classLevels: targetClasses,
                classLevel:
                  targetClasses.length === CANONICAL_CLASSES.length
                    ? 'All Classes'
                    : targetClasses.join(' & '),
              }
            : {
                studentId: selectedStudent?.id || createForm.studentId,
                studentName: selectedStudent?.name || 'Private Student',
                studentEmail: selectedStudent?.email || '',
                parentId: selectedStudent?.parentId || '',
                parentName: selectedStudent?.parentName || '',
                parentEmail: selectedStudent?.parentEmail || '',
                classLevel: selectedStudent?.className || 'Grade 1',
              }),
        };

        const res = await fetch('/.netlify/functions/class-schedules', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...getDatabaseHeaders(),
          },
          body: JSON.stringify(apiPayload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Unable to create class schedule.');
        }

        const scheduledCount = Number(data?.scheduledCount ?? data?.occurrences ?? 0);
        const conflictedCount = Number(data?.conflictedCount ?? 0);
        if (conflictedCount > 0) {
          toast.info(
            `Scheduled ${scheduledCount} session(s); ${conflictedCount} slot(s) quarantined for conflict review.`
          );
        } else {
          toast.success(
            createForm.scheduleLevel === 'school'
              ? `Published ${progTitle} schedule for ${selectedSchool?.name} (${scheduledCount} session${scheduledCount === 1 ? '' : 's'}). Automatically synced to enrolled student portals.`
              : `Scheduled ${scheduledCount} session${scheduledCount === 1 ? '' : 's'} for ${selectedStudent?.name} (${progTitle}).`
          );
        }
        setShowCreateModal(false);
        await load();
        return;
      }

      const scheduleGroupId = `grp-tutor-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const [startYear, startMonth, startDay] = createForm.startDate.split('-').map(Number);
      const baseUtc = new Date(Date.UTC(startYear, (startMonth || 1) - 1, startDay || 1, 12, 0, 0));
      const startDayOfWeek = baseUtc.getUTCDay();
      const dayNameToIndex: Record<string, number> = {
        Sunday: 0,
        Monday: 1,
        Tuesday: 2,
        Wednesday: 3,
        Thursday: 4,
        Friday: 5,
        Saturday: 6,
      };

      const docsToWrite: Array<{ id: string; data: Record<string, any> }> = [];

      for (let w = 0; w < numWeeks; w++) {
        for (const dayName of activeDays) {
          let dayOffset = (dayNameToIndex[dayName] ?? startDayOfWeek) - startDayOfWeek;
          if (dayOffset < 0) dayOffset += 7;
          const dateStr = createForm.recurring
            ? addDaysToDateStr(createForm.startDate, w * 7 + dayOffset)
            : createForm.startDate;

          const occId = `${scheduleGroupId}-w${w}-${dayName.slice(0, 3)}`;

          if (createForm.scheduleLevel === 'school') {
            const targetClasses = normalizeClassList(resolvedCreateClasses);
            const progTitle = createForm.programName.trim() || 'Coding for Kids';
            const sessionTitle = createForm.title.trim() || progTitle;

            docsToWrite.push({
              id: occId,
              data: {
                id: occId,
                scheduleGroupId,
                targetType: 'school',
                schoolId: selectedSchool?.id || createForm.schoolId,
                schoolName: selectedSchool?.name || 'Partner School',
                programId: createForm.programId || `prog-${progTitle.toLowerCase().replace(/\s+/g, '-')}`,
                programName: progTitle,
                title: sessionTitle,
                classLevel:
                  targetClasses.length === CANONICAL_CLASSES.length
                    ? 'All Classes'
                    : targetClasses.join(' & '),
                classLevels: targetClasses,
                combinedClasses: targetClasses,
                date: dateStr,
                dayOfWeek: dayName,
                selectedDays: activeDays,
                startTime: createForm.startTime,
                endTime: createForm.endTime,
                baseStartTime: createForm.startTime,
                baseEndTime: createForm.endTime,
                scheduleTimeZone: effectiveScheduleTz,
                recurrenceAnchorMode: effectiveAnchorMode,
                recurrenceAnchorTimeZone: effectiveScheduleTz,
                durationMinutes,
                recurring: createForm.recurring,
                occurrenceIndex: w + 1,
                occurrenceTotal: numWeeks,
                meetingLink: normalizedLink,
                defaultMeetingLink: normalizedLink,
                linkSource: 'INHERITED',
                platform,
                deliveryMode: createForm.deliveryMode,
                locationRoom: createForm.deliveryMode === 'physical' ? createForm.locationRoom.trim() : '',
                tutorId: actorUid,
                tutorName: actorName,
                tutorEmail: actorEmail,
                status: 'SCHEDULED',
                createdByUid: actorUid,
                createdByName: actorName,
                createdByRole: 'TUTOR',
                createdAt: new Date().toISOString(),
              },
            });
          } else {
            const progTitle =
              createForm.programName.trim() ||
              selectedStudent?.primaryProgram ||
              'Coding for Kids';
            const sessionTitle =
              createForm.title.trim() ||
              `${progTitle} – ${selectedStudent?.name || 'Private Student'}`;

            docsToWrite.push({
              id: occId,
              data: {
                id: occId,
                scheduleGroupId,
                targetType: 'individual',
                studentId: selectedStudent?.id || createForm.studentId,
                studentName: selectedStudent?.name || 'Private Student',
                studentEmail: selectedStudent?.email || '',
                parentId: selectedStudent?.parentId || '',
                parentName: selectedStudent?.parentName || '',
                parentEmail: selectedStudent?.parentEmail || '',
                classLevel: selectedStudent?.className || 'Grade 1',
                programId: `prog-${progTitle.toLowerCase().replace(/\s+/g, '-')}`,
                programName: progTitle,
                title: sessionTitle,
                date: dateStr,
                dayOfWeek: dayName,
                selectedDays: activeDays,
                startTime: createForm.startTime,
                endTime: createForm.endTime,
                baseStartTime: createForm.startTime,
                baseEndTime: createForm.endTime,
                scheduleTimeZone: effectiveScheduleTz,
                recurrenceAnchorMode: effectiveAnchorMode,
                recurrenceAnchorTimeZone: effectiveScheduleTz,
                durationMinutes,
                recurring: createForm.recurring,
                occurrenceIndex: w + 1,
                occurrenceTotal: numWeeks,
                meetingLink: normalizedLink,
                defaultMeetingLink: normalizedLink,
                linkSource: 'INHERITED',
                platform,
                deliveryMode: createForm.deliveryMode,
                locationRoom: createForm.deliveryMode === 'physical' ? createForm.locationRoom.trim() : '',
                tutorId: actorUid,
                tutorName: actorName,
                tutorEmail: actorEmail,
                status: 'SCHEDULED',
                createdByUid: actorUid,
                createdByName: actorName,
                createdByRole: 'TUTOR',
                createdAt: new Date().toISOString(),
              },
            });
          }
        }
      }

      for (let i = 0; i < docsToWrite.length; i += 300) {
        const chunk = docsToWrite.slice(i, i + 300);
        const batch = writeBatch(db);
        chunk.forEach((item) => {
          batch.set(doc(db, 'classSchedules', item.id), item.data);
        });
        await batch.commit();
      }

      toast.success(
        createForm.scheduleLevel === 'school'
          ? `Published ${createForm.programName} schedule for ${selectedSchool?.name} (${docsToWrite.length} session${docsToWrite.length === 1 ? '' : 's'}). Automatically synced to enrolled student portals.`
          : `Scheduled ${docsToWrite.length} session${docsToWrite.length === 1 ? '' : 's'} for ${selectedStudent?.name} (${createForm.programName}).`
      );
      setShowCreateModal(false);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to create class schedule.');
    } finally {
      setCreatingSchedule(false);
    }
  };

  const openQuickLinkModal = (r: Schedule) => {
    const resolved = resolveOccurrenceMeetingLink(r);
    const weekStart = monday(r.date);
    const weekEnd = addDaysToDateStr(weekStart, 6);
    setLinkModalSchedule(r);
    setLinkModalUrl(resolved.effectiveLink || '');
    setLinkModalScope('SINGLE');
    setLinkModalSelectedIds([r.id]);
    setLinkModalStartDate(weekStart);
    setLinkModalEndDate(weekEnd);
    setLinkModalPreserveCustom(false);
  };

  const applyLinkDateRangePreset = (preset: 'THIS_WEEK' | 'THIS_MONTH' | 'NEXT_MONTH') => {
    if (!linkModalSchedule) return;
    const anchorDate = linkModalSchedule.date || getLagosNowParts().dateKey;
    if (preset === 'THIS_WEEK') {
      const start = monday(anchorDate);
      setLinkModalStartDate(start);
      setLinkModalEndDate(addDaysToDateStr(start, 6));
    } else if (preset === 'THIS_MONTH') {
      const bounds = getMonthBounds(anchorDate, 0);
      setLinkModalStartDate(bounds.startDate);
      setLinkModalEndDate(bounds.endDate);
    } else {
      const bounds = getMonthBounds(anchorDate, 1);
      setLinkModalStartDate(bounds.startDate);
      setLinkModalEndDate(bounds.endDate);
    }
  };

  const upcomingSeriesSiblings = useMemo(() => {
    const groupId =
      linkModalSchedule?.scheduleGroupId ||
      editing?.scheduleGroupId ||
      deletingSchedule?.scheduleGroupId;
    if (!groupId) return [];
    const todayLagos = getLagosDateKey(new Date());
    return rows
      .filter((s) => s.scheduleGroupId === groupId && !isHistoricalOccurrence(s, todayLagos))
      .sort((a, b) => `${a.date} ${a.startTime || ''}`.localeCompare(`${b.date} ${b.startTime || ''}`));
  }, [linkModalSchedule, editing, deletingSchedule, rows]);

  const handleSaveMeetingLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkModalSchedule) return;
    if (linkModalScope === 'DATE_RANGE' && (!linkModalStartDate || !linkModalEndDate || linkModalEndDate < linkModalStartDate)) {
      return toast.error('Please select a valid start and end date for the date range.');
    }
    setLinkSaving(true);
    try {
      const user = auth.currentUser;
      const actorUid = tutorId || effective.effectiveUid || sessionStorage.getItem('userId') || user?.uid || '';
      const actorName =
        tutorName ||
        effective.effectiveName ||
        sessionStorage.getItem('userName') ||
        user?.displayName ||
        'Assigned Tutor';

      const result = await updateScheduleMeetingLinkWithScope({
        scheduleId: linkModalSchedule.id,
        scheduleGroupId: linkModalSchedule.scheduleGroupId,
        meetingLink: linkModalUrl,
        scope: linkModalScope,
        selectedOccurrenceIds:
          linkModalScope === 'SELECTED_FUTURE'
            ? linkModalSelectedIds.length
              ? linkModalSelectedIds
              : [linkModalSchedule.id]
            : undefined,
        startDate: linkModalScope === 'DATE_RANGE' ? linkModalStartDate : undefined,
        endDate: linkModalScope === 'DATE_RANGE' ? linkModalEndDate : undefined,
        preserveCustomInDateRange: linkModalScope === 'DATE_RANGE' ? linkModalPreserveCustom : undefined,
        actorUid,
        actorName,
        actorRole: 'TUTOR',
      });

      if (result.updatedCount === 0 && result.skippedHistoricalCount > 0) {
        toast.info('Past or completed sessions cannot have their meeting link overwritten.');
      } else {
        const extraNotes: string[] = [];
        if (result.skippedCustomOverrideCount > 0) {
          extraNotes.push(
            `${result.skippedCustomOverrideCount} custom session link${result.skippedCustomOverrideCount === 1 ? '' : 's'} preserved`
          );
        }
        if (result.skippedHistoricalCount > 0) {
          extraNotes.push(
            `${result.skippedHistoricalCount} past/completed session${result.skippedHistoricalCount === 1 ? '' : 's'} untouched`
          );
        }
        const suffix = extraNotes.length ? ` (${extraNotes.join('; ')})` : '';
        toast.success(
          linkModalScope === 'RESET_TO_DEFAULT'
            ? `Session reverted to the series default meeting link.${suffix}`
            : result.updatedCount > 1
            ? `Meeting link updated for ${result.updatedCount} scheduled sessions.${suffix}`
            : `Meeting link updated for this session.${suffix}`
        );
      }

      setLinkModalSchedule(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update meeting link.');
    } finally {
      setLinkSaving(false);
    }
  };

  const openEdit = (r: Schedule) => {
    const resolved = resolveOccurrenceMeetingLink(r);
    const dur = r.durationMinutes || calculateDurationMinutes(r.startTime || '16:00', r.endTime || '17:00') || 60;
    setEditing(r);
    setEditScope('SINGLE');
    setEditSelectedIds([r.id]);
    setForm({
      date: r.date,
      startTime: r.startTime || '16:00',
      durationMinutes: dur,
      endTime: r.endTime || '17:00',
      title: r.title || r.programName || '',
      programName: r.programName || r.title || '',
      deliveryMode: String(r.deliveryMode || 'online').toLowerCase() === 'physical' ? 'physical' : 'online',
      locationRoom: r.locationRoom || '',
      meetingLink: resolved.effectiveLink || '',
      scheduleTimeZone: r.scheduleTimeZone || effectiveTimeZone || ORG_DEFAULT_TIME_ZONE,
      recurrenceAnchorMode: r.recurrenceAnchorMode === 'STUDENT_LOCAL_TIME' && !r.schoolId ? 'STUDENT_LOCAL_TIME' : 'TUTOR_LOCAL_TIME',
    });
  };

  const openDeleteModal = (r: Schedule) => {
    setDeletingSchedule(r);
    setDeleteScope('SINGLE');
    setDeleteSelectedIds([r.id]);
  };

  const deletePreviewPlan = useMemo(() => {
    if (!deletingSchedule) return null;
    const candidateOccurrences = deletingSchedule.scheduleGroupId
      ? rows.filter((s) => s.scheduleGroupId === deletingSchedule.scheduleGroupId)
      : [deletingSchedule];
    return planScheduleDeletion({
      occurrences: candidateOccurrences,
      targetOccurrenceId: deletingSchedule.id,
      selectedOccurrenceIds: deleteSelectedIds,
      fromDate: deletingSchedule.date,
      scope: deleteScope,
      occurrenceIdsWithAttendance: attendanceScheduleIds,
      now: new Date(),
    });
  }, [deletingSchedule, rows, deleteScope, deleteSelectedIds, attendanceScheduleIds]);

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingSchedule) return;
    setDeleteSaving(true);
    try {
      const result = await deleteScheduleWithScope({
        scheduleId: deletingSchedule.id,
        scheduleGroupId: deletingSchedule.scheduleGroupId,
        scope: deleteScope,
        selectedOccurrenceIds: deleteScope === 'SELECTED_FUTURE' ? deleteSelectedIds : undefined,
        fromDate: deletingSchedule.date,
      });

      if (result.deletedCount === 0 && result.protectedHistoricalCount > 0) {
        toast.info(
          'Completed or past sessions with attendance history are protected and cannot be deleted. Use Status / Cancel if a session did not hold.'
        );
      } else {
        const protectedNote =
          result.protectedHistoricalCount > 0
            ? ` (${result.protectedHistoricalCount} past/completed session${
                result.protectedHistoricalCount === 1 ? '' : 's'
              } preserved)`
            : '';
        toast.success(
          `Deleted ${result.deletedCount} scheduled session${
            result.deletedCount === 1 ? '' : 's'
          }${protectedNote}.`
        );
      }

      setDeletingSchedule(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to delete class schedule.');
    } finally {
      setDeleteSaving(false);
    }
  };

  const openStatus = (r: Schedule) => {
    const statusInfo = getScheduleStatusPresentation(r);
    const status = statusInfo.status;
    setStatusEditing(r);
    setStatusForm({
      status,
      reason:
        status === 'ABSENT'
          ? r.absenceReason || ''
          : status === 'RESCHEDULED'
          ? r.rescheduleReason || ''
          : status === 'NOT_COMPLETED'
          ? r.notCompletedReason || ''
          : r.cancellationReason || '',
      newDate: r.rescheduledToDate || '',
      newStartTime: r.rescheduledToStartTime || r.startTime || '',
      newEndTime: r.rescheduledToEndTime || r.endTime || '',
    });
  };

  const openTakeAttendance = async (r: Schedule) => {
    setAttendanceSession(r);
    setAttendanceLoading(true);
    try {
      let eligibleStudents: any[] = [];
      if (r.studentId) {
        const found = students.find((s) => s.id === r.studentId);
        eligibleStudents = found
          ? [found]
          : [
              {
                id: r.studentId,
                fullName: r.studentName || 'Private Learner',
                class: r.classLevel || 'Private Lesson',
              },
            ];
      } else if (r.schoolId) {
        const targetClasses = [
          ...(Array.isArray(r.classLevels) ? r.classLevels : []),
          ...(r.classLevel && r.classLevel !== 'All Classes' ? [r.classLevel] : []),
        ].filter(Boolean);

        eligibleStudents = students.filter((s) => {
          if (String(s.schoolId || '') !== String(r.schoolId || '')) return false;
          if (!targetClasses.length) return true;
          const sClass = s.class || s.grade || s.className || '';
          return !sClass || classesMatch(sClass, targetClasses);
        });
      } else {
        eligibleStudents = students.filter((s) => !s.schoolId);
      }

      const existingData = await academicApiWithFallback(
        `/.netlify/functions/academic-attendance?scheduleId=${encodeURIComponent(r.id)}`
      ).catch(() => ({ records: [] }));
      const existingMap = new Map<string, any>();
      (existingData?.records || []).forEach((rec: any) => {
        if (rec?.studentId) existingMap.set(String(rec.studentId), rec);
      });

      const initialRoster: RosterAttendanceRow[] = eligibleStudents.map((s) => {
        const existing = existingMap.get(String(s.id));
        const rawStatus = String(existing?.status || 'PRESENT').toUpperCase();
        const validStatus: AttendanceStatus = ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].includes(
          rawStatus
        )
          ? (rawStatus as AttendanceStatus)
          : 'PRESENT';
        return {
          studentId: String(s.id),
          studentName: s.fullName || s.studentName || s.name || 'Student',
          className:
            normalizeClassName(s.class || s.grade || s.className || r.classLevel || '') ||
            r.classLevel ||
            'General',
          status: validStatus,
          notes: String(existing?.notes || ''),
          absenceReasonCode: (existing?.absenceReasonCode as AbsenceReasonCode) || (validStatus === 'EXCUSED' ? 'STUDENT_EXCUSED' : 'STUDENT_NO_SHOW'),
          sameWeekReplacementRequested: Boolean(existing?.sameWeekReplacementRequested),
        };
      });

      setAttendanceRoster(initialRoster);
    } catch (err) {
      console.warn('Error loading attendance roster:', err);
      toast.error('Could not load session roster.');
    } finally {
      setAttendanceLoading(false);
    }
  };

  const handleMarkAllPresent = () => {
    setAttendanceRoster((prev) =>
      prev.map((row) => ({
        ...row,
        status: 'PRESENT',
      }))
    );
  };

  const handleSaveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attendanceSession || !attendanceRoster.length) return;
    setAttendanceSaving(true);
    try {
      await academicApiWithFallback('/.netlify/functions/academic-attendance', {
        method: 'POST',
        body: JSON.stringify({
          action: 'batch',
          scheduleId: attendanceSession.id,
          schoolId: attendanceSession.schoolId || null,
          date: attendanceSession.date,
          sessionTitle:
            attendanceSession.title || attendanceSession.programName || 'Class Session',
          entries: attendanceRoster,
        }),
      });
      toast.success(
        `Saved attendance for ${attendanceRoster.length} learner(s) in ${
          attendanceSession.title || attendanceSession.programName || 'session'
        }.`
      );
      setAttendanceSession(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save attendance.');
    } finally {
      setAttendanceSaving(false);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      if (!form.startTime || !form.endTime || form.endTime <= form.startTime) {
        throw new Error('Please provide a valid start and end time.');
      }
      if (editScope === 'SINGLE' && !form.date) {
        throw new Error('Please provide a valid session date.');
      }
      const linkCheck = validateMeetingLink(form.meetingLink);
      if (form.deliveryMode === 'online' && form.meetingLink.trim() && !linkCheck.valid) {
        throw new Error(linkCheck.error || 'Please enter a valid HTTPS meeting link URL.');
      }
      const cleanUrl =
        form.deliveryMode === 'online' && form.meetingLink.trim() ? linkCheck.normalizedUrl : '';
      const actorUid = effective.effectiveUid || auth.currentUser?.uid || null;
      const actorName =
        tutorName ||
        effective.effectiveName ||
        sessionStorage.getItem('userName') ||
        auth.currentUser?.displayName ||
        'Assigned Tutor';
      const durationMinutes = calculateDurationMinutes(form.startTime, form.endTime);
      const isSchoolTarget = Boolean(editing.schoolId || String(editing.targetType || '').toUpperCase() === 'SCHOOL');
      const resolvedAnchorMode: RecurrenceAnchorMode = isSchoolTarget
        ? 'TUTOR_LOCAL_TIME'
        : form.recurrenceAnchorMode;
      const existingResolvedLink = resolveOccurrenceMeetingLink(editing).effectiveLink || '';
      const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';

      if (token) {
        const isSingleEdit = editScope === 'SINGLE' || !editing.scheduleGroupId;
        const patchBody: Record<string, any> = {
          scheduleId: editing.id,
          ...(editing.scheduleGroupId ? { scheduleGroupId: editing.scheduleGroupId } : {}),
          editScope: isSingleEdit ? 'SINGLE' : editScope,
          ...(isSingleEdit ? { date: form.date } : { fromDate: editing.date }),
          ...(editScope === 'SELECTED_FUTURE'
            ? { selectedOccurrenceIds: editSelectedIds.length ? editSelectedIds : [editing.id] }
            : {}),
          startTime: form.startTime,
          endTime: form.endTime,
          durationMinutes,
          title: form.title.trim() || editing.title || 'Class session',
          programName: form.programName.trim() || editing.programName || form.title.trim(),
          deliveryMode: form.deliveryMode,
          locationRoom: form.deliveryMode === 'physical' ? form.locationRoom.trim() : '',
          scheduleTimeZone: form.scheduleTimeZone || editing.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE,
          ...(!isSingleEdit
            ? {
                recurrenceAnchorMode: resolvedAnchorMode,
                recurrenceAnchorTimeZone: form.scheduleTimeZone || editing.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE,
              }
            : {}),
          ...(cleanUrl !== existingResolvedLink || !isSingleEdit ? { meetingLink: cleanUrl } : {}),
        };

        const res = await fetch('/.netlify/functions/class-schedules', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...getDatabaseHeaders(),
          },
          body: JSON.stringify(patchBody),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Unable to update class session.');
        }

        const changedCount = Number(data?.changed ?? 1);
        const conflictedCount = Number(data?.conflictedCount ?? 0);
        if (conflictedCount > 0) {
          toast.info(
            `Updated ${changedCount} session(s); ${conflictedCount} slot(s) quarantined due to scheduling conflicts.`
          );
        } else {
          toast.success(
            isSingleEdit
              ? 'Class session updated and synced to student portals.'
              : `Updated ${changedCount} upcoming session${changedCount === 1 ? '' : 's'} in this schedule series.`
          );
        }
        setEditing(null);
        await load();
        return;
      }

      if (editScope === 'SINGLE' || !editing.scheduleGroupId) {
        const existingDefault = String(editing.defaultMeetingLink || '').trim();
        const isCustomLink = Boolean(cleanUrl && existingDefault && cleanUrl !== existingDefault);
        await updateDoc(doc(db, 'classSchedules', editing.id), {
          date: form.date,
          dayOfWeek: getLagosDayOfWeek(form.date),
          startTime: form.startTime,
          endTime: form.endTime,
          durationMinutes,
          title: form.title.trim() || editing.title || 'Class session',
          programName: form.programName.trim() || editing.programName || form.title.trim(),
          deliveryMode: form.deliveryMode,
          locationRoom: form.deliveryMode === 'physical' ? form.locationRoom.trim() : '',
          meetingLink: cleanUrl,
          linkSource: isCustomLink ? 'CUSTOM_OVERRIDE' : 'INHERITED',
          platform: form.deliveryMode === 'online' ? linkCheck.platform : 'In-Person',
          scheduleTimeZone: form.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE,
          updatedAt: serverTimestamp(),
          editedBy: actorUid,
          updatedByUid: actorUid,
          updatedByName: actorName,
          updatedByRole: 'TUTOR',
          meetingLinkUpdatedByUid: actorUid,
          meetingLinkUpdatedByName: actorName,
          meetingLinkUpdatedAt: new Date().toISOString(),
        });
        toast.success('Class session updated and synced to student portals.');
      } else {
        // Scoped future / series edit
        const todayLagos = getLagosDateKey(new Date());
        const groupSiblings = rows.filter(
          (s) => s.scheduleGroupId === editing.scheduleGroupId
        );
        const selectedSet = new Set(editSelectedIds.length ? editSelectedIds : [editing.id]);
        const targetSiblings = groupSiblings.filter((s) => {
          // Never overwrite past completed sessions when editing a series
          if (isHistoricalOccurrence(s, todayLagos) && s.id !== editing.id) return false;
          if (editScope === 'SELECTED_FUTURE') return selectedSet.has(s.id);
          if (editScope === 'FUTURE_FROM_DATE') return String(s.date || '') >= String(editing.date || '');
          return true; // SERIES (all non-historical occurrences)
        });

        let batch = writeBatch(db);
        let count = 0;
        for (const sib of targetSiblings) {
          batch.update(doc(db, 'classSchedules', sib.id), {
            startTime: form.startTime,
            endTime: form.endTime,
            durationMinutes,
            title: form.title.trim() || sib.title || 'Class session',
            programName: form.programName.trim() || sib.programName || form.title.trim(),
            deliveryMode: form.deliveryMode,
            locationRoom: form.deliveryMode === 'physical' ? form.locationRoom.trim() : '',
            meetingLink: cleanUrl,
            defaultMeetingLink: cleanUrl,
            platform: form.deliveryMode === 'online' ? linkCheck.platform : 'In-Person',
            scheduleTimeZone: form.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE,
            recurrenceAnchorMode: resolvedAnchorMode,
            recurrenceAnchorTimeZone: form.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE,
            updatedAt: serverTimestamp(),
            editedBy: actorUid,
            updatedByUid: actorUid,
            updatedByName: actorName,
            updatedByRole: 'TUTOR',
          });
          count++;
          if (count % 300 === 0) {
            await batch.commit();
            batch = writeBatch(db);
          }
        }
        if (count % 300 !== 0) {
          await batch.commit();
        }
        toast.success(`Updated ${count} upcoming session${count === 1 ? '' : 's'} in this schedule series.`);
      }

      setEditing(null);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Unable to update class session.');
    } finally {
      setSaving(false);
    }
  };

  const saveStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusEditing) return;
    const next = statusForm.status.toUpperCase();
    if (needsReason(next) && !statusForm.reason.trim()) {
      return toast.error(
        `Please enter the reason for marking this class ${statusLabel(next).toLowerCase()}.`
      );
    }
    if (
      next === 'RESCHEDULED' &&
      (!statusForm.newDate ||
        !statusForm.newStartTime ||
        !statusForm.newEndTime ||
        statusForm.newEndTime <= statusForm.newStartTime)
    ) {
      return toast.error(
        'Please set the new date and a valid new time range for the rescheduled class.'
      );
    }
    if (
      next === 'RESCHEDULED' &&
      statusForm.newDate === statusEditing.date &&
      statusForm.newStartTime === statusEditing.startTime
    ) {
      return toast.error('The rescheduled class must have a new date or time.');
    }
    setStatusSaving(true);
    try {
      const user = auth.currentUser;
      const actorUid = effective.effectiveUid || user?.uid || null;
      const actorName =
        tutorName ||
        effective.effectiveName ||
        sessionStorage.getItem('userName') ||
        user?.displayName ||
        'Assigned Tutor';

      let handledByApi = false;
      if (user) {
        try {
          const token = await user.getIdToken();
          const response = await fetch('/.netlify/functions/class-schedule-status', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              scheduleId: statusEditing.id,
              status: next,
              reason: statusForm.reason.trim(),
              newDate: statusForm.newDate,
              newStartTime: statusForm.newStartTime,
              newEndTime: statusForm.newEndTime,
            }),
          });
          if (response.ok) {
            handledByApi = true;
          }
        } catch {
          // Fall back to direct Firestore update below
        }
      }

      if (!handledByApi) {
        const updatePayload: Record<string, any> = {
          status: next,
          updatedAt: serverTimestamp(),
          updatedByUid: actorUid,
          updatedByName: actorName,
          updatedByRole: 'TUTOR',
        };
        if (next === 'ABSENT') updatePayload.absenceReason = statusForm.reason.trim();
        if (next === 'CANCELLED') updatePayload.cancellationReason = statusForm.reason.trim();
        if (next === 'NOT_COMPLETED') {
          updatePayload.notCompletedReason = statusForm.reason.trim();
          updatePayload.completionSource = 'TUTOR_OVERRIDE';
        }
        if (next === 'COMPLETED') {
          updatePayload.completionSource = 'MANUAL';
          updatePayload.completedAt = new Date().toISOString();
        }
        if (next === 'RESCHEDULED') {
          updatePayload.rescheduleReason = statusForm.reason.trim();
          updatePayload.rescheduledToDate = statusForm.newDate;
          updatePayload.rescheduledToStartTime = statusForm.newStartTime;
          updatePayload.rescheduledToEndTime = statusForm.newEndTime;
        }
        await updateDoc(doc(db, 'classSchedules', statusEditing.id), updatePayload);
      }

      toast.success(
        next === 'RESCHEDULED'
          ? 'Class rescheduled and reflected in student portals.'
          : `Class marked ${statusLabel(next).toLowerCase()}.`
      );
      setStatusEditing(null);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Unable to update class status.');
    } finally {
      setStatusSaving(false);
    }
  };

  const markWeekHoliday = async () => {
    if (!holidayWeek) return;
    const ids = rows
      .filter(
        (r) =>
          monday(r.date) === holidayWeek &&
          !['COMPLETED', 'ATTENDED', 'NOT_COMPLETED', 'ABSENT', 'RESCHEDULED'].includes(
            String(r.status || '').toUpperCase()
          )
      )
      .map((r) => r.id);
    if (!ids.length) {
      toast.info('There are no active upcoming sessions in that week.');
      setHolidayWeek(null);
      return;
    }
    const reasonText = holidayReason.trim() || 'Tutor holiday / no classes this week';
    try {
      const user = auth.currentUser;
      const token = user ? await user.getIdToken() : '';
      let handledByApi = false;
      if (token) {
        try {
          const results = await Promise.all(
            ids.map((id) =>
              fetch('/.netlify/functions/class-schedule-status', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  scheduleId: id,
                  status: 'CANCELLED',
                  reason: reasonText,
                }),
              })
            )
          );
          if (results.every((r) => r.ok)) {
            handledByApi = true;
          }
        } catch {
          // Fall back to direct Firestore batch update below
        }
      }

      if (!handledByApi) {
        const batch = writeBatch(db);
        ids.forEach((id) =>
          batch.update(doc(db, 'classSchedules', id), {
            status: 'CANCELLED',
            cancellationReason: reasonText,
            holidayWeek: true,
            updatedAt: serverTimestamp(),
          })
        );
        await batch.commit();
      }

      toast.success('The selected week has been marked as a holiday.');
      setHolidayWeek(null);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Unable to mark the week as a holiday.');
    }
  };

  const toggleCreateDay = (dayFull: string) => {
    setCreateForm((prev) => {
      const exists = prev.selectedDays.includes(dayFull);
      if (exists && prev.selectedDays.length === 1) {
        return prev;
      }
      const nextDays = exists
        ? prev.selectedDays.filter((d) => d !== dayFull)
        : [...prev.selectedDays, dayFull];
      return { ...prev, selectedDays: nextDays };
    });
  };

  const createLinkValidation = useMemo(
    () => validateMeetingLink(createForm.meetingLink),
    [createForm.meetingLink]
  );

  const quickLinkValidation = useMemo(
    () => validateMeetingLink(linkModalUrl),
    [linkModalUrl]
  );

  const isSchoolScopeActive = selectedSchoolTab !== 'ALL' && selectedSchoolTab !== 'PRIVATE';
  const privateRowsCount = useMemo(
    () =>
      rows.filter(
        (r) =>
          !r.schoolId ||
          ['INDIVIDUAL', 'PRIVATE', 'STUDENT', 'PARENT'].includes(
            String(r.targetType || '').toUpperCase()
          )
      ).length,
    [rows]
  );

  const renderSessionManagementButtons = (r: Schedule) => {
    const resolvedLink = resolveOccurrenceMeetingLink(r);
    const linkCheck = validateMeetingLink(resolvedLink.effectiveLink);
    const isPhysical = String(r.deliveryMode || 'online').toLowerCase() === 'physical';

    return (
      <>
        {!isPhysical && (
          <button
            type="button"
            onClick={() => openQuickLinkModal(r)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 px-3 py-1.5 text-[11px] font-bold cursor-pointer transition-colors"
          >
            <Link2 size={12} /> {linkCheck.valid ? 'Update Link' : 'Set Class Link'}
          </button>
        )}
        <button
          type="button"
          onClick={() => void openTakeAttendance(r)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 text-white px-3 py-1.5 text-[11px] font-bold cursor-pointer transition-colors"
        >
          <ClipboardCheck size={12} /> Take Attendance
        </button>
        <button
          type="button"
          onClick={() => openStatus(r)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.1] px-3 py-1.5 text-[11px] font-bold cursor-pointer text-slate-700 dark:text-slate-200"
        >
          <FileText size={12} /> Status
        </button>
        <button
          type="button"
          onClick={() => openEdit(r)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.1] px-3 py-1.5 text-[11px] font-bold cursor-pointer text-slate-700 dark:text-slate-200"
        >
          <Edit3 size={12} /> Edit
        </button>
        <button
          type="button"
          onClick={() => openDeleteModal(r)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 px-3 py-1.5 text-[11px] font-bold cursor-pointer text-rose-600 dark:text-rose-300"
        >
          <Trash2 size={12} /> Delete
        </button>
      </>
    );
  };

  return (
    <div className="space-y-4">
      {/* Unified Single-Row Schedule Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d111a] p-3.5 shadow-xs">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Left: Structured Audience, Programme & Status Dropdown Filters on One Line */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-[#070a10] p-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedSchoolTab('ALL');
                  setSelectedPrivateStudentId('ALL');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  selectedSchoolTab === 'ALL'
                    ? 'bg-[#e11d48] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                All Schedules ({rows.length})
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedPrivateStudentId('ALL');
                  if (!isSchoolScopeActive && schools.length > 0) {
                    setSelectedSchoolTab(schools[0].id);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  isSchoolScopeActive
                    ? 'bg-[#e11d48] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <School size={13} />
                <span>Partner Schools ({schools.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedSchoolTab('PRIVATE')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  selectedSchoolTab === 'PRIVATE'
                    ? 'bg-[#e11d48] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Users size={13} />
                <span>Private Learners ({privateRowsCount})</span>
              </button>
            </div>

            {isSchoolScopeActive && schools.length > 0 && (
              <select
                value={selectedSchoolTab}
                onChange={(e) => setSelectedSchoolTab(e.target.value)}
                aria-label="Filter schedules by partner school"
                className="h-9 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070a10] px-3 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-[#e11d48]"
              >
                {schools.map((sch) => {
                  const count = rows.filter((r) => String(r.schoolId || '') === sch.id).length;
                  return (
                    <option key={sch.id} value={sch.id}>
                      {sch.name} ({count} sessions)
                    </option>
                  );
                })}
              </select>
            )}

            {selectedSchoolTab === 'PRIVATE' && privateStudents.length > 0 && (
              <select
                value={selectedPrivateStudentId}
                onChange={(e) => setSelectedPrivateStudentId(e.target.value)}
                aria-label="Filter schedules by private learner"
                className="h-9 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070a10] px-3 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-[#e11d48]"
              >
                <option value="ALL">All Assigned Private Learners ({privateStudents.length})</option>
                {privateStudents.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({st.className})
                  </option>
                ))}
              </select>
            )}

            {availableProgramFilterOptions.length > 1 && (
              <select
                value={selectedProgramFilter}
                onChange={(e) => setSelectedProgramFilter(e.target.value)}
                aria-label="Filter schedules by programme"
                className="h-9 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070a10] px-3 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-[#e11d48]"
              >
                <option value="ALL">All Programmes</option>
                {availableProgramFilterOptions.map((prog) => (
                  <option key={prog} value={prog}>
                    {prog}
                  </option>
                ))}
              </select>
            )}

            {/* Status Filter Dropdown on the Same Line as All Programmes & Create New */}
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Filter schedules by status"
              className="h-9 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070a10] px-3 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-[#e11d48] cursor-pointer"
            >
              <option value="UPCOMING_AND_ONGOING">
                Upcoming &amp; Ongoing ({counts.UPCOMING_AND_ONGOING || 0})
              </option>
              <option value="SCHEDULED">Upcoming ({counts.SCHEDULED || 0})</option>
              <option value="ONGOING">Live Now ({counts.ONGOING || 0})</option>
              <option value="COMPLETED">
                Completed / History ({counts.COMPLETED_TOTAL || 0})
              </option>
              <option value="NOT_COMPLETED">Not Completed ({counts.NOT_COMPLETED || 0})</option>
              <option value="ABSENT">Absent ({counts.ABSENT || 0})</option>
              <option value="CANCELLED">Cancelled ({counts.CANCELLED || 0})</option>
              <option value="RESCHEDULED">Rescheduled ({counts.RESCHEDULED || 0})</option>
              <option value="ALL">All Statuses ({audienceFilteredRows.length})</option>
            </select>
          </div>

          {/* Right: View Toggle (when in List mode), Refresh, Broadcast & Prominent + CREATE NEW Dropdown */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {viewMode === 'LIST' && (
              <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-[#070a10] p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('CALENDAR')}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-400 transition hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <CalendarIcon className="h-3.5 w-3.5" />
                  Calendar
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('LIST')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#e11d48] px-3 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer"
                >
                  <List className="h-3.5 w-3.5" />
                  List
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.09] cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>

            {onBroadcastLiveLink && (
              <button
                type="button"
                onClick={onBroadcastLiveLink}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.09] px-3.5 py-2 text-xs font-bold cursor-pointer transition-colors"
              >
                <Video size={14} />
                <span>Broadcast Live Link</span>
              </button>
            )}

            {/* Prominent + CREATE NEW Dropdown Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCreateMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white px-4 py-2 text-xs font-black shadow-xs cursor-pointer transition-colors"
              >
                <Plus size={15} />
                <span>+ CREATE NEW</span>
                <ChevronDown size={13} />
              </button>

              {createMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0b0f17] p-2 shadow-2xl z-40">
                  <button
                    type="button"
                    onClick={() => openCreateScheduleModal('private', { recurring: true })}
                    className="flex w-full items-start gap-2.5 rounded-xl p-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    <div className="mt-0.5 rounded-lg bg-sky-50 dark:bg-[#1e293b] p-1.5 text-sky-600 dark:text-sky-300">
                      <User size={14} />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        1. Private Student Schedule
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Recurring or custom schedule for an assigned private learner
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => openCreateScheduleModal('school', { recurring: true })}
                    className="flex w-full items-start gap-2.5 rounded-xl p-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    <div className="mt-0.5 rounded-lg bg-rose-50 dark:bg-[#e11d48]/20 p-1.5 text-[#e11d48] dark:text-rose-300">
                      <School size={14} />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        2. School Programme Schedule
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Synchronized schedule for a partner school programme cohort
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      openCreateScheduleModal(
                        selectedSchoolTab === 'PRIVATE' ? 'private' : 'school',
                        { recurring: false, prefillDate: selectedDateKey }
                      )
                    }
                    className="flex w-full items-start gap-2.5 rounded-xl p-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    <div className="mt-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/20 p-1.5 text-emerald-600 dark:text-emerald-300">
                      <CalendarPlus size={14} />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        3. Single Class Session
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        One-off class session on a specific date
                      </p>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="min-h-40 grid place-items-center text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="animate-spin mr-2 inline" size={18} /> Loading your class schedules…
        </div>
      ) : viewMode === 'CALENDAR' ? (
        <UnifiedMonthlyCalendar
          schedules={calendarRows}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          selectedDateKey={selectedDateKey}
          onSelectDateKey={setSelectedDateKey}
          onCreateOnDate={(dateKey) => {
            setSelectedDateKey(dateKey);
            openCreateScheduleModal(
              selectedSchoolTab === 'PRIVATE' ? 'private' : schools.length > 0 ? 'school' : 'private',
              { prefillDate: dateKey }
            );
          }}
          showAttendanceBadge={true}
          attendanceScheduleIds={attendanceScheduleIds}
          renderSessionActions={(session) => renderSessionManagementButtons(session as Schedule)}
          emptyDayMessage="No classes scheduled on this date."
        />
      ) : !weeks.length ? (
        <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/15 bg-white dark:bg-[#0d111a] p-8 text-center space-y-3">
          <CalendarClock className="mx-auto text-slate-400" size={32} />
          <div>
            <p className="text-sm font-black text-slate-900 dark:text-white">
              {filterStatus === 'UPCOMING_AND_ONGOING' && (counts.COMPLETED_TOTAL || 0) > 0
                ? 'No upcoming or live classes in your active list'
                : 'No scheduled classes match this view'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {filterStatus === 'UPCOMING_AND_ONGOING' && (counts.COMPLETED_TOTAL || 0) > 0
                ? `You have ${counts.COMPLETED_TOTAL} completed session${
                    counts.COMPLETED_TOTAL === 1 ? '' : 's'
                  } in your Completed / History view.`
                : 'Create a schedule for an assigned private student or school programme to synchronize their portal timetable.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {filterStatus === 'UPCOMING_AND_ONGOING' && (counts.COMPLETED_TOTAL || 0) > 0 && (
              <button
                type="button"
                onClick={() => setFilterStatus('COMPLETED')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-slate-800 dark:text-white px-4 py-2 text-xs font-bold cursor-pointer transition-colors"
              >
                View Completed / History ({counts.COMPLETED_TOTAL})
              </button>
            )}
            <button
              type="button"
              onClick={() => openCreateScheduleModal('private', { recurring: true })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white px-4 py-2 text-xs font-black cursor-pointer transition-colors"
            >
              <Plus size={14} /> Schedule Private Student
            </button>
            <button
              type="button"
              onClick={() => openCreateScheduleModal('school', { recurring: true })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white px-4 py-2 text-xs font-black cursor-pointer transition-colors"
            >
              <Plus size={14} /> Schedule School Programme
            </button>
          </div>
        </div>
      ) : (
        weeks.map(([week, weekRows]) => (
          <section
            key={week}
            className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d111a] overflow-hidden shadow-xs"
          >
            <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-[#e11d48]">
                  Teaching week
                </p>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Week of {label(week)}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {weekRows.length} session{weekRows.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHolidayWeek(week)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-[#e11d48]/40 text-[#e11d48] dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-[#e11d48]/10 px-3 py-2 text-[11px] font-black cursor-pointer"
              >
                <Umbrella size={13} /> Mark week as holiday
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-white/10">
              {weekRows.map((r) => {
                const statusInfo = getScheduleStatusPresentation(r);
                const resolvedLink = resolveOccurrenceMeetingLink(r);
                const linkCheck = validateMeetingLink(resolvedLink.effectiveLink);
                const isSchoolRow =
                  Boolean(r.schoolId) || String(r.targetType || '').toLowerCase() === 'school';
                const isPhysical = String(r.deliveryMode || 'online').toLowerCase() === 'physical';
                const durationMins =
                  r.durationMinutes ||
                  calculateDurationMinutes(r.startTime || '', r.endTime || '');
                const hasAttendance =
                  attendanceScheduleIds.has(r.id) || Boolean(r.attendanceRecorded);

                return (
                  <div
                    key={r.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/70 dark:hover:bg-white/[0.01]"
                  >
                    <div className="lg:w-48 shrink-0">
                      <p className="text-xs font-black text-slate-900 dark:text-white">
                        {label(r.date)}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                        <Clock size={12} /> {r.startTime || '—'} – {r.endTime || '—'}
                        {durationMins > 0 ? ` (${durationMins}m)` : ''}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${statusInfo.textClass}`}
                        >
                          <span className={`h-2 w-2 rounded-full ${statusInfo.dotClass}`} />
                          {statusInfo.label}
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        {isSchoolRow ? (
                          <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 uppercase tracking-wide">
                            <School size={11} className="text-indigo-500 dark:text-indigo-400" />{' '}
                            {r.schoolName || 'Partner School'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-200 uppercase tracking-wide">
                            <User size={11} className="text-sky-500 dark:text-sky-400" /> Private:{' '}
                            {r.studentName || 'Private Learner'}
                          </span>
                        )}

                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="uppercase tracking-wide text-[#e11d48]">
                          {r.programName || r.title || 'Academic Programme'}
                        </span>

                        {r.classLevel && (
                          <>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {r.classLevel}
                            </span>
                          </>
                        )}

                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            hasAttendance
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                              : 'bg-slate-100 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-white/10'
                          }`}
                        >
                          {hasAttendance ? 'Attendance recorded' : 'Attendance pending'}
                        </span>
                      </div>

                      <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                        {r.title || r.programName || 'Class session'}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {isPhysical ? (
                          <span className="text-sky-700 dark:text-sky-300 font-bold inline-flex items-center gap-1">
                            <MapPin size={12} /> Physical Class
                            {r.locationRoom ? ` • ${r.locationRoom}` : ''}
                          </span>
                        ) : linkCheck.valid ? (
                          <span className="text-slate-700 dark:text-slate-200 font-bold inline-flex items-center gap-1.5">
                            <Video size={12} className="text-indigo-500 dark:text-indigo-400" />{' '}
                            {linkCheck.platform} Link Active
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                resolvedLink.linkSource === 'CUSTOM' ||
                                resolvedLink.source === 'CUSTOM_OVERRIDE'
                                  ? 'border-sky-200 dark:border-sky-400/30 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-200'
                                  : 'border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {resolvedLink.linkSource === 'CUSTOM' ||
                              resolvedLink.source === 'CUSTOM_OVERRIDE'
                                ? 'Custom Date Link'
                                : 'Series Default'}
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400 font-semibold inline-flex items-center gap-1">
                            <Link2 size={12} /> Meeting link pending
                          </span>
                        )}
                        {(r.meetingLinkUpdatedByName || r.updatedByName) && (
                          <span>
                            Updated by{' '}
                            <strong className="text-slate-700 dark:text-slate-200">
                              {r.meetingLinkUpdatedByName || r.updatedByName}
                            </strong>
                          </span>
                        )}
                      </div>

                      {statusInfo.status === 'ABSENT' && r.absenceReason && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-300 mt-1">
                          Absence reason: {r.absenceReason}
                        </p>
                      )}
                      {statusInfo.status === 'NOT_COMPLETED' && r.notCompletedReason && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                          Not completed reason: {r.notCompletedReason}
                        </p>
                      )}
                      {statusInfo.status === 'RESCHEDULED' && (
                        <p className="text-[11px] text-indigo-600 dark:text-indigo-300 font-semibold mt-1">
                          {r.rescheduleReason || 'Rescheduled'}
                          {r.rescheduledToDate
                            ? ` · New session: ${label(r.rescheduledToDate)} ${
                                r.rescheduledToStartTime || ''
                              }–${r.rescheduledToEndTime || ''}`
                            : ''}
                        </p>
                      )}
                      {statusInfo.status === 'CANCELLED' && r.cancellationReason && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-300 mt-1">
                          Cancellation reason: {r.cancellationReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!isPhysical && linkCheck.valid && statusInfo.status !== 'CANCELLED' && (
                        <a
                          href={linkCheck.normalizedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white px-3 py-1.5 text-[11px] font-black shadow-2xs transition-colors"
                        >
                          <Video size={12} /> Join Class <ExternalLink size={11} />
                        </a>
                      )}
                      {renderSessionManagementButtons(r)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}

      {/* TUTOR CREATE SCHEDULE MODAL (School-Program Level OR Individual Private-Student Level OR Single Session) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateScheduleSubmit}
            className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
          >
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-brand-red">
                  Tutor Class Scheduling
                </p>
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  Create Synchronized Class Schedule
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Schedules automatically synchronize to the relevant student, parent, and school portals.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* 1. Schedule Level Toggle */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                  1. Select Scheduling Level
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const priv = privateStudents[0];
                      setCreateForm((prev) => ({
                        ...prev,
                        scheduleLevel: 'private',
                        studentId: prev.studentId || priv?.id || '',
                        programName: priv?.primaryProgram || prev.programName || 'Coding for Kids',
                        title: priv
                          ? `${priv.primaryProgram} – ${priv.name}`
                          : prev.title,
                      }));
                    }}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${
                      createForm.scheduleLevel === 'private'
                        ? 'border-[#1E293B] bg-slate-50 dark:bg-slate-800/60 ring-2 ring-[#1E293B]/20'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="p-2 rounded-xl bg-[#1E293B] text-white shrink-0">
                      <User size={16} />
                    </div>
                    <div>
                      <p className="text-xs font-black text-slate-900 dark:text-white">
                        Assigned Private Student
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Appears strictly in the selected private student&apos;s and parent&apos;s portal.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const sch = schools[0];
                      const prog = sch?.programs?.[0];
                      setCreateForm((prev) => ({
                        ...prev,
                        scheduleLevel: 'school',
                        schoolId: prev.schoolId || sch?.id || '',
                        programId: prog?.id || '',
                        programName: prog?.name || prev.programName || 'Coding for Kids',
                        title: prog?.name || prev.title || 'Coding for Kids',
                      }));
                    }}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${
                      createForm.scheduleLevel === 'school'
                        ? 'border-[#B91C1C] bg-red-50/60 dark:bg-red-950/30 ring-2 ring-[#B91C1C]/20'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="p-2 rounded-xl bg-[#B91C1C] text-white shrink-0">
                      <School size={16} />
                    </div>
                    <div>
                      <p className="text-xs font-black text-slate-900 dark:text-white">
                        School &amp; Programme Cohort
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Shared automatically with all students in that school, programme &amp; class level.
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {/* 2. Target Selection: Private Student vs School + Program */}
              {createForm.scheduleLevel === 'private' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Select Assigned Private Student
                    </label>
                    <select
                      required
                      value={createForm.studentId}
                      onChange={(e) => {
                        const st = privateStudents.find((s) => s.id === e.target.value);
                        setCreateForm((prev) => ({
                          ...prev,
                          studentId: e.target.value,
                          programName: st?.primaryProgram || prev.programName,
                          title: st
                            ? `${st.primaryProgram} – ${st.name}`
                            : prev.title,
                        }));
                      }}
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                    >
                      <option value="">Select private student…</option>
                      {privateStudents.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} ({st.className} •{' '}
                          {st.studentType === 'parent_enrolled'
                            ? `Parent: ${st.parentName || 'Family'}`
                            : 'Independent'}
                          )
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Student&apos;s Enrolled Programme
                    </label>
                    {(() => {
                      const selectedSt = privateStudents.find(
                        (s) => s.id === createForm.studentId
                      );
                      const programChoices = Array.from(
                        new Set([
                          ...(selectedSt?.enrolledPrograms || []),
                          ...studioPrograms,
                        ])
                      );
                      return (
                        <select
                          required
                          value={createForm.programName}
                          onChange={(e) =>
                            setCreateForm((prev) => ({
                              ...prev,
                              programName: e.target.value,
                              title: selectedSt
                                ? `${e.target.value} – ${selectedSt.name}`
                                : e.target.value,
                            }))
                          }
                          className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                        >
                          {programChoices.map((prog) => (
                            <option key={prog} value={prog}>
                              {prog}
                              {selectedSt?.enrolledPrograms.includes(prog)
                                ? ' (Enrolled)'
                                : ''}
                            </option>
                          ))}
                        </select>
                      );
                    })()}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Session / Lesson Title
                    </label>
                    <input
                      type="text"
                      value={createForm.title}
                      onChange={(e) => setCreateForm((prev) => ({ ...prev, title: e.target.value }))}
                      placeholder="e.g. Python & Robotics – Zoe Aniebiet"
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                        Select Assigned Partner School
                      </label>
                      <select
                        required
                        value={createForm.schoolId}
                        onChange={(e) => {
                          const sch = schools.find((s) => s.id === e.target.value);
                          const firstProg = sch?.programs?.[0];
                          setCreateForm((prev) => ({
                            ...prev,
                            schoolId: e.target.value,
                            programId: firstProg?.id || '',
                            programName: firstProg?.name || prev.programName,
                            title: firstProg?.name || prev.title,
                          }));
                        }}
                        className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                      >
                        <option value="">Select partner school…</option>
                        {schools.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                        School Programme
                      </label>
                      {(() => {
                        const sch = schools.find((s) => s.id === createForm.schoolId);
                        const schoolProgs = sch?.programs || [];
                        return (
                          <select
                            required
                            value={createForm.programName}
                            onChange={(e) => {
                              const found = schoolProgs.find((p) => p.name === e.target.value);
                              setCreateForm((prev) => ({
                                ...prev,
                                programId: found?.id || '',
                                programName: e.target.value,
                                title: e.target.value,
                              }));
                            }}
                            className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                          >
                            {schoolProgs.map((p) => (
                              <option key={p.id} value={p.name}>
                                {p.name}
                              </option>
                            ))}
                            {studioPrograms
                              .filter((sp) => !schoolProgs.some((p) => p.name === sp))
                              .map((sp) => (
                                <option key={sp} value={sp}>
                                  {sp}
                                </option>
                              ))}
                          </select>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Class Level Scope for School */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                        Class Level Scope
                      </label>
                      <select
                        value={createForm.classScope}
                        onChange={(e) =>
                          setCreateForm((prev) => ({
                            ...prev,
                            classScope: e.target.value as any,
                          }))
                        }
                        className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                      >
                        <option value="all">All Classes Enrolled in Programme</option>
                        <option value="range">Class Range (e.g. Grade 1 – Grade 6)</option>
                        <option value="specific">Specific Classes</option>
                      </select>
                    </div>

                    {createForm.classScope === 'range' && (
                      <>
                        <div>
                          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                            From Class
                          </label>
                          <select
                            value={createForm.rangeStart}
                            onChange={(e) =>
                              setCreateForm((prev) => ({ ...prev, rangeStart: e.target.value }))
                            }
                            className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                          >
                            {CANONICAL_CLASSES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                            To Class
                          </label>
                          <select
                            value={createForm.rangeEnd}
                            onChange={(e) =>
                              setCreateForm((prev) => ({ ...prev, rangeEnd: e.target.value }))
                            }
                            className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                          >
                            {CANONICAL_CLASSES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    )}
                  </div>

                  {createForm.classScope === 'specific' && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {CANONICAL_CLASSES.map((c) => {
                        const active = createForm.classLevels.includes(c);
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() =>
                              setCreateForm((prev) => ({
                                ...prev,
                                classLevels: active
                                  ? prev.classLevels.filter((x) => x !== c)
                                  : [...prev.classLevels, c],
                              }))
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                              active
                                ? 'bg-brand-red text-white border-brand-red'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {c}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 3. Date, Time, Duration & Recurrence */}
              <div className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Repeat size={14} className="text-brand-red" />
                    <span>2. Class Date, Time, Duration &amp; Recurrence</span>
                  </label>
                  <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    <button
                      type="button"
                      onClick={() => setCreateForm((prev) => ({ ...prev, recurring: true }))}
                      className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                        createForm.recurring
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Recurring Weekly
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreateForm((prev) => ({ ...prev, recurring: false }))}
                      className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                        !createForm.recurring
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Single Session
                    </button>
                  </div>
                </div>

                {createForm.recurring && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1.5">
                      Recurring Class Days
                    </label>
                    <div className="grid grid-cols-7 gap-1.5">
                      {SCHEDULE_DAYS_OF_WEEK.map((d) => {
                        const active = createForm.selectedDays.includes(d.full);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => toggleCreateDay(d.full)}
                            className={`py-2 rounded-xl text-xs font-black border cursor-pointer transition-all ${
                              active
                                ? 'bg-brand-red text-white border-brand-red shadow-2xs'
                                : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            {d.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      {createForm.recurring ? 'Start Date' : 'Class Date'}
                    </label>
                    <input
                      type="date"
                      required
                      value={createForm.startDate}
                      onChange={(e) =>
                        setCreateForm((prev) => ({ ...prev, startDate: e.target.value }))
                      }
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      Start Time
                    </label>
                    <input
                      type="time"
                      required
                      value={createForm.startTime}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        const nextEnd = addMinutesToTime(nextStart, createForm.durationMinutes);
                        setCreateForm((prev) => ({
                          ...prev,
                          startTime: nextStart,
                          endTime: nextEnd,
                        }));
                      }}
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      Duration
                    </label>
                    <select
                      value={createForm.durationMinutes}
                      onChange={(e) => {
                        const mins = Number(e.target.value) || 60;
                        const nextEnd = addMinutesToTime(createForm.startTime, mins);
                        setCreateForm((prev) => ({
                          ...prev,
                          durationMinutes: mins,
                          endTime: nextEnd,
                        }));
                      }}
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                    >
                      <option value={30}>30 Minutes</option>
                      <option value={45}>45 Minutes</option>
                      <option value={60}>1 Hour (60m)</option>
                      <option value={90}>1.5 Hours (90m)</option>
                      <option value={120}>2 Hours (120m)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      End Time
                    </label>
                    <input
                      type="time"
                      required
                      value={createForm.endTime}
                      onChange={(e) =>
                        setCreateForm((prev) => ({
                          ...prev,
                          endTime: e.target.value,
                          durationMinutes: calculateDurationMinutes(
                            prev.startTime,
                            e.target.value
                          ),
                        }))
                      }
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                    />
                  </div>
                </div>

                {createForm.recurring && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">
                      Number of Recurring Weeks:
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={52}
                      value={createForm.weeks}
                      onChange={(e) =>
                        setCreateForm((prev) => ({
                          ...prev,
                          weeks: Math.max(1, Math.min(52, Number(e.target.value) || 8)),
                        }))
                      }
                      className="w-28 min-h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold text-center tabular-nums"
                    />
                  </div>
                )}

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1 mb-1">
                        <Globe size={12} className="text-brand-red" />
                        <span>Scheduling Time Zone</span>
                      </label>
                      <select
                        value={createForm.scheduleTimeZone}
                        onChange={(e) =>
                          setCreateForm((prev) => ({
                            ...prev,
                            scheduleTimeZone: e.target.value,
                          }))
                        }
                        className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                      >
                        {tzOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1 mb-1">
                        <Clock3 size={12} className="text-brand-red" />
                        <span>Recurring Clock Anchor</span>
                      </label>
                      {createForm.scheduleLevel === 'school' ? (
                        <div className="min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center">
                          Locked to Tutor / Cohort Clock ({createForm.scheduleTimeZone})
                        </div>
                      ) : (
                        <select
                          value={createForm.recurrenceAnchorMode}
                          onChange={(e) =>
                            setCreateForm((prev) => ({
                              ...prev,
                              recurrenceAnchorMode: e.target.value as RecurrenceAnchorMode,
                            }))
                          }
                          className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold"
                        >
                          <option value="TUTOR_LOCAL_TIME">Tutor Local Time across DST</option>
                          <option value="STUDENT_LOCAL_TIME">Student / Parent Local Time across DST</option>
                        </select>
                      )}
                    </div>
                  </div>

                  {createForm.recurring && createForm.startDate && createForm.startTime && (() => {
                    const watchTz =
                      createForm.scheduleTimeZone === 'Africa/Lagos' ? 'Europe/London' : 'Africa/Lagos';
                    const dstPreview = previewAnchorDstTransitions({
                      startDate: createForm.startDate,
                      startTime: createForm.startTime,
                      endTime: createForm.endTime,
                      anchorTimeZone: createForm.scheduleTimeZone || ORG_DEFAULT_TIME_ZONE,
                      otherTimeZone: watchTz,
                      weeks: createForm.weeks || 8,
                    });
                    return dstPreview.hasDstShift ? (
                      <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                        <span className="font-bold">DST Shift Preview:</span> {dstPreview.summary}
                      </div>
                    ) : null;
                  })()}
                </div>
              </div>

              {/* 4. Delivery Mode (Online vs Physical) & Meeting Link / Venue */}
              <div className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Video size={14} className="text-brand-red" />
                    <span>3. Class Delivery Mode &amp; Joining Details</span>
                  </label>
                  <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    <button
                      type="button"
                      onClick={() => setCreateForm((prev) => ({ ...prev, deliveryMode: 'online' }))}
                      className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                        createForm.deliveryMode === 'online'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Online Live Class
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreateForm((prev) => ({ ...prev, deliveryMode: 'physical' }))}
                      className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                        createForm.deliveryMode === 'physical'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Physical / In-Person
                    </button>
                  </div>
                </div>

                {createForm.deliveryMode === 'physical' ? (
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      Physical Venue / Classroom / ICT Lab
                    </label>
                    <input
                      type="text"
                      value={createForm.locationRoom}
                      onChange={(e) =>
                        setCreateForm((prev) => ({ ...prev, locationRoom: e.target.value }))
                      }
                      placeholder="e.g. School ICT Lab 2 / Robotics Innovation Room"
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium"
                    />
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={createForm.meetingLink}
                      onChange={(e) =>
                        setCreateForm((prev) => ({ ...prev, meetingLink: e.target.value }))
                      }
                      placeholder="https://meet.google.com/... or https://zoom.us/j/... or https://teams.microsoft.com/..."
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium"
                    />
                    {createForm.meetingLink.trim() ? (
                      createLinkValidation.valid ? (
                        <p className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200 flex items-center gap-1">
                          <CheckCircle2 size={12} /> Valid {createLinkValidation.platform} HTTPS link — Join Class button will be active for students.
                        </p>
                      ) : (
                        <p className="text-[11px] font-bold text-[#B91C1C] flex items-center gap-1">
                          <AlertCircle size={12} /> {createLinkValidation.error}
                        </p>
                      )
                    ) : (
                      <p className="text-[11px] text-slate-500">
                        Optional now — you can configure individual, weekly, or monthly links later at any time.
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingSchedule}
                className="px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-black inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {creatingSchedule ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                <span>Save &amp; Sync Schedule</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* QUICK MEETING LINK CONFIGURATION MODAL (Individual / Selected Future / Date Range / Series Default) */}
      {linkModalSchedule && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveMeetingLink}
            className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-[#1E293B] dark:text-slate-300">
                  Classroom Link Manager
                </p>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Configure Joining Link (Single, Weekly, Monthly or Series)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {linkModalSchedule.programName || linkModalSchedule.title} ·{' '}
                  {linkModalSchedule.schoolName || linkModalSchedule.studentName} ·{' '}
                  {label(linkModalSchedule.date)}
                </p>
              </div>
              <button type="button" onClick={() => setLinkModalSchedule(null)}>
                <X size={18} />
              </button>
            </div>

            {linkModalSchedule.defaultMeetingLink && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="font-bold text-slate-800 dark:text-slate-200">Series default link:</span>{' '}
                <span className="break-all font-mono">{linkModalSchedule.defaultMeetingLink}</span>
              </div>
            )}

            {linkModalScope !== 'RESET_TO_DEFAULT' && (
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  Meeting URL (Microsoft Teams, Google Meet, Zoom, etc.)
                </label>
                <input
                  type="text"
                  value={linkModalUrl}
                  onChange={(e) => setLinkModalUrl(e.target.value)}
                  placeholder="https://teams.microsoft.com/l/meetup-join/... or https://meet.google.com/..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm"
                />
                {linkModalUrl.trim() && (
                  quickLinkValidation.valid ? (
                    <p className="text-[11px] font-bold text-[#1E293B] dark:text-slate-200 flex items-center gap-1">
                      <CheckCircle2 size={12} /> Valid {quickLinkValidation.platform} HTTPS link
                    </p>
                  ) : (
                    <p className="text-[11px] font-bold text-[#B91C1C] flex items-center gap-1">
                      <AlertCircle size={12} /> {quickLinkValidation.error}
                    </p>
                  )
                )}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Which session(s) should use this link?
              </p>
              <div className="space-y-1.5">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <input
                    type="radio"
                    name="linkScope"
                    checked={linkModalScope === 'SINGLE'}
                    onChange={() => setLinkModalScope('SINGLE')}
                    className="mt-0.5 text-[#B91C1C]"
                  />
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      1. This session only ({label(linkModalSchedule.date)})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Sets a custom link for this specific date without changing any other session.
                    </p>
                  </div>
                </label>

                {linkModalSchedule.scheduleGroupId && (
                  <>
                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <input
                        type="radio"
                        name="linkScope"
                        checked={linkModalScope === 'DATE_RANGE'}
                        onChange={() => setLinkModalScope('DATE_RANGE')}
                        className="mt-0.5 text-[#B91C1C]"
                      />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          2. Sessions within a date range (Weekly or Monthly link)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Apply a weekly or monthly link to all sessions between Start Date and End Date.
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <input
                        type="radio"
                        name="linkScope"
                        checked={linkModalScope === 'SELECTED_FUTURE'}
                        onChange={() => setLinkModalScope('SELECTED_FUTURE')}
                        className="mt-0.5 text-[#B91C1C]"
                      />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          3. Selected upcoming dates in this series
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Pick specific upcoming class dates to assign this link to.
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <input
                        type="radio"
                        name="linkScope"
                        checked={linkModalScope === 'ALL_FUTURE_INHERITED'}
                        onChange={() => setLinkModalScope('ALL_FUTURE_INHERITED')}
                        className="mt-0.5 text-[#B91C1C]"
                      />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          4. Update default link for all future sessions (preserve custom overrides)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Updates future inherited sessions while preserving custom date links and past classes.
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <input
                        type="radio"
                        name="linkScope"
                        checked={linkModalScope === 'ALL_FUTURE'}
                        onChange={() => setLinkModalScope('ALL_FUTURE')}
                        className="mt-0.5 text-[#B91C1C]"
                      />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          5. Replace link for all future sessions (including custom overrides)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Resets all upcoming sessions in this series to use this new default link.
                        </p>
                      </div>
                    </label>

                    {linkModalSchedule.defaultMeetingLink &&
                      (resolveOccurrenceMeetingLink(linkModalSchedule).linkSource === 'CUSTOM' ||
                        resolveOccurrenceMeetingLink(linkModalSchedule).source === 'CUSTOM_OVERRIDE') && (
                        <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-2.5 text-xs cursor-pointer">
                          <input
                            type="radio"
                            name="linkScope"
                            checked={linkModalScope === 'RESET_TO_DEFAULT'}
                            onChange={() => setLinkModalScope('RESET_TO_DEFAULT')}
                            className="mt-0.5 text-[#B91C1C]"
                          />
                          <div>
                            <p className="font-bold text-slate-900 dark:text-white">
                              Reset this session to the series default link
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Removes this date&apos;s custom override and inherits the series default.
                            </p>
                          </div>
                        </label>
                      )}
                  </>
                )}
              </div>
            </div>

            {linkModalScope === 'DATE_RANGE' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50/50 dark:bg-slate-950/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    Quick Range Presets:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyLinkDateRangePreset('THIS_WEEK')}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-bold hover:border-[#B91C1C]"
                    >
                      This Week
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLinkDateRangePreset('THIS_MONTH')}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-bold hover:border-[#B91C1C]"
                    >
                      This Month
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLinkDateRangePreset('NEXT_MONTH')}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-bold hover:border-[#B91C1C]"
                    >
                      Next Month
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      From Date
                    </label>
                    <input
                      type="date"
                      value={linkModalStartDate}
                      onChange={(e) => setLinkModalStartDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                      To Date
                    </label>
                    <input
                      type="date"
                      value={linkModalEndDate}
                      onChange={(e) => setLinkModalEndDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-bold"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={linkModalPreserveCustom}
                    onChange={(e) => setLinkModalPreserveCustom(e.target.checked)}
                    className="rounded border-slate-300 text-[#B91C1C]"
                  />
                  <span>Preserve any existing custom single-session overrides inside this date range</span>
                </label>
              </div>
            )}

            {linkModalScope === 'SELECTED_FUTURE' && upcomingSeriesSiblings.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 max-h-44 overflow-y-auto bg-slate-50/50 dark:bg-slate-950/30">
                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Select upcoming dates ({linkModalSelectedIds.length} selected):
                </p>
                <div className="space-y-1">
                  {upcomingSeriesSiblings.map((sib) => {
                    const checked = linkModalSelectedIds.includes(sib.id);
                    const sibResolved = resolveOccurrenceMeetingLink(sib);
                    return (
                      <label
                        key={sib.id}
                        className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setLinkModalSelectedIds((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, sib.id]))
                                  : prev.filter((id) => id !== sib.id)
                              );
                            }}
                            className="rounded border-slate-300 text-[#B91C1C]"
                          />
                          <span>
                            {label(sib.date)} · {sib.startTime || '—'}–{sib.endTime || '—'}
                          </span>
                        </span>
                        <span className="text-[10px] font-semibold text-slate-500">
                          {sibResolved.linkSource === 'CUSTOM' ? 'Custom' : 'Default'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLinkModalSchedule(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={linkSaving || (linkModalScope !== 'RESET_TO_DEFAULT' && Boolean(linkModalUrl.trim()) && !quickLinkValidation.valid)}
                className="px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                {linkSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>
                  {linkModalScope === 'RESET_TO_DEFAULT' ? 'Reset to Default' : 'Save Meeting Link'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Take Session Attendance Modal */}
      {attendanceSession && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-3 sm:p-4">
          <form
            onSubmit={handleSaveAttendance}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
          >
            <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-[#1E293B] dark:text-slate-300">
                  Scheduled Class Attendance
                </p>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  {attendanceSession.title || attendanceSession.programName || 'Class Session'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {attendanceSession.schoolName || 'Private Lesson'} ·{' '}
                  {attendanceSession.classLevel ||
                    attendanceSession.studentName ||
                    'Assigned Roster'}{' '}
                  · {label(attendanceSession.date)} ({attendanceSession.startTime || '—'} –{' '}
                  {attendanceSession.endTime || '—'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttendanceSession(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                  {attendanceRoster.length} learner(s) in session roster
                </span>
                <button
                  type="button"
                  onClick={handleMarkAllPresent}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors"
                >
                  <CheckCircle2 size={14} /> Mark All Present
                </button>
              </div>

              {attendanceLoading ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  <Loader2 size={18} className="animate-spin inline mr-2" />
                  Loading class roster…
                </div>
              ) : attendanceRoster.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed rounded-xl">
                  No students found in this class roster yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {attendanceRoster.map((row, idx) => (
                    <div
                      key={row.studentId}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                          {row.studentName}
                        </p>
                        <p className="text-[11px] text-slate-500">{row.className}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'] as const).map((st) => {
                          const active = row.status === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={() =>
                                setAttendanceRoster((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, status: st } : item
                                  )
                                )
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                                active
                                  ? st === 'ABSENT'
                                    ? 'bg-[#B91C1C] text-white'
                                    : st === 'LATE'
                                    ? 'bg-slate-600 text-white'
                                    : 'bg-[#1E293B] text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {st}
                            </button>
                          );
                        })}
                        {(row.status === 'ABSENT' || row.status === 'EXCUSED') && (
                          <>
                            <select
                              value={
                                row.absenceReasonCode ||
                                (row.status === 'EXCUSED' ? 'STUDENT_EXCUSED' : 'STUDENT_NO_SHOW')
                              }
                              onChange={(e) =>
                                setAttendanceRoster((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? {
                                          ...item,
                                          absenceReasonCode: e.target.value as AbsenceReasonCode,
                                        }
                                      : item
                                  )
                                )
                              }
                              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-[11px] font-semibold"
                            >
                              {Object.entries(ABSENCE_REASON_LABELS).map(([k, lbl]) => (
                                <option key={k} value={k}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(row.sameWeekReplacementRequested)}
                                onChange={(e) =>
                                  setAttendanceRoster((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            sameWeekReplacementRequested: e.target.checked,
                                          }
                                        : item
                                    )
                                  )
                                }
                                className="rounded border-slate-300 text-[#B91C1C]"
                              />
                              <span>Same-week recovery</span>
                            </label>
                          </>
                        )}
                        <input
                          type="text"
                          value={row.notes}
                          onChange={(e) =>
                            setAttendanceRoster((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, notes: e.target.value } : item
                              )
                            )
                          }
                          placeholder="Optional note / reason"
                          className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs w-full sm:w-44"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-900/40">
              <button
                type="button"
                onClick={() => setAttendanceSession(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={attendanceSaving || !attendanceRoster.length}
                className="px-5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {attendanceSaving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                Save Attendance Roster
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SCOPED EDIT SCHEDULE MODAL (Single Session / Selected Future / Future From Date / Series) */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <form
            onSubmit={saveEdit}
            className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-brand-red">
                  Edit Class Schedule
                </p>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Update Session or Recurring Series
                </h3>
                <p className="text-xs text-slate-500">
                  {editing.schoolName || editing.studentName} · {label(editing.date)}
                </p>
              </div>
              <button type="button" onClick={() => setEditing(null)}>
                <X size={18} />
              </button>
            </div>

            {editing.scheduleGroupId && (
              <div className="space-y-1.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3">
                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                  Edit Scope
                </label>
                <select
                  value={editScope}
                  onChange={(e) => setEditScope(e.target.value as EditScopeType)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold"
                >
                  <option value="SINGLE">This session only ({label(editing.date)})</option>
                  <option value="FUTURE_FROM_DATE">
                    This and all future sessions from {label(editing.date)}
                  </option>
                  <option value="SELECTED_FUTURE">Selected upcoming sessions in this series</option>
                  <option value="SERIES">Entire upcoming schedule series</option>
                </select>
                <p className="text-[10px] text-slate-500">
                  Past completed sessions are automatically protected from series edits.
                </p>
              </div>
            )}

            {editScope === 'SELECTED_FUTURE' && upcomingSeriesSiblings.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 max-h-36 overflow-y-auto">
                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Select sessions to update ({editSelectedIds.length} selected):
                </p>
                {upcomingSeriesSiblings.map((sib) => (
                  <label key={sib.id} className="flex items-center gap-2 text-xs py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editSelectedIds.includes(sib.id)}
                      onChange={(e) =>
                        setEditSelectedIds((prev) =>
                          e.target.checked
                            ? Array.from(new Set([...prev, sib.id]))
                            : prev.filter((id) => id !== sib.id)
                        )
                      }
                      className="rounded border-slate-300 text-brand-red"
                    />
                    <span>
                      {label(sib.date)} ({sib.startTime}–{sib.endTime})
                    </span>
                  </label>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  Lesson / Session Title
                </label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Session title"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  Programme Name
                </label>
                <input
                  type="text"
                  value={form.programName}
                  onChange={(e) => setForm({ ...form, programName: e.target.value })}
                  placeholder="Programme name"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {editScope === 'SINGLE' && (
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold"
                  />
                </div>
              )}
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  Start Time
                </label>
                <input
                  type="time"
                  value={form.startTime}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setForm({
                      ...form,
                      startTime: nextStart,
                      endTime: addMinutesToTime(nextStart, form.durationMinutes),
                    });
                  }}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  End Time
                </label>
                <input
                  type="time"
                  value={form.endTime}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      endTime: e.target.value,
                      durationMinutes: calculateDurationMinutes(form.startTime, e.target.value),
                    })
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  Scheduling Time Zone
                </label>
                <select
                  value={form.scheduleTimeZone}
                  onChange={(e) => setForm({ ...form, scheduleTimeZone: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold"
                >
                  {tzOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              {editScope !== 'SINGLE' && editing.scheduleGroupId && (
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Recurring Clock Anchor
                  </label>
                  {editing.schoolId || String(editing.targetType || '').toUpperCase() === 'SCHOOL' ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-2.5 py-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Locked to Tutor / Cohort Clock
                    </div>
                  ) : (
                    <select
                      value={form.recurrenceAnchorMode}
                      onChange={(e) =>
                        setForm({ ...form, recurrenceAnchorMode: e.target.value as RecurrenceAnchorMode })
                      }
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold"
                    >
                      <option value="TUTOR_LOCAL_TIME">Tutor Local Time</option>
                      <option value="STUDENT_LOCAL_TIME">Student / Parent Local Time</option>
                    </select>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                  Delivery Mode
                </label>
                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, deliveryMode: 'online' })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                      form.deliveryMode === 'online'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Online
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, deliveryMode: 'physical' })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                      form.deliveryMode === 'physical'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Physical
                  </button>
                </div>
              </div>

              {form.deliveryMode === 'physical' ? (
                <input
                  type="text"
                  value={form.locationRoom}
                  onChange={(e) => setForm({ ...form, locationRoom: e.target.value })}
                  placeholder="Physical venue / classroom (e.g. ICT Lab 1)"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                />
              ) : (
                <input
                  type="text"
                  value={form.meetingLink}
                  onChange={(e) => setForm({ ...form, meetingLink: e.target.value })}
                  placeholder="Meeting link (https://meet.google.com/...)"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                />
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-brand-red hover:bg-red-800 text-white px-5 py-2 text-xs font-black inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>Save Changes</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SAFE DELETE SCHEDULE MODAL (Single Session / Selected Future / Future From Date / Series) */}
      {deletingSchedule && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmDelete}
            className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-rose-600">
                  Delete Class Schedule
                </p>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Remove Session or Recurring Schedule
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {deletingSchedule.title || deletingSchedule.programName} ·{' '}
                  {deletingSchedule.schoolName || deletingSchedule.studentName} ·{' '}
                  {label(deletingSchedule.date)}
                </p>
              </div>
              <button type="button" onClick={() => setDeletingSchedule(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                Which session(s) would you like to delete?
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <input
                  type="radio"
                  name="deleteScope"
                  checked={deleteScope === 'SINGLE'}
                  onChange={() => setDeleteScope('SINGLE')}
                  className="mt-0.5 text-rose-600"
                />
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">
                    Delete this session only ({label(deletingSchedule.date)})
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Removes only this date from the timetable; all other recurring sessions remain active.
                  </p>
                </div>
              </label>

              {deletingSchedule.scheduleGroupId && (
                <>
                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <input
                      type="radio"
                      name="deleteScope"
                      checked={deleteScope === 'FUTURE_FROM_DATE'}
                      onChange={() => setDeleteScope('FUTURE_FROM_DATE')}
                      className="mt-0.5 text-rose-600"
                    />
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        Delete this and all future sessions from {label(deletingSchedule.date)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Ends this recurring schedule from this date onward while keeping earlier history intact.
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <input
                      type="radio"
                      name="deleteScope"
                      checked={deleteScope === 'SELECTED_FUTURE'}
                      onChange={() => setDeleteScope('SELECTED_FUTURE')}
                      className="mt-0.5 text-rose-600"
                    />
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        Delete selected future sessions
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Choose specific upcoming dates to remove from this recurring schedule.
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <input
                      type="radio"
                      name="deleteScope"
                      checked={deleteScope === 'SERIES'}
                      onChange={() => setDeleteScope('SERIES')}
                      className="mt-0.5 text-rose-600"
                    />
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        Delete entire upcoming recurring schedule series
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Removes all upcoming sessions in this series while preserving past completed/attended records.
                      </p>
                    </div>
                  </label>
                </>
              )}
            </div>

            {deleteScope === 'SELECTED_FUTURE' && upcomingSeriesSiblings.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 max-h-36 overflow-y-auto">
                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Select upcoming dates to delete ({deleteSelectedIds.length} selected):
                </p>
                {upcomingSeriesSiblings.map((sib) => (
                  <label key={sib.id} className="flex items-center gap-2 text-xs py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deleteSelectedIds.includes(sib.id)}
                      onChange={(e) =>
                        setDeleteSelectedIds((prev) =>
                          e.target.checked
                            ? Array.from(new Set([...prev, sib.id]))
                            : prev.filter((id) => id !== sib.id)
                        )
                      }
                      className="rounded border-slate-300 text-rose-600"
                    />
                    <span>
                      {label(sib.date)} ({sib.startTime}–{sib.endTime})
                    </span>
                  </label>
                ))}
              </div>
            )}

            {deletePreviewPlan && (
              <div className="rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/20 p-3.5 text-xs space-y-1">
                <p className="font-bold text-rose-900 dark:text-rose-200">
                  Confirmation Summary: {deletePreviewPlan.deletedCount} upcoming session
                  {deletePreviewPlan.deletedCount === 1 ? '' : 's'} will be permanently removed.
                </p>
                {deletePreviewPlan.protectedHistoricalCount > 0 && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    {deletePreviewPlan.protectedHistoricalCount} past, completed, or attendance-recorded session
                    {deletePreviewPlan.protectedHistoricalCount === 1 ? ' is' : 's are'} protected and will be preserved in academic history.
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingSchedule(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deleteSaving || (deletePreviewPlan ? deletePreviewPlan.deletedCount === 0 : false)}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                {deleteSaving ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                <span>
                  Confirm Delete ({deletePreviewPlan?.deletedCount || 0})
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STATUS & TUTOR OVERRIDE MODAL (Includes NOT_COMPLETED override for auto-completed classes) */}
      {statusEditing && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <form
            onSubmit={saveStatus}
            className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-black text-brand-red">
                  Class Status &amp; Override
                </p>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Update {statusEditing.title || statusEditing.programName || 'class session'}
                </h3>
                <p className="text-xs text-slate-500">
                  Classes automatically mark Completed after their end time in Africa/Lagos time. If a past class did not hold, select Not Completed, Cancelled, or Rescheduled.
                </p>
              </div>
              <button type="button" onClick={() => setStatusEditing(null)}>
                <X size={18} />
              </button>
            </div>
            <select
              value={statusForm.status}
              onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-bold"
            >
              {[
                { value: 'SCHEDULED', label: 'Scheduled (Upcoming)' },
                { value: 'ONGOING', label: 'Ongoing / Live Now' },
                { value: 'COMPLETED', label: 'Completed (Class Held)' },
                { value: 'NOT_COMPLETED', label: 'Not Completed (Override — Class Did Not Hold)' },
                { value: 'ABSENT', label: 'Absent' },
                { value: 'CANCELLED', label: 'Cancelled' },
                { value: 'RESCHEDULED', label: 'Rescheduled' },
              ].map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            {needsReason(statusForm.status) && (
              <textarea
                required
                value={statusForm.reason}
                onChange={(e) => setStatusForm({ ...statusForm, reason: e.target.value })}
                rows={4}
                placeholder={
                  statusForm.status === 'NOT_COMPLETED'
                    ? 'Explain why this scheduled class did not hold...'
                    : 'Explain why this class was absent, cancelled or rescheduled...'
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-sm"
              />
            )}
            {statusForm.status === 'RESCHEDULED' && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3">
                <p className="text-xs font-black text-slate-900 dark:text-white">New class date &amp; time</p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="date"
                    required
                    value={statusForm.newDate}
                    onChange={(e) => setStatusForm({ ...statusForm, newDate: e.target.value })}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm"
                  />
                  <input
                    type="time"
                    required
                    value={statusForm.newStartTime}
                    onChange={(e) =>
                      setStatusForm({ ...statusForm, newStartTime: e.target.value })
                    }
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm"
                  />
                  <input
                    type="time"
                    required
                    value={statusForm.newEndTime}
                    onChange={(e) => setStatusForm({ ...statusForm, newEndTime: e.target.value })}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>
            )}
            <button
              disabled={statusSaving}
              className="w-full rounded-xl bg-brand-red text-white py-2.5 text-xs font-black inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {statusSaving ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <CalendarClock size={14} />
              )}{' '}
              Save Status
            </button>
          </form>
        </div>
      )}

      {holidayWeek && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black">Mark week as holiday</h3>
              <button onClick={() => setHolidayWeek(null)}>
                <XCircle size={18} />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              All active upcoming sessions in this teaching week will be marked cancelled with the holiday
              reason.
            </p>
            <textarea
              value={holidayReason}
              onChange={(e) => setHolidayReason(e.target.value)}
              className="w-full rounded-xl border p-3 text-sm"
              rows={3}
            />
            <button
              onClick={() => void markWeekHoliday()}
              className="w-full rounded-xl bg-slate-900 text-white py-2.5 text-xs font-black"
            >
              Confirm holiday week
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
export default StaffClassSchedulesManager;
