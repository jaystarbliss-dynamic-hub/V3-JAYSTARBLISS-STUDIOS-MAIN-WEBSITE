import {
  clamp,
  type FloatingText,
  lerp,
  type Particle,
  randInt,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

const TOTAL_KICKS = 10;

export function createPenaltyShootoutScene(): ArcadeScene {
  let width = 560;
  let height = 460;
  let kickNumber = 1;
  let goals = 0;
  let score = 0;
  let elapsedMs = 0;

  const GOAL_LEFT = 105;
  const GOAL_RIGHT = 455;
  const GOAL_TOP = 88;
  const GOAL_BOTTOM = 220;
  const SPOT_X = 280;
  const SPOT_Y = 392;

  let ballX = SPOT_X;
  let ballY = SPOT_Y;
  let ballScale = 1;
  let targetX = SPOT_X;
  let targetY = 155;
  let kicking = false;
  let kickProgress = 0;
  let resolvePause = 0;

  let keeperX = 280;
  let keeperY = 192;
  let keeperTargetX = 280;
  let keeperDiveAngle = 0;
  let aiming = false;
  let aimX = 280;
  let aimY = 150;

  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const resetKick = () => {
    ballX = SPOT_X;
    ballY = SPOT_Y;
    ballScale = 1;
    kicking = false;
    kickProgress = 0;
    keeperX = 280;
    keeperY = 192;
    keeperTargetX = 280;
    keeperDiveAngle = 0;
  };

  const launchKick = (tx: number, ty: number) => {
    targetX = clamp(tx, GOAL_LEFT - 20, GOAL_RIGHT + 20);
    targetY = clamp(ty, GOAL_TOP - 15, GOAL_BOTTOM - 8);
    kicking = true;
    kickProgress = 0;

    // Goalkeeper anticipates one of 3 zones (left, center, right) with slight intelligence
    const zones = [GOAL_LEFT + 62, 280, GOAL_RIGHT - 62];
    const roll = Math.random();
    if (roll < 0.34) {
      // Keeper guesses close to player's target!
      keeperTargetX = clamp(targetX + (Math.random() < 0.5 ? -28 : 28), GOAL_LEFT + 44, GOAL_RIGHT - 44);
    } else {
      keeperTargetX = zones[randInt(0, 2)];
    }
  };

  return {
    id: 'penalty_shootout',
    controlMode: 'flick_aim',
    logicalWidth: 560,
    logicalHeight: 460,
    init(w, h) {
      width = w;
      height = h;
      kickNumber = 1;
      goals = 0;
      score = 0;
      elapsedMs = 0;
      resolvePause = 0;
      aiming = false;
      particles = [];
      texts = [];
      resetKick();
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;

      if (resolvePause > 0) {
        resolvePause -= dt;
        if (resolvePause <= 0) {
          if (kickNumber >= TOTAL_KICKS) {
            callbacks.onGameOver({
              score: Math.round(score),
              durationMs: Math.round(elapsedMs),
              summaryText: `Scored ${goals} out of ${TOTAL_KICKS} penalty kicks!`,
              stats: [
                { label: 'Goals Scored', value: `${goals} / ${TOTAL_KICKS}` },
                { label: 'Final Score', value: `${Math.round(score)}` },
              ],
            });
            return;
          }
          kickNumber += 1;
          resetKick();
        }
        return;
      }

      if (!kicking) {
        // Aim with mouse/touch drag or swipe upward
        if (input.pointerDown) {
          aiming = true;
          const dx = input.pointerX - input.pointerStartX;
          const dy = input.pointerY - input.pointerStartY;
          if (Math.hypot(dx, dy) > 18) {
            aimX = clamp(SPOT_X + dx * 1.4, GOAL_LEFT - 12, GOAL_RIGHT + 12);
            aimY = clamp(GOAL_BOTTOM - 28 + dy * 0.75, GOAL_TOP + 8, GOAL_BOTTOM - 14);
          } else {
            aimX = clamp(input.pointerX, GOAL_LEFT + 10, GOAL_RIGHT - 10);
            aimY = clamp(input.pointerY, GOAL_TOP + 10, GOAL_BOTTOM - 14);
          }
        }
        if (aiming && input.pointerJustUp) {
          aiming = false;
          launchKick(aimX, aimY);
        }

        // Keyboard fallback: Left/Right + Space
        if (input.left) aimX = clamp(aimX - 240 * dt, GOAL_LEFT + 12, GOAL_RIGHT - 12);
        if (input.right) aimX = clamp(aimX + 240 * dt, GOAL_LEFT + 12, GOAL_RIGHT - 12);
        if (input.up) aimY = clamp(aimY - 180 * dt, GOAL_TOP + 12, GOAL_BOTTOM - 14);
        if (input.down) aimY = clamp(aimY + 180 * dt, GOAL_TOP + 12, GOAL_BOTTOM - 14);
        if (input.justAction) {
          launchKick(aimX, aimY);
        }
      } else {
        kickProgress = Math.min(1, kickProgress + dt * 2.15);
        ballX = lerp(SPOT_X, targetX, kickProgress);
        const arcLift = Math.sin(kickProgress * Math.PI) * 58;
        ballY = lerp(SPOT_Y, targetY, kickProgress) - arcLift;
        ballScale = lerp(1, 0.56, kickProgress);

        keeperX = lerp(280, keeperTargetX, Math.min(1, kickProgress * 1.25));
        keeperDiveAngle = clamp((keeperTargetX - 280) * 0.0042, -0.65, 0.65) * kickProgress;

        if (kickProgress >= 1) {
          kicking = false;
          resolvePause = 1.05;

          const inGoal =
            targetX > GOAL_LEFT + 10 &&
            targetX < GOAL_RIGHT - 10 &&
            targetY > GOAL_TOP + 8 &&
            targetY < GOAL_BOTTOM;
          const saved = Math.abs(targetX - keeperX) < 42 && Math.abs(targetY - keeperY) < 46;

          if (inGoal && !saved) {
            goals += 1;
            const isTopCorner =
              targetY < GOAL_TOP + 48 &&
              (targetX < GOAL_LEFT + 72 || targetX > GOAL_RIGHT - 72);
            const pts = isTopCorner ? 100 : 65;
            score += pts;
            spawnParticles(particles, targetX, targetY, '#38BDF8', 20, 220, 140);
            spawnFloatingText(
              texts,
              targetX,
              targetY - 22,
              isTopCorner ? `TOP BIN! +${pts}` : `GOAL! +${pts}`,
              '#38BDF8'
            );
          } else if (saved) {
            spawnParticles(particles, keeperX, keeperY, '#F97316', 14, 180, 160);
            spawnFloatingText(texts, keeperX, keeperY - 36, 'SAVED!', '#F97316');
          } else {
            spawnFloatingText(texts, targetX, targetY - 18, 'OFF TARGET!', '#EF4444');
          }
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Kick',
        secondaryValue: `${kickNumber}/${TOTAL_KICKS}`,
        badgeText: `${goals} Goals`,
      });
    },
    render(ctx) {
      // Stadium sky & floodlights
      const sky = ctx.createLinearGradient(0, 0, 0, 220);
      sky.addColorStop(0, '#0F172A');
      sky.addColorStop(1, '#1E3A8A');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, 220);

      // Stadium stands silhouette
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 140, width, 80);

      // Lush striped football pitch
      ctx.fillStyle = '#16A34A';
      ctx.fillRect(0, 220, width, height - 220);
      ctx.fillStyle = '#22C55E';
      ctx.fillRect(0, 260, width, 45);
      ctx.fillRect(0, 350, width, 55);

      // Penalty box white lines
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 3;
      ctx.strokeRect(70, 220, width - 140, 140);

      // Goal frame & net
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(GOAL_LEFT, GOAL_TOP, GOAL_RIGHT - GOAL_LEFT, GOAL_BOTTOM - GOAL_TOP);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.5;
      for (let x = GOAL_LEFT + 22; x < GOAL_RIGHT; x += 22) {
        ctx.beginPath();
        ctx.moveTo(x, GOAL_TOP);
        ctx.lineTo(x, GOAL_BOTTOM);
        ctx.stroke();
      }
      for (let y = GOAL_TOP + 22; y < GOAL_BOTTOM; y += 22) {
        ctx.beginPath();
        ctx.moveTo(GOAL_LEFT, y);
        ctx.lineTo(GOAL_RIGHT, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(GOAL_LEFT, GOAL_BOTTOM);
      ctx.lineTo(GOAL_LEFT, GOAL_TOP);
      ctx.lineTo(GOAL_RIGHT, GOAL_TOP);
      ctx.lineTo(GOAL_RIGHT, GOAL_BOTTOM);
      ctx.stroke();

      // Aim reticle when ready
      if (!kicking && resolvePause <= 0) {
        ctx.save();
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(aimX, aimY, 16, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Animated Cartoon Goalkeeper
      ctx.save();
      ctx.translate(keeperX, keeperY);
      ctx.rotate(keeperDiveAngle);
      // Gloves outstretched
      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.arc(-28, -14, 9, 0, Math.PI * 2);
      ctx.arc(28, -14, 9, 0, Math.PI * 2);
      ctx.fill();
      // Jersey
      roundRectPath(ctx, -18, -22, 36, 36, 9);
      ctx.fillStyle = '#EC4899';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Head
      ctx.fillStyle = '#FDE68A';
      ctx.beginPath();
      ctx.arc(0, -34, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Soccer ball
      ctx.save();
      ctx.translate(ballX, ballY);
      ctx.scale(ballScale, ballScale);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Pentagon spots
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
      ctx.arc(-11, -8, 4, 0, Math.PI * 2);
      ctx.arc(11, -7, 4, 0, Math.PI * 2);
      ctx.arc(-8, 11, 4, 0, Math.PI * 2);
      ctx.arc(9, 10, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!kicking && kickNumber === 1 && resolvePause <= 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = '700 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Tap or drag to aim at the goal corners, then release!', width / 2, height - 18);
      }

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
