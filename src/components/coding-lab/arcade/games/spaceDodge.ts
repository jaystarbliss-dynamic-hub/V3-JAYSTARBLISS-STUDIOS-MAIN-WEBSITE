import {
  circlesOverlap,
  clamp,
  type FloatingText,
  lerp,
  type Particle,
  randRange,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

interface Asteroid {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  angle: number;
  spin: number;
  kind: 'rock' | 'debris' | 'planetoid';
  vertices: number[];
}

interface EnergyOrb {
  x: number;
  y: number;
  vy: number;
  collected: boolean;
}

interface BgStar {
  x: number;
  y: number;
  speed: number;
  size: number;
}

export function createSpaceDodgeScene(): ArcadeScene {
  let width = 520;
  let height = 560;
  let sx = 260;
  let sy = 440;
  let tilt = 0;
  let score = 0;
  let distance = 0;
  let orbsCollected = 0;
  let elapsedMs = 0;
  let spawnTimer = 0.6;
  let orbTimer = 2.4;
  let asteroids: Asteroid[] = [];
  let orbs: EnergyOrb[] = [];
  let stars: BgStar[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnAsteroid = () => {
    const secs = elapsedMs / 1000;
    const roll = Math.random();
    const kind: Asteroid['kind'] = roll < 0.62 ? 'rock' : roll < 0.85 ? 'debris' : 'planetoid';
    const r = kind === 'planetoid' ? randRange(26, 36) : kind === 'debris' ? randRange(16, 22) : randRange(16, 28);
    const verts: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      verts.push(randRange(0.75, 1.15));
    }
    asteroids.push({
      x: randRange(r + 12, width - r - 12),
      y: -r - 20,
      vx: randRange(-65, 65),
      vy: randRange(145, 220) + Math.min(200, secs * 4.5),
      r,
      angle: Math.random() * Math.PI * 2,
      spin: randRange(-2.5, 2.5),
      kind,
      vertices: verts,
    });
  };

  return {
    id: 'space_dodge',
    controlMode: 'steer_4way',
    logicalWidth: 520,
    logicalHeight: 560,
    init(w, h) {
      width = w;
      height = h;
      sx = w / 2;
      sy = h * 0.78;
      tilt = 0;
      score = 0;
      distance = 0;
      orbsCollected = 0;
      elapsedMs = 0;
      spawnTimer = 0.55;
      orbTimer = 1.9;
      asteroids = [];
      orbs = [];
      particles = [];
      texts = [];
      stars = Array.from({ length: 65 }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        speed: randRange(40, 180),
        size: randRange(1.2, 2.8),
      }));
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;
      const prevX = sx;

      const shipSpeed = 320;
      if (input.left) sx -= shipSpeed * dt;
      if (input.right) sx += shipSpeed * dt;
      if (input.up) sy -= shipSpeed * dt;
      if (input.down) sy += shipSpeed * dt;

      if (input.pointerDown) {
        sx = lerp(sx, input.pointerX, Math.min(1, dt * 14));
        sy = lerp(sy, input.pointerY - 24, Math.min(1, dt * 14));
      }

      sx = clamp(sx, 26, width - 26);
      sy = clamp(sy, 40, height - 32);
      tilt = clamp((sx - prevX) * 0.04, -0.35, 0.35);

      const dDist = (160 + secs * 4) * dt * 0.1;
      distance += dDist;
      score += dDist * 2.2;

      for (const st of stars) {
        st.y += (st.speed + secs * 2.5) * dt;
        if (st.y > height + 4) {
          st.y = -4;
          st.x = Math.random() * width;
        }
      }

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnAsteroid();
        spawnTimer = Math.max(0.28, 0.88 - secs * 0.011);
      }

      orbTimer -= dt;
      if (orbTimer <= 0) {
        orbs.push({
          x: randRange(36, width - 36),
          y: -20,
          vy: randRange(130, 175),
          collected: false,
        });
        orbTimer = randRange(2.2, 3.6);
      }

      // Update orbs
      for (let i = orbs.length - 1; i >= 0; i -= 1) {
        const o = orbs[i];
        o.y += o.vy * dt;
        if (!o.collected && circlesOverlap(sx, sy, 22, o.x, o.y, 14)) {
          o.collected = true;
          orbsCollected += 1;
          score += 40;
          spawnParticles(particles, o.x, o.y, '#38BDF8', 12, 180, 0);
          spawnFloatingText(texts, o.x, o.y - 16, '+40 ORB', '#38BDF8');
        }
        if (o.collected || o.y > height + 30) orbs.splice(i, 1);
      }

      // Update asteroids
      for (let i = asteroids.length - 1; i >= 0; i -= 1) {
        const a = asteroids[i];
        a.x += a.vx * dt;
        a.y += a.vy * dt;
        a.angle += a.spin * dt;

        if (circlesOverlap(sx, sy, 16, a.x, a.y, a.r * 0.82)) {
          spawnParticles(particles, sx, sy, '#F97316', 24, 240, 0);
          callbacks.onGameOver({
            score: Math.round(score),
            distance: Math.round(distance),
            durationMs: Math.round(elapsedMs),
            summaryText: `Navigated ${Math.round(distance)} km across the asteroid belt!`,
            stats: [
              { label: 'Distance', value: `${Math.round(distance)} km` },
              { label: 'Energy Orbs', value: `${orbsCollected}` },
            ],
          });
          return;
        }
        if (a.y > height + 80 || a.x < -90 || a.x > width + 90) {
          asteroids.splice(i, 1);
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Distance',
        secondaryValue: `${Math.round(distance)} km`,
        badgeText: orbsCollected > 0 ? `${orbsCollected} Orbs` : undefined,
      });
    },
    render(ctx) {
      // Deep space nebula backdrop
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#020617');
      grad.addColorStop(0.55, '#0F172A');
      grad.addColorStop(1, '#1E1B4B');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Subtle violet cosmic glow
      const neb = ctx.createRadialGradient(width * 0.78, height * 0.25, 10, width * 0.78, height * 0.25, 190);
      neb.addColorStop(0, 'rgba(99, 102, 241, 0.22)');
      neb.addColorStop(1, 'rgba(99, 102, 241, 0)');
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, width, height);

      // Parallax starfield
      for (const st of stars) {
        ctx.fillStyle = st.size > 2 ? '#E0F2FE' : 'rgba(255,255,255,0.68)';
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // Energy orbs
      for (const o of orbs) {
        const pulse = 1 + Math.sin(elapsedMs * 0.012 + o.x) * 0.14;
        ctx.save();
        ctx.translate(o.x, o.y);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.26)';
        ctx.beginPath();
        ctx.arc(0, 0, 17 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.arc(0, 0, 10 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-3, -3, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Asteroids & space hazards
      for (const a of asteroids) {
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(a.angle);
        if (a.kind === 'planetoid') {
          // Ringed dwarf planet hazard
          ctx.strokeStyle = '#C084FC';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.ellipse(0, 0, a.r * 1.45, a.r * 0.42, 0.25, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#7C3AED';
          ctx.beginPath();
          ctx.arc(0, 0, a.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#3B0764';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else if (a.kind === 'debris') {
          // Tumbling metal space satellite panel
          ctx.fillStyle = '#94A3B8';
          ctx.fillRect(-a.r, -a.r * 0.45, a.r * 2, a.r * 0.9);
          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 2;
          ctx.strokeRect(-a.r, -a.r * 0.45, a.r * 2, a.r * 0.9);
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(-a.r + 4, -a.r * 0.25, a.r * 0.7, a.r * 0.5);
          ctx.fillRect(a.r * 0.25, -a.r * 0.25, a.r * 0.7, a.r * 0.5);
        } else {
          // Jagged cartoon asteroid rock
          ctx.beginPath();
          for (let i = 0; i < a.vertices.length; i += 1) {
            const ang = (i / a.vertices.length) * Math.PI * 2;
            const rr = a.r * a.vertices[i];
            const px = Math.cos(ang) * rr;
            const py = Math.sin(ang) * rr;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = '#64748B';
          ctx.fill();
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          // Craters
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.arc(-a.r * 0.28, -a.r * 0.12, a.r * 0.22, 0, Math.PI * 2);
          ctx.arc(a.r * 0.24, a.r * 0.24, a.r * 0.16, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Player starcraft
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(tilt);

      // Engine flame
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(-8, 18);
      ctx.lineTo(0, 32 + Math.random() * 10);
      ctx.lineTo(8, 18);
      ctx.closePath();
      ctx.fill();

      // Wings
      ctx.fillStyle = '#6366F1';
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(-24, 18);
      ctx.lineTo(-6, 14);
      ctx.lineTo(6, 14);
      ctx.lineTo(24, 18);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Fuselage
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.moveTo(0, -26);
      ctx.quadraticCurveTo(13, -4, 10, 18);
      ctx.lineTo(-10, 18);
      ctx.quadraticCurveTo(-13, -4, 0, -26);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing canopy
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.ellipse(0, -4, 5.5, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
