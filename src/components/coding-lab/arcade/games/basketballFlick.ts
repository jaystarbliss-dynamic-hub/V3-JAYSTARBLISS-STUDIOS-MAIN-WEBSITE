import {
  clamp,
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

const ROUND_SECONDS = 45;

export function createBasketballFlickScene(): ArcadeScene {
  let width = 440;
  let height = 600;
  let timeLeft = ROUND_SECONDS;
  let score = 0;
  let makes = 0;
  let streak = 0;
  let elapsedMs = 0;

  // Hoop state
  let hoopX = 220;
  let hoopY = 178;
  let hoopVx = 0;
  const RIM_HALF = 34;

  // Ball state
  let ballStartX = 220;
  const BALL_START_Y = 505;
  let bx = 220;
  let by = BALL_START_Y;
  let bvx = 0;
  let bvy = 0;
  let brot = 0;
  let inFlight = false;
  let scoredThisShot = false;
  let hitRimThisShot = false;
  let aiming = false;

  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const resetBall = () => {
    inFlight = false;
    scoredThisShot = false;
    hitRimThisShot = false;
    ballStartX = clamp(randRange(115, width - 115), 110, width - 110);
    bx = ballStartX;
    by = BALL_START_Y;
    bvx = 0;
    bvy = 0;
  };

  return {
    id: 'basketball_flick',
    controlMode: 'flick_aim',
    logicalWidth: 440,
    logicalHeight: 600,
    init(w, h) {
      width = w;
      height = h;
      timeLeft = ROUND_SECONDS;
      score = 0;
      makes = 0;
      streak = 0;
      elapsedMs = 0;
      hoopX = w / 2;
      hoopY = 178;
      hoopVx = 0;
      particles = [];
      texts = [];
      resetBall();
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      timeLeft = Math.max(0, ROUND_SECONDS - elapsedMs / 1000);

      if (timeLeft <= 0) {
        callbacks.onGameOver({
          score: Math.round(score),
          durationMs: Math.round(elapsedMs),
          summaryText: `Sank ${makes} baskets in 45 seconds!`,
          stats: [
            { label: 'Baskets Made', value: `${makes}` },
            { label: 'Final Score', value: `${Math.round(score)}` },
          ],
        });
        return;
      }

      // Gently move hoop after 3 makes to escalate challenge
      if (makes >= 3) {
        if (hoopVx === 0) hoopVx = 72;
        hoopX += hoopVx * dt;
        if (hoopX < 105) {
          hoopX = 105;
          hoopVx = Math.abs(hoopVx) + 3;
        } else if (hoopX > width - 105) {
          hoopX = width - 105;
          hoopVx = -(Math.abs(hoopVx) + 3);
        }
        hoopVx = clamp(hoopVx, -155, 155);
      }

      // Swipe / drag launch controls (swipe UP toward hoop)
      if (!inFlight) {
        if (input.pointerJustDown) {
          aiming = true;
          lastPtrDx = 0;
          lastPtrDy = 0;
        }
        if (aiming && input.pointerDown) {
          lastPtrDx = input.pointerX - input.pointerStartX;
          lastPtrDy = input.pointerY - input.pointerStartY;
        }
        if (aiming && input.pointerJustUp) {
          aiming = false;
          const dx = input.pointerEndX - input.pointerStartX;
          const dy = input.pointerEndY - input.pointerStartY;
          lastPtrDx = 0;
          lastPtrDy = 0;
          if (dy < -25) {
            // Upward flick directly toward hoop
            bvx = clamp(dx * 3.1, -360, 360);
            bvy = clamp(dy * 4.4, -960, -560);
            inFlight = true;
          } else if (dy > 25) {
            // Pull-back slingshot style also works naturally!
            bvx = clamp(-dx * 3.1, -360, 360);
            bvy = clamp(-dy * 4.4, -960, -560);
            inFlight = true;
          }
        }
        // Keyboard Space shortcut shoots aimed toward hoop
        if (input.justAction || input.justUp) {
          const aimX = (hoopX - bx) * 1.45;
          bvx = clamp(aimX, -340, 340);
          bvy = -790;
          inFlight = true;
        }
      } else {
        const prevY = by;
        bvy += 1220 * dt;
        bx += bvx * dt;
        by += bvy * dt;
        brot += bvx * 0.018 * dt + 4 * dt;

        // Rim edge bounces
        const leftRimX = hoopX - RIM_HALF;
        const rightRimX = hoopX + RIM_HALF;
        for (const rx of [leftRimX, rightRimX]) {
          const dist = Math.hypot(bx - rx, by - hoopY);
          if (dist < 24) {
            hitRimThisShot = true;
            const nx = (bx - rx) / Math.max(1, dist);
            const ny = (by - hoopY) / Math.max(1, dist);
            bx = rx + nx * 24;
            by = hoopY + ny * 24;
            const dot = bvx * nx + bvy * ny;
            bvx = (bvx - 1.65 * dot * nx) * 0.72;
            bvy = (bvy - 1.65 * dot * ny) * 0.72;
          }
        }

        // Check clean pass downward through the hoop
        if (
          !scoredThisShot &&
          bvy > 0 &&
          prevY <= hoopY &&
          by >= hoopY &&
          Math.abs(bx - hoopX) < RIM_HALF - 4
        ) {
          scoredThisShot = true;
          makes += 1;
          streak += 1;
          const swish = !hitRimThisShot;
          const pts = (swish ? 35 : 20) + Math.min(40, (streak - 1) * 10);
          score += pts;
          spawnParticles(particles, hoopX, hoopY + 12, swish ? '#38BDF8' : '#F97316', 16, 200, 180);
          spawnFloatingText(
            texts,
            hoopX,
            hoopY - 24,
            swish ? `SWISH +${pts}!` : `BUCKET +${pts}`,
            swish ? '#38BDF8' : '#FFFFFF'
          );
        }

        if (by > height + 40 || bx < -50 || bx > width + 50) {
          if (!scoredThisShot) streak = 0;
          resetBall();
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        timeRemainingSec: Math.ceil(timeLeft),
        secondaryLabel: 'Made',
        secondaryValue: `${makes}`,
        combo: streak >= 2 ? streak : undefined,
      });
    },
    render(ctx) {
      // Bright outdoor court stadium sky
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#0F172A');
      bg.addColorStop(0.5, '#1E3A8A');
      bg.addColorStop(1, '#3B82F6');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Hardwood court floor at bottom
      ctx.fillStyle = '#D97706';
      ctx.fillRect(0, height - 115, width, 115);
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(width / 2, height - 115, 110, 0, Math.PI);
      ctx.stroke();

      // Backboard
      roundRectPath(ctx, hoopX - 66, hoopY - 68, 132, 74, 8);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 3;
      ctx.strokeRect(hoopX - 26, hoopY - 38, 52, 34);

      // Net mesh
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.lineWidth = 2;
      for (let i = -3; i <= 3; i += 1) {
        ctx.beginPath();
        ctx.moveTo(hoopX + i * 10, hoopY);
        ctx.lineTo(hoopX + i * 7, hoopY + 42);
        ctx.stroke();
      }

      // Aim dotted arc preview when dragging
      if (!inFlight && aiming) {
        const dx = inputEndPreviewX();
        const dy = inputEndPreviewY();
        if (Math.abs(dy) > 20) {
          const pvX = dy < 0 ? clamp(dx * 3.1, -360, 360) : clamp(-dx * 3.1, -360, 360);
          const pvY = dy < 0 ? clamp(dy * 4.4, -960, -560) : clamp(-dy * 4.4, -960, -560);
          ctx.fillStyle = 'rgba(255,255,255,0.65)';
          for (let step = 1; step <= 8; step += 1) {
            const t = step * 0.065;
            const px = bx + pvX * t;
            const py = by + pvY * t + 0.5 * 1220 * t * t;
            ctx.beginPath();
            ctx.arc(px, py, 4.5 - step * 0.35, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Basketball
      const scale = inFlight ? clamp(1 - (BALL_START_Y - by) * 0.00065, 0.72, 1) : 1;
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(scale, scale);
      ctx.rotate(brot);
      ctx.fillStyle = '#EA580C';
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Basketball seam lines
      ctx.strokeStyle = '#7C2D12';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(24, 0);
      ctx.moveTo(0, -24);
      ctx.lineTo(0, 24);
      ctx.stroke();
      ctx.restore();

      // Front orange rim drawn in front of descending ball
      ctx.strokeStyle = '#EA580C';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hoopX - RIM_HALF, hoopY);
      ctx.lineTo(hoopX + RIM_HALF, hoopY);
      ctx.stroke();

      // Subtle helper prompt on first shot
      if (!inFlight && makes === 0 && elapsedMs < 5500) {
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.font = '700 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Swipe up toward the hoop to shoot!', width / 2, height - 24);
      }

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };

  // Helper closures captured for preview rendering
  let lastPtrDx = 0;
  let lastPtrDy = 0;
  const origUpdate = undefined;
  void origUpdate;
  function inputEndPreviewX() {
    return lastPtrDx;
  }
  function inputEndPreviewY() {
    return lastPtrDy;
  }
}
