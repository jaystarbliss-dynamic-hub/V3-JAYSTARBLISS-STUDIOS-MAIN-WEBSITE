import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Lock,
  Play,
  Search,
  Star,
  Trophy,
  X,
} from 'lucide-react';
import {
  ARCADE_BONUS_STAGES,
  ARCADE_GAME_BY_ID,
  ARCADE_GAME_CATALOG,
  CLASSIC_ARCADE_GAME_CATALOG,
  TOTAL_ARCADE_BONUS_STAGES,
  computeUnlockedArcadeGameIds,
  type ArcadeBonusStageDefinition,
  type ArcadeCategoryName,
  type ArcadeDifficulty,
  type ArcadeGameId,
} from '../../../../api/_lib/coding-lab-game/arcade';
import type { StudentArcadeState } from '../../../services/codingLab/CodingLabArcadeService';
import { ArcadeGameArtwork } from './ArcadeGameArtwork';

interface ArcadeHubPanelProps {
  highestCompletedGlobalLevel: number;
  unlockedBonusStages: ArcadeBonusStageDefinition[];
  arcadeState: StudentArcadeState;
  isAdminPreview: boolean;
  onLaunchGame: (gameId: ArcadeGameId, bonusStage?: ArcadeBonusStageDefinition | null) => void;
  onJumpToLevelMap: () => void;
}

const FAVOURITES_STORAGE_KEY = 'coding_lab_arcade_favs';
const RECENT_STORAGE_KEY = 'coding_lab_arcade_recent';
const GAMES_PER_PAGE = 12;

type CategoryFilter = 'All' | 'Classic 14' | ArcadeCategoryName;
type QuickViewFilter = 'all' | 'unlocked' | 'recent' | 'favourites';
type DifficultyFilter = 'All' | ArcadeDifficulty;

const EXPANSION_CATEGORIES: ArcadeCategoryName[] = [
  'Mystery & Deduction',
  'Word & Language',
  'Memory & Observation',
  'Board & Strategy',
  'Spatial Puzzles',
  'Physics & Engineering',
  'Music & Rhythm',
  'Art & Creativity',
  'Science & Discovery',
  'Nature & Environment',
  'Exploration & Adventure',
  'Simulation & Management',
  'Math & Numbers',
  'Crafting & Assembly',
  'Trivia & Party',
];

function readStringArrayStorage(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export const ArcadeHubPanel: React.FC<ArcadeHubPanelProps> = ({
  highestCompletedGlobalLevel,
  unlockedBonusStages,
  arcadeState,
  isAdminPreview,
  onLaunchGame,
  onJumpToLevelMap,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('All');
  const [quickFilter, setQuickFilter] = useState<QuickViewFilter>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [favourites, setFavourites] = useState<string[]>(() =>
    readStringArrayStorage(FAVOURITES_STORAGE_KEY)
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    readStringArrayStorage(RECENT_STORAGE_KEY)
  );

  const unlockedStageIdSet = useMemo(
    () => new Set(unlockedBonusStages.map((s) => s.bonusStageId)),
    [unlockedBonusStages]
  );

  // Backward-compatible unlock set: includes both v2 expansion games, v1 legacy classic rewards,
  // and any game where the student already holds a personal best.
  const unlockedGameIdSet = useMemo(
    () =>
      computeUnlockedArcadeGameIds(
        unlockedBonusStages,
        Object.keys(arcadeState.personalBests || {})
      ),
    [unlockedBonusStages, arcadeState.personalBests]
  );

  const favouriteSet = useMemo(() => new Set(favourites), [favourites]);
  const recentOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    recentIds.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [recentIds]);

  // First milestone level that unlocks each game (Lv 10..140 for Classic 14; Lv 150..3000 for new voxel games)
  const firstUnlockMilestoneByGame = useMemo(() => {
    const map: Record<string, number> = {};
    for (const st of ARCADE_BONUS_STAGES) {
      if (map[st.gameId] === undefined) {
        map[st.gameId] = st.milestoneLevel;
      }
      if (st.bonusUnlockGameId && map[st.bonusUnlockGameId] === undefined) {
        map[st.bonusUnlockGameId] = st.milestoneLevel;
      }
      if (map[st.legacyGameId] === undefined) {
        map[st.legacyGameId] = st.milestoneLevel;
      }
    }
    return map;
  }, []);

  const stageByGameId = useMemo(() => {
    const map = new Map<string, ArcadeBonusStageDefinition>();
    for (const st of unlockedBonusStages) {
      if (!map.has(st.gameId)) map.set(st.gameId, st);
      if (st.bonusUnlockGameId && !map.has(st.bonusUnlockGameId)) map.set(st.bonusUnlockGameId, st);
      if (!map.has(st.legacyGameId)) map.set(st.legacyGameId, st);
    }
    for (const st of ARCADE_BONUS_STAGES) {
      if (!map.has(st.gameId)) map.set(st.gameId, st);
      if (st.bonusUnlockGameId && !map.has(st.bonusUnlockGameId)) map.set(st.bonusUnlockGameId, st);
      if (!map.has(st.legacyGameId)) map.set(st.legacyGameId, st);
    }
    return map;
  }, [unlockedBonusStages]);

  const nextLockedStage = useMemo(
    () => ARCADE_BONUS_STAGES.find((st) => !unlockedStageIdSet.has(st.bonusStageId)) || null,
    [unlockedStageIdSet]
  );

  const levelsToNextBonus = nextLockedStage
    ? Math.max(1, nextLockedStage.milestoneLevel - highestCompletedGlobalLevel)
    : 0;

  const toggleFavourite = (gameId: ArcadeGameId, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavourites((prev) => {
      const next = prev.includes(gameId)
        ? prev.filter((id) => id !== gameId)
        : [gameId, ...prev];
      try {
        window.localStorage.setItem(FAVOURITES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleLaunch = (gameId: ArcadeGameId, stage?: ArcadeBonusStageDefinition | null) => {
    setRecentIds((prev) => {
      const next = [gameId, ...prev.filter((id) => id !== gameId)].slice(0, 24);
      try {
        window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
    onLaunchGame(gameId, stage);
  };

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = ARCADE_GAME_CATALOG.filter((g) => {
      if (selectedCategory === 'Classic 14') {
        if (!g.isClassic) return false;
      } else if (selectedCategory !== 'All') {
        if (g.category !== selectedCategory) return false;
      }

      if (difficultyFilter !== 'All' && (g.difficulty || 'Medium') !== difficultyFilter) {
        return false;
      }

      if (quickFilter === 'unlocked') {
        if (!isAdminPreview && !unlockedGameIdSet.has(g.id)) return false;
      } else if (quickFilter === 'favourites') {
        if (!favouriteSet.has(g.id)) return false;
      } else if (quickFilter === 'recent') {
        if (!recentOrderMap.has(g.id)) return false;
      }

      if (q) {
        const hay = `${g.title} ${g.genre} ${g.category} ${g.shortObjective}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    if (quickFilter === 'recent') {
      list = [...list].sort(
        (a, b) => (recentOrderMap.get(a.id) ?? 999) - (recentOrderMap.get(b.id) ?? 999)
      );
    }

    return list;
  }, [
    selectedCategory,
    difficultyFilter,
    quickFilter,
    searchQuery,
    isAdminPreview,
    unlockedGameIdSet,
    favouriteSet,
    recentOrderMap,
  ]);

  useEffect(() => {
    setPage(1);
  }, [selectedCategory, difficultyFilter, quickFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredGames.length / GAMES_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedGames = useMemo(() => {
    const start = (safePage - 1) * GAMES_PER_PAGE;
    return filteredGames.slice(start, start + GAMES_PER_PAGE);
  }, [filteredGames, safePage]);

  // Show the most recent 6 unlocked bonus stages for quick replay
  const recentUnlockedStages = useMemo(
    () => [...unlockedBonusStages].reverse().slice(0, 6),
    [unlockedBonusStages]
  );

  const unlockedCount = isAdminPreview ? ARCADE_GAME_CATALOG.length : unlockedGameIdSet.size;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
      {/* Header & Milestone Progress */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-sky-600">
            <Gamepad2 className="w-4 h-4" />
            Coding Lab Recreational Arcade
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
            314-Game Voxel &amp; Classic Arcade
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Levels 10–140 unlock all {CLASSIC_ARCADE_GAME_CATALOG.length} original Classic Arcade
            games in order, and Levels 150–3,000 unlock 300 new voxel arcade games across 15
            creative genres. Arcade scores stay completely separate from Coding Lab XP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="text-left sm:text-right">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Bonus Stages Unlocked
            </div>
            <div className="text-2xl font-black text-slate-900 tabular-nums">
              {unlockedBonusStages.length}{' '}
              <span className="text-sm font-bold text-slate-400">
                / {TOTAL_ARCADE_BONUS_STAGES}
              </span>
            </div>
          </div>

          {nextLockedStage && (
            <button
              type="button"
              onClick={onJumpToLevelMap}
              className="h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm transition-colors"
            >
              {levelsToNextBonus === 1
                ? `Clear Level ${nextLockedStage.milestoneLevel} for ${nextLockedStage.label}`
                : `${levelsToNextBonus} levels to ${nextLockedStage.label}`}
            </button>
          )}
        </div>
      </section>

      {/* Unlocked Bonus Stages Quick Launch Strip */}
      {recentUnlockedStages.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-slate-900">
              Latest Unlocked Bonus Stages
            </h2>
            <span className="text-xs font-semibold text-slate-500">
              Replayable anytime from here or the Level Map
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {recentUnlockedStages.map((stage) => {
              const g = ARCADE_GAME_BY_ID[stage.gameId];
              if (!g) return null;
              const best = arcadeState.personalBests[stage.gameId]?.bestScore || 0;
              return (
                <button
                  key={stage.bonusStageId}
                  type="button"
                  onClick={() => handleLaunch(stage.gameId, stage)}
                  className="group text-left flex items-center gap-3.5 p-3 rounded-xl bg-white border border-slate-200 hover:border-sky-400 hover:shadow-md transition-all"
                >
                  <div className="w-24 h-14 rounded-lg overflow-hidden shrink-0 bg-slate-900">
                    <ArcadeGameArtwork
                      gameId={stage.gameId}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-600">
                      {stage.label} · Lv {stage.milestoneLevel}
                    </div>
                    <div className="text-sm font-black text-slate-900 truncate group-hover:text-indigo-700">
                      {g.title}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {best > 0
                        ? `Personal Best: ${best.toLocaleString()}`
                        : `${g.category} · Ready to play`}
                    </div>
                  </div>
                  <div className="w-8 h-8 rounded-lg bg-sky-500 text-white flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                    <Play className="w-4 h-4 fill-current" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Full 314-Game Catalogue Browser */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900">
              All {ARCADE_GAME_CATALOG.length} Arcade Games
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAdminPreview
                ? `Instructor/Admin Preview: all ${ARCADE_GAME_CATALOG.length} arcade games are unlocked for testing.`
                : `${unlockedCount} of ${ARCADE_GAME_CATALOG.length} games unlocked · Classic 14 unlock at Levels 10–140, and 300 new voxel games unlock from Level 150 to 3,000!`}
            </p>
          </div>

          {/* Search & Difficulty Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[210px] sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search 314 games or genres..."
                className="w-full h-10 pl-9 pr-8 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as CategoryFilter)}
              className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="All">All Categories (314)</option>
              <option value="Classic 14">Classic Arcade (14)</option>
              {EXPANSION_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat} (20)
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by difficulty"
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value as DifficultyFilter)}
              className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="All">Any Difficulty</option>
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Challenging">Challenging</option>
            </select>
          </div>
        </div>

        {/* Quick View Tabs + Result Count */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Games' },
                { id: 'unlocked', label: `Unlocked (${unlockedCount})` },
                { id: 'recent', label: `Recently Played (${recentIds.length})` },
                { id: 'favourites', label: `Favourites (${favourites.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQuickFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  quickFilter === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() =>
                setSelectedCategory((c) => (c === 'Classic 14' ? 'All' : 'Classic 14'))
              }
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                selectedCategory === 'Classic 14'
                  ? 'bg-indigo-600 text-white'
                  : 'text-indigo-700 bg-indigo-50 hover:bg-indigo-100'
              }`}
            >
              Classic 14
            </button>
          </div>

          <span className="text-xs font-semibold text-slate-500 tabular-nums">
            Showing {filteredGames.length} {filteredGames.length === 1 ? 'game' : 'games'}
            {totalPages > 1 ? ` · Page ${safePage} of ${totalPages}` : ''}
          </span>
        </div>

        {/* Game Cards Grid */}
        {pagedGames.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white py-12 px-4 text-center space-y-2">
            <p className="text-sm font-bold text-slate-800">
              No games match your current filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('All');
                setQuickFilter('all');
                setDifficultyFilter('All');
                setSearchQuery('');
              }}
              className="text-xs font-extrabold text-indigo-600 hover:text-indigo-800"
            >
              Reset all filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {pagedGames.map((game) => {
              const firstMilestone = firstUnlockMilestoneByGame[game.id] || 10;
              const isUnlocked = isAdminPreview || unlockedGameIdSet.has(game.id);
              const record = arcadeState.personalBests[game.id];
              const bestScore = record?.bestScore || 0;
              const matchingStage = stageByGameId.get(game.id) || null;
              const isFav = favouriteSet.has(game.id);

              return (
                <div
                  key={game.id}
                  className={`group rounded-2xl overflow-hidden bg-white border transition-all flex flex-col ${
                    isUnlocked
                      ? 'border-slate-200 hover:border-indigo-400 hover:shadow-lg'
                      : 'border-slate-200/80 opacity-90'
                  }`}
                >
                  <div className="relative aspect-[16/9] bg-slate-900 overflow-hidden">
                    <ArcadeGameArtwork
                      gameId={game.id}
                      className={`w-full h-full object-cover transition-transform duration-300 ${
                        isUnlocked ? 'group-hover:scale-105' : 'grayscale-[45%] brightness-75'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={(e) => toggleFavourite(game.id, e)}
                      aria-label={isFav ? `Remove ${game.title} from favourites` : `Favourite ${game.title}`}
                      className="absolute top-2 left-2 w-7 h-7 rounded-lg bg-slate-950/80 hover:bg-slate-950 text-white flex items-center justify-center transition-colors z-10"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          isFav ? 'text-amber-400 fill-amber-400' : 'text-slate-300'
                        }`}
                      />
                    </button>

                    {!isUnlocked && (
                      <div className="absolute inset-0 bg-slate-950/45 flex items-center justify-center">
                        <div className="px-3 py-1.5 rounded-lg bg-slate-950/90 text-white text-xs font-extrabold flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-sky-400" />
                          Unlocks at Level {firstMilestone}
                        </div>
                      </div>
                    )}
                    {bestScore > 0 && (
                      <div className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-slate-950/85 text-white text-[11px] font-extrabold flex items-center gap-1">
                        <Trophy className="w-3 h-3 text-sky-400" />
                        {bestScore.toLocaleString()}
                      </div>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold uppercase tracking-wider text-indigo-600">
                      <span className="truncate">
                        {game.isClassic ? 'Classic · ' : ''}
                        {game.category}
                      </span>
                      <span className="text-slate-400 shrink-0">
                        {game.difficulty || 'Medium'}
                      </span>
                    </div>
                    <h3 className="text-base font-black text-slate-900 mt-0.5 truncate">
                      {game.title}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-2 flex-1">
                      {game.shortObjective}
                    </p>

                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-500 truncate">
                        {record?.gamesPlayed
                          ? `${record.gamesPlayed} ${record.gamesPlayed === 1 ? 'run' : 'runs'}`
                          : `Lv ${firstMilestone} · ${game.estimatedDuration || '2–4 min'}`}
                      </span>

                      {isUnlocked ? (
                        <button
                          type="button"
                          onClick={() => handleLaunch(game.id, matchingStage)}
                          className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors shrink-0"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Play
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onJumpToLevelMap}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors shrink-0"
                        >
                          Go to Map
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              Previous
            </button>
            <span className="text-xs font-extrabold text-slate-600 px-2 tabular-nums">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
            >
              Next
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
