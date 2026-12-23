import React, { useMemo, useState } from 'react';
import { Gamepad2, Lock, Play, Trophy } from 'lucide-react';
import {
  ARCADE_BONUS_STAGES,
  ARCADE_GAME_CATALOG,
  ARCADE_GAME_BY_ID,
  TOTAL_ARCADE_BONUS_STAGES,
  type ArcadeBonusStageDefinition,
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

const CATEGORIES = [
  'All',
  'Racing & Speed',
  'Endless Runner',
  'Reflex & Timing',
  'Sports & Aiming',
  'Survival',
] as const;

export const ArcadeHubPanel: React.FC<ArcadeHubPanelProps> = ({
  highestCompletedGlobalLevel,
  unlockedBonusStages,
  arcadeState,
  isAdminPreview,
  onLaunchGame,
  onJumpToLevelMap,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<(typeof CATEGORIES)[number]>('All');

  const unlockedStageIdSet = useMemo(
    () => new Set(unlockedBonusStages.map((s) => s.bonusStageId)),
    [unlockedBonusStages]
  );

  const unlockedGameIdSet = useMemo(() => {
    const set = new Set<ArcadeGameId>();
    for (const st of unlockedBonusStages) {
      set.add(st.gameId);
    }
    return set;
  }, [unlockedBonusStages]);

  // First milestone level that unlocks each of the 14 games (Levels 10, 20, ..., 140)
  const firstUnlockMilestoneByGame = useMemo(() => {
    const map: Record<string, number> = {};
    for (const st of ARCADE_BONUS_STAGES) {
      if (map[st.gameId] === undefined) {
        map[st.gameId] = st.milestoneLevel;
      }
    }
    return map;
  }, []);

  const nextLockedStage = useMemo(() => {
    return ARCADE_BONUS_STAGES.find((st) => !unlockedStageIdSet.has(st.bonusStageId)) || null;
  }, [unlockedStageIdSet]);

  const levelsToNextBonus = nextLockedStage
    ? Math.max(1, nextLockedStage.milestoneLevel - highestCompletedGlobalLevel)
    : 0;

  const filteredGames = useMemo(() => {
    if (selectedCategory === 'All') return ARCADE_GAME_CATALOG;
    return ARCADE_GAME_CATALOG.filter((g) => g.category === selectedCategory);
  }, [selectedCategory]);

  // Show the most recent 6 unlocked bonus stages for quick replay
  const recentUnlockedStages = useMemo(
    () => [...unlockedBonusStages].reverse().slice(0, 6),
    [unlockedBonusStages]
  );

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
            Arcade Bonus Stages
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Every 10th coding level you complete unlocks a playable 2D arcade bonus stage. Arcade
            games are pure fun breaks—skipping them never blocks your next coding level, and arcade
            scores stay completely separate from Coding Lab XP.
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
              Your Unlocked Bonus Stages
            </h2>
            <span className="text-xs font-semibold text-slate-500">
              Replayable anytime from here or the Level Map
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {recentUnlockedStages.map((stage) => {
              const g = ARCADE_GAME_BY_ID[stage.gameId];
              const best = arcadeState.personalBests[stage.gameId]?.bestScore || 0;
              return (
                <button
                  key={stage.bonusStageId}
                  type="button"
                  onClick={() => onLaunchGame(stage.gameId, stage)}
                  className="group text-left flex items-center gap-3.5 p-3 rounded-xl bg-white border border-slate-200 hover:border-sky-400 hover:shadow-md transition-all"
                >
                  <div className="w-24 h-14 rounded-lg overflow-hidden shrink-0 bg-slate-900">
                    <ArcadeGameArtwork gameId={stage.gameId} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-600">
                      {stage.label} · Lv {stage.milestoneLevel}
                    </div>
                    <div className="text-sm font-black text-slate-900 truncate group-hover:text-indigo-700">
                      {g.title}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {best > 0 ? `Personal Best: ${best.toLocaleString()}` : 'Ready to play'}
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

      {/* All 14 Playable 2D Arcade Games Collection */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900">
              14 Arcade Mini-Games
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAdminPreview
                ? 'Instructor/Admin Preview: all 14 arcade games are unlocked for testing.'
                : 'Unlock each game permanently as you pass every 10th coding level (Levels 10 to 140), then replay through Bonus Stage 300!'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  selectedCategory === cat
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredGames.map((game) => {
            const firstMilestone = firstUnlockMilestoneByGame[game.id] || 10;
            const isUnlocked = isAdminPreview || unlockedGameIdSet.has(game.id);
            const record = arcadeState.personalBests[game.id];
            const bestScore = record?.bestScore || 0;
            const matchingStage =
              unlockedBonusStages.find((st) => st.gameId === game.id) ||
              ARCADE_BONUS_STAGES.find((st) => st.gameId === game.id) ||
              null;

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
                  {!isUnlocked && (
                    <div className="absolute inset-0 bg-slate-950/45 flex items-center justify-center">
                      <div className="px-3 py-1.5 rounded-lg bg-slate-950/90 text-white text-xs font-extrabold flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-sky-400" />
                        Unlocks at Level {firstMilestone}
                      </div>
                    </div>
                  )}
                  {bestScore > 0 && (
                    <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-slate-950/85 text-white text-[11px] font-extrabold flex items-center gap-1">
                      <Trophy className="w-3 h-3 text-sky-400" />
                      {bestScore.toLocaleString()}
                    </div>
                  )}
                </div>

                <div className="p-4 flex-1 flex flex-col">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-600">
                    {game.genre}
                  </div>
                  <h3 className="text-base font-black text-slate-900 mt-0.5">{game.title}</h3>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-2 flex-1">
                    {game.shortObjective}
                  </p>

                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-500">
                      {record?.gamesPlayed
                        ? `${record.gamesPlayed} ${record.gamesPlayed === 1 ? 'run' : 'runs'}`
                        : `Milestone: Lv ${firstMilestone}`}
                    </span>

                    {isUnlocked ? (
                      <button
                        type="button"
                        onClick={() => onLaunchGame(game.id, matchingStage)}
                        className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Play
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onJumpToLevelMap}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors"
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
      </section>
    </div>
  );
};
