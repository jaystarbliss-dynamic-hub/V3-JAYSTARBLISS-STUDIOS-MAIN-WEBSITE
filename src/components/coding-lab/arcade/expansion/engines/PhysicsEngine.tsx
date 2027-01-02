import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cog, Lightbulb, Play, RotateCcw, Scale, Sparkles } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { PHYSICS_GAME_SPECS } from '../data/cat06Physics';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

function findBfsPath(
  start: { r: number; c: number },
  goal: { r: number; c: number },
  placed: Set<string>
): Array<{ r: number; c: number }> | null {
  const startKey = `${start.r},${start.c}`;
  const goalKey = `${goal.r},${goal.c}`;
  const passable = new Set<string>([...placed, startKey, goalKey]);
  const q: Array<{ r: number; c: number; path: Array<{ r: number; c: number }> }> = [
    { r: start.r, c: start.c, path: [start] },
  ];
  const seen = new Set<string>([startKey]);
  while (q.length > 0) {
    const cur = q.shift()!;
    if (cur.r === goal.r && cur.c === goal.c) return cur.path;
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      const k = `${nr},${nc}`;
      if (nr >= 0 && nr < 5 && nc >= 0 && nc < 5 && passable.has(k) && !seen.has(k)) {
        seen.add(k);
        q.push({ r: nr, c: nc, path: [...cur.path, { r: nr, c: nc }] });
      }
    }
  }
  return null;
}

export const PhysicsEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => PHYSICS_GAME_SPECS[game.id] || PHYSICS_GAME_SPECS.catapult_calibration, [game.id]);

  const totalTrials =
    spec.trajectoryTrials?.length ||
    spec.torqueTrials?.length ||
    spec.chainTrials?.length ||
    spec.gearTrials?.length ||
    3;

  const [trialIdx, setTrialIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // trajectory_lab
  const [angle, setAngle] = useState(45);
  const [power, setPower] = useState(60);
  const [firing, setFiring] = useState(false);
  const trajCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // balance_torque
  const [selectedMass, setSelectedMass] = useState<number>(4);
  const [rightWeights, setRightWeights] = useState<Record<number, number>>({}); // pos 1..4 -> mass

  // chain_flow
  const [placedCells, setPlacedCells] = useState<string[]>([]);
  const [animPath, setAnimPath] = useState<string[]>([]);

  // gear_machine
  const [gearPhase, setGearPhase] = useState(0);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setTrialIdx(0);
    setScore(0);
    setAttempts(0);
    setShowHint(false);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  useEffect(() => {
    setShowHint(false);
    setFeedback(null);
    setFiring(false);
    setRightWeights({});
    setPlacedCells([]);
    setAnimPath([]);
    if (spec.torqueTrials?.[trialIdx]) {
      setSelectedMass(spec.torqueTrials[trialIdx].availableMasses[0] || 4);
    }
  }, [trialIdx, runKey, game.id, spec]);

  // Subtle spinning gear animation
  useEffect(() => {
    if (paused || spec.mechanic !== 'gear_machine') return;
    const id = window.setInterval(() => setGearPhase((p) => (p + 8) % 360), 60);
    return () => window.clearInterval(id);
  }, [paused, spec.mechanic]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: 'Trial',
      secondaryValue: `${Math.min(trialIdx + 1, totalTrials)}/${totalTrials}`,
      badgeText: spec.venue,
    });
  }, [score, trialIdx, totalTrials, spec.venue, onHudUpdate]);

  const finishGame = (finalScore: number) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: `Engineering brilliance! You completed all ${totalTrials} physics trials at ${spec.venue}.`,
      stats: [
        { label: 'Trials Passed', value: `${totalTrials} / ${totalTrials}` },
        { label: 'Laboratory', value: spec.venue },
        { label: 'Attempts', value: `${Math.max(totalTrials, attempts)}` },
      ],
    });
  };

  const passTrial = (bonus: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + bonus;
    setScore(nextScore);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (trialIdx + 1 >= totalTrials) {
        finishGame(nextScore);
      } else {
        setTrialIdx((t) => t + 1);
      }
    }, 950);
  };

  // Draw static trajectory preview canvas
  const activeTraj = spec.trajectoryTrials?.[trialIdx] || spec.trajectoryTrials?.[0];
  useEffect(() => {
    if (spec.mechanic !== 'trajectory_lab' || !activeTraj || firing) return;
    const canvas = trajCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = 540;
    const H = 210;
    canvas.width = W;
    canvas.height = H;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, W, H);

    // Ground blocks
    for (let x = 0; x < W; x += 18) {
      ctx.fillStyle = x % 36 === 0 ? '#16A34A' : '#15803D';
      ctx.fillRect(x, H - 24, 17, 7);
      ctx.fillStyle = '#78350F';
      ctx.fillRect(x, H - 17, 17, 17);
    }

    // Target pad
    const tx = activeTraj.targetX * W;
    const tw = activeTraj.targetWidth * W;
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(tx - tw / 2, H - 30, tw, 8);
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(tx - tw / 2 + 4, H - 32, tw - 8, 3);

    // Launcher block
    const lx = 44;
    const ly = H - 34;
    ctx.fillStyle = '#64748B';
    ctx.fillRect(lx - 12, ly, 24, 12);
    const rad = (-angle * Math.PI) / 180;
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + Math.cos(rad) * 28, ly + Math.sin(rad) * 28);
    ctx.stroke();

    // Dotted initial vector guide
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    for (let i = 1; i <= 5; i += 1) {
      const px = lx + Math.cos(rad) * (28 + i * 14);
      const py = ly + Math.sin(rad) * (28 + i * 14);
      ctx.fillRect(px - 2, py - 2, 4, 4);
    }

    // Wind arrow
    if (activeTraj.wind !== 0) {
      ctx.fillStyle = '#38BDF8';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(
        `WIND: ${activeTraj.wind > 0 ? '→' : '←'} ${Math.abs(activeTraj.wind)}`,
        W - 120,
        22
      );
    }
  }, [spec.mechanic, activeTraj, angle, power, firing]);

  const handleLaunch = () => {
    if (paused || firing || !activeTraj || feedback?.kind === 'ok') return;
    setFiring(true);
    setAttempts((a) => a + 1);
    playBlockPlace(1.25);

    const canvas = trajCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = 540;
    const H = 210;
    const lx = 44;
    const ly = H - 34;
    const rad = (angle * Math.PI) / 180;
    const speed = 175 + power * 3.1;
    let vx = Math.cos(rad) * speed;
    let vy = -Math.sin(rad) * speed;
    let x = lx;
    let y = ly;
    const trail: Array<{ x: number; y: number }> = [];
    let lastTs = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(0.032, (ts - lastTs) / 1000);
      lastTs = ts;
      vx += activeTraj.wind * 1.45 * dt;
      vy += activeTraj.gravity * dt;
      x += vx * dt;
      y += vy * dt;
      trail.push({ x, y });

      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, W, H);
      for (let gx = 0; gx < W; gx += 18) {
        ctx.fillStyle = gx % 36 === 0 ? '#16A34A' : '#15803D';
        ctx.fillRect(gx, H - 24, 17, 7);
        ctx.fillStyle = '#78350F';
        ctx.fillRect(gx, H - 17, 17, 17);
      }
      const tx = activeTraj.targetX * W;
      const tw = activeTraj.targetWidth * W;
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(tx - tw / 2, H - 30, tw, 8);
      ctx.fillStyle = '#64748B';
      ctx.fillRect(lx - 12, ly, 24, 12);

      // Trail
      ctx.fillStyle = '#38BDF8';
      trail.forEach((pt, idx) => {
        if (idx % 2 === 0) ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
      });

      // Voxel projectile cube
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(x - 7, y - 7, 14, 14);
      ctx.fillStyle = '#FEF08A';
      ctx.fillRect(x - 7, y - 7, 14, 4);

      if (y >= H - 28 || x > W + 10 || x < -10) {
        const hit = x >= tx - tw / 2 - 6 && x <= tx + tw / 2 + 6;
        setFiring(false);
        if (hit) {
          const pts = showHint ? 210 : 300;
          passTrial(pts, `Direct target hit! +${pts} pts`);
        } else {
          playErrorBuzz();
          const dir = x < tx ? 'Short — boost Power or adjust Angle!' : 'Overshot — dial Power back slightly!';
          setFeedback({ kind: 'bad', text: dir });
        }
        return;
      }
      window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  };

  // Torque beam math
  const activeTorque = spec.torqueTrials?.[trialIdx] || spec.torqueTrials?.[0];
  const leftTorque = useMemo(() => {
    if (!activeTorque) return 0;
    return activeTorque.fixedWeights.reduce((sum, w) => sum + Math.abs(w.pos) * w.mass, 0);
  }, [activeTorque]);

  const rightTorque = useMemo(() => {
    return Object.entries(rightWeights).reduce((sum, [pos, mass]) => sum + Number(pos) * mass, 0);
  }, [rightWeights]);

  const handleToggleBeamSlot = (pos: number) => {
    if (paused || feedback?.kind === 'ok') return;
    playBlockPlace(0.95 + pos * 0.08);
    const next = { ...rightWeights };
    if (next[pos] === selectedMass) {
      delete next[pos];
    } else {
      next[pos] = selectedMass;
    }
    setRightWeights(next);
    setAttempts((a) => a + 1);
    const nextRight = Object.entries(next).reduce((s, [p, m]) => s + Number(p) * m, 0);
    if (nextRight === leftTorque && leftTorque > 0) {
      const pts = showHint ? 220 : 310;
      passTrial(pts, `Exact equilibrium (${leftTorque} = ${nextRight})! +${pts} pts`);
    }
  };

  // Chain flow
  const activeChain = spec.chainTrials?.[trialIdx] || spec.chainTrials?.[0];
  const handleToggleChainCell = (r: number, c: number) => {
    if (paused || !activeChain || feedback?.kind === 'ok') return;
    const key = `${r},${c}`;
    if (
      (r === activeChain.start.r && c === activeChain.start.c) ||
      (r === activeChain.goal.r && c === activeChain.goal.c) ||
      activeChain.blocked.some((b) => b.r === r && b.c === c)
    ) {
      return;
    }
    playBlockPlace(1.05);
    setAnimPath([]);
    if (placedCells.includes(key)) {
      setPlacedCells(placedCells.filter((k) => k !== key));
    } else if (placedCells.length < activeChain.maxBlocks) {
      setPlacedCells([...placedCells, key]);
    }
  };

  const handleSimulateChain = () => {
    if (paused || !activeChain || feedback?.kind === 'ok') return;
    setAttempts((a) => a + 1);
    const path = findBfsPath(activeChain.start, activeChain.goal, new Set(placedCells));
    if (!path) {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Chain broken! Connect an unbroken orthogonal line from START to GOAL.' });
      return;
    }
    path.forEach((pt, idx) => {
      window.setTimeout(() => {
        playVoxelChime(380 + idx * 55, 0.12, 'triangle', 0.12);
        setAnimPath((prev) => [...prev, `${pt.r},${pt.c}`]);
      }, idx * 120);
    });
    window.setTimeout(() => {
      const pts = 260 + Math.max(0, (activeChain.maxBlocks - placedCells.length) * 20);
      passTrial(pts, `Kinetic chain reached the goal! +${pts} pts`);
    }, path.length * 120 + 250);
  };

  // Gear machine
  const activeGear = spec.gearTrials?.[trialIdx] || spec.gearTrials?.[0];
  const handleGearPick = (idx: number) => {
    if (paused || !activeGear || feedback?.kind === 'ok') return;
    setAttempts((a) => a + 1);
    if (idx === activeGear.answerIndex) {
      const pts = 280;
      passTrial(pts, `Calibrated to ${activeGear.targetRpm} ${spec.unitLabel}! +${pts} pts`);
    } else {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Wrong mechanical ratio! Check Driver Teeth ÷ Driven Teeth.' });
    }
  };

  const tiltDeg = Math.max(-18, Math.min(18, (rightTorque - leftTorque) * 1.4));

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/82 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-orange-300">
              {spec.venue} · Trial {trialIdx + 1} / {totalTrials}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {activeTraj?.title || activeTorque?.title || activeChain?.title || activeGear?.title}
            </h3>
          </div>
          {(activeTraj?.hint || activeTorque?.hint) && (
            <button
              type="button"
              onClick={() => setShowHint((h) => !h)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold"
            >
              <Lightbulb className="w-3.5 h-3.5" /> {showHint ? 'Hide Lab Note' : 'Lab Hint'}
            </button>
          )}
        </div>

        {showHint && (activeTraj?.hint || activeTorque?.hint) && (
          <div className="px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-400/35 text-xs text-amber-100">
            {activeTraj?.hint || activeTorque?.hint}
          </div>
        )}

        {/* TRAJECTORY LAB */}
        {spec.mechanic === 'trajectory_lab' && activeTraj && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <canvas
              ref={trajCanvasRef}
              className="w-full max-w-[540px] h-[200px] rounded-xl border-2 border-white/15 bg-slate-900"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-[540px]">
              <label className="p-2.5 rounded-lg bg-slate-900/90 border border-white/10 text-xs font-bold flex flex-col gap-1">
                <span>Launch Angle: {angle}°</span>
                <input
                  type="range"
                  min={20}
                  max={75}
                  value={angle}
                  onChange={(e) => setAngle(Number(e.target.value))}
                  className="accent-amber-400"
                />
              </label>
              <label className="p-2.5 rounded-lg bg-slate-900/90 border border-white/10 text-xs font-bold flex flex-col gap-1">
                <span>{spec.unitLabel}: {power}%</span>
                <input
                  type="range"
                  min={25}
                  max={95}
                  value={power}
                  onChange={(e) => setPower(Number(e.target.value))}
                  className="accent-sky-400"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={firing || paused}
              onClick={handleLaunch}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-black text-xs uppercase tracking-wider border-b-4 border-amber-800"
            >
              <Play className="w-4 h-4" /> {firing ? 'Simulating…' : 'Launch Test'}
            </button>
          </div>
        )}

        {/* BALANCE TORQUE */}
        {spec.mechanic === 'balance_torque' && activeTorque && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <div className="flex items-center gap-4 text-xs font-bold">
              <span className="text-sky-300">Left Torque: {leftTorque}</span>
              <Scale className="w-5 h-5 text-amber-300" />
              <span className={rightTorque === leftTorque ? 'text-emerald-300' : 'text-amber-300'}>
                Right Torque: {rightTorque}
              </span>
            </div>

            {/* Tilting Beam */}
            <div className="w-full max-w-lg py-6 flex flex-col items-center">
              <div
                style={{ transform: `rotate(${tiltDeg}deg)` }}
                className="w-full transition-transform duration-300 grid grid-cols-9 items-end gap-1 border-b-8 border-amber-700 pb-1"
              >
                {[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((pos) => {
                  if (pos === 0) {
                    return (
                      <div key={pos} className="text-center text-[10px] font-black text-amber-300">
                        ▲
                      </div>
                    );
                  }
                  if (pos < 0) {
                    const fw = activeTorque.fixedWeights.find((w) => w.pos === pos);
                    return (
                      <div key={pos} className="flex flex-col items-center gap-1">
                        {fw ? (
                          <div className="px-1.5 py-2 rounded bg-sky-600 border-b-4 border-sky-900 text-[10px] font-black text-center w-full">
                            {fw.label}
                          </div>
                        ) : (
                          <div className="h-8" />
                        )}
                        <span className="text-[10px] text-slate-400">{pos}</span>
                      </div>
                    );
                  }
                  const placedMass = rightWeights[pos];
                  return (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => handleToggleBeamSlot(pos)}
                      className="flex flex-col items-center gap-1 group"
                    >
                      <div
                        className={`px-1.5 py-2 rounded border-b-4 text-[10px] font-black text-center w-full transition ${
                          placedMass
                            ? 'bg-emerald-500 text-slate-950 border-emerald-800'
                            : 'bg-slate-800 group-hover:bg-slate-700 text-slate-400 border-slate-950'
                        }`}
                      >
                        {placedMass ? `${placedMass} ${spec.unitLabel}` : '+'}
                      </div>
                      <span className="text-[10px] text-amber-300">+{pos}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs font-bold text-slate-300">Select Weight:</span>
              {activeTorque.availableMasses.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedMass(m)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black border-b-4 transition ${
                    selectedMass === m
                      ? 'bg-amber-400 text-slate-950 border-amber-700'
                      : 'bg-slate-800 text-white border-slate-950 hover:bg-slate-700'
                  }`}
                >
                  {m} {spec.unitLabel}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* CHAIN FLOW */}
        {spec.mechanic === 'chain_flow' && activeChain && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-5 gap-1.5 p-2.5 rounded-xl bg-slate-900/95 border border-white/15">
              {Array.from({ length: 25 }).map((_, idx) => {
                const r = Math.floor(idx / 5);
                const c = idx % 5;
                const key = `${r},${c}`;
                const isStart = r === activeChain.start.r && c === activeChain.start.c;
                const isGoal = r === activeChain.goal.r && c === activeChain.goal.c;
                const isBlocked = activeChain.blocked.some((b) => b.r === r && b.c === c);
                const isPlaced = placedCells.includes(key);
                const isLit = animPath.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isBlocked || paused}
                    onClick={() => handleToggleChainCell(r, c)}
                    className={`w-12 h-12 rounded-lg border-b-4 font-black text-[10px] transition ${
                      isBlocked
                        ? 'bg-stone-700 border-stone-900 text-stone-400'
                        : isLit
                        ? 'bg-amber-400 text-slate-950 border-amber-700 shadow-[0_0_15px_rgba(251,191,36,0.85)]'
                        : isStart
                        ? 'bg-sky-500 text-slate-950 border-sky-800'
                        : isGoal
                        ? 'bg-emerald-500 text-slate-950 border-emerald-800'
                        : isPlaced
                        ? 'bg-indigo-500 text-white border-indigo-800'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-950 text-slate-500'
                    }`}
                  >
                    {isStart ? 'GO' : isGoal ? 'END' : isBlocked ? '■' : isPlaced ? '═' : ''}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-bold text-slate-300">
                {spec.unitLabel}: {placedCells.length}/{activeChain.maxBlocks}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPlacedCells([]);
                  setAnimPath([]);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-bold text-slate-200"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Clear
              </button>
              <button
                type="button"
                onClick={handleSimulateChain}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase border-b-4 border-emerald-800"
              >
                <Play className="w-3.5 h-3.5" /> Simulate
              </button>
            </div>
          </div>
        )}

        {/* GEAR MACHINE */}
        {spec.mechanic === 'gear_machine' && activeGear && (
          <div className="flex-1 flex flex-col justify-center gap-4">
            <div className="p-4 rounded-xl bg-slate-900/90 border border-white/15 flex flex-col sm:flex-row items-center gap-4">
              <div className="flex items-center gap-2 shrink-0">
                <Cog
                  className="w-14 h-14 text-amber-400"
                  style={{ transform: `rotate(${gearPhase}deg)` }}
                />
                <Cog
                  className="w-10 h-10 text-sky-400 -ml-3"
                  style={{ transform: `rotate(${-gearPhase * 1.5}deg)` }}
                />
              </div>
              <p className="text-sm font-bold text-white leading-relaxed">{activeGear.prompt}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {activeGear.options.map((opt, idx) => (
                <button
                  key={opt.label}
                  type="button"
                  disabled={paused || feedback?.kind === 'ok'}
                  onClick={() => handleGearPick(idx)}
                  className="p-3.5 rounded-xl bg-slate-800 hover:bg-amber-500 hover:text-slate-950 border-b-4 border-slate-950 text-left transition"
                >
                  <p className="text-sm font-black">{opt.label}</p>
                  <p className="text-xs opacity-75 mt-0.5">{opt.note}</p>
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

export default PhysicsEngine;
