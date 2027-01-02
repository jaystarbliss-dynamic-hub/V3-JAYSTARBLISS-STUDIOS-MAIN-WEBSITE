import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, HelpCircle, Lightbulb, Search, ShieldCheck, Sparkles } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { DETECTIVE_GAME_SPECS } from '../data/cat01Detective';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

export const DetectiveEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => DETECTIVE_GAME_SPECS[game.id] || DETECTIVE_GAME_SPECS.clockmakers_alibi, [game.id]);

  const [caseIdx, setCaseIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [streak, setStreak] = useState(0);
  const [solvedCount, setSolvedCount] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // Cipher beacon animation step
  const [signalStep, setSignalStep] = useState(0);
  // Grid logic selections
  const [selectedCells, setSelectedCells] = useState<number[]>([]);
  // Colour code guesser
  const [codeGuess, setCodeGuess] = useState<string[]>([]);
  const [codeHistory, setCodeHistory] = useState<Array<{ guess: string[]; exact: number; misplaced: number }>>([]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setCaseIdx(0);
    setScore(0);
    setLives(3);
    setStreak(0);
    setSolvedCount(0);
    setShowHint(false);
    setFeedback(null);
    setSelectedCells([]);
    setCodeGuess([]);
    setCodeHistory([]);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  const activeCase = spec.cases[caseIdx] || spec.cases[0];

  useEffect(() => {
    onHudUpdate({
      score,
      lives,
      maxLives: 3,
      secondaryLabel: 'Case',
      secondaryValue: `${Math.min(caseIdx + 1, spec.cases.length)}/${spec.cases.length}`,
      badgeText: streak >= 2 ? `${streak}x Streak` : spec.locationName,
    });
  }, [score, lives, caseIdx, spec.cases.length, streak, spec.locationName, onHudUpdate]);

  // Animated flashing signal beacon for 'cipher' games
  useEffect(() => {
    if (paused || spec.mechanic !== 'cipher' || !activeCase.signalPattern?.length) return;
    const pat = activeCase.signalPattern;
    const timer = window.setInterval(() => {
      setSignalStep((s) => (s + 1) % pat.length);
    }, pat[0]?.ms || 650);
    return () => window.clearInterval(timer);
  }, [paused, spec.mechanic, activeCase]);

  const finishGame = (finalScore: number, finalSolved: number, won: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (won) playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: won
        ? `Brilliant detective work! You cracked all ${spec.cases.length} cases at ${spec.locationName}.`
        : `Investigation wrapped after solving ${finalSolved} of ${spec.cases.length} cases.`,
      stats: [
        { label: 'Cases Solved', value: `${finalSolved} / ${spec.cases.length}` },
        { label: 'Detective', value: spec.leadCharacter },
        { label: 'Location', value: spec.locationName },
        { label: 'Accuracy Bonus', value: `${streak}x` },
      ],
    });
  };

  const advanceAfterWin = (bonus: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + bonus;
    const nextSolved = solvedCount + 1;
    setScore(nextScore);
    setSolvedCount(nextSolved);
    setStreak((s) => s + 1);
    setFeedback({ kind: 'ok', text: msg });

    window.setTimeout(() => {
      if (caseIdx + 1 >= spec.cases.length) {
        finishGame(nextScore, nextSolved, true);
      } else {
        setCaseIdx((c) => c + 1);
        setShowHint(false);
        setFeedback(null);
        setSelectedCells([]);
        setCodeGuess([]);
        setCodeHistory([]);
      }
    }, 950);
  };

  const handleMistake = (msg: string) => {
    playErrorBuzz();
    const nextLives = lives - 1;
    setLives(nextLives);
    setStreak(0);
    setFeedback({ kind: 'bad', text: msg });
    if (nextLives <= 0) {
      window.setTimeout(() => finishGame(score, solvedCount, false), 900);
    }
  };

  const handleOptionSelect = (optionId: string) => {
    if (paused || feedback?.kind === 'ok' || finishedRef.current) return;
    if (optionId === activeCase.answerId) {
      const pts = (showHint ? 320 : 480) + streak * 80;
      advanceAfterWin(pts, `Case cracked! +${pts} pts`);
    } else {
      handleMistake('That clue does not fit all facts—review the evidence carefully.');
    }
  };

  const handleDiffCellClick = (idx: number) => {
    if (paused || feedback?.kind === 'ok' || finishedRef.current) return;
    if (idx === activeCase.alteredIndex) {
      const pts = (showHint ? 340 : 500) + streak * 90;
      advanceAfterWin(pts, activeCase.diffCaption || `Anomaly spotted! +${pts} pts`);
    } else {
      handleMistake('Those two voxel blocks match identically—look closer!');
    }
  };

  const toggleGridCell = (idx: number) => {
    if (paused || feedback?.kind === 'ok' || finishedRef.current) return;
    playBlockPlace(1.1);
    setSelectedCells((prev) =>
      prev.includes(idx) ? prev.filter((c) => c !== idx) : [...prev, idx]
    );
  };

  const submitGridLogic = () => {
    if (!activeCase.targetCoords) return;
    const target = [...activeCase.targetCoords].sort((a, b) => a - b);
    const mine = [...selectedCells].sort((a, b) => a - b);
    const match = target.length === mine.length && target.every((v, i) => v === mine[i]);
    if (match) {
      const pts = (showHint ? 360 : 520) + streak * 90;
      advanceAfterWin(pts, `Coordinates locked cleanly! +${pts} pts`);
    } else {
      handleMistake(`Expected ${target.length} exact coordinates. Re-check the clues!`);
    }
  };

  const handleCodeColorPick = (colorId: string) => {
    if (paused || feedback?.kind === 'ok' || finishedRef.current) return;
    const len = activeCase.secretCode?.length || 3;
    if (codeGuess.length >= len) return;
    playVoxelChime(440 + codeGuess.length * 110, 0.14);
    setCodeGuess((prev) => [...prev, colorId]);
  };

  const submitColourCode = () => {
    const secret = activeCase.secretCode || [];
    if (codeGuess.length !== secret.length) return;
    let exact = 0;
    let misplaced = 0;
    const usedSecret: boolean[] = secret.map(() => false);
    const usedGuess: boolean[] = codeGuess.map(() => false);

    for (let i = 0; i < secret.length; i += 1) {
      if (codeGuess[i] === secret[i]) {
        exact += 1;
        usedSecret[i] = true;
        usedGuess[i] = true;
      }
    }
    for (let i = 0; i < codeGuess.length; i += 1) {
      if (usedGuess[i]) continue;
      for (let j = 0; j < secret.length; j += 1) {
        if (!usedSecret[j] && codeGuess[i] === secret[j]) {
          misplaced += 1;
          usedSecret[j] = true;
          break;
        }
      }
    }

    setCodeHistory((h) => [...h, { guess: [...codeGuess], exact, misplaced }]);
    setCodeGuess([]);

    if (exact === secret.length) {
      const attempts = codeHistory.length + 1;
      const pts = Math.max(250, 680 - attempts * 70);
      advanceAfterWin(pts, `Pigment vault unlocked in ${attempts} tries! +${pts} pts`);
    } else {
      playBlockPlace(0.9);
      if (codeHistory.length + 1 >= 6) {
        handleMistake('Out of attempts on this vault—resetting deduction lock.');
        setCodeHistory([]);
      }
    }
  };

  const activeSignal = activeCase.signalPattern?.[signalStep];

  return (
    <div className="relative w-full max-w-4xl mx-auto rounded-2xl overflow-hidden border-2 border-slate-700/80 shadow-2xl bg-slate-950">
      {/* Animated Voxel Environment Header Banner */}
      <div className="relative h-32 sm:h-36 overflow-hidden border-b-2 border-slate-800">
        <VoxelBackdropCanvas
          biome={game.voxelBiome || 'museum'}
          accent={game.accentPrimary}
          paused={paused}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/55 to-transparent" />
        <div className="absolute bottom-3 left-4 right-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              {spec.locationName} · Lead: {spec.leadCharacter}
            </div>
            <h3 className="text-lg sm:text-xl font-black text-white leading-tight">
              {activeCase.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowHint(true)}
            disabled={showHint}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-amber-400/50 text-amber-300 text-xs font-bold disabled:opacity-50"
          >
            <Lightbulb className="w-3.5 h-3.5" />
            {showHint ? 'Hint Active' : 'Case Hint'}
          </button>
        </div>
      </div>

      {/* Interactive Investigation Workspace */}
      <div className="p-4 sm:p-5 space-y-4 bg-slate-900/95 text-slate-100">
        {/* Briefing & Evidence Board */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
          <div className="md:col-span-3 rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-sky-400">
              <Search className="w-3.5 h-3.5" />
              Case Briefing & Clues
            </div>
            <p className="text-sm font-semibold text-white">{activeCase.briefing}</p>
            <ul className="space-y-1.5 pt-1">
              {activeCase.clues.map((clue, idx) => (
                <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                  <span className="mt-0.5 w-4 h-4 rounded bg-slate-800 text-sky-300 font-black text-[10px] flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span>{clue}</span>
                </li>
              ))}
            </ul>
            {showHint && (
              <div className="mt-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/40 text-xs text-amber-200 flex items-start gap-2">
                <HelpCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>{activeCase.hint}</span>
              </div>
            )}
          </div>

          {/* Right Live Signal / Mechanic Panel */}
          <div className="md:col-span-2 rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 flex flex-col justify-center">
            {spec.mechanic === 'cipher' && activeCase.signalPattern ? (
              <div className="text-center space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Live Voxel Signal Beacon
                </div>
                <div className="flex items-center justify-center gap-2">
                  {activeCase.signalPattern.map((sig, i) => {
                    const active = i === signalStep;
                    return (
                      <div
                        key={i}
                        className="w-12 h-12 rounded-lg border-2 flex items-center justify-center font-black text-xs transition-transform"
                        style={{
                          backgroundColor: active ? sig.color : '#1E293B',
                          borderColor: active ? '#FFFFFF' : '#334155',
                          color: active ? '#0F172A' : '#64748B',
                          transform: active ? 'scale(1.12)' : 'scale(0.95)',
                          boxShadow: active ? `0 0 18px ${sig.color}` : 'none',
                        }}
                      >
                        {sig.label}
                      </div>
                    );
                  })}
                </div>
                {activeSignal && (
                  <div className="text-xs font-bold text-sky-300">{activeCase.cipherRule}</div>
                )}
              </div>
            ) : (
              <div className="text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-emerald-400 mx-auto" />
                <div className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                  {spec.mechanic === 'visual_diff'
                    ? 'Compare Both Voxel Frames'
                    : spec.mechanic === 'grid_logic'
                      ? 'Plot Exact Coordinates'
                      : spec.mechanic === 'colour_code'
                        ? 'Crack Pigment Sequence'
                        : 'Cross-Check Suspects'}
                </div>
                <p className="text-xs text-slate-400">
                  {spec.mechanic === 'visual_diff'
                    ? 'Tap the single altered block on the right-hand canvas.'
                    : spec.mechanic === 'grid_logic'
                      ? `Select ${activeCase.targetCoords?.length || 1} cell(s) on the voxel grid, then Verify.`
                      : spec.mechanic === 'colour_code'
                        ? 'Select 3 pigments and test for Exact vs Misplaced clues.'
                        : 'Select the record that breaks or fulfills every rule.'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Mechanic Interaction Area */}
        {(spec.mechanic === 'alibi' || spec.mechanic === 'cipher') && activeCase.options && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {activeCase.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleOptionSelect(opt.id)}
                className="text-left p-3.5 rounded-xl bg-slate-800/90 hover:bg-slate-800 border-2 border-slate-700 hover:border-sky-400 transition-all group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-white group-hover:text-sky-300">
                    {opt.label}
                  </span>
                  {opt.badge && (
                    <span className="text-[11px] font-bold text-amber-300 font-mono">
                      {opt.badge}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-300 mt-1">{opt.detail}</p>
              </button>
            ))}
          </div>
        )}

        {spec.mechanic === 'visual_diff' && activeCase.basePalette && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div className="rounded-xl bg-slate-950 p-3 border border-slate-800">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" /> Original Archive
              </div>
              <div className="grid grid-cols-4 gap-1.5 max-w-[220px] mx-auto">
                {activeCase.basePalette.map((hex, idx) => (
                  <div
                    key={idx}
                    className="aspect-square rounded border-2 border-black/30 shadow-inner"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-slate-950 p-3 border-2 border-sky-500/50">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300 mb-2 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Tap Altered Voxel Block
              </div>
              <div className="grid grid-cols-4 gap-1.5 max-w-[220px] mx-auto">
                {activeCase.basePalette.map((hex, idx) => {
                  const color = idx === activeCase.alteredIndex ? activeCase.alteredColor || hex : hex;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleDiffCellClick(idx)}
                      aria-label={`Inspect block ${idx + 1}`}
                      className="aspect-square rounded border-2 border-black/30 hover:scale-105 hover:border-white transition-transform shadow-inner"
                      style={{ backgroundColor: color }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {spec.mechanic === 'grid_logic' && activeCase.axisLabels && (
          <div className="flex flex-col items-center gap-3">
            <div className="inline-block rounded-xl bg-slate-950 p-3.5 border border-slate-800">
              <div className="grid grid-cols-5 gap-1.5 items-center">
                <div />
                {activeCase.axisLabels.cols.map((c) => (
                  <div key={c} className="text-center text-[11px] font-black text-sky-300">
                    {c}
                  </div>
                ))}
                {activeCase.axisLabels.rows.map((r, rIdx) => (
                  <React.Fragment key={r}>
                    <div className="text-right pr-2 text-[11px] font-black text-amber-300">{r}</div>
                    {[0, 1, 2, 3].map((cIdx) => {
                      const idx = rIdx * 4 + cIdx;
                      const picked = selectedCells.includes(idx);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => toggleGridCell(idx)}
                          className={`w-12 h-12 rounded-lg border-2 font-black text-xs transition-all ${
                            picked
                              ? 'bg-sky-500 border-white text-slate-950 shadow-lg scale-105'
                              : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-sky-400'
                          }`}
                        >
                          {picked ? '★' : `${activeCase.axisLabels!.cols[cIdx][0]}${r[0]}`}
                        </button>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedCells([])}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                Clear Grid
              </button>
              <button
                type="button"
                onClick={submitGridLogic}
                className="px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                Verify Coordinates
              </button>
            </div>
          </div>
        )}

        {spec.mechanic === 'colour_code' && activeCase.paletteColors && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-center gap-2">
              {activeCase.paletteColors.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => handleCodeColorPick(col.id)}
                  className="px-3.5 py-2 rounded-xl border-2 border-slate-700 hover:border-white bg-slate-800 text-xs font-bold text-white inline-flex items-center gap-2"
                >
                  <span className="w-4 h-4 rounded-sm border border-black/40" style={{ backgroundColor: col.hex }} />
                  {col.name}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-center gap-2.5">
              {[0, 1, 2].map((slot) => {
                const cid = codeGuess[slot];
                const col = activeCase.paletteColors?.find((c) => c.id === cid);
                return (
                  <div
                    key={slot}
                    className="w-12 h-12 rounded-xl border-2 border-dashed border-slate-600 flex items-center justify-center text-xs font-black"
                    style={col ? { backgroundColor: col.hex, borderStyle: 'solid', borderColor: '#FFF' } : undefined}
                  >
                    {!col && slot + 1}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => setCodeGuess([])}
                className="px-3 py-2 rounded-lg bg-slate-800 text-xs font-bold text-slate-300"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={codeGuess.length < 3}
                onClick={submitColourCode}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-black"
              >
                Test Code
              </button>
            </div>

            {codeHistory.length > 0 && (
              <div className="max-w-md mx-auto space-y-1.5 pt-1">
                {codeHistory.map((row, idx) => (
                  <div key={idx} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                    <div className="flex items-center gap-1.5">
                      {row.guess.map((gid, j) => {
                        const hex = activeCase.paletteColors?.find((c) => c.id === gid)?.hex || '#64748B';
                        return <span key={j} className="w-5 h-5 rounded border border-black/40" style={{ backgroundColor: hex }} />;
                      })}
                    </div>
                    <span className="font-bold text-emerald-400">Exact: {row.exact}</span>
                    <span className="font-bold text-amber-300">Misplaced: {row.misplaced}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-extrabold text-center ${
              feedback.kind === 'ok'
                ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
                : 'bg-rose-500/20 border border-rose-400/50 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>
    </div>
  );
};
