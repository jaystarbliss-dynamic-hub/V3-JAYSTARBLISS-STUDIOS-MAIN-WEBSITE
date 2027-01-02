import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lightbulb, RotateCcw, RotateCw, Sparkles, Zap } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { SPATIAL_GAME_SPECS, type MirrorLevel } from '../data/cat05Spatial';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

function traceMirrorBeam(
  level: MirrorLevel,
  mirrorMap: Record<string, '/' | '\\'>
): { cells: Set<string>; hitTarget: boolean } {
  const visited = new Set<string>();
  const cells = new Set<string>();
  let { r, c, dir } = level.emitter;
  const wallSet = new Set(level.walls.map((w) => `${w.r},${w.c}`));

  for (let steps = 0; steps < 40; steps += 1) {
    const key = `${r},${c}`;
    const stateKey = `${key},${dir}`;
    if (visited.has(stateKey)) break;
    visited.add(stateKey);
    cells.add(key);

    if (r === level.target.r && c === level.target.c) {
      return { cells, hitTarget: true };
    }

    const mir = mirrorMap[key];
    if (mir === '/') {
      dir = dir === 'E' ? 'N' : dir === 'N' ? 'E' : dir === 'W' ? 'S' : 'W';
    } else if (mir === '\\') {
      dir = dir === 'E' ? 'S' : dir === 'S' ? 'E' : dir === 'W' ? 'N' : 'W';
    }

    if (dir === 'E') c += 1;
    else if (dir === 'W') c -= 1;
    else if (dir === 'N') r -= 1;
    else r += 1;

    if (r < 0 || r >= 5 || c < 0 || c >= 5 || wallSet.has(`${r},${c}`)) break;
  }
  return { cells, hitTarget: false };
}

function buildScrambledBoard(moves: number[]): number[] {
  const arr = [0, 1, 2, 3, 4, 5, 6, 7, 8]; // 8 is empty
  let empty = 8;
  for (const target of moves) {
    const er = Math.floor(empty / 3);
    const ec = empty % 3;
    const tr = Math.floor(target / 3);
    const tc = target % 3;
    if (Math.abs(er - tr) + Math.abs(ec - tc) === 1) {
      arr[empty] = arr[target];
      arr[target] = 8;
      empty = target;
    }
  }
  return arr;
}

export const SpatialEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => SPATIAL_GAME_SPECS[game.id] || SPATIAL_GAME_SPECS.mirror_maze, [game.id]);

  const totalStages =
    spec.mirrorLevels?.length ||
    spec.slidingThemes?.length ||
    spec.blueprintLevels?.length ||
    spec.rotateLevels?.length ||
    spec.stages3D?.length ||
    3;

  const [stageIdx, setStageIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // mirror_maze
  const [mirrorMap, setMirrorMap] = useState<Record<string, '/' | '\\'>>({});
  // sliding_tiles
  const [tiles, setTiles] = useState<number[]>([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  // grid_blueprint
  const [grid, setGrid] = useState<number[]>(Array(16).fill(0));
  // rotate_room
  const [relicPos, setRelicPos] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [gravityIdx, setGravityIdx] = useState(0); // 0=S, 1=W, 2=N, 3=E

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  useEffect(() => {
    setStageIdx(0);
    setScore(0);
    setMoves(0);
    setShowHint(false);
    setFeedback(null);
    startMsRef.current = Date.now();
    finishedRef.current = false;
  }, [runKey, game.id]);

  useEffect(() => {
    setMoves(0);
    setShowHint(false);
    setFeedback(null);
    if (spec.mechanic === 'mirror_maze' && spec.mirrorLevels) {
      const lv = spec.mirrorLevels[stageIdx] || spec.mirrorLevels[0];
      const map: Record<string, '/' | '\\'> = {};
      lv.mirrors.forEach((m) => {
        map[`${m.r},${m.c}`] = m.kind;
      });
      setMirrorMap(map);
    } else if (spec.mechanic === 'sliding_tiles' && spec.slidingThemes) {
      const th = spec.slidingThemes[stageIdx] || spec.slidingThemes[0];
      setTiles(buildScrambledBoard(th.shuffleMoves));
    } else if (spec.mechanic === 'grid_blueprint' && spec.blueprintLevels) {
      const lv = spec.blueprintLevels[stageIdx] || spec.blueprintLevels[0];
      setGrid([...lv.initialGrid]);
    } else if (spec.mechanic === 'rotate_room' && spec.rotateLevels) {
      const lv = spec.rotateLevels[stageIdx] || spec.rotateLevels[0];
      setRelicPos({ ...lv.start });
      setGravityIdx(0);
    }
  }, [stageIdx, runKey, game.id, spec]);

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: 'Stage',
      secondaryValue: `${Math.min(stageIdx + 1, totalStages)}/${totalStages}`,
      badgeText: `Moves: ${moves}`,
    });
  }, [score, stageIdx, totalStages, moves, onHudUpdate]);

  const finishGame = (finalScore: number) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    playVictoryFanfare();
    onGameOver({
      score: finalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText: `Spatial mastery! You solved all ${totalStages} geometric stages in ${spec.venue}.`,
      stats: [
        { label: 'Stages Solved', value: `${totalStages} / ${totalStages}` },
        { label: 'Studio', value: spec.venue },
        { label: 'Total Score', value: `${finalScore}` },
      ],
    });
  };

  const advanceStage = (bonus: number, msg: string) => {
    playSuccessChord();
    const nextScore = score + bonus;
    setScore(nextScore);
    setFeedback({ kind: 'ok', text: msg });
    window.setTimeout(() => {
      if (stageIdx + 1 >= totalStages) {
        finishGame(nextScore);
      } else {
        setStageIdx((s) => s + 1);
      }
    }, 850);
  };

  // Mirror maze trace
  const activeMirrorLevel = spec.mirrorLevels?.[stageIdx] || spec.mirrorLevels?.[0];
  const beamResult = useMemo(() => {
    if (spec.mechanic !== 'mirror_maze' || !activeMirrorLevel) return { cells: new Set<string>(), hitTarget: false };
    return traceMirrorBeam(activeMirrorLevel, mirrorMap);
  }, [spec.mechanic, activeMirrorLevel, mirrorMap]);

  const handleToggleMirror = (r: number, c: number) => {
    if (paused || feedback?.kind === 'ok' || !activeMirrorLevel) return;
    const key = `${r},${c}`;
    if (!mirrorMap[key]) return;
    playVoxelChime(620, 0.12, 'triangle', 0.12);
    const next = { ...mirrorMap, [key]: mirrorMap[key] === '/' ? ('\\' as const) : ('/' as const) };
    setMirrorMap(next);
    setMoves((m) => m + 1);
    const res = traceMirrorBeam(activeMirrorLevel, next);
    if (res.hitTarget) {
      const pts = Math.max(200, 340 - moves * 15);
      advanceStage(pts, `Laser crystal illuminated! +${pts} pts`);
    }
  };

  // Sliding tile move
  const handleSlideTile = (idx: number) => {
    if (paused || feedback?.kind === 'ok') return;
    const emptyIdx = tiles.indexOf(8);
    const er = Math.floor(emptyIdx / 3);
    const ec = emptyIdx % 3;
    const tr = Math.floor(idx / 3);
    const tc = idx % 3;
    if (Math.abs(er - tr) + Math.abs(ec - tc) !== 1) return;
    playBlockPlace(1.05);
    const next = [...tiles];
    next[emptyIdx] = next[idx];
    next[idx] = 8;
    setTiles(next);
    setMoves((m) => m + 1);
    if (next.every((v, i) => v === i)) {
      const pts = Math.max(220, 420 - moves * 8);
      advanceStage(pts, `Voxel sculpture restored in ${moves + 1} slides! +${pts} pts`);
    }
  };

  // Grid blueprint toggle
  const activeBlueprint = spec.blueprintLevels?.[stageIdx] || spec.blueprintLevels?.[0];
  const handleBlueprintClick = (idx: number) => {
    if (paused || feedback?.kind === 'ok' || !activeBlueprint) return;
    if (activeBlueprint.mode === 'mirror_left' && idx % 4 < 2) return; // left side is locked reference!
    playBlockPlace(1.0);
    const next = [...grid];
    if (activeBlueprint.mode === 'lights_out') {
      const r = Math.floor(idx / 4);
      const c = idx % 4;
      [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].forEach(([dr, dc]) => {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < 4 && nc >= 0 && nc < 4) {
          const nIdx = nr * 4 + nc;
          next[nIdx] = next[nIdx] ? 0 : 1;
        }
      });
    } else {
      next[idx] = next[idx] ? 0 : 1;
    }
    setGrid(next);
    setMoves((m) => m + 1);
    if (next.every((v, i) => v === activeBlueprint.targetGrid[i])) {
      const pts = Math.max(200, 350 - moves * 10);
      advanceStage(pts, `Blueprint matched cleanly! +${pts} pts`);
    }
  };

  // Rotate room gravity shift
  const activeRotate = spec.rotateLevels?.[stageIdx] || spec.rotateLevels?.[0];
  const applyGravity = (dirIdx: number) => {
    if (paused || feedback?.kind === 'ok' || !activeRotate) return;
    playBlockPlace(0.9 + dirIdx * 0.1);
    setGravityIdx(dirIdx);
    const dirs = [
      { dr: 1, dc: 0 }, // Down
      { dr: 0, dc: -1 }, // Left
      { dr: -1, dc: 0 }, // Up
      { dr: 0, dc: 1 }, // Right
    ];
    const { dr, dc } = dirs[dirIdx];
    const wallSet = new Set(activeRotate.walls.map((w) => `${w.r},${w.c}`));
    let { r, c } = relicPos;
    let reached = false;
    for (let s = 0; s < 5; s += 1) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= 5 || nc < 0 || nc >= 5 || wallSet.has(`${nr},${nc}`)) break;
      r = nr;
      c = nc;
      if (r === activeRotate.goal.r && c === activeRotate.goal.c) {
        reached = true;
        break;
      }
    }
    setRelicPos({ r, c });
    setMoves((m) => m + 1);
    if (reached) {
      const pts = Math.max(220, 360 - moves * 15);
      advanceStage(pts, `Relic docked on the emerald pad! +${pts} pts`);
    }
  };

  // Spatial 3D option click
  const active3D = spec.stages3D?.[stageIdx] || spec.stages3D?.[0];
  const handle3DChoice = (optIdx: number) => {
    if (paused || feedback?.kind === 'ok' || !active3D) return;
    setMoves((m) => m + 1);
    if (optIdx === active3D.answerIndex) {
      const pts = showHint ? 180 : 260;
      advanceStage(pts, `Exact 3D spatial deduction! +${pts} pts`);
    } else {
      playErrorBuzz();
      setFeedback({ kind: 'bad', text: 'Visualise rotating the voxel solid once more—try again!' });
    }
  };

  const activeSlideTheme = spec.slidingThemes?.[stageIdx] || spec.slidingThemes?.[0];

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/82 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3.5 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-cyan-300">
              {spec.venue} · Stage {stageIdx + 1} / {totalStages}
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              {activeMirrorLevel?.title ||
                activeSlideTheme?.title ||
                activeBlueprint?.title ||
                activeRotate?.title ||
                active3D?.prompt}
            </h3>
          </div>
          {active3D?.clue && (
            <button
              type="button"
              onClick={() => setShowHint((h) => !h)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold"
            >
              <Lightbulb className="w-3.5 h-3.5" /> {showHint ? 'Hide Clue' : 'Hint'}
            </button>
          )}
        </div>

        {/* MIRROR MAZE */}
        {spec.mechanic === 'mirror_maze' && activeMirrorLevel && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-5 gap-1.5 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {Array.from({ length: 25 }).map((_, idx) => {
                const r = Math.floor(idx / 5);
                const c = idx % 5;
                const key = `${r},${c}`;
                const isEmit = r === activeMirrorLevel.emitter.r && c === activeMirrorLevel.emitter.c;
                const isTarget = r === activeMirrorLevel.target.r && c === activeMirrorLevel.target.c;
                const isWall = activeMirrorLevel.walls.some((w) => w.r === r && w.c === c);
                const mir = mirrorMap[key];
                const lit = beamResult.cells.has(key);

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!mir || paused}
                    onClick={() => handleToggleMirror(r, c)}
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-b-4 font-black text-base flex items-center justify-center transition ${
                      isWall
                        ? 'bg-stone-700 border-stone-900 text-stone-400'
                        : isEmit
                        ? 'bg-amber-500 text-slate-950 border-amber-800'
                        : isTarget
                        ? beamResult.hitTarget
                          ? 'bg-emerald-400 text-slate-950 border-emerald-700 shadow-[0_0_20px_rgba(52,211,153,0.9)]'
                          : 'bg-cyan-600/70 text-white border-cyan-900'
                        : mir
                        ? 'bg-indigo-600 hover:bg-indigo-500 text-amber-200 border-indigo-900 ring-2 ring-sky-400/50'
                        : lit
                        ? 'bg-amber-400/25 border-amber-500/50 text-amber-300'
                        : 'bg-slate-800/80 border-slate-950 text-slate-600'
                    }`}
                  >
                    {isEmit ? (
                      <Zap className="w-5 h-5" />
                    ) : isTarget ? (
                      '◆'
                    ) : isWall ? (
                      '■'
                    ) : mir ? (
                      <span className="text-xl">{mir}</span>
                    ) : lit ? (
                      '•'
                    ) : (
                      ''
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-300">
              Tap the blue mirror cubes to flip <strong className="text-amber-300">/</strong> and{' '}
              <strong className="text-amber-300">\</strong> angles until the golden beam hits the crystal ◆!
            </p>
          </div>
        )}

        {/* SLIDING TILES */}
        {spec.mechanic === 'sliding_tiles' && activeSlideTheme && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {tiles.map((tileVal, idx) => {
                const isEmpty = tileVal === 8;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={isEmpty || paused}
                    onClick={() => handleSlideTile(idx)}
                    style={{ backgroundColor: isEmpty ? undefined : activeSlideTheme.colors[tileVal] }}
                    className={`w-20 h-20 rounded-xl border-b-4 font-black text-base transition ${
                      isEmpty
                        ? 'bg-slate-950/70 border-slate-900 cursor-default'
                        : 'text-white border-black/40 hover:brightness-110 shadow'
                    }`}
                  >
                    {isEmpty ? '' : activeSlideTheme.labels[tileVal]}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-300">Slide adjacent voxel blocks into the empty slot to restore order 1→8!</p>
          </div>
        )}

        {/* GRID BLUEPRINT / SYMMETRY / LIGHTS OUT */}
        {spec.mechanic === 'grid_blueprint' && activeBlueprint && (
          <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-5">
            {activeBlueprint.mode === 'match_target' && (
              <div className="flex flex-col items-center gap-1.5">
                <p className="text-[11px] font-bold uppercase text-amber-300">Target Blueprint</p>
                <div className="grid grid-cols-4 gap-1 p-2 rounded-lg bg-slate-900 border border-white/15">
                  {activeBlueprint.targetGrid.map((v, i) => (
                    <div
                      key={i}
                      className={`w-7 h-7 rounded-sm ${v ? 'bg-amber-400 border-b-2 border-amber-700' : 'bg-slate-800'}`}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col items-center gap-2">
              <p className="text-[11px] font-bold uppercase text-sky-300">
                {activeBlueprint.mode === 'lights_out'
                  ? 'Turn OFF All Lit Lanterns (Click toggles + Cross)'
                  : activeBlueprint.mode === 'mirror_left'
                  ? 'Mirror the Left Half Onto the Right Half'
                  : 'Click Cells to Build Blueprint'}
              </p>
              <div className="grid grid-cols-4 gap-1.5 p-2.5 rounded-xl bg-slate-900/95 border border-white/15">
                {grid.map((v, idx) => {
                  const lockedLeft = activeBlueprint.mode === 'mirror_left' && idx % 4 < 2;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={lockedLeft || paused}
                      onClick={() => handleBlueprintClick(idx)}
                      className={`w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-b-4 transition ${
                        v
                          ? lockedLeft
                            ? 'bg-amber-500 border-amber-800'
                            : 'bg-sky-400 border-sky-700 shadow'
                          : 'bg-slate-800 hover:bg-slate-700 border-slate-950'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ROTATE ROOM */}
        {spec.mechanic === 'rotate_room' && activeRotate && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-5 gap-1.5 p-3 rounded-xl bg-slate-900/95 border border-white/15">
              {Array.from({ length: 25 }).map((_, idx) => {
                const r = Math.floor(idx / 5);
                const c = idx % 5;
                const isWall = activeRotate.walls.some((w) => w.r === r && w.c === c);
                const isRelic = relicPos.r === r && relicPos.c === c;
                const isGoal = activeRotate.goal.r === r && activeRotate.goal.c === c;
                return (
                  <div
                    key={idx}
                    className={`w-11 h-11 sm:w-12 sm:h-12 rounded-lg border-b-4 flex items-center justify-center font-black ${
                      isWall
                        ? 'bg-stone-700 border-stone-900'
                        : isRelic
                        ? 'bg-amber-400 text-slate-950 border-amber-700 shadow-lg'
                        : isGoal
                        ? 'bg-emerald-500/35 border-emerald-600 text-emerald-200'
                        : 'bg-slate-800/80 border-slate-950'
                    }`}
                  >
                    {isRelic ? '◆' : isGoal ? '◎' : ''}
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => applyGravity((gravityIdx + 3) % 4)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 border-b-4 border-indigo-900 text-xs font-black"
              >
                <RotateCcw className="w-4 h-4" /> Tilt Left (CCW)
              </button>
              <button
                type="button"
                onClick={() => applyGravity((gravityIdx + 1) % 4)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 border-b-4 border-sky-900 text-xs font-black"
              >
                <RotateCw className="w-4 h-4" /> Tilt Right (CW)
              </button>
            </div>
          </div>
        )}

        {/* SPATIAL 3D */}
        {spec.mechanic === 'spatial_3d' && active3D && (
          <div className="flex-1 flex flex-col justify-center gap-3.5">
            {showHint && (
              <div className="px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-400/35 text-xs text-amber-100">
                Clue: {active3D.clue}
              </div>
            )}
            <div className="flex justify-center">
              <div className="p-4 rounded-xl bg-slate-900/95 border border-white/15 font-mono text-lg sm:text-xl leading-tight tracking-[0.35em] text-amber-300">
                {active3D.diagramRows.map((row, idx) => (
                  <div key={idx}>{row}</div>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {active3D.options.map((opt, idx) => (
                <button
                  key={opt}
                  type="button"
                  disabled={paused || feedback?.kind === 'ok'}
                  onClick={() => handle3DChoice(idx)}
                  className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-cyan-600 border-b-4 border-slate-950 text-left text-sm font-bold transition"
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

export default SpatialEngine;
