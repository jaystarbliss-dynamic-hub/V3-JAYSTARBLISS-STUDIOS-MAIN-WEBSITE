import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Lock,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  CodingLabLevelDefinition,
  HeroStyleId,
} from '../../../../api/_lib/coding-lab-game/types';
import { CompanionModel3D } from './three/CharacterRig3D';
import {
  CODING_LAB_COMPANIONS,
  CompanionAvatarBadge,
  type CompanionReactionMotion,
  getCompanionById,
  getCompanionEmotionReaction,
  resolveLevelCompanionRestriction,
} from './companions';
import { gameAudio } from './proceduralAudio';
import {
  getWebGLCapabilities,
  invalidateWebGLCapabilitiesCache,
  registerPrimary3DScene,
  releaseR3FContext,
} from '../../../utils/webglManager';

class CarouselWebGLBoundary extends React.Component<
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

const ShowcaseStudioEnv: React.FC<{ isSoftwareGl: boolean }> = ({ isSoftwareGl }) => {
  const { gl, scene } = useThree();
  useEffect(() => {
    if (isSoftwareGl) {
      scene.environment = null;
      return;
    }
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const rt = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    scene.environment = rt.texture;
    return () => {
      scene.environment = null;
      rt.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, isSoftwareGl]);
  return null;
};

/**
 * Smooth animated turntable stage for the active 3D companion.
 * Scales smoothly in when switching characters so carousel navigation feels fluid and alive.
 */
const CompanionTurntableStage: React.FC<{
  heroId: HeroStyleId;
  pedestalColor: string;
  isDark: boolean;
  reducedMotion: boolean;
  reaction: { motion: CompanionReactionMotion; triggeredAt: number } | null;
}> = ({ heroId, pedestalColor, isDark, reducedMotion, reaction }) => {
  const characterWrapRef = useRef<THREE.Group>(null);
  const transitionRef = useRef(0);

  useEffect(() => {
    transitionRef.current = reducedMotion ? 1 : 0;
  }, [heroId, reducedMotion]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const t = state.clock.elapsedTime;
    if (transitionRef.current < 1) {
      transitionRef.current = Math.min(1, transitionRef.current + dt * 4.5);
    }
    const p = 1 - Math.pow(1 - transitionRef.current, 3);
    if (characterWrapRef.current) {
      let s = 1.65 * (0.82 + 0.18 * p);
      let bob = reducedMotion ? 0 : Math.sin(t * 2.2) * 0.045;
      let rotY = 0;
      let rotZ = 0;

      if (!reducedMotion && reaction) {
        const age = (Date.now() - reaction.triggeredAt) / 1000;
        if (age >= 0 && age < 1.35) {
          const rp = age / 1.35;
          const env = Math.sin(rp * Math.PI);
          if (reaction.motion === 'hop' || reaction.motion === 'cheer' || reaction.motion === 'boost') {
            bob += Math.abs(Math.sin(rp * Math.PI * 2)) * 0.34 * env;
            s *= 1 + 0.08 * env;
          } else if (reaction.motion === 'spin') {
            rotY = rp * Math.PI * 2;
            bob += 0.15 * env;
          } else if (reaction.motion === 'wiggle' || reaction.motion === 'beep') {
            rotZ = Math.sin(age * 24) * 0.22 * env;
            bob += 0.08 * env;
          } else if (reaction.motion === 'tilt') {
            rotZ = 0.2 * env;
          } else if (reaction.motion === 'wave' || reaction.motion === 'salute') {
            bob += 0.1 * env;
          }
        }
      }

      characterWrapRef.current.scale.set(s, s, s);
      const baseLift =
        heroId === 'star_rocket'
          ? 0.25
          : heroId === 'prism_drone' || heroId === 'hover_drone' || heroId === 'sky_bird'
            ? 0.2
            : 0.1;
      characterWrapRef.current.position.y = baseLift + bob;
      characterWrapRef.current.rotation.y = rotY;
      characterWrapRef.current.rotation.z = rotZ;
    }
  });

  return (
    <group position={[0, -0.35, 0]}>
      {/* Smooth Rounded Display Pedestal */}
      <mesh position={[0, -0.46, 0]} receiveShadow>
        <cylinderGeometry args={[1.05, 1.18, 0.22, 48]} />
        <meshStandardMaterial
          color={isDark ? '#1E293B' : '#FFFFFF'}
          roughness={0.36}
          metalness={0.14}
        />
      </mesh>
      {/* Subtle Coloured Trim Ring */}
      <mesh position={[0, -0.355, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.02, 0.032, 16, 48]} />
        <meshStandardMaterial
          color={pedestalColor}
          roughness={0.28}
          metalness={0.26}
        />
      </mesh>
      {/* Soft Ground Contact Shadow Disc */}
      <mesh position={[0, -0.34, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.64, 36]} />
        <meshBasicMaterial color="#0F172A" transparent opacity={isDark ? 0.36 : 0.14} />
      </mesh>

      {/* Active 3D Companion */}
      <group ref={characterWrapRef}>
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

export interface CharacterCarousel3DProps {
  selectedHero: HeroStyleId;
  onSelectHero: (hero: HeroStyleId) => void;
  /** Optional active level — automatically enforces & communicates mandatory companions */
  level?: CodingLabLevelDefinition | null;
  isDark?: boolean;
  /** Compact variant used inside the Character Selection Modal vs Home Hub */
  variant?: 'hub' | 'modal';
  /** Optional callback fired right after the student confirms selection */
  onAfterSelect?: (hero: HeroStyleId) => void;
}

/**
 * Unified 3D Coding Companion Carousel.
 * Renders one prominent interactive 3D companion at a time on a scenic stage pedestal
 * with drag-to-rotate, slow turntable rotation, smooth transitions, and full level restriction enforcement.
 */
export const CharacterCarousel3D: React.FC<CharacterCarousel3DProps> = ({
  selectedHero,
  onSelectHero,
  level = null,
  isDark = false,
  variant = 'hub',
  onAfterSelect,
}) => {
  const restriction = useMemo(() => resolveLevelCompanionRestriction(level), [level]);
  const effectiveActiveHero: HeroStyleId =
    restriction.restricted && restriction.requiredHero ? restriction.requiredHero : selectedHero;

  const initialIdx = useMemo(() => {
    const idx = CODING_LAB_COMPANIONS.findIndex((c) => c.id === effectiveActiveHero);
    return idx >= 0 ? idx : 0;
  }, [effectiveActiveHero]);

  const [viewedIndex, setViewedIndex] = useState<number>(initialIdx);
  const autoRotate = true;
  const [emotionCycles, setEmotionCycles] = useState<Record<string, number>>({});
  const [reaction, setReaction] = useState<{
    motion: CompanionReactionMotion;
    triggeredAt: number;
  } | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const emotionTimerRef = useRef<number | null>(null);

  // Sync viewed index when the restricted level or externally persisted hero changes
  useEffect(() => {
    const idx = CODING_LAB_COMPANIONS.findIndex((c) => c.id === effectiveActiveHero);
    if (idx >= 0) setViewedIndex(idx);
  }, [effectiveActiveHero]);

  useEffect(() => {
    return () => {
      if (emotionTimerRef.current) window.clearTimeout(emotionTimerRef.current);
    };
  }, []);

  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    []
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);
  const [webglCaps, setWebglCaps] = useState(() => getWebGLCapabilities());
  const [contextLost, setContextLost] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState(0);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const glCleanupRef = useRef<(() => void) | null>(null);

  const scheduleRecovery = React.useCallback(() => {
    invalidateWebGLCapabilitiesCache();
    setContextLost(true);
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (retryCountRef.current >= 3) return;
    const delayMs = 700 + retryCountRef.current * 700;
    retryCountRef.current += 1;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      const nextCaps = getWebGLCapabilities(true);
      setWebglCaps(nextCaps);
      if (nextCaps.supported) {
        setContextLost(false);
        setRecoveryKey((k) => k + 1);
      }
    }, delayMs);
  }, []);

  useEffect(() => {
    const el = stageRef.current;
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
    if (!inView || !webglCaps.supported || contextLost) return;
    return registerPrimary3DScene();
  }, [inView, webglCaps.supported, contextLost]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && (contextLost || !webglCaps.supported)) {
        retryCountRef.current = 0;
        const nextCaps = getWebGLCapabilities(true);
        setWebglCaps(nextCaps);
        if (nextCaps.supported) {
          setContextLost(false);
          setRecoveryKey((k) => k + 1);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [contextLost, webglCaps.supported]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      glCleanupRef.current?.();
      glCleanupRef.current = null;
    };
  }, []);

  const currentCompanion = CODING_LAB_COMPANIONS[viewedIndex] || CODING_LAB_COMPANIONS[0];
  const isCurrentAllowed = restriction.allowedHeroes.includes(currentCompanion.id);
  const isCurrentlyEquipped = effectiveActiveHero === currentCompanion.id;
  const isRequiredForLevel =
    restriction.restricted && restriction.requiredHero === currentCompanion.id;

  const triggerCharacterReaction = () => {
    const nextIdx = emotionCycles[currentCompanion.id] || 0;
    const nextEmotion = getCompanionEmotionReaction(currentCompanion.id, nextIdx);
    setEmotionCycles((prev) => ({ ...prev, [currentCompanion.id]: nextIdx + 1 }));
    setReaction({ motion: nextEmotion.motion, triggeredAt: Date.now() });
    gameAudio.play('collect');
    if (emotionTimerRef.current) window.clearTimeout(emotionTimerRef.current);
    emotionTimerRef.current = window.setTimeout(() => {
      setReaction(null);
    }, 2400);
  };

  const handlePrev = () => {
    setReaction(null);
    setViewedIndex((i) => (i - 1 + CODING_LAB_COMPANIONS.length) % CODING_LAB_COMPANIONS.length);
  };

  const handleNext = () => {
    setReaction(null);
    setViewedIndex((i) => (i + 1) % CODING_LAB_COMPANIONS.length);
  };

  const handleConfirmSelection = () => {
    if (!isCurrentAllowed) return;
    onSelectHero(currentCompanion.id);
    triggerCharacterReaction();
    onAfterSelect?.(currentCompanion.id);
  };

  const [bgTop, bgBottom] = isDark
    ? currentCompanion.stageBackdropDark
    : currentCompanion.stageBackdropLight;

  const isModal = variant === 'modal';

  return (
    <div className={`space-y-4 ${isModal ? '' : ''}`}>
      {/* Mandatory Level Companion Restriction Notice */}
      {restriction.restricted && restriction.reason && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 flex items-start gap-3 text-xs sm:text-sm ${
            isDark
              ? 'bg-indigo-950/55 border-indigo-800/70 text-indigo-100'
              : 'bg-indigo-50 border-indigo-200 text-indigo-950'
          }`}
        >
          <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-extrabold">
              Required Mission Companion:{' '}
              {restriction.requiredHero ? getCompanionById(restriction.requiredHero).name : ''}
            </div>
            <p className="text-xs leading-relaxed opacity-90">{restriction.reason}</p>
          </div>
        </div>
      )}

      {/* Clean Single 3D Companion Stage (Name inside viewer, zero emotion text box, zero Tap/Drag buttons, zero icon strip) */}
      <div
        className={`relative rounded-3xl overflow-hidden border transition-colors ${
          isDark ? 'border-slate-800/90' : 'border-white/70 shadow-sm'
        }`}
        style={{
          background: `radial-gradient(circle at 50% 34%, ${bgTop} 0%, ${bgBottom} 100%)`,
        }}
      >
        {/* Stage Height — Tap character for 3D reaction animation, drag to rotate */}
        <div
          ref={stageRef}
          className={`${isModal ? 'h-[300px] sm:h-[360px]' : 'h-[310px] sm:h-[370px]'} cursor-pointer`}
          onPointerDown={(e) => {
            pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            if (!pointerDownPosRef.current) return;
            const dx = e.clientX - pointerDownPosRef.current.x;
            const dy = e.clientY - pointerDownPosRef.current.y;
            pointerDownPosRef.current = null;
            if (Math.hypot(dx, dy) < 8) {
              triggerCharacterReaction();
            }
          }}
        >
          {webglCaps.supported && !contextLost ? (
            <CarouselWebGLBoundary
              key={recoveryKey}
              onError={scheduleRecovery}
              fallback={
                <button
                  type="button"
                  onClick={triggerCharacterReaction}
                  className="w-full h-full flex items-center justify-center p-6 cursor-pointer"
                  aria-label={currentCompanion.name}
                >
                  <CompanionAvatarBadge
                    heroId={currentCompanion.id}
                    size="lg"
                    className={`scale-150 transition-transform ${reaction ? '-translate-y-2' : ''}`}
                  />
                </button>
              }
            >
              <Canvas
                frameloop={inView ? 'always' : 'demand'}
                shadows={!webglCaps.isSoftwareGl}
                dpr={webglCaps.isSoftwareGl ? 1 : [1, 1.75]}
                camera={{ position: [0, 0.65, 3.25], fov: 36 }}
                gl={{
                  antialias: !webglCaps.isSoftwareGl,
                  alpha: true,
                  powerPreference: 'default',
                  failIfMajorPerformanceCaveat: false,
                }}
                onCreated={({ gl }) => {
                  glCleanupRef.current?.();
                  retryCountRef.current = 0;
                  const canvas = gl.domElement;
                  const onLost = (e: Event) => {
                    e.preventDefault();
                    scheduleRecovery();
                  };
                  const onRestored = () => {
                    retryCountRef.current = 0;
                    setContextLost(false);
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
                <ShowcaseStudioEnv isSoftwareGl={webglCaps.isSoftwareGl} />
                <ambientLight intensity={isDark ? 0.55 : 0.72} />
                <hemisphereLight args={['#F0F9FF', '#CBD5E1', isDark ? 0.55 : 0.85]} />
                <directionalLight
                  position={[3.5, 5.5, 4]}
                  intensity={1.35}
                  castShadow={!webglCaps.isSoftwareGl}
                  shadow-mapSize={[512, 512]}
                />
                <directionalLight position={[-3.5, 2.2, -3]} intensity={0.45} color="#BAE6FD" />

                <CompanionTurntableStage
                  heroId={currentCompanion.id}
                  pedestalColor={currentCompanion.pedestalColor}
                  isDark={isDark}
                  reducedMotion={reducedMotion}
                  reaction={reaction}
                />

                <OrbitControls
                  enablePan={false}
                  enableDamping
                  dampingFactor={0.08}
                  minDistance={2.35}
                  maxDistance={4.35}
                  minPolarAngle={Math.PI / 3.4}
                  maxPolarAngle={Math.PI / 1.92}
                  autoRotate={autoRotate && !reducedMotion && inView}
                  autoRotateSpeed={1.25}
                />
              </Canvas>
            </CarouselWebGLBoundary>
          ) : (
            <button
              type="button"
              onClick={triggerCharacterReaction}
              className="w-full h-full flex items-center justify-center p-6 cursor-pointer"
              aria-label={currentCompanion.name}
            >
              <CompanionAvatarBadge
                heroId={currentCompanion.id}
                size="lg"
                className={`scale-150 transition-transform ${reaction ? '-translate-y-2' : ''}`}
              />
            </button>
          )}
        </div>

        {/* Left / Right Carousel Arrows */}
        <button
          type="button"
          onClick={handlePrev}
          aria-label="Previous companion"
          className={`absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center shadow-md transition-all cursor-pointer active:scale-95 ${
            isDark
              ? 'bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700'
              : 'bg-white/95 hover:bg-white text-slate-800 border border-slate-200'
          }`}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={handleNext}
          aria-label="Next companion"
          className={`absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center shadow-md transition-all cursor-pointer active:scale-95 ${
            isDark
              ? 'bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700'
              : 'bg-white/95 hover:bg-white text-slate-800 border border-slate-200'
          }`}
        >
          <ChevronRight className="w-5 h-5" />
        </button>

        {/* Subtle Top-Left Status Tag (Zero green / zero yellow) */}
        <div className="absolute top-3.5 left-3.5 flex items-center gap-2 pointer-events-none">
          {isRequiredForLevel ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold bg-rose-600 text-white shadow-xs">
              <ShieldCheck className="w-3 h-3" />
              <span>Mission Required</span>
            </span>
          ) : isCurrentlyEquipped ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold bg-sky-600 text-white shadow-xs">
              <Check className="w-3 h-3" />
              <span>Selected</span>
            </span>
          ) : !isCurrentAllowed ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold bg-slate-700/90 text-slate-100 shadow-xs">
              <Lock className="w-3 h-3" />
              <span>Locked</span>
            </span>
          ) : null}
        </div>

        {/* Companion Name Directly Inside the 3D Viewer (+ Select CTA only when viewing a different companion) */}
        <div className="pointer-events-none absolute bottom-3.5 inset-x-4 flex flex-wrap items-center justify-between gap-3">
          <h3
            className={`text-xl sm:text-2xl font-extrabold tracking-tight drop-shadow-xs ${
              isDark ? 'text-white' : 'text-slate-900'
            }`}
          >
            {currentCompanion.name}
          </h3>

          {!isCurrentlyEquipped && isCurrentAllowed && (
            <button
              type="button"
              onClick={handleConfirmSelection}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs sm:text-sm font-extrabold shadow-md transition-all cursor-pointer active:scale-95"
            >
              <span>Select</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface CharacterSelectionModalProps {
  open: boolean;
  onClose: () => void;
  selectedHero: HeroStyleId;
  onSelectHero: (hero: HeroStyleId) => void;
  level?: CodingLabLevelDefinition | null;
  isDark?: boolean;
}

/**
 * Dedicated 3D Character Selection Modal opened from the Profile Dropdown ("Change Character").
 * Supports Escape close, backdrop click close, keyboard navigation, and level companion restrictions.
 */
export const CharacterSelectionModal: React.FC<CharacterSelectionModalProps> = ({
  open,
  onClose,
  selectedHero,
  onSelectHero,
  level = null,
  isDark = false,
}) => {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => closeBtnRef.current?.focus(), 40);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jb-character-modal-title"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full max-w-4xl max-h-[92dvh] overflow-y-auto rounded-3xl border shadow-2xl ${
          isDark
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Clean Game-Style Header */}
        <div
          className={`flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b ${
            isDark ? 'border-slate-800' : 'border-slate-200/80'
          }`}
        >
          <div>
            <h2
              id="jb-character-modal-title"
              className="text-base sm:text-lg font-extrabold tracking-tight"
            >
              Choose Your Coding Companion
            </h2>
            <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Inspect companions in 3D, drag to rotate, and pick your partner for coding adventures.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close character selector"
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shared 3D Carousel Body */}
        <div className="p-5 sm:p-6">
          <CharacterCarousel3D
            selectedHero={selectedHero}
            onSelectHero={onSelectHero}
            level={level}
            isDark={isDark}
            variant="modal"
          />
        </div>
      </div>
    </div>
  );
};
