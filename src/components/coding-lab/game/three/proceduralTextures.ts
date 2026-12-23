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
 * Generates rich, seamless procedural CanvasTextures for organic terrain, stone,
 * marble, factory concrete, space rock, wood planks, and water — zero external 404 assets.
 */
export function createWorldSurfaceTexture(
  kind: SurfaceTextureKind,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = mulberry32(
    kind.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17)
  );

  if (kind === 'grass') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#5CB85C');
    grad.addColorStop(0.5, '#68C456');
    grad.addColorStop(1, '#4FA951');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Soft organic meadow patches (sunlit + shaded clover tufts)
    for (let i = 0; i < 85; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 8 + rand() * 24;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(163, 230, 53, 0.16)' : 'rgba(22, 101, 52, 0.14)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp individual grass blades
    for (let i = 0; i < 620; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const h = 4 + rand() * 9;
      const tilt = (rand() - 0.5) * 5;
      ctx.strokeStyle =
        rand() > 0.65
          ? 'rgba(190, 242, 100, 0.55)'
          : rand() > 0.3
            ? 'rgba(34, 139, 34, 0.45)'
            : 'rgba(21, 128, 61, 0.4)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + tilt, y - h);
      ctx.stroke();
    }

    // Tiny sunlit wildflower flecks
    for (let i = 0; i < 24; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(254, 249, 195, 0.72)' : 'rgba(255, 255, 255, 0.65)';
      ctx.beginPath();
      ctx.arc(x, y, 1.4 + rand() * 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'forest_floor') {
    ctx.fillStyle = '#3B8F63';
    ctx.fillRect(0, 0, size, size);

    // Rich moss & dappled sunlight
    for (let i = 0; i < 95; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 10 + rand() * 26;
      ctx.fillStyle =
        rand() > 0.55
          ? 'rgba(110, 231, 183, 0.17)'
          : rand() > 0.25
            ? 'rgba(20, 83, 45, 0.18)'
            : 'rgba(133, 77, 14, 0.12)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fern & moss needles
    for (let i = 0; i < 480; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(167, 243, 208, 0.32)' : 'rgba(6, 78, 59, 0.36)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 6, y - 4 - rand() * 6);
      ctx.stroke();
    }
  } else if (kind === 'sandstone') {
    ctx.fillStyle = '#D98A4E';
    ctx.fillRect(0, 0, size, size);

    // Stratified sedimentary canyon ripples
    for (let y = 0; y < size; y += 6) {
      ctx.fillStyle =
        y % 12 === 0 ? 'rgba(180, 83, 9, 0.18)' : 'rgba(254, 215, 170, 0.18)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= size; x += 32) {
        ctx.lineTo(x, y + Math.sin(x * 0.05 + y * 0.1) * 3);
      }
      ctx.lineTo(size, y + 6);
      ctx.lineTo(0, y + 6);
      ctx.closePath();
      ctx.fill();
    }

    // Fine sand grit
    for (let i = 0; i < 500; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(124, 45, 18, 0.22)' : 'rgba(255, 247, 237, 0.25)';
      ctx.fillRect(x, y, 2, 2);
    }
  } else if (kind === 'marble') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#FDF8FF');
    grad.addColorStop(0.5, '#F5EEFA');
    grad.addColorStop(1, '#EFE6F8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle organic marble veins
    for (let i = 0; i < 14; i++) {
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(192, 132, 252, 0.16)' : 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 0.8 + rand() * 1.8;
      ctx.beginPath();
      let vx = rand() * size;
      let vy = 0;
      ctx.moveTo(vx, vy);
      while (vy < size) {
        vy += 18;
        vx += (rand() - 0.48) * 26;
        ctx.lineTo(vx, vy);
      }
      ctx.stroke();
    }
  } else if (kind === 'factory_concrete') {
    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(0, 0, size, size);

    // Aggregate speckle
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(71, 85, 105, 0.13)' : 'rgba(248, 250, 252, 0.24)';
      ctx.fillRect(x, y, 2, 2);
    }

    // Subtle industrial concrete expansion joints (wide 256px slabs, not noisy tiles)
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, size - 2, size - 2);
  } else if (kind === 'tech_deck') {
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(0, 0, size, size);

    // Brushed metallic grain
    for (let i = 0; i < 380; i++) {
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(56, 189, 248, 0.05)' : 'rgba(148, 163, 184, 0.06)';
      ctx.fillRect(0, y, size, 1);
    }

    // Architectural circuit seam lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(4, 4, size - 8, size - 8);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.beginPath();
    ctx.arc(14, 14, 2.5, 0, Math.PI * 2);
    ctx.arc(size - 14, 14, 2.5, 0, Math.PI * 2);
    ctx.arc(14, size - 14, 2.5, 0, Math.PI * 2);
    ctx.arc(size - 14, size - 14, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'stone_path') {
    ctx.fillStyle = '#DDD2BE';
    ctx.fillRect(0, 0, size, size);

    // Soft organic warm pebble & stone grain
    for (let i = 0; i < 320; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.5 + rand() * 5;
      ctx.fillStyle =
        rand() > 0.55
          ? 'rgba(255, 251, 235, 0.35)'
          : rand() > 0.25
            ? 'rgba(168, 162, 158, 0.24)'
            : 'rgba(120, 113, 108, 0.18)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'water') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#0284C7');
    grad.addColorStop(0.5, '#0EA5E9');
    grad.addColorStop(1, '#0369A1');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Shimmering caustic web highlights
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.28)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 28; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 12 + rand() * 24;
      const ry = 5 + rand() * 11;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (kind === 'asteroid') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, size, size);

    // Dark basalt rock variation + craters
    for (let i = 0; i < 160; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 3 + rand() * 14;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(30, 41, 59, 0.42)' : 'rgba(148, 163, 184, 0.22)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 18; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 8 + rand() * 16;
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.beginPath();
      ctx.arc(x + 2, y + 2, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'wood_plank') {
    ctx.fillStyle = '#B46936';
    ctx.fillRect(0, 0, size, size);
    const planks = 4;
    const plankH = size / planks;
    for (let p = 0; p < planks; p++) {
      const y0 = p * plankH;
      ctx.fillStyle = p % 2 === 0 ? 'rgba(146, 64, 14, 0.14)' : 'rgba(245, 158, 11, 0.12)';
      ctx.fillRect(0, y0, size, plankH);
      ctx.strokeStyle = 'rgba(69, 26, 3, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(size, y0);
      ctx.stroke();
      // Wood grain lines
      for (let g = 0; g < 16; g++) {
        const gy = y0 + rand() * plankH;
        ctx.strokeStyle = 'rgba(120, 53, 15, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(size, gy + (rand() - 0.5) * 3);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a smooth panoramic vertical sky gradient + atmospheric horizon glow texture
 * for a full 360-degree 3D sky dome (daytime, golden hour, twilight, or deep cosmic nebula).
 */
export function createSkyDomeTexture(
  topHex: string,
  midHex: string,
  bottomHex: string,
  mode: 'sky' | 'space' | 'twilight'
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, topHex);
  grad.addColorStop(0.52, midHex);
  grad.addColorStop(0.74, bottomHex);
  grad.addColorStop(1, bottomHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const rand = mulberry32(mode === 'space' ? 991 : mode === 'twilight' ? 404 : 77);

  if (mode === 'space') {
    // Swirling cosmic nebula bands
    const nebulaColors = [
      'rgba(56, 189, 248, 0.22)',
      'rgba(139, 92, 246, 0.24)',
      'rgba(236, 72, 153, 0.14)',
      'rgba(14, 165, 233, 0.18)',
    ];
    for (let i = 0; i < 24; i++) {
      const nx = rand() * w;
      const ny = h * (0.15 + rand() * 0.65);
      const nr = 38 + rand() * 95;
      const rg = ctx.createRadialGradient(nx, ny, 4, nx, ny, nr);
      rg.addColorStop(0, nebulaColors[i % nebulaColors.length]);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(nx - nr, ny - nr, nr * 2, nr * 2);
    }

    // Hundreds of crisp distant stars
    for (let i = 0; i < 420; i++) {
      const sx = rand() * w;
      const sy = rand() * h;
      const sr = 0.5 + rand() * 1.4;
      const alpha = 0.35 + rand() * 0.65;
      const tint = rand();
      ctx.fillStyle =
        tint > 0.85
          ? `rgba(186, 230, 253, ${alpha})`
          : tint > 0.72
            ? `rgba(254, 240, 138, ${alpha})`
            : `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (mode === 'twilight') {
    // Faint upper-atmosphere stars + soft horizon sunset/neon glow
    for (let i = 0; i < 110; i++) {
      const sx = rand() * w;
      const sy = rand() * (h * 0.45);
      ctx.fillStyle = `rgba(255, 255, 255, ${0.25 + rand() * 0.55})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 0.6 + rand() * 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Soft sun halo in upper sky + faint horizon haze
    const sunX = w * 0.28;
    const sunY = h * 0.28;
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 90);
    sunGrad.addColorStop(0, 'rgba(255, 253, 240, 0.85)');
    sunGrad.addColorStop(0.28, 'rgba(254, 243, 199, 0.35)');
    sunGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(sunX - 90, sunY - 90, 180, 180);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
