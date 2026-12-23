/**
 * Managed 60fps HTML5 2D Canvas Engine for Jaystarbliss Coding Lab Arcade.
 *
 * Guarantees:
 * - Single managed <canvas> per active game session; full cleanup on unmount.
 * - Zero per-frame React re-renders (throttled HUD updates ~10Hz or on score/life changes).
 * - Automatic delta-time clamping & page visibility auto-pause.
 * - Desktop keyboard + pointer/mouse AND mobile touch/discrete-swipe/drag/on-screen pads.
 * - Scoped `touch-action: none` strictly on the active gameplay canvas.
 */

import React, { useEffect, useRef } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import type {
  ArcadeHudSnapshot,
  ArcadeInputState,
  ArcadeRunResult,
  ArcadeScene,
} from './types';

interface ArcadeCanvasEngineProps {
  scene: ArcadeScene;
  paused: boolean;
  runKey: number;
  onRequestPause: () => void;
  onHudUpdate: (hud: ArcadeHudSnapshot) => void;
  onGameOver: (result: ArcadeRunResult) => void;
}

function createInitialInput(): ArcadeInputState {
  return {
    left: false,
    right: false,
    up: false,
    down: false,
    action: false,
    justLeft: false,
    justRight: false,
    justUp: false,
    justDown: false,
    justAction: false,
    swipeDir: null,
    pointerDown: false,
    pointerJustDown: false,
    pointerJustUp: false,
    pointerX: 0,
    pointerY: 0,
    pointerStartX: 0,
    pointerStartY: 0,
    pointerEndX: 0,
    pointerEndY: 0,
  };
}

export const ArcadeCanvasEngine: React.FC<ArcadeCanvasEngineProps> = ({
  scene,
  paused,
  runKey,
  onRequestPause,
  onHudUpdate,
  onGameOver,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputRef = useRef<ArcadeInputState>(createInitialInput());
  const pausedRef = useRef<boolean>(paused);
  const finishedRef = useRef<boolean>(false);
  const onHudRef = useRef(onHudUpdate);
  const onGameOverRef = useRef(onGameOver);
  const onRequestPauseRef = useRef(onRequestPause);
  const swipeConsumedRef = useRef<boolean>(false);
  const activePointerIdRef = useRef<number | null>(null);

  pausedRef.current = paused;
  onHudRef.current = onHudUpdate;
  onGameOverRef.current = onGameOver;
  onRequestPauseRef.current = onRequestPause;

  // Reset & run main 60fps loop per runKey/scene
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const W = scene.logicalWidth;
    const H = scene.logicalHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    finishedRef.current = false;
    inputRef.current = createInitialInput();
    scene.init(W, H);

    let lastHudPushMs = 0;
    let lastHudSig = '';
    const emitHud = (hud: ArcadeHudSnapshot) => {
      const now = performance.now();
      const sig = `${hud.score}|${hud.lives ?? ''}|${hud.secondaryValue ?? ''}|${hud.timeRemainingSec ?? ''}|${hud.badgeText ?? ''}|${hud.combo ?? ''}`;
      if (sig !== lastHudSig && (now - lastHudPushMs >= 75 || hud.lives !== undefined)) {
        lastHudSig = sig;
        lastHudPushMs = now;
        onHudRef.current(hud);
      }
    };

    const emitGameOver = (result: ArcadeRunResult) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onGameOverRef.current(result);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        onRequestPauseRef.current();
        return;
      }

      const inp = inputRef.current;
      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          if (!inp.left) inp.justLeft = true;
          inp.left = true;
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          if (!inp.right) inp.justRight = true;
          inp.right = true;
          break;
        case 'ArrowUp':
        case 'w':
        case 'W':
          e.preventDefault();
          if (!inp.up) inp.justUp = true;
          inp.up = true;
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          e.preventDefault();
          if (!inp.down) inp.justDown = true;
          inp.down = true;
          break;
        case ' ':
        case 'Enter':
          e.preventDefault();
          if (!inp.action) inp.justAction = true;
          inp.action = true;
          break;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const inp = inputRef.current;
      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          inp.left = false;
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          inp.right = false;
          break;
        case 'ArrowUp':
        case 'w':
        case 'W':
          inp.up = false;
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          inp.down = false;
          break;
        case ' ':
        case 'Enter':
          inp.action = false;
          break;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden && !pausedRef.current && !finishedRef.current) {
        onRequestPauseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let rafId = 0;
    let lastTs = performance.now();

    const frame = (ts: number) => {
      const rawDt = (ts - lastTs) / 1000;
      lastTs = ts;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      if (!pausedRef.current && !finishedRef.current) {
        scene.update(dt, inputRef.current, {
          onHud: emitHud,
          onGameOver: emitGameOver,
        });
        // Clear 1-frame edge triggers after scene consumes them
        const inp = inputRef.current;
        inp.justLeft = false;
        inp.justRight = false;
        inp.justUp = false;
        inp.justDown = false;
        inp.justAction = false;
        inp.swipeDir = null;
        inp.pointerJustDown = false;
        inp.pointerJustUp = false;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      scene.render(ctx, W, H);
      ctx.restore();

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [scene, runKey]);

  const toLogicalPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * scene.logicalWidth;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * scene.logicalHeight;
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pausedRef.current || finishedRef.current) return;
    if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture error
    }
    const pt = toLogicalPoint(e.clientX, e.clientY);
    const inp = inputRef.current;
    inp.pointerDown = true;
    inp.pointerJustDown = true;
    inp.pointerStartX = pt.x;
    inp.pointerStartY = pt.y;
    inp.pointerX = pt.x;
    inp.pointerY = pt.y;
    swipeConsumedRef.current = false;

    if (scene.controlMode === 'timing_tap') {
      inp.justAction = true;
      inp.action = true;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const pt = toLogicalPoint(e.clientX, e.clientY);
    const inp = inputRef.current;
    inp.pointerX = pt.x;
    inp.pointerY = pt.y;

    // Discrete single-gesture swipe latching (prevents lane double-skipping on Highway Racing!)
    if (
      !swipeConsumedRef.current &&
      (scene.controlMode === 'lanes' ||
        scene.controlMode === 'runner' ||
        scene.controlMode === 'snowboard')
    ) {
      const dx = pt.x - inp.pointerStartX;
      const dy = pt.y - inp.pointerStartY;
      const threshold = 26;
      if (Math.abs(dx) > threshold || Math.abs(dy) > threshold) {
        swipeConsumedRef.current = true;
        if (Math.abs(dx) >= Math.abs(dy)) {
          inp.swipeDir = dx > 0 ? 'right' : 'left';
          if (dx > 0) inp.justRight = true;
          else inp.justLeft = true;
        } else {
          inp.swipeDir = dy > 0 ? 'down' : 'up';
          if (dy < 0) inp.justUp = true;
          else inp.justDown = true;
        }
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    const pt = toLogicalPoint(e.clientX, e.clientY);
    const inp = inputRef.current;
    inp.pointerDown = false;
    inp.pointerJustUp = true;
    inp.pointerX = pt.x;
    inp.pointerY = pt.y;
    inp.pointerEndX = pt.x;
    inp.pointerEndY = pt.y;
    inp.action = false;
  };

  // Touch button helpers for on-screen mobile pads
  const pressVirtual = (dir: 'left' | 'right' | 'up' | 'down' | 'action') => {
    const inp = inputRef.current;
    if (dir === 'left') {
      inp.left = true;
      inp.justLeft = true;
      inp.swipeDir = 'left';
    } else if (dir === 'right') {
      inp.right = true;
      inp.justRight = true;
      inp.swipeDir = 'right';
    } else if (dir === 'up') {
      inp.up = true;
      inp.justUp = true;
      inp.swipeDir = 'up';
    } else if (dir === 'down') {
      inp.down = true;
      inp.justDown = true;
      inp.swipeDir = 'down';
    } else {
      inp.action = true;
      inp.justAction = true;
    }
  };

  const releaseVirtual = (dir: 'left' | 'right' | 'up' | 'down' | 'action') => {
    const inp = inputRef.current;
    inp[dir] = false;
  };

  const aspectRatio = `${scene.logicalWidth} / ${scene.logicalHeight}`;
  const isPortrait = scene.logicalHeight > scene.logicalWidth;

  return (
    <div className="flex flex-col items-center justify-center w-full h-full select-none">
      <div
        className="relative w-full flex items-center justify-center overflow-hidden rounded-2xl bg-slate-950 shadow-2xl border border-slate-800/80"
        style={{
          aspectRatio,
          maxHeight: isPortrait ? 'min(64vh, 560px)' : 'min(62vh, 480px)',
          maxWidth: isPortrait ? 'min(92vw, 400px)' : 'min(94vw, 840px)',
        }}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="w-full h-full block touch-none cursor-pointer"
          style={{ touchAction: 'none' }}
        />
      </div>

      {/* Responsive on-screen touch controls (only rendered for control modes that benefit from buttons) */}
      {(scene.controlMode === 'lanes' || scene.controlMode === 'steer_lr') && (
        <div className="mt-3 flex items-center justify-center gap-5 w-full max-w-[360px] touch-none">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('left');
            }}
            onPointerUp={() => releaseVirtual('left')}
            onPointerLeave={() => releaseVirtual('left')}
            className="flex-1 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-white font-bold flex items-center justify-center gap-2 border border-slate-600 shadow-md"
            aria-label="Move Left"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="text-xs uppercase tracking-wider">Left</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('right');
            }}
            onPointerUp={() => releaseVirtual('right')}
            onPointerLeave={() => releaseVirtual('right')}
            className="flex-1 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-white font-bold flex items-center justify-center gap-2 border border-slate-600 shadow-md"
            aria-label="Move Right"
          >
            <span className="text-xs uppercase tracking-wider">Right</span>
            <ArrowRight className="w-5 h-5" />
          </button>
        </div>
      )}

      {scene.controlMode === 'runner' && (
        <div className="mt-3 flex items-center justify-center gap-5 w-full max-w-[420px] touch-none">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('down');
            }}
            onPointerUp={() => releaseVirtual('down')}
            onPointerLeave={() => releaseVirtual('down')}
            className="flex-1 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-white font-bold flex items-center justify-center gap-2 border border-slate-600 shadow-md"
          >
            <ArrowDown className="w-5 h-5" />
            <span className="text-xs uppercase tracking-wider">Slide / Duck</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('up');
            }}
            onPointerUp={() => releaseVirtual('up')}
            onPointerLeave={() => releaseVirtual('up')}
            className="flex-1 h-12 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-95 text-white font-bold flex items-center justify-center gap-2 border border-sky-400 shadow-md"
          >
            <ArrowUp className="w-5 h-5" />
            <span className="text-xs uppercase tracking-wider">Jump / Climb</span>
          </button>
        </div>
      )}

      {scene.controlMode === 'snowboard' && (
        <div className="mt-3 flex items-center justify-center gap-3 w-full max-w-[380px] touch-none">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('left');
            }}
            onPointerUp={() => releaseVirtual('left')}
            onPointerLeave={() => releaseVirtual('left')}
            className="flex-1 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-white font-bold flex items-center justify-center border border-slate-600"
            aria-label="Carve Left"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('up');
            }}
            onPointerUp={() => releaseVirtual('up')}
            onPointerLeave={() => releaseVirtual('up')}
            className="flex-1 h-12 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-95 text-white font-bold flex items-center justify-center gap-1 border border-sky-400 text-xs uppercase tracking-wider"
          >
            <ArrowUp className="w-4 h-4" />
            Jump
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('right');
            }}
            onPointerUp={() => releaseVirtual('right')}
            onPointerLeave={() => releaseVirtual('right')}
            className="flex-1 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-white font-bold flex items-center justify-center border border-slate-600"
            aria-label="Carve Right"
          >
            <ArrowRight className="w-5 h-5" />
          </button>
        </div>
      )}

      {scene.controlMode === 'timing_tap' && (
        <div className="mt-3 flex items-center justify-center w-full max-w-[320px] touch-none">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              pressVirtual('action');
            }}
            onPointerUp={() => releaseVirtual('action')}
            className="w-full h-12 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white font-extrabold uppercase tracking-wider text-sm border border-indigo-400 shadow-md"
          >
            Drop Block
          </button>
        </div>
      )}

      {scene.controlMode === 'steer_4way' && (
        <div className="mt-2.5 flex items-center justify-center gap-2 text-xs text-slate-300 font-semibold sm:hidden">
          Drag anywhere on screen to steer smoothly
        </div>
      )}
    </div>
  );
};
