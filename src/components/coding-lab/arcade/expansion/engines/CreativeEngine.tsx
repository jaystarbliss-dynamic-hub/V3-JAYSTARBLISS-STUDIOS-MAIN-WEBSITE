import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eraser, FlipHorizontal, Palette, Play, Sparkles, Square, Trash2 } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { CREATIVE_GAME_SPECS } from '../data/cat08Creative';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare } from '../../voxel/voxelSound';

export const CreativeEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => CREATIVE_GAME_SPECS[game.id] || CREATIVE_GAME_SPECS.pixel_postcard, [game.id]);

  const totalBriefs = spec.pixelBriefs?.length || spec.composerBriefs?.length || 2;
  const [briefIdx, setBriefIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // pixel_studio state (4 frames for animation support)
  const [frames, setFrames] = useState<Array<Array<string | null>>>(() =>
    Array.from({ length: 4 }, () => Array(64).fill(null))
  );
  const [activeFrame, setActiveFrame] = useState(0);
  const [animPlaying, setAnimPlaying] = useState(false);
  const [brushColor, setBrushColor] = useState(spec.palette[0] || '#F59E0B');
  const [eraserOn, setEraserOn] = useState(false);
  const [mirrorOn, setMirrorOn] = useState(false);

  // modular_composer state
  const [slotPicks, setSlotPicks] = useState<number[]>([0, 0, 0]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setBriefIdx(0);
    setScore(0);
    setFeedback(null);
    setFrames(Array.from({ length: 4 }, () => Array(64).fill(null)));
    setActiveFrame(0);
    setAnimPlaying(false);
    setBrushColor(spec.palette[0] || '#F59E0B');
    setEraserOn(false);
    setMirrorOn(Boolean(spec.pixelBriefs?.[0]?.requireSymmetry));
    setSlotPicks([0, 0, 0]);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id, spec]);

  useEffect(() => {
    if (spec.pixelBriefs?.[briefIdx]) {
      setMirrorOn(Boolean(spec.pixelBriefs[briefIdx].requireSymmetry));
    }
  }, [briefIdx, spec.pixelBriefs]);

  // Animation loop playback
  useEffect(() => {
    if (paused || !animPlaying) return;
    const id = window.setInterval(() => {
      setActiveFrame((f) => (f + 1) % 4);
    }, 320);
    return () => window.clearInterval(id);
  }, [paused, animPlaying]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: 'Brief',
      secondaryValue: `${Math.min(briefIdx + 1, totalBriefs)}/${totalBriefs}`,
      badgeText: spec.studioName,
    });
  }, [score, briefIdx, totalBriefs, spec.studioName, onHudUpdate]);

  const finishGame = (finalScore: number) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setAnimPlaying(false);
    playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: `Gallery-worthy portfolio! You completed every creative brief at ${spec.studioName}.`,
      stats: [
        { label: 'Briefs Completed', value: `${totalBriefs} / ${totalBriefs}` },
        { label: 'Studio', value: spec.studioName },
        { label: 'Design Score', value: `${finalScore}` },
      ],
    });
  };

  const advanceBrief = (pts: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + pts;
    setScore(nextScore);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (briefIdx + 1 >= totalBriefs) {
        finishGame(nextScore);
      } else {
        setBriefIdx((b) => b + 1);
        setFrames(Array.from({ length: 4 }, () => Array(64).fill(null)));
        setActiveFrame(0);
        setAnimPlaying(false);
        setFeedback(null);
      }
    }, 900);
  };

  // Paint cell on 8x8 canvas
  const handlePaintCell = (idx: number) => {
    if (paused || feedback?.kind === 'ok') return;
    playBlockPlace(eraserOn ? 0.8 : 1.1);
    const val = eraserOn ? null : brushColor;
    const r = Math.floor(idx / 8);
    const c = idx % 8;
    const mirrorIdx = r * 8 + (7 - c);

    setFrames((prev) =>
      prev.map((frame, fIdx) => {
        if (fIdx !== activeFrame) return frame;
        const copy = [...frame];
        copy[idx] = val;
        if (mirrorOn) copy[mirrorIdx] = val;
        return copy;
      })
    );
  };

  const activePixelBrief = spec.pixelBriefs?.[briefIdx] || spec.pixelBriefs?.[0];
  const currentCanvas = frames[activeFrame] || frames[0];

  const pixelMetrics = useMemo(() => {
    const filled = currentCanvas.filter(Boolean) as string[];
    const uniqueColors = new Set(filled).size;
    let symmetric = true;
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        if (currentCanvas[r * 8 + c] !== currentCanvas[r * 8 + (7 - c)]) {
          symmetric = false;
          break;
        }
      }
    }
    return { count: filled.length, colors: uniqueColors, symmetric };
  }, [currentCanvas]);

  const handleSubmitPixelArt = () => {
    if (!activePixelBrief || feedback?.kind === 'ok') return;
    if (pixelMetrics.count < activePixelBrief.minCells) {
      playErrorBuzz();
      setFeedback({
        kind: 'bad',
        text: `Add at least ${activePixelBrief.minCells - pixelMetrics.count} more voxel tiles to complete your artwork!`,
      });
      return;
    }
    if (pixelMetrics.colors < activePixelBrief.minColors) {
      playErrorBuzz();
      setFeedback({
        kind: 'bad',
        text: `Use at least ${activePixelBrief.minColors} different palette colours for rich contrast!`,
      });
      return;
    }
    if (activePixelBrief.requireSymmetry && !pixelMetrics.symmetric) {
      playErrorBuzz();
      setFeedback({
        kind: 'bad',
        text: 'This brief requires left-to-right Mirror Symmetry! Enable Mirror Brush to align both halves.',
      });
      return;
    }
    const pts = 320 + pixelMetrics.colors * 25 + (pixelMetrics.symmetric ? 60 : 0);
    advanceBrief(pts, `Approved by the curator! +${pts} design points`);
  };

  const activeComposerBrief = spec.composerBriefs?.[briefIdx] || spec.composerBriefs?.[0];

  const handleSubmitComposition = () => {
    if (!activeComposerBrief || !spec.slots || feedback?.kind === 'ok') return;
    const chosenTags = spec.slots.map((sl, i) => sl.choices[slotPicks[i] || 0]?.tag || '');
    const targetTag = activeComposerBrief.requiredTags[0];
    const matchCount = chosenTags.filter((t) => t === targetTag).length;
    if (matchCount >= activeComposerBrief.requiredTags.length) {
      const pts = 260 + matchCount * 40;
      advanceBrief(pts, `${activeComposerBrief.client} loved your design! +${pts} pts`);
    } else {
      playErrorBuzz();
      setFeedback({
        kind: 'bad',
        text: `Brief needs at least ${activeComposerBrief.requiredTags.length} "${targetTag.toUpperCase()}" choices!`,
      });
    }
  };

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/82 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-fuchsia-300">
              {spec.studioName} · Brief {briefIdx + 1} / {totalBriefs}
            </p>
            <h3 className="text-sm sm:text-base font-extrabold text-white">
              {activePixelBrief
                ? `${activePixelBrief.title}: ${activePixelBrief.goalText}`
                : activeComposerBrief
                ? `${activeComposerBrief.client} — ${activeComposerBrief.requirement}`
                : ''}
            </h3>
          </div>
          <Palette className="w-5 h-5 text-fuchsia-300 shrink-0" />
        </div>

        {/* PIXEL STUDIO */}
        {spec.mechanic === 'pixel_studio' && activePixelBrief && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-4">
            <div className="grid grid-cols-8 gap-1 p-2.5 rounded-xl bg-slate-900/95 border border-white/15">
              {currentCanvas.map((col, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handlePaintCell(idx)}
                  style={{ backgroundColor: col || undefined }}
                  className={`w-7 h-7 sm:w-8 sm:h-8 rounded-sm border transition ${
                    col
                      ? 'border-black/30 border-b-2 shadow-sm'
                      : 'bg-slate-800/80 hover:bg-slate-700 border-white/5'
                  }`}
                />
              ))}
            </div>

            <div className="flex flex-col gap-2.5 w-full max-w-[230px]">
              <div className="grid grid-cols-4 gap-1.5">
                {spec.palette.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setBrushColor(c);
                      setEraserOn(false);
                    }}
                    style={{ backgroundColor: c }}
                    className={`h-8 rounded-md border-b-2 border-black/40 ${
                      !eraserOn && brushColor === c ? 'ring-2 ring-white scale-105' : ''
                    }`}
                  />
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setMirrorOn((m) => !m)}
                  className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
                    mirrorOn
                      ? 'bg-sky-500 text-slate-950 border-sky-300'
                      : 'bg-slate-800 text-slate-200 border-white/10'
                  }`}
                >
                  <FlipHorizontal className="w-3.5 h-3.5" /> Mirror
                </button>
                <button
                  type="button"
                  onClick={() => setEraserOn((e) => !e)}
                  className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
                    eraserOn
                      ? 'bg-rose-500 text-white border-rose-300'
                      : 'bg-slate-800 text-slate-200 border-white/10'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5" /> Erase
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFrames((prev) => prev.map((fr, i) => (i === activeFrame ? Array(64).fill(null) : fr)))
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700"
                  title="Clear frame"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {activePixelBrief.isAnimation && (
                <div className="flex items-center gap-1">
                  {[0, 1, 2, 3].map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        setAnimPlaying(false);
                        setActiveFrame(f);
                      }}
                      className={`flex-1 py-1 rounded text-[11px] font-black ${
                        activeFrame === f ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      F{f + 1}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setAnimPlaying((p) => !p)}
                    className="px-2 py-1 rounded bg-indigo-600 text-white text-[11px] font-bold"
                  >
                    {animPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                </div>
              )}

              <div className="text-[11px] text-slate-300 space-y-0.5 bg-slate-900/80 p-2 rounded-lg border border-white/10">
                <div>
                  Voxels: <strong className={pixelMetrics.count >= activePixelBrief.minCells ? 'text-emerald-300' : 'text-amber-300'}>{pixelMetrics.count}</strong> / {activePixelBrief.minCells}+
                </div>
                <div>
                  Colours: <strong className={pixelMetrics.colors >= activePixelBrief.minColors ? 'text-emerald-300' : 'text-amber-300'}>{pixelMetrics.colors}</strong> / {activePixelBrief.minColors}+
                </div>
                {activePixelBrief.requireSymmetry && (
                  <div>
                    Symmetry: <strong className={pixelMetrics.symmetric ? 'text-emerald-300' : 'text-rose-300'}>{pixelMetrics.symmetric ? 'Balanced ✓' : 'Unbalanced'}</strong>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleSubmitPixelArt}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800 inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Submit Design
              </button>
            </div>
          </div>
        )}

        {/* MODULAR COMPOSER */}
        {spec.mechanic === 'modular_composer' && spec.slots && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-5">
            {/* Live Voxel Preview Card */}
            <div
              className="w-52 h-56 rounded-2xl border-4 border-white/20 p-4 flex flex-col items-center justify-between text-center shadow-xl transition"
              style={{
                background: `linear-gradient(155deg, ${spec.slots[0].choices[slotPicks[0] || 0]?.color}, #0F172A)`,
              }}
            >
              <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded bg-black/35 text-white">
                {spec.slots[0].choices[slotPicks[0] || 0]?.label}
              </span>
              <div
                className="w-24 h-24 rounded-xl border-b-[6px] border-black/40 flex items-center justify-center text-xs font-black p-2 shadow-lg"
                style={{ backgroundColor: spec.slots[1].choices[slotPicks[1] || 0]?.color }}
              >
                {spec.slots[1].choices[slotPicks[1] || 0]?.label}
              </div>
              <div
                className="w-full py-1.5 px-2 rounded-lg text-[11px] font-black text-slate-950 border-b-2 border-black/30"
                style={{ backgroundColor: spec.slots[2].choices[slotPicks[2] || 0]?.color }}
              >
                {spec.slots[2].choices[slotPicks[2] || 0]?.label}
              </div>
            </div>

            {/* Layer Controls */}
            <div className="flex-1 max-w-md space-y-3">
              {spec.slots.map((slot, sIdx) => (
                <div key={slot.slotLabel} className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{slot.slotLabel}</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {slot.choices.map((ch, cIdx) => {
                      const active = slotPicks[sIdx] === cIdx;
                      return (
                        <button
                          key={ch.label}
                          type="button"
                          onClick={() => {
                            playBlockPlace(1.0 + cIdx * 0.08);
                            setSlotPicks((prev) => prev.map((v, i) => (i === sIdx ? cIdx : v)));
                          }}
                          className={`px-2.5 py-2 rounded-lg text-xs font-bold border-b-4 transition ${
                            active
                              ? 'bg-amber-400 text-slate-950 border-amber-700'
                              : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-950'
                          }`}
                        >
                          {ch.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={handleSubmitComposition}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase border-b-4 border-emerald-800 inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Present to Client
              </button>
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

export default CreativeEngine;
