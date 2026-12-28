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
import { getCachedPbrMaps, getContactShadowTexture } from './three/proceduralTextures';
import {
  CODING_LAB_COMPANIONS,
  CompanionAvatarBadge,
  type CompanionEmotionReaction,
  type CompanionReactionMotion,
  getCompanionById,
  getCompanionEmotionReaction,
  resolveLevelCompanionRestriction,
} from './companions';
import { gameAudio } from './proceduralAudio';
import { probeWebGLCapability, registerPrimary3DScene } from '../../../utils/webglManager';

function detectSoftwareOrUnsupportedWebGL(): { supported: boolean; software: boolean } {
  const cap = probeWebGLCapability();
  return { supported: cap.supported, software: cap.software };
}

const ShowcaseStudioEnv: React.FC = () => {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const rt = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = rt.texture;
    return () => {
      scene.environment = null;
      rt.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);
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

  const pedestalPbr = useMemo(() => getCachedPbrMaps('marble', 2, 2, 4), []);
  const metalPbr = useMemo(() => getCachedPbrMaps('brushed_metal', 2, 1, 4), []);
  const contactShadowTex = useMemo(() => getContactShadowTexture(), []);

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
      // Balanced framing scale so every companion (tall rockets, wide drones, mechs) fits completely at one glance
      const heroBaseScale =
        heroId === 'star_rocket'
          ? 1.06
          : heroId === 'hover_drone' || heroId === 'prism_drone'
            ? 1.12
            : heroId === 'builder_mech'
              ? 1.14
              : 1.18;
      let s = heroBaseScale * (0.86 + 0.14 * p);
      let bob = reducedMotion ? 0 : Math.sin(t * 2.1) * 0.032;
      let rotY = 0;
      let rotZ = 0;

      if (!reducedMotion && reaction) {
        const age = (Date.now() - reaction.triggeredAt) / 1000;
        if (age >= 0 && age < 1.35) {
          const rp = age / 1.35;
          const env = Math.sin(rp * Math.PI);
          if (reaction.motion === 'hop' || reaction.motion === 'cheer' || reaction.motion === 'boost') {
            bob += Math.abs(Math.sin(rp * Math.PI * 2)) * 0.24 * env;
            s *= 1 + 0.05 * env;
          } else if (reaction.motion === 'spin') {
            rotY = rp * Math.PI * 2;
            bob += 0.11 * env;
          } else if (reaction.motion === 'wiggle' || reaction.motion === 'beep') {
            rotZ = Math.sin(age * 24) * 0.18 * env;
            bob += 0.06 * env;
          } else if (reaction.motion === 'tilt') {
            rotZ = 0.16 * env;
          } else if (reaction.motion === 'wave' || reaction.motion === 'salute') {
            bob += 0.07 * env;
          }
        }
      }

      characterWrapRef.current.scale.set(s, s, s);
      const baseLift =
        heroId === 'star_rocket'
          ? -0.04
          : heroId === 'prism_drone' || heroId === 'hover_drone'
            ? -0.14
            : heroId === 'sky_bird'
              ? -0.2
              : -0.24;
      characterWrapRef.current.position.y = baseLift + bob;
      characterWrapRef.current.rotation.y = rotY;
      characterWrapRef.current.rotation.z = rotZ;
    }
  });

  return (
    <group position={[0, -0.34, 0]}>
      {/* Photorealistic Veined Marble & Brushed Metal Display Pedestal */}
      <mesh position={[0, -0.38, 0]} receiveShadow>
        <cylinderGeometry args={[0.92, 1.04, 0.18, 56]} />
        <meshPhysicalMaterial
          color={isDark ? '#1E293B' : '#FFFFFF'}
          map={isDark ? metalPbr?.map : pedestalPbr?.map}
          bumpMap={isDark ? metalPbr?.bumpMap : pedestalPbr?.bumpMap}
          bumpScale={0.008}
          roughnessMap={isDark ? metalPbr?.roughnessMap : pedestalPbr?.roughnessMap}
          roughness={isDark ? 0.34 : 0.2}
          metalness={isDark ? 0.42 : 0.08}
          clearcoat={0.68}
          clearcoatRoughness={0.14}
        />
      </mesh>
      {/* Brushed Anodized Accent Trim Ring */}
      <mesh position={[0, -0.292, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.9, 0.026, 18, 56]} />
        <meshPhysicalMaterial
          color={pedestalColor}
          bumpMap={metalPbr?.bumpMap}
          bumpScale={0.004}
          roughness={0.22}
          metalness={0.65}
          clearcoat={0.7}
        />
      </mesh>
      {/* Soft Radial Contact Shadow Disc */}
      <mesh position={[0, -0.285, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.38, 1.38]} />
        <meshBasicMaterial
          map={contactShadowTex ?? undefined}
          color="#0F172A"
          transparent
          opacity={isDark ? 0.72 : 0.45}
          depthWrite={false}
        />
      </mesh>

      {/* Active Photorealistic 3D Companion */}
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
  /** When true, renders the 3D companion openly with zero surrounding box/border/background */
  frameless?: boolean;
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
  frameless = false,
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
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);
  const [emotionCycles, setEmotionCycles] = useState<Record<string, number>>({});
  const [activeEmotion, setActiveEmotion] = useState<CompanionEmotionReaction | null>(null);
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

  const webglStatus = useMemo(() => detectSoftwareOrUnsupportedWebGL(), []);

  useEffect(() => {
    if (!webglStatus.supported) return;
    return registerPrimary3DScene(`character-carousel-3d-${variant}`);
  }, [webglStatus.supported, variant]);

  const currentCompanion = CODING_LAB_COMPANIONS[viewedIndex] || CODING_LAB_COMPANIONS[0];
  const isCurrentAllowed = restriction.allowedHeroes.includes(currentCompanion.id);
  const isCurrentlyEquipped = effectiveActiveHero === currentCompanion.id;
  const isRequiredForLevel =
    restriction.restricted && restriction.requiredHero === currentCompanion.id;

  const triggerCharacterReaction = () => {
    const nextIdx = emotionCycles[currentCompanion.id] || 0;
    const nextEmotion = getCompanionEmotionReaction(currentCompanion.id, nextIdx);
    setEmotionCycles((prev) => ({ ...prev, [currentCompanion.id]: nextIdx + 1 }));
    setActiveEmotion(nextEmotion);
    setReaction({ motion: nextEmotion.motion, triggeredAt: Date.now() });
    gameAudio.play('collect');
    if (emotionTimerRef.current) window.clearTimeout(emotionTimerRef.current);
    emotionTimerRef.current = window.setTimeout(() => {
      setActiveEmotion(null);
      setReaction(null);
    }, 2400);
  };

  const handlePrev = () => {
    setConfirmMessage(null);
    setActiveEmotion(null);
    setReaction(null);
    setViewedIndex((i) => (i - 1 + CODING_LAB_COMPANIONS.length) % CODING_LAB_COMPANIONS.length);
  };

  const handleNext = () => {
    setConfirmMessage(null);
    setActiveEmotion(null);
    setReaction(null);
    setViewedIndex((i) => (i + 1) % CODING_LAB_COMPANIONS.length);
  };

  const handleConfirmSelection = () => {
    if (!isCurrentAllowed) return;
    onSelectHero(currentCompanion.id);
    setConfirmMessage(`${currentCompanion.name} is now your active Coding Companion!`);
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

      {/* Clean Single 3D Companion Stage (Frameless open-air mode on Overview, soft backdrop in Modal) */}
      <div
        className={
          frameless
            ? 'relative overflow-visible transition-colors'
            : `relative rounded-3xl overflow-hidden border transition-colors ${
                isDark ? 'border-slate-800/90' : 'border-white/70 shadow-sm'
              }`
        }
        style={
          frameless
            ? undefined
            : {
                background: `radial-gradient(circle at 50% 34%, ${bgTop} 0%, ${bgBottom} 100%)`,
              }
        }
      >
        {/* Stage Height — Tap character for 3D reaction animation, drag to rotate */}
        <div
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
          {webglStatus.supported ? (
            <Canvas
              shadows={!webglStatus.software}
              dpr={webglStatus.software ? 1 : [1, 2]}
              camera={{ position: [0, 0.72, 4.35], fov: 33 }}
              gl={{
                antialias: !webglStatus.software,
                alpha: true,
                toneMapping: THREE.ACESFilmicToneMapping,
                toneMappingExposure: 1.08,
                outputColorSpace: THREE.SRGBColorSpace,
              }}
            >
              <ShowcaseStudioEnv />
              <hemisphereLight args={['#F0F9FF', '#CBD5E1', isDark ? 0.55 : 0.92]} />
              <directionalLight
                position={[3.8, 6.2, 4.4]}
                intensity={1.75}
                color="#FFF7ED"
                castShadow={!webglStatus.software}
                shadow-mapSize={[1024, 1024]}
                shadow-bias={-0.0004}
                shadow-normalBias={0.02}
              />
              <directionalLight position={[-3.8, 2.8, -3.4]} intensity={0.72} color="#BAE6FD" />
              <directionalLight position={[0.4, 3.2, -4.5]} intensity={0.5} color="#E0F2FE" />

              <CompanionTurntableStage
                heroId={currentCompanion.id}
                pedestalColor={currentCompanion.pedestalColor}
                isDark={isDark}
                reducedMotion={reducedMotion}
                reaction={reaction}
              />

              <OrbitControls
                target={[0, 0.04, 0]}
                enablePan={false}
                enableDamping
                dampingFactor={0.08}
                minDistance={3.1}
                maxDistance={5.8}
                minPolarAngle={Math.PI / 3.6}
                maxPolarAngle={Math.PI / 1.92}
                autoRotate={autoRotate && !reducedMotion}
                autoRotateSpeed={1.2}
              />
            </Canvas>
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
            className={`text-xl sm:text-2xl font-extrabold tracking-tight ${
              frameless
                ? 'text-white'
                : isDark
                  ? 'text-white drop-shadow-xs'
                  : 'text-slate-900 drop-shadow-xs'
            }`}
            style={
              frameless
                ? { textShadow: '0 2px 10px rgba(10, 24, 68, 0.7), 0 1px 2px rgba(10, 24, 68, 0.8)' }
                : undefined
            }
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
