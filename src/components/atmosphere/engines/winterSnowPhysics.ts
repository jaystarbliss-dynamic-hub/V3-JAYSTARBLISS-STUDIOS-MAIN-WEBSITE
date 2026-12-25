export const SNOWMAN_MAX_TIERS = 3;
export const MAX_ACTIVE_SNOWMEN = 8;
export const MAX_ACTIVE_SNOWBALLS = 12;
export const MAX_SNOWBALL_RADIUS = 48;

export interface SnowballBody {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rotation: number;
  surfaceId: string | null;
  shelfYOffset: number;
  isDragged: boolean;
}

export interface SnowmanBody {
  id: number;
  x: number;
  /** Y coordinate of the ground/surface contact point directly beneath the base ball */
  baseY: number;
  surfaceId: string | null;
  shelfYOffset: number;
  /** Ordered from bottom (index 0) to top head (index tiers - 1) */
  tierRadii: number[];
  tiers: 2 | 3;
  animPhase: number;
  smilePulse: number;
  turnAngle: number;
  wavePhase: number;
  /** Optional motion & drag state so built snowmen can be picked up and moved anywhere on screen */
  vx?: number;
  vy?: number;
  isDragged?: boolean;
  /** Smooth gaze & head-tilt tracking when watching a held/falling snowball */
  lookX?: number;
  lookY?: number;
  headTilt?: number;
  alertIntensity?: number;
  nervousLevel?: number;
}

export type SnowmanCollapseReason = 'too_many_tiers' | 'top_heavier_than_below';

export type SnowballDropOutcome =
  | {
      kind: 'created_snowman';
      snowman: SnowmanBody;
      consumedTargetBallId: number;
    }
  | {
      kind: 'upgraded_snowman';
      snowmanId: number;
      nextTiers: 3;
      nextTierRadii: number[];
    }
  | {
      kind: 'collapsed_snowman';
      snowmanId: number;
      collapseOriginX: number;
      collapseOriginY: number;
      burstClumpCount: number;
      burstRadius: number;
      reason: SnowmanCollapseReason;
    }
  | {
      kind: 'collapsed_ball_stack';
      consumedTargetBallId: number;
      collapseOriginX: number;
      collapseOriginY: number;
      collapseBaseY: number;
      surfaceId: string | null;
      shelfYOffset: number;
      targetRadius: number;
      reason: 'top_heavier_than_below';
    }
  | {
      kind: 'none';
    };

export type FallingSnowballSnowmanImpact =
  | {
      kind: 'upgraded_snowman';
      snowmanId: number;
      nextTiers: 3;
      nextTierRadii: number[];
    }
  | {
      kind: 'smashed_snowman';
      snowmanId: number;
      collapseOriginX: number;
      collapseOriginY: number;
      burstClumpCount: number;
      burstRadius: number;
      reason: SnowmanCollapseReason;
    }
  | {
      kind: 'none';
    };

/**
 * Strictly mass-conserving snowball growth:
 * A snowball ONLY grows in proportion to the actual snow mass it touches and scoops up.
 * If `harvestedSnowMass <= 0` (no snow touched), the radius does NOT change at all.
 */
export function growSnowballRadiusFromSnowMass(
  currentRadius: number,
  harvestedSnowMass: number,
  maxRadius = MAX_SNOWBALL_RADIUS
): number {
  if (!Number.isFinite(harvestedSnowMass) || harvestedSnowMass <= 0) {
    return currentRadius;
  }
  // Gentle, incremental area-proportional growth so rolling feels gradual and authentic
  const area = currentRadius * currentRadius + harvestedSnowMass * 6.5;
  return Math.min(maxRadius, Math.sqrt(area));
}

/**
 * Structural stacking check:
 * To stack a snowman properly (big base -> medium middle -> smaller head),
 * an incoming upper snowball MUST NOT be larger than the tier directly beneath it
 * or the base tier. A tiny forgiveness margin allows nearly-equal snowballs to stack.
 */
export function isStackTopTooLarge(
  incomingRadius: number,
  existingTierRadii: number[]
): boolean {
  if (existingTierRadii.length === 0) return false;
  const baseR = existingTierRadii[0];
  const topSupportR = existingTierRadii[existingTierRadii.length - 1];
  const baseLimit = Math.max(baseR * 1.03, baseR + 0.75);
  const topLimit = Math.max(topSupportR * 1.03, topSupportR + 0.75);
  return incomingRadius > topLimit || incomingRadius > baseLimit;
}

/**
 * Computes the total stacked vertical height of a snowman from its base contact line to its crown.
 */
export function computeSnowmanHeight(tierRadii: number[]): number {
  if (tierRadii.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < tierRadii.length; i += 1) {
    total += i === 0 ? tierRadii[i] * 2 : tierRadii[i] * 1.62;
  }
  return total;
}

/**
 * Resolves what happens when a falling snowball (e.g. rolled off a box/heading/button down the page)
 * hits a snowman's head/body:
 * - If the snowman is already complete (3-tier) -> collapses/smashes him into a heap of snow.
 * - If the falling snowball is bigger than the snowman's middle/base -> collapses him into a snow heap!
 * - If the snowman is 2-tier AND the falling snowball is properly smaller/equal -> upgrades him to 3 tiers!
 */
export function resolveFallingSnowballSnowmanImpact(params: {
  fallingBall: SnowballBody;
  snowmen: SnowmanBody[];
}): FallingSnowballSnowmanImpact {
  const { fallingBall, snowmen } = params;
  if (fallingBall.isDragged || fallingBall.vy <= 24) {
    return { kind: 'none' };
  }

  for (const sm of snowmen) {
    if (sm.isDragged) continue;
    const height = computeSnowmanHeight(sm.tierRadii);
    const baseR = sm.tierRadii[0] || 14;
    const midR = sm.tierRadii[sm.tierRadii.length - 1] || 10;
    const topY = sm.baseY - height;
    const hitRadiusX = Math.max(baseR, midR) + fallingBall.radius * 0.95;

    const withinX = Math.abs(fallingBall.x - sm.x) <= hitRadiusX;
    const withinY =
      fallingBall.y + fallingBall.radius >= topY - 4 &&
      fallingBall.y - fallingBall.radius <= sm.baseY;

    if (!withinX || !withinY) continue;

    if (sm.tiers >= SNOWMAN_MAX_TIERS) {
      const isHuge = fallingBall.radius >= 24;
      return {
        kind: 'smashed_snowman',
        snowmanId: sm.id,
        collapseOriginX: sm.x,
        collapseOriginY: sm.baseY - height * 0.52,
        burstClumpCount: isHuge ? 26 : 18,
        burstRadius: baseR + fallingBall.radius,
        reason: 'too_many_tiers',
      };
    }

    if (isStackTopTooLarge(fallingBall.radius, sm.tierRadii)) {
      return {
        kind: 'smashed_snowman',
        snowmanId: sm.id,
        collapseOriginX: sm.x,
        collapseOriginY: sm.baseY - height * 0.52,
        burstClumpCount: fallingBall.radius >= 24 ? 24 : 18,
        burstRadius: baseR + fallingBall.radius,
        reason: 'top_heavier_than_below',
      };
    }

    // Properly sized smaller snowball lands on the 2-tier snowman -> upgrades to 3 tiers!
    const nextHeadR = Math.max(7.5, Math.min(midR * 0.96, fallingBall.radius));

    return {
      kind: 'upgraded_snowman',
      snowmanId: sm.id,
      nextTiers: 3,
      nextTierRadii: [baseR, midR, nextHeadR],
    };
  }

  return { kind: 'none' };
}

/**
 * Resolves what happens when a user drags and releases a snowball onto either:
 * 1) Another standalone snowball:
 *    - If dropped ball is bigger than the base ball -> collapses into a heap of snow (improper stack).
 *    - Otherwise -> forms a realistic 2-tier snowman preserving rolled sizes.
 * 2) An existing 2-tier snowman:
 *    - If dropped head is bigger than the middle tier or base -> collapses into a snow heap!
 *    - Otherwise -> upgrades cleanly to a 3-tier snowman with knitted scarf.
 * 3) An existing 3-tier snowman (4th ball!) -> collapses the entire snowman into a snow heap!
 */
export function resolveSnowballStackDrop(params: {
  droppedBall: SnowballBody;
  otherBalls: SnowballBody[];
  snowmen: SnowmanBody[];
  nextSnowmanId: number;
}): SnowballDropOutcome {
  const { droppedBall, otherBalls, snowmen, nextSnowmanId } = params;

  // 1. Check drop onto an existing snowman first (supports 2 -> 3 upgrade AND collapse on bad sizing or 4th ball)
  for (const sm of snowmen) {
    if (sm.isDragged) continue;
    const height = computeSnowmanHeight(sm.tierRadii);
    const hitRadiusX = Math.max(26, (sm.tierRadii[0] || 14) * 1.6 + droppedBall.radius);
    const topY = sm.baseY - height;
    const withinX = Math.abs(droppedBall.x - sm.x) <= hitRadiusX;
    const withinY = droppedBall.y >= topY - droppedBall.radius * 2.2 && droppedBall.y <= sm.baseY + 12;

    if (withinX && withinY) {
      if (sm.tiers >= SNOWMAN_MAX_TIERS) {
        return {
          kind: 'collapsed_snowman',
          snowmanId: sm.id,
          collapseOriginX: sm.x,
          collapseOriginY: sm.baseY - height * 0.55,
          burstClumpCount: droppedBall.radius >= 24 ? 24 : 16,
          burstRadius: (sm.tierRadii[0] || 14) + droppedBall.radius,
          reason: 'too_many_tiers',
        };
      }

      if (isStackTopTooLarge(droppedBall.radius, sm.tierRadii)) {
        return {
          kind: 'collapsed_snowman',
          snowmanId: sm.id,
          collapseOriginX: sm.x,
          collapseOriginY: sm.baseY - height * 0.55,
          burstClumpCount: droppedBall.radius >= 24 ? 24 : 16,
          burstRadius: (sm.tierRadii[0] || 14) + droppedBall.radius,
          reason: 'top_heavier_than_below',
        };
      }

      // Properly sized smaller head placed on top of the 2-tier snowman -> 3-tier snowman!
      const baseR = sm.tierRadii[0];
      const midR = sm.tierRadii[1];
      const headR = Math.max(7.5, Math.min(midR * 0.96, droppedBall.radius));

      return {
        kind: 'upgraded_snowman',
        snowmanId: sm.id,
        nextTiers: 3,
        nextTierRadii: [baseR, midR, headR],
      };
    }
  }

  // 2. Check drop onto another standalone snowball -> creates a 2-tier snowman OR collapses if top is bigger than base!
  if (snowmen.length < MAX_ACTIVE_SNOWMEN) {
    for (const target of otherBalls) {
      if (target.id === droppedBall.id) continue;
      const dist = Math.hypot(droppedBall.x - target.x, droppedBall.y - target.y);
      const snapDist = (droppedBall.radius + target.radius) * 1.65 + 10;
      if (dist <= snapDist) {
        if (isStackTopTooLarge(droppedBall.radius, [target.radius])) {
          return {
            kind: 'collapsed_ball_stack',
            consumedTargetBallId: target.id,
            collapseOriginX: target.x,
            collapseOriginY: target.y,
            collapseBaseY: target.y + target.radius,
            surfaceId: target.surfaceId,
            shelfYOffset: target.shelfYOffset,
            targetRadius: target.radius,
            reason: 'top_heavier_than_below',
          };
        }

        const baseR = Math.max(8, Math.min(MAX_SNOWBALL_RADIUS, target.radius));
        const secondR = Math.max(7.5, Math.min(baseR * 0.96, droppedBall.radius));
        return {
          kind: 'created_snowman',
          consumedTargetBallId: target.id,
          snowman: {
            id: nextSnowmanId,
            x: target.x,
            baseY: target.y + target.radius,
            surfaceId: target.surfaceId,
            shelfYOffset: target.shelfYOffset,
            tierRadii: [baseR, secondR],
            tiers: 2,
            animPhase: Math.random() * Math.PI * 2,
            smilePulse: 1,
            turnAngle: 0,
            wavePhase: 0,
            vx: 0,
            vy: 0,
            isDragged: false,
            lookX: 0,
            lookY: 0,
            headTilt: 0,
            alertIntensity: 0,
            nervousLevel: 0,
          },
        };
      }
    }
  }

  return { kind: 'none' };
}

/**
 * Determines whether a surface bin has exceeded its structural snow load and should
 * shed an overflow avalanche clump downward onto lower page elements.
 */
export function shouldTriggerShelfOverflow(
  binDepth: number,
  maxStableDepth: number,
  activeAvalancheCount: number,
  maxAvalancheClumps = 42
): boolean {
  if (activeAvalancheCount >= maxAvalancheClumps) return false;
  return binDepth >= maxStableDepth;
}
