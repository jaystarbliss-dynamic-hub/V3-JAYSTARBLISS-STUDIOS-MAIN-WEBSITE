interface GrassBlade {
  x: number;
  height: number;
  width: number;
  lean: number;
  phase: number;
  depth: number; // 0 = shadowed back layer, 1 = sunlit front layer
}

interface SunMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  warm: boolean;
}

function createSunlightBokehSprite(core: string, mid: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 48;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;
  const h = size / 2;
  const grad = g.createRadialGradient(h, h, 1, h, h, h * 0.95);
  grad.addColorStop(0, core);
  grad.addColorStop(0.35, mid);
  grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(h, h, h * 0.95, 0, Math.PI * 2);
  g.fill();
  return c;
}

/**
 * Realistic Atmospheric Summer Engine:
 * - Volumetric golden sunlight radiance & soft feathery diagonal god-rays
 * - Pre-baked warm sunlit bokeh pollen/air motes drifting upward
 * - Layered backlit translucent meadow grass tufts with central rib highlights
 * Paired with lazy-loaded composite Three.js SummerBeachBall3D when GPU budget permits.
 */
export class SummerEngine {
  private blades: GrassBlade[] = [];
  private motes: SunMote[] = [];
  private width = 1280;
  private height = 800;
  private time = 0;

  private spritesReady = false;
  private warmMoteSprite: HTMLCanvasElement | null = null;
  private ivoryMoteSprite: HTMLCanvasElement | null = null;

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
    this.rebuildGrass();
  }

  private ensureSprites(): void {
    if (this.spritesReady) return;
    this.spritesReady = true;
    this.warmMoteSprite = createSunlightBokehSprite('rgba(255,251,235,0.9)', 'rgba(253,224,71,0.34)');
    this.ivoryMoteSprite = createSunlightBokehSprite('rgba(255,255,255,0.85)', 'rgba(254,249,195,0.28)');
  }

  private rebuildGrass(): void {
    const blades: GrassBlade[] = [];
    const clusterCenters = [
      this.width * 0.035,
      this.width * 0.085,
      this.width * 0.915,
      this.width * 0.965,
    ];
    let idx = 0;
    for (const cx of clusterCenters) {
      for (let k = 0; k < 9; k += 1) {
        idx += 1;
        blades.push({
          x: cx + (k - 4) * 7,
          height: 32 + ((idx * 17) % 40),
          width: 4.5 + (k % 3) * 1.2,
          lean: (k - 4) * 5.2,
          phase: idx * 0.58,
          depth: k % 2 === 0 ? 1 : 0,
        });
      }
    }
    // Render shadowed back blades first, sunlit front blades second
    blades.sort((a, b) => a.depth - b.depth);
    this.blades = blades;
  }

  updateAndRender(
    ctx: CanvasRenderingContext2D,
    dt: number,
    maxParticles: number,
    intensityScale: number
  ): void {
    this.ensureSprites();
    this.time += dt;
    if (this.blades.length === 0) this.rebuildGrass();

    // 1. Warm volumetric sunlight bloom from top-right sky
    const sunX = this.width * 0.91;
    const sunY = -28;
    const sunRadius = Math.min(this.width, this.height) * 0.68;
    const glow = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, sunRadius);
    const alphaCap = Math.min(0.24, 0.13 * intensityScale);
    glow.addColorStop(0, `rgba(255, 251, 235, ${alphaCap.toFixed(3)})`);
    glow.addColorStop(0.35, `rgba(254, 240, 138, ${(alphaCap * 0.62).toFixed(3)})`);
    glow.addColorStop(0.7, `rgba(251, 191, 36, ${(alphaCap * 0.22).toFixed(3)})`);
    glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, this.width, this.height * 0.7);

    // Soft feathery atmospheric light shafts (gradient fade-out along beam length)
    ctx.save();
    for (let r = 0; r < 4; r += 1) {
      const ang = 1.98 + r * 0.19 + Math.sin(this.time * 0.32 + r * 1.4) * 0.025;
      const len = Math.max(this.width, this.height) * 0.68;
      const ex = sunX + Math.cos(ang) * len;
      const ey = sunY + Math.sin(ang) * len;
      const rayGrad = ctx.createLinearGradient(sunX, sunY, ex, ey);
      const rayAlpha = (0.042 + 0.015 * Math.sin(this.time * 0.7 + r)) * intensityScale;
      rayGrad.addColorStop(0, `rgba(255, 251, 235, ${rayAlpha.toFixed(3)})`);
      rayGrad.addColorStop(0.55, `rgba(254, 240, 138, ${(rayAlpha * 0.45).toFixed(3)})`);
      rayGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');

      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(sunX, sunY);
      ctx.lineTo(sunX + Math.cos(ang - 0.055) * len, sunY + Math.sin(ang - 0.055) * len);
      ctx.lineTo(sunX + Math.cos(ang + 0.055) * len, sunY + Math.sin(ang + 0.055) * len);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 2. Soft pre-baked warm bokeh pollen / sunlit dust motes
    const moteTarget = Math.min(26, Math.max(10, Math.round(maxParticles * 0.34)));
    while (this.motes.length < moteTarget) {
      this.motes.push({
        x: Math.random() * this.width,
        y: Math.random() * (this.height * 0.78),
        vx: (Math.random() - 0.5) * 9,
        vy: -4 - Math.random() * 8,
        size: 8 + Math.random() * 14,
        phase: Math.random() * Math.PI * 2,
        warm: Math.random() > 0.35,
      });
    }
    if (this.motes.length > moteTarget) this.motes.length = moteTarget;

    for (let i = 0; i < this.motes.length; i += 1) {
      const m = this.motes[i];
      m.phase += dt * 1.75;
      m.x += (m.vx + Math.sin(m.phase * 0.8) * 5) * dt;
      m.y += m.vy * dt;
      if (m.y < -18) {
        m.y = this.height * 0.76;
        m.x = Math.random() * this.width;
      }
      const alpha = (0.24 + Math.sin(m.phase) * 0.2) * Math.min(1.2, intensityScale);
      if (alpha <= 0.02) continue;
      const sprite = m.warm ? this.warmMoteSprite : this.ivoryMoteSprite;
      if (sprite) {
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, m.x - m.size * 0.5, m.y - m.size * 0.5, m.size, m.size);
      }
    }
    ctx.globalAlpha = 1;

    // 3. Layered backlit translucent meadow grass blades along lower edges
    for (let i = 0; i < this.blades.length; i += 1) {
      const b = this.blades[i];
      const sway = Math.sin(this.time * 1.45 + b.phase) * 7.5;
      const tipX = b.x + b.lean + sway;
      const tipY = this.height - b.height;

      const bladeGrad = ctx.createLinearGradient(b.x, this.height, tipX, tipY);
      if (b.depth === 0) {
        bladeGrad.addColorStop(0, 'rgba(20, 83, 45, 0.72)');
        bladeGrad.addColorStop(1, 'rgba(22, 163, 74, 0.52)');
      } else {
        bladeGrad.addColorStop(0, 'rgba(21, 128, 61, 0.76)');
        bladeGrad.addColorStop(0.65, 'rgba(74, 222, 128, 0.64)');
        bladeGrad.addColorStop(1, 'rgba(190, 242, 100, 0.68)');
      }

      ctx.fillStyle = bladeGrad;
      ctx.beginPath();
      ctx.moveTo(b.x - b.width * 0.5, this.height);
      ctx.quadraticCurveTo(b.x + (b.lean + sway) * 0.45, this.height - b.height * 0.55, tipX, tipY);
      ctx.quadraticCurveTo(
        b.x + b.width * 0.5 + (b.lean + sway) * 0.35,
        this.height - b.height * 0.5,
        b.x + b.width * 0.5,
        this.height
      );
      ctx.closePath();
      ctx.fill();

      // Sunlit center leaf rib on front blades
      if (b.depth === 1) {
        ctx.strokeStyle = 'rgba(254, 249, 195, 0.28)';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(b.x, this.height);
        ctx.quadraticCurveTo(b.x + (b.lean + sway) * 0.4, this.height - b.height * 0.52, tipX, tipY + 2);
        ctx.stroke();
      }
    }
  }
}
