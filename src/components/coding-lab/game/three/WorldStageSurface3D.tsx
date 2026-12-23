import React, { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { CodingLabLevelDefinition } from '../../../../../api/_lib/coding-lab-game/types';
import type { WorldVisualTheme3D } from './worldThemes';
import { createWorldSurfaceTexture, type SurfaceTextureKind } from './proceduralTextures';

interface WorldStageSurface3DProps {
  level: CodingLabLevelDefinition;
  theme: WorldVisualTheme3D;
  offsetX: number;
  offsetZ: number;
  bridgesActive: boolean;
  isDark: boolean;
}

/**
 * Replaces clunky separated tile grids with continuous organic 3D terrain,
 * natural world obstacles (trees, boulders, ruins, crystal spires, tech towers),
 * recessed animated water, wooden/energy bridges, and subtle diegetic step markers.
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

  const textures = useMemo(() => {
    const repeatX = Math.max(2, Math.round(level.gridWidth * 0.65));
    const repeatY = Math.max(2, Math.round(level.gridHeight * 0.65));
    return {
      ground: createWorldSurfaceTexture(groundKind, repeatX, repeatY, maxAniso),
      stone: createWorldSurfaceTexture('stone_path', 1, 1, maxAniso),
      water: createWorldSurfaceTexture('water', 2, 2, maxAniso),
      wood: createWorldSurfaceTexture('wood_plank', 1, 1, maxAniso),
    };
  }, [groundKind, level.gridWidth, level.gridHeight, maxAniso]);

  useEffect(() => {
    return () => {
      Object.values(textures).forEach((t) => t?.dispose());
    };
  }, [textures]);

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
            <ringGeometry args={[0.16, 0.22, 16]} />
            <meshBasicMaterial color="#FBBF24" transparent opacity={0.42} />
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
        <meshStandardMaterial
          map={textures.ground ?? undefined}
          color={isDark ? '#475569' : '#E2E8F0'}
          roughness={0.44}
          metalness={0.22}
        />
      </mesh>
    );
  }

  // 4. PATTERN ENGINE (World 4): Seamless luminous pearl-marble amphitheater slab
  if (engineType === 'pattern') {
    return (
      <group>
        <mesh position={[0, 0.04, 0]} receiveShadow>
          <boxGeometry args={[level.gridWidth + 0.4, 0.42, level.gridHeight + 0.4]} />
          <meshStandardMaterial
            map={textures.ground ?? undefined}
            color="#FAF5FF"
            roughness={0.26}
            metalness={0.1}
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
                <circleGeometry args={[0.05, 10]} />
                <meshBasicMaterial color="#C084FC" transparent opacity={0.45} />
              </mesh>
            );
          })
        )}
      </group>
    );
  }

  // 5. NAVIGATION, BIRD RESCUE, ARCADE & CREATOR WORLDS:
  // Continuous organic terrain ground + natural world obstacles + subtle stepping-stone waypoints!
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
      ? '#334155'
      : '#3F624D'
    : theme.sceneryStyle === 'coastal_meadow'
      ? '#8CE071'
      : theme.sceneryStyle === 'forest_canopy'
        ? '#6EE7B7'
        : theme.sceneryStyle === 'emerald_sanctuary'
          ? '#5EEAD4'
          : theme.sceneryStyle === 'canyon_bay'
            ? '#FDBA74'
            : theme.sceneryStyle === 'creator_arena'
              ? '#6EE7B7'
              : theme.sceneryStyle === 'sky_towers'
                ? '#475569'
                : theme.sceneryStyle === 'cyber_lab'
                  ? '#334155'
                  : '#E2E8F0';

  const sideBankColor = isNatureWorld
    ? '#855A32'
    : theme.sceneryStyle === 'canyon_bay'
      ? '#9A3412'
      : '#1E293B';

  return (
    <group>
      {/* Continuous seamless organic ground platform (replaces clunky grid of square tiles!) */}
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <boxGeometry args={[level.gridWidth + 0.36, 0.42, level.gridHeight + 0.36]} />
        <meshStandardMaterial
          map={textures.ground ?? undefined}
          color={groundTint}
          roughness={isTechWorld ? 0.42 : 0.82}
          metalness={isTechWorld ? 0.38 : 0.04}
        />
      </mesh>
      {/* Natural earth/rock embankment bevel beneath the playable meadow */}
      <mesh position={[0, -0.24, 0]} receiveShadow>
        <boxGeometry args={[level.gridWidth + 0.62, 0.24, level.gridHeight + 0.62]} />
        <meshStandardMaterial color={sideBankColor} roughness={0.9} metalness={0.05} />
      </mesh>

      {/* Diegetic step waypoints, themed obstacles, recessed streams, bridges, and hazards */}
      {level.tiles.map((row, y) =>
        row.map((tile, x) => {
          if (tile === 'void') return null;
          const wx = x - offsetX;
          const wz = y - offsetZ;
          const hash = (x * 17 + y * 31) % 7;

          if (tile === 'water') {
            return (
              <group key={`${x}-${y}`} position={[wx, 0.24, wz]}>
                {/* Recessed shimmering stream channel */}
                <mesh position={[0, 0.005, 0]} receiveShadow>
                  <boxGeometry args={[1.01, 0.05, 1.01]} />
                  <meshStandardMaterial
                    map={textures.water ?? undefined}
                    color={theme.waterColor}
                    roughness={0.14}
                    metalness={0.32}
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
                <mesh position={[0, 0.005, 0]}>
                  <boxGeometry args={[1.01, 0.05, 1.01]} />
                  <meshStandardMaterial
                    map={textures.water ?? undefined}
                    color={theme.waterColor}
                    roughness={0.16}
                    metalness={0.28}
                  />
                </mesh>
                {bridgesActive && (
                  <group position={[0, 0.08, 0]}>
                    {/* Real wooden plank bridge or glowing futuristic bridge */}
                    <mesh castShadow receiveShadow>
                      <boxGeometry args={[0.94, 0.1, 0.94]} />
                      <meshStandardMaterial
                        map={isTechWorld ? undefined : (textures.wood ?? undefined)}
                        color={isTechWorld ? '#38BDF8' : '#C2783C'}
                        emissive={isTechWorld ? '#0EA5E9' : '#000000'}
                        emissiveIntensity={isTechWorld ? 0.45 : 0}
                        roughness={isTechWorld ? 0.25 : 0.72}
                        metalness={isTechWorld ? 0.5 : 0.05}
                      />
                    </mesh>
                    {/* Bridge corner posts */}
                    {[-0.4, 0.4].map((px) =>
                      [-0.4, 0.4].map((pz) => (
                        <mesh key={`${px}-${pz}`} position={[px, 0.12, pz]} castShadow>
                          <cylinderGeometry args={[0.045, 0.05, 0.22, 8]} />
                          <meshStandardMaterial
                            color={isTechWorld ? '#334155' : '#78350F'}
                            roughness={0.75}
                          />
                        </mesh>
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
                  <cylinderGeometry args={[0.42, 0.46, 0.06, 16]} />
                  <meshStandardMaterial color="#1E293B" roughness={0.5} metalness={0.55} />
                </mesh>
                <mesh position={[0, 0.055, 0]}>
                  <cylinderGeometry args={[0.32, 0.32, 0.03, 16]} />
                  <meshStandardMaterial
                    color="#EF4444"
                    emissive="#DC2626"
                    emissiveIntensity={1.4}
                    roughness={0.2}
                  />
                </mesh>
              </group>
            );
          }

          if (tile === 'wall') {
            // Natural trees, mossy boulders, ancient temple pillars, crystal clusters, or lit architectural kiosks!
            if (isNatureWorld) {
              const isTree = hash % 2 === 0;
              const treeScale = 0.88 + (hash % 3) * 0.14;
              return (
                <group key={`${x}-${y}`} position={[wx, 0.25, wz]}>
                  {isTree ? (
                    <group scale={treeScale}>
                      {/* Mossy root mound */}
                      <mesh position={[0, 0.06, 0]} receiveShadow>
                        <cylinderGeometry args={[0.38, 0.46, 0.12, 10]} />
                        <meshStandardMaterial color="#4D7C0F" roughness={0.9} />
                      </mesh>
                      {/* Bark trunk */}
                      <mesh position={[0, 0.34, 0]} castShadow>
                        <cylinderGeometry args={[0.1, 0.15, 0.56, 8]} />
                        <meshStandardMaterial color="#6B4423" roughness={0.92} />
                      </mesh>
                      {/* Two-tier stylized sunlit tree canopy */}
                      <mesh position={[0, 0.72, 0]} castShadow>
                        <coneGeometry args={[0.44, 0.64, 9]} />
                        <meshStandardMaterial
                          color={
                            theme.sceneryStyle === 'emerald_sanctuary'
                              ? '#0D9488'
                              : hash === 0
                                ? '#16A34A'
                                : '#15803D'
                          }
                          roughness={0.72}
                        />
                      </mesh>
                      <mesh position={[0, 1.04, 0]} castShadow>
                        <coneGeometry args={[0.32, 0.52, 9]} />
                        <meshStandardMaterial
                          color={
                            theme.sceneryStyle === 'emerald_sanctuary' ? '#14B8A6' : '#22C55E'
                          }
                          roughness={0.68}
                        />
                      </mesh>
                    </group>
                  ) : theme.sceneryStyle === 'emerald_sanctuary' ? (
                    <group>
                      {/* Ancient carved temple monolith with glowing teal glyph */}
                      <mesh position={[0, 0.42, 0]} castShadow receiveShadow>
                        <boxGeometry args={[0.72, 0.84, 0.72]} />
                        <meshStandardMaterial color="#334155" roughness={0.85} />
                      </mesh>
                      <mesh position={[0, 0.56, 0]}>
                        <boxGeometry args={[0.76, 0.12, 0.76]} />
                        <meshStandardMaterial color="#2DD4BF" emissive="#14B8A6" emissiveIntensity={1.2} />
                      </mesh>
                      <mesh position={[0, 0.87, 0]} castShadow>
                        <boxGeometry args={[0.8, 0.08, 0.8]} />
                        <meshStandardMaterial color="#475569" roughness={0.8} />
                      </mesh>
                    </group>
                  ) : (
                    <group>
                      {/* Natural sculpted mossy rock boulder + leafy bush */}
                      <mesh position={[-0.08, 0.28, 0.04]} rotation={[0.2, hash, 0.1]} castShadow receiveShadow>
                        <dodecahedronGeometry args={[0.38, 0]} />
                        <meshStandardMaterial color="#78716C" roughness={0.88} />
                      </mesh>
                      <mesh position={[0.2, 0.18, -0.14]} rotation={[0.4, hash * 0.5, 0]} castShadow>
                        <dodecahedronGeometry args={[0.24, 0]} />
                        <meshStandardMaterial color="#57534E" roughness={0.9} />
                      </mesh>
                      <mesh position={[0.16, 0.36, 0.16]} castShadow>
                        <sphereGeometry args={[0.22, 10, 10]} />
                        <meshStandardMaterial color="#22C55E" roughness={0.75} />
                      </mesh>
                    </group>
                  )}
                </group>
              );
            }

            if (theme.sceneryStyle === 'canyon_bay') {
              return (
                <group key={`${x}-${y}`} position={[wx, 0.25, wz]}>
                  <mesh position={[0, 0.36, 0]} castShadow receiveShadow>
                    <cylinderGeometry args={[0.34, 0.46, 0.72, 7]} />
                    <meshStandardMaterial color="#B45309" roughness={0.88} />
                  </mesh>
                  <mesh position={[0, 0.74, 0]} castShadow>
                    <cylinderGeometry args={[0.32, 0.35, 0.1, 7]} />
                    <meshStandardMaterial color="#F59E0B" roughness={0.82} />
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
                      roughness={0.14}
                      clearcoat={1}
                    />
                  </mesh>
                </group>
              );
            }

            // Sleek architectural glass-and-steel pillars for City / Lab / Factory
            return (
              <group key={`${x}-${y}`} position={[wx, 0.25, wz]}>
                <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
                  <boxGeometry args={[0.78, 0.88, 0.78]} />
                  <meshStandardMaterial color="#1E293B" roughness={0.35} metalness={0.62} />
                </mesh>
                <mesh position={[0, 0.89, 0]}>
                  <boxGeometry args={[0.82, 0.07, 0.82]} />
                  <meshStandardMaterial
                    color={theme.accentColor}
                    emissive={theme.accentColor}
                    emissiveIntensity={0.85}
                    roughness={0.2}
                  />
                </mesh>
              </group>
            );
          }

          // Walkable route: Subtle diegetic stepping stone (nature) or sleek flush LED node (tech)
          // Gives crisp spatial clarity for coding steps WITHOUT looking like stressful tiles!
          return (
            <group key={`${x}-${y}`} position={[wx, 0.255, wz]}>
              {isTechWorld ? (
                <mesh rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[0.14, 0.18, 16]} />
                  <meshBasicMaterial
                    color={theme.accentColor}
                    transparent
                    opacity={isDark ? 0.35 : 0.28}
                  />
                </mesh>
              ) : (
                <mesh position={[0, 0.008, 0]} receiveShadow>
                  <cylinderGeometry args={[0.36, 0.39, 0.025, 14]} />
                  <meshStandardMaterial
                    map={textures.stone ?? undefined}
                    color={
                      theme.sceneryStyle === 'canyon_bay'
                        ? '#FEF3C7'
                        : isDark
                          ? '#94A3B8'
                          : '#F5F0E6'
                    }
                    roughness={0.82}
                    metalness={0.04}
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
