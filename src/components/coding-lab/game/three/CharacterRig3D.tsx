import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type {
  CardinalDirection,
  ExecutionStep,
  HeroStyleId,
} from '../../../../../api/_lib/coding-lab-game/types';
import type { CompanionReactionMotion } from '../companions';

export type SpecializedHeroId =
  | 'sky_bird'
  | 'star_rocket'
  | 'prism_drone'
  | 'builder_mech'
  | 'factory_bot'
  | 'arcade_hero';

export function isSpecializedHeroStyle(style: HeroStyleId): style is SpecializedHeroId {
  return (
    style === 'sky_bird' ||
    style === 'star_rocket' ||
    style === 'prism_drone' ||
    style === 'builder_mech' ||
    style === 'factory_bot' ||
    style === 'arcade_hero'
  );
}

const DIR_YAW: Record<CardinalDirection, number> = {
  N: Math.PI,
  E: Math.PI / 2,
  S: 0,
  W: -Math.PI / 2,
};

interface CompanionModel3DProps {
  heroStyle: HeroStyleId;
  stepAction?: ExecutionStep['action'];
  carryingItem?: string | null;
  reducedMotion?: boolean;
  /** Showcase mode lifts the character cleanly onto a pedestal & adds gentle expressive idle */
  showcase?: boolean;
  /** Active click/tap emotional reaction */
  reaction?: { motion: CompanionReactionMotion; triggeredAt: number } | null;
}

/**
 * Refined, smoothly shaded, rounded 3D character models for all 9 Coding Lab companions.
 * Uses high-segment spheres, capsules, toruses, and bevelled cylindrical silhouettes —
 * never crude low-poly cubes — shared across both gameplay and the 3D Character Carousel.
 */
export const CompanionModel3D: React.FC<CompanionModel3DProps> = ({
  heroStyle,
  stepAction,
  carryingItem = null,
  reducedMotion = false,
  showcase = false,
  reaction = null,
}) => {
  const leftWingRef = useRef<THREE.Group>(null);
  const rightWingRef = useRef<THREE.Group>(null);
  const flameRef = useRef<THREE.Mesh>(null);
  const prismRingRef = useRef<THREE.Mesh>(null);
  const prismRing2Ref = useRef<THREE.Mesh>(null);
  const craneArmRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const rotorRefs = useRef<(THREE.Mesh | null)[]>([]);

  useFrame((state, rawDelta) => {
    if (reducedMotion) return;
    const dt = Math.min(0.05, rawDelta);
    const t = state.clock.elapsedTime;

    const reactAge = reaction ? (Date.now() - reaction.triggeredAt) / 1000 : 99;
    const reactActive = reaction && reactAge >= 0 && reactAge < 1.35;
    const reactProgress = reactActive ? reactAge / 1.35 : 0;
    const reactEnv = reactActive ? Math.sin(reactProgress * Math.PI) : 0;
    const motion = reactActive && reaction ? reaction.motion : null;

    // Gentle expressive head look-around + emotional tilt/nod/beep
    if (headRef.current) {
      const lookAmp = showcase ? 0.14 : 0.08;
      let headY = Math.sin(t * 1.4) * lookAmp;
      let headZ = Math.sin(t * 0.9) * 0.04;
      let headX = 0;

      if (motion === 'tilt') {
        headZ = 0.42 * reactEnv;
        headY = Math.sin(reactAge * 9) * 0.25 * reactEnv;
      } else if (motion === 'beep' || motion === 'cheer') {
        headX = -0.22 * Math.abs(Math.sin(reactAge * 10)) * reactEnv;
      } else if (motion === 'wave' || motion === 'salute') {
        headZ = -0.18 * reactEnv;
        headY = 0.16 * reactEnv;
      }

      headRef.current.rotation.y = headY;
      headRef.current.rotation.z = headZ;
      headRef.current.rotation.x = headX;
    }

    // Friendly arm sway + wave / cheer / salute reactions for bipedal bots & arcade hero
    if (leftArmRef.current && rightArmRef.current) {
      const moving =
        stepAction === 'move' || stepAction === 'jump' || stepAction === 'arcade_move';
      const amp = moving ? 0.52 : showcase ? 0.14 : 0.08;
      const spd = moving ? 10 : 2.1;
      let leftX = Math.sin(t * spd) * amp;
      let rightX = -Math.sin(t * spd) * amp;
      let leftZ = 0;
      let rightZ = 0;

      if (motion === 'wave') {
        rightX = -2.35 * reactEnv;
        rightZ = Math.sin(reactAge * 18) * 0.42 * reactEnv;
        leftX = 0.18 * reactEnv;
      } else if (motion === 'cheer' || motion === 'hop') {
        leftX = -2.4 * reactEnv;
        rightX = -2.4 * reactEnv;
        leftZ = -0.35 * reactEnv;
        rightZ = 0.35 * reactEnv;
      } else if (motion === 'salute') {
        rightX = -2.1 * reactEnv;
        rightZ = -0.22 * reactEnv;
      } else if (motion === 'wiggle' || motion === 'beep') {
        leftX = Math.sin(reactAge * 20) * 0.85 * reactEnv;
        rightX = -Math.sin(reactAge * 20) * 0.85 * reactEnv;
      }

      leftArmRef.current.rotation.x = leftX;
      rightArmRef.current.rotation.x = rightX;
      leftArmRef.current.rotation.z = leftZ;
      rightArmRef.current.rotation.z = rightZ;
    }

    // Articulated Sky Bird wings
    if (leftWingRef.current && rightWingRef.current) {
      const excitedFlap = motion === 'hop' || motion === 'cheer' || motion === 'spin';
      const flapSpeed = excitedFlap
        ? 22
        : stepAction === 'fly' || stepAction === 'swoop'
          ? 14
          : showcase
            ? 4.2
            : 6;
      const flapAmp = excitedFlap
        ? 0.85
        : stepAction === 'fly' || stepAction === 'swoop'
          ? 0.62
          : showcase
            ? 0.2
            : 0.28;
      const angle = Math.sin(t * flapSpeed) * flapAmp;
      leftWingRef.current.rotation.z = angle;
      rightWingRef.current.rotation.z = -angle;
    }

    // Star Rocket plasma thruster flame
    if (flameRef.current) {
      const boostScale =
        motion === 'boost' || motion === 'hop'
          ? 1.95
          : stepAction === 'boost'
            ? 1.55
            : stepAction === 'thrust'
              ? 1.25
              : 0.92;
      const flicker = 0.88 + Math.sin(t * 24) * 0.14;
      flameRef.current.scale.set(1, boostScale * flicker, 1);
    }

    // Prism Drone orbiting studio rings
    if (prismRingRef.current) {
      const ringSpeed = motion === 'spin' || motion === 'cheer' ? 9.5 : stepAction === 'stamp' ? 5.5 : 1.7;
      prismRingRef.current.rotation.z = t * ringSpeed;
    }
    if (prismRing2Ref.current) {
      prismRing2Ref.current.rotation.y = -t * (motion === 'spin' ? 6.5 : 1.3);
    }

    // Builder Mech / Factory Bot articulated boom/gripper
    if (craneArmRef.current) {
      const armTarget =
        motion === 'salute' || motion === 'wave' || motion === 'beep'
          ? -0.72 * reactEnv
          : stepAction === 'build' || stepAction === 'process' || stepAction === 'divert'
            ? -0.42
            : Math.sin(t * 1.8) * 0.08;
      craneArmRef.current.rotation.x = THREE.MathUtils.lerp(
        craneArmRef.current.rotation.x,
        armTarget,
        dt * 9
      );
    }

    // Hover Drone spinning smooth rotors
    const rotorRate = motion === 'spin' || motion === 'hop' ? 38 : 18;
    rotorRefs.current.forEach((rotor, idx) => {
      if (!rotor) return;
      rotor.rotation.y += dt * (idx % 2 === 0 ? rotorRate : -rotorRate);
    });
  });

  // 1. EXPLORER BOT — Smooth, glossy, Astro-style friendly rounded robot
  if (heroStyle === 'explorer_bot') {
    return (
      <group>
        {/* Rounded backpack */}
        <mesh position={[0, 0.03, -0.2]} castShadow>
          <capsuleGeometry args={[0.11, 0.14, 14, 24]} />
          <meshStandardMaterial color="#B91C1C" roughness={0.32} metalness={0.22} />
        </mesh>
        {/* Soft sculpted torso */}
        <mesh position={[0, 0.0, 0]} castShadow>
          <capsuleGeometry args={[0.2, 0.16, 16, 28]} />
          <meshStandardMaterial color="#DC2626" roughness={0.28} metalness={0.18} />
        </mesh>
        {/* Glossy white chest plate */}
        <mesh position={[0, 0.02, 0.12]} scale={[1.05, 0.85, 0.65]} castShadow>
          <sphereGeometry args={[0.16, 24, 20]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.22} metalness={0.1} />
        </mesh>
        {/* Warm chest emblem */}
        <mesh position={[0, 0.02, 0.215]}>
          <sphereGeometry args={[0.048, 20, 16]} />
          <meshStandardMaterial
            color="#38BDF8"
            emissive="#0284C7"
            emissiveIntensity={0.45}
            roughness={0.15}
          />
        </mesh>

        {/* Expressive Rounded Head */}
        <group ref={headRef} position={[0, 0.34, 0]}>
          <mesh scale={[1.12, 0.94, 0.96]} castShadow>
            <sphereGeometry args={[0.23, 28, 24]} />
            <meshStandardMaterial color="#F8FAFC" roughness={0.2} metalness={0.12} />
          </mesh>
          {/* Red side ear-pods */}
          <mesh position={[-0.24, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.075, 0.075, 0.06, 20]} />
            <meshStandardMaterial color="#DC2626" roughness={0.3} metalness={0.25} />
          </mesh>
          <mesh position={[0.24, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.075, 0.075, 0.06, 20]} />
            <meshStandardMaterial color="#DC2626" roughness={0.3} metalness={0.25} />
          </mesh>
          {/* Curved glass visor face */}
          <mesh position={[0, 0.0, 0.13]} scale={[1.05, 0.68, 0.65]}>
            <sphereGeometry args={[0.175, 24, 20]} />
            <meshStandardMaterial color="#0F172A" roughness={0.12} metalness={0.55} />
          </mesh>
          {/* Friendly glowing cyan eyes + subtle sparkle */}
          <mesh position={[-0.072, 0.015, 0.235]} scale={[1, 1.15, 0.6]}>
            <sphereGeometry args={[0.036, 18, 16]} />
            <meshStandardMaterial
              color="#7DD3FC"
              emissive="#38BDF8"
              emissiveIntensity={0.75}
              roughness={0.1}
            />
          </mesh>
          <mesh position={[0.072, 0.015, 0.235]} scale={[1, 1.15, 0.6]}>
            <sphereGeometry args={[0.036, 18, 16]} />
            <meshStandardMaterial
              color="#7DD3FC"
              emissive="#38BDF8"
              emissiveIntensity={0.75}
              roughness={0.1}
            />
          </mesh>
          {/* Antenna & beacon pearl */}
          <mesh position={[0, 0.24, -0.02]} castShadow>
            <cylinderGeometry args={[0.016, 0.022, 0.12, 16]} />
            <meshStandardMaterial color="#94A3B8" roughness={0.28} metalness={0.65} />
          </mesh>
          <mesh position={[0, 0.31, -0.02]}>
            <sphereGeometry args={[0.042, 18, 16]} />
            <meshStandardMaterial
              color="#38BDF8"
              emissive="#0EA5E9"
              emissiveIntensity={0.65}
              roughness={0.15}
            />
          </mesh>
        </group>

        {/* Articulated Rounded Arms */}
        <group ref={leftArmRef} position={[-0.25, 0.08, 0]}>
          <mesh position={[0, -0.1, 0]} castShadow>
            <capsuleGeometry args={[0.055, 0.14, 12, 20]} />
            <meshStandardMaterial color="#F1F5F9" roughness={0.28} metalness={0.15} />
          </mesh>
          <mesh position={[0, -0.2, 0.02]} castShadow>
            <sphereGeometry args={[0.062, 18, 16]} />
            <meshStandardMaterial color="#DC2626" roughness={0.32} />
          </mesh>
        </group>
        <group ref={rightArmRef} position={[0.25, 0.08, 0]}>
          <mesh position={[0, -0.1, 0]} castShadow>
            <capsuleGeometry args={[0.055, 0.14, 12, 20]} />
            <meshStandardMaterial color="#F1F5F9" roughness={0.28} metalness={0.15} />
          </mesh>
          <mesh position={[0, -0.2, 0.02]} castShadow>
            <sphereGeometry args={[0.062, 18, 16]} />
            <meshStandardMaterial color="#DC2626" roughness={0.32} />
          </mesh>
        </group>

        {/* Rounded Boots */}
        <mesh position={[-0.1, -0.27, 0.03]} scale={[1, 0.72, 1.35]} castShadow>
          <sphereGeometry args={[0.092, 20, 16]} />
          <meshStandardMaterial color="#1E293B" roughness={0.38} metalness={0.2} />
        </mesh>
        <mesh position={[0.1, -0.27, 0.03]} scale={[1, 0.72, 1.35]} castShadow>
          <sphereGeometry args={[0.092, 20, 16]} />
          <meshStandardMaterial color="#1E293B" roughness={0.38} metalness={0.2} />
        </mesh>
      </group>
    );
  }

  // 2. SKY BIRD — Plump, expressive feathered explorer with sculpted curved wings
  if (heroStyle === 'sky_bird') {
    return (
      <group>
        {/* Plump feathered body */}
        <mesh scale={[1, 1.06, 1.04]} castShadow>
          <sphereGeometry args={[0.28, 32, 24]} />
          <meshStandardMaterial color="#38BDF8" roughness={0.44} metalness={0.04} />
        </mesh>
        {/* Soft cream belly */}
        <mesh position={[0, -0.05, 0.13]} scale={[0.96, 1.0, 0.85]} castShadow>
          <sphereGeometry args={[0.21, 24, 20]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.5} />
        </mesh>
        {/* Rounded explorer ranger hat */}
        <mesh position={[0, 0.25, 0.01]} scale={[1.06, 0.65, 1.06]} castShadow>
          <sphereGeometry args={[0.21, 26, 18]} />
          <meshStandardMaterial color="#D97706" roughness={0.58} />
        </mesh>
        <mesh position={[0, 0.215, 0.03]} rotation={[0.08, 0, 0]} castShadow>
          <cylinderGeometry args={[0.27, 0.28, 0.038, 28]} />
          <meshStandardMaterial color="#B45309" roughness={0.62} />
        </mesh>
        {/* Hat ribbon band */}
        <mesh position={[0, 0.24, 0.01]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.19, 0.022, 12, 28]} />
          <meshStandardMaterial color="#FEF3C7" roughness={0.55} />
        </mesh>
        {/* Expressive glossy eyes with white catchlights */}
        <mesh position={[-0.095, 0.085, 0.245]}>
          <sphereGeometry args={[0.052, 20, 18]} />
          <meshStandardMaterial color="#0F172A" roughness={0.08} metalness={0.15} />
        </mesh>
        <mesh position={[-0.08, 0.105, 0.288]}>
          <sphereGeometry args={[0.016, 12, 12]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        <mesh position={[0.095, 0.085, 0.245]}>
          <sphereGeometry args={[0.052, 20, 18]} />
          <meshStandardMaterial color="#0F172A" roughness={0.08} metalness={0.15} />
        </mesh>
        <mesh position={[0.11, 0.105, 0.288]}>
          <sphereGeometry args={[0.016, 12, 12]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        {/* Warm rosy cheeks */}
        <mesh position={[-0.16, 0.02, 0.21]} scale={[1.2, 0.75, 0.5]}>
          <sphereGeometry args={[0.038, 16, 14]} />
          <meshStandardMaterial color="#FDA4AF" roughness={0.6} />
        </mesh>
        <mesh position={[0.16, 0.02, 0.21]} scale={[1.2, 0.75, 0.5]}>
          <sphereGeometry args={[0.038, 16, 14]} />
          <meshStandardMaterial color="#FDA4AF" roughness={0.6} />
        </mesh>
        {/* Rounded golden beak */}
        <mesh position={[0, 0.02, 0.3]} rotation={[Math.PI / 2, 0, 0]} scale={[1.1, 1, 0.85]} castShadow>
          <coneGeometry args={[0.068, 0.15, 22]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.32} />
        </mesh>
        {/* Smooth Sculpted Articulated Wings */}
        <group ref={leftWingRef} position={[-0.24, 0.04, -0.02]}>
          <mesh position={[-0.13, -0.01, 0]} scale={[1.55, 0.48, 1.05]} rotation={[0, 0.18, 0.1]} castShadow>
            <sphereGeometry args={[0.125, 22, 18]} />
            <meshStandardMaterial color="#0284C7" roughness={0.4} />
          </mesh>
        </group>
        <group ref={rightWingRef} position={[0.24, 0.04, -0.02]}>
          <mesh position={[0.13, -0.01, 0]} scale={[1.55, 0.48, 1.05]} rotation={[0, -0.18, -0.1]} castShadow>
            <sphereGeometry args={[0.125, 22, 18]} />
            <meshStandardMaterial color="#0284C7" roughness={0.4} />
          </mesh>
        </group>
        {/* Rounded tail feather fan */}
        <mesh position={[0, 0.02, -0.27]} rotation={[-0.3, 0, 0]} scale={[1.25, 0.42, 1.15]} castShadow>
          <sphereGeometry args={[0.11, 20, 16]} />
          <meshStandardMaterial color="#0369A1" roughness={0.42} />
        </mesh>
        {/* Cute orange bird feet */}
        <mesh position={[-0.09, -0.27, 0.05]} scale={[1, 0.55, 1.5]} castShadow>
          <sphereGeometry args={[0.055, 16, 14]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.4} />
        </mesh>
        <mesh position={[0.09, -0.27, 0.05]} scale={[1, 0.55, 1.5]} castShadow>
          <sphereGeometry args={[0.055, 16, 14]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.4} />
        </mesh>
        {carryingItem && (
          <mesh position={[0, -0.1, 0.36]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <capsuleGeometry args={[0.036, 0.26, 10, 16]} />
            <meshStandardMaterial
              color={carryingItem === 'chick' ? '#FACC15' : '#92400E'}
              roughness={0.45}
            />
          </mesh>
        )}
      </group>
    );
  }

  // 3. STAR ROCKET — Sleek, retro-futuristic rounded spacecraft (upright in showcase, pitched forward in flight)
  if (heroStyle === 'star_rocket') {
    return (
      <group rotation={showcase ? [0.14, 0, -0.08] : [Math.PI / 2, 0, 0]}>
        {/* Smooth sculpted fuselage capsule */}
        <mesh scale={[1, 1.55, 1]} castShadow>
          <sphereGeometry args={[0.215, 32, 24]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.2} metalness={0.28} />
        </mesh>
        {/* Crimson upper nose fairing */}
        <mesh position={[0, 0.29, 0]} castShadow>
          <coneGeometry args={[0.17, 0.26, 28]} />
          <meshStandardMaterial color="#EF4444" roughness={0.24} metalness={0.24} />
        </mesh>
        {/* Rounded nose cap sphere */}
        <mesh position={[0, 0.41, 0]}>
          <sphereGeometry args={[0.036, 16, 14]} />
          <meshStandardMaterial color="#EF4444" roughness={0.24} metalness={0.24} />
        </mesh>
        {/* Red fuselage collar ring */}
        <mesh position={[0, 0.16, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.195, 0.022, 14, 32]} />
          <meshStandardMaterial color="#DC2626" roughness={0.28} metalness={0.25} />
        </mesh>
        {/* Porthole metallic bezel + glossy sky-blue window */}
        <mesh position={[0, 0.04, 0.185]}>
          <torusGeometry args={[0.085, 0.02, 14, 28]} />
          <meshStandardMaterial color="#334155" roughness={0.25} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.04, 0.175]}>
          <sphereGeometry args={[0.08, 22, 18]} />
          <meshStandardMaterial
            color="#38BDF8"
            emissive="#0284C7"
            emissiveIntensity={0.4}
            roughness={0.1}
            metalness={0.4}
          />
        </mesh>
        {/* 3 Smooth Sculpted Swept Stabilizer Fins */}
        {[0, 1, 2].map((idx) => (
          <group key={idx} rotation={[0, (idx * Math.PI * 2) / 3, 0]}>
            <mesh
              position={[0.21, -0.18, 0]}
              rotation={[0, 0, -0.36]}
              scale={[1.1, 1.5, 0.32]}
              castShadow
            >
              <sphereGeometry args={[0.1, 20, 16]} />
              <meshStandardMaterial color="#DC2626" roughness={0.28} metalness={0.24} />
            </mesh>
          </group>
        ))}
        {/* Smooth Engine Bell Nozzle */}
        <mesh position={[0, -0.32, 0]} castShadow>
          <cylinderGeometry args={[0.11, 0.15, 0.13, 24]} />
          <meshStandardMaterial color="#334155" roughness={0.32} metalness={0.72} />
        </mesh>
        {/* Soft Plasma Thruster Plume */}
        <mesh ref={flameRef} position={[0, -0.48, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.11, 0.3, 24]} />
          <meshStandardMaterial
            color="#FDE047"
            emissive="#F97316"
            emissiveIntensity={1.1}
            transparent
            opacity={0.88}
          />
        </mesh>
      </group>
    );
  }

  // 4. PRISM DRONE — Rounded ceramic & luminous studio drone with smooth dual halo rings
  if (heroStyle === 'prism_drone') {
    return (
      <group>
        {/* Smooth rounded jewel-pink studio body */}
        <mesh scale={[1.08, 0.92, 1.08]} castShadow>
          <sphereGeometry args={[0.24, 32, 24]} />
          <meshStandardMaterial color="#EC4899" roughness={0.2} metalness={0.28} />
        </mesh>
        {/* Top pearl dome */}
        <mesh position={[0, 0.15, 0]} scale={[0.92, 0.65, 0.92]} castShadow>
          <sphereGeometry args={[0.18, 24, 18]} />
          <meshStandardMaterial color="#FDF2F8" roughness={0.22} metalness={0.12} />
        </mesh>
        {/* Glossy face visor & friendly eyes */}
        <mesh position={[0, 0.01, 0.16]} scale={[1.1, 0.65, 0.65]}>
          <sphereGeometry args={[0.15, 22, 18]} />
          <meshStandardMaterial color="#1E1B4B" roughness={0.1} metalness={0.5} />
        </mesh>
        <mesh position={[-0.06, 0.02, 0.245]}>
          <sphereGeometry args={[0.032, 16, 14]} />
          <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={0.7} />
        </mesh>
        <mesh position={[0.06, 0.02, 0.245]}>
          <sphereGeometry args={[0.032, 16, 14]} />
          <meshStandardMaterial color="#F9A8D4" emissive="#F472B6" emissiveIntensity={0.7} />
        </mesh>
        {/* Primary smooth orbiting ring */}
        <mesh ref={prismRingRef} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.35, 0.032, 16, 40]} />
          <meshStandardMaterial
            color="#38BDF8"
            emissive="#0284C7"
            emissiveIntensity={0.4}
            roughness={0.18}
            metalness={0.35}
          />
        </mesh>
        {/* Secondary tilted accent ring */}
        <mesh ref={prismRing2Ref} rotation={[Math.PI / 2.6, 0.4, 0]}>
          <torusGeometry args={[0.31, 0.016, 12, 36]} />
          <meshStandardMaterial color="#FDE047" roughness={0.22} metalness={0.4} />
        </mesh>
        {/* Precision golden stamp nozzle */}
        <mesh position={[0, -0.25, 0]} castShadow>
          <cylinderGeometry args={[0.08, 0.04, 0.14, 22]} />
          <meshStandardMaterial color="#FACC15" roughness={0.26} metalness={0.35} />
        </mesh>
      </group>
    );
  }

  // 5. BUILDER MECH — Rounded, playful Tonka-meets-Astro engineering mech with smooth tracks & crane arm
  if (heroStyle === 'builder_mech') {
    return (
      <group>
        {/* Rounded twin tread pods */}
        {[-0.21, 0.21].map((xPos) => (
          <group key={xPos} position={[xPos, -0.2, 0]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
              <capsuleGeometry args={[0.082, 0.28, 12, 22]} />
              <meshStandardMaterial color="#1E293B" roughness={0.62} metalness={0.22} />
            </mesh>
            {/* Wheel hub accents */}
            <mesh position={[xPos < 0 ? -0.07 : 0.07, 0, -0.1]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.048, 0.048, 0.03, 18]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.35} />
            </mesh>
            <mesh position={[xPos < 0 ? -0.07 : 0.07, 0, 0.1]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.048, 0.048, 0.03, 18]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.35} />
            </mesh>
          </group>
        ))}
        {/* Smooth rounded golden-amber cab */}
        <mesh position={[0, 0.03, 0]} scale={[1.15, 0.95, 1.05]} castShadow>
          <sphereGeometry args={[0.23, 28, 22]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.3} metalness={0.22} />
        </mesh>
        {/* Rounded safety hard-hat dome */}
        <mesh position={[0, 0.22, 0]} scale={[1.05, 0.62, 1.05]} castShadow>
          <sphereGeometry args={[0.19, 24, 18]} />
          <meshStandardMaterial color="#EA580C" roughness={0.32} />
        </mesh>
        {/* Safety beacon pearl */}
        <mesh position={[0, 0.34, 0]}>
          <sphereGeometry args={[0.055, 18, 16]} />
          <meshStandardMaterial color="#FDE047" emissive="#F59E0B" emissiveIntensity={0.65} />
        </mesh>
        {/* Visor & expressive eyes */}
        <mesh position={[0, 0.06, 0.16]} scale={[1.1, 0.62, 0.6]}>
          <sphereGeometry args={[0.155, 22, 18]} />
          <meshStandardMaterial color="#0F172A" roughness={0.14} metalness={0.5} />
        </mesh>
        <mesh position={[-0.065, 0.065, 0.245]}>
          <sphereGeometry args={[0.03, 16, 14]} />
          <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={0.7} />
        </mesh>
        <mesh position={[0.065, 0.065, 0.245]}>
          <sphereGeometry args={[0.03, 16, 14]} />
          <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={0.7} />
        </mesh>
        {/* Smooth articulated crane boom */}
        <group ref={craneArmRef} position={[0.22, 0.14, 0.06]}>
          <mesh position={[0.02, 0.08, 0.16]} rotation={[0.55, 0, 0]} castShadow>
            <capsuleGeometry args={[0.044, 0.28, 12, 18]} />
            <meshStandardMaterial color="#475569" roughness={0.32} metalness={0.58} />
          </mesh>
          <mesh position={[0.02, 0.02, 0.31]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <capsuleGeometry args={[0.038, 0.12, 10, 16]} />
            <meshStandardMaterial color="#EA580C" roughness={0.32} />
          </mesh>
        </group>
      </group>
    );
  }

  // 6. FACTORY BOT — Polished cobalt-and-ceramic robotics operator with friendly glowing visor
  if (heroStyle === 'factory_bot') {
    return (
      <group>
        {/* Smooth hovering base ring */}
        <mesh position={[0, -0.25, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.18, 0.035, 14, 28]} />
          <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.6} />
        </mesh>
        {/* Tapered cobalt torso */}
        <mesh position={[0, -0.04, 0]} castShadow>
          <capsuleGeometry args={[0.2, 0.18, 16, 28]} />
          <meshStandardMaterial color="#0284C7" roughness={0.26} metalness={0.34} />
        </mesh>
        {/* Chest telemetry badge */}
        <mesh position={[0, -0.02, 0.195]} scale={[1.2, 0.7, 0.5]}>
          <sphereGeometry args={[0.06, 18, 14]} />
          <meshStandardMaterial color="#22D3EE" emissive="#06B6D4" emissiveIntensity={0.55} />
        </mesh>
        {/* Rounded ceramic head */}
        <group ref={headRef} position={[0, 0.28, 0]}>
          <mesh scale={[1.15, 0.88, 0.96]} castShadow>
            <sphereGeometry args={[0.2, 28, 22]} />
            <meshStandardMaterial color="#F8FAFC" roughness={0.2} metalness={0.14} />
          </mesh>
          <mesh position={[0, 0, 0.13]} scale={[1.15, 0.56, 0.55]}>
            <sphereGeometry args={[0.15, 22, 18]} />
            <meshStandardMaterial color="#0F172A" roughness={0.1} metalness={0.55} />
          </mesh>
          {/* Glowing optical scanner bar */}
          <mesh position={[0, 0, 0.215]} rotation={[0, 0, Math.PI / 2]}>
            <capsuleGeometry args={[0.024, 0.12, 10, 16]} />
            <meshStandardMaterial color="#22D3EE" emissive="#06B6D4" emissiveIntensity={0.85} />
          </mesh>
        </group>
        {/* Twin articulated gripper arms */}
        <group ref={craneArmRef} position={[0.25, 0.04, 0.05]}>
          <mesh position={[0, -0.02, 0.12]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <capsuleGeometry args={[0.042, 0.18, 10, 18]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.32} metalness={0.35} />
          </mesh>
        </group>
        <group ref={leftArmRef} position={[-0.25, 0.04, 0.03]}>
          <mesh position={[0, -0.06, 0.06]} rotation={[0.5, 0, 0]} castShadow>
            <capsuleGeometry args={[0.042, 0.14, 10, 18]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.32} metalness={0.35} />
          </mesh>
        </group>
      </group>
    );
  }

  // 7. ARCADE HERO — Cheerful sunlit star-crest mascot with rounded red sneakers
  if (heroStyle === 'arcade_hero') {
    return (
      <group>
        {/* Warm rounded golden mascot body */}
        <mesh position={[0, 0.04, 0]} scale={[1.04, 1.0, 1.0]} castShadow>
          <sphereGeometry args={[0.27, 32, 24]} />
          <meshStandardMaterial color="#FACC15" roughness={0.28} metalness={0.08} />
        </mesh>
        {/* Rounded playful star-tuft crown */}
        <mesh position={[0, 0.31, 0]} castShadow>
          <coneGeometry args={[0.1, 0.18, 22]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.32} />
        </mesh>
        <mesh position={[-0.1, 0.27, 0]} rotation={[0, 0, 0.45]} castShadow>
          <coneGeometry args={[0.075, 0.14, 18]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.32} />
        </mesh>
        <mesh position={[0.1, 0.27, 0]} rotation={[0, 0, -0.45]} castShadow>
          <coneGeometry args={[0.075, 0.14, 18]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.32} />
        </mesh>
        {/* Expressive glossy eyes with catchlights */}
        <mesh position={[-0.09, 0.09, 0.235]}>
          <sphereGeometry args={[0.048, 18, 16]} />
          <meshStandardMaterial color="#0F172A" roughness={0.08} />
        </mesh>
        <mesh position={[-0.078, 0.106, 0.275]}>
          <sphereGeometry args={[0.015, 10, 10]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        <mesh position={[0.09, 0.09, 0.235]}>
          <sphereGeometry args={[0.048, 18, 16]} />
          <meshStandardMaterial color="#0F172A" roughness={0.08} />
        </mesh>
        <mesh position={[0.102, 0.106, 0.275]}>
          <sphereGeometry args={[0.015, 10, 10]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        {/* Rosy cheeks */}
        <mesh position={[-0.155, 0.02, 0.205]} scale={[1.2, 0.7, 0.5]}>
          <sphereGeometry args={[0.036, 14, 12]} />
          <meshStandardMaterial color="#FB7185" roughness={0.55} />
        </mesh>
        <mesh position={[0.155, 0.02, 0.205]} scale={[1.2, 0.7, 0.5]}>
          <sphereGeometry args={[0.036, 14, 12]} />
          <meshStandardMaterial color="#FB7185" roughness={0.55} />
        </mesh>
        {/* Cute rounded arms */}
        <group ref={leftArmRef} position={[-0.27, 0.02, 0.02]}>
          <mesh rotation={[0, 0, 0.35]} castShadow>
            <capsuleGeometry args={[0.052, 0.11, 10, 16]} />
            <meshStandardMaterial color="#FACC15" roughness={0.3} />
          </mesh>
        </group>
        <group ref={rightArmRef} position={[0.27, 0.02, 0.02]}>
          <mesh rotation={[0, 0, -0.35]} castShadow>
            <capsuleGeometry args={[0.052, 0.11, 10, 16]} />
            <meshStandardMaterial color="#FACC15" roughness={0.3} />
          </mesh>
        </group>
        {/* Rounded bouncy red sneakers with white soles */}
        {[-0.11, 0.11].map((xPos) => (
          <group key={xPos} position={[xPos, -0.24, 0.04]}>
            <mesh scale={[1, 0.72, 1.45]} castShadow>
              <sphereGeometry args={[0.082, 20, 16]} />
              <meshStandardMaterial color="#E11D48" roughness={0.32} />
            </mesh>
            <mesh position={[0, -0.045, 0]} scale={[1.04, 0.3, 1.48]}>
              <sphereGeometry args={[0.082, 18, 12]} />
              <meshStandardMaterial color="#F8FAFC" roughness={0.45} />
            </mesh>
          </group>
        ))}
      </group>
    );
  }

  // 8. SOLAR ROVER (autonomous_rover) — Smooth rounded 4-wheel exploration rover with sensor head
  if (heroStyle === 'autonomous_rover') {
    return (
      <group>
        {/* Sculpted aerodynamic rover chassis */}
        <mesh position={[0, -0.05, 0]} scale={[1.25, 0.72, 1.48]} castShadow>
          <sphereGeometry args={[0.22, 28, 22]} />
          <meshStandardMaterial color="#0EA5E9" roughness={0.26} metalness={0.24} />
        </mesh>
        {/* Top glossy solar deck */}
        <mesh position={[0, 0.08, -0.02]} scale={[1.05, 0.22, 1.15]} castShadow>
          <sphereGeometry args={[0.19, 24, 16]} />
          <meshStandardMaterial color="#1E3A8A" roughness={0.2} metalness={0.55} />
        </mesh>
        {/* Front glowing headlights */}
        <mesh position={[-0.12, -0.04, 0.3]}>
          <sphereGeometry args={[0.036, 16, 14]} />
          <meshStandardMaterial color="#FEF08A" emissive="#FACC15" emissiveIntensity={0.85} />
        </mesh>
        <mesh position={[0.12, -0.04, 0.3]}>
          <sphereGeometry args={[0.036, 16, 14]} />
          <meshStandardMaterial color="#FEF08A" emissive="#FACC15" emissiveIntensity={0.85} />
        </mesh>
        {/* 4 Smooth Rounded Tires with golden rims */}
        {[
          [-0.26, -0.18, 0.16],
          [0.26, -0.18, 0.16],
          [-0.26, -0.18, -0.16],
          [0.26, -0.18, -0.16],
        ].map(([wx, wy, wz], idx) => (
          <group key={idx} position={[wx, wy, wz]} rotation={[0, 0, Math.PI / 2]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.105, 0.105, 0.09, 24]} />
              <meshStandardMaterial color="#1E293B" roughness={0.7} />
            </mesh>
            <mesh>
              <cylinderGeometry args={[0.055, 0.055, 0.098, 18]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.3} metalness={0.4} />
            </mesh>
          </group>
        ))}
        {/* Sensor mast & friendly rounded camera head */}
        <mesh position={[0, 0.2, 0.04]} castShadow>
          <cylinderGeometry args={[0.032, 0.04, 0.22, 18]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.55} />
        </mesh>
        <group ref={headRef} position={[0, 0.34, 0.05]}>
          <mesh scale={[1.3, 0.8, 0.9]} castShadow>
            <sphereGeometry args={[0.13, 24, 18]} />
            <meshStandardMaterial color="#F8FAFC" roughness={0.2} metalness={0.14} />
          </mesh>
          <mesh position={[0, 0, 0.095]}>
            <sphereGeometry args={[0.055, 20, 16]} />
            <meshStandardMaterial
              color="#38BDF8"
              emissive="#0284C7"
              emissiveIntensity={0.55}
              roughness={0.1}
            />
          </mesh>
        </group>
      </group>
    );
  }

  // 9. HOVER DRONE (hover_drone) — Streamlined turquoise quad-rotor scout with smooth halo guards
  return (
    <group>
      {/* Sleek smooth central pod */}
      <mesh scale={[1.15, 0.78, 1.15]} castShadow>
        <sphereGeometry args={[0.22, 32, 24]} />
        <meshStandardMaterial color="#06B6D4" roughness={0.24} metalness={0.24} />
      </mesh>
      {/* Top ceramic shell */}
      <mesh position={[0, 0.07, 0]} scale={[0.98, 0.56, 0.98]} castShadow>
        <sphereGeometry args={[0.18, 24, 18]} />
        <meshStandardMaterial color="#F8FAFC" roughness={0.2} metalness={0.12} />
      </mesh>
      {/* Expressive front optic lens */}
      <mesh position={[0, -0.01, 0.19]}>
        <torusGeometry args={[0.075, 0.018, 14, 24]} />
        <meshStandardMaterial color="#0F172A" roughness={0.25} metalness={0.5} />
      </mesh>
      <mesh position={[0, -0.01, 0.185]}>
        <sphereGeometry args={[0.068, 20, 16]} />
        <meshStandardMaterial
          color="#38BDF8"
          emissive="#0EA5E9"
          emissiveIntensity={0.65}
          roughness={0.1}
        />
      </mesh>
      {/* 4 Smooth Rotor Arms & Protective Halo Rings */}
      {[
        [-0.25, 0.06, -0.22],
        [0.25, 0.06, -0.22],
        [-0.25, 0.06, 0.22],
        [0.25, 0.06, 0.22],
      ].map(([rx, ry, rz], idx) => (
        <group key={idx} position={[rx, ry, rz]}>
          {/* Guard torus */}
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
            <torusGeometry args={[0.11, 0.018, 12, 24]} />
            <meshStandardMaterial color="#334155" roughness={0.32} metalness={0.45} />
          </mesh>
          {/* Spinning translucent rotor disc */}
          <mesh
            ref={(el) => {
              rotorRefs.current[idx] = el;
            }}
            position={[0, 0.02, 0]}
          >
            <cylinderGeometry args={[0.095, 0.095, 0.012, 20]} />
            <meshStandardMaterial
              color="#7DD3FC"
              transparent
              opacity={0.48}
              roughness={0.15}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
};

interface CharacterRig3DProps {
  heroStyle: HeroStyleId;
  targetX: number;
  targetZ: number;
  altitude?: number;
  dir: CardinalDirection;
  stepAction?: ExecutionStep['action'];
  isJumping?: boolean;
  isColliding?: boolean;
  goalReached?: boolean;
  carryingItem?: string | null;
  reducedMotion?: boolean;
}

/**
 * Animated gameplay rig wrapping the unified CompanionModel3D for any of the 9 companions.
 */
export const CharacterRig3D: React.FC<CharacterRig3DProps> = ({
  heroStyle,
  targetX,
  targetZ,
  altitude = 0,
  dir,
  stepAction,
  isJumping = false,
  isColliding = false,
  goalReached = false,
  carryingItem = null,
  reducedMotion = false,
}) => {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);

  const curPos = useRef(new THREE.Vector3(targetX, 0.45 + altitude * 0.65, targetZ));
  const curYaw = useRef(DIR_YAW[dir]);
  const targetYaw = useMemo(() => DIR_YAW[dir], [dir]);

  useFrame((state, delta) => {
    const dt = Math.min(0.05, delta);
    const t = state.clock.elapsedTime;
    const baseHeight =
      heroStyle === 'star_rocket'
        ? 0.56 + Math.max(0, altitude - 1) * 0.72
        : heroStyle === 'sky_bird'
          ? 0.62 + altitude * 0.35
          : heroStyle === 'prism_drone' || heroStyle === 'hover_drone'
            ? 0.64
            : 0.48;

    const lerpSpeed = reducedMotion ? 18 : 10;
    curPos.current.x = THREE.MathUtils.lerp(curPos.current.x, targetX, Math.min(1, dt * lerpSpeed));
    curPos.current.z = THREE.MathUtils.lerp(curPos.current.z, targetZ, Math.min(1, dt * lerpSpeed));
    curPos.current.y = THREE.MathUtils.lerp(curPos.current.y, baseHeight, Math.min(1, dt * lerpSpeed));

    let yawDiff = targetYaw - curYaw.current;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    curYaw.current += yawDiff * Math.min(1, dt * 12);

    if (rootRef.current) {
      let bobY = 0;
      if (!reducedMotion) {
        if (goalReached) {
          bobY = Math.abs(Math.sin(t * 7)) * 0.26;
        } else if (isJumping || stepAction === 'swoop') {
          bobY = Math.sin(t * 10) * 0.16;
        } else if (
          heroStyle === 'sky_bird' ||
          heroStyle === 'star_rocket' ||
          heroStyle === 'prism_drone' ||
          heroStyle === 'hover_drone'
        ) {
          bobY = Math.sin(t * 3.1) * 0.075;
        } else {
          bobY = Math.sin(t * 2.4) * 0.025;
        }
      }
      const shakeX = isColliding && !reducedMotion ? Math.sin(t * 42) * 0.09 : 0;
      rootRef.current.position.set(curPos.current.x + shakeX, curPos.current.y + bobY, curPos.current.z);
      rootRef.current.rotation.y =
        goalReached && !reducedMotion ? curYaw.current + t * 2.2 : curYaw.current;
    }

    if (bodyRef.current && !reducedMotion) {
      const pitchTarget =
        stepAction === 'thrust' || stepAction === 'boost' || stepAction === 'fly'
          ? 0.16
          : stepAction === 'swoop'
            ? 0.26
            : 0;
      bodyRef.current.rotation.x = THREE.MathUtils.lerp(bodyRef.current.rotation.x, pitchTarget, dt * 8);
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={bodyRef}>
        <CompanionModel3D
          heroStyle={heroStyle}
          stepAction={stepAction}
          carryingItem={carryingItem}
          reducedMotion={reducedMotion}
        />
      </group>
    </group>
  );
};
