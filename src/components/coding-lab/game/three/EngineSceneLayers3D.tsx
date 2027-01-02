import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type {
  CodingLabLevelDefinition,
  ConstructionPartSpec,
  FactoryItemColor,
  PatternCellSpec,
  PatternColorId,
} from '../../../../../api/_lib/coding-lab-game/types';
import { getCachedVoxelCodeMaterial, getSharedVoxelUnitCube } from './proceduralTextures';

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
  isVoxelStyle?: boolean;
}

/**
 * Renders blocky 16x16 voxel gameplay props, terrain landmarks,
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
  const animatedGroupRef = useRef<THREE.Group>(null);
  const radarRef = useRef<THREE.Group>(null);
  const laserRef = useRef<THREE.Mesh>(null);
  const asteroidRefs = useRef<(THREE.Group | null)[]>([]);
  const coinRefs = useRef<(THREE.Group | null)[]>([]);
  const hazardRefs = useRef<(THREE.Group | null)[]>([]);

  const unitCube = useMemo(() => getSharedVoxelUnitCube(), []);
  const engineType = level.engineType || 'navigation';

  // Cached 16x16 pixel block materials used across engines
  const mats = useMemo(
    () => ({
      bark: getCachedVoxelCodeMaterial('#6b4a2fp'),
      nest: getCachedVoxelCodeMaterial('#c99a5ap'),
      nestTrim: getCachedVoxelCodeMaterial('#d8b46as'),
      leaf: getCachedVoxelCodeMaterial('#2f8f46l'),
      chick: getCachedVoxelCodeMaterial('#ffdd33n'),
      asteroid: getCachedVoxelCodeMaterial('#6f6a75n'),
      asteroidDark: getCachedVoxelCodeMaterial('#4a4653n'),
      spaceDeck: getCachedVoxelCodeMaterial('#2b3a6bm'),
      sandstone: getCachedVoxelCodeMaterial('#c06a3ab'),
      steel: getCachedVoxelCodeMaterial('#8a939bm'),
      steelDark: getCachedVoxelCodeMaterial('#333a44m'),
      woodPlank: getCachedVoxelCodeMaterial('#a87444p'),
      conveyor: getCachedVoxelCodeMaterial('#3b4250s'),
      factoryYellow: getCachedVoxelCodeMaterial('#e0a526m'),
      goldGlow: getCachedVoxelCodeMaterial('#fde047g'),
      cyanGlow: getCachedVoxelCodeMaterial('#38bdf8g'),
      greenGlow: getCachedVoxelCodeMaterial('#5cf2a0g'),
      amberGlow: getCachedVoxelCodeMaterial('#ffb020g'),
      redGlow: getCachedVoxelCodeMaterial('#ef4444g'),
    }),
    []
  );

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

  // 1. BIRD RESCUE (World 2): Blocky wooden stump, woven voxel nest with pixel eggs, twigs & blocky yellow chicks
  if (engineType === 'navigation' && level.birdRescueConfig) {
    const nest = level.birdRescueConfig.nestPosition || level.birdRescueConfig.nestCoord || level.goal;
    return (
      <group>
        {/* Woven Voxel Sanctuary Nest */}
        <group position={[nest.x - offsetX, 0.25, nest.y - offsetZ]}>
          <mesh position={[0, 0.06, 0]} material={mats.bark} castShadow receiveShadow>
            <boxGeometry args={[0.78, 0.12, 0.78]} />
          </mesh>
          {/* Hollow blocky nest walls */}
          <mesh position={[0, 0.19, -0.3]} material={mats.nestTrim} castShadow>
            <boxGeometry args={[0.76, 0.16, 0.14]} />
          </mesh>
          <mesh position={[0, 0.19, 0.3]} material={mats.nestTrim} castShadow>
            <boxGeometry args={[0.76, 0.16, 0.14]} />
          </mesh>
          <mesh position={[-0.3, 0.19, 0]} material={mats.nest} castShadow>
            <boxGeometry args={[0.14, 0.16, 0.48]} />
          </mesh>
          <mesh position={[0.3, 0.19, 0]} material={mats.nest} castShadow>
            <boxGeometry args={[0.14, 0.16, 0.48]} />
          </mesh>
          {/* Warm nest floor + two blocky sky-blue eggs */}
          <mesh position={[0, 0.13, 0]} material={mats.nest} receiveShadow>
            <boxGeometry args={[0.5, 0.06, 0.5]} />
          </mesh>
          <mesh position={[-0.1, 0.22, 0.06]} castShadow>
            <boxGeometry args={[0.13, 0.16, 0.13]} />
            <meshLambertMaterial color="#BAE6FD" />
          </mesh>
          <mesh position={[0.1, 0.22, -0.05]} castShadow>
            <boxGeometry args={[0.12, 0.15, 0.12]} />
            <meshLambertMaterial color="#E0F2FE" />
          </mesh>
          {/* Square glowing welcome corner markers */}
          {[-0.42, 0.42].map((cx) =>
            [-0.42, 0.42].map((cz) => (
              <mesh key={`${cx}-${cz}`} position={[cx, 0.05, cz]}>
                <boxGeometry args={[0.09, 0.08, 0.09]} />
                <meshBasicMaterial color="#FACC15" />
              </mesh>
            ))
          )}
        </group>

        {/* Collectible Blocky Twigs & Hopping Yellow Voxel Chicks */}
        <group ref={animatedGroupRef}>
          {level.objects
            .filter((o) => (o.type === 'twig' || o.type === 'chick') && !collectedIds.includes(o.id))
            .map((obj) => (
              <group key={obj.id} position={[obj.x - offsetX, 0.45, obj.y - offsetZ]}>
                {obj.type === 'twig' ? (
                  <group rotation={[0, 0.65, 0]}>
                    <mesh material={mats.bark} castShadow>
                      <boxGeometry args={[0.54, 0.08, 0.08]} />
                    </mesh>
                    <mesh position={[0.12, 0.08, 0.04]} material={mats.nest} castShadow>
                      <boxGeometry args={[0.08, 0.18, 0.08]} />
                    </mesh>
                    <mesh position={[0.18, 0.18, 0.04]} material={mats.leaf}>
                      <boxGeometry args={[0.14, 0.12, 0.14]} />
                    </mesh>
                  </group>
                ) : (
                  <group>
                    {/* Tiny yellow voxel cube chick */}
                    <mesh material={mats.chick} castShadow>
                      <boxGeometry args={[0.34, 0.34, 0.34]} />
                    </mesh>
                    <mesh position={[0, 0.21, 0]}>
                      <boxGeometry args={[0.1, 0.09, 0.1]} />
                      <meshLambertMaterial color="#FACC15" />
                    </mesh>
                    <mesh position={[-0.08, 0.05, 0.18]}>
                      <boxGeometry args={[0.06, 0.06, 0.04]} />
                      <meshBasicMaterial color="#0F172A" />
                    </mesh>
                    <mesh position={[0.08, 0.05, 0.18]}>
                      <boxGeometry args={[0.06, 0.06, 0.04]} />
                      <meshBasicMaterial color="#0F172A" />
                    </mesh>
                    <mesh position={[0, -0.01, 0.2]}>
                      <boxGeometry args={[0.1, 0.07, 0.1]} />
                      <meshLambertMaterial color="#F97316" />
                    </mesh>
                    <mesh position={[-0.21, 0.0, 0]}>
                      <boxGeometry args={[0.09, 0.06, 0.18]} />
                      <meshLambertMaterial color="#FACC15" />
                    </mesh>
                    <mesh position={[0.21, 0.0, 0]}>
                      <boxGeometry args={[0.09, 0.06, 0.18]} />
                      <meshLambertMaterial color="#FACC15" />
                    </mesh>
                  </group>
                )}
              </group>
            ))}
        </group>
      </group>
    );
  }

  // 2. FLIGHT & SPACE (World 3 & Space Debugging): Lit voxel space-lane pads, cube asteroids, fuel cells, voxel boost rings & docking pad
  if (engineType === 'flight' && level.flightConfig) {
    const cfg = level.flightConfig;
    return (
      <group>
        {/* Crisp lit voxel flight-lane pads in open space */}
        {level.tiles.map((row, y) =>
          row.map((tile, x) => {
            if (tile === 'void') return null;
            const wx = x - offsetX;
            const wz = y - offsetZ;
            const isTarget = x === cfg.targetPad.x && y === cfg.targetPad.y;
            if (isTarget) return null;
            return (
              <group key={`orb-${x}-${y}`} position={[wx, 0.06, wz]}>
                <mesh material={mats.spaceDeck}>
                  <boxGeometry args={[0.42, 0.06, 0.42]} />
                </mesh>
                <mesh position={[0, 0.04, 0]}>
                  <boxGeometry args={[0.14, 0.03, 0.14]} />
                  <meshBasicMaterial color="#38BDF8" transparent opacity={0.68} />
                </mesh>
              </group>
            );
          })
        )}

        {/* Tumbling Chunky Cube Asteroids at real 3D altitude bands */}
        {cfg.asteroids.map((ast, idx) => {
          const altBand = ast.altitude ?? 1;
          const altY = 0.56 + Math.max(0, altBand - 1) * 0.72;
          return (
            <group key={ast.id} position={[ast.x - offsetX, 0, ast.y - offsetZ]}>
              <mesh position={[0, altY * 0.5, 0]}>
                <boxGeometry args={[0.03, altY, 0.03]} />
                <meshBasicMaterial color="#FB7185" transparent opacity={0.32} />
              </mesh>
              <mesh position={[0, 0.06, 0]}>
                <boxGeometry args={[0.56, 0.04, 0.56]} />
                <meshBasicMaterial color="#F43F5E" transparent opacity={0.32} />
              </mesh>
              <group
                ref={(el) => {
                  asteroidRefs.current[idx] = el;
                }}
                position={[0, altY, 0]}
              >
                <mesh material={mats.asteroid} castShadow>
                  <boxGeometry args={[0.58, 0.52, 0.56]} />
                </mesh>
                <mesh position={[0.24, 0.18, 0.16]} material={mats.asteroidDark} castShadow>
                  <boxGeometry args={[0.28, 0.28, 0.28]} />
                </mesh>
                <mesh position={[-0.22, -0.14, -0.12]} material={mats.amberGlow}>
                  <boxGeometry args={[0.2, 0.2, 0.2]} />
                </mesh>
              </group>
            </group>
          );
        })}

        {/* Blocky Plasma Fuel Canisters */}
        <group ref={animatedGroupRef}>
          {cfg.fuelCells
            .filter((f) => !collectedIds.includes(f.id))
            .map((cell) => (
              <group key={cell.id} position={[cell.x - offsetX, 0.56, cell.y - offsetZ]}>
                <mesh material={mats.greenGlow} castShadow>
                  <boxGeometry args={[0.26, 0.34, 0.26]} />
                </mesh>
                <mesh position={[0, 0.2, 0]} material={mats.steel}>
                  <boxGeometry args={[0.32, 0.08, 0.32]} />
                </mesh>
                <mesh position={[0, -0.2, 0]} material={mats.steel}>
                  <boxGeometry args={[0.32, 0.08, 0.32]} />
                </mesh>
                <mesh material={mats.cyanGlow}>
                  <boxGeometry args={[0.34, 0.07, 0.34]} />
                </mesh>
              </group>
            ))}
        </group>

        {/* Blocky Star Boost Rings */}
        {cfg.boostRings.map((ring) => (
          <group
            key={ring.id}
            position={[ring.x - offsetX, 0.62, ring.y - offsetZ]}
            rotation={[0, Math.PI / 2, 0]}
          >
            {Array.from({ length: 12 }, (_, k) => {
              const a = (k / 12) * Math.PI * 2;
              return (
                <mesh
                  key={k}
                  geometry={unitCube}
                  material={k % 3 === 0 ? mats.cyanGlow : mats.amberGlow}
                  position={[Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0]}
                  scale={[0.13, 0.13, 0.13]}
                />
              );
            })}
          </group>
        ))}

        {/* Blocky Orbital Docking Pad */}
        <group position={[cfg.targetPad.x - offsetX, 0.16, cfg.targetPad.y - offsetZ]}>
          <mesh material={mats.spaceDeck} receiveShadow>
            <boxGeometry args={[1.05, 0.18, 1.05]} />
          </mesh>
          <mesh position={[0, 0.11, 0]} material={mats.greenGlow}>
            <boxGeometry args={[0.68, 0.04, 0.68]} />
          </mesh>
          {[-0.44, 0.44].map((cx) =>
            [-0.44, 0.44].map((cz) => (
              <mesh key={`${cx}-${cz}`} position={[cx, 0.18, cz]} material={mats.cyanGlow}>
                <boxGeometry args={[0.1, 0.18, 0.1]} />
              </mesh>
            ))
          )}
          <group ref={radarRef} position={[0.48, 0.28, -0.34]}>
            <mesh material={mats.steel}>
              <boxGeometry args={[0.08, 0.34, 0.08]} />
            </mesh>
            <mesh position={[0, 0.18, 0.05]} material={mats.cyanGlow}>
              <boxGeometry args={[0.24, 0.14, 0.08]} />
            </mesh>
          </group>
        </group>
      </group>
    );
  }

  // 3. PATTERN & MATCHING (World 4): Crisp Quartz Frame & Blocky Pixel Mosaic Pieces
  if (engineType === 'pattern' && level.patternConfig) {
    const cfg = level.patternConfig;
    const activePlaced = placedTiles || cfg.starterCells || [];
    return (
      <group>
        {/* Crisp golden voxel gallery border */}
        <mesh position={[0, 0.28, -level.gridHeight / 2 - 0.1]} material={mats.goldGlow}>
          <boxGeometry args={[level.gridWidth + 0.32, 0.12, 0.14]} />
        </mesh>
        <mesh position={[0, 0.28, level.gridHeight / 2 + 0.1]} material={mats.goldGlow}>
          <boxGeometry args={[level.gridWidth + 0.32, 0.12, 0.14]} />
        </mesh>
        <mesh position={[-level.gridWidth / 2 - 0.1, 0.28, 0]} material={mats.goldGlow}>
          <boxGeometry args={[0.14, 0.12, level.gridHeight + 0.32]} />
        </mesh>
        <mesh position={[level.gridWidth / 2 + 0.1, 0.28, 0]} material={mats.goldGlow}>
          <boxGeometry args={[0.14, 0.12, level.gridHeight + 0.32]} />
        </mesh>

        {/* Square glowing blueprint target markers */}
        {cfg.targetCells.map((tc) => {
          const hex = PATTERN_COLOR_HEX[tc.color] || '#EC4899';
          return (
            <group key={`target-${tc.x}-${tc.y}`} position={[tc.x - offsetX, 0.27, tc.y - offsetZ]}>
              <mesh>
                <boxGeometry args={[0.66, 0.03, 0.66]} />
                <meshBasicMaterial color={hex} transparent opacity={0.28} />
              </mesh>
              <mesh position={[0, 0.02, 0]}>
                <boxGeometry args={[0.3, 0.03, 0.3]} />
                <meshBasicMaterial color={hex} transparent opacity={0.62} />
              </mesh>
            </group>
          );
        })}

        {/* Blocky Voxel Mosaic Tiles */}
        {activePlaced.map((tile) => {
          const hex = PATTERN_COLOR_HEX[tile.color] || '#EC4899';
          const px = tile.x - offsetX;
          const pz = tile.y - offsetZ;
          return (
            <group key={`placed-${tile.x}-${tile.y}`} position={[px, 0.32, pz]}>
              <mesh position={[0, -0.04, 0]} receiveShadow>
                <boxGeometry args={[0.78, 0.07, 0.78]} />
                <meshLambertMaterial color="#FACC15" />
              </mesh>
              {tile.shape === 'star' || tile.shape === 'diamond' ? (
                <group position={[0, 0.1, 0]}>
                  <mesh castShadow>
                    <boxGeometry args={[0.42, 0.22, 0.42]} />
                    <meshLambertMaterial color={hex} emissive={hex} emissiveIntensity={0.35} />
                  </mesh>
                  <mesh position={[0, 0.14, 0]} castShadow>
                    <boxGeometry args={[0.24, 0.16, 0.24]} />
                    <meshLambertMaterial color={hex} emissive={hex} emissiveIntensity={0.5} />
                  </mesh>
                </group>
              ) : tile.shape === 'circle' ? (
                <group position={[0, 0.05, 0]}>
                  <mesh castShadow>
                    <boxGeometry args={[0.58, 0.16, 0.58]} />
                    <meshLambertMaterial color={hex} emissive={hex} emissiveIntensity={0.28} />
                  </mesh>
                  <mesh position={[0, 0.09, 0]} castShadow>
                    <boxGeometry args={[0.36, 0.08, 0.36]} />
                    <meshLambertMaterial color={hex} emissive={hex} emissiveIntensity={0.4} />
                  </mesh>
                </group>
              ) : (
                <mesh position={[0, 0.06, 0]} castShadow>
                  <boxGeometry args={[0.68, 0.18, 0.68]} />
                  <meshLambertMaterial color={hex} emissive={hex} emissiveIntensity={0.26} />
                </mesh>
              )}
            </group>
          );
        })}
      </group>
    );
  }

  // 4. CONSTRUCTION & ENGINEERING (World 5): Blocky Harbour Cliff Abutments, Steel Pillars, Timber/Steel Decks & Girder Beams
  if (engineType === 'construction' && level.constructionConfig) {
    const cfg = level.constructionConfig;
    const activeParts = placedParts || cfg.starterParts || [];
    const halfSpan = level.gridWidth / 2;
    return (
      <group>
        {/* Left & Right Blocky Terracotta Harbour Abutment Cliffs */}
        <group position={[-halfSpan - 1.15, -0.65, 0]}>
          <mesh material={mats.sandstone} receiveShadow castShadow>
            <boxGeometry args={[2.1, 2.2, 3.6]} />
          </mesh>
          <mesh position={[0.45, 1.16, 0]} material={mats.steel} receiveShadow>
            <boxGeometry args={[1.35, 0.18, 2.2]} />
          </mesh>
        </group>
        <group position={[halfSpan + 1.15, -0.65, 0]}>
          <mesh material={mats.sandstone} receiveShadow castShadow>
            <boxGeometry args={[2.1, 2.2, 3.6]} />
          </mesh>
          <mesh position={[-0.45, 1.16, 0]} material={mats.steel} receiveShadow>
            <boxGeometry args={[1.35, 0.18, 2.2]} />
          </mesh>
        </group>

        {/* Blueprint Target Wireframe Cubes */}
        {cfg.targets.map((t) => (
          <mesh key={`bp-${t.x}-${t.y}`} position={[t.x - offsetX, 0.35 + t.y * 0.75, 0]}>
            <boxGeometry
              args={
                t.part === 'pillar'
                  ? [0.34, 0.72, 0.34]
                  : t.part === 'beam'
                    ? [0.94, 0.22, 0.3]
                    : t.part === 'deck'
                      ? [0.98, 0.18, 0.92]
                      : [0.84, 0.7, 0.64]
              }
            />
            <meshBasicMaterial color="#F5C518" transparent opacity={0.3} wireframe />
          </mesh>
        ))}

        {/* Blocky Structural Voxel Bridge Pieces */}
        {activeParts.map((part) => {
          const px = part.x - offsetX;
          const py = 0.35 + part.y * 0.75;
          const successTint = loadTestPassed ? '#5CF2A0' : undefined;

          if (part.part === 'pillar') {
            return (
              <group key={`part-${part.x}-${part.y}`} position={[px, py, 0]}>
                <mesh material={mats.steel} castShadow receiveShadow>
                  <boxGeometry args={[0.32, 0.72, 0.32]} />
                </mesh>
                <mesh position={[0, -0.32, 0]} material={mats.steelDark}>
                  <boxGeometry args={[0.46, 0.12, 0.46]} />
                </mesh>
                <mesh position={[0, 0.33, 0]}>
                  <boxGeometry args={[0.4, 0.1, 0.4]} />
                  <meshLambertMaterial color={successTint || '#F5C518'} />
                </mesh>
              </group>
            );
          }

          if (part.part === 'deck') {
            return (
              <group key={`part-${part.x}-${part.y}`} position={[px, py, 0]}>
                <mesh material={mats.woodPlank} castShadow receiveShadow>
                  <boxGeometry args={[0.98, 0.18, 0.92]} />
                </mesh>
                <mesh position={[0, 0.2, 0.42]}>
                  <boxGeometry args={[0.96, 0.08, 0.08]} />
                  <meshLambertMaterial color={successTint || '#F5C518'} />
                </mesh>
                <mesh position={[0, 0.2, -0.42]}>
                  <boxGeometry args={[0.96, 0.08, 0.08]} />
                  <meshLambertMaterial color={successTint || '#F5C518'} />
                </mesh>
              </group>
            );
          }

          return (
            <group key={`part-${part.x}-${part.y}`} position={[px, py, 0]}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[0.96, 0.22, 0.3]} />
                <meshLambertMaterial
                  color={successTint || (part.part === 'beam' ? '#F5C518' : '#C06A3A')}
                />
              </mesh>
              <mesh position={[0, 0.11, 0]} material={mats.steelDark}>
                <boxGeometry args={[0.96, 0.05, 0.38]} />
              </mesh>
              <mesh position={[0, -0.11, 0]} material={mats.steelDark}>
                <boxGeometry args={[0.96, 0.05, 0.38]} />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  }

  // 5. FACTORY AUTOMATION (World 7 & 8): Striped Voxel Conveyor, Laser Scanner Gantry, Diverter & Sorting Bins
  if (engineType === 'automation' && level.automationConfig) {
    const cfg = level.automationConfig;
    const activeColor = beltItemColor || cfg.spawnQueue[0]?.color || 'red';
    const beltSpan = cfg.beltLength + 0.6;
    return (
      <group>
        {/* Striped Pixel Conveyor Bed & Yellow Steel Rails */}
        <group position={[0, 0.26, 0]}>
          <mesh material={mats.conveyor} receiveShadow>
            <boxGeometry args={[beltSpan, 0.16, 0.88]} />
          </mesh>
          <mesh position={[0, 0.05, 0.48]} material={mats.factoryYellow} castShadow>
            <boxGeometry args={[beltSpan + 0.16, 0.18, 0.1]} />
          </mesh>
          <mesh position={[0, 0.05, -0.48]} material={mats.factoryYellow} castShadow>
            <boxGeometry args={[beltSpan + 0.16, 0.18, 0.1]} />
          </mesh>
          {[-beltSpan * 0.38, 0, beltSpan * 0.38].map((lx, idx) => (
            <group key={idx} position={[lx, -0.22, 0]}>
              <mesh position={[0, 0, 0.42]} material={mats.steelDark}>
                <boxGeometry args={[0.14, 0.42, 0.14]} />
              </mesh>
              <mesh position={[0, 0, -0.42]} material={mats.steelDark}>
                <boxGeometry args={[0.14, 0.42, 0.14]} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Blocky Optical Laser Scanner Gantry */}
        <group position={[-offsetX + Math.min(2, cfg.beltLength - 1), 0.25, 0]}>
          <mesh position={[0, 0.48, 0.58]} material={mats.steelDark} castShadow>
            <boxGeometry args={[0.2, 0.96, 0.18]} />
          </mesh>
          <mesh position={[0, 0.48, -0.58]} material={mats.steelDark} castShadow>
            <boxGeometry args={[0.2, 0.96, 0.18]} />
          </mesh>
          <mesh position={[0, 0.96, 0]} material={mats.steel} castShadow>
            <boxGeometry args={[0.32, 0.22, 1.36]} />
          </mesh>
          <mesh ref={laserRef} position={[0, 0.5, 0]} material={mats.redGlow}>
            <boxGeometry args={[0.07, 0.72, 0.14]} />
          </mesh>
        </group>

        {/* Blocky Pivoting Diverter Arm */}
        <group
          position={[cfg.beltLength - 1 - offsetX, 0.44, -0.48]}
          rotation={[0, diverterOpen ? 0.68 : -0.14, 0]}
        >
          <mesh material={mats.steelDark}>
            <boxGeometry args={[0.2, 0.34, 0.2]} />
          </mesh>
          <mesh position={[0, 0, 0.48]} material={mats.factoryYellow} castShadow>
            <boxGeometry args={[0.16, 0.24, 0.96]} />
          </mesh>
        </group>

        {/* Blocky Cargo Crate on the Conveyor */}
        <group position={[heroGridX - offsetX, 0.54, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.44, 0.38, 0.44]} />
            <meshLambertMaterial color={FACTORY_COLOR_HEX[activeColor] || '#EF4444'} />
          </mesh>
          <mesh position={[0, 0.01, 0]}>
            <boxGeometry args={[0.46, 0.08, 0.46]} />
            <meshLambertMaterial color="#F8FAFC" />
          </mesh>
        </group>

        {/* Color-Coded Blocky Sorting Hopper Bins */}
        {(['red', 'blue', 'gold', 'green'] as FactoryItemColor[]).map((binCol, idx) => (
          <group key={binCol} position={[idx * 1.15 - 1.72, 0.16, 1.55]}>
            <mesh material={mats.steelDark} castShadow receiveShadow>
              <boxGeometry args={[0.84, 0.56, 0.74]} />
            </mesh>
            <mesh position={[0, 0.3, 0]} castShadow>
              <boxGeometry args={[0.88, 0.14, 0.78]} />
              <meshLambertMaterial
                color={FACTORY_COLOR_HEX[binCol]}
                emissive={FACTORY_COLOR_HEX[binCol]}
                emissiveIntensity={0.35}
              />
            </mesh>
          </group>
        ))}
      </group>
    );
  }

  // 6 & 7. ARCADE & GAME CREATOR (World 10): Chunky Spinning Pixel Coins & Blocky Spiked Hazard Bots
  if ((engineType === 'arcade' || engineType === 'creator') && (level.arcadeConfig || level.creatorConfig)) {
    const cfg = level.arcadeConfig || level.creatorConfig!.starterArcadeConfig;
    return (
      <group>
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
              <mesh material={mats.goldGlow} castShadow>
                <boxGeometry args={[0.38, 0.38, 0.1]} />
              </mesh>
              <mesh>
                <boxGeometry args={[0.24, 0.24, 0.14]} />
                <meshLambertMaterial color="#F59E0B" />
              </mesh>
            </group>
          ))}

        {cfg.hazards.map((hz, idx) => (
          <group
            key={hz.id}
            ref={(el) => {
              hazardRefs.current[idx] = el;
            }}
            position={[hz.x - offsetX, 0.52, hz.y - offsetZ]}
          >
            <mesh material={mats.steelDark} castShadow>
              <boxGeometry args={[0.38, 0.38, 0.38]} />
            </mesh>
            <mesh material={mats.redGlow}>
              <boxGeometry args={[0.42, 0.1, 0.42]} />
            </mesh>
            {[0, 1, 2, 3].map((s) => {
              const a = (s * Math.PI) / 2;
              return (
                <mesh
                  key={s}
                  position={[Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26]}
                  material={mats.redGlow}
                >
                  <boxGeometry args={[0.12, 0.12, 0.12]} />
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
