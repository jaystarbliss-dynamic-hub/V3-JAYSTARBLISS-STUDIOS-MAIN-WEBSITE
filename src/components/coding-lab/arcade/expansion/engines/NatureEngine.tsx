import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Droplets, Leaf, Shield, Sparkles, Volume2 } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { NATURE_GAME_SPECS, type SeasonChoice } from '../data/cat10Nature';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import {
  playBirdCall,
  playBlockPlace,
  playErrorBuzz,
  playSuccessChord,
  playVictoryFanfare,
} from '../../voxel/voxelSound';

function checkConnected(
  start: { r: number; c: number },
  goal: { r: number; c: number },
  placed: Set<string>
): boolean {
  const pass = new Set([...placed, `${start.r},${start.c}`, `${goal.r},${goal.c}`]);
  const q = [start];
  const seen = new Set([`${start.r},${start.c}`]);
  while (q.length > 0) {
    const cur = q.shift()!;
    if (cur.r === goal.r && cur.c === goal.c) return true;
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      const k = `${nr},${nc}`;
      if (nr >= 0 && nr < 5 && nc >= 0 && nc < 5 && pass.has(k) && !seen.has(k)) {
        seen.add(k);
        q.push({ r: nr, c: nc });
      }
    }
  }
  return false;
}

export const NatureEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => NATURE_GAME_SPECS[game.id] || NATURE_GAME_SPECS.coral_gardener, [game.id]);

  const totalStages =
    spec.habitatStages?.length || (spec.mechanic === 'eco_seasons' ? 5 : spec.fieldItems?.length || 4);

  const [stageIdx, setStageIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // habitat_grid
  const [placed, setPlaced] = useState<string[]>([]);

  // eco_seasons
  const [water, setWater] = useState(55);
  const [bio, setBio] = useState(55);
  const [shelter, setShelter] = useState(55);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setStageIdx(0);
    setScore(0);
    setFeedback(null);
    setPlaced([]);
    setWater(55);
    setBio(55);
    setShelter(55);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: spec.mechanic === 'eco_seasons' ? 'Season' : 'Stage',
      secondaryValue: `${Math.min(stageIdx + 1, totalStages)}/${totalStages}`,
      badgeText: spec.reserveName,
    });
  }, [score, stageIdx, totalStages, spec.mechanic, spec.reserveName, onHudUpdate]);

  const finishGame = (finalScore: number, summary: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    playVictoryFanfare();
    onGameOver({
      score: Math.max(120, finalScore),
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: summary,
      stats: [
        { label: 'Reserve', value: spec.reserveName },
        { label: 'Progress', value: `${totalStages} / ${totalStages}` },
        { label: 'Eco Score', value: `${finalScore}` },
      ],
    });
  };

  // Habitat Grid
  const activeHabitat = spec.habitatStages?.[stageIdx] || spec.habitatStages?.[0];
  const handleToggleHabitat = (r: number, c: number) => {
    if (paused || !activeHabitat || feedback?.kind === 'ok') return;
    const key = `${r},${c}`;
    if (
      (r === activeHabitat.start.r && c === activeHabitat.start.c) ||
      (r === activeHabitat.goal.r && c === activeHabitat.goal.c) ||
      activeHabitat.hazards.some((h) => h.r === r && h.c === c)
    ) {
      return;
    }
    playBlockPlace(1.05);
    const next = placed.includes(key)
      ? placed.filter((k) => k !== key)
      : placed.length < activeHabitat.budget
      ? [...placed, key]
      : placed;
    setPlaced(next);

    if (checkConnected(activeHabitat.start, activeHabitat.goal, new Set(next))) {
      playSuccessChord();
      const pts = 320 + Math.max(0, (activeHabitat.budget - next.length) * 25);
      const nextScore = score + pts;
      setScore(nextScore);
      setFeedback({ kind: 'ok', text: `Ecological corridor thriving! +${pts} eco points` });
      window.setTimeout(() => {
        if (stageIdx + 1 >= (spec.habitatStages?.length || 1)) {
          finishGame(nextScore, `Ecosystem restored! Wildlife now thrives across ${spec.reserveName}.`);
        } else {
          setStageIdx((s) => s + 1);
          setPlaced([]);
          setFeedback(null);
        }
      }, 900);
    }
  };

  // Eco Seasons
  const SEASONS = ['Spring', 'Summer', 'Late Summer', 'Autumn', 'Winter'];
  const handleSeasonAction = (choice: SeasonChoice) => {
    if (paused || finishedRef.current) return;
    playSuccessChord();
    const drain = 8;
    const nW = Math.max(0, Math.min(100, water + choice.dWater - drain));
    const nB = Math.max(0, Math.min(100, bio + choice.dBio - drain));
    const nS = Math.max(0, Math.min(100, shelter + choice.dShelter - drain));
    setWater(nW);
    setBio(nB);
    setShelter(nS);
    const roundPts = Math.round((nW + nB + nS) * 0.9);
    const nextScore = score + roundPts;
    setScore(nextScore);
    setFeedback({ kind: 'ok', text: `${SEASONS[stageIdx]} action applied: ${choice.note}` });

    if (stageIdx + 1 >= 5) {
      window.setTimeout(
        () =>
          finishGame(
            nextScore + (nW >= 50 && nB >= 50 && nS >= 50 ? 250 : 0),
            `Five thriving seasons completed at ${spec.reserveName}!`
          ),
        800
      );
    } else {
      setStageIdx((s) => s + 1);
    }
  };

  // Nature Field
  const activeField = spec.fieldItems?.[stageIdx] || spec.fieldItems?.[0];
  const handleFieldChoice = (idx: number) => {
    if (paused || !activeField || feedback?.kind === 'ok') return;
    if (idx === activeField.correctBin) {
      playSuccessChord();
      const nextScore = score + 240;
      setScore(nextScore);
      setFeedback({ kind: 'ok', text: `${activeField.fact} (+240 pts)` });
      window.setTimeout(() => {
        if (stageIdx + 1 >= (spec.fieldItems?.length || 1)) {
          finishGame(nextScore, `Field naturalist badge earned at ${spec.reserveName}!`);
        } else {
          setStageIdx((s) => s + 1);
          setFeedback(null);
        }
      }, 900);
    } else {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Not quite that ecological category—try again!' });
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
            <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-300">
              {spec.reserveName} · {spec.mechanic === 'eco_seasons' ? SEASONS[Math.min(stageIdx, 4)] : `Stage ${stageIdx + 1}/${totalStages}`}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {activeHabitat?.title ||
                (spec.mechanic === 'eco_seasons'
                  ? 'Choose a Seasonal Conservation Plan to Balance All 3 Meters!'
                  : activeField?.prompt)}
            </h3>
          </div>
          <Leaf className="w-5 h-5 text-emerald-400 shrink-0" />
        </div>

        {/* HABITAT GRID */}
        {spec.mechanic === 'habitat_grid' && activeHabitat && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-5 gap-1.5 p-2.5 rounded-xl bg-slate-900/95 border border-white/15">
              {Array.from({ length: 25 }).map((_, idx) => {
                const r = Math.floor(idx / 5);
                const c = idx % 5;
                const key = `${r},${c}`;
                const isStart = r === activeHabitat.start.r && c === activeHabitat.start.c;
                const isGoal = r === activeHabitat.goal.r && c === activeHabitat.goal.c;
                const isHaz = activeHabitat.hazards.some((h) => h.r === r && h.c === c);
                const isPlaced = placed.includes(key);

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isHaz || paused}
                    onClick={() => handleToggleHabitat(r, c)}
                    style={{ backgroundColor: isPlaced ? activeHabitat.tileColor : undefined }}
                    className={`w-12 h-12 rounded-lg border-b-4 font-black text-[10px] transition ${
                      isHaz
                        ? 'bg-stone-700 border-stone-900 text-stone-400'
                        : isStart
                        ? 'bg-amber-400 text-slate-950 border-amber-700'
                        : isGoal
                        ? 'bg-emerald-400 text-slate-950 border-emerald-700'
                        : isPlaced
                        ? 'text-white border-black/40 shadow'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-950 text-slate-500'
                    }`}
                  >
                    {isStart ? 'A' : isGoal ? 'B' : isHaz ? '✕' : isPlaced ? activeHabitat.tileLabel : ''}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-300">
              Connect Zone A to Zone B using up to <strong>{activeHabitat.budget}</strong> habitat blocks ({placed.length}/{activeHabitat.budget} placed).
            </p>
          </div>
        )}

        {/* ECO SEASONS */}
        {spec.mechanic === 'eco_seasons' && spec.seasonChoices && (
          <div className="flex-1 flex flex-col justify-center gap-4">
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { label: 'Water', val: water, icon: Droplets, color: 'bg-sky-500' },
                { label: 'Biodiversity', val: bio, icon: Leaf, color: 'bg-emerald-500' },
                { label: 'Shelter', val: shelter, icon: Shield, color: 'bg-amber-500' },
              ].map((m) => (
                <div key={m.label} className="p-3 rounded-xl bg-slate-900/90 border border-white/10 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="inline-flex items-center gap-1">
                      <m.icon className="w-3.5 h-3.5" /> {m.label}
                    </span>
                    <span>{m.val}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                    <div className={`h-full ${m.color} transition-all`} style={{ width: `${m.val}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {spec.seasonChoices.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  disabled={paused}
                  onClick={() => handleSeasonAction(ch)}
                  className="p-3.5 rounded-xl bg-slate-800 hover:bg-emerald-600 border-b-4 border-slate-950 text-left flex flex-col justify-between gap-2 transition"
                >
                  <div>
                    <p className="text-sm font-black text-white">{ch.label}</p>
                    <p className="text-xs text-slate-300 mt-1">{ch.note}</p>
                  </div>
                  <div className="text-[11px] font-bold text-emerald-200 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Enact Season Plan
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* NATURE FIELD */}
        {spec.mechanic === 'nature_field' && activeField && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            {activeField.birdPattern && (
              <button
                type="button"
                onClick={() => playBirdCall(activeField.birdPattern!)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase border-b-4 border-amber-800"
              >
                <Volume2 className="w-4 h-4" /> Play Birdsong Call
              </button>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full max-w-2xl">
              {activeField.bins.map((bin, idx) => (
                <button
                  key={bin}
                  type="button"
                  onClick={() => handleFieldChoice(idx)}
                  className="px-4 py-3.5 rounded-xl bg-slate-800 hover:bg-emerald-600 border-b-4 border-slate-950 text-sm font-bold text-center transition"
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

export default NatureEngine;
