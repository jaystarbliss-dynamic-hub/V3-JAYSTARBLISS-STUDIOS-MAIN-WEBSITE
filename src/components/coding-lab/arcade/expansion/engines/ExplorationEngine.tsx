import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Compass, KeyRound, Sparkles } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { EXPLORATION_GAME_SPECS } from '../data/cat11Exploration';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

export const ExplorationEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => EXPLORATION_GAME_SPECS[game.id] || EXPLORATION_GAME_SPECS.lost_temple_cartographer, [game.id]);

  const parsed = useMemo(() => {
    let start = { r: 0, c: 0 };
    const relics: string[] = [];
    spec.mapRows.forEach((row, r) => {
      row.split('').forEach((ch, c) => {
        if (ch === 'P') start = { r, c };
        if (ch === '*') relics.push(`${r},${c}`);
      });
    });
    return { start, totalRelics: relics.length, rows: spec.mapRows.length, cols: spec.mapRows[0].length };
  }, [spec]);

  const [pos, setPos] = useState(parsed.start);
  const [visited, setVisited] = useState<string[]>([]);
  const [collected, setCollected] = useState<string[]>([]);
  const [doorOpen, setDoorOpen] = useState(false);
  const [steps, setSteps] = useState(0);
  const [journalLog, setJournalLog] = useState<string>(`Exploring ${spec.regionName}. Gather all ${parsed.totalRelics} ${spec.collectibleLabel} and reach the Exit!`);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  const revealAround = (r: number, c: number, prev: string[]): string[] => {
    const set = new Set(prev);
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < parsed.rows && nc >= 0 && nc < parsed.cols) {
          set.add(`${nr},${nc}`);
        }
      }
    }
    return Array.from(set);
  };

  useEffect(() => {
    setPos(parsed.start);
    setVisited(revealAround(parsed.start.r, parsed.start.c, []));
    setCollected([]);
    setDoorOpen(false);
    setSteps(0);
    setJournalLog(`Exploring ${spec.regionName}. Gather all ${parsed.totalRelics} ${spec.collectibleLabel}, pull the Switch (S), and reach the Exit (E)!`);
    startMsRef.current = Date.now();
    finishedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, game.id]);

  const score = collected.length * 180 + (doorOpen ? 120 : 0) + visited.length * 12;

  useEffect(() => {
    onHudUpdate({
      score,
      secondaryLabel: spec.collectibleLabel,
      secondaryValue: `${collected.length}/${parsed.totalRelics}`,
      badgeText: doorOpen ? 'Gate Unlocked' : spec.regionName,
    });
  }, [score, collected.length, parsed.totalRelics, doorOpen, spec.collectibleLabel, spec.regionName, onHudUpdate]);

  const tryMove = (dr: number, dc: number) => {
    if (paused || finishedRef.current) return;
    const nr = pos.r + dr;
    const nc = pos.c + dc;
    if (nr < 0 || nr >= parsed.rows || nc < 0 || nc >= parsed.cols) return;
    const ch = spec.mapRows[nr][nc];
    if (ch === '#') {
      playErrorBuzz();
      return;
    }
    if (ch === 'D' && !doorOpen) {
      playErrorBuzz();
      setJournalLog('The stone gate is sealed! Find and step on the Brass Switch (S) to open it.');
      return;
    }

    playBlockPlace(0.95 + (steps % 4) * 0.05);
    setPos({ r: nr, c: nc });
    setSteps((s) => s + 1);
    const nextVisited = revealAround(nr, nc, visited);
    setVisited(nextVisited);

    const key = `${nr},${nc}`;
    let nextCollected = collected;
    if (ch === '*' && !collected.includes(key)) {
      playSuccessChord();
      nextCollected = [...collected, key];
      setCollected(nextCollected);
      const entry = spec.journalEntries[Math.min(nextCollected.length - 1, spec.journalEntries.length - 1)];
      setJournalLog(`Discovery ${nextCollected.length}/${parsed.totalRelics}: ${entry}`);
    } else if (ch === 'S' && !doorOpen) {
      playVoxelChime(740, 0.28, 'triangle', 0.16);
      setDoorOpen(true);
      setJournalLog('Click! The Brass Switch unlocked the sealed stone gate (D)!');
    }

    if (ch === 'E') {
      if (nextCollected.length < parsed.totalRelics) {
        setJournalLog(`Exit found! Collect the remaining ${parsed.totalRelics - nextCollected.length} ${spec.collectibleLabel} before departing.`);
      } else {
        finishedRef.current = true;
        playVictoryFanfare();
        const finalScore = nextCollected.length * 220 + (doorOpen ? 150 : 0) + nextVisited.length * 16 + Math.max(80, 260 - steps * 4);
        onGameOver({
          score: finalScore,
          durationMs: Math.max(2000, Date.now() - startMsRef.current),
          summaryText: `Expedition complete! As ${spec.explorerTitle}, you charted ${spec.regionName} and gathered all ${parsed.totalRelics} ${spec.collectibleLabel}.`,
          stats: [
            { label: spec.collectibleLabel, value: `${nextCollected.length} / ${parsed.totalRelics}` },
            { label: 'Tiles Charted', value: `${nextVisited.length} / ${parsed.rows * parsed.cols}` },
            { label: 'Steps Taken', value: `${steps + 1}` },
          ],
        });
      }
    }
  };

  // Keyboard WASD / Arrow keys
  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        tryMove(-1, 0);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        tryMove(1, 0);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        tryMove(0, -1);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        tryMove(0, 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden rounded-xl bg-slate-950 text-white select-none flex flex-col">
      <div className="absolute inset-0 opacity-35">
        <VoxelBackdropCanvas biome={game.voxelBiome} accent={game.accentPrimary} paused={paused} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/82 to-slate-950/95" />

      <div className="relative z-10 flex flex-col flex-1 p-4 sm:p-5 gap-3 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-300">
              {spec.regionName} · {spec.explorerTitle}
            </p>
            <p className="text-xs sm:text-sm font-semibold text-slate-100">{journalLog}</p>
          </div>
          <Compass className="w-5 h-5 text-amber-300 shrink-0" />
        </div>

        <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-4">
          {/* 7x5 Voxel Expedition Grid */}
          <div className="grid grid-cols-7 gap-1.5 p-3 rounded-xl bg-slate-900/95 border border-white/15">
            {spec.mapRows.map((row, r) =>
              row.split('').map((ch, c) => {
                const key = `${r},${c}`;
                const seen = visited.includes(key);
                const isPlayer = pos.r === r && pos.c === c;
                const isRelic = ch === '*' && !collected.includes(key);
                const isAdj = Math.abs(pos.r - r) + Math.abs(pos.c - c) === 1;

                let bg = spec.floorColor;
                if (!seen) bg = '#090D16';
                else if (ch === '#') bg = spec.wallColor;

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (isAdj) tryMove(r - pos.r, c - pos.c);
                    }}
                    style={{ backgroundColor: isPlayer ? '#38BDF8' : bg }}
                    className={`w-10 h-10 sm:w-11 sm:h-11 rounded-lg border-b-4 font-black text-xs flex items-center justify-center transition ${
                      !seen
                        ? 'border-black/80 text-slate-700'
                        : isPlayer
                        ? 'border-sky-800 text-slate-950 ring-2 ring-white scale-105'
                        : ch === '#'
                        ? 'border-black/50 text-white/30'
                        : isAdj
                        ? 'border-black/40 ring-1 ring-white/25 hover:brightness-125'
                        : 'border-black/40'
                    }`}
                  >
                    {!seen ? (
                      '·'
                    ) : isPlayer ? (
                      'YOU'
                    ) : isRelic ? (
                      <Sparkles className="w-4 h-4 text-amber-300" />
                    ) : ch === 'S' ? (
                      <span className={doorOpen ? 'text-emerald-300' : 'text-amber-300'}>S</span>
                    ) : ch === 'D' ? (
                      doorOpen ? (
                        <span className="text-emerald-400 text-[10px]">OPEN</span>
                      ) : (
                        <KeyRound className="w-4 h-4 text-rose-400" />
                      )
                    ) : ch === 'E' ? (
                      <span
                        className={
                          collected.length >= parsed.totalRelics
                            ? 'text-emerald-300 animate-pulse'
                            : 'text-slate-300'
                        }
                      >
                        EXIT
                      </span>
                    ) : (
                      ''
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Touch & Click D-Pad */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => tryMove(-1, 0)}
              className="w-11 h-11 rounded-lg bg-slate-800 hover:bg-slate-700 border-b-4 border-slate-950 flex items-center justify-center"
              aria-label="Move North"
            >
              <ArrowUp className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => tryMove(0, -1)}
                className="w-11 h-11 rounded-lg bg-slate-800 hover:bg-slate-700 border-b-4 border-slate-950 flex items-center justify-center"
                aria-label="Move West"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => tryMove(1, 0)}
                className="w-11 h-11 rounded-lg bg-slate-800 hover:bg-slate-700 border-b-4 border-slate-950 flex items-center justify-center"
                aria-label="Move South"
              >
                <ArrowDown className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => tryMove(0, 1)}
                className="w-11 h-11 rounded-lg bg-slate-800 hover:bg-slate-700 border-b-4 border-slate-950 flex items-center justify-center"
                aria-label="Move East"
              >
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>
            <p className="text-[10px] text-slate-400 mt-1 text-center">WASD / Arrows / Tap Adjacent</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ExplorationEngine;
