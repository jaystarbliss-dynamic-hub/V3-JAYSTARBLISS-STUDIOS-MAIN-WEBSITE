import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { ExternalLink, Video, Clock, Calendar, Radio, CheckCircle2, UserCheck, Search, Filter } from 'lucide-react';
import SEO from '../../components/ui/SEO';
import { auth, db } from '../../lib/firebase';
import { getEffectiveAuth } from '../../utils/impersonation';
import {
  doesScheduleMatchStudent,
  formatDateKeyFriendly,
  getLagosNowParts,
  isScheduleActiveEligible,
  normalizeScheduleWithAuthoritativeStatus,
  resolveAuthoritativeScheduleStatus,
  resolveFullStudentEnrollmentContext,
  resolveOccurrenceMeetingLink,
  validateMeetingLink,
} from '../../lib/scheduleEngine';
import { useTimeZone } from '../../contexts/TimeZoneContext';

interface LiveSession {
  id: string;
  title: string;
  url: string;
  platform?: string;
  description?: string;
  meetingTime?: string;
  date?: string;
  formattedDate?: string;
  startTime?: string;
  endTime?: string;
  startAtIso?: string;
  timeZoneLabel?: string;
  tutorName?: string;
  programName?: string;
  classLevel?: string;
  status: 'LIVE_NOW' | 'UPCOMING' | 'COMPLETED';
}

const StudentLiveClassrooms: React.FC = () => {
  const { effectiveTimeZone, effectiveTimeZoneAbbr } = useTimeZone();
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterTab, setFilterTab] = useState<'ALL' | 'LIVE' | 'UPCOMING' | 'COMPLETED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const effective = getEffectiveAuth();
        const uid = effective.effectiveUid || auth.currentUser?.uid || '';
        let studentId = sessionStorage.getItem('studentDocId') || '';
        let cachedClass = (sessionStorage.getItem('studentClass') || '').trim().toLowerCase();
        let cachedSchoolId = sessionStorage.getItem('studentSchoolId') || '';

        if (uid && (!cachedSchoolId || !cachedClass)) {
          try {
            const [indivSnap, studSnap] = await Promise.all([
              getDocs(query(collection(db, 'individualStudents'), where('firebaseUid', '==', uid), limit(1))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'students'), where('firebaseUid', '==', uid), limit(1))).catch(() => ({ docs: [] } as any)),
            ]);
            const sDoc = indivSnap.docs?.[0] || studSnap.docs?.[0];
            if (sDoc) {
              const sData = sDoc.data();
              studentId = studentId || sDoc.id;
              cachedClass = cachedClass || (sData.class || sData.grade || '').trim().toLowerCase();
              cachedSchoolId = cachedSchoolId || sData.schoolId || '';
            }
          } catch (e) {
            console.warn('Student identity lookup notice in LiveClassrooms:', e);
          }
        }

        const enrollmentCtx = await resolveFullStudentEnrollmentContext(uid);

        const [linkSnaps, apiResult] = await Promise.all([
          Promise.all([
            ...(studentId ? [getDocs(query(collection(db, 'personalLinks'), where('studentId', '==', studentId))).catch(() => ({ docs: [] } as any))] : []),
            ...(uid ? [getDocs(query(collection(db, 'personalLinks'), where('userId', '==', uid))).catch(() => ({ docs: [] } as any))] : [])
          ]),
          auth.currentUser
            ? auth.currentUser
                .getIdToken()
                .then((token) =>
                  fetch(
                    `/.netlify/functions/class-schedules?viewerTimeZone=${encodeURIComponent(effectiveTimeZone)}`,
                    {
                      headers: { Authorization: `Bearer ${token}` },
                    }
                  )
                    .then(async (r) => {
                      if (!r.ok) return { ok: false, schedules: [] as any[] };
                      const payload = await r.json();
                      return { ok: true, schedules: Array.isArray(payload?.schedules) ? payload.schedules : [] };
                    })
                    .catch(() => ({ ok: false, schedules: [] as any[] }))
                )
                .catch(() => ({ ok: false, schedules: [] as any[] }))
            : Promise.resolve({ ok: false, schedules: [] as any[] }),
        ]);

        let rawSchedules: any[] = apiResult.schedules;
        if (!apiResult.ok) {
          const scopedQueries: Promise<any>[] = [];
          const studentIds = Array.from(enrollmentCtx.ids).filter(Boolean).slice(0, 10);
          if (studentIds.length > 0) {
            scopedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('studentId', 'in', studentIds), limit(80))).catch(() => ({ docs: [] } as any))
            );
          }
          if (enrollmentCtx.schoolId) {
            scopedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('schoolId', '==', enrollmentCtx.schoolId), limit(100))).catch(() => ({ docs: [] } as any))
            );
          }
          const parentIds = Array.from(enrollmentCtx.parentIds).filter(Boolean).slice(0, 10);
          if (parentIds.length > 0) {
            scopedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('parentId', 'in', parentIds), limit(60))).catch(() => ({ docs: [] } as any))
            );
          }
          const snaps = await Promise.all(scopedQueries);
          rawSchedules = snaps.flatMap((snap: any) =>
            (snap?.docs || []).map((d: any) => ({ id: d.id, ...d.data() }))
          );
        }

        const sessionMap = new Map<string, LiveSession>();
        const lagosNow = getLagosNowParts();
        const todayStr = lagosNow.dateKey;
        const currentTimeStr = `${String(Math.floor(lagosNow.minutesOfDay / 60)).padStart(2, '0')}:${String(lagosNow.minutesOfDay % 60).padStart(2, '0')}`;

        // 1. Process personal links (Africa/Lagos half-open [start, end) live window)
        linkSnaps.forEach(snap => {
          snap.forEach((d: any) => {
            const x = d.data();
            if (!x.url) return;

            let status: LiveSession['status'] = 'UPCOMING';
            if (x.date) {
              if (x.date < todayStr) status = 'COMPLETED';
              else if (x.date > todayStr) status = 'UPCOMING';
              else {
                if (x.startTime && x.endTime) {
                  if (currentTimeStr < x.startTime) status = 'UPCOMING';
                  else if (currentTimeStr >= x.startTime && currentTimeStr < x.endTime) status = 'LIVE_NOW';
                  else status = 'COMPLETED';
                } else {
                  status = 'UPCOMING';
                }
              }
            }

            sessionMap.set(`link-${d.id}`, {
              id: d.id,
              title: x.title || 'Live Classroom Session',
              url: x.url || '',
              platform: x.platform || 'Google Meet',
              description: x.description,
              meetingTime: x.meetingTime || (x.startTime && x.endTime ? `${x.startTime} - ${x.endTime}` : undefined),
              date: x.date,
              formattedDate: x.date ? formatDateKeyFriendly(String(x.date).slice(0, 10)) : undefined,
              startTime: x.startTime,
              endTime: x.endTime,
              tutorName: x.tutorName,
              status
            });
          });
        });

        // 2. Process class schedules using authoritative StudentEnrollmentContext, conflict eligibility guard, and viewer IANA time zone
        const seenScheduleIds = new Set<string>();
        const studentSchedules = rawSchedules
          .filter((r: any) => {
            if (!r || !r.id || seenScheduleIds.has(r.id)) return false;
            seenScheduleIds.add(r.id);
            if (!isScheduleActiveEligible(r)) return false;
            return doesScheduleMatchStudent(r, enrollmentCtx);
          })
          .map((r: any) => normalizeScheduleWithAuthoritativeStatus(r, lagosNow, effectiveTimeZone));

        studentSchedules.forEach((r: any) => {
          const resolvedStatus = resolveAuthoritativeScheduleStatus(r, lagosNow).status;
          if (
            resolvedStatus === 'RESCHEDULED' ||
            resolvedStatus === 'CONFLICTED' ||
            resolvedStatus === 'DRAFT' ||
            resolvedStatus === 'PENDING_CONFIRMATION'
          ) {
            return;
          }

          let status: LiveSession['status'] = 'UPCOMING';
          if (resolvedStatus === 'ONGOING') {
            status = 'LIVE_NOW';
          } else if (
            resolvedStatus === 'COMPLETED' ||
            resolvedStatus === 'ATTENDED' ||
            resolvedStatus === 'CANCELLED' ||
            resolvedStatus === 'NOT_COMPLETED' ||
            resolvedStatus === 'ABSENT'
          ) {
            status = 'COMPLETED';
          } else {
            status = 'UPCOMING';
          }

          const displayDate = String(r.displayDate || r.date || '').slice(0, 10);
          const displayStartTime = r.displayStartTime || r.startTime || '';
          const displayEndTime = r.displayEndTime || r.endTime || '';
          const tzAbbr = r.displayTimeZoneAbbr || effectiveTimeZoneAbbr;
          const formattedDate = r.displayFormattedDate || (displayDate ? formatDateKeyFriendly(displayDate) : '');
          const resolvedLink = resolveOccurrenceMeetingLink(r);
          const meetingTimeStr = r.displayTimeRange12
            ? `${r.displayTimeRange12} (${tzAbbr})`
            : displayStartTime && displayEndTime
              ? `${displayStartTime} – ${displayEndTime} (${tzAbbr})`
              : r.meetingTime;

          sessionMap.set(`sch-${r.id}`, {
            id: r.id,
            title: r.title || r.programName || 'Classroom Session',
            url: resolvedLink.effectiveLink || r.url || '',
            platform: resolvedLink.platform || r.platform || 'Virtual Classroom',
            description: r.description || (r.classLevel ? `Target Class: ${r.classLevel}` : undefined),
            meetingTime: meetingTimeStr,
            date: displayDate,
            formattedDate,
            startTime: displayStartTime,
            endTime: displayEndTime,
            startAtIso: r.startAtIso,
            timeZoneLabel: `${effectiveTimeZone} (${tzAbbr})`,
            tutorName: r.tutorName,
            programName: r.programName,
            classLevel: r.classLevel,
            status
          });
        });

        if (!cancelled) {
          setSessions(Array.from(sessionMap.values()));
        }
      } catch (err) {
        console.error('Failed to load student live sessions:', err);
        if (!cancelled) setSessions([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [effectiveTimeZone, effectiveTimeZoneAbbr]);

  const filteredSessions = useMemo(() => {
    return sessions
      .filter(s => {
        if (filterTab === 'LIVE') return s.status === 'LIVE_NOW';
        if (filterTab === 'UPCOMING') return s.status === 'UPCOMING';
        if (filterTab === 'COMPLETED') return s.status === 'COMPLETED';
        return true;
      })
      .filter(s => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          (s.tutorName && s.tutorName.toLowerCase().includes(q)) ||
          (s.formattedDate && s.formattedDate.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        // Live first, then upcoming by date, then completed
        if (a.status === 'LIVE_NOW' && b.status !== 'LIVE_NOW') return -1;
        if (b.status === 'LIVE_NOW' && a.status !== 'LIVE_NOW') return 1;
        if (a.status === 'UPCOMING' && b.status === 'COMPLETED') return -1;
        if (b.status === 'UPCOMING' && a.status === 'COMPLETED') return 1;
        return (a.date || '').localeCompare(b.date || '');
      });
  }, [sessions, filterTab, searchQuery]);

  const liveCount = useMemo(() => sessions.filter(s => s.status === 'LIVE_NOW').length, [sessions]);
  const upcomingCount = useMemo(() => sessions.filter(s => s.status === 'UPCOMING').length, [sessions]);

  return (
    <div className="space-y-6">
      <SEO
        title="Live Classrooms & Sessions | Jaystarbliss Studios"
        description="Join live lessons and sessions assigned to your student account."
        noindex
      />

      {/* Filter & Search Bar */}
      <section className="pro-surface rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          {/* Tab Filters */}
          <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFilterTab('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              filterTab === 'ALL'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
            }`}
          >
            All Sessions ({sessions.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('LIVE')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 tabular-nums ${
              filterTab === 'LIVE'
                ? 'bg-[#B91C1C] text-white'
                : 'bg-red-50 dark:bg-red-950/30 text-[#B91C1C] dark:text-red-400 hover:bg-red-100'
            }`}
          >
            <Radio size={12} /> Live Now ({liveCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('UPCOMING')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 tabular-nums ${
              filterTab === 'UPCOMING'
                ? 'bg-[#1E293B] text-white dark:bg-white dark:text-[#1E293B]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
            }`}
          >
            <Calendar size={12} /> Upcoming ({upcomingCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('COMPLETED')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              filterTab === 'COMPLETED'
                ? 'bg-slate-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200'
            }`}
          >
            Completed
          </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search sessions or tutors..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 py-2 text-xs font-semibold text-slate-800 dark:text-white outline-none focus:border-[#B91C1C]"
            />
          </div>
        </div>
      </section>

      {/* Loading state */}
      {loading ? (
        <div className="pro-surface rounded-2xl p-12 text-center text-sm text-slate-500">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[#B91C1C] border-t-transparent" />
          <p className="mt-3">Loading your live sessions and classroom schedule…</p>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="pro-surface rounded-2xl border-dashed p-12 text-center">
          <Video className="mx-auto text-slate-300 dark:text-slate-700" size={36} />
          <h3 className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-200">
            {filterTab === 'LIVE' ? 'No classes currently live in session' : 'No sessions match your filter'}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {filterTab === 'LIVE'
              ? 'Classes appear here when in session during their scheduled day and time window.'
              : 'Your instructors will publish upcoming live class schedules here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredSessions.map(s => {
            const isLive = s.status === 'LIVE_NOW';
            const isUpcoming = s.status === 'UPCOMING';

            return (
              <article
                key={s.id}
                className={`pro-surface rounded-2xl p-5 border transition flex flex-col justify-between ${
                  isLive
                    ? 'border-[#B91C1C]/60 bg-slate-50 dark:bg-slate-900/80'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      {isLive ? (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase text-[#B91C1C] dark:text-red-400">
                          <Radio size={12} /> LIVE NOW
                        </span>
                      ) : isUpcoming ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-[#1E293B] dark:text-slate-200">
                          <Calendar size={11} /> UPCOMING
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                          <CheckCircle2 size={11} /> COMPLETED
                        </span>
                      )}

                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {s.platform || 'Virtual Room'}
                      </span>
                    </div>

                    {s.meetingTime && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        <Clock size={11} />
                        {s.meetingTime}
                      </span>
                    )}
                  </div>

                  <h2 className="mt-2.5 text-base font-black text-slate-900 dark:text-white">
                    {s.title}
                  </h2>

                  {s.formattedDate && (
                    <p className="mt-1 text-xs font-bold text-[#B91C1C] dark:text-red-400 flex items-center gap-1">
                      <Calendar size={12} />
                      {s.formattedDate}
                    </p>
                  )}

                  {s.description && (
                    <p className="mt-1 text-xs text-slate-500 line-clamp-2">
                      {s.description}
                    </p>
                  )}

                  {s.tutorName && (
                    <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1">
                      <UserCheck size={12} className="text-[#B91C1C]" />
                      Assigned Faculty: <span className="font-bold text-slate-800 dark:text-slate-200">{s.tutorName}</span>
                    </p>
                  )}
                </div>

                <div className="mt-5 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <span className="text-[11px] text-slate-500 font-medium">
                    {isLive ? 'Room is active right now' : isUpcoming ? 'Scheduled session' : 'Completed session'}
                  </span>

                  {(() => {
                    const linkCheck = validateMeetingLink(s.url);
                    return linkCheck.valid ? (
                      <a
                        href={linkCheck.normalizedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-bold text-white transition ${
                          isLive
                            ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                            : 'bg-[#1E293B] hover:bg-[#0F172A] dark:bg-[#B91C1C] dark:hover:bg-[#991B1B]'
                        }`}
                      >
                        {isLive ? 'Join Live Class Now' : 'Join Class'} <ExternalLink size={13} />
                      </a>
                    ) : (
                      <span
                        title="Your instructor or administrator has not configured a joining link for this session yet."
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/70 px-3.5 text-xs font-bold text-slate-400 cursor-not-allowed"
                      >
                        Link Not Configured
                      </span>
                    );
                  })()}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default StudentLiveClassrooms;
