import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Dices, Shield, Sparkles, Swords } from 'lucide-react';
import type { ExpansionGameEngineProps } from '../types';
import { STRATEGY_GAME_SPECS, type StrategyCardOption } from '../data/cat04Strategy';
import { VoxelBackdropCanvas } from '../../voxel/VoxelBackdropCanvas';
import { playBlockPlace, playErrorBuzz, playSuccessChord, playVictoryFanfare, playVoxelChime } from '../../voxel/voxelSound';

type CellOwner = 0 | 1 | 2 | -1; // 0 empty, 1 player, 2 rival, -1 flooded

function hasWestEastPath(grid: CellOwner[], size: number, owner: 1 | 2): boolean {
  const visited = new Set<number>();
  const queue: number[] = [];
  for (let r = 0; r < size; r += 1) {
    const idx = r * size;
    if (grid[idx] === owner) {
      queue.push(idx);
      visited.add(idx);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const r = Math.floor(cur / size);
    const c = cur % size;
    if (c === size - 1) return true;
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const nIdx = nr * size + nc;
        if (!visited.has(nIdx) && grid[nIdx] === owner) {
          visited.add(nIdx);
          queue.push(nIdx);
        }
      }
    }
  }
  return false;
}

export const StrategyEngine: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const spec = useMemo(() => STRATEGY_GAME_SPECS[game.id] || STRATEGY_GAME_SPECS.hexa_kingdoms, [game.id]);
  const size = spec.boardSize || 5;
  const maxTurns = spec.totalTurns || 8;

  const [turn, setTurn] = useState(1);
  const [playerPts, setPlayerPts] = useState(0);
  const [rivalPts, setRivalPts] = useState(0);
  const [log, setLog] = useState<string>(spec.ruleSummary);

  // territory_board state
  const [board, setBoard] = useState<CellOwner[]>([]);

  // squad_tactics state
  const [pUnits, setPUnits] = useState<Array<{ id: number; r: number; c: number; label: string; range: number }>>([]);
  const [rUnits, setRUnits] = useState<Array<{ id: number; r: number; c: number; label: string }>>([]);
  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null);
  const [capturedCps, setCapturedCps] = useState<string[]>([]);

  // card_dice_tactics state
  const [hand, setHand] = useState<StrategyCardOption[]>([]);
  const [diceRoll, setDiceRoll] = useState<number[]>([4, 5]);

  const startMsRef = useRef(Date.now());
  const finishedRef = useRef(false);

  const buildInitialBoard = (): CellOwner[] => {
    const g = Array<CellOwner>(size * size).fill(0);
    g[size + 1] = 1;
    g[(size - 2) * size + (size - 2)] = 2;
    if (spec.tidalFlood) {
      g[2] = -1;
      g[size * size - 3] = -1;
    }
    return g;
  };

  const drawHand = (turnNum: number): StrategyCardOption[] => {
    const deck = spec.deck || [];
    if (deck.length <= 3) return deck;
    const out: StrategyCardOption[] = [];
    for (let i = 0; i < 3; i += 1) {
      out.push(deck[(turnNum * 2 + i + runKey) % deck.length]);
    }
    return out;
  };

  useEffect(() => {
    setTurn(1);
    setPlayerPts(0);
    setRivalPts(0);
    setLog(spec.ruleSummary);
    setBoard(buildInitialBoard());
    setPUnits((spec.playerUnits || []).map((u, i) => ({ id: i + 1, ...u })));
    setRUnits((spec.rivalUnits || []).map((u, i) => ({ id: 100 + i, ...u })));
    setSelectedUnitId(1);
    setCapturedCps([]);
    setHand(drawHand(1));
    setDiceRoll([((runKey * 3) % 6) + 1, ((runKey * 5 + 2) % 6) + 1]);
    startMsRef.current = Date.now();
    finishedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, game.id]);

  useEffect(() => {
    onHudUpdate({
      score: Math.max(0, playerPts * 35),
      secondaryLabel: 'Turn',
      secondaryValue: `${Math.min(turn, maxTurns)}/${maxTurns}`,
      badgeText: `${spec.playerLabel} ${playerPts} · ${spec.rivalLabel} ${rivalPts}`,
    });
  }, [playerPts, rivalPts, turn, maxTurns, spec.playerLabel, spec.rivalLabel, onHudUpdate]);

  const concludeMatch = (finalP: number, finalR: number, bonusPts = 0, reason?: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const won = finalP >= finalR;
    if (won) playVictoryFanfare();
    const totalScore = Math.max(120, finalP * 45 + (won ? 350 : 80) + bonusPts);
    onGameOver({
      score: totalScore,
      durationMs: Math.max(2000, Date.now() - startMsRef.current),
      summaryText:
        reason ||
        (won
          ? `Victory at ${spec.venue}! ${spec.playerLabel} outplayed ${spec.rivalLabel} (${finalP} vs ${finalR}).`
          : `Hard-fought match at ${spec.venue}! Final tally: ${finalP} vs ${finalR}.`),
      stats: [
        { label: spec.playerLabel, value: `${finalP}` },
        { label: spec.rivalLabel, value: `${finalR}` },
        { label: 'Result', value: won ? 'Victory' : 'Close Defeat' },
      ],
    });
  };

  // Evaluate territory board score
  const tallyTerritory = (g: CellOwner[]): { p: number; r: number } => {
    let p = 0;
    let r = 0;
    const corners = new Set([0, size - 1, (size - 1) * size, size * size - 1]);
    const cb = spec.cornerBonus || 2;
    g.forEach((v, idx) => {
      const val = corners.has(idx) ? 1 + cb : 1;
      if (v === 1) p += val;
      if (v === 2) r += val;
    });
    return { p, r };
  };

  const applyTerritoryMove = (g: CellOwner[], idx: number, owner: 1 | 2): CellOwner[] => {
    const next = [...g];
    next[idx] = owner;
    if (spec.flipOrthogonal) {
      const r = Math.floor(idx / size);
      const c = idx % size;
      const opp: CellOwner = owner === 1 ? 2 : 1;
      [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].forEach(([dr, dc]) => {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
          const nIdx = nr * size + nc;
          if (next[nIdx] === opp) next[nIdx] = owner;
        }
      });
    }
    return next;
  };

  const handleTerritoryClick = (idx: number) => {
    if (paused || finishedRef.current || board[idx] !== 0) return;
    playBlockPlace(1.05);
    let next = applyTerritoryMove(board, idx, 1);

    if (spec.connectWestEast && hasWestEastPath(next, size, 1)) {
      const t = tallyTerritory(next);
      setBoard(next);
      setPlayerPts(t.p + 12);
      setRivalPts(t.r);
      concludeMatch(t.p + 12, t.r, 400, `Unbroken West-to-East route completed! Instant strategic victory!`);
      return;
    }

    // Bot chooses highest-gain empty square
    const empties = next.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
    if (empties.length > 0) {
      let bestMove = empties[0];
      let bestScore = -999;
      for (const cand of empties) {
        const sim = applyTerritoryMove(next, cand, 2);
        const sc = tallyTerritory(sim);
        const delta = sc.r - sc.p;
        if (delta > bestScore) {
          bestScore = delta;
          bestMove = cand;
        }
      }
      next = applyTerritoryMove(next, bestMove, 2);
    }

    // Rotate flooded tiles on tidal_territory
    if (spec.tidalFlood) {
      next = next.map((v) => (v === -1 ? 0 : v));
      const openNow = next.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
      if (openNow.length >= 2) {
        next[openNow[turn % openNow.length]] = -1;
        next[openNow[(turn * 3 + 1) % openNow.length]] = -1;
      }
    }

    const tally = tallyTerritory(next);
    setBoard(next);
    setPlayerPts(tally.p);
    setRivalPts(tally.r);
    setLog(`Turn ${turn}: ${spec.playerLabel} hold ${tally.p} influence vs ${spec.rivalLabel} (${tally.r}).`);

    if (turn >= maxTurns || next.every((v) => v !== 0)) {
      window.setTimeout(() => concludeMatch(tally.p, tally.r), 550);
    } else {
      setTurn((t) => t + 1);
    }
  };

  // Squad tactics move
  const selectedUnit = pUnits.find((u) => u.id === selectedUnitId) || pUnits[0] || null;

  const isLegalUnitMove = (r: number, c: number): boolean => {
    if (!selectedUnit) return false;
    const dist = Math.abs(selectedUnit.r - r) + Math.abs(selectedUnit.c - c);
    if (dist < 1 || dist > selectedUnit.range) return false;
    if (pUnits.some((u) => u.r === r && u.c === c)) return false;
    return true;
  };

  const handleSquadCellClick = (r: number, c: number) => {
    if (paused || finishedRef.current) return;
    const own = pUnits.find((u) => u.r === r && u.c === c);
    if (own) {
      setSelectedUnitId(own.id);
      playVoxelChime(520, 0.08, 'triangle', 0.1);
      return;
    }
    if (!selectedUnit || !isLegalUnitMove(r, c)) return;

    playBlockPlace(1.1);
    let nextP = pUnits.map((u) => (u.id === selectedUnit.id ? { ...u, r, c } : u));
    let nextR = [...rUnits];
    let pGain = 1;
    let rGain = 0;

    // Check capture of rival unit
    const hitRival = nextR.find((u) => u.r === r && u.c === c);
    if (hitRival) {
      playSuccessChord();
      nextR = nextR.filter((u) => u.id !== hitRival.id);
      pGain += 5;
      setLog(`${selectedUnit.label} captured ${hitRival.label}! +5 tactical points.`);
    }

    // Check checkpoint
    const cpKey = `${r},${c}`;
    const isCp = (spec.checkpoints || []).some((cp) => cp.r === r && cp.c === c);
    let nextCps = capturedCps;
    if (isCp && !capturedCps.includes(cpKey)) {
      playSuccessChord();
      nextCps = [...capturedCps, cpKey];
      setCapturedCps(nextCps);
      pGain += 6;
      setLog(`${selectedUnit.label} secured a Golden Checkpoint! +6 tactical points.`);
    }

    // Bot moves one rival piece toward nearest player unit
    if (nextR.length > 0 && nextP.length > 0) {
      const mover = nextR[turn % nextR.length];
      const target = nextP[0];
      const dr = Math.sign(target.r - mover.r);
      const dc = dr === 0 ? Math.sign(target.c - mover.c) : 0;
      const nr = Math.max(0, Math.min(size - 1, mover.r + dr));
      const nc = Math.max(0, Math.min(size - 1, mover.c + dc));
      if (!nextR.some((u) => u.r === nr && u.c === nc)) {
        nextR = nextR.map((u) => (u.id === mover.id ? { ...u, r: nr, c: nc } : u));
        const capturedPlayer = nextP.find((u) => u.r === nr && u.c === nc);
        if (capturedPlayer && nextP.length > 1) {
          playErrorBuzz();
          nextP = nextP.filter((u) => u.id !== capturedPlayer.id);
          rGain += 4;
        } else {
          rGain += 1;
        }
      }
    }

    const totalP = playerPts + pGain;
    const totalR = rivalPts + rGain;
    setPUnits(nextP);
    setRUnits(nextR);
    setPlayerPts(totalP);
    setRivalPts(totalR);

    const allCpsDone = (spec.checkpoints?.length || 0) > 0 && nextCps.length >= (spec.checkpoints?.length || 0);
    if (allCpsDone || nextR.length === 0 || turn >= maxTurns) {
      window.setTimeout(
        () =>
          concludeMatch(
            totalP + (allCpsDone ? 10 : 0),
            totalR,
            allCpsDone ? 250 : 0,
            allCpsDone ? 'All Golden Checkpoints secured!' : undefined
          ),
        500
      );
    } else {
      setTurn((t) => t + 1);
    }
  };

  // Card / Dice Tactics
  const handlePlayCard = (card: StrategyCardOption) => {
    if (paused || finishedRef.current) return;
    const diceBoost = spec.isDiceMode ? Math.round((diceRoll[0] + diceRoll[1]) / 2) : 0;
    const pRound = card.power + diceBoost;
    const rivalBase = 7 + ((turn * 5 + runKey * 3) % 6);
    const rRound = rivalBase + (spec.isDiceMode ? 2 : 0);

    if (pRound >= rRound) {
      playSuccessChord();
      setLog(`You played ${card.name} (${pRound}) and beat ${spec.rivalLabel} (${rRound})!`);
    } else {
      playBlockPlace(0.8);
      setLog(`${spec.rivalLabel} edged round ${turn} (${rRound} vs your ${pRound}). Adapt next turn!`);
    }

    const nextP = playerPts + pRound;
    const nextR = rivalPts + rRound;
    setPlayerPts(nextP);
    setRivalPts(nextR);

    if (turn >= maxTurns) {
      window.setTimeout(() => concludeMatch(nextP, nextR), 600);
    } else {
      const nextTurn = turn + 1;
      setTurn(nextTurn);
      setHand(drawHand(nextTurn));
      setDiceRoll([((nextTurn * 7 + runKey) % 6) + 1, ((nextTurn * 11 + runKey * 2) % 6) + 1]);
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
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
              {spec.venue} · Turn {Math.min(turn, maxTurns)} / {maxTurns}
            </p>
            <p className="text-xs sm:text-sm font-semibold text-slate-200">{log}</p>
          </div>
          <div className="flex items-center gap-3 text-xs font-black">
            <span className="text-sky-300">{spec.playerLabel}: {playerPts}</span>
            <span className="text-slate-500">vs</span>
            <span className="text-rose-300">{spec.rivalLabel}: {rivalPts}</span>
          </div>
        </div>

        {/* TERRITORY BOARD */}
        {spec.mechanic === 'territory_board' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-5 gap-1.5 p-2.5 rounded-xl bg-slate-900/90 border border-white/15">
              {board.map((owner, idx) => {
                const isCorner = idx === 0 || idx === size - 1 || idx === (size - 1) * size || idx === size * size - 1;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={paused || owner !== 0}
                    onClick={() => handleTerritoryClick(idx)}
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-b-4 font-black text-xs flex flex-col items-center justify-center transition ${
                      owner === 1
                        ? 'bg-sky-500 text-slate-950 border-sky-800 shadow'
                        : owner === 2
                        ? 'bg-rose-500 text-white border-rose-800 shadow'
                        : owner === -1
                        ? 'bg-cyan-950/80 text-cyan-400 border-cyan-950 cursor-not-allowed'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-950'
                    }`}
                  >
                    {owner === 1 ? (
                      <Crown className="w-4 h-4" />
                    ) : owner === 2 ? (
                      <Swords className="w-4 h-4" />
                    ) : owner === -1 ? (
                      'TIDE'
                    ) : isCorner ? (
                      <span className="text-[10px] text-amber-300">+{spec.cornerBonus || 2}</span>
                    ) : (
                      '·'
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400">
              {spec.connectWestEast
                ? 'Tip: Connect a solid line of blue tiles from the left column to the right column!'
                : 'Tip: Placing next to red enemy blocks converts them to your colour!'}
            </p>
          </div>
        )}

        {/* SQUAD TACTICS */}
        {spec.mechanic === 'squad_tactics' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <div className="grid grid-cols-5 gap-1.5 p-2.5 rounded-xl bg-slate-900/90 border border-white/15">
              {Array.from({ length: size * size }).map((_, idx) => {
                const r = Math.floor(idx / size);
                const c = idx % size;
                const pUnit = pUnits.find((u) => u.r === r && u.c === c);
                const rUnit = rUnits.find((u) => u.r === r && u.c === c);
                const cpKey = `${r},${c}`;
                const isCp = (spec.checkpoints || []).some((cp) => cp.r === r && cp.c === c);
                const cpDone = capturedCps.includes(cpKey);
                const legal = isLegalUnitMove(r, c);
                const isSel = pUnit && pUnit.id === selectedUnit?.id;

                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSquadCellClick(r, c)}
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-b-4 font-black text-[10px] flex flex-col items-center justify-center transition ${
                      pUnit
                        ? `bg-sky-500 text-slate-950 border-sky-800 ${isSel ? 'ring-2 ring-amber-300 scale-105' : ''}`
                        : rUnit
                        ? `bg-rose-600 text-white border-rose-900 ${legal ? 'ring-2 ring-amber-300 animate-pulse' : ''}`
                        : legal
                        ? 'bg-emerald-600/45 hover:bg-emerald-500/60 text-emerald-100 border-emerald-900'
                        : isCp && !cpDone
                        ? 'bg-amber-500/25 text-amber-300 border-amber-800'
                        : 'bg-slate-800 text-slate-500 border-slate-950'
                    }`}
                  >
                    {pUnit ? (
                      <>
                        <Shield className="w-3.5 h-3.5" />
                        <span>{pUnit.label}</span>
                      </>
                    ) : rUnit ? (
                      <>
                        <Swords className="w-3.5 h-3.5" />
                        <span>{rUnit.label}</span>
                      </>
                    ) : isCp ? (
                      cpDone ? '✓' : '★'
                    ) : (
                      ''
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400">
              Select a blue squad unit, then tap any glowing green tile, ★ checkpoint, or enemy piece to move!
            </p>
          </div>
        )}

        {/* CARD / DICE TACTICS */}
        {spec.mechanic === 'card_dice_tactics' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4">
            {spec.isDiceMode && (
              <div className="flex items-center gap-3 px-4 py-2 rounded-xl bg-slate-900/90 border border-amber-400/30">
                <Dices className="w-5 h-5 text-amber-300" />
                <span className="text-xs font-bold uppercase text-amber-200">Rolled Voxel Dice:</span>
                {diceRoll.map((d, i) => (
                  <span
                    key={i}
                    className="w-8 h-8 rounded-md bg-amber-400 text-slate-950 font-black flex items-center justify-center border-b-2 border-amber-700"
                  >
                    {d}
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full max-w-2xl">
              {hand.map((card) => (
                <button
                  key={card.name}
                  type="button"
                  disabled={paused}
                  onClick={() => handlePlayCard(card)}
                  style={{ borderTop: `5px solid ${card.color}` }}
                  className="p-4 rounded-xl bg-slate-900/95 hover:bg-slate-800 border-b-4 border-black/60 text-left flex flex-col justify-between gap-2 transition hover:-translate-y-0.5"
                >
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{card.tag}</p>
                    <h4 className="text-sm font-black text-white mt-0.5">{card.name}</h4>
                    <p className="text-xs text-slate-300 mt-1">{card.bonusRule}</p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-white/10">
                    <span className="text-xs font-bold text-amber-300 inline-flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" /> Power {card.power}
                    </span>
                    <span className="text-[11px] font-black uppercase text-emerald-300">Play →</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StrategyEngine;
