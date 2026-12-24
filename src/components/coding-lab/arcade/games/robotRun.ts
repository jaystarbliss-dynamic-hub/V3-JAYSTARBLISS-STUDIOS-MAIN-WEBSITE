import {
  clamp,
  type FloatingText,
  type Particle,
  randInt,
  randRange,
  rectsOverlap,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

type FactoryObstacleKind = 'crate' | 'gear' | 'laser_gate' | 'gap' | 'platform_ladder';

interface FactoryObstacle {
  x: number;
  w: number;
  h: number;
  y: number;
  kind: FactoryObstacleKind;
  hasLadder?: boolean;
  cleared?: boolean;
}

interface EnergyBolt {
  x: number;
  y: number;
  collected: boolean;
}

const GROUND_Y = 336;
const PLAYER_X = 215;

export function createRobotRunScene(): ArcadeScene {
  let width = 760;
  let height = 420;
  let py = GROUND_Y;
  let vy = 0;
  let isGrounded = true;
  let isSliding = false;
  let slideTimer = 0;
  let isClimbing = false;
  let speed = 285;
  let distance = 0;
  let score = 0;
  let boltsCollected = 0;
  let elapsedMs = 0;
  let scroll = 0;
  let gearAngle = 0;
  let spawnTimer = 1.0;
  let enforcerDistance = 95;
  let obstacles: FactoryObstacle[] = [];
  let bolts: EnergyBolt[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnSegment = () => {
    const roll = Math.random();
    const startX = width + 70;
    if (roll < 0.24) {
      // Industrial crate to jump over
      obstacles.push({ x: startX, y: GROUND_Y - 46, w: 46, h: 46, kind: 'crate' });
      bolts.push({ x: startX + 23, y: GROUND_Y - 102, collected: false });
    } else if (roll < 0.44) {
      // High electric laser gate to slide under
      obstacles.push({ x: startX, y: GROUND_Y - 96, w: 72, h: 64, kind: 'laser_gate' });
      bolts.push({ x: startX + 36, y: GROUND_Y - 18, collected: false });
    } else if (roll < 0.62) {
      // Spinning saw gear on floor
      obstacles.push({ x: startX, y: GROUND_Y - 40, w: 44, h: 44, kind: 'gear' });
      bolts.push({ x: startX + 22, y: GROUND_Y - 98, collected: false });
    } else if (roll < 0.8) {
      // Factory floor gap to leap across
      const gapW = randRange(82, 114);
      obstacles.push({ x: startX, y: GROUND_Y, w: gapW, h: 90, kind: 'gap' });
      bolts.push({ x: startX + gapW / 2, y: GROUND_Y - 78, collected: false });
    } else {
      // Elevated catwalk platform with climbable yellow ladder + bolts on top!
      const platW = randRange(155, 200);
      const platY = GROUND_Y - 82;
      obstacles.push({
        x: startX,
        y: platY,
        w: platW,
        h: 18,
        kind: 'platform_ladder',
        hasLadder: true,
      });
      bolts.push({ x: startX + platW * 0.35, y: platY - 26, collected: false });
      bolts.push({ x: startX + platW * 0.7, y: platY - 26, collected: false });
    }
  };

  return {
    id: 'robot_run',
    controlMode: 'runner',
    logicalWidth: 760,
    logicalHeight: 420,
    init(w, h) {
      width = w;
      height = h;
      py = GROUND_Y;
      vy = 0;
      isGrounded = true;
      isSliding = false;
      slideTimer = 0;
      isClimbing = false;
      speed = 285;
      distance = 0;
      score = 0;
      boltsCollected = 0;
      elapsedMs = 0;
      scroll = 0;
      gearAngle = 0;
      spawnTimer = 0.85;
      enforcerDistance = 95;
      obstacles = [];
      bolts = [];
      particles = [];
      texts = [];
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;
      speed = Math.min(500, 285 + secs * 5.2);
      scroll += speed * dt;
      gearAngle += dt * 4.5;

      const deltaDist = (speed * dt) / 18;
      distance += deltaDist;
      score += deltaDist * 2.4;

      // Check if robot is at a climbable ladder
      const onLadder = obstacles.find(
        (o) =>
          o.kind === 'platform_ladder' &&
          o.hasLadder &&
          PLAYER_X >= o.x - 16 &&
          PLAYER_X <= o.x + 36 &&
          py >= o.y - 4 &&
          py <= GROUND_Y + 6
      );

      // Jump / Climb controls
      if ((input.justUp || input.justAction || input.swipeDir === 'up') && !isClimbing) {
        if (onLadder && py > onLadder.y + 8) {
          isClimbing = true;
          isSliding = false;
          vy = -290;
        } else if (isGrounded) {
          vy = -560;
          isGrounded = false;
          isSliding = false;
          slideTimer = 0;
          spawnParticles(particles, PLAYER_X, py, '#38BDF8', 7, 130, 240);
        }
      }

      if (isClimbing) {
        if (onLadder && (input.up || py > onLadder.y)) {
          py -= 260 * dt;
          vy = 0;
          if (py <= onLadder.y) {
            py = onLadder.y;
            isClimbing = false;
            isGrounded = true;
            spawnFloatingText(texts, PLAYER_X, py - 52, 'CATWALK +15', '#38BDF8');
            score += 15;
          }
        } else {
          isClimbing = false;
        }
      }

      // Slide controls
      if (input.justDown || input.swipeDir === 'down') {
        if (isGrounded) {
          isSliding = true;
          slideTimer = 0.62;
        } else {
          // Fast-fall stomp in midair
          vy = Math.max(vy, 480);
        }
      }
      if (isSliding) {
        slideTimer -= dt;
        if (slideTimer <= 0 && !input.down) {
          isSliding = false;
        }
      }

      // Gravity & platform / floor support
      if (!isClimbing) {
        const prevY = py;
        vy += 1480 * dt;
        py += vy * dt;

        let supportedY: number | null = GROUND_Y;
        // Check if over an open floor gap
        const overGap = obstacles.some(
          (o) => o.kind === 'gap' && PLAYER_X > o.x + 12 && PLAYER_X < o.x + o.w - 12
        );
        if (overGap) {
          supportedY = null;
        }

        // Check elevated catwalk platforms (one-way landing from above)
        for (const o of obstacles) {
          if (
            o.kind === 'platform_ladder' &&
            PLAYER_X + 16 > o.x &&
            PLAYER_X - 16 < o.x + o.w &&
            vy >= 0 &&
            prevY <= o.y + 10 &&
            py >= o.y
          ) {
            supportedY = o.y;
            break;
          }
        }

        if (supportedY !== null && py >= supportedY) {
          py = supportedY;
          vy = 0;
          isGrounded = true;
        } else {
          isGrounded = false;
        }
      }

      // Fell into factory pit
      if (py > height + 50) {
        callbacks.onGameOver({
          score: Math.round(score),
          distance: Math.round(distance),
          durationMs: Math.round(elapsedMs),
          summaryText: `Escaped ${Math.round(distance)}m through the factory before tumbling into a pit!`,
          stats: [
            { label: 'Distance', value: `${Math.round(distance)}m` },
            { label: 'Energy Bolts', value: `${boltsCollected}` },
          ],
        });
        return;
      }

      // Spawn obstacles
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnSegment();
        spawnTimer = Math.max(0.86, 1.55 - secs * 0.012) + randRange(-0.1, 0.2);
      }

      // Robot hitbox (shorter while sliding!)
      const rH = isSliding ? 26 : 52;
      const rW = 30;
      const rx = PLAYER_X - rW / 2;
      const ry = py - rH;

      // Update obstacles & collisions
      for (let i = obstacles.length - 1; i >= 0; i -= 1) {
        const o = obstacles[i];
        o.x -= speed * dt;

        if (o.kind === 'crate' || o.kind === 'gear' || o.kind === 'laser_gate') {
          const pad = o.kind === 'gear' ? 6 : 4;
          if (rectsOverlap(rx, ry, rW, rH, o.x + pad, o.y + pad, o.w - pad * 2, o.h - pad * 2)) {
            spawnParticles(particles, PLAYER_X, py - 24, '#F97316', 20, 220, 280);
            callbacks.onGameOver({
              score: Math.round(score),
              distance: Math.round(distance),
              durationMs: Math.round(elapsedMs),
              summaryText: `Factory enforcers caught up after ${Math.round(distance)}m!`,
              stats: [
                { label: 'Distance', value: `${Math.round(distance)}m` },
                { label: 'Energy Bolts', value: `${boltsCollected}` },
              ],
            });
            return;
          }
          if (!o.cleared && o.x + o.w < PLAYER_X - 24) {
            o.cleared = true;
            score += 10;
          }
        }

        if (o.x + o.w < -120) {
          obstacles.splice(i, 1);
        }
      }

      // Update collectible energy bolts
      for (let i = bolts.length - 1; i >= 0; i -= 1) {
        const b = bolts[i];
        b.x -= speed * dt;
        if (!b.collected && rectsOverlap(rx - 6, ry - 6, rW + 12, rH + 12, b.x - 12, b.y - 12, 24, 24)) {
          b.collected = true;
          boltsCollected += 1;
          score += 25;
          enforcerDistance = Math.min(130, enforcerDistance + 8);
          spawnParticles(particles, b.x, b.y, '#38BDF8', 10, 170, 120);
          spawnFloatingText(texts, b.x, b.y - 18, '+25', '#38BDF8');
        }
        if (b.collected || b.x < -50) bolts.splice(i, 1);
      }

      // Subtle enforcer pursuit bobbing
      enforcerDistance = clamp(
        enforcerDistance + Math.sin(secs * 2.2) * 10 * dt,
        78,
        125
      );

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Distance',
        secondaryValue: `${Math.round(distance)}m`,
        badgeText: boltsCollected > 0 ? `${boltsCollected} Bolts` : undefined,
      });
    },
    render(ctx) {
      // Industrial warm factory sunset / teal interior gradient
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#1E293B');
      bg.addColorStop(0.55, '#334155');
      bg.addColorStop(1, '#0F172A');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Parallax factory bay windows & girders
      const bgOffset = (scroll * 0.25) % 190;
      for (let x = -190; x < width + 190; x += 190) {
        const gx = x - bgOffset;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
        roundRectPath(ctx, gx + 24, 34, 110, 120, 10);
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 3;
        ctx.stroke();
        // Overhead pipe
        ctx.fillStyle = '#475569';
        ctx.fillRect(gx, 18, 190, 10);
      }

      // Decorative rotating background copper gears
      const drawBgGear = (cx: number, cy: number, r: number, dir: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(gearAngle * 0.4 * dir);
        ctx.fillStyle = 'rgba(217, 119, 6, 0.16)';
        for (let i = 0; i < 8; i += 1) {
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-6, -r - 8, 12, 16);
        }
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };
      drawBgGear(140, 210, 42, 1);
      drawBgGear(225, 175, 28, -1.4);
      drawBgGear(590, 200, 48, 1);

      // Factory conveyor floor (skipping gaps)
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(0, GROUND_Y, width, height - GROUND_Y);
      ctx.fillStyle = '#475569';
      ctx.fillRect(0, GROUND_Y, width, 16);

      // Hazard yellow-black conveyor trim
      const stripeOff = scroll % 36;
      for (let x = -36; x < width + 36; x += 36) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(x - stripeOff, GROUND_Y + 3, 18, 10);
      }

      // Carve floor gaps
      for (const o of obstacles) {
        if (o.kind === 'gap') {
          ctx.fillStyle = '#020617';
          ctx.fillRect(o.x, GROUND_Y - 1, o.w, height - GROUND_Y + 4);
          // Caution rails on gap edges
          ctx.fillStyle = '#EF4444';
          ctx.fillRect(o.x - 4, GROUND_Y, 5, 22);
          ctx.fillRect(o.x + o.w - 1, GROUND_Y, 5, 22);
        }
      }

      // Draw obstacles & catwalks
      for (const o of obstacles) {
        if (o.kind === 'crate') {
          roundRectPath(ctx, o.x, o.y, o.w, o.h, 6);
          ctx.fillStyle = '#D97706';
          ctx.fill();
          ctx.strokeStyle = '#78350F';
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(o.x + 6, o.y + 6);
          ctx.lineTo(o.x + o.w - 6, o.y + o.h - 6);
          ctx.moveTo(o.x + o.w - 6, o.y + 6);
          ctx.lineTo(o.x + 6, o.y + o.h - 6);
          ctx.stroke();
        } else if (o.kind === 'gear') {
          ctx.save();
          ctx.translate(o.x + o.w / 2, o.y + o.h / 2);
          ctx.rotate(-gearAngle * 1.4);
          ctx.fillStyle = '#F97316';
          for (let i = 0; i < 8; i += 1) {
            ctx.rotate(Math.PI / 4);
            ctx.fillRect(-5, -24, 10, 12);
          }
          ctx.beginPath();
          ctx.arc(0, 0, 18, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#7C2D12';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#1E293B';
          ctx.beginPath();
          ctx.arc(0, 0, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (o.kind === 'laser_gate') {
          // Overhead gantry beam + electric plasma barrier (clear gap underneath for sliding!)
          ctx.fillStyle = '#475569';
          ctx.fillRect(o.x + 4, 0, 12, o.y + 10);
          ctx.fillRect(o.x + o.w - 16, 0, 12, o.y + 10);
          roundRectPath(ctx, o.x, o.y, o.w, 16, 5);
          ctx.fillStyle = '#64748B';
          ctx.fill();
          // Plasma field
          ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
          ctx.fillRect(o.x + 6, o.y + 16, o.w - 12, o.h - 16);
          ctx.strokeStyle = '#FB7185';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(o.x + 6, o.y + o.h - 4);
          ctx.lineTo(o.x + o.w - 6, o.y + o.h - 4);
          ctx.moveTo(o.x + 6, o.y + 34);
          ctx.lineTo(o.x + o.w - 6, o.y + 34);
          ctx.stroke();
        } else if (o.kind === 'platform_ladder') {
          // Catwalk deck
          roundRectPath(ctx, o.x, o.y, o.w, o.h, 5);
          ctx.fillStyle = '#0EA5E9';
          ctx.fill();
          ctx.strokeStyle = '#0C4A6E';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          // Support legs
          ctx.fillStyle = '#64748B';
          ctx.fillRect(o.x + o.w - 14, o.y + o.h, 8, GROUND_Y - (o.y + o.h));
          // Yellow climbable ladder on left side
          if (o.hasLadder) {
            ctx.strokeStyle = '#FACC15';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(o.x + 4, o.y + 4);
            ctx.lineTo(o.x + 4, GROUND_Y);
            ctx.moveTo(o.x + 26, o.y + 4);
            ctx.lineTo(o.x + 26, GROUND_Y);
            for (let ly = o.y + 16; ly < GROUND_Y; ly += 16) {
              ctx.moveTo(o.x + 4, ly);
              ctx.lineTo(o.x + 26, ly);
            }
            ctx.stroke();
          }
        }
      }

      // Collectible energy bolts
      for (const b of bolts) {
        ctx.save();
        ctx.translate(b.x, b.y + Math.sin(elapsedMs * 0.008 + b.x) * 4);
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.arc(0, 0, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#E0F2FE';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-3, -3, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Cartoonish Factory Enforcer chasing behind the little robot
      const enfX = PLAYER_X - enforcerDistance;
      const enfBob = Math.sin(elapsedMs * 0.015) * 4;
      ctx.save();
      ctx.translate(enfX, GROUND_Y - 38 + enfBob);
      // Hover thruster
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.moveTo(-10, 28);
      ctx.lineTo(0, 42 + Math.random() * 6);
      ctx.lineTo(10, 28);
      ctx.closePath();
      ctx.fill();
      // Enforcer body
      roundRectPath(ctx, -24, -22, 48, 48, 12);
      ctx.fillStyle = '#475569';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Cartoon angry visor
      roundRectPath(ctx, 2, -12, 18, 12, 4);
      ctx.fillStyle = '#EF4444';
      ctx.fill();
      // Flashing siren light on top
      const sirenFlash = Math.floor(elapsedMs / 160) % 2 === 0;
      ctx.fillStyle = sirenFlash ? '#EF4444' : '#FCA5A5';
      ctx.beginPath();
      ctx.arc(0, -28, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Cute Hero Escape Robot
      ctx.save();
      ctx.translate(PLAYER_X, py);
      if (isSliding) {
        // Low sleek slide pose
        roundRectPath(ctx, -22, -26, 44, 24, 10);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        roundRectPath(ctx, 4, -22, 14, 12, 4);
        ctx.fillStyle = '#0EA5E9';
        ctx.fill();
      } else {
        const legSwing = isGrounded ? Math.sin(elapsedMs * 0.024) * 8 : 6;
        // Legs
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-6, -16);
        ctx.lineTo(-6 - legSwing, -2);
        ctx.moveTo(6, -16);
        ctx.lineTo(6 + legSwing, -2);
        ctx.stroke();

        // Body
        roundRectPath(ctx, -16, -40, 32, 28, 8);
        ctx.fillStyle = '#38BDF8';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Head
        roundRectPath(ctx, -18, -62, 36, 26, 10);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Expressive visor eyes
        roundRectPath(ctx, -4, -56, 20, 14, 5);
        ctx.fillStyle = '#0F172A';
        ctx.fill();
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.arc(3, -49, 3, 0, Math.PI * 2);
        ctx.arc(11, -49, 3, 0, Math.PI * 2);
        ctx.fill();

        // Bouncy antenna
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(0, -62);
        ctx.lineTo(-4, -72);
        ctx.stroke();
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.arc(-4, -74, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
