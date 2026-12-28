import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  ChevronUp,
  Compass,
  Flag,
  Gamepad2,
  Home,
  Lock,
  Play,
  Trophy,
  X,
} from 'lucide-react';
import {
  ARCADE_GAME_BY_ID,
  getArcadeBonusStageForMilestone,
  type ArcadeBonusStageDefinition,
} from '../../../../api/_lib/coding-lab-game/arcade';
import type {
  CodingLabLevelDefinition,
  CodingLabWorldDefinition,
  HeroStyleId,
} from '../../../../api/_lib/coding-lab-game/types';
import {
  getContinuousGlobalLevelNumber,
  getLevelUnlockRequirementMessage,
  getWorldUnlockRequirementMessage,
  isLevelSequentiallyUnlocked,
  isWorldUnlockedForStudent,
  resolveCurrentAdventureLevel,
  type WorldProgressionStats,
} from '../../../../api/_lib/coding-lab-game/progression';
import {
  buildSmoothVerticalCatmullRomPath,
  computeVariedMapPointOffset,
  type ContinuousMapNode,
  type ContinuousWorldBand,
  type MapCompanionCameo,
  resolveFeatureTagForStep,
  resolveMilestoneForLevel,
  WORLD_PATH_ARCHETYPES,
} from './map/adventureMapGeometry';
import {
  AdventureMapMotionStyles,
  getUnifiedUniverseGradient,
  getWorldBiomePalette,
  LevelMapStartHorizonSVG,
  WorldBiomeScenerySVG,
} from './map/adventureMapBiomes';
import { AdventureMapCompanion3D } from './map/AdventureMapCompanion3D';
import {
  CompanionAvatarBadge,
  getCompanionById,
  getCompanionEmotionReaction,
} from './companions';
import { gameAudio } from './proceduralAudio';

export interface ContinuousAdventureMapProps {
  worlds: CodingLabWorldDefinition[];
  allLevels: CodingLabLevelDefinition[];
  completedLevelIds: string[];
  levelBestStars: Record<string, number>;
  unlockedWorlds: number[];
  worldStats: Record<number, WorldProgressionStats>;
  selectedHero: HeroStyleId;
  focusWorldNumber?: number | null;
  isVerifiedAdmin?: boolean;
  isGuest: boolean;
  guestTrialMaxLevels: number;
  isDark: boolean;
  onStartLevel: (level: CodingLabLevelDefinition) => void;
  onOpenGuestGate?: (level: CodingLabLevelDefinition) => void;
  onChangeHeroClick?: () => void;
  onOpenBonusStage?: (stage: ArcadeBonusStageDefinition) => void;
  onGoHome?: () => void;
}

const WORLD_CAMEO_HERO: Record<number, HeroStyleId> = {
  1: 'explorer_bot',
  2: 'sky_bird',
  3: 'star_rocket',
  4: 'prism_drone',
  5: 'builder_mech',
  6: 'autonomous_rover',
  7: 'factory_bot',
  8: 'hover_drone',
  9: 'arcade_hero',
  10: 'arcade_hero',
};

/**
 * Miniature sculpted Globe icon matching the floating World/Level HUD pill.
 */
const HudGlobeBadge: React.FC<{ size?: number }> = ({ size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" className="shrink-0 drop-shadow-sm" aria-hidden="true">
    <defs>
      <radialGradient id="jb-hud-globe-sea" cx="35%" cy="28%" r="72%">
        <stop offset="0%" stopColor="#7DD3FC" />
        <stop offset="55%" stopColor="#1D8FE1" />
        <stop offset="100%" stopColor="#0E4A9E" />
      </radialGradient>
      <linearGradient id="jb-hud-globe-land" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#A3E635" />
        <stop offset="100%" stopColor="#4D9E2F" />
      </linearGradient>
    </defs>
    <circle cx="20" cy="20" r="17.5" fill="url(#jb-hud-globe-sea)" stroke="#BAE6FD" strokeWidth="1.5" />
    {/* Continents */}
    <path
      d="M11 11 C15 8, 22 9, 23 14 C23 17, 18 18, 17 21 C16 24, 19 27, 16 31 C12 29, 9 23, 10 17 Z"
      fill="url(#jb-hud-globe-land)"
    />
    <path
      d="M25 14 C29 13, 33 17, 32 23 C31 27, 27 29, 25 26 C23 23, 24 18, 25 14 Z"
      fill="url(#jb-hud-globe-land)"
    />
    {/* Specular highlight */}
    <ellipse cx="14.5" cy="12" rx="6.5" ry="3.2" transform="rotate(-24 14.5 12)" fill="#FFFFFF" opacity="0.34" />
  </svg>
);

/**
 * Sculpted 3D golden Star emblem for the Bottom-Left Progress HUD pill (icon only — zero yellow text!).
 */
const HudProgressStarIcon: React.FC<{ size?: number }> = ({ size = 28 }) => (
  <svg width={size} height={size} viewBox="0 0 36 36" className="shrink-0 drop-shadow-sm" aria-hidden="true">
    <defs>
      <linearGradient id="jb-hud-star-grad" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0%" stopColor="#FEF08A" />
        <stop offset="48%" stopColor="#FACC15" />
        <stop offset="100%" stopColor="#EA580C" />
      </linearGradient>
    </defs>
    <path
      d="M18 3.2 L22.4 12.1 L32.2 13.5 L25.1 20.4 L26.8 30.2 L18 25.5 L9.2 30.2 L10.9 20.4 L3.8 13.5 L13.6 12.1 Z"
      fill="url(#jb-hud-star-grad)"
      stroke="#FFF7ED"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <path
      d="M18 6.4 L20.9 12.6 L14.5 13.4 Z"
      fill="#FFFFFF"
      opacity="0.45"
    />
  </svg>
);

/**
 * Exact 3D-Pedestal Level Mark traced from the visual reference:
 * - Warm ground contact shadow on the sandstone road
 * - Two-tiered sculpted metallic silver-slate pedestal base with a recessed dark-navy 3-star slot bar
 * - Three 5-point stars inside the pedestal front tray (unearned = recessed dark slate; earned = glossy 3D gold)
 * - Glossy cobalt/azure 3D dome disc perched on top with frosted luminous cyan rim, white top glint & bold white number
 * - Completed state: floating glossy white teardrop map-pin with sky-blue checkmark circle directly above
 * - Current active state: luminous azure halo + crisp white number
 * - Locked / Upcoming state: frosted metallic slate-indigo dome disc with crisp lock badge
 */
const LevelPedestalMark: React.FC<{
  node: ContinuousMapNode;
  isCompact: boolean;
  isCelebrating: boolean;
  onClick: () => void;
}> = React.memo(({ node, isCompact, isCelebrating, onClick }) => {
  const isMilestone = Boolean(node.milestone);
  const isWorldFinale = node.milestone?.kind === 'world_finale';
  const isLocked = node.status === 'locked' || node.status === 'upcoming';
  const isActive = node.isCurrent;
  const isCompleted = node.isDone;
  const isPlayableBlue = isActive || isCompleted || node.isUnlocked;

  // Dimensions scaled cleanly for mobile vs desktop
  const scale = isCompact
    ? isWorldFinale
      ? 0.96
      : isMilestone || isActive
        ? 0.88
        : 0.78
    : isWorldFinale
      ? 1.18
      : isMilestone || isActive
        ? 1.08
        : 0.96;

  const svgWidth = Math.round(112 * scale);
  const svgHeight = Math.round(96 * scale);
  const uid = `lm-${node.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const numberFontSize =
    node.globalNumber >= 1000 ? 19 : node.globalNumber >= 100 ? 22 : 27;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Level ${node.globalNumber}${node.level ? `: ${node.level.title}` : ''}, ${node.status}`}
      className={`group relative flex flex-col items-center justify-center cursor-pointer transition-transform duration-200 hover:scale-108 active:scale-96 focus-visible:outline-2 focus-visible:outline-sky-300 ${
        isCelebrating ? 'scale-115' : ''
      }`}
      style={{ width: svgWidth, height: svgHeight }}
    >
      {/* Floating Glossy White Teardrop Check-Pin above Completed Levels (Exact match to Level 1 in reference!) */}
      {isCompleted && !isActive && (
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 z-20 transition-transform duration-300 group-hover:-translate-y-1"
          style={{ top: isCompact ? -28 : -34 }}
          aria-hidden="true"
        >
          <svg
            width={isCompact ? 34 : 42}
            height={isCompact ? 42 : 52}
            viewBox="0 0 44 54"
            className="drop-shadow-[0_6px_10px_rgba(15,23,42,0.32)]"
          >
            <defs>
              <linearGradient id={`${uid}-pin`} x1="0" y1="0" x2="0.4" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="72%" stopColor="#F1F5F9" />
                <stop offset="100%" stopColor="#CBD5E1" />
              </linearGradient>
              <radialGradient id={`${uid}-pin-dot`} cx="35%" cy="30%" r="70%">
                <stop offset="0%" stopColor="#60C8FF" />
                <stop offset="100%" stopColor="#1D7BF2" />
              </radialGradient>
            </defs>
            {/* Teardrop white body */}
            <path
              d="M22 3 C11.5 3, 3.5 11, 3.5 21.5 C3.5 34.5, 19.2 48.5, 21.1 50.6 C21.6 51.1, 22.4 51.1, 22.9 50.6 C24.8 48.5, 40.5 34.5, 40.5 21.5 C40.5 11, 32.5 3, 22 3 Z"
              fill={`url(#${uid}-pin)`}
              stroke="#FFFFFF"
              strokeWidth="1.5"
            />
            {/* Vibrant sky-blue inner circle */}
            <circle cx="22" cy="21" r="12.2" fill={`url(#${uid}-pin-dot)`} />
            {/* Crisp white checkmark */}
            <path
              d="M16.2 21.2 L20.1 25.1 L28.2 16.8"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="3.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      )}

      {/* Floating Glossy Red Location Pin above Current Active Level */}
      {isActive && (
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 z-20 transition-transform duration-300 group-hover:-translate-y-1"
          style={{ top: isCompact ? -30 : -38 }}
          aria-hidden="true"
        >
          <svg
            width={isCompact ? 34 : 44}
            height={isCompact ? 42 : 54}
            viewBox="0 0 44 54"
            className="drop-shadow-[0_6px_12px_rgba(185,28,28,0.48)]"
          >
            <defs>
              <linearGradient id={`${uid}-active-pin`} x1="0" y1="0" x2="0.4" y2="1">
                <stop offset="0%" stopColor="#F87171" />
                <stop offset="48%" stopColor="#DC2626" />
                <stop offset="100%" stopColor="#991B1B" />
              </linearGradient>
              <radialGradient id={`${uid}-active-dot`} cx="35%" cy="30%" r="70%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#FEE2E2" />
              </radialGradient>
            </defs>
            {/* Sculpted crimson teardrop pin body matching completed pins */}
            <path
              d="M22 3 C11.5 3, 3.5 11, 3.5 21.5 C3.5 34.5, 19.2 48.5, 21.1 50.6 C21.6 51.1, 22.4 51.1, 22.9 50.6 C24.8 48.5, 40.5 34.5, 40.5 21.5 C40.5 11, 32.5 3, 22 3 Z"
              fill={`url(#${uid}-active-pin)`}
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
            {/* Crisp white inner location beacon */}
            <circle cx="22" cy="21" r="8.2" fill={`url(#${uid}-active-dot)`} />
            <circle cx="22" cy="21" r="3.4" fill="#DC2626" />
          </svg>
        </div>
      )}

      {/* Radiant Pulsing Outer Aura for Current Active Level */}
      {isActive && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1 top-0 bottom-2 rounded-full animate-pulse"
          style={{
            background:
              'radial-gradient(circle, rgba(96,213,255,0.58) 0%, rgba(37,99,235,0.22) 55%, rgba(37,99,235,0) 76%)',
            filter: 'blur(4px)',
          }}
        />
      )}

      {/* Sculpted 3D Pedestal + Radiant Cobalt Disc SVG */}
      <svg
        width={svgWidth}
        height={svgHeight}
        viewBox="0 0 116 98"
        className="overflow-visible"
      >
        <defs>
          {/* Metallic silver-slate pedestal gradients */}
          <linearGradient id={`${uid}-ped-rim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F8FAFC" />
            <stop offset="35%" stopColor="#CBD5E1" />
            <stop offset="75%" stopColor="#7E90A8" />
            <stop offset="100%" stopColor="#475569" />
          </linearGradient>
          <linearGradient id={`${uid}-ped-top`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#F1F5F9" />
            <stop offset="55%" stopColor="#CBD5E1" />
            <stop offset="100%" stopColor="#94A3B8" />
          </linearGradient>
          <linearGradient id={`${uid}-ped-skirt`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#94A3B8" />
            <stop offset="55%" stopColor="#64748B" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>

          {/* Radiant cobalt-azure 3D disc gradients (playable / active / done) */}
          <radialGradient id={`${uid}-disc-blue`} cx="45%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#72D9FF" />
            <stop offset="42%" stopColor="#2094FF" />
            <stop offset="86%" stopColor="#0E63E8" />
            <stop offset="100%" stopColor="#0A45B5" />
          </radialGradient>
          {/* Frosted glowing ice-blue halo ring */}
          <linearGradient id={`${uid}-disc-rim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#E0F7FF" />
            <stop offset="50%" stopColor="#7DD3FC" />
            <stop offset="100%" stopColor="#2563EB" />
          </linearGradient>

          {/* Locked / Horizon frosted slate-indigo disc */}
          <radialGradient id={`${uid}-disc-locked`} cx="45%" cy="28%" r="72%">
            <stop offset="0%" stopColor={node.isUpcomingHorizon ? '#818CF8' : '#94A3B8'} />
            <stop offset="52%" stopColor={node.isUpcomingHorizon ? '#4F46E5' : '#586982'} />
            <stop offset="100%" stopColor={node.isUpcomingHorizon ? '#312E81' : '#334155'} />
          </radialGradient>
          <linearGradient id={`${uid}-disc-locked-rim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={node.isUpcomingHorizon ? '#C7D2FE' : '#E2E8F0'} />
            <stop offset="100%" stopColor={node.isUpcomingHorizon ? '#3730A3' : '#475569'} />
          </linearGradient>

          {/* Sculpted earned golden star icon */}
          <linearGradient id={`${uid}-star-gold`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="52%" stopColor="#FACC15" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>

          {/* Soft ambient glow around glowing cobalt disc */}
          <filter id={`${uid}-glow`} x="-25%" y="-25%" width="150%" height="150%">
            <feDropShadow
              dx="0"
              dy="2"
              stdDeviation={isActive ? '5.5' : '3.2'}
              floodColor={isPlayableBlue ? '#38BDF8' : '#1E293B'}
              floodOpacity={isActive ? '0.85' : isPlayableBlue ? '0.58' : '0.32'}
            />
          </filter>
        </defs>

        {/* 1. Warm elliptical ground contact shadow on sandstone road */}
        <ellipse cx="58" cy="84" rx="50" ry="12.5" fill="#43230C" opacity="0.34" />

        {/* 2. Two-tiered sculpted metallic silver-slate 3D pedestal base */}
        {/* Lower wide silver skirt */}
        <path
          d="M12 69 C12 60, 104 60, 104 69 L104 75 C104 86, 83 91, 58 91 C33 91, 12 86, 12 75 Z"
          fill={`url(#${uid}-ped-skirt)`}
          stroke="#334155"
          strokeWidth="1.2"
        />
        {/* Pedestal mid-collar top bevel */}
        <ellipse
          cx="58"
          cy="68.5"
          rx="46"
          ry="15.5"
          fill={`url(#${uid}-ped-rim)`}
          stroke="#F8FAFC"
          strokeWidth="1.3"
        />
        {/* Upper metallic saucer deck */}
        <ellipse
          cx="58"
          cy="64"
          rx="42"
          ry="13.5"
          fill={`url(#${uid}-ped-top)`}
        />

        {/* 3. Recessed dark-navy 3-star slot bar built right into the front face of the pedestal! */}
        <rect
          x="28"
          y="67"
          width="60"
          height="17"
          rx="8.5"
          fill="#1D2940"
          stroke="#94A3B8"
          strokeWidth="1.2"
        />
        <rect
          x="30"
          y="68.5"
          width="56"
          height="14"
          rx="7"
          fill="#24334E"
        />

        {/* Three 5-point stars inside the recessed pedestal tray */}
        {[0, 1, 2].map((starIdx) => {
          const sx = 41 + starIdx * 17;
          const sy = 75.5;
          const isEarned = node.bestStars >= starIdx + 1;
          return (
            <g key={starIdx} transform={`translate(${sx}, ${sy})`}>
              <path
                d="M0 -5.6 L1.65 -1.9 L5.6 -1.5 L2.6 1.15 L3.5 5.1 L0 3.05 L-3.5 5.1 L-2.6 1.15 L-5.6 -1.5 L-1.65 -1.9 Z"
                fill={isEarned ? `url(#${uid}-star-gold)` : '#3B4C6B'}
                stroke={isEarned ? '#FFFBEB' : '#51658A'}
                strokeWidth="0.7"
                strokeLinejoin="round"
              />
            </g>
          );
        })}

        {/* 4. Sculpted 3D Glossy Level Disc perched on top of the pedestal */}
        <g filter={`url(#${uid}-glow)`}>
          {/* 3D thickness rim underneath disc */}
          <ellipse
            cx="58"
            cy="43"
            rx="38"
            ry="26"
            fill={isPlayableBlue ? '#0B49B8' : node.isUpcomingHorizon ? '#1E1B4B' : '#1E293B'}
          />
          {/* Frosted luminous outer ring */}
          <ellipse
            cx="58"
            cy="38.5"
            rx="38.5"
            ry="26.5"
            fill={isPlayableBlue ? `url(#${uid}-disc-rim)` : `url(#${uid}-disc-locked-rim)`}
          />
          {/* Glossy dome top face */}
          <ellipse
            cx="58"
            cy="38.5"
            rx="33.5"
            ry="22.5"
            fill={isPlayableBlue ? `url(#${uid}-disc-blue)` : `url(#${uid}-disc-locked)`}
          />
          {/* Crisp crescent white specular reflection near top rim */}
          <path
            d="M32 30 C41 18.5, 75 18.5, 84 30 C74 23.5, 42 23.5, 32 30 Z"
            fill="#FFFFFF"
            opacity={isPlayableBlue ? '0.52' : '0.28'}
          />
          {/* Soft lower rim bounce light */}
          <path
            d="M36 51 C46 57.5, 70 57.5, 80 51"
            fill="none"
            stroke="#BAE6FD"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity={isPlayableBlue ? '0.45' : '0.2'}
          />
        </g>

        {/* World Finale Trophy Crown Accent */}
        {isWorldFinale && (
          <circle
            cx="58"
            cy="11"
            r="8.5"
            fill="#7C3AED"
            stroke="#FFFFFF"
            strokeWidth="1.6"
          />
        )}

        {/* Crisp Bold Pure-White Level Number */}
        <text
          x="58"
          y={node.globalNumber >= 1000 ? 44 : 47}
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize={numberFontSize}
          fontWeight="900"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
          style={{
            filter: 'drop-shadow(0 2px 2px rgba(7, 24, 68, 0.55))',
          }}
        >
          {node.globalNumber}
        </text>

        {/* Locked / Upcoming Padlock Emblem tucked cleanly at top-right rim */}
        {isLocked && (
          <g transform="translate(88, 17)">
            <circle cx="0" cy="0" r="10.5" fill="#1E293B" stroke="#FFFFFF" strokeWidth="1.8" />
            <rect x="-4.5" y="-1" width="9" height="6.8" rx="1.6" fill="#FFFFFF" />
            <path
              d="M-2.8 -1 V-3.6 C-2.8 -5.4, 2.8 -5.4, 2.8 -3.6 V-1"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </g>
        )}
      </svg>

      {isWorldFinale && (
        <Trophy
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-3.5 h-3.5 text-white"
          style={{ transform: `translate(-50%, ${Math.round(4 * scale)}px)` }}
        />
      )}
    </button>
  );
});

LevelPedestalMark.displayName = 'LevelPedestalMark';

/**
 * Friendly clickable character standing beside scenic overlooks on the Level Map.
 * Clicking triggers a unique character-specific emotional reaction & playful animation.
 */
const MapCameoCharacter: React.FC<{
  cameo: MapCompanionCameo;
  isCompact: boolean;
}> = React.memo(({ cameo, isCompact }) => {
  const [cycle, setCycle] = useState(0);
  const [animClass, setAnimClass] = useState('');
  const timerRef = useRef<number | null>(null);
  const companion = getCompanionById(cameo.heroId);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = getCompanionEmotionReaction(cameo.heroId, cycle);
    setCycle((c) => c + 1);
    setAnimClass(
      next.motion === 'spin'
        ? 'rotate-[360deg] scale-115'
        : next.motion === 'hop' || next.motion === 'cheer' || next.motion === 'boost'
          ? '-translate-y-3 scale-115'
          : next.motion === 'tilt'
            ? '-rotate-12 scale-110'
            : 'scale-115 -translate-y-1.5'
    );
    gameAudio.play('collect');

    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setAnimClass('');
    }, 950);
  };

  return (
    <div
      className="absolute z-20 -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${cameo.x / 10}%`, top: cameo.y }}
    >
      <button
        type="button"
        onClick={handleTap}
        aria-label={`Tap ${companion.name}`}
        title={companion.name}
        className={`group relative rounded-2xl p-1 bg-white/95 border-2 border-white shadow-lg transition-all duration-300 cursor-pointer hover:scale-110 active:scale-95 ${animClass}`}
        style={{
          boxShadow: `0 10px 20px -6px rgba(15,23,42,0.34), 0 0 0 2px ${companion.accentHex}45`,
        }}
      >
        <CompanionAvatarBadge heroId={cameo.heroId} size={isCompact ? 'sm' : 'md'} />
        <span
          className="absolute -bottom-2 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded-full text-[8px] font-black uppercase tracking-wider text-white whitespace-nowrap shadow-xs"
          style={{ backgroundColor: companion.accentHex }}
        >
          {companion.name}
        </span>
      </button>
    </div>
  );
});

MapCameoCharacter.displayName = 'MapCameoCharacter';

/**
 * Full-page, bottom-to-top continuous Level Map spanning Global Levels 1 → 3,000.
 * Styled directly after the floating sky-island game world:
 * - Sculpted 3D metallic silver pedestals with recessed 3-star trays + radiant cobalt level discs
 * - Floating glossy white teardrop check-pins on completed levels
 * - Warm bevelled golden-sandstone winding road + wooden rope suspension bridges
 * - Glassy deep-indigo game HUD (Top-Center World/Chapter/Level pill, Bottom-Left Progress,
 *   Bottom-Right Choose Your Coding Companion, Right-Edge Scroll Up pill)
 * - Full viewport scrolling, rAF virtualization, clickable 3D companions, zero yellow text, zero green UI boxes.
 */
export const ContinuousAdventureMap: React.FC<ContinuousAdventureMapProps> = ({
  worlds,
  allLevels,
  completedLevelIds,
  levelBestStars,
  unlockedWorlds,
  worldStats,
  selectedHero,
  isVerifiedAdmin = false,
  isGuest,
  guestTrialMaxLevels,
  isDark,
  focusWorldNumber = null,
  onStartLevel,
  onOpenGuestGate,
  onChangeHeroClick,
  onOpenBonusStage,
  onGoHome,
}) => {
  const mapRootRef = useRef<HTMLDivElement | null>(null);
  const hasAutoScrolledRef = useRef<boolean>(false);

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200
  );
  const [viewportWindow, setViewportWindow] = useState<{ top: number; bottom: number }>({
    top: 0,
    bottom: 2400,
  });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showWorldDrawer, setShowWorldDrawer] = useState<boolean>(false);
  const [celebratingNodeId, setCelebratingNodeId] = useState<string | null>(null);

  const isCompact = viewportWidth < 640;

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const doneSet = useMemo(() => new Set(completedLevelIds), [completedLevelIds]);

  const currentLevel = useMemo(
    () =>
      resolveCurrentAdventureLevel({
        allLevels,
        completedLevelIds,
        unlockedWorlds,
      }),
    [allLevels, completedLevelIds, unlockedWorlds]
  );

  // Authoritative bottom-to-top map geometry (Global Level 1 at bottom -> Level 3,000 at top)
  const {
    worldBands,
    allNodes,
    totalHeight,
    currentNode,
    nodeById,
    completedCountTotal,
  } = useMemo(() => {
    const orderedWorlds = [...worlds].sort((a, b) => a.worldNumber - b.worldNumber);
    const stepSpacing = isCompact ? 96 : 112;
    const milestoneExtraGap = isCompact ? 22 : 30;
    const worldBannerGap = isCompact ? 132 : 156;
    const startPlazaHeight = isCompact ? 96 : 110;
    const topSummitPadding = isCompact ? 116 : 132;

    interface TempBand {
      world: CodingLabWorldDefinition | null;
      worldNumber: number;
      title: string;
      subtitle: string;
      badgeText: string;
      levelRangeLabel: string;
      startGlobal: number;
      endGlobal: number;
      bottomElev: number;
      topElev: number;
      gatewayElev: number;
      unlocked: boolean;
      isUpcomingHorizon: boolean;
      isCompactedPreview: boolean;
      totalLevelsInWorld: number;
      completedInWorld: number;
      unlockRequirementText: string;
      pathArchetype: ReturnType<typeof Object.values>[number];
      nodes: Array<Omit<ContinuousMapNode, 'y'> & { elev: number }>;
      cameos: Array<Omit<MapCompanionCameo, 'y'> & { elev: number }>;
      firstNodeElev: number;
      lastNodeElev: number;
    }

    const tempBands: TempBand[] = [];
    let elevCursor = startPlazaHeight;
    let globalStepIndex = 0;

    // All 10 Playable Worlds × 300 Playable Levels = Continuous Global Levels 1..3,000 (virtualized at 60fps!)
    for (const world of orderedWorlds) {
      const worldLevels = allLevels
        .filter(
          (l) =>
            l.worldNumber === world.worldNumber &&
            l.published &&
            l.publicationStatus !== 'archived'
        )
        .sort((a, b) => a.levelNumber - b.levelNumber);

      const unlocked = isWorldUnlockedForStudent(world.worldNumber, unlockedWorlds);
      const isCompactedPreview = false;
      const renderedLevels = worldLevels;

      // World 1 starts cleanly at elevation 0 (flush bottom, zero white gap, no box below Level 1)
      const bottomElev = world.worldNumber === 1 ? 0 : elevCursor - 48;
      const gatewayElev = elevCursor + 20;
      if (world.worldNumber > 1) {
        elevCursor += worldBannerGap;
      }

      const nodesForBand: Array<Omit<ContinuousMapNode, 'y'> & { elev: number }> = [];
      const cameosForBand: Array<Omit<MapCompanionCameo, 'y'> & { elev: number }> = [];
      const firstNodeElev = elevCursor;

      for (let i = 0; i < renderedLevels.length; i++) {
        const lvl = renderedLevels[i];
        const milestone = resolveMilestoneForLevel(lvl);
        const globalNumber = getContinuousGlobalLevelNumber(lvl);
        const chapterIndex = Math.floor((lvl.levelNumber - 1) / 10) + 1;

        if (i > 0) {
          elevCursor += stepSpacing + (milestone ? milestoneExtraGap : 0);
        }

        const isDone = doneSet.has(lvl.id);
        const isCurrent = Boolean(currentLevel && currentLevel.id === lvl.id);
        const isGuestBeyondTrial =
          isGuest && (lvl.worldNumber > 1 || lvl.levelNumber > guestTrialMaxLevels);
        const seqUnlocked =
          isVerifiedAdmin ||
          isLevelSequentiallyUnlocked({
            level: lvl,
            worldLevels,
            completedLevelIds,
            unlockedWorlds,
          });
        const isUnlocked = (isVerifiedAdmin || unlocked) && seqUnlocked && !isGuestBeyondTrial;

        let status: ContinuousMapNode['status'] = 'locked';
        if (isCurrent) status = 'current';
        else if (isDone) status = 'completed';
        else if (isUnlocked) status = 'available';

        let lockReason: string | null = null;
        if (status === 'locked') {
          if (isGuestBeyondTrial) {
            lockReason = `Sign in free to continue past Level ${guestTrialMaxLevels} and save your progress.`;
          } else {
            lockReason = getLevelUnlockRequirementMessage({
              level: lvl,
              worldLevels,
              completedLevelIds,
              unlockedWorlds,
              worldStats,
            });
          }
        }

        const { x, yJitter } = computeVariedMapPointOffset(
          globalStepIndex,
          world.worldNumber,
          isCompact
        );
        const nodeElev = elevCursor + yJitter;

        nodesForBand.push({
          id: lvl.id,
          level: lvl,
          worldNumber: lvl.worldNumber,
          levelNumber: lvl.levelNumber,
          globalNumber,
          displayNumber: globalNumber,
          chapterIndex,
          x,
          elev: nodeElev,
          status,
          isDone,
          isUnlocked,
          isCurrent,
          isUpcomingHorizon: false,
          isGuestBeyondTrial,
          bestStars: levelBestStars[lvl.id] || 0,
          milestone,
          lockReason,
          featureTag: resolveFeatureTagForStep(world.worldNumber, lvl.levelNumber),
          chapterTitle: lvl.chapterTitle || `Chapter ${chapterIndex}`,
        });

        // Place friendly clickable character cameos beside scenic overlooks (never overlapping current node)
        const shouldPlaceCameo = !isCurrent && i > 0 && i % 40 === 8;
        if (shouldPlaceCameo) {
          const cameoHero = WORLD_CAMEO_HERO[world.worldNumber] || 'explorer_bot';
          const sideX =
            x > 500
              ? Math.max(150, x - (isCompact ? 210 : 240))
              : Math.min(850, x + (isCompact ? 210 : 240));
          cameosForBand.push({
            id: `cameo-w${world.worldNumber}-${globalNumber}`,
            heroId: cameoHero,
            x: sideX,
            elev: nodeElev + 10,
            worldNumber: world.worldNumber,
            greetingHint: `World ${world.worldNumber}`,
          });
        }

        globalStepIndex += 1;
      }

      const lastNodeElev = elevCursor;
      elevCursor += isCompact ? 105 : 124;
      const topElev = elevCursor - 44;

      const stat = worldStats[world.worldNumber];
      const completedInWorldCount =
        stat?.completedCount ?? worldLevels.filter((l) => doneSet.has(l.id)).length;
      const totalInWorldCount = stat?.publishedCount || worldLevels.length;

      const startGlobal = (world.worldNumber - 1) * 300 + 1;
      const endGlobal = world.worldNumber * 300;

      tempBands.push({
        world,
        worldNumber: world.worldNumber,
        title: world.name,
        subtitle: world.subtitle,
        badgeText: `World ${world.worldNumber}`,
        levelRangeLabel: `Levels ${startGlobal.toLocaleString()}–${endGlobal.toLocaleString()}`,
        startGlobal,
        endGlobal,
        bottomElev,
        topElev,
        gatewayElev,
        unlocked,
        isUpcomingHorizon: false,
        isCompactedPreview,
        totalLevelsInWorld: totalInWorldCount,
        completedInWorld: completedInWorldCount,
        unlockRequirementText: getWorldUnlockRequirementMessage(world.worldNumber, worldStats),
        pathArchetype: WORLD_PATH_ARCHETYPES[world.worldNumber] || 'hills_winding',
        nodes: nodesForBand,
        cameos: cameosForBand,
        firstNodeElev,
        lastNodeElev,
      });
    }

    const totalMapHeight = Math.max(960, elevCursor + topSummitPadding);
    // Ensure top-most world scenery stretches flush all the way to y = 0 (zero top whitespace!)
    if (tempBands.length > 0) {
      tempBands[tempBands.length - 1].topElev = totalMapHeight;
    }
    const toCssY = (elev: number) => Math.round(totalMapHeight - elev);

    const bands: ContinuousWorldBand[] = [];
    const flatNodes: ContinuousMapNode[] = [];
    const mapById: Record<string, ContinuousMapNode> = {};
    let activeNode: ContinuousMapNode | null = null;

    for (const tb of tempBands) {
      const convertedNodes: ContinuousMapNode[] = tb.nodes.map((n) => {
        const node: ContinuousMapNode = {
          id: n.id,
          level: n.level,
          worldNumber: n.worldNumber,
          levelNumber: n.levelNumber,
          globalNumber: n.globalNumber,
          displayNumber: n.displayNumber,
          chapterIndex: n.chapterIndex,
          x: n.x,
          y: toCssY(n.elev),
          status: n.status,
          isDone: n.isDone,
          isUnlocked: n.isUnlocked,
          isCurrent: n.isCurrent,
          isUpcomingHorizon: n.isUpcomingHorizon,
          isGuestBeyondTrial: n.isGuestBeyondTrial,
          bestStars: n.bestStars,
          milestone: n.milestone,
          lockReason: n.lockReason,
          featureTag: n.featureTag,
          chapterTitle: n.chapterTitle,
        };
        flatNodes.push(node);
        mapById[node.id] = node;
        if (node.isCurrent) activeNode = node;
        return node;
      });

      const convertedCameos: MapCompanionCameo[] = tb.cameos.map((c) => ({
        id: c.id,
        heroId: c.heroId,
        x: c.x,
        y: toCssY(c.elev),
        worldNumber: c.worldNumber,
        greetingHint: c.greetingHint,
      }));

      bands.push({
        world: tb.world,
        worldNumber: tb.worldNumber,
        title: tb.title,
        subtitle: tb.subtitle,
        badgeText: tb.badgeText,
        levelRangeLabel: tb.levelRangeLabel,
        startGlobal: tb.startGlobal,
        endGlobal: tb.endGlobal,
        topY: toCssY(tb.topElev),
        bottomY: toCssY(tb.bottomElev),
        gatewayY: toCssY(tb.gatewayElev),
        unlocked: tb.unlocked,
        isUpcomingHorizon: tb.isUpcomingHorizon,
        isCompactedPreview: tb.isCompactedPreview,
        totalLevelsInWorld: tb.totalLevelsInWorld,
        completedInWorld: tb.completedInWorld,
        unlockRequirementText: tb.unlockRequirementText,
        pathArchetype: tb.pathArchetype as ContinuousWorldBand['pathArchetype'],
        nodes: convertedNodes,
        firstNodeY: toCssY(tb.firstNodeElev),
        lastNodeY: toCssY(tb.lastNodeElev),
        cameos: convertedCameos,
      });
    }

    const totalDone = allLevels.filter(
      (l) => l.published && l.publicationStatus !== 'archived' && doneSet.has(l.id)
    ).length;

    return {
      worldBands: bands,
      allNodes: flatNodes,
      totalHeight: totalMapHeight,
      currentNode: activeNode || flatNodes[0] || null,
      nodeById: mapById,
      completedCountTotal: totalDone,
    };
  }, [
    worlds,
    allLevels,
    doneSet,
    completedLevelIds,
    unlockedWorlds,
    currentLevel,
    isGuest,
    guestTrialMaxLevels,
    levelBestStars,
    worldStats,
    isCompact,
    isVerifiedAdmin,
  ]);

  // Progressive batched virtualization constants: pre-render a generous batch (~6 scenery slices
  // above & below + extra directional lookahead when flick-scrolling fast) and only advance on
  // coarse 1040px batch boundaries so fast scrolling feels buttery-smooth with zero blank popping.
  const SCROLL_BATCH_STEP = 1040;
  const BASE_BATCH_OVERSCAN = 3120;
  const FAST_SCROLL_LOOKAHEAD = 2600;
  const lastScrollSampleRef = useRef<{ mapOffset: number; ts: number }>({
    mapOffset: 0,
    ts: 0,
  });

  const syncViewportWindowNow = useCallback(() => {
    const el = mapRootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewTop = Math.max(0, -rect.top);
    const viewBottom = Math.min(totalHeight, viewTop + window.innerHeight);

    const now = performance.now();
    const prevSample = lastScrollSampleRef.current;
    const dtMs = Math.max(16, now - prevSample.ts);
    const deltaPx = viewTop - prevSample.mapOffset;
    const velocityPxPerSec = prevSample.ts > 0 ? (deltaPx / dtMs) * 1000 : 0;
    lastScrollSampleRef.current = { mapOffset: viewTop, ts: now };

    // Add directional lookahead batch when scrolling quickly up or down
    const extraUp = velocityPxPerSec < -700 ? FAST_SCROLL_LOOKAHEAD : 0;
    const extraDown = velocityPxPerSec > 700 ? FAST_SCROLL_LOOKAHEAD : 0;

    const rawTop = Math.max(0, viewTop - BASE_BATCH_OVERSCAN - extraUp);
    const rawBottom = Math.min(totalHeight, viewBottom + BASE_BATCH_OVERSCAN + extraDown);

    // Snap batch edges cleanly to SCROLL_BATCH_STEP boundaries
    const snappedTop = Math.max(0, Math.floor(rawTop / SCROLL_BATCH_STEP) * SCROLL_BATCH_STEP);
    const snappedBottom = Math.min(
      totalHeight,
      Math.ceil(rawBottom / SCROLL_BATCH_STEP) * SCROLL_BATCH_STEP
    );

    setViewportWindow((prev) => {
      // Hysteresis: keep current pre-rendered batch untouched while the visible viewport
      // still has >= 1560px of pre-rendered buffer on both ends
      const safetyMargin = 1560;
      const topCovered = prev.top <= Math.max(0, viewTop - safetyMargin - extraUp * 0.5);
      const bottomCovered =
        prev.bottom >= Math.min(totalHeight, viewBottom + safetyMargin + extraDown * 0.5);
      if (topCovered && bottomCovered && Math.abs(prev.top - snappedTop) < SCROLL_BATCH_STEP * 2 && Math.abs(prev.bottom - snappedBottom) < SCROLL_BATCH_STEP * 2) {
        return prev;
      }
      if (prev.top === snappedTop && prev.bottom === snappedBottom) {
        return prev;
      }
      return { top: snappedTop, bottom: snappedBottom };
    });
  }, [totalHeight]);

  // Real full-page window-scroll virtualization with batched pre-rendering
  useEffect(() => {
    let rafId = 0;
    const updateWindow = () => {
      rafId = 0;
      syncViewportWindowNow();
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateWindow);
    };

    syncViewportWindowNow();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [syncViewportWindowNow]);

  // Scroll the main browser window cleanly to any map Y coordinate
  const scrollToMapY = useCallback(
    (mapY: number, smooth = true) => {
      const el = mapRootRef.current;
      if (!el) return;
      const mapTopOnPage = el.getBoundingClientRect().top + window.scrollY;
      // Place active level near lower-middle (~66% down viewport) and clamp strictly inside map bounds
      const maxOffsetInMap = Math.max(0, totalHeight - window.innerHeight);
      const targetOffsetInMap = Math.min(
        maxOffsetInMap,
        Math.max(0, Math.round(mapY - window.innerHeight * 0.66))
      );
      const targetTop = Math.max(0, Math.round(mapTopOnPage + targetOffsetInMap));
      // Pre-seed a generous snapped batch immediately around the destination so islands & landmarks appear instantaneously
      const snappedTop = Math.max(
        0,
        Math.floor(Math.max(0, targetOffsetInMap - BASE_BATCH_OVERSCAN) / SCROLL_BATCH_STEP) *
          SCROLL_BATCH_STEP
      );
      const snappedBottom = Math.min(
        totalHeight,
        Math.ceil(
          Math.min(totalHeight, targetOffsetInMap + window.innerHeight + BASE_BATCH_OVERSCAN) /
            SCROLL_BATCH_STEP
        ) * SCROLL_BATCH_STEP
      );
      setViewportWindow({
        top: snappedTop,
        bottom: snappedBottom,
      });
      window.scrollTo({
        top: targetTop,
        behavior: smooth ? 'smooth' : 'auto',
      });
      if (!smooth) {
        syncViewportWindowNow();
      }
    },
    [syncViewportWindowNow, totalHeight]
  );

  // Track whether the user has manually scrolled so initial auto-centering never fights manual browsing
  const userInteractedScrollRef = useRef(false);
  const lastAutoScrolledTargetKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const markUserScroll = () => {
      userInteractedScrollRef.current = true;
    };
    // Ensure native vertical mouse-wheel scrolling is never blocked by stale body overflow locks
    if (document.body.style.overflow === 'hidden') {
      document.body.style.overflow = '';
    }
    const prevOverscrollY = document.documentElement.style.overscrollBehaviorY;
    document.documentElement.style.overscrollBehaviorY = 'none';

    window.addEventListener('wheel', markUserScroll, { passive: true });
    window.addEventListener('touchstart', markUserScroll, { passive: true });
    return () => {
      document.documentElement.style.overscrollBehaviorY = prevOverscrollY;
      window.removeEventListener('wheel', markUserScroll);
      window.removeEventListener('touchstart', markUserScroll);
    };
  }, []);

  // Rock-solid auto-positioning on open: ALWAYS start directly at the student's current level (or explicitly focused world), NEVER at Level 3,000!
  useLayoutEffect(() => {
    const focusBand =
      typeof focusWorldNumber === 'number'
        ? worldBands.find((b) => b.worldNumber === focusWorldNumber) || null
        : null;
    const targetY = focusBand ? focusBand.firstNodeY : currentNode?.y;
    const targetKey = focusBand
      ? `world-${focusBand.worldNumber}-${totalHeight}`
      : currentNode
        ? `node-${currentNode.id}-${totalHeight}`
        : null;
    if (typeof targetY !== 'number' || !targetKey) return;
    if (lastAutoScrolledTargetKeyRef.current === targetKey) return;
    if (userInteractedScrollRef.current && hasAutoScrolledRef.current && !focusBand) return;

    hasAutoScrolledRef.current = true;
    lastAutoScrolledTargetKeyRef.current = targetKey;

    const performAlign = () => {
      scrollToMapY(targetY, false);
    };

    // Execute synchronously in layout, plus two settled paint frames so late layout/scroll-restoration never leaves the user at y=0 (Level 3,000)
    performAlign();
    const raf1 = window.requestAnimationFrame(() => {
      performAlign();
      window.requestAnimationFrame(() => {
        if (!userInteractedScrollRef.current || focusBand) performAlign();
      });
    });
    const timer = window.setTimeout(() => {
      if (!userInteractedScrollRef.current || focusBand) performAlign();
    }, 110);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(timer);
    };
  }, [currentNode, focusWorldNumber, worldBands, totalHeight, scrollToMapY]);

  const jumpToCurrentLevel = useCallback(() => {
    if (!currentNode) return;
    gameAudio.play('click');
    setSelectedNodeId(null);
    scrollToMapY(currentNode.y, true);
  }, [currentNode, scrollToMapY]);

  const scrollUpStep = useCallback(() => {
    gameAudio.play('click');
    const stepPx = Math.round(window.innerHeight * 0.65);
    window.scrollTo({
      top: Math.max(0, window.scrollY - stepPx),
      behavior: 'smooth',
    });
  }, []);

  const jumpToWorld = useCallback(
    (worldNumber: number) => {
      const band = worldBands.find((b) => b.worldNumber === worldNumber);
      if (!band) return;
      gameAudio.play('click');
      setShowWorldDrawer(false);
      setSelectedNodeId(null);
      scrollToMapY(band.firstNodeY, true);
    },
    [worldBands, scrollToMapY]
  );

  // Virtualized visible bands & nodes
  const visibleBands = useMemo(
    () =>
      worldBands.filter(
        (b) => b.bottomY >= viewportWindow.top && b.topY <= viewportWindow.bottom
      ),
    [worldBands, viewportWindow]
  );

  const visibleNodes = useMemo(
    () =>
      allNodes.filter(
        (n) => n.y >= viewportWindow.top - 140 && n.y <= viewportWindow.bottom + 140
      ),
    [allNodes, viewportWindow]
  );

  // Smooth C1-continuous SVG golden-sandstone road + wooden rope bridge overlays
  const { visiblePathD, completedPathD, bridgeSegmentsD } = useMemo(() => {
    const slice = allNodes.filter(
      (n) => n.y >= viewportWindow.top - 520 && n.y <= viewportWindow.bottom + 520
    );
    if (slice.length < 2) {
      return { visiblePathD: '', completedPathD: '', bridgeSegmentsD: '' };
    }
    const pts = slice.map((n) => ({ x: n.x, y: n.y }));
    const fullD = buildSmoothVerticalCatmullRomPath(pts, 0.44);

    // Completed + current contiguous highlight up to active node
    const progressPoints = slice
      .filter((n) => n.isDone || n.isCurrent)
      .map((n) => ({ x: n.x, y: n.y }));
    const doneD =
      progressPoints.length >= 2
        ? buildSmoothVerticalCatmullRomPath(progressPoints, 0.44)
        : '';

    // Highlight bridge / conveyor stretches with distinct wooden plank & rope rail details
    const bridgeParts: string[] = [];
    for (let i = 0; i < slice.length - 1; i++) {
      const a = slice[i];
      const b = slice[i + 1];
      if (
        a.featureTag === 'bridge' ||
        b.featureTag === 'bridge' ||
        a.featureTag === 'conveyor' ||
        b.featureTag === 'conveyor'
      ) {
        bridgeParts.push(buildSmoothVerticalCatmullRomPath([a, b], 0.4));
      }
    }

    return {
      visiblePathD: fullD,
      completedPathD: doneD,
      bridgeSegmentsD: bridgeParts.join(' '),
    };
  }, [allNodes, viewportWindow]);

  const selectedNode = selectedNodeId ? nodeById[selectedNodeId] || null : null;

  const handleNodeClick = (node: ContinuousMapNode) => {
    gameAudio.play('click');
    if (node.milestone) {
      setCelebratingNodeId(node.id);
      window.setTimeout(() => {
        setCelebratingNodeId((cur) => (cur === node.id ? null : cur));
      }, 900);
    }
    if (node.isUpcomingHorizon) {
      setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
      return;
    }
    if (node.isGuestBeyondTrial && onOpenGuestGate && node.level) {
      onOpenGuestGate(node.level);
      return;
    }
    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
  };

  const activeWorldNumber = currentNode?.worldNumber || 1;
  // Detect which Coding Realm is currently centered in the viewport so students immediately feel realm transitions
  const viewportMidY = (viewportWindow.top + viewportWindow.bottom) / 2;
  const scrolledBand = useMemo(
    () =>
      worldBands.find((b) => viewportMidY >= b.topY && viewportMidY <= b.bottomY) ||
      worldBands.find((b) => b.worldNumber === activeWorldNumber) ||
      worldBands[0] ||
      null,
    [worldBands, viewportMidY, activeWorldNumber]
  );

  const isViewingDifferentRealm =
    Boolean(scrolledBand) && !selectedNode && scrolledBand!.worldNumber !== activeWorldNumber;

  const hudEyebrow = selectedNode
    ? `World ${selectedNode.worldNumber} · Chapter ${selectedNode.chapterIndex} · Level ${selectedNode.globalNumber.toLocaleString()}`
    : isViewingDifferentRealm && scrolledBand
      ? `World ${scrolledBand.worldNumber} · ${scrolledBand.levelRangeLabel}`
      : `World ${currentNode?.worldNumber || 1} · Chapter ${currentNode?.chapterIndex || 1} · Level ${(currentNode?.globalNumber || 1).toLocaleString()}`;

  const hudTitle = selectedNode
    ? selectedNode.level?.title || `Level ${selectedNode.globalNumber.toLocaleString()}`
    : isViewingDifferentRealm && scrolledBand
      ? scrolledBand.title
      : currentNode?.level?.title || currentLevel?.title || "Explorer's Launchpad";

  return (
    <div
      ref={mapRootRef}
      className="relative w-full overflow-x-clip select-none"
      style={{
        height: totalHeight,
        background: getUnifiedUniverseGradient(isDark),
      }}
      onClick={() => {
        setSelectedNodeId(null);
        setShowWorldDrawer(false);
      }}
    >
      <AdventureMapMotionStyles />

      {/* SEAMLESS LIVING SKY-TO-SPACE WORLD SCENERY (Virtualized to visible slice for smooth 60fps!) */}
      {visibleBands.map((band) => {
        const bandHeight = Math.max(320, band.bottomY - band.topY);
        const visibleStartY = Math.max(0, viewportWindow.top - band.topY);
        const visibleEndY = Math.min(bandHeight, viewportWindow.bottom - band.topY);
        return (
          <section
            key={`biome-band-${band.worldNumber}`}
            aria-label={`${band.badgeText}: ${band.title}`}
            className={`absolute left-0 right-0 pointer-events-none ${
              band.worldNumber === 1 ? 'overflow-hidden' : 'overflow-visible'
            }`}
            style={{
              top: band.topY,
              height: bandHeight,
            }}
          >
            <WorldBiomeScenerySVG
              worldNumber={band.worldNumber}
              pathArchetype={band.pathArchetype}
              height={bandHeight}
              isDark={isDark}
              visibleStartY={visibleStartY}
              visibleEndY={visibleEndY}
              viewportWidth={viewportWidth}
            />
          </section>
        );
      })}

      {/* LUSH FOREGROUND MEADOW HORIZON FLUSH AT BOTTOM OF LEVEL 1 (Zero white space at bottom!) */}
      <LevelMapStartHorizonSVG isDark={isDark} />

      {/* WARM 3D BEVELLED GOLDEN-SANDSTONE WINDING ROAD + WOODEN ROPE BRIDGES */}
      <svg
        className="pointer-events-none absolute inset-0 w-full h-full z-10"
        viewBox={`0 0 1000 ${totalHeight}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="jb-sandstone-curb" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#9A531E" />
            <stop offset="50%" stopColor="#CA7D38" />
            <stop offset="100%" stopColor="#9A531E" />
          </linearGradient>
          <linearGradient id="jb-sandstone-deck" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#F3BE75" />
            <stop offset="50%" stopColor="#FDE7BC" />
            <stop offset="100%" stopColor="#F2B86C" />
          </linearGradient>
        </defs>

        {visiblePathD && (
          <g>
            {/* Zero-cost vector ground shadow beneath sandstone road (replaces expensive SVG blur filter) */}
            <path
              d={visiblePathD}
              transform="translate(0, 9)"
              fill="none"
              stroke="#2A1708"
              strokeWidth={isCompact ? 54 : 64}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.28"
            />
            {/* Deep terracotta-ochre stone outer foundation curb */}
            <path
              d={visiblePathD}
              fill="none"
              stroke="url(#jb-sandstone-curb)"
              strokeWidth={isCompact ? 50 : 60}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Warm sandstone bevel rim */}
            <path
              d={visiblePathD}
              fill="none"
              stroke="#E5A254"
              strokeWidth={isCompact ? 42 : 50}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Sunlit golden-cream sandstone road deck */}
            <path
              d={visiblePathD}
              fill="none"
              stroke="url(#jb-sandstone-deck)"
              strokeWidth={isCompact ? 34 : 42}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Sunlit cream central walking path glow */}
            <path
              d={visiblePathD}
              fill="none"
              stroke="#FFF6E2"
              strokeWidth={isCompact ? 14 : 18}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.65"
            />
            {/* Subtle carved flagstone paving texture */}
            <path
              d={visiblePathD}
              fill="none"
              stroke="#D6944D"
              strokeWidth={isCompact ? 26 : 32}
              strokeDasharray="3 22"
              strokeLinecap="butt"
              strokeOpacity="0.28"
            />
          </g>
        )}

        {/* Curved wooden plank & rope suspension bridge segments */}
        {bridgeSegmentsD && (
          <g>
            {/* Outer rope railings */}
            <path
              d={bridgeSegmentsD}
              fill="none"
              stroke="#7C3F18"
              strokeWidth={isCompact ? 48 : 58}
              strokeLinecap="round"
              strokeOpacity="0.72"
            />
            {/* Individual wooden bridge planks */}
            <path
              d={bridgeSegmentsD}
              fill="none"
              stroke="#C97B3B"
              strokeWidth={isCompact ? 38 : 46}
              strokeDasharray="8 7"
              strokeLinecap="butt"
              strokeOpacity="0.92"
            />
            <path
              d={bridgeSegmentsD}
              fill="none"
              stroke="#F4C78D"
              strokeWidth={isCompact ? 22 : 28}
              strokeDasharray="5 10"
              strokeLinecap="butt"
              strokeOpacity="0.55"
            />
          </g>
        )}

        {/* Luminous sky-azure sheen shimmering subtly along completed stretches */}
        {completedPathD && (
          <g>
            <path
              d={completedPathD}
              fill="none"
              stroke="#38BDF8"
              strokeWidth={isCompact ? 12 : 16}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.48"
            />
            <path
              d={completedPathD}
              fill="none"
              stroke="#E0F7FF"
              strokeWidth={isCompact ? 4 : 5}
              strokeDasharray="12 16"
              strokeLinecap="round"
              strokeOpacity="0.88"
            />
          </g>
        )}
      </svg>

      {/* INTERACTIVE FOREGROUND LAYER (Seamless Realm Waypoints, Clickable Companions & 3D Level Marks) */}
      <div className="relative z-20 mx-auto w-full max-w-5xl h-full pointer-events-none">
        {/* SEAMLESS OPEN-SKY REALM ENTRANCE LANDMARKS (Clean unboxed typography — zero rounded pill clutter!) */}
        {visibleBands.map((band) => {
          if (band.worldNumber === 1) return null;
          const isNightRealm = band.worldNumber >= 8 || isDark;
          return (
            <div
              key={`gateway-${band.worldNumber}`}
              className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-32px)] max-w-md pointer-events-none text-center"
              style={{ top: band.gatewayY }}
            >
              <div
                className="inline-flex flex-col items-center px-4 py-2 rounded-2xl backdrop-blur-[3px]"
                style={{
                  background: isNightRealm
                    ? 'linear-gradient(180deg, rgba(10, 18, 52, 0.52) 0%, rgba(10, 18, 52, 0.34) 100%)'
                    : 'linear-gradient(180deg, rgba(15, 23, 42, 0.42) 0%, rgba(15, 23, 42, 0.24) 100%)',
                }}
              >
                <div className="flex items-center justify-center gap-1.5 text-[10px] sm:text-xs font-extrabold tracking-wide text-sky-200 drop-shadow-xs">
                  {band.unlocked ? <Flag className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                  <span>
                    {band.badgeText} · {band.levelRangeLabel}
                  </span>
                </div>
                <h2 className="mt-0.5 text-lg sm:text-2xl font-black tracking-tight text-white drop-shadow-md">
                  {band.title}
                </h2>
                <p className="mt-0.5 text-[11px] sm:text-xs font-semibold text-white/90 drop-shadow-xs max-w-sm">
                  {band.unlocked
                    ? `${band.completedInWorld}/${band.totalLevelsInWorld} cleared · ${band.subtitle}`
                    : band.subtitle}
                </p>
              </div>
            </div>
          );
        })}

        {/* CLICKABLE FRIENDLY CHARACTER CAMEOS ALONG SCENIC OVERLOOKS */}
        {visibleBands.flatMap((band) =>
          band.cameos
            .filter(
              (c) => c.y >= viewportWindow.top - 140 && c.y <= viewportWindow.bottom + 140
            )
            .map((cameo) => (
              <div key={cameo.id} className="pointer-events-auto">
                <MapCameoCharacter cameo={cameo} isCompact={isCompact} />
              </div>
            ))
        )}

        {/* SCULPTED 3D-PEDESTAL LEVEL MARKS (Global 1 at bottom → Global 3,000 at top) */}
        {visibleNodes.map((node) => {
          const palette = getWorldBiomePalette(node.worldNumber);
          const isMilestone = Boolean(node.milestone);
          const isWorldFinale = node.milestone?.kind === 'world_finale';
          const isSelected = selectedNodeId === node.id;
          const isCelebrating = celebratingNodeId === node.id;
          const showChapterTag =
            !node.isUpcomingHorizon &&
            node.levelNumber > 1 &&
            (node.levelNumber - 1) % 10 === 0;

          // Stand the live 3D companion right beside the current level pedestal (left side when space allows, like the reference image!)
          const companionOnLeft = node.x >= 340;

          return (
            <div
              key={node.id}
              className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-auto"
              style={{
                left: `${node.x / 10}%`,
                top: node.y,
                zIndex: isSelected ? 45 : node.isCurrent ? 38 : isMilestone ? 30 : 24,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Clean unboxed chapter caption every 10 levels (zero rounded pill box!) */}
              {showChapterTag && (
                <div
                  className="pointer-events-none absolute top-full mt-1 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] sm:text-[11px] font-extrabold tracking-tight text-white"
                  style={{
                    textShadow: '0 1px 4px rgba(10, 18, 48, 0.85), 0 0 2px rgba(10, 18, 48, 0.9)',
                  }}
                >
                  Ch. {node.chapterIndex} · {node.chapterTitle}
                </div>
              )}

              {/* LIVE CLICKABLE 3D COMPANION STANDING PROUDLY BESIDE CURRENT ACTIVE PEDESTAL */}
              {node.isCurrent && (
                <div
                  className={`absolute top-1/2 -translate-y-1/2 z-40 flex items-center ${
                    companionOnLeft
                      ? 'right-full mr-1 sm:mr-2.5'
                      : 'left-full ml-1 sm:ml-2.5'
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <AdventureMapCompanion3D
                    heroId={selectedHero}
                    accentHex={palette.accentPrimary}
                    size={isCompact ? 76 : 102}
                    interactive
                  />
                </div>
              )}

              {/* Exact Sculpted 3D Pedestal + Cobalt Dome + 3-Star Tray + Teardrop Check-Pin */}
              <LevelPedestalMark
                node={node}
                isCompact={isCompact}
                isCelebrating={isCelebrating}
                onClick={() => handleNodeClick(node)}
              />

              {/* Side-branching Arcade Bonus Stage marker beside every 10th coding level (Levels 10, 20, ..., 3000) */}
              {node.globalNumber % 10 === 0 && (() => {
                const bonusStage = getArcadeBonusStageForMilestone(node.globalNumber);
                if (!bonusStage) return null;
                const bonusUnlocked = node.isDone || isVerifiedAdmin;
                const bonusGame = ARCADE_GAME_BY_ID[bonusStage.gameId];
                const placeOnRight = node.x <= 640;
                return (
                  <button
                    type="button"
                    disabled={!bonusUnlocked}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (bonusUnlocked && onOpenBonusStage) {
                        gameAudio.play('collect');
                        onOpenBonusStage(bonusStage);
                      }
                    }}
                    title={
                      bonusUnlocked
                        ? `Play ${bonusStage.label}: ${bonusGame.title}`
                        : `Complete Level ${node.globalNumber} to unlock ${bonusStage.label} (${bonusGame.title})`
                    }
                    className={`absolute top-1/2 -translate-y-1/2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl border-2 text-left transition-all ${
                      placeOnRight ? 'left-full ml-3 sm:ml-4' : 'right-full mr-3 sm:mr-4'
                    } ${
                      bonusUnlocked
                        ? 'bg-indigo-600 hover:bg-indigo-500 border-sky-300 text-white shadow-lg cursor-pointer hover:scale-105 active:scale-95'
                        : 'bg-slate-900/75 border-slate-500/70 text-slate-300 cursor-not-allowed opacity-85'
                    }`}
                  >
                    <div className="w-6 h-6 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                      {bonusUnlocked ? (
                        <Gamepad2 className="w-3.5 h-3.5 text-sky-200" />
                      ) : (
                        <Lock className="w-3 h-3 text-slate-300" />
                      )}
                    </div>
                    <div className="leading-tight whitespace-nowrap">
                      <div className="text-[9px] font-black uppercase tracking-wider text-sky-200">
                        Bonus {String(bonusStage.stageNumber).padStart(3, '0')}
                      </div>
                      <div className="text-[10px] sm:text-[11px] font-extrabold">
                        {bonusGame.title}
                      </div>
                    </div>
                  </button>
                );
              })()}

              {/* Clean unboxed Milestone caption (zero rounded pill box, zero yellow text!) */}
              {isMilestone && !node.isCurrent && (
                <div
                  className={`pointer-events-none absolute -bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] sm:text-[10px] font-black uppercase tracking-wider ${
                    isWorldFinale ? 'text-violet-200' : 'text-sky-100'
                  }`}
                  style={{
                    textShadow: '0 1px 4px rgba(8, 16, 48, 0.92), 0 0 2px rgba(8, 16, 48, 0.95)',
                  }}
                >
                  {node.milestone?.shortLabel}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* FLOATING GAME HUD (Compact on mobile, clean realms switcher at top)   */}
      {/* ===================================================================== */}

      {/* 0. TOP-LEFT FLOATING HOME ICON BUTTON (Pinned cleanly to top-left corner of Level Map) */}
      {onGoHome && (
        <div
          className="fixed left-2.5 sm:left-5 top-[64px] sm:top-[72px] z-[75]"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              gameAudio.play('click');
              onGoHome();
            }}
            aria-label="Back to Coding Lab Home"
            title="Back to Coding Lab Home"
            className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl flex items-center justify-center text-white shadow-xl backdrop-blur-md transition-all cursor-pointer hover:scale-105 active:scale-95"
            style={{
              background:
                'linear-gradient(180deg, rgba(16, 30, 82, 0.90) 0%, rgba(10, 20, 56, 0.94) 100%)',
              border: '1px solid rgba(125, 211, 252, 0.5)',
              boxShadow:
                '0 10px 26px -6px rgba(8, 16, 48, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
            }}
          >
            <Home className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
          </button>
        </div>
      )}

      {/* 1. TOP-CENTER FLOATING REALM / LEVEL SWITCHER (Tappable to open Realms drawer) */}
      <div
        className="fixed top-[64px] sm:top-[72px] left-1/2 -translate-x-1/2 z-[75] max-w-[calc(100vw-124px)] sm:max-w-[calc(100vw-160px)]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => {
            gameAudio.play('click');
            setShowWorldDrawer((v) => !v);
          }}
          aria-expanded={showWorldDrawer}
          aria-label="Open Worlds and Realms switcher"
          className="group flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-1.5 sm:py-2 rounded-2xl text-left text-white shadow-xl backdrop-blur-md transition-all cursor-pointer hover:scale-[1.01] active:scale-[0.98]"
          style={{
            background:
              'linear-gradient(180deg, rgba(16, 30, 82, 0.88) 0%, rgba(10, 20, 56, 0.92) 100%)',
            border: '1px solid rgba(125, 211, 252, 0.45)',
            boxShadow:
              '0 10px 26px -6px rgba(8, 16, 48, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
          }}
        >
          <HudGlobeBadge size={isCompact ? 22 : 30} />
          <div className="min-w-0 pr-0.5">
            <div className="text-[9px] sm:text-[11px] font-bold tracking-wide text-sky-200/95 truncate">
              {hudEyebrow}
            </div>
            <div className="text-xs sm:text-sm font-black tracking-tight text-white leading-tight truncate max-w-[180px] sm:max-w-[280px]">
              {hudTitle}
            </div>
          </div>
          <ChevronUp
            className={`w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-200 shrink-0 transition-transform duration-200 ${
              showWorldDrawer ? 'rotate-0' : 'rotate-180'
            }`}
          />
        </button>

        {/* Compact Worlds & Realms Quick-Jump Drawer Drops Cleanly Below Top-Center Bar */}
        {showWorldDrawer && (
          <div
            className="mt-2 mx-auto w-[min(320px,calc(100vw-24px))] max-h-[58dvh] overflow-y-auto rounded-2xl p-3.5 text-white shadow-2xl backdrop-blur-xl animate-fadeIn"
            style={{
              background: 'rgba(12, 22, 60, 0.94)',
              border: '1px solid rgba(125, 211, 252, 0.42)',
            }}
          >
            <div className="flex items-center justify-between px-1 pb-2.5 mb-2 border-b border-white/12">
              <div>
                <div className="text-xs font-black tracking-tight text-white">Level Map Realms</div>
                <div className="text-[10px] font-semibold text-sky-200/80">
                  {completedCountTotal.toLocaleString()} / 3,000 playable levels cleared
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWorldDrawer(false)}
                aria-label="Close realms drawer"
                className="w-7 h-7 rounded-lg flex items-center justify-center bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {[...worldBands].reverse().map((band) => {
                const pal = getWorldBiomePalette(band.worldNumber);
                const isActiveWorld = band.worldNumber === activeWorldNumber;
                return (
                  <button
                    key={`jump-${band.worldNumber}`}
                    type="button"
                    onClick={() => jumpToWorld(band.worldNumber)}
                    className={`w-full text-left px-3 py-2 rounded-xl border transition-all flex items-center justify-between gap-2 cursor-pointer ${
                      isActiveWorld
                        ? 'bg-sky-500/25 border-sky-300/60'
                        : 'bg-white/6 border-transparent hover:bg-white/12 hover:border-white/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: pal.accentPrimary }}
                        />
                        <span className="text-xs font-extrabold text-white truncate">
                          {band.title}
                        </span>
                      </div>
                      <div className="text-[10px] font-semibold text-sky-200/75 pl-4.5">
                        {band.levelRangeLabel}
                      </div>
                    </div>
                    {band.unlocked ? (
                      <span className="shrink-0 text-[10px] font-black text-sky-200 tabular-nums">
                        {band.completedInWorld}/{band.totalLevelsInWorld}
                      </span>
                    ) : (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-slate-300/70" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. RIGHT-EDGE VERTICAL "SCROLL UP" + QUICK "MY LEVEL" JUMP */}
      <div
        className="fixed right-2 sm:right-4 top-1/2 -translate-y-1/2 z-[70] flex flex-col items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={scrollUpStep}
          aria-label="Scroll up the Level Map"
          className="flex flex-col items-center justify-center gap-0.5 w-9 sm:w-12 py-2.5 sm:py-3.5 rounded-full text-white shadow-xl backdrop-blur-md transition-all cursor-pointer hover:scale-105 active:scale-95"
          style={{
            background:
              'linear-gradient(180deg, rgba(24, 42, 102, 0.84) 0%, rgba(15, 28, 72, 0.88) 100%)',
            border: '1.5px solid rgba(147, 197, 253, 0.5)',
            boxShadow: '0 10px 24px -6px rgba(8, 16, 48, 0.5)',
          }}
        >
          <ChevronUp className="w-4 h-4 sm:w-5 sm:h-5 stroke-[3] text-white" />
          <span className="text-[8px] sm:text-[10px] font-black leading-tight text-center text-sky-100">
            Scroll
            <br />
            Up
          </span>
        </button>

        <button
          type="button"
          onClick={jumpToCurrentLevel}
          aria-label={`Jump to current level ${currentNode?.globalNumber ?? 1}`}
          title={`Jump to Level ${currentNode?.globalNumber ?? 1}`}
          className="flex flex-col items-center justify-center gap-0.5 w-9 sm:w-12 py-2 sm:py-2.5 rounded-full text-white shadow-xl backdrop-blur-md transition-all cursor-pointer hover:scale-105 active:scale-95"
          style={{
            background:
              'linear-gradient(180deg, rgba(30, 144, 255, 0.92) 0%, rgba(14, 84, 210, 0.94) 100%)',
            border: '1.5px solid rgba(186, 230, 253, 0.72)',
            boxShadow: '0 10px 22px -6px rgba(14, 84, 210, 0.55)',
          }}
        >
          <Compass className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" />
          <span className="text-[8px] sm:text-[9px] font-black tabular-nums leading-none text-white">
            L{currentNode?.globalNumber ?? 1}
          </span>
        </button>
      </div>

      {/* 3. BOTTOM-LEFT FLOATING PROGRESS BUTTON (Ultra-compact ~30% footprint on mobile!) */}
      {!selectedNode && (
        <div
          className="fixed left-2 sm:left-5 bottom-2.5 sm:bottom-5 z-[75]"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={jumpToCurrentLevel}
            aria-label={`Your progress: ${completedCountTotal.toLocaleString()} of 3,000 levels`}
            className="flex items-center gap-1 sm:gap-2.5 px-2 sm:px-3.5 py-1 sm:py-2 rounded-xl sm:rounded-2xl text-left text-white shadow-lg sm:shadow-2xl backdrop-blur-md transition-all cursor-pointer hover:scale-[1.03] active:scale-[0.97]"
            style={{
              background:
                'linear-gradient(180deg, rgba(22, 36, 92, 0.88) 0%, rgba(14, 24, 66, 0.92) 100%)',
              border: '1px solid rgba(147, 197, 253, 0.45)',
              boxShadow:
                '0 8px 18px -6px rgba(8, 16, 48, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
            }}
          >
            <HudProgressStarIcon size={isCompact ? 14 : 26} />
            <div className="leading-none sm:leading-tight">
              <div className="hidden sm:block text-[10px] font-bold text-sky-100/90">
                Your Progress
              </div>
              <div className="text-[10px] sm:text-sm font-black text-white tabular-nums whitespace-nowrap">
                {completedCountTotal.toLocaleString()}/3000
              </div>
            </div>
          </button>
        </div>
      )}

      {/* 4. BOTTOM-RIGHT FLOATING COMPANION SWITCHER (Ultra-compact ~30% footprint on mobile!) */}
      {!selectedNode && onChangeHeroClick && (
        <div
          className="fixed right-2 sm:right-5 bottom-2.5 sm:bottom-5 z-[75]"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              gameAudio.play('click');
              onChangeHeroClick();
            }}
            aria-label={`Change companion (${getCompanionById(selectedHero).name})`}
            className="flex items-center gap-1 sm:gap-2.5 px-2 sm:px-3.5 py-1 sm:py-2 rounded-xl sm:rounded-2xl text-left text-white shadow-lg sm:shadow-2xl transition-all cursor-pointer hover:scale-[1.03] active:scale-[0.97]"
            style={{
              background: 'linear-gradient(135deg, #6366F1 0%, #8B5CF6 100%)',
              border: '1px solid rgba(224, 231, 255, 0.55)',
              boxShadow:
                '0 8px 20px -6px rgba(99, 102, 241, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.25)',
            }}
          >
            <div className="w-5 h-5 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-white/18 flex items-center justify-center overflow-hidden border border-white/25 shrink-0">
              <div className="scale-[0.62] sm:scale-100 origin-center">
                <CompanionAvatarBadge heroId={selectedHero} size="sm" />
              </div>
            </div>
            <div className="leading-none sm:leading-tight max-w-[76px] sm:max-w-none">
              <div className="hidden sm:block text-[10px] font-bold text-indigo-100/95">
                Coding Companion
              </div>
              <div className="text-[10px] sm:text-xs font-extrabold text-white truncate">
                {getCompanionById(selectedHero).name}
              </div>
            </div>
            <ChevronRight className="w-3 h-3 sm:w-4 sm:h-4 text-white/95 shrink-0" />
          </button>
        </div>
      )}

      {/* SELECTED LEVEL LAUNCH SHEET (Clean unboxed typographic level title — zero rounded pill box!) */}
      {selectedNode && (
        <div
          className="fixed inset-x-3 bottom-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:bottom-6 z-[90] w-auto sm:w-[410px] animate-fadeIn"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="rounded-3xl border-2 p-4 sm:p-5 text-white shadow-2xl backdrop-blur-xl"
            style={{
              background:
                'linear-gradient(180deg, rgba(16, 28, 76, 0.95) 0%, rgba(10, 18, 52, 0.97) 100%)',
              borderColor: 'rgba(125, 211, 252, 0.55)',
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-extrabold text-sky-300">
                  <span>Level {selectedNode.globalNumber.toLocaleString()}</span>
                  <span aria-hidden="true" className="text-sky-400/60">·</span>
                  <span className="text-sky-200/90">
                    {selectedNode.isUpcomingHorizon
                      ? selectedNode.chapterTitle
                      : `World ${selectedNode.worldNumber} · Ch. ${selectedNode.chapterIndex}`}
                  </span>
                  {selectedNode.milestone && (
                    <>
                      <span aria-hidden="true" className="text-sky-400/60">·</span>
                      <span className="text-violet-300">{selectedNode.milestone.label}</span>
                    </>
                  )}
                </div>
                <h3 className="mt-1 text-base sm:text-lg font-black tracking-tight leading-snug text-white">
                  {selectedNode.level
                    ? selectedNode.level.title
                    : `${selectedNode.chapterTitle} — Level ${selectedNode.globalNumber.toLocaleString()}`}
                </h3>
                {selectedNode.level?.objective && (
                  <p className="mt-1 text-xs leading-relaxed line-clamp-2 text-slate-200">
                    {selectedNode.level.objective}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close level details"
                className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedNode.lockReason ? (
              <div className="mt-3 rounded-2xl px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 bg-white/8 border border-white/15 text-sky-100">
                <Lock className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                <span>{selectedNode.lockReason}</span>
              </div>
            ) : (
              selectedNode.level && (
                <div className="mt-4 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const lvl = selectedNode.level;
                      setSelectedNodeId(null);
                      if (lvl) onStartLevel(lvl);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-5 rounded-2xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-sm font-black shadow-lg transition-all cursor-pointer active:scale-98"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    <span>
                      {selectedNode.isDone
                        ? `Replay Level ${selectedNode.globalNumber}`
                        : `Play Level ${selectedNode.globalNumber}`}
                    </span>
                  </button>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
};
