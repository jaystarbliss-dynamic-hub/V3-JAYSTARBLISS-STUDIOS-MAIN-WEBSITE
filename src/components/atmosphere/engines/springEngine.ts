import type { TrackedSurface } from '../domSurfaceRegistry';

type FlowerVariety = 'sunflower' | 'rose' | 'lily' | 'daisy' | 'wildflower';

interface SpringPlant {
  anchorX: number;
  anchorY: number;
  maxHeight: number;
  growth: number;
  variety: FlowerVariety;
  swayPhase: number;
  lean: number;
}

interface SpringPetal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  rotSpeed: number;
  tiltPhase: number;
  tiltSpeed: number;
  size: number;
  spriteIdx: number;
  alpha: number;
}

interface SpringButterfly {
  x: number;
  y: number;
  vx: number;
  vy: number;
  wingPhase: number;
  spriteIdx: number;
  size: number;
}

interface FlowerSpec {
  variety: FlowerVariety;
  outerHex: string;
  innerHex: string;
  centerLight: string;
  centerDark: string;
}

const FLOWER_SPECS: FlowerSpec[] = [
  {
    variety: 'sunflower',
    outerHex: '#F59E0B',
    innerHex: '#FEF08A',
    centerLight: '#92400E',
    centerDark: '#451A03',
  },
  {
    variety: 'rose',
    outerHex: '#E11D48',
    innerHex: '#FDA4AF',
    centerLight: '#9F1239',
    centerDark: '#4C0519',
  },
  {
    variety: 'lily',
    outerHex: '#E2E8F0',
    innerHex: '#FFFFFF',
    centerLight: '#FDE047',
    centerDark: '#CA8A04',
  },
  {
    variety: 'daisy',
    outerHex: '#F1F5F9',
    innerHex: '#FFFFFF',
    centerLight: '#FACC15',
    centerDark: '#B45309',
  },
  {
    variety: 'wildflower',
    outerHex: '#7C3AED',
    innerHex: '#DDD6FE',
    centerLight: '#FEF08A',
    centerDark: '#CA8A04',
  },
];

function createFlowerHeadSprite(spec: FlowerSpec): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 48;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  const cx = size / 2;
  const cy = size / 2;
  const r = 16;
  const petalCount =
    spec.variety === 'sunflower' ? 12 : spec.variety === 'lily' ? 6 : spec.variety === 'rose' ? 9 : 10;

  // Back petal ring for botanical depth
  for (let pass = 0; pass < 2; pass += 1) {
    const offset = pass === 0 ? 0 : Math.PI / petalCount;
    const scale = pass === 0 ? 1 : 0.78;
    for (let i = 0; i < petalCount; i += 1) {
      const a = (i / petalCount) * Math.PI * 2 + offset;
      g.save();
      g.translate(cx, cy);
      g.rotate(a);

      const pLen = r * 0.92 * scale;
      const pWid = r * (spec.variety === 'rose' ? 0.44 : 0.34) * scale;
      const grad = g.createLinearGradient(2, 0, pLen, 0);
      grad.addColorStop(0, spec.outerHex);
      grad.addColorStop(0.55, spec.innerHex);
      grad.addColorStop(1, spec.outerHex);
      g.fillStyle = grad;

      g.beginPath();
      g.moveTo(2, 0);
      g.bezierCurveTo(pLen * 0.35, -pWid, pLen * 0.88, -pWid * 0.65, pLen, 0);
      g.bezierCurveTo(pLen * 0.88, pWid * 0.65, pLen * 0.35, pWid, 2, 0);
      g.closePath();
      g.fill();

      // Delicate central petal vein
      g.strokeStyle = 'rgba(255,255,255,0.28)';
      g.lineWidth = 0.65;
      g.beginPath();
      g.moveTo(3, 0);
      g.lineTo(pLen * 0.78, 0);
      g.stroke();

      g.restore();
    }
  }

  // Shaded botanical stamen/disc center
  const centerR = spec.variety === 'sunflower' ? 6.4 : 4.8;
  const cGrad = g.createRadialGradient(cx - 1.5, cy - 1.5, 0.8, cx, cy, centerR);
  cGrad.addColorStop(0, spec.centerLight);
  cGrad.addColorStop(1, spec.centerDark);
  g.fillStyle = cGrad;
  g.beginPath();
  g.arc(cx, cy, centerR, 0, Math.PI * 2);
  g.fill();

  // Subtle pollen speckles
  g.fillStyle = 'rgba(254, 249, 195, 0.55)';
  for (let d = 0; d < 6; d += 1) {
    const da = (d / 6) * Math.PI * 2;
    g.beginPath();
    g.arc(cx + Math.cos(da) * (centerR * 0.52), cy + Math.sin(da) * (centerR * 0.52), 0.75, 0, Math.PI * 2);
    g.fill();
  }

  return c;
}

function createCurledPetalSprite(lightHex: string, midHex: string, edgeHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 28;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  g.translate(size / 2, size / 2);
  const grad = g.createRadialGradient(-2, -3, 1, 0, 0, 11);
  grad.addColorStop(0, lightHex);
  grad.addColorStop(0.6, midHex);
  grad.addColorStop(1, edgeHex);
  g.fillStyle = grad;

  g.beginPath();
  g.moveTo(-10, 2);
  g.bezierCurveTo(-7, -8, 6, -9, 10, -1);
  g.bezierCurveTo(6, 7, -5, 9, -10, 2);
  g.closePath();
  g.fill();

  g.strokeStyle = 'rgba(255,255,255,0.38)';
  g.lineWidth = 0.7;
  g.beginPath();
  g.moveTo(-7, 1);
  g.quadraticCurveTo(0, -2, 7, -1);
  g.stroke();

  return c;
}

function createButterflyWingSprite(outerHex: string, innerHex: string, rimHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 36;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  // Draw right-side upper + lower wing anchored at x=4, y=18
  const grad = g.createRadialGradient(12, 14, 2, 16, 18, 17);
  grad.addColorStop(0, innerHex);
  grad.addColorStop(0.68, outerHex);
  grad.addColorStop(1, rimHex);
  g.fillStyle = grad;

  // Forewing
  g.beginPath();
  g.moveTo(4, 17);
  g.bezierCurveTo(10, 3, 29, 2, 31, 13);
  g.bezierCurveTo(28, 19, 14, 20, 4, 18);
  g.closePath();
  g.fill();

  // Hindwing
  g.beginPath();
  g.moveTo(4, 18);
  g.bezierCurveTo(15, 19, 25, 22, 22, 30);
  g.bezierCurveTo(15, 33, 6, 27, 4, 19);
  g.closePath();
  g.fill();

  // Fine dark wing veins & white marginal dots
  g.strokeStyle = 'rgba(30, 41, 59, 0.45)';
  g.lineWidth = 0.75;
  g.beginPath();
  g.moveTo(5, 17);
  g.quadraticCurveTo(16, 10, 27, 11);
  g.moveTo(5, 18);
  g.quadraticCurveTo(15, 22, 20, 27);
  g.stroke();

  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.beginPath();
  g.arc(26, 11, 1.3, 0, Math.PI * 2);
  g.arc(23, 15, 1.0, 0, Math.PI * 2);
  g.fill();

  return c;
}

/**
 * Realistic Botanical Spring Engine:
 * - Pre-baked shaded multi-layer botanical flower heads with delicate petal veining
 * - Curved tapered stems & veined leaves gently swaying in spring breeze
 * - Curled drifting blossom petals with 3D-like flutter foreshortening
 * - Detailed veined butterflies gliding organically across the viewport
 */
export class SpringEngine {
  private plants: SpringPlant[] = [];
  private petals: SpringPetal[] = [];
  private butterflies: SpringButterfly[] = [];
  private width = 1280;
  private height = 800;
  private time = 0;
  private lastAnchorSignature = '';

  private spritesReady = false;
  private flowerSprites: Record<FlowerVariety, HTMLCanvasElement | null> = {
    sunflower: null,
    rose: null,
    lily: null,
    daisy: null,
    wildflower: null,
  };
  private petalSprites: Array<HTMLCanvasElement | null> = [];
  private wingSprites: Array<HTMLCanvasElement | null> = [];

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
  }

  private ensureSprites(): void {
    if (this.spritesReady) return;
    this.spritesReady = true;
    for (const spec of FLOWER_SPECS) {
      this.flowerSprites[spec.variety] = createFlowerHeadSprite(spec);
    }
    this.petalSprites = [
      createCurledPetalSprite('#FFF1F2', '#FBCFE8', '#F472B6'),
      createCurledPetalSprite('#FFFFFF', '#FCE7F3', '#FDA4AF'),
      createCurledPetalSprite('#FEFCE8', '#FEF08A', '#FACC15'),
      createCurledPetalSprite('#F5F3FF', '#DDD6FE', '#A78BFA'),
    ];
    this.wingSprites = [
      createButterflyWingSprite('#FB923C', '#FEF08A', '#7C2D12'), // Monarch-inspired amber
      createButterflyWingSprite('#38BDF8', '#E0F2FE', '#1E3A8A'), // Morpho blue
      createButterflyWingSprite('#F472B6', '#FCE7F3', '#831843'), // Rose swallowtail
    ];
  }

  private syncPlants(surfaces: TrackedSurface[], maxAnchors: number): void {
    const sig = `${Math.round(this.width)}x${Math.round(this.height)}:${surfaces.length}:${maxAnchors}`;
    if (sig === this.lastAnchorSignature && this.plants.length > 0) return;
    this.lastAnchorSignature = sig;

    const next: SpringPlant[] = [];
    const edgeCount = Math.min(maxAnchors, Math.max(5, Math.round(this.width / 150)));
    for (let i = 0; i < edgeCount; i += 1) {
      const spec = FLOWER_SPECS[i % FLOWER_SPECS.length];
      next.push({
        anchorX: ((i + 0.5) / edgeCount) * this.width + (i % 2 === 0 ? -1 : 1) * 14,
        anchorY: this.height - 1,
        maxHeight: 32 + (i % 4) * 10,
        growth: 0.14,
        variety: spec.variety,
        swayPhase: i * 0.9,
        lean: (i % 2 === 0 ? 1 : -1) * (4 + (i % 3) * 3),
      });
    }

    let extras = 0;
    for (const s of surfaces) {
      if (extras >= Math.min(4, Math.floor(maxAnchors / 3))) break;
      if (s.kind !== 'heading' && s.kind !== 'card') continue;
      if (s.bottom < 120 || s.bottom > this.height - 60) continue;
      const spec = FLOWER_SPECS[(extras + 2) % FLOWER_SPECS.length];
      next.push({
        anchorX: Math.min(this.width - 20, s.right - 14),
        anchorY: s.bottom,
        maxHeight: 22 + (extras % 2) * 7,
        growth: 0.12,
        variety: spec.variety,
        swayPhase: extras * 1.3 + 0.5,
        lean: 5,
      });
      extras += 1;
    }

    this.plants = next;
  }

  updateAndRender(
    ctx: CanvasRenderingContext2D,
    dt: number,
    surfaces: TrackedSurface[],
    maxParticles: number,
    maxAnchors: number
  ): void {
    this.ensureSprites();
    this.time += dt;
    this.syncPlants(surfaces, maxAnchors);

    // 1. Growing botanical stems, shaded leaves, and pre-baked veined flower heads
    for (let i = 0; i < this.plants.length; i += 1) {
      const p = this.plants[i];
      p.growth = Math.min(1, p.growth + dt * 0.24);
      const sway = Math.sin(this.time * 1.35 + p.swayPhase) * 4.5 * p.growth;
      const h = p.maxHeight * p.growth;
      const tipX = p.anchorX + p.lean * p.growth + sway;
      const tipY = p.anchorY - h;

      // Natural layered moss/foliage mound at base
      const moundGrad = ctx.createRadialGradient(p.anchorX, p.anchorY, 1, p.anchorX, p.anchorY, 13 * p.growth);
      moundGrad.addColorStop(0, 'rgba(21, 128, 61, 0.72)');
      moundGrad.addColorStop(1, 'rgba(21, 128, 61, 0)');
      ctx.fillStyle = moundGrad;
      ctx.beginPath();
      ctx.ellipse(p.anchorX, p.anchorY, 13 * p.growth, 6 * p.growth, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Organic shaded stem
      const stemGrad = ctx.createLinearGradient(p.anchorX, p.anchorY, tipX, tipY);
      stemGrad.addColorStop(0, 'rgba(20, 83, 45, 0.85)');
      stemGrad.addColorStop(1, 'rgba(74, 222, 128, 0.82)');
      ctx.strokeStyle = stemGrad;
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.anchorX, p.anchorY);
      ctx.quadraticCurveTo(p.anchorX + sway * 0.4, p.anchorY - h * 0.5, tipX, tipY);
      ctx.stroke();

      // Tapered botanical leaves with subtle highlight rib
      if (p.growth > 0.34) {
        const leafScale = Math.min(1, (p.growth - 0.34) / 0.38);
        const midX = p.anchorX + (tipX - p.anchorX) * 0.5;
        const midY = p.anchorY - h * 0.48;
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(midX, midY + (side > 0 ? 2 : 0));
          ctx.rotate(side * 0.55);
          ctx.fillStyle = side < 0 ? 'rgba(34, 197, 94, 0.82)' : 'rgba(22, 163, 74, 0.82)';
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(side * 6 * leafScale, -4 * leafScale, side * 12 * leafScale, -1 * leafScale);
          ctx.quadraticCurveTo(side * 6 * leafScale, 3.5 * leafScale, 0, 0);
          ctx.fill();
          ctx.restore();
        }
      }

      // Detailed flower head sprite
      if (p.growth > 0.52) {
        const bloomScale = Math.min(1, (p.growth - 0.52) / 0.48);
        const sprite = this.flowerSprites[p.variety];
        if (sprite) {
          const drawSize = 24 * bloomScale;
          ctx.save();
          ctx.translate(tipX, tipY);
          ctx.rotate(sway * 0.04);
          ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
          ctx.restore();
        }
      }
    }

    // 2. Drifting curled cherry/wildflower petals with natural 3D tumble flutter
    const petalTarget = Math.min(30, Math.max(10, Math.round(maxParticles * 0.38)));
    while (this.petals.length < petalTarget) {
      this.petals.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: 9 + Math.random() * 16,
        vy: 13 + Math.random() * 17,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 1.9,
        tiltPhase: Math.random() * Math.PI * 2,
        tiltSpeed: 2 + Math.random() * 2.4,
        size: 8 + Math.random() * 6,
        spriteIdx: Math.floor(Math.random() * Math.max(1, this.petalSprites.length)),
        alpha: 0.55 + Math.random() * 0.35,
      });
    }
    if (this.petals.length > petalTarget) this.petals.length = petalTarget;

    for (let i = 0; i < this.petals.length; i += 1) {
      const pt = this.petals[i];
      pt.rot += pt.rotSpeed * dt;
      pt.tiltPhase += pt.tiltSpeed * dt;
      pt.x += (pt.vx + Math.sin(this.time * 1.3 + i) * 9) * dt;
      pt.y += pt.vy * dt;
      if (pt.y > this.height + 16 || pt.x > this.width + 20) {
        pt.x = Math.random() * this.width * 0.85;
        pt.y = -14;
      }

      const sprite = this.petalSprites[pt.spriteIdx % this.petalSprites.length];
      if (!sprite) continue;
      const scaleY = 0.35 + 0.65 * Math.abs(Math.cos(pt.tiltPhase));
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.scale(1, scaleY);
      ctx.globalAlpha = pt.alpha;
      ctx.drawImage(sprite, -pt.size * 0.5, -pt.size * 0.5, pt.size, pt.size);
      ctx.restore();
    }

    // 3. Detailed veined butterflies (max 3)
    const butterflyTarget = maxParticles >= 40 ? 3 : 1;
    while (this.butterflies.length < butterflyTarget) {
      this.butterflies.push({
        x: Math.random() * this.width,
        y: 90 + Math.random() * (this.height * 0.55),
        vx: (Math.random() > 0.5 ? 1 : -1) * (18 + Math.random() * 14),
        vy: (Math.random() - 0.5) * 9,
        wingPhase: Math.random() * Math.PI * 2,
        spriteIdx: this.butterflies.length % Math.max(1, this.wingSprites.length),
        size: 16 + Math.random() * 5,
      });
    }
    if (this.butterflies.length > butterflyTarget) this.butterflies.length = butterflyTarget;

    for (let i = 0; i < this.butterflies.length; i += 1) {
      const bf = this.butterflies[i];
      bf.wingPhase += dt * 11.5;
      bf.x += bf.vx * dt;
      bf.y += (Math.sin(this.time * 2.1 + i) * 14 + bf.vy) * dt;
      if (bf.x < -24) bf.x = this.width + 20;
      if (bf.x > this.width + 24) bf.x = -20;
      bf.y = Math.max(70, Math.min(this.height - 80, bf.y));

      const wingSprite = this.wingSprites[bf.spriteIdx % this.wingSprites.length];
      if (!wingSprite) continue;

      const flap = 0.28 + Math.abs(Math.sin(bf.wingPhase)) * 0.72;
      const heading = bf.vx >= 0 ? 0.14 : -0.14;
      ctx.save();
      ctx.translate(bf.x, bf.y);
      ctx.rotate(heading);
      ctx.globalAlpha = 0.86;

      // Right wing
      ctx.save();
      ctx.scale(flap, 1);
      ctx.drawImage(wingSprite, -2, -bf.size * 0.5, bf.size, bf.size);
      ctx.restore();

      // Mirrored left wing
      ctx.save();
      ctx.scale(-flap, 1);
      ctx.drawImage(wingSprite, -2, -bf.size * 0.5, bf.size, bf.size);
      ctx.restore();

      // Slender dark thorax
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.3, bf.size * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }
}
