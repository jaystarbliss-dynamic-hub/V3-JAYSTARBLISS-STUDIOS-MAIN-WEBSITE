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

type JungleHazardKind = 'log' | 'boulder' | 'river_gap' | 'low_branch' | 'coconut';

interface JungleHazard {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: JungleHazardKind;
  extraSpeed?: number;
  cleared?: boolean;
}

interface Mango {
  x: number;
  y: number;
  collected: boolean;
}

const GROUND_Y = 334;
const RUNNER_X = 165;

export function createJungleDashScene(): ArcadeScene {
  let width = 760;
  let height = 420;
  let py = GROUND_Y;
  let vy = 0;
  let grounded = true;
  let sliding = false;
  let slideTimer = 0;
  let speed = 290;
  let distance = 0;
  let score = 0;
  let mangos = 0;
  let elapsedMs = 0;
  let scroll = 0;
  let spawnTimer = 0.9;
  let hazards: JungleHazard[] = [];
  let fruits: Mango[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnHazard = () => {
    const roll = Math.random();
    const x = width + 70;
    if (roll < 0.25) {
      hazards.push({ x, y: GROUND_Y - 38, w: 54, h: 38, kind: 'log' });
      fruits.push({ x: x + 27, y: GROUND_Y - 94, collected: false });
    } else if (roll < 0.45) {
      hazards.push({ x, y: GROUND_Y - 46, w: 46, h: 46, kind: 'boulder' });
      fruits.push({ x: x + 23, y: GROUND_Y - 102, collected: false });
    } else if (roll < 0.65) {
      // Low hanging vine branch to slide under
      hazards.push({ x, y: GROUND_Y - 92, w: 86, h: 60, kind: 'low_branch' });
      fruits.push({ x: x + 43, y: GROUND_Y - 18, collected: false });
    } else if (roll < 0.84) {
      const gapW = randRange(86, 118);
      hazards.push({ x, y: GROUND_Y, w: gapW, h: 90, kind: 'river_gap' });
      fruits.push({ x: x + gapW / 2, y: GROUND_Y - 82, collected: false });
    } else {
      // Rolling jungle coconut moving slightly faster toward player
      hazards.push({
        x,
        y: GROUND_Y - 32,
        w: 32,
        h: 32,
        kind: 'coconut',
        extraSpeed: 85,
      });
    }
  };

  return {
    id: 'jungle_dash',
    controlMode: 'runner',
    logicalWidth: 760,
    logicalHeight: 420,
    init(w, h) {
      width = w;
      height = h;
      py = GROUND_Y;
      vy = 0;
      grounded = true;
      sliding = false;
      slideTimer = 0;
      speed = 290;
      distance = 0;
      score = 0;
      mangos = 0;
      elapsedMs = 0;
      scroll = 0;
      spawnTimer = 0.9;
      hazards = [];
      fruits = [];
      particles = [];
      texts = [];
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;
      speed = Math.min(510, 290 + secs * 5.6);
      scroll += speed * dt;

      const dDist = (speed * dt) / 18;
      distance += dDist;
      score += dDist * 2.5;

      if ((input.justUp || input.justAction || input.swipeDir === 'up') && grounded) {
        vy = -575;
        grounded = false;
        sliding = false;
        spawnParticles(particles, RUNNER_X, py, '#A3E635', 7, 130, 260);
      }

      if (input.justDown || input.swipeDir === 'down') {
        if (grounded) {
          sliding = true;
          slideTimer = 0.62;
        } else {
          vy = Math.max(vy, 520);
        }
      }
      if (sliding) {
        slideTimer -= dt;
        if (slideTimer <= 0 && !input.down) sliding = false;
      }

      vy += 1520 * dt;
      py += vy * dt;

      const overRiver = hazards.some(
        (h) => h.kind === 'river_gap' && RUNNER_X > h.x + 12 && RUNNER_X < h.x + h.w - 12
      );
      if (!overRiver && py >= GROUND_Y) {
        py = GROUND_Y;
        vy = 0;
        grounded = true;
      } else if (overRiver && py >= GROUND_Y) {
        grounded = false;
      }

      if (py > height + 48) {
        callbacks.onGameOver({
          score: Math.round(score),
          distance: Math.round(distance),
          durationMs: Math.round(elapsedMs),
          summaryText: `Splashed into the jungle river after ${Math.round(distance)}m!`,
          stats: [
            { label: 'Distance', value: `${Math.round(distance)}m` },
            { label: 'Mangos', value: `${mangos}` },
          ],
        });
        return;
      }

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnHazard();
        spawnTimer = Math.max(0.84, 1.5 - secs * 0.013) + randRange(-0.1, 0.18);
      }

      const rH = sliding ? 26 : 52;
      const rW = 28;
      const rx = RUNNER_X - rW / 2;
      const ry = py - rH;

      for (let i = hazards.length - 1; i >= 0; i -= 1) {
        const h = hazards[i];
        h.x -= (speed + (h.extraSpeed || 0)) * dt;

        if (h.kind !== 'river_gap') {
          if (rectsOverlap(rx, ry, rW, rH, h.x + 5, h.y + 5, h.w - 10, h.h - 10)) {
            spawnParticles(particles, RUNNER_X, py - 24, '#F97316', 18, 220, 260);
            callbacks.onGameOver({
              score: Math.round(score),
              distance: Math.round(distance),
              durationMs: Math.round(elapsedMs),
              summaryText: `Dashed ${Math.round(distance)}m through the tropical jungle!`,
              stats: [
                { label: 'Distance', value: `${Math.round(distance)}m` },
                { label: 'Mangos', value: `${mangos}` },
              ],
            });
            return;
          }
          if (!h.cleared && h.x + h.w < RUNNER_X - 24) {
            h.cleared = true;
            score += 10;
          }
        }
        if (h.x + h.w < -120) hazards.splice(i, 1);
      }

      for (let i = fruits.length - 1; i >= 0; i -= 1) {
        const f = fruits[i];
        f.x -= speed * dt;
        if (!f.collected && rectsOverlap(rx - 6, ry - 6, rW + 12, rH + 12, f.x - 12, f.y - 12, 24, 24)) {
          f.collected = true;
          mangos += 1;
          score += 25;
          spawnParticles(particles, f.x, f.y, '#FB923C', 10, 150, 140);
          spawnFloatingText(texts, f.x, f.y - 16, '+25', '#F97316');
        }
        if (f.collected || f.x < -50) fruits.splice(i, 1);
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Distance',
        secondaryValue: `${Math.round(distance)}m`,
        badgeText: mangos > 0 ? `${mangos} Mangos` : undefined,
      });
    },
    render(ctx) {
      // Bright tropical sky
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#0EA5E9');
      sky.addColorStop(0.58, '#67E8F9');
      sky.addColorStop(1, '#CCFBF1');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      drawCartoonCloud(ctx, 130 - ((scroll * 0.08) % 900) + 120, 68, 0.85, 0.85);
      drawCartoonCloud(ctx, 560 - ((scroll * 0.06) % 900) + 120, 92, 1.0, 0.75);

      // Distant tropical hills & palm silhouettes
      const hillOff = (scroll * 0.22) % 380;
      ctx.fillStyle = '#0D9488';
      for (let x = -380; x < width + 380; x += 380) {
        ctx.beginPath();
        ctx.arc(x - hillOff + 190, GROUND_Y + 30, 210, Math.PI, 0);
        ctx.fill();
      }

      // Midground palm trunks
      const treeOff = (scroll * 0.45) % 240;
      for (let x = -240; x < width + 240; x += 240) {
        const tx = x - treeOff + 90;
        ctx.fillStyle = '#78350F';
        ctx.fillRect(tx, 140, 14, GROUND_Y - 140);
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.ellipse(tx - 16, 142, 34, 12, -0.3, 0, Math.PI * 2);
        ctx.ellipse(tx + 28, 142, 34, 12, 0.3, 0, Math.PI * 2);
        ctx.ellipse(tx + 6, 130, 32, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Mossy jungle trail ground
      ctx.fillStyle = '#78350F';
      ctx.fillRect(0, GROUND_Y, width, height - GROUND_Y);
      ctx.fillStyle = '#22C55E';
      ctx.fillRect(0, GROUND_Y, width, 16);

      // Draw river gaps
      for (const h of hazards) {
        if (h.kind === 'river_gap') {
          ctx.fillStyle = '#0284C7';
          ctx.fillRect(h.x, GROUND_Y + 6, h.w, height - GROUND_Y);
          ctx.fillStyle = '#7DD3FC';
          ctx.fillRect(h.x + 6, GROUND_Y + 12, h.w - 12, 6);
        }
      }

      // Draw obstacles
      for (const h of hazards) {
        if (h.kind === 'log') {
          roundRectPath(ctx, h.x, h.y, h.w, h.h, 12);
          ctx.fillStyle = '#92400E';
          ctx.fill();
          ctx.strokeStyle = '#451A03';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#D97706';
          ctx.beginPath();
          ctx.arc(h.x + 12, h.y + h.h / 2, 10, 0, Math.PI * 2);
          ctx.fill();
        } else if (h.kind === 'boulder') {
          ctx.fillStyle = '#64748B';
          ctx.beginPath();
          ctx.arc(h.x + h.w / 2, h.y + h.h / 2 + 4, h.w / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#4ADE80';
          ctx.beginPath();
          ctx.arc(h.x + h.w / 2 - 4, h.y + 10, 12, Math.PI, 0);
          ctx.fill();
        } else if (h.kind === 'low_branch') {
          // Hanging wooden bough + tropical leaves
          ctx.fillStyle = '#78350F';
          ctx.fillRect(h.x + h.w - 18, 0, 16, h.y + 16);
          roundRectPath(ctx, h.x, h.y + 14, h.w, 16, 8);
          ctx.fill();
          ctx.fillStyle = '#16A34A';
          ctx.beginPath();
          ctx.arc(h.x + 18, h.y + 42, 20, 0, Math.PI * 2);
          ctx.arc(h.x + 48, h.y + 44, 22, 0, Math.PI * 2);
          ctx.arc(h.x + 70, h.y + 38, 18, 0, Math.PI * 2);
          ctx.fill();
        } else if (h.kind === 'coconut') {
          ctx.save();
          ctx.translate(h.x + 16, h.y + 16);
          ctx.rotate(-elapsedMs * 0.015);
          ctx.fillStyle = '#7C2D12';
          ctx.beginPath();
          ctx.arc(0, 0, 16, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#431407';
          ctx.beginPath();
          ctx.arc(-5, -3, 3, 0, Math.PI * 2);
          ctx.arc(4, -4, 3, 0, Math.PI * 2);
          ctx.arc(0, 5, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Draw mangos
      for (const f of fruits) {
        ctx.save();
        ctx.translate(f.x, f.y + Math.sin(elapsedMs * 0.008 + f.x) * 4);
        ctx.fillStyle = '#FB923C';
        ctx.beginPath();
        ctx.ellipse(0, 0, 9, 12, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#9A3412';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.ellipse(3, -12, 6, 3, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Jungle Explorer character
      ctx.save();
      ctx.translate(RUNNER_X, py);
      if (sliding) {
        roundRectPath(ctx, -22, -24, 44, 22, 10);
        ctx.fillStyle = '#F97316';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath();
        ctx.arc(14, -14, 9, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const swing = grounded ? Math.sin(elapsedMs * 0.025) * 9 : 7;
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-5, -16);
        ctx.lineTo(-5 - swing, -2);
        ctx.moveTo(5, -16);
        ctx.lineTo(5 + swing, -2);
        ctx.stroke();

        // Explorer vest
        roundRectPath(ctx, -14, -40, 28, 26, 8);
        ctx.fillStyle = '#F97316';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Flowing cyan scarf
        ctx.fillStyle = '#06B6D4';
        ctx.beginPath();
        ctx.moveTo(-12, -36);
        ctx.lineTo(-30, -32 + Math.sin(elapsedMs * 0.02) * 5);
        ctx.lineTo(-26, -24 + Math.sin(elapsedMs * 0.02) * 5);
        ctx.lineTo(-10, -28);
        ctx.closePath();
        ctx.fill();

        // Head & explorer hat
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath();
        ctx.arc(2, -52, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        // Hat brim
        roundRectPath(ctx, -15, -63, 34, 7, 3);
        ctx.fillStyle = '#B45309';
        ctx.fill();
        roundRectPath(ctx, -9, -71, 22, 10, 5);
        ctx.fill();
      }
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
