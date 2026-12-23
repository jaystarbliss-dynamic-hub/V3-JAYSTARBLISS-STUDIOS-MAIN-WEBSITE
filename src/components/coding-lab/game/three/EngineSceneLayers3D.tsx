import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type {
  CodingLabLevelDefinition,
  ConstructionPartSpec,
  FactoryItemColor,
  PatternCellSpec,
  PatternColorId,
} from '../../../../../api/_lib/coding-lab-game/types';
import { createWorldSurfaceTexture } from './proceduralTextures';

const PATTERN_COLOR_HEX: Record<PatternColorId, string> = {
  coral: '#FB7185',
  sky: '#38BDF8',
  gold: '#FACC15',
  mint: '#34D399',
  violet: '#A78BFA',
};

const FACTORY_COLOR_HEX: Record<FactoryItemColor, string> = {
  red: '#EF4444',
  blue: '#3B82F6',
  gold: '#F59E0B',
  green: '#10B981',
};

interface EngineSceneLayers3DProps {
  level: CodingLabLevelDefinition;
  offsetX: number;
  offsetZ: number;
  collectedIds: string[];
  placedTiles?: PatternCellSpec[];
  placedParts?: ConstructionPartSpec[];
  loadTestPassed?: boolean;
  beltItemColor?: FactoryItemColor | null;
  diverterOpen?: boolean;
  heroGridX: number;
  reducedMotion?: boolean;
}

/**
 * Renders rich, composite multi-part 3D gameplay props, terrain landmarks,
 * and interactive stage mechanisms for all 7 Coding Lab engines.
 */
export const EngineSceneLayers3D: React.FC<EngineSceneLayers3DProps> = ({
  level,
  offsetX,
  offsetZ,
  collectedIds,
  placedTiles,
  placedParts,
  loadTestPassed,
  beltItemColor,
  diverterOpen = false,
  heroGridX,
  reducedMotion = false,
}) => {
  const { gl } = useThree();
  const maxAniso = gl.capabilities.getMaxAnisotropy?.() ?? 4;

  const animatedGroupRef = useRef<THREE.Group>(null);
  const radarRef = useRef<THREE.Group>(null);
  const laserRef = useRef<THREE.Mesh>(null);
  const asteroidRefs = useRef<(THREE.Group | null)[]>([]);
  const coinRefs = useRef<(THREE.Group | null)[]>([]);
  const hazardRefs = useRef<(THREE.Group | null)[]>([]);

  const engineType = level.engineType || 'navigation';

  const textures = useMemo(() => {
    const asteroid = engineType === 'flight' ? createWorldSurfaceTexture('asteroid', 2, 2, maxAniso) : null;
    const sandstone =
      engineType === 'construction' ? createWorldSurfaceTexture('sandstone', 3, 2, maxAniso) : null;
    const wood =
      engineType === 'construction' || level.birdRescueConfig
        ? createWorldSurfaceTexture('wood_plank', 2, 2, maxAniso)
        : null;
    return { asteroid, sandstone, wood };
  }, [engineType, level.birdRescueConfig, maxAniso]);

  useEffect(() => {
    return () => {
      textures.asteroid?.dispose();
      textures.sandstone?.dispose();
      textures.wood?.dispose();
    };
  }, [textures]);

  useFrame((state, rawDelta) => {
    if (reducedMotion) return;
    const dt = Math.min(0.05, rawDelta);
    const t = state.clock.elapsedTime;

    if (radarRef.current) radarRef.current.rotation.y += dt * 1.4;
    if (laserRef.current) {
      laserRef.current.position.z = Math.sin(t * 3.5) * 0.25;
    }
    if (animatedGroupRef.current) {
      animatedGroupRef.current.position.y = Math.sin(t * 2.6) * 0.05;
    }
    asteroidRefs.current.forEach((grp, idx) => {
      if (!grp) return;
      grp.rotation.y += dt * (0.28 + (idx % 3) * 0.14);
      grp.rotation.x += dt * (0.16 + (idx % 2) * 0.1);
    });
    coinRefs.current.forEach((grp, idx) => {
      if (!grp) return;
      grp.rotation.y += dt * 2.2;
      grp.position.y = 0.54 + Math.sin(t * 3.2 + idx) * 0.07;
    });
    hazardRefs.current.forEach((grp, idx) => {
      if (!grp) return;
      grp.rotation.y -= dt * 2.4;
      grp.position.y = 0.5 + Math.sin(t * 4.2 + idx * 1.5) * 0.08;
    });
  });

  // 1. BIRD RESCUE (World 2): Mossy tree stump, woven sanctuary nest with eggs, leafy twigs & expressive chicks
  if (engineType === 'navigation' && level.birdRescueConfig) {
    const nest = level.birdRescueConfig.nestPosition || level.birdRescueConfig.nestCoord || level.goal;
    return (
      <group>
        {/* Woven Sanctuary Nest perched on a mossy forest stump */}
        <group position={[nest.x - offsetX, 0.24, nest.y - offsetZ]}>
          {/* Tree Stump pedestal */}
          <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.38, 0.44, 0.14, 14]} />
            <meshStandardMaterial color="#5C3A21" roughness={0.92} />
          </mesh>
          {/* Outer woven twig rim */}
          <mesh position={[0, 0.18, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
            <torusGeometry args={[0.35, 0.11, 10, 24]} />
            <meshStandardMaterial color="#92400E" roughness={0.88} />
          </mesh>
          {/* Second interlaced twig layer */}
          <mesh position={[0, 0.23, 0]} rotation={[Math.PI / 2, 0.2, 0]} castShadow>
            <torusGeometry args={[0.32, 0.065, 8, 20]} />
            <meshStandardMaterial color="#B45309" roughness={0.85} />
          </mesh>
          {/* Soft golden nest floor */}
          <mesh position={[0, 0.14, 0]} receiveShadow>
            <cylinderGeometry args={[0.3, 0.26, 0.08, 16]} />
            <meshStandardMaterial color="#D97706" roughness={0.9} />
          </mesh>
          {/* Two cozy speckled sanctuary eggs */}
          <mesh position={[-0.1, 0.22, 0.05]} scale={[1, 1.25, 1]} castShadow>
            <sphereGeometry args={[0.075, 10, 10]} />
            <meshStandardMaterial color="#BAE6FD" roughness={0.35} />
          </mesh>
          <mesh position={[0.09, 0.22, -0.04]} scale={[1, 1.25, 1]} castShadow>
            <sphereGeometry args={[0.072, 10, 10]} />
            <meshStandardMaterial color="#E0F2FE" roughness={0.35} />
          </mesh>
          {/* Warm welcome halo around nest */}
          <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.45, 0.52, 28]} />
            <meshBasicMaterial color="#FACC15" transparent opacity={0.55} />
          </mesh>
        </group>

        {/* Collectible Leafy Twigs & Animated Plump Baby Chicks */}
        <group ref={animatedGroupRef}>
          {level.objects
            .filter((o) => (o.type === 'twig' || o.type === 'chick') && !collectedIds.includes(o.id))
            .map((obj) => (
              <group key={obj.id} position={[obj.x - offsetX, 0.44, obj.y - offsetZ]}>
                {obj.type === 'twig' ? (
                  <group rotation={[0.1, 0.65, 0]}>
                    <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                      <cylinderGeometry args={[0.036, 0.048, 0.54, 8]} />
                      <meshStandardMaterial color="#78350F" roughness={0.88} />
                    </mesh>
                    {/* Small forked branch & green leaf */}
                    <mesh position={[0.1, 0.08, 0.04]} rotation={[0, 0, -0.6]} castShadow>
                      <cylinderGeometry args={[0.02, 0.028, 0.22, 6]} />
                      <meshStandardMaterial color="#92400E" roughness={0.88} />
                    </mesh>
                    <mesh position={[0.18, 0.16, 0.05]} rotation={[0.4, 0.2, 0.3]}>
                      <sphereGeometry args={[0.075, 8, 8]} />
                      <meshStandardMaterial color="#22C55E" roughness={0.55} />
                    </mesh>
                  </group>
                ) : (
                  <group>
                    {/* Plump golden chick */}
                    <mesh castShadow>
                      <sphereGeometry args={[0.19, 14, 14]} />
                      <meshStandardMaterial color="#FDE047" roughness={0.42} />
                    </mesh>
                    {/* Head tuft */}
                    <mesh position={[0, 0.2, 0]}>
                      <coneGeometry args={[0.05, 0.1, 6]} />
                      <meshStandardMaterial color="#FACC15" roughness={0.45} />
                    </mesh>
                    {/* Expressive eyes */}
                    <mesh position={[-0.07, 0.06, 0.16]}>
                      <sphereGeometry args={[0.032, 8, 8]} />
                      <meshStandardMaterial color="#0F172A" roughness={0.15} />
                    </mesh>
                    <mesh position={[0.07, 0.06, 0.16]}>
                      <sphereGeometry args={[0.032, 8, 8]} />
                      <meshStandardMaterial color="#0F172A" roughness={0.15} />
                    </mesh>
                    {/* Orange beak */}
                    <mesh position={[0, 0.01, 0.21]} rotation={[Math.PI / 2, 0, 0]}>
                      <coneGeometry args={[0.045, 0.1, 6]} />
                      <meshStandardMaterial color="#F97316" roughness={0.35} />
                    </mesh>
                    {/* Tiny side wings */}
                    <mesh position={[-0.19, 0.01, 0]} rotation={[0, 0, 0.35]}>
                      <boxGeometry args={[0.08, 0.04, 0.14]} />
                      <meshStandardMaterial color="#FACC15" roughness={0.45} />
                    </mesh>
                    <mesh position={[0.19, 0.01, 0]} rotation={[0, 0, -0.35]}>
                      <boxGeometry args={[0.08, 0.04, 0.14]} />
                      <meshStandardMaterial color="#FACC15" roughness={0.45} />
                    </mesh>
                  </group>
                )}
              </group>
            ))}
        </group>
      </group>
    );
  }

  // 2. FLIGHT & SPACE (World 3 & Space Debugging): Open 3D Space — NO floor tiles!
  // Subtle holographic orbital lane markers, sculpted cratered asteroids, plasma fuel cells,
  // golden boost gates, and a full Orbital Docking Station landing bay!
  if (engineType === 'flight' && level.flightConfig) {
    const cfg = level.flightConfig;
    return (
      <group>
        {/* Ultra-subtle holographic space-lane coordinate beacons (replaces clunky floor tiles!) */}
        {level.tiles.map((row, y) =>
          row.map((tile, x) => {
            if (tile === 'void') return null;
            const wx = x - offsetX;
            const wz = y - offsetZ;
            const isTarget = x === cfg.targetPad.x && y === cfg.targetPad.y;
            if (isTarget) return null;
            return (
              <group key={`orb-${x}-${y}`} position={[wx, 0.06, wz]}>
                <mesh rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[0.12, 0.155, 16]} />
                  <meshBasicMaterial color="#38BDF8" transparent opacity={0.22} />
                </mesh>
                <mesh>
                  <sphereGeometry args={[0.032, 6, 6]} />
                  <meshBasicMaterial color="#7DD3FC" transparent opacity={0.38} />
                </mesh>
              </group>
            );
          })
        )}

        {/* Sculpted Multi-Part Cratered Asteroids positioned at real 3D altitude bands */}
        {cfg.asteroids.map((ast, idx) => {
          const altBand = ast.altitude ?? 1;
          const altY = 0.56 + Math.max(0, altBand - 1) * 0.72;
          return (
            <group key={ast.id} position={[ast.x - offsetX, 0, ast.y - offsetZ]}>
              {/* Faint vertical altitude tether down to the orbital plane */}
              <mesh position={[0, altY * 0.5, 0]}>
                <cylinderGeometry args={[0.012, 0.012, altY, 6]} />
                <meshBasicMaterial color="#FB7185" transparent opacity={0.28} />
              </mesh>
              {/* Danger ring on orbital plane */}
              <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.24, 0.3, 18]} />
                <meshBasicMaterial color="#F43F5E" transparent opacity={0.32} />
              </mesh>
              {/* Tumbling multi-chunk cratered asteroid */}
              <group
                ref={(el) => {
                  asteroidRefs.current[idx] = el;
                }}
                position={[0, altY, 0]}
              >
                <mesh castShadow scale={[1.08, 0.88, 0.96]}>
                  <dodecahedronGeometry args={[0.36, 1]} />
                  <meshStandardMaterial
                    map={textures.asteroid ?? undefined}
                    color="#64748B"
                    roughness={0.88}
                    metalness={0.14}
                  />
                </mesh>
                <mesh position={[0.24, 0.14, 0.12]} scale={0.44} castShadow>
                  <dodecahedronGeometry args={[0.35, 0]} />
                  <meshStandardMaterial color="#475569" roughness={0.9} metalness={0.1} />
                </mesh>
                <mesh position={[-0.22, -0.15, -0.1]} scale={0.32}>
                  <octahedronGeometry args={[0.3, 0]} />
                  <meshStandardMaterial
                    color="#F97316"
                    emissive="#EA580C"
                    emissiveIntensity={0.45}
                    roughness={0.6}
                  />
                </mesh>
              </group>
            </group>
          );
        })}

        {/* Detailed Plasma Fuel Canisters */}
        <group ref={animatedGroupRef}>
          {cfg.fuelCells
            .filter((f) => !collectedIds.includes(f.id))
            .map((cell) => (
              <group key={cell.id} position={[cell.x - offsetX, 0.56, cell.y - offsetZ]}>
                {/* Glowing plasma core */}
                <mesh castShadow>
                  <cylinderGeometry args={[0.13, 0.13, 0.34, 14]} />
                  <meshStandardMaterial
                    color="#2DD4BF"
                    emissive="#14B8A6"
                    emissiveIntensity={1.15}
                    roughness={0.15}
                    metalness={0.2}
                  />
                </mesh>
                {/* Brushed titanium top & bottom end caps */}
                <mesh position={[0, 0.19, 0]}>
                  <cylinderGeometry args={[0.16, 0.16, 0.06, 14]} />
                  <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.78} />
                </mesh>
                <mesh position={[0, -0.19, 0]}>
                  <cylinderGeometry args={[0.16, 0.16, 0.06, 14]} />
                  <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.78} />
                </mesh>
                {/* Energy containment ring */}
                <mesh rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.2, 0.022, 8, 20]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.2} />
                </mesh>
              </group>
            ))}
        </group>

        {/* Accelerator Star Boost Gates */}
        {cfg.boostRings.map((ring) => (
          <group
            key={ring.id}
            position={[ring.x - offsetX, 0.62, ring.y - offsetZ]}
            rotation={[0, Math.PI / 2, 0]}
          >
            <mesh>
              <torusGeometry args={[0.42, 0.055, 12, 28]} />
              <meshStandardMaterial
                color="#F59E0B"
                emissive="#D97706"
                emissiveIntensity={0.65}
                roughness={0.25}
                metalness={0.72}
              />
            </mesh>
            <mesh>
              <torusGeometry args={[0.33, 0.022, 8, 24]} />
              <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.6} />
            </mesh>
            {[0, 1, 2, 3].map((p) => {
              const ang = (p * Math.PI) / 2;
              return (
                <mesh key={p} position={[Math.cos(ang) * 0.44, Math.sin(ang) * 0.44, 0]}>
                  <boxGeometry args={[0.09, 0.09, 0.14]} />
                  <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.75} />
                </mesh>
              );
            })}
          </group>
        ))}

        {/* Multi-Part Orbital Space Station Landing Bay */}
        <group position={[cfg.targetPad.x - offsetX, 0.16, cfg.targetPad.y - offsetZ]}>
          {/* Main metallic landing deck */}
          <mesh receiveShadow>
            <cylinderGeometry args={[0.56, 0.64, 0.16, 24]} />
            <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.75} />
          </mesh>
          {/* Illuminated cyan docking core */}
          <mesh position={[0, 0.09, 0]}>
            <cylinderGeometry args={[0.44, 0.44, 0.03, 24]} />
            <meshStandardMaterial color="#0284C7" emissive="#0EA5E9" emissiveIntensity={0.65} roughness={0.2} />
          </mesh>
          {/* Emerald landing ring */}
          <mesh position={[0, 0.115, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.34, 0.032, 10, 28]} />
            <meshStandardMaterial color="#34D399" emissive="#10B981" emissiveIntensity={1.45} />
          </mesh>
          {/* 4 perimeter strobe landing bollards */}
          {[0, 1, 2, 3].map((idx) => {
            const ang = (idx * Math.PI) / 2 + Math.PI / 4;
            return (
              <mesh key={idx} position={[Math.cos(ang) * 0.54, 0.16, Math.sin(ang) * 0.54]}>
                <cylinderGeometry args={[0.04, 0.05, 0.16, 8]} />
                <meshStandardMaterial color="#38BDF8" emissive="#38BDF8" emissiveIntensity={1.5} />
              </mesh>
            );
          })}
          {/* Rotating communications radar dish on edge of bay */}
          <group ref={radarRef} position={[0.56, 0.25, -0.32]}>
            <mesh>
              <cylinderGeometry args={[0.03, 0.04, 0.34, 8]} />
              <meshStandardMaterial color="#94A3B8" metalness={0.7} roughness={0.3} />
            </mesh>
            <mesh position={[0, 0.18, 0.04]} rotation={[0.5, 0, 0]}>
              <cylinderGeometry args={[0.14, 0.04, 0.07, 12]} />
              <meshStandardMaterial color="#E2E8F0" metalness={0.65} roughness={0.25} />
            </mesh>
          </group>
        </group>
      </group>
    );
  }

  // 3. PATTERN & MATCHING (World 4): Beveled Pearl-Marble Gallery & Faceted Gemstone Mosaic Tiles
  if (engineType === 'pattern' && level.patternConfig) {
    const cfg = level.patternConfig;
    const activePlaced = placedTiles || cfg.starterCells || [];
    return (
      <group>
        {/* Elegant golden sanctuary gallery border */}
        <mesh position={[0, 0.25, -level.gridHeight / 2 - 0.12]}>
          <boxGeometry args={[level.gridWidth + 0.36, 0.12, 0.14]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.24} metalness={0.76} />
        </mesh>
        <mesh position={[0, 0.25, level.gridHeight / 2 + 0.12]}>
          <boxGeometry args={[level.gridWidth + 0.36, 0.12, 0.14]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.24} metalness={0.76} />
        </mesh>
        <mesh position={[-level.gridWidth / 2 - 0.12, 0.25, 0]}>
          <boxGeometry args={[0.14, 0.12, level.gridHeight + 0.36]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.24} metalness={0.76} />
        </mesh>
        <mesh position={[level.gridWidth / 2 + 0.12, 0.25, 0]}>
          <boxGeometry args={[0.14, 0.12, level.gridHeight + 0.36]} />
          <meshStandardMaterial color="#F59E0B" roughness={0.24} metalness={0.76} />
        </mesh>

        {/* Luminous blueprint target inlay markers */}
        {cfg.targetCells.map((tc) => {
          const hex = PATTERN_COLOR_HEX[tc.color] || '#EC4899';
          return (
            <group key={`target-${tc.x}-${tc.y}`} position={[tc.x - offsetX, 0.27, tc.y - offsetZ]}>
              <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.26, 0.36, 20]} />
                <meshBasicMaterial color={hex} transparent opacity={0.55} />
              </mesh>
              <mesh position={[0, 0.01, 0]}>
                <boxGeometry args={[0.62, 0.025, 0.62]} />
                <meshStandardMaterial color={hex} transparent opacity={0.18} roughness={0.2} />
              </mesh>
            </group>
          );
        })}

        {/* Faceted Clearcoat Crystal / Gemstone Mosaic Pieces */}
        {activePlaced.map((tile) => {
          const hex = PATTERN_COLOR_HEX[tile.color] || '#EC4899';
          const px = tile.x - offsetX;
          const pz = tile.y - offsetZ;
          return (
            <group key={`placed-${tile.x}-${tile.y}`} position={[px, 0.34, pz]}>
              {/* Golden metallic socket base */}
              <mesh position={[0, -0.04, 0]} receiveShadow>
                <cylinderGeometry args={[0.38, 0.42, 0.07, 16]} />
                <meshStandardMaterial color="#F59E0B" roughness={0.25} metalness={0.78} />
              </mesh>
              {tile.shape === 'circle' ? (
                <mesh position={[0, 0.05, 0]} castShadow>
                  <cylinderGeometry args={[0.32, 0.35, 0.14, 24]} />
                  <meshPhysicalMaterial
                    color={hex}
                    emissive={hex}
                    emissiveIntensity={0.28}
                    roughness={0.14}
                    metalness={0.18}
                    clearcoat={1}
                    clearcoatRoughness={0.1}
                  />
                </mesh>
              ) : tile.shape === 'star' || tile.shape === 'diamond' ? (
                <mesh position={[0, 0.14, 0]} castShadow rotation={[0, Math.PI / 4, 0]}>
                  <octahedronGeometry args={[0.29, 0]} />
                  <meshPhysicalMaterial
                    color={hex}
                    emissive={hex}
                    emissiveIntensity={0.38}
                    roughness={0.1}
                    metalness={0.25}
                    clearcoat={1}
                  />
                </mesh>
              ) : (
                <mesh position={[0, 0.06, 0]} castShadow>
                  <boxGeometry args={[0.66, 0.16, 0.66]} />
                  <meshPhysicalMaterial
                    color={hex}
                    emissive={hex}
                    emissiveIntensity={0.24}
                    roughness={0.16}
                    metalness={0.2}
                    clearcoat={1}
                  />
                </mesh>
              )}
            </group>
          );
        })}
      </group>
    );
  }

  // 4. CONSTRUCTION & ENGINEERING (World 5): Real Canyon Cliff Abutments, Steel I-Beams, Pillars & Guarded Decks
  if (engineType === 'construction' && level.constructionConfig) {
    const cfg = level.constructionConfig;
    const activeParts = placedParts || cfg.starterParts || [];
    const halfSpan = level.gridWidth / 2;
    return (
      <group>
        {/* Sculpted Left & Right Canyon Bridge Abutment Cliffs */}
        <group position={[-halfSpan - 1.15, -0.65, 0]}>
          <mesh receiveShadow castShadow>
            <boxGeometry args={[2.1, 2.2, 3.6]} />
            <meshStandardMaterial
              map={textures.sandstone ?? undefined}
              color="#C2410C"
              roughness={0.86}
            />
          </mesh>
          <mesh position={[0.45, 1.16, 0]} receiveShadow>
            <boxGeometry args={[1.35, 0.18, 2.2]} />
            <meshStandardMaterial color="#64748B" roughness={0.62} metalness={0.25} />
          </mesh>
        </group>
        <group position={[halfSpan + 1.15, -0.65, 0]}>
          <mesh receiveShadow castShadow>
            <boxGeometry args={[2.1, 2.2, 3.6]} />
            <meshStandardMaterial
              map={textures.sandstone ?? undefined}
              color="#C2410C"
              roughness={0.86}
            />
          </mesh>
          <mesh position={[-0.45, 1.16, 0]} receiveShadow>
            <boxGeometry args={[1.35, 0.18, 2.2]} />
            <meshStandardMaterial color="#64748B" roughness={0.62} metalness={0.25} />
          </mesh>
        </group>

        {/* Holographic Blueprint Target Guides */}
        {cfg.targets.map((t) => (
          <mesh key={`bp-${t.x}-${t.y}`} position={[t.x - offsetX, 0.35 + t.y * 0.75, 0]}>
            <boxGeometry
              args={
                t.part === 'pillar'
                  ? [0.3, 0.72, 0.3]
                  : t.part === 'beam'
                    ? [0.94, 0.2, 0.28]
                    : t.part === 'deck'
                      ? [0.98, 0.18, 0.9]
                      : [0.84, 0.7, 0.64]
              }
            />
            <meshBasicMaterial color="#F59E0B" transparent opacity={0.26} wireframe />
          </mesh>
        ))}

        {/* Realistic Multi-Part Structural Engineering Pieces */}
        {activeParts.map((part) => {
          const px = part.x - offsetX;
          const py = 0.35 + part.y * 0.75;
          const successGlow = loadTestPassed ? '#10B981' : '#000000';
          const glowInt = loadTestPassed ? 0.35 : 0;

          if (part.part === 'pillar') {
            return (
              <group key={`part-${part.x}-${part.y}`} position={[px, py, 0]}>
                <mesh castShadow receiveShadow>
                  <cylinderGeometry args={[0.14, 0.17, 0.72, 12]} />
                  <meshStandardMaterial
                    color="#64748B"
                    emissive={successGlow}
                    emissiveIntensity={glowInt}
                    roughness={0.55}
                    metalness={0.38}
                  />
                </mesh>
                {/* Concrete footing & steel cap plate */}
                <mesh position={[0, -0.32, 0]}>
                  <boxGeometry args={[0.42, 0.1, 0.42]} />
                  <meshStandardMaterial color="#334155" roughness={0.6} metalness={0.45} />
                </mesh>
                <mesh position={[0, 0.33, 0]}>
                  <boxGeometry args={[0.38, 0.08, 0.38]} />
                  <meshStandardMaterial color="#F59E0B" roughness={0.4} metalness={0.5} />
                </mesh>
              </group>
            );
          }

          if (part.part === 'deck') {
            return (
              <group key={`part-${part.x}-${part.y}`} position={[px, py, 0]}>
                <mesh castShadow receiveShadow>
                  <boxGeometry args={[0.98, 0.16, 0.92]} />
                  <meshStandardMaterial
                    map={textures.wood ?? undefined}
                    color="#D97706"
                    emissive={successGlow}
                    emissiveIntensity={glowInt}
                    roughness={0.62}
                  />
                </mesh>
                {/* Steel safety guardrails on front & back */}
                <mesh position={[0, 0.2, 0.42]}>
                  <boxGeometry args={[0.96, 0.05, 0.05]} />
                  <meshStandardMaterial color="#FACC15" roughness={0.35} metalness={0.55} />
                </mesh>
                <mesh position={[0, 0.2, -0.42]}>
                  <boxGeometry args={[0.96, 0.05, 0.05]} />
                  <meshStandardMaterial color="#FACC15" roughness={0.35} metalness={0.55} />
                </mesh>
              </group>
            );
          }

          // Riveted Steel I-Beam or Diagonal Truss
          return (
            <group key={`part-${part.x}-${part.y}`} position={[px, py, 0]}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[0.96, 0.2, 0.28]} />
                <meshStandardMaterial
                  color={part.part === 'beam' ? '#F59E0B' : '#EA580C'}
                  emissive={successGlow}
                  emissiveIntensity={glowInt}
                  roughness={0.36}
                  metalness={0.58}
                />
              </mesh>
              <mesh position={[0, 0.1, 0]}>
                <boxGeometry args={[0.96, 0.04, 0.36]} />
                <meshStandardMaterial color="#334155" roughness={0.38} metalness={0.7} />
              </mesh>
              <mesh position={[0, -0.1, 0]}>
                <boxGeometry args={[0.96, 0.04, 0.36]} />
                <meshStandardMaterial color="#334155" roughness={0.38} metalness={0.7} />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  }

  // 5. FACTORY AUTOMATION (World 7 & 8): Detailed Roller Conveyor, Laser Scanner Gantry, Hydraulic Diverter & Sorting Chutes
  if (engineType === 'automation' && level.automationConfig) {
    const cfg = level.automationConfig;
    const activeColor = beltItemColor || cfg.spawnQueue[0]?.color || 'red';
    const beltSpan = cfg.beltLength + 0.6;
    return (
      <group>
        {/* Heavy-Duty Mechanical Roller Conveyor Bed + Steel Guardrails + Support Legs */}
        <group position={[0, 0.26, 0]}>
          {/* Dark rubber conveyor belt */}
          <mesh receiveShadow>
            <boxGeometry args={[beltSpan, 0.14, 0.86]} />
            <meshStandardMaterial color="#1E293B" roughness={0.72} metalness={0.28} />
          </mesh>
          {/* Steel side channel rails */}
          <mesh position={[0, 0.05, 0.47]} castShadow>
            <boxGeometry args={[beltSpan + 0.15, 0.18, 0.08]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.35} metalness={0.55} />
          </mesh>
          <mesh position={[0, 0.05, -0.47]} castShadow>
            <boxGeometry args={[beltSpan + 0.15, 0.18, 0.08]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.35} metalness={0.55} />
          </mesh>
          {/* End motorized drive rollers */}
          <mesh position={[-beltSpan / 2, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.1, 0.1, 0.94, 14]} />
            <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.8} />
          </mesh>
          <mesh position={[beltSpan / 2, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.1, 0.1, 0.94, 14]} />
            <meshStandardMaterial color="#94A3B8" roughness={0.3} metalness={0.8} />
          </mesh>
          {/* Support Stanchion Legs */}
          {[-beltSpan * 0.38, 0, beltSpan * 0.38].map((lx, idx) => (
            <group key={idx} position={[lx, -0.22, 0]}>
              <mesh position={[0, 0, 0.42]}>
                <boxGeometry args={[0.12, 0.42, 0.12]} />
                <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, 0, -0.42]}>
                <boxGeometry args={[0.12, 0.42, 0.12]} />
                <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.65} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Overhead Dual-Pillar Optical Laser Color Sensor Gantry */}
        <group position={[-offsetX + Math.min(2, cfg.beltLength - 1), 0.25, 0]}>
          <mesh position={[0, 0.46, 0.56]} castShadow>
            <boxGeometry args={[0.16, 0.96, 0.14]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.68} />
          </mesh>
          <mesh position={[0, 0.46, -0.56]} castShadow>
            <boxGeometry args={[0.16, 0.96, 0.14]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.68} />
          </mesh>
          <mesh position={[0, 0.92, 0]} castShadow>
            <boxGeometry args={[0.3, 0.22, 1.28]} />
            <meshStandardMaterial color="#0284C7" roughness={0.3} metalness={0.55} />
          </mesh>
          {/* Sweeping Laser Scan Curtain */}
          <mesh ref={laserRef} position={[0, 0.48, 0]}>
            <boxGeometry args={[0.04, 0.68, 0.18]} />
            <meshStandardMaterial
              color="#22D3EE"
              emissive="#06B6D4"
              emissiveIntensity={1.8}
              transparent
              opacity={0.72}
            />
          </mesh>
        </group>

        {/* Pneumatic Pivoting Diverter Arm */}
        <group
          position={[cfg.beltLength - 1 - offsetX, 0.44, -0.48]}
          rotation={[0, diverterOpen ? 0.68 : -0.14, 0]}
        >
          <mesh position={[0, 0, 0]}>
            <cylinderGeometry args={[0.1, 0.1, 0.34, 12]} />
            <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.75} />
          </mesh>
          <mesh position={[0, 0, 0.48]} castShadow>
            <boxGeometry args={[0.14, 0.24, 0.96]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.32} metalness={0.48} />
          </mesh>
        </group>

        {/* Detailed Strapped Cargo Crate on the Conveyor */}
        <group position={[heroGridX - offsetX, 0.54, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.44, 0.36, 0.44]} />
            <meshStandardMaterial
              color={FACTORY_COLOR_HEX[activeColor] || '#EF4444'}
              roughness={0.32}
              metalness={0.18}
            />
          </mesh>
          {/* Packing strap & barcode label */}
          <mesh position={[0, 0.01, 0]}>
            <boxGeometry args={[0.46, 0.07, 0.46]} />
            <meshStandardMaterial color="#F8FAFC" roughness={0.4} />
          </mesh>
          <mesh position={[0, 0.19, 0]}>
            <boxGeometry args={[0.24, 0.015, 0.18]} />
            <meshStandardMaterial color="#FEF9C3" roughness={0.5} />
          </mesh>
        </group>

        {/* Industrial Color-Coded Sorting Hopper Bins */}
        {(['red', 'blue', 'gold', 'green'] as FactoryItemColor[]).map((binCol, idx) => (
          <group key={binCol} position={[idx * 1.15 - 1.72, 0.16, 1.55]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[0.84, 0.56, 0.74]} />
              <meshStandardMaterial color="#334155" roughness={0.48} metalness={0.55} />
            </mesh>
            {/* Glowing color header plate */}
            <mesh position={[0, 0.3, 0]} castShadow>
              <boxGeometry args={[0.88, 0.12, 0.78]} />
              <meshStandardMaterial
                color={FACTORY_COLOR_HEX[binCol]}
                emissive={FACTORY_COLOR_HEX[binCol]}
                emissiveIntensity={0.35}
                roughness={0.3}
              />
            </mesh>
          </group>
        ))}
      </group>
    );
  }

  // 6 & 7. ARCADE & GAME CREATOR (World 10): Embossed Golden Star Coins & Spiked Hovering Hazard Bots
  if ((engineType === 'arcade' || engineType === 'creator') && (level.arcadeConfig || level.creatorConfig)) {
    const cfg = level.arcadeConfig || level.creatorConfig!.starterArcadeConfig;
    return (
      <group>
        {/* Embossed Spinning Golden Star Coins */}
        {cfg.coins
          .filter((c) => !collectedIds.includes(c.id))
          .map((coin, idx) => (
            <group
              key={coin.id}
              ref={(el) => {
                coinRefs.current[idx] = el;
              }}
              position={[coin.x - offsetX, 0.54, coin.y - offsetZ]}
            >
              <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.26, 0.26, 0.07, 22]} />
                <meshStandardMaterial
                  color="#FACC15"
                  emissive="#F59E0B"
                  emissiveIntensity={0.55}
                  roughness={0.18}
                  metalness={0.82}
                />
              </mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.25, 0.032, 8, 22]} />
                <meshStandardMaterial color="#FEF08A" roughness={0.2} metalness={0.9} />
              </mesh>
            </group>
          ))}

        {/* Articulated Hovering Spiked Hazard Bots */}
        {cfg.hazards.map((hz, idx) => (
          <group
            key={hz.id}
            ref={(el) => {
              hazardRefs.current[idx] = el;
            }}
            position={[hz.x - offsetX, 0.52, hz.y - offsetZ]}
          >
            <mesh castShadow>
              <sphereGeometry args={[0.22, 14, 12]} />
              <meshStandardMaterial color="#1E293B" roughness={0.35} metalness={0.68} />
            </mesh>
            {/* Glowing red scanner band */}
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.24, 0.04, 8, 18]} />
              <meshStandardMaterial color="#EF4444" emissive="#DC2626" emissiveIntensity={1.6} />
            </mesh>
            {/* 4 protruding warning spikes */}
            {[0, 1, 2, 3].map((s) => {
              const a = (s * Math.PI) / 2;
              return (
                <mesh
                  key={s}
                  position={[Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28]}
                  rotation={[0, -a, -Math.PI / 2]}
                >
                  <coneGeometry args={[0.06, 0.16, 6]} />
                  <meshStandardMaterial color="#F43F5E" roughness={0.3} metalness={0.5} />
                </mesh>
              );
            })}
          </group>
        ))}
      </group>
    );
  }

  return null;
};
