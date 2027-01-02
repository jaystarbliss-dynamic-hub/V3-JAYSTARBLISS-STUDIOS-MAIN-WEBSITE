/**
 * Minecraft-Inspired 16x16 Procedural Pixel-Block & Layered Voxel Diorama Renderer
 * for Jaystarbliss Coding Lab Arcade (all 300 expansion games).
 *
 * Matches the project's 10-world voxel visual design:
 * - Crisp 16x16 procedural block textures (grass, stone, brick, plank, water, gold, crystal, etc.)
 * - Directional 3-face isometric voxel blocks (bright top, shaded left, deeper right, subtle AO edge)
 * - 22 richly composed, animated voxel biome environments (daylight, sunset, night, indoor lantern-lit)
 * - Zero external images, zero emoji sprites, zero flat-rectangle placeholders.
 */

import type { VoxelBiomeId } from '../../../../../api/_lib/coding-lab-game/arcade';

export interface VoxelBiomePalette {
  id: VoxelBiomeId;
  label: string;
  skyTop: string;
  skyHorizon: string;
  sunOrMoon: string;
  isNight: boolean;
  groundTop: string;
  groundSide: string;
  accentBlock: string;
  trimBlock: string;
  waterOrFloor: string;
  foliageOrGlow: string;
  fogTint: string;
  landmark:
    | 'clocktower'
    | 'museum'
    | 'lighthouse'
    | 'garden'
    | 'observatory'
    | 'library'
    | 'market'
    | 'workshop'
    | 'gallery'
    | 'kingdom'
    | 'harbour'
    | 'temple'
    | 'foundry'
    | 'stage'
    | 'atelier'
    | 'laboratory'
    | 'reef'
    | 'forest'
    | 'cavern'
    | 'city'
    | 'space'
    | 'arena';
}

export const VOXEL_BIOMES: Record<VoxelBiomeId, VoxelBiomePalette> = {
  clocktower: {
    id: 'clocktower',
    label: 'Clocktower Study',
    skyTop: '#1E293B',
    skyHorizon: '#475569',
    sunOrMoon: '#FDE68A',
    isNight: true,
    groundTop: '#A87444',
    groundSide: '#6B4A2F',
    accentBlock: '#D97706',
    trimBlock: '#F59E0B',
    waterOrFloor: '#334155',
    foliageOrGlow: '#FFE27A',
    fogTint: 'rgba(30,41,59,0.28)',
    landmark: 'clocktower',
  },
  museum: {
    id: 'museum',
    label: 'Grand Voxel Museum',
    skyTop: '#1E1B4B',
    skyHorizon: '#312E81',
    sunOrMoon: '#FEF08A',
    isNight: true,
    groundTop: '#E2D5BE',
    groundSide: '#B4A284',
    accentBlock: '#92400E',
    trimBlock: '#F59E0B',
    waterOrFloor: '#78350F',
    foliageOrGlow: '#38BDF8',
    fogTint: 'rgba(30,27,75,0.24)',
    landmark: 'museum',
  },
  lighthouse: {
    id: 'lighthouse',
    label: 'Coastal Beacon',
    skyTop: '#38BDF8',
    skyHorizon: '#BAE6FD',
    sunOrMoon: '#FFFBEB',
    isNight: false,
    groundTop: '#5DBB4A',
    groundSide: '#8A5F3F',
    accentBlock: '#EF4444',
    trimBlock: '#F8FAFC',
    waterOrFloor: '#2F9FE0',
    foliageOrGlow: '#FFE27A',
    fogTint: 'rgba(186,230,253,0.24)',
    landmark: 'lighthouse',
  },
  garden: {
    id: 'garden',
    label: 'Sunlit Voxel Meadow',
    skyTop: '#7CC6FC',
    skyHorizon: '#C5E9FF',
    sunOrMoon: '#FFF7AE',
    isNight: false,
    groundTop: '#5DBB4A',
    groundSide: '#8A5F3F',
    accentBlock: '#D9B877',
    trimBlock: '#2F8F46',
    waterOrFloor: '#38BDF8',
    foliageOrGlow: '#FF6FA5',
    fogTint: 'rgba(197,233,255,0.2)',
    landmark: 'garden',
  },
  observatory: {
    id: 'observatory',
    label: 'Starlight Observatory',
    skyTop: '#090D1F',
    skyHorizon: '#1E2A5E',
    sunOrMoon: '#E2E8F0',
    isNight: true,
    groundTop: '#475569',
    groundSide: '#334155',
    accentBlock: '#6366F1',
    trimBlock: '#FACC15',
    waterOrFloor: '#1E293B',
    foliageOrGlow: '#38BDF8',
    fogTint: 'rgba(15,23,42,0.3)',
    landmark: 'observatory',
  },
  library: {
    id: 'library',
    label: 'Timber Archive',
    skyTop: '#292524',
    skyHorizon: '#44403C',
    sunOrMoon: '#FDE68A',
    isNight: true,
    groundTop: '#B47B49',
    groundSide: '#784E2D',
    accentBlock: '#991B1B',
    trimBlock: '#F59E0B',
    waterOrFloor: '#57534E',
    foliageOrGlow: '#FFE27A',
    fogTint: 'rgba(41,37,36,0.25)',
    landmark: 'library',
  },
  market: {
    id: 'market',
    label: 'Bazaar Courtyard',
    skyTop: '#FB923C',
    skyHorizon: '#FDE68A',
    sunOrMoon: '#FFFBEB',
    isNight: false,
    groundTop: '#E5C48B',
    groundSide: '#B58E52',
    accentBlock: '#EA580C',
    trimBlock: '#14B8A6',
    waterOrFloor: '#D97706',
    foliageOrGlow: '#22C55E',
    fogTint: 'rgba(253,230,138,0.22)',
    landmark: 'market',
  },
  workshop: {
    id: 'workshop',
    label: 'Inventor Bench',
    skyTop: '#1E293B',
    skyHorizon: '#334155',
    sunOrMoon: '#FDE68A',
    isNight: true,
    groundTop: '#A87444',
    groundSide: '#6B4A2F',
    accentBlock: '#0284C7',
    trimBlock: '#F59E0B',
    waterOrFloor: '#475569',
    foliageOrGlow: '#38BDF8',
    fogTint: 'rgba(30,41,59,0.22)',
    landmark: 'workshop',
  },
  gallery: {
    id: 'gallery',
    label: 'Quartz Art Hall',
    skyTop: '#312E81',
    skyHorizon: '#4F46E5',
    sunOrMoon: '#E0E7FF',
    isNight: true,
    groundTop: '#E2E8F0',
    groundSide: '#94A3B8',
    accentBlock: '#A855F7',
    trimBlock: '#FACC15',
    waterOrFloor: '#CBD5E1',
    foliageOrGlow: '#EC4899',
    fogTint: 'rgba(49,46,129,0.22)',
    landmark: 'gallery',
  },
  kingdom: {
    id: 'kingdom',
    label: 'Voxel Citadel',
    skyTop: '#60A5FA',
    skyHorizon: '#DBEAFE',
    sunOrMoon: '#FEF08A',
    isNight: false,
    groundTop: '#5DBB4A',
    groundSide: '#78573C',
    accentBlock: '#94A3B8',
    trimBlock: '#EAB308',
    waterOrFloor: '#2563EB',
    foliageOrGlow: '#22C55E',
    fogTint: 'rgba(219,234,254,0.22)',
    landmark: 'kingdom',
  },
  harbour: {
    id: 'harbour',
    label: 'Canyon Harbour',
    skyTop: '#38BDF8',
    skyHorizon: '#FDBA74',
    sunOrMoon: '#FEF3C7',
    isNight: false,
    groundTop: '#D97742',
    groundSide: '#9A4D2A',
    accentBlock: '#F59E0B',
    trimBlock: '#0EA5E9',
    waterOrFloor: '#0284C7',
    foliageOrGlow: '#22C55E',
    fogTint: 'rgba(253,186,116,0.2)',
    landmark: 'harbour',
  },
  temple: {
    id: 'temple',
    label: 'Mossy Sanctuary',
    skyTop: '#0F766E',
    skyHorizon: '#5EEAD4',
    sunOrMoon: '#FEF9C3',
    isNight: false,
    groundTop: '#789262',
    groundSide: '#556B45',
    accentBlock: '#94A3B8',
    trimBlock: '#F59E0B',
    waterOrFloor: '#14B8A6',
    foliageOrGlow: '#FDE047',
    fogTint: 'rgba(94,234,212,0.18)',
    landmark: 'temple',
  },
  foundry: {
    id: 'foundry',
    label: 'Gearwork Foundry',
    skyTop: '#1E293B',
    skyHorizon: '#475569',
    sunOrMoon: '#FDBA74',
    isNight: true,
    groundTop: '#64748B',
    groundSide: '#475569',
    accentBlock: '#F59E0B',
    trimBlock: '#EF4444',
    waterOrFloor: '#334155',
    foliageOrGlow: '#38BDF8',
    fogTint: 'rgba(30,41,59,0.25)',
    landmark: 'foundry',
  },
  stage: {
    id: 'stage',
    label: 'Concert Pavilion',
    skyTop: '#1E1B4B',
    skyHorizon: '#581C87',
    sunOrMoon: '#FDE047',
    isNight: true,
    groundTop: '#A87444',
    groundSide: '#6B4A2F',
    accentBlock: '#EC4899',
    trimBlock: '#FACC15',
    waterOrFloor: '#3B0764',
    foliageOrGlow: '#38BDF8',
    fogTint: 'rgba(88,28,135,0.22)',
    landmark: 'stage',
  },
  atelier: {
    id: 'atelier',
    label: 'Crystal Mosaic Atelier',
    skyTop: '#818CF8',
    skyHorizon: '#E0E7FF',
    sunOrMoon: '#FFFFFF',
    isNight: false,
    groundTop: '#F1F5F9',
    groundSide: '#CBD5E1',
    accentBlock: '#EC4899',
    trimBlock: '#0EA5E9',
    waterOrFloor: '#38BDF8',
    foliageOrGlow: '#F59E0B',
    fogTint: 'rgba(224,231,255,0.22)',
    landmark: 'atelier',
  },
  laboratory: {
    id: 'laboratory',
    label: 'Block Science Lab',
    skyTop: '#0F172A',
    skyHorizon: '#1E3A5F',
    sunOrMoon: '#38BDF8',
    isNight: true,
    groundTop: '#CBD5E1',
    groundSide: '#64748B',
    accentBlock: '#06B6D4',
    trimBlock: '#10B981',
    waterOrFloor: '#1E293B',
    foliageOrGlow: '#A855F7',
    fogTint: 'rgba(15,23,42,0.24)',
    landmark: 'laboratory',
  },
  reef: {
    id: 'reef',
    label: 'Coral Lagoon',
    skyTop: '#0369A1',
    skyHorizon: '#38BDF8',
    sunOrMoon: '#BAE6FD',
    isNight: false,
    groundTop: '#E8CF8E',
    groundSide: '#C7A965',
    accentBlock: '#EC4899',
    trimBlock: '#14B8A6',
    waterOrFloor: '#0284C7',
    foliageOrGlow: '#FACC15',
    fogTint: 'rgba(56,189,248,0.24)',
    landmark: 'reef',
  },
  forest: {
    id: 'forest',
    label: 'Emerald Canopy',
    skyTop: '#38BDF8',
    skyHorizon: '#A7F3D0',
    sunOrMoon: '#FEF08A',
    isNight: false,
    groundTop: '#3CA348',
    groundSide: '#6B4A2F',
    accentBlock: '#2D7A3A',
    trimBlock: '#8A5F3F',
    waterOrFloor: '#0D9488',
    foliageOrGlow: '#FDE047',
    fogTint: 'rgba(167,243,208,0.2)',
    landmark: 'forest',
  },
  cavern: {
    id: 'cavern',
    label: 'Amethyst Cavern',
    skyTop: '#0F172A',
    skyHorizon: '#312E81',
    sunOrMoon: '#C084FC',
    isNight: true,
    groundTop: '#475569',
    groundSide: '#334155',
    accentBlock: '#A855F7',
    trimBlock: '#38BDF8',
    waterOrFloor: '#1E1B4B',
    foliageOrGlow: '#22D3EE',
    fogTint: 'rgba(49,46,129,0.28)',
    landmark: 'cavern',
  },
  city: {
    id: 'city',
    label: 'Voxel Sky City',
    skyTop: '#2563EB',
    skyHorizon: '#93C5FD',
    sunOrMoon: '#FEF9C3',
    isNight: false,
    groundTop: '#94A3B8',
    groundSide: '#475569',
    accentBlock: '#3B82F6',
    trimBlock: '#F59E0B',
    waterOrFloor: '#64748B',
    foliageOrGlow: '#22C55E',
    fogTint: 'rgba(147,197,253,0.2)',
    landmark: 'city',
  },
  space: {
    id: 'space',
    label: 'Orbital Frontier',
    skyTop: '#050816',
    skyHorizon: '#162044',
    sunOrMoon: '#E0F2FE',
    isNight: true,
    groundTop: '#64748B',
    groundSide: '#334155',
    accentBlock: '#6366F1',
    trimBlock: '#38BDF8',
    waterOrFloor: '#0F172A',
    foliageOrGlow: '#FACC15',
    fogTint: 'rgba(9,13,31,0.25)',
    landmark: 'space',
  },
  arena: {
    id: 'arena',
    label: 'Creator Pixel Arena',
    skyTop: '#1E1B4B',
    skyHorizon: '#3B0764',
    sunOrMoon: '#FDE047',
    isNight: true,
    groundTop: '#475569',
    groundSide: '#1E293B',
    accentBlock: '#EC4899',
    trimBlock: '#FACC15',
    waterOrFloor: '#312E81',
    foliageOrGlow: '#38BDF8',
    fogTint: 'rgba(30,27,75,0.22)',
    landmark: 'arena',
  },
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function shadeColor(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb(hex);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${clamp(r * factor)}, ${clamp(g * factor)}, ${clamp(b * factor)})`;
}

/**
 * Draws a crisp Minecraft-style 2.5D isometric voxel cube with top, left, right faces,
 * subtle 16-bit pixel speckle, and ambient occlusion edge shading.
 */
export function drawIsoVoxel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  topHex: string,
  sideHex?: string,
  seed = 1
): void {
  const hw = size * 0.5;
  const hh = size * 0.28;
  const d = size * 0.56;
  const baseSide = sideHex || topHex;

  // Top face
  ctx.beginPath();
  ctx.moveTo(cx, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
  ctx.fillStyle = shadeColor(topHex, 1.08);
  ctx.fill();

  // Left face
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx, cy + hh + d);
  ctx.lineTo(cx - hw, cy + d);
  ctx.closePath();
  ctx.fillStyle = shadeColor(baseSide, 0.82);
  ctx.fill();

  // Right face
  ctx.beginPath();
  ctx.moveTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx, cy + hh + d);
  ctx.lineTo(cx + hw, cy + d);
  ctx.closePath();
  ctx.fillStyle = shadeColor(baseSide, 0.64);
  ctx.fill();

  // Top turf lip when side differs from top (Minecraft grass-block look)
  if (sideHex && sideHex !== topHex) {
    const lip = d * 0.24;
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx, cy + hh + lip);
    ctx.lineTo(cx - hw, cy + lip);
    ctx.closePath();
    ctx.fillStyle = shadeColor(topHex, 0.88);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx, cy + hh + lip);
    ctx.lineTo(cx + hw, cy + lip);
    ctx.closePath();
    ctx.fillStyle = shadeColor(topHex, 0.72);
    ctx.fill();
  }

  // Pixel texture speckles on top face for crisp voxel feel
  const px = Math.max(2, size * 0.11);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(cx - hw * 0.28 + ((seed * 3) % 4) - 2, cy - hh * 0.35, px, px * 0.7);
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(cx + hw * 0.08 - ((seed * 5) % 3), cy - hh * 0.05, px, px * 0.7);

  // Subtle crisp voxel edge
  ctx.strokeStyle = 'rgba(15,23,42,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx + hw, cy + d);
  ctx.lineTo(cx, cy + hh + d);
  ctx.lineTo(cx - hw, cy + d);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
  ctx.stroke();
}

/**
 * Draws a crisp orthographic Minecraft-style block tile with 16x16 pixel bevels & grain.
 */
export function drawPixelBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  pattern: 'noise' | 'brick' | 'plank' | 'glow' | 'metal' | 'leaves' = 'noise',
  seed = 1
): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);

  // Top & left highlight bevel
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(x, y, w, Math.max(2, h * 0.12));
  ctx.fillRect(x, y, Math.max(2, w * 0.1), h);

  // Bottom & right AO shadow bevel
  ctx.fillStyle = 'rgba(0,0,0,0.24)';
  ctx.fillRect(x, y + h - Math.max(2, h * 0.14), w, Math.max(2, h * 0.14));
  ctx.fillRect(x + w - Math.max(2, w * 0.12), y, Math.max(2, w * 0.12), h);

  if (pattern === 'brick') {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x, y + h * 0.48, w, Math.max(1.5, h * 0.08));
    ctx.fillRect(x + w * 0.48, y, Math.max(1.5, w * 0.08), h * 0.5);
    ctx.fillRect(x + w * 0.22, y + h * 0.5, Math.max(1.5, w * 0.08), h * 0.5);
  } else if (pattern === 'plank') {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x, y + h * 0.33, w, 1.5);
    ctx.fillRect(x, y + h * 0.67, w, 1.5);
  } else if (pattern === 'metal') {
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.fillRect(x + 3, y + 3, 2, 2);
    ctx.fillRect(x + w - 5, y + 3, 2, 2);
    ctx.fillRect(x + 3, y + h - 5, 2, 2);
    ctx.fillRect(x + w - 5, y + h - 5, 2, 2);
  } else if (pattern === 'glow') {
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(x + w * 0.22, y + h * 0.22, w * 0.56, h * 0.56);
  } else if (pattern === 'leaves') {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x + w * 0.2, y + h * 0.25, w * 0.18, h * 0.18);
    ctx.fillRect(x + w * 0.6, y + h * 0.55, w * 0.2, h * 0.18);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x + w * 0.55, y + h * 0.2, w * 0.16, h * 0.16);
  } else {
    const p = Math.max(2, Math.floor(Math.min(w, h) * 0.18));
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + ((seed * 7) % Math.max(4, Math.floor(w - p))), y + p, p, p);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(x + ((seed * 13) % Math.max(4, Math.floor(w - p))), y + h - p * 2, p, p);
  }
}

/**
 * Renders a complete, richly layered Minecraft-inspired voxel diorama backdrop
 * with directional sky, pixel sun/moon, drifting voxel clouds/stars, stepped terrain,
 * biome-specific voxel architecture/landmarks, glowing lanterns, and floating ambient particles.
 */
export function renderVoxelBiomeBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  biomeId: VoxelBiomeId,
  timeSec: number,
  accentOverride?: string
): void {
  const b = VOXEL_BIOMES[biomeId] || VOXEL_BIOMES.garden;
  const accent = accentOverride || b.accentBlock;

  // 1. Sky / Room Gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  skyGrad.addColorStop(0, b.skyTop);
  skyGrad.addColorStop(0.68, b.skyHorizon);
  skyGrad.addColorStop(1, shadeColor(b.groundSide, 0.55));
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // 2. Square Pixel Sun or Moon + Twinkling Pixel Stars
  if (b.isNight) {
    for (let i = 0; i < 28; i += 1) {
      const sx = ((i * 73 + 19) % 100) * 0.01 * w;
      const sy = ((i * 41 + 7) % 52) * 0.01 * h;
      const tw = 0.45 + 0.55 * Math.sin(timeSec * 2.2 + i * 1.7);
      const sz = i % 4 === 0 ? 3.5 : 2;
      ctx.fillStyle = `rgba(248,250,252,${tw.toFixed(2)})`;
      ctx.fillRect(sx, sy, sz, sz);
    }
    const mx = w * 0.84;
    const my = h * 0.16;
    const mGlow = ctx.createRadialGradient(mx, my, 4, mx, my, 42);
    mGlow.addColorStop(0, 'rgba(254,240,138,0.45)');
    mGlow.addColorStop(1, 'rgba(254,240,138,0)');
    ctx.fillStyle = mGlow;
    ctx.fillRect(mx - 44, my - 44, 88, 88);
    drawPixelBlock(ctx, mx - 11, my - 11, 22, 22, b.sunOrMoon, 'glow', 2);
  } else {
    const sx = w * 0.83;
    const sy = h * 0.16;
    const sGlow = ctx.createRadialGradient(sx, sy, 6, sx, sy, 52);
    sGlow.addColorStop(0, 'rgba(255,247,174,0.55)');
    sGlow.addColorStop(1, 'rgba(255,247,174,0)');
    ctx.fillStyle = sGlow;
    ctx.fillRect(sx - 54, sy - 54, 108, 108);
    drawPixelBlock(ctx, sx - 13, sy - 13, 26, 26, b.sunOrMoon, 'glow', 3);

    // Drifting blocky voxel clouds
    for (let c = 0; c < 4; c += 1) {
      const cx = (((c * 190 + timeSec * (8 + c * 2)) % (w + 140)) - 70);
      const cy = h * (0.1 + (c % 2) * 0.11);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(cx, cy, 46, 12);
      ctx.fillRect(cx + 10, cy - 8, 26, 10);
      ctx.fillStyle = 'rgba(203,213,225,0.45)';
      ctx.fillRect(cx, cy + 9, 46, 3);
    }
  }

  // 3. Distant Layered Voxel Horizon Hills / Silhouette Towers
  const horizonY = h * 0.62;
  const colW = Math.max(18, Math.floor(w / 18));
  for (let i = 0; i <= Math.ceil(w / colW); i += 1) {
    const x = i * colW;
    const bump =
      b.landmark === 'city' || b.landmark === 'foundry' || b.landmark === 'arena'
        ? ((i * 19 + 7) % 5) * 14
        : Math.floor((Math.sin(i * 0.7) * 0.5 + 0.5) * 32);
    const bh = h - (horizonY - bump);
    ctx.fillStyle = shadeColor(b.groundSide, b.isNight ? 0.45 : 0.72);
    ctx.fillRect(x, horizonY - bump, colW + 1, bh);
    ctx.fillStyle = shadeColor(b.groundTop, b.isNight ? 0.55 : 0.85);
    ctx.fillRect(x, horizonY - bump, colW + 1, 7);

    // Lit voxel windows on distant city/observatory/foundry blocks
    if ((b.landmark === 'city' || b.landmark === 'foundry' || b.landmark === 'arena') && i % 2 === 0) {
      ctx.fillStyle = b.foliageOrGlow;
      ctx.fillRect(x + 5, horizonY - bump + 12, 4, 4);
      ctx.fillRect(x + colW - 9, horizonY - bump + 20, 4, 4);
    }
  }

  // 4. Biome-Specific Iconic Voxel Landmarks (Left & Right Framing)
  const floorY = h * 0.76;
  const u = Math.max(12, Math.min(20, w * 0.032));

  if (b.landmark === 'lighthouse' || b.landmark === 'harbour') {
    // Striped voxel lighthouse on right
    const lx = w * 0.84;
    for (let seg = 0; seg < 6; seg += 1) {
      drawPixelBlock(
        ctx,
        lx - u * 0.8,
        floorY - (seg + 1) * u * 0.9,
        u * 1.6,
        u * 0.9,
        seg % 2 === 0 ? '#EF4444' : '#F8FAFC',
        'brick',
        seg
      );
    }
    // Rotating beacon glow
    const beamAlpha = 0.25 + 0.15 * Math.sin(timeSec * 3);
    ctx.fillStyle = `rgba(254,240,138,${beamAlpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(lx, floorY - 6.3 * u);
    ctx.lineTo(lx - w * 0.32, floorY - 7.5 * u);
    ctx.lineTo(lx - w * 0.32, floorY - 4.8 * u);
    ctx.closePath();
    ctx.fill();
    drawPixelBlock(ctx, lx - u * 0.6, floorY - 6.6 * u, u * 1.2, u * 0.9, '#FFE27A', 'glow', 9);
  } else if (b.landmark === 'clocktower') {
    // Brass voxel clocktower on left
    const cx = w * 0.13;
    for (let seg = 0; seg < 6; seg += 1) {
      drawPixelBlock(ctx, cx - u, floorY - (seg + 1) * u, u * 2, u, '#64748B', 'brick', seg);
    }
    drawPixelBlock(ctx, cx - u * 0.72, floorY - 5.4 * u, u * 1.44, u * 1.44, '#FEF3C7', 'glow', 4);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    const faceY = floorY - 4.68 * u;
    ctx.beginPath();
    ctx.moveTo(cx, faceY);
    ctx.lineTo(cx + Math.cos(timeSec) * u * 0.45, faceY + Math.sin(timeSec) * u * 0.45);
    ctx.stroke();
  } else if (b.landmark === 'garden' || b.landmark === 'forest' || b.landmark === 'temple') {
    // Pair of lush voxel trees framing edges
    const treePositions = [w * 0.09, w * 0.91];
    treePositions.forEach((tx, idx) => {
      for (let t = 0; t < 3; t += 1) {
        drawPixelBlock(ctx, tx - u * 0.4, floorY - (t + 1) * u, u * 0.8, u, '#6B4A2F', 'plank', t + idx);
      }
      const sway = Math.sin(timeSec * 1.8 + idx) * 2;
      drawPixelBlock(ctx, tx - u * 1.3 + sway, floorY - 4.2 * u, u * 2.6, u * 1.4, '#2F8F46', 'leaves', 3);
      drawPixelBlock(ctx, tx - u * 0.9 + sway, floorY - 5.2 * u, u * 1.8, u * 1.1, '#55B85A', 'leaves', 5);
    });
  } else if (b.landmark === 'library' || b.landmark === 'museum' || b.landmark === 'gallery') {
    // Twin voxel arches / bookshelves
    [w * 0.08, w * 0.92].forEach((px, idx) => {
      for (let r = 0; r < 5; r += 1) {
        drawPixelBlock(ctx, px - u * 0.9, floorY - (r + 1) * u, u * 1.8, u, r % 2 === 0 ? b.groundTop : accent, 'plank', r + idx);
      }
      drawPixelBlock(ctx, px - u * 0.4, floorY - 5.6 * u, u * 0.8, u * 0.8, b.foliageOrGlow, 'glow', 8);
    });
  } else if (b.landmark === 'space' || b.landmark === 'observatory') {
    // Ringed voxel planet in upper left sky
    const px = w * 0.16;
    const py = h * 0.24;
    ctx.strokeStyle = 'rgba(192,132,252,0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(px, py, u * 2.2, u * 0.6, -0.25, 0, Math.PI * 2);
    ctx.stroke();
    drawPixelBlock(ctx, px - u, py - u, u * 2, u * 2, accent, 'noise', 7);
  } else if (b.landmark === 'reef') {
    // Swaying voxel coral pillars + rising bubbles
    [w * 0.11, w * 0.88].forEach((rx, idx) => {
      for (let c = 0; c < 4; c += 1) {
        drawPixelBlock(ctx, rx - u * 0.5, floorY - (c + 1) * u * 0.8, u, u * 0.8, idx === 0 ? '#EC4899' : '#14B8A6', 'leaves', c);
      }
    });
  } else {
    // Lantern pillars / foundry towers / stage towers
    [w * 0.08, w * 0.92].forEach((px, idx) => {
      for (let r = 0; r < 4; r += 1) {
        drawPixelBlock(ctx, px - u * 0.6, floorY - (r + 1) * u, u * 1.2, u, b.groundSide, 'metal', r + idx);
      }
      drawPixelBlock(ctx, px - u * 0.45, floorY - 4.7 * u, u * 0.9, u * 0.9, b.foliageOrGlow, 'glow', 6);
    });
  }

  // 5. Stepped Voxel Foreground Ground Strip (16-bit block tiles)
  const tileW = Math.max(20, Math.floor(w / 16));
  for (let i = 0; i <= Math.ceil(w / tileW); i += 1) {
    const tx = i * tileW;
    drawPixelBlock(ctx, tx, floorY, tileW + 1, 14, b.groundTop, 'noise', i + 1);
    drawPixelBlock(ctx, tx, floorY + 14, tileW + 1, h - floorY, b.groundSide, 'brick', i + 7);
  }

  // 6. Floating Ambient Voxel Fireflies / Sparkles / Bubbles
  for (let p = 0; p < 12; p += 1) {
    const px = ((p * 89 + timeSec * (12 + (p % 3) * 5)) % w);
    const py = h * 0.22 + ((p * 53) % (h * 0.5)) + Math.sin(timeSec * 2 + p) * 8;
    const alpha = 0.35 + 0.45 * Math.sin(timeSec * 2.6 + p * 1.3);
    ctx.fillStyle = b.foliageOrGlow;
    ctx.globalAlpha = Math.max(0.1, alpha);
    ctx.fillRect(px, py, 4, 4);
  }
  ctx.globalAlpha = 1;

  // Soft horizon atmospheric wash
  ctx.fillStyle = b.fogTint;
  ctx.fillRect(0, 0, w, h);
}
