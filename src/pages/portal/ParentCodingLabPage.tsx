import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Code2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Star,
  User,
  Users,
} from 'lucide-react';
import SEO from '../../components/ui/SEO';
import {
  buildParentChildrenCodingLabReports,
  fetchParentChildrenCodingLabSnapshot,
  fetchParentChildrenForCodingLab,
  fetchStudentCompletedLevelsOnce,
  subscribeParentChildrenCodingLabProgress,
  subscribeStudentCompletedLevels,
  type ParentCodingLabChild,
} from '../../services/codingLab/CodingLabGameService';
import {
  formatDurationSeconds,
  formatExactCompletionTimestamp,
  formatShortLessonLabel,
  summarizeTutorCohort,
  type TutorStudentCodingLabReport,
} from '../../lib/tutorCodingLabAnalytics';
import type {
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
} from '../../../api/_lib/coding-lab-game/types';

type LessonSortKey = 'recent' | 'slowest' | 'retries' | 'world';

interface LiveIncrementNotice {
  studentId: string;
  studentName: string;
  previousCount: number;
  currentCount: number;
  delta: number;
  levelTitle: string | null;
  completedAtIso: string;
}

const ParentCodingLabPage: React.FC = () => {
  const [childrenList, setChildrenList] = useState<ParentCodingLabChild[]>([]);
  const [loadingChildren, setLoadingChildren] = useState(true);
  const [loadingSummaries, setLoadingSummaries] = useState(true);
  const [refreshingManual, setRefreshingManual] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [liveEnabled, setLiveEnabled] = useState(true);
  const [isPageVisible, setIsPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [lastSyncIso, setLastSyncIso] = useState<string | null>(null);

  const [progressByDocId, setProgressByDocId] = useState<
    Map<string, StudentCodingLabProgressSummary>
  >(() => new Map());
  const [completedRecordsByDocId, setCompletedRecordsByDocId] = useState<
    Map<string, StudentLevelCompletionRecord[]>
  >(() => new Map());
  const [loadingSelectedDetails, setLoadingSelectedDetails] = useState(false);

  const prevCountByChildRef = useRef<Map<string, number>>(new Map());
  const hasSeededBaselineRef = useRef(false);
  const [latestLiveEvent, setLatestLiveEvent] = useState<LiveIncrementNotice | null>(null);

  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [lessonSort, setLessonSort] = useState<LessonSortKey>('recent');

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVisChange = () => setIsPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingChildren(true);
    fetchParentChildrenForCodingLab()
      .then((list) => {
        if (cancelled) return;
        setChildrenList(list);
        if (list.length > 0) {
          setSelectedChildId((prev) => prev || list[0].id);
        } else {
          setLoadingSummaries(false);
        }
        setLoadingChildren(false);
      })
      .catch(() => {
        if (cancelled) return;
        setErrorMessage('Unable to load linked child profiles right now.');
        setLoadingChildren(false);
        setLoadingSummaries(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const applySummaryUpdate = useCallback(
    (incomingMap: Map<string, StudentCodingLabProgressSummary>) => {
      setProgressByDocId(incomingMap);
      setLoadingSummaries(false);
      setLastSyncIso(new Date().toISOString());
      setErrorMessage(null);

      const snapshotReports = buildParentChildrenCodingLabReports(childrenList, incomingMap);
      const nextCountMap = new Map<string, number>();

      if (hasSeededBaselineRef.current) {
        let newestEvent: LiveIncrementNotice | null = null;
        for (const r of snapshotReports) {
          nextCountMap.set(r.learner.id, r.completedCount);
          const prevCount = prevCountByChildRef.current.get(r.learner.id);
          if (typeof prevCount === 'number' && r.completedCount > prevCount) {
            newestEvent = {
              studentId: r.learner.id,
              studentName: r.learner.fullName,
              previousCount: prevCount,
              currentCount: r.completedCount,
              delta: r.completedCount - prevCount,
              levelTitle: r.lastCompletedLevelTitle,
              completedAtIso: r.lastCompletedAt || new Date().toISOString(),
            };
          }
        }
        if (newestEvent) {
          setLatestLiveEvent(newestEvent);
        }
      } else {
        for (const r of snapshotReports) {
          nextCountMap.set(r.learner.id, r.completedCount);
        }
        hasSeededBaselineRef.current = true;
      }

      prevCountByChildRef.current = nextCountMap;
    },
    [childrenList]
  );

  const isLiveActive = liveEnabled && isPageVisible;

  useEffect(() => {
    if (loadingChildren || childrenList.length === 0) return undefined;

    if (isLiveActive) {
      const unsub = subscribeParentChildrenCodingLabProgress({
        children: childrenList,
        onUpdate: (map) => applySummaryUpdate(map),
        onError: () => {
          setErrorMessage('Live Coding Lab updates paused due to a network issue.');
          setLoadingSummaries(false);
        },
      });
      return () => unsub();
    }

    if (progressByDocId.size === 0) {
      let cancelled = false;
      setLoadingSummaries(true);
      fetchParentChildrenCodingLabSnapshot({ children: childrenList })
        .then((map) => {
          if (!cancelled) applySummaryUpdate(map);
        })
        .catch(() => {
          if (!cancelled) {
            setErrorMessage('Could not load Coding Lab summary progress.');
            setLoadingSummaries(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingChildren, childrenList, isLiveActive]);

  const reports = useMemo<TutorStudentCodingLabReport[]>(
    () =>
      buildParentChildrenCodingLabReports(
        childrenList,
        progressByDocId,
        completedRecordsByDocId
      ),
    [childrenList, progressByDocId, completedRecordsByDocId]
  );

  useEffect(() => {
    if (reports.length === 0) {
      setSelectedChildId(null);
      return;
    }
    if (!selectedChildId || !reports.some((r) => r.learner.id === selectedChildId)) {
      setSelectedChildId(reports[0].learner.id);
    }
  }, [reports, selectedChildId]);

  const selectedReport = useMemo(
    () => reports.find((r) => r.learner.id === selectedChildId) || null,
    [reports, selectedChildId]
  );

  const selectedProgressDocId = selectedReport?.progressDocId || null;
  const selectedHasSummaryDoc = Boolean(
    selectedProgressDocId && progressByDocId.has(selectedProgressDocId)
  );

  // Lazy single-child Tier 2 `completedLevels` subcollection listener
  useEffect(() => {
    if (!selectedProgressDocId || !selectedHasSummaryDoc) {
      setLoadingSelectedDetails(false);
      return undefined;
    }

    const alreadyCached = completedRecordsByDocId.has(selectedProgressDocId);

    if (isLiveActive) {
      if (!alreadyCached) setLoadingSelectedDetails(true);
      const unsub = subscribeStudentCompletedLevels({
        progressDocId: selectedProgressDocId,
        onUpdate: (records) => {
          setCompletedRecordsByDocId((prev) => {
            const next = new Map(prev);
            next.set(selectedProgressDocId, records);
            return next;
          });
          setLoadingSelectedDetails(false);
        },
        onError: () => setLoadingSelectedDetails(false),
      });
      return () => unsub();
    }

    if (!alreadyCached) {
      let cancelled = false;
      setLoadingSelectedDetails(true);
      fetchStudentCompletedLevelsOnce({ progressDocId: selectedProgressDocId })
        .then((records) => {
          if (cancelled) return;
          setCompletedRecordsByDocId((prev) => {
            const next = new Map(prev);
            next.set(selectedProgressDocId, records);
            return next;
          });
          setLoadingSelectedDetails(false);
        })
        .catch(() => {
          if (!cancelled) setLoadingSelectedDetails(false);
        });
      return () => {
        cancelled = true;
      };
    }

    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProgressDocId, selectedHasSummaryDoc, isLiveActive]);

  const handleManualRefresh = async () => {
    if (childrenList.length === 0 || refreshingManual) return;
    setRefreshingManual(true);
    try {
      const [summaryMap, selectedRecords] = await Promise.all([
        fetchParentChildrenCodingLabSnapshot({ children: childrenList }),
        selectedProgressDocId && selectedHasSummaryDoc
          ? fetchStudentCompletedLevelsOnce({ progressDocId: selectedProgressDocId })
          : Promise.resolve(null),
      ]);
      applySummaryUpdate(summaryMap);
      if (selectedProgressDocId && selectedRecords) {
        setCompletedRecordsByDocId((prev) => {
          const next = new Map(prev);
          next.set(selectedProgressDocId, selectedRecords);
          return next;
        });
      }
    } finally {
      setRefreshingManual(false);
    }
  };

  const summary = useMemo(() => summarizeTutorCohort(reports), [reports]);

  const comparisonChartData = useMemo(
    () =>
      reports.map((r) => ({
        childId: r.learner.id,
        name: r.learner.fullName.split(/\s+/)[0] || r.learner.fullName,
        fullName: r.learner.fullName,
        completed: r.completedCount,
        avgDurationSec: r.avgDurationSeconds ?? 0,
        avgRetries: r.avgRetriesPerLesson,
        track: r.learner.isSchoolStudent ? 'School-Linked' : 'Private',
      })),
    [reports]
  );

  const selectedLessonChartData = useMemo(() => {
    if (!selectedReport) return [];
    return selectedReport.lessons
      .filter((l) => l.completed)
      .slice(0, 12)
      .reverse()
      .map((l) => ({
        code: formatShortLessonLabel(l),
        title: l.title,
        durationSeconds: l.durationSeconds ?? 0,
        retries: l.retries,
        completedTimeLabel: formatExactCompletionTimestamp(l.lastCompletedAt).fullLabel,
      }));
  }, [selectedReport]);

  const sortedSelectedLessons = useMemo(() => {
    if (!selectedReport) return [];
    const list = selectedReport.lessons.filter((l) => l.completed);
    return [...list].sort((a, b) => {
      if (lessonSort === 'slowest') return (b.durationSeconds ?? -1) - (a.durationSeconds ?? -1);
      if (lessonSort === 'retries') {
        if (b.retries !== a.retries) return b.retries - a.retries;
        return b.attempts - a.attempts;
      }
      if (lessonSort === 'world') {
        if (a.worldNumber !== b.worldNumber) return a.worldNumber - b.worldNumber;
        if (a.chapterNumber !== b.chapterNumber) return a.chapterNumber - b.chapterNumber;
        return a.levelNumber - b.levelNumber;
      }
      const tA = a.lastCompletedAt ? Date.parse(a.lastCompletedAt) : 0;
      const tB = b.lastCompletedAt ? Date.parse(b.lastCompletedAt) : 0;
      if (tB !== tA) return tB - tA;
      return b.levelNumber - a.levelNumber;
    });
  }, [selectedReport, lessonSort]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <SEO
        title="Coding Lab Progress Monitor | Parent Portal"
        description="Track your children's Coding Lab level completions, world progression, completion times, and lesson timestamps."
        noindex={true}
      />

      {/* Page Header & Controls */}
      <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
            <Code2 className="w-5 h-5 text-[#B91C1C]" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#B91C1C]">
              Family Learning Oversight
            </p>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Children Coding Lab Progress
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Monitor completed Coding Lab levels, world progression, completion speed, retries, and
              exact level completion timestamps across all linked children.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {lastSyncIso && (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums mr-1">
              Synced {formatExactCompletionTimestamp(lastSyncIso).timeLabel}
            </span>
          )}
          <button
            type="button"
            onClick={() => setLiveEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              isLiveActive
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
            }`}
          >
            {isLiveActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isLiveActive ? 'Live Sync On' : 'Resume Live Sync'}</span>
          </button>

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshingManual || childrenList.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingManual ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live Increment Toast when child completes a level */}
      {latestLiveEvent && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>{latestLiveEvent.studentName}</strong> completed{' '}
              {latestLiveEvent.levelTitle || 'a Coding Lab level'} ({latestLiveEvent.previousCount} →{' '}
              {latestLiveEvent.currentCount} levels) at{' '}
              <span className="tabular-nums">
                {formatExactCompletionTimestamp(latestLiveEvent.completedAtIso).timeLabel}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setLatestLiveEvent(null)}
            className="text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs font-semibold text-amber-800 dark:text-amber-200">
          {errorMessage}
        </div>
      )}

      {loadingChildren || loadingSummaries ? (
        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 py-14 flex items-center justify-center gap-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
          <span>Loading Coding Lab progress for your linked children...</span>
        </div>
      ) : childrenList.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
          <Users className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            No Children Linked Yet
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Once a child is enrolled under your family account or linked to your profile by
            administration, their Coding Lab progress and exact lesson timestamps will appear here
            automatically.
          </p>
        </div>
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              {
                label: 'Linked Children',
                value: String(summary.totalStudents),
                sub: `${summary.privateStudentsCount} private · ${summary.schoolStudentsCount} school`,
                icon: <Users className="w-4 h-4 text-slate-500" />,
              },
              {
                label: 'Active in Coding Lab',
                value: `${summary.activeStudentsCount}/${summary.totalStudents}`,
                sub: 'With recorded progress',
                icon: <Code2 className="w-4 h-4 text-[#B91C1C]" />,
              },
              {
                label: 'Total Levels Cleared',
                value: String(summary.totalLevelsCleared),
                sub: `${summary.avgLevelsCompleted} avg per child`,
                icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
              },
              {
                label: 'Avg Time / Level',
                value: formatDurationSeconds(summary.avgDurationSeconds),
                sub: 'Timed runs only',
                icon: <Clock className="w-4 h-4 text-slate-500" />,
              },
              {
                label: 'Avg Retries / Level',
                value: String(summary.avgRetriesPerLesson),
                sub: 'Before passing',
                icon: <RotateCcw className="w-4 h-4 text-slate-500" />,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <span>{kpi.label}</span>
                  {kpi.icon}
                </div>
                <div className="text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {kpi.value}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {kpi.sub}
                </div>
              </div>
            ))}
          </div>

          {/* Child Comparison Chart (if more than 1 child or active progress exists) */}
          {comparisonChartData.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#B91C1C]" />
                    <span>Completed Levels by Child</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click a child row below to inspect their world milestones and exact lesson
                    completion times.
                  </p>
                </div>
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderColor: '#1E293B',
                        borderRadius: '8px',
                        color: '#F8FAFC',
                        fontSize: '12px',
                      }}
                      formatter={(value: unknown, _name: unknown, props: any) => [
                        `${value} levels (${props?.payload?.track || ''})`,
                        props?.payload?.fullName || 'Completed',
                      ]}
                    />
                    <Bar dataKey="completed" radius={[4, 4, 0, 0]} maxBarSize={44}>
                      {comparisonChartData.map((entry) => (
                        <Cell
                          key={entry.childId}
                          fill={entry.childId === selectedChildId ? '#B91C1C' : '#1E293B'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Split Master-Detail Workspace: Linked Children Roster + Selected Child Drilldown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Child Selector List */}
            <div className="lg:col-span-4 rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Linked Children ({reports.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {reports.map((rep) => {
                  const active = rep.learner.id === selectedChildId;
                  return (
                    <button
                      key={rep.learner.id}
                      type="button"
                      onClick={() => setSelectedChildId(rep.learner.id)}
                      className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                        active
                          ? 'bg-red-50/70 dark:bg-red-950/20'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {rep.learner.fullName}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {rep.learner.isSchoolStudent ? (
                            <Building2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <User className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate">
                            {rep.learner.isSchoolStudent
                              ? `${rep.learner.schoolName} · ${rep.learner.className}`
                              : `Private Track · ${rep.learner.className}`}
                          </span>
                        </div>
                        {rep.lastCompletedAt && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                            Last level:{' '}
                            {formatExactCompletionTimestamp(rep.lastCompletedAt).fullLabel}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {rep.completedCount} lvls
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          W{rep.currentWorldNumber} · {rep.totalXp} XP
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Child Detailed View */}
            <div className="lg:col-span-8 space-y-5">
              {selectedReport && (
                <>
                  {/* Selected Summary Card */}
                  <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {selectedReport.learner.fullName}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {selectedReport.learner.isSchoolStudent
                            ? `${selectedReport.learner.schoolName} · ${selectedReport.learner.className}`
                            : `${selectedReport.learner.programName} · ${selectedReport.learner.className}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-xs tabular-nums">
                        <div>
                          <span className="text-slate-500">Total XP:</span>{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {selectedReport.totalXp}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Stars:</span>{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {selectedReport.totalStars}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Current World:</span>{' '}
                          <strong className="text-[#B91C1C]">
                            World {selectedReport.currentWorldNumber}
                          </strong>
                        </div>
                      </div>
                    </div>

                    {/* World Progression Bars */}
                    <div className="space-y-2.5">
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        World Progression
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {selectedReport.worldProgress
                          .filter((w) => w.worldNumber <= 6 || w.unlocked || w.completedCount > 0)
                          .map((wp) => (
                            <div
                              key={wp.worldNumber}
                              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
                            >
                              <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                                <span className="text-slate-900 dark:text-white truncate">
                                  W{wp.worldNumber}: {wp.worldName}
                                </span>
                                <span className="text-slate-600 dark:text-slate-300 tabular-nums shrink-0 ml-2">
                                  {wp.completedCount}/{wp.totalPublished} ({wp.percent}%)
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full bg-[#B91C1C] transition-all"
                                  style={{ width: `${Math.min(100, wp.percent)}%` }}
                                />
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>

                  {/* Speed & Retries Chart */}
                  {selectedLessonChartData.length > 0 && (
                    <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                        Recent Lesson Duration (seconds)
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                        Shows how quickly {selectedReport.learner.fullName} solved their latest 12
                        completed levels.
                      </p>
                      <div className="h-44 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={selectedLessonChartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                            <XAxis dataKey="code" tick={{ fontSize: 10, fill: '#64748B' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: '#0F172A',
                                borderColor: '#1E293B',
                                borderRadius: '8px',
                                color: '#F8FAFC',
                                fontSize: '12px',
                              }}
                              formatter={(value: unknown, _name: unknown, props: any) => [
                                `${value}s (${props?.payload?.retries ?? 0} retries)`,
                                props?.payload?.title || 'Duration',
                              ]}
                            />
                            <Bar dataKey="durationSeconds" fill="#1E293B" radius={[4, 4, 0, 0]} maxBarSize={32} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {/* Per-Level Exact Completion Timestamps Table */}
                  <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                          Completed Level Log &amp; Exact Timestamps (
                          {sortedSelectedLessons.length})
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Exact date and time recorded for each completed level.
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-slate-500 font-medium">Sort:</span>
                        <select
                          value={lessonSort}
                          onChange={(e) => setLessonSort(e.target.value as LessonSortKey)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                        >
                          <option value="recent">Most Recent</option>
                          <option value="slowest">Longest Time</option>
                          <option value="retries">Most Retries</option>
                          <option value="world">Curriculum Order</option>
                        </select>
                      </div>
                    </div>

                    {loadingSelectedDetails ? (
                      <div className="py-10 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                        <Loader2 className="w-4 h-4 animate-spin text-[#B91C1C]" />
                        <span>Loading per-level completion timestamps...</span>
                      </div>
                    ) : sortedSelectedLessons.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 px-4">
                        No completed Coding Lab levels recorded yet for{' '}
                        {selectedReport.learner.fullName}.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                              <th className="py-2.5 px-4">Level</th>
                              <th className="py-2.5 px-3">Stars</th>
                              <th className="py-2.5 px-3">Duration</th>
                              <th className="py-2.5 px-3">Retries</th>
                              <th className="py-2.5 px-4 text-right">Completed At</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {sortedSelectedLessons.map((lesson) => {
                              const ts = formatExactCompletionTimestamp(lesson.lastCompletedAt);
                              return (
                                <tr
                                  key={lesson.levelId}
                                  className="hover:bg-slate-50 dark:hover:bg-slate-900/40"
                                >
                                  <td className="py-2.5 px-4">
                                    <div className="font-semibold text-slate-900 dark:text-white">
                                      {lesson.title}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {formatShortLessonLabel(lesson)} · {lesson.worldName}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 tabular-nums">
                                    <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                                      <Star className="w-3.5 h-3.5 fill-current" />
                                      {lesson.bestStars}/3
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 tabular-nums font-medium text-slate-700 dark:text-slate-300">
                                    {formatDurationSeconds(lesson.durationSeconds)}
                                  </td>
                                  <td className="py-2.5 px-3 tabular-nums text-slate-700 dark:text-slate-300">
                                    {lesson.retries} ({lesson.attempts} runs)
                                  </td>
                                  <td className="py-2.5 px-4 text-right tabular-nums">
                                    <div className="font-semibold text-slate-900 dark:text-white">
                                      {ts.timeLabel}
                                    </div>
                                    <div className="text-[11px] text-slate-500">{ts.dateLabel}</div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default ParentCodingLabPage;
