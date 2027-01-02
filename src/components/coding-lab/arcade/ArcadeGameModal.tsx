import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Heart,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ARCADE_GAME_BY_ID,
  isClassicArcadeGameId,
  type ArcadeBonusStageDefinition,
  type ArcadeGameId,
  type ArcadeGameLeaderboardEntry,
  type ArcadeLeaderboardPeriod,
} from '../../../../api/_lib/coding-lab-game/arcade';
import {
  fetchArcadeGameLeaderboard,
  startArcadeRunSession,
  submitArcadeRunScore,
  type ArcadeRunSession,
  type ArcadeScoreSubmitResponse,
} from '../../../services/codingLab/CodingLabArcadeService';
import { ArcadeCanvasEngine } from './engine/ArcadeCanvasEngine';
import type { ArcadeHudSnapshot, ArcadeRunResult } from './engine/types';
import { createArcadeGameScene } from './games';
import { ArcadeGameArtwork } from './ArcadeGameArtwork';
import { ExpansionGameHost } from './expansion/ExpansionGameHost';
import { isVoxelSoundMuted, setVoxelSoundMuted } from './voxel/voxelSound';

const RECENT_GAMES_STORAGE_KEY = 'coding_lab_arcade_recent';

function recordRecentArcadeGame(gameId: ArcadeGameId) {
  try {
    const raw = window.localStorage.getItem(RECENT_GAMES_STORAGE_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    const next = [gameId, ...list.filter((id) => id !== gameId)].slice(0, 24);
    window.localStorage.setItem(RECENT_GAMES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

interface ArcadeGameModalProps {
  gameId: ArcadeGameId;
  bonusStage?: ArcadeBonusStageDefinition | null;
  personalBest?: number;
  currentUid: string;
  onClose: () => void;
  onRecordUpdated?: (gameId: ArcadeGameId, bestScore: number, gamesPlayed: number) => void;
}

type ModalPhase = 'intro' | 'playing' | 'paused' | 'gameover' | 'leaderboard';

export const ArcadeGameModal: React.FC<ArcadeGameModalProps> = ({
  gameId,
  bonusStage = null,
  personalBest = 0,
  currentUid,
  onClose,
  onRecordUpdated,
}) => {
  const game = ARCADE_GAME_BY_ID[gameId];
  const isClassic = isClassicArcadeGameId(gameId);
  const scene = useMemo(
    () => (isClassic ? createArcadeGameScene(gameId) : null),
    [gameId, isClassic]
  );

  const [phase, setPhase] = useState<ModalPhase>('intro');
  const [runKey, setRunKey] = useState(1);
  const [session, setSession] = useState<ArcadeRunSession | null>(null);
  const [hud, setHud] = useState<ArcadeHudSnapshot>({ score: 0 });
  const [lastResult, setLastResult] = useState<ArcadeRunResult | null>(null);
  const [submitRes, setSubmitRes] = useState<ArcadeScoreSubmitResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [localBest, setLocalBest] = useState(personalBest);
  const [soundMuted, setSoundMuted] = useState(() => isVoxelSoundMuted());

  // Per-game leaderboard state
  const [lbPeriod, setLbPeriod] = useState<ArcadeLeaderboardPeriod>('all_time');
  const [lbLoading, setLbLoading] = useState(false);
  const [lbEntries, setLbEntries] = useState<ArcadeGameLeaderboardEntry[]>([]);
  const [lbMyEntry, setLbMyEntry] = useState<ArcadeGameLeaderboardEntry | null>(null);
  const [lbTotal, setLbTotal] = useState(0);

  useEffect(() => {
    setLocalBest(personalBest);
  }, [personalBest]);

  // Keyboard pause support for voxel expansion games (classic canvas handles its own hotkey)
  useEffect(() => {
    if (isClassic) return;
    if (phase !== 'playing' && phase !== 'paused') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (e.key === 'Escape' || (!isInput && (e.key === 'p' || e.key === 'P'))) {
        if (e.key === 'Escape') e.preventDefault();
        setPhase((p) => (p === 'paused' ? 'playing' : 'paused'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isClassic, phase]);

  const toggleSoundMute = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      setVoxelSoundMuted(next);
      return next;
    });
  }, []);

  const startFreshRun = useCallback(async () => {
    recordRecentArcadeGame(gameId);
    setLastResult(null);
    setSubmitRes(null);
    setHud({ score: 0 });
    setRunKey((k) => k + 1);
    setPhase('playing');
    const newSession = await startArcadeRunSession({
      gameId,
      bonusStageId: bonusStage?.bonusStageId || null,
    });
    setSession(newSession);
  }, [gameId, bonusStage]);

  const handleGameOver = useCallback(
    async (result: ArcadeRunResult) => {
      setLastResult(result);
      setPhase('gameover');
      setSubmitting(true);
      try {
        const activeSession: ArcadeRunSession =
          session ||
          (await startArcadeRunSession({
            gameId,
            bonusStageId: bonusStage?.bonusStageId || null,
          }));
        const res = await submitArcadeRunScore({
          session: activeSession,
          score: result.score,
          distance: result.distance,
          durationMs: result.durationMs,
        });
        setSubmitRes(res);
        if (res.accepted && res.bestScore >= localBest) {
          setLocalBest(res.bestScore);
          onRecordUpdated?.(gameId, res.bestScore, res.gamesPlayed);
        }
      } finally {
        setSubmitting(false);
      }
    },
    [session, gameId, bonusStage, localBest, onRecordUpdated]
  );

  const loadGameLeaderboard = useCallback(
    async (period: ArcadeLeaderboardPeriod) => {
      setLbLoading(true);
      try {
        const data = await fetchArcadeGameLeaderboard({ gameId, period, pageSize: 10 });
        setLbEntries(data.entries);
        setLbMyEntry(data.myEntry);
        setLbTotal(data.totalRankedPlayers);
      } catch {
        setLbEntries([]);
        setLbMyEntry(null);
      } finally {
        setLbLoading(false);
      }
    },
    [gameId]
  );

  useEffect(() => {
    if (phase === 'leaderboard') {
      loadGameLeaderboard(lbPeriod);
    }
  }, [phase, lbPeriod, loadGameLeaderboard]);

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/92 backdrop-blur-md flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`${game.title} Arcade Game`}
    >
      {/* Top Bar */}
      <header className="shrink-0 h-14 px-3 sm:px-5 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-200 hover:bg-slate-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Back</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
              {game.title}
              {bonusStage && (
                <span className="ml-2 text-xs font-bold text-sky-400">
                  · {bonusStage.label}
                </span>
              )}
            </h2>
          </div>
        </div>

        {/* Live Gameplay HUD */}
        {(phase === 'playing' || phase === 'paused') && (
          <div className="flex items-center gap-3 sm:gap-5">
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                {game.scoreLabel}
              </div>
              <div className="text-base sm:text-lg font-black text-white tabular-nums leading-none">
                {hud.score.toLocaleString()}
              </div>
            </div>

            {hud.secondaryValue && (
              <div className="hidden xs:block text-right">
                <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                  {hud.secondaryLabel}
                </div>
                <div className="text-sm font-extrabold text-sky-300 tabular-nums leading-none">
                  {hud.secondaryValue}
                </div>
              </div>
            )}

            {typeof hud.timeRemainingSec === 'number' && (
              <div className="flex items-center gap-1 text-sm font-black text-sky-300 tabular-nums">
                <Timer className="w-4 h-4" />
                {hud.timeRemainingSec}s
              </div>
            )}

            {typeof hud.lives === 'number' && (
              <div className="flex items-center gap-1">
                {Array.from({ length: hud.maxLives || 3 }, (_, idx) => (
                  <Heart
                    key={idx}
                    className={`w-4 h-4 ${
                      idx < (hud.lives || 0)
                        ? 'text-rose-500 fill-rose-500'
                        : 'text-slate-700'
                    }`}
                  />
                ))}
              </div>
            )}

            {hud.badgeText && (
              <span className="hidden md:inline-block text-xs font-black uppercase tracking-wider text-sky-400">
                {hud.badgeText}
              </span>
            )}
          </div>
        )}

        {/* Controls */}
        <div className="flex items-center gap-1.5">
          {!isClassic && (
            <button
              type="button"
              onClick={toggleSoundMute}
              className="p-2 rounded-lg text-slate-200 hover:bg-slate-800 transition-colors"
              title={soundMuted ? 'Unmute Voxel Audio' : 'Mute Voxel Audio'}
              aria-label={soundMuted ? 'Unmute audio' : 'Mute audio'}
            >
              {soundMuted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4 text-sky-400" />}
            </button>
          )}
          {phase === 'playing' && (
            <button
              type="button"
              onClick={() => setPhase('paused')}
              className="p-2 rounded-lg text-slate-200 hover:bg-slate-800 transition-colors"
              title="Pause (P / Esc)"
              aria-label="Pause game"
            >
              <Pause className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label="Close Arcade Modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Stage Body */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
        {phase === 'intro' && (
          <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
            <div className="aspect-[16/9] w-full bg-slate-950 overflow-hidden relative">
              <ArcadeGameArtwork gameId={gameId} className="w-full h-full object-cover" />
              {bonusStage && (
                <div className="absolute top-3 left-3 px-3 py-1 rounded-lg bg-slate-950/85 text-sky-300 text-xs font-extrabold">
                  Unlocked after Level {bonusStage.milestoneLevel}
                </div>
              )}
              {localBest > 0 && (
                <div className="absolute top-3 right-3 px-3 py-1 rounded-lg bg-slate-950/85 text-white text-xs font-extrabold flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 text-sky-400" />
                  Best: {localBest.toLocaleString()}
                </div>
              )}
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-sky-400">
                  {game.genre} · Recreational Bonus Game
                </p>
                <h3 className="text-2xl font-black text-white mt-0.5">{game.title}</h3>
                <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">
                  {game.shortObjective}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-800 text-xs">
                <div>
                  <span className="font-extrabold text-slate-400 uppercase tracking-wider block mb-1">
                    Computer Controls
                  </span>
                  <p className="text-slate-200">{game.desktopControls}</p>
                </div>
                <div>
                  <span className="font-extrabold text-slate-400 uppercase tracking-wider block mb-1">
                    Mobile & Tablet Controls
                  </span>
                  <p className="text-slate-200">{game.mobileControls}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={startFreshRun}
                  className="flex-1 min-w-[160px] h-12 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-sm uppercase tracking-wider flex items-center justify-center gap-2 transition-colors shadow-lg"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Play Now
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('leaderboard')}
                  className="h-12 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm flex items-center gap-2 transition-colors"
                >
                  <Trophy className="w-4 h-4 text-sky-400" />
                  High Scores
                </button>
              </div>
            </div>
          </div>
        )}

        {(phase === 'playing' || phase === 'paused') && (
          <div className="relative w-full h-full flex items-center justify-center">
            {isClassic && scene ? (
              <ArcadeCanvasEngine
                scene={scene}
                paused={phase === 'paused'}
                runKey={runKey}
                onRequestPause={() => setPhase((p) => (p === 'paused' ? 'playing' : 'paused'))}
                onHudUpdate={setHud}
                onGameOver={handleGameOver}
              />
            ) : (
              <ExpansionGameHost
                game={game}
                paused={phase === 'paused'}
                runKey={runKey}
                onHudUpdate={setHud}
                onGameOver={handleGameOver}
              />
            )}

            {phase === 'paused' && (
              <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center z-20">
                <div className="w-full max-w-xs bg-slate-900 border border-slate-700 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
                  <h3 className="text-xl font-black text-white">Game Paused</h3>
                  <div className="flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPhase('playing')}
                      className="h-11 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Resume
                    </button>
                    <button
                      type="button"
                      onClick={startFreshRun}
                      className="h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm flex items-center justify-center gap-2"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Restart Run
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-10 rounded-xl text-slate-400 hover:text-white font-semibold text-sm"
                    >
                      Exit to Coding Lab
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {phase === 'gameover' && lastResult && (
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-5 shadow-2xl">
            <div>
              {submitRes?.isNewPersonalBest && (
                <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-sky-400 mb-1">
                  <Award className="w-4 h-4" />
                  New Personal Best!
                </div>
              )}
              <h3 className="text-2xl font-black text-white">Run Complete</h3>
              <p className="text-sm text-slate-300 mt-1">{lastResult.summaryText}</p>
            </div>

            <div className="py-4 border-y border-slate-800 flex items-center justify-around">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Your Score
                </div>
                <div className="text-3xl font-black text-white tabular-nums mt-0.5">
                  {lastResult.score.toLocaleString()}
                </div>
              </div>
              <div className="h-10 w-px bg-slate-800" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Personal Best
                </div>
                <div className="text-2xl font-black text-sky-400 tabular-nums mt-0.5">
                  {Math.max(localBest, submitRes?.bestScore || 0, lastResult.score).toLocaleString()}
                </div>
              </div>
            </div>

            {lastResult.stats.length > 0 && (
              <div className="grid grid-cols-2 gap-3 text-left">
                {lastResult.stats.map((st) => (
                  <div key={st.label} className="bg-slate-950/70 rounded-xl px-3.5 py-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      {st.label}
                    </div>
                    <div className="text-base font-extrabold text-white mt-0.5">{st.value}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="text-xs text-slate-400">
              {submitting
                ? 'Saving verified score...'
                : submitRes?.accepted
                  ? submitRes.rank
                    ? `Verified! You are currently #${submitRes.rank} on the ${game.title} leaderboard.`
                    : 'Arcade personal best saved. Coding Lab XP stays strictly separate.'
                  : submitRes?.reason || 'Play again to beat your personal best!'}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={startFreshRun}
                className="flex-1 h-11 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                Play Again
              </button>
              <button
                type="button"
                onClick={() => setPhase('leaderboard')}
                className="h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm flex items-center justify-center gap-2"
              >
                <Trophy className="w-4 h-4 text-sky-400" />
                Leaderboard
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-bold text-slate-400 hover:text-white transition-colors"
            >
              Return to Coding Lab
            </button>
          </div>
        )}

        {phase === 'leaderboard' && (
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-black text-white">{game.title} Rankings</h3>
                <p className="text-xs text-slate-400">
                  Verified student high scores · {lbTotal} ranked players
                </p>
              </div>
              <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setLbPeriod('all_time')}
                  className={`px-3 py-1 rounded-md text-xs font-bold ${
                    lbPeriod === 'all_time'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  All-Time
                </button>
                <button
                  type="button"
                  onClick={() => setLbPeriod('weekly')}
                  className={`px-3 py-1 rounded-md text-xs font-bold ${
                    lbPeriod === 'weekly'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  This Week
                </button>
              </div>
            </div>

            {lbMyEntry && (
              <div className="flex items-center justify-between bg-sky-500/15 border border-sky-500/40 rounded-xl px-4 py-2.5 text-sm">
                <span className="font-extrabold text-sky-300">
                  Your Rank: #{lbMyEntry.rank}
                </span>
                <span className="font-black text-white tabular-nums">
                  {lbMyEntry.bestScore.toLocaleString()} pts
                </span>
              </div>
            )}

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80">
              {lbLoading ? (
                <div className="py-10 text-center text-sm text-slate-400">Loading rankings...</div>
              ) : lbEntries.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400">
                  No verified scores recorded yet for this period. Play a run to claim #1!
                </div>
              ) : (
                lbEntries.map((entry) => {
                  const isMe = entry.userId === currentUid;
                  return (
                    <div
                      key={entry.userId}
                      className={`py-2.5 px-2 flex items-center justify-between text-sm ${
                        isMe ? 'bg-sky-500/10 rounded-lg' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-7 text-center font-black text-slate-400 tabular-nums">
                          #{entry.rank}
                        </span>
                        <span className="font-bold text-white truncate">
                          {entry.displayName}
                          {isMe && <span className="ml-1.5 text-xs text-sky-400">(You)</span>}
                        </span>
                      </div>
                      <span className="font-black text-sky-300 tabular-nums">
                        {entry.bestScore.toLocaleString()}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={startFreshRun}
                className="flex-1 h-11 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2"
              >
                <Play className="w-4 h-4 fill-current" />
                Play {game.title}
              </button>
              <button
                type="button"
                onClick={() => setPhase('intro')}
                className="h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm"
              >
                Overview
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
