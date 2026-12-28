import React, { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { CodingLabLevelDefinition } from '../../../../../api/_lib/coding-lab-game/types';
import type { WorldVisualTheme3D } from './worldThemes';
import { getCachedPbrMaps, type SurfaceTextureKind } from './proceduralTextures';

interface WorldStageSurface3DProps {
  level: CodingLabLevelDefinition;
  theme: WorldVisualTheme3D;
  offsetX: number;
  offsetZ: number;
  bridgesActive: boolean;
  isDark: boolean;
}

/**
 * Photorealistic PBR 3D stage surface & natural world obstacles inspired by REALISM:
 * paired albedo/bump/roughness terrain slabs, animated phase-warped caustic clearcoat water,
 * multi-cluster organic trees with bump-mapped bark, stratified canyon rock mesas,
 * mossy granite outcrops, weathered timber bridges, and brushed metallic tech architecture.
 */
export const WorldStageSurface3D: React.FC<WorldStageSurface3DProps> = ({
  level,
  theme,
  offsetX,
  offsetZ,
  bridgesActive,
  isDark,
}) => {
  const { gl } = useThree();
  const maxAniso = gl.capabilities.getMaxAnisotropy?.() ?? 4;
  const engineType = level.engineType || 'navigation';

  const groundKind: SurfaceTextureKind = useMemo(() => {
    switch (theme.sceneryStyle) {
      case 'coastal_meadow':
      case 'creator_arena':
        return 'grass';
      case 'forest_canopy':
      case 'emerald_sanctuary':
        return 'forest_floor';
      case 'canyon_bay':
        return 'sandstone';
      case 'crystal_mosaic':
        return 'marble';
      case 'factory_floor':
        return 'factory_concrete';
      case 'sky_towers':
      case 'cyber_lab':
        return 'tech_deck';
      default:
        return 'grass';
    }
  }, [theme.sceneryStyle]);

  const pbrSets = useMemo(() => {
    const repeatX = Math.max(2, Math.round(level.gridWidth * 0.65));
    const repeatY = Math.max(2, Math.round(level.gridHeight * 0.65));
    return {
      ground: getCachedPbrMaps(groundKind, repeatX, repeatY, maxAniso),
      stone: getCachedPbrMaps('stone_path', 1, 1, maxAniso),
      water: getCachedPbrMaps('water', 2, 2, maxAniso),
      wood: getCachedPbrMaps('wood_plank', 1, 1, maxAniso),
      bark: getCachedPbrMaps('bark_natural', 1, 2, maxAniso),
      rock: getCachedPbrMaps('mossy_rock', 1, 1, maxAniso),
      sandstone: getCachedPbrMaps('sandstone', 1, 1, maxAniso),
      metal: getCachedPbrMaps('brushed_metal', 1, 2, maxAniso),
      concrete: getCachedPbrMaps('factory_concrete', 1, 1, maxAniso),
    };
  }, [groundKind, level.gridWidth, level.gridHeight, maxAniso]);

  // Smoothly drift caustic water UV offset for living photorealistic water channels
  const waterOffsetRef = useRef(0);
  useFrame((_, rawDelta) => {
    if (!pbrSets.water) return;
    waterOffsetRef.current = (waterOffsetRef.current + Math.min(0.05, rawDelta) * 0.085) % 1;
    pbrSets.water.map.offset.set(waterOffsetRef.current, waterOffsetRef.current * 0.62);
    pbrSets.water.bumpMap.offset.set(-waterOffsetRef.current * 0.7, waterOffsetRef.current * 0.9);
  });

  // 1. FLIGHT ENGINE (World 3 & Space Debugging): Open deep space — ZERO floor tiles!
  if (engineType === 'flight') {
    return null;
  }

  // 2. CONSTRUCTION ENGINE (World 5): Open canyon gorge with flowing river below — ZERO floor grid!
  if (engineType === 'construction') {
    return (
      <group>
        {/* Subtle golden anchor markers along canyon build baseline */}
        {Array.from({ length: level.gridWidth }, (_, x) => (
          <mesh key={`anc-${x}`} position={[x - offsetX, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.16, 0.22, 20]} />
            <meshBasicMaterial color="#FBBF24" transparent opacity={0.45} />
          </mesh>
        ))}
      </group>
    );
  }

  // 3. AUTOMATION ENGINE (World 7 / 8 / 9): Seamless polished industrial workcell platform
  if (engineType === 'automation') {
    return (
      <mesh position={[0, -0.02, 0.35]} receiveShadow>
        <boxGeometry args={[level.gridWidth + 2.2, 0.28, level.gridHeight + 2.6]} />
        <meshPhysicalMaterial
          map={pbrSets.ground?.map}
          bumpMap={pbrSets.ground?.bumpMap}
          bumpScale={0.018}
          roughnessMap={pbrSets.ground?.roughnessMap}
          color={isDark ? '#475569' : '#E2E8F0'}
          roughness={0.48}
          metalness={0.28}
          clearcoat={0.22}
          clearcoatRoughness={0.35}
        />
      </mesh>
    );
  }

  // 4. PATTERN ENGINE (World 4): Seamless luminous veined pearl-marble amphitheater slab
  if (engineType === 'pattern') {
    return (
      <group>
        <mesh position={[0, 0.04, 0]} receiveShadow>
          <boxGeometry args={[level.gridWidth + 0.4, 0.42, level.gridHeight + 0.4]} />
          <meshPhysicalMaterial
            map={pbrSets.ground?.map}
            bumpMap={pbrSets.ground?.bumpMap}
            bumpScale={0.01}
            roughnessMap={pbrSets.ground?.roughnessMap}
            color="#FAF5FF"
            roughness={0.18}
            metalness={0.08}
            clearcoat={0.72}
            clearcoatRoughness={0.12}
          />
        </mesh>
        {/* Delicate recessed golden node pips so students read pattern coordinates effortlessly */}
        {level.tiles.map((row, y) =>
          row.map((tile, x) => {
            if (tile === 'void') return null;
            return (
              <mesh
                key={`pt-${x}-${y}`}
                position={[x - offsetX, 0.255, y - offsetZ]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <circleGeometry args={[0.055, 14]} />
                <meshBasicMaterial color="#C084FC" transparent opacity={0.48} />
              </mesh>
            );
          })
        )}
      </group>
    );
  }

  // 5. NAVIGATION, BIRD RESCUE, ARCADE & CREATOR WORLDS:
  const isTechWorld =
    theme.sceneryStyle === 'sky_towers' ||
    theme.sceneryStyle === 'cyber_lab' ||
    theme.sceneryStyle === 'factory_floor';
  const isNatureWorld =
    theme.sceneryStyle === 'coastal_meadow' ||
    theme.sceneryStyle === 'forest_canopy' ||
    theme.sceneryStyle === 'emerald_sanctuary' ||
    theme.sceneryStyle === 'creator_arena';

  const groundTint = isDark
    ? isTechWorld
      ? '#475569'
      : '#567D63'
    : theme.sceneryStyle === 'coastal_meadow'
      ? '#B4EE96'
      : theme.sceneryStyle === 'forest_canopy'
        ? '#9AE6B4'
        : theme.sceneryStyle === 'emerald_sanctuary'
          ? '#81E6D9'
          : theme.sceneryStyle === 'canyon_bay'
            ? '#FDBA74'
            : theme.sceneryStyle === 'creator_arena'
              ? '#9AE6B4'
              : theme.sceneryStyle === 'sky_towers'
                ? '#64748B'
                : theme.sceneryStyle === 'cyber_lab'
                  ? '#475569'
                  : '#E2E8F0';

  const sideBankColor = isNatureWorld
    ? '#7C5332'
    : theme.sceneryStyle === 'canyon_bay'
      ? '#9A3412'
      : '#1E293B';

  return (
    <group>
      {/* Continuous seamless organic PBR ground slab with bump & roughness micro-relief */}
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <boxGeometry args={[level.gridWidth + 0.36, 0.42, level.gridHeight + 0.36]} />
        <meshPhysicalMaterial
          map={pbrSets.ground?.map}
          bumpMap={pbrSets.ground?.bumpMap}
          bumpScale={isTechWorld ? 0.015 : 0.032}
          roughnessMap={pbrSets.ground?.roughnessMap}
          color={groundTint}
          roughness={isTechWorld ? 0.38 : 0.86}
          metalness={isTechWorld ? 0.42 : 0.02}
          clearcoat={isTechWorld ? 0.32 : 0}
        />
      </mesh>
      {/* Natural rock/earth embankment bevel beneath the playable stage */}
      <mesh position={[0, -0.24, 0]} receiveShadow>
        <boxGeometry args={[level.gridWidth + 0.66, 0.26, level.gridHeight + 0.66]} />
        <meshStandardMaterial
          map={isTechWorld ? pbrSets.metal?.map : pbrSets.rock?.map}
          bumpMap={isTechWorld ? pbrSets.metal?.bumpMap : pbrSets.rock?.bumpMap}
          bumpScale={0.035}
          color={sideBankColor}
          roughness={0.88}
          metalness={isTechWorld ? 0.45 : 0.04}
        />
      </mesh>

      {/* Diegetic step waypoints, themed obstacles, caustic streams, timber bridges, and hazards */}
      {level.tiles.map((row, y) =>
        row.map((tile, x) => {
          if (tile === 'void') return null;
          const wx = x - offsetX;
          const wz = y - offsetZ;
          const hash = (x * 17 + y * 31) % 7;

          if (tile === 'water') {
            return (
              <group key={`${x}-${y}`} position={[wx, 0.24, wz]}>
                {/* Recessed riverbed shadow */}
                <mesh position={[0, -0.015, 0]}>
                  <boxGeometry args={[1.0, 0.03, 1.0]} />
                  <meshStandardMaterial color="#0C4A6E" roughness={0.9} />
                </mesh>
                {/* Photorealistic caustic reflective water surface */}
                <mesh position={[0, 0.012, 0]} receiveShadow>
                  <boxGeometry args={[1.01, 0.04, 1.01]} />
                  <meshPhysicalMaterial
                    map={pbrSets.water?.map}
                    bumpMap={pbrSets.water?.bumpMap}
                    bumpScale={0.035}
                    roughnessMap={pbrSets.water?.roughnessMap}
                    color={theme.waterColor}
                    roughness={0.08}
                    metalness={0.14}
                    clearcoat={1.0}
                    clearcoatRoughness={0.05}
                    transparent
                    opacity={0.92}
                  />
                </mesh>
              </group>
            );
          }

          if (tile === 'bridge') {
            return (
              <group key={`${x}-${y}`} position={[wx, 0.24, wz]}>
                <mesh position={[0, 0.01, 0]}>
                  <boxGeometry args={[1.01, 0.04, 1.01]} />
                  <meshPhysicalMaterial
                    map={pbrSets.water?.map}
                    bumpMap={pbrSets.water?.bumpMap}
                    bumpScale={0.03}
                    color={theme.waterColor}
                    roughness={0.1}
                    clearcoat={1.0}
                    clearcoatRoughness={0.06}
                  />
                </mesh>
                {bridgesActive && (
                  <group position={[0, 0.08, 0]}>
                    {/* Weathered oak timber plank deck or glowing hard-light tech span */}
                    <mesh castShadow receiveShadow>
                      <boxGeometry args={[0.94, 0.1, 0.94]} />
                      <meshPhysicalMaterial
                        map={isTechWorld ? undefined : pbrSets.wood?.map}
                        bumpMap={isTechWorld ? pbrSets.metal?.bumpMap : pbrSets.wood?.bumpMap}
                        bumpScale={0.024}
                        roughnessMap={isTechWorld ? undefined : pbrSets.wood?.roughnessMap}
                        color={isTechWorld ? '#38BDF8' : '#C67D42'}
                        emissive={isTechWorld ? '#0EA5E9' : '#000000'}
                        emissiveIntensity={isTechWorld ? 0.45 : 0}
                        roughness={isTechWorld ? 0.18 : 0.72}
                        metalness={isTechWorld ? 0.52 : 0.04}
                        clearcoat={isTechWorld ? 0.85 : 0.12}
                      />
                    </mesh>
                    {/* Bridge corner timber bollards + iron cap rings */}
                    {[-0.4, 0.4].map((px) =>
                      [-0.4, 0.4].map((pz) => (
                        <group key={`${px}-${pz}`} position={[px, 0.12, pz]}>
                          <mesh castShadow>
                            <cylinderGeometry args={[0.044, 0.052, 0.22, 12]} />
                            <meshStandardMaterial
                              map={isTechWorld ? pbrSets.metal?.map : pbrSets.bark?.map}
                              bumpMap={isTechWorld ? pbrSets.metal?.bumpMap : pbrSets.bark?.bumpMap}
                              bumpScale={0.02}
                              color={isTechWorld ? '#334155' : '#78350F'}
                              roughness={isTechWorld ? 0.35 : 0.82}
                              metalness={isTechWorld ? 0.75 : 0.05}
                            />
                          </mesh>
                          <mesh position={[0, 0.11, 0]}>
                            <cylinderGeometry args={[0.048, 0.048, 0.026, 12]} />
                            <meshPhysicalMaterial
                              color={isTechWorld ? '#38BDF8' : '#475569'}
                              roughness={0.28}
                              metalness={0.85}
                            />
                          </mesh>
                        </group>
                      ))
                    )}
                  </group>
                )}
              </group>
            );
          }

          if (tile === 'hazard') {
            return (
              <group key={`${x}-${y}`} position={[wx, 0.25, wz]}>
                <mesh position={[0, 0.02, 0]} receiveShadow>
                  <cylinderGeometry args={[0.42, 0.46, 0.06, 22]} />
                  <meshPhysicalMaterial
                    map={pbrSets.metal?.map}
                    bumpMap={pbrSets.metal?.bumpMap}
                    bumpScale={0.012}
                    color="#1E293B"
                    roughness={0.35}
                    metalness={0.78}
                  />
                </mesh>
                <mesh position={[0, 0.056, 0]}>
                  <cylinderGeometry args={[0.31, 0.32, 0.032, 22]} />
                  <meshPhysicalMaterial
                    color="#EF4444"
                    emissive="#DC2626"
                    emissiveIntensity={1.45}
                    roughness={0.14}
                    clearcoat={1.0}
                  />
                </mesh>
              </group>
            );
          }

          if (tile === 'wall') {
            if (isNatureWorld) {
              const isTree = hash % 2 === 0;
              const treeScale = 0.88 + (hash % 3) * 0.13;
              const yaw = hash * 0.92;
              return (
                <group key={`${x}-${y}`} position={[wx, 0.25, wz]} rotation={[0, yaw, 0]}>
                  {isTree ? (
                    <group scale={treeScale}>
                      {/* Mossy root collar & buttress earth mound */}
                      <mesh position={[0, 0.055, 0]} receiveShadow>
                        <cylinderGeometry args={[0.32, 0.46, 0.11, 14]} />
                        <meshStandardMaterial
                          map={pbrSets.rock?.map}
                          bumpMap={pbrSets.rock?.bumpMap}
                          bumpScale={0.025}
                          color="#4D7C0F"
                          roughness={0.9}
                        />
                      </mesh>
                      {/* Natural furrowed bark trunk */}
                      <mesh position={[0, 0.34, 0]} castShadow receiveShadow>
                        <cylinderGeometry args={[0.095, 0.155, 0.58, 12]} />
                        <meshStandardMaterial
                          map={pbrSets.bark?.map}
                          bumpMap={pbrSets.bark?.bumpMap}
                          bumpScale={0.042}
                          roughnessMap={pbrSets.bark?.roughnessMap}
                          color="#7C5030"
                          roughness={0.92}
                        />
                      </mesh>
                      {/* Multi-cluster organic sunlit foliage crown (inspired by REALISM botanical layering) */}
                      <mesh position={[0, 0.72, 0]} scale={[1.08, 0.86, 1.05]} castShadow receiveShadow>
                        <dodecahedronGeometry args={[0.36, 1]} />
                        <meshStandardMaterial
                          color={
                            theme.sceneryStyle === 'emerald_sanctuary'
                              ? '#0F766E'
                              : hash === 0
                                ? '#15803D'
                                : '#166534'
                          }
                          bumpMap={pbrSets.ground?.bumpMap}
                          bumpScale={0.025}
                          roughness={0.78}
                        />
                      </mesh>
                      <mesh position={[0.18, 0.84, 0.12]} scale={[0.92, 0.82, 0.9]} castShadow>
                        <dodecahedronGeometry args={[0.26, 1]} />
                        <meshStandardMaterial
                          color={theme.sceneryStyle === 'emerald_sanctuary' ? '#0D9488' : '#16A34A'}
                          roughness={0.74}
                        />
                      </mesh>
                      <mesh position={[-0.17, 0.81, -0.1]} scale={[0.95, 0.84, 0.92]} castShadow>
                        <dodecahedronGeometry args={[0.25, 1]} />
                        <meshStandardMaterial
                          color={theme.sceneryStyle === 'emerald_sanctuary' ? '#14B8A6' : '#22C55E'}
                          roughness={0.72}
                        />
                      </mesh>
                      <mesh position={[0.02, 1.03, 0.02]} scale={[0.95, 0.8, 0.95]} castShadow>
                        <dodecahedronGeometry args={[0.22, 1]} />
                        <meshStandardMaterial
                          color={theme.sceneryStyle === 'emerald_sanctuary' ? '#2DD4BF' : '#4ADE80'}
                          roughness={0.7}
                        />
                      </mesh>
                    </group>
                  ) : theme.sceneryStyle === 'emerald_sanctuary' ? (
                    <group>
                      {/* Weathered carved stone temple monolith with glowing turquoise rune band */}
                      <mesh position={[0, 0.42, 0]} castShadow receiveShadow>
                        <boxGeometry args={[0.72, 0.84, 0.72]} />
                        <meshStandardMaterial
                          map={pbrSets.rock?.map}
                          bumpMap={pbrSets.rock?.bumpMap}
                          bumpScale={0.032}
                          roughnessMap={pbrSets.rock?.roughnessMap}
                          color="#475569"
                          roughness={0.86}
                        />
                      </mesh>
                      <mesh position={[0, 0.56, 0]}>
                        <boxGeometry args={[0.75, 0.1, 0.75]} />
                        <meshStandardMaterial
                          color="#2DD4BF"
                          emissive="#14B8A6"
                          emissiveIntensity={1.25}
                        />
                      </mesh>
                      <mesh position={[0, 0.87, 0]} castShadow>
                        <boxGeometry args={[0.8, 0.09, 0.8]} />
                        <meshStandardMaterial
                          map={pbrSets.rock?.map}
                          bumpMap={pbrSets.rock?.bumpMap}
                          bumpScale={0.025}
                          color="#64748B"
                          roughness={0.82}
                        />
                      </mesh>
                    </group>
                  ) : (
                    <group>
                      {/* Photorealistic mossy granite outcrop cluster + shrub */}
                      <mesh position={[-0.08, 0.27, 0.04]} rotation={[0.2, hash, 0.12]} castShadow receiveShadow>
                        <dodecahedronGeometry args={[0.37, 1]} />
                        <meshStandardMaterial
                          map={pbrSets.rock?.map}
                          bumpMap={pbrSets.rock?.bumpMap}
                          bumpScale={0.04}
                          roughnessMap={pbrSets.rock?.roughnessMap}
                          color="#B4B0A8"
                          roughness={0.88}
                        />
                      </mesh>
                      <mesh position={[0.2, 0.17, -0.14]} rotation={[0.4, hash * 0.5, 0]} castShadow>
                        <dodecahedronGeometry args={[0.24, 1]} />
                        <meshStandardMaterial
                          map={pbrSets.rock?.map}
                          bumpMap={pbrSets.rock?.bumpMap}
                          bumpScale={0.035}
                          color="#9E9A92"
                          roughness={0.9}
                        />
                      </mesh>
                      <mesh position={[0.16, 0.34, 0.16]} scale={[1.1, 0.82, 1.0]} castShadow>
                        <dodecahedronGeometry args={[0.2, 1]} />
                        <meshStandardMaterial color="#16A34A" roughness={0.78} />
                      </mesh>
                    </group>
                  )}
                </group>
              );
            }

            if (theme.sceneryStyle === 'canyon_bay') {
              return (
                <group key={`${x}-${y}`} position={[wx, 0.25, wz]} rotation={[0, hash * 0.7, 0]}>
                  {/* Stratified sedimentary sandstone mesa */}
                  <mesh position={[0, 0.35, 0]} castShadow receiveShadow>
                    <cylinderGeometry args={[0.33, 0.46, 0.7, 10]} />
                    <meshStandardMaterial
                      map={pbrSets.sandstone?.map}
                      bumpMap={pbrSets.sandstone?.bumpMap}
                      bumpScale={0.04}
                      roughnessMap={pbrSets.sandstone?.roughnessMap}
                      color="#D97736"
                      roughness={0.88}
                    />
                  </mesh>
                  <mesh position={[0, 0.72, 0]} castShadow>
                    <cylinderGeometry args={[0.3, 0.34, 0.12, 10]} />
                    <meshStandardMaterial
                      map={pbrSets.sandstone?.map}
                      bumpMap={pbrSets.sandstone?.bumpMap}
                      bumpScale={0.03}
                      color="#F59E0B"
                      roughness={0.82}
                    />
                  </mesh>
                </group>
              );
            }

            if (theme.sceneryStyle === 'crystal_mosaic') {
              return (
                <group key={`${x}-${y}`} position={[wx, 0.25, wz]}>
                  <mesh position={[0, 0.44, 0]} rotation={[0, hash * 0.6, 0.08]} castShadow>
                    <octahedronGeometry args={[0.36, 0]} />
                    <meshPhysicalMaterial
                      color={hash % 2 === 0 ? '#A855F7' : '#EC4899'}
                      emissive={hash % 2 === 0 ? '#9333EA' : '#DB2777'}
                      emissiveIntensity={0.35}
                      roughness={0.08}
                      metalness={0.12}
                      clearcoat={1}
                      clearcoatRoughness={0.04}
                    />
                  </mesh>
                  <mesh position={[0.2, 0.22, 0.15]} rotation={[0.2, hash, -0.3]} castShadow>
                    <octahedronGeometry args={[0.17, 0]} />
                    <meshPhysicalMaterial
                      color={hash % 2 === 0 ? '#C084FC' : '#F472B6'}
                      roughness={0.1}
                      clearcoat={1}
                    />
                  </mesh>
                </group>
              );
            }

            // Sleek brushed-steel & illuminated architectural glass pillars for City / Lab / Factory
            return (
              <group key={`${x}-${y}`} position={[wx, 0.25, wz]}>
                <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
                  <boxGeometry args={[0.76, 0.88, 0.76]} />
                  <meshPhysicalMaterial
                    map={pbrSets.metal?.map}
                    bumpMap={pbrSets.metal?.bumpMap}
                    bumpScale={0.014}
                    roughnessMap={pbrSets.metal?.roughnessMap}
                    color="#1E293B"
                    roughness={0.3}
                    metalness={0.72}
                    clearcoat={0.45}
                  />
                </mesh>
                <mesh position={[0, 0.89, 0]}>
                  <boxGeometry args={[0.81, 0.07, 0.81]} />
                  <meshPhysicalMaterial
                    color={theme.accentColor}
                    emissive={theme.accentColor}
                    emissiveIntensity={0.9}
                    roughness={0.14}
                    clearcoat={1}
                  />
                </mesh>
              </group>
            );
          }

          // Walkable route: Photorealistic carved natural stepping stone or flush tech LED node
          return (
            <group key={`${x}-${y}`} position={[wx, 0.255, wz]}>
              {isTechWorld ? (
                <mesh rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[0.14, 0.18, 20]} />
                  <meshBasicMaterial
                    color={theme.accentColor}
                    transparent
                    opacity={isDark ? 0.38 : 0.3}
                  />
                </mesh>
              ) : (
                <mesh position={[0, 0.01, 0]} rotation={[0, hash * 0.5, 0]} receiveShadow>
                  <cylinderGeometry args={[0.35, 0.39, 0.032, 16]} />
                  <meshStandardMaterial
                    map={pbrSets.stone?.map}
                    bumpMap={pbrSets.stone?.bumpMap}
                    bumpScale={0.025}
                    roughnessMap={pbrSets.stone?.roughnessMap}
                    color={
                      theme.sceneryStyle === 'canyon_bay'
                        ? '#FEF3C7'
                        : isDark
                          ? '#94A3B8'
                          : '#F5EFE4'
                    }
                    roughness={0.82}
                    metalness={0.03}
                  />
                </mesh>
              )}
            </group>
          );
        })
      )}
    </group>
  );
};
