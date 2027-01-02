import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, Clock, RefreshCw, Sparkles, Zap } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { SIMULATION_GAME_SPECS } from '../data/cat12Simulation';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare } from '../../voxel/voxelSound';

interface ActiveOrder {
  id: number;
  title: string;
  stationKey: string;
  reward: number;
  patience: number; // 0..100
}

export const SimulationEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => SIMULATION_GAME_SPECS[game.id] || SIMULATION_GAME_SPECS.tiny_cafe_manager, [game.id]);

  const [orders, setOrders] = useState<ActiveOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [served, setServed] = useState(0);
  const [missed, setMissed] = useState(0);
  const [supplies, setSupplies] = useState(100);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const nextIdRef = useRef(1);
  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  const spawnOrder = (seedOffset: number): ActiveOrder => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    const tpl = spec.tasks[(id + seedOffset) % spec.tasks.length];
    return {
      id,
      title: tpl.title,
      stationKey: tpl.stationKey,
      reward: tpl.reward,
      patience: 100,
    };
  };

  useEffect(() => {
    nextIdRef.current = 1;
    const first = spawnOrder(runKey);
    const second = spawnOrder(runKey + 2);
    setOrders([first, second]);
    setSelectedOrderId(first.id);
    setServed(0);
    setMissed(0);
    setSupplies(100);
    setScore(0);
    setStreak(0);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, game.id]);

  const finishShift = (finalScore: number, finalServed: number, won: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (won) playVictoryFanfare();
    onGameOver({
      score: Math.max(80, finalScore),
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: won
        ? `Outstanding shift as ${spec.roleTitle}! You managed 10 smooth operations at ${spec.venueName}.`
        : `Shift ended after ${finalServed} completed tasks at ${spec.venueName}.`,
      stats: [
        { label: 'Tasks Completed', value: `${finalServed} / 10` },
        { label: 'Venue', value: spec.venueName },
        { label: spec.currencyLabel, value: `${finalScore}` },
      ],
    });
  };

  // Live queue patience decay + new arrivals
  useEffect(() => {
    if (paused || finishedRef.current) return;
    const timer = window.setInterval(() => {
      setOrders((prev) => {
        let expiredCount = 0;
        const aged = prev
          .map((o) => ({ ...o, patience: o.patience - 2.4 }))
          .filter((o) => {
            if (o.patience <= 0) {
              expiredCount += 1;
              return false;
            }
            return true;
          });

        if (expiredCount > 0) {
          playErrorBuzz();
          setStreak(0);
          setMissed((m) => {
            const nextM = m + expiredCount;
            if (nextM >= 4) {
              window.setTimeout(() => finishShift(score, served, false), 150);
            }
            return nextM;
          });
        }

        if (aged.length < 3 && Math.random() < 0.34) {
          aged.push(spawnOrder(aged.length));
        }
        return aged;
      });
    }, 350);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, score, served]);

  // Keep top order selected automatically
  useEffect(() => {
    if (orders.length > 0 && !orders.some((o) => o.id === selectedOrderId)) {
      setSelectedOrderId(orders[0].id);
    }
  }, [orders, selectedOrderId]);

  useEffect(() => {
    onHudUpdate({
      score,
      lives: Math.max(0, 4 - missed),
      maxLives: 4,
      secondaryLabel: 'Served',
      secondaryValue: `${served}/10`,
      badgeText: `Supplies ${supplies}%`,
    });
  }, [score, missed, served, supplies, onHudUpdate]);

  const activeOrder = orders.find((o) => o.id === selectedOrderId) || orders[0] || null;

  const handleAssignStation = (stationKey: string) => {
    if (paused || finishedRef.current || !activeOrder) return;
    if (supplies < 12) {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Supplies empty! Tap Restock Supplies first.' });
      return;
    }

    if (activeOrder.stationKey === stationKey) {
      playSuccessChord();
      const speedBonus = Math.round(activeOrder.patience * 0.6);
      const pts = activeOrder.reward * 8 + speedBonus + streak * 15;
      const nextScore = score + pts;
      const nextServed = served + 1;
      setScore(nextScore);
      setServed(nextServed);
      setStreak((s) => s + 1);
      setSupplies((sup) => Math.max(0, sup - 14));
      setOrders((prev) => {
        const remaining = prev.filter((o) => o.id !== activeOrder.id);
        if (remaining.length === 0) remaining.push(spawnOrder(nextServed));
        return remaining;
      });
      setFeedback({ kind: 'ok', text: `Completed "${activeOrder.title}"! +${pts} pts` });
      if (nextServed >= 10) {
        finishShift(nextScore + 220, nextServed, true);
      }
    } else {
      playErrorBuzz();
      setStreak(0);
      const rightStation = spec.stations.find((s) => s.key === activeOrder.stationKey)?.label || 'matching station';
      setFeedback({ kind: 'bad', text: `"${activeOrder.title}" belongs at ${rightStation}!` });
    }
  };

  const handleRestock = () => {
    if (paused) return;
    playBlockPlace(1.2);
    setSupplies(100);
    setFeedback({ kind: 'ok', text: 'Supplies restocked to 100%!' });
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
              {spec.venueName} · {spec.roleTitle}
            </p>
            <h3 className="text-sm sm:text-base font-extrabold text-white">
              Route each waiting task to its matching station before patience runs out!
            </h3>
          </div>
          <button
            type="button"
            onClick={handleRestock}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black border-b-2 transition ${
              supplies <= 28
                ? 'bg-amber-400 text-slate-950 border-amber-700 animate-pulse'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-950'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Restock ({supplies}%)
          </button>
        </div>

        {/* Waiting Queue */}
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Incoming Queue ({orders.length})
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {orders.map((order) => {
              const isSelected = activeOrder?.id === order.id;
              const stationHint = spec.stations.find((s) => s.key === order.stationKey);
              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => setSelectedOrderId(order.id)}
                  className={`p-3 rounded-xl border-b-4 text-left transition ${
                    isSelected
                      ? 'bg-indigo-600/35 border-indigo-400 ring-2 ring-amber-300'
                      : 'bg-slate-900/90 border-slate-950 hover:bg-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-black text-white truncate">{order.title}</span>
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: stationHint?.color || '#F59E0B' }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-300 mt-0.5">Needs: {stationHint?.label}</p>
                  <div className="mt-2 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        order.patience > 45 ? 'bg-emerald-400' : order.patience > 22 ? 'bg-amber-400' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.max(4, order.patience)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Operating Stations */}
        <div className="flex-1 flex flex-col justify-center gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Briefcase className="w-3.5 h-3.5" /> Dispatch to Station
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {spec.stations.map((st) => (
              <button
                key={st.key}
                type="button"
                disabled={paused || !activeOrder}
                onClick={() => handleAssignStation(st.key)}
                style={{ backgroundColor: st.color }}
                className="h-24 rounded-xl border-b-[6px] border-black/45 p-3 flex flex-col items-center justify-center gap-1.5 text-white font-black shadow-lg hover:brightness-110 active:translate-y-0.5 transition"
              >
                <Zap className="w-5 h-5 opacity-90" />
                <span className="text-sm text-center leading-tight">{st.label}</span>
              </button>
            ))}
          </div>
        </div>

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

export default SimulationEngine;
