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
} from 'lucide-react';
import type {
  CardinalDirection,
  CodingLabLevelDefinition,
  HeroStyleId,
  MazeLevelObject,
  WorldThemeId,
} from '../../../../api/_lib/coding-lab-game/types';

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
}

interface MazeScene3DProps {
  level: CodingLabLevelDefinition;
  heroStyle: HeroStyleId;
  liveState: SceneLiveState;
  speedMultiplier?: 1 | 2;
  onToggleSpeed?: () => void;
  muted?: boolean;
  onToggleMute?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  compact?: boolean;
}

interface WorldPalette {
  skyTop: string;
  skyBottom: string;
  fog: string;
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
      renderer.includes('angle') && renderer.includes('warp')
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
 * Generates a subtle crisp tile surface texture with bevel border and micro-grain.
 */
function createTileCanvasTexture(baseHex: string, borderHex: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle recessed inner bevel
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, size - 6, size - 6);

  // Micro-speckle for tactile depth
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  for (let i = 0; i < 36; i++) {
    const px = ((i * 37) % (size - 16)) + 8;
    const py = ((i * 53) % (size - 16)) + 8;
    ctx.fillRect(px, py, 3, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Configures procedural RoomEnvironment IBL reflections and tone mapping cleanly.
 */
const StudioEnvironmentRig: React.FC<{ fogColor: string; isSoftwareGl: boolean }> = ({
  fogColor,
  isSoftwareGl,
}) => {
  const { gl, scene } = useThree();

  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.08;
    gl.outputColorSpace = THREE.SRGBColorSpace;

    if (isSoftwareGl) {
      scene.environment = null;
      return;
    }

    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;

    return () => {
      scene.environment = null;
      envTarget.dispose();
      roomEnv.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, isSoftwareGl]);

  return <fog attach="fog" args={[fogColor, 18, 42]} />;
};

/**
 * Multi-part composite 3D playable hero models (Explorer Bot, Autonomous Rover, Hover Drone).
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
  reducedMotion: boolean;
}> = ({ heroStyle, targetX, targetZ, dir, isJumping, isColliding, goalReached, reducedMotion }) => {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const leftBootRef = useRef<THREE.Mesh>(null);
  const rightBootRef = useRef<THREE.Mesh>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);
  const headRef = useRef<THREE.Group>(null);
  const rotorRefs = useRef<(THREE.Mesh | null)[]>([]);
  const wheelRefs = useRef<(THREE.Mesh | null)[]>([]);
  const jumpTimerRef = useRef(0);
  const collideTimerRef = useRef(0);
  const walkPhaseRef = useRef(0);
  const smoothSpeedRef = useRef(0);

  useEffect(() => {
    if (isJumping) jumpTimerRef.current = 1;
  }, [isJumping, targetX, targetZ]);

  useEffect(() => {
    if (isColliding) collideTimerRef.current = 1;
  }, [isColliding]);

  useFrame((state, rawDelta) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    const delta = Math.min(rawDelta, 0.05);
    const root = rootRef.current;
    const body = bodyRef.current;
    if (!root || !body) return;

    const prevX = root.position.x;
    const prevZ = root.position.z;

    // Smooth continuous gliding across tiles (critically damped so consecutive steps blend seamlessly)
    const posLambda = reducedMotion ? 20 : 7.4;
    const rotLambda = reducedMotion ? 22 : 10.5;
    root.position.x = THREE.MathUtils.damp(root.position.x, targetX, posLambda, delta);
    root.position.z = THREE.MathUtils.damp(root.position.z, targetZ, posLambda, delta);

    const stepDist = Math.hypot(root.position.x - prevX, root.position.z - prevZ);
    const instantSpeed = delta > 0.0001 ? stepDist / delta : 0;
    smoothSpeedRef.current = THREE.MathUtils.damp(smoothSpeedRef.current, instantSpeed, 12, delta);
    const speedFactor = THREE.MathUtils.clamp(smoothSpeedRef.current / 2.2, 0, 1);

    // Shortest-angle yaw damping
    const targetYaw = dirToYaw(dir);
    let diff = targetYaw - root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    root.rotation.y += diff * (1 - Math.exp(-rotLambda * delta));

    // Advance walking/gliding phase when moving
    if (!reducedMotion && speedFactor > 0.03) {
      walkPhaseRef.current += delta * (9.5 + speedFactor * 8.5);
    }

    const walkSin = Math.sin(walkPhaseRef.current);
    const walkCos = Math.cos(walkPhaseRef.current);

    // Jump parabola + stride cadence bounce + idle bob + celebration hop
    let yOffset = 0;
    if (jumpTimerRef.current > 0) {
      jumpTimerRef.current = Math.max(0, jumpTimerRef.current - delta * 2.6);
      yOffset += Math.sin(jumpTimerRef.current * Math.PI) * 0.68;
    }
    if (!reducedMotion) {
      const t = state.clock.elapsedTime;
      if (heroStyle === 'hover_drone') {
        yOffset += 0.24 + Math.sin(t * 3.4) * 0.06 + speedFactor * 0.04;
      } else if (goalReached) {
        yOffset += Math.abs(Math.sin(t * 6.2)) * 0.22;
      } else if (heroStyle === 'explorer_bot') {
        const strideBounce = Math.abs(walkSin) * 0.065 * speedFactor;
        const idleBreath = Math.sin(t * 3.0) * 0.02 * (1 - speedFactor * 0.7);
        yOffset += strideBounce + idleBreath;
      } else {
        // Autonomous rover suspension micro-bounce while rolling
        const suspensionBob = Math.sin(walkPhaseRef.current * 1.6) * 0.018 * speedFactor;
        yOffset += suspensionBob + Math.sin(t * 3.0) * 0.012;
      }
    } else if (heroStyle === 'hover_drone') {
      yOffset += 0.22;
    }

    // Forward velocity pitch & turn banking + collision recoil shake
    const targetPitch = !reducedMotion
      ? heroStyle === 'hover_drone'
        ? speedFactor * 0.22
        : heroStyle === 'explorer_bot'
          ? speedFactor * 0.14
          : speedFactor * 0.07
      : 0;
    body.rotation.x = THREE.MathUtils.damp(body.rotation.x, targetPitch, 11, delta);

    if (collideTimerRef.current > 0) {
      collideTimerRef.current = Math.max(0, collideTimerRef.current - delta * 3.5);
      body.rotation.z = Math.sin(collideTimerRef.current * Math.PI * 4) * 0.22;
    } else {
      const turnBank = !reducedMotion ? THREE.MathUtils.clamp(-diff * 0.28, -0.22, 0.22) : 0;
      const strideSway = !reducedMotion && heroStyle === 'explorer_bot' ? walkCos * 0.045 * speedFactor : 0;
      body.rotation.z = THREE.MathUtils.damp(body.rotation.z, turnBank + strideSway, 10, delta);
    }

    body.position.y = yOffset;

    // Articulated limb animation for Explorer Bot
    if (heroStyle === 'explorer_bot') {
      if (leftBootRef.current && rightBootRef.current) {
        const legSwing = !reducedMotion ? walkSin * 0.11 * speedFactor : 0;
        const leftLift = !reducedMotion ? Math.max(0, walkSin) * 0.055 * speedFactor : 0;
        const rightLift = !reducedMotion ? Math.max(0, -walkSin) * 0.055 * speedFactor : 0;

        leftBootRef.current.position.z = THREE.MathUtils.damp(leftBootRef.current.position.z, -legSwing, 16, delta);
        leftBootRef.current.position.y = THREE.MathUtils.damp(leftBootRef.current.position.y, 0.08 + leftLift, 16, delta);
        leftBootRef.current.rotation.x = THREE.MathUtils.damp(leftBootRef.current.rotation.x, walkSin * 0.35 * speedFactor, 16, delta);

        rightBootRef.current.position.z = THREE.MathUtils.damp(rightBootRef.current.position.z, legSwing, 16, delta);
        rightBootRef.current.position.y = THREE.MathUtils.damp(rightBootRef.current.position.y, 0.08 + rightLift, 16, delta);
        rightBootRef.current.rotation.x = THREE.MathUtils.damp(rightBootRef.current.rotation.x, -walkSin * 0.35 * speedFactor, 16, delta);
      }

      if (leftArmRef.current && rightArmRef.current) {
        const armSwing = !reducedMotion ? walkSin * 0.48 * speedFactor : 0;
        leftArmRef.current.rotation.x = THREE.MathUtils.damp(leftArmRef.current.rotation.x, 0.25 - armSwing, 14, delta);
        rightArmRef.current.rotation.x = THREE.MathUtils.damp(rightArmRef.current.rotation.x, 0.25 + armSwing, 14, delta);
      }

      if (headRef.current) {
        const headTurn = !reducedMotion ? THREE.MathUtils.clamp(diff * 0.35, -0.25, 0.25) : 0;
        const headBob = !reducedMotion ? Math.sin(state.clock.elapsedTime * 2.5) * 0.03 : 0;
        headRef.current.rotation.y = THREE.MathUtils.damp(headRef.current.rotation.y, headTurn, 12, delta);
        headRef.current.rotation.z = THREE.MathUtils.damp(headRef.current.rotation.z, headBob, 10, delta);
      }
    }

    if (!reducedMotion) {
      for (const r of rotorRefs.current) {
        if (r) r.rotation.y += delta * (18 + speedFactor * 10);
      }
      if (speedFactor > 0.02) {
        for (const w of wheelRefs.current) {
          if (w) w.rotation.x -= delta * (8 + speedFactor * 14);
        }
      }
    }
  });

  return (
    <group ref={rootRef} position={[targetX, 0.25, targetZ]}>
      {/* Ground contact shadow disc */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <circleGeometry args={[0.32, 20]} />
        <meshBasicMaterial color="#0F172A" transparent opacity={0.28} depthWrite={false} />
      </mesh>

      <group ref={bodyRef}>
        {heroStyle === 'explorer_bot' && (
          <group>
            {/* Articulated Boots */}
            <mesh ref={leftBootRef} position={[-0.12, 0.08, 0]} castShadow>
              <boxGeometry args={[0.14, 0.14, 0.22]} />
              <meshStandardMaterial color="#1E293B" roughness={0.5} metalness={0.3} />
            </mesh>
            <mesh ref={rightBootRef} position={[0.12, 0.08, 0]} castShadow>
              <boxGeometry args={[0.14, 0.14, 0.22]} />
              <meshStandardMaterial color="#1E293B" roughness={0.5} metalness={0.3} />
            </mesh>
            {/* Torso */}
            <mesh position={[0, 0.34, 0]} castShadow>
              <cylinderGeometry args={[0.2, 0.24, 0.36, 16]} />
              <meshStandardMaterial color="#F8FAFC" roughness={0.28} metalness={0.18} />
            </mesh>
            {/* Sky-blue energy chest band */}
            <mesh position={[0, 0.34, 0]} castShadow>
              <cylinderGeometry args={[0.215, 0.215, 0.1, 16]} />
              <meshStandardMaterial color="#0284C7" roughness={0.35} metalness={0.25} />
            </mesh>
            {/* Articulated Arms */}
            <mesh ref={leftArmRef} position={[-0.27, 0.33, -0.04]} rotation={[0.25, 0, 0.2]} castShadow>
              <capsuleGeometry args={[0.055, 0.16, 6, 10]} />
              <meshStandardMaterial color="#E2E8F0" roughness={0.35} metalness={0.2} />
            </mesh>
            <mesh ref={rightArmRef} position={[0.27, 0.33, -0.04]} rotation={[0.25, 0, -0.2]} castShadow>
              <capsuleGeometry args={[0.055, 0.16, 6, 10]} />
              <meshStandardMaterial color="#E2E8F0" roughness={0.35} metalness={0.2} />
            </mesh>
            {/* Articulated Head Group */}
            <group ref={headRef} position={[0, 0.67, 0]}>
              <mesh castShadow>
                <boxGeometry args={[0.38, 0.28, 0.34]} />
                <meshStandardMaterial color="#FFFFFF" roughness={0.22} metalness={0.15} />
              </mesh>
              {/* Dark visor facing -Z */}
              <mesh position={[0, 0, -0.175]}>
                <boxGeometry args={[0.3, 0.16, 0.03]} />
                <meshStandardMaterial color="#0F172A" roughness={0.12} metalness={0.85} />
              </mesh>
              {/* Glowing cyan eyes facing -Z */}
              <mesh position={[-0.075, 0.01, -0.195]}>
                <sphereGeometry args={[0.035, 10, 10]} />
                <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.6} />
              </mesh>
              <mesh position={[0.075, 0.01, -0.195]}>
                <sphereGeometry args={[0.035, 10, 10]} />
                <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.6} />
              </mesh>
              {/* Antenna + glowing beacon tip */}
              <mesh position={[0, 0.19, 0]}>
                <cylinderGeometry args={[0.018, 0.022, 0.14, 8]} />
                <meshStandardMaterial color="#64748B" roughness={0.3} metalness={0.7} />
              </mesh>
              <mesh position={[0, 0.27, 0]}>
                <sphereGeometry args={[0.045, 10, 10]} />
                <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.4} />
              </mesh>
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
              <meshStandardMaterial color="#FEF08A" emissive="#FDE047" emissiveIntensity={1.5} />
            </mesh>
            <mesh position={[0.12, 0.25, -0.29]}>
              <sphereGeometry args={[0.04, 10, 10]} />
              <meshStandardMaterial color="#FEF08A" emissive="#FDE047" emissiveIntensity={1.5} />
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
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.5} />
            </mesh>
            <mesh position={[0.06, 0.62, -0.235]}>
              <cylinderGeometry args={[0.03, 0.03, 0.03, 10]} />
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.5} />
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
              <meshStandardMaterial color="#22D3EE" emissive="#06B6D4" emissiveIntensity={1.7} />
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
                  <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.6} />
                </mesh>
              </group>
            ))}
            {/* Bottom thruster glow */}
            <mesh position={[0, 0.05, 0]}>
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
 * Animated collectible / interactive props (gems, keys, doors, switches, crates, batteries).
 */
const LevelObject3D: React.FC<{
  obj: MazeLevelObject;
  offsetX: number;
  offsetZ: number;
  isCollected: boolean;
  isDoorOpen: boolean;
  isSwitchActive: boolean;
  reducedMotion: boolean;
}> = ({ obj, offsetX, offsetZ, isCollected, isDoorOpen, isSwitchActive, reducedMotion }) => {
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
      const targetSlide = isDoorOpen ? 0.42 : 0.19;
      doorLeftRef.current.position.x = THREE.MathUtils.damp(
        doorLeftRef.current.position.x,
        -targetSlide,
        10,
        delta
      );
      doorRightRef.current.position.x = THREE.MathUtils.damp(
        doorRightRef.current.position.x,
        targetSlide,
        10,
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
    const color =
      obj.color === 'crimson'
        ? '#F43F5E'
        : obj.color === 'emerald'
          ? '#10B981'
          : obj.color === 'gold'
            ? '#F59E0B'
            : '#38BDF8';
    return (
      <group ref={spinRef} position={[wx, 0.56, wz]}>
        <mesh castShadow>
          <octahedronGeometry args={[0.24, 0]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.45}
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
          <meshStandardMaterial color="#0EA5E9" emissive="#38BDF8" emissiveIntensity={0.5} roughness={0.2} metalness={0.5} />
        </mesh>
        <mesh position={[0, 0.2, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 0.06, 10]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.3} metalness={0.6} />
        </mesh>
      </group>
    );
  }

  if (obj.type === 'key') {
    return (
      <group ref={spinRef} position={[wx, 0.58, wz]}>
        <mesh position={[0, 0.1, 0]} castShadow>
          <torusGeometry args={[0.12, 0.04, 10, 18]} />
          <meshStandardMaterial color="#FBBF24" emissive="#F59E0B" emissiveIntensity={0.5} roughness={0.2} metalness={0.85} />
        </mesh>
        <mesh position={[0, -0.1, 0]} castShadow>
          <boxGeometry args={[0.06, 0.26, 0.05]} />
          <meshStandardMaterial color="#FBBF24" roughness={0.2} metalness={0.85} />
        </mesh>
        <mesh position={[0.07, -0.17, 0]}>
          <boxGeometry args={[0.1, 0.05, 0.05]} />
          <meshStandardMaterial color="#FBBF24" roughness={0.2} metalness={0.85} />
        </mesh>
      </group>
    );
  }

  if (obj.type === 'door') {
    return (
      <group position={[wx, 0.25, wz]}>
        {/* Outer frame */}
        <mesh position={[-0.44, 0.45, 0]} castShadow>
          <boxGeometry args={[0.1, 0.9, 0.22]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
        </mesh>
        <mesh position={[0.44, 0.45, 0]} castShadow>
          <boxGeometry args={[0.1, 0.9, 0.22]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
        </mesh>
        <mesh position={[0, 0.88, 0]} castShadow>
          <boxGeometry args={[0.98, 0.12, 0.24]} />
          <meshStandardMaterial color={isDoorOpen ? '#10B981' : '#B91C1C'} emissive={isDoorOpen ? '#10B981' : '#B91C1C'} emissiveIntensity={0.4} />
        </mesh>
        {/* Sliding panels */}
        <mesh ref={doorLeftRef} position={[-0.19, 0.42, 0]} castShadow>
          <boxGeometry args={[0.38, 0.82, 0.12]} />
          <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.65} />
        </mesh>
        <mesh ref={doorRightRef} position={[0.19, 0.42, 0]} castShadow>
          <boxGeometry args={[0.38, 0.82, 0.12]} />
          <meshStandardMaterial color="#64748B" roughness={0.35} metalness={0.65} />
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
            emissiveIntensity={0.8}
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
}> = ({ mode, boardSpan, heroX, heroZ, resetCounter }) => {
  const controlsRef = useRef<any>(null);
  const { camera } = useThree();

  useEffect(() => {
    const dist = Math.max(6.8, boardSpan * 1.38);
    if (mode === 'isometric') {
      camera.position.set(dist * 0.72, dist * 0.82, dist * 0.76);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0.2, 0);
        controlsRef.current.update();
      }
    } else if (mode === 'top') {
      camera.position.set(0, dist * 1.22, 0.01);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0, 0);
        controlsRef.current.update();
      }
    } else if (mode === 'chase') {
      camera.position.set(heroX + 3.2, 4.4, heroZ + 3.8);
      if (controlsRef.current) {
        controlsRef.current.target.set(heroX, 0.4, heroZ);
        controlsRef.current.update();
      }
    }
  }, [mode, boardSpan, resetCounter, camera]);

  useFrame((_, rawDelta) => {
    if (mode !== 'chase' || !controlsRef.current) return;
    const delta = Math.min(rawDelta, 0.05);
    controlsRef.current.target.x = THREE.MathUtils.damp(controlsRef.current.target.x, heroX, 6, delta);
    controlsRef.current.target.z = THREE.MathUtils.damp(controlsRef.current.target.z, heroZ, 6, delta);
    camera.position.x = THREE.MathUtils.damp(camera.position.x, heroX + 3.2, 4, delta);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, heroZ + 3.8, 4, delta);
    controlsRef.current.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={4}
      maxDistance={26}
      maxPolarAngle={Math.PI / 2.15}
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
}> = ({ level, liveState, palette }) => {
  const tileSize = 48;
  const width = level.gridWidth * tileSize + 32;
  const height = level.gridHeight * tileSize + 32;
  const dirArrow: Record<CardinalDirection, string> = { N: '▲', E: '▶', S: '▼', W: '◀' };

  return (
    <div
      className="w-full h-full flex items-center justify-center p-4"
      style={{ background: `linear-gradient(180deg, ${palette.skyTop}, ${palette.skyBottom})` }}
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
          const color =
            obj.type === 'gem'
              ? '#38BDF8'
              : obj.type === 'key'
                ? '#FBBF24'
                : obj.type === 'switch'
                  ? liveState.activatedSwitchIds.includes(obj.id)
                    ? '#22C55E'
                    : '#F59E0B'
                  : obj.type === 'door'
                    ? liveState.openedDoorIds.includes(obj.id)
                      ? '#10B981'
                      : '#B91C1C'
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
  speedMultiplier = 1,
  onToggleSpeed,
  muted = false,
  onToggleMute,
  focusMode = false,
  onToggleFocusMode,
  compact = false,
}) => {
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('isometric');
  const [resetCounter, setResetCounter] = useState(0);
  const [contextLost, setContextLost] = useState(false);

  const webglAvailable = useMemo(() => supportsWebGL(), []);
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);
  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    []
  );

  const palette = WORLD_PALETTES[level.theme] || WORLD_PALETTES.command_garden;
  const offsetX = (level.gridWidth - 1) / 2;
  const offsetZ = (level.gridHeight - 1) / 2;
  const boardSpan = Math.max(level.gridWidth, level.gridHeight);

  const pathTextures = useMemo(() => {
    const texA = createTileCanvasTexture(palette.pathTop, 'rgba(255,255,255,0.22)');
    const texB = createTileCanvasTexture(palette.pathChecker, 'rgba(255,255,255,0.22)');
    return { texA, texB };
  }, [palette.pathTop, palette.pathChecker]);

  useEffect(() => {
    return () => {
      pathTextures.texA?.dispose();
      pathTextures.texB?.dispose();
    };
  }, [pathTextures]);

  const heroWorldX = liveState.x - offsetX;
  const heroWorldZ = liveState.y - offsetZ;

  // Decorative low-poly trees/crystals placed cleanly on select wall corners
  const decorativeProps = useMemo(() => {
    const props: { x: number; z: number; variant: number }[] = [];
    for (let y = 0; y < level.gridHeight; y++) {
      for (let x = 0; x < level.gridWidth; x++) {
        if (level.tiles[y]?.[x] === 'wall' && (x * 7 + y * 13) % 4 === 0) {
          props.push({ x: x - offsetX, z: y - offsetZ, variant: (x + y) % 2 });
        }
      }
    }
    return props.slice(0, 8);
  }, [level.tiles, level.gridWidth, level.gridHeight, offsetX, offsetZ]);

  const cycleCamera = () => {
    setCameraMode((prev) =>
      prev === 'isometric' ? 'chase' : prev === 'chase' ? 'top' : 'isometric'
    );
  };

  return (
    <div
      className="relative w-full h-full min-h-[280px] overflow-hidden rounded-2xl border border-slate-700/70 select-none"
      style={{
        background: `linear-gradient(180deg, ${palette.skyTop} 0%, ${palette.skyBottom} 100%)`,
      }}
    >
      {webglAvailable && !contextLost ? (
        <Canvas
          shadows={!isSoftwareGl}
          dpr={isSoftwareGl ? [1, 1] : [1, 2]}
          gl={{
            antialias: !isSoftwareGl,
            powerPreference: 'high-performance',
            alpha: true,
          }}
          camera={{ fov: 38, near: 0.1, far: 100, position: [6.5, 7.6, 6.8] }}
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
          <StudioEnvironmentRig fogColor={palette.fog} isSoftwareGl={isSoftwareGl} />

          {/* 3-point sunlit studio lighting */}
          <hemisphereLight args={['#FFFFFF', palette.pathSide, 0.85]} />
          <directionalLight
            position={[9, 14, 7]}
            intensity={1.55}
            color="#FFF7ED"
            castShadow={!isSoftwareGl}
            shadow-mapSize-width={1024}
            shadow-mapSize-height={1024}
            shadow-bias={-0.0004}
          />
          <directionalLight position={[-8, 6, -6]} intensity={0.45} color="#BAE6FD" />

          {/* Floating Island Base Plinth */}
          <mesh position={[0, -0.58, 0]} receiveShadow>
            <boxGeometry args={[level.gridWidth + 0.9, 0.52, level.gridHeight + 0.9]} />
            <meshStandardMaterial color={palette.water} roughness={0.22} metalness={0.18} transparent opacity={0.86} />
          </mesh>
          <mesh position={[0, -0.96, 0]}>
            <boxGeometry args={[level.gridWidth + 0.5, 0.28, level.gridHeight + 0.5]} />
            <meshStandardMaterial color={palette.wallSide} roughness={0.85} metalness={0.1} />
          </mesh>

          {/* Maze Tile Grid */}
          {level.tiles.map((row, y) =>
            row.map((tile, x) => {
              if (tile === 'void') return null;
              const wx = x - offsetX;
              const wz = y - offsetZ;
              const isChecker = (x + y) % 2 === 1;

              if (tile === 'water') {
                return (
                  <mesh key={`${x}-${y}`} position={[wx, -0.14, wz]} receiveShadow>
                    <boxGeometry args={[0.98, 0.44, 0.98]} />
                    <meshStandardMaterial
                      color={palette.water}
                      roughness={0.15}
                      metalness={0.2}
                      transparent
                      opacity={0.85}
                    />
                  </mesh>
                );
              }

              if (tile === 'bridge') {
                return (
                  <group key={`${x}-${y}`} position={[wx, 0, wz]}>
                    <mesh position={[0, -0.18, 0]}>
                      <boxGeometry args={[0.98, 0.36, 0.98]} />
                      <meshStandardMaterial color={palette.water} roughness={0.18} transparent opacity={0.82} />
                    </mesh>
                    {liveState.bridgesActive && (
                      <mesh position={[0, 0.14, 0]} castShadow receiveShadow>
                        <boxGeometry args={[0.92, 0.18, 0.92]} />
                        <meshStandardMaterial
                          color={palette.bridge}
                          emissive={palette.bridge}
                          emissiveIntensity={0.25}
                          roughness={0.35}
                          metalness={0.4}
                        />
                      </mesh>
                    )}
                  </group>
                );
              }

              if (tile === 'wall') {
                return (
                  <group key={`${x}-${y}`} position={[wx, 0, wz]}>
                    <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
                      <boxGeometry args={[0.96, 1.0, 0.96]} />
                      <meshStandardMaterial color={palette.wallSide} roughness={0.78} metalness={0.12} />
                    </mesh>
                    <mesh position={[0, 0.78, 0]} castShadow receiveShadow>
                      <boxGeometry args={[0.98, 0.1, 0.98]} />
                      <meshStandardMaterial color={palette.wallTop} roughness={0.65} metalness={0.18} />
                    </mesh>
                  </group>
                );
              }

              if (tile === 'hazard') {
                return (
                  <group key={`${x}-${y}`} position={[wx, 0, wz]}>
                    <mesh position={[0, 0, 0]} receiveShadow>
                      <boxGeometry args={[0.96, 0.5, 0.96]} />
                      <meshStandardMaterial color="#1E293B" roughness={0.5} metalness={0.4} />
                    </mesh>
                    <mesh position={[0, 0.27, 0]}>
                      <boxGeometry args={[0.72, 0.06, 0.72]} />
                      <meshStandardMaterial
                        color={palette.hazard}
                        emissive={palette.hazard}
                        emissiveIntensity={1.1}
                        roughness={0.2}
                      />
                    </mesh>
                  </group>
                );
              }

              // Walkable path or goal tile
              return (
                <group key={`${x}-${y}`} position={[wx, 0, wz]}>
                  <mesh position={[0, -0.05, 0]} receiveShadow>
                    <boxGeometry args={[0.96, 0.42, 0.96]} />
                    <meshStandardMaterial color={palette.pathSide} roughness={0.85} metalness={0.05} />
                  </mesh>
                  <mesh position={[0, 0.2, 0]} receiveShadow>
                    <boxGeometry args={[0.96, 0.12, 0.96]} />
                    <meshStandardMaterial
                      map={isChecker ? pathTextures.texB : pathTextures.texA}
                      color="#FFFFFF"
                      roughness={0.62}
                      metalness={0.06}
                    />
                  </mesh>
                </group>
              );
            })
          )}

          {/* Stylized low-poly flora / crystal props on select wall tops */}
          {decorativeProps.map((prop, idx) => (
            <group key={idx} position={[prop.x, 0.84, prop.z]}>
              <mesh position={[0, 0.14, 0]} castShadow>
                <cylinderGeometry args={[0.07, 0.1, 0.28, 8]} />
                <meshStandardMaterial color="#78350F" roughness={0.9} />
              </mesh>
              <mesh position={[0, 0.44, 0]} castShadow>
                <dodecahedronGeometry args={[0.26, 0]} />
                <meshStandardMaterial
                  color={prop.variant === 0 ? palette.foliageA : palette.foliageB}
                  roughness={0.55}
                  metalness={0.08}
                />
              </mesh>
            </group>
          ))}

          {/* Goal Beacon */}
          <GoalBeacon3D
            x={level.goal.x - offsetX}
            z={level.goal.y - offsetZ}
            reached={Boolean(liveState.goalReached)}
            reducedMotion={reducedMotion}
          />

          {/* Interactive Objects */}
          {level.objects.map((obj) => (
            <LevelObject3D
              key={obj.id}
              obj={obj}
              offsetX={offsetX}
              offsetZ={offsetZ}
              isCollected={liveState.collectedIds.includes(obj.id)}
              isDoorOpen={liveState.openedDoorIds.includes(obj.id)}
              isSwitchActive={liveState.activatedSwitchIds.includes(obj.id)}
              reducedMotion={reducedMotion}
            />
          ))}

          {/* Playable Hero */}
          <PlayableHero3D
            heroStyle={heroStyle}
            targetX={heroWorldX}
            targetZ={heroWorldZ}
            dir={liveState.dir}
            isJumping={Boolean(liveState.isJumping)}
            isColliding={Boolean(liveState.isColliding)}
            goalReached={Boolean(liveState.goalReached)}
            reducedMotion={reducedMotion}
          />

          <CameraRig
            mode={cameraMode}
            boardSpan={boardSpan}
            heroX={heroWorldX}
            heroZ={heroWorldZ}
            resetCounter={resetCounter}
          />
        </Canvas>
      ) : (
        <MazeFallback2D level={level} liveState={liveState} palette={palette} />
      )}

      {/* Compact Mobile-Responsive Viewport Dock (no backdrop-blur over WebGL canvas) */}
      {!compact && (
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full bg-white/92 border border-sky-200 px-1.5 py-0.5 text-[11px] sm:text-xs text-slate-700 shadow-sm">
            <button
              type="button"
              onClick={cycleCamera}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-sky-50 transition-colors cursor-pointer"
              title="Switch 3D camera angle"
            >
              <Camera className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-600" />
              <span className="capitalize font-bold">{cameraMode}</span>
            </button>
            <button
              type="button"
              onClick={() => setResetCounter((c) => c + 1)}
              className="inline-flex items-center justify-center rounded-full p-1 hover:bg-sky-50 transition-colors cursor-pointer"
              title="Reset camera angle"
            >
              <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-600" />
            </button>
          </div>

          <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full bg-white/92 border border-sky-200 px-1.5 py-0.5 text-[11px] sm:text-xs text-slate-700 shadow-sm">
            {onToggleSpeed && (
              <button
                type="button"
                onClick={onToggleSpeed}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-sky-50 transition-colors cursor-pointer font-extrabold text-sky-700"
                title="Toggle playback speed"
              >
                <Gauge className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-600" />
                <span>{speedMultiplier}x</span>
              </button>
            )}
            {onToggleMute && (
              <button
                type="button"
                onClick={onToggleMute}
                className="inline-flex items-center justify-center rounded-full p-1 hover:bg-sky-50 transition-colors cursor-pointer"
                title={muted ? 'Unmute game audio' : 'Mute game audio'}
              >
                {muted ? (
                  <VolumeX className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400" />
                ) : (
                  <Volume2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-600" />
                )}
              </button>
            )}
            {onToggleFocusMode && (
              <button
                type="button"
                onClick={onToggleFocusMode}
                className="inline-flex items-center justify-center rounded-full p-1 hover:bg-sky-50 transition-colors cursor-pointer"
                title={focusMode ? 'Return to split screen' : 'Expand 3D focus view'}
              >
                {focusMode ? (
                  <Minimize2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-600" />
                ) : (
                  <Maximize2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-600" />
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
