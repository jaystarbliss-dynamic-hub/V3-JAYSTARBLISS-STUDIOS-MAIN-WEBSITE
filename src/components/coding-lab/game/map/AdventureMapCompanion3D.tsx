import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { HeroStyleId } from '../../../../../api/_lib/coding-lab-game/types';
import { CompanionModel3D } from '../three/CharacterRig3D';
import {
  CompanionAvatarBadge,
  type CompanionEmotionReaction,
  type CompanionReactionMotion,
  getCompanionById,
  getCompanionEmotionReaction,
} from '../companions';
import { gameAudio } from '../proceduralAudio';
import {
  getWebGLCapabilities,
  invalidateWebGLCapabilitiesCache,
  registerPrimary3DScene,
  releaseR3FContext,
} from '../../../../utils/webglManager';

class BeaconWebGLBoundary extends React.Component<
  { fallback: React.ReactNode; onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; onError: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

const StudioEnvSetup: React.FC<{ isSoftwareGl: boolean }> = ({ isSoftwareGl }) => {
  const { gl, scene } = useThree();
  useEffect(() => {
    if (isSoftwareGl) {
      scene.environment = null;
      return;
    }
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    scene.environment = envTarget.texture;
    return () => {
      scene.environment = null;
      envTarget.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, isSoftwareGl]);
  return null;
};

const BeaconRig: React.FC<{
  heroId: HeroStyleId;
  accentHex: string;
  reducedMotion: boolean;
  reaction: { motion: CompanionReactionMotion; triggeredAt: number } | null;
}> = ({ heroId, accentHex, reducedMotion, reaction }) => {
  const groupRef = useRef<THREE.Group>(null);
  const pedestalMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: accentHex,
        roughness: 0.32,
        metalness: 0.18,
      }),
    [accentHex]
  );

  useEffect(() => () => pedestalMat.dispose(), [pedestalMat]);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    if (reducedMotion) {
      groupRef.current.position.y = 0.08;
      groupRef.current.rotation.y = 0.35;
      groupRef.current.rotation.z = 0;
      return;
    }
    const t = clock.getElapsedTime();
    let y = 0.08 + Math.sin(t * 2.4) * 0.07;
    let rotY = Math.sin(t * 1.1) * 0.42 + 0.25;
    let rotZ = 0;
    let scaleBoost = 1;

    if (reaction) {
      const age = (Date.now() - reaction.triggeredAt) / 1000;
      if (age >= 0 && age < 1.35) {
        const p = age / 1.35;
        const env = Math.sin(p * Math.PI);
        if (reaction.motion === 'hop' || reaction.motion === 'cheer' || reaction.motion === 'boost') {
          y += Math.abs(Math.sin(p * Math.PI * 2)) * 0.34 * env;
          scaleBoost = 1 + 0.09 * env;
        } else if (reaction.motion === 'spin') {
          rotY += p * Math.PI * 2;
          y += 0.14 * env;
        } else if (reaction.motion === 'wiggle' || reaction.motion === 'beep') {
          rotZ = Math.sin(age * 24) * 0.24 * env;
          y += 0.08 * env;
        } else if (reaction.motion === 'tilt') {
          rotZ = 0.22 * env;
        } else if (reaction.motion === 'wave' || reaction.motion === 'salute') {
          y += 0.12 * env;
          rotY = 0.15;
        }
      }
    }

    groupRef.current.position.y = y;
    groupRef.current.rotation.y = rotY;
    groupRef.current.rotation.z = rotZ;
    groupRef.current.scale.setScalar(0.86 * scaleBoost);
  });

  return (
    <group position={[0, -0.45, 0]}>
      {/* Soft rounded floating pedestal disc */}
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <cylinderGeometry args={[0.56, 0.64, 0.1, 32]} />
        <primitive object={pedestalMat} attach="material" />
      </mesh>
      <mesh position={[0, 0.095, 0]}>
        <torusGeometry args={[0.54, 0.028, 16, 40]} />
        <meshStandardMaterial color="#ffffff" roughness={0.22} metalness={0.12} />
      </mesh>

      {/* Live 3D Companion */}
      <group ref={groupRef} scale={0.86}>
        <CompanionModel3D
          heroStyle={heroId}
          reducedMotion={reducedMotion}
          showcase
          reaction={reaction}
        />
      </group>
    </group>
  );
};

interface AdventureMapCompanion3DProps {
  heroId: HeroStyleId;
  accentHex?: string;
  size?: number;
  className?: string;
  interactive?: boolean;
}

/**
 * Clickable, expressive 3D companion beacon anchored at the student's current active
 * level node on the Level Map. Tapping triggers unique per-character emotional animations
 * and a playful speech bubble without accidentally launching a level.
 */
export const AdventureMapCompanion3D: React.FC<AdventureMapCompanion3DProps> = ({
  heroId,
  accentHex,
  size = 82,
  className = '',
  interactive = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);
  const [webglCaps, setWebglCaps] = useState(() => getWebGLCapabilities());
  const [webglFailed, setWebglFailed] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [cycleIndex, setCycleIndex] = useState(0);
  const [activeEmotion, setActiveEmotion] = useState<CompanionEmotionReaction | null>(null);
  const [reaction, setReaction] = useState<{
    motion: CompanionReactionMotion;
    triggeredAt: number;
  } | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const glCleanupRef = useRef<(() => void) | null>(null);

  const isSoftGl = webglCaps.isSoftwareGl;
  const companion = getCompanionById(heroId);
  const effectiveAccent = accentHex || companion.accentHex;

  const scheduleRecovery = React.useCallback(() => {
    invalidateWebGLCapabilitiesCache();
    setWebglFailed(true);
    glCleanupRef.current?.();
    glCleanupRef.current = null;
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (retryCountRef.current >= 3) return;
    const delayMs = 800 + retryCountRef.current * 800;
    retryCountRef.current += 1;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      const nextCaps = getWebGLCapabilities(true);
      setWebglCaps(nextCaps);
      if (nextCaps.supported) {
        setWebglFailed(false);
        setRecoveryKey((k) => k + 1);
      }
    }, delayMs);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || !webglCaps.supported || webglFailed) return;
    return registerPrimary3DScene();
  }, [inView, webglCaps.supported, webglFailed]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && (webglFailed || !webglCaps.supported)) {
        retryCountRef.current = 0;
        const nextCaps = getWebGLCapabilities(true);
        setWebglCaps(nextCaps);
        if (nextCaps.supported) {
          setWebglFailed(false);
          setRecoveryKey((k) => k + 1);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [webglFailed, webglCaps.supported]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      glCleanupRef.current?.();
      glCleanupRef.current = null;
    };
  }, []);

  const triggerReaction = (e: React.MouseEvent | React.KeyboardEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    const nextReaction = getCompanionEmotionReaction(heroId, cycleIndex);
    setCycleIndex((prev) => prev + 1);
    setActiveEmotion(nextReaction);
    setReaction({ motion: nextReaction.motion, triggeredAt: Date.now() });
    gameAudio.play('collect');

    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setActiveEmotion(null);
      setReaction(null);
    }, 2400);
  };

  const fallbackBadge = (
    <div
      className={`flex items-center justify-center rounded-full shadow-md border-2 border-white/90 transition-transform ${
        activeEmotion ? '-translate-y-1.5 scale-110' : ''
      }`}
      style={{ width: size, height: size }}
    >
      <CompanionAvatarBadge heroId={heroId} size="lg" />
    </div>
  );

  return (
    <div
      ref={containerRef}
      className={`relative select-none ${interactive ? 'pointer-events-auto' : 'pointer-events-none'} ${className}`}
      style={{ width: size, height: size }}
    >
      <button
        type="button"
        onClick={triggerReaction}
        aria-label={`Tap ${companion.name}`}
        title={companion.name}
        className={`w-full h-full rounded-full flex items-center justify-center transition-transform focus-visible:outline-2 focus-visible:outline-sky-500 ${
          interactive ? 'cursor-pointer hover:scale-108 active:scale-95' : ''
        }`}
      >
        {webglFailed || !webglCaps.supported ? (
          fallbackBadge
        ) : (
          <div className="w-full h-full pointer-events-none">
            <BeaconWebGLBoundary
              key={recoveryKey}
              onError={scheduleRecovery}
              fallback={fallbackBadge}
            >
              <Canvas
                frameloop={inView ? 'always' : 'demand'}
                dpr={isSoftGl ? 1 : [1, 1.5]}
                gl={{
                  antialias: !isSoftGl,
                  alpha: true,
                  powerPreference: 'default',
                  failIfMajorPerformanceCaveat: false,
                }}
                camera={{ position: [0, 0.85, 2.35], fov: 36 }}
                onCreated={({ gl }) => {
                  glCleanupRef.current?.();
                  retryCountRef.current = 0;
                  gl.outputColorSpace = THREE.SRGBColorSpace;
                  gl.toneMapping = THREE.ACESFilmicToneMapping;
                  gl.toneMappingExposure = 1.08;
                  const canvas = gl.domElement;
                  const onLost = (e: Event) => {
                    e.preventDefault();
                    scheduleRecovery();
                  };
                  const onRestored = () => {
                    retryCountRef.current = 0;
                    setWebglFailed(false);
                  };
                  canvas.addEventListener('webglcontextlost', onLost, false);
                  canvas.addEventListener('webglcontextrestored', onRestored, false);
                  glCleanupRef.current = () => {
                    canvas.removeEventListener('webglcontextlost', onLost);
                    canvas.removeEventListener('webglcontextrestored', onRestored);
                    releaseR3FContext(gl);
                  };
                }}
              >
                <StudioEnvSetup isSoftwareGl={isSoftGl} />
                <hemisphereLight args={['#e0f2fe', '#334155', 0.95]} />
                <directionalLight position={[3, 5, 4]} intensity={1.35} color="#fff7ed" />
                <directionalLight position={[-3, 2, -2]} intensity={0.45} color="#bae6fd" />
                <BeaconRig
                  heroId={heroId}
                  accentHex={effectiveAccent}
                  reducedMotion={reducedMotion}
                  reaction={reaction}
                />
              </Canvas>
            </BeaconWebGLBoundary>
          </div>
        )}
      </button>
    </div>
  );
};
