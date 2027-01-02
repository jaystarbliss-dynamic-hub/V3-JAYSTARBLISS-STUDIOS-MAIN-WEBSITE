import * as THREE from 'three';
import type { VoxelBlockPalette } from './worldThemes';

export type SurfaceTextureKind =
  | 'grass'
  | 'forest_floor'
  | 'sandstone'
  | 'marble'
  | 'factory_concrete'
  | 'tech_deck'
  | 'stone_path'
  | 'water'
  | 'asteroid'
  | 'wood_plank';

export type PbrMaterialKind =
  | SurfaceTextureKind
  | 'brushed_metal'
  | 'ceramic_panel'
  | 'carbon_weave'
  | 'feather_plume'
  | 'rubber_tread'
  | 'solar_cells'
  | 'bark_natural'
  | 'mossy_rock';

export interface PbrMaterialMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Deterministic PRNG so procedural textures are 100% consistent across renders & devices.
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Periodic tileable 2D hash & smooth value noise (inspired by REALISM FBM terrain shaders).
 */
function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileableNoise2D(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2Periodic(ix, iy, freq, seed);
  const n10 = hash2Periodic(ix + 1, iy, freq, seed);
  const n01 = hash2Periodic(ix, iy + 1, freq, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, freq, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileableFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += tileableNoise2D(u, v, freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

/**
 * Phase-warped trigonometric caustics (directly inspired by REALISM shaders.js `caus()`).
 */
function phaseWarpedCaustic(u: number, v: number): number {
  const TAU = Math.PI * 2;
  let px = u * TAU * 2.0;
  let py = v * TAU * 2.0;
  let acc = 0;
  for (let i = 0; i < 3; i++) {
    const nx = px + Math.cos(py + i * 1.37) * 0.72;
    const ny = py + Math.sin(px - i * 1.19) * 0.72;
    px = nx;
    py = ny;
    acc += Math.abs(Math.sin(px) + Math.cos(py));
  }
  const normalized = Math.max(0, 1 - acc / 3.9);
  return Math.pow(normalized, 2.2);
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
  isColor: boolean
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

const pbrBaseCache = new Map<PbrMaterialKind, {
  albedoCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
}>();

const pbrTexCache = new Map<string, PbrMaterialMaps>();
let cachedContactShadowTex: THREE.CanvasTexture | null = null;
const skyDomeCache = new Map<string, THREE.CanvasTexture>();

function buildPbrCanvases(kind: PbrMaterialKind): {
  albedoCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
} | null {
  if (typeof document === 'undefined') return null;
  const cached = pbrBaseCache.get(kind);
  if (cached) return cached;

  const size = 256;
  const albedoCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  albedoCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  albedoCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const aCtx = albedoCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  if (!aCtx || !bCtx || !rCtx) return null;

  const aImg = aCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const seed = kind.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 29);
  const rand = mulberry32(seed);

  // Per-pixel photorealistic multi-octave PBR synthesis (albedo + height/bump + roughness)
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      let rgb: [number, number, number] = [160, 160, 160];
      let bump = 0.5;
      let rough = 0.65;

      if (kind === 'grass') {
        const macro = tileableFbm(u, v, 4, 4, seed);
        const blade = tileableFbm(u * 2.0, v * 2.0, 16, 3, seed + 13);
        const loamPatch = Math.max(0, (0.34 - macro) * 2.6);
        const sunlit = mixRgb([68, 148, 66], [136, 198, 76], macro);
        const detailed = mixRgb([44, 114, 52], sunlit, blade);
        rgb = mixRgb(detailed, [106, 86, 62], loamPatch * 0.42);
        bump = 0.25 + blade * 0.55 + macro * 0.2;
        rough = 0.72 + (1 - blade) * 0.2;
      } else if (kind === 'forest_floor') {
        const moss = tileableFbm(u, v, 4, 4, seed);
        const humus = tileableFbm(u, v, 12, 3, seed + 23);
        const pine = tileableFbm(u * 2, v * 2, 16, 2, seed + 51);
        const base = mixRgb([36, 98, 64], [74, 148, 96], moss);
        const soilMix = mixRgb(base, [86, 68, 48], Math.max(0, humus - 0.54) * 1.45);
        rgb = mixRgb(soilMix, [118, 184, 128], Math.max(0, pine - 0.65) * 0.7);
        bump = 0.22 + humus * 0.48 + pine * 0.3;
        rough = 0.78 + (1 - moss) * 0.16;
      } else if (kind === 'sandstone') {
        const warp = tileableFbm(u, v, 4, 3, seed) * 0.18;
        const strata = 0.5 + 0.5 * Math.sin((v + warp) * Math.PI * 14);
        const grit = tileableFbm(u, v, 16, 3, seed + 41);
        const warm = mixRgb([184, 102, 54], [228, 158, 98], strata);
        rgb = mixRgb(warm, [242, 194, 144], grit * 0.45);
        bump = 0.2 + strata * 0.45 + grit * 0.35;
        rough = 0.74 + grit * 0.2;
      } else if (kind === 'marble') {
        const flow = tileableFbm(u, v, 4, 4, seed);
        const veinRaw = Math.abs(Math.sin((u * 3.0 + v * 1.5 + flow * 2.4) * Math.PI));
        const vein = Math.pow(1 - veinRaw, 6.0);
        const micro = tileableFbm(u, v, 16, 2, seed + 19);
        const base = mixRgb([238, 234, 244], [250, 248, 253], micro);
        rgb = mixRgb(base, [156, 144, 178], vein * 0.58);
        bump = 0.54 - vein * 0.18 + micro * 0.08;
        rough = 0.14 + vein * 0.22 + micro * 0.06;
      } else if (kind === 'factory_concrete') {
        const macro = tileableFbm(u, v, 4, 4, seed);
        const agg = tileableFbm(u, v, 16, 3, seed + 31);
        const seam = x < 3 || y < 3 || x > size - 3 || y > size - 3 ? 1 : 0;
        const base = mixRgb([164, 174, 186], [208, 215, 224], macro * 0.65 + agg * 0.35);
        rgb = seam ? mixRgb(base, [86, 98, 114], 0.55) : base;
        bump = seam ? 0.15 : 0.32 + agg * 0.52 + macro * 0.16;
        rough = seam ? 0.92 : 0.64 + agg * 0.24;
      } else if (kind === 'tech_deck') {
        const brush = tileableNoise2D(u * 0.5, v * 8, 8, seed);
        const micro = tileableFbm(u, v, 8, 3, seed + 17);
        const border = x < 5 || y < 5 || x > size - 6 || y > size - 6;
        const groove = Math.abs(x - size / 2) < 2 || Math.abs(y - size / 2) < 2;
        const base = mixRgb([26, 38, 56], [48, 66, 90], brush * 0.55 + micro * 0.45);
        rgb = border ? mixRgb(base, [56, 189, 248], 0.28) : groove ? [18, 26, 40] : base;
        bump = groove ? 0.16 : border ? 0.78 : 0.45 + brush * 0.2;
        rough = groove ? 0.65 : border ? 0.26 : 0.32 + (1 - brush) * 0.16;
      } else if (kind === 'stone_path') {
        const macro = tileableFbm(u, v, 4, 4, seed);
        const grain = tileableFbm(u, v, 16, 3, seed + 61);
        const base = mixRgb([192, 180, 158], [232, 222, 202], macro * 0.6 + grain * 0.4);
        rgb = mixRgb(base, [142, 134, 122], Math.max(0, 0.38 - grain) * 0.85);
        bump = 0.22 + macro * 0.42 + grain * 0.36;
        rough = 0.66 + grain * 0.22;
      } else if (kind === 'water') {
        const caus = phaseWarpedCaustic(u, v);
        const ripple = tileableFbm(u, v, 8, 3, seed + 7);
        const deep = mixRgb([10, 108, 168], [22, 168, 224], ripple);
        rgb = mixRgb(deep, [196, 242, 255], caus * 0.68);
        bump = 0.25 + ripple * 0.45 + caus * 0.3;
        rough = 0.08 + (1 - caus) * 0.12;
      } else if (kind === 'asteroid') {
        const macro = tileableFbm(u, v, 4, 4, seed);
        const grit = tileableFbm(u, v, 16, 3, seed + 71);
        const base = mixRgb([56, 66, 82], [116, 128, 144], macro * 0.65 + grit * 0.35);
        rgb = base;
        bump = 0.15 + macro * 0.5 + grit * 0.35;
        rough = 0.78 + grit * 0.18;
      } else if (kind === 'wood_plank') {
        const plankIdx = Math.floor(v * 4);
        const plankV = (v * 4) % 1;
        const seam = plankV < 0.045 || plankV > 0.955;
        const grain = tileableFbm(u * 0.5, v * 5.0 + plankIdx * 0.17, 8, 3, seed + plankIdx * 19);
        const ring = 0.5 + 0.5 * Math.sin((plankV * 14 + grain * 5) * Math.PI);
        const tint = plankIdx % 2 === 0 ? 0.92 : 1.06;
        const wood = mixRgb([138, 80, 42], [186, 118, 64], ring * 0.6 + grain * 0.4);
        rgb = seam
          ? [66, 36, 18]
          : [wood[0] * tint, wood[1] * tint, wood[2] * tint];
        bump = seam ? 0.12 : 0.36 + ring * 0.34 + grain * 0.25;
        rough = seam ? 0.92 : 0.58 + (1 - ring) * 0.24;
      } else if (kind === 'brushed_metal') {
        const streak = tileableNoise2D(u * 0.25, v * 16, 8, seed);
        const fine = tileableNoise2D(u * 0.5, v * 32, 16, seed + 11);
        const val = 0.76 + streak * 0.15 + fine * 0.09;
        rgb = [val * 244, val * 247, val * 252];
        bump = 0.42 + streak * 0.34 + fine * 0.24;
        rough = 0.2 + (1 - streak) * 0.22;
      } else if (kind === 'ceramic_panel') {
        const micro = tileableFbm(u, v, 8, 3, seed);
        const seam = x < 2 || y < 2 || x > size - 2 || y > size - 2;
        const vVal = seam ? 204 : 238 + micro * 16;
        rgb = [vVal, vVal + 2, Math.min(255, vVal + 5)];
        bump = seam ? 0.18 : 0.52 + micro * 0.14;
        rough = seam ? 0.65 : 0.14 + micro * 0.09;
      } else if (kind === 'carbon_weave') {
        const cellX = Math.floor(x / 8);
        const cellY = Math.floor(y / 8);
        const lx = (x % 8) / 8;
        const ly = (y % 8) / 8;
        const warpWeave = (cellX + cellY) % 2 === 0;
        const sheen = warpWeave
          ? Math.sin(lx * Math.PI)
          : Math.sin(ly * Math.PI);
        const tone = 34 + sheen * 44;
        rgb = [tone, tone + 4, tone + 10];
        bump = 0.25 + sheen * 0.65;
        rough = 0.24 + (1 - sheen) * 0.32;
      } else if (kind === 'feather_plume') {
        const barb = Math.sin((u * 24 + Math.abs(v - 0.5) * 18) * Math.PI);
        const soft = tileableFbm(u, v, 8, 3, seed);
        const highlight = 0.8 + barb * 0.09 + soft * 0.11;
        rgb = [highlight * 246, highlight * 248, highlight * 252];
        bump = 0.36 + (0.5 + 0.5 * barb) * 0.44 + soft * 0.2;
        rough = 0.54 + (1 - soft) * 0.24;
      } else if (kind === 'rubber_tread') {
        const lugY = ((y + (x > size / 2 ? 12 : 0)) % 24) / 24;
        const grooveX = Math.abs(x - size / 2) < 8;
        const raised = !grooveX && lugY > 0.18 && lugY < 0.82;
        const grit = tileableFbm(u, v, 16, 2, seed);
        const tone = raised ? 46 + grit * 18 : 26 + grit * 10;
        rgb = [tone, tone + 2, tone + 5];
        bump = raised ? 0.82 + grit * 0.12 : 0.18 + grit * 0.1;
        rough = raised ? 0.74 + grit * 0.16 : 0.9;
      } else if (kind === 'solar_cells') {
        const gx = x % 32;
        const gy = y % 32;
        const gridLine = gx < 2 || gy < 2;
        const busBar = gx === 16;
        const shimmer = tileableFbm(u, v, 8, 2, seed);
        rgb = gridLine
          ? [178, 198, 218]
          : busBar
            ? [120, 152, 188]
            : mixRgb([12, 30, 74], [24, 68, 146], shimmer);
        bump = gridLine ? 0.72 : busBar ? 0.58 : 0.38;
        rough = gridLine ? 0.35 : 0.12 + shimmer * 0.08;
      } else if (kind === 'bark_natural') {
        const ridge = tileableFbm(u * 2.5, v * 0.5, 8, 4, seed);
        const furrow = Math.pow(ridge, 1.35);
        const lichen = tileableFbm(u, v, 8, 3, seed + 89);
        const bark = mixRgb([56, 36, 24], [122, 84, 54], furrow);
        rgb = lichen > 0.74 ? mixRgb(bark, [96, 128, 78], (lichen - 0.74) * 2.4) : bark;
        bump = 0.1 + furrow * 0.86;
        rough = 0.8 + (1 - furrow) * 0.16;
      } else if (kind === 'mossy_rock') {
        const rock = tileableFbm(u, v, 4, 4, seed);
        const crack = Math.abs(tileableFbm(u, v, 8, 3, seed + 37) - 0.5) * 2.0;
        const mossMask = Math.max(0, tileableFbm(u, v, 4, 3, seed + 101) - 0.56) * 2.2;
        const granite = mixRgb([94, 102, 112], [156, 162, 168], rock * 0.7 + crack * 0.3);
        rgb = mixRgb(granite, [78, 134, 64], Math.min(0.72, mossMask));
        bump = 0.12 + rock * 0.56 + crack * 0.32;
        rough = 0.72 + (1 - crack) * 0.22;
      }

      aImg.data[idx] = clampByte(rgb[0]);
      aImg.data[idx + 1] = clampByte(rgb[1]);
      aImg.data[idx + 2] = clampByte(rgb[2]);
      aImg.data[idx + 3] = 255;

      const bVal = clampByte(bump * 255);
      bImg.data[idx] = bVal;
      bImg.data[idx + 1] = bVal;
      bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;

      const rVal = clampByte(rough * 255);
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Add fine crisp vector surface details onto select natural / architectural surfaces
  if (kind === 'grass') {
    for (let i = 0; i < 420; i++) {
      const gx = rand() * size;
      const gy = rand() * size;
      const h = 4 + rand() * 8;
      const tilt = (rand() - 0.5) * 4.5;
      aCtx.strokeStyle =
        rand() > 0.6 ? 'rgba(190, 242, 100, 0.36)' : 'rgba(22, 101, 52, 0.28)';
      aCtx.lineWidth = 1.1;
      aCtx.beginPath();
      aCtx.moveTo(gx, gy);
      aCtx.lineTo(gx + tilt, gy - h);
      aCtx.stroke();
    }
    for (let i = 0; i < 18; i++) {
      const fx = rand() * size;
      const fy = rand() * size;
      aCtx.fillStyle = rand() > 0.45 ? 'rgba(254, 249, 195, 0.72)' : 'rgba(255, 255, 255, 0.65)';
      aCtx.beginPath();
      aCtx.arc(fx, fy, 1.3 + rand() * 1.0, 0, Math.PI * 2);
      aCtx.fill();
    }
  } else if (kind === 'asteroid') {
    for (let i = 0; i < 16; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const cr = 7 + rand() * 14;
      aCtx.strokeStyle = 'rgba(203, 213, 225, 0.26)';
      aCtx.lineWidth = 2;
      aCtx.beginPath();
      aCtx.arc(cx, cy, cr, 0, Math.PI * 2);
      aCtx.stroke();
      aCtx.fillStyle = 'rgba(15, 23, 42, 0.32)';
      aCtx.beginPath();
      aCtx.arc(cx + 2, cy + 2, cr * 0.72, 0, Math.PI * 2);
      aCtx.fill();

      bCtx.strokeStyle = 'rgba(235, 235, 235, 0.6)';
      bCtx.lineWidth = 2.5;
      bCtx.beginPath();
      bCtx.arc(cx, cy, cr, 0, Math.PI * 2);
      bCtx.stroke();
      bCtx.fillStyle = 'rgba(30, 30, 30, 0.65)';
      bCtx.beginPath();
      bCtx.arc(cx, cy, cr * 0.74, 0, Math.PI * 2);
      bCtx.fill();
    }
  } else if (kind === 'tech_deck') {
    aCtx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    const pts = [
      [14, 14],
      [size - 14, 14],
      [14, size - 14],
      [size - 14, size - 14],
    ];
    for (const [px, py] of pts) {
      aCtx.beginPath();
      aCtx.arc(px, py, 2.6, 0, Math.PI * 2);
      aCtx.fill();
    }
  }

  const bundle = { albedoCanvas, bumpCanvas, roughCanvas };
  pbrBaseCache.set(kind, bundle);
  return bundle;
}

/**
 * Returns cached paired PBR textures (albedo sRGB + bump linear + roughness linear)
 * for photorealistic terrains, architecture, water, and character surface finishes.
 */
export function getCachedPbrMaps(
  kind: PbrMaterialKind,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4
): PbrMaterialMaps | null {
  if (typeof document === 'undefined') return null;
  const rx = Math.round(repeatX * 100) / 100;
  const ry = Math.round(repeatY * 100) / 100;
  const key = `${kind}:${rx}:${ry}`;
  const existing = pbrTexCache.get(key);
  if (existing) return existing;

  const canvases = buildPbrCanvases(kind);
  if (!canvases) return null;

  const maps: PbrMaterialMaps = {
    map: configureTexture(canvases.albedoCanvas, rx, ry, maxAnisotropy, true),
    bumpMap: configureTexture(canvases.bumpCanvas, rx, ry, maxAnisotropy, false),
    roughnessMap: configureTexture(canvases.roughCanvas, rx, ry, maxAnisotropy, false),
  };
  pbrTexCache.set(key, maps);
  return maps;
}

/**
 * Generates rich, seamless procedural CanvasTextures for organic terrain, stone,
 * marble, factory concrete, space rock, wood planks, and water — zero external 404 assets.
 */
export function createWorldSurfaceTexture(
  kind: SurfaceTextureKind,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4
): THREE.CanvasTexture | null {
  const maps = getCachedPbrMaps(kind, repeatX, repeatY, maxAnisotropy);
  return maps ? maps.map : null;
}

/**
 * Soft radial ambient occlusion contact-shadow texture for grounding characters, pedestals, and props.
 */
export function getContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedContactShadowTex) return cachedContactShadowTex;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(8, 15, 32, 0.52)');
  grad.addColorStop(0.42, 'rgba(8, 15, 32, 0.28)');
  grad.addColorStop(0.74, 'rgba(8, 15, 32, 0.08)');
  grad.addColorStop(1, 'rgba(8, 15, 32, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedContactShadowTex = tex;
  return tex;
}

/**
 * Generates a realistic panoramic 360-degree sky dome texture with Rayleigh horizon scatter,
 * Mie solar corona, multi-octave wispy cirrus & sunlit cumulus layers, or cosmic nebula dust.
 */
export function createSkyDomeTexture(
  topHex: string,
  midHex: string,
  bottomHex: string,
  mode: 'sky' | 'space' | 'twilight'
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cacheKey = `${topHex}|${midHex}|${bottomHex}|${mode}`;
  const cached = skyDomeCache.get(cacheKey);
  if (cached) return cached;

  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Rayleigh vertical scatter gradient with atmospheric horizon limb brightening
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, topHex);
  grad.addColorStop(0.36, midHex);
  grad.addColorStop(0.62, bottomHex);
  grad.addColorStop(0.76, bottomHex);
  grad.addColorStop(1, bottomHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const rand = mulberry32(mode === 'space' ? 991 : mode === 'twilight' ? 404 : 77);

  if (mode === 'space') {
    // Diagonal Milky Way dust band + layered cosmic nebulae
    const nebulaColors = [
      'rgba(56, 189, 248, 0.20)',
      'rgba(139, 92, 246, 0.22)',
      'rgba(236, 72, 153, 0.13)',
      'rgba(14, 165, 233, 0.18)',
      'rgba(251, 191, 36, 0.08)',
    ];
    for (let i = 0; i < 42; i++) {
      const t = i / 42;
      const nx = (t * w + (rand() - 0.5) * 160 + w) % w;
      const ny = h * (0.2 + Math.sin(t * Math.PI * 2) * 0.18 + (rand() - 0.5) * 0.24);
      const nr = 54 + rand() * 140;
      const rg = ctx.createRadialGradient(nx, ny, 4, nx, ny, nr);
      rg.addColorStop(0, nebulaColors[i % nebulaColors.length]);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(nx - nr, ny - nr, nr * 2, nr * 2);
    }

    // Crisp multi-magnitude stars with spectral color temperatures
    for (let i = 0; i < 950; i++) {
      const sx = rand() * w;
      const sy = rand() * h;
      const mag = Math.pow(rand(), 3);
      const sr = 0.45 + mag * 1.9;
      const alpha = 0.28 + mag * 0.72;
      const tint = rand();
      ctx.fillStyle =
        tint > 0.84
          ? `rgba(186, 230, 253, ${alpha})`
          : tint > 0.7
            ? `rgba(254, 240, 138, ${alpha})`
            : tint > 0.62
              ? `rgba(253, 186, 116, ${alpha})`
              : `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (mode === 'twilight') {
    // Horizon sunset glow band + upper stars + backlit cirrus wisps
    const hGlow = ctx.createLinearGradient(0, h * 0.44, 0, h * 0.72);
    hGlow.addColorStop(0, 'rgba(251, 146, 60, 0)');
    hGlow.addColorStop(0.55, 'rgba(244, 114, 182, 0.22)');
    hGlow.addColorStop(1, 'rgba(56, 189, 248, 0.14)');
    ctx.fillStyle = hGlow;
    ctx.fillRect(0, h * 0.44, w, h * 0.3);

    for (let i = 0; i < 220; i++) {
      const sx = rand() * w;
      const sy = rand() * (h * 0.42);
      ctx.fillStyle = `rgba(255, 255, 255, ${0.22 + rand() * 0.6})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 0.55 + rand() * 1.15, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < 28; i++) {
      const cx = rand() * w;
      const cy = h * (0.36 + rand() * 0.22);
      const rx = 55 + rand() * 110;
      const ry = 7 + rand() * 14;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
      cg.addColorStop(0, 'rgba(253, 186, 116, 0.24)');
      cg.addColorStop(1, 'rgba(253, 186, 116, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Mie atmospheric solar halo + crisp photospheric disc
    const sunX = w * 0.26;
    const sunY = h * 0.26;
    const outerMie = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 210);
    outerMie.addColorStop(0, 'rgba(255, 253, 244, 0.96)');
    outerMie.addColorStop(0.11, 'rgba(255, 249, 224, 0.72)');
    outerMie.addColorStop(0.32, 'rgba(254, 240, 199, 0.26)');
    outerMie.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = outerMie;
    ctx.fillRect(sunX - 210, sunY - 210, 420, 420);

    // Subtle atmospheric horizon mist band (realistic distance aerial perspective)
    const mist = ctx.createLinearGradient(0, h * 0.46, 0, h * 0.68);
    mist.addColorStop(0, 'rgba(255, 255, 255, 0)');
    mist.addColorStop(0.55, 'rgba(255, 255, 255, 0.34)');
    mist.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, h * 0.46, w, h * 0.24);

    // Soft realistic high-altitude wispy cirrus & distant horizon cloud banks
    for (let i = 0; i < 48; i++) {
      const cx = rand() * w;
      const cy = h * (0.2 + rand() * 0.36);
      const rx = 44 + rand() * 120;
      const ry = 8 + rand() * 20;
      const alpha = 0.08 + rand() * 0.16;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
      cg.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
      cg.addColorStop(0.65, `rgba(241, 245, 249, ${alpha * 0.45})`);
      cg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, (rand() - 0.5) * 0.14, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  skyDomeCache.set(cacheKey, tex);
  return tex;
}

/* ============================================================================
 * ORIGINAL 16x16 PROCEDURAL VOXEL PIXEL ATLAS & FACE-CULLED AO MESH BUILDER
 * ============================================================================ */

export type VoxelBlockId =
  | 'turf'
  | 'soil'
  | 'pathA'
  | 'pathB'
  | 'stone'
  | 'mossyStone'
  | 'sand'
  | 'water'
  | 'log'
  | 'leavesA'
  | 'leavesB'
  | 'blossom'
  | 'planks'
  | 'brick'
  | 'brickAccent'
  | 'lantern'
  | 'hazard'
  | 'slate';

export interface VoxelEntry {
  x: number;
  y: number;
  z: number;
  block: VoxelBlockId;
}

export interface VoxelVolumeGeometries {
  opaque: THREE.BufferGeometry | null;
  water: THREE.BufferGeometry | null;
  emissive: THREE.BufferGeometry | null;
}

const VOXEL_TILE_SIZE = 16;
const VOXEL_ATLAS_COLS = 5;
const VOXEL_ATLAS_ROWS = 4;

interface VoxelBlockFaceSpec {
  top: number;
  side: number;
  bottom: number;
  layer: 'opaque' | 'water' | 'emissive';
}

const VOXEL_BLOCK_FACES: Record<VoxelBlockId, VoxelBlockFaceSpec> = {
  turf: { top: 0, side: 1, bottom: 2, layer: 'opaque' },
  soil: { top: 2, side: 2, bottom: 2, layer: 'opaque' },
  pathA: { top: 3, side: 5, bottom: 2, layer: 'opaque' },
  pathB: { top: 4, side: 5, bottom: 2, layer: 'opaque' },
  stone: { top: 5, side: 5, bottom: 5, layer: 'opaque' },
  mossyStone: { top: 6, side: 6, bottom: 5, layer: 'opaque' },
  sand: { top: 7, side: 7, bottom: 7, layer: 'opaque' },
  water: { top: 8, side: 8, bottom: 8, layer: 'water' },
  log: { top: 10, side: 9, bottom: 10, layer: 'opaque' },
  leavesA: { top: 11, side: 11, bottom: 11, layer: 'opaque' },
  leavesB: { top: 12, side: 12, bottom: 12, layer: 'opaque' },
  blossom: { top: 13, side: 13, bottom: 12, layer: 'opaque' },
  planks: { top: 14, side: 14, bottom: 14, layer: 'opaque' },
  brick: { top: 15, side: 15, bottom: 15, layer: 'opaque' },
  brickAccent: { top: 16, side: 16, bottom: 16, layer: 'opaque' },
  lantern: { top: 17, side: 17, bottom: 17, layer: 'emissive' },
  hazard: { top: 18, side: 19, bottom: 19, layer: 'emissive' },
  slate: { top: 19, side: 19, bottom: 19, layer: 'opaque' },
};

const voxelAtlasCache = new Map<string, THREE.CanvasTexture>();
const voxelWaterTileCache = new Map<string, THREE.CanvasTexture>();
const voxelSkyCache = new Map<string, THREE.CanvasTexture>();

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [140, 140, 140];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shadeRgb(
  rgb: [number, number, number],
  delta: number
): [number, number, number] {
  return [
    clampByte(rgb[0] + delta),
    clampByte(rgb[1] + delta),
    clampByte(rgb[2] + delta),
  ];
}

function pixelHash(x: number, y: number, salt: number): number {
  let h = (Math.imul(x + 37, 374761393) ^ Math.imul(y + 17, 668265263) ^ Math.imul(salt + 11, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function drawVoxelTilePixels(
  ctx: CanvasRenderingContext2D,
  tileIndex: number,
  palette: VoxelBlockPalette
): void {
  const col = tileIndex % VOXEL_ATLAS_COLS;
  const row = Math.floor(tileIndex / VOXEL_ATLAS_COLS);
  const ox = col * VOXEL_TILE_SIZE;
  const oy = row * VOXEL_TILE_SIZE;

  const img = ctx.createImageData(VOXEL_TILE_SIZE, VOXEL_TILE_SIZE);

  const turfTop = hexToRgbTuple(palette.turfTop);
  const turfSideDirt = hexToRgbTuple(palette.turfSideDirt);
  const soil = hexToRgbTuple(palette.soil);
  const pathTop = hexToRgbTuple(palette.pathTop);
  const pathAlt = hexToRgbTuple(palette.pathAlt);
  const stone = hexToRgbTuple(palette.stone);
  const sand = hexToRgbTuple(palette.sand);
  const water = hexToRgbTuple(palette.water);
  const logBark = hexToRgbTuple(palette.logBark);
  const logRings = hexToRgbTuple(palette.logRings);
  const leavesA = hexToRgbTuple(palette.leavesA);
  const leavesB = hexToRgbTuple(palette.leavesB);
  const blossom = hexToRgbTuple(palette.blossom);
  const planks = hexToRgbTuple(palette.planks);
  const brick = hexToRgbTuple(palette.brick);
  const brickAccent = hexToRgbTuple(palette.brickAccent);
  const mortar = hexToRgbTuple(palette.mortar);
  const hazardCore = hexToRgbTuple(palette.hazardCore);
  const hazardTrim = hexToRgbTuple(palette.hazardTrim);
  const lantern = hexToRgbTuple(palette.lantern);
  const moss = hexToRgbTuple(palette.moss);
  const slate = hexToRgbTuple(palette.slate);
  const accentTrim = hexToRgbTuple(palette.accentTrim);

  for (let py = 0; py < VOXEL_TILE_SIZE; py++) {
    for (let px = 0; px < VOXEL_TILE_SIZE; px++) {
      const n1 = pixelHash(px, py, tileIndex * 31 + 7);
      const n2 = pixelHash(px >> 1, py >> 1, tileIndex * 53 + 19);
      const jitter = (n1 - 0.5) * 24;
      let rgb: [number, number, number] = [160, 160, 160];

      switch (tileIndex) {
        case 0: {
          // Turf top: lush pixel grass blades + occasional tiny wildflower speck
          const blade = n1 > 0.72 ? 18 : n1 < 0.24 ? -18 : (n2 - 0.5) * 14;
          rgb = shadeRgb(turfTop, blade);
          if (n1 > 0.965) {
            rgb = mixRgb(rgb, [252, 245, 210], 0.75);
          }
          break;
        }
        case 1: {
          // Turf side: stepped overhanging grass lip on top rows + warm dirt below
          const hang = 3 + ((px * 5 + (px >> 1) * 3) % 3);
          if (py < hang) {
            rgb = shadeRgb(turfTop, py === hang - 1 ? -16 : (n1 - 0.5) * 20);
          } else if (py === hang) {
            rgb = shadeRgb(turfSideDirt, -22 + (n1 - 0.5) * 14);
          } else {
            const pebble = n1 > 0.87 ? 16 : n1 < 0.14 ? -18 : (n2 - 0.5) * 14;
            rgb = shadeRgb(turfSideDirt, pebble);
          }
          break;
        }
        case 2: {
          // Soil / earth
          const pebble = n1 > 0.86 ? 18 : n1 < 0.15 ? -18 : (n2 - 0.5) * 16;
          rgb = shadeRgb(soil, pebble);
          break;
        }
        case 3:
        case 4: {
          // Walkable paved stone walkway tiles (subtle checkerboard pair A / B)
          const baseCol = tileIndex === 3 ? pathTop : pathAlt;
          const border = px === 0 || py === 0 || px === 15 || py === 15;
          const innerSeam = (py === 8 && px > 1 && px < 14) || (px === 8 && py > 1 && py < 8);
          const corner = (px === 1 || px === 14) && (py === 1 || py === 14);
          if (border) {
            rgb = shadeRgb(baseCol, -20 + (n1 - 0.5) * 8);
          } else if (innerSeam) {
            rgb = shadeRgb(baseCol, -12);
          } else if (corner) {
            rgb = shadeRgb(baseCol, 12);
          } else {
            rgb = shadeRgb(baseCol, (n1 - 0.5) * 14 + (n2 - 0.5) * 10);
          }
          break;
        }
        case 5: {
          // Stone: stratified pixel blocks + crisp mineral speckles
          const band = (py % 4 === 0 && n2 > 0.45) ? -14 : 0;
          const speck = n1 > 0.88 ? 20 : n1 < 0.14 ? -20 : (n1 - 0.5) * 14;
          rgb = shadeRgb(stone, band + speck);
          break;
        }
        case 6: {
          // Mossy stone: granite base with lush moss patches on upper crevices
          const mossMask = py < 5 || (py < 9 && n2 > 0.52) || (n1 > 0.8 && py < 12);
          rgb = mossMask
            ? shadeRgb(moss, (n1 - 0.5) * 24)
            : shadeRgb(stone, (n1 - 0.5) * 22);
          break;
        }
        case 7: {
          // Coastal sand: sunlit wind ripples + subtle warm grain
          const wave = Math.sin((px * 0.45 + py * 0.85)) * 7;
          rgb = shadeRgb(sand, wave + (n1 - 0.5) * 16);
          break;
        }
        case 8: {
          // Pixel water: crisp cerulean tile with pixel highlight sparkles
          const ripple = ((py === 3 && px >= 2 && px <= 7) || (py === 10 && px >= 8 && px <= 13))
            ? 34
            : ((py === 6 && px >= 10 && px <= 13) || (py === 13 && px >= 2 && px <= 5))
              ? 20
              : (n2 - 0.5) * 14 + (n1 - 0.5) * 10;
          rgb = shadeRgb(water, ripple);
          break;
        }
        case 9: {
          // Log bark side: vertical wood furrows
          const ridge = px % 3 === 0 ? -18 : px % 3 === 1 ? 10 : -4;
          rgb = shadeRgb(logBark, ridge + (n1 - 0.5) * 14);
          break;
        }
        case 10: {
          // Log top: concentric pixel rings inside dark bark frame
          const isRim = px === 0 || py === 0 || px === 15 || py === 15;
          if (isRim) {
            rgb = shadeRgb(logBark, -10 + (n1 - 0.5) * 12);
          } else {
            const dx = Math.abs(px - 7.5);
            const dy = Math.abs(py - 7.5);
            const ringDist = Math.round(Math.max(dx, dy));
            rgb = shadeRgb(logRings, ringDist % 2 === 0 ? -12 : 12);
          }
          break;
        }
        case 11: {
          // Leaves A: rich deep foliage clusters
          const cluster = n1 > 0.7 ? 20 : n1 < 0.28 ? -24 : (n2 - 0.5) * 16;
          rgb = shadeRgb(leavesA, cluster);
          break;
        }
        case 12: {
          // Leaves B: bright sunlit foliage clusters
          const cluster = n1 > 0.68 ? 22 : n1 < 0.26 ? -22 : (n2 - 0.5) * 16;
          rgb = shadeRgb(leavesB, cluster);
          break;
        }
        case 13: {
          // Blossom canopy: emerald foliage dotted with pink/accent pixel flower clusters
          const isFlower = (n1 > 0.78 && n2 > 0.42) || ((px % 5 === 2) && (py % 5 === 2));
          rgb = isFlower
            ? shadeRgb(blossom, (n1 - 0.5) * 24)
            : shadeRgb(leavesB, (n1 - 0.5) * 26);
          break;
        }
        case 14: {
          // Timber planks: 4 horizontal boards with staggered end joints & iron rivets
          const seamH = py % 4 === 0;
          const boardRow = Math.floor(py / 4);
          const seamV = (px === (boardRow % 2 === 0 ? 7 : 13)) && !seamH;
          const nail = !seamH && (py % 4 === 2) && (px === 1 || px === 14);
          if (seamH || seamV) {
            rgb = shadeRgb(planks, -42);
          } else if (nail) {
            rgb = shadeRgb(slate, 10);
          } else {
            const grain = (boardRow % 2 === 0 ? 6 : -6) + (n1 - 0.5) * 14;
            rgb = shadeRgb(planks, grain);
          }
          break;
        }
        case 15:
        case 16: {
          // Running-bond bricks (white/primary vs crimson/accent for lighthouse & architecture)
          const brickBase = tileIndex === 15 ? brick : brickAccent;
          const brickRow = Math.floor(py / 4);
          const isMortarH = py % 4 === 0;
          const offset = (brickRow % 2) * 4;
          const isMortarV = (px + offset) % 8 === 0;
          if (isMortarH || isMortarV) {
            rgb = shadeRgb(mortar, (n1 - 0.5) * 10);
          } else {
            const brickTint = (((px + offset) >> 3) + brickRow) % 2 === 0 ? 6 : -6;
            rgb = shadeRgb(brickBase, brickTint + (n1 - 0.5) * 14);
          }
          break;
        }
        case 17: {
          // Glowing pixel lantern block
          const frame = px <= 1 || py <= 1 || px >= 14 || py >= 14;
          const innerBar = px === 2 || py === 2 || px === 13 || py === 13;
          if (frame) {
            rgb = shadeRgb(slate, (n1 - 0.5) * 12);
          } else if (innerBar) {
            rgb = shadeRgb(accentTrim, 10);
          } else {
            const dx = Math.abs(px - 7.5);
            const dy = Math.abs(py - 7.5);
            const coreBoost = Math.max(0, 6 - Math.max(dx, dy)) * 7;
            rgb = shadeRgb(lantern, coreBoost + (n1 - 0.5) * 10);
          }
          break;
        }
        case 18: {
          // Hazard magma / ember tile: dark basalt frame with glowing diagonal lava cracks
          const border = px <= 1 || py <= 1 || px >= 14 || py >= 14;
          const crack = Math.abs(px - py) <= 1 || Math.abs(px + py - 15) <= 1 || (px >= 5 && px <= 10 && py >= 5 && py <= 10);
          if (border) {
            rgb = shadeRgb(hazardTrim, (n1 - 0.5) * 12);
          } else if (crack) {
            const hotCenter = px >= 6 && px <= 9 && py >= 6 && py <= 9;
            rgb = hotCenter ? shadeRgb(lantern, 14) : shadeRgb(hazardCore, (n1 - 0.5) * 24);
          } else {
            rgb = shadeRgb(hazardTrim, 12 + (n1 - 0.5) * 14);
          }
          break;
        }
        case 19:
        default: {
          // Chiseled dark slate block with crisp bevel & subtle corner trim
          const outer = px === 0 || py === 0 || px === 15 || py === 15;
          const inner = px === 2 || py === 2 || px === 13 || py === 13;
          const rivet = (px === 3 || px === 12) && (py === 3 || py === 12);
          if (outer) {
            rgb = shadeRgb(slate, -18);
          } else if (rivet) {
            rgb = mixRgb(slate, accentTrim, 0.55);
          } else if (inner) {
            rgb = shadeRgb(slate, 12);
          } else {
            rgb = shadeRgb(slate, jitter * 0.5);
          }
          break;
        }
      }

      const idx = (py * VOXEL_TILE_SIZE + px) * 4;
      img.data[idx] = clampByte(rgb[0]);
      img.data[idx + 1] = clampByte(rgb[1]);
      img.data[idx + 2] = clampByte(rgb[2]);
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, ox, oy);
}

/**
 * Generates and caches a crisp 16x16-per-tile pixel-art texture atlas (NearestFilter,
 * no mipmaps, SRGBColorSpace) tailored to a world's VoxelBlockPalette.
 */
export function getCachedVoxelAtlasTexture(
  themeId: string,
  palette: VoxelBlockPalette
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cached = voxelAtlasCache.get(themeId);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = VOXEL_ATLAS_COLS * VOXEL_TILE_SIZE;
  canvas.height = VOXEL_ATLAS_ROWS * VOXEL_TILE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const totalTiles = VOXEL_ATLAS_COLS * VOXEL_ATLAS_ROWS;
  for (let i = 0; i < totalTiles; i++) {
    drawVoxelTilePixels(ctx, i, palette);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  voxelAtlasCache.set(themeId, tex);
  return tex;
}

/**
 * Generates a tileable 16x16 NearestFilter pixel water texture for the surrounding ocean.
 */
export function getCachedVoxelWaterTileTexture(
  themeId: string,
  palette: VoxelBlockPalette,
  repeatX = 32,
  repeatY = 32
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const key = `${themeId}:${repeatX}:${repeatY}`;
  const cached = voxelWaterTileCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = VOXEL_TILE_SIZE;
  canvas.height = VOXEL_TILE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(VOXEL_TILE_SIZE, VOXEL_TILE_SIZE);
  const baseWater = hexToRgbTuple(palette.water);
  for (let py = 0; py < VOXEL_TILE_SIZE; py++) {
    for (let px = 0; px < VOXEL_TILE_SIZE; px++) {
      const n1 = pixelHash(px, py, 911);
      const n2 = pixelHash(px >> 1, py >> 1, 419);
      const wave =
        (py === 3 && px >= 1 && px <= 6) || (py === 11 && px >= 8 && px <= 14)
          ? 28
          : (py === 7 && px >= 10 && px <= 13) || (py === 14 && px >= 2 && px <= 5)
            ? 16
            : (n2 - 0.5) * 14 + (n1 - 0.5) * 10;
      const rgb = shadeRgb(baseWater, wave);
      const idx = (py * VOXEL_TILE_SIZE + px) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  voxelWaterTileCache.set(key, tex);
  return tex;
}

/**
 * Clean crisp sky gradient texture for voxel worlds (pairs with 3D blocky clouds, sun, and moon).
 */
export function getCachedVoxelSkyTexture(
  topHex: string,
  horizonHex: string
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const key = `${topHex}|${horizonHex}`;
  const cached = voxelSkyCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, topHex);
  grad.addColorStop(0.45, topHex);
  grad.addColorStop(0.62, horizonHex);
  grad.addColorStop(1, horizonHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  voxelSkyCache.set(key, tex);
  return tex;
}

interface VoxelFaceDef {
  dir: [number, number, number];
  corners: Array<[number, number, number]>;
  uvs: Array<[number, number]>;
  shade: number;
  slot: 'top' | 'side' | 'bottom';
}

const VOXEL_FACES: VoxelFaceDef[] = [
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    shade: 1.0,
    slot: 'top',
  },
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    shade: 0.56,
    slot: 'bottom',
  },
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    shade: 0.86,
    slot: 'side',
  },
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    shade: 0.78,
    slot: 'side',
  },
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    shade: 0.9,
    slot: 'side',
  },
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    shade: 0.72,
    slot: 'side',
  },
];

const VOXEL_AO_CURVE = [0.5, 0.68, 0.84, 1.0];

interface GeometryBucket {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function createBucket(): GeometryBucket {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

function finalizeBucket(bucket: GeometryBucket): THREE.BufferGeometry | null {
  if (bucket.indices.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(bucket.colors, 3));
  geom.setIndex(bucket.indices);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Builds face-culled, per-corner ambient-occlusion merged BufferGeometries
 * for opaque, translucent recessed water, and self-lit emissive voxel layers.
 * Each voxel integer coordinate (x, y, z) spans [origin + (x - 0.5)*s, origin + (x + 0.5)*s] in X/Z
 * and [originY + y*s, originY + (y + 1)*s] in Y so cell centers align exactly with grid (wx, wz).
 */
export function buildVoxelVolumeGeometries(
  voxels: VoxelEntry[],
  options?: {
    voxelSize?: number;
    origin?: [number, number, number];
    recessWaterTop?: number;
  }
): VoxelVolumeGeometries {
  const s = options?.voxelSize ?? 1;
  const [ox, oy, oz] = options?.origin ?? [0, 0, 0];
  const waterRecess = options?.recessWaterTop ?? 0.12;

  // Deduplicate by integer coordinate (last entry wins)
  const grid = new Map<string, VoxelEntry>();
  const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (const v of voxels) {
    grid.set(keyOf(v.x, v.y, v.z), v);
  }

  const isOpaqueSolid = (x: number, y: number, z: number): boolean => {
    const entry = grid.get(keyOf(x, y, z));
    if (!entry) return false;
    return VOXEL_BLOCK_FACES[entry.block].layer !== 'water';
  };

  const opaqueBucket = createBucket();
  const waterBucket = createBucket();
  const emissiveBucket = createBucket();

  const uvEpsU = 0.004;
  const uvEpsV = 0.004;

  for (const entry of grid.values()) {
    const { x, y, z, block } = entry;
    const spec = VOXEL_BLOCK_FACES[block];
    const isWater = spec.layer === 'water';
    const bucket =
      spec.layer === 'water'
        ? waterBucket
        : spec.layer === 'emissive'
          ? emissiveBucket
          : opaqueBucket;

    const waterAbove = isWater && grid.get(keyOf(x, y + 1, z))?.block === 'water';

    for (const face of VOXEL_FACES) {
      const [nx, ny, nz] = face.dir;
      const neighbor = grid.get(keyOf(x + nx, y + ny, z + nz));

      if (isWater) {
        if (neighbor) continue;
      } else if (neighbor && VOXEL_BLOCK_FACES[neighbor.block].layer !== 'water') {
        continue;
      }

      const tileIdx =
        face.slot === 'top' ? spec.top : face.slot === 'bottom' ? spec.bottom : spec.side;
      const col = tileIdx % VOXEL_ATLAS_COLS;
      const row = Math.floor(tileIdx / VOXEL_ATLAS_COLS);
      const u0 = col / VOXEL_ATLAS_COLS + uvEpsU;
      const u1 = (col + 1) / VOXEL_ATLAS_COLS - uvEpsU;
      const v1 = 1 - row / VOXEL_ATLAS_ROWS - uvEpsV;
      const v0 = 1 - (row + 1) / VOXEL_ATLAS_ROWS + uvEpsV;

      const baseVert = bucket.positions.length / 3;
      const aoLevels: number[] = [];

      for (let ci = 0; ci < 4; ci++) {
        const [cx, cy, cz] = face.corners[ci];
        let aoLevel = 3;

        if (!isWater) {
          let s1 = false;
          let s2 = false;
          let cn = false;
          if (ny !== 0) {
            const dx = cx ? 1 : -1;
            const dz = cz ? 1 : -1;
            s1 = isOpaqueSolid(x + dx, y + ny, z);
            s2 = isOpaqueSolid(x, y + ny, z + dz);
            cn = isOpaqueSolid(x + dx, y + ny, z + dz);
          } else if (nx !== 0) {
            const dy = cy ? 1 : -1;
            const dz = cz ? 1 : -1;
            s1 = isOpaqueSolid(x + nx, y + dy, z);
            s2 = isOpaqueSolid(x + nx, y, z + dz);
            cn = isOpaqueSolid(x + nx, y + dy, z + dz);
          } else {
            const dx = cx ? 1 : -1;
            const dy = cy ? 1 : -1;
            s1 = isOpaqueSolid(x + dx, y, z + nz);
            s2 = isOpaqueSolid(x, y + dy, z + nz);
            cn = isOpaqueSolid(x + dx, y + dy, z + nz);
          }
          aoLevel = s1 && s2 ? 0 : 3 - ((s1 ? 1 : 0) + (s2 ? 1 : 0) + (cn ? 1 : 0));
        }

        aoLevels.push(aoLevel);

        const yAdjust = isWater && !waterAbove && cy === 1 ? -waterRecess * s : 0;
        const px = ox + (x - 0.5 + cx) * s;
        const py = oy + (y + cy) * s + yAdjust;
        const pz = oz + (z - 0.5 + cz) * s;

        bucket.positions.push(px, py, pz);
        bucket.normals.push(nx, ny, nz);

        const [lu, lv] = face.uvs[ci];
        bucket.uvs.push(lu === 0 ? u0 : u1, lv === 0 ? v0 : v1);

        const shade =
          spec.layer === 'emissive'
            ? 0.88 + 0.12 * face.shade
            : face.shade * VOXEL_AO_CURVE[aoLevel];
        bucket.colors.push(shade, shade, shade);
      }

      // Flip quad diagonal when needed to prevent ambient occlusion interpolation artifacts
      if (aoLevels[0] + aoLevels[2] < aoLevels[1] + aoLevels[3]) {
        bucket.indices.push(
          baseVert + 1,
          baseVert + 2,
          baseVert + 3,
          baseVert + 1,
          baseVert + 3,
          baseVert + 0
        );
      } else {
        bucket.indices.push(
          baseVert + 0,
          baseVert + 1,
          baseVert + 2,
          baseVert + 0,
          baseVert + 2,
          baseVert + 3
        );
      }
    }
  }

  return {
    opaque: finalizeBucket(opaqueBucket),
    water: finalizeBucket(waterBucket),
    emissive: finalizeBucket(emissiveBucket),
  };
}

/* ============================================================================
 * 16x16 PROCEDURAL BLOCK-CODE MATERIAL ENGINE (n, b, p, m, g, l, s PATTERNS)
 * Powers batched InstancedMesh voxel surroundings & landmarks across all 10 worlds.
 * ============================================================================ */

const voxelCodeMaterialCache = new Map<string, THREE.Material>();
let sharedVoxelUnitCube: THREE.BoxGeometry | null = null;

/**
 * Shared unit 1x1x1 BoxGeometry for instanced voxel batches (zero duplicate geometry allocations).
 */
export function getSharedVoxelUnitCube(): THREE.BoxGeometry {
  if (!sharedVoxelUnitCube) {
    sharedVoxelUnitCube = new THREE.BoxGeometry(1, 1, 1);
  }
  return sharedVoxelUnitCube;
}

/**
 * Returns a cached 16x16 NearestFilter Three.js material for a compact block code:
 * `<#rrggbb><pattern>` where pattern is:
 * - `n` noise (terrain, sand, stone, asteroid, flowers)
 * - `b` brick (masonry, lighthouse stripes, ruins, towers, chimneys)
 * - `p` plank (wood planks, trunks, roofs, cargo crates)
 * - `m` metal/quartz plate (beveled panel with corner rivets)
 * - `g` self-lit glow (MeshBasicMaterial for water shimmer, crystals, beacons, neon, windows, stars)
 * - `l` leaves (high-contrast dappled canopy foliage)
 * - `s` stripes (diagonal conveyor / hazard stripes)
 */
export function getCachedVoxelCodeMaterial(code: string): THREE.Material {
  const cached = voxelCodeMaterialCache.get(code);
  if (cached) return cached;

  const hex = code.slice(0, 7);
  const pattern = code[7] || 'n';

  if (typeof document === 'undefined') {
    const fallback =
      pattern === 'g'
        ? new THREE.MeshBasicMaterial({ color: hex })
        : new THREE.MeshLambertMaterial({ color: hex });
    voxelCodeMaterialCache.set(code, fallback);
    return fallback;
  }

  const canvas = document.createElement('canvas');
  canvas.width = VOXEL_TILE_SIZE;
  canvas.height = VOXEL_TILE_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, VOXEL_TILE_SIZE, VOXEL_TILE_SIZE);

    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    for (let x = 0; x < VOXEL_TILE_SIZE; x++) {
      for (let y = 0; y < VOXEL_TILE_SIZE; y++) {
        let v = (rnd() - 0.5) * (pattern === 'g' ? 0.14 : pattern === 'l' ? 0.52 : 0.22);
        if (pattern === 'b' && (y % 4 === 3 || (x + ((y >> 2) & 1) * 4) % 8 === 0)) {
          v = -0.3;
        } else if (pattern === 'p' && (y % 4 === 3 || x === (((y >> 2) * 5) % 16))) {
          v = -0.3;
        } else if (pattern === 'm') {
          if (x === 0 || y === 0) v = 0.24;
          if (x === 15 || y === 15 || (x % 11 === 2 && y % 11 === 2)) v = -0.28;
        } else if (pattern === 's' && (x + y) % 8 < 3) {
          v = -0.35;
        }
        ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const material =
    pattern === 'g'
      ? new THREE.MeshBasicMaterial({ map: tex })
      : new THREE.MeshLambertMaterial({ map: tex });
  voxelCodeMaterialCache.set(code, material);
  return material;
}


