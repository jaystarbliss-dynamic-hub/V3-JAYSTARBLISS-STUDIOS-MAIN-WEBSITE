import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type {
  CardinalDirection,
  ExecutionStep,
  HeroStyleId,
} from '../../../../../api/_lib/coding-lab-game/types';
import type { CompanionReactionMotion } from '../companions';
import { getCachedPbrMaps } from './proceduralTextures';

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
 * Reusable photorealistic wet corneal eye assembly (sclera + deep iris + dark pupil +
 * corneal glossy clearcoat dome + dual specular catchlights, inspired by REALISM).
 */
const PhotorealEye3D: React.FC<{
  position: [number, number, number];
  radius?: number;
  irisColor?: string;
  scleraColor?: string;
  rotation?: [number, number, number];
}> = ({
  position,
  radius = 0.056,
  irisColor = '#0284C7',
  scleraColor = '#FFFFFF',
  rotation = [0, 0, 0],
}) => (
  <group position={position} rotation={rotation}>
    {/* Outer glossy corneal dome / sclera */}
    <mesh>
      <sphereGeometry args={[radius, 22, 22]} />
      <meshPhysicalMaterial
        color={scleraColor}
        roughness={0.08}
        metalness={0.0}
        clearcoat={1.0}
        clearcoatRoughness={0.04}
      />
    </mesh>
    {/* Deep coloured iris ring */}
    <mesh position={[0, 0, radius * 0.62]} scale={[0.72, 0.72, 0.45]}>
      <sphereGeometry args={[radius, 20, 18]} />
      <meshPhysicalMaterial
        color={irisColor}
        roughness={0.18}
        metalness={0.1}
        clearcoat={0.9}
        clearcoatRoughness={0.05}
      />
    </mesh>
    {/* Jet-black glossy pupil */}
    <mesh position={[0, 0, radius * 0.8]} scale={[0.46, 0.46, 0.32]}>
      <sphereGeometry args={[radius, 18, 16]} />
      <meshPhysicalMaterial
        color="#050814"
        roughness={0.04}
        metalness={0.05}
        clearcoat={1.0}
        clearcoatRoughness={0.02}
      />
    </mesh>
    {/* Primary & secondary bright corneal specular catchlights */}
    <mesh position={[-radius * 0.28, radius * 0.3, radius * 0.96]}>
      <sphereGeometry args={[radius * 0.21, 10, 10]} />
      <meshBasicMaterial color="#FFFFFF" />
    </mesh>
    <mesh position={[radius * 0.24, -radius * 0.16, radius * 0.94]}>
      <sphereGeometry args={[radius * 0.1, 8, 8]} />
      <meshBasicMaterial color="#E0F2FE" />
    </mesh>
  </group>
);

/**
 * Photorealistic PBR 3D character models for all 9 Coding Lab companions.
 * Uses REALISM-inspired multi-channel procedural PBR maps (paired albedo + bump + roughness),
 * MeshPhysicalMaterial clearcoat/sheen/anisotropy, wet corneal eyes, glass visors,
 * precision joints, layered feathers, carbon-weave frames, and ribbed rubber treads.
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
  const flameOuterRef = useRef<THREE.Mesh>(null);
  const prismRingRef = useRef<THREE.Mesh>(null);
  const prismRing2Ref = useRef<THREE.Mesh>(null);
  const craneArmRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const rotorRefs = useRef<(THREE.Group | null)[]>([]);
  const wheelRefs = useRef<(THREE.Group | null)[]>([]);

  const pbr = useMemo(
    () => ({
      ceramic: getCachedPbrMaps('ceramic_panel', 2, 2, 4),
      metal: getCachedPbrMaps('brushed_metal', 2, 2, 4),
      carbon: getCachedPbrMaps('carbon_weave', 3, 3, 4),
      feather: getCachedPbrMaps('feather_plume', 2, 2, 4),
      rubber: getCachedPbrMaps('rubber_tread', 2, 2, 4),
      solar: getCachedPbrMaps('solar_cells', 2, 2, 4),
    }),
    []
  );

  useFrame((state, rawDelta) => {
    if (reducedMotion) return;
    const dt = Math.min(0.05, rawDelta);
    const t = state.clock.elapsedTime;

    const reactAge = reaction ? (Date.now() - reaction.triggeredAt) / 1000 : 99;
    const reactActive = reaction && reactAge >= 0 && reactAge < 1.35;
    const reactProgress = reactActive ? reactAge / 1.35 : 0;
    const reactEnv = reactActive ? Math.sin(reactProgress * Math.PI) : 0;

    if (leftWingRef.current && rightWingRef.current) {
      const reactFlapBoost = reactActive ? 0.52 * reactEnv : 0;
      const flapFreq = reactActive ? 15 : stepAction === 'fly' || stepAction === 'move' ? 11.5 : 5.2;
      const flapAmp =
        (stepAction === 'fly' || stepAction === 'move' ? 0.56 : 0.24) + reactFlapBoost;
      const flap = Math.sin(t * flapFreq) * flapAmp;
      leftWingRef.current.rotation.z = 0.24 + flap;
      rightWingRef.current.rotation.z = -0.24 - flap;
    }

    if (flameRef.current) {
      const boost = reactActive ? 1.55 : stepAction === 'move' || stepAction === 'fly' ? 1.38 : 1.0;
      const flicker = (0.86 + Math.sin(t * 28) * 0.16) * boost;
      flameRef.current.scale.set(1, flicker, 1);
    }
    if (flameOuterRef.current) {
      const boost = reactActive ? 1.45 : stepAction === 'move' || stepAction === 'fly' ? 1.28 : 1.0;
      const flicker = (0.9 + Math.cos(t * 22) * 0.14) * boost;
      flameOuterRef.current.scale.set(1.04, flicker, 1.04);
    }

    if (prismRingRef.current) {
      const speedMult = reactActive ? 3.4 : 1;
      prismRingRef.current.rotation.z += dt * 1.45 * speedMult;
      prismRingRef.current.rotation.x = Math.sin(t * 1.4) * 0.42;
    }
    if (prismRing2Ref.current) {
      const speedMult = reactActive ? 3.4 : 1;
      prismRing2Ref.current.rotation.y -= dt * 1.9 * speedMult;
      prismRing2Ref.current.rotation.z = Math.cos(t * 1.1) * 0.52;
    }

    if (craneArmRef.current) {
      const target = reactActive
        ? -0.68 * reactEnv
        : stepAction === 'build' || stepAction === 'deliver' || stepAction === 'activate_switch'
          ? -0.45
          : Math.sin(t * 2.2) * 0.08;
      craneArmRef.current.rotation.x = THREE.MathUtils.damp(
        craneArmRef.current.rotation.x,
        target,
        9,
        dt
      );
    }

    if (headRef.current && showcase) {
      const nodBoost = reactActive && reaction?.motion === 'tilt' ? 0.34 * reactEnv : 0;
      headRef.current.rotation.y = Math.sin(t * 1.35) * 0.16;
      headRef.current.rotation.z = Math.sin(t * 0.9) * 0.055 + nodBoost;
    }

    if (leftArmRef.current && rightArmRef.current) {
      const isWave =
        reactActive &&
        (reaction?.motion === 'wave' ||
          reaction?.motion === 'cheer' ||
          reaction?.motion === 'salute');
      if (isWave) {
        rightArmRef.current.rotation.z = -0.22 - (1.85 + Math.sin(t * 18) * 0.36) * reactEnv;
        leftArmRef.current.rotation.z =
          reaction?.motion === 'cheer' ? 0.22 + (1.7 + Math.cos(t * 16) * 0.28) * reactEnv : 0.2;
      } else {
        const swing = stepAction === 'move' ? Math.sin(t * 10) * 0.45 : Math.sin(t * 2.2) * 0.08;
        leftArmRef.current.rotation.x = swing;
        rightArmRef.current.rotation.x = -swing;
        leftArmRef.current.rotation.z = THREE.MathUtils.damp(leftArmRef.current.rotation.z, 0.16, 8, dt);
        rightArmRef.current.rotation.z = THREE.MathUtils.damp(rightArmRef.current.rotation.z, -0.16, 8, dt);
      }
    }

    const rotorSpin = reactActive ? 34 : 20;
    for (const r of rotorRefs.current) {
      if (r) r.rotation.y += dt * rotorSpin;
    }

    if (stepAction === 'move' || reactActive) {
      const wheelSpin = reactActive ? 9 : 7;
      for (const w of wheelRefs.current) {
        if (w) w.rotation.x += dt * wheelSpin;
      }
    }
  });

  // =========================================================================
  // 1. SKY BIRD — Photorealistic Sculpted Azure Songbird (Velvet Plumage Sheen,
  //    Layered Articulated Flight Feathers, Wet Corneal Eyes, Carved Beak)
  // =========================================================================
  if (heroStyle === 'sky_bird') {
    return (
      <group>
        {/* Sculpted aerodynamic plumage torso */}
        <mesh position={[0, 0.42, 0]} scale={[1.02, 0.95, 1.18]} castShadow receiveShadow>
          <sphereGeometry args={[0.255, 32, 26]} />
          <meshPhysicalMaterial
            color="#0EA5E9"
            map={pbr.feather?.map}
            bumpMap={pbr.feather?.bumpMap}
            bumpScale={0.014}
            roughnessMap={pbr.feather?.roughnessMap}
            roughness={0.62}
            metalness={0.02}
            sheen={0.85}
            sheenRoughness={0.42}
            sheenColor="#BAE6FD"
          />
        </mesh>
        {/* Soft warm down breast feathers */}
        <mesh position={[0, 0.36, 0.145]} scale={[0.84, 0.78, 0.72]} castShadow>
          <sphereGeometry args={[0.205, 28, 22]} />
          <meshPhysicalMaterial
            color="#FFFBF0"
            map={pbr.feather?.map}
            bumpMap={pbr.feather?.bumpMap}
            bumpScale={0.01}
            roughness={0.68}
            sheen={0.9}
            sheenRoughness={0.48}
            sheenColor="#FFFFFF"
          />
        </mesh>
        {/* Neck ruff feather transition */}
        <mesh position={[0, 0.56, 0.04]} rotation={[Math.PI / 2, 0, 0]} scale={[1, 1.08, 0.75]}>
          <torusGeometry args={[0.135, 0.042, 14, 28]} />
          <meshPhysicalMaterial
            color="#38BDF8"
            roughness={0.58}
            sheen={0.85}
            sheenColor="#E0F2FE"
          />
        </mesh>

        {/* Expressive sculpted head */}
        <group ref={headRef} position={[0, 0.71, 0.095]}>
          <mesh castShadow receiveShadow>
            <sphereGeometry args={[0.205, 32, 26]} />
            <meshPhysicalMaterial
              color="#0284C7"
              map={pbr.feather?.map}
              bumpMap={pbr.feather?.bumpMap}
              bumpScale={0.012}
              roughness={0.56}
              sheen={0.85}
              sheenRoughness={0.4}
              sheenColor="#7DD3FC"
            />
          </mesh>
          {/* Soft cream cheek mask */}
          <mesh position={[-0.105, -0.025, 0.14]} scale={[0.9, 0.75, 0.55]}>
            <sphereGeometry args={[0.075, 16, 14]} />
            <meshPhysicalMaterial color="#F8FAFC" roughness={0.72} sheen={0.75} sheenColor="#FFFFFF" />
          </mesh>
          <mesh position={[0.105, -0.025, 0.14]} scale={[0.9, 0.75, 0.55]}>
            <sphereGeometry args={[0.075, 16, 14]} />
            <meshPhysicalMaterial color="#F8FAFC" roughness={0.72} sheen={0.75} sheenColor="#FFFFFF" />
          </mesh>
          {/* Layered sculpted crown crest plumes */}
          <mesh position={[0, 0.205, -0.02]} rotation={[-0.3, 0, 0]} castShadow>
            <capsuleGeometry args={[0.036, 0.11, 10, 16]} />
            <meshPhysicalMaterial color="#38BDF8" roughness={0.48} sheen={0.9} sheenColor="#E0F2FE" />
          </mesh>
          <mesh position={[0, 0.17, -0.09]} rotation={[-0.65, 0, 0]} castShadow>
            <capsuleGeometry args={[0.028, 0.095, 10, 14]} />
            <meshPhysicalMaterial color="#0369A1" roughness={0.5} sheen={0.8} sheenColor="#BAE6FD" />
          </mesh>
          <mesh position={[0, 0.13, -0.14]} rotation={[-0.95, 0, 0]}>
            <capsuleGeometry args={[0.022, 0.07, 8, 12]} />
            <meshPhysicalMaterial color="#7DD3FC" roughness={0.5} sheen={0.8} />
          </mesh>

          {/* Glossy keratin carved upper & lower beak */}
          <mesh position={[0, -0.006, 0.245]} rotation={[Math.PI / 2 + 0.08, 0, 0]} castShadow>
            <coneGeometry args={[0.064, 0.175, 20]} />
            <meshPhysicalMaterial
              color="#F59E0B"
              roughness={0.24}
              metalness={0.04}
              clearcoat={0.72}
              clearcoatRoughness={0.18}
            />
          </mesh>
          <mesh position={[0, -0.045, 0.215]} rotation={[Math.PI / 2 + 0.22, 0, 0]}>
            <coneGeometry args={[0.044, 0.115, 16]} />
            <meshPhysicalMaterial color="#D97706" roughness={0.28} clearcoat={0.5} />
          </mesh>

          {/* Realistic corneal wet eyes with deep sapphire iris & catchlights */}
          <PhotorealEye3D position={[-0.094, 0.042, 0.155]} radius={0.052} irisColor="#0C4A6E" />
          <PhotorealEye3D position={[0.094, 0.042, 0.155]} radius={0.052} irisColor="#0C4A6E" />

          {/* Subtle warm coral blush accents */}
          <mesh position={[-0.132, -0.032, 0.135]} scale={[1.15, 0.65, 0.5]}>
            <sphereGeometry args={[0.026, 12, 10]} />
            <meshStandardMaterial color="#FB7185" roughness={0.62} />
          </mesh>
          <mesh position={[0.132, -0.032, 0.135]} scale={[1.15, 0.65, 0.5]}>
            <sphereGeometry args={[0.026, 12, 10]} />
            <meshStandardMaterial color="#FB7185" roughness={0.62} />
          </mesh>
        </group>

        {/* Articulated Left Wing with layered primary & secondary feathers */}
        <group ref={leftWingRef} position={[-0.22, 0.46, 0.01]}>
          <mesh position={[-0.15, 0, -0.01]} rotation={[0.08, 0.1, 0.16]} scale={[1.38, 0.34, 0.78]} castShadow>
            <sphereGeometry args={[0.155, 22, 18]} />
            <meshPhysicalMaterial
              color="#0284C7"
              map={pbr.feather?.map}
              bumpMap={pbr.feather?.bumpMap}
              bumpScale={0.014}
              roughness={0.52}
              sheen={0.85}
              sheenColor="#BAE6FD"
            />
          </mesh>
          {/* Individual fanned primary flight feathers */}
          {[0, 1, 2].map((i) => (
            <mesh
              key={i}
              position={[-0.29 - i * 0.035, -0.025 - i * 0.012, -0.055 - i * 0.042]}
              rotation={[0.08, 0.18 + i * 0.1, 1.38 + i * 0.1]}
              castShadow
            >
              <capsuleGeometry args={[0.028 - i * 0.003, 0.14 - i * 0.015, 8, 12]} />
              <meshPhysicalMaterial
                color={i === 0 ? '#0369A1' : i === 1 ? '#0EA5E9' : '#38BDF8'}
                roughness={0.46}
                sheen={0.85}
                sheenColor="#E0F2FE"
              />
            </mesh>
          ))}
        </group>

        {/* Articulated Right Wing with layered primary & secondary feathers */}
        <group ref={rightWingRef} position={[0.22, 0.46, 0.01]}>
          <mesh position={[0.15, 0, -0.01]} rotation={[0.08, -0.1, -0.16]} scale={[1.38, 0.34, 0.78]} castShadow>
            <sphereGeometry args={[0.155, 22, 18]} />
            <meshPhysicalMaterial
              color="#0284C7"
              map={pbr.feather?.map}
              bumpMap={pbr.feather?.bumpMap}
              bumpScale={0.014}
              roughness={0.52}
              sheen={0.85}
              sheenColor="#BAE6FD"
            />
          </mesh>
          {[0, 1, 2].map((i) => (
            <mesh
              key={i}
              position={[0.29 + i * 0.035, -0.025 - i * 0.012, -0.055 - i * 0.042]}
              rotation={[0.08, -0.18 - i * 0.1, -1.38 - i * 0.1]}
              castShadow
            >
              <capsuleGeometry args={[0.028 - i * 0.003, 0.14 - i * 0.015, 8, 12]} />
              <meshPhysicalMaterial
                color={i === 0 ? '#0369A1' : i === 1 ? '#0EA5E9' : '#38BDF8'}
                roughness={0.46}
                sheen={0.85}
                sheenColor="#E0F2FE"
              />
            </mesh>
          ))}
        </group>

        {/* Fanned layered tail plumes */}
        {[-0.22, 0, 0.22].map((angle, i) => (
          <mesh
            key={i}
            position={[angle * 0.24, 0.37, -0.3]}
            rotation={[1.15, angle * 0.8, 0]}
            castShadow
          >
            <capsuleGeometry args={[0.036, 0.16, 10, 14]} />
            <meshPhysicalMaterial
              color={i === 1 ? '#0369A1' : '#0284C7'}
              roughness={0.5}
              sheen={0.8}
              sheenColor="#7DD3FC"
            />
          </mesh>
        ))}

        {/* Articulated avian legs & three-toed talons */}
        {[-0.085, 0.085].map((lx, idx) => (
          <group key={idx} position={[lx, 0.18, 0.02]}>
            <mesh position={[0, -0.05, 0]} castShadow>
              <cylinderGeometry args={[0.019, 0.016, 0.12, 12]} />
              <meshPhysicalMaterial color="#D97706" roughness={0.48} clearcoat={0.25} />
            </mesh>
            {[-0.32, 0, 0.32].map((toeYaw, ti) => (
              <mesh
                key={ti}
                position={[Math.sin(toeYaw) * 0.04, -0.11, 0.042]}
                rotation={[Math.PI / 2, 0, -toeYaw]}
              >
                <capsuleGeometry args={[0.012, 0.055, 6, 10]} />
                <meshPhysicalMaterial color="#F59E0B" roughness={0.42} clearcoat={0.3} />
              </mesh>
            ))}
          </group>
        ))}
      </group>
    );
  }

  // =========================================================================
  // 2. STAR ROCKET — Aerospace Clearcoat Ceramic Hull, Machined Titanium
  //    Thruster Bell, Riveted Porthole & Volumetric Plasma Plume
  // =========================================================================
  if (heroStyle === 'star_rocket') {
    return (
      <group>
        {/* Main aerospace white ceramic fuselage with clearcoat */}
        <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.175, 0.23, 0.56, 36]} />
          <meshPhysicalMaterial
            color="#F8FAFC"
            map={pbr.ceramic?.map}
            bumpMap={pbr.ceramic?.bumpMap}
            bumpScale={0.008}
            roughnessMap={pbr.ceramic?.roughnessMap}
            roughness={0.18}
            metalness={0.08}
            clearcoat={0.92}
            clearcoatRoughness={0.08}
          />
        </mesh>
        {/* Crimson anodized nose cone */}
        <mesh position={[0, 0.89, 0]} castShadow>
          <coneGeometry args={[0.175, 0.35, 36]} />
          <meshPhysicalMaterial
            color="#DC2626"
            bumpMap={pbr.metal?.bumpMap}
            bumpScale={0.005}
            roughness={0.22}
            metalness={0.28}
            clearcoat={1.0}
            clearcoatRoughness={0.08}
          />
        </mesh>
        {/* Machined titanium tip needle */}
        <mesh position={[0, 1.09, 0]}>
          <cylinderGeometry args={[0.008, 0.022, 0.08, 16]} />
          <meshPhysicalMaterial
            color="#E2E8F0"
            roughness={0.18}
            metalness={0.9}
            clearcoat={0.4}
          />
        </mesh>
        {/* Precision metallic fuselage collar seams */}
        {[0.715, 0.26, 0.165].map((yPos, idx) => (
          <mesh key={idx} position={[0, yPos, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[idx === 0 ? 0.177 : idx === 1 ? 0.222 : 0.23, 0.014, 12, 36]} />
            <meshPhysicalMaterial
              color={idx === 1 ? '#1D4ED8' : '#94A3B8'}
              roughness={0.22}
              metalness={0.82}
              clearcoat={0.5}
            />
          </mesh>
        ))}

        {/* Recessed aerospace porthole bezel + rivets + deep tinted glass */}
        <group position={[0, 0.51, 0.195]}>
          <mesh rotation={[0, 0, 0]} castShadow>
            <torusGeometry args={[0.095, 0.022, 16, 32]} />
            <meshPhysicalMaterial
              color="#94A3B8"
              bumpMap={pbr.metal?.bumpMap}
              bumpScale={0.006}
              roughness={0.22}
              metalness={0.88}
            />
          </mesh>
          {/* 6 precision steel bezel rivets */}
          {[0, 1, 2, 3, 4, 5].map((ri) => {
            const a = (ri * Math.PI) / 3;
            return (
              <mesh key={ri} position={[Math.cos(a) * 0.095, Math.sin(a) * 0.095, 0.018]}>
                <sphereGeometry args={[0.009, 8, 8]} />
                <meshPhysicalMaterial color="#E2E8F0" roughness={0.2} metalness={0.92} />
              </mesh>
            );
          })}
          {/* Sapphire optical cockpit glass */}
          <mesh scale={[1, 1, 0.45]}>
            <sphereGeometry args={[0.088, 24, 20]} />
            <meshPhysicalMaterial
              color="#0284C7"
              emissive="#0369A1"
              emissiveIntensity={0.45}
              roughness={0.05}
              metalness={0.18}
              clearcoat={1.0}
              clearcoatRoughness={0.03}
            />
          </mesh>
          {/* Specular glass glint */}
          <mesh position={[-0.028, 0.03, 0.038]}>
            <sphereGeometry args={[0.018, 10, 10]} />
            <meshBasicMaterial color="#E0F2FE" />
          </mesh>
        </group>

        {/* 3 Swept aerodynamic carbon-trimmed crimson stabilizers */}
        {[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((angle, i) => (
          <group key={i} rotation={[0, angle, 0]}>
            <mesh position={[0.255, 0.21, 0]} rotation={[0, 0, -0.36]} castShadow>
              <boxGeometry args={[0.16, 0.25, 0.034]} />
              <meshPhysicalMaterial
                color="#DC2626"
                roughness={0.24}
                metalness={0.25}
                clearcoat={0.88}
                clearcoatRoughness={0.1}
              />
            </mesh>
            {/* Carbon leading edge */}
            <mesh position={[0.315, 0.22, 0]} rotation={[0, 0, -0.36]}>
              <capsuleGeometry args={[0.018, 0.22, 8, 12]} />
              <meshPhysicalMaterial
                color="#1E293B"
                map={pbr.carbon?.map}
                bumpMap={pbr.carbon?.bumpMap}
                bumpScale={0.008}
                roughness={0.34}
                metalness={0.45}
              />
            </mesh>
          </group>
        ))}

        {/* Machined dark titanium De Laval thruster bell */}
        <mesh position={[0, 0.105, 0]} castShadow>
          <cylinderGeometry args={[0.135, 0.175, 0.13, 30]} />
          <meshPhysicalMaterial
            color="#334155"
            map={pbr.metal?.map}
            bumpMap={pbr.metal?.bumpMap}
            bumpScale={0.01}
            roughness={0.3}
            metalness={0.86}
          />
        </mesh>
        {/* Glowing engine cooling collar */}
        <mesh position={[0, 0.045, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.168, 0.012, 10, 28]} />
          <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.3} />
        </mesh>

        {/* Dual-layer volumetric plasma exhaust plume */}
        <mesh ref={flameRef} position={[0, -0.075, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.095, 0.26, 20]} />
          <meshStandardMaterial
            color="#FEF9C3"
            emissive="#FBBF24"
            emissiveIntensity={2.1}
            transparent
            opacity={0.94}
          />
        </mesh>
        <mesh ref={flameOuterRef} position={[0, -0.1, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.135, 0.34, 20]} />
          <meshStandardMaterial
            color="#FB923C"
            emissive="#EA580C"
            emissiveIntensity={1.55}
            transparent
            opacity={0.55}
          />
        </mesh>
      </group>
    );
  }

  // =========================================================================
  // 3. PRISM DRONE — Cut Refractive Crystal Core, Dual Brushed-Gold &
  //    Obsidian Gyroscopic Gimbal Rings, Precision Emitter Nodes
  // =========================================================================
  if (heroStyle === 'prism_drone') {
    return (
      <group position={[0, 0.1, 0]}>
        {/* Outer faceted refractive amethyst crystal core */}
        <mesh position={[0, 0.44, 0]} castShadow>
          <octahedronGeometry args={[0.255, 0]} />
          <meshPhysicalMaterial
            color="#A855F7"
            emissive="#7C3AED"
            emissiveIntensity={0.42}
            roughness={0.06}
            metalness={0.12}
            clearcoat={1.0}
            clearcoatRoughness={0.03}
            reflectivity={1.0}
          />
        </mesh>
        {/* Inner luminous plasma crystal heart */}
        <mesh position={[0, 0.44, 0]}>
          <octahedronGeometry args={[0.155, 0]} />
          <meshStandardMaterial
            color="#F5D0FE"
            emissive="#E879F9"
            emissiveIntensity={1.7}
            roughness={0.08}
          />
        </mesh>
        {/* Precision metallic equatorial collar */}
        <mesh position={[0, 0.44, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.26, 0.015, 12, 32]} />
          <meshPhysicalMaterial
            color="#E2E8F0"
            bumpMap={pbr.metal?.bumpMap}
            bumpScale={0.005}
            roughness={0.2}
            metalness={0.92}
          />
        </mesh>

        {/* Outer Brushed-Gold Precision Gyro Ring */}
        <mesh ref={prismRingRef} position={[0, 0.44, 0]} castShadow>
          <torusGeometry args={[0.375, 0.028, 18, 48]} />
          <meshPhysicalMaterial
            color="#F59E0B"
            map={pbr.metal?.map}
            bumpMap={pbr.metal?.bumpMap}
            bumpScale={0.008}
            roughness={0.22}
            metalness={0.88}
            clearcoat={0.65}
          />
        </mesh>

        {/* Counter-Rotating Sapphire Titanium Gyro Ring */}
        <mesh ref={prismRing2Ref} position={[0, 0.44, 0]} castShadow>
          <torusGeometry args={[0.32, 0.022, 16, 44]} />
          <meshPhysicalMaterial
            color="#38BDF8"
            emissive="#0284C7"
            emissiveIntensity={0.35}
            roughness={0.16}
            metalness={0.78}
            clearcoat={0.8}
          />
        </mesh>

        {/* Optical Sensor Lens Housing on Front (+Z) */}
        <group position={[0, 0.44, 0.225]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.068, 0.075, 0.04, 24]} />
            <meshPhysicalMaterial color="#1E293B" roughness={0.24} metalness={0.85} />
          </mesh>
          <mesh position={[0, 0, 0.022]} scale={[1, 1, 0.55]}>
            <sphereGeometry args={[0.056, 20, 18]} />
            <meshPhysicalMaterial
              color="#67E8F9"
              emissive="#22D3EE"
              emissiveIntensity={1.65}
              roughness={0.05}
              clearcoat={1.0}
            />
          </mesh>
        </group>

        {/* 4 Floating Gravitic Emitter Pods */}
        {[0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].map((a, idx) => (
          <mesh key={idx} position={[Math.cos(a) * 0.42, 0.44, Math.sin(a) * 0.42]} castShadow>
            <octahedronGeometry args={[0.042, 1]} />
            <meshPhysicalMaterial
              color="#E2E8F0"
              emissive="#A855F7"
              emissiveIntensity={0.7}
              roughness={0.18}
              metalness={0.75}
            />
          </mesh>
        ))}

        {/* Soft bottom gravitic glow disc */}
        <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.14, 0.014, 12, 28]} />
          <meshStandardMaterial
            color="#C084FC"
            emissive="#A855F7"
            emissiveIntensity={1.6}
            transparent
            opacity={0.78}
          />
        </mesh>
      </group>
    );
  }

  // =========================================================================
  // 4. BUILDER MECH — Heavy Industrial Clearcoat Yellow Chassis, Grooved
  //    Rubber Crawler Tracks, Hydraulic Pistons & Articulated Crane Boom
  // =========================================================================
  if (heroStyle === 'builder_mech') {
    return (
      <group>
        {/* Heavy grooved rubber crawler tracks + bogie rollers */}
        {[-0.23, 0.23].map((xPos, i) => (
          <group key={i} position={[xPos, 0.125, 0]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
              <capsuleGeometry args={[0.095, 0.34, 12, 20]} />
              <meshPhysicalMaterial
                color="#1E293B"
                map={pbr.rubber?.map}
                bumpMap={pbr.rubber?.bumpMap}
                bumpScale={0.025}
                roughnessMap={pbr.rubber?.roughnessMap}
                roughness={0.86}
                metalness={0.12}
              />
            </mesh>
            {/* 3 Machined steel road wheels */}
            {[-0.14, 0, 0.14].map((zW, wi) => (
              <mesh
                key={wi}
                position={[xPos < 0 ? -0.088 : 0.088, 0, zW]}
                rotation={[0, 0, Math.PI / 2]}
              >
                <cylinderGeometry args={[0.048, 0.048, 0.026, 16]} />
                <meshPhysicalMaterial color="#94A3B8" roughness={0.28} metalness={0.85} />
              </mesh>
            ))}
          </group>
        ))}

        {/* Reinforced steel chassis deck */}
        <mesh position={[0, 0.16, 0]} castShadow>
          <boxGeometry args={[0.38, 0.09, 0.44]} />
          <meshPhysicalMaterial
            color="#334155"
            map={pbr.metal?.map}
            bumpMap={pbr.metal?.bumpMap}
            bumpScale={0.012}
            roughness={0.42}
            metalness={0.76}
          />
        </mesh>

        {/* Sculpted Industrial Enamel Cab Torso */}
        <mesh position={[0, 0.39, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.215, 0.255, 0.36, 24]} />
          <meshPhysicalMaterial
            color="#F59E0B"
            bumpMap={pbr.ceramic?.bumpMap}
            bumpScale={0.008}
            roughness={0.28}
            metalness={0.18}
            clearcoat={0.78}
            clearcoatRoughness={0.14}
          />
        </mesh>
        {/* Hazard steel chest bumper */}
        <mesh position={[0, 0.31, 0.22]} castShadow>
          <boxGeometry args={[0.3, 0.09, 0.06]} />
          <meshPhysicalMaterial color="#1E293B" roughness={0.48} metalness={0.62} />
        </mesh>
        {/* Dual warm LED work headlights */}
        {[-0.1, 0.1].map((lx, i) => (
          <mesh key={i} position={[lx, 0.31, 0.252]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.016, 14]} />
            <meshStandardMaterial color="#FEF08A" emissive="#FDE047" emissiveIntensity={1.7} />
          </mesh>
        ))}

        {/* Dome Helmet + Tinted Polycarbonate Visor & Dual Optical Sensors */}
        <group ref={headRef} position={[0, 0.69, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.2, 28, 22]} />
            <meshPhysicalMaterial
              color="#FBBF24"
              roughness={0.24}
              metalness={0.15}
              clearcoat={0.85}
              clearcoatRoughness={0.1}
            />
          </mesh>
          {/* Steel roll-cage brim */}
          <mesh position={[0, -0.015, 0.035]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.195, 0.022, 12, 32]} />
            <meshPhysicalMaterial color="#334155" roughness={0.34} metalness={0.78} />
          </mesh>
          {/* Dark curved glass cab visor */}
          <mesh position={[0, -0.005, 0.145]} scale={[1.25, 0.62, 0.52]}>
            <sphereGeometry args={[0.118, 22, 16]} />
            <meshPhysicalMaterial
              color="#0F172A"
              roughness={0.06}
              metalness={0.55}
              clearcoat={1.0}
              clearcoatRoughness={0.03}
            />
          </mesh>
          {/* Optical HUD eyes */}
          <mesh position={[-0.056, 0.0, 0.205]}>
            <sphereGeometry args={[0.025, 14, 14]} />
            <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.85} />
          </mesh>
          <mesh position={[0.056, 0.0, 0.205]}>
            <sphereGeometry args={[0.025, 14, 14]} />
            <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.85} />
          </mesh>
          {/* Top rotating amber safety beacon */}
          <mesh position={[0, 0.205, 0]}>
            <cylinderGeometry args={[0.038, 0.044, 0.048, 16]} />
            <meshPhysicalMaterial
              color="#F97316"
              emissive="#FB923C"
              emissiveIntensity={1.25}
              roughness={0.14}
              clearcoat={1.0}
            />
          </mesh>
        </group>

        {/* Left Shoulder Hydraulic Stabilizer Arm */}
        <group ref={leftArmRef} position={[-0.27, 0.47, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.068, 16, 16]} />
            <meshPhysicalMaterial color="#475569" roughness={0.28} metalness={0.82} />
          </mesh>
          <mesh position={[-0.03, -0.11, 0.03]} castShadow>
            <capsuleGeometry args={[0.052, 0.14, 10, 14]} />
            <meshPhysicalMaterial color="#F59E0B" roughness={0.28} clearcoat={0.7} />
          </mesh>
          {/* Chrome hydraulic piston rod */}
          <mesh position={[-0.065, -0.09, 0.05]}>
            <cylinderGeometry args={[0.012, 0.012, 0.14, 10]} />
            <meshPhysicalMaterial color="#F8FAFC" roughness={0.1} metalness={0.96} />
          </mesh>
        </group>

        {/* Articulated Heavy Crane Boom Arm (Right) */}
        <group ref={craneArmRef} position={[0.27, 0.49, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.072, 16, 16]} />
            <meshPhysicalMaterial color="#334155" roughness={0.28} metalness={0.84} />
          </mesh>
          <mesh position={[0.04, 0.04, 0.14]} rotation={[0.56, 0, 0]} castShadow>
            <capsuleGeometry args={[0.046, 0.22, 10, 14]} />
            <meshPhysicalMaterial color="#F59E0B" roughness={0.26} clearcoat={0.75} />
          </mesh>
          {/* Chrome actuator cylinder */}
          <mesh position={[0.04, 0.09, 0.1]} rotation={[0.56, 0, 0]}>
            <cylinderGeometry args={[0.013, 0.013, 0.18, 12]} />
            <meshPhysicalMaterial color="#F8FAFC" roughness={0.08} metalness={0.96} />
          </mesh>
          {/* Precision dual-jaw grapple claw */}
          <mesh position={[0.04, 0.11, 0.285]} rotation={[0.2, 0, 0]} castShadow>
            <torusGeometry args={[0.068, 0.02, 10, 18, Math.PI * 1.35]} />
            <meshPhysicalMaterial color="#CBD5E1" roughness={0.22} metalness={0.88} />
          </mesh>
        </group>
      </group>
    );
  }

  // =========================================================================
  // 5. FACTORY BOT — Brushed Cobalt & Brass Automation Droid with
  //    Articulated Dual-Gripper Arms, Cooling Louvers & Precision Lenses
  // =========================================================================
  if (heroStyle === 'factory_bot') {
    return (
      <group>
        {/* Precision magnetic omni-base + brushed steel skirt */}
        <mesh position={[0, 0.1, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.215, 0.245, 0.15, 32]} />
          <meshPhysicalMaterial
            color="#334155"
            map={pbr.metal?.map}
            bumpMap={pbr.metal?.bumpMap}
            bumpScale={0.01}
            roughness={0.32}
            metalness={0.84}
          />
        </mesh>
        {/* Glowing cyan magnetic hover ring */}
        <mesh position={[0, 0.03, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.23, 0.018, 12, 32]} />
          <meshStandardMaterial color="#38BDF8" emissive="#0284C7" emissiveIntensity={1.5} />
        </mesh>

        {/* Sculpted Clearcoat Cobalt Torso Chassis */}
        <mesh position={[0, 0.37, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.21, 0.23, 0.39, 32]} />
          <meshPhysicalMaterial
            color="#1D4ED8"
            bumpMap={pbr.ceramic?.bumpMap}
            bumpScale={0.006}
            roughness={0.22}
            metalness={0.35}
            clearcoat={0.9}
            clearcoatRoughness={0.08}
          />
        </mesh>
        {/* Brushed brass power core bezel & glowing telemetry gauge */}
        <mesh position={[0, 0.37, 0.212]}>
          <torusGeometry args={[0.072, 0.016, 12, 24]} />
          <meshPhysicalMaterial color="#F59E0B" roughness={0.24} metalness={0.88} />
        </mesh>
        <mesh position={[0, 0.37, 0.205]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.064, 0.064, 0.02, 20]} />
          <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.5} />
        </mesh>
        {/* Rear battery cooling louvers */}
        {[0.3, 0.37, 0.44].map((ly, i) => (
          <mesh key={i} position={[0, ly, -0.215]}>
            <boxGeometry args={[0.2, 0.024, 0.04]} />
            <meshPhysicalMaterial color="#0F172A" roughness={0.42} metalness={0.72} />
          </mesh>
        ))}

        {/* Articulated Precision Sensor Head */}
        <group ref={headRef} position={[0, 0.7, 0]}>
          <mesh scale={[1.12, 0.88, 0.96]} castShadow>
            <sphereGeometry args={[0.195, 30, 24]} />
            <meshPhysicalMaterial
              color="#F8FAFC"
              map={pbr.ceramic?.map}
              bumpMap={pbr.ceramic?.bumpMap}
              bumpScale={0.006}
              roughness={0.18}
              metalness={0.1}
              clearcoat={0.92}
              clearcoatRoughness={0.07}
            />
          </mesh>
          {/* Brass ear telemetry pods */}
          {[-0.22, 0.22].map((ex, i) => (
            <mesh key={i} position={[ex, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.05, 0.05, 0.045, 16]} />
              <meshPhysicalMaterial color="#D97706" roughness={0.26} metalness={0.84} />
            </mesh>
          ))}
          {/* Curved sapphire glass visor */}
          <mesh position={[0, 0.005, 0.135]} scale={[1.22, 0.56, 0.5]}>
            <sphereGeometry args={[0.122, 24, 18]} />
            <meshPhysicalMaterial
              color="#0F172A"
              roughness={0.05}
              metalness={0.55}
              clearcoat={1.0}
              clearcoatRoughness={0.02}
            />
          </mesh>
          {/* Optical LED eyes */}
          <mesh position={[-0.058, 0.01, 0.196]}>
            <sphereGeometry args={[0.028, 14, 14]} />
            <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.9} />
          </mesh>
          <mesh position={[0.058, 0.01, 0.196]}>
            <sphereGeometry args={[0.028, 14, 14]} />
            <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.9} />
          </mesh>
          {/* Dual precision telemetry antennas */}
          {[-0.08, 0.08].map((ax, i) => (
            <group key={i} position={[ax, 0.18, -0.02]}>
              <mesh>
                <cylinderGeometry args={[0.01, 0.013, 0.11, 10]} />
                <meshPhysicalMaterial color="#94A3B8" roughness={0.22} metalness={0.9} />
              </mesh>
              <mesh position={[0, 0.065, 0]}>
                <sphereGeometry args={[0.022, 12, 12]} />
                <meshStandardMaterial color="#F59E0B" emissive="#F59E0B" emissiveIntensity={1.4} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Articulated Robotic Manipulator Arms */}
        <group ref={leftArmRef} position={[-0.255, 0.45, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.058, 16, 16]} />
            <meshPhysicalMaterial color="#F59E0B" roughness={0.24} metalness={0.84} />
          </mesh>
          <mesh position={[-0.025, -0.11, 0.035]} castShadow>
            <capsuleGeometry args={[0.042, 0.13, 10, 14]} />
            <meshPhysicalMaterial color="#CBD5E1" roughness={0.26} metalness={0.78} />
          </mesh>
          <mesh position={[-0.03, -0.22, 0.06]} rotation={[0.4, 0, 0]}>
            <torusGeometry args={[0.042, 0.014, 10, 16, Math.PI * 1.4]} />
            <meshPhysicalMaterial color="#334155" roughness={0.28} metalness={0.86} />
          </mesh>
        </group>
        <group ref={rightArmRef} position={[0.255, 0.45, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.058, 16, 16]} />
            <meshPhysicalMaterial color="#F59E0B" roughness={0.24} metalness={0.84} />
          </mesh>
          <mesh position={[0.025, -0.11, 0.035]} castShadow>
            <capsuleGeometry args={[0.042, 0.13, 10, 14]} />
            <meshPhysicalMaterial color="#CBD5E1" roughness={0.26} metalness={0.78} />
          </mesh>
          <mesh position={[0.03, -0.22, 0.06]} rotation={[0.4, 0, 0]}>
            <torusGeometry args={[0.042, 0.014, 10, 16, Math.PI * 1.4]} />
            <meshPhysicalMaterial color="#334155" roughness={0.28} metalness={0.86} />
          </mesh>
        </group>

        {/* Carried Cargo Crate visual when holding an item */}
        {carryingItem && (
          <mesh position={[0, 0.42, 0.36]} castShadow>
            <boxGeometry args={[0.22, 0.22, 0.22]} />
            <meshPhysicalMaterial color="#EA580C" roughness={0.36} clearcoat={0.4} />
          </mesh>
        )}
      </group>
    );
  }

  // =========================================================================
  // 6. ARCADE HERO — Sculpted Stylized Runner with Soft Velvet Hoodie Sheen,
  //    Corneal Wet Eyes, Acoustic Headphones & Treaded Athletic Sneakers
  // =========================================================================
  if (heroStyle === 'arcade_hero') {
    return (
      <group>
        {/* Athletic sneakers with sculpted white midsoles & rubber treads */}
        {[-0.1, 0.1].map((lx, i) => (
          <group key={i} position={[lx, 0.12, 0]}>
            {/* Jeans / jogger leg */}
            <mesh position={[0, 0.04, 0]} castShadow>
              <capsuleGeometry args={[0.054, 0.12, 10, 16]} />
              <meshPhysicalMaterial
                color="#1E3A8A"
                roughness={0.82}
                sheen={0.55}
                sheenColor="#93C5FD"
              />
            </mesh>
            {/* Red sneaker upper */}
            <mesh position={[0, -0.062, 0.035]} scale={[1.05, 0.72, 1.48]} castShadow>
              <sphereGeometry args={[0.072, 20, 16]} />
              <meshPhysicalMaterial
                color="#DC2626"
                roughness={0.44}
                sheen={0.5}
                clearcoat={0.35}
              />
            </mesh>
            {/* Sculpted crisp white rubber midsole */}
            <mesh position={[0, -0.098, 0.035]} scale={[1.1, 0.34, 1.54]}>
              <sphereGeometry args={[0.072, 18, 14]} />
              <meshPhysicalMaterial color="#F8FAFC" roughness={0.55} />
            </mesh>
          </group>
        ))}

        {/* Soft fleece hoodie torso with velvet sheen */}
        <mesh position={[0, 0.4, 0]} scale={[1.04, 1.08, 0.92]} castShadow receiveShadow>
          <capsuleGeometry args={[0.17, 0.18, 14, 24]} />
          <meshPhysicalMaterial
            color="#E11D48"
            roughness={0.74}
            metalness={0.0}
            sheen={0.92}
            sheenRoughness={0.52}
            sheenColor="#FDA4AF"
          />
        </mesh>
        {/* Hoodie collar & white drawstrings */}
        <mesh position={[0, 0.56, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.14, 0.036, 12, 24]} />
          <meshPhysicalMaterial color="#BE123C" roughness={0.78} sheen={0.85} sheenColor="#FECDD3" />
        </mesh>
        {[-0.04, 0.04].map((dx, i) => (
          <mesh key={i} position={[dx, 0.47, 0.165]}>
            <cylinderGeometry args={[0.008, 0.008, 0.12, 8]} />
            <meshStandardMaterial color="#F8FAFC" roughness={0.65} />
          </mesh>
        ))}
        {/* Sleek tech backpack on back (-Z) */}
        <mesh position={[0, 0.41, -0.17]} scale={[1, 1.15, 0.62]} castShadow>
          <sphereGeometry args={[0.155, 20, 18]} />
          <meshPhysicalMaterial
            color="#0F172A"
            map={pbr.carbon?.map}
            bumpMap={pbr.carbon?.bumpMap}
            bumpScale={0.008}
            roughness={0.52}
          />
        </mesh>

        {/* Expressive sculpted head with soft subsurface-style warm skin & studio headphones */}
        <group ref={headRef} position={[0, 0.74, 0.01]}>
          <mesh castShadow receiveShadow>
            <sphereGeometry args={[0.195, 32, 26]} />
            <meshPhysicalMaterial
              color="#C68642"
              roughness={0.54}
              metalness={0.0}
              clearcoat={0.14}
              clearcoatRoughness={0.52}
              sheen={0.35}
              sheenColor="#FED7AA"
            />
          </mesh>
          {/* Sculpted textured curly hair crown */}
          <mesh position={[0, 0.072, -0.025]} scale={[1.05, 0.88, 1.04]} castShadow>
            <sphereGeometry args={[0.195, 26, 22]} />
            <meshPhysicalMaterial color="#18181B" roughness={0.76} sheen={0.45} sheenColor="#52525B" />
          </mesh>
          {[
            [-0.12, 0.17, 0.06],
            [-0.04, 0.21, 0.09],
            [0.05, 0.21, 0.08],
            [0.13, 0.16, 0.05],
            [0, 0.22, -0.02],
          ].map((pos, idx) => (
            <mesh key={idx} position={pos as [number, number, number]} castShadow>
              <sphereGeometry args={[0.068, 14, 14]} />
              <meshPhysicalMaterial color="#18181B" roughness={0.74} sheen={0.4} sheenColor="#52525B" />
            </mesh>
          ))}

          {/* Glossy studio headphones */}
          <mesh position={[0, 0.075, 0]} rotation={[0, 0, 0]}>
            <torusGeometry args={[0.215, 0.022, 12, 32, Math.PI]} />
            <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.35} clearcoat={0.85} />
          </mesh>
          {[-0.205, 0.205].map((hx, i) => (
            <mesh key={i} position={[hx, 0.01, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[0.062, 0.062, 0.048, 20]} />
              <meshPhysicalMaterial color="#0EA5E9" roughness={0.2} metalness={0.35} clearcoat={0.9} />
            </mesh>
          ))}

          {/* Realistic corneal wet eyes */}
          <PhotorealEye3D position={[-0.072, 0.018, 0.168]} radius={0.042} irisColor="#451A03" />
          <PhotorealEye3D position={[0.072, 0.018, 0.168]} radius={0.042} irisColor="#451A03" />

          {/* Friendly warm smile */}
          <mesh position={[0, -0.062, 0.175]} rotation={[0.15, 0, Math.PI]}>
            <torusGeometry args={[0.042, 0.01, 10, 18, Math.PI]} />
            <meshStandardMaterial color="#7C2D12" roughness={0.5} />
          </mesh>
        </group>

        {/* Articulated Hoodie Arms */}
        <group ref={leftArmRef} position={[-0.22, 0.48, 0]}>
          <mesh position={[-0.02, -0.1, 0.02]} castShadow>
            <capsuleGeometry args={[0.048, 0.14, 10, 16]} />
            <meshPhysicalMaterial color="#E11D48" roughness={0.74} sheen={0.9} sheenColor="#FDA4AF" />
          </mesh>
          <mesh position={[-0.02, -0.21, 0.03]}>
            <sphereGeometry args={[0.046, 16, 14]} />
            <meshPhysicalMaterial color="#C68642" roughness={0.55} />
          </mesh>
        </group>
        <group ref={rightArmRef} position={[0.22, 0.48, 0]}>
          <mesh position={[0.02, -0.1, 0.02]} castShadow>
            <capsuleGeometry args={[0.048, 0.14, 10, 16]} />
            <meshPhysicalMaterial color="#E11D48" roughness={0.74} sheen={0.9} sheenColor="#FDA4AF" />
          </mesh>
          <mesh position={[0.02, -0.21, 0.03]}>
            <sphereGeometry args={[0.046, 16, 14]} />
            <meshPhysicalMaterial color="#C68642" roughness={0.55} />
          </mesh>
        </group>
      </group>
    );
  }

  // =========================================================================
  // 7. AUTONOMOUS ROVER — 6-Spoke Ribbed Off-Road Tires, Anodized Gold Body,
  //    Crystalline Silicon Solar Deck & Stereo Gimbal Camera Mast
  // =========================================================================
  if (heroStyle === 'autonomous_rover') {
    return (
      <group>
        {/* 4 Articulated Off-Road Ribbed Rubber Tires + Machined Alloy Rims */}
        {[
          [-0.245, 0.125, 0.185],
          [0.245, 0.125, 0.185],
          [-0.245, 0.125, -0.185],
          [0.245, 0.125, -0.185],
        ].map((pos, idx) => (
          <group
            key={idx}
            ref={(el) => {
              wheelRefs.current[idx] = el;
            }}
            position={pos as [number, number, number]}
          >
            <mesh rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
              <cylinderGeometry args={[0.12, 0.12, 0.095, 28]} />
              <meshPhysicalMaterial
                color="#1E293B"
                map={pbr.rubber?.map}
                bumpMap={pbr.rubber?.bumpMap}
                bumpScale={0.028}
                roughnessMap={pbr.rubber?.roughnessMap}
                roughness={0.88}
                metalness={0.08}
              />
            </mesh>
            {/* Machined alloy hubcap + axle bolt */}
            <mesh rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.062, 0.062, 0.102, 18]} />
              <meshPhysicalMaterial
                color="#CBD5E1"
                map={pbr.metal?.map}
                roughness={0.22}
                metalness={0.88}
              />
            </mesh>
            <mesh rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.022, 0.022, 0.112, 12]} />
              <meshPhysicalMaterial color="#F59E0B" roughness={0.24} metalness={0.85} />
            </mesh>
          </group>
        ))}

        {/* Suspension rocker-bogie struts */}
        {[-0.19, 0.19].map((sx, i) => (
          <mesh key={i} position={[sx, 0.16, 0]} castShadow>
            <boxGeometry args={[0.036, 0.04, 0.42]} />
            <meshPhysicalMaterial color="#64748B" roughness={0.3} metalness={0.82} />
          </mesh>
        ))}

        {/* Sculpted Anodized Gold Aerospace Rover Hull */}
        <mesh position={[0, 0.26, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.42, 0.175, 0.54]} />
          <meshPhysicalMaterial
            color="#F59E0B"
            bumpMap={pbr.ceramic?.bumpMap}
            bumpScale={0.008}
            roughness={0.24}
            metalness={0.26}
            clearcoat={0.88}
            clearcoatRoughness={0.1}
          />
        </mesh>
        {/* Cobalt carbon bumper & LED headlight bar */}
        <mesh position={[0, 0.245, 0.278]} castShadow>
          <boxGeometry args={[0.38, 0.085, 0.042]} />
          <meshPhysicalMaterial color="#0284C7" roughness={0.24} metalness={0.42} clearcoat={0.85} />
        </mesh>
        {[-0.125, 0.125].map((hx, i) => (
          <mesh key={i} position={[hx, 0.275, 0.295]}>
            <sphereGeometry args={[0.036, 16, 14]} />
            <meshPhysicalMaterial
              color="#FEF9C3"
              emissive="#FDE047"
              emissiveIntensity={1.6}
              roughness={0.08}
              clearcoat={1.0}
            />
          </mesh>
        ))}

        {/* Crystalline Silicon Photorealistic Solar Panel Deck */}
        <mesh position={[0, 0.365, -0.05]} castShadow>
          <boxGeometry args={[0.38, 0.034, 0.36]} />
          <meshPhysicalMaterial
            color="#1E3A8A"
            map={pbr.solar?.map}
            bumpMap={pbr.solar?.bumpMap}
            bumpScale={0.008}
            roughnessMap={pbr.solar?.roughnessMap}
            roughness={0.14}
            metalness={0.55}
            clearcoat={1.0}
            clearcoatRoughness={0.05}
          />
        </mesh>

        {/* Precision Titanium Camera Mast + Stereo Optical Gimbal Head */}
        <mesh position={[0, 0.51, 0.125]} castShadow>
          <cylinderGeometry args={[0.028, 0.038, 0.27, 18]} />
          <meshPhysicalMaterial
            color="#CBD5E1"
            map={pbr.metal?.map}
            roughness={0.22}
            metalness={0.88}
          />
        </mesh>
        <group ref={headRef} position={[0, 0.665, 0.14]}>
          <mesh castShadow>
            <boxGeometry args={[0.26, 0.125, 0.14]} />
            <meshPhysicalMaterial
              color="#F8FAFC"
              map={pbr.ceramic?.map}
              roughness={0.18}
              metalness={0.12}
              clearcoat={0.92}
              clearcoatRoughness={0.07}
            />
          </mesh>
          {/* Twin recessed camera optics */}
          {[-0.068, 0.068].map((lx, i) => (
            <group key={i} position={[lx, 0, 0.076]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.042, 0.046, 0.028, 20]} />
                <meshPhysicalMaterial color="#1E293B" roughness={0.24} metalness={0.85} />
              </mesh>
              <mesh position={[0, 0, 0.015]} scale={[1, 1, 0.5]}>
                <sphereGeometry args={[0.034, 16, 14]} />
                <meshPhysicalMaterial
                  color="#38BDF8"
                  emissive="#0EA5E9"
                  emissiveIntensity={1.65}
                  roughness={0.04}
                  clearcoat={1.0}
                />
              </mesh>
            </group>
          ))}
        </group>
      </group>
    );
  }

  // =========================================================================
  // 8. HOVER DRONE — Ceramic Aero-Pod, Carbon-Weave Quad Arms, Shrouded
  //    Turbine Ducts & Precision Optical Gimbal
  // =========================================================================
  if (heroStyle === 'hover_drone') {
    return (
      <group position={[0, 0.12, 0]}>
        {/* Sculpted Glossy White Aerospace Central Pod */}
        <mesh position={[0, 0.34, 0]} scale={[1.08, 0.92, 1.12]} castShadow receiveShadow>
          <sphereGeometry args={[0.215, 32, 26]} />
          <meshPhysicalMaterial
            color="#F8FAFC"
            map={pbr.ceramic?.map}
            bumpMap={pbr.ceramic?.bumpMap}
            bumpScale={0.006}
            roughness={0.16}
            metalness={0.1}
            clearcoat={0.96}
            clearcoatRoughness={0.06}
          />
        </mesh>
        {/* Anodized cobalt equatorial telemetry belt */}
        <mesh position={[0, 0.34, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.23, 0.026, 16, 36]} />
          <meshPhysicalMaterial
            color="#0284C7"
            roughness={0.22}
            metalness={0.62}
            clearcoat={0.85}
          />
        </mesh>

        {/* Precision Gimbal Optical Aperture Lens (+Z) */}
        <group position={[0, 0.35, 0.21]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.088, 0.095, 0.045, 24]} />
            <meshPhysicalMaterial color="#0F172A" roughness={0.22} metalness={0.86} />
          </mesh>
          <mesh position={[0, 0, 0.022]} scale={[1, 1, 0.55]}>
            <sphereGeometry args={[0.072, 22, 18]} />
            <meshPhysicalMaterial
              color="#22D3EE"
              emissive="#06B6D4"
              emissiveIntensity={1.65}
              roughness={0.04}
              clearcoat={1.0}
            />
          </mesh>
          <mesh position={[-0.022, 0.024, 0.056]}>
            <sphereGeometry args={[0.016, 10, 10]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>

        {/* 4 Carbon-Weave Struts + Shrouded Ducted Rotors */}
        {[
          [-0.29, 0.4, 0.26, -Math.PI / 4],
          [0.29, 0.4, 0.26, Math.PI / 4],
          [-0.29, 0.4, -0.26, Math.PI / 4],
          [0.29, 0.4, -0.26, -Math.PI / 4],
        ].map(([rx, ry, rz, yaw], idx) => (
          <group key={idx}>
            {/* Carbon arm connecting core to motor pod */}
            <mesh
              position={[rx * 0.52, ry - 0.03, rz * 0.52]}
              rotation={[0, yaw, Math.PI / 2]}
              castShadow
            >
              <cylinderGeometry args={[0.02, 0.024, 0.26, 12]} />
              <meshPhysicalMaterial
                color="#1E293B"
                map={pbr.carbon?.map}
                bumpMap={pbr.carbon?.bumpMap}
                bumpScale={0.008}
                roughness={0.34}
                metalness={0.5}
              />
            </mesh>
            {/* Shrouded rotor duct + spinning dual blades */}
            <group position={[rx, ry, rz]}>
              <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
                <torusGeometry args={[0.115, 0.016, 12, 26]} />
                <meshPhysicalMaterial color="#334155" roughness={0.28} metalness={0.82} />
              </mesh>
              <mesh position={[0, -0.02, 0]}>
                <cylinderGeometry args={[0.034, 0.038, 0.065, 14]} />
                <meshPhysicalMaterial color="#1E293B" roughness={0.28} metalness={0.85} />
              </mesh>
              <group
                ref={(el) => {
                  rotorRefs.current[idx] = el;
                }}
                position={[0, 0.015, 0]}
              >
                <mesh>
                  <boxGeometry args={[0.2, 0.01, 0.028]} />
                  <meshPhysicalMaterial
                    color="#38BDF8"
                    emissive="#0EA5E9"
                    emissiveIntensity={0.65}
                    roughness={0.22}
                  />
                </mesh>
                <mesh rotation={[0, Math.PI / 2, 0]}>
                  <boxGeometry args={[0.2, 0.01, 0.028]} />
                  <meshPhysicalMaterial
                    color="#38BDF8"
                    emissive="#0EA5E9"
                    emissiveIntensity={0.65}
                    roughness={0.22}
                  />
                </mesh>
              </group>
            </group>
          </group>
        ))}

        {/* Bottom ion hover emitter */}
        <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.11, 0.016, 10, 24]} />
          <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.65} />
        </mesh>
      </group>
    );
  }

  // =========================================================================
  // 9. EXPLORER BOT (Default) — Photorealistic Ceramic White & Brushed Steel
  //    Humanoid Explorer with Curved Sapphire Glass Visor, Dual Jetpack Nozzles
  //    & Articulated Precision Limbs
  // =========================================================================
  return (
    <group>
      {/* Articulated Explorer Legs + Sculpted Magnetic Boots */}
      {[-0.11, 0.11].map((lx, i) => (
        <group key={i} position={[lx, 0.18, 0]}>
          {/* Brushed titanium leg strut */}
          <mesh position={[0, -0.02, 0]} castShadow>
            <capsuleGeometry args={[0.044, 0.12, 10, 16]} />
            <meshPhysicalMaterial
              color="#475569"
              map={pbr.metal?.map}
              bumpMap={pbr.metal?.bumpMap}
              bumpScale={0.008}
              roughness={0.28}
              metalness={0.82}
            />
          </mesh>
          {/* Knee joint ring */}
          <mesh position={[0, 0.01, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.048, 0.012, 10, 18]} />
            <meshPhysicalMaterial color="#0284C7" roughness={0.24} metalness={0.65} />
          </mesh>
          {/* Sculpted ceramic/rubber boot */}
          <mesh position={[0, -0.115, 0.032]} scale={[1.05, 0.72, 1.48]} castShadow receiveShadow>
            <sphereGeometry args={[0.072, 20, 16]} />
            <meshPhysicalMaterial
              color="#1E293B"
              bumpMap={pbr.rubber?.bumpMap}
              bumpScale={0.01}
              roughness={0.42}
              metalness={0.35}
              clearcoat={0.5}
            />
          </mesh>
          {/* Glowing cyan sole trim */}
          <mesh position={[0, -0.15, 0.032]} scale={[1.1, 0.25, 1.54]}>
            <sphereGeometry args={[0.072, 18, 12]} />
            <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={0.85} />
          </mesh>
        </group>
      ))}

      {/* Pelvis collar */}
      <mesh position={[0, 0.26, 0]} castShadow>
        <cylinderGeometry args={[0.16, 0.145, 0.075, 24]} />
        <meshPhysicalMaterial color="#334155" roughness={0.32} metalness={0.8} />
      </mesh>

      {/* Main Ceramic Clearcoat Chest Chassis */}
      <mesh position={[0, 0.43, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.195, 0.225, 0.29, 32]} />
        <meshPhysicalMaterial
          color="#F8FAFC"
          map={pbr.ceramic?.map}
          bumpMap={pbr.ceramic?.bumpMap}
          bumpScale={0.008}
          roughnessMap={pbr.ceramic?.roughnessMap}
          roughness={0.18}
          metalness={0.1}
          clearcoat={0.94}
          clearcoatRoughness={0.07}
        />
      </mesh>
      {/* Anodized cobalt chest band + luminous core emblem */}
      <mesh position={[0, 0.43, 0]}>
        <cylinderGeometry args={[0.212, 0.212, 0.088, 32]} />
        <meshPhysicalMaterial
          color="#0284C7"
          roughness={0.22}
          metalness={0.45}
          clearcoat={0.85}
        />
      </mesh>
      <mesh position={[0, 0.43, 0.212]}>
        <torusGeometry args={[0.048, 0.012, 12, 24]} />
        <meshPhysicalMaterial color="#E2E8F0" roughness={0.2} metalness={0.9} />
      </mesh>
      <mesh position={[0, 0.43, 0.215]}>
        <sphereGeometry args={[0.036, 16, 14]} />
        <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={1.6} />
      </mesh>

      {/* Twin-Thruster Aerospace Jetpack (-Z) */}
      <group position={[0, 0.43, -0.21]}>
        <mesh castShadow>
          <boxGeometry args={[0.24, 0.22, 0.11]} />
          <meshPhysicalMaterial
            color="#334155"
            map={pbr.carbon?.map}
            bumpMap={pbr.carbon?.bumpMap}
            bumpScale={0.008}
            roughness={0.34}
            metalness={0.68}
          />
        </mesh>
        {[-0.07, 0.07].map((tx, i) => (
          <group key={i} position={[tx, -0.115, -0.01]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.034, 0.044, 0.07, 16]} />
              <meshPhysicalMaterial color="#94A3B8" roughness={0.24} metalness={0.88} />
            </mesh>
            <mesh position={[0, -0.04, 0]}>
              <sphereGeometry args={[0.028, 12, 10]} />
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.45} />
            </mesh>
          </group>
        ))}
      </group>

      {/* Articulated Left & Right Explorer Arms */}
      <group ref={leftArmRef} position={[-0.255, 0.5, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.058, 18, 16]} />
          <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.55} clearcoat={0.8} />
        </mesh>
        <mesh position={[-0.015, -0.115, 0.02]} castShadow>
          <capsuleGeometry args={[0.046, 0.145, 10, 16]} />
          <meshPhysicalMaterial
            color="#F1F5F9"
            map={pbr.ceramic?.map}
            roughness={0.22}
            metalness={0.14}
            clearcoat={0.88}
          />
        </mesh>
        <mesh position={[-0.015, -0.215, 0.025]}>
          <sphereGeometry args={[0.046, 16, 14]} />
          <meshPhysicalMaterial color="#334155" roughness={0.32} metalness={0.78} />
        </mesh>
      </group>

      <group ref={rightArmRef} position={[0.255, 0.5, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.058, 18, 16]} />
          <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.55} clearcoat={0.8} />
        </mesh>
        <mesh position={[0.015, -0.115, 0.02]} castShadow>
          <capsuleGeometry args={[0.046, 0.145, 10, 16]} />
          <meshPhysicalMaterial
            color="#F1F5F9"
            map={pbr.ceramic?.map}
            roughness={0.22}
            metalness={0.14}
            clearcoat={0.88}
          />
        </mesh>
        <mesh position={[0.015, -0.215, 0.025]}>
          <sphereGeometry args={[0.046, 16, 14]} />
          <meshPhysicalMaterial color="#334155" roughness={0.32} metalness={0.78} />
        </mesh>
      </group>

      {/* Sculpted Rounded Ceramic Helmet + Deep Glass Visor + Glowing Eyes */}
      <group ref={headRef} position={[0, 0.74, 0]}>
        <mesh scale={[1.12, 0.88, 0.98]} castShadow receiveShadow>
          <sphereGeometry args={[0.205, 34, 26]} />
          <meshPhysicalMaterial
            color="#FFFFFF"
            map={pbr.ceramic?.map}
            bumpMap={pbr.ceramic?.bumpMap}
            bumpScale={0.006}
            roughness={0.16}
            metalness={0.08}
            clearcoat={0.96}
            clearcoatRoughness={0.06}
          />
        </mesh>
        {/* Anodized acoustic ear pods */}
        {[-0.225, 0.225].map((ex, i) => (
          <mesh key={i} position={[ex, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.052, 0.052, 0.042, 18]} />
            <meshPhysicalMaterial color="#0284C7" roughness={0.22} metalness={0.62} clearcoat={0.85} />
          </mesh>
        ))}
        {/* Curved deep obsidian polycarbonate visor (+Z) */}
        <mesh position={[0, 0.004, 0.148]} scale={[1.28, 0.62, 0.54]}>
          <sphereGeometry args={[0.125, 28, 20]} />
          <meshPhysicalMaterial
            color="#0B1222"
            roughness={0.04}
            metalness={0.55}
            clearcoat={1.0}
            clearcoatRoughness={0.02}
          />
        </mesh>
        {/* Crisp luminous cyan optical eyes with subtle corneal highlight */}
        <mesh position={[-0.068, 0.012, 0.212]}>
          <sphereGeometry args={[0.033, 16, 16]} />
          <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={1.9} />
        </mesh>
        <mesh position={[0.068, 0.012, 0.212]}>
          <sphereGeometry args={[0.033, 16, 16]} />
          <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={1.9} />
        </mesh>
        <mesh position={[-0.076, 0.024, 0.24]}>
          <sphereGeometry args={[0.009, 8, 8]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        <mesh position={[0.06, 0.024, 0.24]}>
          <sphereGeometry args={[0.009, 8, 8]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>

        {/* Precision titanium antenna + glowing beacon */}
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.012, 0.018, 0.12, 14]} />
          <meshPhysicalMaterial color="#94A3B8" roughness={0.22} metalness={0.9} />
        </mesh>
        <mesh position={[0, 0.295, 0]}>
          <sphereGeometry args={[0.038, 16, 16]} />
          <meshPhysicalMaterial
            color="#7DD3FC"
            emissive="#38BDF8"
            emissiveIntensity={1.65}
            roughness={0.08}
            clearcoat={1.0}
          />
        </mesh>
      </group>
    </group>
  );
};

interface CharacterRig3DProps {
  heroStyle: SpecializedHeroId;
  targetX: number;
  targetZ: number;
  altitude?: number;
  dir: CardinalDirection;
  stepAction?: ExecutionStep['action'];
  isJumping?: boolean;
  isColliding?: boolean;
  goalReached?: boolean;
  carryingItem?: string | null;
  reducedMotion: boolean;
}

/**
 * Playable specialized 3D hero wrapper with smooth tile-to-tile traversal, flight altitude,
 * jump arc, collision recoil, celebration hop, and directional yaw interpolation for MazeScene3D.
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
  reducedMotion,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const animRef = useRef({
    x: targetX,
    z: targetZ,
    y: altitude,
    yaw: DIR_YAW[dir],
    jumpProgress: 1,
    wasJumping: false,
  });

  useFrame((state, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const a = animRef.current;

    if (isJumping && !a.wasJumping) {
      a.jumpProgress = 0;
    }
    a.wasJumping = isJumping;

    const moveSpeed = reducedMotion ? 100 : 9.5;
    a.x = THREE.MathUtils.damp(a.x, targetX, moveSpeed, dt);
    a.z = THREE.MathUtils.damp(a.z, targetZ, moveSpeed, dt);
    a.y = THREE.MathUtils.damp(a.y, altitude * 0.9, moveSpeed, dt);

    const targetYaw = DIR_YAW[dir];
    let diff = targetYaw - a.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    a.yaw += diff * Math.min(1, dt * (reducedMotion ? 60 : 12));

    let arcY = 0;
    if (a.jumpProgress < 1) {
      a.jumpProgress = Math.min(1, a.jumpProgress + dt * 2.8);
      arcY = Math.sin(a.jumpProgress * Math.PI) * (stepAction === 'fly' ? 0.85 : 0.65);
    }

    const t = state.clock.elapsedTime;
    const isHover =
      heroStyle === 'sky_bird' || heroStyle === 'prism_drone' || heroStyle === 'star_rocket';
    const idleFloat = !reducedMotion && isHover ? Math.sin(t * 3.1) * 0.065 + 0.14 : 0;
    const celebrateHop = !reducedMotion && goalReached ? Math.abs(Math.sin(t * 7)) * 0.28 : 0;
    const bumpShake = !reducedMotion && isColliding ? Math.sin(t * 42) * 0.07 : 0;

    if (groupRef.current) {
      groupRef.current.position.set(
        a.x + bumpShake,
        0.24 + a.y + arcY + idleFloat + celebrateHop,
        a.z
      );
      groupRef.current.rotation.y = a.yaw;
    }

    if (bodyRef.current && !reducedMotion) {
      const dist = Math.hypot(targetX - a.x, targetZ - a.z);
      const tilt = Math.min(0.18, dist * 0.25);
      bodyRef.current.rotation.x = THREE.MathUtils.damp(bodyRef.current.rotation.x, tilt, 10, dt);
    }
  });

  return (
    <group ref={groupRef} position={[targetX, 0.24 + altitude * 0.9, targetZ]}>
      <group ref={bodyRef} scale={[0.92, 0.92, 0.92]}>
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
