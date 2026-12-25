import type { AtmosphereEventId } from '../../../../api/_lib/atmosphere';

interface EventParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  rotSpeed: number;
  tiltPhase: number;
  tiltSpeed: number;
  size: number;
  alpha: number;
  phase: number;
  variant: number;
}

interface FireworkSpark {
  angle: number;
  speed: number;
  drag: number;
  hue: string;
}

interface FireworkBurst {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  sparks: FireworkSpark[];
}

function createBokehSprite(innerRgba: string, midRgba: string, outerRgba: string, size = 64): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;
  const h = size / 2;
  const grad = g.createRadialGradient(h, h, size * 0.04, h, h, h * 0.96);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.28, midRgba);
  grad.addColorStop(0.62, outerRgba);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(h, h, h * 0.96, 0, Math.PI * 2);
  g.fill();
  return c;
}

function createGlassOrnamentSprite(baseHex: string, deepHex: string, rimHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 40;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  const cx = size / 2;
  const cy = size / 2 + 3;
  const r = 13;

  // Metallic gold cap & wire loop
  g.strokeStyle = '#EAB308';
  g.lineWidth = 1.4;
  g.beginPath();
  g.arc(cx, cy - r - 4, 3, 0, Math.PI * 2);
  g.stroke();

  const capGrad = g.createLinearGradient(cx - 4, cy - r - 2, cx + 4, cy - r + 2);
  capGrad.addColorStop(0, '#FEF08A');
  capGrad.addColorStop(0.5, '#D97706');
  capGrad.addColorStop(1, '#92400E');
  g.fillStyle = capGrad;
  g.fillRect(cx - 3.5, cy - r - 2.5, 7, 4);

  // Shaded glass sphere
  const sphere = g.createRadialGradient(cx - r * 0.34, cy - r * 0.35, 1.5, cx, cy, r);
  sphere.addColorStop(0, '#FFFFFF');
  sphere.addColorStop(0.18, baseHex);
  sphere.addColorStop(0.74, deepHex);
  sphere.addColorStop(1, rimHex);
  g.fillStyle = sphere;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();

  // Crisp glossy specular reflection
  g.fillStyle = 'rgba(255,255,255,0.68)';
  g.beginPath();
  g.ellipse(cx - r * 0.34, cy - r * 0.34, r * 0.24, r * 0.14, -0.6, 0, Math.PI * 2);
  g.fill();

  return c;
}

function createShadedPetalSprite(lightHex: string, midHex: string, deepHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 36;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  g.translate(size / 2, size / 2);
  const grad = g.createRadialGradient(-3, -4, 1, 0, 0, 14);
  grad.addColorStop(0, lightHex);
  grad.addColorStop(0.55, midHex);
  grad.addColorStop(1, deepHex);
  g.fillStyle = grad;

  g.beginPath();
  g.moveTo(0, 11);
  g.bezierCurveTo(-11, 6, -13, -7, -3, -12);
  g.quadraticCurveTo(0, -8, 3, -12);
  g.bezierCurveTo(13, -7, 11, 6, 0, 11);
  g.closePath();
  g.fill();

  // Subtle botanical petal veining
  g.strokeStyle = 'rgba(255,255,255,0.28)';
  g.lineWidth = 0.8;
  g.beginPath();
  g.moveTo(0, 9);
  g.quadraticCurveTo(-2, 0, -4, -8);
  g.moveTo(0, 9);
  g.quadraticCurveTo(2, 0, 4, -8);
  g.stroke();

  return c;
}

function createHeartGlassSprite(lightHex: string, deepHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 36;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  g.translate(size / 2, size / 2 + 2);
  const r = 12;
  const grad = g.createRadialGradient(-3, -5, 1.5, 0, 0, r * 1.25);
  grad.addColorStop(0, '#FFF1F2');
  grad.addColorStop(0.25, lightHex);
  grad.addColorStop(1, deepHex);
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, r * 0.65);
  g.bezierCurveTo(-r * 1.15, -r * 0.1, -r * 0.85, -r * 1.05, 0, -r * 0.35);
  g.bezierCurveTo(r * 0.85, -r * 1.05, r * 1.15, -r * 0.1, 0, r * 0.65);
  g.closePath();
  g.fill();

  g.fillStyle = 'rgba(255,255,255,0.52)';
  g.beginPath();
  g.ellipse(-3.5, -4, 2.4, 1.4, -0.5, 0, Math.PI * 2);
  g.fill();
  return c;
}

function createGliderSprite(topHex: string, shadeHex: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 40;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  g.translate(size / 2, size / 2);
  // Upper sunlit wing
  g.fillStyle = topHex;
  g.beginPath();
  g.moveTo(15, 0);
  g.lineTo(-13, -10);
  g.lineTo(-6, 0);
  g.closePath();
  g.fill();

  // Lower shaded fold
  g.fillStyle = shadeHex;
  g.beginPath();
  g.moveTo(15, 0);
  g.lineTo(-6, 0);
  g.lineTo(-13, 10);
  g.closePath();
  g.fill();

  // Crisp paper crease highlight
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(15, 0);
  g.lineTo(-6, 0);
  g.stroke();

  return c;
}

function createFrostedPineTile(tileWidth = 220, tileHeight = 76): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = tileWidth;
  c.height = tileHeight;
  const g = c.getContext('2d');
  if (!g) return null;

  // Draping natural evergreen pine swag curve from x=0 to x=tileWidth
  const sampleY = (t: number) => 6 + Math.sin(t * Math.PI) * 18;

  // Woody branch core
  g.strokeStyle = 'rgba(42, 34, 24, 0.72)';
  g.lineWidth = 3.2;
  g.beginPath();
  for (let i = 0; i <= 24; i += 1) {
    const t = i / 24;
    const x = t * tileWidth;
    const y = sampleY(t);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();

  // Layered realistic pine needles (deep forest shadow -> mid pine -> frost-kissed tips)
  const needleTones = ['#0D3B26', '#14532D', '#166534', '#1E7A43', '#2E8B57'];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let pass = 0; pass < 2; pass += 1) {
    const count = pass === 0 ? 150 : 120;
    for (let i = 0; i < count; i += 1) {
      const t = i / count;
      const bx = t * tileWidth + (rand() - 0.5) * 4;
      const by = sampleY(t) + (rand() - 0.5) * 4;
      const side = rand() > 0.38 ? 1 : -1;
      const angle = side > 0 ? 0.35 + rand() * 2.4 : -0.25 - rand() * 2.1;
      const len = 9 + rand() * 14;
      const ex = bx + Math.cos(angle) * len;
      const ey = by + Math.sin(angle) * len;

      g.strokeStyle = needleTones[Math.floor(rand() * needleTones.length)];
      g.lineWidth = pass === 0 ? 1.7 : 1.15;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(ex, ey);
      g.stroke();

      // Powdery frost dusting on upper needle tips
      if (pass === 1 && rand() > 0.68) {
        g.strokeStyle = 'rgba(241, 245, 249, 0.72)';
        g.lineWidth = 1.05;
        g.beginPath();
        g.moveTo(bx + Math.cos(angle) * (len * 0.55), by + Math.sin(angle) * (len * 0.55));
        g.lineTo(ex, ey);
        g.stroke();
      }
    }
  }

  // Subtle soft snow cushions resting atop the bough crests
  for (let i = 0; i < 18; i += 1) {
    const t = (i + 0.3) / 18;
    const sx = t * tileWidth;
    const sy = sampleY(t) - 2 + (rand() - 0.5) * 3;
    const rx = 5 + rand() * 7;
    const ry = 2.2 + rand() * 2.4;
    const snowGrad = g.createRadialGradient(sx, sy - 1, 0.5, sx, sy, rx);
    snowGrad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
    snowGrad.addColorStop(0.65, 'rgba(226, 232, 240, 0.45)');
    snowGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
    g.fillStyle = snowGrad;
    g.beginPath();
    g.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  }

  return c;
}

/**
 * High-Craft Realistic Special Event Effects Engine for all 9 supported events.
 * Strictly visual motifs ONLY — ZERO automatic greeting banners or promotional text.
 * Uses pre-baked optical bokeh, frosted pine bough tiles, glass ornaments, veined petals,
 * and shaded metallic lanterns with zero per-frame shadowBlur for smooth 60fps performance.
 */
export class EventEffectsEngine {
  private particles: EventParticle[] = [];
  private fireworks: FireworkBurst[] = [];
  private activeEvent: AtmosphereEventId = 'none';
  private width = 1280;
  private height = 800;
  private time = 0;

  // Pre-baked realistic sprite cache
  private spritesReady = false;
  private pineTile: HTMLCanvasElement | null = null;
  private warmBokehSprites: Array<HTMLCanvasElement | null> = [];
  private coolBokehSprites: Array<HTMLCanvasElement | null> = [];
  private ornaments: Array<HTMLCanvasElement | null> = [];
  private rosePetals: Array<HTMLCanvasElement | null> = [];
  private lilyPetals: Array<HTMLCanvasElement | null> = [];
  private glassHearts: Array<HTMLCanvasElement | null> = [];
  private gliders: Array<HTMLCanvasElement | null> = [];

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
  }

  private ensureSprites(): void {
    if (this.spritesReady) return;
    this.spritesReady = true;
    this.pineTile = createFrostedPineTile(220, 76);

    this.warmBokehSprites = [
      createBokehSprite('rgba(255,251,235,0.98)', 'rgba(253,224,71,0.58)', 'rgba(245,158,11,0.16)', 64),
      createBokehSprite('rgba(255,247,237,0.95)', 'rgba(251,146,60,0.48)', 'rgba(234,88,12,0.14)', 64),
      createBokehSprite('rgba(254,249,195,0.94)', 'rgba(250,204,21,0.44)', 'rgba(217,119,6,0.12)', 64),
    ];
    this.coolBokehSprites = [
      createBokehSprite('rgba(240,249,255,0.96)', 'rgba(125,211,252,0.52)', 'rgba(56,189,248,0.14)', 56),
      createBokehSprite('rgba(245,243,255,0.96)', 'rgba(196,181,253,0.48)', 'rgba(139,92,246,0.14)', 56),
      createBokehSprite('rgba(236,253,245,0.96)', 'rgba(110,231,183,0.48)', 'rgba(16,185,129,0.14)', 56),
    ];

    this.ornaments = [
      createGlassOrnamentSprite('#EF4444', '#991B1B', '#450A0A'),
      createGlassOrnamentSprite('#FACC15', '#B45309', '#713F12'),
      createGlassOrnamentSprite('#F8FAFC', '#CBD5E1', '#64748B'),
    ];

    this.rosePetals = [
      createShadedPetalSprite('#FFE4E6', '#FB7185', '#BE123C'),
      createShadedPetalSprite('#FCE7F3', '#F472B6', '#9D174D'),
      createShadedPetalSprite('#FFF1F2', '#FDA4AF', '#E11D48'),
    ];

    this.lilyPetals = [
      createShadedPetalSprite('#FFFFFF', '#F1F5F9', '#CBD5E1'),
      createShadedPetalSprite('#FEFCE8', '#FEF08A', '#EAB308'),
      createShadedPetalSprite('#F5F3FF', '#DDD6FE', '#A78BFA'),
    ];

    this.glassHearts = [
      createHeartGlassSprite('#FB7185', '#BE123C'),
      createHeartGlassSprite('#F472B6', '#9D174D'),
    ];

    this.gliders = [
      createGliderSprite('#E0F2FE', '#38BDF8'),
      createGliderSprite('#DBEAFE', '#2563EB'),
      createGliderSprite('#FEF3C7', '#D97706'),
    ];
  }

  private resetForEvent(eventId: AtmosphereEventId): void {
    this.activeEvent = eventId;
    this.particles = [];
    this.fireworks = [];
  }

  private drawDetailedLantern(
    ctx: CanvasRenderingContext2D,
    anchorX: number,
    cordLen: number,
    swingAngle: number,
    brassLight: string,
    brassDeep: string,
    glowSprite: HTMLCanvasElement | null
  ): void {
    ctx.save();
    ctx.translate(anchorX, 0);
    ctx.rotate(swingAngle);

    // Braided metallic chain
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.72)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, cordLen);
    ctx.stroke();

    // Soft warm optical halo via pre-baked bokeh sprite
    if (glowSprite) {
      ctx.globalAlpha = 0.65;
      ctx.drawImage(glowSprite, -36, cordLen - 16, 72, 72);
      ctx.globalAlpha = 1;
    }

    // Finial top dome
    const bodyGrad = ctx.createLinearGradient(-11, cordLen, 11, cordLen + 30);
    bodyGrad.addColorStop(0, brassLight);
    bodyGrad.addColorStop(0.55, brassDeep);
    bodyGrad.addColorStop(1, '#78350F');
    ctx.fillStyle = bodyGrad;

    ctx.beginPath();
    ctx.moveTo(-7, cordLen + 7);
    ctx.quadraticCurveTo(0, cordLen - 2, 7, cordLen + 7);
    ctx.lineTo(11, cordLen + 22);
    ctx.lineTo(6, cordLen + 29);
    ctx.lineTo(0, cordLen + 33);
    ctx.lineTo(-6, cordLen + 29);
    ctx.lineTo(-11, cordLen + 22);
    ctx.closePath();
    ctx.fill();

    // Frosted amber glass arch window
    const flameGrad = ctx.createRadialGradient(0, cordLen + 17, 1, 0, cordLen + 17, 9);
    flameGrad.addColorStop(0, '#FFFBEB');
    flameGrad.addColorStop(0.55, '#FDE68A');
    flameGrad.addColorStop(1, '#F59E0B');
    ctx.fillStyle = flameGrad;
    ctx.beginPath();
    ctx.moveTo(-4.8, cordLen + 23);
    ctx.lineTo(-4.8, cordLen + 13);
    ctx.quadraticCurveTo(0, cordLen + 7.5, 4.8, cordLen + 13);
    ctx.lineTo(4.8, cordLen + 23);
    ctx.closePath();
    ctx.fill();

    // Fine filigree lattice rib
    ctx.strokeStyle = 'rgba(120, 53, 15, 0.55)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(0, cordLen + 9);
    ctx.lineTo(0, cordLen + 23);
    ctx.stroke();

    ctx.restore();
  }

  private drawRealisticChristmasGarland(ctx: CanvasRenderingContext2D, intensityScale: number): void {
    const tileW = 220;
    const tileH = 76;
    const count = Math.ceil(this.width / tileW) + 1;

    // 1. Layered frosted evergreen pine boughs draped seamlessly across top edge
    if (this.pineTile) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.92, 0.78 * intensityScale);
      for (let i = 0; i < count; i += 1) {
        ctx.drawImage(this.pineTile, i * tileW, -4, tileW, tileH);
      }
      ctx.restore();
    }

    // 2. Warm golden bokeh fairy lights & occasional shaded glass ornaments nestled in the pine needles
    const lightStep = 44;
    const lightCount = Math.floor(this.width / lightStep);
    for (let i = 1; i <= lightCount; i += 1) {
      const lx = i * lightStep;
      const t = (lx % tileW) / tileW;
      const baseY = 6 + Math.sin(t * Math.PI) * 18;
      const ly = baseY + (i % 2 === 0 ? 4 : -2);

      // Gentle breathing bokeh glow
      const pulse = 0.52 + 0.48 * Math.sin(this.time * 1.9 + i * 1.37);
      const bokeh = this.warmBokehSprites[i % this.warmBokehSprites.length];
      if (bokeh) {
        const bSize = (18 + (i % 3) * 6) * (0.85 + pulse * 0.25);
        ctx.globalAlpha = pulse * Math.min(0.95, 0.8 * intensityScale);
        ctx.drawImage(bokeh, lx - bSize * 0.5, ly - bSize * 0.5, bSize, bSize);
      }

      // Crisp warm filament core
      ctx.globalAlpha = 0.72 + pulse * 0.28;
      ctx.fillStyle = '#FFFBEB';
      ctx.beginPath();
      ctx.arc(lx, ly, 1.9, 0, Math.PI * 2);
      ctx.fill();

      // Subtle swaying glass ornament every 4th interval
      if (i % 4 === 2 && this.ornaments.length > 0) {
        const orb = this.ornaments[(i >> 2) % this.ornaments.length];
        if (orb) {
          const swing = Math.sin(this.time * 1.2 + i) * 0.07;
          ctx.save();
          ctx.translate(lx, ly + 4);
          ctx.rotate(swing);
          ctx.globalAlpha = Math.min(0.94, 0.84 * intensityScale);
          ctx.drawImage(orb, -12, 0, 24, 24);
          ctx.restore();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawCrescentMetallic(ctx: CanvasRenderingContext2D, r: number): void {
    const grad = ctx.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, '#FEF9C3');
    grad.addColorStop(0.5, '#FBBF24');
    grad.addColorStop(1, '#B45309');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0.35, Math.PI * 2 - 0.35, false);
    ctx.arc(r * 0.38, -r * 0.08, r * 0.82, Math.PI * 2 - 0.6, 0.6, true);
    ctx.closePath();
    ctx.fill();
  }

  private drawSparkleStar(ctx: CanvasRenderingContext2D, r: number, color: string): void {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const rad = i % 2 === 0 ? r : r * 0.26;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  updateAndRender(
    ctx: CanvasRenderingContext2D,
    dt: number,
    eventId: AtmosphereEventId,
    maxParticles: number,
    intensityScale: number
  ): void {
    if (eventId === 'none') return;
    this.ensureSprites();
    if (eventId !== this.activeEvent) {
      this.resetForEvent(eventId);
    }
    this.time += dt;

    // 1. Top-edge architectural seasonal craft (purely visual, zero text/banners)
    if (eventId === 'christmas') {
      this.drawRealisticChristmasGarland(ctx, intensityScale);
    } else if (eventId === 'ramadan_kareem' || eventId === 'eid_mubarak') {
      const isEid = eventId === 'eid_mubarak';
      const lanternXs = [this.width * 0.08, this.width * 0.2, this.width * 0.8, this.width * 0.92];
      const glow = this.warmBokehSprites[0];
      lanternXs.forEach((lx, idx) => {
        const swing = Math.sin(this.time * 1.05 + idx * 1.35) * 0.065;
        const len = 24 + (idx % 2) * 18;
        this.drawDetailedLantern(
          ctx,
          lx,
          len,
          swing,
          isEid ? '#FEF08A' : '#FDE68A',
          isEid ? '#D97706' : '#B45309',
          glow
        );
      });
    }

    // 2. Realistic cascading golden/sapphire fireworks for New Year
    if (eventId === 'new_year') {
      if (this.fireworks.length < 3 && Math.random() < dt * 0.55 * intensityScale) {
        const palette = ['#FEF08A', '#FACC15', '#7DD3FC', '#F9A8D4', '#C4B5FD'];
        const mainHue = palette[Math.floor(Math.random() * palette.length)];
        const count = 16 + Math.floor(Math.random() * 8);
        const sparks: FireworkSpark[] = [];
        for (let s = 0; s < count; s += 1) {
          sparks.push({
            angle: (s / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.14,
            speed: 38 + Math.random() * 44,
            drag: 0.93 + Math.random() * 0.04,
            hue: s % 3 === 0 ? '#FFFFFF' : mainHue,
          });
        }
        this.fireworks.push({
          x: this.width * (0.14 + Math.random() * 0.72),
          y: 68 + Math.random() * (this.height * 0.3),
          age: 0,
          maxAge: 1.55 + Math.random() * 0.45,
          sparks,
        });
      }

      for (let i = this.fireworks.length - 1; i >= 0; i -= 1) {
        const fw = this.fireworks[i];
        fw.age += dt;
        if (fw.age >= fw.maxAge) {
          this.fireworks.splice(i, 1);
          continue;
        }
        const p = fw.age / fw.maxAge;
        const fade = Math.pow(1 - p, 1.35);
        const bloomSprite = this.warmBokehSprites[0];
        if (bloomSprite && p < 0.35) {
          ctx.globalAlpha = (1 - p / 0.35) * 0.42;
          const b = 52 + p * 60;
          ctx.drawImage(bloomSprite, fw.x - b / 2, fw.y - b / 2, b, b);
        }

        const gravity = 28 * fw.age * fw.age;
        for (let r = 0; r < fw.sparks.length; r += 1) {
          const sp = fw.sparks[r];
          const dist = sp.speed * (1 - Math.pow(sp.drag, fw.age * 36)) * 1.45;
          const prevDist = dist * 0.72;
          const x1 = fw.x + Math.cos(sp.angle) * prevDist;
          const y1 = fw.y + Math.sin(sp.angle) * prevDist + gravity * 0.65;
          const x2 = fw.x + Math.cos(sp.angle) * dist;
          const y2 = fw.y + Math.sin(sp.angle) * dist + gravity;

          ctx.strokeStyle = sp.hue;
          ctx.globalAlpha = fade * 0.75;
          ctx.lineWidth = 1.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          ctx.fillStyle = '#FFFFFF';
          ctx.globalAlpha = fade * 0.9;
          ctx.beginPath();
          ctx.arc(x2, y2, 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }

    // 3. Ambient optical bokeh, veined petals, shaded hearts, gliders & crescents
    const targetCount = Math.min(28, Math.max(10, Math.round(maxParticles * 0.32)));
    const horizontalFlyer = eventId === 'fathers_day' || eventId === 'boys_day';

    while (this.particles.length < targetCount) {
      this.particles.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: horizontalFlyer ? 26 + Math.random() * 24 : (Math.random() - 0.5) * 14,
        vy: horizontalFlyer
          ? -3 + Math.random() * 8
          : eventId === 'christmas'
            ? -8 - Math.random() * 12 // gentle rising warm bokeh dust motes
            : 11 + Math.random() * 18,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: horizontalFlyer ? 0 : (Math.random() - 0.5) * 1.5,
        tiltPhase: Math.random() * Math.PI * 2,
        tiltSpeed: 1.5 + Math.random() * 2.2,
        size: eventId === 'christmas' ? 14 + Math.random() * 24 : 9 + Math.random() * 8,
        alpha: eventId === 'christmas' ? 0.24 + Math.random() * 0.3 : 0.55 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
        variant: Math.floor(Math.random() * 3),
      });
    }
    if (this.particles.length > targetCount) this.particles.length = targetCount;

    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      p.phase += dt * 1.65;
      p.tiltPhase += p.tiltSpeed * dt;
      p.rot += p.rotSpeed * dt;
      p.x += (p.vx + Math.sin(p.phase) * 8) * dt;
      p.y += p.vy * dt;

      if (p.y > this.height + 24) {
        p.y = -18;
        p.x = Math.random() * this.width;
      } else if (p.y < -28) {
        p.y = this.height + 16;
        p.x = Math.random() * this.width;
      }
      if (p.x > this.width + 26) p.x = -20;
      if (p.x < -26) p.x = this.width + 20;

      const flutterScaleY = 0.42 + 0.58 * Math.abs(Math.cos(p.tiltPhase));

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = p.alpha * Math.min(1.15, intensityScale);

      if (eventId === 'christmas') {
        // Soft out-of-focus warm golden bokeh lights floating through the frosty air
        const bokeh = this.warmBokehSprites[p.variant % this.warmBokehSprites.length];
        if (bokeh) {
          const twinkle = 0.65 + 0.35 * Math.sin(this.time * 1.8 + p.phase);
          ctx.globalAlpha *= twinkle;
          ctx.drawImage(bokeh, -p.size * 0.5, -p.size * 0.5, p.size, p.size);
        }
      } else if (eventId === 'valentines_day') {
        ctx.rotate(p.rot);
        ctx.scale(1, flutterScaleY);
        const sprite =
          p.variant === 0
            ? this.glassHearts[i % this.glassHearts.length]
            : this.rosePetals[p.variant % this.rosePetals.length];
        if (sprite) {
          ctx.drawImage(sprite, -p.size * 0.75, -p.size * 0.75, p.size * 1.5, p.size * 1.5);
        }
      } else if (eventId === 'mothers_day') {
        ctx.rotate(p.rot);
        ctx.scale(1, flutterScaleY);
        const sprite = this.rosePetals[p.variant % this.rosePetals.length];
        if (sprite) {
          ctx.drawImage(sprite, -p.size * 0.85, -p.size * 0.85, p.size * 1.7, p.size * 1.7);
        }
      } else if (eventId === 'easter') {
        ctx.rotate(p.rot);
        ctx.scale(1, flutterScaleY);
        const sprite = this.lilyPetals[p.variant % this.lilyPetals.length];
        if (sprite) {
          ctx.drawImage(sprite, -p.size * 0.8, -p.size * 0.8, p.size * 1.6, p.size * 1.6);
        }
      } else if (eventId === 'ramadan_kareem' || eventId === 'eid_mubarak') {
        const bokeh = this.warmBokehSprites[0];
        if (bokeh) {
          ctx.globalAlpha *= 0.55;
          ctx.drawImage(bokeh, -p.size, -p.size, p.size * 2, p.size * 2);
          ctx.globalAlpha = p.alpha * Math.min(1.15, intensityScale);
        }
        ctx.rotate(p.rot * 0.25);
        if (p.variant === 0) {
          this.drawCrescentMetallic(ctx, p.size * 0.55);
        } else {
          this.drawSparkleStar(ctx, p.size * 0.52, '#FEF08A');
        }
      } else if (eventId === 'fathers_day' || eventId === 'boys_day') {
        const glideAngle = Math.atan2(p.vy, p.vx);
        ctx.rotate(glideAngle);
        if (p.variant !== 2) {
          const glider = this.gliders[p.variant % this.gliders.length];
          if (glider) {
            ctx.drawImage(glider, -p.size * 0.9, -p.size * 0.9, p.size * 1.8, p.size * 1.8);
          }
        } else {
          const bokeh = this.coolBokehSprites[i % this.coolBokehSprites.length];
          if (bokeh) {
            ctx.drawImage(bokeh, -p.size, -p.size, p.size * 2, p.size * 2);
          }
        }
      } else {
        // New Year floating champagne bokeh & subtle gilded dust
        const sprite =
          p.variant === 0
            ? this.warmBokehSprites[i % this.warmBokehSprites.length]
            : this.coolBokehSprites[i % this.coolBokehSprites.length];
        if (sprite) {
          ctx.drawImage(sprite, -p.size * 0.9, -p.size * 0.9, p.size * 1.8, p.size * 1.8);
        }
        if (p.variant === 0) {
          this.drawSparkleStar(ctx, p.size * 0.32, '#FFFBEB');
        }
      }

      ctx.restore();
    }
  }
}
