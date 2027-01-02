import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCw, Sparkles, Wrench } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { CRAFTING_GAME_SPECS } from '../data/cat14Crafting';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare } from '../../voxel/voxelSound';

export const CraftingEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => CRAFTING_GAME_SPECS[game.id] || CRAFTING_GAME_SPECS.gem_sorting_lab, [game.id]);

  const totalStages =
    spec.sokobanMaps?.length ||
    spec.packRounds?.length ||
    spec.assemblyStages?.length ||
    spec.sortItems?.length ||
    3;

  const [stageIdx, setStageIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // sokoban state
  const [player, setPlayer] = useState<{ r: number; c: number }>({ r: 2, c: 1 });
  const [crates, setCrates] = useState<Array<{ r: number; c: number }>>([]);
  const [goals, setGoals] = useState<Array<{ r: number; c: number }>>([]);
  const [walls, setWalls] = useState<Set<string>>(new Set());

  // tray_packer state (4x4 grid holding itemId or null)
  const [tray, setTray] = useState<Array<string | null>>(Array(16).fill(null));
  const [selectedItemIdx, setSelectedItemIdx] = useState(0);
  const [rotated, setRotated] = useState(false);

  // assembly_order state
  const [doneSteps, setDoneSteps] = useState<string[]>([]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  const loadSokoban = (mapIdx: number) => {
    const rows = spec.sokobanMaps?.[mapIdx] || spec.sokobanMaps?.[0];
    if (!rows) return;
    const w = new Set<string>();
    const cList: Array<{ r: number; c: number }> = [];
    const gList: Array<{ r: number; c: number }> = [];
    let p = { r: 2, c: 1 };
    rows.forEach((row, r) => {
      row.split('').forEach((ch, c) => {
        if (ch === '#') w.add(`${r},${c}`);
        if (ch === '@') p = { r, c };
        if (ch === '$') cList.push({ r, c });
        if (ch === 'O') gList.push({ r, c });
      });
    });
    setWalls(w);
    setPlayer(p);
    setCrates(cList);
    setGoals(gList);
  };

  useEffect(() => {
    setStageIdx(0);
    setScore(0);
    setStreak(0);
    setFeedback(null);
    setTray(Array(16).fill(null));
    setSelectedItemIdx(0);
    setRotated(false);
    setDoneSteps([]);
    if (spec.mechanic === 'sokoban_crate') loadSokoban(0);
    startMsRef.current = Date.now();
    finishedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, game.id]);

  useEffect(() => {
    setFeedback(null);
    setDoneSteps([]);
    setTray(Array(16).fill(null));
    setSelectedItemIdx(0);
    setRotated(false);
    if (spec.mechanic === 'sokoban_crate') loadSokoban(stageIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageIdx]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: spec.mechanic === 'rule_sorter' ? 'Sorted' : 'Build',
      secondaryValue: `${Math.min(stageIdx + 1, totalStages)}/${totalStages}`,
      badgeText: streak >= 2 ? `${streak}x Combo` : spec.benchName,
    });
  }, [score, stageIdx, totalStages, streak, spec.mechanic, spec.benchName, onHudUpdate]);

  const finishGame = (finalScore: number) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: `Craftsmanship perfected! Every build at ${spec.benchName} passed inspection.`,
      stats: [
        { label: 'Completed', value: `${totalStages} / ${totalStages}` },
        { label: 'Workbench', value: spec.benchName },
        { label: 'Craft Score', value: `${finalScore}` },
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

  // Sokoban push logic
  const moveSokoban = (dr: number, dc: number) => {
    if (paused || feedback?.kind === 'ok') return;
    const nr = player.r + dr;
    const nc = player.c + dc;
    if (walls.has(`${nr},${nc}`)) return;
    const crateIdx = crates.findIndex((c) => c.r === nr && c.c === nc);
    if (crateIdx >= 0) {
      const br = nr + dr;
      const bc = nc + dc;
      if (walls.has(`${br},${bc}`) || crates.some((c) => c.r === br && c.c === bc)) {
        playErrorBuzz();
        return;
      }
      playBlockPlace(1.15);
      const nextCrates = crates.map((c, i) => (i === crateIdx ? { r: br, c: bc } : c));
      setCrates(nextCrates);
      setPlayer({ r: nr, c: nc });
      const allOnGoals = goals.every((g) => nextCrates.some((c) => c.r === g.r && c.c === g.c));
      if (allOnGoals) {
        passStage(380, 'All warehouse crates parked on emerald bays! +380 pts');
      }
    } else {
      playBlockPlace(0.95);
      setPlayer({ r: nr, c: nc });
    }
  };

  useEffect(() => {
    if (paused || spec.mechanic !== 'sokoban_crate') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'w') { e.preventDefault(); moveSokoban(-1, 0); }
      else if (e.key === 'ArrowDown' || e.key === 's') { e.preventDefault(); moveSokoban(1, 0); }
      else if (e.key === 'ArrowLeft' || e.key === 'a') { e.preventDefault(); moveSokoban(0, -1); }
      else if (e.key === 'ArrowRight' || e.key === 'd') { e.preventDefault(); moveSokoban(0, 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Tray packer placement
  const activePack = spec.packRounds?.[stageIdx] || spec.packRounds?.[0];
  const activeItem = activePack?.items[selectedItemIdx];
  const placedIds = new Set(tray.filter(Boolean) as string[]);

  const handlePlacePackCell = (idx: number) => {
    if (paused || !activePack || !activeItem || feedback?.kind === 'ok') return;
    if (placedIds.has(activeItem.id)) return;
    const r0 = Math.floor(idx / 4);
    const c0 = idx % 4;
    const w = rotated ? activeItem.h : activeItem.w;
    const h = rotated ? activeItem.w : activeItem.h;
    if (r0 + h > 4 || c0 + w > 4) {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Piece extends outside the 4×4 tray! Try rotating (R) or moving left/up.' });
      return;
    }
    const targetCells: number[] = [];
    for (let r = r0; r < r0 + h; r += 1) {
      for (let c = c0; c < c0 + w; c += 1) {
        const ci = r * 4 + c;
        if (tray[ci]) {
          playErrorBuzz();
          setFeedback({ kind: 'bad', text: 'That slot overlaps another packed item!' });
          return;
        }
        targetCells.push(ci);
      }
    }
    playBlockPlace(1.1);
    const next = [...tray];
    targetCells.forEach((ci) => {
      next[ci] = activeItem.id;
    });
    setTray(next);
    setFeedback(null);
    const nextPlaced = new Set(next.filter(Boolean));
    const nextUnplaced = activePack.items.findIndex((it) => !nextPlaced.has(it.id));
    if (nextUnplaced >= 0) {
      setSelectedItemIdx(nextUnplaced);
    } else {
      passStage(420, 'Every item packed cleanly with zero wasted space! +420 pts');
    }
  };

  // Assembly order shuffled buttons
  const activeAssembly = spec.assemblyStages?.[stageIdx] || spec.assemblyStages?.[0];
  const shuffledAssemblySteps = useMemo(() => {
    if (!activeAssembly) return [];
    const arr = [...activeAssembly.steps];
    // Deterministic reorder so it never starts already in 1-2-3-4 order
    return [arr[2], arr[0], arr[3], arr[1]].filter(Boolean);
  }, [activeAssembly]);

  const handleAssemblyStep = (stepText: string) => {
    if (paused || !activeAssembly || feedback?.kind === 'ok' || doneSteps.includes(stepText)) return;
    const expected = activeAssembly.steps[doneSteps.length];
    if (stepText === expected) {
      playBlockPlace(1.0 + doneSteps.length * 0.12);
      const next = [...doneSteps, stepText];
      setDoneSteps(next);
      setFeedback(null);
      if (next.length >= activeAssembly.steps.length) {
        passStage(340, `${activeAssembly.title} assembled in exact precision order! +340 pts`);
      }
    } else {
      playErrorBuzz();
      setStreak(0);
      setFeedback({ kind: 'bad', text: `Not yet! Think about which base/foundation step comes #${doneSteps.length + 1}.` });
    }
  };

  // Rule sorter
  const activeSortItem = spec.sortItems?.[stageIdx] || spec.sortItems?.[0];
  const handleSortIntoBin = (binIdx: number) => {
    if (paused || !activeSortItem || feedback?.kind === 'ok') return;
    if (binIdx === activeSortItem.correctBin) {
      passStage(160 + streak * 25, `Sorted "${activeSortItem.name}" cleanly!`);
    } else {
      playErrorBuzz();
      setStreak(0);
      setFeedback({ kind: 'bad', text: 'Check the item detail tag and choose the matching classification bin!' });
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
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
              {spec.benchName} · {stageIdx + 1} / {totalStages}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {spec.mechanic === 'sokoban_crate'
                ? 'Push Every Golden Crate ($) onto the Glowing Emerald Pads (◎)!'
                : activePack?.title ||
                  activeAssembly?.title ||
                  `Sort "${activeSortItem?.name}" into the Right Classification Bin`}
            </h3>
          </div>
          <Wrench className="w-5 h-5 text-amber-400 shrink-0" />
        </div>

        {/* SOKOBAN CRATE */}
        {spec.mechanic === 'sokoban_crate' && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-5">
            <div className="grid grid-cols-6 gap-1.5 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {Array.from({ length: 30 }).map((_, idx) => {
                const r = Math.floor(idx / 6);
                const c = idx % 6;
                const isWall = walls.has(`${r},${c}`);
                const isPlayer = player.r === r && player.c === c;
                const isCrate = crates.some((cr) => cr.r === r && cr.c === c);
                const isGoal = goals.some((g) => g.r === r && g.c === c);
                return (
                  <div
                    key={idx}
                    className={`w-10 h-10 rounded-lg border-b-4 flex items-center justify-center font-black text-sm ${
                      isWall
                        ? 'bg-stone-700 border-stone-900'
                        : isPlayer
                        ? 'bg-sky-400 text-slate-950 border-sky-700'
                        : isCrate
                        ? isGoal
                          ? 'bg-emerald-400 text-slate-950 border-emerald-700'
                          : 'bg-amber-500 text-slate-950 border-amber-800'
                        : isGoal
                        ? 'bg-emerald-500/25 border-emerald-600 text-emerald-300'
                        : 'bg-slate-800 border-slate-950'
                    }`}
                  >
                    {isPlayer ? 'P' : isCrate ? '■' : isGoal ? '◎' : ''}
                  </div>
                );
              })}
            </div>
            <div className="flex flex-col items-center gap-1.5">
              <button type="button" onClick={() => moveSokoban(-1, 0)} className="w-11 h-11 rounded-lg bg-slate-800 border-b-4 border-slate-950 flex items-center justify-center"><ArrowUp className="w-5 h-5" /></button>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => moveSokoban(0, -1)} className="w-11 h-11 rounded-lg bg-slate-800 border-b-4 border-slate-950 flex items-center justify-center"><ArrowLeft className="w-5 h-5" /></button>
                <button type="button" onClick={() => moveSokoban(1, 0)} className="w-11 h-11 rounded-lg bg-slate-800 border-b-4 border-slate-950 flex items-center justify-center"><ArrowDown className="w-5 h-5" /></button>
                <button type="button" onClick={() => moveSokoban(0, 1)} className="w-11 h-11 rounded-lg bg-slate-800 border-b-4 border-slate-950 flex items-center justify-center"><ArrowRight className="w-5 h-5" /></button>
              </div>
              <button type="button" onClick={() => loadSokoban(stageIdx)} className="mt-1 px-3 py-1 rounded bg-slate-800 text-[11px] font-bold text-slate-300">Reset Room</button>
            </div>
          </div>
        )}

        {/* TRAY PACKER */}
        {spec.mechanic === 'tray_packer' && activePack && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-5">
            <div className="grid grid-cols-4 gap-1.5 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {tray.map((cellItemId, idx) => {
                const it = activePack.items.find((x) => x.id === cellItemId);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handlePlacePackCell(idx)}
                    style={{ backgroundColor: it?.color }}
                    className={`w-13 h-13 w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-b-4 text-[10px] font-black transition ${
                      it
                        ? 'border-black/40 text-slate-950 shadow'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-950 text-slate-500'
                    }`}
                  >
                    {it ? it.id.slice(0, 4).toUpperCase() : '+'}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-2 w-full max-w-[230px]">
              {activePack.items.map((it, idx) => {
                const done = placedIds.has(it.id);
                return (
                  <button
                    key={it.id}
                    type="button"
                    disabled={done}
                    onClick={() => setSelectedItemIdx(idx)}
                    className={`px-3 py-2 rounded-lg text-left text-xs font-bold border-b-4 flex items-center justify-between transition ${
                      done
                        ? 'bg-emerald-500/20 border-emerald-800 text-emerald-300 line-through'
                        : selectedItemIdx === idx
                        ? 'bg-amber-400 text-slate-950 border-amber-700'
                        : 'bg-slate-800 text-white border-slate-950'
                    }`}
                  >
                    <span>{it.label}</span>
                    <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: it.color }} />
                  </button>
                );
              })}
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRotated((r) => !r)}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-black"
                >
                  <RotateCw className="w-3.5 h-3.5" /> {rotated ? 'Vertical' : 'Horizontal'}
                </button>
                <button
                  type="button"
                  onClick={() => { setTray(Array(16).fill(null)); setSelectedItemIdx(0); }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-bold text-slate-300"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ASSEMBLY ORDER */}
        {spec.mechanic === 'assembly_order' && activeAssembly && (
          <div className="flex-1 flex flex-col justify-center gap-3.5">
            <div className="p-3 rounded-xl bg-slate-900/90 border border-white/15 space-y-1.5">
              <p className="text-[11px] font-bold uppercase text-emerald-300">
                Completed Steps ({doneSteps.length}/{activeAssembly.steps.length})
              </p>
              {doneSteps.length === 0 ? (
                <p className="text-xs text-slate-400">Select Step #1 from the blueprint cards below.</p>
              ) : (
                doneSteps.map((s, i) => (
                  <div key={s} className="text-xs font-bold text-emerald-200 bg-emerald-500/20 px-3 py-1.5 rounded-lg">
                    {i + 1}. {s}
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {shuffledAssemblySteps.map((stepText) => {
                const done = doneSteps.includes(stepText);
                return (
                  <button
                    key={stepText}
                    type="button"
                    disabled={done || paused}
                    onClick={() => handleAssemblyStep(stepText)}
                    className={`px-4 py-3 rounded-xl border-b-4 text-left text-sm font-bold transition ${
                      done
                        ? 'bg-slate-800/40 text-slate-500 border-slate-900 line-through'
                        : 'bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-white border-slate-950'
                    }`}
                  >
                    {stepText}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* RULE SORTER */}
        {spec.mechanic === 'rule_sorter' && activeSortItem && spec.sortBins && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div
              className="w-full max-w-md p-5 rounded-2xl bg-slate-900/95 border-b-[6px] border-black/50 text-center space-y-1.5"
              style={{ borderTop: `6px solid ${activeSortItem.color}` }}
            >
              <span className="text-lg font-black text-white">{activeSortItem.name}</span>
              <p className="text-xs font-semibold text-slate-300">{activeSortItem.detail}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full max-w-2xl">
              {spec.sortBins.map((bin, idx) => (
                <button
                  key={bin}
                  type="button"
                  onClick={() => handleSortIntoBin(idx)}
                  className="px-4 py-3.5 rounded-xl bg-slate-800 hover:bg-amber-500 hover:text-slate-950 border-b-4 border-slate-950 text-sm font-black text-center transition"
                >
                  {bin}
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

export default CraftingEngine;
