import {
  circlesOverlap,
  clamp,
  type FloatingText,
  lerp,
  type Particle,
  randRange,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

interface SeaHazard {
  x: number;
  y: number;
  r: number;
  kind: 'coral' | 'jelly' | 'rock';
  phase: number;
}

interface SeaPickup {
  x: number;
  y: number;
  kind: 'chest' | 'oxygen';
  collected: boolean;
}

export function createTreasureSubScene(): ArcadeScene {
  let width = 720;
  let height = 430;
  let sx = 145;
  let sy = 215;
  let oxygen = 100;
  let speed = 185;
  let distance = 0;
  let score = 0;
  let chests = 0;
  let elapsedMs = 0;
  let spawnTimer = 0.7;
  let pickupTimer = 1.6;
  let hazards: SeaHazard[] = [];
  let pickups: SeaPickup[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnHazard = () => {
    const roll = Math.random();
    const kind: SeaHazard['kind'] = roll < 0.36 ? 'coral' : roll < 0.7 ? 'jelly' : 'rock';
    const r = kind === 'coral' ? randRange(24, 34) : kind === 'rock' ? randRange(20, 30) : 18;
    const y =
      kind === 'coral'
        ? Math.random() < 0.5
          ? height - r - 12
          : r + 16
        : randRange(44, height - 44);
    hazards.push({
      x: width + r + 30,
      y,
      r,
      kind,
      phase: Math.random() * Math.PI * 2,
    });
  };

  return {
    id: 'treasure_sub',
    controlMode: 'steer_4way',
    logicalWidth: 720,
    logicalHeight: 430,
    init(w, h) {
      width = w;
      height = h;
      sx = 145;
      sy = h / 2;
      oxygen = 100;
      speed = 185;
      distance = 0;
      score = 0;
      chests = 0;
      elapsedMs = 0;
      spawnTimer = 0.65;
      pickupTimer = 1.5;
      hazards = [];
      pickups = [];
      particles = [];
      texts = [];
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;
      speed = Math.min(340, 185 + secs * 3.8);

      const moveSpd = 265;
      if (input.left) sx -= moveSpd * dt;
      if (input.right) sx += moveSpd * dt;
      if (input.up) sy -= moveSpd * dt;
      if (input.down) sy += moveSpd * dt;
      if (input.pointerDown) {
        sx = lerp(sx, input.pointerX, Math.min(1, dt * 10));
        sy = lerp(sy, input.pointerY, Math.min(1, dt * 10));
      }
      sx = clamp(sx, 42, width - 54);
      sy = clamp(sy, 36, height - 36);

      oxygen = clamp(oxygen - 4.4 * dt, 0, 100);
      if (oxygen <= 0) {
        callbacks.onGameOver({
          score: Math.round(score),
          distance: Math.round(distance),
          durationMs: Math.round(elapsedMs),
          summaryText: `Explored ${Math.round(distance)}m beneath the ocean and found ${chests} treasure chests!`,
          stats: [
            { label: 'Distance', value: `${Math.round(distance)}m` },
            { label: 'Treasure Chests', value: `${chests}` },
          ],
        });
        return;
      }

      const dDist = (speed * dt) / 14;
      distance += dDist;
      score += dDist * 2.2;

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnHazard();
        spawnTimer = Math.max(0.42, 0.98 - secs * 0.01);
      }

      pickupTimer -= dt;
      if (pickupTimer <= 0) {
        const needO2 = oxygen < 62;
        pickups.push({
          x: width + 32,
          y: randRange(48, height - 48),
          kind: needO2 || Math.random() < 0.45 ? 'oxygen' : 'chest',
          collected: false,
        });
        pickupTimer = randRange(1.7, 2.7);
      }

      // Pickups
      for (let i = pickups.length - 1; i >= 0; i -= 1) {
        const p = pickups[i];
        p.x -= speed * dt;
        if (!p.collected && circlesOverlap(sx, sy, 26, p.x, p.y, 18)) {
          p.collected = true;
          if (p.kind === 'oxygen') {
            oxygen = Math.min(100, oxygen + 32);
            score += 20;
            spawnParticles(particles, p.x, p.y, '#7DD3FC', 10, 140, -60);
            spawnFloatingText(texts, p.x, p.y - 18, '+O2 AIR', '#38BDF8');
          } else {
            chests += 1;
            score += 55;
            spawnParticles(particles, p.x, p.y, '#F97316', 14, 180, -40);
            spawnFloatingText(texts, p.x, p.y - 18, 'TREASURE +55', '#FB923C');
          }
        }
        if (p.collected || p.x < -40) pickups.splice(i, 1);
      }

      // Hazards
      for (let i = hazards.length - 1; i >= 0; i -= 1) {
        const h = hazards[i];
        h.x -= speed * dt;
        if (h.kind === 'jelly') {
          h.phase += dt * 3.2;
          h.y += Math.sin(h.phase) * 58 * dt;
        }
        if (circlesOverlap(sx, sy, 19, h.x, h.y, h.r * 0.8)) {
          spawnParticles(particles, sx, sy, '#7DD3FC', 20, 210, -50);
          callbacks.onGameOver({
            score: Math.round(score),
            distance: Math.round(distance),
            durationMs: Math.round(elapsedMs),
            summaryText: `Piloted ${Math.round(distance)}m through coral reefs and collected ${chests} chests!`,
            stats: [
              { label: 'Distance', value: `${Math.round(distance)}m` },
              { label: 'Treasure Chests', value: `${chests}` },
            ],
          });
          return;
        }
        if (h.x < -80) hazards.splice(i, 1);
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Oxygen',
        secondaryValue: `${Math.ceil(oxygen)}%`,
        badgeText: chests > 0 ? `${chests} Chests` : undefined,
      });
    },
    render(ctx) {
      // Deep sunlit ocean gradient
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#0284C7');
      bg.addColorStop(0.5, '#0369A1');
      bg.addColorStop(1, '#0F172A');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Sunbeam shafts from surface
      ctx.fillStyle = 'rgba(186, 230, 253, 0.08)';
      for (let i = 0; i < 4; i += 1) {
        const bx = 90 + i * 185;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx + 70, 0);
        ctx.lineTo(bx + 150, height);
        ctx.lineTo(bx + 20, height);
        ctx.closePath();
        ctx.fill();
      }

      // Sandy ocean floor
      ctx.fillStyle = '#0C4A6E';
      ctx.fillRect(0, height - 22, width, 22);

      // Pickups
      for (const p of pickups) {
        if (p.kind === 'oxygen') {
          ctx.fillStyle = 'rgba(125, 211, 252, 0.35)';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 17, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#E0F2FE';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('O2', p.x, p.y + 4);
        } else {
          // Golden treasure chest
          roundRectPath(ctx, p.x - 16, p.y - 12, 32, 24, 5);
          ctx.fillStyle = '#D97706';
          ctx.fill();
          ctx.strokeStyle = '#451A03';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(p.x - 16, p.y - 2, 32, 5);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(p.x - 3, p.y - 4, 6, 8);
        }
      }

      // Sea hazards
      for (const h of hazards) {
        if (h.kind === 'coral') {
          ctx.fillStyle = '#F43F5E';
          ctx.beginPath();
          ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
          ctx.arc(h.x - h.r * 0.55, h.y + 4, h.r * 0.6, 0, Math.PI * 2);
          ctx.arc(h.x + h.r * 0.55, h.y + 4, h.r * 0.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (h.kind === 'rock') {
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else {
          // Glowing cartoon pink jellyfish
          ctx.fillStyle = '#EC4899';
          ctx.beginPath();
          ctx.arc(h.x, h.y, h.r, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#F9A8D4';
          ctx.lineWidth = 2.5;
          for (let t = -2; t <= 2; t += 1) {
            ctx.beginPath();
            ctx.moveTo(h.x + t * 5, h.y);
            ctx.lineTo(h.x + t * 5 + Math.sin(h.phase + t) * 5, h.y + 20);
            ctx.stroke();
          }
        }
      }

      // Cute Cartoon Submarine
      ctx.save();
      ctx.translate(sx, sy);
      // Propeller
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(-35, -8 + Math.sin(elapsedMs * 0.04) * 3, 6, 16);
      // Periscope tower
      roundRectPath(ctx, -6, -28, 16, 14, 5);
      ctx.fillStyle = '#F97316';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Main hull
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.ellipse(0, 0, 30, 18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Glass porthole
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(10, -1, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
