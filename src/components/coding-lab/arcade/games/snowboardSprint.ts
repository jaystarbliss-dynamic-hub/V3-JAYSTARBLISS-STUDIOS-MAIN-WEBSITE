import {
  clamp,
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

type SlopeObjKind = 'pine' | 'rock' | 'mound' | 'ice' | 'ramp';

interface SlopeObj {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: SlopeObjKind;
  triggered?: boolean;
}

interface SnowTrail {
  x: number;
  y: number;
}

export function createSnowboardSprintScene(): ArcadeScene {
  let width = 420;
  let height = 640;
  let px = 210;
  let vx = 0;
  let airHeight = 0;
  let airVel = 0;
  let speed = 285;
  let distance = 0;
  let score = 0;
  let tricks = 0;
  let iceBoostTimer = 0;
  let elapsedMs = 0;
  let spawnTimer = 0.6;
  let objs: SlopeObj[] = [];
  let trails: SnowTrail[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const PLAYER_Y = 175;

  const spawnSlopeObj = () => {
    const r = Math.random();
    const kind: SlopeObjKind =
      r < 0.36 ? 'pine' : r < 0.56 ? 'rock' : r < 0.72 ? 'mound' : r < 0.85 ? 'ice' : 'ramp';
    const w = kind === 'ice' ? 76 : kind === 'ramp' ? 56 : kind === 'pine' ? 42 : 44;
    const h = kind === 'ice' ? 54 : kind === 'ramp' ? 32 : kind === 'pine' ? 54 : 34;
    objs.push({
      x: randRange(34, width - 34 - w),
      y: height + 40,
      w,
      h,
      kind,
    });
  };

  return {
    id: 'snowboard_sprint',
    controlMode: 'snowboard',
    logicalWidth: 420,
    logicalHeight: 640,
    init(w, h) {
      width = w;
      height = h;
      px = w / 2;
      vx = 0;
      airHeight = 0;
      airVel = 0;
      speed = 285;
      distance = 0;
      score = 0;
      tricks = 0;
      iceBoostTimer = 0;
      elapsedMs = 0;
      spawnTimer = 0.55;
      objs = [];
      trails = [];
      particles = [];
      texts = [];
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;

      // Carve left / right
      const carveAccel = iceBoostTimer > 0 ? 900 : 1450;
      if (input.left) vx -= carveAccel * dt;
      else if (input.right) vx += carveAccel * dt;
      else if (input.pointerDown && Math.abs(input.pointerX - px) > 10) {
        vx = clamp((input.pointerX - px) * 6.5, -340, 340);
      } else {
        vx *= Math.pow(iceBoostTimer > 0 ? 0.14 : 0.015, dt);
      }
      vx = clamp(vx, -340, 340);
      px = clamp(px + vx * dt, 26, width - 26);

      // Jump action
      if ((input.justUp || input.justAction || input.swipeDir === 'up') && airHeight <= 0.1) {
        airVel = 310;
        spawnParticles(particles, px, PLAYER_Y + 12, '#FFFFFF', 8, 120, 120);
      }

      if (airHeight > 0 || airVel > 0) {
        airVel -= 760 * dt;
        airHeight += airVel * dt;
        if (airHeight <= 0) {
          airHeight = 0;
          airVel = 0;
          spawnParticles(particles, px, PLAYER_Y + 14, '#E0F2FE', 8, 110, 90);
        }
      }

      if (iceBoostTimer > 0) iceBoostTimer = Math.max(0, iceBoostTimer - dt);
      const baseSpeed = Math.min(540, 285 + secs * 6.4);
      speed = iceBoostTimer > 0 ? baseSpeed * 1.24 : baseSpeed;

      const dDist = (speed * dt) / 14;
      distance += dDist;
      score += dDist * (airHeight > 10 ? 3.8 : 2.5);

      // Snow trail points moving upward behind rider
      if (airHeight <= 2) {
        trails.push({ x: px, y: PLAYER_Y + 10 });
      }
      for (let i = trails.length - 1; i >= 0; i -= 1) {
        trails[i].y -= speed * dt;
        if (trails[i].y < -20) trails.splice(i, 1);
      }

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnSlopeObj();
        spawnTimer = Math.max(0.32, 0.82 - secs * 0.009) + randRange(-0.08, 0.14);
      }

      // Update slope objects
      for (let i = objs.length - 1; i >= 0; i -= 1) {
        const o = objs[i];
        o.y -= speed * dt;

        const hit = rectsOverlap(px - 14, PLAYER_Y - 14, 28, 28, o.x + 5, o.y + 5, o.w - 10, o.h - 10);
        if (hit) {
          if (o.kind === 'ice' && airHeight <= 4) {
            iceBoostTimer = 1.4;
          } else if (o.kind === 'ramp' && !o.triggered && airHeight <= 10) {
            o.triggered = true;
            airVel = 460;
            tricks += 1;
            score += 65;
            spawnParticles(particles, px, PLAYER_Y, '#38BDF8', 14, 200, 120);
            spawnFloatingText(texts, px, PLAYER_Y - 34, 'BIG AIR +65', '#0284C7');
          } else if (o.kind === 'pine' || o.kind === 'rock' || o.kind === 'mound') {
            // Player can cleanly clear mounds & rocks while airborne!
            const canJumpOver = (o.kind === 'mound' || o.kind === 'rock') && airHeight > 18;
            if (!canJumpOver) {
              spawnParticles(particles, px, PLAYER_Y, '#FFFFFF', 22, 220, 140);
              callbacks.onGameOver({
                score: Math.round(score),
                distance: Math.round(distance),
                durationMs: Math.round(elapsedMs),
                summaryText: `Carved ${Math.round(distance)}m down the alpine mountain!`,
                stats: [
                  { label: 'Slope Distance', value: `${Math.round(distance)}m` },
                  { label: 'Ramp Jumps', value: `${tricks}` },
                ],
              });
              return;
            }
          }
        }

        if (o.y + o.h < -60) objs.splice(i, 1);
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Distance',
        secondaryValue: `${Math.round(distance)}m`,
        badgeText: airHeight > 12 ? 'AIRBORNE' : iceBoostTimer > 0 ? 'ICE BOOST' : undefined,
      });
    },
    render(ctx) {
      // Crisp bright alpine snow slope
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#F0F9FF');
      bg.addColorStop(0.5, '#E0F2FE');
      bg.addColorStop(1, '#BAE6FD');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Subtle snow contour lines
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.14)';
      ctx.lineWidth = 2;
      const lineOff = (distance * 14) % 90;
      for (let y = -90; y < height + 90; y += 90) {
        ctx.beginPath();
        ctx.moveTo(0, y - lineOff);
        ctx.quadraticCurveTo(width / 2, y - lineOff + 18, width, y - lineOff);
        ctx.stroke();
      }

      // Snowboard carve trails
      if (trails.length > 1) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(trails[0].x, trails[0].y);
        for (let i = 1; i < trails.length; i += 1) {
          ctx.lineTo(trails[i].x, trails[i].y);
        }
        ctx.stroke();
      }

      // Draw slope objects
      for (const o of objs) {
        if (o.kind === 'ice') {
          roundRectPath(ctx, o.x, o.y, o.w, o.h, 18);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
          ctx.fill();
          ctx.strokeStyle = '#0284C7';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (o.kind === 'ramp') {
          roundRectPath(ctx, o.x, o.y, o.w, o.h, 6);
          ctx.fillStyle = '#F97316';
          ctx.fill();
          ctx.strokeStyle = '#7C2D12';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(o.x + 12, o.y + 10);
          ctx.lineTo(o.x + o.w / 2, o.y + o.h - 8);
          ctx.lineTo(o.x + o.w - 12, o.y + 10);
          ctx.stroke();
        } else if (o.kind === 'mound') {
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#7DD3FC';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else if (o.kind === 'rock') {
          ctx.fillStyle = '#64748B';
          ctx.beginPath();
          ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else if (o.kind === 'pine') {
          // Layered cartoon snowy pine tree
          const cx = o.x + o.w / 2;
          ctx.fillStyle = '#78350F';
          ctx.fillRect(cx - 5, o.y + o.h - 12, 10, 14);
          ctx.fillStyle = '#0F766E';
          ctx.beginPath();
          ctx.moveTo(cx, o.y);
          ctx.lineTo(cx - 21, o.y + 30);
          ctx.lineTo(cx + 21, o.y + 30);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(cx, o.y + 14);
          ctx.lineTo(cx - 24, o.y + 44);
          ctx.lineTo(cx + 24, o.y + 44);
          ctx.closePath();
          ctx.fill();
          // Snow cap
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.moveTo(cx, o.y);
          ctx.lineTo(cx - 9, o.y + 13);
          ctx.lineTo(cx + 9, o.y + 13);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Ground shadow under snowboarder
      const shadowScale = clamp(1 - airHeight / 140, 0.45, 1);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
      ctx.beginPath();
      ctx.ellipse(px, PLAYER_Y + 14, 18 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Snowboarder hero
      const boardTilt = clamp(vx * 0.0014, -0.45, 0.45);
      const liftScale = 1 + airHeight * 0.004;
      ctx.save();
      ctx.translate(px, PLAYER_Y - airHeight * 0.75);
      ctx.scale(liftScale, liftScale);
      ctx.rotate(boardTilt);

      // Vibrant snowboard
      roundRectPath(ctx, -10, -20, 20, 44, 10);
      ctx.fillStyle = '#EC4899';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Jacket torso
      roundRectPath(ctx, -14, -14, 28, 22, 9);
      ctx.fillStyle = '#0284C7';
      ctx.fill();
      ctx.stroke();

      // Helmet & ski goggles
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, -18, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, -8, -16, 16, 6, 3);
      ctx.fillStyle = '#F97316';
      ctx.fill();
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
