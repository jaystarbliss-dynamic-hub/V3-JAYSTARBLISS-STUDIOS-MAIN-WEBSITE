import {
  clamp,
  drawCartoonCloud,
  drawFivePointStar,
  type FloatingText,
  type Particle,
  randRange,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

type PlatformKind = 'static' | 'moving' | 'fragile' | 'spring';

interface SkyPlatform {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: PlatformKind;
  vx: number;
  broken: boolean;
  hasStar?: boolean;
  starCollected?: boolean;
}

export function createSkyHopperScene(): ArcadeScene {
  let width = 420;
  let height = 640;
  let px = 210;
  let py = 500;
  let vx = 0;
  let vy = -560;
  let cameraY = 0;
  let maxAltitude = 0;
  let bonusScore = 0;
  let starsGrabbed = 0;
  let highestPlatY = 560;
  let elapsedMs = 0;
  let platforms: SkyPlatform[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const spawnPlatformAt = (y: number, forceStatic = false) => {
    const alt = Math.max(0, -y / 10);
    const w = clamp(88 - alt * 0.04, 62, 88);
    const x = randRange(16, width - w - 16);
    let kind: PlatformKind = 'static';
    if (!forceStatic) {
      const r = Math.random();
      if (r < 0.14) kind = 'spring';
      else if (r < 0.14 + Math.min(0.28, 0.1 + alt * 0.0012)) kind = 'moving';
      else if (r < 0.14 + Math.min(0.28, 0.1 + alt * 0.0012) + Math.min(0.22, 0.08 + alt * 0.001)) {
        kind = 'fragile';
      }
    }
    platforms.push({
      x,
      y,
      w,
      h: 16,
      kind,
      vx: kind === 'moving' ? (Math.random() < 0.5 ? 1 : -1) * randRange(65, 125) : 0,
      broken: false,
      hasStar: !forceStatic && Math.random() < 0.22,
      starCollected: false,
    });
  };

  return {
    id: 'sky_hopper',
    controlMode: 'steer_lr',
    logicalWidth: 420,
    logicalHeight: 640,
    init(w, h) {
      width = w;
      height = h;
      px = w / 2;
      py = h - 120;
      vx = 0;
      vy = -590;
      cameraY = 0;
      maxAltitude = 0;
      bonusScore = 0;
      starsGrabbed = 0;
      elapsedMs = 0;
      platforms = [];
      particles = [];
      texts = [];

      // Safe starting ledge directly underneath player
      platforms.push({
        x: w / 2 - 58,
        y: h - 75,
        w: 116,
        h: 18,
        kind: 'static',
        vx: 0,
        broken: false,
      });

      highestPlatY = h - 140;
      while (highestPlatY > -200) {
        spawnPlatformAt(highestPlatY, highestPlatY > h - 260);
        highestPlatY -= randRange(58, 86);
      }
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;

      // Smooth keyboard & touch drag horizontal steering
      const steerAccel = 1650;
      if (input.left) vx -= steerAccel * dt;
      else if (input.right) vx += steerAccel * dt;
      else if (input.pointerDown) {
        const diff = input.pointerX - px;
        vx = clamp(diff * 8.5, -390, 390);
      } else {
        vx *= Math.pow(0.0015, dt);
      }
      vx = clamp(vx, -380, 380);
      px += vx * dt;

      // Seamless horizontal screen wrap
      if (px < -18) px = width + 18;
      if (px > width + 18) px = -18;

      const prevPy = py;
      vy += 1260 * dt;
      py += vy * dt;

      // Move moving platforms & check landing while falling
      for (const p of platforms) {
        if (p.kind === 'moving') {
          p.x += p.vx * dt;
          if (p.x < 10) {
            p.x = 10;
            p.vx = Math.abs(p.vx);
          } else if (p.x + p.w > width - 10) {
            p.x = width - 10 - p.w;
            p.vx = -Math.abs(p.vx);
          }
        }

        // Collectible star check
        if (p.hasStar && !p.starCollected) {
          const sx = p.x + p.w / 2;
          const sy = p.y - 22;
          const dx = px - sx;
          const dy = py - 20 - sy;
          if (dx * dx + dy * dy < 30 * 30) {
            p.starCollected = true;
            starsGrabbed += 1;
            bonusScore += 45;
            spawnParticles(particles, sx, sy, '#38BDF8', 10, 160, 120);
            spawnFloatingText(texts, sx, sy - cameraY - 12, '+45', '#38BDF8');
          }
        }

        // Bounce detection when falling onto platform top
        if (
          !p.broken &&
          vy > 0 &&
          px + 15 > p.x &&
          px - 15 < p.x + p.w &&
          prevPy <= p.y + 8 &&
          py >= p.y
        ) {
          py = p.y;
          if (p.kind === 'spring') {
            vy = -880;
            bonusScore += 25;
            spawnParticles(particles, px, p.y - cameraY, '#F97316', 14, 210, 200);
            spawnFloatingText(texts, px, p.y - cameraY - 24, 'SUPER SPRING!', '#F97316');
          } else {
            vy = -610;
            spawnParticles(particles, px, p.y - cameraY, '#FFFFFF', 6, 110, 180);
          }
          if (p.kind === 'fragile') {
            p.broken = true;
          }
        }
      }

      // Camera ascends cleanly with player
      const targetCam = py - height * 0.44;
      if (targetCam < cameraY) {
        cameraY = targetCam;
      }

      const alt = Math.max(0, Math.round((-cameraY) / 10));
      if (alt > maxAltitude) maxAltitude = alt;

      // Spawn more platforms above the camera
      while (highestPlatY > cameraY - 220) {
        spawnPlatformAt(highestPlatY);
        highestPlatY -= randRange(58, Math.min(96, 74 + maxAltitude * 0.04));
      }

      // Prune platforms below viewport
      platforms = platforms.filter((p) => p.y < cameraY + height + 80);

      const totalScore = Math.round(maxAltitude * 4 + bonusScore);

      // Game over if fallen below bottom of camera
      if (py > cameraY + height + 48) {
        callbacks.onGameOver({
          score: totalScore,
          distance: maxAltitude,
          durationMs: Math.round(elapsedMs),
          summaryText: `Bounced up to ${maxAltitude}m in the clouds!`,
          stats: [
            { label: 'Peak Altitude', value: `${maxAltitude}m` },
            { label: 'Sky Stars', value: `${starsGrabbed}` },
          ],
        });
        return;
      }

      callbacks.onHud({
        score: totalScore,
        secondaryLabel: 'Altitude',
        secondaryValue: `${maxAltitude}m`,
        badgeText: starsGrabbed > 0 ? `${starsGrabbed} Stars` : undefined,
      });
    },
    render(ctx) {
      // Sky transitions gently from bright day blue to cosmic indigo as you climb higher
      const skyMix = clamp(maxAltitude / 450, 0, 1);
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, skyMix > 0.6 ? '#1E1B4B' : '#0284C7');
      grad.addColorStop(0.55, skyMix > 0.6 ? '#312E81' : '#38BDF8');
      grad.addColorStop(1, skyMix > 0.6 ? '#4C1D95' : '#BAE6FD');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Soft drifting background clouds
      const cloudShift = (-cameraY * 0.25) % 240;
      drawCartoonCloud(ctx, 52, (110 + cloudShift) % (height + 120) - 40, 0.9, 0.55);
      drawCartoonCloud(ctx, 270, (290 + cloudShift) % (height + 120) - 40, 1.1, 0.5);
      drawCartoonCloud(ctx, 130, (480 + cloudShift) % (height + 120) - 40, 0.85, 0.45);

      // Draw platforms
      for (const p of platforms) {
        if (p.broken) continue;
        const sy = p.y - cameraY;
        if (sy < -40 || sy > height + 40) continue;

        if (p.kind === 'static') {
          roundRectPath(ctx, p.x, sy, p.w, p.h, 8);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = '#0284C7';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else if (p.kind === 'moving') {
          roundRectPath(ctx, p.x, sy, p.w, p.h, 8);
          ctx.fillStyle = '#A855F7';
          ctx.fill();
          ctx.strokeStyle = '#581C87';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else if (p.kind === 'fragile') {
          roundRectPath(ctx, p.x, sy, p.w, p.h, 8);
          ctx.fillStyle = '#FDBA74';
          ctx.fill();
          ctx.strokeStyle = '#9A3412';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (p.kind === 'spring') {
          roundRectPath(ctx, p.x, sy, p.w, p.h, 8);
          ctx.fillStyle = '#38BDF8';
          ctx.fill();
          ctx.strokeStyle = '#0369A1';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          // Orange bouncy coil pad on top
          roundRectPath(ctx, p.x + p.w / 2 - 14, sy - 9, 28, 10, 4);
          ctx.fillStyle = '#F97316';
          ctx.fill();
          ctx.strokeStyle = '#7C2D12';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        if (p.hasStar && !p.starCollected) {
          drawFivePointStar(ctx, p.x + p.w / 2, sy - 20, 11, 5, '#38BDF8', '#FFFFFF');
        }
      }

      // Draw bouncy Sky-Bot hero with squash & stretch
      const heroY = py - cameraY;
      const stretchY = clamp(1 - vy * 0.00028, 0.85, 1.18);
      const stretchX = 1 / stretchY;
      ctx.save();
      ctx.translate(px, heroY);
      ctx.scale(stretchX, stretchY);

      // Cute jet boots
      ctx.fillStyle = '#F97316';
      roundRectPath(ctx, -13, -8, 10, 8, 3);
      ctx.fill();
      roundRectPath(ctx, 3, -8, 10, 8, 3);
      ctx.fill();

      // Round hero body
      ctx.beginPath();
      ctx.arc(0, -24, 19, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Visor face
      roundRectPath(ctx, -13, -32, 26, 15, 7);
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(-5, -24, 3.2, 0, Math.PI * 2);
      ctx.arc(5, -24, 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Propeller cap
      ctx.fillStyle = '#EC4899';
      ctx.fillRect(-10, -47, 20, 4);
      ctx.restore();

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
