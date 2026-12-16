import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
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
  Activity,
  Award,
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  Loader2,
  RefreshCw,
  Search,
  Star,
  TrendingUp,
  User,
  Users,
} from 'lucide-react';
import {
  fetchAdminSystemCodingLabSnapshot,
  fetchStudentCompletedLevelsOnce,
  type AdminSystemCodingLabSnapshot,
} from '../../services/codingLab/CodingLabGameService';
import {
  computeAdminMonthlyCodingLabAnalytics,
  filterAdminCodingLabReports,
  getHighestLevelForReport,
  getRecentMonthOptions,
  type AdminCodingLabAudienceFilter,
  type AdminCodingLabReportRecord,
  type AdminCodingLabSegment,
} from '../../lib/adminCodingLabAnalytics';
import {
  buildStudentCodingLabReport,
  formatDurationSeconds,
  formatExactCompletionTimestamp,
  formatShortLessonLabel,
} from '../../lib/tutorCodingLabAnalytics';
import type { StudentLevelCompletionRecord } from '../../../api/_lib/coding-lab-game/types';

const SEGMENT_LABELS: Record<AdminCodingLabSegment, string> = {
  school: 'School',
  private_individual: 'Individual Private',
  private_parent: 'Parent-Linked Private',
};

const AUDIENCE_TABS: Array<{ id: AdminCodingLabAudienceFilter; label: string }> = [
  { id: 'all', label: 'All Users' },
  { id: 'school', label: 'School Learners' },
  { id: 'private_all', label: 'All Private' },
  { id: 'private_individual', label: 'Individual Private' },
  { id: 'private_parent', label: 'Parent-Linked Private' },
];

export const AdminCodingLabAnalyticsPanel: React.FC = () => {
  const monthOptions = useMemo(() => getRecentMonthOptions(12), []);
  const [selectedMonth, setSelectedMonth] = useState<string>(
    () => monthOptions[0]?.monthKey || new Date().toISOString().slice(0, 7)
  );
  const [audienceFilter, setAudienceFilter] = useState<AdminCodingLabAudienceFilter>('all');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [snapshot, setSnapshot] = useState<AdminSystemCodingLabSnapshot>({
    records: [],
    gameRuns: [],
    schools: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [selectedLearnerId, setSelectedLearnerId] = useState<string | null>(null);
  const [completedRecordsByDocId, setCompletedRecordsByDocId] = useState<
    Map<string, StudentLevelCompletionRecord[]>
  >(() => new Map());
  const [loadingSelectedDetails, setLoadingSelectedDetails] = useState(false);
  const [lessonSort, setLessonSort] = useState<'recent' | 'slowest' | 'retries' | 'world'>('recent');

  const loadSnapshot = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAdminSystemCodingLabSnapshot();
      setSnapshot(data);
      setLastSyncedAt(new Date().toISOString());
    } catch {
      setErrorMsg('Unable to load system-wide Coding Lab analytics right now.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot(false);
  }, [loadSnapshot]);

  const filteredRecords = useMemo(
    () =>
      filterAdminCodingLabReports(snapshot.records, {
        audience: audienceFilter,
        schoolFilter:
          audienceFilter === 'private_all' ||
          audienceFilter === 'private_individual' ||
          audienceFilter === 'private_parent'
            ? 'all'
            : schoolFilter,
        searchQuery,
      }),
    [snapshot.records, audienceFilter, schoolFilter, searchQuery]
  );

  const analytics = useMemo(
    () =>
      computeAdminMonthlyCodingLabAnalytics({
        records: filteredRecords,
        gameRuns: snapshot.gameRuns,
        monthKey: selectedMonth,
      }),
    [filteredRecords, snapshot.gameRuns, selectedMonth]
  );

  // Audience tab counts across all records for quick orientation
  const tabCounts = useMemo(() => {
    let school = 0;
    let privateInd = 0;
    let privateParent = 0;
    for (const r of snapshot.records) {
      if (r.segment === 'school') school += 1;
      else if (r.segment === 'private_individual') privateInd += 1;
      else privateParent += 1;
    }
    return {
      all: snapshot.records.length,
      school,
      private_all: privateInd + privateParent,
      private_individual: privateInd,
      private_parent: privateParent,
    };
  }, [snapshot.records]);

  useEffect(() => {
    if (filteredRecords.length === 0) {
      setSelectedLearnerId(null);
      return;
    }
    if (!selectedLearnerId || !filteredRecords.some((r) => r.report.learner.id === selectedLearnerId)) {
      setSelectedLearnerId(filteredRecords[0].report.learner.id);
    }
  }, [filteredRecords, selectedLearnerId]);

  const selectedRecord = useMemo<AdminCodingLabReportRecord | null>(
    () => filteredRecords.find((r) => r.report.learner.id === selectedLearnerId) || null,
    [filteredRecords, selectedLearnerId]
  );

  const selectedProgressDocId = selectedRecord?.report.progressDocId || null;

  // Lazy load Tier 2 `completedLevels` ONLY when the admin clicks a specific learner
  useEffect(() => {
    if (!selectedRecord || !selectedProgressDocId || !selectedRecord.report.hasActivity) {
      setLoadingSelectedDetails(false);
      return undefined;
    }
    if (completedRecordsByDocId.has(selectedProgressDocId)) {
      return undefined;
    }

    let cancelled = false;
    setLoadingSelectedDetails(true);
    fetchStudentCompletedLevelsOnce({ progressDocId: selectedProgressDocId })
      .then((recs) => {
        if (cancelled) return;
        setCompletedRecordsByDocId((prev) => {
          const next = new Map(prev);
          next.set(selectedProgressDocId, recs);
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
  }, [selectedRecord, selectedProgressDocId, completedRecordsByDocId]);

  const hydratedSelectedReport = useMemo(() => {
    if (!selectedRecord) return null;
    const progressDocId = selectedRecord.report.progressDocId;
    if (!progressDocId || !completedRecordsByDocId.has(progressDocId)) {
      return selectedRecord.report;
    }
    const completedRecords = completedRecordsByDocId.get(progressDocId) || [];
    return buildStudentCodingLabReport({
      learner: selectedRecord.report.learner,
      progress: {
        studentUid: progressDocId,
        curriculumVersion: 'v2',
        totalXp: selectedRecord.report.totalXp,
        completedCount: selectedRecord.report.completedCount,
        masteredCount: selectedRecord.report.masteredCount,
        completedLevelIds: [],
        masteredConcepts: [],
        unlockedWorlds: Array.from(
          { length: Math.max(1, selectedRecord.report.currentWorldNumber) },
          (_, i) => i + 1
        ),
        currentWorldNumber: selectedRecord.report.currentWorldNumber,
        selectedHero: 'explorer_bot',
        activeLearningPathIds: [],
        totalAttempts: selectedRecord.report.totalAttempts,
        totalRetries: selectedRecord.report.totalRetries,
      },
      completedRecords,
      detailsLoaded: true,
      progressDocId,
    });
  }, [selectedRecord, completedRecordsByDocId]);

  const sortedSelectedLessons = useMemo(() => {
    if (!hydratedSelectedReport) return [];
    const list = hydratedSelectedReport.lessons.filter((l) => l.completed);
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
  }, [hydratedSelectedReport, lessonSort]);

  if (loading) {
    return (
      <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 py-14 flex items-center justify-center gap-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300">
        <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
        <span>Loading system-wide Coding Lab analytics across all learners...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Control Strip: Audience Filter, Month Picker, School Dropdown, Search */}
      <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#B91C1C]" />
              <span>System-Wide Coding Lab Oversight &amp; Monthly Analytics</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Unified visibility across partner schools, individual private accounts, and
              parent-linked learners.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {lastSyncedAt && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums mr-1">
                Updated {formatExactCompletionTimestamp(lastSyncedAt).timeLabel}
              </span>
            )}
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <select
                aria-label="Select analytics month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none"
              >
                {monthOptions.map((m) => (
                  <option key={m.monthKey} value={m.monthKey} className="dark:bg-slate-900">
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void loadSnapshot(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Audience Filter Tabs & Search/School Inputs */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {AUDIENCE_TABS.map((tab) => {
              const active = audienceFilter === tab.id;
              const count = tabCounts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAudienceFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#B91C1C] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(audienceFilter === 'all' || audienceFilter === 'school') &&
              snapshot.schools.length > 0 && (
                <select
                  aria-label="Filter by partner school"
                  value={schoolFilter}
                  onChange={(e) => setSchoolFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <option value="all">All Partner Schools</option>
                  {snapshot.schools.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}

            <div className="relative min-w-[210px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search learner, school, parent..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#B91C1C]"
              />
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs font-semibold text-amber-800 dark:text-amber-200">
          {errorMsg}
        </div>
      )}

      {/* Executive KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Users in Scope</span>
            <Users className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {analytics.totalLearners}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {analytics.allTimeActiveLearners} active all-time
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Uses ({analytics.monthKey})</span>
            <Activity className="w-4 h-4 text-[#B91C1C]" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {analytics.monthlyUsageCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {analytics.monthlyPassedRunsCount} passed runs recorded
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Monthly Active Learners</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {analytics.monthlyActiveLearnersCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Unique users in {analytics.monthLabel}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Highest Level Reached</span>
            <Award className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {analytics.highestLevelReached
              ? `Level ${analytics.highestLevelReached.globalLevelNumber}`
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
            {analytics.highestLevelReached
              ? `W${analytics.highestLevelReached.worldNumber} · ${analytics.highestLevelReached.learnerName}`
              : 'No completed levels yet'}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Levels Cleared Total</span>
            <CheckCircle2 className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {analytics.totalLevelsCleared}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Avg {formatDurationSeconds(analytics.avgDurationSeconds)} · {analytics.avgRetriesPerLesson}{' '}
            retries
          </div>
        </div>
      </div>

      {/* Charts Row: Daily Usage in Month + Cohort Comparison + World Progression */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Monthly Daily Usage Chart */}
        <div className="lg:col-span-7 rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Coding Lab Usage — {analytics.monthLabel}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily Coding Lab runs and unique active learners throughout the selected month.
              </p>
            </div>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={analytics.dailyActivitySeries}
                margin={{ top: 6, right: 10, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="dayLabel" tick={{ fontSize: 10, fill: '#64748B' }} interval={2} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748B' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1E293B',
                    borderRadius: '8px',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                  labelFormatter={(_label: unknown, payload: any) =>
                    payload?.[0]?.payload?.dateKey || ''
                  }
                />
                <Area
                  type="monotone"
                  dataKey="runs"
                  name="Total Uses / Runs"
                  stroke="#B91C1C"
                  fill="#B91C1C"
                  fillOpacity={0.14}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="activeLearners"
                  name="Unique Active Users"
                  stroke="#1E293B"
                  fill="#1E293B"
                  fillOpacity={0.08}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Segment Breakdown & Highest Level Reached */}
        <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Cohort Comparison by User Segment
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Levels cleared and highest level reached across School, Individual, and Parent-Linked
              tracks.
            </p>
          </div>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.segmentBreakdown}
                margin={{ top: 6, right: 10, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748B' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748B' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1E293B',
                    borderRadius: '8px',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="levelsCleared" name="Levels Cleared" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {analytics.segmentBreakdown.map((seg) => (
                    <Cell
                      key={seg.segment}
                      fill={
                        seg.segment === 'school'
                          ? '#1E293B'
                          : seg.segment === 'private_individual'
                            ? '#B91C1C'
                            : '#475569'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
            {analytics.segmentBreakdown.map((seg) => (
              <div key={seg.segment}>
                <div className="text-[11px] text-slate-500 truncate">{seg.label}</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {seg.learnersCount} users
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  Top: {seg.highestGlobalLevel > 0 ? `Lvl ${seg.highestGlobalLevel}` : '—'}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* World Distribution Bar */}
      <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Curriculum World Progression Across Cohort
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aggregate completed levels and active learners across Worlds 1–10.
            </p>
          </div>
        </div>
        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={analytics.worldDistribution}
              margin={{ top: 6, right: 10, left: 0, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="worldNumber"
                tickFormatter={(v) => `W${v}`}
                tick={{ fontSize: 11, fill: '#64748B' }}
              />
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
                  `${value} level completions (${props?.payload?.learnersReached ?? 0} users)`,
                  props?.payload?.worldName || 'World',
                ]}
              />
              <Bar dataKey="levelsCompletedSum" fill="#1E293B" radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Master-Detail Learner Roster & Individual Timestamp Drilldown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* System User Roster */}
        <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              All Users ({filteredRecords.length})
            </h3>
            <span className="text-[11px] text-slate-500">Click row for lesson times</span>
          </div>

          {filteredRecords.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-slate-500">
              No Coding Lab users match your selected audience or search filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
              {filteredRecords.map((rec) => {
                const rep = rec.report;
                const active = rep.learner.id === selectedLearnerId;
                const highest = getHighestLevelForReport(rep);
                return (
                  <button
                    key={rep.learner.id}
                    type="button"
                    onClick={() => setSelectedLearnerId(rep.learner.id)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                      active
                        ? 'bg-red-50/70 dark:bg-red-950/20'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {rep.learner.fullName}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {rec.segment === 'school' ? (
                          <Building2 className="w-3 h-3 shrink-0" />
                        ) : (
                          <User className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">
                          {SEGMENT_LABELS[rec.segment]} ·{' '}
                          {rec.segment === 'school'
                            ? `${rep.learner.schoolName} (${rep.learner.className})`
                            : rec.parentName
                              ? `Parent: ${rec.parentName}`
                              : rep.learner.className}
                        </span>
                      </div>
                      {rep.lastActiveAt && (
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          Last active: {formatExactCompletionTimestamp(rep.lastActiveAt).fullLabel}
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {rep.completedCount} lvls
                      </div>
                      <div className="text-[11px] text-[#B91C1C] font-semibold">
                        {highest ? `Top: Lvl ${highest.globalLevelNumber}` : 'No runs'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Single-User Drilldown */}
        <div className="lg:col-span-7 space-y-5">
          {selectedRecord && hydratedSelectedReport ? (
            <>
              <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <Code2 className="w-4 h-4 text-[#B91C1C]" />
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {hydratedSelectedReport.learner.fullName}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {SEGMENT_LABELS[selectedRecord.segment]} ·{' '}
                      {hydratedSelectedReport.learner.schoolName} ·{' '}
                      {hydratedSelectedReport.learner.className}
                      {selectedRecord.email ? ` · ${selectedRecord.email}` : ''}
                    </p>
                    {selectedRecord.parentName && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Linked Guardian: {selectedRecord.parentName}{' '}
                        {selectedRecord.parentEmail ? `(${selectedRecord.parentEmail})` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-4 text-xs tabular-nums shrink-0">
                    <div>
                      <span className="text-slate-500">Cleared:</span>{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {hydratedSelectedReport.completedCount}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">XP:</span>{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {hydratedSelectedReport.totalXp}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Avg Speed:</span>{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {formatDurationSeconds(hydratedSelectedReport.avgDurationSeconds)}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* World Progression */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {hydratedSelectedReport.worldProgress
                    .filter((w) => w.worldNumber <= 6 || w.unlocked || w.completedCount > 0)
                    .map((wp) => (
                      <div
                        key={wp.worldNumber}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
                      >
                        <div className="flex items-center justify-between text-xs font-semibold mb-1">
                          <span className="truncate text-slate-800 dark:text-slate-200">
                            W{wp.worldNumber}: {wp.worldName}
                          </span>
                          <span className="tabular-nums text-slate-600 dark:text-slate-300">
                            {wp.completedCount}/{wp.totalPublished}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-[#B91C1C]"
                            style={{ width: `${Math.min(100, wp.percent)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {/* Per-Lesson Exact Completion Timestamps Table */}
              <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-slate-500" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Completed Levels &amp; Exact Timestamps ({sortedSelectedLessons.length})
                    </h4>
                  </div>
                  <select
                    value={lessonSort}
                    onChange={(e) => setLessonSort(e.target.value as any)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <option value="recent">Most Recent</option>
                    <option value="slowest">Longest Time</option>
                    <option value="retries">Most Retries</option>
                    <option value="world">Curriculum Order</option>
                  </select>
                </div>

                {loadingSelectedDetails ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-[#B91C1C]" />
                    <span>Loading lesson completion timestamps...</span>
                  </div>
                ) : sortedSelectedLessons.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 px-4">
                    No completed levels recorded yet for {hydratedSelectedReport.learner.fullName}.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[380px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          <th className="py-2 px-4">Level</th>
                          <th className="py-2 px-3">Stars</th>
                          <th className="py-2 px-3">Duration</th>
                          <th className="py-2 px-3">Retries</th>
                          <th className="py-2 px-4 text-right">Completed At</th>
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
                              <td className="py-2 px-4">
                                <div className="font-semibold text-slate-900 dark:text-white">
                                  {lesson.title}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {formatShortLessonLabel(lesson)} · {lesson.worldName}
                                </div>
                              </td>
                              <td className="py-2 px-3 tabular-nums">
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                                  <Star className="w-3 h-3 fill-current" />
                                  {lesson.bestStars}/3
                                </span>
                              </td>
                              <td className="py-2 px-3 tabular-nums">
                                {formatDurationSeconds(lesson.durationSeconds)}
                              </td>
                              <td className="py-2 px-3 tabular-nums">
                                {lesson.retries} ({lesson.attempts})
                              </td>
                              <td className="py-2 px-4 text-right tabular-nums">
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
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 py-14 text-center text-xs text-slate-500">
              Select a user from the roster to inspect their Coding Lab progress.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
