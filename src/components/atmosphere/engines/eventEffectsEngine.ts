/**
 * Coordinated Special Event Visual Atmosphere Engine for Jaystarbliss Studios.
 *
 * Implements all 9 special events using strictly visual motifs — ZERO automatic greeting text,
 * banners, or popups ("Happy Father's Day", "Merry Christmas", "Ramadan Kareem", etc. NEVER appear).
 *
 * Designed to composite cleanly with any active Season under shared particle budgets:
 * 1. christmas      - Evergreen corner pine sprigs, ornaments, tiny bells, ribbons & twinkling warm fairy lights
 * 2. new_year       - Quiet distant outer-margin fireworks, champagne starlight trails & metallic glints
 * 3. valentines_day - Drifting blush/rose/wine petals, soft heart-bokeh light motes & floral corner ribbons
 * 4. easter         - White lilies, pastel blossoms, butterflies, subtle sunrise glow & tiny corner eggs
 * 5. ramadan_kareem - Swaying brass lanterns (fanoos), crescent moon, 8-point geometric starlight & serene glow
 * 6. eid_mubarak    - Celebratory geometric arch filigree, glowing lanterns, crescents & warm starlight
 * 7. mothers_day    - Roses, carnations & peonies at corners with silk ribbons & drifting blush/lavender petals
 * 8. fathers_day    - Gliding origami paper gliders with dotted trails, brass/navy compass rose & geometric lines
 * 9. boys_day       - Multicoloured paper planes, miniature diamond kites with tails, toy rockets & playful shapes
 */

import type { AtmosphereEvent } from '../../../../api/_lib/atmosphere';
import type { RegisteredSurface } from '../domSurfaceRegistry';

interface EventParticle {
  active: boolean;
  kind:
    | 'petal'
    | 'heart_bokeh'
    | 'glint'
    | 'butterfly'
    | 'glider'
    | 'kite'
    | 'rocket'
    | 'geo_shape'
    | 'star';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  rotSpeed: number;
  phase: number;
  color: string;
  accent: string;
  opacity: number;
  trail: Array<{ x: number; y: number }>;
}

interface FireworkBurst {
  active: boolean;
  x: number;
  y: number;
  age: number;
  duration: number;
  radius: number;
  color: string;
  secondaryColor: string;
  spokes: number;
}

const VALENTINE_PETALS = ['#FB7185', '#FDA4AF', '#E11D48', '#FECDD3', '#BE123C'];
const MOTHERS_PETALS = ['#F472B6', '#FBCFE8', '#DDD6FE', '#FDA4AF', '#FFF1F2'];
const NEW_YEAR_COLORS: Array<[string, string]> = [
  ['#FDE68A', '#F59E0B'],
  ['#E0E7FF', '#818CF8'],
  ['#FBCFE8', '#F472B6'],
  ['#BAE6FD', '#38BDF8'],
];
const BOYS_COLORS = ['#0EA5E9', '#F59E0B', '#10B981', '#6366F1', '#F97316', '#EC4899'];

export class EventEffectsEngine {
  private currentEvent: AtmosphereEvent = 'none';
  private particles: EventParticle[] = [];
  private fireworks: FireworkBurst[] = [];
  private width = 1280;
  private height = 720;
  private targetParticles = 24;
  private intensityMul = 0.7;
  private time = 0;
  private fireworkCooldown = 1.2;

  constructor() {
    for (let i = 0; i < 84; i += 1) {
      this.particles.push({
        active: false,
        kind: 'glint',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 5,
        rot: 0,
        rotSpeed: 0,
        phase: 0,
        color: '#FDE68A',
        accent: '#FFFFFF',
        opacity: 0.7,
        trail: [],
      });
    }
    for (let i = 0; i < 5; i += 1) {
      this.fireworks.push({
        active: false,
        x: 0,
        y: 0,
        age: 0,
        duration: 2.2,
        radius: 44,
        color: '#FDE68A',
        secondaryColor: '#FFFFFF',
        spokes: 14,
      });
    }
  }

  configure(params: {
    event: AtmosphereEvent;
    width: number;
    height: number;
    maxEventParticles: number;
    intensityMultiplier: number;
    reducedMotion: boolean;
  }): void {
    const eventChanged = params.event !== this.currentEvent;
    this.currentEvent = params.event;
    this.width = Math.max(320, params.width);
    this.height = Math.max(320, params.height);
    this.intensityMul = Math.max(0.35, Math.min(1.6, params.intensityMultiplier));

    if (eventChanged) {
      this.reset();
    }

    if (params.event === 'none' || params.reducedMotion) {
      this.targetParticles = 0;
      for (const p of this.particles) p.active = false;
      for (const fw of this.fireworks) fw.active = false;
      return;
    }

    // Event-appropriate particle counts so each theme feels refined & intentional
    let desired = params.maxEventParticles;
    if (params.event === 'christmas') desired = Math.min(desired, 18);
    else if (params.event === 'fathers_day') desired = Math.min(desired, 10);
    else if (params.event === 'boys_day') desired = Math.min(desired, 16);
    else if (params.event === 'ramadan_kareem') desired = Math.min(desired, 22);
    else if (params.event === 'eid_mubarak') desired = Math.min(desired, 28);
    else if (params.event === 'easter') desired = Math.min(desired, 18);

    this.targetParticles = Math.min(this.particles.length, Math.max(0, desired));

    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      if (i < this.targetParticles) {
        if (!p.active || eventChanged) {
          this.initParticle(p, i, true);
        }
      } else {
        p.active = false;
      }
    }
  }

  reset(): void {
    for (const p of this.particles) {
      p.active = false;
      p.trail = [];
    }
    for (const fw of this.fireworks) fw.active = false;
    this.time = 0;
    this.fireworkCooldown = 1.0;
  }

  private initParticle(p: EventParticle, idx: number, scatterY: boolean): void {
    p.active = true;
    p.trail = [];
    p.phase = Math.random() * Math.PI * 2;
    const ev = this.currentEvent;

    if (ev === 'christmas') {
      p.kind = 'glint';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height * 0.55 : Math.random() * 90;
      p.vx = (Math.random() - 0.5) * 8;
      p.vy = 5 + Math.random() * 8;
      p.size = 2 + Math.random() * 2.5;
      p.color = idx % 3 === 0 ? '#FDE68A' : idx % 3 === 1 ? '#FCA5A5' : '#FFFFFF';
      p.accent = '#F59E0B';
      p.opacity = 0.35 + Math.random() * 0.4;
      p.rot = 0;
      p.rotSpeed = 1.2;
      return;
    }

    if (ev === 'new_year') {
      p.kind = 'star';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height * 0.75 : -12;
      p.vx = (Math.random() - 0.5) * 14;
      p.vy = 10 + Math.random() * 14;
      p.size = 2.4 + Math.random() * 3.2;
      const [c, a] = NEW_YEAR_COLORS[idx % NEW_YEAR_COLORS.length];
      p.color = c;
      p.accent = a;
      p.opacity = 0.45 + Math.random() * 0.4;
      p.rot = Math.random() * Math.PI;
      p.rotSpeed = (Math.random() - 0.5) * 2.2;
      return;
    }

    if (ev === 'valentines_day') {
      const isBokeh = idx % 4 === 0;
      p.kind = isBokeh ? 'heart_bokeh' : 'petal';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height : isBokeh ? this.height + 16 : -14;
      p.vx = isBokeh ? (Math.random() - 0.5) * 10 : 8 + Math.random() * 16;
      p.vy = isBokeh ? -(12 + Math.random() * 14) : 16 + Math.random() * 18;
      p.size = isBokeh ? 5 + Math.random() * 5 : 4 + Math.random() * 3.8;
      p.color = VALENTINE_PETALS[idx % VALENTINE_PETALS.length];
      p.accent = '#FFE4E6';
      p.opacity = isBokeh ? 0.24 + Math.random() * 0.22 : 0.52 + Math.random() * 0.34;
      p.rot = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 2.0;
      return;
    }

    if (ev === 'easter') {
      const isButterfly = idx < 3;
      p.kind = isButterfly ? 'butterfly' : 'petal';
      p.x = isButterfly ? (idx % 2 === 0 ? -24 : this.width + 24) : Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height * 0.75 : -14;
      p.vx = isButterfly ? (idx % 2 === 0 ? 32 : -32) : 6 + Math.random() * 14;
      p.vy = isButterfly ? (Math.random() - 0.5) * 12 : 12 + Math.random() * 14;
      p.size = isButterfly ? 0.78 + (idx % 2) * 0.14 : 3.5 + Math.random() * 3;
      p.color = idx % 3 === 0 ? '#DDD6FE' : idx % 3 === 1 ? '#FEF08A' : '#FBCFE8';
      p.accent = '#FFFFFF';
      p.opacity = isButterfly ? 0.8 : 0.55;
      p.rot = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 1.8;
      return;
    }

    if (ev === 'ramadan_kareem' || ev === 'eid_mubarak') {
      p.kind = 'star';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height * 0.65 : Math.random() * 140;
      p.vx = (Math.random() - 0.5) * 7;
      p.vy = -4 - Math.random() * 7;
      p.size = 2.4 + Math.random() * 3.2;
      p.color =
        ev === 'ramadan_kareem'
          ? idx % 3 === 0
            ? '#FDE68A'
            : idx % 3 === 1
              ? '#5EEAD4'
              : '#FBBF24'
          : idx % 3 === 0
            ? '#FDE68A'
            : idx % 3 === 1
              ? '#60A5FA'
              : '#34D399';
      p.accent = '#FFFBEB';
      p.opacity = 0.4 + Math.random() * 0.42;
      p.rot = Math.random() * Math.PI;
      p.rotSpeed = (Math.random() - 0.5) * 1.1;
      return;
    }

    if (ev === 'mothers_day') {
      p.kind = 'petal';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height : -16;
      p.vx = 6 + Math.random() * 14;
      p.vy = 14 + Math.random() * 16;
      p.size = 4 + Math.random() * 3.6;
      p.color = MOTHERS_PETALS[idx % MOTHERS_PETALS.length];
      p.accent = '#FFFFFF';
      p.opacity = 0.5 + Math.random() * 0.32;
      p.rot = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 1.8;
      return;
    }

    if (ev === 'fathers_day') {
      // Refined gliding origami paper planes & warm brass star glints
      const isGlider = idx < 4;
      p.kind = isGlider ? 'glider' : 'glint';
      if (isGlider) {
        const fromLeft = idx % 2 === 0;
        p.x = scatterY ? Math.random() * this.width : fromLeft ? -36 : this.width + 36;
        p.y = this.height * (0.14 + (idx % 4) * 0.16);
        p.vx = (fromLeft ? 1 : -1) * (36 + Math.random() * 20);
        p.vy = (Math.random() - 0.5) * 8;
        p.size = 11 + (idx % 2) * 3;
        p.color = idx % 2 === 0 ? '#1E3A8A' : '#334155';
        p.accent = '#D97706';
        p.opacity = 0.72;
      } else {
        p.x = Math.random() * this.width;
        p.y = Math.random() * this.height * 0.6;
        p.vx = (Math.random() - 0.5) * 6;
        p.vy = -3 + Math.random() * 6;
        p.size = 2.2 + Math.random() * 2;
        p.color = '#D97706';
        p.accent = '#93C5FD';
        p.opacity = 0.35;
      }
      p.rot = 0;
      p.rotSpeed = 0.8;
      return;
    }

    // boys_day: playful paper planes, miniature diamond kites, toy rockets & colorful shapes
    const bucket = idx % 4;
    if (bucket === 0) {
      p.kind = 'glider';
      const fromLeft = idx % 8 === 0;
      p.x = scatterY ? Math.random() * this.width : fromLeft ? -34 : this.width + 34;
      p.y = this.height * (0.14 + Math.random() * 0.5);
      p.vx = (fromLeft ? 1 : -1) * (42 + Math.random() * 24);
      p.vy = (Math.random() - 0.5) * 10;
      p.size = 10 + Math.random() * 3.5;
      p.color = BOYS_COLORS[idx % BOYS_COLORS.length];
      p.accent = '#FFFFFF';
      p.opacity = 0.82;
    } else if (bucket === 1) {
      p.kind = 'kite';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height * 0.55 : this.height * 0.25;
      p.vx = 14 + Math.random() * 14;
      p.vy = (Math.random() - 0.5) * 6;
      p.size = 9 + Math.random() * 3;
      p.color = BOYS_COLORS[(idx + 2) % BOYS_COLORS.length];
      p.accent = '#FDE047';
      p.opacity = 0.78;
    } else if (bucket === 2) {
      p.kind = 'rocket';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height : this.height + 24;
      p.vx = (Math.random() - 0.5) * 26;
      p.vy = -(34 + Math.random() * 22);
      p.size = 9.5 + Math.random() * 3;
      p.color = BOYS_COLORS[(idx + 4) % BOYS_COLORS.length];
      p.accent = '#FDE68A';
      p.opacity = 0.8;
    } else {
      p.kind = 'geo_shape';
      p.x = Math.random() * this.width;
      p.y = scatterY ? Math.random() * this.height : -16;
      p.vx = (Math.random() - 0.5) * 14;
      p.vy = 14 + Math.random() * 14;
      p.size = 4.5 + Math.random() * 3.5;
      p.color = BOYS_COLORS[idx % BOYS_COLORS.length];
      p.accent = '#FFFFFF';
      p.opacity = 0.45 + Math.random() * 0.25;
      p.rot = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 2.2;
    }
  }

  private spawnFirework(): void {
    for (const fw of this.fireworks) {
      if (!fw.active) {
        const onLeft = Math.random() < 0.5;
        fw.active = true;
        // Keep bursts gracefully near outer upper margins so center content stays untouched
        fw.x = onLeft
          ? this.width * (0.06 + Math.random() * 0.16)
          : this.width * (0.78 + Math.random() * 0.16);
        fw.y = this.height * (0.1 + Math.random() * 0.22);
        fw.age = 0;
        fw.duration = 2.0 + Math.random() * 0.9;
        fw.radius = 34 + Math.random() * 26;
        const [c1, c2] = NEW_YEAR_COLORS[Math.floor(Math.random() * NEW_YEAR_COLORS.length)];
        fw.color = c1;
        fw.secondaryColor = c2;
        fw.spokes = 12 + Math.floor(Math.random() * 6);
        return;
      }
    }
  }

  update(dt: number, _surfaces: RegisteredSurface[], reducedMotion: boolean): void {
    if (this.currentEvent === 'none') return;
    const safeDt = Math.min(0.05, Math.max(0.004, dt));
    if (!reducedMotion) this.time += safeDt;
    if (reducedMotion) return;

    // Quiet distant New Year fireworks
    if (this.currentEvent === 'new_year') {
      this.fireworkCooldown -= safeDt;
      if (this.fireworkCooldown <= 0) {
        this.spawnFirework();
        this.fireworkCooldown = (2.6 + Math.random() * 2.6) / Math.max(0.6, this.intensityMul);
      }
      for (const fw of this.fireworks) {
        if (!fw.active) continue;
        fw.age += safeDt;
        if (fw.age >= fw.duration) fw.active = false;
      }
    }

    for (let i = 0; i < this.targetParticles; i += 1) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.phase += safeDt * 2.1;
      p.rot += p.rotSpeed * safeDt;

      if (p.kind === 'glider' || p.kind === 'rocket') {
        p.trail.push({ x: p.x, y: p.y });
        if (p.trail.length > 14) p.trail.shift();
      }

      if (p.kind === 'glider') {
        p.x += p.vx * safeDt;
        p.y += (p.vy + Math.sin(p.phase * 0.85) * 16) * safeDt;
        if (p.x < -60 || p.x > this.width + 60 || p.y < -40 || p.y > this.height + 40) {
          this.initParticle(p, i, false);
        }
      } else if (p.kind === 'kite') {
        p.x += (p.vx + Math.sin(p.phase * 0.6) * 8) * safeDt;
        p.y += Math.sin(p.phase * 1.1) * 14 * safeDt;
        if (p.x > this.width + 50) p.x = -40;
      } else if (p.kind === 'rocket') {
        p.x += (p.vx + Math.sin(p.phase) * 10) * safeDt;
        p.y += p.vy * safeDt;
        if (p.y < -40 || p.x < -50 || p.x > this.width + 50) {
          this.initParticle(p, i, false);
        }
      } else if (p.kind === 'butterfly') {
        p.x += p.vx * safeDt;
        p.y += (p.vy + Math.sin(p.phase * 1.8) * 18) * safeDt;
        if (p.x < -50 || p.x > this.width + 50) {
          this.initParticle(p, i, false);
        }
      } else if (p.kind === 'heart_bokeh') {
        p.x += (p.vx + Math.sin(p.phase * 0.7) * 10) * safeDt;
        p.y += p.vy * safeDt;
        if (p.y < -25) this.initParticle(p, i, false);
      } else {
        p.x += (p.vx + Math.sin(p.phase) * 12) * safeDt;
        p.y += p.vy * safeDt;
        if (p.y > this.height + 24 || p.y < -24 || p.x < -40 || p.x > this.width + 40) {
          this.initParticle(p, i, false);
        }
      }
    }
  }

  // ==================== STATIC / CORNER ARCHITECTURAL MOTIFS ====================

  private drawChristmasMotifs(ctx: CanvasRenderingContext2D): void {
    // 1. Delicate warm fairy-light strand across upper viewport margin
    const bulbs = Math.min(22, Math.max(10, Math.floor(this.width / 72)));
    const spacing = this.width / bulbs;
    ctx.save();
    ctx.strokeStyle = 'rgba(30, 58, 42, 0.36)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i <= bulbs; i += 1) {
      const x = i * spacing;
      const dip = i % 2 === 0 ? 6 : 16;
      if (i === 0) ctx.moveTo(x, dip);
      else ctx.quadraticCurveTo((i - 0.5) * spacing, 20, x, dip);
    }
    ctx.stroke();

    const bulbPalette = ['#FDE68A', '#FCA5A5', '#FFFBEB', '#86EFAC'];
    for (let i = 1; i < bulbs; i += 1) {
      const x = i * spacing;
      const y = i % 2 === 0 ? 8 : 18;
      const twinkle = 0.55 + 0.45 * Math.sin(this.time * 2.4 + i * 1.3);
      const color = bulbPalette[i % bulbPalette.length];

      const glow = ctx.createRadialGradient(x, y, 0.5, x, y, 10);
      glow.addColorStop(0, color);
      glow.addColorStop(1, 'rgba(253, 230, 138, 0)');
      ctx.globalAlpha = 0.32 * twinkle;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.78 * twinkle;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 2.2, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Corner evergreen pine sprigs with miniature ornaments, tiny brass bell & ribbon bow
    for (const rightSide of [false, true]) {
      ctx.save();
      if (rightSide) {
        ctx.translate(this.width, 0);
        ctx.scale(-1, 1);
      }
      const sway = Math.sin(this.time * 1.1 + (rightSide ? 1.4 : 0)) * 2.2;

      // Pine needles fanning from top corner
      for (let i = 0; i < 9; i += 1) {
        const ang = 0.1 + i * 0.15;
        const len = 48 + (i % 3) * 14;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(21, 128, 61, 0.65)' : 'rgba(22, 101, 52, 0.72)';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len + sway * 0.3);
        ctx.stroke();
      }

      // Red satin bow accent
      ctx.fillStyle = 'rgba(220, 38, 38, 0.82)';
      ctx.beginPath();
      ctx.ellipse(24, 18, 8, 4.5, -0.4, 0, Math.PI * 2);
      ctx.ellipse(34, 24, 8, 4.5, 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#B91C1C';
      ctx.beginPath();
      ctx.arc(28, 21, 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Delicate hanging crimson ornament
      const ox = 46 + sway * 0.6;
      const oy = 46;
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(44, 16);
      ctx.lineTo(ox, oy - 7);
      ctx.stroke();
      const orbGrad = ctx.createRadialGradient(ox - 2, oy - 2, 1, ox, oy, 7.5);
      orbGrad.addColorStop(0, '#FCA5A5');
      orbGrad.addColorStop(0.5, '#DC2626');
      orbGrad.addColorStop(1, '#7F1D1D');
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(ox, oy, 7, 0, Math.PI * 2);
      ctx.fill();

      // Miniature brass bell
      const bx = 22 + sway * 0.4;
      const by = 44;
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(bx - 4.5, by + 4);
      ctx.quadraticCurveTo(bx - 4, by - 4, bx, by - 5);
      ctx.quadraticCurveTo(bx + 4, by - 4, bx + 4.5, by + 4);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FEF3C7';
      ctx.beginPath();
      ctx.arc(bx, by + 5, 1.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  private drawHangingLantern(
    ctx: CanvasRenderingContext2D,
    anchorX: number,
    cordLen: number,
    scale: number,
    phaseOffset: number,
    accentHex: string
  ): void {
    const swayAngle = Math.sin(this.time * 1.15 + phaseOffset) * 0.065;
    ctx.save();
    ctx.translate(anchorX, 0);
    ctx.rotate(swayAngle);

    // Fine brass chain
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, cordLen);
    ctx.stroke();

    ctx.translate(0, cordLen);
    ctx.scale(scale, scale);

    // Warm glowing candle halo
    const flicker = 0.82 + 0.18 * Math.sin(this.time * 4.2 + phaseOffset * 2);
    const halo = ctx.createRadialGradient(0, 14, 2, 0, 14, 28);
    halo.addColorStop(0, `rgba(254, 243, 199, ${0.42 * flicker})`);
    halo.addColorStop(0.5, `rgba(251, 191, 36, ${0.16 * flicker})`);
    halo.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 14, 28, 0, Math.PI * 2);
    ctx.fill();

    // Pointed dome cap
    ctx.fillStyle = '#B45309';
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.quadraticCurveTo(8, 2, 9, 6);
    ctx.lineTo(-9, 6);
    ctx.quadraticCurveTo(-8, 2, 0, -4);
    ctx.closePath();
    ctx.fill();

    // Lantern glass body with geometric ribs
    ctx.fillStyle = accentHex;
    ctx.strokeStyle = '#92400E';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-8, 6);
    ctx.lineTo(8, 6);
    ctx.lineTo(6.5, 22);
    ctx.lineTo(-6.5, 22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing inner flame
    ctx.fillStyle = '#FFFBEB';
    ctx.globalAlpha = 0.85 * flicker;
    ctx.beginPath();
    ctx.ellipse(0, 14, 2.8, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Tapered bottom finial & tassel
    ctx.fillStyle = '#B45309';
    ctx.beginPath();
    ctx.moveTo(-6.5, 22);
    ctx.lineTo(6.5, 22);
    ctx.lineTo(0, 29);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawCrescentAndEightPointStar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    color: string
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.72;
    // Crescent constructed via overlapping arcs using evenodd or custom path
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0.35, Math.PI * 1.65, false);
    ctx.arc(radius * 0.42, -radius * 0.08, radius * 0.82, Math.PI * 1.52, 0.48, true);
    ctx.closePath();
    ctx.fill();

    // Delicate 8-point geometric star nestled beside the crescent
    ctx.translate(radius * 0.92, -radius * 0.15);
    const rOuter = radius * 0.36;
    const rInner = radius * 0.15;
    ctx.beginPath();
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const r = i % 2 === 0 ? rOuter : rInner;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawRamadanOrEidMotifs(ctx: CanvasRenderingContext2D, isEid: boolean): void {
    // Subtle upper evening sky aura (serene teal-navy for Ramadan, warm sapphire-gold for Eid)
    const auraH = Math.min(220, this.height * 0.28);
    const alpha = Math.min(0.14, 0.085 * this.intensityMul);
    ctx.save();
    const grad = ctx.createLinearGradient(0, 0, 0, auraH);
    if (isEid) {
      grad.addColorStop(0, `rgba(29, 78, 216, ${alpha})`);
      grad.addColorStop(0.55, `rgba(217, 119, 6, ${alpha * 0.45})`);
      grad.addColorStop(1, 'rgba(217, 119, 6, 0)');
    } else {
      grad.addColorStop(0, `rgba(15, 118, 110, ${alpha})`);
      grad.addColorStop(0.55, `rgba(30, 58, 138, ${alpha * 0.5})`);
      grad.addColorStop(1, 'rgba(30, 58, 138, 0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, auraH);
    ctx.restore();

    // Swaying brass lanterns along upper-left and upper-right margins
    const leftPositions = [
      { x: 38, len: 34, scale: 0.85, p: 0.2 },
      { x: 86, len: 56, scale: 0.95, p: 1.5 },
    ];
    const rightPositions = [
      { x: this.width - 86, len: 52, scale: 0.92, p: 2.3 },
      { x: this.width - 38, len: 32, scale: 0.85, p: 0.8 },
    ];
    const glassColor = isEid ? 'rgba(253, 224, 71, 0.72)' : 'rgba(254, 215, 170, 0.72)';

    for (const l of leftPositions) {
      this.drawHangingLantern(ctx, l.x, l.len, l.scale, l.p, glassColor);
    }
    for (const l of rightPositions) {
      this.drawHangingLantern(ctx, l.x, l.len, l.scale, l.p, glassColor);
    }

    // Subtle crescent & 8-point geometric star near upper right
    this.drawCrescentAndEightPointStar(
      ctx,
      this.width - 138,
      44,
      15,
      isEid ? '#FBBF24' : '#FDE68A'
    );

    // Eid celebratory geometric corner arch filigree
    if (isEid) {
      for (const rightSide of [false, true]) {
        ctx.save();
        if (rightSide) {
          ctx.translate(this.width, 0);
          ctx.scale(-1, 1);
        }
        ctx.strokeStyle = 'rgba(217, 119, 6, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, 124);
        ctx.quadraticCurveTo(22, 54, 96, 0);
        ctx.moveTo(0, 108);
        ctx.quadraticCurveTo(18, 46, 82, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private drawFloralCornerBouquet(
    ctx: CanvasRenderingContext2D,
    palette: [string, string, string],
    withRibbons: boolean
  ): void {
    const drawBloom = (cx: number, cy: number, r: number, color: string, inner: string) => {
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * r * 0.42, cy + Math.sin(a) * r * 0.42, r * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    };

    for (const rightSide of [false, true]) {
      ctx.save();
      if (rightSide) {
        ctx.translate(this.width, this.height);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(0, this.height);
      }
      const sway = Math.sin(this.time * 1.1 + (rightSide ? 1.5 : 0)) * 2.2;

      // Soft botanical leaves framing lower corners
      ctx.fillStyle = 'rgba(22, 163, 74, 0.55)';
      ctx.beginPath();
      ctx.ellipse(26, -12, 18, 6, -0.45, 0, Math.PI * 2);
      ctx.ellipse(48, -8, 16, 5.5, -0.15, 0, Math.PI * 2);
      ctx.ellipse(14, -34, 15, 5.5, -1.1, 0, Math.PI * 2);
      ctx.fill();

      if (withRibbons) {
        ctx.strokeStyle = 'rgba(244, 114, 182, 0.55)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(8, -10);
        ctx.quadraticCurveTo(38, -28 + sway, 68, -6);
        ctx.stroke();
      }

      ctx.globalAlpha = 0.85;
      drawBloom(24 + sway * 0.3, -24, 11, palette[0], '#FFF1F2');
      drawBloom(46 + sway * 0.4, -14, 8.5, palette[1], '#FEF3C7');
      drawBloom(14 + sway * 0.2, -46, 8, palette[2], '#FFFFFF');
      ctx.restore();
    }
  }

  private drawEasterMotifs(ctx: CanvasRenderingContext2D): void {
    // Gentle pastel sunrise rim warmth along top viewport
    const glowH = 140;
    const grad = ctx.createLinearGradient(0, 0, 0, glowH);
    grad.addColorStop(0, 'rgba(253, 230, 138, 0.1)');
    grad.addColorStop(0.5, 'rgba(233, 213, 255, 0.06)');
    grad.addColorStop(1, 'rgba(233, 213, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, glowH);

    // White lilies & soft pastel speckled eggs tucked quietly at bottom corners
    this.drawFloralCornerBouquet(ctx, ['#FFFDF7', '#DDD6FE', '#FBCFE8'], false);

    const eggColors = ['#DDD6FE', '#FEF08A', '#BAE6FD'];
    for (const rightSide of [false, true]) {
      ctx.save();
      const baseX = rightSide ? this.width - 74 : 74;
      const baseY = this.height - 9;
      for (let i = 0; i < 2; i += 1) {
        const ex = baseX + (rightSide ? -i * 15 : i * 15);
        ctx.fillStyle = eggColors[(i + (rightSide ? 1 : 0)) % eggColors.length];
        ctx.globalAlpha = 0.82;
        ctx.beginPath();
        ctx.ellipse(ex, baseY, 5.2, 7.2, i === 0 ? -0.18 : 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(ex - 4, baseY);
        ctx.lineTo(ex + 4, baseY);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawFathersDayMotifs(ctx: CanvasRenderingContext2D): void {
    // Subtle refined brass & navy compass rose watermark in lower-right corner
    const cx = this.width - 46;
    const cy = this.height - 46;
    const rot = Math.sin(this.time * 0.45) * 0.08;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = '#1E3A8A';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#B45309';
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.stroke();

    // 4-point compass star
    ctx.fillStyle = '#1E3A8A';
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(4.5, -4.5);
    ctx.lineTo(24, 0);
    ctx.lineTo(4.5, 4.5);
    ctx.lineTo(0, 24);
    ctx.lineTo(-4.5, 4.5);
    ctx.lineTo(-24, 0);
    ctx.lineTo(-4.5, -4.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#D97706';
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ==================== PARTICLE DRAWERS ====================

  private drawParticle(ctx: CanvasRenderingContext2D, p: EventParticle): void {
    ctx.save();

    if (p.kind === 'glider') {
      // Dotted flight trail
      if (p.trail.length > 2) {
        ctx.strokeStyle = p.accent;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        for (let i = 0; i < p.trail.length; i += 1) {
          const pt = p.trail[i];
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const ang = Math.atan2(p.vy + Math.sin(p.phase * 0.85) * 10, p.vx);
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      ctx.globalAlpha = p.opacity;
      const s = p.size;

      // Crisp folded origami paper glider
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(-s * 0.85, -s * 0.58);
      ctx.lineTo(-s * 0.48, 0);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = p.accent;
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(-s * 0.48, 0);
      ctx.lineTo(-s * 0.85, s * 0.48);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    if (p.kind === 'kite') {
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.sin(p.phase) * 0.14);
      ctx.globalAlpha = p.opacity;
      const s = p.size;

      // Fluttering tail string & bows
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, s);
      ctx.quadraticCurveTo(Math.sin(p.phase * 2) * 8, s + 12, Math.cos(p.phase * 2) * 6, s + 24);
      ctx.stroke();

      // Diamond kite body
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.72, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s * 0.72, 0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(0, s);
      ctx.moveTo(-s * 0.72, 0);
      ctx.lineTo(s * 0.72, 0);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (p.kind === 'rocket') {
      if (p.trail.length > 2) {
        ctx.strokeStyle = p.accent;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < p.trail.length; i += 1) {
          const pt = p.trail[i];
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
      const ang = Math.atan2(p.vy, p.vx) + Math.PI * 0.5;
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      ctx.globalAlpha = p.opacity;
      const s = p.size;

      // Playful miniature toy rocket
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(s * 0.48, -s * 0.2, s * 0.36, s * 0.55);
      ctx.lineTo(-s * 0.36, s * 0.55);
      ctx.quadraticCurveTo(-s * 0.48, -s * 0.2, 0, -s);
      ctx.closePath();
      ctx.fill();

      // Porthole window
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, -s * 0.15, s * 0.2, 0, Math.PI * 2);
      ctx.fill();

      // Soft flame puff
      ctx.fillStyle = '#FDE047';
      ctx.beginPath();
      ctx.moveTo(-s * 0.22, s * 0.55);
      ctx.lineTo(0, s * 1.02);
      ctx.lineTo(s * 0.22, s * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    if (p.kind === 'heart_bokeh') {
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = p.opacity * (0.7 + 0.3 * Math.sin(p.phase));
      ctx.fillStyle = p.color;
      const s = p.size;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.35);
      ctx.bezierCurveTo(0, -s * 0.25, -s, -s * 0.25, -s, s * 0.3);
      ctx.bezierCurveTo(-s, s * 0.8, 0, s * 1.1, 0, s * 1.35);
      ctx.bezierCurveTo(0, s * 1.1, s, s * 0.8, s, s * 0.3);
      ctx.bezierCurveTo(s, -s * 0.25, 0, -s * 0.25, 0, s * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    if (p.kind === 'butterfly') {
      const flap = 0.25 + 0.75 * Math.abs(Math.sin(p.phase * 4));
      ctx.translate(p.x, p.y);
      ctx.scale(p.size, p.size);
      ctx.globalAlpha = p.opacity;
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side * flap, 1);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(5, -2, 5.5, 4, -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = p.accent;
        ctx.beginPath();
        ctx.ellipse(4, 3, 3.8, 2.8, 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      return;
    }

    if (p.kind === 'star' || p.kind === 'glint') {
      const twinkle = 0.5 + 0.5 * Math.sin(p.phase * 2.1);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = p.opacity * twinkle;
      ctx.fillStyle = p.color;
      const r = p.size;
      // 4-point refined starlight glint
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.5);
      ctx.quadraticCurveTo(r * 0.18, -r * 0.18, r * 1.5, 0);
      ctx.quadraticCurveTo(r * 0.18, r * 0.18, 0, r * 1.5);
      ctx.quadraticCurveTo(-r * 0.18, r * 0.18, -r * 1.5, 0);
      ctx.quadraticCurveTo(-r * 0.18, -r * 0.18, 0, -r * 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    if (p.kind === 'geo_shape') {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = p.opacity;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -p.size);
      ctx.lineTo(p.size * 0.86, p.size * 0.7);
      ctx.lineTo(-p.size * 0.86, p.size * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    // Drifting rose / spring / Mother's Day petal
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.opacity;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, p.size, p.size * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawFireworks(ctx: CanvasRenderingContext2D): void {
    for (const fw of this.fireworks) {
      if (!fw.active) continue;
      const t = fw.age / fw.duration;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const fade = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
      const r = fw.radius * easeOut;

      ctx.save();
      ctx.translate(fw.x, fw.y);
      ctx.globalAlpha = fade * 0.55;
      for (let s = 0; s < fw.spokes; s += 1) {
        const ang = (s / fw.spokes) * Math.PI * 2;
        const innerR = r * 0.35;
        const x1 = Math.cos(ang) * innerR;
        const y1 = Math.sin(ang) * innerR + t * 8;
        const x2 = Math.cos(ang) * r;
        const y2 = Math.sin(ang) * r + t * 14;

        ctx.strokeStyle = s % 2 === 0 ? fw.color : fw.secondaryColor;
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(x2, y2, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  render(ctx: CanvasRenderingContext2D, _surfaces: RegisteredSurface[]): void {
    if (this.currentEvent === 'none') return;

    // 1. Static / architectural tasteful corner motifs (present even in reducedMotion mode!)
    if (this.currentEvent === 'christmas') {
      this.drawChristmasMotifs(ctx);
    } else if (this.currentEvent === 'ramadan_kareem') {
      this.drawRamadanOrEidMotifs(ctx, false);
    } else if (this.currentEvent === 'eid_mubarak') {
      this.drawRamadanOrEidMotifs(ctx, true);
    } else if (this.currentEvent === 'valentines_day') {
      this.drawFloralCornerBouquet(ctx, ['#E11D48', '#FB7185', '#FDA4AF'], true);
    } else if (this.currentEvent === 'mothers_day') {
      this.drawFloralCornerBouquet(ctx, ['#DB2777', '#F472B6', '#C084FC'], true);
    } else if (this.currentEvent === 'easter') {
      this.drawEasterMotifs(ctx);
    } else if (this.currentEvent === 'fathers_day') {
      this.drawFathersDayMotifs(ctx);
    } else if (this.currentEvent === 'new_year') {
      this.drawFireworks(ctx);
    }

    // 2. Animated event particles
    for (let i = 0; i < this.targetParticles; i += 1) {
      const p = this.particles[i];
      if (!p.active) continue;
      this.drawParticle(ctx, p);
    }
  }
}
