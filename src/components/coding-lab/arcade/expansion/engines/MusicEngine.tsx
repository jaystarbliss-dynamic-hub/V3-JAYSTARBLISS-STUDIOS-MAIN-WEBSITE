import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Music, Play, Sparkles, Square, Volume2 } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { MUSIC_GAME_SPECS } from '../data/cat07Music';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import {
  playDrumOrInstrument,
  playErrorBuzz,
  playSuccessChord,
  playVictoryFanfare,
  playVoxelChime,
} from '../../voxel/voxelSound';

const PIANO_KEYS = [
  { name: 'C', freq: 523.25 },
  { name: 'D', freq: 587.33 },
  { name: 'E', freq: 659.25 },
  { name: 'F', freq: 698.46 },
  { name: 'G', freq: 783.99 },
  { name: 'A', freq: 880.0 },
  { name: 'B', freq: 987.77 },
];

export const MusicEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => MUSIC_GAME_SPECS[game.id] || MUSIC_GAME_SPECS.beat_weaver, [game.id]);

  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // step_sequencer state
  const [grid, setGrid] = useState<boolean[][]>([]);
  const [playing, setPlaying] = useState(false);
  const [playStep, setPlayStep] = useState(-1);

  // rhythm_timing state
  const [beatPhase, setBeatPhase] = useState(0); // 0..1 continuous loop
  const [beatCount, setBeatCount] = useState(0);
  const [hits, setHits] = useState(0);
  const [misses, setMisses] = useState(0);
  const [liveBpm, setLiveBpm] = useState(spec.bpm);
  const hitLoggedRef = useRef(-1);

  // ear_lab state
  const [earIdx, setEarIdx] = useState(0);
  const [sliderHz, setSliderHz] = useState(400);
  const [pickedChord, setPickedChord] = useState<string[]>([]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setScore(0);
    setStreak(0);
    setFeedback(null);
    setPlaying(false);
    setPlayStep(-1);
    setBeatPhase(0);
    setBeatCount(0);
    setHits(0);
    setMisses(0);
    setLiveBpm(spec.bpm);
    hitLoggedRef.current = -1;
    setEarIdx(0);
    setSliderHz(400);
    setPickedChord([]);
    if (spec.tracks) {
      setGrid(spec.tracks.map(() => Array(8).fill(false)));
    }
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id, spec]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: spec.mechanic === 'rhythm_timing' ? 'Hits' : spec.mechanic === 'ear_lab' ? 'Round' : 'BPM',
      secondaryValue:
        spec.mechanic === 'rhythm_timing'
          ? `${hits}/12`
          : spec.mechanic === 'ear_lab'
          ? `${Math.min(earIdx + 1, spec.earChallenges?.length || 1)}/${spec.earChallenges?.length || 1}`
          : `${spec.bpm}`,
      badgeText: streak >= 2 ? `${streak}x Groove` : spec.venue,
    });
  }, [score, hits, earIdx, streak, spec, onHudUpdate]);

  const finishGame = (finalScore: number, summary: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setPlaying(false);
    playVictoryFanfare();
    onGameOver({
      score: Math.max(100, finalScore),
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: summary,
      stats: [
        { label: 'Studio', value: spec.venue },
        { label: 'Tempo', value: `${liveBpm} BPM` },
        { label: 'Score', value: `${finalScore}` },
      ],
    });
  };

  // Step Sequencer Playback Clock
  useEffect(() => {
    if (paused || !playing || spec.mechanic !== 'step_sequencer' || !spec.tracks) return;
    const stepMs = Math.round((60000 / spec.bpm) / 2);
    const id = window.setInterval(() => {
      setPlayStep((prev) => {
        const next = (prev + 1) % 8;
        spec.tracks?.forEach((tr, rIdx) => {
          if (grid[rIdx]?.[next]) {
            playDrumOrInstrument(tr.voice, tr.freq, 0, 0.16);
          }
        });
        return next;
      });
    }, stepMs);
    return () => window.clearInterval(id);
  }, [paused, playing, spec, grid]);

  // Rhythm Timing Continuous Beat Loop
  useEffect(() => {
    if (paused || spec.mechanic !== 'rhythm_timing' || finishedRef.current) return;
    let rafId = 0;
    let lastTs = performance.now();
    let accumPhase = beatPhase;
    let localBeat = beatCount;

    const tick = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      const beatsPerSec = liveBpm / 60;
      accumPhase += dt * beatsPerSec;
      if (accumPhase >= 1) {
        accumPhase -= 1;
        localBeat += 1;
        setBeatCount(localBeat);
        const isSilent = spec.silentEveryFourth && localBeat % 4 === 0;
        if (!isSilent) {
          playDrumOrInstrument(localBeat % 4 === 1 ? 'kick' : 'hihat', 150, 0, 0.14);
        }
        if (spec.tempoShift && localBeat > 0 && localBeat % 4 === 0) {
          setLiveBpm((b) => (b < 126 ? b + 10 : 96));
        }
      }
      setBeatPhase(accumPhase);
      if (!finishedRef.current) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, spec.mechanic, liveBpm, runKey]);

  const handleRhythmStrike = () => {
    if (paused || finishedRef.current) return;
    const dist = spec.targetOffbeat
      ? Math.abs(beatPhase - 0.5)
      : Math.min(beatPhase, 1 - beatPhase);

    if (hitLoggedRef.current === beatCount) return;
    hitLoggedRef.current = beatCount;

    if (dist <= 0.24) {
      const perfect = dist <= 0.11;
      playDrumOrInstrument('snare', 220, 0, 0.18);
      const pts = (perfect ? 140 : 90) + streak * 15;
      const nextScore = score + pts;
      const nextHits = hits + 1;
      setScore(nextScore);
      setHits(nextHits);
      setStreak((s) => s + 1);
      setFeedback({ kind: 'ok', text: `${perfect ? 'PERFECT BEAT!' : 'GOOD TIMING!'} +${pts} pts` });
      if (nextHits >= 12) {
        finishGame(nextScore + 250, `Locked into the groove! 12 rhythm hits nailed at ${spec.venue}.`);
      }
    } else {
      playErrorBuzz();
      const nextMiss = misses + 1;
      setMisses(nextMiss);
      setStreak(0);
      setFeedback({ kind: 'bad', text: `Off the ${spec.targetOffbeat ? 'offbeat' : 'pulse'}! Watch the glowing marker.` });
      if (nextMiss >= 5) {
        finishGame(score, `Session complete with ${hits} rhythm hits!`);
      }
    }
  };

  // Spacebar for rhythm timing
  useEffect(() => {
    if (paused || spec.mechanic !== 'rhythm_timing') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === 'a' || e.key === 's' || e.key === 'd' || e.key === 'f') {
        e.preventDefault();
        handleRhythmStrike();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Sequencer check
  const handleCheckSequencer = () => {
    if (!spec.tracks || finishedRef.current) return;
    let exact = 0;
    let totalTargets = 0;
    let extras = 0;
    spec.tracks.forEach((tr, rIdx) => {
      for (let c = 0; c < 8; c += 1) {
        const shouldBe = tr.targetSteps.includes(c);
        const isOn = Boolean(grid[rIdx]?.[c]);
        if (shouldBe) {
          totalTargets += 1;
          if (isOn) exact += 1;
        } else if (isOn) {
          extras += 1;
        }
      }
    });
    if (exact === totalTargets && extras === 0) {
      const pts = 680 + totalTargets * 25;
      setScore(pts);
      finishGame(pts, `Masterpiece loop! Every beat tile in ${spec.venue} matched the target groove.`);
    } else {
      playErrorBuzz();
      setFeedback({
        kind: 'bad',
        text: `Matched ${exact}/${totalTargets} target notes (${extras} extra). Look for the gold dot markers!`,
      });
    }
  };

  // Ear lab helpers
  const activeEar = spec.earChallenges?.[earIdx] || spec.earChallenges?.[0];

  const playEarSample = () => {
    if (!activeEar) return;
    activeEar.playNotes.forEach((n) => {
      window.setTimeout(() => {
        playDrumOrInstrument(n.voice, n.freq, n.pan ?? 0, 0.2);
      }, n.delayMs);
    });
  };

  const advanceEar = (pts: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + pts;
    setScore(nextScore);
    setStreak((s) => s + 1);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (earIdx + 1 >= (spec.earChallenges?.length || 1)) {
        finishGame(nextScore, `Golden ears! You aced all listening rounds in ${spec.venue}.`);
      } else {
        setEarIdx((i) => i + 1);
        setPickedChord([]);
        setFeedback(null);
      }
    }, 850);
  };

  const handleEarChoice = (idx: number) => {
    if (paused || !activeEar || feedback?.kind === 'ok') return;
    if (idx === activeEar.answerIndex) {
      advanceEar(240 + streak * 35, 'Sharp musical ear! +240 pts');
    } else {
      playErrorBuzz();
      setStreak(0);
      setFeedback({ kind: 'bad', text: 'Tap "Play Audio Cue" and listen once more!' });
    }
  };

  const handleCheckFrequency = () => {
    if (!activeEar?.targetHz) return;
    const diff = Math.abs(sliderHz - activeEar.targetHz);
    if (diff <= 25) {
      advanceEar(300 - diff * 4, `Tuned within ${diff} Hz of ${activeEar.targetHz} Hz!`);
    } else {
      playErrorBuzz();
      setFeedback({
        kind: 'bad',
        text: sliderHz < activeEar.targetHz ? 'Too LOW — slide frequency UP!' : 'Too HIGH — slide frequency DOWN!',
      });
    }
  };

  const handleTogglePianoKey = (name: string, freq: number) => {
    playVoxelChime(freq, 0.25, 'triangle', 0.16);
    const next = pickedChord.includes(name)
      ? pickedChord.filter((n) => n !== name)
      : [...pickedChord, name];
    setPickedChord(next);
    if (activeEar?.targetChordNotes) {
      const target = activeEar.targetChordNotes;
      if (next.length === target.length && target.every((n) => next.includes(n))) {
        advanceEar(320, `Pure harmonic chord (${target.join('-')}) built!`);
      }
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
            <p className="text-[11px] font-bold uppercase tracking-widest text-pink-300">
              {spec.venue} · {liveBpm} BPM
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {spec.mechanic === 'step_sequencer'
                ? 'Paint the Gold-Dotted Groove Tiles & Press Play!'
                : spec.mechanic === 'rhythm_timing'
                ? spec.targetOffbeat
                  ? 'Strike on the OFFBEAT (Middle Gold Zone)!'
                  : spec.silentEveryFourth
                  ? 'Keep the Beat Even When Every 4th Pulse Goes Silent!'
                  : 'Tap the Pad or Press SPACE on Every Beat!'
                : activeEar?.prompt}
            </h3>
          </div>
          <Music className="w-5 h-5 text-pink-400 shrink-0" />
        </div>

        {/* STEP SEQUENCER */}
        {spec.mechanic === 'step_sequencer' && spec.tracks && (
          <div className="flex-1 flex flex-col justify-center gap-3">
            <div className="space-y-2 p-3 rounded-xl bg-slate-900/90 border border-white/15 overflow-x-auto">
              {spec.tracks.map((tr, rIdx) => (
                <div key={tr.label} className="flex items-center gap-2 min-w-[420px]">
                  <span className="w-20 text-xs font-black text-slate-200 shrink-0">{tr.label}</span>
                  <div className="grid grid-cols-8 gap-1.5 flex-1">
                    {Array.from({ length: 8 }).map((_, cIdx) => {
                      const active = Boolean(grid[rIdx]?.[cIdx]);
                      const isTarget = tr.targetSteps.includes(cIdx);
                      const isHead = playStep === cIdx;
                      return (
                        <button
                          key={cIdx}
                          type="button"
                          onClick={() => {
                            playDrumOrInstrument(tr.voice, tr.freq, 0, 0.16);
                            setGrid((prev) =>
                              prev.map((row, r) =>
                                r === rIdx ? row.map((v, c) => (c === cIdx ? !v : v)) : row
                              )
                            );
                          }}
                          style={{ backgroundColor: active ? tr.color : undefined }}
                          className={`h-11 rounded-lg border-b-4 flex items-center justify-center transition ${
                            active
                              ? 'border-black/40 text-white shadow'
                              : 'bg-slate-800 hover:bg-slate-700 border-slate-950'
                          } ${isHead ? 'ring-2 ring-white scale-105' : ''}`}
                        >
                          {isTarget && (
                            <span
                              className={`w-2 h-2 rounded-full ${
                                active ? 'bg-white' : 'bg-amber-400/80'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-black uppercase border-b-4 border-indigo-900"
              >
                {playing ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {playing ? 'Stop Loop' : 'Audition Loop'}
              </button>
              <button
                type="button"
                onClick={handleCheckSequencer}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase border-b-4 border-emerald-800"
              >
                <CheckCircle2 className="w-4 h-4" /> Lock In Groove
              </button>
            </div>
          </div>
        )}

        {/* RHYTHM TIMING */}
        {spec.mechanic === 'rhythm_timing' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-5">
            <div className="w-full max-w-md space-y-2">
              <div className="flex justify-between text-xs font-bold text-slate-300">
                <span>Hits: {hits} / 12</span>
                <span>
                  {spec.silentEveryFourth && beatCount % 4 === 0 ? 'SILENT PULSE!' : `Bar Beat ${(beatCount % 4) + 1}`}
                </span>
                <span>Misses: {misses} / 5</span>
              </div>
              <div className="relative h-12 rounded-xl bg-slate-900 border-2 border-white/15 overflow-hidden">
                {/* Target hit zone */}
                <div
                  className="absolute top-0 bottom-0 w-12 bg-amber-400/30 border-x-2 border-amber-400"
                  style={{ left: spec.targetOffbeat ? 'calc(50% - 24px)' : '0px' }}
                />
                {/* Moving voxel pulse block */}
                <div
                  className="absolute top-1.5 bottom-1.5 w-8 rounded-md bg-pink-500 border-b-4 border-pink-800 shadow-[0_0_16px_rgba(236,72,153,0.9)]"
                  style={{ left: `calc(${beatPhase * 100}% - 16px)` }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleRhythmStrike}
              className="w-48 h-24 rounded-2xl bg-gradient-to-b from-pink-500 to-rose-600 hover:brightness-110 active:translate-y-1 border-b-[6px] border-rose-900 text-lg font-black uppercase tracking-wider shadow-xl"
            >
              TAP BEAT!
            </button>
            <p className="text-xs text-slate-400">Desktop: press SPACE or A/S/D/F · Mobile: tap the glowing drum pad!</p>
          </div>
        )}

        {/* EAR LAB */}
        {spec.mechanic === 'ear_lab' && activeEar && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            <button
              type="button"
              onClick={playEarSample}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider border-b-4 border-amber-800"
            >
              <Volume2 className="w-4 h-4" /> Play Audio Cue
            </button>

            {spec.earSubMode === 'choice' && activeEar.options && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-xl">
                {activeEar.options.map((opt, idx) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => handleEarChoice(idx)}
                    className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-pink-600 border-b-4 border-slate-950 text-left text-sm font-bold transition"
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}

            {spec.earSubMode === 'frequency' && (
              <div className="w-full max-w-md space-y-3 p-4 rounded-xl bg-slate-900/90 border border-white/15">
                <div className="flex items-center justify-between text-sm font-black">
                  <span>Your Tone: {sliderHz} Hz</span>
                  <button
                    type="button"
                    onClick={() => playVoxelChime(sliderHz, 0.35, 'triangle', 0.18)}
                    className="px-3 py-1 rounded bg-sky-600 text-xs"
                  >
                    Test Tone
                  </button>
                </div>
                <input
                  type="range"
                  min={220}
                  max={740}
                  step={10}
                  value={sliderHz}
                  onChange={(e) => {
                    const hz = Number(e.target.value);
                    setSliderHz(hz);
                    playVoxelChime(hz, 0.12, 'triangle', 0.12);
                  }}
                  className="w-full accent-pink-400"
                />
                <button
                  type="button"
                  onClick={handleCheckFrequency}
                  className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800"
                >
                  Lock Frequency Match
                </button>
              </div>
            )}

            {spec.earSubMode === 'chord' && (
              <div className="space-y-3 w-full max-w-md">
                <div className="grid grid-cols-7 gap-1.5">
                  {PIANO_KEYS.map((k) => {
                    const active = pickedChord.includes(k.name);
                    return (
                      <button
                        key={k.name}
                        type="button"
                        onClick={() => handleTogglePianoKey(k.name, k.freq)}
                        className={`h-24 rounded-b-xl border-b-4 font-black text-sm flex items-end justify-center pb-2.5 transition ${
                          active
                            ? 'bg-amber-400 text-slate-950 border-amber-700 scale-105'
                            : 'bg-slate-100 hover:bg-white text-slate-900 border-slate-400'
                        }`}
                      >
                        {k.name}
                      </button>
                    );
                  })}
                </div>
                <p className="text-center text-xs text-slate-300">
                  Selected Notes: <strong className="text-amber-300">{pickedChord.join(' · ') || 'None'}</strong>
                </p>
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

export default MusicEngine;
