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
  ArrowUpDown,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  User,
  Users,
} from 'lucide-react';
import {
  fetchStudentCompletedLevelsOnce,
  fetchTutorAssignedLearnersForStudio,
  fetchTutorCodingLabSummarySnapshot,
  subscribeStudentCompletedLevels,
  subscribeTutorCodingLabProgressSummaries,
  type StudioAssignedLearner,
} from '../../services/codingLab/CodingLabGameService';
import {
  buildStudentCodingLabReport,
  filterTutorStudentReports,
  formatDurationSeconds,
  formatExactCompletionTimestamp,
  formatShortLessonLabel,
  summarizeTutorCohort,
  type TutorStudentCategoryFilter,
  type TutorStudentCodingLabReport,
} from '../../lib/tutorCodingLabAnalytics';
import type {
  StudentCodingLabProgressSummary,
  StudentLevelCompletionRecord,
} from '../../../api/_lib/coding-lab-game/types';

interface TutorCodingLabProgressPanelProps {
  isAdmin?: boolean;
  initialAssignedLearners?: StudioAssignedLearner[];
  compactHeader?: boolean;
}

type LessonSortKey = 'recent' | 'slowest' | 'retries' | 'world';

interface LiveIncrementNotice {
  studentId: string;
  studentName: string;
  previousCount: number;
  currentCount: number;
  delta: number;
  levelTitle: string | null;
  completedAtIso: string;
  recordedAtMs: number;
}

export const TutorCodingLabProgressPanel: React.FC<TutorCodingLabProgressPanelProps> = ({
  isAdmin = false,
  initialAssignedLearners,
  compactHeader = false,
}) => {
  const [learners, setLearners] = useState<StudioAssignedLearner[]>(
    () => initialAssignedLearners || []
  );
  const [loadingRoster, setLoadingRoster] = useState<boolean>(
    () => !initialAssignedLearners || initialAssignedLearners.length === 0
  );
  const [loadingSummaries, setLoadingSummaries] = useState<boolean>(true);
  const [refreshingManual, setRefreshingManual] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Live Monitoring Controls (quota-safe: auto-pauses when browser tab is hidden)
  const [liveEnabled, setLiveEnabled] = useState<boolean>(true);
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [isLiveCapped, setIsLiveCapped] = useState<boolean>(false);
  const [lastSyncIso, setLastSyncIso] = useState<string | null>(null);

  // Summary map from Tier 1 (codingLabProgress/{docId}) — zero N+1 subcollection scans
  const [progressByDocId, setProgressByDocId] = useState<
    Map<string, StudentCodingLabProgressSummary>
  >(() => new Map());

  // Lazy single-student detail cache from Tier 2 (codingLabProgress/{docId}/completedLevels)
  const [completedRecordsByDocId, setCompletedRecordsByDocId] = useState<
    Map<string, StudentLevelCompletionRecord[]>
  >(() => new Map());
  const [loadingSelectedDetails, setLoadingSelectedDetails] = useState<boolean>(false);

  // Live delta highlights (`20 -> 21`) when a student finishes a level while tutor is watching
  const prevCountByStudentIdRef = useRef<Map<string, number>>(new Map());
  const hasSeededBaselineRef = useRef<boolean>(false);
  const [liveIncrementsByStudentId, setLiveIncrementsByStudentId] = useState<
    Record<string, LiveIncrementNotice>
  >({});
  const [latestLiveEvent, setLatestLiveEvent] = useState<LiveIncrementNotice | null>(null);

  // Filter & Selection State
  const [categoryFilter, setCategoryFilter] = useState<TutorStudentCategoryFilter>('all');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [lessonSort, setLessonSort] = useState<LessonSortKey>('recent');

  // Track browser tab visibility to pause Firestore listeners automatically in background tabs
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      setIsPageVisible(document.visibilityState !== 'hidden');
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Sync externally passed assigned learners without re-fetching Firestore
  useEffect(() => {
    if (initialAssignedLearners && initialAssignedLearners.length > 0) {
      setLearners(initialAssignedLearners);
      setLoadingRoster(false);
    }
  }, [initialAssignedLearners]);

  // Fetch assigned learners once if not passed from parent
  useEffect(() => {
    if (initialAssignedLearners && initialAssignedLearners.length > 0) return;
    let cancelled = false;
    setLoadingRoster(true);
    fetchTutorAssignedLearnersForStudio({ isAdmin })
      .then((list) => {
        if (cancelled) return;
        setLearners(list);
        setLoadingRoster(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load assigned students right now.'
        );
        setLoadingRoster(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, initialAssignedLearners]);

  // Stable key so listener only re-attaches when actual learner IDs change
  const learnersIdentityKey = useMemo(
    () => learners.map((l) => `${l.id}:${l.uid}`).join('|'),
    [learners]
  );

  // Helper to process incoming summary map & detect live level increments (`20 -> 21`)
  const applySummaryUpdate = useCallback(
    (nextMap: Map<string, StudentCodingLabProgressSummary>, capped: boolean) => {
      setProgressByDocId(nextMap);
      setIsLiveCapped(capped);
      setLastSyncIso(new Date().toISOString());
      setLoadingSummaries(false);
      setErrorMessage(null);

      const nowMs = Date.now();
      const prevMap = prevCountByStudentIdRef.current;

      if (!hasSeededBaselineRef.current) {
        for (const learner of learners) {
          const docId =
            (learner.uid && nextMap.has(learner.uid) ? learner.uid : null) ||
            (learner.id && nextMap.has(learner.id) ? learner.id : null);
          const summary = docId ? nextMap.get(docId) : null;
          const count = Math.max(
            Number(summary?.completedCount || 0),
            Array.isArray(summary?.completedLevelIds) ? summary.completedLevelIds.length : 0
          );
          prevMap.set(learner.id, count);
        }
        hasSeededBaselineRef.current = true;
        return;
      }

      const detectedNotices: LiveIncrementNotice[] = [];
      for (const learner of learners) {
        const docId =
          (learner.uid && nextMap.has(learner.uid) ? learner.uid : null) ||
          (learner.id && nextMap.has(learner.id) ? learner.id : null);
        const summary = docId ? nextMap.get(docId) : null;
        const nextCount = Math.max(
          Number(summary?.completedCount || 0),
          Array.isArray(summary?.completedLevelIds) ? summary.completedLevelIds.length : 0
        );
        const prevCount = prevMap.get(learner.id) ?? 0;

        if (nextCount > prevCount) {
          detectedNotices.push({
            studentId: learner.id,
            studentName: learner.fullName,
            previousCount: prevCount,
            currentCount: nextCount,
            delta: nextCount - prevCount,
            levelTitle: summary?.lastCompletedLevelTitle || null,
            completedAtIso:
              summary?.lastCompletedAt || summary?.updatedAt || new Date().toISOString(),
            recordedAtMs: nowMs,
          });
        }
        prevMap.set(learner.id, nextCount);
      }

      if (detectedNotices.length > 0) {
        setLiveIncrementsByStudentId((prev) => {
          const next = { ...prev };
          for (const notice of detectedNotices) {
            next[notice.studentId] = notice;
          }
          return next;
        });
        setLatestLiveEvent(detectedNotices[detectedNotices.length - 1]);
      }
    },
    [learners]
  );

  // Auto-fade old live pulse badges after 25s
  useEffect(() => {
    const keys = Object.keys(liveIncrementsByStudentId);
    if (keys.length === 0) return;
    const timer = window.setTimeout(() => {
      const cutoff = Date.now() - 25_000;
      setLiveIncrementsByStudentId((prev) => {
        const next: Record<string, LiveIncrementNotice> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.recordedAtMs > cutoff) {
            next[k] = v;
          }
        }
        return next;
      });
    }, 26_000);
    return () => window.clearTimeout(timer);
  }, [liveIncrementsByStudentId]);

  // TIER 1: Quota-safe Cohort Summary Sync (Live `onSnapshot` via batched IN queries, or one-time fetch when paused)
  const isLiveActive = liveEnabled && isPageVisible;

  useEffect(() => {
    if (loadingRoster) return;
    if (learners.length === 0) {
      setProgressByDocId(new Map());
      setLoadingSummaries(false);
      return;
    }

    if (isLiveActive) {
      const unsubscribe = subscribeTutorCodingLabProgressSummaries({
        assignedLearners: learners,
        onUpdate: (mergedMap, capped) => {
          applySummaryUpdate(mergedMap, capped);
        },
        onError: (err) => {
          setErrorMessage(err.message || 'Live monitor paused due to a connection notice.');
          setLoadingSummaries(false);
        },
      });
      return () => unsubscribe();
    }

    // If paused on initial mount and no baseline has been fetched yet, run a single one-time fetch
    if (!hasSeededBaselineRef.current) {
      let cancelled = false;
      fetchTutorCodingLabSummarySnapshot({ assignedLearners: learners })
        .then((map) => {
          if (!cancelled) applySummaryUpdate(map, false);
        })
        .catch((err) => {
          if (!cancelled) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load progress.');
            setLoadingSummaries(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingRoster, learnersIdentityKey, isLiveActive]);

  // Build unified reports combining Tier 1 summaries + Tier 2 cached per-lesson details
  const allReports = useMemo<TutorStudentCodingLabReport[]>(() => {
    const reports = learners.map((learner) => {
      const uid = String(learner.uid || '').trim();
      const id = String(learner.id || '').trim();
      const matchedDocId =
        (uid && progressByDocId.has(uid) ? uid : null) ||
        (id && progressByDocId.has(id) ? id : null);
      const progress = matchedDocId ? progressByDocId.get(matchedDocId) || null : null;
      const effectiveDocId = matchedDocId || uid || id || null;
      const detailsLoaded = Boolean(
        effectiveDocId && completedRecordsByDocId.has(effectiveDocId)
      );
      const completedRecords =
        effectiveDocId && completedRecordsByDocId.has(effectiveDocId)
          ? completedRecordsByDocId.get(effectiveDocId) || []
          : [];

      return buildStudentCodingLabReport({
        learner,
        progress,
        completedRecords,
        detailsLoaded,
        progressDocId: effectiveDocId,
      });
    });

    return reports.sort((a, b) => {
      if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
      if (b.lastCompletedAt && a.lastCompletedAt) {
        return Date.parse(b.lastCompletedAt) - Date.parse(a.lastCompletedAt);
      }
      return a.learner.fullName.localeCompare(b.learner.fullName);
    });
  }, [learners, progressByDocId, completedRecordsByDocId]);

  // Available partner schools for dropdown filter
  const partnerSchools = useMemo(() => {
    const schoolSet = new Map<string, string>();
    for (const r of allReports) {
      if (r.learner.learnerCategory === 'school' && r.learner.schoolName) {
        schoolSet.set(r.learner.schoolId || r.learner.schoolName, r.learner.schoolName);
      }
    }
    return Array.from(schoolSet.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allReports]);

  const filteredReports = useMemo(
    () =>
      filterTutorStudentReports(allReports, {
        category: categoryFilter,
        schoolFilter: categoryFilter === 'private' ? 'all' : schoolFilter,
        searchQuery,
      }),
    [allReports, categoryFilter, schoolFilter, searchQuery]
  );

  // Keep a valid student selected whenever filters change
  useEffect(() => {
    if (filteredReports.length === 0) {
      setSelectedStudentId(null);
      return;
    }
    if (
      !selectedStudentId ||
      !filteredReports.some((r) => r.learner.id === selectedStudentId)
    ) {
      setSelectedStudentId(filteredReports[0].learner.id);
    }
  }, [filteredReports, selectedStudentId]);

  const selectedReport = useMemo(
    () => filteredReports.find((r) => r.learner.id === selectedStudentId) || null,
    [filteredReports, selectedStudentId]
  );

  const selectedProgressDocId = selectedReport?.progressDocId || null;
  const selectedHasSummaryDoc = Boolean(
    selectedProgressDocId && progressByDocId.has(selectedProgressDocId)
  );

  // TIER 2: Lazy Single-Student `completedLevels` Detail Subscription (ONLY for the 1 selected student!)
  useEffect(() => {
    if (!selectedProgressDocId || !selectedHasSummaryDoc) {
      setLoadingSelectedDetails(false);
      return undefined;
    }

    const alreadyCached = completedRecordsByDocId.has(selectedProgressDocId);

    if (isLiveActive) {
      if (!alreadyCached) {
        setLoadingSelectedDetails(true);
      }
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
        onError: () => {
          setLoadingSelectedDetails(false);
        },
      });
      return () => unsub();
    }

    // When live mode is paused, fetch once only if not yet cached in memory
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
    if (learners.length === 0 || refreshingManual) return;
    setRefreshingManual(true);
    try {
      const [summaryMap, selectedRecords] = await Promise.all([
        fetchTutorCodingLabSummarySnapshot({ assignedLearners: learners }),
        selectedProgressDocId && selectedHasSummaryDoc
          ? fetchStudentCompletedLevelsOnce({ progressDocId: selectedProgressDocId })
          : Promise.resolve(null),
      ]);
      applySummaryUpdate(summaryMap, false);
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

  const cohortSummary = useMemo(() => summarizeTutorCohort(filteredReports), [filteredReports]);
  const allCounts = useMemo(() => summarizeTutorCohort(allReports), [allReports]);

  // Chart data: Top 12 students in current filter by completed levels
  const cohortChartData = useMemo(() => {
    return filteredReports.slice(0, 12).map((r) => {
      const firstName = r.learner.fullName.split(/\s+/)[0] || r.learner.fullName;
      return {
        studentId: r.learner.id,
        label: firstName.length > 12 ? `${firstName.slice(0, 11)}…` : firstName,
        fullName: r.learner.fullName,
        completed: r.completedCount,
        avgDurationSec: r.avgDurationSeconds ?? 0,
        avgRetries: r.avgRetriesPerLesson,
        category: r.learner.learnerCategory === 'school' ? 'School' : 'Private',
      };
    });
  }, [filteredReports]);

  // Per-student chart data: latest 12 completed lessons in chronological order
  const selectedLessonChartData = useMemo(() => {
    if (!selectedReport) return [];
    const recent = selectedReport.lessons
      .filter((l) => l.completed)
      .slice(0, 12)
      .reverse();

    return recent.map((l) => ({
      code: formatShortLessonLabel(l),
      title: l.title,
      durationSeconds: l.durationSeconds ?? 0,
      retries: l.retries,
      attempts: l.attempts,
      completedTimeLabel: formatExactCompletionTimestamp(l.lastCompletedAt).fullLabel,
    }));
  }, [selectedReport]);

  const sortedSelectedLessons = useMemo(() => {
    if (!selectedReport) return [];
    const list = selectedReport.lessons.filter((l) => l.completed);
    return [...list].sort((a, b) => {
      if (lessonSort === 'slowest') {
        return (b.durationSeconds ?? -1) - (a.durationSeconds ?? -1);
      }
      if (lessonSort === 'retries') {
        if (b.retries !== a.retries) return b.retries - a.retries;
        return b.attempts - a.attempts;
      }
      if (lessonSort === 'world') {
        if (a.worldNumber !== b.worldNumber) return a.worldNumber - b.worldNumber;
        if (a.chapterNumber !== b.chapterNumber) return a.chapterNumber - b.chapterNumber;
        return a.levelNumber - b.levelNumber;
      }
      // 'recent' default — most recent exact completion timestamp first
      const tA = a.lastCompletedAt ? Date.parse(a.lastCompletedAt) : 0;
      const tB = b.lastCompletedAt ? Date.parse(b.lastCompletedAt) : 0;
      if (tB !== tA) return tB - tA;
      if (b.worldNumber !== a.worldNumber) return b.worldNumber - a.worldNumber;
      return b.levelNumber - a.levelNumber;
    });
  }, [selectedReport, lessonSort]);

  const isLoadingInitial = loadingRoster || (loadingSummaries && progressByDocId.size === 0);
  const lastSyncFormatted = formatExactCompletionTimestamp(lastSyncIso);

  return (
    <div className="space-y-6">
      {/* Header + Live Exam-Style Monitoring Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          {!compactHeader && (
            <div className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
              Live Coding Lab Monitor
            </div>
          )}
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Assigned Students Progress &amp; Completion Log
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Watch level counts auto-update in real time as learners pass levels, inspect exact
            completion timestamps, and compare lesson speed and retries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Live Status Indicator */}
          <div
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-bold whitespace-nowrap ${
              isLiveActive
                ? 'bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900/60 text-[#B91C1C] dark:text-red-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isLiveActive ? 'bg-[#B91C1C] animate-pulse' : 'bg-slate-400'
              }`}
            />
            <span>
              {isLiveActive
                ? 'Live Sync Active'
                : !isPageVisible
                  ? 'Paused (Background Tab)'
                  : 'Live Sync Paused'}
            </span>
            {lastSyncIso && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline">
                · {lastSyncFormatted.timeLabel}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setLiveEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              liveEnabled
                ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                : 'bg-[#B91C1C] hover:bg-[#991B1B] border-[#B91C1C] text-white'
            }`}
          >
            {liveEnabled ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>Pause Live</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Resume Live</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshingManual || loadingRoster}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingManual ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live Increment Toast Banner (Shows immediately when a student advances 20 -> 21) */}
      {latestLiveEvent && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100">
            <Radio className="w-4 h-4 text-[#B91C1C] dark:text-red-400 shrink-0" />
            <span>
              <strong>{latestLiveEvent.studentName}</strong> just moved from{' '}
              <span className="font-bold tabular-nums">{latestLiveEvent.previousCount}</span> to{' '}
              <span className="font-extrabold text-[#B91C1C] dark:text-red-400 tabular-nums">
                {latestLiveEvent.currentCount} levels
              </span>
              {latestLiveEvent.levelTitle ? ` (${latestLiveEvent.levelTitle})` : ''} at{' '}
              <strong className="tabular-nums">
                {formatExactCompletionTimestamp(latestLiveEvent.completedAtIso).timeLabel}
              </strong>
              .
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedStudentId(latestLiveEvent.studentId)}
            className="text-xs font-bold text-[#B91C1C] dark:text-red-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            Inspect student
          </button>
        </div>
      )}

      {isLiveCapped && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
          Live auto-sync is tracking the first 90 student records to keep database usage fast and
          within daily quota limits; click <strong>Refresh</strong> anytime to pull updates for the
          full directory.
        </div>
      )}

      {errorMessage && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs font-semibold text-[#B91C1C] dark:text-red-300">
          {errorMessage}
        </div>
      )}

      {/* Filter Bar: All / School / Private + Partner School + Search */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter students by enrollment type"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
        >
          {(
            [
              { id: 'all', label: `All Students (${allCounts.totalStudents})` },
              { id: 'school', label: `School Students (${allCounts.schoolStudentsCount})` },
              {
                id: 'private',
                label: `Private / Individual (${allCounts.privateStudentsCount})`,
              },
            ] as const
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setCategoryFilter(tab.id);
                  if (tab.id === 'private') setSchoolFilter('all');
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#B91C1C] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 lg:max-w-lg">
          {categoryFilter !== 'private' && partnerSchools.length > 0 && (
            <select
              aria-label="Filter by partner school"
              value={schoolFilter}
              onChange={(e) => setSchoolFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#B91C1C]"
            >
              <option value="all">All Partner Schools</option>
              {partnerSchools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student, class, or school..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#B91C1C]"
            />
          </div>
        </div>
      </div>

      {/* Hairline-Divided KPI Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <div className="p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Shown Students
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {cohortSummary.totalStudents}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {cohortSummary.schoolStudentsCount} school · {cohortSummary.privateStudentsCount}{' '}
            private
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Active in Coding Lab
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {cohortSummary.activeStudentsCount}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {cohortSummary.totalStudents > 0
              ? `${Math.round((cohortSummary.activeStudentsCount / cohortSummary.totalStudents) * 100)}% started`
              : 'No learners yet'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Levels Done
          </div>
          <div className="mt-1 text-2xl font-extrabold text-[#B91C1C] dark:text-red-400 tabular-nums">
            {cohortSummary.totalLevelsCleared}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Avg {cohortSummary.avgLevelsCompleted} per student
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Avg Speed / Lesson
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {formatDurationSeconds(cohortSummary.avgDurationSeconds)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Timed passing runs
          </div>
        </div>

        <div className="p-4 col-span-2 md:col-span-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Avg Retries / Lesson
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {cohortSummary.avgRetriesPerLesson}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Attempts before pass
          </div>
        </div>
      </div>

      {isLoadingInitial ? (
        <div className="py-16 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
          <Loader2 className="w-6 h-6 animate-spin text-[#B91C1C]" />
          <p className="text-xs font-semibold">Connecting to live student Coding Lab progress...</p>
        </div>
      ) : filteredReports.length === 0 ? (
        <div className="py-14 px-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-2">
          <Users className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            No matching assigned students found
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {allReports.length === 0
              ? 'No learners are currently attached to your tutor account. Once students are assigned to you, their live Coding Lab progress will appear here.'
              : 'Try adjusting your school/private filter or clearing your search query.'}
          </p>
        </div>
      ) : (
        <>
          {/* Cohort Comparison Bar Chart */}
          {cohortChartData.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#B91C1C] dark:text-red-400" />
                    <span>Live Levels Completed by Student</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click any student bar to open their exact completion timestamps, speed, and
                    retries below.
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Showing top {cohortChartData.length} of {filteredReports.length}
                </span>
              </div>

              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={cohortChartData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748B', fontWeight: 600 }}
                      axisLine={{ stroke: '#CBD5E1' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                      formatter={(value: unknown, _name: unknown, item: any) => [
                        `${value} levels completed`,
                        `${item?.payload?.fullName || ''} (${item?.payload?.category || ''})`,
                      ]}
                    />
                    <Bar
                      dataKey="completed"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={44}
                      onClick={(entry: any) => {
                        if (entry?.studentId) {
                          setSelectedStudentId(String(entry.studentId));
                        }
                      }}
                      className="cursor-pointer"
                    >
                      {cohortChartData.map((entry) => (
                        <Cell
                          key={entry.studentId}
                          fill={entry.studentId === selectedStudentId ? '#B91C1C' : '#334155'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* Master-Detail Grid: Student Roster (Left) + Selected Student Audit Panel (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column: Attached Students Live Roster */}
            <aside className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Students ({filteredReports.length})
                </h3>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Levels · Last Time
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
                {filteredReports.map((report) => {
                  const isSelected = report.learner.id === selectedStudentId;
                  const livePulse = liveIncrementsByStudentId[report.learner.id];
                  const latestTime = formatExactCompletionTimestamp(report.lastCompletedAt, {
                    includeSeconds: true,
                  });

                  return (
                    <button
                      key={report.learner.id}
                      type="button"
                      onClick={() => setSelectedStudentId(report.learner.id)}
                      className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'bg-slate-100 dark:bg-slate-800/90 border-l-4 border-l-[#B91C1C]'
                          : livePulse
                            ? 'bg-red-50/50 dark:bg-red-950/20 hover:bg-red-50 dark:hover:bg-red-950/30 border-l-4 border-l-[#B91C1C]/60'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 border-l-4 border-l-transparent'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {report.learner.fullName}
                          </span>
                          {livePulse && (
                            <span className="text-[10px] font-extrabold text-[#B91C1C] dark:text-red-400 tabular-nums shrink-0">
                              +{livePulse.delta} live
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            {report.learner.learnerCategory === 'school' ? (
                              <Building2 className="w-3 h-3 shrink-0" />
                            ) : (
                              <User className="w-3 h-3 shrink-0" />
                            )}
                            <span className="truncate max-w-[140px]">
                              {report.learner.learnerCategory === 'school'
                                ? report.learner.schoolName
                                : 'Private / Individual'}
                            </span>
                          </span>
                          <span>· {report.learner.className}</span>
                        </div>
                        {report.lastCompletedAt && (
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                            Last done: {latestTime.fullLabel}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0 space-y-0.5">
                        <div
                          className={`text-base font-extrabold tabular-nums ${
                            report.completedCount > 0
                              ? 'text-[#B91C1C] dark:text-red-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {report.completedCount}
                        </div>
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {report.completedCount === 1 ? 'level' : 'levels'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Right Column: Selected Student Deep Breakdown */}
            <div className="lg:col-span-8 space-y-5">
              {selectedReport && (
                <>
                  {/* Student Overview Header + Metrics */}
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                            {selectedReport.learner.fullName}
                          </h3>
                          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                            ·{' '}
                            {selectedReport.learner.learnerCategory === 'school'
                              ? `School Student (${selectedReport.learner.schoolName})`
                              : 'Private / Individual Student'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                          <span>Class: {selectedReport.learner.className}</span>
                          <span>· Program: {selectedReport.learner.programName}</span>
                          <span>· World {selectedReport.currentWorldNumber}</span>
                        </div>
                      </div>

                      <div className="text-left sm:text-right">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Latest Completed Level
                        </div>
                        {selectedReport.lastCompletedAt ? (
                          <div className="text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                            {formatExactCompletionTimestamp(selectedReport.lastCompletedAt).fullLabel}
                            {selectedReport.lastCompletedLevelTitle
                              ? ` · ${selectedReport.lastCompletedLevelTitle}`
                              : ''}
                          </div>
                        ) : (
                          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                            No completed levels recorded yet
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          Levels Completed
                        </div>
                        <div className="mt-1 text-xl font-extrabold text-[#B91C1C] dark:text-red-400 tabular-nums">
                          {selectedReport.completedCount}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedReport.totalXp.toLocaleString()} XP · {selectedReport.totalStars}{' '}
                          stars
                        </div>
                      </div>

                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          Avg Completion Speed
                        </div>
                        <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                          {formatDurationSeconds(selectedReport.avgDurationSeconds)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Fastest: {formatDurationSeconds(selectedReport.fastestDurationSeconds)}
                        </div>
                      </div>

                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          Total Retries
                        </div>
                        <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                          {selectedReport.totalRetries}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Avg {selectedReport.avgRetriesPerLesson} / lesson
                        </div>
                      </div>

                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          First-Try Clear Rate
                        </div>
                        <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                          {selectedReport.firstTryPassRate !== null
                            ? `${selectedReport.firstTryPassRate}%`
                            : '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedReport.totalAttempts} total runs
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Completed Levels Exact Timestamp & Verification Log */}
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-[#B91C1C] dark:text-red-400" />
                          <span>
                            Completed Levels &amp; Exact Completion Times (
                            {sortedSelectedLessons.length})
                          </span>
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Exact date and time (down to the second) each level was passed so you can
                          verify student work accurately.
                        </p>
                      </div>

                      <div className="inline-flex items-center gap-1.5">
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                        <select
                          aria-label="Sort completed lessons"
                          value={lessonSort}
                          onChange={(e) => setLessonSort(e.target.value as LessonSortKey)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#B91C1C]"
                        >
                          <option value="recent">Most Recent First</option>
                          <option value="slowest">Slowest First</option>
                          <option value="retries">Most Retries First</option>
                          <option value="world">World / Level Order</option>
                        </select>
                      </div>
                    </div>

                    {loadingSelectedDetails ? (
                      <div className="py-10 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-[#B91C1C]" />
                        <span>Loading per-level completion timestamps...</span>
                      </div>
                    ) : sortedSelectedLessons.length === 0 ? (
                      <div className="py-10 px-5 text-center text-xs text-slate-500 dark:text-slate-400">
                        {selectedReport.learner.fullName} has not completed any Coding Lab levels
                        yet. As soon as they finish a level, it will appear here automatically.
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            <tr>
                              <th className="px-4 py-2.5">Level</th>
                              <th className="px-4 py-2.5">Completed Date &amp; Exact Time</th>
                              <th className="px-4 py-2.5">Speed</th>
                              <th className="px-4 py-2.5">Retries</th>
                              <th className="px-4 py-2.5 text-right">Stars</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {sortedSelectedLessons.map((lesson) => {
                              const completedTs = formatExactCompletionTimestamp(
                                lesson.lastCompletedAt,
                                { includeSeconds: true }
                              );
                              const firstTs =
                                lesson.firstCompletedAt &&
                                lesson.lastCompletedAt &&
                                lesson.firstCompletedAt !== lesson.lastCompletedAt
                                  ? formatExactCompletionTimestamp(lesson.firstCompletedAt, {
                                      includeSeconds: false,
                                    })
                                  : null;

                              return (
                                <tr
                                  key={lesson.levelId}
                                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                >
                                  <td className="px-4 py-3">
                                    <div className="font-bold text-slate-900 dark:text-white">
                                      {lesson.title}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      World {lesson.worldNumber} · Ch {lesson.chapterNumber} · Lv{' '}
                                      {lesson.levelNumber}
                                    </div>
                                  </td>

                                  <td className="px-4 py-3 whitespace-nowrap">
                                    {lesson.lastCompletedAt ? (
                                      <div className="space-y-0.5">
                                        <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                                          {completedTs.dateLabel} ·{' '}
                                          <span className="text-[#B91C1C] dark:text-red-400">
                                            {completedTs.timeLabel}
                                          </span>
                                        </div>
                                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                          {completedTs.relativeLabel || 'Recorded timestamp'}
                                          {firstTs ? ` · First cleared ${firstTs.fullLabel}` : ''}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">Historical (no time)</span>
                                    )}
                                  </td>

                                  <td className="px-4 py-3 whitespace-nowrap font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                                    {formatDurationSeconds(lesson.durationSeconds)}
                                  </td>

                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <span
                                      className={`font-bold tabular-nums ${
                                        lesson.retries >= 3
                                          ? 'text-[#B91C1C] dark:text-red-400'
                                          : 'text-slate-700 dark:text-slate-300'
                                      }`}
                                    >
                                      {lesson.retries === 0
                                        ? '0 (1st try)'
                                        : `${lesson.retries} ${lesson.retries === 1 ? 'retry' : 'retries'}`}
                                    </span>
                                  </td>

                                  <td className="px-4 py-3 whitespace-nowrap text-right">
                                    <div className="inline-flex items-center gap-0.5">
                                      {[1, 2, 3].map((n) => (
                                        <Star
                                          key={n}
                                          className={`w-3.5 h-3.5 ${
                                            n <= lesson.bestStars
                                              ? 'text-[#B91C1C] fill-[#B91C1C] dark:text-red-400 dark:fill-red-400'
                                              : 'text-slate-200 dark:text-slate-700'
                                          }`}
                                        />
                                      ))}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* Two Side-by-Side Per-Student Bar Charts: Completion Speed + Retries */}
                  {selectedLessonChartData.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-[#B91C1C] dark:text-red-400" />
                            <span>Completion Speed (Seconds)</span>
                          </h4>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Recent {selectedLessonChartData.length}
                          </span>
                        </div>

                        <div className="h-48 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={selectedLessonChartData}
                              margin={{ top: 8, right: 8, left: -16, bottom: 2 }}
                            >
                              <CartesianGrid
                                strokeDasharray="3 3"
                                stroke="#E2E8F0"
                                vertical={false}
                              />
                              <XAxis
                                dataKey="code"
                                tick={{ fontSize: 10, fill: '#64748B', fontWeight: 600 }}
                                axisLine={{ stroke: '#CBD5E1' }}
                                tickLine={false}
                              />
                              <YAxis
                                allowDecimals={false}
                                tick={{ fontSize: 10, fill: '#64748B' }}
                                axisLine={false}
                                tickLine={false}
                              />
                              <Tooltip
                                cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                                contentStyle={{
                                  backgroundColor: '#0F172A',
                                  border: '1px solid #334155',
                                  borderRadius: '8px',
                                  fontSize: '12px',
                                  color: '#F8FAFC',
                                }}
                                formatter={(value: unknown, _name: unknown, item: any) => [
                                  formatDurationSeconds(Number(value)),
                                  `${item?.payload?.title || ''} (${item?.payload?.completedTimeLabel || ''})`,
                                ]}
                              />
                              <Bar
                                dataKey="durationSeconds"
                                fill="#0F172A"
                                radius={[5, 5, 0, 0]}
                                maxBarSize={32}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </section>

                      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                            <RotateCcw className="w-3.5 h-3.5 text-[#B91C1C] dark:text-red-400" />
                            <span>Retries per Lesson</span>
                          </h4>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Recent {selectedLessonChartData.length}
                          </span>
                        </div>

                        <div className="h-48 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={selectedLessonChartData}
                              margin={{ top: 8, right: 8, left: -16, bottom: 2 }}
                            >
                              <CartesianGrid
                                strokeDasharray="3 3"
                                stroke="#E2E8F0"
                                vertical={false}
                              />
                              <XAxis
                                dataKey="code"
                                tick={{ fontSize: 10, fill: '#64748B', fontWeight: 600 }}
                                axisLine={{ stroke: '#CBD5E1' }}
                                tickLine={false}
                              />
                              <YAxis
                                allowDecimals={false}
                                tick={{ fontSize: 10, fill: '#64748B' }}
                                axisLine={false}
                                tickLine={false}
                              />
                              <Tooltip
                                cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                                contentStyle={{
                                  backgroundColor: '#0F172A',
                                  border: '1px solid #334155',
                                  borderRadius: '8px',
                                  fontSize: '12px',
                                  color: '#F8FAFC',
                                }}
                                formatter={(value: unknown, _name: unknown, item: any) => [
                                  `${value} ${Number(value) === 1 ? 'retry' : 'retries'}`,
                                  item?.payload?.title || '',
                                ]}
                              />
                              <Bar
                                dataKey="retries"
                                fill="#B91C1C"
                                radius={[5, 5, 0, 0]}
                                maxBarSize={32}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </section>
                    </div>
                  )}

                  {/* 10-World Progress Grid */}
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Progress Across All 10 Coding Lab Worlds
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {selectedReport.worldProgress.map((wp) => (
                        <div key={wp.worldNumber} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                              W{wp.worldNumber} · {wp.worldName}
                            </span>
                            <span className="font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {wp.completedCount}/{wp.totalPublished}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#B91C1C] transition-all duration-300"
                              style={{ width: `${Math.min(100, wp.percent)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
