import {
  clamp,
  drawCartoonCloud,
  drawFivePointStar,
  type FloatingText,
  lerp,
  type Particle,
  randRange,
  rectsOverlap,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

type DropKind = 'apple' | 'orange' | 'berry' | 'starfruit' | 'rotten';

interface FallingItem {
  x: number;
  y: number;
  vy: number;
  r: number;
  kind: DropKind;
  rot: number;
  spin: number;
}

export function createFruitCatchFrenzyScene(): ArcadeScene {
  let width = 420;
  let height = 600;
  let bx = 210;
  let lives = 3;
  let score = 0;
  let combo = 0;
  let caughtCount = 0;
  let elapsedMs = 0;
  let spawnTimer = 0.65;
  let items: FallingItem[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const BASKET_W = 86;
  const BASKET_H = 38;
  const BASKET_Y = 532;

  const spawnItem = () => {
    const secs = elapsedMs / 1000;
    const roll = Math.random();
    const hazardChance = clamp(0.18 + secs * 0.004, 0.18, 0.34);
    let kind: DropKind = 'apple';
    if (roll < hazardChance) kind = 'rotten';
    else if (roll < hazardChance + 0.12) kind = 'starfruit';
    else if (roll < hazardChance + 0.42) kind = 'apple';
    else if (roll < hazardChance + 0.72) kind = 'orange';
    else kind = 'berry';

    items.push({
      x: randRange(34, width - 34),
      y: -26,
      vy: randRange(165, 235) + Math.min(200, secs * 5.2),
      r: kind === 'berry' ? 14 : 18,
      kind,
      rot: 0,
      spin: randRange(-2.5, 2.5),
    });
  };

  return {
    id: 'fruit_catch_frenzy',
    controlMode: 'drag_basket',
    logicalWidth: 420,
    logicalHeight: 600,
    init(w, h) {
      width = w;
      height = h;
      bx = w / 2;
      lives = 3;
      score = 0;
      combo = 0;
      caughtCount = 0;
      elapsedMs = 0;
      spawnTimer = 0.55;
      items = [];
      particles = [];
      texts = [];
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;

      const moveSpeed = 420;
      if (input.left) bx -= moveSpeed * dt;
      if (input.right) bx += moveSpeed * dt;
      if (input.pointerDown) {
        bx = lerp(bx, input.pointerX, Math.min(1, dt * 18));
      }
      bx = clamp(bx, BASKET_W / 2 + 8, width - BASKET_W / 2 - 8);

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnItem();
        spawnTimer = Math.max(0.32, 0.9 - secs * 0.011) + randRange(-0.06, 0.12);
      }

      for (let i = items.length - 1; i >= 0; i -= 1) {
        const it = items[i];
        it.y += it.vy * dt;
        it.rot += it.spin * dt;

        // Basket catch check
        if (
          rectsOverlap(
            bx - BASKET_W / 2,
            BASKET_Y - BASKET_H / 2,
            BASKET_W,
            BASKET_H,
            it.x - it.r,
            it.y - it.r,
            it.r * 2,
            it.r * 2
          )
        ) {
          if (it.kind === 'rotten') {
            lives -= 1;
            combo = 0;
            spawnParticles(particles, it.x, it.y, '#64748B', 14, 180, 220);
            spawnFloatingText(texts, bx, BASKET_Y - 34, 'OUCH!', '#EF4444');
          } else {
            combo += 1;
            caughtCount += 1;
            const basePts = it.kind === 'starfruit' ? 60 : it.kind === 'berry' ? 25 : 15;
            const mult = combo >= 8 ? 2 : 1;
            const gained = basePts * mult;
            score += gained;
            const burstColor =
              it.kind === 'starfruit'
                ? '#38BDF8'
                : it.kind === 'apple'
                  ? '#EF4444'
                  : it.kind === 'orange'
                    ? '#F97316'
                    : '#6366F1';
            spawnParticles(particles, it.x, BASKET_Y - 12, burstColor, 10, 160, 200);
            spawnFloatingText(
              texts,
              it.x,
              BASKET_Y - 32,
              mult > 1 ? `+${gained} x2` : `+${gained}`,
              burstColor
            );
          }
          items.splice(i, 1);
          if (lives <= 0) {
            callbacks.onGameOver({
              score: Math.round(score),
              durationMs: Math.round(elapsedMs),
              summaryText: `Caught ${caughtCount} fresh orchard fruits!`,
              stats: [
                { label: 'Fruits Caught', value: `${caughtCount}` },
                { label: 'Score', value: `${Math.round(score)}` },
              ],
            });
            return;
          }
          continue;
        }

        // Missed good fruit hits the ground
        if (it.y > height + 24) {
          if (it.kind !== 'rotten') {
            combo = 0;
          }
          items.splice(i, 1);
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        lives,
        maxLives: 3,
        combo: combo >= 3 ? combo : undefined,
        badgeText: combo >= 8 ? '2x FRENZY' : undefined,
      });
    },
    render(ctx) {
      // Sunny orchard sky & meadow
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#38BDF8');
      sky.addColorStop(0.68, '#BAE6FD');
      sky.addColorStop(1, '#DCFCE7');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      drawCartoonCloud(ctx, 64, 72, 0.85, 0.85);
      drawCartoonCloud(ctx, 285, 110, 0.95, 0.78);

      // Orchard meadow floor
      ctx.fillStyle = '#4ADE80';
      ctx.beginPath();
      ctx.ellipse(width / 2, height + 25, width * 0.72, 110, 0, Math.PI, 0);
      ctx.fill();

      // Falling items
      for (const it of items) {
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.rotate(it.rot);

        if (it.kind === 'apple') {
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(0, 2, 16, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#7F1D1D';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#22C55E';
          ctx.beginPath();
          ctx.ellipse(4, -15, 7, 3.5, -0.4, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.kind === 'orange') {
          ctx.fillStyle = '#F97316';
          ctx.beginPath();
          ctx.arc(0, 0, 16, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#9A3412';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#FDBA74';
          ctx.beginPath();
          ctx.arc(-5, -5, 4, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.kind === 'berry') {
          ctx.fillStyle = '#6366F1';
          ctx.beginPath();
          ctx.arc(-5, 2, 10, 0, Math.PI * 2);
          ctx.arc(6, 2, 10, 0, Math.PI * 2);
          ctx.arc(0, -6, 10, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.kind === 'starfruit') {
          drawFivePointStar(ctx, 0, 0, 19, 9, '#38BDF8', '#FFFFFF');
        } else {
          // Spiky dark rotten hazard
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.arc(0, 0, 15, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2.5;
          for (let a = 0; a < 8; a += 1) {
            const ang = (a / 8) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(Math.cos(ang) * 12, Math.sin(ang) * 12);
            ctx.lineTo(Math.cos(ang) * 20, Math.sin(ang) * 20);
            ctx.stroke();
          }
          // X mark
          ctx.strokeStyle = '#FCA5A5';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(-5, -5);
          ctx.lineTo(5, 5);
          ctx.moveTo(5, -5);
          ctx.lineTo(-5, 5);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Woven wicker basket
      ctx.save();
      ctx.translate(bx, BASKET_Y);
      roundRectPath(ctx, -BASKET_W / 2, -BASKET_H / 2, BASKET_W, BASKET_H, 12);
      ctx.fillStyle = '#D97706';
      ctx.fill();
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = 3;
      ctx.stroke();
      // Basket rim
      roundRectPath(ctx, -BASKET_W / 2 - 4, -BASKET_H / 2 - 4, BASKET_W + 8, 12, 6);
      ctx.fillStyle = '#F59E0B';
      ctx.fill();
      ctx.stroke();
      // Wicker weave lines
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.5)';
      ctx.lineWidth = 2;
      for (let x = -BASKET_W / 2 + 14; x < BASKET_W / 2; x += 14) {
        ctx.beginPath();
        ctx.moveTo(x, -BASKET_H / 2 + 8);
        ctx.lineTo(x, BASKET_H / 2 - 2);
        ctx.stroke();
      }
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
