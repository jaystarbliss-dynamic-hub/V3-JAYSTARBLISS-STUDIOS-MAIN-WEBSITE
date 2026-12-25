import type { TrackedSurface } from '../domSurfaceRegistry';

interface MapleLeaf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  rotSpeed: number;
  tiltPhase: number;
  tiltSpeed: number;
  size: number;
  swayPhase: number;
  spriteIdx: number;
  alpha: number;
  landedTimer: number;
}

const AUTUMN_LEAF_PALETTES: Array<{ base: string; tip: string; vein: string }> = [
  { base: '#F59E0B', tip: '#B45309', vein: '#78350F' }, // golden amber to copper
  { base: '#EA580C', tip: '#9A3412', vein: '#7C2D12' }, // burnt orange to rust
  { base: '#DC2626', tip: '#881337', vein: '#4C0519' }, // crimson to burgundy
  { base: '#D97706', tip: '#C2410C', vein: '#7C2D12' }, // sunlit maple orange
  { base: '#B91C1C', tip: '#7F1D1D', vein: '#450A0A' }, // deep autumn scarlet
];

function createVeinedMapleSprite(baseHex: string, tipHex: string, veinHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 56;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  g.translate(size / 2, size / 2);
  const r = 20;

  // Natural radial leaf pigment gradient (brighter near stem, richer roasted tone at tips)
  const grad = g.createRadialGradient(0, 4, 2, 0, -2, r * 1.15);
  grad.addColorStop(0, baseHex);
  grad.addColorStop(0.68, tipHex);
  grad.addColorStop(1, veinHex);
  g.fillStyle = grad;

  // Classic serrated maple silhouette
  g.beginPath();
  g.moveTo(0, -r);
  g.lineTo(r * 0.16, -r * 0.62);
  g.lineTo(r * 0.34, -r * 0.68);
  g.lineTo(r * 0.25, -r * 0.42);
  g.lineTo(r * 0.78, -r * 0.56);
  g.lineTo(r * 0.58, -r * 0.22);
  g.lineTo(r * 0.96, -r * 0.04);
  g.lineTo(r * 0.54, r * 0.18);
  g.lineTo(r * 0.68, r * 0.42);
  g.lineTo(r * 0.28, r * 0.36);
  g.lineTo(r * 0.36, r * 0.66);
  g.lineTo(0, r * 0.44);
  g.lineTo(-r * 0.36, r * 0.66);
  g.lineTo(-r * 0.28, r * 0.36);
  g.lineTo(-r * 0.68, r * 0.42);
  g.lineTo(-r * 0.54, r * 0.18);
  g.lineTo(-r * 0.96, -r * 0.04);
  g.lineTo(-r * 0.58, -r * 0.22);
  g.lineTo(-r * 0.78, -r * 0.56);
  g.lineTo(-r * 0.25, -r * 0.42);
  g.lineTo(-r * 0.34, -r * 0.68);
  g.lineTo(-r * 0.16, -r * 0.62);
  g.closePath();
  g.fill();

  // Soft golden edge highlight for natural sunlight translucency
  g.strokeStyle = 'rgba(254, 240, 138, 0.24)';
  g.lineWidth = 0.85;
  g.stroke();

  // Palmate leaf veins radiating from stem base
  g.strokeStyle = veinHex;
  g.globalAlpha = 0.65;
  g.lineWidth = 1.05;
  g.lineCap = 'round';
  g.beginPath();
  // Main stem
  g.moveTo(0, r * 0.98);
  g.lineTo(0, -r * 0.76);
  // Side lobe veins
  g.moveTo(0, r * 0.32);
  g.lineTo(r * 0.66, -r * 0.42);
  g.moveTo(0, r * 0.32);
  g.lineTo(-r * 0.66, -r * 0.42);
  g.moveTo(0, r * 0.38);
  g.lineTo(r * 0.78, -r * 0.02);
  g.moveTo(0, r * 0.38);
  g.lineTo(-r * 0.78, -r * 0.02);
  g.stroke();

  return c;
}

/**
 * Realistic Autumn Atmosphere Engine:
 * - Pre-baked veined Canadian maple leaves with natural gradient pigmentation
 * - 3D-like aerodynamic tumble & foreshortening (scaleY flutter)
 * - Natural resting on headings, cards, and viewport bottom with mouse swirl gusts
 * - Subtle warm amber twilight wash without replacing site theme
 */
export class AutumnEngine {
  private leaves: MapleLeaf[] = [];
  private width = 1280;
  private height = 800;
  private pointerX = -999;
  private pointerY = -999;
  private pointerVx = 0;
  private time = 0;

  private spritesReady = false;
  private leafSprites: Array<HTMLCanvasElement | null> = [];

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
  }

  private ensureSprites(): void {
    if (this.spritesReady) return;
    this.spritesReady = true;
    this.leafSprites = AUTUMN_LEAF_PALETTES.map((p) =>
      createVeinedMapleSprite(p.base, p.tip, p.vein)
    );
  }

  onPointerMove(x: number, y: number, vx: number): void {
    this.pointerX = x;
    this.pointerY = y;
    this.pointerVx = vx;
  }

  private spawnLeaf(randomY = false): MapleLeaf {
    return {
      x: Math.random() * this.width,
      y: randomY ? Math.random() * this.height : -22 - Math.random() * 40,
      vx: 10 + Math.random() * 20,
      vy: 22 + Math.random() * 26,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 2.0,
      tiltPhase: Math.random() * Math.PI * 2,
      tiltSpeed: 1.8 + Math.random() * 2.4,
      size: 16 + Math.random() * 14,
      swayPhase: Math.random() * Math.PI * 2,
      spriteIdx: Math.floor(Math.random() * AUTUMN_LEAF_PALETTES.length),
      alpha: 0.78 + Math.random() * 0.2,
      landedTimer: 0,
    };
  }

  updateAndRender(
    ctx: CanvasRenderingContext2D,
    dt: number,
    surfaces: TrackedSurface[],
    maxParticles: number,
    intensityScale: number
  ): void {
    this.ensureSprites();
    this.time += dt;

    // 1. Subtle warm amber twilight tint along top horizon
    const twilightGrad = ctx.createLinearGradient(0, 0, 0, this.height * 0.35);
    twilightGrad.addColorStop(0, `rgba(194, 65, 12, ${(0.075 * intensityScale).toFixed(3)})`);
    twilightGrad.addColorStop(1, 'rgba(194, 65, 12, 0)');
    ctx.fillStyle = twilightGrad;
    ctx.fillRect(0, 0, this.width, this.height * 0.35);

    const target = Math.min(44, Math.max(12, Math.round(maxParticles * 0.55)));
    while (this.leaves.length < target) {
      this.leaves.push(this.spawnLeaf(true));
    }
    if (this.leaves.length > target) this.leaves.length = target;

    const gust = Math.sin(this.time * 0.65) * 18 + Math.cos(this.time * 0.28) * 12;

    for (let i = 0; i < this.leaves.length; i += 1) {
      const lf = this.leaves[i];

      const dx = lf.x - this.pointerX;
      const dy = lf.y - this.pointerY;
      const distSq = dx * dx + dy * dy;

      if (distSq < 8100 && distSq > 1) {
        const dist = Math.sqrt(distSq);
        const push = (1 - dist / 90) * 140 * dt;
        lf.landedTimer = 0;
        lf.vx += (dx / dist) * push + this.pointerVx * 0.1 * dt;
        lf.vy = Math.min(lf.vy, -36);
        lf.rotSpeed += (dx >= 0 ? 1 : -1) * 4 * dt;
      }

      if (lf.landedTimer > 0) {
        lf.landedTimer -= dt;
        if (lf.landedTimer <= 0) {
          this.leaves[i] = this.spawnLeaf(false);
          continue;
        }
      } else {
        lf.swayPhase += dt * 2.0;
        lf.tiltPhase += lf.tiltSpeed * dt;
        lf.rot += lf.rotSpeed * dt;
        lf.vx = lf.vx * 0.96 + gust * 0.04;
        lf.vy = Math.min(56, lf.vy + 20 * dt);
        lf.x += (lf.vx + Math.sin(lf.swayPhase) * 24) * dt;
        lf.y += lf.vy * dt;

        let landed = false;
        if (lf.vy > 0) {
          for (let sIdx = 0; sIdx < surfaces.length; sIdx += 1) {
            const s = surfaces[sIdx];
            if (s.kind === 'button') continue;
            if (lf.x >= s.left + 8 && lf.x <= s.right - 8 && lf.y >= s.top - 2 && lf.y <= s.top + 4) {
              lf.y = s.top - 1;
              lf.landedTimer = 4.5 + Math.random() * 4;
              landed = true;
              break;
            }
          }
        }
        if (!landed && lf.y >= this.height - 7) {
          lf.y = this.height - 6;
          lf.landedTimer = 5 + Math.random() * 4;
        }
        if (lf.x > this.width + 26) lf.x = -20;
        if (lf.x < -26) lf.x = this.width + 20;
      }

      const sprite = this.leafSprites[lf.spriteIdx % this.leafSprites.length];
      if (!sprite) continue;

      const scaleY = lf.landedTimer > 0 ? 0.55 : 0.34 + 0.66 * Math.abs(Math.cos(lf.tiltPhase));
      ctx.save();
      ctx.translate(lf.x, lf.y);
      ctx.rotate(lf.rot);
      ctx.scale(1, scaleY);
      ctx.globalAlpha = lf.landedTimer > 0 ? Math.min(lf.alpha, lf.landedTimer * 0.45) : lf.alpha;
      ctx.drawImage(sprite, -lf.size * 0.5, -lf.size * 0.5, lf.size, lf.size);
      ctx.restore();
    }

    this.pointerVx *= 0.85;
  }
}
