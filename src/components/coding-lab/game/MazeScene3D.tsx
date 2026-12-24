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
import {
  getWebGLCapabilities,
  invalidateWebGLCapabilitiesCache,
  registerPrimary3DScene,
  releaseR3FContext,
} from '../../../utils/webglManager';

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

class MazeWebGLBoundary extends React.Component<
  { fallback: React.ReactNode; onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; onError: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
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
}> = ({ fogColor, fogNear, fogFar, isSoftwareGl, isDark }) => {
  const { gl, scene } = useThree();

  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = isDark ? 1.02 : 1.12;
    gl.outputColorSpace = THREE.SRGBColorSpace;

    if (isSoftwareGl) {
      scene.environment = null;
      return;
    }

    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = isDark ? 0.72 : 1.05;

    return () => {
      scene.environment = null;
      envTarget.dispose();
      roomEnv.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, isSoftwareGl, isDark]);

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

  return (
    <group ref={rootRef} position={[targetX, 0.25, targetZ]}>
      {/* Ground contact shadow disc (scales dynamically with altitude) */}
      <mesh ref={shadowRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <circleGeometry args={[0.34, 24]} />
        <meshBasicMaterial color="#0F172A" transparent opacity={0.3} depthWrite={false} />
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
            {/* Hip-Pivoted Left Leg + Knee + Boot */}
            <group ref={leftHipRef} position={[-0.115, 0.24, 0]}>
              <mesh position={[0, -0.075, 0]} castShadow>
                <cylinderGeometry args={[0.048, 0.045, 0.15, 10]} />
                <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.45} />
              </mesh>
              <mesh position={[0, -0.175, -0.035]} castShadow>
                <boxGeometry args={[0.13, 0.11, 0.22]} />
                <meshStandardMaterial color="#1E293B" roughness={0.48} metalness={0.32} />
              </mesh>
              <mesh position={[0, -0.215, -0.035]}>
                <boxGeometry args={[0.138, 0.035, 0.23]} />
                <meshStandardMaterial color="#38BDF8" roughness={0.35} metalness={0.2} />
              </mesh>
            </group>

            {/* Hip-Pivoted Right Leg + Knee + Boot */}
            <group ref={rightHipRef} position={[0.115, 0.24, 0]}>
              <mesh position={[0, -0.075, 0]} castShadow>
                <cylinderGeometry args={[0.048, 0.045, 0.15, 10]} />
                <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.45} />
              </mesh>
              <mesh position={[0, -0.175, -0.035]} castShadow>
                <boxGeometry args={[0.13, 0.11, 0.22]} />
                <meshStandardMaterial color="#1E293B" roughness={0.48} metalness={0.32} />
              </mesh>
              <mesh position={[0, -0.215, -0.035]}>
                <boxGeometry args={[0.138, 0.035, 0.23]} />
                <meshStandardMaterial color="#38BDF8" roughness={0.35} metalness={0.2} />
              </mesh>
            </group>

            {/* Upper Torso + Shoulders + Head Group */}
            <group ref={torsoRef} position={[0, 0.26, 0]}>
              {/* Pelvis collar */}
              <mesh position={[0, 0.01, 0]} castShadow>
                <cylinderGeometry args={[0.17, 0.15, 0.08, 14]} />
                <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.4} />
              </mesh>
              {/* Main Chest Hull */}
              <mesh position={[0, 0.17, 0]} castShadow>
                <cylinderGeometry args={[0.195, 0.225, 0.28, 16]} />
                <meshStandardMaterial color="#F8FAFC" roughness={0.26} metalness={0.18} />
              </mesh>
              {/* Sky-blue energy chest core */}
              <mesh position={[0, 0.17, 0]} castShadow>
                <cylinderGeometry args={[0.21, 0.21, 0.09, 16]} />
                <meshStandardMaterial color="#0284C7" roughness={0.32} metalness={0.28} />
              </mesh>
              {/* Jetpack booster pack on back (+Z) */}
              <mesh position={[0, 0.17, 0.2]} castShadow>
                <boxGeometry args={[0.24, 0.22, 0.12]} />
                <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.55} />
              </mesh>

              {/* Shoulder-Pivoted Left Arm */}
              <group ref={leftShoulderRef} position={[-0.255, 0.24, 0]} rotation={[0, 0, 0.12]}>
                <mesh position={[0, -0.01, 0]}>
                  <sphereGeometry args={[0.055, 10, 10]} />
                  <meshStandardMaterial color="#0284C7" roughness={0.3} metalness={0.4} />
                </mesh>
                <mesh position={[0, -0.12, -0.02]} castShadow>
                  <capsuleGeometry args={[0.048, 0.15, 6, 10]} />
                  <meshStandardMaterial color="#E2E8F0" roughness={0.32} metalness={0.2} />
                </mesh>
              </group>

              {/* Shoulder-Pivoted Right Arm */}
              <group ref={rightShoulderRef} position={[0.255, 0.24, 0]} rotation={[0, 0, -0.12]}>
                <mesh position={[0, -0.01, 0]}>
                  <sphereGeometry args={[0.055, 10, 10]} />
                  <meshStandardMaterial color="#0284C7" roughness={0.3} metalness={0.4} />
                </mesh>
                <mesh position={[0, -0.12, -0.02]} castShadow>
                  <capsuleGeometry args={[0.048, 0.15, 6, 10]} />
                  <meshStandardMaterial color="#E2E8F0" roughness={0.32} metalness={0.2} />
                </mesh>
              </group>

              {/* Articulated Head Group */}
              <group ref={headRef} position={[0, 0.45, 0]}>
                <mesh castShadow>
                  <boxGeometry args={[0.38, 0.27, 0.34]} />
                  <meshStandardMaterial color="#FFFFFF" roughness={0.22} metalness={0.15} />
                </mesh>
                {/* Dark visor facing -Z */}
                <mesh position={[0, 0, -0.175]}>
                  <boxGeometry args={[0.3, 0.16, 0.03]} />
                  <meshStandardMaterial color="#0F172A" roughness={0.12} metalness={0.85} />
                </mesh>
                {/* Glowing cyan eyes facing -Z */}
                <mesh position={[-0.075, 0.01, -0.195]}>
                  <sphereGeometry args={[0.036, 10, 10]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.7} />
                </mesh>
                <mesh position={[0.075, 0.01, -0.195]}>
                  <sphereGeometry args={[0.036, 10, 10]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.7} />
                </mesh>
                {/* Antenna + glowing beacon tip */}
                <mesh position={[0, 0.19, 0]}>
                  <cylinderGeometry args={[0.018, 0.022, 0.13, 8]} />
                  <meshStandardMaterial color="#64748B" roughness={0.3} metalness={0.7} />
                </mesh>
                <mesh position={[0, 0.27, 0]}>
                  <sphereGeometry args={[0.045, 10, 10]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.5} />
                </mesh>
              </group>
            </group>
          </group>
        )}

        {heroStyle === 'autonomous_rover' && (
          <group>
            {/* 4 Wheels */}
            {[
              [-0.24, 0.11, -0.18],
              [0.24, 0.11, -0.18],
              [-0.24, 0.11, 0.18],
              [0.24, 0.11, 0.18],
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
                <cylinderGeometry args={[0.11, 0.11, 0.09, 14]} />
                <meshStandardMaterial color="#1E293B" roughness={0.85} metalness={0.15} />
              </mesh>
            ))}
            {/* Chassis body */}
            <mesh position={[0, 0.22, 0]} castShadow>
              <boxGeometry args={[0.42, 0.18, 0.56]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.35} metalness={0.3} />
            </mesh>
            {/* Sky bumper stripe */}
            <mesh position={[0, 0.2, -0.29]}>
              <boxGeometry args={[0.4, 0.08, 0.04]} />
              <meshStandardMaterial color="#0284C7" roughness={0.35} metalness={0.3} />
            </mesh>
            {/* Headlights facing -Z */}
            <mesh position={[-0.12, 0.25, -0.29]}>
              <sphereGeometry args={[0.04, 10, 10]} />
              <meshStandardMaterial color="#FEF08A" emissive="#FDE047" emissiveIntensity={1.6} />
            </mesh>
            <mesh position={[0.12, 0.25, -0.29]}>
              <sphereGeometry args={[0.04, 10, 10]} />
              <meshStandardMaterial color="#FEF08A" emissive="#FDE047" emissiveIntensity={1.6} />
            </mesh>
            {/* Solar deck */}
            <mesh position={[0, 0.34, 0.06]} castShadow>
              <boxGeometry args={[0.36, 0.05, 0.34]} />
              <meshStandardMaterial color="#0F172A" roughness={0.2} metalness={0.75} />
            </mesh>
            {/* Sensor mast & twin-camera head */}
            <mesh position={[0, 0.48, -0.14]} castShadow>
              <cylinderGeometry args={[0.035, 0.045, 0.26, 10]} />
              <meshStandardMaterial color="#CBD5E1" roughness={0.35} metalness={0.65} />
            </mesh>
            <mesh position={[0, 0.62, -0.16]} castShadow>
              <boxGeometry args={[0.24, 0.12, 0.14]} />
              <meshStandardMaterial color="#F8FAFC" roughness={0.25} metalness={0.25} />
            </mesh>
            <mesh position={[-0.06, 0.62, -0.235]}>
              <cylinderGeometry args={[0.03, 0.03, 0.03, 10]} />
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.6} />
            </mesh>
            <mesh position={[0.06, 0.62, -0.235]}>
              <cylinderGeometry args={[0.03, 0.03, 0.03, 10]} />
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.6} />
            </mesh>
          </group>
        )}

        {heroStyle === 'hover_drone' && (
          <group>
            {/* Central spherical pod */}
            <mesh position={[0, 0.26, 0]} castShadow>
              <sphereGeometry args={[0.22, 18, 16]} />
              <meshStandardMaterial color="#F8FAFC" roughness={0.2} metalness={0.35} />
            </mesh>
            {/* Sky halo belt */}
            <mesh position={[0, 0.26, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.23, 0.035, 10, 24]} />
              <meshStandardMaterial color="#0284C7" roughness={0.3} metalness={0.45} />
            </mesh>
            {/* Forward scanner eye facing -Z */}
            <mesh position={[0, 0.28, -0.21]}>
              <sphereGeometry args={[0.075, 12, 12]} />
              <meshStandardMaterial color="#22D3EE" emissive="#06B6D4" emissiveIntensity={1.8} />
            </mesh>
            {/* 4 diagonal arms & spinning rotors */}
            {[
              [-0.26, 0.34, -0.26],
              [0.26, 0.34, -0.26],
              [-0.26, 0.34, 0.26],
              [0.26, 0.34, 0.26],
            ].map((pos, idx) => (
              <group key={idx} position={pos as [number, number, number]}>
                <mesh position={[0, -0.03, 0]} castShadow>
                  <cylinderGeometry args={[0.04, 0.04, 0.08, 10]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
                <mesh
                  ref={(el) => {
                    rotorRefs.current[idx] = el;
                  }}
                  position={[0, 0.03, 0]}
                >
                  <boxGeometry args={[0.22, 0.015, 0.04]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.65} />
                </mesh>
              </group>
            ))}
            {/* Bottom thruster glow */}
            <mesh ref={thrusterRef} position={[0, 0.05, 0]}>
              <coneGeometry args={[0.1, 0.14, 12]} />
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
}> = ({
  obj,
  doorRotationY,
  offsetX,
  offsetZ,
  isCollected,
  isDoorOpen,
  isSwitchActive,
  reducedMotion,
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
const GoalBeacon3D: React.FC<{ x: number; z: number; reached: boolean; reducedMotion: boolean }> = ({
  x,
  z,
  reached,
  reducedMotion,
}) => {
  const ringRef = useRef<THREE.Mesh>(null);
  useFrame((_, rawDelta) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (ringRef.current && !reducedMotion) {
      ringRef.current.rotation.z += Math.min(rawDelta, 0.05) * 1.4;
    }
  });

  const color = reached ? '#22C55E' : '#F59E0B';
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
    const mobileScaleFactor = isNarrowMobile ? 1.52 : 1;
    const dist = Math.max(6.8, boardSpan * 1.32) * mobileScaleFactor;
    if (mode === 'isometric') {
      // Lower, cinematic 3D adventure camera angle showcasing the surrounding living world & horizon
      camera.position.set(dist * 0.72, dist * 0.56, dist * 0.86);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0.35, 0);
        controlsRef.current.update();
      }
    } else if (mode === 'top') {
      camera.position.set(0, dist * 1.22, 0.01);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0, 0);
        controlsRef.current.update();
      }
    } else if (mode === 'chase') {
      camera.position.set(
        heroX + 2.8 * mobileScaleFactor,
        3.2 * mobileScaleFactor,
        heroZ + 3.9 * mobileScaleFactor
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
    const mobileScaleFactor = typeof window !== 'undefined' && window.innerWidth < 640 ? 1.52 : 1;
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
      heroZ + 3.9 * mobileScaleFactor,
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
      maxDistance={28}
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
  const [internalCameraMode, setInternalCameraMode] = useState<CameraViewMode>('isometric');
  const [resetCounter, setResetCounter] = useState(0);
  const [webglCaps, setWebglCaps] = useState(() => getWebGLCapabilities());
  const [contextLost, setContextLost] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState(0);
  const [retryExhausted, setRetryExhausted] = useState(false);
  const [mobileOrbitUnlocked, setMobileOrbitUnlocked] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );

  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const glCleanupRef = useRef<(() => void) | null>(null);

  const scheduleRecovery = React.useCallback(() => {
    invalidateWebGLCapabilitiesCache();
    setContextLost(true);
    glCleanupRef.current?.();
    glCleanupRef.current = null;
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (retryCountRef.current >= 3) {
      setRetryExhausted(true);
      return;
    }
    const delayMs = 700 + retryCountRef.current * 800;
    retryCountRef.current += 1;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      const nextCaps = getWebGLCapabilities(true);
      setWebglCaps(nextCaps);
      if (nextCaps.supported) {
        setContextLost(false);
        setRetryExhausted(false);
        setRecoveryKey((k) => k + 1);
      } else if (retryCountRef.current >= 3) {
        setRetryExhausted(true);
      }
    }, delayMs);
  }, []);

  const handleManualRestore3D = React.useCallback(() => {
    retryCountRef.current = 0;
    setRetryExhausted(false);
    invalidateWebGLCapabilitiesCache();
    const nextCaps = getWebGLCapabilities(true);
    setWebglCaps(nextCaps);
    if (nextCaps.supported) {
      setContextLost(false);
      setRecoveryKey((k) => k + 1);
    }
  }, []);

  useEffect(() => {
    if (!webglCaps.supported || contextLost) return;
    return registerPrimary3DScene();
  }, [webglCaps.supported, contextLost]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && (contextLost || !webglCaps.supported)) {
        handleManualRestore3D();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [contextLost, webglCaps.supported, handleManualRestore3D]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      glCleanupRef.current?.();
      glCleanupRef.current = null;
    };
  }, []);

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

  const webglAvailable = webglCaps.supported;
  const isSoftwareGl = webglCaps.isSoftwareGl;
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
      cameraMode === 'isometric' ? 'chase' : cameraMode === 'chase' ? 'top' : 'isometric';
    if (onCameraModeChange) onCameraModeChange(next);
    else setInternalCameraMode(next);
  };

  const activeSkyTop = isFlightStage
    ? '#020617'
    : isDark
      ? palette.nightSkyTop
      : worldTheme3D.skyBg;
  const activeSkyBottom = isFlightStage
    ? '#0F173A'
    : isDark
      ? palette.nightSkyBottom
      : worldTheme3D.fogColor;
  const activeFog = isFlightStage
    ? '#0B1330'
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
        <MazeWebGLBoundary
          key={recoveryKey}
          onError={scheduleRecovery}
          fallback={<MazeFallback2D level={level} liveState={liveState} palette={palette} isDark={isDark} />}
        >
          <Canvas
            shadows={!isSoftwareGl}
            dpr={isSoftwareGl ? 1 : [1, 1.75]}
            style={{ touchAction: effectiveScrollSafe ? 'pan-y' : 'none' }}
            gl={{
              antialias: !isSoftwareGl,
              powerPreference: 'default',
              alpha: true,
              failIfMajorPerformanceCaveat: false,
            }}
            camera={{ fov: 42, near: 0.1, far: 130, position: [6.8, 5.4, 8.2] }}
            onCreated={({ gl }) => {
              glCleanupRef.current?.();
              retryCountRef.current = 0;
              setRetryExhausted(false);
              const canvas = gl.domElement;
              const handleLost = (e: Event) => {
                e.preventDefault();
                scheduleRecovery();
              };
              const handleRestored = () => {
                retryCountRef.current = 0;
                setContextLost(false);
                setRetryExhausted(false);
              };
              canvas.addEventListener('webglcontextlost', handleLost, false);
              canvas.addEventListener('webglcontextrestored', handleRestored, false);
              glCleanupRef.current = () => {
                canvas.removeEventListener('webglcontextlost', handleLost);
                canvas.removeEventListener('webglcontextrestored', handleRestored);
                releaseR3FContext(gl);
              };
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
            intensity={isDark ? 1.25 : worldTheme3D.keyLightIntensity}
            color={isDark ? '#E0F2FE' : worldTheme3D.keyLightColor}
            castShadow={!isSoftwareGl}
            shadow-mapSize-width={1024}
            shadow-mapSize-height={1024}
            shadow-camera-left={-10}
            shadow-camera-right={10}
            shadow-camera-top={10}
            shadow-camera-bottom={-10}
            shadow-bias={-0.0005}
            shadow-normalBias={0.02}
          />
          <directionalLight
            position={[-9, 7, -8]}
            intensity={isDark ? 0.65 : 0.55}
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
        </MazeWebGLBoundary>
      ) : (
        <div className="relative w-full h-full">
          <MazeFallback2D level={level} liveState={liveState} palette={palette} isDark={isDark} />
          {retryExhausted && (
            <button
              type="button"
              onClick={handleManualRestore3D}
              className={`absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold shadow-sm transition-colors cursor-pointer ${
                isDark
                  ? 'bg-slate-900/95 border-slate-700 text-sky-300 hover:bg-slate-800'
                  : 'bg-white/95 border-sky-200 text-sky-700 hover:bg-sky-50'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore 3D</span>
            </button>
          )}
        </div>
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
