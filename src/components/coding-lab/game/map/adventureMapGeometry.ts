import type {
  CodingLabLevelDefinition,
  CodingLabWorldDefinition,
  HeroStyleId,
} from '../../../../../api/_lib/coding-lab-game/types.ts';
import { getContinuousGlobalLevelNumber } from '../../../../../api/_lib/coding-lab-game/progression.ts';

export interface MapPoint {
  x: number;
  y: number;
}

export type MilestoneBadgeKind = 'mini_build' | 'major_build' | 'world_finale';

export interface MilestoneMeta {
  kind: MilestoneBadgeKind;
  label: string;
  shortLabel: string;
  actNumber: number;
}

export type PathArchetype =
  | 'hills_winding'
  | 'canopy_bridge'
  | 'space_orbit'
  | 'spiral_prism'
  | 'mountain_bridge'
  | 'valley_river'
  | 'factory_track'
  | 'tower_spiral'
  | 'skyway_arcade'
  | 'creator_cosmos'
  | 'horizon_cosmos';

export type PathFeatureTag =
  | 'trail'
  | 'bridge'
  | 'spiral'
  | 'orbit'
  | 'skyway'
  | 'conveyor'
  | 'portal';

export interface ContinuousMapNode {
  id: string;
  level: CodingLabLevelDefinition | null;
  worldNumber: number;
  levelNumber: number;
  /** Authoritative continuous global number (1..3,000) — never restarts at chapter or world boundaries. */
  globalNumber: number;
  /** Alias for display compatibility */
  displayNumber: number;
  chapterIndex: number;
  x: number; // Logical 0..1000 horizontal coordinate
  y: number; // Exact vertical pixel position (Level 1 at bottom, ascending upward to Level 3,000 at top)
  status: 'completed' | 'current' | 'available' | 'locked' | 'upcoming';
  isDone: boolean;
  isUnlocked: boolean;
  isCurrent: boolean;
  isUpcomingHorizon: boolean;
  isGuestBeyondTrial: boolean;
  bestStars: number;
  milestone: MilestoneMeta | null;
  lockReason: string | null;
  featureTag: PathFeatureTag;
  chapterTitle: string;
}

export interface MapCompanionCameo {
  id: string;
  heroId: HeroStyleId;
  x: number;
  y: number;
  worldNumber: number;
  greetingHint: string;
}

export interface ContinuousWorldBand {
  world: CodingLabWorldDefinition | null;
  worldNumber: number;
  title: string;
  subtitle: string;
  badgeText: string;
  levelRangeLabel: string;
  startGlobal: number;
  endGlobal: number;
  /** Top Y (smaller number, visually higher up in the bottom-to-top map) */
  topY: number;
  /** Bottom Y (larger number, visually lower down in the bottom-to-top map) */
  bottomY: number;
  /** Entry gateway banner position near the bottom entrance of this world */
  gatewayY: number;
  unlocked: boolean;
  isUpcomingHorizon: boolean;
  isCompactedPreview: boolean;
  totalLevelsInWorld: number;
  completedInWorld: number;
  unlockRequirementText: string;
  pathArchetype: PathArchetype;
  nodes: ContinuousMapNode[];
  /** Bottom-most (starting) node Y in this world */
  firstNodeY: number;
  /** Top-most (ending) node Y in this world */
  lastNodeY: number;
  cameos: MapCompanionCameo[];
}

export interface UpcomingHorizonRealmDef {
  realmIndex: number;
  worldNumber: number; // 11..14 visual bands covering 1,001..3,000
  title: string;
  subtitle: string;
  startGlobal: number;
  endGlobal: number;
  previewMilestones: number[];
  cameoHero: HeroStyleId;
}

/**
/**
 * All 3,000 levels (Worlds 1–10 × 300 playable levels each) are now live and playable,
 * so no placeholder upcoming horizon realms are appended above World 10.
 */
export const UPCOMING_HORIZON_REALMS: UpcomingHorizonRealmDef[] = [];

export const WORLD_PATH_ARCHETYPES: Record<number, PathArchetype> = {
  1: 'hills_winding',
  2: 'canopy_bridge',
  3: 'space_orbit',
  4: 'spiral_prism',
  5: 'mountain_bridge',
  6: 'valley_river',
  7: 'factory_track',
  8: 'tower_spiral',
  9: 'skyway_arcade',
  10: 'creator_cosmos',
  11: 'horizon_cosmos',
  12: 'factory_track',
  13: 'skyway_arcade',
  14: 'creator_cosmos',
};

export function resolveMilestoneForLevel(
  level: Pick<CodingLabLevelDefinition, 'levelNumber' | 'milestoneKind'>
): MilestoneMeta | null {
  const n = level.levelNumber;
  if (level.milestoneKind === 'world_showcase' || n === 300) {
    return { kind: 'world_finale', label: 'World Finale', shortLabel: 'Finale', actNumber: 5 };
  }
  if (level.milestoneKind === 'major_build' || (n > 0 && n % 60 === 0)) {
    return {
      kind: 'major_build',
      label: 'Major Build',
      shortLabel: 'Major Build',
      actNumber: Math.min(5, Math.ceil(n / 60)),
    };
  }
  if (level.milestoneKind === 'mini_build' || (n > 0 && n % 20 === 0)) {
    return {
      kind: 'mini_build',
      label: 'Mini Build',
      shortLabel: 'Mini Build',
      actNumber: Math.min(5, Math.ceil(n / 60)),
    };
  }
  return null;
}

export function resolveFeatureTagForStep(
  worldNumber: number,
  localLevelNumber: number
): PathFeatureTag {
  const chapterIdx = Math.floor((Math.max(1, localLevelNumber) - 1) / 10);
  const posInChapter = (Math.max(1, localLevelNumber) - 1) % 10;

  if (localLevelNumber === 300) return 'portal';

  switch (WORLD_PATH_ARCHETYPES[worldNumber] || 'hills_winding') {
    case 'hills_winding':
      if (chapterIdx % 3 === 1 && posInChapter >= 3 && posInChapter <= 6) return 'bridge';
      return 'trail';
    case 'canopy_bridge':
      if (posInChapter >= 2 && posInChapter <= 7) return 'bridge';
      return 'trail';
    case 'space_orbit':
    case 'horizon_cosmos':
      return posInChapter % 5 === 2 ? 'portal' : 'orbit';
    case 'spiral_prism':
    case 'tower_spiral':
      return 'spiral';
    case 'mountain_bridge':
      if (posInChapter >= 3 && posInChapter <= 6) return 'bridge';
      return chapterIdx % 2 === 1 ? 'spiral' : 'trail';
    case 'valley_river':
      return posInChapter >= 4 && posInChapter <= 7 ? 'bridge' : 'trail';
    case 'factory_track':
      return 'conveyor';
    case 'skyway_arcade':
      return 'skyway';
    case 'creator_cosmos':
      return posInChapter >= 5 ? 'skyway' : 'orbit';
    default:
      return 'trail';
  }
}

/**
 * Generates a genuinely smooth, organic, C1-continuous Catmull-Rom -> Cubic Bézier SVG path.
 * Never produces sharp polygonal bends or jagged angles.
 */
export function buildSmoothVerticalCatmullRomPath(points: MapPoint[], tension = 0.44): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  if (points.length === 2) {
    const [a, b] = points;
    const my = (a.y + b.y) / 2;
    return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${a.x.toFixed(1)} ${my.toFixed(1)}, ${b.x.toFixed(1)} ${my.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  const factor = (tension * 2.1) / 6;

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) * factor;
    const cp1y = p1.y + (p2.y - p0.y) * factor;
    const cp2x = p2.x - (p3.x - p1.x) * factor;
    const cp2y = p2.y - (p3.y - p1.y) * factor;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/**
 * Varied, multi-style horizontal & vertical-offset path generator so each world and chapter
 * feels like a handcrafted Roblox-style adventure landscape:
 * winding hills, dramatic canyon bridges, spiralling observatory loops, planetary orbits,
 * terraced switchbacks, and factory conveyor gantries — never one repetitive sine wave.
 */
export function computeVariedMapPointOffset(
  stepIndex: number,
  worldNumber: number,
  isCompact: boolean
): { x: number; yJitter: number } {
  const archetype = WORLD_PATH_ARCHETYPES[worldNumber] || 'hills_winding';
  const maxAmp = isCompact ? 270 : 310;
  const chapterIndex = Math.floor(stepIndex / 10);
  const chapterStep = stepIndex % 10;
  const chapterFlip = chapterIndex % 2 === 0 ? 1 : -1;

  let normX = 0;
  let yJitter = 0;

  switch (archetype) {
    case 'hills_winding': {
      // Sweeping asymmetric hillside curves with playful valley dips & scenic overlooks
      const slowCurve = Math.sin(stepIndex * 0.42 + 0.35) * 0.72;
      const hillRoll = Math.cos(stepIndex * 0.85 + chapterIndex * 1.1) * 0.28;
      normX = slowCurve + hillRoll;
      yJitter = Math.sin(stepIndex * 0.7) * 6;
      break;
    }

    case 'canopy_bridge': {
      // Sweeping long bridge spans crossing from left treehouse ridge to right ridge
      const bridgeCycle = (stepIndex % 12) / 12;
      if (bridgeCycle < 0.5) {
        // Arched bridge crossing left -> right
        const t = bridgeCycle * 2;
        normX = (-0.82 + t * 1.64) * chapterFlip;
        yJitter = -Math.sin(t * Math.PI) * 14;
      } else {
        // Cozy treetop curve back
        const t = (bridgeCycle - 0.5) * 2;
        normX = (0.82 - Math.sin(t * Math.PI * 0.5) * 1.55) * chapterFlip;
        yJitter = Math.sin(t * Math.PI) * 8;
      }
      break;
    }

    case 'space_orbit':
    case 'horizon_cosmos': {
      // Orbital planetary slingshot loops weaving dramatically around planets & moons
      const orbitAngle = stepIndex * 0.76 + worldNumber * 0.9;
      const radialBreath = 0.72 + 0.26 * Math.sin(stepIndex * 0.23);
      normX = Math.sin(orbitAngle) * radialBreath + Math.cos(orbitAngle * 2) * 0.14;
      yJitter = Math.cos(orbitAngle) * 12;
      break;
    }

    case 'spiral_prism':
    case 'tower_spiral': {
      // Tight, playful spiralling ribbon bends ascending around glowing central towers
      const spiralPhase = stepIndex * 0.96 + chapterIndex * 0.65;
      const spiralWidth = 0.52 + 0.44 * Math.abs(Math.sin(stepIndex * 0.28));
      normX = Math.sin(spiralPhase) * spiralWidth;
      yJitter = -Math.cos(spiralPhase) * 13;
      break;
    }

    case 'mountain_bridge': {
      // Mountain cliff switchbacks alternating with bold horizontal canyon bridge crossings
      if (chapterStep >= 3 && chapterStep <= 6) {
        // Direct high-altitude canyon bridge span
        const t = (chapterStep - 3) / 3;
        normX = (-0.85 + t * 1.7) * chapterFlip;
        yJitter = -Math.sin(t * Math.PI) * 16;
      } else {
        // Mountain ridge switchback ledges
        const ridgeWave = Math.sin(stepIndex * 0.68 + worldNumber) * 0.78;
        const ledgeOffset = Math.sin(stepIndex * 1.35) * 0.18;
        normX = ridgeWave + ledgeOffset;
        yJitter = Math.cos(stepIndex * 1.1) * 7;
      }
      break;
    }

    case 'valley_river': {
      // Broad meandering river loops with terraced island hops
      normX =
        Math.sin(stepIndex * 0.48 + 0.8) * 0.65 +
        Math.sin(stepIndex * 1.12 + chapterIndex) * 0.32;
      yJitter = Math.sin(stepIndex * 0.9) * 8;
      break;
    }

    case 'factory_track': {
      // Crisp rounded mechanical conveyor switchbacks & gantry decks
      const segment = Math.floor(stepIndex / 4);
      const local = (stepIndex % 4) / 3;
      const dir = segment % 2 === 0 ? 1 : -1;
      const eased = local * local * (3 - 2 * local);
      normX = dir * (-0.78 + eased * 1.56);
      yJitter = (local === 0 || local === 1 ? -6 : 6);
      break;
    }

    case 'skyway_arcade': {
      // Playful floating cloud-island hops with rhythmic double-bounces
      const arc = Math.sin(stepIndex * 0.64) * 0.76;
      const hop = Math.sin(stepIndex * 1.55) * 0.22;
      normX = arc + hop;
      yJitter = -Math.abs(Math.sin(stepIndex * 0.8)) * 12;
      break;
    }

    case 'creator_cosmos': {
      // Grand celebratory studio promenade sweeping wide across portals & starry arches
      const grandSweep = Math.sin(stepIndex * 0.39 + worldNumber * 0.5) * 0.85;
      const portalTwist = Math.sin(stepIndex * 1.05) * 0.16;
      normX = grandSweep + portalTwist;
      yJitter = Math.cos(stepIndex * 0.55) * 10;
      break;
    }
  }

  const clampedNorm = Math.max(-0.96, Math.min(0.96, normX));
  const x = Math.round(500 + clampedNorm * maxAmp);
  return { x, yJitter: Math.round(yJitter) };
}

/**
 * Backwards-compatible X position helper delegating to the varied path generator.
 */
export function computeWindingX(
  globalStepIndex: number,
  worldNumber: number,
  isCompact: boolean
): number {
  return computeVariedMapPointOffset(globalStepIndex, worldNumber, isCompact).x;
}

/**
 * Helper verifying continuous authoritative ordering for published levels (1..1,000).
 */
export function buildAuthoritativePublishedLevelOrder(
  allLevels: CodingLabLevelDefinition[]
): Array<{ level: CodingLabLevelDefinition; globalNumber: number }> {
  return [...allLevels]
    .filter((l) => l.published && l.publicationStatus !== 'archived')
    .sort((a, b) => a.worldNumber - b.worldNumber || a.levelNumber - b.levelNumber)
    .map((level) => ({
      level,
      globalNumber: getContinuousGlobalLevelNumber(level),
    }));
}
