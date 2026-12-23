import React from 'react';
import type {
  CodingLabLevelDefinition,
  HeroStyleId,
} from '../../../../api/_lib/coding-lab-game/types';

export interface CompanionDefinition {
  id: HeroStyleId;
  name: string;
  role: string;
  tagline: string;
  description: string;
  abilities: string[];
  accentHex: string;
  secondaryHex: string;
  stageBackdropLight: [string, string];
  stageBackdropDark: [string, string];
  pedestalColor: string;
  specializedWorldLabel?: string;
}

export type CompanionReactionMotion =
  | 'wave'
  | 'hop'
  | 'spin'
  | 'tilt'
  | 'salute'
  | 'boost'
  | 'beep'
  | 'cheer'
  | 'wiggle';

export interface CompanionEmotionReaction {
  emotion: string;
  message: string;
  motion: CompanionReactionMotion;
  badgeColor: string;
}

export const COMPANION_EMOTIONS: Record<HeroStyleId, CompanionEmotionReaction[]> = {
  explorer_bot: [
    { emotion: 'Friendly', message: 'Hi coder! Ready to explore?', motion: 'wave', badgeColor: '#2563EB' },
    { emotion: 'Curious', message: 'Ooh, what puzzle is next?', motion: 'tilt', badgeColor: '#7C3AED' },
    { emotion: 'Proud', message: 'Every step counts—let’s go!', motion: 'cheer', badgeColor: '#E11D48' },
  ],
  sky_bird: [
    { emotion: 'Excited', message: 'Flap-flap! Sky path ahead!', motion: 'hop', badgeColor: '#0284C7' },
    { emotion: 'Curious', message: 'Chirp? I spot a treetop bridge!', motion: 'tilt', badgeColor: '#6366F1' },
    { emotion: 'Joyful', message: 'Soaring high with you!', motion: 'spin', badgeColor: '#EC4899' },
  ],
  star_rocket: [
    { emotion: 'Thrilled', message: '3-2-1… Thrusters warm!', motion: 'boost', badgeColor: '#EF4444' },
    { emotion: 'Playful', message: 'Whoosh! Loop around Saturn!', motion: 'spin', badgeColor: '#6366F1' },
    { emotion: 'Proud', message: 'Cosmic navigation online!', motion: 'hop', badgeColor: '#0284C7' },
  ],
  prism_drone: [
    { emotion: 'Playful', message: 'Twirl-spin! Time to paint!', motion: 'spin', badgeColor: '#EC4899' },
    { emotion: 'Sparkly', message: 'Rainbow logic beams ready!', motion: 'cheer', badgeColor: '#8B5CF6' },
    { emotion: 'Curious', message: 'Scanning a cool pattern!', motion: 'tilt', badgeColor: '#0EA5E9' },
  ],
  builder_mech: [
    { emotion: 'Proud', message: 'Bridge beams locked & sturdy!', motion: 'salute', badgeColor: '#EA580C' },
    { emotion: 'Happy', message: 'Let’s engineer something big!', motion: 'wave', badgeColor: '#0284C7' },
    { emotion: 'Ready', message: 'Crane arm standing by!', motion: 'hop', badgeColor: '#7C3AED' },
  ],
  factory_bot: [
    { emotion: 'Surprised', message: 'Beep-boop! You found me!', motion: 'beep', badgeColor: '#0284C7' },
    { emotion: 'Playful', message: 'Sorting blocks at turbo speed!', motion: 'wiggle', badgeColor: '#6366F1' },
    { emotion: 'Focused', message: 'Conveyor logic calibrated!', motion: 'salute', badgeColor: '#0891B2' },
  ],
  arcade_hero: [
    { emotion: 'Cheerful', message: 'Woohoo! High-score energy!', motion: 'cheer', badgeColor: '#E11D48' },
    { emotion: 'Playful', message: 'Spin jump! Let’s build a game!', motion: 'spin', badgeColor: '#7C3AED' },
    { emotion: 'Excited', message: 'Power-up ready—tap play!', motion: 'hop', badgeColor: '#F97316' },
  ],
  autonomous_rover: [
    { emotion: 'Curious', message: 'Sensors locked on adventure!', motion: 'tilt', badgeColor: '#0EA5E9' },
    { emotion: 'Happy', message: 'All four wheels rolling smooth!', motion: 'wiggle', badgeColor: '#4F46E5' },
    { emotion: 'Proud', message: 'Solar panels fully charged!', motion: 'hop', badgeColor: '#EC4899' },
  ],
  hover_drone: [
    { emotion: 'Playful', message: 'Hover-tilt! Quiet zoomies!', motion: 'tilt', badgeColor: '#0891B2' },
    { emotion: 'Excited', message: '360° scout spin complete!', motion: 'spin', badgeColor: '#6366F1' },
    { emotion: 'Friendly', message: 'Gliding right beside you!', motion: 'hop', badgeColor: '#2563EB' },
  ],
};

export function getCompanionEmotionReaction(
  heroId: HeroStyleId,
  cycleIndex: number
): CompanionEmotionReaction {
  const list = COMPANION_EMOTIONS[heroId] || COMPANION_EMOTIONS.explorer_bot;
  return list[Math.abs(cycleIndex) % list.length];
}

export const CODING_LAB_COMPANIONS: CompanionDefinition[] = [
  {
    id: 'explorer_bot',
    name: 'Explorer Bot',
    role: 'All-Terrain Navigator',
    tagline: 'Agile walking robot',
    description:
      'A cheerful, rounded adventure companion built for maze quests, treasure paths, switches, and logic puzzles across Jaystarbliss worlds.',
    abilities: ['Precision Stepping', 'Smart Visor', 'All-Terrain Boots'],
    accentHex: '#DC2626',
    secondaryHex: '#38BDF8',
    stageBackdropLight: ['#EEF4FF', '#DBEAFE'],
    stageBackdropDark: ['#0F172A', '#1E293B'],
    pedestalColor: '#3B82F6',
  },
  {
    id: 'sky_bird',
    name: 'Sky Bird',
    role: 'Canopy Rescue Flyer',
    tagline: 'Canopy rescue flyer',
    description:
      'An expressive sky-blue feathered explorer wearing a classic ranger cap, able to glide across treetops and safely carry twigs and rescued chicks.',
    abilities: ['Canopy Glide', 'Swoop Pickup', 'Nest Builder'],
    accentHex: '#0284C7',
    secondaryHex: '#38BDF8',
    stageBackdropLight: ['#E0F2FE', '#EDE9FE'],
    stageBackdropDark: ['#0C2338', '#172554'],
    pedestalColor: '#0EA5E9',
    specializedWorldLabel: 'World 2 · Skybound Rescue',
  },
  {
    id: 'star_rocket',
    name: 'Star Rocket',
    role: 'Orbital Flight Craft',
    tagline: 'Orbital thruster craft',
    description:
      'A sleek crimson-and-pearl spacecraft equipped with calibrated altitude thrusters, fuel cells, and precision orbital docking controls.',
    abilities: ['Altitude Bands', 'Hyper Boost', 'Orbital Docking'],
    accentHex: '#EF4444',
    secondaryHex: '#38BDF8',
    stageBackdropLight: ['#E0E7FF', '#EDE9FE'],
    stageBackdropDark: ['#090E24', '#1A1740'],
    pedestalColor: '#6366F1',
    specializedWorldLabel: 'World 3 · Rocket Frontier',
  },
  {
    id: 'prism_drone',
    name: 'Prism Drone',
    role: 'Pattern Painter Drone',
    tagline: 'Pattern painter drone',
    description:
      'A radiant floating studio drone with an orbiting light ring and precision colour nozzle that stamps symmetrical art and geometric mosaics.',
    abilities: ['Colour Stamping', 'Symmetry Grid', 'Hover Precision'],
    accentHex: '#EC4899',
    secondaryHex: '#38BDF8',
    stageBackdropLight: ['#FCE7F3', '#EDE9FE'],
    stageBackdropDark: ['#24112B', '#161D3A'],
    pedestalColor: '#EC4899',
    specializedWorldLabel: 'World 4 · Pattern Planet',
  },
  {
    id: 'builder_mech',
    name: 'Builder Mech',
    role: 'Engineering & Bridge Mech',
    tagline: 'Bridge & crane mech',
    description:
      'A sturdy tangerine-orange engineering companion with articulated crane arms designed to lift beams, lay pillars, and assemble canyon bridges.',
    abilities: ['Beam Placement', 'Crane Lift', 'Load Testing'],
    accentHex: '#EA580C',
    secondaryHex: '#0EA5E9',
    stageBackdropLight: ['#FFEDD5', '#E0F2FE'],
    stageBackdropDark: ['#2B1810', '#1E293B'],
    pedestalColor: '#F97316',
    specializedWorldLabel: 'World 5 · Builder’s Bay',
  },
  {
    id: 'factory_bot',
    name: 'Factory Bot',
    role: 'Automation Specialist',
    tagline: 'Conveyor sorting bot',
    description:
      'A nimble cobalt-and-ceramic robotics operator with an optical scanner visor and smart gripper built for high-speed assembly lines.',
    abilities: ['Optical Scanner', 'Smart Diverter', 'Function Cycles'],
    accentHex: '#0284C7',
    secondaryHex: '#22D3EE',
    stageBackdropLight: ['#E0F2FE', '#F1F5F9'],
    stageBackdropDark: ['#0B1F33', '#16253A'],
    pedestalColor: '#06B6D4',
    specializedWorldLabel: 'World 7–8 · Automation & Functions',
  },
  {
    id: 'arcade_hero',
    name: 'Arcade Hero',
    role: 'Interactive Arcade Star',
    tagline: 'Interactive game star',
    description:
      'An upbeat star adventurer in bright red sneakers who jumps, collects coins, dodges hazards, and brings student-coded games to life.',
    abilities: ['Live Controls', 'Coin Dash', 'Game Creator'],
    accentHex: '#E11D48',
    secondaryHex: '#6366F1',
    stageBackdropLight: ['#FFE4E6', '#EDE9FE'],
    stageBackdropDark: ['#2A1220', '#1E1B4B'],
    pedestalColor: '#FB7185',
    specializedWorldLabel: 'World 10 · Creator Universe',
  },
  {
    id: 'autonomous_rover',
    name: 'Solar Rover',
    role: 'Field Exploration Rover',
    tagline: '4-wheel field rover',
    description:
      'A smooth four-wheel robotic explorer powered by dual solar wings and a panoramic sensor mast for rugged terrain and trail missions.',
    abilities: ['Solar Drive', '4-Wheel Traction', 'Sensor Mast'],
    accentHex: '#0EA5E9',
    secondaryHex: '#6366F1',
    stageBackdropLight: ['#E0F2FE', '#EDE9FE'],
    stageBackdropDark: ['#0D2136', '#1E1B4B'],
    pedestalColor: '#0284C7',
  },
  {
    id: 'hover_drone',
    name: 'Hover Drone',
    role: 'Quiet Aerial Scout',
    tagline: 'Silent hover scout',
    description:
      'A streamlined quad-rotor scouting drone with soft halo guards and a friendly glowing optic lens that glides effortlessly over pathways.',
    abilities: ['Quiet Hover', '360° Optic Lens', 'Quick Turns'],
    accentHex: '#0891B2',
    secondaryHex: '#38BDF8',
    stageBackdropLight: ['#CFFAFE', '#E0F2FE'],
    stageBackdropDark: ['#082F49', '#0F2536'],
    pedestalColor: '#06B6D4',
  },
];

export const COMPANION_BY_ID: Record<HeroStyleId, CompanionDefinition> =
  CODING_LAB_COMPANIONS.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<HeroStyleId, CompanionDefinition>
  );

export function getCompanionById(id?: HeroStyleId | null): CompanionDefinition {
  if (id && COMPANION_BY_ID[id]) return COMPANION_BY_ID[id];
  return COMPANION_BY_ID.explorer_bot;
}

export interface LevelCompanionRestriction {
  restricted: boolean;
  requiredHero: HeroStyleId | null;
  allowedHeroes: HeroStyleId[];
  reason: string | null;
}

/**
 * Authoritative runtime + UI companion restriction resolver.
 * Specialized physics/action levels require the companion equipped for that mission's mechanics
 * (e.g. Flight -> Star Rocket, Bird Rescue -> Sky Bird, Pattern -> Prism Drone, Construction -> Builder Mech,
 * Factory -> Factory Bot, Arcade/Creator -> Arcade Hero).
 * Standard navigation levels allow students to switch freely across all companions.
 */
export function resolveLevelCompanionRestriction(
  level?: CodingLabLevelDefinition | null
): LevelCompanionRestriction {
  const allHeroIds = CODING_LAB_COMPANIONS.map((c) => c.id);
  if (!level) {
    return {
      restricted: false,
      requiredHero: null,
      allowedHeroes: allHeroIds,
      reason: null,
    };
  }

  const engine = level.engineType || 'navigation';

  if (engine === 'flight' || level.flightConfig) {
    return {
      restricted: true,
      requiredHero: 'star_rocket',
      allowedHeroes: ['star_rocket'],
      reason:
        'This mission requires Star Rocket because of its special flight capabilities. Other companions cannot be used for this mission.',
    };
  }

  if (level.birdRescueConfig) {
    return {
      restricted: true,
      requiredHero: 'sky_bird',
      allowedHeroes: ['sky_bird'],
      reason:
        'This mission requires Sky Bird because of its canopy gliding and nest rescue abilities. Other companions cannot be used for this mission.',
    };
  }

  if (engine === 'pattern' || level.patternConfig) {
    return {
      restricted: true,
      requiredHero: 'prism_drone',
      allowedHeroes: ['prism_drone'],
      reason:
        'This mission requires Prism Drone because of its precision colour-stamping nozzle. Other companions cannot be used for this mission.',
    };
  }

  if (engine === 'construction' || level.constructionConfig) {
    return {
      restricted: true,
      requiredHero: 'builder_mech',
      allowedHeroes: ['builder_mech'],
      reason:
        'This mission requires Builder Mech because of its heavy crane arm for placing bridge beams. Other companions cannot be used for this mission.',
    };
  }

  if (engine === 'automation' || level.automationConfig) {
    return {
      restricted: true,
      requiredHero: 'factory_bot',
      allowedHeroes: ['factory_bot'],
      reason:
        'This mission requires Factory Bot because of its optical conveyor scanner and sorting gripper. Other companions cannot be used for this mission.',
    };
  }

  if (engine === 'arcade' || engine === 'creator' || level.arcadeConfig || level.creatorConfig) {
    return {
      restricted: true,
      requiredHero: 'arcade_hero',
      allowedHeroes: ['arcade_hero'],
      reason:
        'This mission requires Arcade Hero because of its live arcade jump and coin-dash controls. Other companions cannot be used for this mission.',
    };
  }

  return {
    restricted: false,
    requiredHero: null,
    allowedHeroes: allHeroIds,
    reason: null,
  };
}

/**
 * Resolves the exact hero rendered in gameplay for a level and student preference.
 * Enforces mandatory level companions consistently across UI and 3D runtime.
 */
export function resolveEffectiveHeroForLevel(
  level: CodingLabLevelDefinition | null | undefined,
  preferredHero: HeroStyleId
): HeroStyleId {
  const restriction = resolveLevelCompanionRestriction(level);
  if (restriction.restricted && restriction.requiredHero) {
    return restriction.requiredHero;
  }
  return COMPANION_BY_ID[preferredHero] ? preferredHero : 'explorer_bot';
}

/**
 * Crisp, character-accurate illustrated avatar portrait used in compact surfaces
 * (such as the Account Dropdown and selector thumbnail strips) so the actual
 * companion is always recognisable rather than showing a generic robot icon.
 */
export const CompanionAvatarBadge: React.FC<{
  heroId: HeroStyleId;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ heroId, size = 'md', className = '' }) => {
  const companion = getCompanionById(heroId);
  const dimClass =
    size === 'sm' ? 'w-9 h-9 rounded-xl' : size === 'lg' ? 'w-14 h-14 rounded-2xl' : 'w-11 h-11 rounded-xl';

  return (
    <div
      className={`relative shrink-0 overflow-hidden flex items-center justify-center shadow-xs ${dimClass} ${className}`}
      style={{
        background: `linear-gradient(145deg, ${companion.accentHex}22, ${companion.secondaryHex}30)`,
      }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="w-full h-full">
        <defs>
          <radialGradient id={`bg-${heroId}`} cx="50%" cy="35%" r="65%">
            <stop offset="0%" stopColor={companion.secondaryHex} stopOpacity="0.32" />
            <stop offset="100%" stopColor={companion.accentHex} stopOpacity="0.16" />
          </radialGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill={`url(#bg-${heroId})`} />

        {heroId === 'explorer_bot' && (
          <g>
            <line x1="32" y1="10" x2="32" y2="17" stroke="#94A3B8" strokeWidth="3" strokeLinecap="round" />
            <circle cx="32" cy="9" r="3.2" fill="#38BDF8" />
            <rect x="17" y="17" width="30" height="24" rx="10" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
            <rect x="21" y="23" width="22" height="11" rx="5.5" fill="#0F172A" />
            <circle cx="27.5" cy="28.5" r="2.8" fill="#38BDF8" />
            <circle cx="36.5" cy="28.5" r="2.8" fill="#38BDF8" />
            <rect x="22" y="42" width="20" height="14" rx="6" fill="#DC2626" />
            <rect x="27" y="46" width="10" height="5" rx="2.5" fill="#FDE047" />
          </g>
        )}

        {heroId === 'sky_bird' && (
          <g>
            <ellipse cx="14" cy="36" rx="7" ry="10" transform="rotate(-22 14 36)" fill="#0284C7" />
            <ellipse cx="50" cy="36" rx="7" ry="10" transform="rotate(22 50 36)" fill="#0284C7" />
            <circle cx="32" cy="35" r="16" fill="#38BDF8" />
            <ellipse cx="32" cy="41" rx="11" ry="9" fill="#F8FAFC" />
            <ellipse cx="32" cy="19" rx="14" ry="4" fill="#B45309" />
            <path d="M22 19 C22 11 42 11 42 19 Z" fill="#D97706" />
            <circle cx="26.5" cy="31" r="2.7" fill="#0F172A" />
            <circle cx="37.5" cy="31" r="2.7" fill="#0F172A" />
            <circle cx="27.3" cy="30.2" r="0.9" fill="#FFFFFF" />
            <circle cx="38.3" cy="30.2" r="0.9" fill="#FFFFFF" />
            <path d="M28.5 34.5 L35.5 34.5 L32 40.5 Z" fill="#F59E0B" />
          </g>
        )}

        {heroId === 'star_rocket' && (
          <g transform="rotate(32 32 32)">
            <path d="M24 44 L17 52 L24 50 Z" fill="#DC2626" />
            <path d="M40 44 L47 52 L40 50 Z" fill="#DC2626" />
            <path d="M24 22 C24 12 32 7 32 7 C32 7 40 12 40 22 L40 44 C40 47 24 47 24 44 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.2" />
            <path d="M24.8 21 C25.8 13 32 8 32 8 C32 8 38.2 13 39.2 21 Z" fill="#EF4444" />
            <circle cx="32" cy="29" r="5.5" fill="#38BDF8" stroke="#0F172A" strokeWidth="2" />
            <path d="M27 47 L37 47 L32 58 Z" fill="#F59E0B" />
            <path d="M29.5 47 L34.5 47 L32 54 Z" fill="#FEF08A" />
          </g>
        )}

        {heroId === 'prism_drone' && (
          <g>
            <ellipse cx="32" cy="32" rx="22" ry="8" fill="none" stroke="#38BDF8" strokeWidth="3" />
            <rect x="20" y="19" width="24" height="24" rx="9" fill="#EC4899" />
            <rect x="24" y="25" width="16" height="9" rx="4.5" fill="#1E1B4B" />
            <circle cx="29" cy="29.5" r="2.2" fill="#38BDF8" />
            <circle cx="35" cy="29.5" r="2.2" fill="#F472B6" />
            <path d="M27 44 L37 44 L32 53 Z" fill="#FACC15" />
          </g>
        )}

        {heroId === 'builder_mech' && (
          <g>
            <rect x="13" y="42" width="10" height="14" rx="4" fill="#1E293B" />
            <rect x="41" y="42" width="10" height="14" rx="4" fill="#1E293B" />
            <rect x="17" y="21" width="30" height="25" rx="8" fill="#F59E0B" />
            <rect x="22" y="26" width="20" height="10" rx="4" fill="#0F172A" />
            <circle cx="28" cy="31" r="2.3" fill="#38BDF8" />
            <circle cx="36" cy="31" r="2.3" fill="#38BDF8" />
            <rect x="27" y="13" width="10" height="8" rx="4" fill="#EA580C" />
            <rect x="44" y="18" width="9" height="5" rx="2.5" transform="rotate(-24 44 18)" fill="#64748B" />
          </g>
        )}

        {heroId === 'factory_bot' && (
          <g>
            <rect x="21" y="34" width="22" height="20" rx="8" fill="#0284C7" />
            <rect x="18" y="14" width="28" height="20" rx="8" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
            <rect x="22" y="19" width="20" height="9" rx="4.5" fill="#0F172A" />
            <rect x="25" y="22" width="14" height="3" rx="1.5" fill="#22D3EE" />
            <rect x="44" y="38" width="10" height="5" rx="2.5" fill="#F59E0B" />
            <rect x="10" y="38" width="10" height="5" rx="2.5" fill="#F59E0B" />
          </g>
        )}

        {heroId === 'arcade_hero' && (
          <g>
            <path d="M32 9 L36 18 L43 16 L38 22 L26 22 L21 16 L28 18 Z" fill="#F59E0B" />
            <circle cx="32" cy="33" r="15" fill="#FACC15" />
            <circle cx="26.5" cy="31" r="2.7" fill="#0F172A" />
            <circle cx="37.5" cy="31" r="2.7" fill="#0F172A" />
            <circle cx="27.3" cy="30.2" r="0.9" fill="#FFFFFF" />
            <circle cx="38.3" cy="30.2" r="0.9" fill="#FFFFFF" />
            <path d="M27.5 37 Q32 41 36.5 37" fill="none" stroke="#92400E" strokeWidth="2.2" strokeLinecap="round" />
            <rect x="20" y="47" width="10" height="7" rx="3.5" fill="#E11D48" />
            <rect x="34" y="47" width="10" height="7" rx="3.5" fill="#E11D48" />
          </g>
        )}

        {heroId === 'autonomous_rover' && (
          <g>
            <rect x="10" y="39" width="9" height="14" rx="4" fill="#1E293B" />
            <rect x="45" y="39" width="9" height="14" rx="4" fill="#1E293B" />
            <rect x="16" y="30" width="32" height="18" rx="8" fill="#0EA5E9" />
            <rect x="20" y="35" width="24" height="6" rx="3" fill="#0F172A" />
            <circle cx="27" cy="38" r="2" fill="#FACC15" />
            <circle cx="37" cy="38" r="2" fill="#FACC15" />
            <rect x="30" y="18" width="4" height="12" rx="2" fill="#CBD5E1" />
            <rect x="22" y="12" width="20" height="9" rx="4.5" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.2" />
            <circle cx="32" cy="16.5" r="2.8" fill="#0284C7" />
          </g>
        )}

        {heroId === 'hover_drone' && (
          <g>
            <ellipse cx="16" cy="24" rx="9" ry="3.5" fill="#94A3B8" opacity="0.8" />
            <ellipse cx="48" cy="24" rx="9" ry="3.5" fill="#94A3B8" opacity="0.8" />
            <line x1="16" y1="26" x2="26" y2="33" stroke="#334155" strokeWidth="3.5" strokeLinecap="round" />
            <line x1="48" y1="26" x2="38" y2="33" stroke="#334155" strokeWidth="3.5" strokeLinecap="round" />
            <ellipse cx="32" cy="36" rx="15" ry="12" fill="#10B981" />
            <circle cx="32" cy="36" r="6.5" fill="#0F172A" />
            <circle cx="32" cy="36" r="3.4" fill="#38BDF8" />
            <circle cx="33.5" cy="34.5" r="1.1" fill="#FFFFFF" />
          </g>
        )}
      </svg>
    </div>
  );
};
