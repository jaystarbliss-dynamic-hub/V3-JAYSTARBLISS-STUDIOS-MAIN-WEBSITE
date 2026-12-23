/**
 * Autumn Atmosphere Engine for Jaystarbliss Studios.
 *
 * Features:
 * - Authentic 5-pointed serrated Canadian maple leaf silhouettes in varied autumn hues
 *   (burnt orange, copper, rust, deep crimson, burgundy, warm amber, rich brown)
 * - Natural drifting, gliding, 3D-like tumbling flip, and wind gusts
 * - Leaves settle briefly on heading & container top edges, then slide off in gusts
 * - Passive cursor/touch pointer brushing scatters settled & nearby leaves organically
 * - Subtle withering corner branches at upper viewport margins
 * - Refined dusky warm twilight upper glow on homepage/public views (preserving full readability)
 */

import type { RegisteredSurface } from '../domSurfaceRegistry';

interface MapleLeaf {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  rotSpeed: number;
  flipPhase: number;
  flipSpeed: number;
  swayPhase: number;
  color: string;
  veinColor: string;
  opacity: number;
  /** Settled surface state */
  settledSurfaceId: string | null;
  settledOffsetX: number;
  settledTimer: number;
}

const LEAF_PALETTE: Array<[string, string]> = [
  ['#C2410C', '#7C2D12'], // Burnt orange
  ['#B45309', '#78350F'], // Copper amber
  ['#9A3412', '#5C1E0A'], // Rust
  ['#B91C1C', '#7F1D1D'], // Deep crimson
  ['#881337', '#4C0519'], // Burgundy
  ['#D97706', '#92400E'], // Golden amber
  ['#78350F', '#451A03'], // Warm autumn brown
];

export class AutumnEngine {
  private leaves: MapleLeaf[] = [];
  private width = 1280;
  private height = 720;
  private targetLeaves = 28;
  private intensityMul = 0.7;
  private allowTwilight = true;
  private windCurrent = 12;
  private windTarget = 16;
  private windTimer = 0;
  private time = 0;

  constructor() {
    for (let i = 0; i < 76; i += 1) {
      const [color, vein] = LEAF_PALETTE[i % LEAF_PALETTE.length];
      this.leaves.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 10,
        rot: 0,
        rotSpeed: 0,
        flipPhase: 0,
        flipSpeed: 2,
        swayPhase: 0,
        color,
        veinColor: vein,
        opacity: 0.85,
        settledSurfaceId: null,
        settledOffsetX: 0,
        settledTimer: 0,
      });
    }
  }

  configure(params: {
    width: number;
    height: number;
    maxLeaves: number;
    intensityMultiplier: number;
    allowTwilight: boolean;
  }): void {
    const firstInit = this.time === 0;
    this.width = Math.max(320, params.width);
    this.height = Math.max(320, params.height);
    this.targetLeaves = Math.min(this.leaves.length, Math.max(0, params.maxLeaves));
    this.intensityMul = Math.max(0.35, Math.min(1.6, params.intensityMultiplier));
    this.allowTwilight = params.allowTwilight;

    for (let i = 0; i < this.leaves.length; i += 1) {
      const l = this.leaves[i];
      if (i < this.targetLeaves) {
        if (!l.active) {
          this.resetLeaf(l, firstInit ? Math.random() * this.height : -20 - Math.random() * 120);
        }
      } else {
        l.active = false;
      }
    }
  }

  reset(): void {
    for (const l of this.leaves) l.active = false;
    this.time = 0;
  }

  private resetLeaf(l: MapleLeaf, startY: number): void {
    const [color, vein] = LEAF_PALETTE[Math.floor(Math.random() * LEAF_PALETTE.length)];
    l.active = true;
    l.x = Math.random() * (this.width + 120) - 60;
    l.y = startY;
    l.vx = (Math.random() - 0.35) * 20;
    l.vy = 22 + Math.random() * 24;
    l.size = 7.5 + Math.random() * 6.5;
    l.rot = Math.random() * Math.PI * 2;
    l.rotSpeed = (Math.random() - 0.5) * 2.1;
    l.flipPhase = Math.random() * Math.PI * 2;
    l.flipSpeed = 1.4 + Math.random() * 2.2;
    l.swayPhase = Math.random() * Math.PI * 2;
    l.color = color;
    l.veinColor = vein;
    l.opacity = 0.65 + Math.random() * 0.28;
    l.settledSurfaceId = null;
    l.settledOffsetX = 0;
    l.settledTimer = 0;
  }

  /**
   * Gentle cursor/touch interaction: brushing past settled or floating leaves scatters them softly.
   */
  handlePointerMove(x: number, y: number, vx: number, vy: number): void {
    const speed = Math.hypot(vx, vy);
    if (speed < 20) return;

    for (let i = 0; i < this.targetLeaves; i += 1) {
      const l = this.leaves[i];
      if (!l.active) continue;
      const dx = l.x - x;
      const dy = l.y - y;
      const distSq = dx * dx + dy * dy;
      if (distSq < 68 * 68) {
        const dist = Math.max(8, Math.sqrt(distSq));
        const push = (1 - dist / 68) * Math.min(120, speed * 0.35);
        l.settledSurfaceId = null;
        l.vx += (dx / dist) * push + vx * 0.14;
        l.vy += Math.min(-24, (dy / dist) * push - 26);
        l.rotSpeed = (Math.random() - 0.5) * 6;
      }
    }
  }

  update(dt: number, surfaces: RegisteredSurface[], reducedMotion: boolean): void {
    const safeDt = Math.min(0.05, Math.max(0.004, dt));
    if (reducedMotion) return;
    this.time += safeDt;

    // Gentle autumn wind gusts
    this.windTimer -= safeDt;
    if (this.windTimer <= 0) {
      this.windTimer = 3.2 + Math.random() * 5;
      this.windTarget = (Math.random() - 0.3) * 44;
    }
    this.windCurrent += (this.windTarget - this.windCurrent) * Math.min(1, safeDt * 0.9);

    const surfaceMap = new Map<string, RegisteredSurface>();
    for (let i = 0; i < surfaces.length; i += 1) {
      surfaceMap.set(surfaces[i].id, surfaces[i]);
    }

    for (let i = 0; i < this.targetLeaves; i += 1) {
      const l = this.leaves[i];
      if (!l.active) continue;

      if (l.settledSurfaceId) {
        const surf = surfaceMap.get(l.settledSurfaceId);
        if (!surf) {
          l.settledSurfaceId = null;
        } else {
          l.x = surf.left + l.settledOffsetX;
          l.y = surf.top - l.size * 0.18;
          l.settledTimer -= safeDt;
          // Slide & flutter off when gust strengthens or rest timer completes
          if (l.settledTimer <= 0 || Math.abs(this.windCurrent) > 28) {
            l.settledSurfaceId = null;
            l.vx = this.windCurrent * 0.9 + (Math.random() - 0.5) * 28;
            l.vy = -12 - Math.random() * 14;
            l.rotSpeed = (Math.random() - 0.5) * 3.5;
          }
          continue;
        }
      }

      l.swayPhase += safeDt * 1.8;
      l.flipPhase += l.flipSpeed * safeDt;
      l.rot += l.rotSpeed * safeDt;

      // Air drag toward gentle autumn glide speed
      l.vx *= 1 - safeDt * 1.2;
      l.vy += (28 - l.vy) * Math.min(1, safeDt * 1.4);

      const prevY = l.y;
      l.x += (l.vx + this.windCurrent * 0.72 + Math.sin(l.swayPhase) * 24) * safeDt;
      l.y += (l.vy + Math.cos(l.swayPhase * 0.8) * 6) * safeDt;

      // Wrap horizontally
      if (l.x < -45) l.x = this.width + 40;
      else if (l.x > this.width + 45) l.x = -40;

      // Occasional landing on visible card or heading top edge
      if (l.vy > 8 && l.y > 24 && l.y < this.height - 40 && Math.random() < 0.25) {
        for (let s = 0; s < surfaces.length; s += 1) {
          const surf = surfaces[s];
          if (surf.kind !== 'card' && surf.kind !== 'heading') continue;
          if (l.x < surf.left + 12 || l.x > surf.right - 12) continue;
          if (prevY <= surf.top + 3 && l.y >= surf.top - 2) {
            l.settledSurfaceId = surf.id;
            l.settledOffsetX = l.x - surf.left;
            l.settledTimer = 3.2 + Math.random() * 5.0;
            l.rot = (Math.random() - 0.5) * 0.55;
            break;
          }
        }
      }

      if (l.y > this.height + 28) {
        this.resetLeaf(l, -18 - Math.random() * 60);
      }
    }
  }

  /**
   * Draws an authentic 5-lobed serrated Canadian Maple leaf with petiole stem and delicate veins.
   */
  private drawCanadianMapleLeaf(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    rot: number,
    flipScaleY: number,
    color: string,
    veinColor: string,
    opacity: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, 0.35 + 0.65 * Math.abs(flipScaleY));
    ctx.globalAlpha = opacity;

    const s = size;
    ctx.fillStyle = color;
    ctx.beginPath();
    // Base center above petiole
    ctx.moveTo(0, s * 0.52);
    // Right bottom minor lobe
    ctx.lineTo(s * 0.52, s * 0.42);
    ctx.lineTo(s * 0.36, s * 0.22);
    // Right main lateral lobe (3 serrated tips)
    ctx.lineTo(s * 0.92, s * 0.08);
    ctx.lineTo(s * 0.72, -s * 0.08);
    ctx.lineTo(s * 0.82, -s * 0.34);
    ctx.lineTo(s * 0.48, -s * 0.24);
    ctx.lineTo(s * 0.34, -s * 0.14);
    // Central crown lobe (3 serrated tips)
    ctx.lineTo(s * 0.38, -s * 0.64);
    ctx.lineTo(s * 0.18, -s * 0.56);
    ctx.lineTo(0, -s * 0.98);
    ctx.lineTo(-s * 0.18, -s * 0.56);
    ctx.lineTo(-s * 0.38, -s * 0.64);
    ctx.lineTo(-s * 0.34, -s * 0.14);
    // Left main lateral lobe (mirrored)
    ctx.lineTo(-s * 0.48, -s * 0.24);
    ctx.lineTo(-s * 0.82, -s * 0.34);
    ctx.lineTo(-s * 0.72, -s * 0.08);
    ctx.lineTo(-s * 0.92, s * 0.08);
    // Left bottom minor lobe
    ctx.lineTo(-s * 0.36, s * 0.22);
    ctx.lineTo(-s * 0.52, s * 0.42);
    ctx.closePath();
    ctx.fill();

    // Subtle petiole stem & central veins
    ctx.strokeStyle = veinColor;
    ctx.lineWidth = Math.max(0.7, s * 0.08);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, s * 0.95);
    ctx.lineTo(0, -s * 0.65);
    ctx.moveTo(0, s * 0.25);
    ctx.lineTo(s * 0.58, -s * 0.16);
    ctx.moveTo(0, s * 0.25);
    ctx.lineTo(-s * 0.58, -s * 0.16);
    ctx.stroke();

    ctx.restore();
  }

  private drawWitheringCornerBranch(ctx: CanvasRenderingContext2D, rightSide: boolean): void {
    const sway = Math.sin(this.time * 0.9 + (rightSide ? 1.8 : 0)) * 3.5;
    ctx.save();
    if (rightSide) {
      ctx.translate(this.width, 0);
      ctx.scale(-1, 1);
    }

    ctx.strokeStyle = 'rgba(92, 51, 23, 0.48)';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, 18);
    ctx.quadraticCurveTo(46, 32 + sway * 0.4, 108, 22 + sway);
    ctx.moveTo(36, 28 + sway * 0.3);
    ctx.quadraticCurveTo(60, 48 + sway * 0.5, 84, 58 + sway * 0.7);
    ctx.moveTo(64, 26 + sway * 0.6);
    ctx.quadraticCurveTo(86, 12 + sway * 0.7, 112, 4 + sway * 0.9);
    ctx.stroke();

    // A few clinging late-autumn maple leaves on the branch
    this.drawCanadianMapleLeaf(ctx, 84, 58 + sway * 0.7, 8.5, 0.5 + sway * 0.02, 0.85, '#B45309', '#78350F', 0.78);
    this.drawCanadianMapleLeaf(ctx, 108, 22 + sway, 9.2, -0.35 + sway * 0.02, 0.9, '#C2410C', '#7C2D12', 0.82);
    this.drawCanadianMapleLeaf(ctx, 56, 40 + sway * 0.45, 7.2, 0.8, 0.75, '#9A3412', '#5C1E0A', 0.7);
    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, _surfaces: RegisteredSurface[]): void {
    // 1. Subtle dusky twilight evening upper horizon glow (homepage / public views only; never harms readability!)
    if (this.allowTwilight) {
      const alpha = Math.min(0.16, 0.095 * this.intensityMul);
      const twilightH = Math.min(340, this.height * 0.42);
      ctx.save();
      const grad = ctx.createLinearGradient(0, 0, 0, twilightH);
      grad.addColorStop(0, `rgba(49, 46, 129, ${alpha * 1.15})`); // Deep dusk indigo
      grad.addColorStop(0.45, `rgba(154, 52, 18, ${alpha * 0.75})`); // Warm amber-crimson dusk
      grad.addColorStop(0.8, `rgba(217, 119, 6, ${alpha * 0.28})`);
      grad.addColorStop(1, 'rgba(217, 119, 6, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, twilightH);
      ctx.restore();
    }

    // 2. Subtle withering autumn branches in upper left & right corners
    this.drawWitheringCornerBranch(ctx, false);
    this.drawWitheringCornerBranch(ctx, true);

    // 3. Drifting & settled Canadian maple leaves
    for (let i = 0; i < this.targetLeaves; i += 1) {
      const l = this.leaves[i];
      if (!l.active) continue;
      this.drawCanadianMapleLeaf(
        ctx,
        l.x,
        l.y,
        l.size,
        l.rot,
        l.settledSurfaceId ? 0.95 : Math.cos(l.flipPhase),
        l.color,
        l.veinColor,
        l.opacity
      );
    }
  }
}
