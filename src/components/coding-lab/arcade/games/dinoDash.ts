import {
  drawCartoonCloud,
  type FloatingText,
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

type DinoHazardKind = 'cactus' | 'boulder' | 'flyer' | 'gap';

interface DinoHazard {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: DinoHazardKind;
  cleared?: boolean;
}

const GROUND_Y = 336;
const DINO_X = 155;

export function createDinoDashScene(): ArcadeScene {
  let width = 760;
  let height = 420;
  let py = GROUND_Y;
  let vy = 0;
  let grounded = true;
  let ducking = false;
  let duckTimer = 0;
  let speed = 295;
  let distance = 0;
  let score = 0;
  let clearedCount = 0;
  let elapsedMs = 0;
  let scroll = 0;
  let spawnTimer = 0.9;
  let hazards: DinoHazard[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnHazard = () => {
    const roll = Math.random();
    const x = width + 70;
    if (roll < 0.34) {
      const tall = Math.random() < 0.5;
      hazards.push({
        x,
        y: GROUND_Y - (tall ? 54 : 40),
        w: tall ? 34 : 48,
        h: tall ? 54 : 40,
        kind: 'cactus',
      });
    } else if (roll < 0.56) {
      hazards.push({ x, y: GROUND_Y - 42, w: 46, h: 42, kind: 'boulder' });
    } else if (roll < 0.8) {
      // Swooping sky-flyer at head height (duck cleanly underneath!)
      hazards.push({ x, y: GROUND_Y - 78, w: 58, h: 32, kind: 'flyer' });
    } else {
      const gapW = randRange(80, 110);
      hazards.push({ x, y: GROUND_Y, w: gapW, h: 90, kind: 'gap' });
    }
  };

  return {
    id: 'dino_dash',
    controlMode: 'runner',
    logicalWidth: 760,
    logicalHeight: 420,
    init(w, h) {
      width = w;
      height = h;
      py = GROUND_Y;
      vy = 0;
      grounded = true;
      ducking = false;
      duckTimer = 0;
      speed = 295;
      distance = 0;
      score = 0;
      clearedCount = 0;
      elapsedMs = 0;
      scroll = 0;
      spawnTimer = 0.85;
      hazards = [];
      particles = [];
      texts = [];
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;
      speed = Math.min(540, 295 + secs * 6.0);
      scroll += speed * dt;

      const dDist = (speed * dt) / 18;
      distance += dDist;
      score += dDist * 2.6;

      if ((input.justUp || input.justAction || input.swipeDir === 'up') && grounded) {
        vy = -580;
        grounded = false;
        ducking = false;
        spawnParticles(particles, DINO_X, py, '#FDBA74', 7, 130, 260);
      }

      if (input.justDown || input.swipeDir === 'down') {
        if (grounded) {
          ducking = true;
          duckTimer = 0.6;
        } else {
          vy = Math.max(vy, 540);
        }
      }
      if (ducking) {
        duckTimer -= dt;
        if (duckTimer <= 0 && !input.down) ducking = false;
      }

      vy += 1560 * dt;
      py += vy * dt;

      const overGap = hazards.some(
        (h) => h.kind === 'gap' && DINO_X > h.x + 12 && DINO_X < h.x + h.w - 12
      );
      if (!overGap && py >= GROUND_Y) {
        py = GROUND_Y;
        vy = 0;
        grounded = true;
      } else if (overGap && py >= GROUND_Y) {
        grounded = false;
      }

      if (py > height + 48) {
        callbacks.onGameOver({
          score: Math.round(score),
          distance: Math.round(distance),
          durationMs: Math.round(elapsedMs),
          summaryText: `Sprinted ${Math.round(distance)}m across Prehistoric Canyon!`,
          stats: [
            { label: 'Distance', value: `${Math.round(distance)}m` },
            { label: 'Hazards Cleared', value: `${clearedCount}` },
          ],
        });
        return;
      }

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnHazard();
        spawnTimer = Math.max(0.76, 1.44 - secs * 0.013) + randRange(-0.1, 0.16);
      }

      const dH = ducking ? 30 : 54;
      const dW = ducking ? 46 : 34;
      const dx = DINO_X - dW / 2;
      const dy = py - dH;

      for (let i = hazards.length - 1; i >= 0; i -= 1) {
        const h = hazards[i];
        h.x -= (h.kind === 'flyer' ? speed * 1.12 : speed) * dt;

        if (h.kind !== 'gap') {
          if (rectsOverlap(dx, dy, dW, dH, h.x + 5, h.y + 5, h.w - 10, h.h - 10)) {
            spawnParticles(particles, DINO_X, py - 24, '#F97316', 18, 220, 260);
            callbacks.onGameOver({
              score: Math.round(score),
              distance: Math.round(distance),
              durationMs: Math.round(elapsedMs),
              summaryText: `Dino dashed ${Math.round(distance)}m through prehistoric hazards!`,
              stats: [
                { label: 'Distance', value: `${Math.round(distance)}m` },
                { label: 'Hazards Cleared', value: `${clearedCount}` },
              ],
            });
            return;
          }
          if (!h.cleared && h.x + h.w < DINO_X - 24) {
            h.cleared = true;
            clearedCount += 1;
            score += 15;
            if (clearedCount % 5 === 0) {
              spawnFloatingText(texts, DINO_X, py - 68, `${clearedCount} CLEARED!`, '#F97316');
            }
          }
        }
        if (h.x + h.w < -120) hazards.splice(i, 1);
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Distance',
        secondaryValue: `${Math.round(distance)}m`,
        badgeText: clearedCount > 0 ? `${clearedCount} Cleared` : undefined,
      });
    },
    render(ctx) {
      // Warm prehistoric sunset sky
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#FB923C');
      sky.addColorStop(0.55, '#FDBA74');
      sky.addColorStop(1, '#FEF3C7');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      // Sun disc
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.beginPath();
      ctx.arc(610, 88, 38, 0, Math.PI * 2);
      ctx.fill();

      drawCartoonCloud(ctx, 180 - ((scroll * 0.08) % 900) + 120, 72, 0.85, 0.72);
      drawCartoonCloud(ctx, 510 - ((scroll * 0.05) % 900) + 120, 108, 0.95, 0.62);

      // Distant terracotta canyon mesas
      const mesaOff = (scroll * 0.2) % 340;
      ctx.fillStyle = '#EA580C';
      for (let x = -340; x < width + 340; x += 340) {
        const mx = x - mesaOff;
        ctx.beginPath();
        ctx.moveTo(mx, GROUND_Y);
        ctx.lineTo(mx + 42, 232);
        ctx.lineTo(mx + 148, 232);
        ctx.lineTo(mx + 190, GROUND_Y);
        ctx.closePath();
        ctx.fill();
      }

      // Canyon desert trail
      ctx.fillStyle = '#9A3412';
      ctx.fillRect(0, GROUND_Y, width, height - GROUND_Y);
      ctx.fillStyle = '#D97706';
      ctx.fillRect(0, GROUND_Y, width, 16);

      // Carve canyon gaps
      for (const h of hazards) {
        if (h.kind === 'gap') {
          ctx.fillStyle = '#431407';
          ctx.fillRect(h.x, GROUND_Y, h.w, height - GROUND_Y);
        }
      }

      // Draw prehistoric hazards
      for (const h of hazards) {
        if (h.kind === 'cactus') {
          const cx = h.x + h.w / 2;
          roundRectPath(ctx, cx - 8, h.y, 16, h.h, 8);
          ctx.fillStyle = '#15803D';
          ctx.fill();
          ctx.strokeStyle = '#052E16';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          // Cactus arms
          roundRectPath(ctx, cx - 18, h.y + 14, 12, 16, 5);
          ctx.fill();
          roundRectPath(ctx, cx + 6, h.y + 18, 12, 14, 5);
          ctx.fill();
        } else if (h.kind === 'boulder') {
          ctx.fillStyle = '#78716C';
          ctx.beginPath();
          ctx.arc(h.x + h.w / 2, h.y + h.h / 2 + 4, h.w / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#292524';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else if (h.kind === 'flyer') {
          const wingY = Math.sin(elapsedMs * 0.022) * 14;
          const fx = h.x + h.w / 2;
          const fy = h.y + h.h / 2;
          // Flapping wings
          ctx.fillStyle = '#7C3AED';
          ctx.beginPath();
          ctx.moveTo(fx - 4, fy);
          ctx.lineTo(fx + 14, fy - 18 + wingY);
          ctx.lineTo(fx + 26, fy + 4);
          ctx.closePath();
          ctx.fill();
          // Beak & body
          ctx.fillStyle = '#9333EA';
          ctx.beginPath();
          ctx.ellipse(fx, fy, 20, 10, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#F97316';
          ctx.beginPath();
          ctx.moveTo(fx - 18, fy - 2);
          ctx.lineTo(fx - 32, fy + 2);
          ctx.lineTo(fx - 16, fy + 6);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Friendly Cartoon Teal Dino
      ctx.save();
      ctx.translate(DINO_X, py);
      if (ducking) {
        // Long low duck pose
        roundRectPath(ctx, -26, -28, 52, 22, 10);
        ctx.fillStyle = '#0D9488';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        // Eye
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(16, -20, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(18, -20, 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const legSwing = grounded ? Math.sin(elapsedMs * 0.025) * 8 : 6;
        // Tail
        ctx.fillStyle = '#0D9488';
        ctx.beginPath();
        ctx.moveTo(-12, -22);
        ctx.lineTo(-32, -28);
        ctx.lineTo(-14, -12);
        ctx.closePath();
        ctx.fill();
        // Legs
        ctx.strokeStyle = '#0F766E';
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-4, -14);
        ctx.lineTo(-4 - legSwing, -2);
        ctx.moveTo(6, -14);
        ctx.lineTo(6 + legSwing, -2);
        ctx.stroke();
        // Body
        roundRectPath(ctx, -16, -40, 30, 28, 12);
        ctx.fillStyle = '#14B8A6';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        // Head
        roundRectPath(ctx, -6, -62, 30, 24, 9);
        ctx.fillStyle = '#14B8A6';
        ctx.fill();
        ctx.stroke();
        // Smile & eye
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(13, -53, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(15, -53, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
