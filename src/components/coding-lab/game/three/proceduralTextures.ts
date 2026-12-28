import * as THREE from 'three';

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
