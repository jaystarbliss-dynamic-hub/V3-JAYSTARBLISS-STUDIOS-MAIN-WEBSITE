import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Camera,
  Maximize2,
  Minimize2,
  RotateCcw,
  Volume2,
  VolumeX,
  Gauge,
  Move3d,
} from 'lucide-react';
import type {
  CardinalDirection,
  CodingLabLevelDefinition,
  ConstructionPartSpec,
  ExecutionStep,
  FactoryItemColor,
  HeroStyleId,
  MazeLevelObject,
  PatternCellSpec,
  WorldThemeId,
} from '../../../../api/_lib/coding-lab-game/types';
import { CharacterRig3D, isSpecializedHeroStyle } from './three/CharacterRig3D';
import { resolveEffectiveHeroForLevel } from './companions';
import { EngineSceneLayers3D } from './three/EngineSceneLayers3D';
import { WorldEnvironment3D } from './three/WorldEnvironment3D';
import { WorldStageSurface3D } from './three/WorldStageSurface3D';
import { getWorldTheme3D } from './three/worldThemes';
import { getCachedPbrMaps, getContactShadowTexture } from './three/proceduralTextures';

export type CameraViewMode = 'isometric' | 'chase' | 'top';

export interface SceneLiveState {
  x: number;
  y: number;
  dir: CardinalDirection;
  isJumping?: boolean;
  isColliding?: boolean;
  collectedIds: string[];
  openedDoorIds: string[];
  activatedSwitchIds: string[];
  bridgesActive: boolean;
  goalReached?: boolean;
  /** Monotonic playback step counter so identical-position or consecutive walk steps trigger smoothly */
  stepSeq?: number;
  /** Active step action type */
  stepAction?: ExecutionStep['action'];
  /** Scheduled duration for this step in milliseconds */
  stepDurationMs?: number;
  /** Hint whether previous/next steps are consecutive forward moves for continuous walk momentum */
  continuousWalk?: boolean;
  /** True when the current step is moving backward (move_backward) */
  isBackward?: boolean;
  /** Multi-engine 3D stage telemetry fields */
  altitude?: number;
  fuel?: number;
  carryingItem?: string | null;
  placedTiles?: PatternCellSpec[];
  placedParts?: ConstructionPartSpec[];
  loadTestPassed?: boolean;
  beltItemColor?: FactoryItemColor | null;
  diverterOpen?: boolean;
  arcadeScore?: number;
  arcadeLives?: number;
}

interface MazeScene3DProps {
  level: CodingLabLevelDefinition;
  heroStyle: HeroStyleId;
  liveState: SceneLiveState;
  isDark?: boolean;
  cameraMode?: CameraViewMode;
  onCameraModeChange?: (mode: CameraViewMode) => void;
  speedMultiplier?: 1 | 2;
  onToggleSpeed?: () => void;
  muted?: boolean;
  onToggleMute?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  /** Hide speed/mute/focus buttons from canvas corner when consolidated into header Settings */
  hideUtilityDock?: boolean;
  /** When true (mobile Split View), keeps touch scrolling smooth by default with an Orbit toggle */
  mobileScrollSafe?: boolean;
  compact?: boolean;
}

interface WorldPalette {
  skyTop: string;
  skyBottom: string;
  fog: string;
  nightSkyTop: string;
  nightSkyBottom: string;
  nightFog: string;
  pathTop: string;
  pathChecker: string;
  pathSide: string;
  wallTop: string;
  wallSide: string;
  water: string;
  hazard: string;
  bridge: string;
  accent: string;
  foliageA: string;
  foliageB: string;
}

const WORLD_PALETTES: Record<WorldThemeId, WorldPalette> = {
  command_garden: {
    skyTop: '#60A5FA',
    skyBottom: '#DBEAFE',
    fog: '#CFE4FE',
    nightSkyTop: '#060B18',
    nightSkyBottom: '#132642',
    nightFog: '#0E1C33',
    pathTop: '#84CC16',
    pathChecker: '#A3E635',
    pathSide: '#9A6B42',
    wallTop: '#78716C',
    wallSide: '#57534E',
    water: '#38BDF8',
    hazard: '#EF4444',
    bridge: '#F59E0B',
    accent: '#22C55E',
    foliageA: '#10B981',
    foliageB: '#F472B6',
  },
  navigation_canyon: {
    skyTop: '#FB923C',
    skyBottom: '#FEF3C7',
    fog: '#FDE6C4',
    nightSkyTop: '#110A16',
    nightSkyBottom: '#2B192E',
    nightFog: '#211325',
    pathTop: '#F59E0B',
    pathChecker: '#FBBF24',
    pathSide: '#B45309',
    wallTop: '#9A3412',
    wallSide: '#7C2D12',
    water: '#0EA5E9',
    hazard: '#DC2626',
    bridge: '#38BDF8',
    accent: '#F97316',
    foliageA: '#65A30D',
    foliageB: '#EA580C',
  },
  loop_citadel: {
    skyTop: '#38BDF8',
    skyBottom: '#E0F2FE',
    fog: '#BAE6FD',
    nightSkyTop: '#050C1B',
    nightSkyBottom: '#0F2442',
    nightFog: '#0B1A33',
    pathTop: '#CBD5E1',
    pathChecker: '#E2E8F0',
    pathSide: '#64748B',
    wallTop: '#334155',
    wallSide: '#1E293B',
    water: '#0284C7',
    hazard: '#EF4444',
    bridge: '#06B6D4',
    accent: '#0EA5E9',
    foliageA: '#0D9488',
    foliageB: '#38BDF8',
  },
  pattern_archipelago: {
    skyTop: '#A855F7',
    skyBottom: '#F3E8FF',
    fog: '#E9D5FF',
    nightSkyTop: '#0E071D',
    nightSkyBottom: '#241447',
    nightFog: '#1B0E36',
    pathTop: '#6EE7B7',
    pathChecker: '#A7F3D0',
    pathSide: '#0F766E',
    wallTop: '#6D28D9',
    wallSide: '#4C1D95',
    water: '#22D3EE',
    hazard: '#F43F5E',
    bridge: '#F472B6',
    accent: '#A855F7',
    foliageA: '#14B8A6',
    foliageB: '#EC4899',
  },
  logic_island: {
    skyTop: '#34D399',
    skyBottom: '#ECFDF5',
    fog: '#D1FAE5',
    nightSkyTop: '#051314',
    nightSkyBottom: '#0C2D2E',
    nightFog: '#092224',
    pathTop: '#4ADE80',
    pathChecker: '#86EFAC',
    pathSide: '#78350F',
    wallTop: '#475569',
    wallSide: '#334155',
    water: '#06B6D4',
    hazard: '#E11D48',
    bridge: '#FBBF24',
    accent: '#10B981',
    foliageA: '#059669',
    foliageB: '#F59E0B',
  },
  sensor_safari: {
    skyTop: '#6366F1',
    skyBottom: '#E0E7FF',
    fog: '#C7D2FE',
    nightSkyTop: '#09091E',
    nightSkyBottom: '#1B1D4A',
    nightFog: '#131538',
    pathTop: '#FDE047',
    pathChecker: '#FEF08A',
    pathSide: '#A16207',
    wallTop: '#4338CA',
    wallSide: '#312E81',
    water: '#3B82F6',
    hazard: '#EF4444',
    bridge: '#22D3EE',
    accent: '#6366F1',
    foliageA: '#84CC16',
    foliageB: '#818CF8',
  },
  variable_city: {
    skyTop: '#0EA5E9',
    skyBottom: '#CCFBF1',
    fog: '#B5F3EC',
    nightSkyTop: '#05101A',
    nightSkyBottom: '#0C2A3B',
    nightFog: '#091F2E',
    pathTop: '#94A3B8',
    pathChecker: '#CBD5E1',
    pathSide: '#334155',
    wallTop: '#0F172A',
    wallSide: '#1E293B',
    water: '#0891B2',
    hazard: '#F43F5E',
    bridge: '#14B8A6',
    accent: '#14B8A6',
    foliageA: '#2DD4BF',
    foliageB: '#38BDF8',
  },
  function_factory: {
    skyTop: '#F43F5E',
    skyBottom: '#FFE4E6',
    fog: '#FECDD3',
    nightSkyTop: '#160711',
    nightSkyBottom: '#331223',
    nightFog: '#260D1A',
    pathTop: '#E2E8F0',
    pathChecker: '#F1F5F9',
    pathSide: '#475569',
    wallTop: '#3F3F46',
    wallSide: '#27272A',
    water: '#0284C7',
    hazard: '#DC2626',
    bridge: '#F59E0B',
    accent: '#F43F5E',
    foliageA: '#FB7185',
    foliageB: '#FBBF24',
  },
  debugging_district: {
    skyTop: '#EC4899',
    skyBottom: '#FCE7F3',
    fog: '#FBCFE8',
    nightSkyTop: '#14081A',
    nightSkyBottom: '#2F143B',
    nightFog: '#230F2D',
    pathTop: '#BAE6FD',
    pathChecker: '#E0F2FE',
    pathSide: '#0369A1',
    wallTop: '#312E81',
    wallSide: '#1E1B4B',
    water: '#0EA5E9',
    hazard: '#EF4444',
    bridge: '#F97316',
    accent: '#EC4899',
    foliageA: '#F472B6',
    foliageB: '#38BDF8',
  },
  creator_universe: {
    skyTop: '#B91C1C',
    skyBottom: '#FEE2E2',
    fog: '#FECACA',
    nightSkyTop: '#14060A',
    nightSkyBottom: '#2D1019',
    nightFog: '#210B12',
    pathTop: '#F8FAFC',
    pathChecker: '#E2E8F0',
    pathSide: '#1E293B',
    wallTop: '#1E293B',
    wallSide: '#0F172A',
    water: '#0284C7',
    hazard: '#DC2626',
    bridge: '#F59E0B',
    accent: '#B91C1C',
    foliageA: '#F59E0B',
    foliageB: '#DC2626',
  },
};

const OBJECT_COLOR_MAP: Record<string, string> = {
  gold: '#F59E0B',
  crimson: '#F43F5E',
  emerald: '#10B981',
  cyan: '#38BDF8',
};

function dirToYaw(dir: CardinalDirection): number {
  // Local hero forward is -Z (North).
  switch (dir) {
    case 'N':
      return 0;
    case 'E':
      return -Math.PI / 2;
    case 'S':
      return Math.PI;
    case 'W':
      return Math.PI / 2;
  }
}

/**
 * Determines gate rotation around Y so the archway ALWAYS stands perpendicular to the road/corridor.
 * - rotationY = 0          -> Archway faces North/South (travelers move along Z axis).
 * - rotationY = Math.PI/2  -> Archway faces East/West   (travelers move along X axis).
 */
function resolveDoorRotationY(level: CodingLabLevelDefinition, obj: MazeLevelObject): number {
  const isPassableTile = (tx: number, ty: number) => {
    if (ty < 0 || ty >= level.gridHeight || tx < 0 || tx >= level.gridWidth) return false;
    const t = level.tiles[ty]?.[tx];
    return t === 'path' || t === 'goal' || t === 'bridge';
  };
  const isBarrierTile = (tx: number, ty: number) => {
    if (ty < 0 || ty >= level.gridHeight || tx < 0 || tx >= level.gridWidth) return true;
    const t = level.tiles[ty]?.[tx];
    return t === 'wall' || t === 'void' || t === 'water' || t === 'hazard';
  };

  const ewPassable =
    (isPassableTile(obj.x - 1, obj.y) ? 1 : 0) + (isPassableTile(obj.x + 1, obj.y) ? 1 : 0);
  const nsPassable =
    (isPassableTile(obj.x, obj.y - 1) ? 1 : 0) + (isPassableTile(obj.x, obj.y + 1) ? 1 : 0);

  if (ewPassable > nsPassable) return Math.PI / 2;
  if (nsPassable > ewPassable) return 0;

  const nsBarriers =
    (isBarrierTile(obj.x, obj.y - 1) ? 1 : 0) + (isBarrierTile(obj.x, obj.y + 1) ? 1 : 0);
  const ewBarriers =
    (isBarrierTile(obj.x - 1, obj.y) ? 1 : 0) + (isBarrierTile(obj.x + 1, obj.y) ? 1 : 0);

  if (nsBarriers > ewBarriers) return Math.PI / 2;
  if (ewBarriers > nsBarriers) return 0;

  // Fallback for open courtyards: orient perpendicular to primary approach axis
  const dx = Math.abs(obj.x - level.start.x);
  const dy = Math.abs(obj.y - level.start.y);
  if (dx > dy) return Math.PI / 2;
  if (dy > dx) return 0;
  return level.start.dir === 'E' || level.start.dir === 'W' ? Math.PI / 2 : 0;
}

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
    return (
      renderer.includes('swiftshader') ||
      renderer.includes('llvmpipe') ||
      renderer.includes('software') ||
      (renderer.includes('angle') && renderer.includes('warp'))
    );
  } catch {
    return true;
  }
}

function supportsWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * Configures procedural RoomEnvironment IBL reflections, ACES tone mapping, and horizon-matched fog.
 */
const StudioEnvironmentRig: React.FC<{
  fogColor: string;
  fogNear: number;
  fogFar: number;
  isSoftwareGl: boolean;
  isDark: boolean;
}> = ({ fogColor, fogNear, fogFar, isDark }) => {
  const { gl, scene } = useThree();

  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = isDark ? 1.04 : 1.12;
    gl.outputColorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = isDark ? 0.78 : 1.08;

    return () => {
      scene.environment = null;
      envTarget.dispose();
      roomEnv.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, isDark]);

  return <fog attach="fog" args={[fogColor, fogNear, fogFar]} />;
};

/**
 * Multi-part composite 3D playable hero models with natural bipedal gait & parabolic jump arc.
 * Local forward faces -Z, grounded bottom-center at y = 0.
 */
const PlayableHero3D: React.FC<{
  heroStyle: HeroStyleId;
  targetX: number;
  targetZ: number;
  dir: CardinalDirection;
  isJumping: boolean;
  isColliding: boolean;
  goalReached: boolean;
  stepSeq?: number;
  stepDurationMs?: number;
  continuousWalk?: boolean;
  isBackward?: boolean;
  reducedMotion: boolean;
}> = ({
  heroStyle,
  targetX,
  targetZ,
  dir,
  isJumping,
  isColliding,
  goalReached,
  stepSeq = 0,
  stepDurationMs,
  continuousWalk = false,
  isBackward = false,
  reducedMotion,
}) => {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const shadowRef = useRef<THREE.Mesh>(null);
  const jumpRingRef = useRef<THREE.Mesh>(null);

  // Articulated joints for Explorer Bot
  const leftHipRef = useRef<THREE.Group>(null);
  const rightHipRef = useRef<THREE.Group>(null);
  const leftShoulderRef = useRef<THREE.Group>(null);
  const rightShoulderRef = useRef<THREE.Group>(null);
  const torsoRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);

  // Drone & Rover sub-parts
  const rotorRefs = useRef<(THREE.Mesh | null)[]>([]);
  const wheelRefs = useRef<(THREE.Mesh | null)[]>([]);
  const thrusterRef = useRef<THREE.Mesh>(null);

  // Segment motion state (all pre-allocated scalars — zero GC allocations in useFrame!)
  const initializedPosRef = useRef(false);
  const segStartXRef = useRef(targetX);
  const segStartZRef = useRef(targetZ);
  const segEndXRef = useRef(targetX);
  const segEndZRef = useRef(targetZ);
  const segElapsedRef = useRef(0);
  const segDurationRef = useRef(0.32);
  const segKindRef = useRef<'idle' | 'walk' | 'jump'>('idle');
  const segContinuousRef = useRef(false);
  const segBackwardRef = useRef(false);

  const jumpRingTimerRef = useRef(0);
  const collideTimerRef = useRef(0);
  const walkPhaseRef = useRef(0);
  const gaitBlendRef = useRef(0);

  // Start a new smooth segment whenever destination or step sequence updates
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !initializedPosRef.current) {
      if (root) {
        root.position.set(targetX, 0.25, targetZ);
        root.rotation.y = dirToYaw(dir);
      }
      segStartXRef.current = targetX;
      segStartZRef.current = targetZ;
      segEndXRef.current = targetX;
      segEndZRef.current = targetZ;
      segElapsedRef.current = 0;
      segKindRef.current = 'idle';
      initializedPosRef.current = true;
      return;
    }

    const dist = Math.hypot(targetX - root.position.x, targetZ - root.position.z);

    // Large distance jump (> 3.2 tiles) indicates level change or hard Reset -> place immediately
    if (dist > 3.2) {
      root.position.set(targetX, 0.25, targetZ);
      root.rotation.y = dirToYaw(dir);
      segStartXRef.current = targetX;
      segStartZRef.current = targetZ;
      segEndXRef.current = targetX;
      segEndZRef.current = targetZ;
      segElapsedRef.current = 0;
      segKindRef.current = 'idle';
      gaitBlendRef.current = 0;
      return;
    }

    if (dist > 0.02 || isJumping) {
      segStartXRef.current = root.position.x;
      segStartZRef.current = root.position.z;
      segEndXRef.current = targetX;
      segEndZRef.current = targetZ;
      segElapsedRef.current = 0;
      const defaultDur = isJumping ? 0.56 : 0.32;
      segDurationRef.current = Math.max(
        0.13,
        stepDurationMs ? (stepDurationMs / 1000) * 0.96 : defaultDur
      );
      segKindRef.current = isJumping ? 'jump' : 'walk';
      segContinuousRef.current = Boolean(continuousWalk);
      segBackwardRef.current = Boolean(isBackward);
      if (isJumping) {
        jumpRingTimerRef.current = 1;
      }
    }
  }, [targetX, targetZ, isJumping, isBackward, stepSeq, stepDurationMs, continuousWalk]);

  useEffect(() => {
    if (isColliding) collideTimerRef.current = 1;
  }, [isColliding, stepSeq]);

  useFrame((state, rawDelta) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    const delta = Math.min(rawDelta, 0.05);
    const root = rootRef.current;
    const body = bodyRef.current;
    if (!root || !body) return;

    const prevX = root.position.x;
    const prevZ = root.position.z;

    // 1. Advance segment trajectory cleanly
    let activeU = 1;
    const segKind = segKindRef.current;
    if (segKind !== 'idle') {
      segElapsedRef.current = Math.min(segDurationRef.current, segElapsedRef.current + delta);
      activeU = segDurationRef.current > 0 ? segElapsedRef.current / segDurationRef.current : 1;

      if (segKind === 'walk') {
        // Continuous multi-step momentum keeps walking silky instead of stop-and-go per tile
        const smooth = activeU * activeU * (3 - 2 * activeU);
        const blendFactor = segContinuousRef.current ? 0.14 : 0.62;
        const hProg = THREE.MathUtils.lerp(activeU, smooth, blendFactor);
        root.position.x = THREE.MathUtils.lerp(segStartXRef.current, segEndXRef.current, hProg);
        root.position.z = THREE.MathUtils.lerp(segStartZRef.current, segEndZRef.current, hProg);
      } else {
        // Parabolic jump horizontal timing: gather crouched -> surge forward across obstacle -> plant feet
        let hProg = 0;
        if (activeU < 0.14) {
          hProg = (activeU / 0.14) * 0.05;
        } else if (activeU <= 0.86) {
          const airU = (activeU - 0.14) / 0.72;
          const easeAir = 0.52 * airU + 0.48 * (1 - Math.cos(airU * Math.PI)) * 0.5;
          hProg = 0.05 + 0.92 * easeAir;
        } else {
          const landU = (activeU - 0.86) / 0.14;
          hProg = 0.97 + 0.03 * landU;
        }
        root.position.x = THREE.MathUtils.lerp(segStartXRef.current, segEndXRef.current, hProg);
        root.position.z = THREE.MathUtils.lerp(segStartZRef.current, segEndZRef.current, hProg);
      }

      if (activeU >= 1) {
        root.position.x = segEndXRef.current;
        root.position.z = segEndZRef.current;
        segKindRef.current = 'idle';
      }
    } else {
      // Gentle settle if target drifted marginally
      root.position.x = THREE.MathUtils.damp(root.position.x, targetX, 16, delta);
      root.position.z = THREE.MathUtils.damp(root.position.z, targetZ, 16, delta);
    }

    // Measure actual ground velocity for foot-lock & stride cadence
    const moveDist = Math.hypot(root.position.x - prevX, root.position.z - prevZ);
    const instantSpeed = delta > 0.0001 ? moveDist / delta : 0;
    const isActivelyWalking = segKind === 'walk' || instantSpeed > 0.25;
    gaitBlendRef.current = THREE.MathUtils.damp(
      gaitBlendRef.current,
      segKind === 'jump' ? 0 : isActivelyWalking ? 1 : 0,
      isActivelyWalking ? 18 : 11,
      delta
    );
    const gait = gaitBlendRef.current;

    // Advance walk phase in lockstep with traveled tile distance (~1.25 full gait cycles per tile)
    const travelSign = segBackwardRef.current ? -1 : 1;
    if (!reducedMotion && segKind !== 'jump') {
      walkPhaseRef.current += moveDist * Math.PI * 2.2 * travelSign;
    }
    const walkSin = Math.sin(walkPhaseRef.current);
    const walkCos = Math.cos(walkPhaseRef.current);

    // 2. Smooth shortest-angle yaw interpolation
    const rotLambda = reducedMotion ? 24 : 13;
    const targetYaw = dirToYaw(dir);
    let yawDiff = targetYaw - root.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    root.rotation.y += yawDiff * (1 - Math.exp(-rotLambda * delta));

    // 3. Vertical height, squash/stretch, & pitch kinematics
    const t = state.clock.elapsedTime;
    let yOffset = 0;
    let scaleY = 1;
    let scaleXZ = 1;
    let pitch = 0;
    let roll = 0;

    if (segKind === 'jump' && !reducedMotion) {
      if (activeU < 0.14) {
        // Anticipation crouch before launch
        const prep = activeU / 0.14;
        const crouch = Math.sin(prep * Math.PI * 0.5);
        scaleY = 1 - 0.18 * crouch;
        scaleXZ = 1 + 0.09 * crouch;
        pitch = -0.14 * crouch;
      } else if (activeU <= 0.86) {
        // High ballistic parabolic arc
        const airU = (activeU - 0.14) / 0.72;
        const arc = 4 * airU * (1 - airU);
        yOffset = arc * 1.15;
        // Slight vertical elongation when launching/descending rapidly
        const verticalSlope = Math.abs(1 - 2 * airU);
        scaleY = 1 + 0.09 * verticalSlope;
        scaleXZ = 1 - 0.045 * verticalSlope;
        // Nose pitches up on takeoff, levels at peak, tilts forward into landing
        pitch = -0.26 * (1 - 2 * airU) + 0.12;
      } else {
        // Soft cushioned landing compression
        const land = (activeU - 0.86) / 0.14;
        const impact = Math.sin(land * Math.PI);
        scaleY = 1 - 0.16 * impact;
        scaleXZ = 1 + 0.08 * impact;
        pitch = 0.14 * impact;
      }
    } else if (!reducedMotion) {
      if (heroStyle === 'hover_drone') {
        yOffset += 0.24 + Math.sin(t * 3.4) * 0.055 + gait * 0.045;
        pitch = gait * 0.26 * travelSign;
      } else if (goalReached) {
        yOffset += Math.abs(Math.sin(t * 6.0)) * 0.24;
        scaleY = 1 + Math.sin(t * 12) * 0.04;
      } else if (heroStyle === 'explorer_bot') {
        const strideBob = Math.abs(walkCos) * 0.058 * gait;
        const idleBreath = Math.sin(t * 2.8) * 0.014 * (1 - gait);
        yOffset += strideBob + idleBreath;
        pitch = gait * 0.13 * travelSign;
      } else {
        // Solar Rover suspension rumble, acceleration pitch, and tire bounce
        const suspensionBounce = Math.abs(walkSin) * 0.024 * gait + Math.sin(t * 2.6) * 0.008;
        yOffset += suspensionBounce;
        pitch = gait * 0.095 * travelSign;
      }
    } else if (heroStyle === 'hover_drone') {
      yOffset = 0.22;
    }

    // Apply Squash & Stretch + Height + Pitch/Roll
    body.position.y = yOffset;
    body.scale.set(
      THREE.MathUtils.damp(body.scale.x, scaleXZ, 18, delta),
      THREE.MathUtils.damp(body.scale.y, scaleY, 18, delta),
      THREE.MathUtils.damp(body.scale.z, scaleXZ, 18, delta)
    );
    body.rotation.x = THREE.MathUtils.damp(body.rotation.x, pitch, 14, delta);

    if (collideTimerRef.current > 0) {
      collideTimerRef.current = Math.max(0, collideTimerRef.current - delta * 3.5);
      roll = Math.sin(collideTimerRef.current * Math.PI * 4) * 0.24;
      body.rotation.z = roll;
    } else {
      const bankGain = heroStyle === 'hover_drone' ? 0.36 : heroStyle === 'autonomous_rover' ? 0.18 : 0.26;
      const turnBank = !reducedMotion ? THREE.MathUtils.clamp(-yawDiff * bankGain, -0.32, 0.32) : 0;
      const strideSway =
        !reducedMotion && heroStyle === 'explorer_bot' && segKind !== 'jump'
          ? walkCos * 0.045 * gait
          : 0;
      body.rotation.z = THREE.MathUtils.damp(body.rotation.z, turnBank + strideSway, 12, delta);
    }

    // 4. Dynamic Ground Shadow & Jump Shock Ring
    if (shadowRef.current) {
      const alt = Math.max(0, yOffset);
      const s = 1 / (1 + alt * 0.72);
      shadowRef.current.scale.set(s, s, 1);
      const mat = shadowRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.clamp(0.32 / (1 + alt * 0.85), 0.08, 0.34);
    }
    if (jumpRingRef.current) {
      if (jumpRingTimerRef.current > 0) {
        jumpRingTimerRef.current = Math.max(0, jumpRingTimerRef.current - delta * 2.2);
        const prog = 1 - jumpRingTimerRef.current;
        const ringScale = 0.5 + prog * 1.45;
        jumpRingRef.current.visible = true;
        jumpRingRef.current.scale.set(ringScale, ringScale, 1);
        (jumpRingRef.current.material as THREE.MeshBasicMaterial).opacity =
          (1 - prog) * 0.65;
      } else {
        jumpRingRef.current.visible = false;
      }
    }

    // 5. Articulated Bipedal Limbs & Upper Body for Explorer Bot
    if (heroStyle === 'explorer_bot') {
      const isJumpPose = segKind === 'jump' && !reducedMotion;
      const inAir = isJumpPose && activeU >= 0.14 && activeU <= 0.86;
      const crouching = isJumpPose && (activeU < 0.14 || activeU > 0.86);

      const targetLeftHipX = inAir
        ? 0.62
        : crouching
          ? 0.34
          : walkSin * 0.68 * gait;
      const targetRightHipX = inAir
        ? -0.48
        : crouching
          ? 0.34
          : -walkSin * 0.68 * gait;

      const targetLeftArmX = inAir
        ? -1.15
        : crouching
          ? 0.65
          : -walkSin * 0.58 * gait;
      const targetRightArmX = inAir
        ? -1.15
        : crouching
          ? 0.65
          : walkSin * 0.58 * gait;

      if (leftHipRef.current && rightHipRef.current) {
        leftHipRef.current.rotation.x = THREE.MathUtils.damp(
          leftHipRef.current.rotation.x,
          targetLeftHipX,
          18,
          delta
        );
        rightHipRef.current.rotation.x = THREE.MathUtils.damp(
          rightHipRef.current.rotation.x,
          targetRightHipX,
          18,
          delta
        );
      }

      if (leftShoulderRef.current && rightShoulderRef.current) {
        leftShoulderRef.current.rotation.x = THREE.MathUtils.damp(
          leftShoulderRef.current.rotation.x,
          targetLeftArmX,
          16,
          delta
        );
        rightShoulderRef.current.rotation.x = THREE.MathUtils.damp(
          rightShoulderRef.current.rotation.x,
          targetRightArmX,
          16,
          delta
        );
        const armFlare = inAir ? 0.42 : 0.12;
        leftShoulderRef.current.rotation.z = THREE.MathUtils.damp(
          leftShoulderRef.current.rotation.z,
          armFlare,
          14,
          delta
        );
        rightShoulderRef.current.rotation.z = THREE.MathUtils.damp(
          rightShoulderRef.current.rotation.z,
          -armFlare,
          14,
          delta
        );
      }

      if (torsoRef.current) {
        const torsoTwist = !reducedMotion && !isJumpPose ? -walkSin * 0.08 * gait : 0;
        torsoRef.current.rotation.y = THREE.MathUtils.damp(
          torsoRef.current.rotation.y,
          torsoTwist,
          14,
          delta
        );
      }

      if (headRef.current) {
        const headTurn = !reducedMotion ? THREE.MathUtils.clamp(yawDiff * 0.35, -0.28, 0.28) : 0;
        const headTilt = !reducedMotion ? Math.sin(t * 2.2) * 0.03 * (1 - gait * 0.5) : 0;
        headRef.current.rotation.y = THREE.MathUtils.damp(headRef.current.rotation.y, headTurn, 12, delta);
        headRef.current.rotation.z = THREE.MathUtils.damp(headRef.current.rotation.z, headTilt, 10, delta);
      }
    }

    // 6. Rotors, Wheels & Drone Thruster
    if (!reducedMotion) {
      const boostFactor = segKind === 'jump' ? 1.85 : 1;
      for (const r of rotorRefs.current) {
        if (r) r.rotation.y += delta * (18 + gait * 14) * boostFactor;
      }
      if (gait > 0.02 || segKind === 'jump') {
        const wheelSpinDir = segKind === 'jump' ? -1 : -travelSign;
        for (const w of wheelRefs.current) {
          if (w) w.rotation.x += wheelSpinDir * delta * (9.5 + gait * 16) * boostFactor;
        }
      }
      if (thrusterRef.current) {
        const thrustScale = segKind === 'jump' ? 1.48 : 0.95 + gait * 0.28 + Math.sin(t * 16) * 0.08;
        thrusterRef.current.scale.set(thrustScale, thrustScale, thrustScale);
      }
    }
  });

  const heroPbr = useMemo(
    () => ({
      ceramic: getCachedPbrMaps('ceramic_panel', 2, 2, 4),
      metal: getCachedPbrMaps('brushed_metal', 2, 2, 4),
      carbon: getCachedPbrMaps('carbon_weave', 3, 3, 4),
      rubber: getCachedPbrMaps('rubber_tread', 2, 2, 4),
      solar: getCachedPbrMaps('solar_cells', 2, 2, 4),
      contactShadow: getContactShadowTexture(),
    }),
    []
  );

  return (
    <group ref={rootRef} position={[targetX, 0.25, targetZ]}>
      {/* Soft radial ambient occlusion contact shadow (scales dynamically with altitude) */}
      <mesh ref={shadowRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <planeGeometry args={[0.82, 0.82]} />
        <meshBasicMaterial
          map={heroPbr.contactShadow ?? undefined}
          color="#0F172A"
          transparent
          opacity={0.55}
          depthWrite={false}
        />
      </mesh>

      {/* Jump Pulse Shockwave Ring */}
      <mesh
        ref={jumpRingRef}
        visible={false}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.022, 0]}
      >
        <ringGeometry args={[0.24, 0.34, 24]} />
        <meshBasicMaterial color="#38BDF8" transparent opacity={0.6} depthWrite={false} />
      </mesh>

      <group ref={bodyRef}>
        {heroStyle === 'explorer_bot' && (
          <group>
            {/* Hip-Pivoted Left Leg + Knee + Sculpted Magnetic Boot */}
            <group ref={leftHipRef} position={[-0.115, 0.24, 0]}>
              <mesh position={[0, -0.075, 0]} castShadow>
                <capsuleGeometry args={[0.044, 0.1, 10, 14]} />
                <meshPhysicalMaterial
                  color="#475569"
                  map={heroPbr.metal?.map}
                  bumpMap={heroPbr.metal?.bumpMap}
                  bumpScale={0.008}
                  roughness={0.28}
                  metalness={0.82}
                />
              </mesh>
              <mesh position={[0, -0.175, -0.032]} scale={[1.05, 0.72, 1.48]} castShadow>
                <sphereGeometry args={[0.072, 18, 14]} />
                <meshPhysicalMaterial
                  color="#1E293B"
                  bumpMap={heroPbr.rubber?.bumpMap}
                  bumpScale={0.01}
                  roughness={0.42}
                  metalness={0.32}
                  clearcoat={0.5}
                />
              </mesh>
              <mesh position={[0, -0.21, -0.032]} scale={[1.1, 0.26, 1.54]}>
                <sphereGeometry args={[0.072, 16, 12]} />
                <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.85} />
              </mesh>
            </group>

            {/* Hip-Pivoted Right Leg + Knee + Sculpted Magnetic Boot */}
            <group ref={rightHipRef} position={[0.115, 0.24, 0]}>
              <mesh position={[0, -0.075, 0]} castShadow>
                <capsuleGeometry args={[0.044, 0.1, 10, 14]} />
                <meshPhysicalMaterial
                  color="#475569"
                  map={heroPbr.metal?.map}
                  bumpMap={heroPbr.metal?.bumpMap}
                  bumpScale={0.008}
                  roughness={0.28}
                  metalness={0.82}
                />
              </mesh>
              <mesh position={[0, -0.175, -0.032]} scale={[1.05, 0.72, 1.48]} castShadow>
                <sphereGeometry args={[0.072, 18, 14]} />
                <meshPhysicalMaterial
                  color="#1E293B"
                  bumpMap={heroPbr.rubber?.bumpMap}
                  bumpScale={0.01}
                  roughness={0.42}
                  metalness={0.32}
                  clearcoat={0.5}
                />
              </mesh>
              <mesh position={[0, -0.21, -0.032]} scale={[1.1, 0.26, 1.54]}>
                <sphereGeometry args={[0.072, 16, 12]} />
                <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.85} />
              </mesh>
            </group>

            {/* Upper Torso + Shoulders + Head Group */}
            <group ref={torsoRef} position={[0, 0.26, 0]}>
              <mesh position={[0, 0.01, 0]} castShadow>
                <cylinderGeometry args={[0.165, 0.145, 0.08, 22]} />
                <meshPhysicalMaterial color="#334155" roughness={0.32} metalness={0.8} />
              </mesh>
              <mesh position={[0, 0.17, 0]} castShadow receiveShadow>
                <cylinderGeometry args={[0.195, 0.225, 0.28, 28]} />
                <meshPhysicalMaterial
                  color="#F8FAFC"
                  map={heroPbr.ceramic?.map}
                  bumpMap={heroPbr.ceramic?.bumpMap}
                  bumpScale={0.008}
                  roughness={0.18}
                  metalness={0.1}
                  clearcoat={0.94}
                  clearcoatRoughness={0.07}
                />
              </mesh>
              <mesh position={[0, 0.17, 0]}>
                <cylinderGeometry args={[0.212, 0.212, 0.088, 28]} />
                <meshPhysicalMaterial
                  color="#0284C7"
                  roughness={0.22}
                  metalness={0.45}
                  clearcoat={0.85}
                />
              </mesh>
              {/* Twin-nozzle carbon jetpack (+Z back) */}
              <mesh position={[0, 0.17, 0.2]} castShadow>
                <boxGeometry args={[0.24, 0.22, 0.11]} />
                <meshPhysicalMaterial
                  color="#334155"
                  map={heroPbr.carbon?.map}
                  bumpMap={heroPbr.carbon?.bumpMap}
                  bumpScale={0.008}
                  roughness={0.34}
                  metalness={0.68}
                />
              </mesh>

              {/* Shoulder-Pivoted Left Arm */}
              <group ref={leftShoulderRef} position={[-0.255, 0.24, 0]} rotation={[0, 0, 0.12]}>
                <mesh position={[0, -0.01, 0]}>
                  <sphereGeometry args={[0.056, 16, 14]} />
                  <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.55} clearcoat={0.8} />
                </mesh>
                <mesh position={[0, -0.12, -0.02]} castShadow>
                  <capsuleGeometry args={[0.046, 0.145, 8, 14]} />
                  <meshPhysicalMaterial
                    color="#F1F5F9"
                    map={heroPbr.ceramic?.map}
                    roughness={0.22}
                    metalness={0.12}
                    clearcoat={0.88}
                  />
                </mesh>
              </group>

              {/* Shoulder-Pivoted Right Arm */}
              <group ref={rightShoulderRef} position={[0.255, 0.24, 0]} rotation={[0, 0, -0.12]}>
                <mesh position={[0, -0.01, 0]}>
                  <sphereGeometry args={[0.056, 16, 14]} />
                  <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.55} clearcoat={0.8} />
                </mesh>
                <mesh position={[0, -0.12, -0.02]} castShadow>
                  <capsuleGeometry args={[0.046, 0.145, 8, 14]} />
                  <meshPhysicalMaterial
                    color="#F1F5F9"
                    map={heroPbr.ceramic?.map}
                    roughness={0.22}
                    metalness={0.12}
                    clearcoat={0.88}
                  />
                </mesh>
              </group>

              {/* Sculpted Ceramic Helmet + Curved Glass Visor facing -Z */}
              <group ref={headRef} position={[0, 0.45, 0]}>
                <mesh scale={[1.12, 0.88, 0.98]} castShadow>
                  <sphereGeometry args={[0.2, 28, 22]} />
                  <meshPhysicalMaterial
                    color="#FFFFFF"
                    map={heroPbr.ceramic?.map}
                    bumpMap={heroPbr.ceramic?.bumpMap}
                    bumpScale={0.006}
                    roughness={0.16}
                    metalness={0.08}
                    clearcoat={0.96}
                    clearcoatRoughness={0.06}
                  />
                </mesh>
                <mesh position={[0, 0.004, -0.146]} scale={[1.26, 0.62, 0.54]}>
                  <sphereGeometry args={[0.122, 22, 18]} />
                  <meshPhysicalMaterial
                    color="#0B1222"
                    roughness={0.04}
                    metalness={0.55}
                    clearcoat={1.0}
                    clearcoatRoughness={0.02}
                  />
                </mesh>
                <mesh position={[-0.068, 0.012, -0.21]}>
                  <sphereGeometry args={[0.032, 14, 14]} />
                  <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={1.85} />
                </mesh>
                <mesh position={[0.068, 0.012, -0.21]}>
                  <sphereGeometry args={[0.032, 14, 14]} />
                  <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={1.85} />
                </mesh>
                <mesh position={[0, 0.21, 0]}>
                  <cylinderGeometry args={[0.012, 0.018, 0.12, 12]} />
                  <meshPhysicalMaterial color="#94A3B8" roughness={0.22} metalness={0.9} />
                </mesh>
                <mesh position={[0, 0.285, 0]}>
                  <sphereGeometry args={[0.038, 14, 14]} />
                  <meshPhysicalMaterial
                    color="#7DD3FC"
                    emissive="#38BDF8"
                    emissiveIntensity={1.6}
                    roughness={0.08}
                    clearcoat={1.0}
                  />
                </mesh>
              </group>
            </group>
          </group>
        )}

        {heroStyle === 'autonomous_rover' && (
          <group>
            {/* 4 Ribbed Off-Road Rubber Tires + Machined Alloy Hubs */}
            {[
              [-0.24, 0.12, -0.18],
              [0.24, 0.12, -0.18],
              [-0.24, 0.12, 0.18],
              [0.24, 0.12, 0.18],
            ].map((pos, idx) => (
              <mesh
                key={idx}
                ref={(el) => {
                  wheelRefs.current[idx] = el;
                }}
                position={pos as [number, number, number]}
                rotation={[0, 0, Math.PI / 2]}
                castShadow
              >
                <cylinderGeometry args={[0.115, 0.115, 0.095, 22]} />
                <meshPhysicalMaterial
                  color="#1E293B"
                  map={heroPbr.rubber?.map}
                  bumpMap={heroPbr.rubber?.bumpMap}
                  bumpScale={0.025}
                  roughnessMap={heroPbr.rubber?.roughnessMap}
                  roughness={0.86}
                  metalness={0.1}
                />
              </mesh>
            ))}
            <mesh position={[0, 0.23, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.42, 0.18, 0.54]} />
              <meshPhysicalMaterial
                color="#F59E0B"
                bumpMap={heroPbr.ceramic?.bumpMap}
                bumpScale={0.008}
                roughness={0.24}
                metalness={0.26}
                clearcoat={0.88}
                clearcoatRoughness={0.1}
              />
            </mesh>
            <mesh position={[0, 0.21, -0.28]}>
              <boxGeometry args={[0.4, 0.08, 0.04]} />
              <meshPhysicalMaterial color="#0284C7" roughness={0.24} metalness={0.42} clearcoat={0.85} />
            </mesh>
            <mesh position={[-0.12, 0.26, -0.285]}>
              <sphereGeometry args={[0.038, 12, 12]} />
              <meshPhysicalMaterial color="#FEF9C3" emissive="#FDE047" emissiveIntensity={1.6} clearcoat={1} />
            </mesh>
            <mesh position={[0.12, 0.26, -0.285]}>
              <sphereGeometry args={[0.038, 12, 12]} />
              <meshPhysicalMaterial color="#FEF9C3" emissive="#FDE047" emissiveIntensity={1.6} clearcoat={1} />
            </mesh>
            <mesh position={[0, 0.345, 0.06]} castShadow>
              <boxGeometry args={[0.37, 0.036, 0.35]} />
              <meshPhysicalMaterial
                color="#1E3A8A"
                map={heroPbr.solar?.map}
                bumpMap={heroPbr.solar?.bumpMap}
                bumpScale={0.008}
                roughness={0.14}
                metalness={0.55}
                clearcoat={1.0}
              />
            </mesh>
            <mesh position={[0, 0.49, -0.14]} castShadow>
              <cylinderGeometry args={[0.03, 0.04, 0.26, 14]} />
              <meshPhysicalMaterial color="#CBD5E1" map={heroPbr.metal?.map} roughness={0.22} metalness={0.88} />
            </mesh>
            <mesh position={[0, 0.63, -0.16]} castShadow>
              <boxGeometry args={[0.25, 0.12, 0.14]} />
              <meshPhysicalMaterial color="#F8FAFC" map={heroPbr.ceramic?.map} roughness={0.18} clearcoat={0.92} />
            </mesh>
            <mesh position={[-0.064, 0.63, -0.235]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.032, 0.032, 0.03, 14]} />
              <meshPhysicalMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.65} clearcoat={1} />
            </mesh>
            <mesh position={[0.064, 0.63, -0.235]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.032, 0.032, 0.03, 14]} />
              <meshPhysicalMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.65} clearcoat={1} />
            </mesh>
          </group>
        )}

        {heroStyle === 'hover_drone' && (
          <group>
            <mesh position={[0, 0.28, 0]} scale={[1.08, 0.92, 1.12]} castShadow>
              <sphereGeometry args={[0.215, 26, 22]} />
              <meshPhysicalMaterial
                color="#F8FAFC"
                map={heroPbr.ceramic?.map}
                bumpMap={heroPbr.ceramic?.bumpMap}
                bumpScale={0.006}
                roughness={0.16}
                metalness={0.1}
                clearcoat={0.96}
              />
            </mesh>
            <mesh position={[0, 0.28, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.23, 0.028, 14, 32]} />
              <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.62} clearcoat={0.85} />
            </mesh>
            <mesh position={[0, 0.3, -0.21]}>
              <sphereGeometry args={[0.072, 18, 16]} />
              <meshPhysicalMaterial
                color="#22D3EE"
                emissive="#06B6D4"
                emissiveIntensity={1.75}
                roughness={0.04}
                clearcoat={1}
              />
            </mesh>
            {[
              [-0.27, 0.35, -0.25],
              [0.27, 0.35, -0.25],
              [-0.27, 0.35, 0.25],
              [0.27, 0.35, 0.25],
            ].map((pos, idx) => (
              <group key={idx} position={pos as [number, number, number]}>
                <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
                  <torusGeometry args={[0.11, 0.015, 10, 22]} />
                  <meshPhysicalMaterial color="#334155" roughness={0.28} metalness={0.82} />
                </mesh>
                <mesh position={[0, -0.025, 0]} castShadow>
                  <cylinderGeometry args={[0.036, 0.04, 0.07, 12]} />
                  <meshPhysicalMaterial color="#1E293B" map={heroPbr.carbon?.map} roughness={0.34} metalness={0.72} />
                </mesh>
                <mesh
                  ref={(el) => {
                    rotorRefs.current[idx] = el;
                  }}
                  position={[0, 0.02, 0]}
                >
                  <boxGeometry args={[0.2, 0.012, 0.034]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.65} />
                </mesh>
              </group>
            ))}
            <mesh ref={thrusterRef} position={[0, 0.07, 0]}>
              <coneGeometry args={[0.095, 0.14, 14]} />
              <meshStandardMaterial
                color="#38BDF8"
                emissive="#38BDF8"
                emissiveIntensity={1.6}
                transparent
                opacity={0.75}
              />
            </mesh>
          </group>
        )}
      </group>
    </group>
  );
};

/**
 * Animated collectible / interactive props (gems, keys, oriented gates/doors, switches, crates, batteries).
 */
const LevelObject3D: React.FC<{
  obj: MazeLevelObject;
  doorRotationY: number;
  offsetX: number;
  offsetZ: number;
  isCollected: boolean;
  isDoorOpen: boolean;
  isSwitchActive: boolean;
  reducedMotion: boolean;
  isVoxelStyle?: boolean;
}> = ({
  obj,
  doorRotationY,
  offsetX,
  offsetZ,
  isCollected,
  isDoorOpen,
  isSwitchActive,
  reducedMotion,
  isVoxelStyle = false,
}) => {
  const spinRef = useRef<THREE.Group>(null);
  const doorLeftRef = useRef<THREE.Mesh>(null);
  const doorRightRef = useRef<THREE.Mesh>(null);

  useFrame((state, rawDelta) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    const delta = Math.min(rawDelta, 0.05);
    if (spinRef.current && !reducedMotion) {
      spinRef.current.rotation.y += delta * 1.8;
      spinRef.current.position.y = 0.56 + Math.sin(state.clock.elapsedTime * 3 + obj.x) * 0.07;
    }
    if (doorLeftRef.current && doorRightRef.current) {
      // Smoothly slide gate leaves neatly inside the side pillars when unlocked
      const targetPos = isDoorOpen ? 0.36 : 0.19;
      const targetScaleX = isDoorOpen ? 0.16 : 1.0;
      doorLeftRef.current.position.x = THREE.MathUtils.damp(
        doorLeftRef.current.position.x,
        -targetPos,
        12,
        delta
      );
      doorRightRef.current.position.x = THREE.MathUtils.damp(
        doorRightRef.current.position.x,
        targetPos,
        12,
        delta
      );
      doorLeftRef.current.scale.x = THREE.MathUtils.damp(
        doorLeftRef.current.scale.x,
        targetScaleX,
        12,
        delta
      );
      doorRightRef.current.scale.x = THREE.MathUtils.damp(
        doorRightRef.current.scale.x,
        targetScaleX,
        12,
        delta
      );
    }
  });

  if (isCollected && (obj.type === 'gem' || obj.type === 'key' || obj.type === 'battery')) {
    return null;
  }

  const wx = obj.x - offsetX;
  const wz = obj.y - offsetZ;

  if (obj.type === 'gem') {
    const color = OBJECT_COLOR_MAP[obj.color || 'cyan'] || '#38BDF8';
    if (isVoxelStyle) {
      return (
        <group ref={spinRef} position={[wx, 0.56, wz]}>
          <mesh castShadow>
            <boxGeometry args={[0.24, 0.24, 0.24]} />
            <meshLambertMaterial color={color} emissive={color} emissiveIntensity={0.48} />
          </mesh>
          <mesh castShadow>
            <boxGeometry args={[0.14, 0.4, 0.14]} />
            <meshLambertMaterial color={color} emissive={color} emissiveIntensity={0.62} />
          </mesh>
          <mesh>
            <boxGeometry args={[0.32, 0.12, 0.12]} />
            <meshLambertMaterial color="#FFFFFF" emissive={color} emissiveIntensity={0.55} />
          </mesh>
        </group>
      );
    }
    return (
      <group ref={spinRef} position={[wx, 0.56, wz]}>
        <mesh castShadow>
          <octahedronGeometry args={[0.24, 0]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.55}
            roughness={0.14}
            metalness={0.35}
          />
        </mesh>
      </group>
    );
  }

  if (obj.type === 'battery') {
    if (isVoxelStyle) {
      return (
        <group ref={spinRef} position={[wx, 0.54, wz]}>
          <mesh castShadow>
            <boxGeometry args={[0.24, 0.34, 0.24]} />
            <meshLambertMaterial color="#334155" />
          </mesh>
          <mesh>
            <boxGeometry args={[0.26, 0.16, 0.26]} />
            <meshLambertMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.7} />
          </mesh>
          <mesh position={[0, 0.2, 0]}>
            <boxGeometry args={[0.12, 0.06, 0.12]} />
            <meshLambertMaterial color="#F8FAFC" />
          </mesh>
        </group>
      );
    }
    return (
      <group ref={spinRef} position={[wx, 0.54, wz]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.14, 0.14, 0.34, 12]} />
          <meshStandardMaterial
            color="#0EA5E9"
            emissive="#38BDF8"
            emissiveIntensity={0.55}
            roughness={0.2}
            metalness={0.5}
          />
        </mesh>
        <mesh position={[0, 0.2, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 0.06, 10]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.3} metalness={0.6} />
        </mesh>
      </group>
    );
  }

  if (obj.type === 'key') {
    const keyColor = OBJECT_COLOR_MAP[obj.color || 'gold'] || '#FBBF24';
    if (isVoxelStyle) {
      return (
        <group ref={spinRef} position={[wx, 0.58, wz]}>
          {/* Pixel-blocky hollow square key bow */}
          <mesh position={[0, 0.2, 0]} castShadow>
            <boxGeometry args={[0.22, 0.06, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.45} />
          </mesh>
          <mesh position={[0, 0.04, 0]} castShadow>
            <boxGeometry args={[0.22, 0.06, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.45} />
          </mesh>
          <mesh position={[-0.08, 0.12, 0]} castShadow>
            <boxGeometry args={[0.06, 0.14, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.45} />
          </mesh>
          <mesh position={[0.08, 0.12, 0]} castShadow>
            <boxGeometry args={[0.06, 0.14, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.45} />
          </mesh>
          {/* Blocky shaft & stepped teeth */}
          <mesh position={[0, -0.1, 0]} castShadow>
            <boxGeometry args={[0.07, 0.24, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[0.07, -0.17, 0]}>
            <boxGeometry args={[0.1, 0.06, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[0.06, -0.09, 0]}>
            <boxGeometry args={[0.07, 0.05, 0.07]} />
            <meshLambertMaterial color={keyColor} emissive={keyColor} emissiveIntensity={0.35} />
          </mesh>
        </group>
      );
    }
    return (
      <group ref={spinRef} position={[wx, 0.58, wz]}>
        <mesh position={[0, 0.1, 0]} castShadow>
          <torusGeometry args={[0.12, 0.04, 10, 18]} />
          <meshStandardMaterial
            color={keyColor}
            emissive={keyColor}
            emissiveIntensity={0.55}
            roughness={0.2}
            metalness={0.85}
          />
        </mesh>
        <mesh position={[0, -0.1, 0]} castShadow>
          <boxGeometry args={[0.06, 0.26, 0.05]} />
          <meshStandardMaterial color={keyColor} roughness={0.2} metalness={0.85} />
        </mesh>
        <mesh position={[0.07, -0.17, 0]}>
          <boxGeometry args={[0.1, 0.05, 0.05]} />
          <meshStandardMaterial color={keyColor} roughness={0.2} metalness={0.85} />
        </mesh>
      </group>
    );
  }

  if (obj.type === 'door') {
    const lockHex = isDoorOpen
      ? '#10B981'
      : OBJECT_COLOR_MAP[obj.color || 'gold'] || '#B91C1C';
    if (isVoxelStyle) {
      return (
        <group position={[wx, 0.25, wz]} rotation={[0, doorRotationY, 0]}>
          {/* Stepped voxel stone threshold */}
          <mesh position={[0, 0.03, 0]} receiveShadow>
            <boxGeometry args={[0.96, 0.06, 0.28]} />
            <meshLambertMaterial color={isDoorOpen ? '#0F766E' : '#3A3F4B'} />
          </mesh>
          {/* Chunky voxel left & right pillars */}
          <mesh position={[-0.42, 0.48, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.16, 0.96, 0.28]} />
            <meshLambertMaterial color="#525B6B" />
          </mesh>
          <mesh position={[0.42, 0.48, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.16, 0.96, 0.28]} />
            <meshLambertMaterial color="#525B6B" />
          </mesh>
          {/* Stepped stone lintel block */}
          <mesh position={[0, 0.94, 0]} castShadow>
            <boxGeometry args={[1.0, 0.16, 0.32]} />
            <meshLambertMaterial color="#3A3F4B" />
          </mesh>
          {/* Pixel-blocky lock status lamp */}
          <mesh position={[0, 0.94, 0]}>
            <boxGeometry args={[0.48, 0.08, 0.34]} />
            <meshBasicMaterial color={lockHex} />
          </mesh>
          {/* Sliding blocky timber/iron gate leaves */}
          <mesh ref={doorLeftRef} position={[-0.19, 0.44, 0]} castShadow>
            <boxGeometry args={[0.36, 0.82, 0.14]} />
            <meshLambertMaterial color="#8A5A44" />
          </mesh>
          <mesh ref={doorRightRef} position={[0.19, 0.44, 0]} castShadow>
            <boxGeometry args={[0.36, 0.82, 0.14]} />
            <meshLambertMaterial color="#8A5A44" />
          </mesh>
        </group>
      );
    }
    return (
      <group position={[wx, 0.25, wz]} rotation={[0, doorRotationY, 0]}>
        {/* Threshold base strip perpendicular across road */}
        <mesh position={[0, 0.018, 0]} receiveShadow>
          <boxGeometry args={[0.92, 0.032, 0.22]} />
          <meshStandardMaterial
            color={isDoorOpen ? '#065F46' : '#1E293B'}
            roughness={0.45}
            metalness={0.5}
          />
        </mesh>
        {/* Outer left & right pillars */}
        <mesh position={[-0.43, 0.48, 0]} castShadow>
          <boxGeometry args={[0.11, 0.94, 0.24]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.62} />
        </mesh>
        <mesh position={[0.43, 0.48, 0]} castShadow>
          <boxGeometry args={[0.11, 0.94, 0.24]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.62} />
        </mesh>
        {/* Top archway lintel */}
        <mesh position={[0, 0.92, 0]} castShadow>
          <boxGeometry args={[0.98, 0.13, 0.26]} />
          <meshStandardMaterial color="#1E293B" roughness={0.35} metalness={0.68} />
        </mesh>
        {/* Color-coded security light bar (faces both ways along the road) */}
        <mesh position={[0, 0.92, 0]}>
          <boxGeometry args={[0.56, 0.06, 0.285]} />
          <meshStandardMaterial
            color={lockHex}
            emissive={lockHex}
            emissiveIntensity={isDoorOpen ? 1.1 : 0.75}
            roughness={0.2}
          />
        </mesh>
        {/* Sliding energy/steel gate doors */}
        <mesh ref={doorLeftRef} position={[-0.19, 0.43, 0]} castShadow>
          <boxGeometry args={[0.37, 0.82, 0.11]} />
          <meshStandardMaterial color="#64748B" roughness={0.32} metalness={0.68} />
        </mesh>
        <mesh ref={doorRightRef} position={[0.19, 0.43, 0]} castShadow>
          <boxGeometry args={[0.37, 0.82, 0.11]} />
          <meshStandardMaterial color="#64748B" roughness={0.32} metalness={0.68} />
        </mesh>
      </group>
    );
  }

  if (obj.type === 'switch') {
    if (isVoxelStyle) {
      return (
        <group position={[wx, 0.25, wz]}>
          <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.66, 0.08, 0.66]} />
            <meshLambertMaterial color="#3A3F4B" />
          </mesh>
          <mesh position={[0, isSwitchActive ? 0.085 : 0.13, 0]} castShadow>
            <boxGeometry args={[0.44, 0.09, 0.44]} />
            <meshLambertMaterial
              color={isSwitchActive ? '#22C55E' : '#F59E0B'}
              emissive={isSwitchActive ? '#22C55E' : '#F59E0B'}
              emissiveIntensity={0.65}
            />
          </mesh>
        </group>
      );
    }
    return (
      <group position={[wx, 0.26, wz]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.32, 0.36, 0.08, 16]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
        </mesh>
        <mesh position={[0, isSwitchActive ? 0.04 : 0.09, 0]}>
          <cylinderGeometry args={[0.22, 0.22, 0.08, 16]} />
          <meshStandardMaterial
            color={isSwitchActive ? '#22C55E' : '#F59E0B'}
            emissive={isSwitchActive ? '#22C55E' : '#F59E0B'}
            emissiveIntensity={0.85}
          />
        </mesh>
      </group>
    );
  }

  // Wooden slatted crate
  if (isVoxelStyle) {
    return (
      <group position={[wx, 0.6, wz]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.72, 0.7, 0.72]} />
          <meshLambertMaterial color="#C99359" />
        </mesh>
        <mesh position={[0, 0.28, 0]}>
          <boxGeometry args={[0.76, 0.1, 0.76]} />
          <meshLambertMaterial color="#7D513C" />
        </mesh>
        <mesh position={[0, -0.28, 0]}>
          <boxGeometry args={[0.76, 0.1, 0.76]} />
          <meshLambertMaterial color="#7D513C" />
        </mesh>
      </group>
    );
  }
  return (
    <group position={[wx, 0.6, wz]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[0.74, 0.7, 0.74]} />
        <meshStandardMaterial color="#D97706" roughness={0.78} metalness={0.05} />
      </mesh>
      <mesh>
        <boxGeometry args={[0.78, 0.12, 0.78]} />
        <meshStandardMaterial color="#92400E" roughness={0.82} metalness={0.05} />
      </mesh>
    </group>
  );
};

/**
 * Animated Goal Portal Beacon
 */
const GoalBeacon3D: React.FC<{
  x: number;
  z: number;
  reached: boolean;
  reducedMotion: boolean;
  isVoxelStyle?: boolean;
}> = ({ x, z, reached, reducedMotion, isVoxelStyle = false }) => {
  const ringRef = useRef<THREE.Mesh>(null);
  const voxelRingRef = useRef<THREE.Group>(null);
  useFrame((_, rawDelta) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    const dt = Math.min(rawDelta, 0.05);
    if (!reducedMotion) {
      if (ringRef.current) {
        ringRef.current.rotation.z += dt * 1.4;
      }
      if (voxelRingRef.current) {
        voxelRingRef.current.rotation.y += dt * 1.3;
      }
    }
  });

  const color = reached ? '#22C55E' : '#F59E0B';

  if (isVoxelStyle) {
    return (
      <group position={[x, 0.25, z]}>
        {/* Blocky chiseled slate goal pad flush on y = 0.25 */}
        <mesh position={[0, 0.04, 0]} receiveShadow>
          <boxGeometry args={[0.8, 0.08, 0.8]} />
          <meshLambertMaterial color="#3A3F4B" />
        </mesh>
        {/* Four glowing voxel corner beacons */}
        {[-0.32, 0.32].map((cx) =>
          [-0.32, 0.32].map((cz) => (
            <mesh key={`${cx}-${cz}`} position={[cx, 0.1, cz]}>
              <boxGeometry args={[0.1, 0.1, 0.1]} />
              <meshBasicMaterial color={color} />
            </mesh>
          ))
        )}
        {/* Rotating square hollow voxel beacon frame */}
        <group ref={voxelRingRef} position={[0, 0.14, 0]}>
          <mesh position={[0, 0, -0.26]}>
            <boxGeometry args={[0.58, 0.07, 0.07]} />
            <meshBasicMaterial color={color} />
          </mesh>
          <mesh position={[0, 0, 0.26]}>
            <boxGeometry args={[0.58, 0.07, 0.07]} />
            <meshBasicMaterial color={color} />
          </mesh>
          <mesh position={[-0.26, 0, 0]}>
            <boxGeometry args={[0.07, 0.07, 0.46]} />
            <meshBasicMaterial color={color} />
          </mesh>
          <mesh position={[0.26, 0, 0]}>
            <boxGeometry args={[0.07, 0.07, 0.46]} />
            <meshBasicMaterial color={color} />
          </mesh>
        </group>
        {/* Square translucent voxel beacon light pillar */}
        <mesh position={[0, 0.54, 0]}>
          <boxGeometry args={[0.38, 0.92, 0.38]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={reached ? 0.34 : 0.18}
            depthWrite={false}
          />
        </mesh>
      </group>
    );
  }

  return (
    <group position={[x, 0.27, z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <cylinderGeometry args={[0.38, 0.42, 0.06, 24]} />
        <meshStandardMaterial color="#1E293B" roughness={0.3} metalness={0.7} />
      </mesh>
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
        <torusGeometry args={[0.3, 0.045, 12, 28]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.3} />
      </mesh>
      <mesh position={[0, 0.48, 0]}>
        <cylinderGeometry args={[0.24, 0.28, 0.9, 20, 1, true]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={reached ? 0.36 : 0.18}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};

/**
 * Camera controller that smoothly transitions between Isometric, Chase, and Top-Down views.
 */
const CameraRig: React.FC<{
  mode: CameraViewMode;
  boardSpan: number;
  heroX: number;
  heroZ: number;
  resetCounter: number;
  orbitEnabled: boolean;
}> = ({ mode, boardSpan, heroX, heroZ, resetCounter, orbitEnabled }) => {
  const controlsRef = useRef<any>(null);
  const { camera } = useThree();

  useEffect(() => {
    const isNarrowMobile = typeof window !== 'undefined' && window.innerWidth < 640;
    const mobileScaleFactor = isNarrowMobile ? 1.48 : 1;
    const dist = Math.max(7.6, boardSpan * 1.44) * mobileScaleFactor;
    if (mode === 'top') {
      // High overhead tilted top-down view: shows the entire maze + hero at once with 3D block depth
      camera.position.set(dist * 0.34, dist * 1.18, dist * 0.62);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0.15, 0);
        controlsRef.current.update();
      }
    } else if (mode === 'isometric') {
      // Wide cinematic 3D adventure camera showcasing the full voxel world & surrounding landmarks
      camera.position.set(dist * 0.84, dist * 0.72, dist * 0.96);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0.25, 0);
        controlsRef.current.update();
      }
    } else if (mode === 'chase') {
      camera.position.set(
        heroX + 2.8 * mobileScaleFactor,
        3.4 * mobileScaleFactor,
        heroZ + 4.1 * mobileScaleFactor
      );
      if (controlsRef.current) {
        controlsRef.current.target.set(heroX, 0.45, heroZ);
        controlsRef.current.update();
      }
    }
  }, [mode, boardSpan, resetCounter, camera]);

  useFrame((_, rawDelta) => {
    if (mode !== 'chase' || !controlsRef.current) return;
    const delta = Math.min(rawDelta, 0.05);
    const mobileScaleFactor = typeof window !== 'undefined' && window.innerWidth < 640 ? 1.48 : 1;
    controlsRef.current.target.x = THREE.MathUtils.damp(controlsRef.current.target.x, heroX, 6, delta);
    controlsRef.current.target.z = THREE.MathUtils.damp(controlsRef.current.target.z, heroZ, 6, delta);
    camera.position.x = THREE.MathUtils.damp(
      camera.position.x,
      heroX + 2.8 * mobileScaleFactor,
      4,
      delta
    );
    camera.position.z = THREE.MathUtils.damp(
      camera.position.z,
      heroZ + 4.1 * mobileScaleFactor,
      4,
      delta
    );
    controlsRef.current.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={orbitEnabled}
      enableDamping
      dampingFactor={0.08}
      minDistance={4}
      maxDistance={42}
      maxPolarAngle={Math.PI / 2.08}
    />
  );
};

/**
 * Interactive 2D Isometric SVG Fallback for headless/WebGL-disabled devices.
 */
const MazeFallback2D: React.FC<{
  level: CodingLabLevelDefinition;
  liveState: SceneLiveState;
  palette: WorldPalette;
  isDark: boolean;
}> = ({ level, liveState, palette, isDark }) => {
  const tileSize = 48;
  const width = level.gridWidth * tileSize + 32;
  const height = level.gridHeight * tileSize + 32;
  const dirArrow: Record<CardinalDirection, string> = { N: '▲', E: '▶', S: '▼', W: '◀' };

  return (
    <div
      className="w-full h-full flex items-center justify-center p-4"
      style={{
        background: isDark
          ? `linear-gradient(180deg, ${palette.nightSkyTop}, ${palette.nightSkyBottom})`
          : `linear-gradient(180deg, ${palette.skyTop}, ${palette.skyBottom})`,
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-full max-h-[420px] drop-shadow-xl"
        aria-label={`2D maze preview for ${level.title}`}
      >
        {level.tiles.map((row, y) =>
          row.map((tile, x) => {
            if (tile === 'void') return null;
            const px = 16 + x * tileSize;
            const py = 16 + y * tileSize;
            const fill =
              tile === 'wall'
                ? palette.wallTop
                : tile === 'water'
                  ? palette.water
                  : tile === 'hazard'
                    ? palette.hazard
                    : tile === 'bridge'
                      ? liveState.bridgesActive
                        ? palette.bridge
                        : palette.water
                      : (x + y) % 2 === 0
                        ? palette.pathTop
                        : palette.pathChecker;
            return (
              <g key={`${x}-${y}`}>
                <rect
                  x={px}
                  y={py}
                  width={tileSize - 3}
                  height={tileSize - 3}
                  rx={8}
                  fill={fill}
                  stroke="#0F172A"
                  strokeOpacity={0.22}
                  strokeWidth={2}
                />
                {tile === 'goal' && (
                  <circle
                    cx={px + tileSize / 2 - 1.5}
                    cy={py + tileSize / 2 - 1.5}
                    r={12}
                    fill="none"
                    stroke={liveState.goalReached ? '#22C55E' : '#F59E0B'}
                    strokeWidth={4}
                  />
                )}
              </g>
            );
          })
        )}

        {level.objects.map((obj) => {
          if (liveState.collectedIds.includes(obj.id)) return null;
          const cx = 16 + obj.x * tileSize + tileSize / 2 - 1.5;
          const cy = 16 + obj.y * tileSize + tileSize / 2 - 1.5;
          if (obj.type === 'door') {
            const rot = resolveDoorRotationY(level, obj);
            const isVerticalBar = Math.abs(rot) > 0.1;
            const gateColor = liveState.openedDoorIds.includes(obj.id)
              ? '#10B981'
              : OBJECT_COLOR_MAP[obj.color || 'gold'] || '#B91C1C';
            return (
              <rect
                key={obj.id}
                x={isVerticalBar ? cx - 5 : cx - 18}
                y={isVerticalBar ? cy - 18 : cy - 5}
                width={isVerticalBar ? 10 : 36}
                height={isVerticalBar ? 36 : 10}
                rx={4}
                fill={gateColor}
                stroke="#FFFFFF"
                strokeWidth={2}
              />
            );
          }
          const color =
            obj.type === 'gem'
              ? '#38BDF8'
              : obj.type === 'key'
                ? '#FBBF24'
                : obj.type === 'switch'
                  ? liveState.activatedSwitchIds.includes(obj.id)
                    ? '#22C55E'
                    : '#F59E0B'
                  : '#D97706';
          return <circle key={obj.id} cx={cx} cy={cy} r={10} fill={color} stroke="#FFFFFF" strokeWidth={2} />;
        })}

        {/* Hero marker */}
        <g
          transform={`translate(${16 + liveState.x * tileSize + tileSize / 2 - 1.5}, ${16 + liveState.y * tileSize + tileSize / 2 - 1.5})`}
        >
          <circle r={15} fill="#B91C1C" stroke="#FFFFFF" strokeWidth={3} />
          <text textAnchor="middle" dominantBaseline="central" fill="#FFFFFF" fontSize="14" fontWeight="700">
            {dirArrow[liveState.dir]}
          </text>
        </g>
      </svg>
    </div>
  );
};

export const MazeScene3D: React.FC<MazeScene3DProps> = ({
  level,
  heroStyle,
  liveState,
  isDark = false,
  cameraMode: controlledCameraMode,
  onCameraModeChange,
  speedMultiplier = 1,
  onToggleSpeed,
  muted = false,
  onToggleMute,
  focusMode = false,
  onToggleFocusMode,
  hideUtilityDock = false,
  mobileScrollSafe = false,
  compact = false,
}) => {
  const [internalCameraMode, setInternalCameraMode] = useState<CameraViewMode>('top');
  const [resetCounter, setResetCounter] = useState(0);
  const [contextLost, setContextLost] = useState(false);
  const [mobileOrbitUnlocked, setMobileOrbitUnlocked] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setIsMobileViewport(window.innerWidth < 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!mobileScrollSafe) {
      setMobileOrbitUnlocked(false);
    }
  }, [mobileScrollSafe]);

  const effectiveScrollSafe = mobileScrollSafe && isMobileViewport && !mobileOrbitUnlocked;
  const cameraMode = controlledCameraMode ?? internalCameraMode;

  const webglAvailable = useMemo(() => supportsWebGL(), []);
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);
  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    []
  );

  const palette = WORLD_PALETTES[level.theme] || WORLD_PALETTES.command_garden;
  const worldTheme3D = getWorldTheme3D(level.theme);
  const offsetX = (level.gridWidth - 1) / 2;
  const offsetZ = (level.gridHeight - 1) / 2;
  const boardSpan = Math.max(level.gridWidth, level.gridHeight);
  const isFlightStage = level.engineType === 'flight';
  const isConstructionStage = level.engineType === 'construction';

  const heroWorldX = liveState.x - offsetX;
  const heroWorldZ = liveState.y - offsetZ;

  const doorRotations = useMemo(() => {
    const map = new Map<string, number>();
    for (const obj of level.objects) {
      if (obj.type === 'door') {
        map.set(obj.id, resolveDoorRotationY(level, obj));
      }
    }
    return map;
  }, [level]);

  const cycleCamera = () => {
    const next: CameraViewMode =
      cameraMode === 'top' ? 'isometric' : cameraMode === 'isometric' ? 'chase' : 'top';
    if (onCameraModeChange) onCameraModeChange(next);
    else setInternalCameraMode(next);
  };

  const isVoxelWorld = Boolean(worldTheme3D.voxelEnabled);
  const activeSkyTop = isFlightStage
    ? '#020617'
    : isVoxelWorld
      ? isDark
        ? worldTheme3D.voxelPalette.skyNightTop
        : worldTheme3D.voxelPalette.skyDayTop
      : isDark
        ? palette.nightSkyTop
        : worldTheme3D.skyBg;
  const activeSkyBottom = isFlightStage
    ? '#0F173A'
    : isVoxelWorld
      ? isDark
        ? worldTheme3D.voxelPalette.skyNightHorizon
        : worldTheme3D.voxelPalette.skyDayHorizon
      : isDark
        ? palette.nightSkyBottom
        : worldTheme3D.fogColor;
  const activeFog = isFlightStage
    ? '#0B1330'
    : isVoxelWorld
      ? isDark
        ? worldTheme3D.voxelPalette.skyNightHorizon
        : worldTheme3D.fogColor
      : isDark
        ? palette.nightFog
        : worldTheme3D.fogColor;

  return (
    <div
      className={`relative w-full h-full min-h-[155px] sm:min-h-[220px] overflow-hidden rounded-2xl border select-none transition-colors ${
        isDark ? 'border-slate-800' : 'border-sky-200/80'
      }`}
      style={{
        background: `linear-gradient(180deg, ${activeSkyTop} 0%, ${activeSkyBottom} 100%)`,
        touchAction: effectiveScrollSafe ? 'pan-y' : 'none',
      }}
    >
      {webglAvailable && !contextLost ? (
        <Canvas
          shadows={!isSoftwareGl}
          dpr={isSoftwareGl ? [1, 1] : [1, 2]}
          style={{ touchAction: effectiveScrollSafe ? 'pan-y' : 'none' }}
          gl={{
            antialias: !isSoftwareGl,
            powerPreference: 'high-performance',
            alpha: true,
          }}
          camera={{ fov: 42, near: 0.1, far: 180, position: [3.2, 10.6, 5.6] }}
          onCreated={({ gl }) => {
            const canvas = gl.domElement;
            const handleLost = (e: Event) => {
              e.preventDefault();
              setContextLost(true);
            };
            const handleRestored = () => {
              setContextLost(false);
            };
            canvas.addEventListener('webglcontextlost', handleLost, false);
            canvas.addEventListener('webglcontextrestored', handleRestored, false);
          }}
        >
          <StudioEnvironmentRig
            fogColor={activeFog}
            fogNear={worldTheme3D.fogNear}
            fogFar={worldTheme3D.fogFar}
            isSoftwareGl={isSoftwareGl}
            isDark={isDark}
          />

          {/* Balanced 3-point warm/cool outdoor & cosmic lighting rig */}
          <hemisphereLight
            args={[
              isFlightStage ? '#93C5FD' : isDark ? '#BAE6FD' : '#FFFFFF',
              worldTheme3D.groundSecondary,
              isDark ? 0.72 : worldTheme3D.ambientIntensity,
            ]}
          />
          <directionalLight
            position={[11, 16, 9]}
            intensity={isDark ? 1.32 : worldTheme3D.keyLightIntensity * 1.1}
            color={isDark ? '#E0F2FE' : worldTheme3D.keyLightColor}
            castShadow={!isSoftwareGl}
            shadow-mapSize-width={2048}
            shadow-mapSize-height={2048}
            shadow-camera-left={-12}
            shadow-camera-right={12}
            shadow-camera-top={12}
            shadow-camera-bottom={-12}
            shadow-bias={-0.0004}
            shadow-normalBias={0.02}
          />
          <directionalLight
            position={[-9, 8, -8]}
            intensity={isDark ? 0.72 : 0.65}
            color={worldTheme3D.rimLightColor}
          />

          {/* Complete 360° Living 3D World Environment (Sky Dome, Ocean/Terrain, Mountains, Planets, Skylines, Clouds) */}
          <WorldEnvironment3D
            theme={worldTheme3D}
            gridWidth={level.gridWidth}
            gridHeight={level.gridHeight}
            isDark={isDark}
            isFlightStage={isFlightStage}
            isConstructionStage={isConstructionStage}
            reducedMotion={reducedMotion}
          />

          {/* Organic Continuous Stage Surface & Natural World Obstacles (No clunky grid tiles!) */}
          <WorldStageSurface3D
            level={level}
            theme={worldTheme3D}
            offsetX={offsetX}
            offsetZ={offsetZ}
            bridgesActive={liveState.bridgesActive}
            isDark={isDark}
          />

          {/* Goal Beacon (for standard navigation missions without a specialized 3D goal) */}
          {(!level.engineType || level.engineType === 'navigation') && !level.birdRescueConfig && (
            <GoalBeacon3D
              x={level.goal.x - offsetX}
              z={level.goal.y - offsetZ}
              reached={Boolean(liveState.goalReached)}
              reducedMotion={reducedMotion}
              isVoxelStyle={isVoxelWorld}
            />
          )}

          {/* Specialized Multi-Engine 3D Stage Layer (Bird Rescue, Flight, Pattern, Construction, Factory, Arcade/Creator) */}
          <EngineSceneLayers3D
            level={level}
            offsetX={offsetX}
            offsetZ={offsetZ}
            collectedIds={liveState.collectedIds}
            placedTiles={liveState.placedTiles}
            placedParts={liveState.placedParts}
            loadTestPassed={liveState.loadTestPassed}
            beltItemColor={liveState.beltItemColor}
            diverterOpen={liveState.diverterOpen}
            heroGridX={liveState.x}
            reducedMotion={reducedMotion}
            isVoxelStyle={isVoxelWorld}
          />

          {/* Interactive Objects (with corridor-aligned Gates) */}
          {level.objects
            .filter((obj) => obj.type !== 'twig' && obj.type !== 'chick' && obj.type !== 'nest')
            .map((obj) => (
              <LevelObject3D
                key={obj.id}
                obj={obj}
                doorRotationY={doorRotations.get(obj.id) ?? 0}
                offsetX={offsetX}
                offsetZ={offsetZ}
                isCollected={liveState.collectedIds.includes(obj.id)}
                isDoorOpen={liveState.openedDoorIds.includes(obj.id)}
                isSwitchActive={liveState.activatedSwitchIds.includes(obj.id)}
                reducedMotion={reducedMotion}
                isVoxelStyle={isVoxelWorld}
              />
            ))}

          {/* Playable Composite 3D Character — enforces mandatory mission companion or student preference */}
          {(() => {
            const effectiveHero: HeroStyleId = resolveEffectiveHeroForLevel(level, heroStyle);
            if (isSpecializedHeroStyle(effectiveHero)) {
              return (
                <CharacterRig3D
                  heroStyle={effectiveHero}
                  targetX={heroWorldX}
                  targetZ={heroWorldZ}
                  altitude={liveState.altitude ?? (level.flightConfig?.startAltitude ?? 0)}
                  dir={liveState.dir}
                  stepAction={liveState.stepAction}
                  isJumping={Boolean(liveState.isJumping)}
                  isColliding={Boolean(liveState.isColliding)}
                  goalReached={Boolean(liveState.goalReached)}
                  carryingItem={liveState.carryingItem}
                  reducedMotion={reducedMotion}
                />
              );
            }
            return (
              <PlayableHero3D
                heroStyle={effectiveHero}
                targetX={heroWorldX}
                targetZ={heroWorldZ}
                dir={liveState.dir}
                isJumping={Boolean(liveState.isJumping)}
                isColliding={Boolean(liveState.isColliding)}
                goalReached={Boolean(liveState.goalReached)}
                stepSeq={liveState.stepSeq}
                stepDurationMs={liveState.stepDurationMs}
                continuousWalk={liveState.continuousWalk}
                isBackward={Boolean(liveState.isBackward)}
                reducedMotion={reducedMotion}
              />
            );
          })()}

          <CameraRig
            mode={cameraMode}
            boardSpan={boardSpan}
            heroX={heroWorldX}
            heroZ={heroWorldZ}
            resetCounter={resetCounter}
            orbitEnabled={!effectiveScrollSafe}
          />
        </Canvas>
      ) : (
        <MazeFallback2D level={level} liveState={liveState} palette={palette} isDark={isDark} />
      )}

      {/* Minimal Camera Corner Pill (no backdrop-blur over WebGL canvas) */}
      {!compact && (
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
          <div
            className={`pointer-events-auto inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[11px] sm:text-xs shadow-sm ${
              isDark
                ? 'bg-slate-900/92 border-slate-700 text-slate-200'
                : 'bg-white/92 border-sky-200 text-slate-700'
            }`}
          >
            <button
              type="button"
              onClick={cycleCamera}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-1 transition-colors cursor-pointer ${
                isDark ? 'hover:bg-slate-800' : 'hover:bg-sky-50'
              }`}
              title="Switch 3D camera angle"
            >
              <Camera className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
              <span className="capitalize font-bold">{cameraMode}</span>
            </button>
            <button
              type="button"
              onClick={() => setResetCounter((c) => c + 1)}
              className={`inline-flex items-center justify-center rounded-full p-1 transition-colors cursor-pointer ${
                isDark ? 'hover:bg-slate-800' : 'hover:bg-sky-50'
              }`}
              title="Reset camera angle"
            >
              <RotateCcw className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`} />
            </button>
          </div>

          {mobileScrollSafe && isMobileViewport && (
            <button
              type="button"
              onClick={() => setMobileOrbitUnlocked((prev) => !prev)}
              className={`pointer-events-auto inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold shadow-sm transition-colors cursor-pointer ${
                mobileOrbitUnlocked
                  ? 'bg-sky-600 border-sky-500 text-white'
                  : isDark
                    ? 'bg-slate-900/92 border-slate-700 text-slate-200'
                    : 'bg-white/92 border-sky-200 text-slate-700'
              }`}
              title={
                mobileOrbitUnlocked
                  ? 'Lock camera to scroll page smoothly'
                  : 'Unlock 3D drag to rotate camera'
              }
            >
              <Move3d className="w-3 h-3" />
              <span>{mobileOrbitUnlocked ? 'Done Orbiting' : 'Orbit 3D'}</span>
            </button>
          )}

          {!hideUtilityDock && (onToggleSpeed || onToggleMute || onToggleFocusMode) && (
            <div
              className={`pointer-events-auto inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[11px] sm:text-xs shadow-sm ${
                isDark
                  ? 'bg-slate-900/92 border-slate-700 text-slate-200'
                  : 'bg-white/92 border-sky-200 text-slate-700'
              }`}
            >
              {onToggleSpeed && (
                <button
                  type="button"
                  onClick={onToggleSpeed}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 transition-colors cursor-pointer font-extrabold ${
                    isDark ? 'hover:bg-slate-800 text-sky-300' : 'hover:bg-sky-50 text-sky-700'
                  }`}
                  title="Toggle playback speed"
                >
                  <Gauge className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                  <span>{speedMultiplier}x</span>
                </button>
              )}
              {onToggleMute && (
                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`inline-flex items-center justify-center rounded-full p-1 transition-colors cursor-pointer ${
                    isDark ? 'hover:bg-slate-800' : 'hover:bg-sky-50'
                  }`}
                  title={muted ? 'Unmute game audio' : 'Mute game audio'}
                >
                  {muted ? (
                    <VolumeX className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400" />
                  ) : (
                    <Volume2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-500" />
                  )}
                </button>
              )}
              {onToggleFocusMode && (
                <button
                  type="button"
                  onClick={onToggleFocusMode}
                  className={`inline-flex items-center justify-center rounded-full p-1 transition-colors cursor-pointer ${
                    isDark ? 'hover:bg-slate-800' : 'hover:bg-sky-50'
                  }`}
                  title={focusMode ? 'Return to split screen' : 'Expand 3D focus view'}
                >
                  {focusMode ? (
                    <Minimize2 className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                  ) : (
                    <Maximize2 className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
