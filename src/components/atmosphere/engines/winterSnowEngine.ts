/**
 * Realistic Interactive Winter Snow Physics Engine for Jaystarbliss Studios.
 *
 * Features:
 * - Multi-depth irregular natural snow particles (NO snowflake icons or flat white dots)
 * - Dynamic shifting wind gusts & flutter
 * - Real glyph-contour snow accumulation along tops of headings & container edges
 * - Automatic weight/slope snow roll-off forming spinning Snowballs with gravity & momentum
 * - Snowball collisions on lower headings/cards that splash into fragments & trigger controlled avalanches
 * - Passive mouse/touch pointer disturbance that sweeps snow off titles & sparks playful avalanches
 * - Bottom melt zone with translucent fading snowdrifts & subtle melting water droplets
 */

import type { RegisteredSurface } from '../domSurfaceRegistry';

interface SnowFlake {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  depth: number; // 0.35 (far) .. 1.0 (near)
  phase: number;
  wobbleSpeed: number;
  rot: number;
  rotSpeed: number;
  lobeSeed: number;
  opacity: number;
}

interface Snowball {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rot: number;
  rotSpeed: number;
  /** Surface ID it is currently rolling along, or null when airborne */
  rollingSurfaceId: string | null;
  /** Ignore immediate re-collision with the surface it just dropped from */
  ignoreSurfaceId: string | null;
  ignoreTimer: number;
  bounces: number;
}

interface SnowFragment {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  rot: number;
  rotSpeed: number;
}

interface MeltDroplet {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  spreadX: number;
}

interface SurfaceSnowState {
  id: string;
  cols: number;
  stepPx: number;
  heights: Float32Array;
  maxAllowedHeight: number;
  avalancheCooldown: number;
  lastSeenFrame: number;
}

const SNOW_STEP_PX = 4;
const MAX_SNOWBALLS = 22;
const MAX_FRAGMENTS = 160;
const MAX_DROPLETS = 55;
const BOTTOM_BINS = 80;

export class WinterSnowEngine {
  private flakes: SnowFlake[] = [];
  private snowballs: Snowball[] = [];
  private fragments: SnowFragment[] = [];
  private droplets: MeltDroplet[] = [];
  private surfacePiles = new Map<string, SurfaceSnowState>();
  private bottomDrift = new Float32Array(BOTTOM_BINS);

  private targetFlakeCount = 90;
  private intensityMul = 0.7;
  private windTarget = 14;
  private windCurrent = 10;
  private windTimer = 0;
  private frameCount = 0;
  private width = 1280;
  private height = 720;

  constructor() {
    for (let i = 0; i < 240; i += 1) {
      this.flakes.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 2,
        depth: 0.7,
        phase: 0,
        wobbleSpeed: 1.5,
        rot: 0,
        rotSpeed: 0,
        lobeSeed: (i * 0.6180339) % 1,
        opacity: 0.8,
      });
    }
    for (let i = 0; i < MAX_SNOWBALLS; i += 1) {
      this.snowballs.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        radius: 5,
        rot: 0,
        rotSpeed: 0,
        rollingSurfaceId: null,
        ignoreSurfaceId: null,
        ignoreTimer: 0,
        bounces: 0,
      });
    }
    for (let i = 0; i < MAX_FRAGMENTS; i += 1) {
      this.fragments.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 2,
        life: 0,
        maxLife: 1,
        rot: 0,
        rotSpeed: 0,
      });
    }
    for (let i = 0; i < MAX_DROPLETS; i += 1) {
      this.droplets.push({
        active: false,
        x: 0,
        y: 0,
        radius: 2,
        life: 0,
        maxLife: 1.5,
        spreadX: 0,
      });
    }
  }

  configure(params: {
    width: number;
    height: number;
    maxSnowParticles: number;
    intensityMultiplier: number;
  }): void {
    const firstInit = this.frameCount === 0;
    this.width = Math.max(320, params.width);
    this.height = Math.max(320, params.height);
    this.targetFlakeCount = Math.min(this.flakes.length, Math.max(0, params.maxSnowParticles));
    this.intensityMul = Math.max(0.35, Math.min(1.8, params.intensityMultiplier));

    for (let i = 0; i < this.flakes.length; i += 1) {
      const f = this.flakes[i];
      if (i < this.targetFlakeCount) {
        if (!f.active) {
          this.resetFlake(f, firstInit ? Math.random() * this.height : -10 - Math.random() * 140);
        }
      } else {
        f.active = false;
      }
    }
  }

  reset(): void {
    for (const f of this.flakes) f.active = false;
    for (const b of this.snowballs) b.active = false;
    for (const fr of this.fragments) fr.active = false;
    for (const d of this.droplets) d.active = false;
    this.surfacePiles.clear();
    this.bottomDrift.fill(0);
    this.frameCount = 0;
  }

  private resetFlake(f: SnowFlake, startY: number): void {
    f.active = true;
    const depth = 0.32 + Math.random() * 0.68;
    f.depth = depth;
    f.x = Math.random() * (this.width + 120) - 60;
    f.y = startY;
    // Mix of fine powdery grains + occasional soft irregular flurries
    const isFlurry = Math.random() < 0.22;
    f.size = (isFlurry ? 2.5 + Math.random() * 2.2 : 1.15 + Math.random() * 1.45) * (0.55 + depth * 0.6);
    f.vy = (28 + Math.random() * 34) * (0.48 + depth * 0.72) * (isFlurry ? 0.88 : 1.05);
    f.vx = (Math.random() - 0.5) * 14;
    f.phase = Math.random() * Math.PI * 2;
    f.wobbleSpeed = 1.1 + Math.random() * 1.8;
    f.rot = Math.random() * Math.PI * 2;
    f.rotSpeed = (Math.random() - 0.5) * 1.8;
    f.opacity = Math.min(0.94, 0.34 + depth * 0.56);
  }

  private getOrCreatePile(surface: RegisteredSurface): SurfaceSnowState {
    const cols = Math.max(6, Math.ceil(surface.width / SNOW_STEP_PX));
    let pile = this.surfacePiles.get(surface.id);
    // Restrained accumulation limits so letters & controls ALWAYS stay crisp and legible
    const maxCap =
      surface.kind === 'heading'
        ? surface.isHeroDisplay
          ? 7.5
          : 5.5
        : surface.kind === 'card'
          ? 6.2
          : surface.kind === 'header'
            ? 4.2
            : 4.5;

    if (!pile || Math.abs(pile.cols - cols) > 3) {
      const nextHeights = new Float32Array(cols);
      if (pile) {
        const copyLen = Math.min(pile.cols, cols);
        for (let i = 0; i < copyLen; i += 1) nextHeights[i] = pile.heights[i];
      }
      pile = {
        id: surface.id,
        cols,
        stepPx: SNOW_STEP_PX,
        heights: nextHeights,
        maxAllowedHeight: maxCap * Math.min(1.2, 0.78 + this.intensityMul * 0.32),
        avalancheCooldown: 0,
        lastSeenFrame: this.frameCount,
      };
      this.surfacePiles.set(surface.id, pile);
    } else {
      pile.lastSeenFrame = this.frameCount;
      pile.maxAllowedHeight = maxCap * Math.min(1.2, 0.78 + this.intensityMul * 0.32);
    }
    return pile;
  }

  private getSurfaceContourY(surface: RegisteredSurface, colIdx: number): number | null {
    if (surface.contourOffsets && surface.contourOffsets.length > 0) {
      const ratio = colIdx / Math.max(1, Math.ceil(surface.width / SNOW_STEP_PX));
      const cIdx = Math.min(
        surface.contourOffsets.length - 1,
        Math.max(0, Math.floor(ratio * surface.contourOffsets.length))
      );
      const offset = surface.contourOffsets[cIdx];
      if (offset < 0) return null; // Open space between letters/words — snow falls through!
      return surface.top + offset;
    }
    // Cards / buttons / headers: inset gently from rounded corners
    const inset = Math.min(surface.borderRadius * 0.55, 10);
    const localX = colIdx * SNOW_STEP_PX;
    if (localX < inset || localX > surface.width - inset) return null;
    return surface.top;
  }

  private spawnSnowball(
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    rollingSurfaceId: string | null,
    ignoreSurfaceId: string | null = null
  ): void {
    for (let i = 0; i < this.snowballs.length; i += 1) {
      const b = this.snowballs[i];
      if (!b.active) {
        b.active = true;
        b.x = x;
        b.y = y;
        b.vx = vx;
        b.vy = vy;
        b.radius = Math.max(3.2, Math.min(7.5, radius));
        b.rot = Math.random() * Math.PI * 2;
        b.rotSpeed = vx * 0.14;
        b.rollingSurfaceId = rollingSurfaceId;
        b.ignoreSurfaceId = ignoreSurfaceId;
        b.ignoreTimer = ignoreSurfaceId ? 0.35 : 0;
        b.bounces = 0;
        return;
      }
    }
  }

  private spawnFragments(x: number, y: number, count: number, impulseX = 0, impulseY = -45): void {
    let spawned = 0;
    for (let i = 0; i < this.fragments.length && spawned < count; i += 1) {
      const fr = this.fragments[i];
      if (!fr.active) {
        fr.active = true;
        fr.x = x + (Math.random() - 0.5) * 10;
        fr.y = y + (Math.random() - 0.5) * 5;
        const angle = -Math.PI * (0.15 + Math.random() * 0.7);
        const speed = 28 + Math.random() * 88;
        fr.vx = Math.cos(angle) * speed + impulseX * 0.45 + (Math.random() - 0.5) * 35;
        fr.vy = Math.sin(angle) * speed + impulseY * 0.45;
        fr.size = 1.4 + Math.random() * 2.6;
        fr.life = 0;
        fr.maxLife = 0.75 + Math.random() * 1.15;
        fr.rot = Math.random() * Math.PI * 2;
        fr.rotSpeed = (Math.random() - 0.5) * 8;
        spawned += 1;
      }
    }
  }

  private spawnMeltDroplet(x: number, y: number): void {
    for (let i = 0; i < this.droplets.length; i += 1) {
      const d = this.droplets[i];
      if (!d.active) {
        d.active = true;
        d.x = x;
        d.y = y;
        d.radius = 1.6 + Math.random() * 2.2;
        d.life = 0;
        d.maxLife = 1.2 + Math.random() * 1.6;
        d.spreadX = 4 + Math.random() * 10;
        return;
      }
    }
  }

  private triggerControlledAvalanche(
    surface: RegisteredSurface,
    pile: SurfaceSnowState,
    centerCol: number,
    pushDir: number
  ): void {
    if (pile.avalancheCooldown > 0) return;
    pile.avalancheCooldown = 2.4;

    const dir = pushDir === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(pushDir);
    const span = Math.min(pile.cols - 1, 14);
    const startC = Math.max(0, centerCol - span);
    const endC = Math.min(pile.cols - 1, centerCol + span);

    let totalMass = 0;
    for (let c = startC; c <= endC; c += 1) {
      const h = pile.heights[c];
      if (h > 1.2) {
        const take = h * 0.68;
        pile.heights[c] -= take;
        totalMass += take;
      }
    }

    if (totalMass < 3.5) return;

    const ballCount = Math.min(3, Math.max(1, Math.floor(totalMass / 10)));
    for (let b = 0; b < ballCount; b += 1) {
      const col = Math.min(
        endC,
        Math.max(startC, centerCol + Math.round((b - (ballCount - 1) * 0.5) * 5))
      );
      const bx = surface.left + col * SNOW_STEP_PX;
      const by = (this.getSurfaceContourY(surface, col) ?? surface.top) - 3;
      this.spawnSnowball(
        bx,
        by,
        dir * (55 + Math.random() * 65),
        -18 - Math.random() * 24,
        3.8 + Math.min(3.2, totalMass * 0.08),
        surface.id,
        null
      );
    }

    this.spawnFragments(
      surface.left + centerCol * SNOW_STEP_PX,
      surface.top - 2,
      Math.min(18, Math.round(totalMass * 0.9)),
      dir * 65,
      -42
    );
  }

  /**
   * Passive pointer/touch disturbance: moving cursor or finger across snow-capped titles
   * sweeps snow, packs it, detaches rolling snowballs, and can spark a controlled avalanche.
   */
  handlePointerMove(x: number, y: number, vx: number, vy: number, surfaces: RegisteredSurface[]): void {
    const speed = Math.hypot(vx, vy);
    if (speed < 18) return;
    const pushDir = Math.abs(vx) > 10 ? Math.sign(vx) : Math.random() < 0.5 ? -1 : 1;

    for (let s = 0; s < surfaces.length; s += 1) {
      const surface = surfaces[s];
      if (x < surface.left - 14 || x > surface.right + 14) continue;
      if (y < surface.top - 22 || y > surface.top + Math.min(surface.height, 42)) continue;

      const pile = this.surfacePiles.get(surface.id);
      if (!pile) continue;

      const centerCol = Math.max(
        0,
        Math.min(pile.cols - 1, Math.floor((x - surface.left) / SNOW_STEP_PX))
      );

      let disturbed = 0;
      const radiusCols = 5;
      for (let dc = -radiusCols; dc <= radiusCols; dc += 1) {
        const c = centerCol + dc;
        if (c < 0 || c >= pile.cols) continue;
        const h = pile.heights[c];
        if (h <= 0.6) continue;
        const falloff = 1 - Math.abs(dc) / (radiusCols + 1);
        const removed = Math.min(h, (0.55 + Math.min(2.2, speed * 0.008)) * falloff);
        pile.heights[c] -= removed;
        disturbed += removed;

        // Pack a fraction of swept snow forward onto the next column to form a ridge before rolling off
        const forwardCol = c + pushDir * 2;
        if (forwardCol >= 0 && forwardCol < pile.cols && this.getSurfaceContourY(surface, forwardCol) !== null) {
          pile.heights[forwardCol] = Math.min(
            pile.maxAllowedHeight * 1.15,
            pile.heights[forwardCol] + removed * 0.35
          );
        }
      }

      if (disturbed > 0.9) {
        const contourY = this.getSurfaceContourY(surface, centerCol) ?? surface.top;
        this.spawnFragments(
          x,
          contourY - 2,
          Math.min(10, Math.max(3, Math.round(disturbed * 2.2))),
          vx * 0.25,
          Math.min(-25, vy * 0.15)
        );
      }

      // If enough snow was swept or pointer moved briskly across a loaded heading, spawn a snowball / avalanche!
      if (disturbed > 3.2 && speed > 140) {
        this.triggerControlledAvalanche(surface, pile, centerCol, pushDir);
      } else if (disturbed > 1.8) {
        const contourY = this.getSurfaceContourY(surface, centerCol) ?? surface.top;
        this.spawnSnowball(
          x,
          contourY - 3,
          pushDir * (48 + Math.min(90, speed * 0.18)),
          -14,
          3.6 + Math.min(2.6, disturbed * 0.55),
          surface.id,
          null
        );
      }
      break;
    }
  }

  update(dt: number, surfaces: RegisteredSurface[], reducedMotion: boolean): void {
    this.frameCount += 1;
    const safeDt = Math.min(0.05, Math.max(0.004, dt));

    // Sync active surface snow piles & gently relax / melt
    for (let s = 0; s < surfaces.length; s += 1) {
      const surface = surfaces[s];
      const pile = this.getOrCreatePile(surface);
      if (pile.avalancheCooldown > 0) {
        pile.avalancheCooldown = Math.max(0, pile.avalancheCooldown - safeDt);
      }

      if (reducedMotion) {
        // Gentle static snow caps in reduced-motion mode
        for (let c = 0; c < pile.cols; c += 1) {
          if (this.getSurfaceContourY(surface, c) !== null) {
            const organic = 0.55 + 0.45 * Math.sin(c * 0.45 + s * 1.7);
            pile.heights[c] = Math.min(pile.maxAllowedHeight * 0.55, organic * 3.8);
          } else {
            pile.heights[c] = 0;
          }
        }
        continue;
      }

      // Natural slow melt & angle-of-repose smoothing so ridges look organic and never turn into flat rectangles
      for (let c = 0; c < pile.cols; c += 1) {
        const h = pile.heights[c];
        if (h <= 0.01) continue;
        // Gradual ambient melt so snow never builds up endlessly
        pile.heights[c] = Math.max(0, h - safeDt * 0.055);

        // Smooth steep jumps into neighbors
        if (c > 0 && pile.heights[c] - pile.heights[c - 1] > 1.8 && this.getSurfaceContourY(surface, c - 1) !== null) {
          const shift = (pile.heights[c] - pile.heights[c - 1]) * 0.16;
          pile.heights[c] -= shift;
          pile.heights[c - 1] += shift;
        }
        if (c < pile.cols - 1 && pile.heights[c] - pile.heights[c + 1] > 1.8 && this.getSurfaceContourY(surface, c + 1) !== null) {
          const shift = (pile.heights[c] - pile.heights[c + 1]) * 0.16;
          pile.heights[c] -= shift;
          pile.heights[c + 1] += shift;
        }

        // Weight-based roll-off: once a heading/container ridge reaches capacity, form a rolling snowball!
        if (pile.heights[c] >= pile.maxAllowedHeight * 0.94 && Math.random() < safeDt * 0.35) {
          const dir =
            c < pile.cols * 0.45 ? -1 : c > pile.cols * 0.55 ? 1 : Math.random() < 0.5 ? -1 : 1;
          const rollMass = pile.heights[c] * 0.72;
          pile.heights[c] -= rollMass;
          if (c + dir >= 0 && c + dir < pile.cols) {
            pile.heights[c + dir] = Math.max(0, pile.heights[c + dir] - rollMass * 0.45);
          }
          const by = (this.getSurfaceContourY(surface, c) ?? surface.top) - 3;
          this.spawnSnowball(
            surface.left + c * SNOW_STEP_PX,
            by,
            dir * (38 + Math.random() * 44),
            -10,
            3.5 + Math.min(2.8, rollMass * 0.45),
            surface.id,
            null
          );
        }
      }
    }

    // Prune stale off-screen surface piles periodically
    if (this.frameCount % 120 === 0) {
      for (const [id, pile] of this.surfacePiles.entries()) {
        if (this.frameCount - pile.lastSeenFrame > 180) {
          this.surfacePiles.delete(id);
        }
      }
    }

    if (reducedMotion) return;

    // Variable natural wind gusts
    this.windTimer -= safeDt;
    if (this.windTimer <= 0) {
      this.windTimer = 3.5 + Math.random() * 5.5;
      this.windTarget = (Math.random() - 0.38) * 34;
    }
    this.windCurrent += (this.windTarget - this.windCurrent) * Math.min(1, safeDt * 0.85);

    // Build quick lookup map for rolling surfaces
    const surfaceById = new Map<string, RegisteredSurface>();
    for (let i = 0; i < surfaces.length; i += 1) {
      surfaceById.set(surfaces[i].id, surfaces[i]);
    }

    // 1. Update falling snow particles & surface landing
    for (let i = 0; i < this.targetFlakeCount; i += 1) {
      const f = this.flakes[i];
      if (!f.active) continue;

      f.phase += f.wobbleSpeed * safeDt;
      f.rot += f.rotSpeed * safeDt;
      const sway = Math.sin(f.phase) * (12 + f.depth * 14);
      const prevY = f.y;
      f.x += (f.vx + this.windCurrent * (0.45 + f.depth * 0.65) + sway) * safeDt;
      f.y += f.vy * safeDt;

      // Wrap horizontally
      if (f.x < -40) f.x = this.width + 35;
      else if (f.x > this.width + 40) f.x = -35;

      // Foreground/mid snow interacts with visible website surfaces!
      if (f.depth >= 0.48 && f.y > 0 && f.y < this.height - 24) {
        let landed = false;
        for (let s = 0; s < surfaces.length; s += 1) {
          const surface = surfaces[s];
          if (f.x < surface.left || f.x > surface.right) continue;
          if (f.y < surface.top - 10 || prevY > surface.top + Math.min(48, surface.height)) continue;

          const col = Math.floor((f.x - surface.left) / SNOW_STEP_PX);
          const pile = this.surfacePiles.get(surface.id);
          if (!pile || col < 0 || col >= pile.cols) continue;

          const contourY = this.getSurfaceContourY(surface, col);
          if (contourY === null) continue; // Falls cleanly through letter/word gaps

          const snowTopY = contourY - pile.heights[col];
          if (prevY <= snowTopY + 5 && f.y >= snowTopY - 1) {
            const deposit = (0.34 + f.size * 0.16) * (surface.kind === 'heading' ? 1.15 : 0.85);
            pile.heights[col] = Math.min(pile.maxAllowedHeight, pile.heights[col] + deposit);
            // Gently feather into neighboring columns for smooth natural contours
            if (col > 0 && this.getSurfaceContourY(surface, col - 1) !== null) {
              pile.heights[col - 1] = Math.min(
                pile.maxAllowedHeight,
                pile.heights[col - 1] + deposit * 0.35
              );
            }
            if (col < pile.cols - 1 && this.getSurfaceContourY(surface, col + 1) !== null) {
              pile.heights[col + 1] = Math.min(
                pile.maxAllowedHeight,
                pile.heights[col + 1] + deposit * 0.35
              );
            }
            this.resetFlake(f, -8 - Math.random() * 48);
            landed = true;
            break;
          }
        }
        if (landed) continue;
      }

      // Bottom viewport collection & melt zone
      if (f.y >= this.height - 3) {
        const bin = Math.max(0, Math.min(BOTTOM_BINS - 1, Math.floor((f.x / this.width) * BOTTOM_BINS)));
        this.bottomDrift[bin] = Math.min(11, this.bottomDrift[bin] + 0.18 + f.size * 0.06);
        if (Math.random() < 0.08) {
          this.spawnMeltDroplet(f.x, this.height - 3);
        }
        this.resetFlake(f, -8 - Math.random() * 48);
      }
    }

    // 2. Update Rolling & Falling Snowballs (gravity, rolling momentum, lower-surface impact & avalanches!)
    for (let i = 0; i < this.snowballs.length; i += 1) {
      const b = this.snowballs[i];
      if (!b.active) continue;

      if (b.ignoreTimer > 0) {
        b.ignoreTimer -= safeDt;
        if (b.ignoreTimer <= 0) b.ignoreSurfaceId = null;
      }

      if (b.rollingSurfaceId) {
        const surf = surfaceById.get(b.rollingSurfaceId);
        if (!surf) {
          b.rollingSurfaceId = null;
        } else {
          // Roll along the title / card edge, picking up a touch of snow & accelerating toward the edge
          const dir = b.vx >= 0 ? 1 : -1;
          b.vx += dir * 42 * safeDt;
          b.x += b.vx * safeDt;
          b.rot += (b.vx / Math.max(3, b.radius)) * safeDt;

          const col = Math.floor((b.x - surf.left) / SNOW_STEP_PX);
          const pile = this.surfacePiles.get(surf.id);
          const contourY =
            col >= 0 && col < (pile?.cols || 0) ? this.getSurfaceContourY(surf, col) : null;

          if (contourY === null || b.x < surf.left - 2 || b.x > surf.right + 2) {
            // Reached a letter gap or edge — drop off into freefall!
            b.ignoreSurfaceId = surf.id;
            b.ignoreTimer = 0.32;
            b.rollingSurfaceId = null;
            b.vy = 18;
          } else {
            if (pile && pile.heights[col] > 0.4) {
              const scoop = Math.min(pile.heights[col], 0.5);
              pile.heights[col] -= scoop;
              b.radius = Math.min(7.8, b.radius + scoop * 0.08);
            }
            b.y = contourY - (pile ? pile.heights[col] : 0) - b.radius * 0.72;
          }
        }
      } else {
        // Airborne physics with gravity & slight wind
        const prevY = b.y;
        b.vy += 420 * safeDt;
        b.vx += this.windCurrent * 0.18 * safeDt;
        b.x += b.vx * safeDt;
        b.y += b.vy * safeDt;
        b.rot += b.rotSpeed * safeDt;

        // Check collision with lower headings/containers!
        for (let s = 0; s < surfaces.length; s += 1) {
          const surf = surfaces[s];
          if (surf.id === b.ignoreSurfaceId) continue;
          if (b.x < surf.left || b.x > surf.right) continue;
          if (prevY > surf.top + 28 || b.y + b.radius < surf.top - 4) continue;

          const col = Math.floor((b.x - surf.left) / SNOW_STEP_PX);
          const pile = this.surfacePiles.get(surf.id);
          if (!pile || col < 0 || col >= pile.cols) continue;
          const contourY = this.getSurfaceContourY(surf, col);
          if (contourY === null) continue;

          const targetY = contourY - pile.heights[col];
          if (b.y + b.radius >= targetY && prevY <= targetY + 14) {
            // IMPACT! Break into splashing snow fragments + disturb snow + possibly trigger cascading avalanche!
            const impactX = b.x;
            const impactY = targetY;
            this.spawnFragments(impactX, impactY - 2, 11 + Math.round(b.radius * 1.4), b.vx * 0.4, -75);

            // Check existing accumulated snow around impact point
            let nearbySnow = 0;
            for (let dc = -4; dc <= 4; dc += 1) {
              const nc = col + dc;
              if (nc >= 0 && nc < pile.cols) nearbySnow += pile.heights[nc];
            }

            if (nearbySnow > 9.5) {
              // Cascading controlled avalanche down onto lower surfaces!
              this.triggerControlledAvalanche(surf, pile, col, b.vx >= 0 ? 1 : -1);
            } else {
              // Scatter a little deposited snow onto the impacted ridge
              for (let dc = -2; dc <= 2; dc += 1) {
                const nc = col + dc;
                if (nc >= 0 && nc < pile.cols && this.getSurfaceContourY(surf, nc) !== null) {
                  pile.heights[nc] = Math.min(
                    pile.maxAllowedHeight,
                    pile.heights[nc] + b.radius * (0.28 - Math.abs(dc) * 0.06)
                  );
                }
              }
            }

            // Either shatter completely or break into a smaller tumbling piece once
            if (b.bounces === 0 && b.radius > 4.6) {
              b.bounces += 1;
              b.radius *= 0.62;
              b.vy = -55;
              b.vx = (b.vx >= 0 ? 1 : -1) * (45 + Math.random() * 45);
              b.ignoreSurfaceId = surf.id;
              b.ignoreTimer = 0.25;
            } else {
              b.active = false;
            }
            break;
          }
        }
      }

      // Reach bottom melt zone
      if (b.active && (b.y >= this.height - 4 || b.x < -40 || b.x > this.width + 40)) {
        if (b.y >= this.height - 4) {
          const bin = Math.max(0, Math.min(BOTTOM_BINS - 1, Math.floor((b.x / this.width) * BOTTOM_BINS)));
          this.bottomDrift[bin] = Math.min(13, this.bottomDrift[bin] + b.radius * 0.65);
          this.spawnFragments(b.x, this.height - 5, 7, b.vx * 0.25, -40);
          this.spawnMeltDroplet(b.x - 4, this.height - 3);
          this.spawnMeltDroplet(b.x + 5, this.height - 2);
        }
        b.active = false;
      }
    }

    // 3. Update splashed snow fragments
    for (let i = 0; i < this.fragments.length; i += 1) {
      const fr = this.fragments[i];
      if (!fr.active) continue;
      fr.life += safeDt;
      if (fr.life >= fr.maxLife) {
        fr.active = false;
        continue;
      }
      fr.vy += 290 * safeDt;
      fr.vx *= 1 - safeDt * 0.7;
      fr.x += (fr.vx + this.windCurrent * 0.25) * safeDt;
      fr.y += fr.vy * safeDt;
      fr.rot += fr.rotSpeed * safeDt;

      if (fr.y >= this.height - 3) {
        const bin = Math.max(0, Math.min(BOTTOM_BINS - 1, Math.floor((fr.x / this.width) * BOTTOM_BINS)));
        this.bottomDrift[bin] = Math.min(12, this.bottomDrift[bin] + 0.22);
        if (Math.random() < 0.28) this.spawnMeltDroplet(fr.x, this.height - 3);
        fr.active = false;
      }
    }

    // 4. Gradually melt bottom snowdrift into translucent droplets & wet sheen
    for (let b = 0; b < BOTTOM_BINS; b += 1) {
      if (this.bottomDrift[b] > 0.02) {
        this.bottomDrift[b] = Math.max(0, this.bottomDrift[b] - safeDt * 0.42);
        if (this.bottomDrift[b] > 2.2 && Math.random() < safeDt * 0.14) {
          this.spawnMeltDroplet(((b + 0.5) / BOTTOM_BINS) * this.width, this.height - 3);
        }
      }
    }

    for (let i = 0; i < this.droplets.length; i += 1) {
      const d = this.droplets[i];
      if (!d.active) continue;
      d.life += safeDt;
      if (d.life >= d.maxLife) d.active = false;
    }
  }

  private drawIrregularSnowParticle(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    rot: number,
    seed: number,
    opacity: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.globalAlpha = opacity;

    // Soft cool ice-shadow under-lobe + warm crisp white snow puff (organic irregular shape, never a flat dot or icon)
    const r1 = size * (0.72 + seed * 0.28);
    const r2 = size * (0.58 + (1 - seed) * 0.24);
    ctx.fillStyle = 'rgba(205, 228, 248, 0.72)';
    ctx.beginPath();
    ctx.ellipse(0.4, 0.55, r1 * 1.05, r2 * 0.92, 0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(-r1, 0);
    ctx.quadraticCurveTo(-r1 * 0.65, -r2 * 1.12, r1 * 0.15, -r2 * 0.85);
    ctx.quadraticCurveTo(r1 * 1.08, -r2 * 0.42, r1 * 0.88, r2 * 0.35);
    ctx.quadraticCurveTo(r1 * 0.25, r2 * 1.02, -r1 * 0.52, r2 * 0.76);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, surfaces: RegisteredSurface[]): void {
    // 1. Far background snow layer
    for (let i = 0; i < this.targetFlakeCount; i += 1) {
      const f = this.flakes[i];
      if (!f.active || f.depth >= 0.6) continue;
      this.drawIrregularSnowParticle(ctx, f.x, f.y, f.size, f.rot, f.lobeSeed, f.opacity * 0.8);
    }

    // 2. Accumulated natural snow ridges on headings (glyph-contoured) & container tops
    for (let s = 0; s < surfaces.length; s += 1) {
      const surf = surfaces[s];
      const pile = this.surfacePiles.get(surf.id);
      if (!pile) continue;

      let c = 0;
      while (c < pile.cols) {
        // Skip empty columns or letter gaps
        const cy = this.getSurfaceContourY(surf, c);
        if (cy === null || pile.heights[c] < 0.35) {
          c += 1;
          continue;
        }

        // Gather one contiguous snow ridge segment along a letter/word/edge
        const startC = c;
        while (
          c < pile.cols &&
          this.getSurfaceContourY(surf, c) !== null &&
          pile.heights[c] >= 0.35
        ) {
          c += 1;
        }
        const endC = c - 1;
        if (endC - startC < 1) continue;

        const baseX0 = surf.left + startC * SNOW_STEP_PX;
        const baseY0 = this.getSurfaceContourY(surf, startC)!;
        const baseXEnd = surf.left + (endC + 1) * SNOW_STEP_PX;
        const baseYEnd = this.getSurfaceContourY(surf, endC)!;

        // Subtle cool underside shadow lip for realistic depth on both light & dark themes
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(baseX0, baseY0 + 1.2);
        for (let k = startC; k <= endC; k += 1) {
          const px = surf.left + (k + 0.5) * SNOW_STEP_PX;
          const py = this.getSurfaceContourY(surf, k)! - pile.heights[k];
          ctx.lineTo(px, py);
        }
        ctx.lineTo(baseXEnd, baseYEnd + 1.2);
        for (let k = endC; k >= startC; k -= 1) {
          const px = surf.left + (k + 0.5) * SNOW_STEP_PX;
          const by = this.getSurfaceContourY(surf, k)! + 1.1;
          ctx.lineTo(px, by);
        }
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, surf.top - 9, 0, surf.top + 6);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(0.7, 'rgba(241, 248, 255, 0.92)');
        grad.addColorStop(1, 'rgba(191, 219, 244, 0.85)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Rolling & falling snowballs (3D shaded irregular snow clumps, zero GPU shadowBlur)
    for (let i = 0; i < this.snowballs.length; i += 1) {
      const b = this.snowballs[i];
      if (!b.active) continue;
      ctx.save();
      ctx.translate(b.x, b.y);

      // Lightweight unblurred drop shadow underneath snowball
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.beginPath();
      ctx.ellipse(0.6, b.radius * 0.25 + 1.8, b.radius * 0.96, b.radius * 0.86, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(b.rot);
      const grad = ctx.createRadialGradient(
        -b.radius * 0.28,
        -b.radius * 0.3,
        b.radius * 0.15,
        0,
        0,
        b.radius * 1.1
      );
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.65, '#EDF6FF');
      grad.addColorStop(1, '#BBD7F0');
      ctx.fillStyle = grad;
      ctx.beginPath();
      // Slightly organic snowball perimeter
      for (let a = 0; a <= 8; a += 1) {
        const ang = (a / 8) * Math.PI * 2;
        const jitter = 0.9 + 0.14 * Math.sin(a * 2.7);
        const px = Math.cos(ang) * b.radius * jitter;
        const py = Math.sin(ang) * b.radius * jitter;
        if (a === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 4. Splashed snow fragments
    for (let i = 0; i < this.fragments.length; i += 1) {
      const fr = this.fragments[i];
      if (!fr.active) continue;
      const alpha = Math.max(0, 1 - fr.life / fr.maxLife) * 0.92;
      this.drawIrregularSnowParticle(ctx, fr.x, fr.y, fr.size, fr.rot, (i * 0.37) % 1, alpha);
    }

    // 5. Foreground snow layer
    for (let i = 0; i < this.targetFlakeCount; i += 1) {
      const f = this.flakes[i];
      if (!f.active || f.depth < 0.6) continue;
      this.drawIrregularSnowParticle(ctx, f.x, f.y, f.size, f.rot, f.lobeSeed, f.opacity);
    }

    // 6. Bottom melting snowdrift & glistening melt droplets
    let hasDrift = false;
    for (let b = 0; b < BOTTOM_BINS; b += 1) {
      if (this.bottomDrift[b] > 0.2) {
        hasDrift = true;
        break;
      }
    }
    if (hasDrift) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, this.height);
      const binW = this.width / BOTTOM_BINS;
      for (let b = 0; b < BOTTOM_BINS; b += 1) {
        const px = (b + 0.5) * binW;
        const py = this.height - this.bottomDrift[b];
        ctx.lineTo(px, py);
      }
      ctx.lineTo(this.width, this.height);
      ctx.closePath();
      const meltGrad = ctx.createLinearGradient(0, this.height - 14, 0, this.height);
      meltGrad.addColorStop(0, 'rgba(248, 252, 255, 0.72)');
      meltGrad.addColorStop(0.6, 'rgba(219, 238, 254, 0.45)');
      meltGrad.addColorStop(1, 'rgba(186, 224, 252, 0.18)');
      ctx.fillStyle = meltGrad;
      ctx.fill();
      ctx.restore();
    }

    for (let i = 0; i < this.droplets.length; i += 1) {
      const d = this.droplets[i];
      if (!d.active) continue;
      const t = d.life / d.maxLife;
      const alpha = Math.sin(t * Math.PI) * 0.42;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#BAE6FD';
      ctx.beginPath();
      ctx.ellipse(d.x, d.y, d.radius + d.spreadX * t, Math.max(0.8, d.radius * (1 - t * 0.65)), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
