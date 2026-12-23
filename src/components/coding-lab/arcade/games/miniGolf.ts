import {
  clamp,
  type FloatingText,
  type Particle,
  roundRectPath,
  spawnFloatingText,
  spawnParticles,
  updateAndDrawFloatingTexts,
  updateAndDrawParticles,
} from '../engine/drawHelpers';
import type { ArcadeScene } from '../engine/types';

interface HoleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MovingBumper {
  x: number;
  y: number;
  w: number;
  h: number;
  minY: number;
  maxY: number;
  vy: number;
}

interface GolfHoleDef {
  name: string;
  par: number;
  teeX: number;
  teeY: number;
  cupX: number;
  cupY: number;
  walls: HoleRect[];
  sand: HoleRect[];
  water: HoleRect[];
  bumpers: MovingBumper[];
}

const COURSE_HOLES: GolfHoleDef[] = [
  {
    name: 'Hole 1 · Sunny Fairway',
    par: 2,
    teeX: 110,
    teeY: 225,
    cupX: 590,
    cupY: 225,
    walls: [{ x: 320, y: 120, w: 28, h: 120 }],
    sand: [{ x: 390, y: 270, w: 110, h: 70 }],
    water: [],
    bumpers: [],
  },
  {
    name: 'Hole 2 · Sand Bend',
    par: 3,
    teeX: 105,
    teeY: 345,
    cupX: 595,
    cupY: 110,
    walls: [
      { x: 250, y: 200, w: 24, h: 195 },
      { x: 430, y: 55, w: 24, h: 190 },
    ],
    sand: [{ x: 300, y: 110, w: 95, h: 80 }],
    water: [],
    bumpers: [],
  },
  {
    name: 'Hole 3 · Blue Pond',
    par: 3,
    teeX: 100,
    teeY: 225,
    cupX: 600,
    cupY: 225,
    walls: [],
    sand: [],
    water: [{ x: 280, y: 145, w: 150, h: 160 }],
    bumpers: [{ x: 480, y: 120, w: 20, h: 72, minY: 66, maxY: 310, vy: 95 }],
  },
  {
    name: 'Hole 4 · Twin Gates',
    par: 3,
    teeX: 98,
    teeY: 120,
    cupX: 600,
    cupY: 330,
    walls: [{ x: 340, y: 55, w: 26, h: 150 }],
    sand: [{ x: 185, y: 265, w: 115, h: 85 }],
    water: [{ x: 455, y: 60, w: 95, h: 115 }],
    bumpers: [{ x: 342, y: 240, w: 22, h: 68, minY: 215, maxY: 325, vy: 82 }],
  },
  {
    name: 'Hole 5 · Championship Green',
    par: 4,
    teeX: 95,
    teeY: 350,
    cupX: 608,
    cupY: 105,
    walls: [
      { x: 220, y: 165, w: 24, h: 230 },
      { x: 465, y: 55, w: 24, h: 215 },
    ],
    sand: [{ x: 285, y: 280, w: 125, h: 72 }],
    water: [{ x: 295, y: 60, w: 115, h: 92 }],
    bumpers: [{ x: 530, y: 200, w: 20, h: 66, minY: 80, maxY: 310, vy: 115 }],
  },
];

const FIELD_PAD = 44;

export function createMiniGolfScene(): ArcadeScene {
  let width = 700;
  let height = 450;
  let holeIndex = 0;
  let strokesThisHole = 0;
  let totalStrokes = 0;
  let score = 0;
  let elapsedMs = 0;

  let bx = 110;
  let by = 225;
  let lastSafeX = 110;
  let lastSafeY = 225;
  let bvx = 0;
  let bvy = 0;
  let aiming = false;
  let dragX = 0;
  let dragY = 0;
  let sinkPause = 0;
  let activeBumpers: MovingBumper[] = [];
  let particles: Particle[] = [];
  let texts: FloatingText[] = [];

  const loadHole = (idx: number) => {
    holeIndex = idx;
    const h = COURSE_HOLES[idx];
    strokesThisHole = 0;
    bx = h.teeX;
    by = h.teeY;
    lastSafeX = h.teeX;
    lastSafeY = h.teeY;
    bvx = 0;
    bvy = 0;
    aiming = false;
    sinkPause = 0;
    activeBumpers = h.bumpers.map((b) => ({ ...b }));
  };

  const reflectBox = (rect: HoleRect) => {
    const r = 10;
    const cx = clamp(bx, rect.x, rect.x + rect.w);
    const cy = clamp(by, rect.y, rect.y + rect.h);
    const dx = bx - cx;
    const dy = by - cy;
    const distSq = dx * dx + dy * dy;
    if (distSq < r * r) {
      const dist = Math.sqrt(distSq) || 0.001;
      const nx = dx / dist;
      const ny = dy / dist;
      bx = cx + nx * r;
      by = cy + ny * r;
      const dot = bvx * nx + bvy * ny;
      if (dot < 0) {
        bvx = (bvx - 2 * dot * nx) * 0.84;
        bvy = (bvy - 2 * dot * ny) * 0.84;
      }
    }
  };

  return {
    id: 'mini_golf',
    controlMode: 'flick_aim',
    logicalWidth: 700,
    logicalHeight: 450,
    init(w, h) {
      width = w;
      height = h;
      totalStrokes = 0;
      score = 0;
      elapsedMs = 0;
      particles = [];
      texts = [];
      loadHole(0);
    },
    update(dt, input, callbacks) {
      elapsedMs += dt * 1000;
      const hole = COURSE_HOLES[holeIndex];

      // Update moving bumpers
      for (const b of activeBumpers) {
        b.y += b.vy * dt;
        if (b.y < b.minY) {
          b.y = b.minY;
          b.vy = Math.abs(b.vy);
        } else if (b.y > b.maxY) {
          b.y = b.maxY;
          b.vy = -Math.abs(b.vy);
        }
      }

      if (sinkPause > 0) {
        sinkPause -= dt;
        if (sinkPause <= 0) {
          if (holeIndex + 1 >= COURSE_HOLES.length) {
            callbacks.onGameOver({
              score: Math.round(score),
              durationMs: Math.round(elapsedMs),
              summaryText: `Finished all 5 Mini Golf holes in ${totalStrokes} total strokes!`,
              stats: [
                { label: 'Total Strokes', value: `${totalStrokes}` },
                { label: 'Course Score', value: `${Math.round(score)}` },
              ],
            });
            return;
          }
          loadHole(holeIndex + 1);
        }
        return;
      }

      const speed = Math.hypot(bvx, bvy);
      const isStopped = speed < 14;

      if (isStopped) {
        bvx = 0;
        bvy = 0;
        if (input.pointerJustDown) {
          aiming = true;
          dragX = input.pointerX;
          dragY = input.pointerY;
        }
        if (aiming && input.pointerDown) {
          dragX = input.pointerX;
          dragY = input.pointerY;
        }
        if (aiming && input.pointerJustUp) {
          aiming = false;
          // Drag back slingshot putt
          const pullX = bx - dragX;
          const pullY = by - dragY;
          const pullMag = Math.hypot(pullX, pullY);
          if (pullMag > 14) {
            const power = clamp(pullMag * 4.2, 120, 680);
            lastSafeX = bx;
            lastSafeY = by;
            bvx = (pullX / pullMag) * power;
            bvy = (pullY / pullMag) * power;
            strokesThisHole += 1;
            totalStrokes += 1;
          }
        }
      } else {
        bx += bvx * dt;
        by += bvy * dt;

        // Check sand trap friction
        const inSand = hole.sand.some(
          (s) => bx >= s.x && bx <= s.x + s.w && by >= s.y && by <= s.y + s.h
        );
        const drag = inSand ? 0.045 : 0.28;
        bvx *= Math.pow(drag, dt);
        bvy *= Math.pow(drag, dt);

        // Outer course boundary walls
        if (bx < FIELD_PAD + 10) {
          bx = FIELD_PAD + 10;
          bvx = Math.abs(bvx) * 0.84;
        } else if (bx > width - FIELD_PAD - 10) {
          bx = width - FIELD_PAD - 10;
          bvx = -Math.abs(bvx) * 0.84;
        }
        if (by < FIELD_PAD + 10) {
          by = FIELD_PAD + 10;
          bvy = Math.abs(bvy) * 0.84;
        } else if (by > height - FIELD_PAD - 10) {
          by = height - FIELD_PAD - 10;
          bvy = -Math.abs(bvy) * 0.84;
        }

        // Static walls & moving bumpers
        for (const wRect of hole.walls) reflectBox(wRect);
        for (const bump of activeBumpers) reflectBox(bump);

        // Water hazard reset +1 stroke penalty
        const inWater = hole.water.some(
          (w) => bx >= w.x && bx <= w.x + w.w && by >= w.y && by <= w.y + w.h
        );
        if (inWater) {
          spawnParticles(particles, bx, by, '#7DD3FC', 14, 160, 40);
          spawnFloatingText(texts, bx, by - 16, 'SPLASH! +1', '#38BDF8');
          bx = lastSafeX;
          by = lastSafeY;
          bvx = 0;
          bvy = 0;
          strokesThisHole += 1;
          totalStrokes += 1;
        }

        // Check cup sink!
        const distToCup = Math.hypot(bx - hole.cupX, by - hole.cupY);
        if (distToCup < 18 && Math.hypot(bvx, bvy) < 420) {
          bx = hole.cupX;
          by = hole.cupY;
          bvx = 0;
          bvy = 0;
          sinkPause = 1.15;
          const parDiff = strokesThisHole - hole.par;
          const holePts = clamp(240 - parDiff * 50, 60, 400);
          score += holePts;
          const callout =
            strokesThisHole === 1
              ? 'HOLE IN ONE!'
              : parDiff < 0
                ? 'BIRDIE!'
                : parDiff === 0
                  ? 'PAR!'
                  : 'SUNK!';
          spawnParticles(particles, hole.cupX, hole.cupY, '#38BDF8', 22, 200, 120);
          spawnFloatingText(texts, hole.cupX, hole.cupY - 26, `${callout} +${holePts}`, '#38BDF8');
        }
      }

      callbacks.onHud({
        score: Math.round(score),
        secondaryLabel: `Hole ${holeIndex + 1}/5`,
        secondaryValue: `Strokes: ${strokesThisHole} (Par ${hole.par})`,
        badgeText: hole.name,
      });
    },
    render(ctx) {
      const hole = COURSE_HOLES[holeIndex];

      // Wooden border outer frame
      ctx.fillStyle = '#0F766E';
      ctx.fillRect(0, 0, width, height);

      // Fairway green turf
      roundRectPath(ctx, FIELD_PAD, FIELD_PAD, width - FIELD_PAD * 2, height - FIELD_PAD * 2, 16);
      ctx.fillStyle = '#22C55E';
      ctx.fill();
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = 10;
      ctx.stroke();

      // Subtle mown turf stripes
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (let x = FIELD_PAD + 16; x < width - FIELD_PAD - 20; x += 68) {
        ctx.fillRect(x, FIELD_PAD + 5, 34, height - FIELD_PAD * 2 - 10);
      }

      // Sand traps
      for (const s of hole.sand) {
        roundRectPath(ctx, s.x, s.y, s.w, s.h, 24);
        ctx.fillStyle = '#FDE68A';
        ctx.fill();
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      // Water hazards
      for (const w of hole.water) {
        roundRectPath(ctx, w.x, w.y, w.w, w.h, 22);
        ctx.fillStyle = '#0EA5E9';
        ctx.fill();
        ctx.strokeStyle = '#0369A1';
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      // Wooden barrier walls
      for (const w of hole.walls) {
        roundRectPath(ctx, w.x, w.y, w.w, w.h, 6);
        ctx.fillStyle = '#B45309';
        ctx.fill();
        ctx.strokeStyle = '#451A03';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      // Moving bumpers
      for (const b of activeBumpers) {
        roundRectPath(ctx, b.x, b.y, b.w, b.h, 8);
        ctx.fillStyle = '#EC4899';
        ctx.fill();
        ctx.strokeStyle = '#831843';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      // Cup & flag
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(hole.cupX, hole.cupY, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Flagpole
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hole.cupX, hole.cupY);
      ctx.lineTo(hole.cupX, hole.cupY - 46);
      ctx.stroke();
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.moveTo(hole.cupX, hole.cupY - 46);
      ctx.lineTo(hole.cupX + 24, hole.cupY - 36);
      ctx.lineTo(hole.cupX, hole.cupY - 26);
      ctx.closePath();
      ctx.fill();

      // Drag-back putting guide line
      if (aiming) {
        const pullX = bx - dragX;
        const pullY = by - dragY;
        const mag = Math.min(160, Math.hypot(pullX, pullY));
        if (mag > 14) {
          const ux = pullX / Math.hypot(pullX, pullY);
          const uy = pullY / Math.hypot(pullX, pullY);
          ctx.strokeStyle = 'rgba(255,255,255,0.88)';
          ctx.lineWidth = 3;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + ux * mag, by + uy * mag);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Golf ball
      ctx.fillStyle = 'rgba(15,23,42,0.28)';
      ctx.beginPath();
      ctx.arc(bx + 2, by + 3, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(bx, by, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (holeIndex === 0 && strokesThisHole === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.font = '700 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Drag back from the ball to aim your putt, then release!', width / 2, height - 15);
      }

      updateAndDrawParticles(ctx, particles, 0.016);
      updateAndDrawFloatingTexts(ctx, texts, 0.016);
    },
  };
}
