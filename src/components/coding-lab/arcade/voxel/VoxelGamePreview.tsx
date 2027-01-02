import React, { useEffect, useRef } from 'react';
import {
  ARCADE_GAME_BY_ID,
  type ArcadeGameId,
} from '../../../../../api/_lib/coding-lab-game/arcade';
import {
  VOXEL_BIOMES,
  drawIsoVoxel,
  drawPixelBlock,
  renderVoxelBiomeBackdrop,
} from './voxelRenderer';

interface VoxelGamePreviewProps {
  gameId: ArcadeGameId;
  className?: string;
}

function hashId(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Renders a bespoke Minecraft-inspired 2.5D voxel diorama thumbnail for any of the 300 expansion games.
 * Each game receives a deterministic combination of its biome backdrop, an isometric voxel stage,
 * and an engine-family + game-specific central voxel sculpture/landmark.
 */
export const VoxelGamePreview: React.FC<VoxelGamePreviewProps> = ({ gameId, className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const game = ARCADE_GAME_BY_ID[gameId];
    if (!game) return;

    const W = 320;
    const H = 180;
    canvas.width = W;
    canvas.height = H;

    const seed = hashId(gameId);
    const biomeId = game.voxelBiome || 'garden';
    const biome = VOXEL_BIOMES[biomeId];
    const p1 = game.accentPrimary;
    const p2 = game.accentSecondary;

    renderVoxelBiomeBackdrop(ctx, W, H, biomeId, (seed % 100) * 0.13, p1);

    // Central isometric voxel pedestal (3x3 floating/grounded voxel terrace)
    const cx = W * 0.5;
    const baseY = H * 0.64;
    const sz = 24;
    for (let gx = -1; gx <= 1; gx += 1) {
      for (let gz = -1; gz <= 1; gz += 1) {
        const px = cx + (gx - gz) * (sz * 0.52);
        const py = baseY + (gx + gz) * (sz * 0.28);
        const isCenter = gx === 0 && gz === 0;
        drawIsoVoxel(
          ctx,
          px,
          py,
          sz,
          isCenter ? p1 : biome.groundTop,
          isCenter ? p1 : biome.groundSide,
          seed + gx * 7 + gz * 13
        );
      }
    }

    // Engine-specific central voxel centerpiece sculpture
    const fam = game.engineFamily || 'detective';
    if (fam === 'detective') {
      // Voxel magnifying glass / evidence lectern + glowing clue cube
      drawIsoVoxel(ctx, cx, baseY - 22, 26, '#FEF3C7', '#B45309', seed + 1);
      drawPixelBlock(ctx, cx + 18, baseY - 46, 26, 26, '#38BDF8', 'glow', seed + 2);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 4;
      ctx.strokeRect(cx + 18, baseY - 46, 26, 26);
      drawPixelBlock(ctx, cx + 40, baseY - 22, 14, 6, '#78350F', 'plank', seed + 3);
    } else if (fam === 'word') {
      // 3 stacked embossed voxel letter blocks
      const letters = game.title.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3) || 'ABC';
      [-28, 0, 28].forEach((ox, idx) => {
        const by = baseY - 34 - (idx === 1 ? 8 : 0);
        drawPixelBlock(ctx, cx + ox - 13, by, 26, 26, idx === 1 ? p1 : '#F5E6C8', 'plank', seed + idx);
        ctx.fillStyle = idx === 1 ? '#FFFFFF' : '#1E293B';
        ctx.font = '900 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(letters[idx] || 'A', cx + ox, by + 13);
      });
    } else if (fam === 'memory') {
      // 2x2 glowing memory cube grid hovering above pedestal
      const cols = [p1, p2, '#FACC15', '#22C55E'];
      for (let i = 0; i < 4; i += 1) {
        const rx = cx + (i % 2 === 0 ? -18 : 18);
        const ry = baseY - 42 + (i >= 2 ? 18 : 0);
        drawIsoVoxel(ctx, rx, ry, 22, cols[(i + seed) % 4], undefined, seed + i);
      }
    } else if (fam === 'strategy') {
      // Voxel strategy castle & crown units
      drawIsoVoxel(ctx, cx - 26, baseY - 24, 22, p1, undefined, seed + 2);
      drawIsoVoxel(ctx, cx - 26, baseY - 40, 18, p1, undefined, seed + 3);
      drawIsoVoxel(ctx, cx + 26, baseY - 24, 22, p2, undefined, seed + 4);
      drawIsoVoxel(ctx, cx, baseY - 32, 24, '#FACC15', '#B45309', seed + 5);
    } else if (fam === 'spatial') {
      // Interlocking geometric polyomino voxel cluster
      drawIsoVoxel(ctx, cx - 14, baseY - 24, 22, p1, undefined, seed);
      drawIsoVoxel(ctx, cx + 10, baseY - 24, 22, p2, undefined, seed + 1);
      drawIsoVoxel(ctx, cx, baseY - 40, 22, '#FACC15', undefined, seed + 2);
      drawIsoVoxel(ctx, cx + 14, baseY - 54, 20, '#38BDF8', undefined, seed + 3);
    } else if (fam === 'physics') {
      // Voxel gear & domino chain / balance beam
      drawPixelBlock(ctx, cx - 44, baseY - 26, 88, 10, '#D97706', 'plank', seed);
      drawIsoVoxel(ctx, cx, baseY - 14, 20, '#64748B', undefined, seed + 1);
      drawIsoVoxel(ctx, cx - 32, baseY - 42, 20, p1, undefined, seed + 2);
      drawIsoVoxel(ctx, cx + 30, baseY - 42, 20, p2, undefined, seed + 3);
    } else if (fam === 'music') {
      // Voxel equalizer bars & note block
      [26, 44, 34, 52, 30].forEach((barH, i) => {
        drawPixelBlock(
          ctx,
          cx - 50 + i * 22,
          baseY - 10 - barH,
          16,
          barH,
          i % 2 === 0 ? p1 : p2,
          'glow',
          seed + i
        );
      });
    } else if (fam === 'creative') {
      // Voxel studio easel & pixel canvas
      drawPixelBlock(ctx, cx - 32, baseY - 62, 64, 48, '#F8FAFC', 'metal', seed);
      const swatches = [p1, p2, '#FACC15', '#22C55E'];
      for (let r = 0; r < 2; r += 1) {
        for (let c = 0; c < 4; c += 1) {
          drawPixelBlock(
            ctx,
            cx - 26 + c * 13,
            baseY - 56 + r * 18,
            11,
            15,
            swatches[(r * 2 + c + seed) % 4],
            'noise',
            c + r
          );
        }
      }
    } else if (fam === 'science') {
      // Glowing voxel flasks / orbital core
      drawIsoVoxel(ctx, cx, baseY - 34, 26, p1, '#0F172A', seed + 1);
      drawIsoVoxel(ctx, cx - 30, baseY - 22, 18, p2, undefined, seed + 2);
      drawIsoVoxel(ctx, cx + 30, baseY - 22, 18, '#FACC15', undefined, seed + 3);
    } else if (fam === 'nature') {
      // Lush voxel tree / coral cluster with flowers
      drawIsoVoxel(ctx, cx, baseY - 18, 20, '#784E2D', '#5C3A21', seed + 1);
      drawIsoVoxel(ctx, cx, baseY - 36, 26, p1, '#15803D', seed + 2);
      drawIsoVoxel(ctx, cx - 22, baseY - 24, 18, p2, undefined, seed + 3);
      drawIsoVoxel(ctx, cx + 22, baseY - 24, 18, '#FACC15', undefined, seed + 4);
    } else if (fam === 'exploration') {
      // Voxel explorer avatar + glowing treasure relic
      drawIsoVoxel(ctx, cx - 22, baseY - 20, 20, '#38BDF8', '#1D4ED8', seed + 1);
      drawIsoVoxel(ctx, cx - 22, baseY - 36, 18, '#FDE68A', '#D97706', seed + 2);
      drawIsoVoxel(ctx, cx + 24, baseY - 24, 22, '#FACC15', '#B45309', seed + 3);
    } else if (fam === 'simulation') {
      // Miniature voxel town / station buildings
      drawIsoVoxel(ctx, cx - 26, baseY - 24, 24, p1, '#334155', seed + 1);
      drawIsoVoxel(ctx, cx + 24, baseY - 20, 22, p2, '#475569', seed + 2);
      drawIsoVoxel(ctx, cx, baseY - 36, 26, '#F8FAFC', '#64748B', seed + 3);
    } else if (fam === 'math') {
      // Carved voxel number pyramid
      drawIsoVoxel(ctx, cx - 18, baseY - 18, 22, p1, undefined, seed + 1);
      drawIsoVoxel(ctx, cx + 18, baseY - 18, 22, p2, undefined, seed + 2);
      drawIsoVoxel(ctx, cx, baseY - 38, 22, '#FACC15', '#B45309', seed + 3);
    } else if (fam === 'crafting') {
      // Voxel workbench + sparkling crafted block
      drawIsoVoxel(ctx, cx, baseY - 22, 28, '#B47B49', '#6B4A2F', seed + 1);
      drawIsoVoxel(ctx, cx - 16, baseY - 40, 16, p1, undefined, seed + 2);
      drawIsoVoxel(ctx, cx + 16, baseY - 40, 16, p2, undefined, seed + 3);
    } else {
      // Trivia game-show glowing podium & stacked answer blocks
      drawIsoVoxel(ctx, cx, baseY - 18, 26, p1, undefined, seed + 1);
      drawIsoVoxel(ctx, cx, baseY - 36, 22, p2, undefined, seed + 2);
      drawIsoVoxel(ctx, cx, baseY - 52, 18, '#FACC15', '#B45309', seed + 3);
    }
  }, [gameId]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block w-full h-full object-cover ${className}`}
    />
  );
};
