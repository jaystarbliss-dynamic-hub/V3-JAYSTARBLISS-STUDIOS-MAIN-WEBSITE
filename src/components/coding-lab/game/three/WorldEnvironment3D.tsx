import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { WorldVisualTheme3D } from './worldThemes';
import { createSkyDomeTexture, getCachedPbrMaps } from './proceduralTextures';

interface WorldEnvironment3DProps {
  theme: WorldVisualTheme3D;
  gridWidth: number;
  gridHeight: number;
  isDark: boolean;
  isFlightStage: boolean;
  isConstructionStage: boolean;
  reducedMotion: boolean;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

/**
 * Instanced fluffy 3D clouds drifting gently across outdoor skies.
 */
const DriftingClouds3D: React.FC<{
  count?: number;
  tint?: string;
  altitude?: number;
  reducedMotion: boolean;
}> = ({ count = 10, tint = '#FFFFFF', altitude = 9.5, reducedMotion }) => {
  const groupRef = useRef<THREE.Group>(null);

  const clouds = useMemo(() => {
    const arr: Array<{ x: number; y: number; z: number; scale: number; rotY: number }> = [];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + 0.4;
      const dist = 16 + (i % 3) * 7.5;
      arr.push({
        x: Math.cos(angle) * dist,
        y: altitude + ((i * 7) % 5) * 1.1,
        z: Math.sin(angle) * dist,
        scale: 1.1 + (i % 4) * 0.45,
        rotY: (i * 1.3) % Math.PI,
      });
    }
    return arr;
  }, [count, altitude]);

  useFrame((_, rawDelta) => {
    if (reducedMotion || !groupRef.current) return;
    groupRef.current.rotation.y += Math.min(0.05, rawDelta) * 0.014;
  });

  return (
    <group ref={groupRef}>
      {clouds.map((c, idx) => (
        <group key={idx} position={[c.x, c.y, c.z]} rotation={[0, c.rotY, 0]} scale={c.scale}>
          {/* Sunlit upper volumetric cumulus domes + cool soft underside base */}
          <mesh position={[0, 0.08, 0]} scale={[1.25, 0.78, 0.96]}>
            <sphereGeometry args={[1.18, 16, 14]} />
            <meshPhysicalMaterial color={tint} roughness={0.94} metalness={0} sheen={0.3} />
          </mesh>
          <mesh position={[1.08, -0.12, 0.14]} scale={[1.15, 0.74, 0.9]}>
            <sphereGeometry args={[0.88, 14, 12]} />
            <meshStandardMaterial color={tint} roughness={0.95} metalness={0} />
          </mesh>
          <mesh position={[-1.02, -0.16, -0.12]} scale={[1.1, 0.72, 0.9]}>
            <sphereGeometry args={[0.84, 14, 12]} />
            <meshStandardMaterial color={tint} roughness={0.95} metalness={0} />
          </mesh>
          <mesh position={[0.25, -0.26, -0.2]} scale={[1.55, 0.52, 1.05]}>
            <sphereGeometry args={[0.92, 14, 12]} />
            <meshStandardMaterial color="#CBD5E1" roughness={0.98} metalness={0} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

/**
 * Instanced realistic surrounding broadleaf/conifer tree ring with furrowed bark & layered foliage.
 */
const SurroundingTreeRing: React.FC<{
  radiusMin: number;
  radiusMax: number;
  count: number;
  foliageA: string;
  foliageB: string;
  trunkColor?: string;
  baseY?: number;
  scaleBoost?: number;
}> = ({
  radiusMin,
  radiusMax,
  count,
  foliageA,
  foliageB,
  trunkColor = '#6B4423',
  baseY = -0.35,
  scaleBoost = 1,
}) => {
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const crownLowRef = useRef<THREE.InstancedMesh>(null);
  const crownHighRef = useRef<THREE.InstancedMesh>(null);
  const barkPbr = useMemo(() => getCachedPbrMaps('bark_natural', 1, 2, 4), []);

  const safeCount = Math.max(1, Math.min(count, 7));

  const trees = useMemo(() => {
    const list: Array<{ x: number; z: number; s: number; rot: number; tintIdx: number }> = [];
    const arcStart = -Math.PI * 0.86;
    const arcEnd = -Math.PI * 0.14;
    for (let i = 0; i < safeCount; i++) {
      const t = safeCount === 1 ? 0.5 : i / (safeCount - 1);
      const a = arcStart + t * (arcEnd - arcStart) + ((i % 3) - 1) * 0.05;
      const r = radiusMin + 4.4 + (((i * 37) % 100) / 100) * Math.max(2.5, radiusMax - radiusMin);
      list.push({
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        s: (0.78 + ((i * 19) % 8) * 0.065) * scaleBoost,
        rot: (i * 1.7) % (Math.PI * 2),
        tintIdx: i % 2,
      });
    }
    return list;
  }, [safeCount, radiusMin, radiusMax, scaleBoost]);

  useEffect(() => {
    if (!trunkRef.current || !crownLowRef.current || !crownHighRef.current) return;
    trees.forEach((tr, i) => {
      _dummy.position.set(tr.x, baseY + 0.72 * tr.s, tr.z);
      _dummy.rotation.set(0, tr.rot, 0);
      _dummy.scale.set(tr.s, tr.s, tr.s);
      _dummy.updateMatrix();
      trunkRef.current!.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(tr.x, baseY + 1.65 * tr.s, tr.z);
      _dummy.scale.set(tr.s * 1.12, tr.s * 0.92, tr.s * 1.12);
      _dummy.updateMatrix();
      crownLowRef.current!.setMatrixAt(i, _dummy.matrix);
      _color.set(tr.tintIdx === 0 ? foliageA : foliageB);
      crownLowRef.current!.setColorAt(i, _color);

      _dummy.position.set(tr.x + 0.18 * tr.s, baseY + 2.35 * tr.s, tr.z - 0.12 * tr.s);
      _dummy.scale.set(tr.s * 0.78, tr.s * 0.74, tr.s * 0.78);
      _dummy.updateMatrix();
      crownHighRef.current!.setMatrixAt(i, _dummy.matrix);
      _color.set(tr.tintIdx === 0 ? foliageB : foliageA);
      crownHighRef.current!.setColorAt(i, _color);
    });
    trunkRef.current.instanceMatrix.needsUpdate = true;
    crownLowRef.current.instanceMatrix.needsUpdate = true;
    crownHighRef.current.instanceMatrix.needsUpdate = true;
    if (crownLowRef.current.instanceColor) crownLowRef.current.instanceColor.needsUpdate = true;
    if (crownHighRef.current.instanceColor) crownHighRef.current.instanceColor.needsUpdate = true;
  }, [trees, foliageA, foliageB, baseY]);

  return (
    <group>
      <instancedMesh ref={trunkRef} args={[undefined, undefined, safeCount]} frustumCulled={false}>
        <cylinderGeometry args={[0.16, 0.28, 1.5, 10]} />
        <meshStandardMaterial
          map={barkPbr?.map}
          bumpMap={barkPbr?.bumpMap}
          bumpScale={0.04}
          color={trunkColor}
          roughness={0.92}
        />
      </instancedMesh>
      <instancedMesh ref={crownLowRef} args={[undefined, undefined, safeCount]} frustumCulled={false}>
        <dodecahedronGeometry args={[1.05, 1]} />
        <meshStandardMaterial roughness={0.76} metalness={0.02} />
      </instancedMesh>
      <instancedMesh ref={crownHighRef} args={[undefined, undefined, safeCount]} frustumCulled={false}>
        <dodecahedronGeometry args={[0.88, 1]} />
        <meshStandardMaterial roughness={0.72} metalness={0.02} />
      </instancedMesh>
    </group>
  );
};

/**
 * Instanced floating bioluminescent fireflies / pollen motes for living nature worlds.
 */
const AmbientFireflies3D: React.FC<{ color: string; count?: number; reducedMotion: boolean }> = ({
  color,
  count = 28,
  reducedMotion,
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const seeds = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        a: (i / count) * Math.PI * 2,
        r: 4.5 + (i % 6) * 2.1,
        y: 0.7 + (i % 5) * 0.75,
        speed: 0.4 + (i % 4) * 0.18,
      })),
    [count]
  );

  useFrame((state) => {
    if (!meshRef.current) return;
    const t = reducedMotion ? 0 : state.clock.elapsedTime;
    seeds.forEach((s, i) => {
      const ang = s.a + t * 0.08 * s.speed;
      _dummy.position.set(
        Math.cos(ang) * s.r,
        s.y + Math.sin(t * 1.8 + i) * 0.35,
        Math.sin(ang) * s.r
      );
      const pulse = 0.75 + Math.sin(t * 3 + i * 1.7) * 0.35;
      _dummy.scale.setScalar(pulse);
      _dummy.updateMatrix();
      meshRef.current!.setMatrixAt(i, _dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} frustumCulled={false}>
      <sphereGeometry args={[0.06, 6, 6]} />
      <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.9} />
    </instancedMesh>
  );
};

/**
 * Full 360° Deep Space Cosmos: 240 instanced stars, ringed gas giant planet, cratered moon,
 * distant rotating orbital station, and slow background asteroid ring.
 */
const DeepSpaceEnvironment3D: React.FC<{ reducedMotion: boolean }> = ({ reducedMotion }) => {
  const starRef = useRef<THREE.InstancedMesh>(null);
  const stationRef = useRef<THREE.Group>(null);
  const planetRef = useRef<THREE.Mesh>(null);
  const beltRef = useRef<THREE.Group>(null);

  const starCount = 240;
  const stars = useMemo(() => {
    const arr: Array<{ x: number; y: number; z: number; s: number; hex: string }> = [];
    const palette = ['#FFFFFF', '#E0F2FE', '#BAE6FD', '#FEF08A', '#DDD6FE'];
    for (let i = 0; i < starCount; i++) {
      const u = ((i * 73) % 1000) / 1000;
      const v = ((i * 197) % 1000) / 1000;
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 24 + (i % 9) * 2.8;
      arr.push({
        x: r * Math.sin(phi) * Math.cos(theta),
        y: r * Math.cos(phi),
        z: r * Math.sin(phi) * Math.sin(theta),
        s: 0.05 + (i % 5) * 0.032,
        hex: palette[i % palette.length],
      });
    }
    return arr;
  }, []);

  const beltRocks = useMemo(() => {
    return Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      const r = 15 + (i % 4) * 3.2;
      return {
        x: Math.cos(a) * r,
        y: -2.8 + ((i * 5) % 7) * 0.9,
        z: Math.sin(a) * r,
        s: 0.35 + (i % 4) * 0.22,
        rot: i * 0.8,
      };
    });
  }, []);

  useEffect(() => {
    if (!starRef.current) return;
    stars.forEach((st, i) => {
      _dummy.position.set(st.x, st.y, st.z);
      _dummy.scale.setScalar(st.s);
      _dummy.rotation.set(0, 0, 0);
      _dummy.updateMatrix();
      starRef.current!.setMatrixAt(i, _dummy.matrix);
      _color.set(st.hex);
      starRef.current!.setColorAt(i, _color);
    });
    starRef.current.instanceMatrix.needsUpdate = true;
    if (starRef.current.instanceColor) starRef.current.instanceColor.needsUpdate = true;
  }, [stars]);

  useFrame((_, rawDelta) => {
    if (reducedMotion) return;
    const dt = Math.min(0.05, rawDelta);
    if (planetRef.current) planetRef.current.rotation.y += dt * 0.04;
    if (stationRef.current) stationRef.current.rotation.y += dt * 0.16;
    if (beltRef.current) beltRef.current.rotation.y += dt * 0.025;
  });

  return (
    <group>
      {/* 240 Crisp Instanced Stars */}
      <instancedMesh ref={starRef} args={[undefined, undefined, starCount]} frustumCulled={false}>
        <octahedronGeometry args={[1, 0]} />
        <meshBasicMaterial color="#FFFFFF" fog={false} />
      </instancedMesh>

      {/* Majestic Ringed Gas Giant Planet on the cosmic horizon */}
      <group position={[-15, 7.5, -19]} rotation={[0.25, 0.4, -0.32]}>
        <mesh ref={planetRef}>
          <sphereGeometry args={[5.4, 32, 24]} />
          <meshStandardMaterial
            color="#3B82F6"
            emissive="#1D4ED8"
            emissiveIntensity={0.28}
            roughness={0.55}
            metalness={0.12}
            fog={false}
          />
        </mesh>
        {/* Atmospheric equatorial band */}
        <mesh scale={[1.015, 0.34, 1.015]}>
          <sphereGeometry args={[5.4, 28, 14]} />
          <meshStandardMaterial
            color="#38BDF8"
            emissive="#0284C7"
            emissiveIntensity={0.35}
            roughness={0.45}
            fog={false}
          />
        </mesh>
        {/* Outer translucent planetary rings */}
        <mesh rotation={[Math.PI / 2.2, 0.1, 0]}>
          <ringGeometry args={[6.9, 10.6, 48]} />
          <meshStandardMaterial
            color="#93C5FD"
            emissive="#38BDF8"
            emissiveIntensity={0.3}
            transparent
            opacity={0.52}
            side={THREE.DoubleSide}
            roughness={0.4}
            fog={false}
          />
        </mesh>
        <mesh rotation={[Math.PI / 2.2, 0.1, 0]}>
          <ringGeometry args={[7.7, 9.1, 48]} />
          <meshStandardMaterial
            color="#E0E7FF"
            emissive="#A78BFA"
            emissiveIntensity={0.35}
            transparent
            opacity={0.4}
            side={THREE.DoubleSide}
            fog={false}
          />
        </mesh>
      </group>

      {/* Silvery Cratered Moon */}
      <group position={[16, 6.2, -16]}>
        <mesh>
          <sphereGeometry args={[2.1, 20, 18]} />
          <meshStandardMaterial
            color="#CBD5E1"
            emissive="#334155"
            emissiveIntensity={0.18}
            roughness={0.85}
            fog={false}
          />
        </mesh>
        <mesh position={[-0.7, 0.6, 1.75]}>
          <sphereGeometry args={[0.45, 10, 10]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.92} fog={false} />
        </mesh>
      </group>

      {/* Distant Rotating Orbital Space Station */}
      <group ref={stationRef} position={[12, 3.2, -9.5]} rotation={[0.18, 0, 0.15]}>
        <mesh>
          <cylinderGeometry args={[0.32, 0.32, 2.4, 12]} />
          <meshStandardMaterial color="#E2E8F0" roughness={0.3} metalness={0.65} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.15, 0.12, 10, 24]} />
          <meshStandardMaterial color="#94A3B8" roughness={0.35} metalness={0.7} />
        </mesh>
        {/* Twin Solar Panel Wings */}
        <mesh position={[0, 1.45, 0]}>
          <boxGeometry args={[3.2, 0.05, 0.75]} />
          <meshStandardMaterial
            color="#0284C7"
            emissive="#0369A1"
            emissiveIntensity={0.45}
            roughness={0.2}
            metalness={0.8}
          />
        </mesh>
        <mesh position={[0, -1.45, 0]}>
          <boxGeometry args={[3.2, 0.05, 0.75]} />
          <meshStandardMaterial
            color="#0284C7"
            emissive="#0369A1"
            emissiveIntensity={0.45}
            roughness={0.2}
            metalness={0.8}
          />
        </mesh>
      </group>

      {/* Far background drifting asteroid belt */}
      <group ref={beltRef}>
        {beltRocks.map((rk, i) => (
          <mesh key={i} position={[rk.x, rk.y, rk.z]} rotation={[rk.rot, rk.rot * 0.7, 0]} scale={rk.s}>
            <dodecahedronGeometry args={[1, 0]} />
            <meshStandardMaterial color="#475569" roughness={0.88} metalness={0.14} />
          </mesh>
        ))}
      </group>
    </group>
  );
};

/**
 * Futuristic Illuminated City Skyline for World 8 (Function City).
 */
const CitySkylineRing: React.FC<{ reducedMotion: boolean }> = ({ reducedMotion }) => {
  const towerRef = useRef<THREE.InstancedMesh>(null);
  const trimRef = useRef<THREE.InstancedMesh>(null);
  const trafficRef = useRef<THREE.Group>(null);

  const count = 34;
  const buildings = useMemo(() => {
    const arr: Array<{ x: number; z: number; w: number; h: number; d: number; accent: string }> = [];
    const accents = ['#38BDF8', '#A78BFA', '#F472B6', '#34D399', '#FBBF24'];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 13.5 + (i % 4) * 3.8;
      arr.push({
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        w: 1.5 + (i % 3) * 0.65,
        h: 4.5 + ((i * 7) % 10) * 1.25,
        d: 1.5 + ((i + 1) % 3) * 0.65,
        accent: accents[i % accents.length],
      });
    }
    return arr;
  }, []);

  useEffect(() => {
    if (!towerRef.current || !trimRef.current) return;
    buildings.forEach((b, i) => {
      _dummy.position.set(b.x, b.h / 2 - 4.5, b.z);
      _dummy.scale.set(b.w, b.h, b.d);
      _dummy.rotation.set(0, 0, 0);
      _dummy.updateMatrix();
      towerRef.current!.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(b.x, b.h - 4.5 + 0.1, b.z);
      _dummy.scale.set(b.w * 0.94, 0.16, b.d * 0.94);
      _dummy.updateMatrix();
      trimRef.current!.setMatrixAt(i, _dummy.matrix);
      _color.set(b.accent);
      trimRef.current!.setColorAt(i, _color);
    });
    towerRef.current.instanceMatrix.needsUpdate = true;
    trimRef.current.instanceMatrix.needsUpdate = true;
    if (trimRef.current.instanceColor) trimRef.current.instanceColor.needsUpdate = true;
  }, [buildings]);

  useFrame((_, rawDelta) => {
    if (reducedMotion || !trafficRef.current) return;
    trafficRef.current.rotation.y += Math.min(0.05, rawDelta) * 0.25;
  });

  return (
    <group>
      <instancedMesh ref={towerRef} args={[undefined, undefined, count]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1E293B" roughness={0.35} metalness={0.62} />
      </instancedMesh>
      <instancedMesh ref={trimRef} args={[undefined, undefined, count]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial emissive="#38BDF8" emissiveIntensity={1.25} roughness={0.2} />
      </instancedMesh>
      {/* Distant flying sky-traffic light streaks */}
      <group ref={trafficRef} position={[0, 2.2, 0]}>
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const a = (i / 6) * Math.PI * 2;
          return (
            <mesh key={i} position={[Math.cos(a) * 11, (i % 3) * 1.1, Math.sin(a) * 11]} rotation={[0, -a, 0]}>
              <boxGeometry args={[0.14, 0.08, 1.4]} />
              <meshStandardMaterial
                color={i % 2 === 0 ? '#38BDF8' : '#F472B6'}
                emissive={i % 2 === 0 ? '#38BDF8' : '#F472B6'}
                emissiveIntensity={1.8}
              />
            </mesh>
          );
        })}
      </group>
    </group>
  );
};

/**
 * Complete 360° Living World Environment surrounding every Coding Lab 3D stage.
 * Replaces empty floating-void backgrounds with real terrain, ocean, forests,
 * space planets, canyon mesas, industrial halls, futuristic skylines, and clouds.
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
  const { gl } = useThree();
  const maxAniso = gl.capabilities.getMaxAnisotropy?.() ?? 4;

  const lighthouseBeamRef = useRef<THREE.Group>(null);
  const craneJibRef = useRef<THREE.Group>(null);
  const waterRef = useRef<THREE.Mesh>(null);
  const starMonumentRef = useRef<THREE.Mesh>(null);
  const robotArmRef = useRef<THREE.Group>(null);

  const isSpace = theme.sceneryStyle === 'deep_space' || isFlightStage;

  // Procedural Sky Dome Texture
  const skyTexture = useMemo(() => {
    if (isSpace) {
      return createSkyDomeTexture('#020617', '#0F173A', '#1E1B4B', 'space');
    }
    if (theme.sceneryStyle === 'cyber_lab') {
      return createSkyDomeTexture('#020617', '#0F172A', '#1E293B', 'twilight');
    }
    if (theme.sceneryStyle === 'sky_towers') {
      return createSkyDomeTexture(
        isDark ? '#090D24' : '#312E81',
        isDark ? '#1E1B4B' : '#6366F1',
        isDark ? '#312E81' : '#DDD6FE',
        'twilight'
      );
    }
    if (theme.sceneryStyle === 'canyon_bay') {
      return createSkyDomeTexture(
        isDark ? '#1C0F13' : '#FB923C',
        isDark ? '#3B1E1A' : '#FDBA74',
        isDark ? '#271316' : '#FEF3C7',
        'sky'
      );
    }
    if (theme.sceneryStyle === 'crystal_mosaic') {
      return createSkyDomeTexture(
        isDark ? '#170B2B' : '#C084FC',
        isDark ? '#2E1065' : '#F5D0FE',
        isDark ? '#1E1B4B' : '#FDF4FF',
        'sky'
      );
    }
    if (theme.sceneryStyle === 'forest_canopy' || theme.sceneryStyle === 'emerald_sanctuary') {
      return createSkyDomeTexture(
        isDark ? '#041C1B' : '#38BDF8',
        isDark ? '#0B2F2C' : '#A7F3D0',
        isDark ? '#082221' : '#ECFDF5',
        'sky'
      );
    }
    if (theme.sceneryStyle === 'factory_floor') {
      return createSkyDomeTexture(
        isDark ? '#0B1324' : '#7DD3FC',
        isDark ? '#16223A' : '#E0F2FE',
        isDark ? '#1E293B' : '#F8FAFC',
        'sky'
      );
    }
    // Coastal Meadow & Creator Universe bright sunlit sky
    return createSkyDomeTexture(
      isDark ? '#061026' : '#38BDF8',
      isDark ? '#0F2547' : '#93C5FD',
      isDark ? '#152B4F' : '#E0F2FE',
      isDark ? 'twilight' : 'sky'
    );
  }, [theme.sceneryStyle, isSpace, isDark]);

  // Cached REALISM-inspired paired PBR terrain & water texture sets (albedo + bump + roughness)
  const pbrSets = useMemo(
    () => ({
      grass: getCachedPbrMaps('grass', 18, 18, maxAniso),
      forest: getCachedPbrMaps('forest_floor', 18, 18, maxAniso),
      sandstone: getCachedPbrMaps('sandstone', 14, 14, maxAniso),
      concrete: getCachedPbrMaps('factory_concrete', 14, 14, maxAniso),
      tech: getCachedPbrMaps('tech_deck', 14, 14, maxAniso),
      water: getCachedPbrMaps('water', 16, 16, maxAniso),
      marble: getCachedPbrMaps('marble', 6, 6, maxAniso),
      rock: getCachedPbrMaps('mossy_rock', 6, 6, maxAniso),
    }),
    [maxAniso]
  );

  useFrame((state, rawDelta) => {
    if (reducedMotion) return;
    const dt = Math.min(0.05, rawDelta);
    const t = state.clock.elapsedTime;
    if (lighthouseBeamRef.current) lighthouseBeamRef.current.rotation.y += dt * 0.9;
    if (craneJibRef.current) craneJibRef.current.rotation.y = Math.sin(t * 0.35) * 0.45;
    if (starMonumentRef.current) starMonumentRef.current.rotation.y += dt * 1.1;
    if (robotArmRef.current) robotArmRef.current.rotation.y = Math.sin(t * 1.2) * 0.55;
    if (waterRef.current && pbrSets.water) {
      pbrSets.water.map.offset.x = (t * 0.026) % 1;
      pbrSets.water.map.offset.y = (t * 0.016) % 1;
      pbrSets.water.bumpMap.offset.x = (-t * 0.02) % 1;
      pbrSets.water.bumpMap.offset.y = (t * 0.024) % 1;
    }
  });

  const stageRadius = Math.max(gridWidth, gridHeight) * 0.55 + 1.8;

  return (
    <group>
      {/* 1. Panoramic 360° Rayleigh/Mie Atmospheric Sky / Cosmic Nebula Dome */}
      <mesh scale={[-1, 1, 1]}>
        <sphereGeometry args={[56, 32, 22]} />
        <meshBasicMaterial
          map={skyTexture ?? undefined}
          color={skyTexture ? '#FFFFFF' : theme.skyBg}
          side={THREE.BackSide}
          depthWrite={false}
          fog={false}
        />
      </mesh>

      {/* 2. DEEP SPACE (World 3 & Flight stages): Planets, Nebula, Stars, Orbital Station — NO floor slab */}
      {isSpace && <DeepSpaceEnvironment3D reducedMotion={reducedMotion} />}

      {/* 3. COASTAL MEADOW (World 1: Explorer's Launchpad) */}
      {!isSpace && theme.sceneryStyle === 'coastal_meadow' && (
        <group>
          {/* Vast Photorealistic Caustic Reflective Ocean stretching to horizon */}
          <mesh ref={waterRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.25, 0]} receiveShadow>
            <circleGeometry args={[54, 56]} />
            <meshPhysicalMaterial
              map={pbrSets.water?.map}
              bumpMap={pbrSets.water?.bumpMap}
              bumpScale={0.04}
              roughnessMap={pbrSets.water?.roughnessMap}
              color="#0EA5E9"
              roughness={0.09}
              metalness={0.14}
              clearcoat={1.0}
              clearcoatRoughness={0.05}
            />
          </mesh>
          {/* Soft coastal sandy shoreline apron under the playable green island */}
          <mesh position={[0, -0.92, 0]} receiveShadow>
            <cylinderGeometry args={[stageRadius + 2.4, stageRadius + 3.9, 0.72, 32]} />
            <meshStandardMaterial
              map={pbrSets.sandstone?.map}
              bumpMap={pbrSets.sandstone?.bumpMap}
              bumpScale={0.025}
              color="#FDE68A"
              roughness={0.86}
            />
          </mesh>
          {/* Sculpted grassy rolling island rim surrounding the play trail */}
          <mesh position={[0, -0.42, 0]} receiveShadow>
            <cylinderGeometry args={[stageRadius + 1.5, stageRadius + 2.2, 0.64, 32]} />
            <meshStandardMaterial
              map={pbrSets.grass?.map}
              bumpMap={pbrSets.grass?.bumpMap}
              bumpScale={0.03}
              roughnessMap={pbrSets.grass?.roughnessMap}
              color="#9AE682"
              roughness={0.84}
            />
          </mesh>

          {/* Distant Emerald Coastal Hill Islands */}
          {[
            { x: -14, z: -13, r: 6.5, h: 3.4 },
            { x: 15, z: -12, r: 7.2, h: 4.1 },
            { x: -16, z: 9, r: 5.2, h: 2.6 },
            { x: 14, z: 12, r: 5.8, h: 2.9 },
          ].map((hill, idx) => (
            <group key={idx} position={[hill.x, -1.2, hill.z]}>
              <mesh position={[0, hill.h * 0.35, 0]}>
                <cylinderGeometry args={[hill.r * 0.55, hill.r, hill.h, 14]} />
                <meshStandardMaterial color="#4ADE80" roughness={0.82} />
              </mesh>
              <mesh position={[0, 0.25, 0]}>
                <cylinderGeometry args={[hill.r * 0.96, hill.r * 1.12, 0.5, 14]} />
                <meshStandardMaterial color="#FCD34D" roughness={0.88} />
              </mesh>
            </group>
          ))}

          {/* Iconic Red-and-White Coastal Lighthouse on back-right island */}
          <group position={[12.8, 1.35, -10.8]}>
            <mesh position={[0, 1.4, 0]} castShadow>
              <cylinderGeometry args={[0.58, 0.85, 2.8, 16]} />
              <meshStandardMaterial color="#F8FAFC" roughness={0.5} />
            </mesh>
            <mesh position={[0, 1.1, 0]}>
              <cylinderGeometry args={[0.72, 0.78, 0.65, 16]} />
              <meshStandardMaterial color="#DC2626" roughness={0.5} />
            </mesh>
            <mesh position={[0, 2.2, 0]}>
              <cylinderGeometry args={[0.61, 0.67, 0.55, 16]} />
              <meshStandardMaterial color="#DC2626" roughness={0.5} />
            </mesh>
            <mesh position={[0, 3.05, 0]}>
              <cylinderGeometry args={[0.52, 0.52, 0.55, 14]} />
              <meshStandardMaterial color="#FEF08A" emissive="#FACC15" emissiveIntensity={1.6} />
            </mesh>
            <mesh position={[0, 3.58, 0]}>
              <coneGeometry args={[0.66, 0.65, 14]} />
              <meshStandardMaterial color="#B91C1C" roughness={0.45} />
            </mesh>
            <group ref={lighthouseBeamRef} position={[0, 3.05, 0]}>
              <mesh position={[2.2, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
                <coneGeometry args={[0.7, 4.2, 12, 1, true]} />
                <meshBasicMaterial
                  color="#FEF08A"
                  transparent
                  opacity={0.18}
                  side={THREE.DoubleSide}
                  depthWrite={false}
                />
              </mesh>
            </group>
          </group>

          <SurroundingTreeRing
            radiusMin={stageRadius + 0.7}
            radiusMax={stageRadius + 1.4}
            count={16}
            foliageA="#22C55E"
            foliageB="#15803D"
            baseY={-0.18}
            scaleBoost={0.72}
          />
          <DriftingClouds3D count={10} tint={isDark ? '#334155' : '#FFFFFF'} reducedMotion={reducedMotion} />
        </group>
      )}

      {/* 4. FOREST CANOPY (World 2: Skybound Rescue) */}
      {!isSpace && theme.sceneryStyle === 'forest_canopy' && (
        <group>
          {/* Endless lush mossy forest valley */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.32, 0]} receiveShadow>
            <circleGeometry args={[54, 48]} />
            <meshStandardMaterial
              map={pbrSets.forest?.map}
              bumpMap={pbrSets.forest?.bumpMap}
              bumpScale={0.032}
              roughnessMap={pbrSets.forest?.roughnessMap}
              color="#6EE7B7"
              roughness={0.86}
            />
          </mesh>
          {/* Distant misty forested mountain peaks */}
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            const r = 24 + (i % 3) * 4;
            const h = 6 + (i % 4) * 2.5;
            return (
              <mesh key={i} position={[Math.cos(a) * r, h * 0.4 - 0.5, Math.sin(a) * r]}>
                <coneGeometry args={[5.5 + (i % 3) * 1.4, h, 9]} />
                <meshStandardMaterial
                  map={pbrSets.rock?.map}
                  bumpMap={pbrSets.rock?.bumpMap}
                  bumpScale={0.04}
                  color={i % 2 === 0 ? '#15803D' : '#0F766E'}
                  roughness={0.92}
                />
              </mesh>
            );
          })}
          {/* Dense Ring of Towering Ancient Trees framing the sanctuary glade */}
          <SurroundingTreeRing
            radiusMin={stageRadius + 1.2}
            radiusMax={stageRadius + 9.5}
            count={34}
            foliageA="#16A34A"
            foliageB="#059669"
            trunkColor="#5C3A21"
            baseY={-0.32}
            scaleBoost={1.25}
          />
          <AmbientFireflies3D color="#FDE047" count={32} reducedMotion={reducedMotion} />
          <DriftingClouds3D count={9} tint="#ECFDF5" altitude={11} reducedMotion={reducedMotion} />
        </group>
      )}

      {/* 5. CRYSTAL MOSAIC (World 4: Pattern Planet) */}
      {!isSpace && theme.sceneryStyle === 'crystal_mosaic' && (
        <group>
          {/* Dreamy cloud-sea mist floor below the floating marble amphitheater */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -3.5, 0]}>
            <circleGeometry args={[54, 40]} />
            <meshStandardMaterial color="#F5D0FE" roughness={0.95} />
          </mesh>
          {/* Sculpted veined Carrara marble temple base under the mosaic plaza */}
          <mesh position={[0, -0.58, 0]} receiveShadow>
            <cylinderGeometry args={[stageRadius + 1.6, stageRadius + 0.9, 0.85, 42]} />
            <meshPhysicalMaterial
              map={pbrSets.marble?.map}
              bumpMap={pbrSets.marble?.bumpMap}
              bumpScale={0.012}
              color="#FAF5FF"
              roughness={0.18}
              metalness={0.08}
              clearcoat={0.75}
              clearcoatRoughness={0.12}
            />
          </mesh>
          <mesh position={[0, -0.14, 0]}>
            <torusGeometry args={[stageRadius + 1.55, 0.08, 12, 52]} />
            <meshPhysicalMaterial color="#F59E0B" roughness={0.2} metalness={0.85} clearcoat={0.6} />
          </mesh>
          {/* Towering Refractive Faceted Crystal Spires surrounding the sanctuary */}
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            const r = stageRadius + 4.5 + (i % 3) * 2.5;
            const h = 3.2 + (i % 4) * 1.4;
            const hex = ['#EC4899', '#A855F7', '#38BDF8', '#F472B6'][i % 4];
            return (
              <group key={i} position={[Math.cos(a) * r, -1.2 + (i % 3) * 0.6, Math.sin(a) * r]}>
                <mesh rotation={[0, i * 0.5, (i % 2 === 0 ? 1 : -1) * 0.1]}>
                  <octahedronGeometry args={[h * 0.45, 0]} />
                  <meshPhysicalMaterial
                    color={hex}
                    emissive={hex}
                    emissiveIntensity={0.32}
                    roughness={0.08}
                    metalness={0.16}
                    clearcoat={1.0}
                    clearcoatRoughness={0.04}
                  />
                </mesh>
              </group>
            );
          })}
          <DriftingClouds3D count={10} tint="#FDF4FF" altitude={8.5} reducedMotion={reducedMotion} />
        </group>
      )}

      {/* 6. CANYON BAY (World 5: Builder's Bay) */}
      {!isSpace && (theme.sceneryStyle === 'canyon_bay' || isConstructionStage) && (
        <group>
          {/* Sparkling Turquoise Canyon River deep in the gorge */}
          <mesh ref={waterRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.85, 0]} receiveShadow>
            <planeGeometry args={[100, 100]} />
            <meshPhysicalMaterial
              map={pbrSets.water?.map}
              bumpMap={pbrSets.water?.bumpMap}
              bumpScale={0.04}
              roughnessMap={pbrSets.water?.roughnessMap}
              color="#0284C7"
              roughness={0.09}
              metalness={0.14}
              clearcoat={1.0}
              clearcoatRoughness={0.05}
            />
          </mesh>
          {/* Massive Red-Rock Terracotta Canyon Plateaus flanking left & right of the river gorge */}
          <mesh position={[-stageRadius - 10.5, -0.95, 0]} receiveShadow>
            <boxGeometry args={[20, 2.3, 60]} />
            <meshStandardMaterial
              map={pbrSets.sandstone?.map}
              bumpMap={pbrSets.sandstone?.bumpMap}
              bumpScale={0.045}
              roughnessMap={pbrSets.sandstone?.roughnessMap}
              color="#D97706"
              roughness={0.86}
            />
          </mesh>
          <mesh position={[stageRadius + 10.5, -0.95, 0]} receiveShadow>
            <boxGeometry args={[20, 2.3, 60]} />
            <meshStandardMaterial
              map={pbrSets.sandstone?.map}
              bumpMap={pbrSets.sandstone?.bumpMap}
              bumpScale={0.045}
              roughnessMap={pbrSets.sandstone?.roughnessMap}
              color="#D97706"
              roughness={0.86}
            />
          </mesh>
          {/* Towering Layered Terracotta Mesas on the horizon */}
          {[
            { x: -16, z: -16, r: 6.5, h: 6.2 },
            { x: 15, z: -18, r: 7.4, h: 7.4 },
            { x: 0, z: -23, r: 8.2, h: 5.5 },
            { x: -20, z: 6, r: 5.8, h: 4.8 },
            { x: 20, z: 8, r: 6.1, h: 5.2 },
          ].map((m, idx) => (
            <group key={idx} position={[m.x, -1.8, m.z]}>
              <mesh position={[0, m.h * 0.5, 0]}>
                <cylinderGeometry args={[m.r * 0.7, m.r, m.h, 10]} />
                <meshStandardMaterial
                  map={pbrSets.sandstone?.map}
                  bumpMap={pbrSets.sandstone?.bumpMap}
                  bumpScale={0.045}
                  color={idx % 2 === 0 ? '#B45309' : '#C2410C'}
                  roughness={0.88}
                />
              </mesh>
              <mesh position={[0, m.h + 0.25, 0]}>
                <cylinderGeometry args={[m.r * 0.66, m.r * 0.72, 0.5, 10]} />
                <meshStandardMaterial
                  map={pbrSets.sandstone?.map}
                  bumpMap={pbrSets.sandstone?.bumpMap}
                  bumpScale={0.03}
                  color="#F59E0B"
                  roughness={0.82}
                />
              </mesh>
            </group>
          ))}
          {/* Animated Tall Yellow Construction Tower Crane overlooking the canyon */}
          <group position={[stageRadius + 3.2, 0.2, -4.5]}>
            <mesh position={[0, 3.6, 0]} castShadow>
              <boxGeometry args={[0.55, 7.2, 0.55]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.42} metalness={0.45} />
            </mesh>
            <group ref={craneJibRef} position={[0, 7.1, 0]}>
              <mesh position={[-2.4, 0, 0]} castShadow>
                <boxGeometry args={[7.8, 0.42, 0.48]} />
                <meshStandardMaterial color="#FACC15" roughness={0.38} metalness={0.45} />
              </mesh>
              <mesh position={[2.2, 0.1, 0]}>
                <boxGeometry args={[1.1, 0.7, 0.8]} />
                <meshStandardMaterial color="#475569" roughness={0.6} />
              </mesh>
              <mesh position={[-5.2, -1.6, 0]}>
                <cylinderGeometry args={[0.03, 0.03, 3.2, 6]} />
                <meshStandardMaterial color="#1E293B" metalness={0.7} />
              </mesh>
            </group>
          </group>
          <DriftingClouds3D count={8} tint="#FFF7ED" altitude={11} reducedMotion={reducedMotion} />
        </group>
      )}

      {/* 7. EMERALD SANCTUARY (World 6: Logic Wilds) */}
      {!isSpace && theme.sceneryStyle === 'emerald_sanctuary' && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.35, 0]} receiveShadow>
            <circleGeometry args={[54, 48]} />
            <meshStandardMaterial
              map={pbrSets.forest?.map}
              bumpMap={pbrSets.forest?.bumpMap}
              bumpScale={0.03}
              roughnessMap={pbrSets.forest?.roughnessMap}
              color="#4FD1C5"
              roughness={0.84}
            />
          </mesh>
          {/* Ancient Mossy Monolith Pillars with Glowing Cyan Rune Rings */}
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i / 8) * Math.PI * 2 + 0.35;
            const r = stageRadius + 3.6;
            return (
              <group key={i} position={[Math.cos(a) * r, -0.35, Math.sin(a) * r]} rotation={[0, -a, 0]}>
                <mesh position={[0, 1.8, 0]} castShadow>
                  <boxGeometry args={[0.95, 3.6, 0.95]} />
                  <meshStandardMaterial
                    map={pbrSets.rock?.map}
                    bumpMap={pbrSets.rock?.bumpMap}
                    bumpScale={0.035}
                    color="#475569"
                    roughness={0.86}
                  />
                </mesh>
                <mesh position={[0, 2.3, 0]}>
                  <boxGeometry args={[1.02, 0.22, 1.02]} />
                  <meshStandardMaterial color="#2DD4BF" emissive="#14B8A6" emissiveIntensity={1.5} />
                </mesh>
              </group>
            );
          })}
          <SurroundingTreeRing
            radiusMin={stageRadius + 4.5}
            radiusMax={stageRadius + 13}
            count={28}
            foliageA="#059669"
            foliageB="#0D9488"
            baseY={-0.35}
            scaleBoost={1.2}
          />
          <AmbientFireflies3D color="#5EEAD4" count={34} reducedMotion={reducedMotion} />
        </group>
      )}

      {/* 8. FACTORY FLOOR (World 7: Factory Frontier) */}
      {!isSpace && theme.sceneryStyle === 'factory_floor' && (
        <group>
          {/* Continuous Bright Industrial Polished Concrete Hall Floor */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.18, 0]} receiveShadow>
            <planeGeometry args={[100, 100]} />
            <meshPhysicalMaterial
              map={pbrSets.concrete?.map}
              bumpMap={pbrSets.concrete?.bumpMap}
              bumpScale={0.02}
              roughnessMap={pbrSets.concrete?.roughnessMap}
              color={isDark ? '#64748B' : '#E2E8F0'}
              roughness={0.44}
              metalness={0.2}
              clearcoat={0.25}
            />
          </mesh>
          {/* Yellow safety bay border frame around the assembly workcell */}
          <mesh position={[0, -0.16, -stageRadius - 0.8]}>
            <boxGeometry args={[stageRadius * 2.4, 0.03, 0.25]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.4} />
          </mesh>
          <mesh position={[0, -0.16, stageRadius + 0.8]}>
            <boxGeometry args={[stageRadius * 2.4, 0.03, 0.25]} />
            <meshStandardMaterial color="#F59E0B" roughness={0.4} />
          </mesh>
          {/* Structural Overhead Steel Gantry Columns & Beams */}
          {[-9, 0, 9].map((xPos, i) => (
            <group key={i} position={[xPos, 0, -7.5]}>
              <mesh position={[0, 3.6, 0]} castShadow>
                <boxGeometry args={[0.55, 7.6, 0.55]} />
                <meshStandardMaterial color="#334155" roughness={0.38} metalness={0.72} />
              </mesh>
              <mesh position={[0, 7.2, 7.5]}>
                <boxGeometry args={[0.42, 0.55, 16]} />
                <meshStandardMaterial color="#F59E0B" roughness={0.38} metalness={0.5} />
              </mesh>
            </group>
          ))}
          {/* Background Warehouse Cargo Racks & Articulated Robotic Arm */}
          {[-7, 7].map((rx, idx) => (
            <group key={idx} position={[rx, -0.18, -6.2]}>
              <mesh position={[0, 1.1, 0]}>
                <boxGeometry args={[3.4, 0.14, 1.3]} />
                <meshStandardMaterial color="#475569" roughness={0.5} metalness={0.6} />
              </mesh>
              <mesh position={[-0.8, 1.6, 0]}>
                <boxGeometry args={[0.85, 0.85, 0.85]} />
                <meshStandardMaterial color="#0284C7" roughness={0.4} />
              </mesh>
              <mesh position={[0.6, 1.6, 0]}>
                <boxGeometry args={[0.85, 0.85, 0.85]} />
                <meshStandardMaterial color="#F59E0B" roughness={0.4} />
              </mesh>
            </group>
          ))}
          <group ref={robotArmRef} position={[-6.5, -0.18, 4.8]}>
            <mesh position={[0, 0.45, 0]}>
              <cylinderGeometry args={[0.6, 0.72, 0.9, 14]} />
              <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.65} />
            </mesh>
            <mesh position={[0, 1.6, 0.35]} rotation={[0.35, 0, 0]}>
              <boxGeometry args={[0.32, 1.8, 0.32]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.32} metalness={0.42} />
            </mesh>
          </group>
        </group>
      )}

      {/* 9. SKY TOWERS (World 8: Function City) */}
      {!isSpace && theme.sceneryStyle === 'sky_towers' && (
        <group>
          {/* Vast lower metropolis haze plane */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -4.4, 0]}>
            <circleGeometry args={[54, 40]} />
            <meshStandardMaterial color="#0F172A" roughness={0.6} metalness={0.3} />
          </mesh>
          {/* Elevated futuristic sky-plaza pedestal */}
          <mesh position={[0, -0.52, 0]} receiveShadow>
            <cylinderGeometry args={[stageRadius + 1.8, stageRadius + 1.2, 0.72, 36]} />
            <meshPhysicalMaterial
              map={pbrSets.tech?.map}
              bumpMap={pbrSets.tech?.bumpMap}
              bumpScale={0.015}
              roughnessMap={pbrSets.tech?.roughnessMap}
              color="#334155"
              roughness={0.32}
              metalness={0.6}
              clearcoat={0.35}
            />
          </mesh>
          <mesh position={[0, -0.14, 0]}>
            <torusGeometry args={[stageRadius + 1.75, 0.06, 10, 48]} />
            <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.4} />
          </mesh>
          <CitySkylineRing reducedMotion={reducedMotion} />
        </group>
      )}

      {/* 10. CYBER LAB (World 9: Debugging District) */}
      {!isSpace && theme.sceneryStyle === 'cyber_lab' && (
        <group>
          {/* Continuous Dark Anodized Diagnostic Hangar Floor */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.22, 0]} receiveShadow>
            <circleGeometry args={[54, 48]} />
            <meshPhysicalMaterial
              map={pbrSets.tech?.map}
              bumpMap={pbrSets.tech?.bumpMap}
              bumpScale={0.015}
              roughnessMap={pbrSets.tech?.roughnessMap}
              color="#1E293B"
              roughness={0.34}
              metalness={0.58}
              clearcoat={0.35}
            />
          </mesh>
          {/* Concentric Holographic Telemetry Rings */}
          {[stageRadius + 1.8, stageRadius + 4.5, stageRadius + 8].map((rad, i) => (
            <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.19, 0]}>
              <ringGeometry args={[rad, rad + 0.09, 48]} />
              <meshBasicMaterial
                color={i % 2 === 0 ? '#FB923C' : '#38BDF8'}
                transparent
                opacity={0.35}
              />
            </mesh>
          ))}
          {/* Surrounding Diagnostic Server Monolith Towers */}
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i / 8) * Math.PI * 2 + 0.4;
            const r = stageRadius + 6.2;
            return (
              <group key={i} position={[Math.cos(a) * r, -0.22, Math.sin(a) * r]} rotation={[0, -a, 0]}>
                <mesh position={[0, 2.8, 0]}>
                  <boxGeometry args={[1.4, 5.6, 1.1]} />
                  <meshStandardMaterial color="#0F172A" roughness={0.32} metalness={0.7} />
                </mesh>
                <mesh position={[0, 2.8, 0.58]}>
                  <boxGeometry args={[0.18, 4.4, 0.05]} />
                  <meshStandardMaterial
                    color={i % 2 === 0 ? '#FB923C' : '#38BDF8'}
                    emissive={i % 2 === 0 ? '#F97316' : '#0EA5E9'}
                    emissiveIntensity={1.6}
                  />
                </mesh>
              </group>
            );
          })}
        </group>
      )}

      {/* 11. CREATOR ARENA (World 10: Creator Universe) */}
      {!isSpace && theme.sceneryStyle === 'creator_arena' && (
        <group>
          {/* Sparkling sky-ocean far below */}
          <mesh ref={waterRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, -2.6, 0]}>
            <circleGeometry args={[54, 48]} />
            <meshPhysicalMaterial
              map={pbrSets.water?.map}
              bumpMap={pbrSets.water?.bumpMap}
              bumpScale={0.04}
              color="#38BDF8"
              roughness={0.09}
              metalness={0.14}
              clearcoat={1.0}
              clearcoatRoughness={0.05}
            />
          </mesh>
          {/* Lush floating park island base */}
          <mesh position={[0, -0.46, 0]} receiveShadow>
            <cylinderGeometry args={[stageRadius + 1.8, stageRadius + 1.1, 0.78, 36]} />
            <meshStandardMaterial
              map={pbrSets.grass?.map}
              bumpMap={pbrSets.grass?.bumpMap}
              bumpScale={0.03}
              color="#6EE787"
              roughness={0.82}
            />
          </mesh>
          <mesh position={[0, -1.15, 0]}>
            <coneGeometry args={[stageRadius + 1.1, 1.2, 24]} />
            <meshStandardMaterial
              map={pbrSets.rock?.map}
              bumpMap={pbrSets.rock?.bumpMap}
              bumpScale={0.035}
              color="#B45309"
              roughness={0.9}
            />
          </mesh>
          {/* Festive Golden Star Monument Arch on the horizon */}
          <group position={[0, 0.2, -stageRadius - 3.6]}>
            <mesh position={[-3.2, 1.8, 0]}>
              <cylinderGeometry args={[0.32, 0.38, 3.6, 12]} />
              <meshStandardMaterial color="#F43F5E" roughness={0.35} />
            </mesh>
            <mesh position={[3.2, 1.8, 0]}>
              <cylinderGeometry args={[0.32, 0.38, 3.6, 12]} />
              <meshStandardMaterial color="#F43F5E" roughness={0.35} />
            </mesh>
            <mesh position={[0, 3.6, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.28, 0.28, 6.8, 12]} />
              <meshStandardMaterial color="#F59E0B" roughness={0.3} metalness={0.4} />
            </mesh>
            <mesh ref={starMonumentRef} position={[0, 4.7, 0]}>
              <octahedronGeometry args={[0.92, 0]} />
              <meshStandardMaterial
                color="#FACC15"
                emissive="#F59E0B"
                emissiveIntensity={0.85}
                roughness={0.18}
                metalness={0.65}
              />
            </mesh>
          </group>
          <SurroundingTreeRing
            radiusMin={stageRadius + 0.6}
            radiusMax={stageRadius + 1.3}
            count={14}
            foliageA="#22C55E"
            foliageB="#10B981"
            baseY={-0.12}
            scaleBoost={0.7}
          />
          <DriftingClouds3D count={12} tint="#FFFFFF" altitude={9} reducedMotion={reducedMotion} />
        </group>
      )}
    </group>
  );
};
