import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Play, Sparkles, Volume2 } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { MEMORY_GAME_SPECS } from '../data/cat03Memory';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import {
  playBlockPlace,
  playDrumOrInstrument,
  playErrorBuzz,
  playSuccessChord,
  playVictoryFanfare,
  playVoxelChime,
} from '../../voxel/voxelSound';

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const out = [...arr];
  let s = seed + 97;
  for (let i = out.length - 1; i > 0; i -= 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export const MemoryEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => MEMORY_GAME_SPECS[game.id] || MEMORY_GAME_SPECS.pattern_parade, [game.id]);

  const [roundIdx, setRoundIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [streak, setStreak] = useState(0);
  const [phase, setPhase] = useState<'watch' | 'recall'>('watch');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // sequence_pad
  const [targetSeq, setTargetSeq] = useState<number[]>([]);
  const [litPad, setLitPad] = useState<number | null>(null);
  const [userSeq, setUserSeq] = useState<number[]>([]);

  // grid_flash
  const [gridTargets, setGridTargets] = useState<number[]>([]);
  const [gridLitCell, setGridLitCell] = useState<number | null>(null);
  const [gridPicks, setGridPicks] = useState<number[]>([]);

  // pair_flip
  const [cards, setCards] = useState<Array<{ id: number; key: string; label: string; color: string; matched: boolean }>>([]);
  const [flipped, setFlipped] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);

  // scene_study
  const [studyLeft, setStudyLeft] = useState(5);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);
  const timersRef = useRef<number[]>([]);

  const clearTimers = () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
  };

  useEffect(() => () => clearTimers(), []);

  // Reset whole run
  useEffect(() => {
    clearTimers();
    setRoundIdx(0);
    setScore(0);
    setLives(3);
    setStreak(0);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  // Setup each round
  useEffect(() => {
    clearTimers();
    setFeedback(null);

    if (spec.mechanic === 'sequence_pad' && spec.pads) {
      const len = Math.min(7, 3 + roundIdx);
      const seq: number[] = [];
      let s = (roundIdx + 1) * 73 + runKey * 19 + game.id.length * 11;
      for (let i = 0; i < len; i += 1) {
        s = (s * 1664525 + 1013904223) >>> 0;
        seq.push(s % spec.pads.length);
      }
      setTargetSeq(seq);
      setUserSeq([]);
      setPhase('watch');
      playSequenceDemo(seq);
    } else if (spec.mechanic === 'grid_flash') {
      const size = (spec.gridSize || 4) * (spec.gridSize || 4);
      const count = Math.min(7, 3 + roundIdx);
      const all = Array.from({ length: size }, (_, i) => i);
      const picked = seededShuffle(all, roundIdx * 53 + runKey * 23 + game.id.length * 7).slice(0, count);
      setGridTargets(picked);
      setGridPicks([]);
      setPhase('watch');

      if (spec.orderMatters) {
        picked.forEach((cell, idx) => {
          const t1 = window.setTimeout(() => {
            setGridLitCell(cell);
            playVoxelChime(420 + idx * 70, 0.16, 'triangle', 0.12);
          }, 350 + idx * 620);
          const t2 = window.setTimeout(() => setGridLitCell(null), 350 + idx * 620 + 420);
          timersRef.current.push(t1, t2);
        });
        const doneT = window.setTimeout(() => {
          setGridLitCell(null);
          setPhase('recall');
        }, 350 + picked.length * 620 + 200);
        timersRef.current.push(doneT);
      } else {
        const doneT = window.setTimeout(() => {
          setPhase('recall');
        }, 2200 + roundIdx * 280);
        timersRef.current.push(doneT);
      }
    } else if (spec.mechanic === 'pair_flip' && spec.pairSymbols) {
      const pairCount = roundIdx === 0 ? 4 : Math.min(6, spec.pairSymbols.length);
      const subset = spec.pairSymbols.slice(0, pairCount);
      const deck = seededShuffle(
        [...subset, ...subset].map((item, idx) => ({
          id: idx,
          key: item.key,
          label: item.label,
          color: item.color,
          matched: false,
        })),
        roundIdx * 37 + runKey * 17 + 9
      );
      setCards(deck);
      setFlipped([]);
      setMoves(0);
      setPhase('watch');
      const hideT = window.setTimeout(() => setPhase('recall'), 1900);
      timersRef.current.push(hideT);
    } else if (spec.mechanic === 'scene_study' && spec.scenes) {
      const scene = spec.scenes[roundIdx] || spec.scenes[0];
      setStudyLeft(scene.studySeconds);
      setPhase('watch');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundIdx, runKey, game.id]);

  // Countdown for scene_study
  useEffect(() => {
    if (paused || spec.mechanic !== 'scene_study' || phase !== 'watch') return;
    if (studyLeft <= 0) {
      setPhase('recall');
      playBlockPlace(1.2);
      return;
    }
    const id = window.setTimeout(() => setStudyLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [paused, spec.mechanic, phase, studyLeft]);

  useEffect(() => {
    onHudUpdate({
      score,
      lives,
      maxLives: 3,
      secondaryLabel: 'Round',
      secondaryValue: `${Math.min(roundIdx + 1, spec.roundsCount)}/${spec.roundsCount}`,
      badgeText: phase === 'watch' ? 'Observe' : spec.reverseOrder ? 'Reverse Recall' : 'Recall',
    });
  }, [score, lives, roundIdx, spec.roundsCount, phase, spec.reverseOrder, onHudUpdate]);

  const playSequenceDemo = (seq: number[]) => {
    clearTimers();
    setPhase('watch');
    seq.forEach((padIdx, step) => {
      const t1 = window.setTimeout(() => {
        setLitPad(padIdx);
        const p = spec.pads?.[padIdx];
        if (p) playDrumOrInstrument(p.voice || 'bell', p.freq, 0, 0.16);
      }, 360 + step * 580);
      const t2 = window.setTimeout(() => setLitPad(null), 360 + step * 580 + 360);
      timersRef.current.push(t1, t2);
    });
    const endT = window.setTimeout(() => {
      setLitPad(null);
      setPhase('recall');
    }, 360 + seq.length * 580 + 180);
    timersRef.current.push(endT);
  };

  const finishGame = (finalScore: number, won: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearTimers();
    if (won) playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: won
        ? `Razor-sharp recall! You cleared every observation round at ${spec.venue}.`
        : `Great focus! You reached Round ${roundIdx + 1} of ${spec.roundsCount} at ${spec.venue}.`,
      stats: [
        { label: 'Rounds Completed', value: `${won ? spec.roundsCount : roundIdx} / ${spec.roundsCount}` },
        { label: 'Venue', value: spec.venue },
        { label: 'Streak', value: `${streak}x` },
      ],
    });
  };

  const winRound = (pts: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + pts;
    setScore(nextScore);
    setStreak((s) => s + 1);
    setFeedback({ kind: 'ok', text: msg });
    const t = window.setTimeout(() => {
      if (roundIdx + 1 >= spec.roundsCount) {
        finishGame(nextScore, true);
      } else {
        setRoundIdx((r) => r + 1);
      }
    }, 850);
    timersRef.current.push(t);
  };

  const failAttempt = (msg: string) => {
    playErrorBuzz();
    const nextLives = lives - 1;
    setLives(nextLives);
    setStreak(0);
    setFeedback({ kind: 'bad', text: msg });
    if (nextLives <= 0) {
      const t = window.setTimeout(() => finishGame(score, false), 900);
      timersRef.current.push(t);
    }
  };

  // Handlers
  const handlePadTap = (padIdx: number) => {
    if (paused || phase !== 'recall' || feedback?.kind === 'ok' || !spec.pads) return;
    const p = spec.pads[padIdx];
    playDrumOrInstrument(p.voice || 'bell', p.freq, 0, 0.16);
    setLitPad(padIdx);
    window.setTimeout(() => setLitPad((cur) => (cur === padIdx ? null : cur)), 200);

    const expectedSeq = spec.reverseOrder ? [...targetSeq].reverse() : targetSeq;
    const nextUser = [...userSeq, padIdx];
    const stepIdx = nextUser.length - 1;
    if (expectedSeq[stepIdx] !== padIdx) {
      setUserSeq([]);
      failAttempt(
        spec.reverseOrder
          ? 'Oops—remember to enter the glowing blocks in REVERSE order!'
          : 'Sequence slipped! Tap Replay Pattern or try again.'
      );
      return;
    }
    setUserSeq(nextUser);
    if (nextUser.length >= expectedSeq.length) {
      const pts = 220 + expectedSeq.length * 40 + streak * 35;
      winRound(pts, `Exact ${spec.reverseOrder ? 'reverse ' : ''}sequence recalled! +${pts} pts`);
    }
  };

  const handleGridTap = (cellIdx: number) => {
    if (paused || phase !== 'recall' || feedback?.kind === 'ok' || gridPicks.includes(cellIdx)) return;

    if (spec.orderMatters) {
      const expected = gridTargets[gridPicks.length];
      if (cellIdx !== expected) {
        failAttempt('Wrong stepping stone order! Follow the exact trail.');
        setGridPicks([]);
        return;
      }
      playVoxelChime(440 + gridPicks.length * 60, 0.15, 'triangle', 0.12);
      const next = [...gridPicks, cellIdx];
      setGridPicks(next);
      if (next.length >= gridTargets.length) {
        const pts = 240 + gridTargets.length * 35 + streak * 35;
        winRound(pts, `Trail traced cleanly! +${pts} pts`);
      }
    } else {
      if (!gridTargets.includes(cellIdx)) {
        failAttempt('That stone wasn’t illuminated—stay sharp!');
        return;
      }
      playVoxelChime(520 + gridPicks.length * 55, 0.14, 'triangle', 0.12);
      const next = [...gridPicks, cellIdx];
      setGridPicks(next);
      if (next.length >= gridTargets.length) {
        const pts = 210 + gridTargets.length * 35 + streak * 35;
        winRound(pts, `All ${gridTargets.length} voxel tiles restored! +${pts} pts`);
      }
    }
  };

  const handleCardFlip = (cardIdx: number) => {
    if (paused || phase !== 'recall' || flipped.length >= 2) return;
    if (cards[cardIdx]?.matched || flipped.includes(cardIdx)) return;
    playBlockPlace(1.1);
    const nextFlipped = [...flipped, cardIdx];
    setFlipped(nextFlipped);

    if (nextFlipped.length === 2) {
      setMoves((m) => m + 1);
      const [a, b] = nextFlipped;
      if (cards[a].key === cards[b].key) {
        playSuccessChord();
        const updated = cards.map((c, idx) => (idx === a || idx === b ? { ...c, matched: true } : c));
        setCards(updated);
        setFlipped([]);
        setScore((s) => s + 95);
        if (updated.every((c) => c.matched)) {
          const pts = Math.max(180, 360 - moves * 12);
          winRound(pts, `Board cleared in ${moves + 1} flips! +${pts} pts`);
        }
      } else {
        const t = window.setTimeout(() => setFlipped([]), 650);
        timersRef.current.push(t);
      }
    }
  };

  const activeScene = spec.scenes?.[roundIdx] || spec.scenes?.[0];

  const handleSceneAnswer = (optIdx: number) => {
    if (paused || phase !== 'recall' || !activeScene || feedback?.kind === 'ok') return;
    if (optIdx === activeScene.answerIndex) {
      const pts = 230 + streak * 45;
      winRound(pts, `Eagle-eyed observation! +${pts} pts`);
    } else {
      failAttempt('Not quite—try recalling every corner of the voxel scene.');
    }
  };

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/80 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3.5 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-sky-300">
              {spec.venue} · Round {roundIdx + 1} of {spec.roundsCount}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {phase === 'watch'
                ? 'Watch & Memorise Carefully…'
                : spec.reverseOrder
                ? 'Now Tap the Sequence in REVERSE Order!'
                : 'Your Turn — Reproduce What You Saw!'}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {spec.mechanic === 'sequence_pad' && phase === 'recall' && (
              <button
                type="button"
                onClick={() => playSequenceDemo(targetSeq)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-xs font-bold border-b-2 border-indigo-900"
              >
                <Volume2 className="w-3.5 h-3.5" /> Replay
              </button>
            )}
            {spec.mechanic === 'scene_study' && phase === 'watch' && (
              <button
                type="button"
                onClick={() => setPhase('recall')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-black border-b-2 border-emerald-800"
              >
                <Play className="w-3.5 h-3.5" /> Ready ({studyLeft}s)
              </button>
            )}
          </div>
        </div>

        {/* MECHANIC 1: SEQUENCE PAD */}
        {spec.mechanic === 'sequence_pad' && spec.pads && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div className="flex items-center gap-1.5">
              {targetSeq.map((_, i) => (
                <span
                  key={i}
                  className={`w-3.5 h-3.5 rounded-sm border ${
                    i < userSeq.length
                      ? 'bg-emerald-400 border-emerald-200'
                      : 'bg-slate-800 border-white/20'
                  }`}
                />
              ))}
            </div>

            <div className={`grid gap-3 w-full max-w-md ${spec.pads.length <= 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {spec.pads.map((pad, idx) => {
                const active = litPad === idx;
                return (
                  <button
                    key={pad.label}
                    type="button"
                    disabled={phase !== 'recall' || paused}
                    onClick={() => handlePadTap(idx)}
                    style={{
                      backgroundColor: active ? '#FFFFFF' : pad.color,
                      boxShadow: active ? `0 0 28px ${pad.color}` : undefined,
                    }}
                    className={`h-20 sm:h-24 rounded-xl border-b-[6px] border-black/40 font-black text-sm sm:text-base tracking-wide transition transform ${
                      active ? 'scale-105 text-slate-950' : 'text-white hover:brightness-110 active:translate-y-0.5'
                    }`}
                  >
                    {pad.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* MECHANIC 2: GRID FLASH */}
        {spec.mechanic === 'grid_flash' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <p className="text-xs text-slate-300 font-semibold">
              {phase === 'watch'
                ? spec.orderMatters
                  ? 'Track each illuminated stone in exact order…'
                  : `Memorise all ${gridTargets.length} glowing voxel tiles…`
                : `Found ${gridPicks.length} / ${gridTargets.length} tiles`}
            </p>
            <div className="grid grid-cols-4 gap-2 p-3 rounded-xl bg-slate-900/90 border border-white/15">
              {Array.from({ length: 16 }).map((_, idx) => {
                const isLitWatch =
                  phase === 'watch' && (spec.orderMatters ? gridLitCell === idx : gridTargets.includes(idx));
                const isPicked = gridPicks.includes(idx);
                const glyph = spec.gridGlyphs?.[idx];
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={phase !== 'recall' || paused}
                    onClick={() => handleGridTap(idx)}
                    className={`w-14 h-14 sm:w-16 sm:h-16 rounded-lg font-black text-lg border-b-4 transition ${
                      isLitWatch
                        ? 'bg-amber-400 text-slate-950 border-amber-700 shadow-[0_0_18px_rgba(251,191,36,0.75)] scale-105'
                        : isPicked
                        ? 'bg-emerald-500 text-slate-950 border-emerald-800'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-950'
                    }`}
                  >
                    {isLitWatch || isPicked ? glyph || '◆' : glyph ? <span className="opacity-35">{glyph}</span> : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* MECHANIC 3: PAIR FLIP */}
        {spec.mechanic === 'pair_flip' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <p className="text-xs text-slate-300 font-semibold">
              {phase === 'watch' ? 'Quick peek! Memorise the carved voxel pairs…' : `Flips: ${moves} · Match all pairs`}
            </p>
            <div className="grid grid-cols-4 gap-2.5 w-full max-w-md">
              {cards.map((card, idx) => {
                const revealed = phase === 'watch' || card.matched || flipped.includes(idx);
                return (
                  <button
                    key={card.id}
                    type="button"
                    disabled={phase !== 'recall' || paused || card.matched}
                    onClick={() => handleCardFlip(idx)}
                    style={{ backgroundColor: revealed ? card.color : undefined }}
                    className={`h-16 sm:h-20 rounded-xl border-b-4 font-black text-xs sm:text-sm tracking-wide transition ${
                      revealed
                        ? 'text-white border-black/40 shadow'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-400 border-slate-950'
                    } ${card.matched ? 'opacity-70 ring-2 ring-emerald-400' : ''}`}
                  >
                    {revealed ? card.label : '?'}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* MECHANIC 4: SCENE STUDY */}
        {spec.mechanic === 'scene_study' && activeScene && (
          <div className="flex-1 flex flex-col justify-center gap-4">
            {phase === 'watch' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Eye className="w-4 h-4" /> {activeScene.title}
                  </span>
                  <span>Shutter closes in {studyLeft}s</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {activeScene.slots.map((slot) => (
                    <div
                      key={slot.label}
                      className="p-3 rounded-xl bg-slate-900/90 border-b-4 border-black/50 flex flex-col gap-1"
                      style={{ borderTop: `4px solid ${slot.color}` }}
                    >
                      <span className="text-xs font-black text-white">{slot.label}</span>
                      <span className="text-[11px] font-semibold text-slate-300">{slot.detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-slate-900/95 border border-white/15 flex items-center gap-3">
                  <EyeOff className="w-5 h-5 text-amber-400 shrink-0" />
                  <p className="text-sm sm:text-base font-bold text-white">{activeScene.question}</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {activeScene.options.map((opt, idx) => (
                    <button
                      key={opt}
                      type="button"
                      disabled={paused || feedback?.kind === 'ok'}
                      onClick={() => handleSceneAnswer(idx)}
                      className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-sky-600 border-b-4 border-slate-950 text-left text-sm font-bold text-white transition"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            )}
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

export default MemoryEngine;
