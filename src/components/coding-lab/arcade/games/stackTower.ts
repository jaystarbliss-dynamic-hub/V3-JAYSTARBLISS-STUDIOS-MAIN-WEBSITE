import {
  clamp,
  type FloatingText,
  lerp,
  type Particle,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

interface StackBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

interface FallingSlice {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  color: string;
}

const PALETTE = [
  '#3B82F6',
  '#06B6D4',
  '#14B8A6',
  '#8B5CF6',
  '#EC4899',
  '#F97316',
  '#6366F1',
];

export function createStackTowerScene(): ArcadeScene {
  let width = 420;
  let height = 600;
  let stack: StackBlock[] = [];
  let slices: FallingSlice[] = [];
  let activeX = 100;
  let activeW = 190;
  let activeVx = 175;
  let blockH = 28;
  let cameraY = 0;
  let score = 0;
  let streak = 0;
  let elapsedMs = 0;
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const getColor = (idx: number) => PALETTE[idx % PALETTE.length];

  const spawnNextMover = () => {
    const top = stack[stack.length - 1];
    activeW = top.w;
    const fromLeft = stack.length % 2 === 1;
    activeX = fromLeft ? 14 : width - activeW - 14;
    const spd = Math.min(390, 170 + stack.length * 8.5);
    activeVx = fromLeft ? spd : -spd;
  };

  return {
    id: 'stack_tower',
    controlMode: 'timing_tap',
    logicalWidth: 420,
    logicalHeight: 600,
    init(w, h) {
      width = w;
      height = h;
      blockH = 28;
      score = 0;
      streak = 0;
      elapsedMs = 0;
      cameraY = 0;
      slices = [];
      particles = [];
      texts = [];

      // Solid tower foundation block
      stack = [
        {
          x: w / 2 - 98,
          y: h - 76,
          w: 196,
          h: 36,
          color: '#1E40AF',
        },
      ];
      spawnNextMover();
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;

      // Glide active block smoothly back and forth
      activeX += activeVx * dt;
      if (activeX <= 12) {
        activeX = 12;
        activeVx = Math.abs(activeVx);
      } else if (activeX + activeW >= width - 12) {
        activeX = width - 12 - activeW;
        activeVx = -Math.abs(activeVx);
      }

      // Drop block on Space / tap / button
      if (input.justAction) {
        const prev = stack[stack.length - 1];
        const nextY = prev.y - blockH;
        const delta = activeX - prev.x;
        const nextColor = getColor(stack.length);

        if (Math.abs(delta) <= 7) {
          // PERFECT alignment! Keep full width and award streak bonus
          streak += 1;
          const pts = 40 + Math.min(60, streak * 10);
          score += pts;
          stack.push({
            x: prev.x,
            y: nextY,
            w: prev.w,
            h: blockH,
            color: nextColor,
          });
          spawnParticles(particles, prev.x + prev.w / 2, nextY - cameraY, '#38BDF8', 16, 200, 140);
          spawnFloatingText(texts, prev.x + prev.w / 2, nextY - cameraY - 16, `PERFECT +${pts}!`, '#38BDF8');
          spawnNextMover();
        } else {
          const overlapLeft = Math.max(activeX, prev.x);
          const overlapRight = Math.min(activeX + activeW, prev.x + prev.w);
          const overlapW = overlapRight - overlapLeft;

          if (overlapW <= 8) {
            // Completely missed the tower -> game over!
            slices.push({
              x: activeX,
              y: nextY,
              w: activeW,
              h: blockH,
              vx: activeVx * 0.35,
              vy: 40,
              color: nextColor,
            });
            const blocksStacked = stack.length - 1;
            callbacks.onGameOver({
              score: Math.round(score),
              durationMs: Math.round(elapsedMs),
              summaryText: `Stacked a sky-high tower ${blocksStacked} blocks tall!`,
              stats: [
                { label: 'Blocks Stacked', value: `${blocksStacked}` },
                { label: 'Final Score', value: `${Math.round(score)}` },
              ],
            });
            return;
          }

          // Slice off overhang piece!
          streak = 0;
          score += 20;
          stack.push({
            x: overlapLeft,
            y: nextY,
            w: overlapW,
            h: blockH,
            color: nextColor,
          });

          const cutW = activeW - overlapW;
          const cutX = delta < 0 ? activeX : overlapRight;
          slices.push({
            x: cutX,
            y: nextY,
            w: cutW,
            h: blockH,
            vx: delta < 0 ? -90 : 90,
            vy: -30,
            color: nextColor,
          });
          spawnParticles(particles, overlapLeft + overlapW / 2, nextY - cameraY, '#FFFFFF', 8, 120, 180);
          spawnNextMover();
        }
      }

      // Smoothly lift camera as tower grows upward
      const topY = stack[stack.length - 1].y;
      const desiredCam = Math.min(0, topY - height * 0.52);
      cameraY = lerp(cameraY, desiredCam, Math.min(1, dt * 7));

      // Update falling sliced pieces
      for (let i = slices.length - 1; i >= 0; i -= 1) {
        const s = slices[i];
        s.vy += 980 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (s.y - cameraY > height + 80) slices.splice(i, 1);
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Blocks',
        secondaryValue: `${stack.length - 1}`,
        combo: streak >= 2 ? streak : undefined,
        badgeText: streak >= 3 ? 'PERFECT STREAK' : undefined,
      });
    },
    render(ctx) {
      const climbRatio = clamp((stack.length - 1) / 30, 0, 1);
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, climbRatio > 0.5 ? '#0F172A' : '#1E3A8A');
      grad.addColorStop(0.6, climbRatio > 0.5 ? '#312E81' : '#3B82F6');
      grad.addColorStop(1, climbRatio > 0.5 ? '#4C1D95' : '#93C5FD');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Stacked tower blocks
      for (const b of stack) {
        const sy = b.y - cameraY;
        if (sy > height + 40 || sy < -60) continue;
        roundRectPath(ctx, b.x, sy, b.w, b.h, 6);
        ctx.fillStyle = b.color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 2;
        ctx.stroke();
        // Top gloss highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.fillRect(b.x + 4, sy + 3, Math.max(0, b.w - 8), 5);
      }

      // Falling trimmed slices
      for (const s of slices) {
        const sy = s.y - cameraY;
        ctx.fillStyle = s.color;
        ctx.globalAlpha = 0.85;
        roundRectPath(ctx, s.x, sy, s.w, s.h, 4);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Active moving block hovering above top of tower
      const activeY = stack[stack.length - 1].y - blockH - cameraY;
      roundRectPath(ctx, activeX, activeY, activeW, blockH, 6);
      ctx.fillStyle = getColor(stack.length);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      if (stack.length === 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = '700 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Tap anywhere or press Space to drop!', width / 2, height - 22);
      }

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
