import React, { useEffect, useMemo } from 'react';
import type { CodingLabLevelDefinition } from '../../../../../api/_lib/coding-lab-game/types';
import type { WorldVisualTheme3D } from './worldThemes';
import {
  buildVoxelVolumeGeometries,
  getCachedVoxelAtlasTexture,
  getCachedVoxelCodeMaterial,
  type VoxelBlockId,
  type VoxelEntry,
} from './proceduralTextures';

interface WorldStageSurface3DProps {
  level: CodingLabLevelDefinition;
  theme: WorldVisualTheme3D;
  offsetX: number;
  offsetZ: number;
  bridgesActive: boolean;
  isDark: boolean;
}

/**
 * Blocky 16x16 pixel-art voxel stage surface & world-specific obstacles for all 10 Coding Lab worlds.
 * Uses merged face-culled BufferGeometries with per-corner ambient occlusion.
 * Every playable grid cell aligns at exact (wx, wz) with walkable top surface y = 0.25.
 */
const VoxelNavigationStage3D: React.FC<WorldStageSurface3DProps> = ({
  level,
  theme,
  offsetX,
  offsetZ,
  bridgesActive,
}) => {
  const atlas = useMemo(
    () => getCachedVoxelAtlasTexture(theme.id, theme.voxelPalette),
    [theme.id, theme.voxelPalette]
  );

  const isFloatingIsleWorld =
    theme.sceneryStyle === 'coastal_meadow' ||
    theme.sceneryStyle === 'deep_space' ||
    theme.sceneryStyle === 'sky_towers' ||
    theme.sceneryStyle === 'creator_arena';

  const isTechOrCity =
    theme.sceneryStyle === 'factory_floor' ||
    theme.sceneryStyle === 'sky_towers' ||
    theme.sceneryStyle === 'cyber_lab' ||
    theme.sceneryStyle === 'creator_arena' ||
    theme.sceneryStyle === 'deep_space';

  // 1. Base 1x1x1 grid terrain blocks (vy = 0 top at y = 0.25; vy = -1..-2 tapered underside)
  const terrainGeoms = useMemo(() => {
    const voxels: VoxelEntry[] = [];
    for (let y = 0; y < level.gridHeight; y++) {
      const row = level.tiles[y];
      if (!row) continue;
      for (let x = 0; x < level.gridWidth; x++) {
        const tile = row[x];
        if (!tile || tile === 'void') continue;

        const isInner =
          x > 0 && x < level.gridWidth - 1 && y > 0 && y < level.gridHeight - 1;
        const isDeepCore =
          x > 1 && x < level.gridWidth - 2 && y > 1 && y < level.gridHeight - 2;

        if (tile === 'water' || tile === 'bridge') {
          voxels.push({ x, y: -1, z: y, block: isTechOrCity ? 'slate' : 'sand' });
          voxels.push({ x, y: 0, z: y, block: 'water' });
        } else if (tile === 'hazard') {
          voxels.push({ x, y: -1, z: y, block: 'slate' });
          voxels.push({ x, y: 0, z: y, block: 'hazard' });
        } else if (tile === 'wall') {
          voxels.push({ x, y: -1, z: y, block: isTechOrCity ? 'slate' : 'soil' });
          voxels.push({ x, y: 0, z: y, block: 'turf' });
        } else {
          // Walkable path or goal cell: crisp checkerboard walkway block
          const isAlt = (x + y) % 2 === 1;
          voxels.push({ x, y: -1, z: y, block: isTechOrCity ? 'slate' : 'soil' });
          voxels.push({ x, y: 0, z: y, block: isAlt ? 'pathB' : 'pathA' });
        }

        // Tapered blocky cliff underside for floating island worlds
        if (isFloatingIsleWorld && tile !== 'water' && tile !== 'bridge') {
          if (isInner) {
            voxels.push({ x, y: -2, z: y, block: 'stone' });
          }
          if (isDeepCore) {
            voxels.push({ x, y: -3, z: y, block: 'slate' });
          }
        }
      }
    }
    return buildVoxelVolumeGeometries(voxels, {
      voxelSize: 1,
      origin: [-offsetX, -0.75, -offsetZ],
      recessWaterTop: 0.12,
    });
  }, [
    level.tiles,
    level.gridWidth,
    level.gridHeight,
    offsetX,
    offsetZ,
    isFloatingIsleWorld,
    isTechOrCity,
  ]);

  // 2. World-themed sub-voxel (0.25-unit) obstacles grounded cleanly on wall cells at y = 0.25
  const obstacleGeoms = useMemo(() => {
    const voxels: VoxelEntry[] = [];
    const pushSub = (
      gx: number,
      gz: number,
      dx: number,
      vy: number,
      dz: number,
      block: VoxelBlockId
    ) => {
      voxels.push({ x: gx * 4 + dx, y: vy, z: gz * 4 + dz, block });
    };

    const style = theme.sceneryStyle;

    for (let y = 0; y < level.gridHeight; y++) {
      const row = level.tiles[y];
      if (!row) continue;
      for (let x = 0; x < level.gridWidth; x++) {
        if (row[x] !== 'wall') continue;
        const hash = (x * 17 + y * 31) % 7;

        if (style === 'coastal_meadow' || style === 'forest_canopy') {
          const isTree = style === 'forest_canopy' ? hash % 3 !== 1 : hash % 2 === 0;
          if (isTree) {
            const tall = hash === 0 ? 1 : 0;
            const hasBlossom = style === 'coastal_meadow' && hash === 4;
            const crownBase = 2 + tall;
            for (let ty = 0; ty <= crownBase; ty++) {
              pushSub(x, y, 1, ty, 1, 'log');
              pushSub(x, y, 2, ty, 1, 'log');
              pushSub(x, y, 1, ty, 2, 'log');
              pushSub(x, y, 2, ty, 2, 'log');
            }
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                if ((dx === 0 || dx === 3) && (dz === 0 || dz === 3)) continue;
                pushSub(x, y, dx, crownBase, dz, (dx + dz + hash) % 2 === 0 ? 'leavesA' : 'leavesB');
                pushSub(
                  x,
                  y,
                  dx,
                  crownBase + 1,
                  dz,
                  hasBlossom && (dx + dz) % 3 === 0
                    ? 'blossom'
                    : (dx + dz) % 2 === 0
                      ? 'leavesB'
                      : 'leavesA'
                );
              }
            }
            for (let dx = 1; dx <= 2; dx++) {
              for (let dz = 1; dz <= 2; dz++) {
                pushSub(x, y, dx, crownBase + 2, dz, hasBlossom ? 'blossom' : 'leavesB');
              }
            }
          } else {
            // Chunky stone masonry / mossy outcrop block
            for (let vy = 0; vy <= 2; vy++) {
              for (let dx = 0; dx < 4; dx++) {
                for (let dz = 0; dz < 4; dz++) {
                  if (vy === 2 && ((dx === 0 || dx === 3) && (dz === 0 || dz === 3))) continue;
                  if (vy === 2 && (dx === 3 || dz === 3) && hash > 3) continue;
                  const blk: VoxelBlockId =
                    (dx + dz + vy + hash) % 3 === 0 ? 'mossyStone' : 'stone';
                  pushSub(x, y, dx, vy, dz, blk);
                }
              }
            }
          }
        } else if (style === 'emerald_sanctuary') {
          if (hash % 2 === 0) {
            // Mossy jungle ruin monolith with glowing golden rune band
            for (let vy = 0; vy <= 3; vy++) {
              for (let dx = 0; dx < 4; dx++) {
                for (let dz = 0; dz < 4; dz++) {
                  if ((dx === 0 || dx === 3) && (dz === 0 || dz === 3) && vy < 3) continue;
                  const isRuneBand =
                    vy === 2 &&
                    (((dx === 1 || dx === 2) && (dz === 0 || dz === 3)) ||
                      ((dz === 1 || dz === 2) && (dx === 0 || dx === 3)));
                  const blk: VoxelBlockId = isRuneBand
                    ? 'lantern'
                    : (dx + vy) % 2 === 0
                      ? 'mossyStone'
                      : 'stone';
                  pushSub(x, y, dx, vy, dz, blk);
                }
              }
            }
          } else {
            // Lush emerald jungle tree
            for (let ty = 0; ty <= 2; ty++) {
              pushSub(x, y, 1, ty, 1, 'log');
              pushSub(x, y, 2, ty, 1, 'log');
              pushSub(x, y, 1, ty, 2, 'log');
              pushSub(x, y, 2, ty, 2, 'log');
            }
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                if ((dx === 0 || dx === 3) && (dz === 0 || dz === 3)) continue;
                pushSub(x, y, dx, 2, dz, 'leavesA');
                pushSub(x, y, dx, 3, dz, (dx + dz) % 2 === 0 ? 'leavesB' : 'leavesA');
              }
            }
            pushSub(x, y, 1, 4, 1, 'leavesB');
            pushSub(x, y, 2, 4, 2, 'leavesB');
          }
        } else if (style === 'canyon_bay') {
          // Terracotta harbour cliff brick block or strapped cargo crate
          const isCrate = hash % 3 === 0;
          for (let vy = 0; vy <= 2; vy++) {
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                if (vy === 2 && (dx === 0 || dx === 3) && (dz === 0 || dz === 3)) continue;
                const blk: VoxelBlockId = isCrate
                  ? vy === 1 && (dx === 0 || dx === 3 || dz === 0 || dz === 3)
                    ? 'slate'
                    : 'planks'
                  : vy === 2
                    ? 'brickAccent'
                    : 'brick';
                pushSub(x, y, dx, vy, dz, blk);
              }
            }
          }
        } else if (style === 'crystal_mosaic') {
          // Luminous stepped crystal pillar on quartz pedestal
          for (let dx = 0; dx < 4; dx++) {
            for (let dz = 0; dz < 4; dz++) {
              pushSub(x, y, dx, 0, dz, 'brick');
            }
          }
          const crystalBlk: VoxelBlockId = hash % 2 === 0 ? 'leavesB' : 'leavesA';
          for (let vy = 1; vy <= 3; vy++) {
            for (let dx = 1; dx <= 2; dx++) {
              for (let dz = 1; dz <= 2; dz++) {
                pushSub(x, y, dx, vy, dz, vy === 3 ? 'lantern' : crystalBlk);
              }
            }
          }
        } else if (style === 'deep_space') {
          // Blocky asteroid rock obstacle with glowing ore core
          for (let vy = 0; vy <= 2; vy++) {
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                if ((dx === 0 || dx === 3) && (dz === 0 || dz === 3)) continue;
                if (vy === 2 && (dx === 0 || dz === 0)) continue;
                const blk: VoxelBlockId =
                  vy === 1 && dx === 2 && dz === 2 ? 'lantern' : (dx + vy) % 2 === 0 ? 'stone' : 'slate';
                pushSub(x, y, dx, vy, dz, blk);
              }
            }
          }
        } else if (style === 'factory_floor') {
          // Industrial golden-yellow machine housing with dark steel base & status lamp
          for (let vy = 0; vy <= 2; vy++) {
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                const blk: VoxelBlockId =
                  vy === 0
                    ? 'slate'
                    : vy === 2 && dx >= 1 && dx <= 2 && dz >= 1 && dz <= 2
                      ? 'lantern'
                      : 'brickAccent';
                pushSub(x, y, dx, vy, dz, blk);
              }
            }
          }
        } else if (style === 'sky_towers') {
          // Function City illuminated subroutine block tower
          for (let vy = 0; vy <= 3; vy++) {
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                if (vy === 3 && (dx === 0 || dx === 3) && (dz === 0 || dz === 3)) continue;
                const isWindow = vy === 2 && (dx === 1 || dx === 2) && (dz === 0 || dz === 3);
                const blk: VoxelBlockId = isWindow ? 'lantern' : vy === 0 ? 'slate' : 'brick';
                pushSub(x, y, dx, vy, dz, blk);
              }
            }
          }
        } else if (style === 'cyber_lab') {
          // Debugging District dark server cube with glowing amber/cyan scan band
          for (let vy = 0; vy <= 2; vy++) {
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                const isStrip = vy === 2 && (dx === 0 || dx === 3 || dz === 0 || dz === 3);
                pushSub(x, y, dx, vy, dz, isStrip ? 'brickAccent' : 'slate');
              }
            }
          }
          pushSub(x, y, 1, 3, 1, 'lantern');
          pushSub(x, y, 2, 3, 2, 'lantern');
        } else {
          // Creator Universe: neon arcade block wall with gold/pink marquee cap
          for (let vy = 0; vy <= 2; vy++) {
            for (let dx = 0; dx < 4; dx++) {
              for (let dz = 0; dz < 4; dz++) {
                const blk: VoxelBlockId =
                  vy === 2
                    ? (dx + dz) % 2 === 0
                      ? 'lantern'
                      : 'brickAccent'
                    : 'slate';
                pushSub(x, y, dx, vy, dz, blk);
              }
            }
          }
        }
      }
    }

    return buildVoxelVolumeGeometries(voxels, {
      voxelSize: 0.25,
      origin: [-offsetX - 0.375, 0.25, -offsetZ - 0.375],
    });
  }, [level.tiles, level.gridWidth, level.gridHeight, offsetX, offsetZ, theme.sceneryStyle]);

  // 3. Active voxel bridges (deck top sits flush at walkable y = 0.25 + corner bollards)
  const bridgeGeoms = useMemo(() => {
    if (!bridgesActive) return { opaque: null, water: null, emissive: null };
    const voxels: VoxelEntry[] = [];
    const postBlock: VoxelBlockId = isTechOrCity ? 'slate' : 'log';
    for (let y = 0; y < level.gridHeight; y++) {
      const row = level.tiles[y];
      if (!row) continue;
      for (let x = 0; x < level.gridWidth; x++) {
        if (row[x] !== 'bridge') continue;
        for (let dx = 0; dx < 4; dx++) {
          for (let dz = 0; dz < 4; dz++) {
            voxels.push({ x: x * 4 + dx, y: 0, z: y * 4 + dz, block: 'planks' });
          }
        }
        voxels.push({ x: x * 4, y: 1, z: y * 4, block: postBlock });
        voxels.push({ x: x * 4 + 3, y: 1, z: y * 4, block: postBlock });
        voxels.push({ x: x * 4, y: 1, z: y * 4 + 3, block: postBlock });
        voxels.push({ x: x * 4 + 3, y: 1, z: y * 4 + 3, block: postBlock });
      }
    }
    return buildVoxelVolumeGeometries(voxels, {
      voxelSize: 0.25,
      origin: [-offsetX - 0.375, 0.0, -offsetZ - 0.375],
    });
  }, [bridgesActive, level.tiles, level.gridWidth, level.gridHeight, offsetX, offsetZ, isTechOrCity]);

  useEffect(() => {
    return () => {
      terrainGeoms.opaque?.dispose();
      terrainGeoms.water?.dispose();
      terrainGeoms.emissive?.dispose();
    };
  }, [terrainGeoms]);

  useEffect(() => {
    return () => {
      obstacleGeoms.opaque?.dispose();
      obstacleGeoms.water?.dispose();
      obstacleGeoms.emissive?.dispose();
    };
  }, [obstacleGeoms]);

  useEffect(() => {
    return () => {
      bridgeGeoms.opaque?.dispose();
      bridgeGeoms.water?.dispose();
      bridgeGeoms.emissive?.dispose();
    };
  }, [bridgeGeoms]);

  if (!atlas) return null;

  return (
    <group>
      {terrainGeoms.opaque && (
        <mesh geometry={terrainGeoms.opaque} castShadow receiveShadow>
          <meshLambertMaterial map={atlas} vertexColors />
        </mesh>
      )}
      {terrainGeoms.water && (
        <mesh geometry={terrainGeoms.water} receiveShadow>
          <meshLambertMaterial
            map={atlas}
            vertexColors
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>
      )}
      {terrainGeoms.emissive && (
        <mesh geometry={terrainGeoms.emissive}>
          <meshBasicMaterial map={atlas} vertexColors />
        </mesh>
      )}
      {obstacleGeoms.opaque && (
        <mesh geometry={obstacleGeoms.opaque} castShadow receiveShadow>
          <meshLambertMaterial map={atlas} vertexColors />
        </mesh>
      )}
      {obstacleGeoms.emissive && (
        <mesh geometry={obstacleGeoms.emissive}>
          <meshBasicMaterial map={atlas} vertexColors />
        </mesh>
      )}
      {bridgeGeoms.opaque && (
        <mesh geometry={bridgeGeoms.opaque} castShadow receiveShadow>
          <meshLambertMaterial map={atlas} vertexColors />
        </mesh>
      )}
    </group>
  );
};

/**
 * Pattern Planet (World 4) luminous white quartz voxel studio board.
 */
const VoxelPatternStage3D: React.FC<WorldStageSurface3DProps> = ({
  level,
  theme,
  offsetX,
  offsetZ,
}) => {
  const atlas = useMemo(
    () => getCachedVoxelAtlasTexture(theme.id, theme.voxelPalette),
    [theme.id, theme.voxelPalette]
  );

  const boardGeoms = useMemo(() => {
    const voxels: VoxelEntry[] = [];
    for (let y = 0; y < level.gridHeight; y++) {
      const row = level.tiles[y];
      if (!row) continue;
      for (let x = 0; x < level.gridWidth; x++) {
        const tile = row[x];
        if (!tile || tile === 'void') continue;
        voxels.push({ x, y: -1, z: y, block: 'soil' });
        voxels.push({ x, y: 0, z: y, block: tile === 'water' ? 'water' : 'turf' });
      }
    }
    return buildVoxelVolumeGeometries(voxels, {
      voxelSize: 1,
      origin: [-offsetX, -0.75, -offsetZ],
      recessWaterTop: 0.12,
    });
  }, [level.tiles, level.gridWidth, level.gridHeight, offsetX, offsetZ]);

  useEffect(() => {
    return () => {
      boardGeoms.opaque?.dispose();
      boardGeoms.water?.dispose();
      boardGeoms.emissive?.dispose();
    };
  }, [boardGeoms]);

  if (!atlas) return null;

  return (
    <group>
      {boardGeoms.opaque && (
        <mesh geometry={boardGeoms.opaque} receiveShadow>
          <meshLambertMaterial map={atlas} vertexColors />
        </mesh>
      )}
      {boardGeoms.water && (
        <mesh geometry={boardGeoms.water} receiveShadow>
          <meshLambertMaterial map={atlas} vertexColors transparent opacity={0.8} depthWrite={false} />
        </mesh>
      )}
      {/* Crisp square pixel pips so students read mosaic grid coordinates clearly */}
      {level.tiles.map((row, y) =>
        row.map((tile, x) => {
          if (tile === 'void' || tile === 'water') return null;
          return (
            <mesh key={`pt-${x}-${y}`} position={[x - offsetX, 0.256, y - offsetZ]}>
              <boxGeometry args={[0.1, 0.012, 0.1]} />
              <meshBasicMaterial color="#A855F7" transparent opacity={0.42} />
            </mesh>
          );
        })
      )}
    </group>
  );
};

/**
 * Factory Automation (World 7 / 8 / 9) blocky metal voxel workcell deck.
 */
const VoxelAutomationStage3D: React.FC<WorldStageSurface3DProps> = ({ level, theme }) => {
  const topCode =
    theme.id === 'debugging_district'
      ? '#253047m'
      : theme.id === 'function_factory'
        ? '#c7c3e6m'
        : '#9aa7b2m';
  const baseCode =
    theme.id === 'debugging_district'
      ? '#151b2cm'
      : theme.id === 'function_factory'
        ? '#6d5bd0b'
        : '#64707cm';

  const topMat = useMemo(() => getCachedVoxelCodeMaterial(topCode), [topCode]);
  const baseMat = useMemo(() => getCachedVoxelCodeMaterial(baseCode), [baseCode]);

  return (
    <group>
      <mesh position={[0, -0.02, 0.35]} material={topMat} receiveShadow>
        <boxGeometry args={[level.gridWidth + 2.2, 0.28, level.gridHeight + 2.6]} />
      </mesh>
      <mesh position={[0, -0.66, 0.35]} material={baseMat} receiveShadow>
        <boxGeometry args={[level.gridWidth + 1.8, 1.0, level.gridHeight + 2.2]} />
      </mesh>
    </group>
  );
};

export const WorldStageSurface3D: React.FC<WorldStageSurface3DProps> = (props) => {
  const engineType = props.level.engineType || 'navigation';

  // 1. Flight Engine (World 3 & Space Debugging): open deep space, zero floor slab
  if (engineType === 'flight') {
    return null;
  }

  // 2. Construction Engine (World 5): open canyon gorge with voxel anchor markers
  if (engineType === 'construction') {
    return (
      <group>
        {Array.from({ length: props.level.gridWidth }, (_, x) => (
          <mesh key={`anc-${x}`} position={[x - props.offsetX, -0.02, 0]}>
            <boxGeometry args={[0.34, 0.05, 0.34]} />
            <meshBasicMaterial color="#F5C518" transparent opacity={0.62} />
          </mesh>
        ))}
      </group>
    );
  }

  // 3. Automation Engine (World 7 / 8 / 9): blocky voxel metal workcell deck
  if (engineType === 'automation') {
    return <VoxelAutomationStage3D {...props} />;
  }

  // 4. Pattern Engine (World 4): white quartz voxel studio board
  if (engineType === 'pattern') {
    return <VoxelPatternStage3D {...props} />;
  }

  // 5. Navigation, Bird Rescue, Arcade & Creator Worlds: face-culled AO voxel stage
  return <VoxelNavigationStage3D {...props} />;
};
