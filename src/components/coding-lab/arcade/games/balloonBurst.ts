import {
  drawCartoonCloud,
  drawFivePointStar,
  type FloatingText,
  type Particle,
  randInt,
  randRange,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

type BalloonKind = 'normal' | 'speed' | 'bonus' | 'hazard';

interface Balloon {
  x: number;
  y: number;
  vy: number;
  r: number;
  color: string;
  kind: BalloonKind;
  swayPhase: number;
  swayAmp: number;
}

const ROUND_SECONDS = 45;
const COLORS = ['#EC4899', '#3B82F6', '#F97316', '#8B5CF6', '#14B8A6'];

export function createBalloonBurstScene(): ArcadeScene {
  let width = 560;
  let height = 500;
  let timeLeft = ROUND_SECONDS;
  let score = 0;
  let popped = 0;
  let streak = 0;
  let elapsedMs = 0;
  let spawnTimer = 0.35;
  let balloons: Balloon[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnBalloon = () => {
    const roll = Math.random();
    let kind: BalloonKind = 'normal';
    if (roll < 0.17) kind = 'hazard';
    else if (roll < 0.28) kind = 'bonus';
    else if (roll < 0.48) kind = 'speed';

    const r = kind === 'speed' ? 22 : kind === 'bonus' ? 27 : 30;
    balloons.push({
      x: randRange(r + 24, width - r - 24),
      y: height + r + 20,
      vy:
        kind === 'speed'
          ? randRange(175, 235)
          : kind === 'bonus'
            ? randRange(155, 205)
            : randRange(95, 155),
      r,
      color: kind === 'hazard' ? '#1E293B' : kind === 'bonus' ? '#0EA5E9' : COLORS[randInt(0, COLORS.length - 1)],
      kind,
      swayPhase: Math.random() * Math.PI * 2,
      swayAmp: randRange(18, 42),
    });
  };

  return {
    id: 'balloon_burst',
    controlMode: 'tap',
    logicalWidth: 560,
    logicalHeight: 500,
    init(w, h) {
      width = w;
      height = h;
      timeLeft = ROUND_SECONDS;
      score = 0;
      popped = 0;
      streak = 0;
      elapsedMs = 0;
      spawnTimer = 0.25;
      balloons = [];
      particles = [];
      texts = [];
      for (let i = 0; i < 4; i += 1) spawnBalloon();
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      timeLeft = Math.max(0, ROUND_SECONDS - elapsedMs / 1000);

      if (timeLeft <= 0) {
        callbacks.onGameOver({
          score: Math.round(score),
          durationMs: Math.round(elapsedMs),
          summaryText: `Popped ${popped} colourful balloons in 45 seconds!`,
          stats: [
            { label: 'Balloons Popped', value: `${popped}` },
            { label: 'Final Score', value: `${Math.round(score)}` },
          ],
        });
        return;
      }

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnBalloon();
        spawnTimer = Math.max(0.28, 0.62 - (elapsedMs / 1000) * 0.006);
      }

      // Handle click / tap pop check (check topmost balloon first)
      if (input.pointerJustDown) {
        let hitAny = false;
        for (let i = balloons.length - 1; i >= 0; i -= 1) {
          const b = balloons[i];
          const dx = input.pointerX - b.x;
          const dy = input.pointerY - b.y;
          if (dx * dx + dy * dy <= (b.r + 12) * (b.r + 12)) {
            hitAny = true;
            if (b.kind === 'hazard') {
              score = Math.max(0, score - 35);
              streak = 0;
              spawnParticles(particles, b.x, b.y, '#EF4444', 16, 210, 140);
              spawnFloatingText(texts, b.x, b.y - 16, '-35 SPIKY!', '#EF4444');
            } else {
              popped += 1;
              streak += 1;
              const base = b.kind === 'bonus' ? 60 : b.kind === 'speed' ? 30 : 15;
              const streakBonus = streak >= 5 ? 10 : 0;
              const gained = base + streakBonus;
              score += gained;
              spawnParticles(particles, b.x, b.y, b.color, 14, 200, 140);
              spawnFloatingText(texts, b.x, b.y - 14, `+${gained}`, b.kind === 'bonus' ? '#38BDF8' : '#FFFFFF');
            }
            balloons.splice(i, 1);
            break;
          }
        }
        if (!hitAny) streak = 0;
      }

      for (let i = balloons.length - 1; i >= 0; i -= 1) {
        const b = balloons[i];
        b.y -= b.vy * dt;
        b.swayPhase += dt * 2.4;
        b.x += Math.cos(b.swayPhase) * b.swayAmp * dt;
        if (b.y < -b.r - 45) {
          balloons.splice(i, 1);
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        timeRemainingSec: Math.ceil(timeLeft),
        secondaryLabel: 'Popped',
        secondaryValue: `${popped}`,
        combo: streak >= 3 ? streak : undefined,
      });
    },
    render(ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#0EA5E9');
      grad.addColorStop(0.65, '#7DD3FC');
      grad.addColorStop(1, '#E0F2FE');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      drawCartoonCloud(ctx, 85, 86, 0.9, 0.72);
      drawCartoonCloud(ctx, 410, 130, 1.05, 0.65);

      for (const b of balloons) {
        ctx.save();
        ctx.translate(b.x, b.y);

        // Wavy string
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, b.r + 4);
        ctx.quadraticCurveTo(Math.sin(b.swayPhase) * 8, b.r + 20, 0, b.r + 36);
        ctx.stroke();

        // Spikes on hazard balloon
        if (b.kind === 'hazard') {
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 3;
          for (let a = 0; a < 10; a += 1) {
            const ang = (a / 10) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(Math.cos(ang) * (b.r - 4), Math.sin(ang) * (b.r - 4));
            ctx.lineTo(Math.cos(ang) * (b.r + 9), Math.sin(ang) * (b.r + 9));
            ctx.stroke();
          }
        }

        // Balloon body
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, b.r * 0.88, b.r, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Gloss highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.beginPath();
        ctx.ellipse(-b.r * 0.32, -b.r * 0.34, b.r * 0.18, b.r * 0.32, -0.35, 0, Math.PI * 2);
        ctx.fill();

        if (b.kind === 'bonus') {
          drawFivePointStar(ctx, 0, 0, 13, 6, '#FFFFFF', '#0284C7');
        } else if (b.kind === 'hazard') {
          ctx.strokeStyle = '#FCA5A5';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(-7, -7);
          ctx.lineTo(7, 7);
          ctx.moveTo(7, -7);
          ctx.lineTo(-7, 7);
          ctx.stroke();
        }
        ctx.restore();
      }

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
