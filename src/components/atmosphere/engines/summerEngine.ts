/**
 * Warm Natural Summer Atmosphere Engine for Jaystarbliss Studios.
 *
 * Features:
 * - Subtle sunlit warm radial glow & slowly drifting volumetric light rays in the upper viewport
 * - Gentle sunlit floating pollen/warmth motes (strictly restrained to preserve full text contrast)
 * - Swaying sword grass (tall pointed architectural blades), elephant grass (sweeping arched plumes),
 *   and soft leafy shrubs growing neatly at viewport lower corners and selected section/card corners
 * - Pairs seamlessly with the isolated Three.js 3D Summer Beach Ball (`SummerBeachBall3D.tsx`)
 */

import type { RegisteredSurface } from '../domSurfaceRegistry';

interface SunMote {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  phase: number;
  opacity: number;
}

interface GrassBladeSpec {
  offsetX: number;
  height: number;
  width: number;
  curve: number;
  kind: 'sword' | 'elephant';
  shade: string;
  phase: number;
}

const SWORD_SHADES = ['#15803D', '#16A34A', '#22C55E', '#166534'];
const ELEPHANT_SHADES = ['#4D7C0F', '#65A30D', '#84CC16', '#3F6212'];

export class SummerEngine {
  private motes: SunMote[] = [];
  private leftCluster: GrassBladeSpec[] = [];
  private rightCluster: GrassBladeSpec[] = [];
  private width = 1280;
  private height = 720;
  private time = 0;
  private targetMotes = 18;
  private intensityMul = 0.7;
  private allowWarmGlow = true;

  constructor() {
    for (let i = 0; i < 36; i += 1) {
      this.motes.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        radius: 2,
        phase: 0,
        opacity: 0.3,
      });
    }
    this.buildCornerGrassClusters();
  }

  private buildCornerGrassClusters(): void {
    this.leftCluster = [];
    this.rightCluster = [];

    // Left corner: mix of architectural sword grass & tall sweeping elephant grass
    for (let i = 0; i < 16; i += 1) {
      const isElephant = i % 3 === 0;
      const frac = i / 15;
      this.leftCluster.push({
        offsetX: 6 + frac * 140,
        height: (isElephant ? 44 : 26) + Math.sin(i * 1.9 + 0.4) * 14 + (1 - frac) * 18,
        width: isElephant ? 4.2 : 5.4,
        curve: isElephant ? 18 + (i % 4) * 5 : 4 + (i % 3) * 3,
        kind: isElephant ? 'elephant' : 'sword',
        shade: isElephant
          ? ELEPHANT_SHADES[i % ELEPHANT_SHADES.length]
          : SWORD_SHADES[i % SWORD_SHADES.length],
        phase: i * 0.63,
      });
    }

    // Right corner mirrored organically
    for (let i = 0; i < 16; i += 1) {
      const isElephant = i % 3 === 1;
      const frac = i / 15;
      this.rightCluster.push({
        offsetX: -(6 + frac * 140),
        height: (isElephant ? 46 : 28) + Math.cos(i * 1.7) * 14 + (1 - frac) * 18,
        width: isElephant ? 4.2 : 5.4,
        curve: -(isElephant ? 18 + (i % 4) * 5 : 4 + (i % 3) * 3),
        kind: isElephant ? 'elephant' : 'sword',
        shade: isElephant
          ? ELEPHANT_SHADES[i % ELEPHANT_SHADES.length]
          : SWORD_SHADES[i % SWORD_SHADES.length],
        phase: i * 0.71 + 1.2,
      });
    }
  }

  configure(params: {
    width: number;
    height: number;
    intensityMultiplier: number;
    allowWarmGlow: boolean;
    reducedMotion: boolean;
  }): void {
    this.width = Math.max(320, params.width);
    this.height = Math.max(320, params.height);
    this.intensityMul = Math.max(0.35, Math.min(1.6, params.intensityMultiplier));
    this.allowWarmGlow = params.allowWarmGlow;
    this.targetMotes = params.reducedMotion
      ? 0
      : Math.min(this.motes.length, Math.max(8, Math.round(18 * this.intensityMul)));

    for (let i = 0; i < this.motes.length; i += 1) {
      const m = this.motes[i];
      if (i < this.targetMotes) {
        if (!m.active) this.resetMote(m);
      } else {
        m.active = false;
      }
    }
  }

  reset(): void {
    for (const m of this.motes) m.active = false;
    this.time = 0;
  }

  private resetMote(m: SunMote): void {
    m.active = true;
    m.x = Math.random() * this.width;
    m.y = Math.random() * this.height * 0.65;
    m.vx = -6 + Math.random() * 14;
    m.vy = -5 + Math.random() * 10;
    m.radius = 1.4 + Math.random() * 2.4;
    m.phase = Math.random() * Math.PI * 2;
    m.opacity = 0.14 + Math.random() * 0.24;
  }

  update(dt: number, _surfaces: RegisteredSurface[], reducedMotion: boolean): void {
    const safeDt = Math.min(0.05, Math.max(0.004, dt));
    if (!reducedMotion) {
      this.time += safeDt;
    }

    if (reducedMotion) return;

    for (let i = 0; i < this.targetMotes; i += 1) {
      const m = this.motes[i];
      if (!m.active) continue;
      m.phase += safeDt * 1.4;
      m.x += (m.vx + Math.sin(m.phase) * 7) * safeDt;
      m.y += (m.vy + Math.cos(m.phase * 0.8) * 5) * safeDt;
      if (m.x < -15) m.x = this.width + 10;
      if (m.x > this.width + 15) m.x = -10;
      if (m.y < -15) m.y = this.height * 0.65;
      if (m.y > this.height * 0.72) m.y = 8;
    }
  }

  private drawBlade(
    ctx: CanvasRenderingContext2D,
    baseX: number,
    baseY: number,
    spec: GrassBladeSpec,
    scale: number
  ): void {
    const h = spec.height * scale;
    const w = spec.width * scale;
    const sway = Math.sin(this.time * 1.35 + spec.phase) * (spec.kind === 'elephant' ? 7.5 : 3.5) * scale;
    const tipX = baseX + spec.curve * scale + sway;
    const tipY = baseY - h;
    const cpX = baseX + spec.curve * 0.38 * scale + sway * 0.4;
    const cpY = baseY - h * 0.58;

    ctx.save();
    ctx.fillStyle = spec.shade;
    ctx.globalAlpha = 0.76;
    ctx.beginPath();
    ctx.moveTo(baseX - w * 0.5, baseY + 2);
    ctx.quadraticCurveTo(cpX - w * 0.3, cpY, tipX, tipY);
    ctx.quadraticCurveTo(cpX + w * 0.35, cpY, baseX + w * 0.5, baseY + 2);
    ctx.closePath();
    ctx.fill();

    // Subtle sunlit midrib highlight on sword grass & soft seed plume on elephant grass
    if (spec.kind === 'sword') {
      ctx.strokeStyle = 'rgba(217, 249, 157, 0.42)';
      ctx.lineWidth = Math.max(0.7, 1 * scale);
      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.quadraticCurveTo(cpX, cpY, tipX, tipY + 4 * scale);
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.55)';
      ctx.lineWidth = Math.max(1.2, 2.2 * scale);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tipX - (spec.curve > 0 ? 5 : -5) * scale, tipY + 6 * scale);
      ctx.lineTo(tipX + (spec.curve > 0 ? 4 : -4) * scale, tipY - 3 * scale);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawMiniCardGrass(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    dir: 1 | -1,
    seed: number
  ): void {
    const sway = Math.sin(this.time * 1.45 + seed * 3) * 2.4;
    for (let i = 0; i < 4; i += 1) {
      const h = 11 + (i % 2) * 5;
      const lean = dir * (2 + i * 2.5) + sway;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(22, 163, 74, 0.62)' : 'rgba(101, 163, 13, 0.56)';
      ctx.beginPath();
      ctx.moveTo(x + dir * i * 3 - 1.6, y + 1);
      ctx.quadraticCurveTo(x + dir * i * 3 + lean * 0.4, y - h * 0.55, x + dir * i * 3 + lean, y - h);
      ctx.quadraticCurveTo(x + dir * i * 3 + lean * 0.5 + 1.8, y - h * 0.5, x + dir * i * 3 + 1.6, y + 1);
      ctx.closePath();
      ctx.fill();
    }
  }

  render(ctx: CanvasRenderingContext2D, surfaces: RegisteredSurface[]): void {
    // 1. Subtle warm upper-right sunlit orb & volumetric rays (never impairs text contrast!)
    if (this.allowWarmGlow) {
      const sunX = this.width * 0.91;
      const sunY = -20;
      const glowRadius = Math.min(this.width, this.height) * 0.52;
      const baseAlpha = Math.min(0.18, 0.1 * this.intensityMul);

      ctx.save();
      const sunGrad = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, glowRadius);
      sunGrad.addColorStop(0, `rgba(254, 243, 199, ${baseAlpha * 1.35})`);
      sunGrad.addColorStop(0.35, `rgba(253, 224, 71, ${baseAlpha * 0.55})`);
      sunGrad.addColorStop(0.7, `rgba(251, 146, 60, ${baseAlpha * 0.2})`);
      sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, this.width, glowRadius);

      // Soft slowly sweeping sunbeams
      const rayCount = 4;
      for (let i = 0; i < rayCount; i += 1) {
        const angle = Math.PI * 0.62 + i * 0.14 + Math.sin(this.time * 0.22 + i) * 0.03;
        const len = glowRadius * 1.15;
        const spread = 0.055;
        const rayGrad = ctx.createLinearGradient(
          sunX,
          sunY,
          sunX + Math.cos(angle) * len,
          sunY + Math.sin(angle) * len
        );
        rayGrad.addColorStop(0, `rgba(254, 249, 195, ${baseAlpha * 0.55})`);
        rayGrad.addColorStop(1, 'rgba(254, 249, 195, 0)');
        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(sunX, sunY);
        ctx.lineTo(sunX + Math.cos(angle - spread) * len, sunY + Math.sin(angle - spread) * len);
        ctx.lineTo(sunX + Math.cos(angle + spread) * len, sunY + Math.sin(angle + spread) * len);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Warm floating sunlit pollen motes
    for (let i = 0; i < this.targetMotes; i += 1) {
      const m = this.motes[i];
      if (!m.active) continue;
      const twinkle = 0.55 + 0.45 * Math.sin(m.phase * 1.6);
      ctx.save();
      ctx.globalAlpha = m.opacity * twinkle;
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Subtle swaying sword/elephant grass accents at lower corners of a few visible cards
    let cardPatches = 0;
    const maxCardPatches = Math.max(2, Math.round(4 * this.intensityMul));
    for (let s = 0; s < surfaces.length && cardPatches < maxCardPatches; s += 1) {
      const surf = surfaces[s];
      if (surf.kind !== 'card' || surf.bottom < 80 || surf.bottom > this.height - 30) continue;
      this.drawMiniCardGrass(ctx, surf.left + 12, surf.bottom, 1, s + 1);
      if (surf.width > 300) {
        this.drawMiniCardGrass(ctx, surf.right - 12, surf.bottom, -1, s + 5);
      }
      cardPatches += 1;
    }

    // 4. Lower viewport corner sword grass & elephant grass patches
    const cornerScale = Math.min(1.15, Math.max(0.65, this.width / 1280)) * (0.8 + this.intensityMul * 0.22);
    for (const blade of this.leftCluster) {
      this.drawBlade(ctx, blade.offsetX * cornerScale, this.height, blade, cornerScale);
    }
    for (const blade of this.rightCluster) {
      this.drawBlade(ctx, this.width + blade.offsetX * cornerScale, this.height, blade, cornerScale);
    }
  }
}
