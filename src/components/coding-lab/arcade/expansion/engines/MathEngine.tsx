import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, CheckCircle2, Cpu, Sparkles } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { MATH_GAME_SPECS } from '../data/cat13Math';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

export const MathEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => MATH_GAME_SPECS[game.id] || MATH_GAME_SPECS.number_pyramid, [game.id]);

  const totalStages =
    spec.sudokuBoards?.length ||
    spec.binaryTargets?.length ||
    spec.numberGrids?.length ||
    spec.pyramids?.length ||
    spec.labStages?.length ||
    3;

  const [stageIdx, setStageIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // sudoku_4x4
  const [sudokuVals, setSudokuVals] = useState<number[]>([]);
  // binary_bits (5 bits: 16, 8, 4, 2, 1)
  const [bits, setBits] = useState<number[]>([0, 0, 0, 0, 0]);
  // number_grid
  const [pickedCells, setPickedCells] = useState<number[]>([]);
  // pyramid
  const [midLeft, setMidLeft] = useState('');
  const [midRight, setMidRight] = useState('');
  const [apex, setApex] = useState('');

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setStageIdx(0);
    setScore(0);
    setStreak(0);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  useEffect(() => {
    setFeedback(null);
    setBits([0, 0, 0, 0, 0]);
    setPickedCells([]);
    setMidLeft('');
    setMidRight('');
    setApex('');
    if (spec.sudokuBoards?.[stageIdx]) {
      setSudokuVals([...spec.sudokuBoards[stageIdx].givens]);
    }
  }, [stageIdx, runKey, game.id, spec]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: 'Puzzle',
      secondaryValue: `${Math.min(stageIdx + 1, totalStages)}/${totalStages}`,
      badgeText: streak >= 2 ? `${streak}x Streak` : spec.venue,
    });
  }, [score, stageIdx, totalStages, streak, spec.venue, onHudUpdate]);

  const finishGame = (finalScore: number) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: `Mathematical mastery! You solved all ${totalStages} challenges at ${spec.venue}.`,
      stats: [
        { label: 'Puzzles Solved', value: `${totalStages} / ${totalStages}` },
        { label: 'Arena', value: spec.venue },
        { label: 'Math Score', value: `${finalScore}` },
      ],
    });
  };

  const passStage = (pts: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + pts;
    setScore(nextScore);
    setStreak((s) => s + 1);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (stageIdx + 1 >= totalStages) {
        finishGame(nextScore);
      } else {
        setStageIdx((s) => s + 1);
      }
    }, 850);
  };

  // Sudoku click cycles 1..4
  const activeSudoku = spec.sudokuBoards?.[stageIdx] || spec.sudokuBoards?.[0];
  const handleSudokuCell = (idx: number) => {
    if (paused || !activeSudoku || activeSudoku.givens[idx] !== 0 || feedback?.kind === 'ok') return;
    playBlockPlace(1.0 + (sudokuVals[idx] % 4) * 0.08);
    const next = [...sudokuVals];
    next[idx] = (next[idx] % 4) + 1;
    setSudokuVals(next);
    if (next.every((v, i) => v === activeSudoku.solution[i])) {
      passStage(350, '4×4 Logic Matrix solved cleanly! +350 pts');
    }
  };

  // Binary bits toggle
  const BIT_WEIGHTS = [16, 8, 4, 2, 1];
  const binaryTarget = spec.binaryTargets?.[stageIdx] ?? 13;
  const binaryValue = bits.reduce((sum, b, i) => sum + b * BIT_WEIGHTS[i], 0);
  const handleToggleBit = (idx: number) => {
    if (paused || feedback?.kind === 'ok') return;
    playVoxelChime(320 + (4 - idx) * 90, 0.12, 'triangle', 0.13);
    const next = bits.map((b, i) => (i === idx ? (b ? 0 : 1) : b));
    setBits(next);
    const val = next.reduce((s, b, i) => s + b * BIT_WEIGHTS[i], 0);
    if (val === binaryTarget) {
      passStage(260, `Binary ${next.join('')} = ${binaryTarget} (0x${binaryTarget.toString(16).toUpperCase()})! +260 pts`);
    }
  };

  // Number grid click
  const activeNumGrid = spec.numberGrids?.[stageIdx] || spec.numberGrids?.[0];
  const handleNumGridClick = (idx: number) => {
    if (paused || !activeNumGrid || pickedCells.includes(idx) || feedback?.kind === 'ok') return;
    const cell = activeNumGrid.cells[idx];
    if (cell.isTarget) {
      playVoxelChime(480 + pickedCells.length * 55, 0.14, 'triangle', 0.13);
      const next = [...pickedCells, idx];
      setPickedCells(next);
      const totalTargets = activeNumGrid.cells.filter((c) => c.isTarget).length;
      if (next.length >= totalTargets) {
        passStage(300, `All ${totalTargets} target blocks uncovered! +300 pts`);
      }
    } else {
      playErrorBuzz();
      setStreak(0);
      setFeedback({ kind: 'bad', text: `"${cell.label}" doesn’t satisfy the rule—check again!` });
    }
  };

  // Pyramid check
  const activePyramid = spec.pyramids?.[stageIdx] || spec.pyramids?.[0];
  const handleCheckPyramid = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePyramid || feedback?.kind === 'ok') return;
    const [a, b, c] = activePyramid.base;
    const expML = a + b;
    const expMR = b + c;
    const expTop = expML + expMR;
    if (Number(midLeft) === expML && Number(midRight) === expMR && Number(apex) === expTop) {
      passStage(300, `Pyramid complete! Apex = ${expTop}! +300 pts`);
    } else {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Remember: each upper stone is the SUM of the two stones right beneath it!' });
    }
  };

  // Math Lab choice
  const activeLab = spec.labStages?.[stageIdx] || spec.labStages?.[0];
  const handleLabPick = (idx: number) => {
    if (paused || !activeLab || feedback?.kind === 'ok') return;
    if (idx === activeLab.answerIndex) {
      passStage(240 + streak * 35, `${activeLab.explanation} (+${240 + streak * 35} pts)`);
    } else {
      playErrorBuzz();
      setStreak(0);
      setFeedback({ kind: 'bad', text: 'Double-check your mental math and try another block!' });
    }
  };

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/82 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3.5 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-300">
              {spec.venue} · Puzzle {stageIdx + 1} / {totalStages}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {activeSudoku?.title ||
                activeNumGrid?.title ||
                activePyramid?.title ||
                (spec.mechanic === 'binary_bits'
                  ? `Flip the 5 Binary Switches to Represent Decimal ${binaryTarget} (Hex 0x${binaryTarget.toString(16).toUpperCase()})!`
                  : activeLab?.prompt)}
            </h3>
          </div>
          {spec.mechanic === 'binary_bits' ? (
            <Cpu className="w-5 h-5 text-cyan-400 shrink-0" />
          ) : (
            <Calculator className="w-5 h-5 text-indigo-300 shrink-0" />
          )}
        </div>

        {/* SUDOKU 4x4 */}
        {spec.mechanic === 'sudoku_4x4' && activeSudoku && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-4 gap-1.5 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {sudokuVals.map((val, idx) => {
                const locked = activeSudoku.givens[idx] !== 0;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={locked || paused}
                    onClick={() => handleSudokuCell(idx)}
                    className={`w-14 h-14 rounded-lg border-b-4 font-black text-xl transition ${
                      locked
                        ? 'bg-slate-700 text-amber-300 border-slate-900 cursor-default'
                        : val > 0
                        ? 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-900'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-500 border-slate-950'
                    }`}
                  >
                    {val > 0 ? val : '?'}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-300">Tap empty indigo blocks to cycle 1 → 2 → 3 → 4!</p>
          </div>
        )}

        {/* BINARY BITS */}
        {spec.mechanic === 'binary_bits' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-5">
            <div className="flex items-center gap-2 sm:gap-3">
              {BIT_WEIGHTS.map((w, idx) => {
                const on = bits[idx] === 1;
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => handleToggleBit(idx)}
                    className={`w-14 sm:w-16 h-24 rounded-xl border-b-[6px] flex flex-col items-center justify-center gap-1 font-black transition ${
                      on
                        ? 'bg-cyan-400 text-slate-950 border-cyan-700 shadow-[0_0_20px_rgba(34,211,238,0.65)] scale-105'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-950'
                    }`}
                  >
                    <span className="text-[11px] opacity-75">+{w}</span>
                    <span className="text-2xl">{on ? '1' : '0'}</span>
                  </button>
                );
              })}
            </div>
            <div className="px-4 py-2 rounded-xl bg-slate-900 border border-white/15 text-sm font-black">
              Current Sum: <span className="text-cyan-300">{binaryValue}</span> · Target:{' '}
              <span className="text-amber-300">{binaryTarget}</span>
            </div>
          </div>
        )}

        {/* NUMBER GRID */}
        {spec.mechanic === 'number_grid' && activeNumGrid && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <p className="text-xs text-slate-300">{activeNumGrid.prompt}</p>
            <div className="grid grid-cols-4 gap-2 max-w-md w-full">
              {activeNumGrid.cells.map((cell, idx) => {
                const found = pickedCells.includes(idx);
                return (
                  <button
                    key={`${cell.label}-${idx}`}
                    type="button"
                    disabled={found || paused}
                    onClick={() => handleNumGridClick(idx)}
                    className={`h-14 rounded-xl border-b-4 font-black text-base transition ${
                      found
                        ? 'bg-emerald-500 text-slate-950 border-emerald-800'
                        : 'bg-slate-800 hover:bg-indigo-600 text-white border-slate-950'
                    }`}
                  >
                    {cell.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* NUMBER PYRAMID */}
        {spec.mechanic === 'pyramid' && activePyramid && (
          <form onSubmit={handleCheckPyramid} className="flex-1 flex flex-col items-center justify-center gap-3">
            <input
              type="number"
              value={apex}
              onChange={(e) => setApex(e.target.value)}
              placeholder="Apex"
              className="w-24 h-12 rounded-xl bg-amber-500/20 border-2 border-amber-400 text-center text-lg font-black text-amber-200 focus:outline-none"
            />
            <div className="flex items-center gap-3">
              <input
                type="number"
                value={midLeft}
                onChange={(e) => setMidLeft(e.target.value)}
                placeholder="?"
                className="w-24 h-12 rounded-xl bg-indigo-500/20 border-2 border-indigo-400 text-center text-lg font-black text-white focus:outline-none"
              />
              <input
                type="number"
                value={midRight}
                onChange={(e) => setMidRight(e.target.value)}
                placeholder="?"
                className="w-24 h-12 rounded-xl bg-indigo-500/20 border-2 border-indigo-400 text-center text-lg font-black text-white focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3">
              {activePyramid.base.map((n, i) => (
                <div
                  key={i}
                  className="w-24 h-12 rounded-xl bg-slate-800 border-b-4 border-slate-950 flex items-center justify-center text-lg font-black text-emerald-300"
                >
                  {n}
                </div>
              ))}
            </div>
            <button
              type="submit"
              className="mt-2 inline-flex items-center gap-1.5 px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800"
            >
              <CheckCircle2 className="w-4 h-4" /> Verify Pyramid
            </button>
          </form>
        )}

        {/* MATH LAB */}
        {spec.mechanic === 'math_lab' && activeLab && (
          <div className="flex-1 flex flex-col justify-center gap-4">
            <div className="flex flex-col items-center gap-3">
              <span className="px-4 py-1.5 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-sm font-black tracking-wider text-indigo-200">
                {activeLab.visualBadge}
              </span>
              {activeLab.bars && (
                <div className="flex items-end gap-4 h-28 px-5 pt-4 pb-2 rounded-xl bg-slate-900/90 border border-white/15">
                  {activeLab.bars.map((bar) => (
                    <div key={bar.label} className="flex flex-col items-center gap-1">
                      <span className="text-[11px] font-black text-amber-300">{bar.value}</span>
                      <div
                        className="w-10 rounded-t bg-sky-500 border-b-2 border-sky-800"
                        style={{ height: `${Math.max(16, bar.value * 3)}px` }}
                      />
                      <span className="text-[10px] font-bold text-slate-400">{bar.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeLab.options.map((opt, idx) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => handleLabPick(idx)}
                  className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-indigo-600 border-b-4 border-slate-950 text-left text-sm font-bold transition"
                >
                  {opt}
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

export default MathEngine;
