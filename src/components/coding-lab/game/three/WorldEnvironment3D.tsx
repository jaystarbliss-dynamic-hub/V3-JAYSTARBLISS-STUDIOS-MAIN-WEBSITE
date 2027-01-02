import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { WorldThemeId } from '../../../../../api/_lib/coding-lab-game/types';
import type { WorldVisualTheme3D } from './worldThemes';
import {
  getCachedVoxelCodeMaterial,
  getCachedVoxelSkyTexture,
  getSharedVoxelUnitCube,
} from './proceduralTextures';

interface WorldEnvironment3DProps {
  theme: WorldVisualTheme3D;
  gridWidth: number;
  gridHeight: number;
  isDark: boolean;
  isFlightStage: boolean;
  isConstructionStage: boolean;
  reducedMotion: boolean;
}

interface VoxelBoxSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  code: string;
}

type AnimatedPropKind = 'spin' | 'bounce' | 'slide' | 'ring';

interface AnimatedPropSpec {
  kind: AnimatedPropKind;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  code: string;
  phase: number;
}

type FeatureKind =
  | 'tree'
  | 'pine'
  | 'flower'
  | 'rock'
  | 'crystal'
  | 'house'
  | 'tower'
  | 'chimney'
  | 'ruin';

interface LandConfig {
  mode: 'land' | 'isles';
  top: string;
  under: string;
  water: string | null;
  amp: number;
  kinds: FeatureKind[];
  dens: number;
  bridge: string;
}

const WORLD_LAND_CONFIG: Record<WorldThemeId, LandConfig> = {
  command_garden: {
    mode: 'isles',
    top: '#5dbb4an',
    under: '#8a5f3fn',
    water: null,
    amp: 3,
    kinds: ['tree', 'flower', 'flower', 'rock'],
    dens: 0.085,
    bridge: '#a87444p',
  },
  navigation_canyon: {
    mode: 'land',
    top: '#3f9a4al',
    under: '#6b4a2fn',
    water: '#35b7d6g',
    amp: 6,
    kinds: ['tree', 'tree', 'pine', 'flower'],
    dens: 0.125,
    bridge: '#9a6b3fp',
  },
  loop_citadel: {
    mode: 'isles',
    top: '#6f6a75n',
    under: '#4a4653n',
    water: null,
    amp: 2,
    kinds: ['crystal', 'rock'],
    dens: 0.04,
    bridge: '#38bdf8g',
  },
  pattern_archipelago: {
    mode: 'land',
    top: '#f4f1ffm',
    under: '#c4b5fdm',
    water: '#8b5cf6g',
    amp: 4,
    kinds: ['crystal', 'rock'],
    dens: 0.05,
    bridge: '#ec4899m',
  },
  logic_island: {
    mode: 'land',
    top: '#c8975an',
    under: '#a8653fb',
    water: '#1f8fc4g',
    amp: 7,
    kinds: ['house', 'rock', 'pine'],
    dens: 0.05,
    bridge: '#8a939bm',
  },
  sensor_safari: {
    mode: 'land',
    top: '#2e8b57n',
    under: '#5c6b52b',
    water: '#2aa7a0g',
    amp: 7,
    kinds: ['tree', 'tree', 'ruin', 'flower'],
    dens: 0.13,
    bridge: '#b59a6an',
  },
  variable_city: {
    mode: 'land',
    top: '#9aa7b2m',
    under: '#64707cm',
    water: null,
    amp: 1.5,
    kinds: ['house', 'tower', 'chimney'],
    dens: 0.036,
    bridge: '#3b4250s',
  },
  function_factory: {
    mode: 'isles',
    top: '#c7c3e6m',
    under: '#6d5bd0b',
    water: null,
    amp: 2.5,
    kinds: ['tower', 'tower', 'crystal'],
    dens: 0.068,
    bridge: '#a78bfag',
  },
  debugging_district: {
    mode: 'land',
    top: '#253047m',
    under: '#151b2cm',
    water: '#22d3eeg',
    amp: 3,
    kinds: ['tower', 'crystal', 'rock'],
    dens: 0.05,
    bridge: '#fb923cg',
  },
  creator_universe: {
    mode: 'isles',
    top: '#7c3aedm',
    under: '#1f2a5ab',
    water: null,
    amp: 3,
    kinds: ['tower', 'crystal', 'flower', 'house'],
    dens: 0.068,
    bridge: '#ec4899g',
  },
};

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function hash2D(x: number, z: number, k: number): number {
  const v = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

function smoothNoise2D(x: number, z: number, k: number): number {
  const X = Math.floor(x);
  const Z = Math.floor(z);
  const fade = (t: number) => t * t * (3 - 2 * t);
  const u = fade(x - X);
  const v = fade(z - Z);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(
    mix(hash2D(X, Z, k), hash2D(X + 1, Z, k), u),
    mix(hash2D(X, Z + 1, k), hash2D(X + 1, Z + 1, k), u),
    v
  );
}

/**
 * Renders one InstancedMesh draw call per distinct 16x16 voxel block code.
 */
const InstancedVoxelCodeBatch: React.FC<{
  code: string;
  items: VoxelBoxSpec[];
}> = ({ code, items }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const unitCube = useMemo(() => getSharedVoxelUnitCube(), []);
  const material = useMemo(() => getCachedVoxelCodeMaterial(code), [code]);
  const isGlow = code[7] === 'g';

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    for (let i = 0; i < items.length; i++) {
      const b = items[i];
      _dummy.position.set(b.x, b.y, b.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(b.sx, b.sy, b.sz);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [items]);

  return (
    <instancedMesh
      ref={meshRef}
      args={[unitCube, material, items.length]}
      castShadow={!isGlow}
      receiveShadow={!isGlow}
      frustumCulled={false}
    />
  );
};

/**
 * Instanced blocky flat voxel clouds drifting gently across outdoor skies (1 draw call).
 */
const VoxelClouds3D: React.FC<{
  color: string;
  altitude?: number;
  reducedMotion: boolean;
}> = ({ color, altitude = 11.5, reducedMotion }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const unitCube = useMemo(() => getSharedVoxelUnitCube(), []);
  const count = 20;

  const clouds = useMemo(() => {
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.21;
      const radius = 14 + (i % 4) * 6.5;
      return {
        x: Math.cos(angle) * radius,
        y: altitude + ((i * 5) % 4) * 1.2,
        z: Math.sin(angle) * radius,
        sx: 3.4 + (i % 4) * 1.35,
        sy: 0.7,
        sz: 2.0 + ((i + 1) % 3) * 0.9,
        speed: 0.4 + (i % 4) * 0.14,
      };
    });
  }, [altitude]);

  useEffect(() => {
    if (!meshRef.current) return;
    clouds.forEach((c, i) => {
      _dummy.position.set(c.x, c.y, c.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(c.sx, c.sy, c.sz);
      _dummy.updateMatrix();
      meshRef.current!.setMatrixAt(i, _dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  }, [clouds]);

  useFrame((state) => {
    if (reducedMotion || !meshRef.current) return;
    const t = state.clock.elapsedTime;
    const span = 68;
    clouds.forEach((c, i) => {
      const driftX = ((((c.x + t * c.speed + span / 2) % span) + span) % span) - span / 2;
      _dummy.position.set(driftX, c.y, c.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(c.sx, c.sy, c.sz);
      _dummy.updateMatrix();
      meshRef.current!.setMatrixAt(i, _dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[unitCube, undefined, count]} frustumCulled={false}>
      <meshLambertMaterial color={color} emissive={color} emissiveIntensity={0.32} />
    </instancedMesh>
  );
};

/**
 * Instanced crisp pixel cube stars for deep space and dark-mode voxel skies (1 draw call).
 */
const VoxelStars3D: React.FC<{ count?: number; fullSphere?: boolean }> = ({
  count = 160,
  fullSphere = false,
}) => {
  const starRef = useRef<THREE.InstancedMesh>(null);
  const unitCube = useMemo(() => getSharedVoxelUnitCube(), []);

  const stars = useMemo(() => {
    const palette = ['#FFFFFF', '#E0F2FE', '#FEF08A', '#C7D2FE', '#BAE6FD'];
    return Array.from({ length: count }, (_, i) => {
      const u = ((i * 73 + 19) % 1000) / 1000;
      const v = ((i * 197 + 41) % 1000) / 1000;
      const theta = u * Math.PI * 2;
      const phi = fullSphere ? Math.acos(2 * v - 1) : v * Math.PI * 0.46 + 0.06;
      const r = 44 + (i % 5) * 2.2;
      return {
        x: r * Math.sin(phi) * Math.cos(theta),
        y: r * Math.cos(phi),
        z: r * Math.sin(phi) * Math.sin(theta),
        s: 0.2 + (i % 3) * 0.1,
        hex: palette[i % palette.length],
      };
    });
  }, [count, fullSphere]);

  useEffect(() => {
    if (!starRef.current) return;
    stars.forEach((st, i) => {
      _dummy.position.set(st.x, st.y, st.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(st.s);
      _dummy.updateMatrix();
      starRef.current!.setMatrixAt(i, _dummy.matrix);
      _color.set(st.hex);
      starRef.current!.setColorAt(i, _color);
    });
    starRef.current.instanceMatrix.needsUpdate = true;
    if (starRef.current.instanceColor) starRef.current.instanceColor.needsUpdate = true;
  }, [stars]);

  return (
    <instancedMesh ref={starRef} args={[unitCube, undefined, count]} frustumCulled={false}>
      <meshBasicMaterial fog={false} />
    </instancedMesh>
  );
};

/**
 * Animated per-world voxel props (spinning crystals/prisms/asteroids/coins,
 * hopping chicks/fireflies/smoke/glitch cubes, sliding crates/data/scan bar, rotating boost rings).
 */
const AnimatedVoxelProps3D: React.FC<{
  propsList: AnimatedPropSpec[];
  reducedMotion: boolean;
}> = ({ propsList, reducedMotion }) => {
  const unitCube = useMemo(() => getSharedVoxelUnitCube(), []);
  const itemRefs = useRef<(THREE.Object3D | null)[]>([]);

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    for (let i = 0; i < propsList.length; i++) {
      const obj = itemRefs.current[i];
      const spec = propsList[i];
      if (!obj || !spec) continue;
      if (spec.kind === 'spin') {
        obj.rotation.set(t * 0.9, t * 1.25, 0);
        obj.position.y = spec.y + Math.sin(t + spec.phase) * 0.22;
      } else if (spec.kind === 'bounce') {
        obj.position.y = spec.y + Math.abs(Math.sin(t * 2.1 + spec.phase)) * 0.42;
      } else if (spec.kind === 'slide') {
        if (spec.sx > 2) {
          // Wide laser scan bar sweeps along Z
          obj.position.z = spec.z + Math.sin(t * 1.2) * 3.8;
        } else {
          // Sliding crate / data cube travels along X
          obj.position.x = spec.x + ((t * 1.45 + spec.phase) % 8);
        }
      } else if (spec.kind === 'ring') {
        obj.rotation.z = t * 0.95;
      }
    }
  });

  return (
    <group>
      {propsList.map((spec, idx) => {
        const mat = getCachedVoxelCodeMaterial(spec.code);
        if (spec.kind === 'ring') {
          return (
            <group
              key={`anim-ring-${idx}`}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              position={[spec.x, spec.y, spec.z]}
            >
              {Array.from({ length: 12 }, (_, k) => {
                const a = (k / 12) * Math.PI * 2;
                return (
                  <mesh
                    key={k}
                    geometry={unitCube}
                    material={mat}
                    position={[Math.cos(a) * 1.15, Math.sin(a) * 1.15, 0]}
                    scale={[0.3, 0.3, 0.3]}
                  />
                );
              })}
            </group>
          );
        }

        return (
          <mesh
            key={`anim-${idx}`}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            geometry={unitCube}
            material={mat}
            position={[spec.x, spec.y, spec.z]}
            scale={[spec.sx, spec.sy, spec.sz]}
            castShadow={spec.code[7] !== 'g'}
          />
        );
      })}
    </group>
  );
};

/**
 * Generates all static and animated surrounding voxel scenery for any of the 10 Coding Lab worlds,
 * faithfully following the 10-world visual handoff while staying strictly outside the playable grid.
 */
function buildWorldScenery(
  worldId: WorldThemeId,
  gridWidth: number,
  gridHeight: number,
  isFlightStage: boolean,
  isConstructionStage: boolean
): { batches: Array<[string, VoxelBoxSpec[]]>; animated: AnimatedPropSpec[] } {
  const staticMap = new Map<string, VoxelBoxSpec[]>();
  const animated: AnimatedPropSpec[] = [];

  // Playable ground top is y = 0.25; shift template Y=0 coordinates by +0.25
  const yBase = 0.25;
  const halfX = gridWidth / 2;
  const halfZ = gridHeight / 2;
  const clearX = halfX + 0.55;
  const clearZ = halfZ + 0.55;
  const edgeX = Math.max(5.5, Math.ceil(halfX) + 2.5);
  const edgeZ = Math.max(5.5, Math.ceil(halfZ) + 2.5);

  const box = (x: number, y: number, z: number, code: string, sx = 1, sy = 1, sz = 1) => {
    let list = staticMap.get(code);
    if (!list) {
      list = [];
      staticMap.set(code, list);
    }
    list.push({ x, y: y + yBase, z, sx, sy, sz, code });
  };

  let seed =
    worldId.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17) +
    gridWidth * 13 +
    gridHeight * 29;
  const rnd = (a: number, b: number) => {
    seed = (seed * 16807) % 2147483647;
    return a + (b - a) * (seed / 2147483647);
  };

  const addAnim = (
    kind: AnimatedPropKind,
    x: number,
    y: number,
    z: number,
    code: string,
    sx = 0.7,
    sy = sx,
    sz = sx
  ) => {
    animated.push({ kind, x, y: y + yBase, z, sx, sy, sz, code, phase: x * 0.7 + z * 0.4 });
  };

  const addFeature = (kind: FeatureKind, x: number, y: number, z: number, r: number) => {
    const h = 2 + Math.floor(r * 4);
    if (kind === 'tree') {
      box(x, y + h / 2, z, '#6b4a2fp', 0.7, h, 0.7);
      box(x, y + h, z, '#2f8f46l', 3, 1.4, 3);
      box(x, y + h + 1, z, '#55b85al', 1.8, 1, 1.8);
    } else if (kind === 'pine') {
      box(x, y + 1, z, '#5a3d28p', 0.5, 2, 0.5);
      for (let i = 0; i < 4; i++) {
        box(x, y + 1.6 + i * 0.8, z, '#1f6b45l', 2.6 - i * 0.6, 0.7, 2.6 - i * 0.6);
      }
    } else if (kind === 'flower') {
      box(x, y + 0.2, z, '#2f8f46n', 0.12, 0.4, 0.12);
      box(x, y + 0.48, z, r > 0.5 ? '#ff6fa5n' : '#ffe14dn', 0.3, 0.22, 0.3);
    } else if (kind === 'rock') {
      box(x, y + 0.35, z, '#8a919cn', 1.2, 0.7, 1);
      box(x + 0.3, y + 0.85, z, '#a3aab4n', 0.6, 0.4, 0.6);
    } else if (kind === 'crystal') {
      const cols = ['#67e8f9g', '#f0abfcg', '#fde047g'];
      const c = cols[Math.floor(r * 3) % 3];
      box(x, y + h / 2, z, c, 0.6, h, 0.6);
      box(x + 0.6, y + 0.6, z, c, 0.4, 1.2, 0.4);
    } else if (kind === 'house') {
      box(x, y + 1, z, '#d9c3a5b', 2.4, 2, 2);
      box(x, y + 2.25, z, '#b8352ap', 2.8, 0.5, 2.4);
      box(x, y + 2.7, z, '#b8352ap', 1.8, 0.4, 1.6);
      box(x, y + 0.6, z + 1.01, '#5a3a22p', 0.6, 1.2, 0.06);
      for (const d of [-0.8, 0.8]) {
        box(x + d, y + 1.2, z + 1.01, '#fff3a0g', 0.4, 0.4, 0.06);
      }
    } else if (kind === 'tower') {
      const t = h * 2;
      box(x, y + t / 2, z, '#5b6b8cb', 1.8, t, 1.8);
      box(x, y + t + 0.15, z, '#334155m', 2.1, 0.3, 2.1);
      for (let iy = 1; iy < t; iy += 1.4) {
        for (const d of [-0.45, 0.45]) {
          box(x + d, y + iy, z + 0.92, '#fff3a0g', 0.4, 0.5, 0.06);
        }
      }
    } else if (kind === 'chimney') {
      box(x, y + 3, z, '#b45340b', 1.2, 6, 1.2);
      for (let i = 0; i < 3; i++) {
        box(x + i * 0.5, y + 6.6 + i * 0.9, z, '#e5e7ebn', 0.8 + i * 0.3, 0.6, 0.8);
      }
    } else {
      // Mossy jungle ruin arch
      for (const d of [-1, 1]) {
        box(x + d, y + 1.5, z, '#7b8a72b', 0.8, 3, 0.8);
      }
      box(x, y + 3.3, z, '#7b8a72b', 3, 0.6, 0.9);
      box(x - 1, y + 2, z + 0.45, '#2f8f46l', 0.6, 1.6, 0.12);
    }
  };

  // 1. Per-world iconic landmarks (placed cleanly outside the playable grid!)
  if (worldId === 'command_garden') {
    // Striped red-and-white coastal lighthouse + spinning cyan crystals
    const lx = -edgeX - 1;
    const lz = -edgeZ + 0.5;
    for (let y = 0; y < 8; y++) {
      box(lx, y, lz, y % 2 ? '#f4f4f4b' : '#d9483bb', 2, 1, 2);
    }
    box(lx, 8, lz, '#ffe27ag', 1.4, 1, 1.4);
    box(lx, 9, lz, '#b8352ap', 2.4, 0.6, 2.4);
    for (const [cx, cz] of [
      [-edgeX - 0.5, 2.5],
      [edgeX + 0.5, -2],
      [edgeX, edgeZ],
    ]) {
      addAnim('spin', cx, 1.6, cz, '#52e8ffg', 0.65);
    }
  } else if (worldId === 'navigation_canyon') {
    // 4 giant canopy trees with hanging vines + 3 hopping yellow voxel chicks outside perimeter
    for (const [x, z, h] of [
      [-edgeX - 1.5, -edgeZ, 7],
      [edgeX + 1.5, -edgeZ - 1, 9],
      [-edgeX - 1.5, edgeZ - 0.5, 5],
      [edgeX + 2, edgeZ - 1, 6],
    ]) {
      box(x, h / 2 - 1, z, '#6b4a2fp', 1.4, h, 1.4);
      box(x, h, z, '#2f8f46l', 4, 2, 4);
      box(x, h + 1.5, z, '#55b85al', 2, 1, 2);
      for (let i = 1; i < 4; i++) {
        box(x + 1.6, h - 1 - i, z + 1.6, '#3f9a4al', 0.25, 1, 0.25);
      }
    }
    for (const [cx, cz] of [
      [-edgeX, -1],
      [edgeX, 1.5],
      [1, -edgeZ],
    ]) {
      addAnim('bounce', cx, 0.1, cz, '#ffdd33n', 0.45);
    }
  } else if (worldId === 'loop_citadel' || isFlightStage) {
    // Tumbling cube asteroids + blocky ringed gas giant + rotating glowing boost rings
    for (let i = 0; i < 14; i++) {
      const ax = rnd(-14, 14);
      const az = (i % 2 ? -1 : 1) * rnd(edgeZ + 2, edgeZ + 8);
      addAnim('spin', ax, rnd(-2.5, 4.5), az, '#6f6a75n', rnd(0.65, 1.7));
    }
    for (let y = -2; y <= 2; y++) {
      const s = 6 - Math.abs(y) * 1.4;
      box(-edgeX - 7, 5 + y, -edgeZ - 8, y % 2 ? '#e58f55n' : '#c4664an', s, 1, s);
    }
    box(-edgeX - 7, 5, -edgeZ - 8, '#f2d7a0g', 10.5, 0.22, 10.5);
    for (const [rx, rz] of [
      [-edgeX - 2, -2],
      [edgeX + 2, -edgeZ],
    ]) {
      addAnim('ring', rx, 1.4, rz, '#ffb020g', 1);
    }
  } else if (worldId === 'pattern_archipelago') {
    // 4 corner glowing crystal pillars topped with spinning luminous voxel prisms
    const cols = ['#f472b6g', '#a78bfag', '#67e8f9g', '#fde047g'];
    const corners: Array<[number, number]> = [
      [-edgeX - 1.5, -edgeZ - 1.5],
      [edgeX + 1.5, -edgeZ - 1.5],
      [-edgeX - 1.5, edgeZ + 1.5],
      [edgeX + 1.5, edgeZ + 1.5],
    ];
    corners.forEach(([x, z], i) => {
      box(x, 1.2, z, cols[i], 1.2, 4, 1.2);
      addAnim('spin', x, 4.5, z, cols[(i + 1) % 4], 0.78);
    });
  } else if (worldId === 'logic_island') {
    // Tall yellow harbour construction crane with hanging crate, cargo stacks, red channel buoys
    const cx = -edgeX - 1.5;
    const cz = -3;
    box(cx, 3, cz, '#f5c518m', 0.8, 8, 0.8);
    box(cx + 3, 7, cz, '#f5c518m', 7, 0.6, 0.6);
    box(cx + 6, 5.5, cz, '#333a44m', 0.12, 3, 0.12);
    addAnim('bounce', cx + 6, 3.6, cz, '#c06a3ap', 1.0);
    for (const [x, z] of [
      [edgeX + 0.5, 1.5],
      [edgeX + 1.6, 1.5],
      [edgeX + 0.5, 2.6],
    ]) {
      box(x, 0, z, '#a06a34p', 1, 1, 1);
    }
    if (isConstructionStage) {
      // Shimmering blue harbour water channel beneath the bridge build gorge
      for (let gx = -Math.ceil(halfX) - 2; gx <= Math.ceil(halfX) + 2; gx++) {
        for (let gz = -4; gz <= 4; gz++) {
          box(gx, -1.75, gz, '#1f8fc4g', 1, 0.4, 1);
        }
      }
    }
  } else if (worldId === 'sensor_safari') {
    // Grand mossy jungle ruin archway behind the trail + lush flank trees + wandering fireflies
    for (const x of [-2.2, 2.2]) {
      box(x, 1.2, -edgeZ - 0.5, '#7b8a72b', 1, 4, 1);
    }
    box(0, 3.7, -edgeZ - 0.5, '#7b8a72b', 5.4, 1, 1);
    for (let i = 0; i < 8; i++) {
      const tx = (i % 2 ? 1 : -1) * rnd(edgeX + 0.8, edgeX + 4.2);
      const tz = rnd(-edgeZ - 2, edgeZ - 1);
      box(tx, 0.7, tz, '#6b4a2fp', 0.7, 3, 0.7);
      box(tx, 2.8, tz, '#1f7a45l', 2.4, 1.6, 2.4);
    }
    for (let i = 0; i < 12; i++) {
      addAnim('bounce', rnd(-edgeX, edgeX), rnd(1.0, 2.8), rnd(-edgeZ, edgeZ), '#fff27ag', 0.16);
    }
  } else if (worldId === 'variable_city') {
    // Color-coded RGB sorting bins, red laser scanner gantry, twin brick smokestacks & sliding crate
    const binZ = -edgeZ - 0.5;
    (
      [
        ['#ef4444m', -3],
        ['#3b82f6m', 0],
        ['#22c55em', 3],
      ] as Array<[string, number]>
    ).forEach(([c, bx]) => {
      box(bx, 0, binZ, c, 1.6, 1.1, 1.4);
    });
    for (const x of [-edgeX - 1.5, edgeX + 1.5]) {
      box(x, 2, -edgeZ - 1, '#b45340b', 1.4, 6, 1.4);
      addAnim('bounce', x, 6, -edgeZ - 1, '#e5e7ebn', 0.9);
    }
    addAnim('slide', -4, 0.3, -edgeZ + 1, '#a06a34p', 0.65);
  } else if (worldId === 'function_factory') {
    // Back skyline row of 9 glowing-window purple/indigo towers + gliding cyan data cube
    for (let i = 0; i < 9; i++) {
      const tx = -10 + i * 2.5;
      const th = rnd(4.5, 10.5);
      const tz = -edgeZ - 2.5 - (i % 2) * 2;
      box(tx, th / 2 - 2.5, tz, i % 2 ? '#8b7cf6b' : '#5b4bb7b', 1.8, th, 1.8);
      for (let wy = -0.5; wy < th - 2.8; wy += 1.5) {
        box(tx, wy, tz + 0.96, '#fff3a0g', 0.5, 0.5, 0.1);
      }
    }
    addAnim('slide', -4, 1.2, -edgeZ + 0.5, '#67e8f9g', 0.55);
  } else if (worldId === 'debugging_district') {
    // 4 corner color-coded diagnostic repair bays + flickering red glitch cubes + sweeping scan bar
    (
      [
        ['#38bdf8g', -edgeX - 0.5, -edgeZ - 0.5],
        ['#ec4899g', edgeX + 0.5, -edgeZ - 0.5],
        ['#fb923cg', -edgeX - 0.5, edgeZ + 0.5],
        ['#a3e635g', edgeX + 0.5, edgeZ + 0.5],
      ] as Array<[string, number, number]>
    ).forEach(([c, bx, bz]) => {
      box(bx, 0, bz, '#1b2333m', 2.4, 0.6, 2.4);
      addAnim('spin', bx, 1.5, bz, c, 0.72);
    });
    for (let i = 0; i < 8; i++) {
      addAnim('bounce', rnd(-edgeX, edgeX), rnd(1.0, 3.6), rnd(-edgeZ, edgeZ), '#ff4d4dg', 0.25);
    }
    addAnim('slide', 0, 0.55, 0, '#fb923cg', gridWidth + 1.4, 0.08, 0.08);
  } else if (worldId === 'creator_universe') {
    // Grand arcade marquee arch with alternating gold/pink bulbs, giant joystick, buttons & coins
    const archZ = -edgeZ - 0.5;
    for (const x of [-5, 5]) {
      box(x, 1.7, archZ, '#1f2a5ab', 1, 5, 1);
    }
    box(0, 4.7, archZ, '#1f2a5ab', 11, 1.4, 1);
    for (let x = -5; x <= 5; x++) {
      box(x, 4.7, archZ + 0.55, x % 2 ? '#fde047g' : '#ec4899g', 0.35, 0.35, 0.2);
    }
    // Giant blocky red joystick on left & green/blue arcade buttons on right
    box(-edgeX - 1.5, 0.7, 1.5, '#111827m', 0.5, 2.5, 0.5);
    box(-edgeX - 1.5, 2.4, 1.5, '#ef4444g', 1.3, 1.3, 1.3);
    box(edgeX + 1.5, 0, -1, '#22c55eg', 1.6, 0.5, 1.6);
    box(edgeX + 1.5, 0, 2, '#3b82f6g', 1.6, 0.5, 1.6);
    for (let i = 0; i < 8; i++) {
      addAnim('spin', rnd(-edgeX - 1, edgeX + 1), 2.1, rnd(-edgeZ, edgeZ), '#fde047g', 0.45);
    }
  }

  // 2. Expansive procedural voxel surroundings (`surround()` from 10-world template)
  const cfg = WORLD_LAND_CONFIG[worldId];
  const R0 = 26;

  const heightAt = (x: number, z: number): number | null => {
    // Strictly clear the playable board footprint
    if (Math.abs(x) <= clearX && Math.abs(z) <= clearZ) return null;
    const d = Math.max(Math.abs(x) - halfX, Math.abs(z) - halfZ);
    const n = smoothNoise2D(x / 7, z / 7, 3);
    const rise = Math.min(1, Math.max(0, (d - 1.5) / 13));
    if (cfg.mode === 'isles') {
      return smoothNoise2D(x / 6, z / 6, 9) > 0.56 && d > 2.4
        ? Math.round((n - 0.5) * cfg.amp * 2 * rise) - 1
        : null;
    }
    const backBias = z < 0 ? 1 : 0.38;
    return d < 2.6 ? -1 : Math.round((n * 1.6 - 0.55) * cfg.amp * rise * backBias) - 1;
  };

  for (let x = -R0; x <= R0; x++) {
    for (let z = -R0; z <= R0; z++) {
      const h = heightAt(x, z);
      if (h === null) continue;
      const wet = Boolean(cfg.water && h < -1);
      const y = wet ? -2 : h;
      if (wet && cfg.water) {
        box(x, -1.65, z, cfg.water, 1, 0.5, 1);
        box(x, h - 1.5, z, cfg.under, 1, 1, 1);
        continue;
      }

      box(x, y - 0.5, z, cfg.top, 1, 1, 1);
      if (cfg.mode === 'isles') {
        const deep = 1 + Math.floor(smoothNoise2D(x / 3, z / 3, 5) * 4);
        box(x, y - 1 - deep / 2, z, cfg.under, 1, deep, 1);
      } else {
        let low = y;
        for (const [a, b] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nh = heightAt(x + a, z + b);
          low = Math.min(low, nh === null ? y - 1 : nh);
        }
        for (let k = Math.max(low, y - 5); k < y; k++) {
          box(x, k - 0.5, z, cfg.under, 1, 1, 1);
        }
      }

      const r = hash2D(x, z, 11);
      const edgeDist = Math.max(Math.abs(x) - halfX, Math.abs(z) - halfZ);
      // Keep the front overhead camera corridor open so no tall tree/tower blocks the maze
      const inFrontCameraCorridor = z > halfZ + 1 && Math.abs(x) < halfX + 6 && edgeDist < 10;
      if (r < cfg.dens && edgeDist > 3.6 && !inFrontCameraCorridor) {
        const kind = cfg.kinds[Math.floor(hash2D(x, z, 12) * cfg.kinds.length) % cfg.kinds.length];
        addFeature(kind, x, y, z, hash2D(x, z, 13));
      } else if (r > 0.94 && worldId !== 'loop_citadel') {
        box(x + 0.2, y + 0.12, z - 0.2, cfg.top, 0.22, 0.24, 0.22);
      }
    }
  }

  // Radiating lantern bridges leading outward from the playable island
  const startStep = Math.ceil(Math.max(halfX, halfZ)) + 1;
  const endStep = startStep + 9;
  for (let i = startStep; i <= endStep; i++) {
    for (const [a, b] of [
      [1, 0],
      [-1, 0],
      [0, -1],
    ]) {
      box(a * i, -1.1, b * i, cfg.bridge, b ? 2 : 1, 0.22, a ? 2 : 1);
      if ((i - startStep) % 3 === 1) {
        for (const q of [-1.1, 1.1]) {
          box(a * i + (b ? q : 0), -0.6, b * i + (a ? q : 0), '#5a3d28p', 0.18, 1, 0.18);
          box(a * i + (b ? q : 0), 0.02, b * i + (a ? q : 0), '#ffd34dg', 0.26, 0.26, 0.26);
        }
      }
    }
  }

  return { batches: Array.from(staticMap.entries()), animated };
}

/**
 * Complete 360° Blocky Voxel World Environment for all 10 Coding Lab worlds.
 * Batches all static surrounding voxels into one InstancedMesh per 16x16 material code
 * so large intricate voxel worlds run smoothly even on low-end phones.
 */
export const WorldEnvironment3D: React.FC<WorldEnvironment3DProps> = ({
  theme,
  gridWidth,
  gridHeight,
  isDark,
  isFlightStage,
  isConstructionStage,
  reducedMotion,
}) => {
  const pal = theme.voxelPalette;
  const isSpace = theme.sceneryStyle === 'deep_space' || isFlightStage;
  const isNightLook = isDark || isSpace || theme.sceneryStyle === 'cyber_lab';

  const skyTex = useMemo(
    () =>
      getCachedVoxelSkyTexture(
        isDark ? pal.skyNightTop : pal.skyDayTop,
        isDark ? pal.skyNightHorizon : pal.skyDayHorizon
      ),
    [isDark, pal.skyDayTop, pal.skyDayHorizon, pal.skyNightTop, pal.skyNightHorizon]
  );

  const { batches, animated } = useMemo(
    () => buildWorldScenery(theme.id, gridWidth, gridHeight, isFlightStage, isConstructionStage),
    [theme.id, gridWidth, gridHeight, isFlightStage, isConstructionStage]
  );

  return (
    <group>
      {/* 1. Crisp Voxel Sky Dome */}
      <mesh scale={[-1, 1, 1]}>
        <sphereGeometry args={[72, 24, 16]} />
        <meshBasicMaterial
          map={skyTex ?? undefined}
          color={skyTex ? '#FFFFFF' : isDark ? pal.skyNightTop : pal.skyDayTop}
          side={THREE.BackSide}
          depthWrite={false}
          fog={false}
        />
      </mesh>

      {/* 2. Celestial Layer: Square Sun (Day) or Square Moon + Pixel Cube Stars (Night/Space) */}
      {isNightLook ? (
        <group>
          {!isSpace && (
            <mesh position={[-20, 28, -32]} rotation={[0.4, 0.55, 0]}>
              <boxGeometry args={[3.6, 3.6, 0.35]} />
              <meshBasicMaterial color={pal.moonColor} fog={false} />
            </mesh>
          )}
          <VoxelStars3D count={isSpace ? 220 : 130} fullSphere={isSpace} />
        </group>
      ) : (
        <group position={[-20, 28, -32]} rotation={[0.4, 0.55, 0]}>
          <mesh>
            <boxGeometry args={[4.4, 4.4, 0.35]} />
            <meshBasicMaterial color={pal.sunColor} fog={false} />
          </mesh>
          <mesh position={[0, 0, -0.15]}>
            <boxGeometry args={[6.4, 6.4, 0.15]} />
            <meshBasicMaterial
              color={pal.sunColor}
              transparent
              opacity={0.22}
              fog={false}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* 3. Drifting Instanced Blocky Clouds (all non-space outdoor worlds) */}
      {!isSpace && (
        <VoxelClouds3D
          color={isDark ? pal.cloudNightColor : pal.cloudColor}
          altitude={12}
          reducedMotion={reducedMotion}
        />
      )}

      {/* 4. Batched Static Voxel Surroundings & Iconic Landmarks (1 InstancedMesh per material code) */}
      {batches.map(([code, items]) => (
        <InstancedVoxelCodeBatch key={`${theme.id}-${code}`} code={code} items={items} />
      ))}

      {/* 5. Animated Per-World Voxel Props (crystals, chicks, asteroids, prisms, fireflies, smoke, coins, scan bar) */}
      {animated.length > 0 && (
        <AnimatedVoxelProps3D propsList={animated} reducedMotion={reducedMotion} />
      )}
    </group>
  );
};
