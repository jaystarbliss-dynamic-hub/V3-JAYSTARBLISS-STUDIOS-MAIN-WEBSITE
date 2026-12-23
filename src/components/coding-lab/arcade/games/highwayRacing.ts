import {
  clamp,
  type FloatingText,
  lerp,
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

type TrafficKind = 'sedan' | 'taxi' | 'coupe' | 'truck' | 'cones';

interface TrafficEntity {
  lane: number;
  y: number;
  w: number;
  h: number;
  speedMul: number;
  kind: TrafficKind;
  color: string;
  nearMissed: boolean;
}

interface BoostPad {
  lane: number;
  y: number;
  collected: boolean;
}

const ROAD_LEFT = 76;
const ROAD_WIDTH = 268;
const LANE_WIDTH = ROAD_WIDTH / 3;
const LANE_CENTERS = [
  ROAD_LEFT + LANE_WIDTH * 0.5,
  ROAD_LEFT + LANE_WIDTH * 1.5,
  ROAD_LEFT + LANE_WIDTH * 2.5,
];

function drawVehicle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  color: string,
  kind: TrafficKind | 'player',
  tilt = 0,
  isBoosted = false
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);

  if (kind === 'cones') {
    // Road work event: 3 orange traffic cones + hazard bar
    roundRectPath(ctx, -w / 2, -10, w, 20, 6);
    ctx.fillStyle = '#F97316';
    ctx.fill();
    ctx.strokeStyle = '#7C2D12';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#FFF7ED';
    ctx.fillRect(-w / 2 + 8, -10, 10, 20);
    ctx.fillRect(w / 2 - 18, -10, 10, 20);
    ctx.restore();
    return;
  }

  // Drop shadow
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  roundRectPath(ctx, -w / 2 + 4, -h / 2 + 5, w, h, 12);
  ctx.fill();

  // Tires
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(-w / 2 - 4, -h * 0.32, 6, 16);
  ctx.fillRect(w / 2 - 2, -h * 0.32, 6, 16);
  ctx.fillRect(-w / 2 - 4, h * 0.15, 6, 16);
  ctx.fillRect(w / 2 - 2, h * 0.15, 6, 16);

  if (kind === 'truck') {
    // Cargo trailer + cab facing down
    roundRectPath(ctx, -w / 2, -h / 2, w, h * 0.72, 7);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // Ribbed trailer lines
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    for (let y = -h / 2 + 12; y < h * 0.18; y += 12) {
      ctx.beginPath();
      ctx.moveTo(-w / 2 + 5, y);
      ctx.lineTo(w / 2 - 5, y);
      ctx.stroke();
    }
    // Cab
    roundRectPath(ctx, -w / 2 + 3, h * 0.22, w - 6, h * 0.28, 8);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // Cab windshield
    roundRectPath(ctx, -w / 2 + 8, h * 0.33, w - 16, 12, 4);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.restore();
    return;
  }

  // Boost exhaust flame for player
  if (kind === 'player' && isBoosted) {
    ctx.fillStyle = '#38BDF8';
    ctx.beginPath();
    ctx.moveTo(-10, h / 2);
    ctx.lineTo(0, h / 2 + 24 + Math.random() * 12);
    ctx.lineTo(10, h / 2);
    ctx.closePath();
    ctx.fill();
  }

  // Main car body
  roundRectPath(ctx, -w / 2, -h / 2, w, h, 14);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Racing stripe on player or coupe
  if (kind === 'player' || kind === 'coupe') {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(-5, -h / 2 + 3, 4, h - 6);
    ctx.fillRect(2, -h / 2 + 3, 4, h - 6);
  }

  // Windshield & cabin
  const cabinY = kind === 'player' ? -h * 0.18 : -h * 0.1;
  roundRectPath(ctx, -w / 2 + 7, cabinY, w - 14, h * 0.36, 7);
  ctx.fillStyle = '#1E293B';
  ctx.fill();

  // Front glass sheen
  roundRectPath(ctx, -w / 2 + 9, kind === 'player' ? -h * 0.16 : h * 0.1, w - 18, 12, 4);
  ctx.fillStyle = '#7DD3FC';
  ctx.fill();

  // Taxi sign
  if (kind === 'taxi') {
    roundRectPath(ctx, -10, -4, 20, 8, 3);
    ctx.fillStyle = '#FEF08A';
    ctx.fill();
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Headlights / taillights
  if (kind === 'player') {
    // Headlight glow cones
    const beam = ctx.createLinearGradient(0, -h / 2, 0, -h / 2 - 54);
    beam.addColorStop(0, 'rgba(254, 249, 195, 0.34)');
    beam.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 4, -h / 2);
    ctx.lineTo(-w / 2 - 12, -h / 2 - 54);
    ctx.lineTo(w / 2 + 12, -h / 2 - 54);
    ctx.lineTo(w / 2 - 4, -h / 2);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(-w / 2 + 5, -h / 2 + 1, 9, 5);
    ctx.fillRect(w / 2 - 14, -h / 2 + 1, 9, 5);
    ctx.fillStyle = '#FB7185';
    ctx.fillRect(-w / 2 + 5, h / 2 - 5, 10, 4);
    ctx.fillRect(w / 2 - 15, h / 2 - 5, 10, 4);
  } else {
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(-w / 2 + 5, h / 2 - 5, 9, 5);
    ctx.fillRect(w / 2 - 14, h / 2 - 5, 9, 5);
  }

  ctx.restore();
}

export function createHighwayRacingScene(): ArcadeScene {
  let width = 420;
  let height = 640;
  let lane = 1;
  let playerX = LANE_CENTERS[1];
  let playerTilt = 0;
  let roadScroll = 0;
  let speed = 290;
  let distance = 0;
  let score = 0;
  let nearMissCombo = 0;
  let boostTimer = 0;
  let elapsedMs = 0;
  let spawnTimer = 0.85;
  let boostSpawnTimer = 5.2;
  let traffic: TrafficEntity[] = [];
  let boosts: BoostPad[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];
  let roadEventBanner = '';
  let roadEventTimer = 0;

  const PLAYER_W = 46;
  const PLAYER_H = 82;
  const PLAYER_Y = 528;

  const spawnTrafficWave = () => {
    // Guarantee at least one completely open lane so every wave is fair and dodgeable
    const blockedLanes = Math.random() < clamp((elapsedMs / 1000) * 0.012, 0.16, 0.52) ? 2 : 1;
    const lanes = [0, 1, 2];
    for (let i = lanes.length - 1; i > 0; i -= 1) {
      const j = randInt(0, i);
      [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
    }
    const chosen = lanes.slice(0, blockedLanes);

    const isRoadWorkEvent = elapsedMs > 12000 && Math.random() < 0.14;
    if (isRoadWorkEvent) {
      roadEventBanner = 'Road Work Ahead!';
      roadEventTimer = 2.4;
    }

    for (const ln of chosen) {
      // Prevent spawning right on top of another vehicle in the same lane
      const tooClose = traffic.some((t) => t.lane === ln && t.y < 145);
      if (tooClose) continue;

      if (isRoadWorkEvent && ln === chosen[0]) {
        traffic.push({
          lane: ln,
          y: -60,
          w: 62,
          h: 24,
          speedMul: 1.0,
          kind: 'cones',
          color: '#F97316',
          nearMissed: false,
        });
        continue;
      }

      const roll = Math.random();
      if (roll < 0.22 && elapsedMs > 5000) {
        traffic.push({
          lane: ln,
          y: -140,
          w: 54,
          h: 132,
          speedMul: 0.72,
          kind: 'truck',
          color: '#BE123C',
          nearMissed: false,
        });
      } else if (roll < 0.5) {
        traffic.push({
          lane: ln,
          y: -95,
          w: 46,
          h: 82,
          speedMul: 0.88,
          kind: 'taxi',
          color: '#FACC15',
          nearMissed: false,
        });
      } else if (roll < 0.78) {
        traffic.push({
          lane: ln,
          y: -95,
          w: 46,
          h: 78,
          speedMul: 0.96,
          kind: 'sedan',
          color: ['#3B82F6', '#8B5CF6', '#EC4899'][randInt(0, 2)],
          nearMissed: false,
        });
      } else {
        traffic.push({
          lane: ln,
          y: -95,
          w: 44,
          h: 80,
          speedMul: 1.08,
          kind: 'coupe',
          color: '#F97316',
          nearMissed: false,
        });
      }
    }
  };

  return {
    id: 'highway_racing',
    controlMode: 'lanes',
    logicalWidth: 420,
    logicalHeight: 640,
    init(w, h) {
      width = w;
      height = h;
      lane = 1;
      playerX = LANE_CENTERS[1];
      playerTilt = 0;
      roadScroll = 0;
      speed = 290;
      distance = 0;
      score = 0;
      nearMissCombo = 0;
      boostTimer = 0;
      elapsedMs = 0;
      spawnTimer = 0.7;
      boostSpawnTimer = 5.0;
      traffic = [];
      boosts = [];
      particles = [];
      texts = [];
      roadEventBanner = '';
      roadEventTimer = 0;
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const secs = elapsedMs / 1000;

      // Discrete 1-lane changes on arrow/A/D or latched swipe
      if (input.justLeft || input.swipeDir === 'left') {
        lane = clamp(lane - 1, 0, 2);
      }
      if (input.justRight || input.swipeDir === 'right') {
        lane = clamp(lane + 1, 0, 2);
      }

      const targetX = LANE_CENTERS[lane];
      const prevX = playerX;
      playerX = lerp(playerX, targetX, Math.min(1, dt * 16));
      playerTilt = clamp((playerX - prevX) * 0.032, -0.26, 0.26);

      if (boostTimer > 0) boostTimer = Math.max(0, boostTimer - dt);
      if (roadEventTimer > 0) roadEventTimer = Math.max(0, roadEventTimer - dt);

      const baseSpeed = Math.min(620, 290 + secs * 7.5);
      speed = boostTimer > 0 ? baseSpeed * 1.28 : baseSpeed;
      roadScroll = (roadScroll + speed * dt) % 64;

      const deltaDist = (speed * dt) / 14;
      distance += deltaDist;
      score += deltaDist * (boostTimer > 0 ? 4.2 : 2.6);

      // Spawning traffic & boost pads
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnTrafficWave();
        spawnTimer = Math.max(0.56, 1.32 - secs * 0.014) + randRange(-0.08, 0.14);
      }

      boostSpawnTimer -= dt;
      if (boostSpawnTimer <= 0) {
        const bLane = randInt(0, 2);
        const occupied = traffic.some((t) => t.lane === bLane && t.y < 120);
        if (!occupied) {
          boosts.push({ lane: bLane, y: -40, collected: false });
        }
        boostSpawnTimer = randRange(6.5, 9.5);
      }

      // Update boost pads
      for (let i = boosts.length - 1; i >= 0; i -= 1) {
        const b = boosts[i];
        b.y += speed * dt;
        const bx = LANE_CENTERS[b.lane];
        if (
          !b.collected &&
          rectsOverlap(playerX - 20, PLAYER_Y - 36, 40, 72, bx - 22, b.y - 18, 44, 36)
        ) {
          b.collected = true;
          boostTimer = 2.6;
          score += 75;
          spawnParticles(particles, playerX, PLAYER_Y, '#38BDF8', 14, 210, 40);
          spawnFloatingText(texts, playerX, PLAYER_Y - 45, 'TURBO +75', '#38BDF8');
        }
        if (b.y > height + 60 || b.collected) boosts.splice(i, 1);
      }

      // Update traffic & check collisions / near-misses
      const pHitX = playerX - PLAYER_W * 0.38;
      const pHitY = PLAYER_Y - PLAYER_H * 0.39;
      const pHitW = PLAYER_W * 0.76;
      const pHitH = PLAYER_H * 0.78;

      for (let i = traffic.length - 1; i >= 0; i -= 1) {
        const t = traffic[i];
        t.y += speed * t.speedMul * dt;
        const tx = LANE_CENTERS[t.lane];

        if (
          rectsOverlap(
            pHitX,
            pHitY,
            pHitW,
            pHitH,
            tx - t.w * 0.42,
            t.y - t.h * 0.42,
            t.w * 0.84,
            t.h * 0.84
          )
        ) {
          spawnParticles(particles, playerX, PLAYER_Y - 12, '#F97316', 24, 260, 120);
          callbacks.onGameOver({
            score: Math.round(score),
            distance: Math.round(distance),
            durationMs: Math.round(elapsedMs),
            summaryText: `Raced ${Math.round(distance)}m across busy highway traffic!`,
            stats: [
              { label: 'Distance', value: `${Math.round(distance)}m` },
              { label: 'Top Speed', value: `${Math.round(speed * 0.32)} km/h` },
              { label: 'Near-Miss Streak', value: `${nearMissCombo}x` },
            ],
          });
          return;
        }

        // Near-miss bonus when passing closely in an adjacent lane
        if (!t.nearMissed && t.y > PLAYER_Y + 12 && Math.abs(t.lane - lane) === 1 && t.y < PLAYER_Y + 55) {
          t.nearMissed = true;
          nearMissCombo += 1;
          const bonus = Math.min(60, 20 + nearMissCombo * 5);
          score += bonus;
          spawnFloatingText(texts, playerX, PLAYER_Y - 52, `CLOSE PASS +${bonus}`, '#38BDF8');
        }

        if (t.y > height + 160) {
          traffic.splice(i, 1);
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: 'Distance',
        secondaryValue: `${Math.round(distance)}m`,
        combo: nearMissCombo > 1 ? nearMissCombo : undefined,
        badgeText: boostTimer > 0 ? 'TURBO' : roadEventTimer > 0 ? roadEventBanner : undefined,
      });
    },
    render(ctx) {
      // Lush green roadside grass shoulders
      ctx.fillStyle = '#4ADE80';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#22C55E';
      ctx.fillRect(0, 0, 26, height);
      ctx.fillRect(width - 26, 0, 26, height);

      // Scrolling roadside pine trees & lamp posts
      for (let i = -1; i < 9; i += 1) {
        const ty = i * 92 + ((roadScroll * 1.43) % 92);
        // Left tree
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.arc(32, ty, 20, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#16A34A';
        ctx.beginPath();
        ctx.arc(28, ty - 5, 13, 0, Math.PI * 2);
        ctx.fill();
        // Right tree
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.arc(width - 32, ty + 36, 20, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#16A34A';
        ctx.beginPath();
        ctx.arc(width - 36, ty + 31, 13, 0, Math.PI * 2);
        ctx.fill();
      }

      // Asphalt highway deck
      ctx.fillStyle = '#334155';
      ctx.fillRect(ROAD_LEFT, 0, ROAD_WIDTH, height);

      // Crisp shoulder rumble strips
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(ROAD_LEFT - 6, 0, 6, height);
      ctx.fillRect(ROAD_LEFT + ROAD_WIDTH, 0, 6, height);
      ctx.fillStyle = '#EF4444';
      for (let y = -64; y < height + 64; y += 64) {
        ctx.fillRect(ROAD_LEFT - 6, y + roadScroll, 6, 28);
        ctx.fillRect(ROAD_LEFT + ROAD_WIDTH, y + roadScroll, 6, 28);
      }

      // Dashed lane dividers
      ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
      const div1 = ROAD_LEFT + LANE_WIDTH;
      const div2 = ROAD_LEFT + LANE_WIDTH * 2;
      for (let y = -64; y < height + 64; y += 64) {
        roundRectPath(ctx, div1 - 3, y + roadScroll, 6, 32, 3);
        ctx.fill();
        roundRectPath(ctx, div2 - 3, y + roadScroll, 6, 32, 3);
        ctx.fill();
      }

      // Boost chevrons
      for (const b of boosts) {
        const bx = LANE_CENTERS[b.lane];
        ctx.save();
        ctx.translate(bx, b.y);
        roundRectPath(ctx, -24, -18, 48, 36, 8);
        ctx.fillStyle = 'rgba(14, 165, 233, 0.28)';
        ctx.fill();
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-12, 8);
        ctx.lineTo(0, -8);
        ctx.lineTo(12, 8);
        ctx.moveTo(-12, -2);
        ctx.lineTo(0, -16);
        ctx.lineTo(12, -2);
        ctx.stroke();
        ctx.restore();
      }

      // Traffic vehicles
      for (const t of traffic) {
        drawVehicle(ctx, LANE_CENTERS[t.lane], t.y, t.w, t.h, t.color, t.kind, 0, false);
      }

      // Player hero sports car
      drawVehicle(
        ctx,
        playerX,
        PLAYER_Y,
        PLAYER_W,
        PLAYER_H,
        '#EF4444',
        'player',
        playerTilt,
        boostTimer > 0
      );

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
