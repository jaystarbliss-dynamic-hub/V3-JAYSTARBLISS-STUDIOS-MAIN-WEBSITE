import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, HelpCircle, Sparkles, Trophy, Volume2 } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { TRIVIA_GAME_SPECS, type FlagVisual } from '../data/cat15Trivia';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import {
  playBlockPlace,
  playEffectCue,
  playErrorBuzz,
  playSuccessChord,
  playVictoryFanfare,
} from '../../voxel/voxelSound';

const FlagSvg: React.FC<{ flag: FlagVisual }> = ({ flag }) => (
  <svg viewBox="0 0 180 110" className="w-44 h-28 rounded-xl border-2 border-white/25 shadow-lg">
    {flag.orientation === 'vertical' && (
      <>
        <rect x="0" y="0" width="60" height="110" fill={flag.colors[0]} />
        <rect x="60" y="0" width="60" height="110" fill={flag.colors[1]} />
        <rect x="120" y="0" width="60" height="110" fill={flag.colors[2]} />
      </>
    )}
    {flag.orientation === 'horizontal' && (
      <>
        <rect x="0" y="0" width="180" height="37" fill={flag.colors[0]} />
        <rect x="0" y="37" width="180" height="37" fill={flag.colors[1]} />
        <rect x="0" y="74" width="180" height="36" fill={flag.colors[2]} />
      </>
    )}
    {flag.orientation === 'circle' && (
      <>
        <rect x="0" y="0" width="180" height="110" fill={flag.colors[0]} />
        <circle cx="90" cy="55" r="30" fill={flag.colors[1]} />
      </>
    )}
  </svg>
);

export const TriviaEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => TRIVIA_GAME_SPECS[game.id] || TRIVIA_GAME_SPECS.quickfire_trivia_arena, [game.id]);

  const [roundIdx, setRoundIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [streak, setStreak] = useState(0);
  const [revealedClues, setRevealedClues] = useState(1);
  const [sliderVal, setSliderVal] = useState(150);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  const activeRound = spec.rounds[roundIdx] || spec.rounds[0];

  useEffect(() => {
    setRoundIdx(0);
    setScore(0);
    setLives(3);
    setStreak(0);
    setRevealedClues(1);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  useEffect(() => {
    setRevealedClues(1);
    setFeedback(null);
    if (activeRound.minVal !== undefined && activeRound.maxVal !== undefined) {
      setSliderVal(Math.round((activeRound.minVal + activeRound.maxVal) / 2));
    }
  }, [roundIdx, activeRound.minVal, activeRound.maxVal]);

  useEffect(() => {
    onHudUpdate({
      score,
      lives,
      maxLives: 3,
      secondaryLabel: 'Round',
      secondaryValue: `${Math.min(roundIdx + 1, spec.rounds.length)}/${spec.rounds.length}`,
      badgeText: streak >= 2 ? `${streak}x Streak` : spec.stageName,
    });
  }, [score, lives, roundIdx, spec.rounds.length, streak, spec.stageName, onHudUpdate]);

  const finishGame = (finalScore: number, won: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (won) playVictoryFanfare();
    onGameOver({
      score: Math.max(60, finalScore),
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: won
        ? `Champion finish at ${spec.stageName}! You cleared all ${spec.rounds.length} rounds.`
        : `Great trivia run! You reached Round ${roundIdx + 1} of ${spec.rounds.length}.`,
      stats: [
        { label: 'Rounds Cleared', value: `${won ? spec.rounds.length : roundIdx} / ${spec.rounds.length}` },
        { label: 'Arena', value: spec.stageName },
        { label: 'Best Streak', value: `${streak}x` },
      ],
    });
  };

  const passRound = (pts: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + pts;
    setScore(nextScore);
    setStreak((s) => s + 1);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (roundIdx + 1 >= spec.rounds.length) {
        finishGame(nextScore, true);
      } else {
        setRoundIdx((r) => r + 1);
      }
    }, 900);
  };

  const failRound = (msg: string) => {
    playErrorBuzz();
    const nextLives = lives - 1;
    setLives(nextLives);
    setStreak(0);
    setFeedback({ kind: 'bad', text: msg });
    if (nextLives <= 0) {
      window.setTimeout(() => finishGame(score, false), 900);
    }
  };

  const handleOptionPick = (optIdx: number) => {
    if (paused || feedback?.kind === 'ok') return;
    if (optIdx === activeRound.answerIndex) {
      const base =
        spec.mechanic === 'progressive_clues'
          ? revealedClues === 1
            ? 340
            : revealedClues === 2
            ? 250
            : 180
          : 220;
      const pts = base + streak * 40;
      passRound(pts, `${activeRound.fact || 'Correct!'} (+${pts} pts)`);
    } else {
      failRound('Not quite — keep your streak alive on the next try!');
    }
  };

  const handlePriceSubmit = () => {
    if (paused || activeRound.targetVal === undefined || feedback?.kind === 'ok') return;
    const diff = Math.abs(sliderVal - activeRound.targetVal);
    const range = (activeRound.maxVal || 500) - (activeRound.minVal || 0);
    const pctErr = diff / Math.max(1, range);
    if (pctErr <= 0.12) {
      const pts = Math.round(320 - pctErr * 1200);
      passRound(Math.max(160, pts), `Spot on! Exact answer is ${activeRound.targetVal} (your guess: ${sliderVal}). +${Math.max(160, pts)} pts`);
    } else {
      failRound(
        sliderVal < activeRound.targetVal
          ? `Too low! Slide higher toward the true value.`
          : `Too high! Slide lower toward the true value.`
      );
    }
  };

  const handleSpotDiffClick = (idx: number) => {
    if (paused || feedback?.kind === 'ok') return;
    if (idx === activeRound.diffIdx) {
      const pts = 260 + streak * 40;
      passRound(pts, `Sharp eye! Altered voxel spotted! +${pts} pts`);
    } else {
      failRound('Those two tiles match — compare colours carefully!');
    }
  };

  // Keyboard 1-4 shortcuts for multiple choice
  useEffect(() => {
    if (paused || feedback?.kind === 'ok' || !activeRound.options) return;
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= (activeRound.options?.length || 0)) {
        handleOptionPick(n - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/82 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3.5 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
              {spec.stageName} · Round {roundIdx + 1} / {spec.rounds.length}
              {activeRound.badge ? ` · ${activeRound.badge}` : ''}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white leading-snug">
              {activeRound.prompt}
            </h3>
          </div>
          <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
        </div>

        {/* FLAG ARENA VISUAL */}
        {spec.mechanic === 'flag_arena' && activeRound.flag && (
          <div className="flex justify-center py-1">
            <FlagSvg flag={activeRound.flag} />
          </div>
        )}

        {/* SOUND QUIZ BUTTON */}
        {spec.mechanic === 'sound_quiz' && activeRound.soundCue && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => playEffectCue(activeRound.soundCue!)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase border-b-4 border-amber-800"
            >
              <Volume2 className="w-4 h-4" /> Play Sound Effect
            </button>
          </div>
        )}

        {/* PROGRESSIVE CLUES */}
        {spec.mechanic === 'progressive_clues' && activeRound.clues && (
          <div className="space-y-2">
            {activeRound.clues.slice(0, revealedClues).map((cl, i) => (
              <div
                key={i}
                className="px-3.5 py-2.5 rounded-xl bg-slate-900/90 border border-amber-400/30 text-xs sm:text-sm font-semibold text-amber-100"
              >
                {cl}
              </div>
            ))}
            {revealedClues < activeRound.clues.length && (
              <button
                type="button"
                onClick={() => {
                  playBlockPlace(1.1);
                  setRevealedClues((c) => Math.min(3, c + 1));
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-xs font-bold"
              >
                <HelpCircle className="w-3.5 h-3.5" /> Reveal Clue #{revealedClues + 1}
              </button>
            )}
          </div>
        )}

        {/* PRICE SLIDER */}
        {spec.mechanic === 'price_slider' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div className="w-full max-w-md p-4 rounded-xl bg-slate-900/90 border border-white/15 space-y-3 text-center">
              <p className="text-3xl font-black text-amber-300">
                {activeRound.unitPrefix || ''}
                {sliderVal}
              </p>
              <input
                type="range"
                min={activeRound.minVal ?? 0}
                max={activeRound.maxVal ?? 500}
                value={sliderVal}
                onChange={(e) => setSliderVal(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
              <div className="flex justify-between text-[11px] font-bold text-slate-400">
                <span>{activeRound.minVal}</span>
                <span>{activeRound.maxVal}</span>
              </div>
              <button
                type="button"
                onClick={handlePriceSubmit}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800 inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Lock Estimate
              </button>
            </div>
          </div>
        )}

        {/* SPOT THE DIFFERENCE DUEL */}
        {spec.mechanic === 'spot_diff' && activeRound.leftColors && activeRound.rightColors && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-6">
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-400 inline-flex items-center gap-1">
                <Eye className="w-3.5 h-3.5" /> Original Board
              </span>
              <div className="grid grid-cols-3 gap-1.5 p-2.5 rounded-xl bg-slate-900 border border-white/15">
                {activeRound.leftColors.map((col, idx) => (
                  <div
                    key={idx}
                    style={{ backgroundColor: col }}
                    className="w-12 h-12 rounded-lg border-b-4 border-black/35"
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase text-amber-300">Tap the Changed Tile →</span>
              <div className="grid grid-cols-3 gap-1.5 p-2.5 rounded-xl bg-slate-900 border-2 border-amber-400/40">
                {activeRound.rightColors.map((col, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSpotDiffClick(idx)}
                    style={{ backgroundColor: col }}
                    className="w-12 h-12 rounded-lg border-b-4 border-black/35 hover:scale-105 transition"
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* MULTIPLE CHOICE OPTIONS */}
        {activeRound.options && (
          <div className="flex-1 flex flex-col justify-center">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeRound.options.map((opt, idx) => (
                <button
                  key={opt}
                  type="button"
                  disabled={paused || feedback?.kind === 'ok'}
                  onClick={() => handleOptionPick(idx)}
                  className="px-4 py-3.5 rounded-xl bg-slate-800/95 hover:bg-amber-500 hover:text-slate-950 border-b-4 border-slate-950 text-left text-sm font-bold transition flex items-center gap-2.5"
                >
                  <span className="w-6 h-6 rounded bg-white/10 text-xs font-black flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span>{opt}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {feedback && (
          <div
            className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-2 ${
              feedback.kind === 'ok'
                ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
                : 'bg-rose-500/20 border border-rose-400/50 text-rose-200'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}
      </div>
    </div>
  );
};

export default TriviaEngine;
