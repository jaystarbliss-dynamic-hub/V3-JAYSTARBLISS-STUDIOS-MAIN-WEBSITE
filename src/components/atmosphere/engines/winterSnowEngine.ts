import type { TrackedSurface } from '../domSurfaceRegistry';
import {
  computeSnowmanHeight,
  growSnowballRadiusFromSnowMass,
  isStackTopTooLarge,
  MAX_ACTIVE_SNOWBALLS,
  MAX_SNOWBALL_RADIUS,
  resolveFallingSnowballSnowmanImpact,
  resolveSnowballStackDrop,
  shouldTriggerShelfOverflow,
  type SnowballBody,
  type SnowmanBody,
} from './winterSnowPhysics';

export interface WinterDocCanvasLayer {
  ctx: CanvasRenderingContext2D;
  originY: number;
  height: number;
  scrollY: number;
  scrollX: number;
}

interface MatteFlake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  depth: number;
  phase: number;
  swayFreq: number;
  alpha: number;
  spriteIdx: number;
}

interface AvalancheClump {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass: number;
  sourceSurfaceId: string | null;
  alpha: number;
}

interface PowderPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
}

interface SettlingHeapAnim {
  x: number;
  baseY: number;
  surfaceId: string | null;
  shelfYOffset: number;
  startHeight: number;
  targetWidth: number;
  targetHeight: number;
  progress: number;
}

interface FloatingStackHint {
  x: number;
  y: number;
  text: string;
  age: number;
  duration: number;
}

interface ShelfBins {
  /** Snow depth in px per column */
  bins: number[];
  /** Stored Y offsets per column (relative to surface.top; -1 means air gap) */
  yOffsets: number[];
}

const SCARF_PALETTES = [
  { main: '#991B1B', shadow: '#6B1111', stripe: '#F8FAFC', accent: '#DC2626' }, // Classic cranberry knit
  { main: '#166534', shadow: '#0F4423', stripe: '#F1F5F9', accent: '#15803D' }, // Winter pine knit
  { main: '#1E3A8A', shadow: '#172554', stripe: '#E0F2FE', accent: '#2563EB' }, // Deep frost-navy knit
];

/**
 * Natural Matte Canvas 2D Winter Snow, Organic Packed-Snowballs, Realistic Snowmen & Snow-Heap Engine.
 * - Pre-baked matte non-glowing snowflakes & bumpy hand-packed organic snowball textures (never sterile smooth circles).
 * - Strict, gentle incremental snowball growth strictly proportional to real snow touched.
 * - Realistic snowmen with settled snow tiers, ambient-occlusion contact shadows, textured root-ridged carrot nose,
 *   natural coal/pebble features, weathered twig arms, and a knitted winter scarf once they reach 3 tiers.
 * - Overloaded/smashed snowmen slump directly into a sculpted heap of snow (never exploding into bouncing snowballs).
 */
export class WinterSnowEngine {
  private flakes: MatteFlake[] = [];
  private snowballs: SnowballBody[] = [];
  private snowmen: SnowmanBody[] = [];
  private avalancheClumps: AvalancheClump[] = [];
  private puffs: PowderPuff[] = [];
  private settlingHeaps: SettlingHeapAnim[] = [];
  private stackHints: FloatingStackHint[] = [];
  private shelfAccumulation = new Map<string, ShelfBins>();
  private bottomDrift: number[] = [];
  private driftCols = 44;

  private width = 1280;
  private height = 800;
  private time = 0;
  private nextEntityId = 1;
  private lastScrollY = typeof window !== 'undefined' ? window.scrollY || 0 : 0;

  // Passive hover sweeping & continuous single-snowball rolling state
  private pointerX = -999;
  private pointerY = -999;
  private pointerVx = 0;
  private pointerVy = 0;
  private sweepCarryMass = 0;
  private sweepCarryDir = 1;
  private sweepCooldown = 0;
  private activeRollBallId: number | null = null;
  private touchSwipeBoostTimer = 0;

  // Selective click-drag state for BOTH snowballs AND snowmen
  private draggedBallId: number | null = null;
  private draggedSnowmanId: number | null = null;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private hoveredBallId: number | null = null;
  private hoveredSnowmanId: number | null = null;
  private dropTargetHighlight: { x: number; y: number; r: number; willCollapse: boolean } | null = null;

  // Pre-baked matte snow sprites + 3 distinct organic hand-packed snowball variants
  private flakeSprites: HTMLCanvasElement[] = [];
  private snowballSprites: HTMLCanvasElement[] = [];

  constructor() {
    this.buildSprites();
  }

  private buildOrganicSnowballSprite(seed: number): HTMLCanvasElement {
    const dim = 96;
    const half = dim / 2;
    const baseR = 41.5;
    const sb = document.createElement('canvas');
    sb.width = dim;
    sb.height = dim;
    const sctx = sb.getContext('2d');
    if (!sctx) return sb;

    // Build an organic, bumpy hand-packed contour (NOT a sterile geometric perfect circle!)
    const steps = 42;
    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < steps; i += 1) {
      const a = (i / steps) * Math.PI * 2;
      const bump =
        Math.sin(a * 3 + seed * 1.7) * 1.65 +
        Math.cos(a * 5 - seed * 2.3) * 1.15 +
        Math.sin(a * 9 + seed * 0.9) * 0.68 +
        Math.cos(a * 13 + seed * 3.1) * 0.42;
      const r = baseR + bump;
      points.push({
        x: half + Math.cos(a) * r,
        y: half + Math.sin(a) * r,
      });
    }

    const traceOrganicPath = () => {
      sctx.beginPath();
      for (let i = 0; i < steps; i += 1) {
        const curr = points[i];
        const next = points[(i + 1) % steps];
        const midX = (curr.x + next.x) * 0.5;
        const midY = (curr.y + next.y) * 0.5;
        if (i === 0) {
          const prev = points[steps - 1];
          sctx.moveTo((prev.x + curr.x) * 0.5, (prev.y + curr.y) * 0.5);
        }
        sctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
      }
      sctx.closePath();
    };

    sctx.save();
    traceOrganicPath();
    sctx.clip();

    // Matte natural winter overcast directional lighting (cool sky-lit top-left, muted slate-blue underside)
    const grad = sctx.createRadialGradient(half - 12, half - 14, 5, half + 3, half + 5, 48);
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(0.46, '#F2F6FB');
    grad.addColorStop(0.76, '#D4E1F0');
    grad.addColorStop(0.94, '#AEBFD4');
    grad.addColorStop(1, '#8FA5BF');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, dim, dim);

    // Subtle hand-packed snow indentations, shadow pockets & coarse matte snow grain
    for (let i = 0; i < 68; i += 1) {
      const ang = ((i * 2.39996 + seed * 1.1) % (Math.PI * 2));
      const dist = 5 + ((i * 13 + seed * 7) % 34);
      const sx = half + Math.cos(ang) * dist;
      const sy = half + Math.sin(ang) * dist;
      const isHighlight = (i + seed) % 3 === 0;
      const rad = 1.1 + ((i + seed) % 4) * 0.65;
      sctx.fillStyle = isHighlight
        ? 'rgba(255, 255, 255, 0.65)'
        : i % 2 === 0
          ? 'rgba(138, 162, 192, 0.28)'
          : 'rgba(182, 200, 222, 0.34)';
      sctx.beginPath();
      sctx.ellipse(sx, sy, rad * 1.25, rad * 0.88, ang, 0, Math.PI * 2);
      sctx.fill();
    }

    // Fine granular frost flecks along the packed surface
    for (let i = 0; i < 42; i += 1) {
      const ang = ((i * 1.91 + seed * 2.7) % (Math.PI * 2));
      const dist = 8 + ((i * 17 + seed * 5) % 31);
      const sx = half + Math.cos(ang) * dist;
      const sy = half + Math.sin(ang) * dist;
      sctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.82)' : 'rgba(125,148,176,0.22)';
      sctx.fillRect(sx, sy, 1.5, 1.5);
    }

    // Subtle rim shading so the organic bumpy edge reads naturally against white & dark backgrounds
    traceOrganicPath();
    sctx.strokeStyle = 'rgba(128, 152, 182, 0.35)';
    sctx.lineWidth = 1.6;
    sctx.stroke();

    sctx.restore();
    return sb;
  }

  private buildSprites(): void {
    if (typeof document === 'undefined') return;

    const makeMatteFlake = (dim: number, draw: (g: CanvasRenderingContext2D, half: number) => void) => {
      const c = document.createElement('canvas');
      c.width = dim;
      c.height = dim;
      const g = c.getContext('2d');
      if (g) draw(g, dim / 2);
      return c;
    };

    const s0 = makeMatteFlake(10, (g, h) => {
      g.fillStyle = '#F4F7FB';
      g.beginPath();
      g.arc(h, h, 2.8, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(203, 213, 225, 0.72)';
      g.beginPath();
      g.arc(h + 0.5, h + 0.6, 2.2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#FFFFFF';
      g.beginPath();
      g.arc(h - 0.3, h - 0.4, 2.1, 0, Math.PI * 2);
      g.fill();
    });

    const s1 = makeMatteFlake(14, (g, h) => {
      const dots = [
        { dx: -1.4, dy: -0.6, r: 2.6, col: '#E2E8F0' },
        { dx: 1.5, dy: 0.9, r: 2.4, col: '#CBD5E1' },
        { dx: -0.4, dy: 1.3, r: 2.3, col: '#E8EFF7' },
        { dx: 0.4, dy: -1.2, r: 2.6, col: '#F8FAFC' },
        { dx: -0.2, dy: -0.2, r: 2.5, col: '#FFFFFF' },
      ];
      for (const d of dots) {
        g.fillStyle = d.col;
        g.beginPath();
        g.arc(h + d.dx, h + d.dy, d.r, 0, Math.PI * 2);
        g.fill();
      }
    });

    const s2 = makeMatteFlake(18, (g, h) => {
      const dots = [
        { dx: 0.5, dy: 1.4, r: 3.4, col: '#CBD5E1' },
        { dx: -2.2, dy: 0.8, r: 3.1, col: '#DCE6F2' },
        { dx: 2.3, dy: 0.2, r: 2.9, col: '#E2EBF6' },
        { dx: -1.3, dy: -1.8, r: 3.1, col: '#F1F5F9' },
        { dx: 1.2, dy: -1.4, r: 2.8, col: '#F8FAFC' },
        { dx: -0.2, dy: -0.4, r: 3.2, col: '#FFFFFF' },
      ];
      for (const d of dots) {
        g.fillStyle = d.col;
        g.beginPath();
        g.arc(h + d.dx, h + d.dy, d.r, 0, Math.PI * 2);
        g.fill();
      }
    });

    const s3 = makeMatteFlake(18, (g, h) => {
      g.strokeStyle = '#E2EBF6';
      g.lineWidth = 1.6;
      g.lineCap = 'round';
      for (let k = 0; k < 3; k += 1) {
        const a = (k * Math.PI) / 3;
        g.beginPath();
        g.moveTo(h - Math.cos(a) * 5.2, h - Math.sin(a) * 5.2);
        g.lineTo(h + Math.cos(a) * 5.2, h + Math.sin(a) * 5.2);
        g.stroke();
      }
      g.fillStyle = '#FFFFFF';
      g.beginPath();
      g.arc(h, h, 2.7, 0, Math.PI * 2);
      g.fill();
    });

    this.flakeSprites = [s0, s1, s2, s3];
    this.snowballSprites = [
      this.buildOrganicSnowballSprite(1),
      this.buildOrganicSnowballSprite(2),
      this.buildOrganicSnowballSprite(3),
    ];
  }

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
    this.driftCols = Math.max(24, Math.min(64, Math.round(this.width / 22)));
    if (this.bottomDrift.length !== this.driftCols) {
      this.bottomDrift = new Array(this.driftCols).fill(4);
    }
  }

  private getFloorYAt(x: number): number {
    if (this.bottomDrift.length === 0) return this.height - 4;
    const col = Math.min(this.driftCols - 1, Math.max(0, Math.floor((x / this.width) * this.driftCols)));
    return this.height - Math.max(4, (this.bottomDrift[col] || 4) * 0.6);
  }

  private findSnowballAt(x: number, y: number, extraPadding = 6): SnowballBody | null {
    for (let i = this.snowballs.length - 1; i >= 0; i -= 1) {
      const b = this.snowballs[i];
      if (b.y + b.radius < -60 || b.y - b.radius > this.height + 60) continue;
      if (Math.hypot(x - b.x, y - b.y) <= b.radius + extraPadding) {
        return b;
      }
    }
    return null;
  }

  private findSnowmanAt(x: number, y: number, extraPadding = 8): SnowmanBody | null {
    for (let i = this.snowmen.length - 1; i >= 0; i -= 1) {
      const sm = this.snowmen[i];
      const totalH = computeSnowmanHeight(sm.tierRadii);
      if (sm.baseY < -60 || sm.baseY - totalH > this.height + 60) continue;

      let cursorY = sm.baseY;
      for (let t = 0; t < sm.tierRadii.length; t += 1) {
        const r = sm.tierRadii[t];
        const cy = t === 0 ? cursorY - r * 0.94 : cursorY - r * 0.66;
        if (Math.hypot(x - sm.x, y - cy) <= r + extraPadding) {
          return sm;
        }
        cursorY = cy - r * 0.84;
      }
    }
    return null;
  }

  onPointerMove(x: number, y: number, vx: number, vy: number): void {
    this.pointerX = x;
    this.pointerY = y;
    this.pointerVx = vx;
    this.pointerVy = vy;

    if (this.draggedBallId !== null) {
      const ball = this.snowballs.find((b) => b.id === this.draggedBallId);
      if (ball) {
        ball.x = Math.max(ball.radius + 4, Math.min(this.width - ball.radius - 4, x + this.dragOffsetX));
        ball.y = Math.max(ball.radius + 4, Math.min(this.height - ball.radius - 4, y + this.dragOffsetY));
        ball.vx = vx * 0.22;
        ball.vy = vy * 0.22;
        ball.surfaceId = null;
        this.updateDropHighlight(ball);
      }
      return;
    }

    if (this.draggedSnowmanId !== null) {
      const sm = this.snowmen.find((s) => s.id === this.draggedSnowmanId);
      if (sm) {
        const baseR = sm.tierRadii[0] || 14;
        const totalH = computeSnowmanHeight(sm.tierRadii);
        sm.x = Math.max(baseR + 6, Math.min(this.width - baseR - 6, x + this.dragOffsetX));
        sm.baseY = Math.max(totalH + 6, Math.min(this.height - 4, y + this.dragOffsetY));
        sm.vx = Math.max(-160, Math.min(160, vx * 0.16));
        sm.vy = Math.max(-140, Math.min(140, vy * 0.16));
        sm.surfaceId = null;
      }
      return;
    }

    const hitBall = this.findSnowballAt(x, y, 8);
    this.hoveredBallId = hitBall ? hitBall.id : null;
    if (hitBall) {
      this.hoveredSnowmanId = null;
    } else {
      const hitMan = this.findSnowmanAt(x, y, 8);
      this.hoveredSnowmanId = hitMan ? hitMan.id : null;
    }
  }

  isHoveringGrabbableSnowball(): boolean {
    return (
      this.hoveredBallId !== null ||
      this.hoveredSnowmanId !== null ||
      this.draggedBallId !== null ||
      this.draggedSnowmanId !== null
    );
  }

  isDraggingSnowball(): boolean {
    return this.draggedBallId !== null || this.draggedSnowmanId !== null;
  }

  hitTestGrabbable(x: number, y: number, extraPadding = 16): boolean {
    return (
      this.findSnowballAt(x, y, extraPadding) !== null ||
      this.findSnowmanAt(x, y, extraPadding) !== null
    );
  }

  /**
   * Dedicated mobile touch horizontal swipe gesture: sweeps snow and rolls snowballs
   * smoothly in the exact left/right direction of the user's finger.
   */
  onTouchSwipeRoll(x: number, y: number, vx: number, vy: number): void {
    this.pointerX = x;
    this.pointerY = y;
    this.pointerVx = Math.max(-420, Math.min(420, vx));
    this.pointerVy = Math.max(-180, Math.min(180, vy));
    this.touchSwipeBoostTimer = 0.24;
  }

  onPointerDown(x: number, y: number, hitPadding = 8): boolean {
    const ball = this.findSnowballAt(x, y, hitPadding);
    if (ball) {
      this.draggedBallId = ball.id;
      this.draggedSnowmanId = null;
      this.hoveredBallId = ball.id;
      this.activeRollBallId = null;
      ball.isDragged = true;
      ball.surfaceId = null;
      ball.vx = 0;
      ball.vy = 0;
      this.dragOffsetX = ball.x - x;
      this.dragOffsetY = ball.y - y;
      this.updateDropHighlight(ball);
      return true;
    }

    const sm = this.findSnowmanAt(x, y, hitPadding);
    if (sm) {
      this.draggedSnowmanId = sm.id;
      this.draggedBallId = null;
      this.hoveredSnowmanId = sm.id;
      this.activeRollBallId = null;
      sm.isDragged = true;
      sm.surfaceId = null;
      sm.vx = 0;
      sm.vy = 0;
      sm.smilePulse = 1.1;
      this.dragOffsetX = sm.x - x;
      this.dragOffsetY = sm.baseY - y;
      return true;
    }

    return false;
  }

  onPointerUp(): void {
    if (this.draggedSnowmanId !== null) {
      const sm = this.snowmen.find((s) => s.id === this.draggedSnowmanId);
      this.draggedSnowmanId = null;
      if (sm) {
        sm.isDragged = false;
        const floorY = this.getFloorYAt(sm.x);
        if (sm.baseY >= floorY - 14) {
          sm.baseY = floorY;
          sm.vy = 0;
          sm.vx = 0;
          sm.surfaceId = null;
          this.spawnPowderPuffs(sm.x, floorY - 2, 6);
        } else {
          sm.vy = Math.max(sm.vy ?? 0, 28);
        }
      }
      return;
    }

    if (this.draggedBallId === null) return;
    const ballIdx = this.snowballs.findIndex((b) => b.id === this.draggedBallId);
    this.draggedBallId = null;
    this.dropTargetHighlight = null;

    if (ballIdx < 0) return;
    const ball = this.snowballs[ballIdx];
    ball.isDragged = false;

    const visibleBalls = this.snowballs.filter(
      (b) => b.id !== ball.id && b.y >= -100 && b.y <= this.height + 100
    );
    const visibleSnowmen = this.snowmen.filter(
      (sm) => !sm.isDragged && sm.baseY >= -120 && sm.baseY <= this.height + 160
    );

    const outcome = resolveSnowballStackDrop({
      droppedBall: ball,
      otherBalls: visibleBalls,
      snowmen: visibleSnowmen,
      nextSnowmanId: this.nextEntityId,
    });

    if (outcome.kind === 'created_snowman') {
      this.nextEntityId += 1;
      this.snowmen.push(outcome.snowman);
      this.spawnPowderPuffs(outcome.snowman.x, outcome.snowman.baseY - 14, 10);
      this.snowballs = this.snowballs.filter(
        (b) => b.id !== ball.id && b.id !== outcome.consumedTargetBallId
      );
      return;
    }

    if (outcome.kind === 'upgraded_snowman') {
      const target = this.snowmen.find((sm) => sm.id === outcome.snowmanId);
      if (target) {
        target.tiers = outcome.nextTiers;
        target.tierRadii = outcome.nextTierRadii;
        target.smilePulse = 1.4;
        this.spawnPowderPuffs(target.x, target.baseY - computeSnowmanHeight(target.tierRadii), 12);
      }
      this.snowballs = this.snowballs.filter((b) => b.id !== ball.id);
      return;
    }

    if (outcome.kind === 'collapsed_snowman') {
      const smIdx = this.snowmen.findIndex((sm) => sm.id === outcome.snowmanId);
      if (smIdx >= 0) {
        const sm = this.snowmen[smIdx];
        this.snowmen.splice(smIdx, 1);
        this.triggerSnowmanCollapseIntoHeap(sm, ball);
        if (outcome.reason === 'top_heavier_than_below') {
          this.spawnStackHint(sm.x, sm.baseY - 34, 'Too big on top! Stack smaller snowballs above');
        }
      }
      this.snowballs = this.snowballs.filter((b) => b.id !== ball.id);
      return;
    }

    if (outcome.kind === 'collapsed_ball_stack') {
      this.triggerBallStackCollapseIntoHeap(
        outcome.collapseOriginX,
        outcome.collapseBaseY,
        outcome.surfaceId,
        outcome.shelfYOffset,
        outcome.targetRadius,
        ball
      );
      this.spawnStackHint(
        outcome.collapseOriginX,
        outcome.collapseBaseY - outcome.targetRadius * 2 - 14,
        'Too big on top! Put a smaller snowball on a bigger base'
      );
      this.snowballs = this.snowballs.filter(
        (b) => b.id !== ball.id && b.id !== outcome.consumedTargetBallId
      );
      return;
    }

    ball.vy = Math.max(ball.vy, 35);
  }

  private spawnStackHint(x: number, y: number, text: string): void {
    const clampedX = Math.max(135, Math.min(this.width - 135, x));
    const clampedY = Math.max(48, Math.min(this.height - 40, y));
    this.stackHints.push({
      x: clampedX,
      y: clampedY,
      text,
      age: 0,
      duration: 2.4,
    });
    if (this.stackHints.length > 3) {
      this.stackHints.shift();
    }
  }

  private updateDropHighlight(dragged: SnowballBody): void {
    this.dropTargetHighlight = null;
    for (const sm of this.snowmen) {
      if (sm.isDragged || sm.baseY < -120 || sm.baseY > this.height + 160) continue;
      const h = computeSnowmanHeight(sm.tierRadii);
      const hitX = Math.max(26, (sm.tierRadii[0] || 14) * 1.6 + dragged.radius);
      const topY = sm.baseY - h;
      if (
        Math.abs(dragged.x - sm.x) <= hitX &&
        dragged.y >= topY - dragged.radius * 2.2 &&
        dragged.y <= sm.baseY + 12
      ) {
        this.dropTargetHighlight = {
          x: sm.x,
          y: topY,
          r: (sm.tierRadii[sm.tierRadii.length - 1] || 10) + 8,
          willCollapse: sm.tiers >= 3 || isStackTopTooLarge(dragged.radius, sm.tierRadii),
        };
        return;
      }
    }
    for (const other of this.snowballs) {
      if (other.id === dragged.id) continue;
      if (other.y < -100 || other.y > this.height + 100) continue;
      if (Math.hypot(dragged.x - other.x, dragged.y - other.y) <= (dragged.radius + other.radius) * 1.65 + 10) {
        this.dropTargetHighlight = {
          x: other.x,
          y: other.y,
          r: other.radius + 7,
          willCollapse: isStackTopTooLarge(dragged.radius, [other.radius]),
        };
        return;
      }
    }
  }

  /**
   * Collapses an overloaded or smashed snowman straight down into a realistic HEAP OF SNOW
   * (with soft settling powder mist — NEVER scattering into bouncing snowballs!).
   */
  private triggerSnowmanCollapseIntoHeap(
    sm: SnowmanBody,
    extraBall: SnowballBody,
    surfaceById?: Map<string, TrackedSurface>
  ): void {
    const totalH = computeSnowmanHeight(sm.tierRadii);
    const baseR = sm.tierRadii[0] || 16;
    const totalSnowVolume =
      sm.tierRadii.reduce((acc, r) => acc + r * 0.48, 0) + extraBall.radius * 0.45;

    // Soft matte powder dust rising as the snowman slumps into a snow mound
    for (let i = 0; i < 24 && this.puffs.length < 115; i += 1) {
      const spreadX = (Math.random() - 0.5) * Math.max(44, baseR * 3.1);
      const puffY = sm.baseY - Math.random() * Math.min(totalH * 0.72, 46);
      this.puffs.push({
        x: sm.x + spreadX * 0.65,
        y: puffY,
        vx: spreadX * 1.05,
        vy: -14 - Math.random() * 34,
        size: 3.5 + Math.random() * 4.5,
        alpha: 0.82,
      });
    }

    // Visual slump animation settling smoothly into the new snow heap
    this.settlingHeaps.push({
      x: sm.x,
      baseY: sm.baseY,
      surfaceId: sm.surfaceId,
      shelfYOffset: sm.shelfYOffset,
      startHeight: Math.min(72, totalH * 0.62),
      targetWidth: Math.min(128, Math.max(46, baseR * 2.9 + extraBall.radius * 0.7)),
      targetHeight: Math.min(34, Math.max(14, totalSnowVolume * 0.52)),
      progress: 0,
    });

    // Deposit real snow heap directly into the host box/button/heading OR the bottom snowbank!
    const host = sm.surfaceId && surfaceById ? surfaceById.get(sm.surfaceId) : undefined;
    if (host) {
      const shelfList = this.getOrCreateShelvesForSurface(host);
      const primary = shelfList[0]?.data;
      if (primary) {
        const colCount = primary.bins.length;
        const centerCol = Math.min(
          colCount - 1,
          Math.max(0, Math.floor(((sm.x - host.left) / host.width) * colCount))
        );
        const span = Math.max(2, Math.min(6, Math.round((baseR * 2.2) / Math.max(8, host.width / colCount))));
        for (let dc = -span; dc <= span; dc += 1) {
          const c = centerCol + dc;
          if (c < 0 || c >= colCount || primary.yOffsets[c] < 0) continue;
          const bell = Math.cos((dc / (span + 1)) * (Math.PI * 0.5));
          primary.bins[c] = Math.min(26, primary.bins[c] + bell * Math.min(16, totalSnowVolume * 0.38));
        }
        return;
      }
    }

    // Deposit a rich, sculpted bell-shaped snow heap into the bottom snowbank
    if (this.bottomDrift.length > 0) {
      const centerCol = Math.min(
        this.driftCols - 1,
        Math.max(0, Math.floor((sm.x / this.width) * this.driftCols))
      );
      const span = Math.max(3, Math.min(6, Math.round(baseR / 7) + 2));
      for (let dc = -span; dc <= span; dc += 1) {
        const c = centerCol + dc;
        if (c < 0 || c >= this.driftCols) continue;
        const bell = Math.cos((dc / (span + 1)) * (Math.PI * 0.5));
        const moundGain = bell * bell * Math.min(28, Math.max(12, totalSnowVolume * 0.52));
        this.bottomDrift[c] = Math.min(54, (this.bottomDrift[c] || 4) + moundGain);
      }
    }
  }

  /**
   * Collapses an improperly stacked pair of snowballs (bigger ball dropped onto smaller base)
   * directly into a realistic sculpted heap of snow.
   */
  private triggerBallStackCollapseIntoHeap(
    x: number,
    baseY: number,
    surfaceId: string | null,
    shelfYOffset: number,
    baseRadius: number,
    droppedBall: SnowballBody
  ): void {
    const syntheticSnowman: SnowmanBody = {
      id: -1,
      x,
      baseY,
      surfaceId,
      shelfYOffset,
      tierRadii: [baseRadius],
      tiers: 2,
      animPhase: 0,
      smilePulse: 0,
      turnAngle: 0,
      wavePhase: 0,
    };
    this.triggerSnowmanCollapseIntoHeap(syntheticSnowman, droppedBall);
  }

  private spawnFlake(randomY = false): MatteFlake {
    const roll = Math.random();
    const spriteIdx = roll < 0.38 ? 0 : roll < 0.72 ? 1 : roll < 0.92 ? 2 : 3;
    const depth =
      spriteIdx === 0
        ? 0.36 + Math.random() * 0.24
        : spriteIdx === 1
          ? 0.55 + Math.random() * 0.28
          : spriteIdx === 2
            ? 0.78 + Math.random() * 0.22
            : 0.92 + Math.random() * 0.22;

    const size =
      spriteIdx === 0
        ? 2.4 + Math.random() * 1.4
        : spriteIdx === 1
          ? 3.4 + Math.random() * 1.8
          : spriteIdx === 2
            ? 4.6 + Math.random() * 2.2
            : 5.4 + Math.random() * 2.2;

    return {
      x: Math.random() * this.width,
      y: randomY ? Math.random() * this.height : -10 - Math.random() * 35,
      vx: (Math.random() - 0.5) * 14 * depth,
      vy: (26 + Math.random() * 38) * depth,
      size,
      depth,
      phase: Math.random() * Math.PI * 2,
      swayFreq: 0.8 + Math.random() * 1.1,
      alpha: Math.min(0.92, 0.58 + depth * 0.32),
      spriteIdx,
    };
  }

  private ensureFlakeCount(targetCount: number): void {
    const richTarget = Math.min(180, Math.max(52, Math.round(targetCount * 1.45)));
    while (this.flakes.length < richTarget) {
      this.flakes.push(this.spawnFlake(true));
    }
    if (this.flakes.length > richTarget) {
      this.flakes.length = richTarget;
    }
  }

  private spawnPowderPuffs(x: number, y: number, count: number): void {
    for (let i = 0; i < count && this.puffs.length < 115; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 20 + Math.random() * 68;
      this.puffs.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        size: 3 + Math.random() * 3.6,
        alpha: 0.85,
      });
    }
  }

  private getOrCreateShelvesForSurface(
    surface: TrackedSurface
  ): Array<{ key: string; shelfIndex: number; data: ShelfBins }> {
    const results: Array<{ key: string; shelfIndex: number; data: ShelfBins }> = [];

    if (surface.contourShelves && surface.contourShelves.length > 0) {
      const colCount = surface.contourShelves.length;
      let maxShelves = 1;
      for (let c = 0; c < colCount; c += 1) {
        if (surface.contourShelves[c].length > maxShelves) {
          maxShelves = surface.contourShelves[c].length;
        }
      }
      const shelfLayers = Math.min(3, maxShelves);
      for (let layer = 0; layer < shelfLayers; layer += 1) {
        const key = `${surface.id}::${layer}`;
        let entry = this.shelfAccumulation.get(key);
        if (!entry || entry.bins.length !== colCount) {
          const yOffsets = new Array<number>(colCount);
          for (let c = 0; c < colCount; c += 1) {
            const colArr = surface.contourShelves[c];
            yOffsets[c] = layer < colArr.length ? colArr[layer] : -1;
          }
          entry = {
            bins: new Array(colCount).fill(0),
            yOffsets,
          };
          this.shelfAccumulation.set(key, entry);
        }
        results.push({ key, shelfIndex: layer, data: entry });
      }
      return results;
    }

    const binCount = Math.max(8, Math.min(40, Math.round(surface.width / 12)));
    const key = `${surface.id}::0`;
    let entry = this.shelfAccumulation.get(key);
    if (!entry || entry.bins.length !== binCount) {
      entry = {
        bins: new Array(binCount).fill(0),
        yOffsets: new Array(binCount).fill(0),
      };
      this.shelfAccumulation.set(key, entry);
    }
    results.push({ key, shelfIndex: 0, data: entry });
    return results;
  }

  private spawnSnowball(params: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    surfaceId: string | null;
    shelfYOffset: number;
  }): SnowballBody | null {
    if (this.snowballs.length >= MAX_ACTIVE_SNOWBALLS) {
      const idx = this.snowballs.findIndex(
        (b) => !b.isDragged && b.id !== this.activeRollBallId
      );
      if (idx >= 0) this.snowballs.splice(idx, 1);
      else return null;
    }
    const created: SnowballBody = {
      id: this.nextEntityId++,
      x: params.x,
      y: params.y,
      vx: params.vx,
      vy: params.vy,
      radius: params.radius,
      rotation: Math.random() * Math.PI * 2,
      surfaceId: params.surfaceId,
      shelfYOffset: params.shelfYOffset,
      isDragged: false,
    };
    this.snowballs.push(created);
    return created;
  }

  private triggerShelfAvalanche(
    x: number,
    y: number,
    vxHint: number,
    sourceSurfaceId: string,
    clumpCount: number
  ): void {
    for (let k = 0; k < clumpCount && this.avalancheClumps.length < 48; k += 1) {
      this.avalancheClumps.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + 2,
        vx: vxHint + (Math.random() - 0.5) * 42,
        vy: 12 + Math.random() * 32,
        radius: 2.6 + Math.random() * 3.2,
        mass: 2.2 + Math.random() * 2.2,
        sourceSurfaceId,
        alpha: 0.94,
      });
    }
  }

  /**
   * Incrementally harvests real snow from surface bins physically touched by a rolling snowball.
   */
  private harvestSurfaceSnowForRollingBall(
    sb: SnowballBody,
    host: TrackedSurface,
    dt: number
  ): number {
    const shelfList = this.getOrCreateShelvesForSurface(host);
    let totalHarvested = 0;
    const contactHalfW = Math.max(7, sb.radius * 0.78);
    const minX = sb.x - contactHalfW;
    const maxX = sb.x + contactHalfW;
    const scoopLimit = Math.min(1.1, Math.max(0.18, Math.abs(sb.vx) * dt * 0.085));

    for (let sh = 0; sh < shelfList.length; sh += 1) {
      const { data } = shelfList[sh];
      const colCount = data.bins.length;
      const step = host.width / colCount;
      const startCol = Math.max(0, Math.floor((minX - host.left) / step));
      const endCol = Math.min(colCount - 1, Math.floor((maxX - host.left) / step));

      for (let c = startCol; c <= endCol; c += 1) {
        const yOff = data.yOffsets[c];
        if (yOff < 0 || Math.abs(yOff - sb.shelfYOffset) > 14) continue;
        const avail = data.bins[c];
        if (avail <= 0.15) continue;
        const taken = Math.min(avail, scoopLimit);
        data.bins[c] = Math.max(0, avail - taken);
        totalHarvested += taken;
      }
    }

    return totalHarvested;
  }

  /**
   * Incrementally harvests real snow from the bottom snowbank physically touched by a rolling floor snowball.
   */
  private harvestBottomSnowForRollingBall(sb: SnowballBody, dt: number): number {
    if (this.bottomDrift.length === 0) return 0;
    const colW = this.width / this.driftCols;
    const contactHalfW = Math.max(8, sb.radius * 0.78);
    const startCol = Math.max(0, Math.floor((sb.x - contactHalfW) / colW));
    const endCol = Math.min(this.driftCols - 1, Math.floor((sb.x + contactHalfW) / colW));
    const scoopLimit = Math.min(0.95, Math.max(0.16, Math.abs(sb.vx) * dt * 0.075));

    let totalHarvested = 0;
    for (let c = startCol; c <= endCol; c += 1) {
      const avail = (this.bottomDrift[c] || 0) - 2.5;
      if (avail <= 0.15) continue;
      const taken = Math.min(avail, scoopLimit);
      this.bottomDrift[c] = Math.max(2.5, this.bottomDrift[c] - taken);
      totalHarvested += taken;
    }
    return totalHarvested;
  }

  private drawOrganicSnowballSprite(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    rot = 0,
    variant = 0,
    scaleX = 1,
    scaleY = 1
  ): void {
    const sprite = this.snowballSprites[Math.abs(variant) % this.snowballSprites.length];
    if (sprite) {
      ctx.save();
      ctx.translate(x, y);
      if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);
      if (rot !== 0) ctx.rotate(rot);
      const drawR = r * 1.07;
      ctx.drawImage(sprite, -drawR, -drawR, drawR * 2, drawR * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = '#F0F7FF';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Draws a natural weathered bark tree-branch arm with organic crooks and forked twigs.
   */
  private drawRealisticTwigArm(
    ctx: CanvasRenderingContext2D,
    originX: number,
    originY: number,
    dir: -1 | 1,
    length: number,
    baseThickness: number,
    swayAngle: number
  ): void {
    ctx.save();
    ctx.translate(originX, originY);
    ctx.rotate(dir * (0.28 + swayAngle));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const elbowX = dir * length * 0.56;
    const elbowY = -length * 0.14;
    const tipX = dir * length;
    const tipY = -length * 0.34;

    // Dark bark base
    ctx.strokeStyle = '#4A2F1D';
    ctx.lineWidth = Math.max(2.2, baseThickness);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(elbowX, elbowY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Subtle sunlit bark highlight along upper edge
    ctx.strokeStyle = '#734E34';
    ctx.lineWidth = Math.max(1, baseThickness * 0.36);
    ctx.beginPath();
    ctx.moveTo(0, -baseThickness * 0.25);
    ctx.lineTo(elbowX, elbowY - baseThickness * 0.25);
    ctx.lineTo(tipX, tipY - baseThickness * 0.2);
    ctx.stroke();

    // Natural forked twig fingers
    ctx.strokeStyle = '#4A2F1D';
    ctx.lineWidth = Math.max(1.4, baseThickness * 0.6);
    ctx.beginPath();
    ctx.moveTo(elbowX + dir * length * 0.16, elbowY - length * 0.08);
    ctx.lineTo(elbowX + dir * length * 0.38, elbowY - length * 0.42);
    ctx.moveTo(elbowX + dir * length * 0.24, elbowY - length * 0.12);
    ctx.lineTo(elbowX + dir * length * 0.48, elbowY + length * 0.04);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws a textured knitted winter scarf wrapped around a 3-tier snowman's neck,
   * complete with ribbed knit stripes, side knot, gently wind-swaying draped tails,
   * fringed tassels, and a light dusting of snow on top!
   */
  private drawKnittedScarf(
    ctx: CanvasRenderingContext2D,
    neckX: number,
    neckY: number,
    neckWidth: number,
    torsoR: number,
    snowmanId: number,
    sway: number
  ): void {
    const pal = SCARF_PALETTES[snowmanId % SCARF_PALETTES.length];
    const bandH = Math.max(5.5, torsoR * 0.34);
    const halfW = neckWidth * 0.94;
    const tailFlutter = Math.sin(this.time * 2.2 + snowmanId) * 2.2 + sway * 0.6;

    // 1. Draped hanging scarf tails (behind knot, resting naturally along front-right torso)
    const knotX = neckX + halfW * 0.46;
    const knotY = neckY + bandH * 0.22;
    const tailW = Math.max(5, torsoR * 0.32);
    const tailLen1 = Math.max(14, torsoR * 1.18);
    const tailLen2 = Math.max(10, torsoR * 0.85);

    // Back shorter tail
    ctx.save();
    ctx.fillStyle = pal.shadow;
    ctx.beginPath();
    ctx.moveTo(knotX - tailW * 0.15, knotY);
    ctx.quadraticCurveTo(
      knotX + tailW * 0.85 + tailFlutter * 0.7,
      knotY + tailLen2 * 0.55,
      knotX + tailW * 1.15 + tailFlutter,
      knotY + tailLen2
    );
    ctx.lineTo(knotX + tailW * 0.35 + tailFlutter, knotY + tailLen2 + 1.5);
    ctx.quadraticCurveTo(
      knotX + tailW * 0.2 + tailFlutter * 0.4,
      knotY + tailLen2 * 0.55,
      knotX - tailW * 0.45,
      knotY + 2
    );
    ctx.closePath();
    ctx.fill();

    // Front longer draped tail
    ctx.fillStyle = pal.main;
    ctx.beginPath();
    ctx.moveTo(knotX - tailW * 0.45, knotY);
    ctx.quadraticCurveTo(
      knotX - tailW * 0.25 + tailFlutter * 0.5,
      knotY + tailLen1 * 0.52,
      knotX + tailW * 0.12 + tailFlutter * 0.85,
      knotY + tailLen1
    );
    ctx.lineTo(knotX - tailW * 0.72 + tailFlutter * 0.85, knotY + tailLen1 - 1);
    ctx.quadraticCurveTo(
      knotX - tailW * 0.92 + tailFlutter * 0.4,
      knotY + tailLen1 * 0.5,
      knotX - tailW * 0.95,
      knotY + 2
    );
    ctx.closePath();
    ctx.fill();

    // Woven cream stripes near tail end
    ctx.strokeStyle = pal.stripe;
    ctx.lineWidth = Math.max(1.2, tailW * 0.22);
    const stripeY = knotY + tailLen1 * 0.78;
    ctx.beginPath();
    ctx.moveTo(knotX - tailW * 0.74 + tailFlutter * 0.7, stripeY);
    ctx.lineTo(knotX + tailW * 0.04 + tailFlutter * 0.7, stripeY + 0.8);
    ctx.stroke();

    // Delicate knit fringe tassels at bottom of front tail
    ctx.strokeStyle = pal.stripe;
    ctx.lineWidth = 1;
    for (let f = 0; f < 4; f += 1) {
      const fx = knotX - tailW * 0.68 + (f / 3) * (tailW * 0.74) + tailFlutter * 0.85;
      const fy = knotY + tailLen1 - 0.5;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + tailFlutter * 0.15, fy + Math.max(3, tailW * 0.45));
      ctx.stroke();
    }
    ctx.restore();

    // 2. Curved wrap-around neck collar with knit ribbing
    ctx.save();
    // Underside cast shadow on snow torso
    ctx.fillStyle = 'rgba(30, 52, 88, 0.26)';
    ctx.beginPath();
    ctx.moveTo(neckX - halfW, neckY + 1.5);
    ctx.quadraticCurveTo(neckX, neckY + bandH * 1.15, neckX + halfW, neckY + 1.5);
    ctx.lineTo(neckX + halfW * 0.95, neckY + bandH * 0.55);
    ctx.quadraticCurveTo(neckX, neckY + bandH * 1.55, neckX - halfW * 0.95, neckY + bandH * 0.55);
    ctx.closePath();
    ctx.fill();

    // Main curved knit scarf band
    const scarfGrad = ctx.createLinearGradient(neckX, neckY - bandH * 0.4, neckX, neckY + bandH);
    scarfGrad.addColorStop(0, pal.accent);
    scarfGrad.addColorStop(0.55, pal.main);
    scarfGrad.addColorStop(1, pal.shadow);
    ctx.fillStyle = scarfGrad;
    ctx.beginPath();
    ctx.moveTo(neckX - halfW, neckY - bandH * 0.35);
    ctx.quadraticCurveTo(neckX, neckY + bandH * 0.25, neckX + halfW, neckY - bandH * 0.35);
    ctx.quadraticCurveTo(neckX + halfW * 1.04, neckY + bandH * 0.18, neckX + halfW * 0.96, neckY + bandH * 0.65);
    ctx.quadraticCurveTo(neckX, neckY + bandH * 1.22, neckX - halfW * 0.96, neckY + bandH * 0.65);
    ctx.quadraticCurveTo(neckX - halfW * 1.04, neckY + bandH * 0.18, neckX - halfW, neckY - bandH * 0.35);
    ctx.closePath();
    ctx.fill();

    // Subtle woven knit vertical ribs + frost stripe
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1;
    const ribCount = Math.max(5, Math.round(halfW / 3.5));
    for (let r = -ribCount + 1; r < ribCount; r += 1) {
      const rx = neckX + (r / ribCount) * halfW * 0.9;
      const curveDrop = (1 - (r / ribCount) * (r / ribCount)) * bandH * 0.35;
      ctx.beginPath();
      ctx.moveTo(rx, neckY - bandH * 0.18 + curveDrop);
      ctx.lineTo(rx, neckY + bandH * 0.62 + curveDrop);
      ctx.stroke();
    }

    // Center knitted accent stripe across the collar
    ctx.strokeStyle = pal.stripe;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = Math.max(1.1, bandH * 0.16);
    ctx.beginPath();
    ctx.moveTo(neckX - halfW * 0.92, neckY + bandH * 0.12);
    ctx.quadraticCurveTo(neckX, neckY + bandH * 0.72, neckX + halfW * 0.92, neckY + bandH * 0.12);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Rounded side knot
    ctx.fillStyle = pal.main;
    ctx.beginPath();
    ctx.ellipse(knotX - tailW * 0.28, knotY + 0.5, tailW * 0.62, bandH * 0.52, -0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.shadow;
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Light frosty dusting of real snow resting on the top ridge of the scarf
    ctx.fillStyle = 'rgba(248, 251, 255, 0.85)';
    ctx.beginPath();
    ctx.ellipse(neckX - halfW * 0.42, neckY - bandH * 0.12, halfW * 0.3, Math.max(1.2, bandH * 0.18), 0.12, 0, Math.PI * 2);
    ctx.ellipse(neckX + halfW * 0.28, neckY - bandH * 0.08, halfW * 0.22, Math.max(1.1, bandH * 0.16), -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draws a realistic irregular charcoal/pebble stone embedded slightly into snow.
   */
  private drawNaturalCoalPebble(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    seed: number
  ): void {
    // Subtle recessed snow-socket shadow
    ctx.fillStyle = 'rgba(94, 118, 152, 0.35)';
    ctx.beginPath();
    ctx.ellipse(x + 0.4, y + 0.6, r * 1.18, r * 1.05, seed, 0, Math.PI * 2);
    ctx.fill();

    // Irregular dark slate-charcoal pebble polygon
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    for (let k = 0; k < 6; k += 1) {
      const a = (k / 6) * Math.PI * 2 + seed;
      const rad = r * (0.82 + ((k * 7 + Math.round(seed * 10)) % 3) * 0.14);
      const px = x + Math.cos(a) * rad;
      const py = y + Math.sin(a) * rad;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Soft matte mineral highlight (NOT glossy cartoon dot)
    ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.beginPath();
    ctx.ellipse(x - r * 0.25, y - r * 0.25, r * 0.36, r * 0.24, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Draws a realistic irregular charcoal/pebble eye embedded in the snow head,
   * with subtle directional pupil/mineral-sheen tracking toward (lookX, lookY) when watching snow!
   */
  private drawTrackingCoalEye(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    seed: number,
    lookX: number,
    lookY: number,
    alertIntensity: number
  ): void {
    // Subtle recessed snow-socket rim so eye motion reads clearly on snow
    ctx.fillStyle = 'rgba(94, 118, 152, 0.34)';
    ctx.beginPath();
    ctx.ellipse(x + 0.35, y + 0.55, r * 1.24, r * 1.12, seed, 0, Math.PI * 2);
    ctx.fill();

    // Irregular dark slate-charcoal pebble
    const eyeShiftX = lookX * r * 0.32 * alertIntensity;
    const eyeShiftY = lookY * r * 0.34 * alertIntensity;
    const pxCenter = x + eyeShiftX;
    const pyCenter = y + eyeShiftY;

    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    for (let k = 0; k < 6; k += 1) {
      const a = (k / 6) * Math.PI * 2 + seed;
      const rad = r * (0.86 + ((k * 7 + Math.round(seed * 10)) % 3) * 0.12);
      const px = pxCenter + Math.cos(a) * rad;
      const py = pyCenter + Math.sin(a) * rad;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Directional matte mineral glint that shifts toward what the snowman is looking at
    const glintX = pxCenter + (alertIntensity > 0.08 ? lookX * r * 0.34 : -r * 0.22);
    const glintY = pyCenter + (alertIntensity > 0.08 ? lookY * r * 0.34 : -r * 0.24);
    ctx.fillStyle = alertIntensity > 0.1 ? 'rgba(226, 238, 252, 0.72)' : 'rgba(148, 163, 184, 0.45)';
    ctx.beginPath();
    ctx.ellipse(glintX, glintY, r * 0.34, r * 0.24, -0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Draws a realistic, tapered, root-ridged 3D-shaded carrot nose with cast shadow on the snowy cheek,
   * pitching subtly upward when the snowman tilts his head to watch snow overhead!
   */
  private drawRealisticCarrotNose(
    ctx: CanvasRenderingContext2D,
    baseX: number,
    baseY: number,
    headR: number,
    dir: -1 | 1,
    pitchAngle = 0
  ): void {
    ctx.save();
    ctx.translate(baseX, baseY);
    if (pitchAngle !== 0) {
      ctx.rotate(dir * pitchAngle);
    }

    const noseLen = Math.max(8, headR * 1.08);
    const baseHalfH = Math.max(2.1, headR * 0.22);
    const tipX = dir * noseLen;
    const tipY = headR * 0.12;
    const midX = dir * noseLen * 0.52;
    const midY = headR * 0.03;

    // 1. Soft cool cast shadow beneath the carrot onto the snow head
    ctx.fillStyle = 'rgba(71, 95, 134, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, baseHalfH * 0.4);
    ctx.quadraticCurveTo(midX, midY + baseHalfH * 1.15, tipX - dir * 1.5, tipY + baseHalfH * 0.72);
    ctx.lineTo(-dir * 1.2, baseHalfH * 1.2);
    ctx.closePath();
    ctx.fill();

    // 2. Tiny snow indentation around carrot base
    ctx.fillStyle = 'rgba(120, 145, 178, 0.35)';
    ctx.beginPath();
    ctx.ellipse(-dir * 0.5, 0.5, baseHalfH * 0.72, baseHalfH * 1.15, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3. Tapered organically curved carrot silhouette with 3D cylindrical gradient
    const carrotGrad = ctx.createLinearGradient(
      midX,
      -baseHalfH,
      midX,
      tipY + baseHalfH * 0.85
    );
    carrotGrad.addColorStop(0, '#FDBA74'); // Sunlit top ridge
    carrotGrad.addColorStop(0.32, '#F97316'); // Rich fresh carrot orange
    carrotGrad.addColorStop(0.75, '#C2410C'); // Deep shaded orange
    carrotGrad.addColorStop(1, '#7C2D12'); // Underside shadow

    ctx.fillStyle = carrotGrad;
    ctx.beginPath();
    ctx.moveTo(0, -baseHalfH);
    ctx.quadraticCurveTo(midX, midY - baseHalfH * 0.62, tipX, tipY - baseHalfH * 0.16);
    ctx.quadraticCurveTo(tipX + dir * 1.4, tipY, tipX, tipY + baseHalfH * 0.18);
    ctx.quadraticCurveTo(midX, midY + baseHalfH * 0.72, 0, baseHalfH);
    ctx.quadraticCurveTo(-dir * baseHalfH * 0.55, 0, 0, -baseHalfH);
    ctx.closePath();
    ctx.fill();

    // 4. Organic root creases / growth rings along the carrot body
    ctx.strokeStyle = 'rgba(124, 45, 18, 0.42)';
    ctx.lineWidth = Math.max(0.7, headR * 0.055);
    const ridgeStops = [0.22, 0.44, 0.65, 0.82];
    for (let r = 0; r < ridgeStops.length; r += 1) {
      const t = ridgeStops[r];
      const rx = dir * noseLen * t;
      const ry = headR * 0.1 * t;
      const halfSpan = baseHalfH * (1 - t * 0.72);
      ctx.beginPath();
      ctx.moveTo(rx, ry - halfSpan * 0.65);
      ctx.quadraticCurveTo(rx - dir * 1.1, ry, rx, ry + halfSpan * 0.75);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawAnimatedSnowman(
    ctx: CanvasRenderingContext2D,
    sm: SnowmanBody,
    drawX = sm.x,
    drawBaseY = sm.baseY
  ): void {
    const isSelected = sm.id === this.hoveredSnowmanId || sm.id === this.draggedSnowmanId;
    const lookX = sm.lookX ?? 0;
    const lookY = sm.lookY ?? 0;
    const headTilt = sm.headTilt ?? 0;
    const alertIntensity = sm.alertIntensity ?? 0;
    const nervousLevel = sm.nervousLevel ?? 0;

    const sway = sm.isDragged ? 0 : Math.sin(this.time * 1.15 + sm.animPhase) * 0.85;
    const braceLift = -(nervousLevel * 0.32 + alertIntensity * Math.max(0, -lookY) * 0.14);
    const windTwig =
      Math.sin(this.time * (sm.isDragged ? 7.5 : 2.1) + sm.animPhase) * (sm.isDragged ? 0.35 : 0.09) +
      braceLift;
    const baseR = sm.tierRadii[0] || 14;

    // Ground ambient shadow + soft packed snow base collar
    if (!sm.isDragged) {
      ctx.fillStyle = 'rgba(30, 52, 92, 0.24)';
      ctx.beginPath();
      ctx.ellipse(drawX + 1.5, drawBaseY + 1.5, baseR * 1.18, Math.max(3, baseR * 0.32), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (isSelected) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(drawX, drawBaseY, baseR * 1.24, Math.max(4, baseR * 0.36), 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Compute natural settled tier centers (real stacked snow flattens slightly at base seams)
    const centers: Array<{ x: number; y: number; r: number }> = [];
    let cursorY = drawBaseY;
    for (let t = 0; t < sm.tierRadii.length; t += 1) {
      const r = sm.tierRadii[t];
      const cy = t === 0 ? cursorY - r * 0.94 : cursorY - r * 0.66;
      const cx = drawX + sway * (t * 0.45);
      centers.push({ x: cx, y: cy, r });
      cursorY = cy - r * 0.84;
    }

    // Weathered bark twig arms attached to torso
    const torso = sm.tiers === 3 ? centers[1] : centers[0];
    if (torso) {
      this.drawRealisticTwigArm(
        ctx,
        torso.x - torso.r * 0.84,
        torso.y - torso.r * 0.14,
        -1,
        torso.r * 1.38,
        torso.r * 0.13,
        windTwig
      );
      this.drawRealisticTwigArm(
        ctx,
        torso.x + torso.r * 0.84,
        torso.y - torso.r * 0.14,
        1,
        torso.r * 1.38,
        torso.r * 0.13,
        braceLift - (windTwig - braceLift) * 0.7
      );
    }

    // Render body tiers (all tiers below the head first)
    const headIdx = centers.length - 1;
    for (let t = 0; t < headIdx; t += 1) {
      const c = centers[t];
      if (t > 0) {
        ctx.fillStyle = 'rgba(84, 108, 142, 0.28)';
        ctx.beginPath();
        ctx.ellipse(c.x, c.y + c.r * 0.76, c.r * 0.96, Math.max(2.4, c.r * 0.34), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const squashX = t === 0 ? 1.05 : 1.03;
      const squashY = t === 0 ? 0.94 : 0.96;
      this.drawOrganicSnowballSprite(
        ctx,
        c.x,
        c.y,
        c.r,
        ((sm.id + t * 2) % 6) * 0.6,
        sm.id + t,
        squashX,
        squashY
      );
    }

    // Natural coal pebble buttons down the front of the torso
    if (torso) {
      const btnCount = sm.tiers === 3 ? 3 : 2;
      for (let b = 0; b < btnCount; b += 1) {
        const by = torso.y - torso.r * 0.24 + b * (torso.r * 0.34);
        this.drawNaturalCoalPebble(
          ctx,
          torso.x + ((b % 2 === 0 ? -1 : 1) * torso.r * 0.04),
          by,
          Math.max(1.6, torso.r * 0.13),
          sm.id * 0.7 + b
        );
      }
    }

    const head = centers[headIdx];

    // Knitted winter scarf exclusively once the snowman reaches the 3rd tier (wraps neck beneath head)
    if (sm.tiers === 3 && head && torso) {
      const neckY = head.y + head.r * 0.76;
      this.drawKnittedScarf(ctx, head.x, neckY, head.r * 0.92, torso.r, sm.id, sway);
    }

    // Render Head + Eyes + Mouth + Carrot Nose pivoted at the neck so he visibly tilts & looks UP!
    if (head) {
      // Inter-tier ambient shadow right beneath the head
      if (headIdx > 0) {
        ctx.fillStyle = 'rgba(84, 108, 142, 0.28)';
        ctx.beginPath();
        ctx.ellipse(head.x, head.y + head.r * 0.76, head.r * 0.96, Math.max(2.4, head.r * 0.34), 0, 0, Math.PI * 2);
        ctx.fill();
      }

      const neckPivotX = head.x;
      const neckPivotY = head.y + head.r * 0.74;
      const headLocalY = -head.r * 0.74;

      ctx.save();
      ctx.translate(neckPivotX, neckPivotY);
      if (Math.abs(headTilt) > 0.002) {
        ctx.rotate(headTilt);
      }

      // Draw organic snow head ball
      this.drawOrganicSnowballSprite(
        ctx,
        0,
        headLocalY,
        head.r,
        ((sm.id + headIdx * 2) % 6) * 0.6,
        sm.id + headIdx,
        1.0,
        0.98
      );

      // Facial plane shifts across the curved snow head toward the held snowball!
      const faceShiftX = lookX * head.r * 0.24;
      const faceShiftY = lookY * head.r * 0.29;
      const eyeSpread = head.r * 0.34 * (1 - Math.abs(lookX) * 0.14);
      const eyeY = headLocalY - head.r * 0.18 + faceShiftY;
      const eyeR = Math.max(1.55, head.r * (0.142 + nervousLevel * 0.025));

      this.drawTrackingCoalEye(
        ctx,
        faceShiftX - eyeSpread,
        eyeY,
        eyeR,
        sm.id + 1.2,
        lookX,
        lookY,
        alertIntensity
      );
      this.drawTrackingCoalEye(
        ctx,
        faceShiftX + eyeSpread,
        eyeY,
        eyeR * 0.96,
        sm.id + 2.8,
        lookX,
        lookY,
        alertIntensity
      );

      // Handmade pebble mouth: shifts into a tiny surprised/bracing "O" if a too-big snowball hovers over him!
      const mouthCenterY = headLocalY + head.r * 0.24 + faceShiftY * 0.78;
      if (nervousLevel > 0.35) {
        const ringR = Math.max(2.2, head.r * 0.16);
        for (let m = 0; m < 6; m += 1) {
          const ang = (m / 6) * Math.PI * 2;
          this.drawNaturalCoalPebble(
            ctx,
            faceShiftX + Math.cos(ang) * ringR,
            mouthCenterY + head.r * 0.06 + Math.sin(ang) * ringR * 0.85,
            Math.max(0.95, head.r * 0.075),
            sm.id + m + 4.1
          );
        }
      } else {
        const smileDepth = head.r * (0.22 - alertIntensity * Math.max(0, -lookY) * 0.06);
        for (let m = -2; m <= 2; m += 1) {
          const mx = faceShiftX + m * (head.r * 0.175) * (1 - Math.abs(lookX) * 0.12);
          const norm = m / 2;
          const my = mouthCenterY + (1 - norm * norm) * smileDepth;
          this.drawNaturalCoalPebble(
            ctx,
            mx,
            my,
            Math.max(1.0, head.r * 0.088),
            sm.id + m + 4.1
          );
        }
      }

      // Real tapered, textured carrot nose that tilts upward & faces toward the snowball being tracked!
      const defaultDir: -1 | 1 = sm.id % 2 === 0 ? 1 : -1;
      const noseDir: -1 | 1 =
        alertIntensity > 0.25 && Math.abs(lookX) > 0.18
          ? lookX >= 0
            ? 1
            : -1
          : defaultDir;
      const nosePitch = Math.max(-0.55, Math.min(0.28, lookY * 0.48 * alertIntensity));
      this.drawRealisticCarrotNose(
        ctx,
        faceShiftX + noseDir * head.r * 0.04,
        headLocalY + head.r * 0.03 + faceShiftY * 0.88,
        head.r,
        noseDir,
        nosePitch
      );

      ctx.restore();
    }
  }

  private depositOffscreenSnow(
    surfaces: TrackedSurface[],
    dt: number,
    intensityScale: number,
    maxStableShelfDepth: number
  ): void {
    const rate = dt * 1.25 * intensityScale;
    for (let i = 0; i < surfaces.length; i += 1) {
      const s = surfaces[i];
      if (s.inViewport) continue;
      if (Math.random() > Math.min(0.65, rate * 1.4)) continue;
      const shelfList = this.getOrCreateShelvesForSurface(s);
      const sh = shelfList[Math.floor(Math.random() * shelfList.length)];
      if (!sh) continue;
      const { data } = sh;
      const col = Math.floor(Math.random() * data.bins.length);
      if (data.yOffsets[col] < 0) continue;
      if (data.bins[col] < maxStableShelfDepth * 0.72) {
        data.bins[col] += (0.55 + Math.random() * 0.55) * intensityScale;
        if (col > 0 && data.yOffsets[col - 1] >= 0) data.bins[col - 1] += 0.15 * intensityScale;
        if (col + 1 < data.bins.length && data.yOffsets[col + 1] >= 0) {
          data.bins[col + 1] += 0.15 * intensityScale;
        }
      }
    }
  }

  updateAndRender(
    ctx: CanvasRenderingContext2D,
    dt: number,
    surfaces: TrackedSurface[],
    maxParticles: number,
    intensityScale: number,
    docLayer?: WinterDocCanvasLayer
  ): void {
    this.time += dt;
    this.sweepCooldown = Math.max(0, this.sweepCooldown - dt);
    this.touchSwipeBoostTimer = Math.max(0, this.touchSwipeBoostTimer - dt);
    this.ensureFlakeCount(maxParticles);

    const currentScrollY = docLayer
      ? docLayer.scrollY
      : typeof window !== 'undefined'
        ? window.scrollY || 0
        : 0;
    const scrollDeltaY = currentScrollY - this.lastScrollY;
    this.lastScrollY = currentScrollY;

    if (scrollDeltaY !== 0) {
      for (let i = 0; i < this.avalancheClumps.length; i += 1) {
        this.avalancheClumps[i].y -= scrollDeltaY;
      }
      for (let i = 0; i < this.puffs.length; i += 1) {
        this.puffs[i].y -= scrollDeltaY;
      }
    }

    const wind = Math.sin(this.time * 0.42) * 15 + Math.cos(this.time * 0.17) * 8;
    const maxStableShelfDepth = Math.min(18, 10 + intensityScale * 5);

    const surfaceById = new Map<string, TrackedSurface>();
    const visibleSurfaces: TrackedSurface[] = [];
    const renderSurfaces: TrackedSurface[] = [];
    for (let i = 0; i < surfaces.length; i += 1) {
      const s = surfaces[i];
      surfaceById.set(s.id, s);
      if (s.inViewport && s.opacity > 0.08) {
        visibleSurfaces.push(s);
      }
      if (s.opacity > 0.08) {
        if (s.isFixed) {
          if (s.inViewport) renderSurfaces.push(s);
        } else if (docLayer) {
          if (
            s.docBottom >= docLayer.originY - 50 &&
            s.docTop <= docLayer.originY + docLayer.height + 50
          ) {
            renderSurfaces.push(s);
          }
        } else if (s.inViewport) {
          renderSurfaces.push(s);
        }
      }
    }

    if (dt > 0.002) {
      this.depositOffscreenSnow(surfaces, dt, intensityScale, maxStableShelfDepth);
    }

    for (let i = 0; i < this.snowballs.length; i += 1) {
      const sb = this.snowballs[i];
      if (!sb.isDragged && sb.surfaceId) {
        const host = surfaceById.get(sb.surfaceId);
        if (host) {
          sb.y = host.top + sb.shelfYOffset - sb.radius;
        } else if (scrollDeltaY !== 0) {
          sb.y -= scrollDeltaY;
        }
      }
    }
    for (let i = 0; i < this.snowmen.length; i += 1) {
      const sm = this.snowmen[i];
      if (!sm.isDragged && sm.surfaceId) {
        const host = surfaceById.get(sm.surfaceId);
        if (host) {
          sm.baseY = host.top + sm.shelfYOffset;
        } else if (scrollDeltaY !== 0) {
          sm.baseY -= scrollDeltaY;
        }
      }
    }

    // 1. Update & render crisp, matte, non-glowing falling snow
    for (let i = 0; i < this.flakes.length; i += 1) {
      const f = this.flakes[i];
      f.phase += dt * f.swayFreq;

      const pdx = f.x - this.pointerX;
      const pdy = f.y - this.pointerY;
      const pDistSq = pdx * pdx + pdy * pdy;
      if (pDistSq < 5600 && pDistSq > 1) {
        const dist = Math.sqrt(pDistSq);
        const push = (1 - dist / 75) * 95 * dt;
        f.vx += (pdx / dist) * push + this.pointerVx * 0.06 * dt;
      }

      f.vx *= 0.96;
      f.x += (f.vx + wind * f.depth + Math.sin(f.phase) * 13 * f.depth) * dt;
      f.y += f.vy * dt;

      let landed = false;

      if (f.vy > 0 && this.snowballs.length > 0) {
        for (let bi = 0; bi < this.snowballs.length; bi += 1) {
          const sb = this.snowballs[bi];
          if (sb.isDragged || Math.abs(sb.vx) < 12) continue;
          const dx = f.x - sb.x;
          const dy = f.y - sb.y;
          if (dx * dx + dy * dy <= sb.radius * sb.radius) {
            sb.radius = growSnowballRadiusFromSnowMass(sb.radius, 0.14, MAX_SNOWBALL_RADIUS);
            landed = true;
            break;
          }
        }
      }

      if (!landed && f.vy > 0) {
        for (let sIdx = 0; sIdx < visibleSurfaces.length; sIdx += 1) {
          const s = visibleSurfaces[sIdx];
          if (f.x < s.left + 2 || f.x > s.right - 2) continue;
          if (f.y < s.top - 4 || f.y > s.bottom + 4) continue;

          const shelfList = this.getOrCreateShelvesForSurface(s);
          for (let sh = 0; sh < shelfList.length; sh += 1) {
            const { data } = shelfList[sh];
            const col = Math.min(
              data.bins.length - 1,
              Math.max(0, Math.floor(((f.x - s.left) / s.width) * data.bins.length))
            );
            const yOff = data.yOffsets[col];
            if (yOff < 0) continue;

            const landY = s.top + yOff - data.bins[col] * 0.65;
            if (f.y >= landY - 3 && f.y <= landY + 7) {
              const boost = s.kind === 'card' || s.kind === 'button' ? 0.95 : 0.72;
              data.bins[col] += boost * intensityScale;

              if (col > 0 && data.yOffsets[col - 1] >= 0 && Math.abs(data.yOffsets[col - 1] - yOff) < 10) {
                data.bins[col - 1] += 0.18 * intensityScale;
              }
              if (col + 1 < data.bins.length && data.yOffsets[col + 1] >= 0 && Math.abs(data.yOffsets[col + 1] - yOff) < 10) {
                data.bins[col + 1] += 0.18 * intensityScale;
              }

              if (shouldTriggerShelfOverflow(data.bins[col], maxStableShelfDepth, this.avalancheClumps.length)) {
                data.bins[col] *= 0.42;
                this.triggerShelfAvalanche(f.x, s.top + yOff, (Math.random() - 0.5) * 28, s.id, 3);
              }
              landed = true;
              break;
            }
          }
          if (landed) break;
        }
      }

      if (!landed && f.y >= this.height - 6) {
        const col = Math.min(this.driftCols - 1, Math.max(0, Math.floor((f.x / this.width) * this.driftCols)));
        this.bottomDrift[col] = Math.min(48, (this.bottomDrift[col] || 4) + 0.34 * intensityScale);
        landed = true;
      }

      if (landed || f.y > this.height + 16) {
        this.flakes[i] = this.spawnFlake(false);
        continue;
      }
      if (f.x < -16) f.x = this.width + 12;
      if (f.x > this.width + 16) f.x = -12;

      const sprite = this.flakeSprites[f.spriteIdx];
      if (sprite) {
        ctx.globalAlpha = f.alpha;
        const drawSize = f.size * 1.4;
        ctx.drawImage(sprite, f.x - drawSize * 0.5, f.y - drawSize * 0.5, drawSize, drawSize);
      }
    }
    ctx.globalAlpha = 1;

    // Determine whether the pointer/touch is rolling an EXISTING snowball
    const isTouchSwipe = this.touchSwipeBoostTimer > 0;
    const pointerSpeed = Math.hypot(this.pointerVx, this.pointerVy);
    const sweepActive =
      this.draggedBallId === null &&
      this.draggedSnowmanId === null &&
      (pointerSpeed > 22 || (isTouchSwipe && Math.abs(this.pointerVx) > 12));
    const sweepDir = this.pointerVx >= 0 ? 1 : -1;
    const sweepRadiusSq = isTouchSwipe ? 2900 : 1680;
    const formThreshold = isTouchSwipe ? 2.1 : 4.2;

    let activeRollBall: SnowballBody | null = null;
    if (this.draggedBallId === null && this.draggedSnowmanId === null) {
      if (this.activeRollBallId !== null) {
        const existing = this.snowballs.find((b) => b.id === this.activeRollBallId) || null;
        if (
          existing &&
          Math.hypot(existing.x - this.pointerX, existing.y - this.pointerY) <=
            existing.radius + (isTouchSwipe ? 96 : 74)
        ) {
          activeRollBall = existing;
        } else {
          this.activeRollBallId = null;
        }
      }
      if (!activeRollBall && sweepActive) {
        for (let i = this.snowballs.length - 1; i >= 0; i -= 1) {
          const b = this.snowballs[i];
          if (b.isDragged || b.y < -80 || b.y > this.height + 80) continue;
          if (
            Math.hypot(b.x - this.pointerX, b.y - this.pointerY) <=
            b.radius + (isTouchSwipe ? 68 : 42)
          ) {
            activeRollBall = b;
            this.activeRollBallId = b.id;
            break;
          }
        }
      }
    }

    if (activeRollBall && sweepActive) {
      const accelFactor = isTouchSwipe ? 0.34 : 0.23;
      activeRollBall.vx += this.pointerVx * accelFactor * dt * 10;
      activeRollBall.vx = Math.max(-230, Math.min(230, activeRollBall.vx));
    }

    // 2. Render PERSISTENT snow drifts — non-fixed surfaces paint to GPU-scrolled `docLayer.ctx` (0ms lag!),
    //    while fixed/sticky headers paint to viewport `ctx`!
    for (let sIdx = 0; sIdx < renderSurfaces.length; sIdx += 1) {
      const s = renderSurfaces[sIdx];
      const shelfList = this.getOrCreateShelvesForSurface(s);
      const surfaceAlpha = Math.max(0, Math.min(1, s.opacity));
      const useDocCtx = Boolean(docLayer && !s.isFixed);
      const targetCtx = useDocCtx && docLayer ? docLayer.ctx : ctx;

      for (let sh = 0; sh < shelfList.length; sh += 1) {
        const { data } = shelfList[sh];
        const colCount = data.bins.length;
        const step = s.width / colCount;

        for (let b = 0; b < colCount; b += 1) {
          const yOff = data.yOffsets[b];
          if (yOff < 0) continue;
          const depth = data.bins[b];
          if (depth < 0.7) continue;

          const bx = s.left + (b + 0.5) * step;
          const by = s.top + yOff;

          if (sweepActive && s.inViewport) {
            const dx = bx - this.pointerX;
            const dy = by - this.pointerY;
            if (dx * dx + dy * dy < sweepRadiusSq) {
              const swept = Math.min(depth, isTouchSwipe ? 1.25 : 0.95);
              data.bins[b] = Math.max(0, depth - swept);

              if (activeRollBall) {
                if (
                  Math.hypot(activeRollBall.x - bx, activeRollBall.y - by) <=
                  activeRollBall.radius + (isTouchSwipe ? 72 : 54)
                ) {
                  activeRollBall.radius = growSnowballRadiusFromSnowMass(
                    activeRollBall.radius,
                    swept,
                    MAX_SNOWBALL_RADIUS
                  );
                  if (activeRollBall.surfaceId === s.id) {
                    activeRollBall.y = s.top + activeRollBall.shelfYOffset - activeRollBall.radius;
                  }
                }
                if (Math.random() < 0.22) this.spawnPowderPuffs(bx, by - 3, 1);
              } else {
                const nextBin = b + sweepDir;
                if (
                  nextBin >= 0 &&
                  nextBin < colCount &&
                  data.yOffsets[nextBin] >= 0 &&
                  Math.abs(data.yOffsets[nextBin] - yOff) < 12
                ) {
                  data.bins[nextBin] += swept * 0.45;
                } else {
                  this.triggerShelfAvalanche(
                    bx + sweepDir * 6,
                    by,
                    sweepDir * (42 + Math.min(90, Math.abs(this.pointerVx) * 0.2)),
                    s.id,
                    1
                  );
                }

                this.sweepCarryMass += swept;
                this.sweepCarryDir = sweepDir;
                if (Math.random() < 0.3) this.spawnPowderPuffs(bx, by - 3, 1);

                if (this.sweepCarryMass >= formThreshold && this.sweepCooldown <= 0) {
                  this.sweepCarryMass = 0;
                  this.sweepCooldown = isTouchSwipe ? 0.26 : 0.34;
                  const created = this.spawnSnowball({
                    x: bx + this.sweepCarryDir * 8,
                    y: by - 8,
                    vx:
                      this.sweepCarryDir *
                      Math.max(54, Math.min(185, Math.abs(this.pointerVx) * 0.48)),
                    vy: 0,
                    radius: 8.5,
                    surfaceId: s.id,
                    shelfYOffset: yOff,
                  });
                  if (created) {
                    activeRollBall = created;
                    this.activeRollBallId = created.id;
                  }
                }
              }
            }
          }

          const h = Math.min(22, data.bins[b]);
          if (h < 0.7) continue;

          const drawX = useDocCtx ? s.docLeft + (b + 0.5) * step : bx;
          const drawY = useDocCtx && docLayer ? s.docTop + yOff - docLayer.originY : by;

          if (surfaceAlpha < 0.99) targetCtx.globalAlpha = surfaceAlpha;

          targetCtx.fillStyle = 'rgba(203, 219, 238, 0.9)';
          targetCtx.beginPath();
          targetCtx.ellipse(drawX, drawY + 0.6, step * 0.74, h * 0.76, 0, Math.PI, Math.PI * 2);
          targetCtx.fill();

          targetCtx.fillStyle = 'rgba(250, 252, 255, 0.98)';
          targetCtx.beginPath();
          targetCtx.ellipse(drawX, drawY - 0.5, step * 0.68, h * 0.66, 0, Math.PI, Math.PI * 2);
          targetCtx.fill();
        }
      }
      targetCtx.globalAlpha = 1;
    }

    // 3. Update & render cascading shelf Avalanche Clumps
    for (let i = this.avalancheClumps.length - 1; i >= 0; i -= 1) {
      const cl = this.avalancheClumps[i];
      cl.vy += 390 * dt;
      cl.x += cl.vx * dt;
      cl.y += cl.vy * dt;

      let impacted = false;
      for (let sIdx = 0; sIdx < visibleSurfaces.length; sIdx += 1) {
        const s = visibleSurfaces[sIdx];
        if (s.id === cl.sourceSurfaceId) continue;
        if (cl.x < s.left || cl.x > s.right || cl.y < s.top - 4 || cl.y > s.bottom) continue;

        const shelfList = this.getOrCreateShelvesForSurface(s);
        for (let sh = 0; sh < shelfList.length; sh += 1) {
          const { data } = shelfList[sh];
          const col = Math.min(
            data.bins.length - 1,
            Math.max(0, Math.floor(((cl.x - s.left) / s.width) * data.bins.length))
          );
          const yOff = data.yOffsets[col];
          if (yOff < 0) continue;
          const surfaceY = s.top + yOff;
          if (cl.y >= surfaceY - 4 && cl.y <= surfaceY + 9) {
            data.bins[col] += cl.mass;
            this.spawnPowderPuffs(cl.x, surfaceY - 2, 2);

            if (shouldTriggerShelfOverflow(data.bins[col], maxStableShelfDepth * 0.85, this.avalancheClumps.length)) {
              const shed = data.bins[col] * 0.55;
              data.bins[col] -= shed;
              this.triggerShelfAvalanche(cl.x, surfaceY + 4, cl.vx * 0.65, s.id, 2);
            }
            impacted = true;
            break;
          }
        }
        if (impacted) break;
      }

      if (impacted) {
        this.avalancheClumps.splice(i, 1);
        continue;
      }

      if (cl.y >= this.height - 6) {
        const col = Math.min(this.driftCols - 1, Math.max(0, Math.floor((cl.x / this.width) * this.driftCols)));
        this.bottomDrift[col] = Math.min(54, (this.bottomDrift[col] || 4) + cl.mass * 0.85);
        this.spawnPowderPuffs(cl.x, this.height - 6, 3);
        this.avalancheClumps.splice(i, 1);
        continue;
      }

      if (cl.y >= -40 && cl.y <= this.height + 40) {
        this.drawOrganicSnowballSprite(ctx, cl.x, cl.y, cl.radius, cl.x * 0.08, i);
      }
    }

    // 4. Update & render interactive organic Snowballs
    for (let i = this.snowballs.length - 1; i >= 0; i -= 1) {
      const sb = this.snowballs[i];
      let consumed = false;

      if (!sb.isDragged) {
        const host = sb.surfaceId ? surfaceById.get(sb.surfaceId) : undefined;
        const horizontallyOnHost =
          host !== undefined &&
          sb.x >= host.left - sb.radius * 0.35 &&
          sb.x <= host.right + sb.radius * 0.35;

        if (horizontallyOnHost && host) {
          sb.vy = 0;
          sb.x += sb.vx * dt;
          sb.vx *= Math.pow(0.28, dt);
          if (Math.abs(sb.vx) < 4) sb.vx = 0;
          sb.rotation += (sb.vx * dt) / Math.max(4, sb.radius);

          if (Math.abs(sb.vx) > 5) {
            const harvested = this.harvestSurfaceSnowForRollingBall(sb, host, dt);
            if (harvested > 0) {
              sb.radius = growSnowballRadiusFromSnowMass(sb.radius, harvested, MAX_SNOWBALL_RADIUS);
            }
          }
          sb.y = host.top + sb.shelfYOffset - sb.radius;
        } else {
          sb.surfaceId = null;
          sb.vy += 420 * dt;
          sb.x += sb.vx * dt;
          sb.y += sb.vy * dt;
          sb.rotation += (sb.vx * dt) / Math.max(5, sb.radius);

          if (sb.vy > 24 && this.snowmen.length > 0) {
            const impact = resolveFallingSnowballSnowmanImpact({
              fallingBall: sb,
              snowmen: this.snowmen,
            });
            if (impact.kind === 'upgraded_snowman') {
              const target = this.snowmen.find((sm) => sm.id === impact.snowmanId);
              if (target) {
                target.tiers = impact.nextTiers;
                target.tierRadii = impact.nextTierRadii;
                target.smilePulse = 1.6;
                this.spawnPowderPuffs(
                  target.x,
                  target.baseY - computeSnowmanHeight(target.tierRadii),
                  14
                );
              }
              this.snowballs.splice(i, 1);
              consumed = true;
            } else if (impact.kind === 'smashed_snowman') {
              const smIdx = this.snowmen.findIndex((sm) => sm.id === impact.snowmanId);
              if (smIdx >= 0) {
                const sm = this.snowmen[smIdx];
                this.snowmen.splice(smIdx, 1);
                this.triggerSnowmanCollapseIntoHeap(sm, sb, surfaceById);
                if (impact.reason === 'top_heavier_than_below') {
                  this.spawnStackHint(sm.x, sm.baseY - 34, 'Too big on top! Stack smaller snowballs above');
                }
              }
              this.snowballs.splice(i, 1);
              consumed = true;
            }
          }

          if (consumed) continue;

          if (sb.vy > 0) {
            for (let sIdx = 0; sIdx < visibleSurfaces.length; sIdx += 1) {
              const s = visibleSurfaces[sIdx];
              if (sb.x < s.left || sb.x > s.right) continue;
              const shelfList = this.getOrCreateShelvesForSurface(s);
              const data = shelfList[0]?.data;
              if (!data) continue;
              const col = Math.min(
                data.bins.length - 1,
                Math.max(0, Math.floor(((sb.x - s.left) / s.width) * data.bins.length))
              );
              const yOff = data.yOffsets[col];
              if (yOff < 0) continue;
              const ledgeY = s.top + yOff;
              if (sb.y + sb.radius >= ledgeY - 2 && sb.y + sb.radius <= ledgeY + 14) {
                sb.y = ledgeY - sb.radius;
                sb.vy = 0;
                sb.vx *= 0.6;
                sb.surfaceId = s.id;
                sb.shelfYOffset = yOff;
                this.spawnPowderPuffs(sb.x, ledgeY, 4);
                break;
              }
            }
          }

          const floorY = this.getFloorYAt(sb.x);
          if (sb.y + sb.radius >= floorY) {
            sb.y = floorY - sb.radius;
            if (Math.abs(sb.vy) > 85) {
              this.spawnPowderPuffs(sb.x, floorY, 5);
            }
            sb.vy = 0;
            sb.vx *= Math.pow(0.18, dt);
            if (Math.abs(sb.vx) < 4) sb.vx = 0;

            if (Math.abs(sb.vx) > 5) {
              const harvested = this.harvestBottomSnowForRollingBall(sb, dt);
              if (harvested > 0) {
                sb.radius = growSnowballRadiusFromSnowMass(sb.radius, harvested, MAX_SNOWBALL_RADIUS);
                sb.y = floorY - sb.radius;
              }
            }
          }
        }

        if (sb.x < sb.radius + 6) {
          sb.x = sb.radius + 6;
          sb.vx = Math.abs(sb.vx) * 0.4;
        } else if (sb.x > this.width - sb.radius - 6) {
          sb.x = this.width - sb.radius - 6;
          sb.vx = -Math.abs(sb.vx) * 0.4;
        }
      }

      const sbHost = !sb.isDragged && sb.surfaceId ? surfaceById.get(sb.surfaceId) : undefined;
      const drawBallInDoc = Boolean(docLayer && sbHost && !sbHost.isFixed);
      const ballCtx = drawBallInDoc && docLayer ? docLayer.ctx : ctx;
      const drawBallX = drawBallInDoc && docLayer ? sb.x + docLayer.scrollX : sb.x;
      const drawBallY =
        drawBallInDoc && docLayer && sbHost
          ? sbHost.docTop + sb.shelfYOffset - sb.radius - docLayer.originY
          : sb.y;
      const maxBallY = drawBallInDoc && docLayer ? docLayer.height + 80 : this.height + 80;
      if (drawBallY + sb.radius < -80 || drawBallY - sb.radius > maxBallY) continue;

      if (sb.id === this.hoveredBallId || sb.id === this.draggedBallId) {
        ballCtx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ballCtx.lineWidth = 2;
        ballCtx.beginPath();
        ballCtx.arc(drawBallX, drawBallY, sb.radius + 3.5, 0, Math.PI * 2);
        ballCtx.stroke();
      }

      this.drawOrganicSnowballSprite(ballCtx, drawBallX, drawBallY, sb.radius, sb.rotation, sb.id);
    }

    // 5. Render smooth Snowman-Collapse Settling Heaps (slumping softly into a snow mound!)
    for (let i = this.settlingHeaps.length - 1; i >= 0; i -= 1) {
      const sh = this.settlingHeaps[i];
      sh.progress += dt * 2.1;
      if (sh.progress >= 1) {
        this.settlingHeaps.splice(i, 1);
        continue;
      }
      const shHost = sh.surfaceId ? surfaceById.get(sh.surfaceId) : undefined;
      if (shHost) {
        sh.baseY = shHost.top + sh.shelfYOffset;
      }
      const ease = 1 - Math.pow(1 - sh.progress, 3);
      const curH = sh.startHeight + (sh.targetHeight - sh.startHeight) * ease;
      const curW = sh.targetWidth * (0.68 + 0.36 * ease);
      const alpha = Math.max(0, 1 - sh.progress * 0.85);

      const drawHeapInDoc = Boolean(docLayer && shHost && !shHost.isFixed);
      const heapCtx = drawHeapInDoc && docLayer ? docLayer.ctx : ctx;
      const drawHeapX = drawHeapInDoc && docLayer ? sh.x + docLayer.scrollX : sh.x;
      const drawHeapY =
        drawHeapInDoc && docLayer && shHost
          ? shHost.docTop + sh.shelfYOffset - docLayer.originY
          : sh.baseY;

      heapCtx.save();
      heapCtx.globalAlpha = alpha;
      heapCtx.fillStyle = 'rgba(196, 214, 236, 0.92)';
      heapCtx.beginPath();
      heapCtx.ellipse(drawHeapX, drawHeapY + 2, curW * 0.54, curH * 0.96, 0, Math.PI, Math.PI * 2);
      heapCtx.fill();

      heapCtx.fillStyle = 'rgba(248, 251, 255, 0.98)';
      heapCtx.beginPath();
      heapCtx.ellipse(drawHeapX - curW * 0.04, drawHeapY + 1, curW * 0.46, curH * 0.84, 0, Math.PI, Math.PI * 2);
      heapCtx.fill();
      heapCtx.restore();
    }

    // 6. Update & render Realistic Draggable Snowmen (with knitted scarves + live eye/head tracking!)
    const activeDraggedBall =
      this.draggedBallId !== null
        ? this.snowballs.find((b) => b.id === this.draggedBallId) || null
        : null;

    for (let i = 0; i < this.snowmen.length; i += 1) {
      const sm = this.snowmen[i];
      sm.smilePulse = Math.max(0, sm.smilePulse - dt * 0.4);

      if (!sm.isDragged) {
        const host = sm.surfaceId ? surfaceById.get(sm.surfaceId) : undefined;
        if (host && sm.x >= host.left - 12 && sm.x <= host.right + 12) {
          sm.baseY = host.top + sm.shelfYOffset;
          sm.vx = 0;
          sm.vy = 0;
        } else {
          sm.surfaceId = null;
          const floorY = this.getFloorYAt(sm.x);
          if (sm.baseY < floorY - 1 || (sm.vy ?? 0) < 0) {
            sm.vy = (sm.vy ?? 0) + 420 * dt;
            sm.vx = (sm.vx ?? 0) * Math.pow(0.35, dt);
            sm.x += sm.vx * dt;
            sm.baseY += sm.vy * dt;

            const baseR = sm.tierRadii[0] || 14;
            if (sm.x < baseR + 6) {
              sm.x = baseR + 6;
              sm.vx = 0;
            } else if (sm.x > this.width - baseR - 6) {
              sm.x = this.width - baseR - 6;
              sm.vx = 0;
            }

            if (sm.vy > 0) {
              for (let sIdx = 0; sIdx < visibleSurfaces.length; sIdx += 1) {
                const s = visibleSurfaces[sIdx];
                if (sm.x < s.left + 4 || sm.x > s.right - 4) continue;
                const shelfList = this.getOrCreateShelvesForSurface(s);
                const data = shelfList[0]?.data;
                if (!data) continue;
                const col = Math.min(
                  data.bins.length - 1,
                  Math.max(0, Math.floor(((sm.x - s.left) / s.width) * data.bins.length))
                );
                const yOff = data.yOffsets[col];
                if (yOff < 0) continue;
                const ledgeY = s.top + yOff;
                if (sm.baseY >= ledgeY - 2 && sm.baseY <= ledgeY + 14) {
                  sm.baseY = ledgeY;
                  sm.vy = 0;
                  sm.vx = 0;
                  sm.surfaceId = s.id;
                  sm.shelfYOffset = yOff;
                  this.spawnPowderPuffs(sm.x, ledgeY, 6);
                  break;
                }
              }
            }

            if (!sm.surfaceId && sm.baseY >= floorY) {
              sm.baseY = floorY;
              if ((sm.vy ?? 0) > 80) {
                this.spawnPowderPuffs(sm.x, floorY - 2, 7);
              }
              sm.vy = 0;
              sm.vx = 0;
            }
          } else {
            sm.baseY = floorY;
            sm.vy = 0;
            sm.vx = 0;
          }
        }
      }

      const smHost = !sm.isDragged && sm.surfaceId ? surfaceById.get(sm.surfaceId) : undefined;
      const drawManInDoc = Boolean(docLayer && smHost && !smHost.isFixed);
      const manCtx = drawManInDoc && docLayer ? docLayer.ctx : ctx;
      const drawManX = drawManInDoc && docLayer ? sm.x + docLayer.scrollX : sm.x;
      const drawManBaseY =
        drawManInDoc && docLayer && smHost
          ? smHost.docTop + sm.shelfYOffset - docLayer.originY
          : sm.baseY;
      const totalH = computeSnowmanHeight(sm.tierRadii);
      const maxManY = drawManInDoc && docLayer ? docLayer.height + 60 : this.height + 60;
      if (drawManBaseY < -40 || drawManBaseY - totalH > maxManY) continue;

      // Live head & eye tracking: when a user picks up a snowball (or one falls overhead),
      // the snowman's eyes & tilted head trace the snowball to see how it is about to land!
      const headR = sm.tierRadii[sm.tierRadii.length - 1] || 10;
      const headCenterX = sm.x;
      const headCenterY = sm.baseY - totalH + headR;

      let watchBall: SnowballBody | null = activeDraggedBall;
      if (!watchBall) {
        let bestDist = 240;
        for (let bi = 0; bi < this.snowballs.length; bi += 1) {
          const b = this.snowballs[bi];
          if (b.isDragged || b.vy <= 30 || b.y > headCenterY + 20) continue;
          const d = Math.hypot(b.x - headCenterX, b.y - headCenterY);
          if (d < bestDist && Math.abs(b.x - headCenterX) < 160) {
            bestDist = d;
            watchBall = b;
          }
        }
      }

      let desiredLookX = 0;
      let desiredLookY = 0;
      let desiredTilt = 0;
      let desiredAlert = 0;
      let desiredNervous = 0;

      if (watchBall && !sm.isDragged) {
        const dx = watchBall.x - headCenterX;
        const dy = watchBall.y - headCenterY;
        const dist = Math.hypot(dx, dy);
        const proximity = Math.max(0.55, Math.min(1, 1 - Math.max(0, dist - 70) / 560));
        const normX = dist > 1 ? dx / dist : 0;
        const normY = dist > 1 ? dy / dist : -1;

        desiredLookX = Math.max(-1, Math.min(1, normX)) * proximity;
        desiredLookY = Math.max(-1, Math.min(0.65, normY)) * proximity;
        const upFactor = Math.max(0, -desiredLookY);
        // Gently tilt head backward/sideways as he looks up tracking the mouse & snowball
        desiredTilt = desiredLookX * (0.15 + upFactor * 0.16);
        desiredAlert = proximity;

        const dangerousDrop =
          sm.tiers >= 3 || isStackTopTooLarge(watchBall.radius, sm.tierRadii);
        if (dangerousDrop && dist < 210 && dy < 35) {
          desiredNervous = Math.max(0, Math.min(1, 1 - dist / 210));
        }
      }

      const gazeBlend = Math.min(1, dt * 11);
      sm.lookX = (sm.lookX ?? 0) + (desiredLookX - (sm.lookX ?? 0)) * gazeBlend;
      sm.lookY = (sm.lookY ?? 0) + (desiredLookY - (sm.lookY ?? 0)) * gazeBlend;
      sm.headTilt = (sm.headTilt ?? 0) + (desiredTilt - (sm.headTilt ?? 0)) * gazeBlend;
      sm.alertIntensity =
        (sm.alertIntensity ?? 0) + (desiredAlert - (sm.alertIntensity ?? 0)) * gazeBlend;
      sm.nervousLevel =
        (sm.nervousLevel ?? 0) + (desiredNervous - (sm.nervousLevel ?? 0)) * gazeBlend;

      this.drawAnimatedSnowman(manCtx, sm, drawManX, drawManBaseY);
    }

    if (this.dropTargetHighlight) {
      const h = this.dropTargetHighlight;
      ctx.strokeStyle = h.willCollapse ? 'rgba(248, 113, 113, 0.88)' : 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 7. Render soft bottom viewport snowbank (including sculpted snow heaps from collapsed snowmen!)
    if (this.bottomDrift.length > 1) {
      const colW = this.width / (this.bottomDrift.length - 1);
      const bottomReach = isTouchSwipe ? 84 : 64;
      if (sweepActive && this.pointerY >= this.height - bottomReach) {
        const col = Math.min(this.driftCols - 1, Math.max(0, Math.floor((this.pointerX / this.width) * this.driftCols)));
        if (this.bottomDrift[col] > 3.5) {
          const swept = Math.min(isTouchSwipe ? 1.15 : 0.85, this.bottomDrift[col] - 2.5);
          this.bottomDrift[col] = Math.max(2.5, this.bottomDrift[col] - swept);
          if (activeRollBall) {
            if (Math.hypot(activeRollBall.x - this.pointerX, activeRollBall.y - (this.height - 10)) <= activeRollBall.radius + (isTouchSwipe ? 80 : 64)) {
              activeRollBall.radius = growSnowballRadiusFromSnowMass(
                activeRollBall.radius,
                swept,
                MAX_SNOWBALL_RADIUS
              );
            }
          } else {
            this.sweepCarryMass += swept;
            if (this.sweepCarryMass >= formThreshold && this.sweepCooldown <= 0) {
              this.sweepCarryMass = 0;
              this.sweepCooldown = isTouchSwipe ? 0.28 : 0.36;
              const created = this.spawnSnowball({
                x: this.pointerX + sweepDir * 10,
                y: this.height - 16,
                vx: sweepDir * (isTouchSwipe ? Math.max(76, Math.min(185, Math.abs(this.pointerVx) * 0.5)) : 68),
                vy: 0,
                radius: 8.5,
                surfaceId: null,
                shelfYOffset: 0,
              });
              if (created) {
                activeRollBall = created;
                this.activeRollBallId = created.id;
              }
            }
          }
        }
      }

      ctx.beginPath();
      ctx.moveTo(0, this.height);
      for (let c = 0; c < this.bottomDrift.length; c += 1) {
        const x = c * colW;
        const y = this.height - this.bottomDrift[c];
        if (c === 0) ctx.lineTo(x, y);
        else {
          const prevX = (c - 1) * colW;
          const prevY = this.height - this.bottomDrift[c - 1];
          const midX = (prevX + x) * 0.5;
          const midY = (prevY + y) * 0.5;
          ctx.quadraticCurveTo(prevX, prevY, midX, midY);
        }
      }
      ctx.lineTo(this.width, this.height);
      ctx.closePath();

      const bankGrad = ctx.createLinearGradient(0, this.height - 52, 0, this.height);
      bankGrad.addColorStop(0, 'rgba(250, 252, 255, 0.97)');
      bankGrad.addColorStop(0.6, 'rgba(232, 241, 252, 0.96)');
      bankGrad.addColorStop(1, 'rgba(203, 219, 238, 0.95)');
      ctx.fillStyle = bankGrad;
      ctx.fill();
    }

    // 8. Render crisp matte airborne snow puffs
    const puffSprite = this.flakeSprites[2];
    for (let i = this.puffs.length - 1; i >= 0; i -= 1) {
      const pf = this.puffs[i];
      pf.vy += 170 * dt;
      pf.x += pf.vx * dt;
      pf.y += pf.vy * dt;
      pf.alpha -= dt * 1.6;
      if (pf.alpha <= 0) {
        this.puffs.splice(i, 1);
        continue;
      }
      if (puffSprite && pf.y >= -30 && pf.y <= this.height + 30) {
        ctx.globalAlpha = Math.max(0, pf.alpha);
        ctx.drawImage(puffSprite, pf.x - pf.size, pf.y - pf.size, pf.size * 2, pf.size * 2);
      }
    }
    ctx.globalAlpha = 1;

    // 9. Render brief ephemeral canvas hint when an improperly stacked snowball collapses
    if (this.stackHints.length > 0) {
      ctx.save();
      ctx.font = '600 11.5px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = this.stackHints.length - 1; i >= 0; i -= 1) {
        const h = this.stackHints[i];
        h.age += dt;
        if (h.age >= h.duration) {
          this.stackHints.splice(i, 1);
          continue;
        }
        const progress = h.age / h.duration;
        const fadeIn = Math.min(1, h.age * 6);
        const fadeOut = progress > 0.68 ? Math.max(0, 1 - (progress - 0.68) / 0.32) : 1;
        const alpha = fadeIn * fadeOut;
        const floatY = h.y - progress * 22;

        const textW = ctx.measureText(h.text).width;
        const padX = 11;
        const boxW = textW + padX * 2;
        const boxH = 24;
        const bx = h.x - boxW * 0.5;
        const by = floatY - boxH * 0.5;

        ctx.globalAlpha = alpha * 0.94;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 7);
        ctx.fill();
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(h.text, h.x, floatY + 0.5);
      }
      ctx.restore();
    }

    this.pointerVx *= 0.84;
    this.pointerVy *= 0.84;
    this.sweepCarryMass *= Math.pow(0.45, dt);
  }
}
