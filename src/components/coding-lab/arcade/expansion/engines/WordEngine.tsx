import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Delete, Lightbulb, RotateCcw, Shuffle, Sparkles } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { WORD_GAME_SPECS } from '../data/cat02Word';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

function shuffleArray<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = seed + 17;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export const WordEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => WORD_GAME_SPECS[game.id] || WORD_GAME_SPECS.anagram_market, [game.id]);

  const [roundIdx, setRoundIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [streak, setStreak] = useState(0);
  const [solved, setSolved] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // tile_build state
  const [pickedIndices, setPickedIndices] = useState<number[]>([]);
  const [shuffleSeed, setShuffleSeed] = useState(1);

  // ladder state
  const [ladderHistory, setLadderHistory] = useState<string[]>([]);
  const [ladderInput, setLadderInput] = useState('');

  // word_grid state
  const [selectedCells, setSelectedCells] = useState<number[]>([]);
  const [foundWords, setFoundWords] = useState<string[]>([]);

  // order_blocks state
  const [orderedPicked, setOrderedPicked] = useState<number[]>([]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  const activeRound = spec.rounds[roundIdx] || spec.rounds[0];

  const poolItems = useMemo(() => {
    if (!activeRound.tilePool) return [];
    return shuffleArray(activeRound.tilePool, shuffleSeed + roundIdx * 31 + runKey * 7);
  }, [activeRound.tilePool, shuffleSeed, roundIdx, runKey]);

  const shuffledParts = useMemo(() => {
    if (!activeRound.orderedParts) return [];
    const indexed = activeRound.orderedParts.map((text, origIdx) => ({ text, origIdx }));
    const res = shuffleArray(indexed, roundIdx * 43 + runKey * 13 + 5);
    // Avoid accidentally starting already sorted
    if (res.length > 1 && res.every((r, i) => r.origIdx === i)) {
      const first = res.shift()!;
      res.push(first);
    }
    return res;
  }, [activeRound.orderedParts, roundIdx, runKey]);

  useEffect(() => {
    setRoundIdx(0);
    setScore(0);
    setLives(3);
    setStreak(0);
    setSolved(0);
    setShowHint(false);
    setFeedback(null);
    setPickedIndices([]);
    setLadderHistory(spec.rounds[0]?.startWord ? [spec.rounds[0].startWord] : []);
    setLadderInput('');
    setSelectedCells([]);
    setFoundWords([]);
    setOrderedPicked([]);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id, spec]);

  useEffect(() => {
    if (activeRound.startWord) {
      setLadderHistory([activeRound.startWord]);
      setLadderInput('');
    }
  }, [roundIdx, activeRound.startWord]);

  useEffect(() => {
    onHudUpdate({
      score,
      lives,
      maxLives: 3,
      secondaryLabel: 'Stage',
      secondaryValue: `${Math.min(roundIdx + 1, spec.rounds.length)}/${spec.rounds.length}`,
      badgeText: streak >= 2 ? `${streak}x Streak` : spec.badge,
    });
  }, [score, lives, roundIdx, spec.rounds.length, streak, spec.badge, onHudUpdate]);

  const finishGame = (finalScore: number, finalSolved: number, won: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (won) playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: won
        ? `Word mastery achieved! You completed all ${spec.rounds.length} stages in ${spec.venue}.`
        : `Session complete with ${finalSolved} of ${spec.rounds.length} stages cleared.`,
      stats: [
        { label: 'Stages Cleared', value: `${finalSolved} / ${spec.rounds.length}` },
        { label: 'Venue', value: spec.venue },
        { label: 'Best Streak', value: `${streak}x` },
      ],
    });
  };

  const advanceRound = (bonus: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + bonus;
    const nextSolved = solved + 1;
    setScore(nextScore);
    setSolved(nextSolved);
    setStreak((s) => s + 1);
    setFeedback({ kind: 'ok', text: msg });

    window.setTimeout(() => {
      if (roundIdx + 1 >= spec.rounds.length) {
        finishGame(nextScore, nextSolved, true);
      } else {
        setRoundIdx((r) => r + 1);
        setShowHint(false);
        setFeedback(null);
        setPickedIndices([]);
        setSelectedCells([]);
        setFoundWords([]);
        setOrderedPicked([]);
      }
    }, 850);
  };

  const registerMistake = (msg: string) => {
    playErrorBuzz();
    const nextLives = lives - 1;
    setLives(nextLives);
    setStreak(0);
    setFeedback({ kind: 'bad', text: msg });
    if (nextLives <= 0) {
      window.setTimeout(() => finishGame(score, solved, false), 900);
    }
  };

  // Keyboard shortcuts for tile_build
  useEffect(() => {
    if (paused || feedback?.kind === 'ok') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (spec.mechanic === 'tile_build') {
        if (e.key === 'Backspace') {
          setPickedIndices((prev) => prev.slice(0, -1));
          return;
        }
        const upper = e.key.toUpperCase();
        if (/^[A-Z]$/.test(upper)) {
          const foundIdx = poolItems.findIndex((tile, idx) => tile === upper && !pickedIndices.includes(idx));
          if (foundIdx >= 0) {
            playBlockPlace(1 + pickedIndices.length * 0.08);
            setPickedIndices((prev) => [...prev, foundIdx]);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paused, feedback, spec.mechanic, poolItems, pickedIndices]);

  // Built string for tile_build
  const builtTileWord = useMemo(() => {
    if (activeRound.lockedPattern) {
      let pickPos = 0;
      return activeRound.lockedPattern
        .split('')
        .map((ch) => {
          if (ch !== '_') return ch;
          const idx = pickedIndices[pickPos];
          pickPos += 1;
          return idx !== undefined ? poolItems[idx] : '_';
        })
        .join('');
    }
    return pickedIndices.map((idx) => poolItems[idx] || '').join('');
  }, [activeRound.lockedPattern, pickedIndices, poolItems]);

  const handleSubmitTileBuild = () => {
    if (paused || !activeRound.targetWord || feedback?.kind === 'ok') return;
    if (builtTileWord === activeRound.targetWord) {
      const pts = (showHint ? 160 : 240) + streak * 45;
      advanceRound(pts, `Crafted "${activeRound.targetWord}"! +${pts} pts`);
    } else {
      registerMistake(`"${builtTileWord.replace(/_/g, '·')}" doesn’t match yet. Check the clue and try again!`);
      setPickedIndices([]);
    }
  };

  const handleSubmitLadderStep = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (paused || feedback?.kind === 'ok') return;
    const candidate = ladderInput.trim().toUpperCase();
    const current = ladderHistory[ladderHistory.length - 1] || activeRound.startWord || '';
    if (candidate.length !== current.length) {
      registerMistake(`Enter a ${current.length}-letter word.`);
      return;
    }
    let diffs = 0;
    for (let i = 0; i < current.length; i += 1) {
      if (current[i] !== candidate[i]) diffs += 1;
    }
    if (diffs !== 1) {
      registerMistake(`Change exactly ONE letter from ${current}.`);
      return;
    }
    const allowed = activeRound.validStepWords || [];
    if (candidate !== activeRound.goalWord && !allowed.includes(candidate)) {
      registerMistake(`"${candidate}" isn’t on this workshop’s ladder path. Try the hint!`);
      return;
    }
    playBlockPlace(1.15);
    const nextHist = [...ladderHistory, candidate];
    setLadderHistory(nextHist);
    setLadderInput('');
    setFeedback(null);

    if (candidate === activeRound.goalWord) {
      const pts = (showHint ? 200 : 300) + Math.max(0, ((activeRound.maxSteps || 5) - (nextHist.length - 1)) * 40);
      advanceRound(pts, `Ladder complete: ${activeRound.startWord} → ${activeRound.goalWord}! +${pts} pts`);
    } else if (nextHist.length - 1 >= (activeRound.maxSteps || 6)) {
      registerMistake(`Out of rungs! Resetting ladder to ${activeRound.startWord}.`);
      setLadderHistory([activeRound.startWord || '']);
    }
  };

  const handleGridCellClick = (cellIdx: number) => {
    if (paused || feedback?.kind === 'ok' || !activeRound.gridRows) return;
    const next = selectedCells.includes(cellIdx)
      ? selectedCells.filter((c) => c !== cellIdx)
      : [...selectedCells, cellIdx];
    playVoxelChime(440 + next.length * 45, 0.1, 'triangle', 0.1);
    setSelectedCells(next);

    const flat = activeRound.gridRows.join('');
    const spelled = next.map((i) => flat[i]).join('');
    const targets = activeRound.hiddenWords || [];
    if (targets.includes(spelled) && !foundWords.includes(spelled)) {
      playSuccessChord();
      const updated = [...foundWords, spelled];
      setFoundWords(updated);
      setSelectedCells([]);
      setScore((s) => s + 110);
      if (updated.length >= targets.length) {
        const pts = (showHint ? 160 : 240) + streak * 40;
        advanceRound(pts, `Found every hidden word (${targets.join(', ')})! +${pts} pts`);
      } else {
        setFeedback({ kind: 'ok', text: `Found "${spelled}"! ${targets.length - updated.length} left.` });
        window.setTimeout(() => setFeedback(null), 700);
      }
    }
  };

  const handleSubmitOrder = () => {
    if (paused || !activeRound.orderedParts || feedback?.kind === 'ok') return;
    const isExact =
      orderedPicked.length === shuffledParts.length &&
      orderedPicked.every((shuffleIdx, pos) => shuffledParts[shuffleIdx]?.origIdx === pos);
    if (isExact) {
      const pts = (showHint ? 180 : 260) + streak * 40;
      advanceRound(pts, `Perfect sequence! +${pts} pts`);
    } else {
      registerMistake('The sequence is slightly out of order—try reading how one block leads to the next.');
      setOrderedPicked([]);
    }
  };

  const handleSemanticChoice = (optIdx: number) => {
    if (paused || feedback?.kind === 'ok') return;
    if (optIdx === activeRound.answerIndex) {
      const pts = (showHint ? 150 : 220) + streak * 40;
      advanceRound(pts, `${activeRound.explanation || 'Spot on!'} +${pts} pts`);
    } else {
      registerMistake('Not quite that block—read the sentence context carefully.');
    }
  };

  const accent = game.accentPrimary || '#F59E0B';

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={accent} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/80 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3.5 overflow-y-auto">
        {/* Top Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
              {spec.venue} · Stage {roundIdx + 1} of {spec.rounds.length}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white leading-snug">
              {activeRound.prompt}
            </h3>
          </div>
          {activeRound.clue && (
            <button
              type="button"
              onClick={() => setShowHint((h) => !h)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold hover:bg-amber-500/30 transition"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              {showHint ? 'Hide Hint' : 'Hint'}
            </button>
          )}
        </div>

        {showHint && activeRound.clue && (
          <div className="px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-400/35 text-xs text-amber-100 font-medium">
            Clue: {activeRound.clue}
          </div>
        )}

        {/* MECHANIC 1: TILE BUILD */}
        {spec.mechanic === 'tile_build' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div className="flex flex-wrap items-center justify-center gap-2 min-h-[60px] px-4 py-3 rounded-xl bg-slate-900/90 border-2 border-white/15">
              {(activeRound.lockedPattern
                ? builtTileWord.split('')
                : Array.from({ length: Math.max(activeRound.targetWord?.length || 5, pickedIndices.length) }).map(
                    (_, i) => (pickedIndices[i] !== undefined ? poolItems[pickedIndices[i]] : '')
                  )
              ).map((ch, idx) => (
                <div
                  key={idx}
                  className={`min-w-[42px] h-12 px-2.5 rounded-lg flex items-center justify-center text-lg font-black tracking-wider border-b-4 transition ${
                    ch && ch !== '_'
                      ? 'bg-amber-500 text-slate-950 border-amber-700 shadow-lg'
                      : 'bg-slate-800/80 text-slate-500 border-slate-950 border-dashed'
                  }`}
                >
                  {ch === '_' ? '' : ch}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 max-w-xl">
              {poolItems.map((tile, idx) => {
                const used = pickedIndices.includes(idx);
                return (
                  <button
                    key={`${tile}-${idx}`}
                    type="button"
                    disabled={used || paused}
                    onClick={() => {
                      playBlockPlace(0.95 + idx * 0.06);
                      setPickedIndices((prev) => [...prev, idx]);
                    }}
                    className={`min-w-[48px] h-12 px-3 rounded-lg font-black text-base tracking-wide border-b-4 transition active:translate-y-0.5 ${
                      used
                        ? 'bg-slate-800/40 text-slate-600 border-slate-900 cursor-not-allowed'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-900 shadow'
                    }`}
                  >
                    {tile}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setPickedIndices((p) => p.slice(0, -1))}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border-b-2 border-slate-950"
              >
                <Delete className="w-3.5 h-3.5" /> Undo
              </button>
              <button
                type="button"
                onClick={() => {
                  setPickedIndices([]);
                  setShuffleSeed((s) => s + 1);
                  playBlockPlace(1.2);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border-b-2 border-slate-950"
              >
                <Shuffle className="w-3.5 h-3.5" /> Shuffle
              </button>
              <button
                type="button"
                onClick={handleSubmitTileBuild}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase tracking-wider border-b-4 border-emerald-800"
              >
                <CheckCircle2 className="w-4 h-4" /> Submit Word
              </button>
            </div>
          </div>
        )}

        {/* MECHANIC 2: WORD LADDER */}
        {spec.mechanic === 'ladder' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div className="flex flex-wrap items-center justify-center gap-2">
              {ladderHistory.map((w, idx) => (
                <React.Fragment key={`${w}-${idx}`}>
                  <div className="px-3.5 py-2 rounded-lg bg-sky-600/90 border-b-4 border-sky-900 font-black tracking-widest text-base">
                    {w}
                  </div>
                  <span className="text-slate-400 font-bold">→</span>
                </React.Fragment>
              ))}
              <div className="px-3.5 py-2 rounded-lg bg-amber-500 text-slate-950 border-b-4 border-amber-800 font-black tracking-widest text-base">
                {activeRound.goalWord}
              </div>
            </div>

            <form onSubmit={handleSubmitLadderStep} className="flex items-center gap-2 w-full max-w-sm">
              <input
                type="text"
                value={ladderInput}
                onChange={(e) => setLadderInput(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                maxLength={activeRound.startWord?.length || 5}
                placeholder={`Next ${activeRound.startWord?.length || 4}-letter rung`}
                className="flex-1 px-3.5 py-2.5 rounded-lg bg-slate-900 border-2 border-white/20 text-white font-black tracking-widest text-center uppercase focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800"
              >
                Step
              </button>
            </form>
            <p className="text-xs text-slate-400">
              Rungs used: {ladderHistory.length - 1} / {activeRound.maxSteps || 5}
            </p>
          </div>
        )}

        {/* MECHANIC 3: WORD GRID (6x6) */}
        {spec.mechanic === 'word_grid' && activeRound.gridRows && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-5">
            <div className="grid grid-cols-6 gap-1.5 p-2.5 rounded-xl bg-slate-900/90 border border-white/15">
              {activeRound.gridRows.join('').split('').map((ch, idx) => {
                const isSelected = selectedCells.includes(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleGridCellClick(idx)}
                    className={`w-10 h-10 sm:w-11 sm:h-11 rounded-md font-black text-sm border-b-4 transition ${
                      isSelected
                        ? 'bg-amber-400 text-slate-950 border-amber-700 scale-105'
                        : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-950'
                    }`}
                  >
                    {ch}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-2.5 min-w-[170px]">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Target Words</p>
              {(activeRound.hiddenWords || []).map((w) => {
                const isFound = foundWords.includes(w);
                return (
                  <div
                    key={w}
                    className={`px-3 py-2 rounded-lg border text-sm font-black tracking-wider flex items-center justify-between ${
                      isFound
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 line-through'
                        : 'bg-slate-900/80 border-white/15 text-white'
                    }`}
                  >
                    <span>{w}</span>
                    {isFound && <CheckCircle2 className="w-4 h-4 text-emerald-300" />}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => setSelectedCells([])}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Clear Selection
              </button>
            </div>
          </div>
        )}

        {/* MECHANIC 4: ORDER BLOCKS */}
        {spec.mechanic === 'order_blocks' && (
          <div className="flex-1 flex flex-col gap-3">
            <div className="p-3 rounded-xl bg-slate-900/85 border border-white/15 min-h-[82px] space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                Your Sequence ({orderedPicked.length}/{shuffledParts.length})
              </p>
              {orderedPicked.length === 0 ? (
                <p className="text-xs text-slate-400">Tap the voxel planks below in the right order.</p>
              ) : (
                orderedPicked.map((sIdx, pos) => (
                  <div key={sIdx} className="text-xs sm:text-sm font-semibold text-white bg-emerald-600/25 border border-emerald-400/40 rounded-lg px-3 py-1.5">
                    {pos + 1}. {shuffledParts[sIdx]?.text}
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {shuffledParts.map((part, idx) => {
                const picked = orderedPicked.includes(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={picked || paused}
                    onClick={() => {
                      playBlockPlace(0.95 + orderedPicked.length * 0.1);
                      setOrderedPicked((prev) => [...prev, idx]);
                    }}
                    className={`text-left px-3.5 py-2.5 rounded-lg border-b-4 text-xs sm:text-sm font-semibold transition ${
                      picked
                        ? 'bg-slate-800/40 text-slate-500 border-slate-900 cursor-not-allowed'
                        : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-950'
                    }`}
                  >
                    {part.text}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setOrderedPicked([])}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                Reset
              </button>
              <button
                type="button"
                disabled={orderedPicked.length !== shuffledParts.length}
                onClick={handleSubmitOrder}
                className="px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-black uppercase border-b-4 border-emerald-800"
              >
                Check Order
              </button>
            </div>
          </div>
        )}

        {/* MECHANIC 5: SEMANTIC MATCH */}
        {spec.mechanic === 'semantic_match' && (
          <div className="flex-1 flex flex-col justify-center gap-4">
            {activeRound.highlightSentence && (
              <div className="p-4 rounded-xl bg-slate-900/90 border border-white/15 text-center text-sm sm:text-base font-bold text-sky-100">
                {activeRound.highlightSentence}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(activeRound.options || []).map((opt, idx) => (
                <button
                  key={opt}
                  type="button"
                  disabled={paused || feedback?.kind === 'ok'}
                  onClick={() => handleSemanticChoice(idx)}
                  className="px-4 py-3 rounded-xl bg-slate-800/95 hover:bg-indigo-600/80 border-b-4 border-slate-950 hover:border-indigo-900 text-left text-sm font-bold text-white transition flex items-center gap-2.5"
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

export default WordEngine;
