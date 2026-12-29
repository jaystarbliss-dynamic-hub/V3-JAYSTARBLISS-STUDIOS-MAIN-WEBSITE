import React, { useState, useEffect, useMemo } from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Video,
  MapPin,
  AlertCircle,
  Clock,
  UserCheck,
  School,
  User,
  Users,
  Repeat,
  Link2,
  Calendar as CalendarIcon,
  List,
} from 'lucide-react';
import { ScheduleTimelineSkeleton } from '../../components/ui/Skeleton';
import { auth, db } from '../../lib/firebase';
import { collection, getDoc, getDocs, doc, limit, query, where } from 'firebase/firestore';
import SEO from '../../components/ui/SEO';
import { getEffectiveAuth } from '../../utils/impersonation';
import StaffClassSchedulesManager from '../../components/portal/StaffClassSchedulesManager';
import UnifiedMonthlyCalendar, {
  type CalendarScheduleItem,
  getScheduleStatusPresentation,
} from '../../components/portal/UnifiedMonthlyCalendar';
import {
  type StudentEnrollmentContext,
  addDaysToDateKey,
  calculateDurationMinutes,
  doesScheduleMatchStudent,
  formatDateKeyFriendly,
  getDateKeyInTimeZone,
  getLagosNowParts,
  getMondayDateKey,
  isScheduleVisibleToNonAdmin,
  normalizeScheduleWithAuthoritativeStatus,
  resolveFullStudentEnrollmentContext,
  resolveOccurrenceMeetingLink,
  validateMeetingLink,
} from '../../lib/scheduleEngine';
import { doesStudentDocBelongToParent } from '../../lib/parentChildHelpers';
import { useTimeZone } from '../../contexts/TimeZoneContext';

type Schedule = CalendarScheduleItem & {
  id: string;
  date: string;
  dayOfWeek?: string;
  selectedDays?: string[];
  recurring?: boolean;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
  title?: string;
  programName?: string;
  programmeName?: string;
  tutorName?: string;
  meetingLink?: string;
  defaultMeetingLink?: string;
  linkSource?: 'INHERITED' | 'CUSTOM' | 'CUSTOM_OVERRIDE' | string;
  platform?: string;
  studentId?: string;
  studentName?: string;
  studentEmail?: string;
  parentId?: string;
  parentEmail?: string;
  schoolId?: string;
  schoolName?: string;
  programId?: string;
  programmeId?: string;
  classLevel?: string;
  classLevels?: string[];
  status?: string;
  completionSource?: string | null;
  isAutomaticallyCompleted?: boolean;
  targetType?: string;
  deliveryMode?: string;
  locationRoom?: string;
  absenceReason?: string;
  cancellationReason?: string;
  rescheduleReason?: string;
  notCompletedReason?: string;
  rescheduledToDate?: string;
  rescheduledToStartTime?: string;
  rescheduledToEndTime?: string;
  rescheduledFromId?: string;
  rescheduledFromDate?: string;
  updatedByName?: string;
  matchedChildIds?: string[];
  matchedChildNames?: string[];
};

interface LinkedParentChild {
  id: string;
  name: string;
  className: string;
  isSchoolStudent: boolean;
  schoolName: string;
  context: StudentEnrollmentContext;
}

const norm = (v: unknown) => String(v || '').trim().toLowerCase();

const mondayKey = (dateKey: string) => getMondayDateKey(dateKey);

const formatDay = (dateKey: string) => formatDateKeyFriendly(dateKey);

const formatWeek = (key: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  const endKey = addDaysToDateKey(key, 6);
  const start = new Date(`${key}T12:00:00Z`);
  const end = new Date(`${endKey}T12:00:00Z`);
  return `${start.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })} – ${end.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  })}`;
};

const timeMinutes = (v = '') => {
  const m = v.match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

const format12Hour = (time24 = '') => {
  if (!time24) return '—';
  const m = time24.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return time24;
  const h = Number(m[1]);
  const mins = m[2];
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mins} ${period}`;
};

const PortalCalendar: React.FC = () => {
  const { effectiveTimeZone } = useTimeZone();
  const effective = getEffectiveAuth();
  const rawRole = norm(
    effective.effectiveRole || sessionStorage.getItem('userRole') || ''
  ).toUpperCase();

  const isTutorRole = ['STAFF', 'TUTOR', 'INSTRUCTOR', 'FACULTY'].includes(rawRole);
  const isStudentRole =
    ['STUDENT', 'INDIVIDUAL_STUDENT', 'INDIVIDUALSTUDENT'].includes(rawRole) ||
    (!rawRole && Boolean(sessionStorage.getItem('studentDocId')));
  const isParentRole = rawRole === 'PARENT';
  const isSchoolRole = ['SCHOOL', 'SCHOOL_ADMIN'].includes(rawRole);

  const [studentCtx, setStudentCtx] = useState<StudentEnrollmentContext | null>(null);
  const [linkedChildren, setLinkedChildren] = useState<LinkedParentChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>('ALL');
  const [rawSchedules, setRawSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'CALENDAR' | 'LIST'>('CALENDAR');
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() =>
    getDateKeyInTimeZone(new Date(), effectiveTimeZone)
  );
  const [openWeeks, setOpenWeeks] = useState<Record<string, boolean>>({});
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<string>('UPCOMING_AND_ONGOING');
  const [programFilter, setProgramFilter] = useState<string>('ALL');

  useEffect(() => {
    if (isTutorRole) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const user = auth.currentUser;
        const uid = effective.effectiveUid || sessionStorage.getItem('userId') || user?.uid || '';
        const email = norm(
          effective.effectiveEmail ||
            sessionStorage.getItem('userEmail') ||
            sessionStorage.getItem('studentEmail') ||
            user?.email ||
            ''
        );

        let apiOk = false;
        let apiRows: Schedule[] = [];
        if (user) {
          try {
            const token = await user.getIdToken();
            const res = await fetch(
              `/.netlify/functions/class-schedules?viewerTimeZone=${encodeURIComponent(effectiveTimeZone)}`,
              {
                headers: { Authorization: `Bearer ${token}` },
              }
            );
            if (res.ok) {
              const p = await res.json();
              if (Array.isArray(p?.schedules)) {
                apiRows = p.schedules;
                apiOk = true;
              }
            }
          } catch {
            // Fall through to strictly scoped offline fallback
          }
        }

        const mergedMap = new Map<string, Schedule>();
        apiRows.forEach((r: Schedule) => {
          if (r && r.id) mergedMap.set(r.id, r);
        });

        let rows = Array.from(mergedMap.values()).filter((r) => Boolean(r.date));

        if (isStudentRole) {
          const resolvedCtx = await resolveFullStudentEnrollmentContext(uid);
          if (!cancelled) setStudentCtx(resolvedCtx);
          if (!apiOk) {
            const scopedQueries: Promise<any>[] = [];
            const studentIds = Array.from(resolvedCtx.ids).filter(Boolean).slice(0, 10);
            if (studentIds.length > 0) {
              scopedQueries.push(
                getDocs(query(collection(db, 'classSchedules'), where('studentId', 'in', studentIds), limit(80))).catch(() => ({ docs: [] } as any))
              );
            }
            if (resolvedCtx.schoolId) {
              scopedQueries.push(
                getDocs(query(collection(db, 'classSchedules'), where('schoolId', '==', resolvedCtx.schoolId), limit(100))).catch(() => ({ docs: [] } as any))
              );
            }
            const parentIds = Array.from(resolvedCtx.parentIds).filter(Boolean).slice(0, 10);
            if (parentIds.length > 0) {
              scopedQueries.push(
                getDocs(query(collection(db, 'classSchedules'), where('parentId', 'in', parentIds), limit(60))).catch(() => ({ docs: [] } as any))
              );
            }
            const snaps = await Promise.all(scopedQueries);
            snaps.forEach((snap: any) =>
              (snap?.docs || []).forEach((d: any) => mergedMap.set(d.id, { id: d.id, ...d.data() } as Schedule))
            );
            rows = Array.from(mergedMap.values()).filter((r) => Boolean(r.date));
          }
          rows = rows.filter((s) => doesScheduleMatchStudent(s, resolvedCtx));
        } else if (isParentRole) {
          const childrenMap = new Map<string, LinkedParentChild>();
          const parentIds = new Set<string>([uid].filter(Boolean));
          const parentEmails = new Set<string>([email].filter(Boolean));

          const absorbChildDoc = (docId: string, d: Record<string, any>) => {
            if (!d) return;
            const canonicalId = String(d.studentDocId || d.linkedStudentId || docId).trim();
            if (childrenMap.has(canonicalId)) return;

            const cIds = new Set<string>(
              [
                docId,
                canonicalId,
                String(d.id || ''),
                String(d.linkedStudentId || ''),
                String(d.studentDocId || ''),
                String(d.firebaseUid || ''),
              ].filter(Boolean)
            );
            const cEmails = new Set<string>([d.email, d.studentEmail].map(norm).filter(Boolean));
            const cNames = new Set<string>(
              [d.fullName, d.studentName, d.name].map(norm).filter(Boolean)
            );
            const cSchoolId = String(d.schoolId || '').trim();
            const cSchoolName = String(d.schoolName || d.school || '').trim();
            const cProgIds = new Set<string>(
              [d.programId, d.assignedProgramId, d.programmeId].map(norm).filter(Boolean)
            );
            const cProgNames = new Set<string>(
              [d.programName, d.programmeName, d.program, d.plan, d.track, d.programTitle]
                .map(norm)
                .filter(Boolean)
            );
            if (Array.isArray(d.subjects)) {
              d.subjects.forEach((sub: any) => {
                if (typeof sub === 'string' && sub.trim()) cProgNames.add(norm(sub));
              });
            }

            const displayName = String(
              d.fullName || d.studentName || d.name || 'Enrolled Child'
            ).trim();
            const className = String(d.class || d.grade || d.classLevel || '').trim();

            childrenMap.set(canonicalId, {
              id: canonicalId,
              name: displayName,
              className,
              isSchoolStudent: Boolean(cSchoolId || cSchoolName),
              schoolName: cSchoolName,
              context: {
                ids: cIds,
                emails: cEmails,
                names: cNames,
                isSchoolStudent: Boolean(cSchoolId || cSchoolName),
                schoolId: cSchoolId,
                schoolName: cSchoolName,
                className: className || 'Grade 1',
                programIds: cProgIds,
                programNames: cProgNames,
                parentIds,
                parentEmails,
              },
            });
          };

          if (uid) {
            const linkFields = ['parentId', 'parentUid', 'parentUserId', 'guardianId'];
            const [pDoc, uDoc, ...snaps] = await Promise.all([
              getDoc(doc(db, 'parents', uid)).catch(() => null),
              getDoc(doc(db, 'users', uid)).catch(() => null),
              ...linkFields.flatMap((field) => [
                getDocs(query(collection(db, 'individualStudents'), where(field, '==', uid))).catch(() => ({ docs: [] } as any)),
                getDocs(query(collection(db, 'students'), where(field, '==', uid))).catch(() => ({ docs: [] } as any)),
              ]),
            ]);
            snaps.forEach((snap: any) => {
              snap?.docs?.forEach((d: any) => absorbChildDoc(d.id, d.data()));
            });

            const extraChildIds = new Set<string>();
            const collectChildEntry = (entry: any) => {
              const cid = typeof entry === 'string' ? entry : entry?.id || entry?.studentId || entry?.uid;
              if (cid) extraChildIds.add(String(cid).trim());
            };
            const collectParentArrays = (data: any) => {
              if (!data) return;
              for (const key of ['children', 'linkedStudentIds', 'linkedStudentUids', 'studentIds']) {
                if (Array.isArray(data[key])) data[key].forEach(collectChildEntry);
              }
            };
            if (pDoc?.exists()) collectParentArrays(pDoc.data());
            if (uDoc?.exists()) collectParentArrays(uDoc.data());
            for (const cid of Array.from(extraChildIds)) {
              const [cIndiv, cStud] = await Promise.all([
                getDoc(doc(db, 'individualStudents', cid)).catch(() => null),
                getDoc(doc(db, 'students', cid)).catch(() => null),
              ]);
              if (cIndiv?.exists() && doesStudentDocBelongToParent(cIndiv.data(), uid, email)) absorbChildDoc(cIndiv.id, cIndiv.data());
              if (cStud?.exists() && doesStudentDocBelongToParent(cStud.data(), uid, email)) absorbChildDoc(cStud.id, cStud.data());
            }
          }

          if (email) {
            const emailLower = email.toLowerCase();
            const [iByEmail, sByEmail, iByGuardian, sByGuardian] = await Promise.all([
              getDocs(query(collection(db, 'individualStudents'), where('parentEmail', '==', emailLower))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'students'), where('parentEmail', '==', emailLower))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'individualStudents'), where('guardianEmail', '==', emailLower))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'students'), where('guardianEmail', '==', emailLower))).catch(() => ({ docs: [] } as any)),
            ]);
            [iByEmail, sByEmail, iByGuardian, sByGuardian].forEach((snap: any) => {
              snap?.docs?.forEach((d: any) => absorbChildDoc(d.id, d.data()));
            });
          }

          const resolvedChildren = Array.from(childrenMap.values());
          if (!cancelled) setLinkedChildren(resolvedChildren);

          if (!apiOk) {
            const scopedQueries: Promise<any>[] = [];
            if (uid) {
              scopedQueries.push(
                getDocs(query(collection(db, 'classSchedules'), where('parentId', '==', uid), limit(60))).catch(() => ({ docs: [] } as any))
              );
            }
            const childIds = Array.from(
              new Set(resolvedChildren.flatMap((c) => Array.from(c.context.ids)).filter(Boolean))
            );
            for (let i = 0; i < childIds.length; i += 10) {
              scopedQueries.push(
                getDocs(query(collection(db, 'classSchedules'), where('studentId', 'in', childIds.slice(i, i + 10)), limit(80))).catch(() => ({ docs: [] } as any))
              );
            }
            const schoolIds = Array.from(
              new Set(resolvedChildren.map((c) => c.context.schoolId).filter(Boolean))
            );
            for (let i = 0; i < schoolIds.length; i += 10) {
              scopedQueries.push(
                getDocs(query(collection(db, 'classSchedules'), where('schoolId', 'in', schoolIds.slice(i, i + 10)), limit(100))).catch(() => ({ docs: [] } as any))
              );
            }
            const snaps = await Promise.all(scopedQueries);
            snaps.forEach((snap: any) =>
              (snap?.docs || []).forEach((d: any) => mergedMap.set(d.id, { id: d.id, ...d.data() } as Schedule))
            );
            rows = Array.from(mergedMap.values()).filter((r) => Boolean(r.date));
          }

          rows = rows
            .map((s) => {
              const matchedChildren = resolvedChildren.filter((child) =>
                doesScheduleMatchStudent(s, child.context)
              );
              const directParentMatch =
                (uid && String(s.parentId || '').trim() === uid) ||
                (email && norm(s.parentEmail) === email);

              if (matchedChildren.length === 0 && !directParentMatch) {
                return null;
              }

              return {
                ...s,
                matchedChildIds: matchedChildren.map((c) => c.id),
                matchedChildNames:
                  matchedChildren.length > 0
                    ? matchedChildren.map((c) => c.name)
                    : s.studentName
                      ? [s.studentName]
                      : [],
              } as Schedule;
            })
            .filter((s): s is Schedule => Boolean(s));
        } else if (isSchoolRole) {
          const cachedSchoolId = sessionStorage.getItem('schoolId') || uid;
          const cachedSchoolName = norm(
            sessionStorage.getItem('schoolName') || sessionStorage.getItem('institutionName') || ''
          );
          if (!apiOk && cachedSchoolId) {
            const snap = await getDocs(
              query(collection(db, 'classSchedules'), where('schoolId', '==', cachedSchoolId), limit(120))
            ).catch(() => ({ docs: [] } as any));
            snap.docs.forEach((d: any) => mergedMap.set(d.id, { id: d.id, ...d.data() } as Schedule));
            rows = Array.from(mergedMap.values()).filter((r) => Boolean(r.date));
          }
          rows = rows.filter((s) => {
            const sId = String(s.schoolId || '').trim();
            const sName = norm(s.schoolName);
            return (
              (cachedSchoolId && sId === cachedSchoolId) ||
              (cachedSchoolName &&
                sName &&
                (sName === cachedSchoolName ||
                  sName.includes(cachedSchoolName) ||
                  cachedSchoolName.includes(sName)))
            );
          });
        }

        // Strictly exclude conflicted/draft/pending schedules and project into viewer's IANA time zone
        const lagosNow = getLagosNowParts();
        const normalizedRows = rows
          .filter((s) => isScheduleVisibleToNonAdmin(s))
          .map((s) => normalizeScheduleWithAuthoritativeStatus(s, lagosNow, effectiveTimeZone));

        normalizedRows.sort((a, b) => {
          if (a.startAtIso && b.startAtIso) {
            return String(a.startAtIso).localeCompare(String(b.startAtIso));
          }
          return (
            String(a.displayDate || a.date || '').localeCompare(String(b.displayDate || b.date || '')) ||
            timeMinutes(a.displayStartTime || a.startTime) - timeMinutes(b.displayStartTime || b.startTime)
          );
        });

        if (!cancelled) {
          setRawSchedules(normalizedRows);
        }
      } catch (e) {
        console.warn('Calendar load failed:', e);
        if (!cancelled) setRawSchedules([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [
    isTutorRole,
    isStudentRole,
    isParentRole,
    isSchoolRole,
    effective.effectiveUid,
    effective.effectiveEmail,
    effectiveTimeZone,
  ]);

  // Available programmes for filtering
  const availablePrograms = useMemo(() => {
    const set = new Set<string>();
    rawSchedules.forEach((s) => {
      const p = String(s.programName || s.programmeName || s.title || '').trim();
      if (p) set.add(p);
    });
    return Array.from(set).sort();
  }, [rawSchedules]);

  // Filter by selected child (for parents) and programme
  const childAndProgramFilteredSchedules = useMemo(() => {
    return rawSchedules.filter((s) => {
      if (isParentRole && selectedChildId !== 'ALL') {
        const matchesChild =
          (Array.isArray(s.matchedChildIds) && s.matchedChildIds.includes(selectedChildId)) ||
          String(s.studentId || '') === selectedChildId;
        if (!matchesChild) return false;
      }
      if (programFilter !== 'ALL') {
        const p = String(s.programName || s.programmeName || s.title || '').trim();
        if (p !== programFilter) return false;
      }
      return true;
    });
  }, [rawSchedules, isParentRole, selectedChildId, programFilter]);

  // Calendar view schedules: when statusFilter is UPCOMING_AND_ONGOING or ALL_ACTIVE, show all non-rescheduled in the monthly grid so completed classes on earlier days of the month remain visible on the calendar; when a specific status is chosen, filter to that status.
  const calendarSchedules = useMemo(() => {
    return childAndProgramFilteredSchedules.filter((s) => {
      const st = String(s.status || 'SCHEDULED').toUpperCase();
      if (statusFilter === 'UPCOMING_AND_ONGOING' || statusFilter === 'ALL_ACTIVE') {
        return st !== 'RESCHEDULED';
      }
      if (statusFilter === 'COMPLETED') {
        return st === 'COMPLETED' || st === 'ATTENDED';
      }
      return st === statusFilter;
    });
  }, [childAndProgramFilteredSchedules, statusFilter]);

  // List view schedules: default UPCOMING_AND_ONGOING strictly keeps completed history out of the active upcoming list!
  const listSchedules = useMemo(() => {
    return childAndProgramFilteredSchedules.filter((s) => {
      const st = String(s.status || 'SCHEDULED').toUpperCase();
      if (statusFilter === 'UPCOMING_AND_ONGOING') {
        return st === 'SCHEDULED' || st === 'ONGOING';
      }
      if (statusFilter === 'ALL_ACTIVE') {
        return st !== 'RESCHEDULED';
      }
      if (statusFilter === 'COMPLETED') {
        return st === 'COMPLETED' || st === 'ATTENDED';
      }
      return st === statusFilter;
    });
  }, [childAndProgramFilteredSchedules, statusFilter]);

  const completedHistoryCount = useMemo(
    () =>
      childAndProgramFilteredSchedules.filter((s) => {
        const st = String(s.status || 'SCHEDULED').toUpperCase();
        return st === 'COMPLETED' || st === 'ATTENDED';
      }).length,
    [childAndProgramFilteredSchedules]
  );

  // Sync open weeks & days when listSchedules change
  useEffect(() => {
    const weekKeys = Array.from(
      new Set(
        listSchedules
          .filter((s) => Boolean(s.date))
          .map((s) => mondayKey(String(s.date).slice(0, 10)))
      )
    );
    setOpenWeeks(Object.fromEntries(weekKeys.map((w, i) => [w, i < 2])));
    const firstWeekKey = weekKeys[0];
    const dayMap: Record<string, boolean> = {};
    listSchedules.forEach((s) => {
      if (!s.date) return;
      const wKey = mondayKey(String(s.date).slice(0, 10));
      dayMap[s.date] = wKey === firstWeekKey;
    });
    setOpenDays(dayMap);
  }, [listSchedules]);

  const weeks = useMemo<[string, Map<string, Schedule[]>][]>(() => {
    const map = new Map<string, Map<string, Schedule[]>>();
    listSchedules.forEach((s: Schedule) => {
      if (!s.date) return;
      const w = mondayKey(String(s.date).slice(0, 10));
      if (!map.has(w)) map.set(w, new Map());
      const days = map.get(w)!;
      const date = s.date;
      if (!days.has(date)) days.set(date, []);
      days.get(date)!.push(s);
    });
    return Array.from(map.entries());
  }, [listSchedules]);

  if (isTutorRole) {
    return (
      <div className="space-y-5 max-w-7xl mx-auto pb-12">
        <SEO
          title="Tutor Class Schedules | Jaystarbliss Studios"
          description="Create and manage class schedules for your assigned private students and school programs."
          noindex
        />
        <StaffClassSchedulesManager />
      </div>
    );
  }

  const enrolledProgramsDisplay = studentCtx
    ? Array.from(studentCtx.programNames)
        .map((p) => p.replace(/\b\w/g, (c) => c.toUpperCase()))
        .join(', ')
    : '';

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      <SEO
        title="Class Schedules | Jaystarbliss Studios"
        description="Your synchronized monthly class calendar, weekly schedule, and online classroom links."
        noindex
      />

      {/* Enrollment Context & Filter Header Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d111a] p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            {isStudentRole && studentCtx ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {studentCtx.isSchoolStudent ? (
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                    <School size={14} className="text-[#e11d48]" aria-hidden="true" />{' '}
                    {studentCtx.schoolName || 'Partner School'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                    <User size={14} className="text-[#e11d48]" aria-hidden="true" /> Private Student Schedule
                  </span>
                )}
                {studentCtx.className && (
                  <>
                    <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-600 dark:text-slate-300">{studentCtx.className}</span>
                  </>
                )}
                {enrolledProgramsDisplay && (
                  <>
                    <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span className="font-bold text-[#e11d48]">{enrolledProgramsDisplay}</span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                {isParentRole
                  ? 'Showing class schedules assigned to your enrolled children'
                  : 'Synchronized class timetable & live classroom links'}
              </span>
            )}
          </div>

          {/* Filters + Calendar/List Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            {availablePrograms.length > 1 && (
              <select
                value={programFilter}
                onChange={(e) => setProgramFilter(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070a10] px-3 py-2 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-[#e11d48]"
              >
                <option value="ALL">All Programmes</option>
                {availablePrograms.map((prog) => (
                  <option key={prog} value={prog}>
                    {prog}
                  </option>
                ))}
              </select>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#070a10] px-3 py-2 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-[#e11d48]"
            >
              <option value="UPCOMING_AND_ONGOING">Upcoming &amp; Ongoing (Active)</option>
              <option value="SCHEDULED">Upcoming Only</option>
              <option value="ONGOING">Ongoing / Live Now</option>
              <option value="COMPLETED">Completed / History ({completedHistoryCount})</option>
              <option value="NOT_COMPLETED">Not Completed</option>
              <option value="ABSENT">Absent</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="RESCHEDULED">Rescheduled</option>
              <option value="ALL_ACTIVE">All Statuses</option>
            </select>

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
          </div>
        </div>

        {/* Linked Child Selector for Parents */}
        {isParentRole && linkedChildren.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 dark:border-white/10 pt-3">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
              <Users className="h-3.5 w-3.5 text-[#e11d48]" /> Enrolled Children:
            </span>
            <button
              type="button"
              onClick={() => setSelectedChildId('ALL')}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                selectedChildId === 'ALL'
                  ? 'bg-[#e11d48] text-white shadow-xs'
                  : 'border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
              }`}
            >
              All Children ({linkedChildren.length})
            </button>
            {linkedChildren.map((child) => (
              <button
                key={child.id}
                type="button"
                onClick={() => setSelectedChildId(child.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  selectedChildId === child.id
                    ? 'bg-[#e11d48] text-white shadow-xs'
                    : 'border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                }`}
              >
                <User className="h-3 w-3" />
                <span>{child.name}</span>
                {child.className && (
                  <span className="rounded bg-black/15 dark:bg-black/25 px-1.5 py-0.5 text-[10px] opacity-80">
                    {child.className}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <ScheduleTimelineSkeleton count={2} />
      ) : viewMode === 'CALENDAR' ? (
        <UnifiedMonthlyCalendar
          schedules={calendarSchedules}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          selectedDateKey={selectedDateKey}
          onSelectDateKey={setSelectedDateKey}
          emptyDayMessage="No classes scheduled for this date."
        />
      ) : !weeks.length ? (
        <div className="min-h-56 rounded-3xl border border-dashed border-slate-200 dark:border-white/15 bg-white dark:bg-[#0d111a] grid place-items-center text-center p-6">
          <div className="max-w-md">
            <CalendarDays className="mx-auto text-slate-400 dark:text-slate-500 mb-3 h-8 w-8" />
            <p className="text-sm font-black text-slate-900 dark:text-white">
              {statusFilter === 'UPCOMING_AND_ONGOING' && completedHistoryCount > 0
                ? 'No upcoming or live classes right now'
                : 'No class schedules match your filter'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {statusFilter === 'UPCOMING_AND_ONGOING' && completedHistoryCount > 0
                ? `You have ${completedHistoryCount} completed class session${
                    completedHistoryCount === 1 ? '' : 's'
                  } in your history.`
                : 'Switch to Calendar view or adjust your status filter to inspect other dates.'}
            </p>
            {statusFilter === 'UPCOMING_AND_ONGOING' && completedHistoryCount > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('COMPLETED')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-white/10 px-4 py-2 text-xs font-bold text-slate-800 dark:text-white transition hover:bg-slate-200 dark:hover:bg-white/15 cursor-pointer"
              >
                View Completed / History ({completedHistoryCount})
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {weeks.map(([week, days]) => {
            const weekOpen = openWeeks[week] !== false;
            const total = Array.from(days.values()).reduce(
              (n: number, x: Schedule[]) => n + x.length,
              0
            );
            return (
              <section
                key={week}
                className="rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d111a] overflow-hidden shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => setOpenWeeks((v) => ({ ...v, [week]: !weekOpen }))}
                  className="w-full p-5 flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-black text-[#e11d48]">
                      Teaching week
                    </p>
                    <h2 className="mt-1 text-base font-black text-slate-900 dark:text-white">
                      {formatWeek(week)}
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {days.size} active day{days.size === 1 ? '' : 's'} · {total} session
                      {total === 1 ? '' : 's'}
                    </p>
                  </div>
                  {weekOpen ? (
                    <ChevronDown size={18} className="text-slate-400" />
                  ) : (
                    <ChevronRight size={18} className="text-slate-400" />
                  )}
                </button>
                {weekOpen && (
                  <div className="border-t border-slate-200 dark:border-white/10 divide-y divide-slate-200 dark:divide-white/10">
                    {Array.from(days.entries()).map(([date, rows]: [string, Schedule[]]) => {
                      const dayOpen = openDays[date] === true;
                      return (
                        <div key={date}>
                          <button
                            type="button"
                            onClick={() => setOpenDays((v) => ({ ...v, [date]: !dayOpen }))}
                            className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-white/[0.02] cursor-pointer"
                          >
                            <div>
                              <p className="text-sm font-black text-slate-900 dark:text-white">
                                {formatDay(date)}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {rows.length} session{rows.length === 1 ? '' : 's'}
                              </p>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                {rows
                                  .map((r: Schedule) => format12Hour(r.startTime))
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                              {dayOpen ? (
                                <ChevronDown size={16} className="text-slate-400" />
                              ) : (
                                <ChevronRight size={16} className="text-slate-400" />
                              )}
                            </div>
                          </button>
                          {dayOpen && (
                            <div className="px-5 pb-4 space-y-2.5">
                              {rows.map((session: Schedule) => {
                                const statusInfo = getScheduleStatusPresentation(session);
                                const resolvedLink = resolveOccurrenceMeetingLink(session);
                                const linkCheck = validateMeetingLink(resolvedLink.effectiveLink);
                                const durationMins =
                                  session.durationMinutes ||
                                  calculateDurationMinutes(
                                    session.startTime || '',
                                    session.endTime || ''
                                  );
                                const programLabel =
                                  session.programName ||
                                  session.programmeName ||
                                  session.title ||
                                  'Academic Programme';
                                const childLabels =
                                  Array.isArray(session.matchedChildNames) &&
                                  session.matchedChildNames.length > 0
                                    ? session.matchedChildNames
                                    : session.studentName
                                      ? [session.studentName]
                                      : [];
                                const isCancelledOrNotHeld =
                                  statusInfo.status === 'CANCELLED' ||
                                  statusInfo.status === 'NOT_COMPLETED';

                                return (
                                  <article
                                    key={session.id}
                                    className="rounded-2xl border border-slate-200 dark:border-white/10 p-4 flex flex-col gap-3 bg-slate-50/70 dark:bg-[#080b11]"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                      <div className="sm:w-48 shrink-0">
                                        <p className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                                          <Clock size={14} className="text-[#e11d48] shrink-0" />
                                          <span>
                                            {format12Hour(session.startTime)} –{' '}
                                            {format12Hour(session.endTime)}
                                          </span>
                                        </p>
                                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                                          <span
                                            className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${statusInfo.textClass}`}
                                          >
                                            <span
                                              className={`h-2 w-2 rounded-full ${statusInfo.dotClass}`}
                                            />
                                            {statusInfo.label}
                                          </span>
                                          {durationMins > 0 && (
                                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                              • {durationMins} mins
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex-1 min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                                          <span className="font-bold uppercase tracking-wide text-[#e11d48]">
                                            {programLabel}
                                          </span>
                                          {session.dayOfWeek && (
                                            <>
                                              <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
                                              <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                                                <Repeat size={10} aria-hidden="true" />
                                                {Array.isArray(session.selectedDays) &&
                                                session.selectedDays.length > 1
                                                  ? session.selectedDays.join(', ')
                                                  : session.dayOfWeek}
                                              </span>
                                            </>
                                          )}
                                          {isParentRole && childLabels.length > 0 && (
                                            <>
                                              <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
                                              <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-200">
                                                <User size={10} aria-hidden="true" />{' '}
                                                {childLabels.join(', ')}
                                              </span>
                                            </>
                                          )}
                                        </div>

                                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                          {session.title || programLabel}
                                        </h3>

                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                                          {session.tutorName && (
                                            <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                                              <UserCheck size={12} className="text-[#e11d48]" />
                                              Tutor: <strong className="text-slate-900 dark:text-white">{session.tutorName}</strong>
                                            </span>
                                          )}
                                          {session.schoolName && (
                                            <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                                              <School size={12} className="text-indigo-500 dark:text-indigo-400" />
                                              {session.schoolName}
                                              {session.classLevel ? ` (${session.classLevel})` : ''}
                                            </span>
                                          )}
                                          {session.deliveryMode === 'physical' ? (
                                            <span className="text-[11px] text-sky-700 dark:text-sky-300 inline-flex items-center gap-1 font-semibold">
                                              <MapPin size={12} /> Physical class
                                              {session.locationRoom
                                                ? ` · ${session.locationRoom}`
                                                : ''}
                                            </span>
                                          ) : (
                                            <span className="text-[11px] text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
                                              <Video size={12} className="text-indigo-500 dark:text-indigo-400" /> {linkCheck.platform}
                                              {linkCheck.valid &&
                                                (resolvedLink.linkSource === 'CUSTOM' ||
                                                  resolvedLink.source === 'CUSTOM_OVERRIDE') && (
                                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-200 border border-sky-200 dark:border-sky-400/30">
                                                    <Link2 size={10} /> Custom Date Link
                                                  </span>
                                                )}
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {/* Join Class Button */}
                                      <div className="shrink-0">
                                        {linkCheck.valid &&
                                        session.deliveryMode !== 'physical' &&
                                        !isCancelledOrNotHeld ? (
                                          <a
                                            href={linkCheck.normalizedUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white px-4 py-2 text-xs font-bold shadow-xs transition-all"
                                          >
                                            <Video size={14} /> Join Class <ExternalLink size={12} />
                                          </a>
                                        ) : session.deliveryMode !== 'physical' &&
                                          !isCancelledOrNotHeld ? (
                                          <span
                                            title="Your instructor or administrator has not configured a joining link for this session yet."
                                            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 px-3.5 py-2 text-[11px] font-semibold"
                                          >
                                            <Link2 size={13} /> Meeting link pending
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>

                                    {statusInfo.status === 'ABSENT' && session.absenceReason && (
                                      <div className="rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-200 flex gap-2">
                                        <AlertCircle size={14} className="shrink-0 mt-0.5" />
                                        <span>
                                          <b>Why this class was marked absent:</b>{' '}
                                          {session.absenceReason}
                                        </span>
                                      </div>
                                    )}
                                    {statusInfo.status === 'NOT_COMPLETED' &&
                                      session.notCompletedReason && (
                                        <div className="rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 px-3 py-2 text-[11px] text-slate-700 dark:text-slate-300 flex gap-2">
                                          <AlertCircle size={14} className="shrink-0 mt-0.5" />
                                          <span>
                                            <b>Class did not hold:</b> {session.notCompletedReason}
                                          </span>
                                        </div>
                                      )}
                                    {statusInfo.status === 'CANCELLED' &&
                                      session.cancellationReason && (
                                        <div className="rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                                          <b>Reason:</b> {session.cancellationReason}
                                        </div>
                                      )}
                                    {statusInfo.status === 'RESCHEDULED' && (
                                      <div className="rounded-lg bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-3 py-2 text-[11px] text-indigo-700 dark:text-indigo-200">
                                        <p>
                                          <b>Why it was rescheduled:</b>{' '}
                                          {session.rescheduleReason ||
                                            'The tutor rescheduled this class.'}
                                        </p>
                                        {session.rescheduledToDate && (
                                          <p className="mt-1">
                                            <b>New session:</b>{' '}
                                            {formatDay(session.rescheduledToDate)} ·{' '}
                                            {format12Hour(session.rescheduledToStartTime)} –{' '}
                                            {format12Hour(session.rescheduledToEndTime)}
                                          </p>
                                        )}
                                      </div>
                                    )}
                                  </article>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
export default PortalCalendar;
