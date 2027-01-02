import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Dna, FlaskConical, Sparkles, Zap } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { SCIENCE_GAME_SPECS, type CircuitTile } from '../data/cat09Science';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

// Returns port directions ['N','E','S','W'] for a tile given kind & rot (0..3)
function getTilePorts(tile: CircuitTile): string[] {
  if (tile.kind === 'source') return ['E', 'S', 'N', 'W'];
  if (tile.kind === 'bulb') return ['W', 'N', 'S', 'E'];
  if (tile.kind === 'straight') {
    return tile.rot % 2 === 0 ? ['W', 'E'] : ['N', 'S'];
  }
  if (tile.kind === 'corner') {
    // rot 0: N+E, rot 1: E+S, rot 2: S+W, rot 3: W+N
    const map = [
      ['N', 'E'],
      ['E', 'S'],
      ['S', 'W'],
      ['W', 'N'],
    ];
    return map[tile.rot % 4];
  }
  return [];
}

function solveCircuitPowered(tiles: CircuitTile[]): { powered: Set<string>; bulbLit: boolean } {
  const byKey = new Map<string, CircuitTile>();
  let source: CircuitTile | null = null;
  let bulb: CircuitTile | null = null;
  for (const t of tiles) {
    byKey.set(`${t.r},${t.c}`, t);
    if (t.kind === 'source') source = t;
    if (t.kind === 'bulb') bulb = t;
  }
  const powered = new Set<string>();
  if (!source) return { powered, bulbLit: false };

  const opp: Record<string, string> = { N: 'S', S: 'N', E: 'W', W: 'E' };
  const delta: Record<string, [number, number]> = { N: [-1, 0], S: [1, 0], E: [0, 1], W: [0, -1] };

  const q: CircuitTile[] = [source];
  powered.add(`${source.r},${source.c}`);
  while (q.length > 0) {
    const cur = q.shift()!;
    const curPorts = getTilePorts(cur);
    for (const dir of curPorts) {
      const [dr, dc] = delta[dir];
      const nk = `${cur.r + dr},${cur.c + dc}`;
      const neighbor = byKey.get(nk);
      if (neighbor && !powered.has(nk) && getTilePorts(neighbor).includes(opp[dir])) {
        powered.add(nk);
        q.push(neighbor);
      }
    }
  }
  const bulbLit = Boolean(bulb && powered.has(`${bulb.r},${bulb.c}`));
  return { powered, bulbLit };
}

const COMPLEMENT: Record<string, string> = { A: 'T', T: 'A', C: 'G', G: 'C' };

export const ScienceEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => SCIENCE_GAME_SPECS[game.id] || SCIENCE_GAME_SPECS.circuit_path_lab, [game.id]);

  const totalStages =
    spec.circuitBoards?.length ||
    spec.dialTrials?.length ||
    spec.dnaStrands?.length ||
    spec.discoveryStages?.length ||
    3;

  const [stageIdx, setStageIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // circuit_grid
  const [tiles, setTiles] = useState<CircuitTile[]>([]);

  // dial_lab
  const [valA, setValA] = useState(50);
  const [valB, setValB] = useState(50);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // dna_helix
  const [pairedBases, setPairedBases] = useState<string[]>([]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setStageIdx(0);
    setScore(0);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  useEffect(() => {
    setFeedback(null);
    if (spec.circuitBoards?.[stageIdx]) {
      setTiles(spec.circuitBoards[stageIdx].tiles.map((t) => ({ ...t })));
    }
    if (spec.dialTrials?.[stageIdx]) {
      const tr = spec.dialTrials[stageIdx];
      setValA(Math.round((tr.paramA.min + tr.paramA.max) / 2));
      setValB(Math.round((tr.paramB.min + tr.paramB.max) / 2));
    }
    setPairedBases([]);
  }, [stageIdx, runKey, game.id, spec]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: 'Experiment',
      secondaryValue: `${Math.min(stageIdx + 1, totalStages)}/${totalStages}`,
      badgeText: spec.labName,
    });
  }, [score, stageIdx, totalStages, spec.labName, onHudUpdate]);

  const finishGame = (finalScore: number) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: `Breakthrough! You completed all ${totalStages} experiments in ${spec.labName}.`,
      stats: [
        { label: 'Experiments', value: `${totalStages} / ${totalStages}` },
        { label: 'Laboratory', value: spec.labName },
        { label: 'Discovery Score', value: `${finalScore}` },
      ],
    });
  };

  const passStage = (pts: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + pts;
    setScore(nextScore);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (stageIdx + 1 >= totalStages) {
        finishGame(nextScore);
      } else {
        setStageIdx((s) => s + 1);
      }
    }, 900);
  };

  // Circuit solver
  const circuitState = useMemo(() => solveCircuitPowered(tiles), [tiles]);

  const handleRotateWire = (r: number, c: number) => {
    if (paused || feedback?.kind === 'ok') return;
    const next = tiles.map((t) =>
      t.r === r && t.c === c && (t.kind === 'straight' || t.kind === 'corner')
        ? { ...t, rot: (t.rot + 1) % 4 }
        : t
    );
    playVoxelChime(520, 0.1, 'triangle', 0.11);
    setTiles(next);
    const res = solveCircuitPowered(next);
    if (res.bulbLit) {
      passStage(320, 'Circuit energised — power reached the lamp! +320 pts');
    }
  };

  // Draw live oscilloscope wave for sound_wave_lab
  const activeDial = spec.dialTrials?.[stageIdx] || spec.dialTrials?.[0];
  useEffect(() => {
    if (spec.mechanic !== 'dial_lab' || activeDial?.visualMode !== 'wave') return;
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = 480;
    const H = 140;
    canvas.width = W;
    canvas.height = H;
    ctx.fillStyle = '#090D1F';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();

    // Target wave (gold dashed)
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    for (let x = 0; x < W; x += 2) {
      const y = H / 2 - Math.sin((x / W) * Math.PI * 2 * activeDial.paramA.target) * (activeDial.paramB.target * 0.52);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Player live wave (cyan solid)
    ctx.setLineDash([]);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x < W; x += 2) {
      const y = H / 2 - Math.sin((x / W) * Math.PI * 2 * valA) * (valB * 0.52);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [spec.mechanic, activeDial, valA, valB]);

  const handleTestDial = () => {
    if (!activeDial || feedback?.kind === 'ok') return;
    const okA = Math.abs(valA - activeDial.paramA.target) <= activeDial.paramA.tol;
    const okB = Math.abs(valB - activeDial.paramB.target) <= activeDial.paramB.tol;
    if (okA && okB) {
      passStage(300, 'Exact experimental calibration! +300 pts');
    } else {
      playErrorBuzz();
      const hints: string[] = [];
      if (!okA) hints.push(`${activeDial.paramA.label} ${valA < activeDial.paramA.target ? 'too low' : 'too high'}`);
      if (!okB) hints.push(`${activeDial.paramB.label} ${valB < activeDial.paramB.target ? 'too low' : 'too high'}`);
      setFeedback({ kind: 'bad', text: `Adjust dials: ${hints.join(' · ')}` });
    }
  };

  // DNA Helix handler
  const activeStrand = spec.dnaStrands?.[stageIdx] || 'ATCGTA';
  const handlePickBase = (base: 'A' | 'T' | 'C' | 'G') => {
    if (paused || feedback?.kind === 'ok') return;
    const nextIdx = pairedBases.length;
    const expected = COMPLEMENT[activeStrand[nextIdx]];
    if (base === expected) {
      playBlockPlace(1.0 + nextIdx * 0.1);
      const next = [...pairedBases, base];
      setPairedBases(next);
      if (next.length >= activeStrand.length) {
        passStage(280, `Double helix ${activeStrand} ↔ ${next.join('')} zipped cleanly! +280 pts`);
      }
    } else {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: `Remember Chargaff’s rule: A pairs with T, and C pairs with G!` });
    }
  };

  // Discovery Lab handler
  const activeDiscovery = spec.discoveryStages?.[stageIdx] || spec.discoveryStages?.[0];
  const handleDiscoveryPick = (idx: number) => {
    if (paused || !activeDiscovery || feedback?.kind === 'ok') return;
    if (idx === activeDiscovery.answerIndex) {
      passStage(240, `${activeDiscovery.fact} (+240 pts)`);
    } else {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Hypothesis disproved — review the specimen clue and try again!' });
    }
  };

  const renderTileGlyph = (t: CircuitTile) => {
    if (t.kind === 'source') return '⚡';
    if (t.kind === 'bulb') return '💡';
    if (t.kind === 'straight') return t.rot % 2 === 0 ? '═' : '║';
    if (t.kind === 'corner') return ['╚', '╔', '╗', '╝'][t.rot % 4];
    return '';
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
            <p className="text-[11px] font-bold uppercase tracking-widest text-teal-300">
              {spec.labName} · Experiment {stageIdx + 1} / {totalStages}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {spec.circuitBoards?.[stageIdx]?.title ||
                activeDial?.title ||
                (spec.mechanic === 'dna_helix' ? 'Pair Complementary Bases (A↔T, C↔G)' : activeDiscovery?.prompt)}
            </h3>
          </div>
          {spec.mechanic === 'dna_helix' ? (
            <Dna className="w-5 h-5 text-emerald-300 shrink-0" />
          ) : (
            <FlaskConical className="w-5 h-5 text-teal-300 shrink-0" />
          )}
        </div>

        {/* CIRCUIT GRID */}
        {spec.mechanic === 'circuit_grid' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-4 gap-2 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {Array.from({ length: 12 }).map((_, idx) => {
                const r = Math.floor(idx / 4);
                const c = idx % 4;
                const tile = tiles.find((t) => t.r === r && t.c === c);
                const lit = circuitState.powered.has(`${r},${c}`);
                return (
                  <button
                    key={`${r},${c}`}
                    type="button"
                    disabled={!tile || tile.kind === 'source' || tile.kind === 'bulb'}
                    onClick={() => handleRotateWire(r, c)}
                    className={`w-14 h-14 sm:w-16 sm:h-16 rounded-xl border-b-4 font-black text-2xl flex items-center justify-center transition ${
                      !tile
                        ? 'bg-slate-950/60 border-slate-900 cursor-default'
                        : tile.kind === 'source'
                        ? 'bg-amber-500 text-slate-950 border-amber-800'
                        : tile.kind === 'bulb'
                        ? lit
                          ? 'bg-emerald-400 text-slate-950 border-emerald-700 shadow-[0_0_24px_rgba(52,211,153,0.9)]'
                          : 'bg-slate-700 text-slate-300 border-slate-950'
                        : lit
                        ? 'bg-cyan-500 text-slate-950 border-cyan-800 hover:brightness-110'
                        : 'bg-slate-800 hover:bg-slate-700 text-sky-300 border-slate-950'
                    }`}
                  >
                    {tile ? (tile.kind === 'source' ? <Zap className="w-6 h-6" /> : renderTileGlyph(tile)) : ''}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-300">Tap the copper wire cubes to rotate 90° and deliver power to the bulb!</p>
          </div>
        )}

        {/* DIAL LAB */}
        {spec.mechanic === 'dial_lab' && activeDial && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5">
            <p className="text-xs sm:text-sm text-sky-100 text-center max-w-lg">{activeDial.goalText}</p>

            {activeDial.visualMode === 'wave' && (
              <canvas ref={waveCanvasRef} className="w-full max-w-[480px] h-[135px] rounded-xl border border-white/15" />
            )}

            {activeDial.visualMode === 'color' && (
              <div className="flex items-center gap-4">
                <div className="text-center">
                  <div
                    className="w-20 h-20 rounded-xl border-b-4 border-black/40"
                    style={{ backgroundColor: `hsl(${activeDial.paramA.target}, ${activeDial.paramB.target}%, 52%)` }}
                  />
                  <span className="text-[11px] font-bold text-amber-300">Target Flask</span>
                </div>
                <div className="text-center">
                  <div
                    className="w-20 h-20 rounded-xl border-b-4 border-black/40"
                    style={{ backgroundColor: `hsl(${valA}, ${valB}%, 52%)` }}
                  />
                  <span className="text-[11px] font-bold text-sky-300">Your Mix</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-md">
              <label className="p-3 rounded-xl bg-slate-900/90 border border-white/10 text-xs font-bold flex flex-col gap-1.5">
                <span>
                  {activeDial.paramA.label}: <strong className="text-amber-300">{valA}{activeDial.paramA.unit}</strong>
                </span>
                <input
                  type="range"
                  min={activeDial.paramA.min}
                  max={activeDial.paramA.max}
                  value={valA}
                  onChange={(e) => setValA(Number(e.target.value))}
                  className="accent-amber-400"
                />
              </label>
              <label className="p-3 rounded-xl bg-slate-900/90 border border-white/10 text-xs font-bold flex flex-col gap-1.5">
                <span>
                  {activeDial.paramB.label}: <strong className="text-sky-300">{valB}{activeDial.paramB.unit}</strong>
                </span>
                <input
                  type="range"
                  min={activeDial.paramB.min}
                  max={activeDial.paramB.max}
                  value={valB}
                  onChange={(e) => setValB(Number(e.target.value))}
                  className="accent-sky-400"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={handleTestDial}
              className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800"
            >
              <CheckCircle2 className="w-4 h-4" /> Run Calibration Test
            </button>
          </div>
        )}

        {/* DNA HELIX */}
        {spec.mechanic === 'dna_helix' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div className="flex items-center gap-2">
              {activeStrand.split('').map((base, idx) => {
                const matched = pairedBases[idx];
                const isNext = idx === pairedBases.length;
                return (
                  <div key={idx} className="flex flex-col items-center gap-1.5">
                    <div className="w-11 h-11 rounded-lg bg-indigo-600 border-b-4 border-indigo-900 font-black text-base flex items-center justify-center">
                      {base}
                    </div>
                    <div className="h-3 w-1 bg-white/30" />
                    <div
                      className={`w-11 h-11 rounded-lg border-b-4 font-black text-base flex items-center justify-center ${
                        matched
                          ? 'bg-emerald-500 text-slate-950 border-emerald-800'
                          : isNext
                          ? 'bg-amber-400/25 border-amber-400 text-amber-200 animate-pulse'
                          : 'bg-slate-800 border-slate-950 text-slate-500'
                      }`}
                    >
                      {matched || '?'}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2.5">
              {(['A', 'T', 'C', 'G'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => handlePickBase(b)}
                  className="w-14 h-14 rounded-xl bg-teal-600 hover:bg-teal-500 border-b-4 border-teal-900 font-black text-lg"
                >
                  {b}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* DISCOVERY LAB */}
        {spec.mechanic === 'discovery_lab' && activeDiscovery && (
          <div className="flex-1 flex flex-col justify-center gap-3.5">
            <div className="px-3.5 py-2 rounded-lg bg-teal-500/15 border border-teal-400/35 text-xs font-black tracking-widest uppercase text-teal-200 self-start">
              {activeDiscovery.diagramTag}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeDiscovery.options.map((opt, idx) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => handleDiscoveryPick(idx)}
                  className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-teal-600 border-b-4 border-slate-950 text-left text-sm font-bold transition"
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

export default ScienceEngine;
