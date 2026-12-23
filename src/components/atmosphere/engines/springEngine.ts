/**
 * Organic Procedural Spring Atmosphere Engine for Jaystarbliss Studios.
 *
 * Features:
 * - Sunflowers, roses, white/blush lilies, daisies, wildflowers & soft leafy shrubs
 * - Gently emerges and blooms around bottom edges of visible headings, container corners & viewport base
 * - Zero DOM mutation or layout shift (strictly canvas-rendered)
 * - Smooth stem rise -> leaf unfold -> bloom lifecycle with organic breeze sway
 * - Drifting spring blossom petals & delicate fluttering butterflies
 * - Graceful static bloomed mode under reducedMotion
 */

import type { RegisteredSurface } from '../domSurfaceRegistry';

type FlowerVariety = 'sunflower' | 'rose' | 'lily' | 'daisy' | 'wildflower';

interface FlowerAnchor {
  surfaceId: string;
  /** Offset from surface left (or viewport left if surfaceId === '__viewport__') */
  relX: number;
  /** Offset from surface bottom */
  relY: number;
  variety: FlowerVariety;
  scale: number;
  stemHeight: number;
  lean: number;
  growth: number; // 0..1
  growthSpeed: number;
  swayPhase: number;
  swaySpeed: number;
  hueVariant: number;
  leafCount: number;
  hasShrub: boolean;
  lastSeenFrame: number;
}

interface SpringPetal {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  rotSpeed: number;
  phase: number;
  color: string;
  opacity: number;
}

interface Butterfly {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  wingPhase: number;
  wingSpeed: number;
  scale: number;
  primaryColor: string;
  accentColor: string;
  turnTimer: number;
  targetAngle: number;
}

const PETAL_COLORS = [
  '#FBCFE8',
  '#FDE68A',
  '#FECDD3',
  '#DDD6FE',
  '#FFFFFF',
  '#FED7AA',
];

const BUTTERFLY_PALETTES: Array<[string, string]> = [
  ['#F59E0B', '#FEF3C7'],
  ['#EC4899', '#FCE7F3'],
  ['#38BDF8', '#E0F2FE'],
  ['#A78BFA', '#EDE9FE'],
];

const VARIETIES: FlowerVariety[] = ['sunflower', 'rose', 'lily', 'daisy', 'wildflower'];

function seededHash(str: string, idx: number): number {
  let h = 2166136261 ^ idx;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export class SpringEngine {
  private anchors = new Map<string, FlowerAnchor[]>();
  private petals: SpringPetal[] = [];
  private butterflies: Butterfly[] = [];
  private width = 1280;
  private height = 720;
  private time = 0;
  private frameCount = 0;
  private targetPetals = 18;
  private targetButterflies = 3;
  private intensityMul = 0.7;

  constructor() {
    for (let i = 0; i < 42; i += 1) {
      this.petals.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 4,
        rot: 0,
        rotSpeed: 0,
        phase: 0,
        color: PETAL_COLORS[i % PETAL_COLORS.length],
        opacity: 0.7,
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const [p, a] = BUTTERFLY_PALETTES[i % BUTTERFLY_PALETTES.length];
      this.butterflies.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        wingPhase: i * 1.4,
        wingSpeed: 10 + (i % 3) * 2.2,
        scale: 0.72 + (i % 3) * 0.14,
        primaryColor: p,
        accentColor: a,
        turnTimer: 1.5,
        targetAngle: 0,
      });
    }
  }

  configure(params: {
    width: number;
    height: number;
    intensityMultiplier: number;
    reducedMotion: boolean;
  }): void {
    this.width = Math.max(320, params.width);
    this.height = Math.max(320, params.height);
    this.intensityMul = Math.max(0.35, Math.min(1.6, params.intensityMultiplier));

    if (params.reducedMotion) {
      this.targetPetals = 0;
      this.targetButterflies = 0;
    } else {
      this.targetPetals = Math.min(this.petals.length, Math.max(8, Math.round(18 * this.intensityMul)));
      this.targetButterflies = Math.min(
        this.butterflies.length,
        Math.max(1, Math.round(3 * this.intensityMul))
      );
    }

    for (let i = 0; i < this.petals.length; i += 1) {
      const p = this.petals[i];
      if (i < this.targetPetals) {
        if (!p.active) this.resetPetal(p, Math.random() * this.height);
      } else {
        p.active = false;
      }
    }

    for (let i = 0; i < this.butterflies.length; i += 1) {
      const b = this.butterflies[i];
      if (i < this.targetButterflies) {
        if (!b.active) this.resetButterfly(b);
      } else {
        b.active = false;
      }
    }
  }

  reset(): void {
    this.anchors.clear();
    for (const p of this.petals) p.active = false;
    for (const b of this.butterflies) b.active = false;
    this.time = 0;
    this.frameCount = 0;
  }

  private resetPetal(p: SpringPetal, startY: number): void {
    p.active = true;
    p.x = Math.random() * (this.width + 80) - 40;
    p.y = startY;
    p.vx = 10 + Math.random() * 18;
    p.vy = 14 + Math.random() * 18;
    p.size = 3.2 + Math.random() * 3.4;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 2.4;
    p.phase = Math.random() * Math.PI * 2;
    p.color = PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)];
    p.opacity = 0.45 + Math.random() * 0.35;
  }

  private resetButterfly(b: Butterfly): void {
    b.active = true;
    const fromLeft = Math.random() < 0.5;
    b.x = fromLeft ? -24 : this.width + 24;
    b.y = this.height * (0.14 + Math.random() * 0.65);
    b.targetAngle = fromLeft ? (Math.random() - 0.5) * 0.6 : Math.PI + (Math.random() - 0.5) * 0.6;
    b.vx = Math.cos(b.targetAngle) * 34;
    b.vy = Math.sin(b.targetAngle) * 18;
    b.turnTimer = 1.5 + Math.random() * 2.5;
  }

  private ensureSurfaceAnchors(surface: RegisteredSurface): FlowerAnchor[] {
    let list = this.anchors.get(surface.id);
    if (list) {
      for (const a of list) a.lastSeenFrame = this.frameCount;
      return list;
    }

    list = [];
    // Attach delicate flowers only around lower corners of cards and ends of major headings so text is NEVER covered
    if (surface.kind === 'heading' && surface.isHeroDisplay) {
      const count = 2;
      for (let i = 0; i < count; i += 1) {
        const h1 = seededHash(surface.id, i * 11 + 1);
        const h2 = seededHash(surface.id, i * 11 + 2);
        const sideRight = i === 1;
        list.push({
          surfaceId: surface.id,
          relX: sideRight ? surface.width - 10 - h1 * 18 : 8 + h1 * 18,
          relY: 4,
          variety: VARIETIES[Math.floor(h2 * VARIETIES.length)],
          scale: 0.72 + h1 * 0.28,
          stemHeight: 16 + h2 * 12,
          lean: (sideRight ? 1 : -1) * (0.12 + h1 * 0.2),
          growth: 0,
          growthSpeed: 0.24 + h1 * 0.14,
          swayPhase: h2 * Math.PI * 2,
          swaySpeed: 1.2 + h1 * 0.6,
          hueVariant: h1,
          leafCount: 2,
          hasShrub: true,
          lastSeenFrame: this.frameCount,
        });
      }
    } else if (surface.kind === 'card') {
      const clusters = surface.width > 340 ? 2 : 1;
      for (let i = 0; i < clusters; i += 1) {
        const h1 = seededHash(surface.id, i * 17 + 3);
        const h2 = seededHash(surface.id, i * 17 + 5);
        const atRight = i === 1 || (clusters === 1 && h1 > 0.5);
        list.push({
          surfaceId: surface.id,
          relX: atRight ? surface.width - 16 - h1 * 20 : 16 + h1 * 20,
          relY: 0,
          variety: VARIETIES[Math.floor(h2 * VARIETIES.length)],
          scale: 0.68 + h1 * 0.3,
          stemHeight: 14 + h2 * 14,
          lean: (atRight ? 1 : -1) * (0.1 + h1 * 0.22),
          growth: 0,
          growthSpeed: 0.2 + h2 * 0.16,
          swayPhase: h1 * Math.PI * 2,
          swaySpeed: 1.1 + h2 * 0.7,
          hueVariant: h2,
          leafCount: 2 + (h1 > 0.5 ? 1 : 0),
          hasShrub: true,
          lastSeenFrame: this.frameCount,
        });
      }
    }

    this.anchors.set(surface.id, list);
    return list;
  }

  private ensureViewportGarden(): FlowerAnchor[] {
    const key = '__viewport__';
    let list = this.anchors.get(key);
    if (list) {
      for (const a of list) a.lastSeenFrame = this.frameCount;
      return list;
    }

    list = [];
    // Soft organic corner garden patches at bottom-left & bottom-right viewport margins
    const cornerOffsets = [28, 56, 86, 118, -118, -86, -54, -26];
    cornerOffsets.forEach((offset, idx) => {
      const h1 = seededHash('vp_garden', idx * 13 + 7);
      const h2 = seededHash('vp_garden', idx * 13 + 11);
      list!.push({
        surfaceId: key,
        relX: offset,
        relY: 0,
        variety: VARIETIES[idx % VARIETIES.length],
        scale: 0.85 + h1 * 0.35,
        stemHeight: 24 + h2 * 26,
        lean: (offset < 0 ? -1 : 1) * (0.08 + h1 * 0.18),
        growth: 0,
        growthSpeed: 0.28 + h2 * 0.14,
        swayPhase: h1 * Math.PI * 2,
        swaySpeed: 1.0 + h2 * 0.6,
        hueVariant: h1,
        leafCount: 3,
        hasShrub: idx % 2 === 0,
        lastSeenFrame: this.frameCount,
      });
    });

    this.anchors.set(key, list);
    return list;
  }

  update(dt: number, surfaces: RegisteredSurface[], reducedMotion: boolean): void {
    this.frameCount += 1;
    const safeDt = Math.min(0.05, Math.max(0.004, dt));
    if (!reducedMotion) this.time += safeDt;

    const garden = this.ensureViewportGarden();
    for (const a of garden) {
      a.growth = reducedMotion ? 1 : Math.min(1, a.growth + safeDt * a.growthSpeed);
    }

    // Limit total surface-attached floral clusters for calm visual balance
    let activeSurfaceClusters = 0;
    const maxClusters = Math.max(4, Math.round(8 * this.intensityMul));
    for (let s = 0; s < surfaces.length && activeSurfaceClusters < maxClusters; s += 1) {
      const surf = surfaces[s];
      if (surf.kind !== 'card' && !(surf.kind === 'heading' && surf.isHeroDisplay)) continue;
      if (surf.bottom < 40 || surf.bottom > this.height - 20) continue;
      const list = this.ensureSurfaceAnchors(surf);
      for (const a of list) {
        a.growth = reducedMotion ? 1 : Math.min(1, a.growth + safeDt * a.growthSpeed);
      }
      if (list.length > 0) activeSurfaceClusters += 1;
    }

    if (this.frameCount % 150 === 0) {
      for (const [id, list] of this.anchors.entries()) {
        if (id === '__viewport__') continue;
        if (list.length === 0 || this.frameCount - list[0].lastSeenFrame > 240) {
          this.anchors.delete(id);
        }
      }
    }

    if (reducedMotion) return;

    // Update drifting petals
    for (let i = 0; i < this.targetPetals; i += 1) {
      const p = this.petals[i];
      if (!p.active) continue;
      p.phase += safeDt * 1.9;
      p.rot += p.rotSpeed * safeDt;
      p.x += (p.vx + Math.sin(p.phase) * 16) * safeDt;
      p.y += (p.vy + Math.cos(p.phase * 0.7) * 5) * safeDt;
      if (p.y > this.height + 20 || p.x > this.width + 45) {
        this.resetPetal(p, -12 - Math.random() * 40);
      }
    }

    // Update butterflies
    for (let i = 0; i < this.targetButterflies; i += 1) {
      const b = this.butterflies[i];
      if (!b.active) continue;
      b.wingPhase += b.wingSpeed * safeDt;
      b.turnTimer -= safeDt;
      if (b.turnTimer <= 0) {
        b.turnTimer = 1.6 + Math.random() * 2.4;
        b.targetAngle += (Math.random() - 0.5) * 1.25;
      }
      const speed = 36 + Math.sin(b.wingPhase * 0.25) * 12;
      const targetVx = Math.cos(b.targetAngle) * speed;
      const targetVy = Math.sin(b.targetAngle) * speed * 0.65;
      b.vx += (targetVx - b.vx) * Math.min(1, safeDt * 2.0);
      b.vy += (targetVy - b.vy) * Math.min(1, safeDt * 2.0);
      b.x += b.vx * safeDt;
      b.y += b.vy * safeDt + Math.sin(b.wingPhase * 0.5) * 8 * safeDt;

      // Keep butterflies mostly in open upper/mid space
      if (b.y < 36) b.targetAngle = Math.abs(b.targetAngle) * 0.5 + 0.25;
      if (b.y > this.height - 80) b.targetAngle = -Math.abs(b.targetAngle) * 0.5 - 0.25;
      if (b.x < -70 || b.x > this.width + 70) {
        this.resetButterfly(b);
      }
    }
  }

  private drawShrubTuft(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    sway: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    const blades = 5;
    for (let i = 0; i < blades; i += 1) {
      const frac = (i / (blades - 1)) * 2 - 1;
      const h = (10 + (1 - Math.abs(frac)) * 7) * scale;
      const tipX = frac * 11 * scale + sway * 2.2;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(34, 155, 92, 0.72)' : 'rgba(52, 185, 118, 0.64)';
      ctx.beginPath();
      ctx.moveTo(frac * 3 * scale - 2.2 * scale, 1);
      ctx.quadraticCurveTo(frac * 7 * scale, -h * 0.6, tipX, -h);
      ctx.quadraticCurveTo(frac * 5 * scale + 3 * scale, -h * 0.45, frac * 3 * scale + 2.2 * scale, 1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFlowerHead(
    ctx: CanvasRenderingContext2D,
    variety: FlowerVariety,
    radius: number,
    hueVariant: number
  ): void {
    if (variety === 'sunflower') {
      const petals = 12;
      for (let i = 0; i < petals; i += 1) {
        const ang = (i / petals) * Math.PI * 2;
        ctx.save();
        ctx.rotate(ang);
        ctx.fillStyle = i % 2 === 0 ? '#FBBF24' : '#F59E0B';
        ctx.beginPath();
        ctx.ellipse(radius * 0.82, 0, radius * 0.56, radius * 0.24, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#5C3317';
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.46, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#78350F';
      ctx.beginPath();
      ctx.arc(-radius * 0.1, -radius * 0.1, radius * 0.22, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (variety === 'rose') {
      const outer = hueVariant > 0.5 ? '#E11D48' : '#FB7185';
      const inner = hueVariant > 0.5 ? '#FB7185' : '#FDA4AF';
      for (let i = 0; i < 6; i += 1) {
        const ang = (i / 6) * Math.PI * 2;
        ctx.fillStyle = outer;
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * radius * 0.34, Math.sin(ang) * radius * 0.34, radius * 0.46, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 4; i += 1) {
        const ang = (i / 4) * Math.PI * 2 + 0.4;
        ctx.fillStyle = inner;
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * radius * 0.18, Math.sin(ang) * radius * 0.18, radius * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255, 241, 242, 0.72)';
      ctx.lineWidth = Math.max(1, radius * 0.12);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.22, 0.2, Math.PI * 1.55);
      ctx.stroke();
      return;
    }

    if (variety === 'lily') {
      const petals = 6;
      for (let i = 0; i < petals; i += 1) {
        const ang = (i / petals) * Math.PI * 2 - Math.PI / 2;
        ctx.save();
        ctx.rotate(ang);
        ctx.fillStyle = hueVariant > 0.5 ? '#FFFDF7' : '#FCE7F3';
        ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(radius * 0.55, -radius * 0.36, radius * 1.12, 0);
        ctx.quadraticCurveTo(radius * 0.55, radius * 0.36, 0, 0);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.22, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (variety === 'daisy') {
      const petals = 10;
      for (let i = 0; i < petals; i += 1) {
        const ang = (i / petals) * Math.PI * 2;
        ctx.save();
        ctx.rotate(ang);
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.ellipse(radius * 0.75, 0, radius * 0.48, radius * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.36, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // Wildflower (soft lavender / sky / coral 5-petal blossom)
    const wildColor =
      hueVariant < 0.33 ? '#A78BFA' : hueVariant < 0.66 ? '#60A5FA' : '#FB923C';
    for (let i = 0; i < 5; i += 1) {
      const ang = (i / 5) * Math.PI * 2 - Math.PI / 2;
      ctx.save();
      ctx.rotate(ang);
      ctx.fillStyle = wildColor;
      ctx.beginPath();
      ctx.ellipse(radius * 0.58, 0, radius * 0.44, radius * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawAnchorFlower(
    ctx: CanvasRenderingContext2D,
    anchor: FlowerAnchor,
    baseX: number,
    baseY: number
  ): void {
    const g = anchor.growth;
    if (g <= 0.02) return;

    const stemProgress = Math.min(1, g / 0.58);
    const bloomProgress = Math.max(0, Math.min(1, (g - 0.42) / 0.58));
    const sway = Math.sin(this.time * anchor.swaySpeed + anchor.swayPhase) * 3.2 * stemProgress;

    if (anchor.hasShrub) {
      this.drawShrubTuft(ctx, baseX, baseY, anchor.scale * Math.min(1, g * 1.4), sway * 0.35);
    }

    const h = anchor.stemHeight * anchor.scale * stemProgress;
    const tipX = baseX + anchor.lean * h * 0.75 + sway;
    const tipY = baseY - h;
    const ctrlX = baseX + anchor.lean * h * 0.35 + sway * 0.45;
    const ctrlY = baseY - h * 0.55;

    ctx.save();
    ctx.strokeStyle = '#15803D';
    ctx.lineWidth = Math.max(1.3, 2.0 * anchor.scale);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.stroke();

    // Unfolding stem leaves
    const leafScale = Math.max(0, Math.min(1, (g - 0.22) / 0.45)) * anchor.scale;
    if (leafScale > 0.05) {
      for (let i = 0; i < anchor.leafCount; i += 1) {
        const t = 0.34 + (i / Math.max(1, anchor.leafCount)) * 0.35;
        const lx = (1 - t) * (1 - t) * baseX + 2 * (1 - t) * t * ctrlX + t * t * tipX;
        const ly = (1 - t) * (1 - t) * baseY + 2 * (1 - t) * t * ctrlY + t * t * tipY;
        const dir = i % 2 === 0 ? 1 : -1;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(dir * 0.65 + sway * 0.02);
        ctx.fillStyle = i % 2 === 0 ? '#22C55E' : '#16A34A';
        ctx.beginPath();
        ctx.ellipse(dir * 4.5 * leafScale, 0, 5.2 * leafScale, 2.2 * leafScale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Blooming flower head
    if (bloomProgress > 0.04) {
      const eased = 1 - Math.pow(1 - bloomProgress, 3);
      ctx.save();
      ctx.translate(tipX, tipY);
      ctx.rotate(anchor.lean * 0.5 + sway * 0.03);
      ctx.globalAlpha = 0.88 * Math.min(1, eased * 1.2);
      this.drawFlowerHead(ctx, anchor.variety, 7.2 * anchor.scale * eased, anchor.hueVariant);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawButterfly(ctx: CanvasRenderingContext2D, b: Butterfly): void {
    const flap = 0.25 + 0.75 * Math.abs(Math.sin(b.wingPhase));
    const heading = Math.atan2(b.vy, b.vx);
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(heading + Math.PI * 0.5);
    ctx.scale(b.scale, b.scale);
    ctx.globalAlpha = 0.84;

    // Left & right paired wings
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side * flap, 1);
      ctx.fillStyle = b.primaryColor;
      ctx.beginPath();
      ctx.ellipse(5.5, -2.2, 6.2, 4.4, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = b.accentColor;
      ctx.beginPath();
      ctx.ellipse(4.4, 3.2, 4.2, 3.2, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Delicate body
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.ellipse(0, 0, 1.1, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, surfaces: RegisteredSurface[]): void {
    // 1. Surface-anchored spring flowers & shrubs (lower edges/corners only)
    for (let s = 0; s < surfaces.length; s += 1) {
      const surf = surfaces[s];
      const list = this.anchors.get(surf.id);
      if (!list || list.length === 0) continue;
      if (surf.bottom < 30 || surf.bottom > this.height + 20) continue;
      for (const a of list) {
        this.drawAnchorFlower(ctx, a, surf.left + a.relX, surf.bottom + a.relY);
      }
    }

    // 2. Viewport bottom-corner organic flower beds
    const vpGarden = this.anchors.get('__viewport__');
    if (vpGarden) {
      for (const a of vpGarden) {
        const bx = a.relX < 0 ? this.width + a.relX : a.relX;
        this.drawAnchorFlower(ctx, a, bx, this.height - 2);
      }
    }

    // 3. Soft drifting blossom petals
    for (let i = 0; i < this.targetPetals; i += 1) {
      const p = this.petals[i];
      if (!p.active) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = p.opacity;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4. Delicate fluttering butterflies
    for (let i = 0; i < this.targetButterflies; i += 1) {
      const b = this.butterflies[i];
      if (!b.active) continue;
      this.drawButterfly(ctx, b);
    }
  }
}
