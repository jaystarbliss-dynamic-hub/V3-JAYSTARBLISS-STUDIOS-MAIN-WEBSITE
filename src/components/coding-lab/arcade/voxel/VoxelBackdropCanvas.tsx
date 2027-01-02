import React, { useEffect, useRef } from 'react';
import type { VoxelBiomeId } from '../../../../../api/_lib/coding-lab-game/arcade';
import { renderVoxelBiomeBackdrop } from './voxelRenderer';

interface VoxelBackdropCanvasProps {
  biome?: VoxelBiomeId;
  accent?: string;
  paused?: boolean;
  className?: string;
}

/**
 * Animated Minecraft-inspired voxel diorama backdrop canvas.
 * Automatically pauses animation when `paused` is true or tab is hidden,
 * and cleans up requestAnimationFrame cleanly on unmount.
 */
export const VoxelBackdropCanvas: React.FC<VoxelBackdropCanvasProps> = ({
  biome = 'garden',
  accent,
  paused = false,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 640;
    const H = 360;
    canvas.width = W;
    canvas.height = H;

    let rafId = 0;
    let elapsed = 0;
    let lastTs = performance.now();

    const draw = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;
      if (!pausedRef.current && !document.hidden) {
        elapsed += dt;
      }
      renderVoxelBiomeBackdrop(ctx, W, H, biome, elapsed, accent);
      rafId = window.requestAnimationFrame(draw);
    };

    renderVoxelBiomeBackdrop(ctx, W, H, biome, 0, accent);
    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [biome, accent]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none w-full h-full object-cover ${className}`}
    />
  );
};
