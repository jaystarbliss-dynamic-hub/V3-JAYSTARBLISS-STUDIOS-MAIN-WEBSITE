import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, ChevronDown, Gamepad2, Layers, RefreshCw, Search, Trophy, User } from 'lucide-react';
import {
  ARCADE_GAME_CATALOG,
  ARCADE_GAME_BY_ID,
  type ArcadeCategoryName,
  type ArcadeGameId,
  type ArcadeGameLeaderboardEntry,
  type ArcadeLeaderboardPeriod,
  type GlobalLeaderboardEntry,
} from '../../../../api/_lib/coding-lab-game/arcade';
import {
  fetchArcadeGameLeaderboard,
  fetchGlobalCodingLabLeaderboard,
  type GlobalLeaderboardResponse,
} from '../../../services/codingLab/CodingLabArcadeService';
import { CompanionAvatarBadge } from '../game/companions';

interface GlobalLeaderboardPanelProps {
  currentUid: string;
  onPlayArcadeGame?: (gameId: ArcadeGameId) => void;
}

type LeaderboardViewTab = 'xp' | 'level' | 'arcade';

export const GlobalLeaderboardPanel: React.FC<GlobalLeaderboardPanelProps> = ({
  currentUid,
  onPlayArcadeGame,
}) => {
  const [activeTab, setActiveTab] = useState<LeaderboardViewTab>('xp');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Global XP / Level ranking state
  const [globalData, setGlobalData] = useState<GlobalLeaderboardResponse | null>(null);
  const [globalEntries, setGlobalEntries] = useState<GlobalLeaderboardEntry[]>([]);

  // Per-game Arcade ranking state
  const [selectedGameId, setSelectedGameId] = useState<ArcadeGameId>('highway_racing');
  const [arcadeCategoryFilter, setArcadeCategoryFilter] = useState<'All' | 'Classic 14' | ArcadeCategoryName>('All');
  const [arcadeSearch, setArcadeSearch] = useState('');
  const [arcadePeriod, setArcadePeriod] = useState<ArcadeLeaderboardPeriod>('all_time');
  const [arcadeEntries, setArcadeEntries] = useState<ArcadeGameLeaderboardEntry[]>([]);
  const [arcadeMyEntry, setArcadeMyEntry] = useState<ArcadeGameLeaderboardEntry | null>(null);
  const [arcadeHasMore, setArcadeHasMore] = useState(false);
  const [arcadeCursor, setArcadeCursor] = useState<string | null>(null);
  const [arcadeTotal, setArcadeTotal] = useState(0);

  const arcadeCategories = useMemo(() => {
    const cats = new Set<ArcadeCategoryName>();
    for (const g of ARCADE_GAME_CATALOG) {
      if (!g.isClassic) cats.add(g.category);
    }
    return Array.from(cats);
  }, []);

  const filteredArcadeGames = useMemo(() => {
    const q = arcadeSearch.trim().toLowerCase();
    return ARCADE_GAME_CATALOG.filter((g) => {
      if (arcadeCategoryFilter === 'Classic 14' && !g.isClassic) return false;
      if (
        arcadeCategoryFilter !== 'All' &&
        arcadeCategoryFilter !== 'Classic 14' &&
        g.category !== arcadeCategoryFilter
      ) {
        return false;
      }
      if (q && !`${g.title} ${g.genre} ${g.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [arcadeCategoryFilter, arcadeSearch]);

  useEffect(() => {
    if (
      filteredArcadeGames.length > 0 &&
      !filteredArcadeGames.some((g) => g.id === selectedGameId)
    ) {
      setSelectedGameId(filteredArcadeGames[0].id);
    }
  }, [filteredArcadeGames, selectedGameId]);

  const loadGlobalTab = useCallback(
    async (tab: 'xp' | 'level', cursorUid?: string | null) => {
      if (cursorUid) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchGlobalCodingLabLeaderboard({
          tab,
          pageSize: 10,
          cursorUid: cursorUid || null,
        });
        setGlobalData(res);
        setGlobalEntries((prev) => (cursorUid ? [...prev, ...res.entries] : res.entries));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load leaderboard right now.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  const loadArcadeTab = useCallback(
    async (gameId: ArcadeGameId, period: ArcadeLeaderboardPeriod, cursorUid?: string | null) => {
      if (cursorUid) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchArcadeGameLeaderboard({
          gameId,
          period,
          pageSize: 10,
          cursorUid: cursorUid || null,
        });
        setArcadeEntries((prev) => (cursorUid ? [...prev, ...res.entries] : res.entries));
        setArcadeMyEntry(res.myEntry);
        setArcadeHasMore(res.hasMore);
        setArcadeCursor(res.nextCursorUid);
        setArcadeTotal(res.totalRankedPlayers);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load arcade rankings right now.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeTab === 'xp' || activeTab === 'level') {
      loadGlobalTab(activeTab, null);
    } else {
      loadArcadeTab(selectedGameId, arcadePeriod, null);
    }
  }, [activeTab, selectedGameId, arcadePeriod, loadGlobalTab, loadArcadeTab]);

  const handleRefresh = () => {
    if (activeTab === 'xp' || activeTab === 'level') {
      loadGlobalTab(activeTab, null);
    } else {
      loadArcadeTab(selectedGameId, arcadePeriod, null);
    }
  };

  const myGlobalEntry = globalData?.myEntry || null;
  const gap = globalData?.gapToNextRank || null;
  const activeArcadeGame = ARCADE_GAME_BY_ID[selectedGameId];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-indigo-600">
            <Trophy className="w-4 h-4" />
            Coding Lab Global Standings
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
            Student Leaderboard
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Verified student coding XP, completed levels across the 3,000-level universe, and
            separate per-game Arcade high scores.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 border border-slate-200 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Primary Ranking Mode Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('xp')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-extrabold transition-colors ${
            activeTab === 'xp'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Award className="w-4 h-4" />
          XP Ranking
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('level')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-extrabold transition-colors ${
            activeTab === 'level'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Layers className="w-4 h-4" />
          Level Progress
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('arcade')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-extrabold transition-colors ${
            activeTab === 'arcade'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Gamepad2 className="w-4 h-4" />
          Arcade Rankings
        </button>
      </div>

      {/* Pinned "Your Position" Banner — ALWAYS visible even outside Top 10! */}
      {(activeTab === 'xp' || activeTab === 'level') && (
        <section className="rounded-2xl bg-slate-900 text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {myGlobalEntry ? (
            <>
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-sky-500/20 border border-sky-400/40 flex flex-col items-center justify-center shrink-0">
                  <span className="text-[10px] font-bold uppercase text-sky-300 leading-none">
                    Rank
                  </span>
                  <span className="text-lg font-black text-white tabular-nums leading-tight">
                    #{myGlobalEntry.rank}
                  </span>
                </div>
                <CompanionAvatarBadge heroId={myGlobalEntry.avatarId} size="md" />
                <div>
                  <div className="text-sm font-black text-white flex items-center gap-2">
                    <span>Your Position · {myGlobalEntry.displayName}</span>
                  </div>
                  <div className="text-xs text-slate-300 mt-0.5">
                    {gap
                      ? `${gap.amount.toLocaleString()} ${
                          gap.unit === 'level'
                            ? gap.amount === 1
                              ? 'level'
                              : 'levels'
                            : 'XP'
                        } to reach #${gap.targetRank}`
                      : myGlobalEntry.rank === 1
                        ? 'You are leading the Coding Lab standings!'
                        : `Out of ${(globalData?.totalEligibleStudents || 1).toLocaleString()} ranked students`}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-5 sm:gap-7 border-t sm:border-t-0 border-slate-800 pt-3 sm:pt-0">
                <div>
                  <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                    Coding XP
                  </div>
                  <div className="text-lg font-black text-sky-300 tabular-nums">
                    {myGlobalEntry.totalCodingXP.toLocaleString()} XP
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                    Completed
                  </div>
                  <div className="text-lg font-black text-white tabular-nums">
                    {myGlobalEntry.highestCompletedGlobalLevel > 0
                      ? `Level ${myGlobalEntry.highestCompletedGlobalLevel}`
                      : 'Level 0'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                    Current
                  </div>
                  <div className="text-lg font-black text-indigo-300 tabular-nums">
                    Level {myGlobalEntry.currentGlobalLevel}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <User className="w-5 h-5 text-sky-400 shrink-0" />
              <span>
                {globalData && !globalData.eligibleForRanking
                  ? 'Viewing student standings as Instructor/Admin (staff accounts are excluded from student rankings).'
                  : 'Complete a Coding Lab level to appear on the student leaderboard.'}
              </span>
            </div>
          )}
        </section>
      )}

      {/* Arcade Game Selector & Period Switcher */}
      {activeTab === 'arcade' && (
        <section className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={arcadeSearch}
                  onChange={(e) => setArcadeSearch(e.target.value)}
                  placeholder="Search 314 games..."
                  aria-label="Search arcade games"
                  className="h-10 w-44 pl-8 pr-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <select
                aria-label="Filter leaderboard games by category"
                value={arcadeCategoryFilter}
                onChange={(e) =>
                  setArcadeCategoryFilter(e.target.value as 'All' | 'Classic 14' | ArcadeCategoryName)
                }
                className="h-10 px-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="All">All ({ARCADE_GAME_CATALOG.length})</option>
                <option value="Classic 14">Classic 14</option>
                {arcadeCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                id="arcade-game-lb-select"
                aria-label="Select arcade game leaderboard"
                value={selectedGameId}
                onChange={(e) => setSelectedGameId(e.target.value as ArcadeGameId)}
                className="h-10 max-w-[260px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {filteredArcadeGames.length === 0 ? (
                  <option value={selectedGameId}>No matching games</option>
                ) : (
                  filteredArcadeGames.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.order}. {g.title} ({g.genre})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setArcadePeriod('all_time')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                    arcadePeriod === 'all_time'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  All-Time
                </button>
                <button
                  type="button"
                  onClick={() => setArcadePeriod('weekly')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                    arcadePeriod === 'weekly'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  This Week
                </button>
              </div>
              {onPlayArcadeGame && (
                <button
                  type="button"
                  onClick={() => onPlayArcadeGame(selectedGameId)}
                  className="h-9 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold"
                >
                  Play {activeArcadeGame.title}
                </button>
              )}
            </div>
          </div>

          {arcadeMyEntry && (
            <div className="rounded-2xl bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-lg font-black text-sky-400 tabular-nums">
                  #{arcadeMyEntry.rank}
                </span>
                <span className="text-sm font-extrabold">
                  Your {activeArcadeGame.title} Rank ({arcadePeriod === 'weekly' ? 'This Week' : 'All-Time'})
                </span>
              </div>
              <span className="text-lg font-black text-white tabular-nums">
                {arcadeMyEntry.bestScore.toLocaleString()} pts
              </span>
            </div>
          )}
        </section>
      )}

      {/* Error State */}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {/* Main Ranked Table */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {activeTab === 'xp' || activeTab === 'level' ? (
          <>
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-slate-500">
              <span>
                {activeTab === 'xp' ? 'Top Students by Verified Coding XP' : 'Top Students by Highest Completed Level'}
              </span>
              <span>{(globalData?.totalEligibleStudents || 0).toLocaleString()} students</span>
            </div>

            {loading ? (
              <div className="py-12 text-center text-sm text-slate-500">Loading leaderboard...</div>
            ) : globalEntries.length === 0 ? (
              <div className="py-12 px-4 text-center text-sm text-slate-500">
                No ranked student progress yet. Complete Coding Lab levels to claim the top spot!
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {globalEntries.map((entry) => {
                  const isMe = entry.userId === currentUid;
                  return (
                    <div
                      key={entry.userId}
                      className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 ${
                        isMe ? 'bg-indigo-50/70' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-8 text-center font-black tabular-nums text-sm ${
                            entry.rank === 1
                              ? 'text-indigo-600'
                              : entry.rank === 2
                                ? 'text-sky-600'
                                : entry.rank === 3
                                  ? 'text-orange-600'
                                  : 'text-slate-400'
                          }`}
                        >
                          #{entry.rank}
                        </span>
                        <CompanionAvatarBadge heroId={entry.avatarId} size="sm" />
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-900 truncate">
                            {entry.displayName}
                            {isMe && (
                              <span className="ml-2 text-xs font-black text-indigo-600">(You)</span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            Completed: Level {entry.highestCompletedGlobalLevel} · Next: Level{' '}
                            {entry.currentGlobalLevel}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {activeTab === 'xp' ? (
                          <>
                            <div className="text-sm sm:text-base font-black text-slate-900 tabular-nums">
                              {entry.totalCodingXP.toLocaleString()} XP
                            </div>
                            <div className="text-[11px] font-semibold text-slate-500">
                              {entry.totalCompletedLevels} cleared
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-sm sm:text-base font-black text-slate-900 tabular-nums">
                              Level {entry.highestCompletedGlobalLevel}
                            </div>
                            <div className="text-[11px] font-semibold text-slate-500">
                              {entry.totalCodingXP.toLocaleString()} XP
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {globalData?.hasMore && globalData.nextCursorUid && (
              <div className="p-3 border-t border-slate-100 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => loadGlobalTab(activeTab, globalData.nextCursorUid)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                >
                  <ChevronDown className="w-4 h-4" />
                  {loadingMore ? 'Loading more...' : 'Load More Students'}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-slate-500">
              <span>
                {activeArcadeGame.title} · {arcadePeriod === 'weekly' ? 'This Week' : 'All-Time'}
              </span>
              <span>{arcadeTotal} ranked players</span>
            </div>

            {loading ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Loading {activeArcadeGame.title} rankings...
              </div>
            ) : arcadeEntries.length === 0 ? (
              <div className="py-12 px-4 text-center text-sm text-slate-500">
                No verified runs recorded for {activeArcadeGame.title} yet. Play a round to set the
                first high score!
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {arcadeEntries.map((entry) => {
                  const isMe = entry.userId === currentUid;
                  return (
                    <div
                      key={entry.userId}
                      className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 ${
                        isMe ? 'bg-sky-50/80' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 text-center font-black text-slate-500 tabular-nums text-sm">
                          #{entry.rank}
                        </span>
                        <CompanionAvatarBadge heroId={entry.avatarId} size="sm" />
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-900 truncate">
                            {entry.displayName}
                            {isMe && (
                              <span className="ml-2 text-xs font-black text-sky-600">(You)</span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {entry.gamesPlayed} {entry.gamesPlayed === 1 ? 'run' : 'runs'} played
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm sm:text-base font-black text-slate-900 tabular-nums">
                          {entry.bestScore.toLocaleString()} pts
                        </div>
                        {entry.bestDistance ? (
                          <div className="text-[11px] font-semibold text-slate-500">
                            Best dist: {entry.bestDistance.toLocaleString()}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {arcadeHasMore && arcadeCursor && (
              <div className="p-3 border-t border-slate-100 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => loadArcadeTab(selectedGameId, arcadePeriod, arcadeCursor)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                >
                  <ChevronDown className="w-4 h-4" />
                  {loadingMore ? 'Loading more...' : 'Load More Scores'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
