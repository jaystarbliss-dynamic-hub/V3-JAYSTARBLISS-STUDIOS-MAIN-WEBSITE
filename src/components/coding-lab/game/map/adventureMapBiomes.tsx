import React from 'react';
import type { PathArchetype } from './adventureMapGeometry';

export interface WorldBiomePalette {
  worldNumber: number;
  name: string;
  bgGradientLight: string;
  bgGradientDark: string;
  grassTop: string;
  grassMid: string;
  grassShade: string;
  cliffLight: string;
  cliffMid: string;
  cliffDark: string;
  cloudTint: string;
  accentPrimary: string;
  accentSecondary: string;
  isSpaceBiome?: boolean;
}

export const WORLD_BIOME_PALETTES: Record<number, WorldBiomePalette> = {
  1: {
    worldNumber: 1,
    name: "Explorer's Launchpad",
    bgGradientLight:
      'linear-gradient(180deg, #3298FF 0%, #58B9FF 34%, #8ED8FF 68%, #C3EBFF 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #102554 0%, #193A73 48%, #224B8A 100%)',
    grassTop: '#9BE83B',
    grassMid: '#5BC22F',
    grassShade: '#2F8F3B',
    cliffLight: '#B7937B',
    cliffMid: '#8C6858',
    cliffDark: '#5B403E',
    cloudTint: '#D8ECFF',
    accentPrimary: '#168BFF',
    accentSecondary: '#F97316',
  },
  2: {
    worldNumber: 2,
    name: 'Skybound Rescue',
    bgGradientLight:
      'linear-gradient(180deg, #2784F5 0%, #4BAEFF 38%, #8CD2FF 74%, #3298FF 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #0E2350 0%, #16376B 52%, #102554 100%)',
    grassTop: '#8EE446',
    grassMid: '#4FB838',
    grassShade: '#287D3E',
    cliffLight: '#AE8B76',
    cliffMid: '#836154',
    cliffDark: '#543B3C',
    cloudTint: '#D4E9FF',
    accentPrimary: '#0EA5E9',
    accentSecondary: '#F97316',
  },
  3: {
    worldNumber: 3,
    name: 'Rocket Frontier',
    bgGradientLight:
      'linear-gradient(180deg, #2C67E8 0%, #4C8BF5 44%, #84BDFF 82%, #3298FF 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #101D54 0%, #1B2F78 50%, #14275E 100%)',
    grassTop: '#93C5FD',
    grassMid: '#3B82F6',
    grassShade: '#1D4ED8',
    cliffLight: '#94A3B8',
    cliffMid: '#64748B',
    cliffDark: '#334155',
    cloudTint: '#DBEAFE',
    accentPrimary: '#2563EB',
    accentSecondary: '#F97316',
  },
  4: {
    worldNumber: 4,
    name: 'Pattern Planet',
    bgGradientLight:
      'linear-gradient(180deg, #5B6CF9 0%, #8693FF 44%, #C4B5FD 80%, #4C8BF5 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #1E1B5C 0%, #312578 52%, #191B52 100%)',
    grassTop: '#C4B5FD',
    grassMid: '#8B5CF6',
    grassShade: '#5B21B6',
    cliffLight: '#BA92A8',
    cliffMid: '#8E6786',
    cliffDark: '#5E4161',
    cloudTint: '#EDE9FE',
    accentPrimary: '#8B5CF6',
    accentSecondary: '#EC4899',
  },
  5: {
    worldNumber: 5,
    name: "Builder's Bay",
    bgGradientLight:
      'linear-gradient(180deg, #3388F7 0%, #60B2FF 44%, #A5D8FF 80%, #5B6CF9 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #17254E 0%, #243666 50%, #1A1B54 100%)',
    grassTop: '#9AE344',
    grassMid: '#5EB831',
    grassShade: '#358038',
    cliffLight: '#C79474',
    cliffMid: '#9B6B51',
    cliffDark: '#6A4638',
    cloudTint: '#FFE4D6',
    accentPrimary: '#EA580C',
    accentSecondary: '#0284C7',
  },
  6: {
    worldNumber: 6,
    name: 'Logic Wilds',
    bgGradientLight:
      'linear-gradient(180deg, #2188EB 0%, #4BC0FF 46%, #99E2FF 82%, #3388F7 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #0D294D 0%, #143F6B 52%, #17254E 100%)',
    grassTop: '#A3DF52',
    grassMid: '#65B83B',
    grassShade: '#378234',
    cliffLight: '#C99A6B',
    cliffMid: '#996D47',
    cliffDark: '#66462F',
    cloudTint: '#FEF3C7',
    accentPrimary: '#0891B2',
    accentSecondary: '#D97706',
  },
  7: {
    worldNumber: 7,
    name: 'Factory Frontier',
    bgGradientLight:
      'linear-gradient(180deg, #3A68D8 0%, #6596F2 42%, #A6C8FA 78%, #2188EB 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #132145 0%, #1E3263 50%, #0D294D 100%)',
    grassTop: '#94A3B8',
    grassMid: '#64748B',
    grassShade: '#334155',
    cliffLight: '#A88E84',
    cliffMid: '#7C6461',
    cliffDark: '#513F42',
    cloudTint: '#DBEAFE',
    accentPrimary: '#0284C7',
    accentSecondary: '#F97316',
  },
  8: {
    worldNumber: 8,
    name: 'Function City',
    bgGradientLight:
      'linear-gradient(180deg, #1E256E 0%, #3743A6 44%, #5B6CE0 78%, #3A68D8 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #0F143D 0%, #1D266B 52%, #132145 100%)',
    grassTop: '#7DD3FC',
    grassMid: '#0284C7',
    grassShade: '#0C4A6E',
    cliffLight: '#64748B',
    cliffMid: '#475569',
    cliffDark: '#1E293B',
    cloudTint: '#C7D2FE',
    accentPrimary: '#38BDF8',
    accentSecondary: '#818CF8',
    isSpaceBiome: true,
  },
  9: {
    worldNumber: 9,
    name: 'Debugging District',
    bgGradientLight:
      'linear-gradient(180deg, #17124A 0%, #2D217D 42%, #4C36AD 78%, #1E256E 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #0C0929 0%, #1B1352 50%, #0F143D 100%)',
    grassTop: '#67E8F9',
    grassMid: '#0EA5E9',
    grassShade: '#1E3A8A',
    cliffLight: '#6366A3',
    cliffMid: '#41447A',
    cliffDark: '#26284F',
    cloudTint: '#DDD6FE',
    accentPrimary: '#06B6D4',
    accentSecondary: '#EC4899',
    isSpaceBiome: true,
  },
  10: {
    worldNumber: 10,
    name: 'Creator Universe',
    bgGradientLight:
      'linear-gradient(180deg, #0D092B 0%, #1F155C 40%, #3E218A 76%, #17124A 100%)',
    bgGradientDark:
      'linear-gradient(180deg, #060417 0%, #140D3D 48%, #291563 100%)',
    grassTop: '#C084FC',
    grassMid: '#8B5CF6',
    grassShade: '#5B21B6',
    cliffLight: '#6F509E',
    cliffMid: '#4B3278',
    cliffDark: '#2D1C4F',
    cloudTint: '#E9D5FF',
    accentPrimary: '#A855F7',
    accentSecondary: '#38BDF8',
    isSpaceBiome: true,
  },
};

export function getWorldBiomePalette(worldNumber: number): WorldBiomePalette {
  return WORLD_BIOME_PALETTES[worldNumber] || WORLD_BIOME_PALETTES[1];
}

/**
 * Volumetric Billowy Cloud Bank cluster (multi-layered sunlit puffs with cool lavender-blue undersides).
 */
const CloudBank: React.FC<{
  x: number;
  y: number;
  scale?: number;
  tint: string;
  opacity?: number;
}> = ({ x, y, scale = 1, tint, opacity = 0.94 }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`} opacity={opacity}>
    {/* Soft cool shaded underside */}
    <path
      d="M -135 34 Q -138 6 -104 4 Q -90 -24 -50 -20 Q -26 -44 18 -38 Q 58 -40 78 -14 Q 116 -14 130 12 Q 150 20 142 42 Q 134 58 100 58 L -108 58 Q -138 56 -135 34 Z"
      fill={tint}
    />
    {/* Bright sunlit top puffs */}
    <circle cx="-86" cy="18" r="36" fill="#FFFFFF" />
    <circle cx="-38" cy="-4" r="46" fill="#FFFFFF" />
    <circle cx="20" cy="-14" r="52" fill="#FFFFFF" />
    <circle cx="72" cy="4" r="40" fill="#FFFFFF" />
    <circle cx="110" cy="22" r="28" fill="#FFFFFF" />
    <rect x="-100" y="18" width="214" height="32" rx="16" fill="#FFFFFF" />
    {/* Soft cool shadow lip along bottom */}
    <path
      d="M -104 46 Q -30 38 40 44 T 122 42 Q 112 56 84 56 L -90 56 Q -108 54 -104 46 Z"
      fill={tint}
      opacity="0.72"
    />
  </g>
);

/**
 * Volumetric Storybook Tree (broadleaf or pine) matching the sunlit Pixar-style foliage.
 */
const StorybookTree: React.FC<{
  x: number;
  y: number;
  scale?: number;
  variant?: 'broad' | 'pine';
}> = ({ x, y, scale = 1, variant = 'broad' }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    {/* Ground shadow */}
    <ellipse cx="0" cy="50" rx="22" ry="7" fill="#1E3A2F" opacity="0.28" />
    {/* Curved shaded trunk */}
    <path d="M -6 48 Q -4 26 -7 12 L 7 12 Q 5 28 8 48 Z" fill="#6E4427" />
    <path d="M -5 48 Q -3 28 -4 14 L 1 14 Q 0 28 1 48 Z" fill="#8C5935" />
    {variant === 'pine' ? (
      <>
        <path d="M -30 22 L 0 -18 L 30 22 Q 0 30 -30 22 Z" fill="#2A7D38" />
        <path d="M -26 4 L 0 -34 L 26 4 Q 0 12 -26 4 Z" fill="#3FA13A" />
        <path d="M -19 -14 L 0 -48 L 19 -14 Q 0 -7 -19 -14 Z" fill="#6ED13C" />
        <path d="M -12 -24 L 0 -48 L 6 -24 Z" fill="#A6EB4B" opacity="0.65" />
      </>
    ) : (
      <>
        <circle cx="-18" cy="4" r="20" fill="#2F8E37" />
        <circle cx="18" cy="6" r="19" fill="#2C8235" />
        <circle cx="0" cy="-14" r="26" fill="#52BA31" />
        <circle cx="-12" cy="-10" r="17" fill="#7DE03B" />
        <circle cx="6" cy="-24" r="15" fill="#9CEB49" />
        <circle cx="-2" cy="-28" r="8" fill="#C7F772" opacity="0.72" />
      </>
    )}
  </g>
);

/**
 * Faceted 3D Floating Sky-Island (Sunlit grassy terrace + jagged volumetric cliff crags + boulders).
 */
const FloatingCliffIsland: React.FC<{
  cx: number;
  cy: number;
  rx: number;
  depth: number;
  palette: WorldBiomePalette;
  uid: string;
  withWaterfall?: boolean;
}> = ({ cx, cy, rx, depth, palette, uid, withWaterfall = false }) => {
  const left = cx - rx;
  const right = cx + rx;
  return (
    <g>
      <defs>
        <linearGradient id={`grass-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.grassTop} />
          <stop offset="55%" stopColor={palette.grassMid} />
          <stop offset="100%" stopColor={palette.grassShade} />
        </linearGradient>
        <linearGradient id={`cliff-l-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.cliffLight} />
          <stop offset="100%" stopColor={palette.cliffMid} />
        </linearGradient>
        <linearGradient id={`cliff-r-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.cliffMid} />
          <stop offset="100%" stopColor={palette.cliffDark} />
        </linearGradient>
      </defs>

      {/* Main Faceted Floating Rocky Cliff Underside */}
      <polygon
        points={`${left + 8},${cy + 14} ${cx - rx * 0.56},${cy + depth * 0.62} ${cx - rx * 0.14},${cy + depth} ${cx + rx * 0.28},${cy + depth * 0.84} ${cx + rx * 0.68},${cy + depth * 0.55} ${right - 8},${cy + 12}`}
        fill={`url(#cliff-r-${uid})`}
      />
      {/* Sunlit Left Rock Facet */}
      <polygon
        points={`${left + 8},${cy + 14} ${cx - rx * 0.12},${cy + 26} ${cx - rx * 0.14},${cy + depth} ${cx - rx * 0.56},${cy + depth * 0.62}`}
        fill={`url(#cliff-l-${uid})`}
      />
      {/* Mid Shadow Crag Ridge */}
      <polygon
        points={`${cx - rx * 0.12},${cy + 26} ${cx + rx * 0.34},${cy + 22} ${cx + rx * 0.28},${cy + depth * 0.84} ${cx - rx * 0.14},${cy + depth}`}
        fill={palette.cliffMid}
        opacity="0.72"
      />
      {/* Deep Under-Rim Cliff Shadow */}
      <path
        d={`M ${left + 4} ${cy + 16} Q ${cx} ${cy + 46} ${right - 4} ${cy + 14} L ${right - 12} ${cy + 28} Q ${cx} ${cy + 58} ${left + 12} ${cy + 28} Z`}
        fill="#1E152A"
        opacity="0.22"
      />

      {/* Lush Sunlit Grassy Terrace Top */}
      <ellipse cx={cx} cy={cy + 2} rx={rx} ry={Math.max(30, rx * 0.22)} fill={`url(#grass-${uid})`} />
      {/* Overhanging Grass Lip Lobes */}
      <path
        d={`M ${left} ${cy + 2} Q ${left + rx * 0.25} ${cy + 28} ${left + rx * 0.52} ${cy + 16} Q ${cx} ${cy + 34} ${right - rx * 0.45} ${cy + 18} Q ${right - rx * 0.18} ${cy + 28} ${right} ${cy + 2} Q ${cx} ${cy + 22} ${left} ${cy + 2} Z`}
        fill={palette.grassShade}
      />
      {/* Warm sunlit highlight rim on top grass */}
      <ellipse
        cx={cx - rx * 0.08}
        cy={cy - Math.max(6, rx * 0.06)}
        rx={rx * 0.78}
        ry={Math.max(14, rx * 0.11)}
        fill={palette.grassTop}
        opacity="0.58"
      />

      {/* Animated Cascading Waterfall off cliff edge with flowing foam streaks, falling droplets & pulsing mist */}
      {withWaterfall && (
        <g>
          <defs>
            <linearGradient id={`wf-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F0F9FF" />
              <stop offset="16%" stopColor="#7DD3FC" />
              <stop offset="56%" stopColor="#0EA5E9" />
              <stop offset="88%" stopColor="#0284C7" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#E0F2FE" stopOpacity="0.18" />
            </linearGradient>
          </defs>
          {/* Rocky pool lip feeding the waterfall */}
          <ellipse cx={cx + rx * 0.25} cy={cy + 9} rx={rx * 0.16} ry={7} fill="#38BDF8" opacity="0.85" />
          <ellipse cx={cx + rx * 0.25} cy={cy + 9} rx={rx * 0.11} ry={4} fill="#E0F7FF" opacity="0.9" />
          {/* Main shimmering water curtain */}
          <path
            d={`M ${cx + rx * 0.36} ${cy + 9} Q ${cx + rx * 0.52} ${cy + 26} ${cx + rx * 0.57} ${cy + depth * 1.18} L ${cx + rx * 0.24} ${cy + depth * 1.18} Q ${cx + rx * 0.22} ${cy + 30} ${cx + rx * 0.14} ${cy + 10} Z`}
            fill={`url(#wf-${uid})`}
          />
          {/* Animated flowing white foam ribbons */}
          <path
            d={`M ${cx + rx * 0.23} ${cy + 11} Q ${cx + rx * 0.31} ${cy + 58} ${cx + rx * 0.34} ${cy + depth * 1.12}`}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray="16 14"
            className="jb-waterfall-flow"
            strokeOpacity="0.92"
          />
          <path
            d={`M ${cx + rx * 0.33} ${cy + 13} Q ${cx + rx * 0.42} ${cy + 64} ${cx + rx * 0.45} ${cy + depth * 1.1}`}
            fill="none"
            stroke="#E0F2FE"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray="12 18"
            className="jb-waterfall-flow-fast"
            strokeOpacity="0.9"
          />
          <path
            d={`M ${cx + rx * 0.41} ${cy + 16} Q ${cx + rx * 0.49} ${cy + 68} ${cx + rx * 0.53} ${cy + depth * 1.05}`}
            fill="none"
            stroke="#BAE6FD"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray="10 14"
            className="jb-waterfall-flow"
            strokeOpacity="0.82"
          />
          {/* Crest whitewater foam cap */}
          <path
            d={`M ${cx + rx * 0.14} ${cy + 11} Q ${cx + rx * 0.26} ${cy + 17} ${cx + rx * 0.37} ${cy + 11}`}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="4"
            strokeLinecap="round"
            opacity="0.95"
          />
          {/* Billowing animated splash mist puffs at base */}
          <g className="jb-mist-pulse">
            <circle cx={cx + rx * 0.28} cy={cy + depth * 1.14} r="20" fill="#FFFFFF" opacity="0.88" />
            <circle cx={cx + rx * 0.44} cy={cy + depth * 1.16} r="23" fill="#E0F2FE" opacity="0.86" />
            <circle cx={cx + rx * 0.56} cy={cy + depth * 1.13} r="15" fill="#FFFFFF" opacity="0.8" />
          </g>
        </g>
      )}
    </g>
  );
};

/**
 * Iconic Rocket Launchpad Landmark (Left foreground in reference image):
 * Circular glowing blue-and-white platform, flanking sci-fi towers, and gleaming red/white Space Rocket.
 */
const RocketLaunchpadLandmark: React.FC<{ x: number; y: number; scale?: number }> = ({
  x,
  y,
  scale = 1,
}) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    {/* Multi-tier Circular Glowing Launchpad Deck */}
    <ellipse cx="0" cy="44" rx="112" ry="30" fill="#475569" />
    <ellipse cx="0" cy="36" rx="112" ry="28" fill="#CBD5E1" />
    <ellipse cx="0" cy="30" rx="104" ry="24" fill="#F8FAFC" />
    {/* Glowing Sky-Blue Launch Ring */}
    <ellipse
      cx="0"
      cy="34"
      rx="92"
      ry="19"
      fill="none"
      stroke="#38BDF8"
      strokeWidth="6"
    />
    <ellipse cx="0" cy="24" rx="76" ry="16" fill="#E2E8F0" />

    {/* Left & Right Sci-Fi Control Towers */}
    <g transform="translate(-74, -42)">
      <rect x="0" y="18" width="26" height="54" rx="5" fill="#CBD5E1" />
      <rect x="4" y="20" width="10" height="50" rx="3" fill="#F8FAFC" />
      <rect x="3" y="28" width="20" height="6" rx="2" fill="#38BDF8" />
      <rect x="6" y="4" width="14" height="16" rx="4" fill="#94A3B8" />
      <line x1="13" y1="-8" x2="13" y2="4" stroke="#F8FAFC" strokeWidth="3" strokeLinecap="round" />
    </g>
    <g transform="translate(52, -26)">
      <rect x="0" y="16" width="28" height="42" rx="6" fill="#CBD5E1" />
      <rect x="4" y="18" width="12" height="38" rx="3" fill="#F8FAFC" />
      <rect x="3" y="24" width="22" height="5" rx="2" fill="#38BDF8" />
      <rect x="8" y="4" width="12" height="14" rx="3" fill="#94A3B8" />
    </g>

    {/* Iconic White & Crimson-Orange Space Rocket */}
    <g transform="translate(0, -40)">
      {/* Side Stabilizer Fins */}
      <path d="M -26 40 Q -48 52 -44 74 L -20 62 Z" fill="#EA4325" />
      <path d="M 26 40 Q 48 52 44 74 L 20 62 Z" fill="#C92A1D" />
      {/* Center Nozzle */}
      <path d="M -14 58 L 14 58 L 10 70 L -10 70 Z" fill="#334155" />
      {/* Sculpted Glossy White Fuselage */}
      <path
        d="M 0 -76 C 24 -48 34 -8 28 54 C 14 62 -14 62 -28 54 C -34 -8 -24 -48 0 -76 Z"
        fill="#F8FAFC"
      />
      {/* Right Hull Shade for 3D cylindrical volume */}
      <path
        d="M 2 -74 C 24 -46 34 -8 28 54 C 18 59 8 60 2 60 C 12 24 14 -24 2 -74 Z"
        fill="#CBD5E1"
        opacity="0.72"
      />
      {/* Crimson-Orange Nosecone */}
      <path
        d="M 0 -76 C 12 -62 19 -44 22 -28 Q 0 -22 -22 -28 C -19 -44 -12 -62 0 -76 Z"
        fill="#F04425"
      />
      <path
        d="M 0 -76 C -8 -62 -14 -44 -16 -29 Q -6 -26 0 -27 Z"
        fill="#FB7148"
        opacity="0.7"
      />
      {/* Center Front Fin */}
      <path d="M -6 36 L 6 36 L 4 74 L -4 74 Z" fill="#F04425" />
      {/* Glowing Sapphire Porthole Window */}
      <circle cx="0" cy="-2" r="16" fill="#475569" />
      <circle cx="0" cy="-2" r="12.5" fill="#0284C7" />
      <circle cx="0" cy="-2" r="9.5" fill="#38BDF8" />
      <ellipse cx="-3.5" cy="-5.5" rx="4" ry="2.5" transform="rotate(-25 -3.5 -5.5)" fill="#FFFFFF" opacity="0.88" />
    </g>
  </g>
);

/**
 * Iconic Floating Toy Factory Island (Right midground in reference image):
 * Red-and-white striped smokestacks, curved blue pipes, glowing windows, and golden cogwheel badge.
 */
const FloatingFactoryLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={52} rx={96} depth={72} palette={palette} uid={`fac-${uid}`} />

    {/* Tall Red & White Striped Smokestacks */}
    <g transform="translate(10, -86)">
      <rect x="0" y="0" width="18" height="72" rx="4" fill="#F8FAFC" />
      <rect x="0" y="6" width="18" height="12" fill="#E11D48" />
      <rect x="0" y="28" width="18" height="12" fill="#E11D48" />
      <rect x="0" y="50" width="18" height="12" fill="#E11D48" />
      <rect x="-2" y="-3" width="22" height="6" rx="2" fill="#CBD5E1" />
    </g>
    <g transform="translate(36, -68)">
      <rect x="0" y="0" width="16" height="58" rx="4" fill="#F8FAFC" />
      <rect x="0" y="6" width="16" height="10" fill="#E11D48" />
      <rect x="0" y="24" width="16" height="10" fill="#E11D48" />
      <rect x="0" y="42" width="16" height="10" fill="#E11D48" />
    </g>

    {/* Main Multi-Tone Factory Building */}
    <rect x="-56" y="-22" width="112" height="72" rx="10" fill="#6366F1" />
    <rect x="-56" y="-22" width="64" height="72" rx="10" fill="#818CF8" />
    {/* Lower Cream Stone Base */}
    <rect x="-62" y="26" width="124" height="26" rx="8" fill="#E2E8F0" />
    <rect x="-62" y="26" width="124" height="6" fill="#94A3B8" />
    {/* Arched Blue Steel Pipes on Left */}
    <path
      d="M -72 36 L -72 -6 Q -72 -24 -54 -24 L -32 -24"
      fill="none"
      stroke="#38BDF8"
      strokeWidth="9"
      strokeLinecap="round"
    />
    <path
      d="M -42 -22 L -42 -36 Q -42 -48 -24 -48 L 16 -48 L 16 -22"
      fill="none"
      stroke="#60A5FA"
      strokeWidth="8"
      strokeLinecap="round"
    />
    {/* Iconic Golden-Orange Sculpted Cogwheel on Front Facade (Gently Rotating) */}
    <g transform="translate(-8, 6)">
      <circle cx="0" cy="0" r="22" fill="#1E293B" opacity="0.28" />
      <g className="jb-gear-spin">
        <circle
          cx="0"
          cy="0"
          r="17"
          fill="none"
          stroke="#F97316"
          strokeWidth="8"
          strokeDasharray="7 5"
        />
        <circle cx="0" cy="0" r="13" fill="#FB923C" />
        <circle cx="0" cy="0" r="6" fill="#4338CA" />
      </g>
    </g>
    {/* Glowing Factory Windows */}
    <rect x="24" y="-8" width="18" height="22" rx="4" fill="#38BDF8" stroke="#E0F2FE" strokeWidth="2" />
    <rect x="-46" y="32" width="14" height="16" rx="3" fill="#334155" />
    <rect x="26" y="32" width="16" height="16" rx="3" fill="#38BDF8" />
  </g>
);

/**
 * Iconic Purple-Cliff Space Observatory & Satellite Dish Landmark (Upper-right in reference image).
 */
const ObservatoryLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  uid: string;
}> = ({ x, y, scale = 1, uid }) => {
  const obsPalette: WorldBiomePalette = WORLD_BIOME_PALETTES[3];
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <FloatingCliffIsland cx={0} cy={46} rx={102} depth={72} palette={obsPalette} uid={`obs-${uid}`} />
      {/* Main White Observatory Dome */}
      <g transform="translate(-22, -4)">
        <rect x="-34" y="6" width="68" height="38" rx="6" fill="#CBD5E1" />
        <rect x="-34" y="6" width="38" height="38" rx="6" fill="#F1F5F9" />
        {/* Smooth Hemispherical Dome */}
        <path d="M -36 10 A 36 36 0 0 1 36 10 Z" fill="#F8FAFC" />
        <path d="M 4 -26 A 36 36 0 0 1 36 10 L 6 10 Z" fill="#CBD5E1" opacity="0.7" />
        {/* Telescope Slit */}
        <path d="M -8 -25 L 8 -25 L 12 10 L -12 10 Z" fill="#475569" />
        <rect x="-4" y="-20" width="8" height="24" rx="2" fill="#1E293B" />
        {/* Doorway & Glowing Windows */}
        <rect x="-10" y="20" width="20" height="24" rx="4" fill="#334155" />
        <rect x="-26" y="18" width="10" height="12" rx="2" fill="#38BDF8" />
        <rect x="16" y="18" width="10" height="12" rx="2" fill="#38BDF8" />
      </g>
      {/* Attached Annex + Parabolic Satellite Dish */}
      <g transform="translate(46, 12)">
        <rect x="-22" y="4" width="44" height="28" rx="5" fill="#E2E8F0" />
        <rect x="-14" y="12" width="12" height="10" rx="2" fill="#38BDF8" />
        {/* Dish Stand & Bowl */}
        <line x1="22" y1="28" x2="26" y2="-4" stroke="#64748B" strokeWidth="5" strokeLinecap="round" />
        <path d="M 10 -14 Q 28 8 46 -12 Z" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="2.5" />
        <line x1="28" y1="-4" x2="36" y2="-20" stroke="#38BDF8" strokeWidth="3" strokeLinecap="round" />
        <circle cx="36" cy="-21" r="3.5" fill="#38BDF8" />
      </g>
    </g>
  );
};

/**
 * Swirling Cosmic Spiral Galaxy + Giant Banded Terracotta Planet (Upper cosmos in reference image).
 */
const CosmicGalaxyAndPlanet: React.FC<{ x: number; y: number; uid: string }> = ({ x, y, uid }) => (
  <g transform={`translate(${x}, ${y})`}>
    <defs>
      <radialGradient id={`gal-core-${uid}`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="28%" stopColor="#F0ABFC" stopOpacity="0.92" />
        <stop offset="62%" stopColor="#7C3AED" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#312E81" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`terracotta-planet-${uid}`} cx="32%" cy="28%" r="72%">
        <stop offset="0%" stopColor="#FDBA74" />
        <stop offset="46%" stopColor="#EA6A47" />
        <stop offset="82%" stopColor="#9A3448" />
        <stop offset="100%" stopColor="#4C1D57" />
      </radialGradient>
    </defs>

    {/* Swirling Spiral Galaxy */}
    <g transform="translate(-140, -10) rotate(-14)">
      <ellipse cx="0" cy="0" rx="115" ry="52" fill={`url(#gal-core-${uid})`} />
      <path
        d="M -88 10 Q -44 -34 10 -16 Q 68 2 92 -12"
        fill="none"
        stroke="#F5D0FE"
        strokeWidth="6"
        strokeLinecap="round"
        strokeOpacity="0.72"
      />
      <path
        d="M -78 -14 Q -24 28 32 14 Q 76 4 86 24"
        fill="none"
        stroke="#38BDF8"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
      <circle cx="0" cy="0" r="14" fill="#FFFFFF" opacity="0.95" />
    </g>

    {/* Giant Banded Terracotta-Orange Planet */}
    <g transform="translate(155, 42)">
      {/* Atmospheric Outer Rim Glow */}
      <circle cx="0" cy="0" r="88" fill="#818CF8" opacity="0.22" />
      <circle cx="0" cy="0" r="76" fill={`url(#terracotta-planet-${uid})`} />
      {/* Swirling Atmospheric Stripes */}
      <path
        d="M -68 -24 Q 0 -42 68 -16"
        fill="none"
        stroke="#FED7AA"
        strokeWidth="10"
        strokeLinecap="round"
        strokeOpacity="0.34"
      />
      <path
        d="M -74 6 Q 0 -10 74 14"
        fill="none"
        stroke="#C2410C"
        strokeWidth="12"
        strokeLinecap="round"
        strokeOpacity="0.32"
      />
      <path
        d="M -60 36 Q 4 24 62 40"
        fill="none"
        stroke="#FDBA74"
        strokeWidth="8"
        strokeLinecap="round"
        strokeOpacity="0.28"
      />
    </g>

    {/* Small Glowing Moon & Twinkling Starfield */}
    <circle cx="14" cy="-58" r="14" fill="#E0F2FE" />
    <circle cx="10" cy="-62" r="10" fill="#FFFFFF" opacity="0.7" />
    {[
      [-260, -70, 3.2],
      [-210, 40, 2.5],
      [-60, -82, 3.5],
      [62, -74, 2.8],
      [255, -62, 3.2],
      [-295, 76, 2.4],
      [48, 72, 2.8],
    ].map(([sx, sy, sr], idx) => (
      <circle
        key={idx}
        cx={sx}
        cy={sy}
        r={sr}
        fill={idx % 2 === 0 ? '#FFFFFF' : '#BAE6FD'}
        opacity="0.88"
      />
    ))}
  </g>
);

/**
 * One continuous, unbroken vertical sky-to-space atmosphere gradient across the entire
 * 3,000-level map (0% = Deep Cosmic Summit at Level 3,000 → 100% = Sunlit Meadow Sky at Level 1).
 * Eliminates every horizontal biome seam line and every top/bottom white band!
 */
export function getUnifiedUniverseGradient(isDark: boolean): string {
  if (isDark) {
    return [
      'linear-gradient(180deg,',
      '#09071C 0%,',
      '#120E36 12%,',
      '#1C174E 25%,',
      '#1E265B 38%,',
      '#1A3668 52%,',
      '#1C467A 66%,',
      '#1D558B 80%,',
      '#1E649A 92%,',
      '#1C6FA3 100%)',
    ].join(' ');
  }
  return [
    'linear-gradient(180deg,',
    '#0E0B2D 0%,',
    '#1D1754 11%,',
    '#34277C 22%,',
    '#4A429D 33%,',
    '#4A6BB8 45%,',
    '#4B91D4 58%,',
    '#52B2EB 71%,',
    '#6EC8F7 84%,',
    '#9ADFFC 94%,',
    '#BBEBFF 100%)',
  ].join(' ');
}

/**
 * Shared living-world animation stylesheet for the Level Map (honors prefers-reduced-motion).
 */
export const AdventureMapMotionStyles: React.FC = () => (
  <style>{`
    @keyframes jbCloudDriftA {
      0%, 100% { transform: translateX(0px); }
      50% { transform: translateX(22px); }
    }
    @keyframes jbCloudDriftB {
      0%, 100% { transform: translateX(0px); }
      50% { transform: translateX(-20px); }
    }
    @keyframes jbIslandBob {
      0%, 100% { transform: translateY(0px); }
      50% { transform: translateY(-7px); }
    }
    @keyframes jbBirdGlideRight {
      0% { transform: translate(-110px, 0px); opacity: 0; }
      10% { opacity: 0.92; }
      50% { transform: translate(520px, -18px); opacity: 0.95; }
      90% { opacity: 0.9; }
      100% { transform: translate(1120px, -6px); opacity: 0; }
    }
    @keyframes jbBirdGlideLeft {
      0% { transform: translate(1110px, 0px); opacity: 0; }
      10% { opacity: 0.9; }
      50% { transform: translate(480px, -16px); opacity: 0.94; }
      90% { opacity: 0.88; }
      100% { transform: translate(-110px, -4px); opacity: 0; }
    }
    @keyframes jbGearSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @keyframes jbStarTwinkle {
      0%, 100% { opacity: 0.45; transform: scale(0.92); }
      50% { opacity: 1; transform: scale(1.25); }
    }
    @keyframes jbShootingStar {
      0% { transform: translate(0px, 0px); opacity: 0; }
      6% { opacity: 1; }
      24% { transform: translate(-240px, 125px); opacity: 0; }
      100% { transform: translate(-240px, 125px); opacity: 0; }
    }
    @keyframes jbWaterfallFlow {
      from { stroke-dashoffset: 30; }
      to { stroke-dashoffset: 0; }
    }
    @keyframes jbMistPulse {
      0%, 100% { transform: scale(0.95); opacity: 0.78; }
      50% { transform: scale(1.07); opacity: 0.96; }
    }
    .jb-cloud-drift-a {
      animation: jbCloudDriftA 20s ease-in-out infinite;
    }
    .jb-cloud-drift-b {
      animation: jbCloudDriftB 24s ease-in-out infinite;
    }
    .jb-island-bob {
      animation: jbIslandBob 8s ease-in-out infinite;
    }
    .jb-bird-right {
      animation: jbBirdGlideRight 24s linear infinite;
    }
    .jb-bird-left {
      animation: jbBirdGlideLeft 28s linear infinite;
    }
    .jb-gear-spin {
      animation: jbGearSpin 14s linear infinite;
      transform-box: fill-box;
      transform-origin: center;
    }
    .jb-star-twinkle {
      animation: jbStarTwinkle 3.8s ease-in-out infinite;
      transform-box: fill-box;
      transform-origin: center;
    }
    .jb-shooting-star {
      animation: jbShootingStar 7.5s ease-out infinite;
    }
    .jb-waterfall-flow {
      animation: jbWaterfallFlow 1.05s linear infinite;
    }
    .jb-waterfall-flow-fast {
      animation: jbWaterfallFlow 0.78s linear infinite;
    }
    .jb-mist-pulse {
      animation: jbMistPulse 2.4s ease-in-out infinite;
      transform-box: fill-box;
      transform-origin: center;
    }
    @media (prefers-reduced-motion: reduce) {
      .jb-cloud-drift-a,
      .jb-cloud-drift-b,
      .jb-island-bob,
      .jb-bird-right,
      .jb-bird-left,
      .jb-gear-spin,
      .jb-star-twinkle,
      .jb-shooting-star,
      .jb-waterfall-flow,
      .jb-waterfall-flow-fast,
      .jb-mist-pulse {
        animation: none !important;
      }
    }
  `}</style>
);

/** Small stylized soaring bird flock for sunny sky biomes */
const SoaringBirdFlock: React.FC<{
  y: number;
  direction: 'right' | 'left';
  delaySec: number;
  tint: string;
}> = ({ y, direction, delaySec, tint }) => (
  <g transform={`translate(0, ${y})`}>
    <g
      className={direction === 'right' ? 'jb-bird-right' : 'jb-bird-left'}
      style={{ animationDelay: `${delaySec}s` }}
    >
      <path
        d="M -12 2 Q -6 -6 0 0 Q 6 -6 12 2"
        fill="none"
        stroke={tint}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 16 -10 Q 20 -16 25 -11 Q 30 -16 34 -10"
        fill="none"
        stroke={tint}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.82"
      />
      <path
        d="M -28 -8 Q -24 -13 -20 -9 Q -16 -13 -12 -8"
        fill="none"
        stroke={tint}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.72"
      />
    </g>
  </g>
);

/** Periodic diagonal shooting star for twilight & space biomes */
const ShootingStarStreak: React.FC<{
  x: number;
  y: number;
  delaySec: number;
  uid: string;
}> = ({ x, y, delaySec, uid }) => (
  <g transform={`translate(${x}, ${y})`}>
    <g className="jb-shooting-star" style={{ animationDelay: `${delaySec}s` }}>
      <defs>
        <linearGradient id={`shoot-${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
          <stop offset="35%" stopColor="#7DD3FC" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#A855F7" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line
        x1="0"
        y1="0"
        x2="68"
        y2="-35"
        stroke={`url(#shoot-${uid})`}
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="0" cy="0" r="3" fill="#FFFFFF" />
    </g>
  </g>
);

/**
 * Lush foreground rolling emerald meadow & sunlit launch horizon flush at the bottom of the Level Map
 * (Eliminates any empty space below Level 1).
 */
export const LevelMapStartHorizonSVG: React.FC<{ isDark: boolean }> = React.memo(({ isDark }) => (
  <svg
    className="pointer-events-none absolute bottom-0 inset-x-0 w-full h-[210px] sm:h-[240px] z-[5] select-none"
    viewBox="0 0 1200 240"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="jb-start-hill-back" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={isDark ? '#1D5E63' : '#5FD38D'} />
        <stop offset="100%" stopColor={isDark ? '#133C42' : '#2FA866'} />
      </linearGradient>
      <linearGradient id="jb-start-hill-mid" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={isDark ? '#1F6B54' : '#73DF79'} />
        <stop offset="100%" stopColor={isDark ? '#144438' : '#31A357'} />
      </linearGradient>
      <linearGradient id="jb-start-hill-front" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={isDark ? '#277C5B' : '#8CE977'} />
        <stop offset="100%" stopColor={isDark ? '#174B38' : '#2C934F'} />
      </linearGradient>
    </defs>
    {/* Distant soft sunlit clouds hugging the horizon */}
    <g opacity={isDark ? 0.16 : 0.72}>
      <ellipse cx="140" cy="118" rx="135" ry="42" fill="#FFFFFF" />
      <ellipse cx="1060" cy="112" rx="150" ry="46" fill="#FFFFFF" />
    </g>
    {/* Rolling back hill */}
    <path
      d="M 0 165 Q 240 85 520 132 T 1200 112 L 1200 240 L 0 240 Z"
      fill="url(#jb-start-hill-back)"
    />
    {/* Rolling mid meadow */}
    <path
      d="M 0 175 Q 320 118 650 166 T 1200 148 L 1200 240 L 0 240 Z"
      fill="url(#jb-start-hill-mid)"
    />
    {/* Foreground lush sunlit lawn extending flush to the bottom pixel */}
    <path
      d="M 0 196 Q 280 156 600 188 T 1200 176 L 1200 240 L 0 240 Z"
      fill="url(#jb-start-hill-front)"
    />
  </svg>
));

LevelMapStartHorizonSVG.displayName = 'LevelMapStartHorizonSVG';

/**
 * World 2 — Skybound Rescue Landmark:
 * Sunlit canopy cliff island with woven wooden bird nest, speckled pastel eggs, and friendly perched sky-birds.
 */
const SkyboundNestSanctuaryLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={48} rx={102} depth={76} palette={palette} uid={`nest-${uid}`} withWaterfall />
    {/* Tall canopy tree holding the cozy rescue nest */}
    <StorybookTree x={-24} y={-24} scale={1.15} variant="broad" />
    {/* Cozy Woven Bird Nest nestled on a branch platform */}
    <g transform="translate(24, 14)">
      <ellipse cx="0" cy="8" rx="32" ry="14" fill="#92400E" />
      <path d="M -30 4 Q 0 24 30 4 Q 24 22 0 24 Q -24 22 -30 4 Z" fill="#78350F" />
      <path d="M -26 6 Q -8 14 14 10" fill="none" stroke="#D97706" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M -18 14 Q 6 19 24 12" fill="none" stroke="#B45309" strokeWidth="2.5" strokeLinecap="round" />
      {/* Speckled pastel sky-blue eggs */}
      <ellipse cx="-10" cy="2" rx="7" ry="9" fill="#BAE6FD" />
      <circle cx="-12" cy="0" r="1.4" fill="#0284C7" />
      <ellipse cx="4" cy="0" rx="7.5" ry="9.5" fill="#E0F2FE" />
      <circle cx="6" cy="-2" r="1.4" fill="#0EA5E9" />
      {/* Friendly bright-azure Sky Bird perched on the nest rim */}
      <g transform="translate(22, -12)">
        <ellipse cx="0" cy="4" rx="13" ry="10" fill="#0EA5E9" />
        <ellipse cx="-3" cy="5" rx="7" ry="6" fill="#7DD3FC" />
        <circle cx="7" cy="-4" r="7.5" fill="#0284C7" />
        <path d="M 13 -5 L 21 -2 L 13 0 Z" fill="#F97316" />
        <circle cx="9.5" cy="-5.5" r="1.8" fill="#FFFFFF" />
        <circle cx="10" cy="-5.5" r="0.9" fill="#0F172A" />
        {/* Uplifted wing */}
        <path d="M -10 2 Q -22 -10 -4 -6 Z" fill="#38BDF8" />
      </g>
    </g>
    {/* Small hanging wooden rescue perch */}
    <g transform="translate(-52, 18)">
      <rect x="-2" y="-12" width="4" height="32" rx="2" fill="#78350F" />
      <rect x="-14" y="-12" width="24" height="4" rx="2" fill="#92400E" />
      <circle cx="8" cy="-4" r="5" fill="#38BDF8" opacity="0.9" />
    </g>
  </g>
);

/**
 * World 3 — Rocket Frontier Landmark:
 * Twin-gantry orbital launch station with ascending crimson/white rocket, exhaust glow, and orbital satellite.
 */
const RocketFrontierLaunchLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={56} rx={104} depth={72} palette={palette} uid={`rf-${uid}`} />
    {/* Metallic Launch Gantry Lattice */}
    <g transform="translate(-54, -44)">
      <rect x="0" y="0" width="16" height="92" rx="3" fill="#475569" />
      <line x1="2" y1="10" x2="14" y2="26" stroke="#94A3B8" strokeWidth="2.5" />
      <line x1="14" y1="26" x2="2" y2="42" stroke="#94A3B8" strokeWidth="2.5" />
      <line x1="2" y1="42" x2="14" y2="58" stroke="#94A3B8" strokeWidth="2.5" />
      <line x1="14" y1="58" x2="2" y2="74" stroke="#94A3B8" strokeWidth="2.5" />
      <rect x="14" y="18" width="28" height="6" rx="2" fill="#38BDF8" />
    </g>
    {/* Ascending Star Rocket with Glowing Warm Exhaust Plume */}
    <g transform="translate(8, -22)">
      <ellipse cx="0" cy="64" rx="20" ry="12" fill="#F97316" opacity="0.45" />
      <path d="M -11 48 Q 0 88 11 48 Z" fill="#FB923C" />
      <path d="M -6 48 Q 0 74 6 48 Z" fill="#FEF08A" />
      <path d="M -18 28 Q -34 38 -30 52 L -14 42 Z" fill="#E11D48" />
      <path d="M 18 28 Q 34 38 30 52 L 14 42 Z" fill="#BE123C" />
      <path d="M 0 -58 C 18 -36 24 -4 20 44 C 10 50 -10 50 -20 44 C -24 -4 -18 -36 0 -58 Z" fill="#F8FAFC" />
      <path d="M 0 -58 C 10 -46 15 -32 17 -20 Q 0 -14 -17 -20 C -15 -32 -10 -46 0 -58 Z" fill="#E11D48" />
      <circle cx="0" cy="2" r="11" fill="#0284C7" stroke="#334155" strokeWidth="3" />
      <circle cx="-3" cy="-1" r="3" fill="#FFFFFF" opacity="0.85" />
    </g>
    {/* Orbiting Solar-Panel Satellite Hovering Above */}
    <g transform="translate(66, -64) rotate(-18)">
      <rect x="-34" y="-6" width="22" height="12" rx="2" fill="#2563EB" stroke="#93C5FD" strokeWidth="1.5" />
      <rect x="12" y="-6" width="22" height="12" rx="2" fill="#2563EB" stroke="#93C5FD" strokeWidth="1.5" />
      <rect x="-10" y="-10" width="20" height="20" rx="5" fill="#E2E8F0" stroke="#475569" strokeWidth="2" />
      <circle cx="0" cy="0" r="4.5" fill="#38BDF8" />
    </g>
  </g>
);

/**
 * World 4 — Pattern Planet Landmarks (3 Distinct Patterned Planet Systems — never repetitive!):
 * - Variant 0: Polka-Dot & Coral-Striped Ringed Planet + geometric cubes & turquoise moon
 * - Variant 1: Checkerboard & Zig-Zag Mint-Teal Hex-Orbit Planet + crystal diamond cluster
 * - Variant 2: Concentric-Spiral Sapphire & Magenta Swirl Planet + star-polygon ring
 */
const PatternPlanetSystemLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  uid: string;
  variant?: 0 | 1 | 2;
}> = ({ x, y, scale = 1, uid, variant = 0 }) => {
  if (variant === 1) {
    return (
      <g transform={`translate(${x}, ${y}) scale(${scale})`}>
        <defs>
          <radialGradient id={`pp-v1-${uid}`} cx="32%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#6EE7B7" />
            <stop offset="52%" stopColor="#0D9488" />
            <stop offset="100%" stopColor="#134E4A" />
          </radialGradient>
        </defs>
        {/* Dashed Amber-Sky Geometric Orbit */}
        <ellipse
          cx="0"
          cy="4"
          rx="96"
          ry="28"
          transform="rotate(14 0 4)"
          fill="none"
          stroke="#F59E0B"
          strokeWidth="10"
          strokeDasharray="10 10"
          opacity="0.86"
        />
        {/* Checkerboard & Zig-Zag Mint Planet */}
        <circle cx="0" cy="0" r="52" fill={`url(#pp-v1-${uid})`} />
        {/* Zig-Zag Equatorial Pattern */}
        <path
          d="M -48 -4 L -32 -16 L -16 -2 L 0 -14 L 16 0 L 32 -12 L 48 2"
          fill="none"
          stroke="#FEF08A"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.9"
        />
        {/* Checkerboard Mosaic Grid */}
        <g opacity="0.88">
          <rect x="-28" y="10" width="12" height="12" rx="2" fill="#FFFFFF" />
          <rect x="-14" y="10" width="12" height="12" rx="2" fill="#38BDF8" />
          <rect x="0" y="10" width="12" height="12" rx="2" fill="#FFFFFF" />
          <rect x="14" y="10" width="12" height="12" rx="2" fill="#F472B6" />
          <rect x="-20" y="24" width="12" height="10" rx="2" fill="#F472B6" />
          <rect x="-6" y="24" width="12" height="10" rx="2" fill="#FFFFFF" />
          <rect x="8" y="24" width="12" height="10" rx="2" fill="#38BDF8" />
        </g>
        {/* Floating Crystalline Tessellation Prisms */}
        <polygon points="-86,-42 -68,-54 -56,-34 -74,-22" fill="#A78BFA" stroke="#FFFFFF" strokeWidth="2" />
        <polygon points="78,-48 92,-30 78,-12 64,-30" fill="#38BDF8" stroke="#FFFFFF" strokeWidth="2" />
        <rect x="64" y="34" width="18" height="18" rx="4" fill="#FB7185" stroke="#FFFFFF" strokeWidth="2" transform="rotate(24 73 43)" />
      </g>
    );
  }

  if (variant === 2) {
    return (
      <g transform={`translate(${x}, ${y}) scale(${scale})`}>
        <defs>
          <radialGradient id={`pp-v2-${uid}`} cx="34%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#93C5FD" />
            <stop offset="48%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#1E1B4B" />
          </radialGradient>
        </defs>
        {/* Twin Crossing Rings */}
        <ellipse
          cx="0"
          cy="0"
          rx="94"
          ry="24"
          transform="rotate(-22 0 0)"
          fill="none"
          stroke="#EC4899"
          strokeWidth="9"
          opacity="0.82"
        />
        <ellipse
          cx="0"
          cy="0"
          rx="84"
          ry="20"
          transform="rotate(20 0 0)"
          fill="none"
          stroke="#38BDF8"
          strokeWidth="6"
          strokeDasharray="14 8"
          opacity="0.82"
        />
        {/* Concentric-Spiral Sapphire Planet */}
        <circle cx="0" cy="0" r="54" fill={`url(#pp-v2-${uid})`} />
        <circle cx="0" cy="0" r="38" fill="none" stroke="#F472B6" strokeWidth="6" strokeDasharray="24 12" opacity="0.85" />
        <circle cx="0" cy="0" r="22" fill="none" stroke="#BAE6FD" strokeWidth="5" strokeDasharray="14 8" opacity="0.9" />
        <circle cx="0" cy="0" r="9" fill="#FFFFFF" opacity="0.92" />
        {/* Orbiting Striped Coral Moon + Star Polygon */}
        <g transform="translate(82, -44)">
          <circle cx="0" cy="0" r="20" fill="#FB7185" />
          <path d="M -18 -4 Q 0 -10 18 -2" fill="none" stroke="#FFFFFF" strokeWidth="4" opacity="0.8" />
          <path d="M -17 7 Q 0 2 17 9" fill="none" stroke="#FDE68A" strokeWidth="4" opacity="0.8" />
        </g>
        <polygon points="-76,34 -70,46 -58,48 -67,56 -65,68 -76,62 -87,68 -85,56 -94,48 -82,46" fill="#38BDF8" stroke="#FFFFFF" strokeWidth="1.5" />
      </g>
    );
  }

  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <defs>
        <radialGradient id={`pp-orb-${uid}`} cx="32%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#F0ABFC" />
          <stop offset="48%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#4C1D95" />
        </radialGradient>
        <radialGradient id={`pp-moon-${uid}`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="60%" stopColor="#0EA5E9" />
          <stop offset="100%" stopColor="#0369A1" />
        </radialGradient>
      </defs>
      {/* Back half of colorful mosaic ring */}
      <ellipse
        cx="0"
        cy="6"
        rx="92"
        ry="24"
        transform="rotate(-14 0 6)"
        fill="none"
        stroke="#38BDF8"
        strokeWidth="12"
        strokeDasharray="18 8"
        opacity="0.82"
      />
      {/* Polka-Dot & Striped Violet Planet Sphere */}
      <circle cx="0" cy="0" r="54" fill={`url(#pp-orb-${uid})`} />
      <path d="M -50 -14 Q 0 -28 50 -10" fill="none" stroke="#FB7185" strokeWidth="9" strokeLinecap="round" opacity="0.85" />
      <path d="M -52 10 Q 0 2 52 16" fill="none" stroke="#34D399" strokeWidth="8" strokeLinecap="round" opacity="0.8" />
      {/* Polka-dot & geometric tile motifs */}
      <circle cx="-22" cy="-28" r="7" fill="#38BDF8" opacity="0.9" />
      <polygon points="18,-28 27,-18 18,-8 9,-18" fill="#F472B6" opacity="0.92" />
      <circle cx="-12" cy="24" r="7" fill="#BAE6FD" opacity="0.88" />
      <circle cx="24" cy="22" r="5.5" fill="#FDE68A" opacity="0.9" />
      {/* Front luminous ring arc */}
      <path
        d="M -88 26 Q 0 50 90 -10"
        fill="none"
        stroke="#F472B6"
        strokeWidth="9"
        strokeLinecap="round"
        opacity="0.88"
      />
      {/* Secondary Patterned Turquoise Moon + Floating Diamond Prisms */}
      <g transform="translate(-82, -56)">
        <circle cx="0" cy="0" r="22" fill={`url(#pp-moon-${uid})`} />
        <rect x="-9" y="-9" width="8" height="8" rx="2" fill="#FFFFFF" opacity="0.65" />
        <rect x="2" y="1" width="8" height="8" rx="2" fill="#F0ABFC" opacity="0.78" />
      </g>
      <polygon points="74,-52 84,-38 74,-24 64,-38" fill="#38BDF8" stroke="#FFFFFF" strokeWidth="2" />
    </g>
  );
};

/**
 * World 5 — Builder's Bay Landmark:
 * Harbor cliff pier with towering amber construction crane lifting a steel beam & red/white coastal lighthouse.
 */
const BuildersBayCraneLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={52} rx={106} depth={74} palette={palette} uid={`bb-${uid}`} />
    {/* Tall Amber Construction Tower Crane */}
    <g transform="translate(-34, -76)">
      {/* Mast */}
      <rect x="-7" y="0" width="14" height="122" rx="2" fill="#F59E0B" />
      <line x1="-6" y1="14" x2="6" y2="30" stroke="#92400E" strokeWidth="2.5" />
      <line x1="6" y1="30" x2="-6" y2="46" stroke="#92400E" strokeWidth="2.5" />
      <line x1="-6" y1="46" x2="6" y2="62" stroke="#92400E" strokeWidth="2.5" />
      <line x1="6" y1="62" x2="-6" y2="78" stroke="#92400E" strokeWidth="2.5" />
      <line x1="-6" y1="78" x2="6" y2="94" stroke="#92400E" strokeWidth="2.5" />
      {/* Operator Cab */}
      <rect x="-12" y="-8" width="24" height="16" rx="4" fill="#EA580C" />
      <rect x="0" y="-5" width="9" height="9" rx="2" fill="#BAE6FD" />
      {/* Horizontal Jib Boom */}
      <rect x="-42" y="-16" width="136" height="10" rx="3" fill="#F59E0B" />
      <rect x="-44" y="-18" width="18" height="14" rx="3" fill="#475569" />
      {/* Hanging Steel Cable & Construction Girder Block */}
      <line x1="68" y1="-6" x2="68" y2="38" stroke="#334155" strokeWidth="2.5" />
      <rect x="48" y="38" width="40" height="14" rx="3" fill="#0284C7" stroke="#BAE6FD" strokeWidth="2" />
    </g>
    {/* Stacked Colorful Engineering Blocks on Deck */}
    <g transform="translate(-62, 22)">
      <rect x="0" y="6" width="26" height="18" rx="4" fill="#EA580C" />
      <rect x="28" y="6" width="26" height="18" rx="4" fill="#0284C7" />
      <rect x="14" y="-12" width="26" height="18" rx="4" fill="#F97316" />
    </g>
    {/* Classic Red & White Harbor Lighthouse on Right Edge */}
    <g transform="translate(64, -14)">
      <path d="M -12 58 L -8 0 L 8 0 L 12 58 Z" fill="#F8FAFC" />
      <path d="M -10 42 L 10 42 L 11 52 L -11 52 Z" fill="#DC2626" />
      <path d="M -9 18 L 9 18 L 10 28 L -10 28 Z" fill="#DC2626" />
      <rect x="-9" y="-10" width="18" height="11" rx="2" fill="#38BDF8" />
      <path d="M -11 -10 L 0 -22 L 11 -10 Z" fill="#DC2626" />
    </g>
  </g>
);

/**
 * World 6 — Logic Wilds Landmark:
 * Sunlit savanna/wilds cliff island with iconic flat-top acacia tree, friendly giraffe, wooden logic signpost & waterfall.
 */
const LogicWildsSafariLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={52} rx={108} depth={76} palette={palette} uid={`lw-${uid}`} withWaterfall />
    {/* Iconic Savanna Flat-Top Acacia Tree */}
    <g transform="translate(-32, -8)">
      <path d="M -6 56 Q -2 24 -12 4 M 4 56 Q 2 26 18 6" fill="none" stroke="#78350F" strokeWidth="8" strokeLinecap="round" />
      <ellipse cx="-20" cy="-2" rx="34" ry="13" fill="#4D7C0F" />
      <ellipse cx="22" cy="0" rx="30" ry="12" fill="#65A30D" />
      <ellipse cx="2" cy="-10" rx="42" ry="14" fill="#84CC16" />
    </g>
    {/* Friendly Stylized Safari Giraffe */}
    <g transform="translate(36, 12)">
      {/* Legs */}
      <line x1="-10" y1="16" x2="-12" y2="38" stroke="#D97706" strokeWidth="4" strokeLinecap="round" />
      <line x1="8" y1="16" x2="10" y2="38" stroke="#D97706" strokeWidth="4" strokeLinecap="round" />
      {/* Body & Long Neck */}
      <ellipse cx="0" cy="14" rx="16" ry="10" fill="#F59E0B" />
      <path d="M -8 8 L -18 -26 L -10 -28 L 0 6 Z" fill="#F59E0B" />
      {/* Head & Ossicones */}
      <ellipse cx="-16" cy="-28" rx="9" ry="5.5" fill="#F59E0B" />
      <circle cx="-18" cy="-29" r="1.5" fill="#1E293B" />
      <line x1="-13" y1="-33" x2="-12" y2="-39" stroke="#92400E" strokeWidth="2" strokeLinecap="round" />
      <line x1="-17" y1="-33" x2="-18" y2="-39" stroke="#92400E" strokeWidth="2" strokeLinecap="round" />
      {/* Warm Brown Spots */}
      <circle cx="-4" cy="12" r="3" fill="#B45309" />
      <circle cx="6" cy="15" r="2.8" fill="#B45309" />
      <circle cx="-10" cy="-8" r="2.2" fill="#B45309" />
    </g>
    {/* Branching Wooden Logic Direction Signpost */}
    <g transform="translate(-72, 22)">
      <rect x="-2.5" y="-18" width="5" height="44" rx="2" fill="#78350F" />
      <path d="M -2 -14 L 22 -14 L 28 -8 L 22 -2 L -2 -2 Z" fill="#0EA5E9" />
      <path d="M 2 2 L -20 2 L -26 8 L -20 14 L 2 14 Z" fill="#F97316" />
    </g>
  </g>
);

/**
 * World 8 — Function City Landmark:
 * Gleaming futuristic twilight skyline on floating plazas with illuminated skyscrapers & monorail sky-bridge.
 */
const FunctionCitySkylineLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={56} rx={112} depth={72} palette={palette} uid={`fc-${uid}`} />
    {/* Tall Futuristic Skyscrapers with Glowing Azure & Violet Windows */}
    <g transform="translate(-62, -26)">
      <rect x="0" y="0" width="32" height="78" rx="6" fill="#1E3A8A" stroke="#38BDF8" strokeWidth="1.5" />
      {[8, 22, 36, 50].map((wy) => (
        <g key={wy}>
          <rect x="6" y={wy} width="8" height="8" rx="1.5" fill="#7DD3FC" />
          <rect x="18" y={wy} width="8" height="8" rx="1.5" fill="#38BDF8" />
        </g>
      ))}
    </g>
    <g transform="translate(-20, -68)">
      <rect x="0" y="0" width="42" height="120" rx="8" fill="#312E81" stroke="#818CF8" strokeWidth="2" />
      {/* Spire Antenna */}
      <line x1="21" y1="-22" x2="21" y2="0" stroke="#7DD3FC" strokeWidth="3" strokeLinecap="round" />
      <circle cx="21" cy="-24" r="4" fill="#38BDF8" />
      {[12, 28, 44, 60, 76, 92].map((wy) => (
        <g key={wy}>
          <rect x="7" y={wy} width="10" height="8" rx="2" fill="#BAE6FD" />
          <rect x="25" y={wy} width="10" height="8" rx="2" fill="#38BDF8" />
        </g>
      ))}
    </g>
    <g transform="translate(32, -38)">
      <rect x="0" y="0" width="34" height="90" rx="6" fill="#0F172A" stroke="#38BDF8" strokeWidth="1.5" />
      {[10, 26, 42, 58].map((wy) => (
        <rect key={wy} x="6" y={wy} width="22" height="6" rx="2" fill="#38BDF8" opacity="0.88" />
      ))}
    </g>
    {/* Elevated Glowing City Monorail Arch */}
    <path
      d="M -76 28 Q 0 12 78 28"
      fill="none"
      stroke="#38BDF8"
      strokeWidth="6"
      strokeLinecap="round"
    />
    <rect x="-12" y="12" width="26" height="11" rx="5.5" fill="#F8FAFC" stroke="#0284C7" strokeWidth="2" />
  </g>
);

/**
 * World 9 — Debugging District Landmark:
 * High-tech cyber-detective district with glowing circuit towers, radar scanner, and hovering magnifying lens.
 */
const DebuggingDistrictCyberLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={54} rx={104} depth={72} palette={palette} uid={`dd-${uid}`} />
    {/* Circuit-Board Diagnostic Monolith */}
    <rect x="-46" y="-44" width="54" height="96" rx="10" fill="#1E1B4B" stroke="#06B6D4" strokeWidth="2" />
    {/* Glowing Circuit Traces */}
    <path d="M -34 36 L -34 -12 L -18 -26" fill="none" stroke="#22D3EE" strokeWidth="3" strokeLinecap="round" />
    <path d="M -10 36 L -10 4 L -24 -6" fill="none" stroke="#EC4899" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="-18" cy="-26" r="4" fill="#22D3EE" />
    <circle cx="-24" cy="-6" r="3.5" fill="#EC4899" />
    {/* Secondary Signal Scanner Dome */}
    <rect x="20" y="-8" width="42" height="60" rx="8" fill="#0F172A" stroke="#818CF8" strokeWidth="2" />
    <path d="M 28 16 L 35 6 L 42 22 L 49 10 L 55 16" fill="none" stroke="#38BDF8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    {/* Giant Hovering Detective Magnifying Glass Scanning for Bugs */}
    <g transform="translate(26, -42) rotate(-18)">
      <line x1="18" y1="18" x2="38" y2="38" stroke="#CBD5E1" strokeWidth="8" strokeLinecap="round" />
      <circle cx="0" cy="0" r="24" fill="#0EA5E9" fillOpacity="0.28" stroke="#38BDF8" strokeWidth="6" />
      <path d="M -10 -8 Q -4 -14 6 -10" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" opacity="0.85" />
    </g>
  </g>
);

/**
 * World 10 — Creator Universe / Arcade Studio Landmark:
 * Cosmic floating stage with glowing retro-futuristic arcade cabinet, game controller constellation & galaxy!
 */
const CreatorArcadeCosmosLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={56} rx={108} depth={74} palette={palette} uid={`cu-${uid}`} />
    {/* Glowing Retro-Futuristic Arcade Cabinet Monolith */}
    <g transform="translate(-38, -56)">
      <path d="M 4 0 L 56 0 L 62 18 L 56 106 L 4 106 L -2 18 Z" fill="#312E81" stroke="#C084FC" strokeWidth="2.5" />
      {/* Marquee Header */}
      <rect x="8" y="6" width="44" height="14" rx="4" fill="#EC4899" />
      <rect x="14" y="10" width="32" height="5" rx="2" fill="#FFFFFF" opacity="0.9" />
      {/* Glowing Game Screen */}
      <rect x="8" y="26" width="44" height="34" rx="5" fill="#0EA5E9" stroke="#E0F2FE" strokeWidth="2" />
      <polygon points="24,35 38,43 24,51" fill="#FFFFFF" />
      {/* Joystick & Arcade Buttons */}
      <rect x="4" y="64" width="52" height="10" rx="3" fill="#4C1D95" />
      <circle cx="18" cy="64" r="4.5" fill="#F43F5E" />
      <circle cx="38" cy="68" r="3" fill="#38BDF8" />
      <circle cx="47" cy="68" r="3" fill="#A855F7" />
    </g>
    {/* Hovering Cosmic Gamepad Emblem */}
    <g transform="translate(56, -12) rotate(10)">
      <rect x="-28" y="-14" width="56" height="28" rx="14" fill="#6366F1" stroke="#E0E7FF" strokeWidth="2" />
      <rect x="-18" y="-2.5" width="12" height="5" rx="2" fill="#FFFFFF" />
      <rect x="-14.5" y="-6" width="5" height="12" rx="2" fill="#FFFFFF" />
      <circle cx="12" cy="-3" r="3.2" fill="#38BDF8" />
      <circle cx="19" cy="3" r="3.2" fill="#F472B6" />
    </g>
  </g>
);

/**
 * Additional World-Specific Alternate Landmarks so every world feels genuinely varied as you climb!
 */
const WindmillMeadowLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={52} rx={104} depth={78} palette={palette} uid={`wm-${uid}`} withWaterfall />
    {/* Cozy Red-Roofed Windmill Tower */}
    <path d="M -26 48 L -18 -26 L 18 -26 L 26 48 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="2" />
    <path d="M -24 -24 L 0 -52 L 24 -24 Z" fill="#E11D48" />
    <rect x="-8" y="20" width="16" height="28" rx="8" fill="#92400E" />
    <circle cx="0" cy="-2" r="7" fill="#38BDF8" stroke="#334155" strokeWidth="2" />
    {/* Gently Spinning Windmill Sails */}
    <g transform="translate(0, -24)">
      <g className="jb-gear-spin">
        <rect x="-4" y="-44" width="8" height="88" rx="3" fill="#B45309" />
        <rect x="-44" y="-4" width="88" height="8" rx="3" fill="#B45309" />
        <rect x="3" y="-40" width="12" height="28" rx="2" fill="#BAE6FD" opacity="0.9" />
        <rect x="-15" y="12" width="12" height="28" rx="2" fill="#BAE6FD" opacity="0.9" />
        <rect x="12" y="3" width="28" height="12" rx="2" fill="#BAE6FD" opacity="0.9" />
        <rect x="-40" y="-15" width="28" height="12" rx="2" fill="#BAE6FD" opacity="0.9" />
      </g>
      <circle cx="0" cy="0" r="6" fill="#F97316" />
    </g>
    <StorybookTree x={-62} y={8} scale={0.74} variant="broad" />
  </g>
);

const SkyAviaryTowerLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={54} rx={104} depth={74} palette={palette} uid={`av-${uid}`} />
    {/* Cloud-Top Wooden Aviary Watchtower & Hanging Birdhouses */}
    <rect x="-24" y="-36" width="48" height="84" rx="10" fill="#FEF3C7" stroke="#D97706" strokeWidth="2.5" />
    <path d="M -34 -34 L 0 -68 L 34 -34 Z" fill="#0284C7" />
    <circle cx="0" cy="-10" r="14" fill="#38BDF8" stroke="#0369A1" strokeWidth="3" />
    <rect x="-10" y="18" width="20" height="30" rx="6" fill="#92400E" />
    {/* Hanging Lanterns & Perch */}
    <line x1="-24" y1="-16" x2="-58" y2="-16" stroke="#78350F" strokeWidth="4" strokeLinecap="round" />
    <circle cx="-54" cy="-6" r="8" fill="#38BDF8" />
    <line x1="24" y1="-16" x2="58" y2="-16" stroke="#78350F" strokeWidth="4" strokeLinecap="round" />
    {/* Perched Orange Robin */}
    <g transform="translate(50, -24)">
      <ellipse cx="0" cy="4" rx="10" ry="7.5" fill="#F97316" />
      <circle cx="6" cy="-3" r="6" fill="#EA580C" />
      <path d="M 11 -3 L 17 -1 L 11 1 Z" fill="#FDE68A" />
      <circle cx="8" cy="-4" r="1.4" fill="#FFFFFF" />
    </g>
  </g>
);

const OrbitalSpaceDockLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={56} rx={102} depth={68} palette={palette} uid={`sd-${uid}`} />
    {/* Twin Pressurized Fuel Silos + Solar Wing Station */}
    <rect x="-56" y="-22" width="26" height="72" rx="13" fill="#E2E8F0" stroke="#64748B" strokeWidth="2" />
    <rect x="-56" y="4" width="26" height="10" fill="#2563EB" />
    <rect x="30" y="-12" width="26" height="62" rx="13" fill="#F1F5F9" stroke="#64748B" strokeWidth="2" />
    <rect x="30" y="10" width="26" height="10" fill="#F97316" />
    {/* Central Command Habitat Dome */}
    <path d="M -32 48 L -32 6 A 32 32 0 0 1 32 6 L 32 48 Z" fill="#334155" stroke="#38BDF8" strokeWidth="2" />
    <ellipse cx="0" cy="6" rx="22" ry="12" fill="#38BDF8" opacity="0.88" />
    {/* Hovering Solar Arrays */}
    <rect x="-86" y="-44" width="38" height="14" rx="3" fill="#1D4ED8" stroke="#93C5FD" strokeWidth="1.5" />
    <rect x="48" y="-44" width="38" height="14" rx="3" fill="#1D4ED8" stroke="#93C5FD" strokeWidth="1.5" />
    <line x1="-48" y1="-37" x2="48" y2="-37" stroke="#CBD5E1" strokeWidth="3.5" />
  </g>
);

const HarborBridgeWorkshopLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={54} rx={108} depth={76} palette={palette} uid={`hb-${uid}`} withWaterfall />
    {/* Red Steel Suspension Arch Bridge Span */}
    <path d="M -78 42 Q 0 -34 78 42" fill="none" stroke="#DC2626" strokeWidth="8" strokeLinecap="round" />
    <line x1="-44" y1="12" x2="-44" y2="44" stroke="#94A3B8" strokeWidth="3" />
    <line x1="0" y1="-4" x2="0" y2="44" stroke="#94A3B8" strokeWidth="3" />
    <line x1="44" y1="12" x2="44" y2="44" stroke="#94A3B8" strokeWidth="3" />
    {/* Blueprint Workshop Cabin */}
    <rect x="-34" y="8" width="68" height="38" rx="6" fill="#0284C7" stroke="#BAE6FD" strokeWidth="2" />
    <rect x="-22" y="18" width="18" height="14" rx="2" fill="#E0F2FE" />
    <rect x="6" y="18" width="18" height="14" rx="2" fill="#E0F2FE" />
  </g>
);

const WildsRiverArchLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={52} rx={106} depth={76} palette={palette} uid={`wr-${uid}`} withWaterfall />
    {/* Ancient Carved Stone Logic Archway */}
    <path d="M -52 46 L -52 -14 Q 0 -58 52 -14 L 52 46" fill="none" stroke="#92400E" strokeWidth="18" strokeLinecap="round" />
    <path d="M -52 46 L -52 -14 Q 0 -58 52 -14 L 52 46" fill="none" stroke="#D97706" strokeWidth="8" strokeLinecap="round" strokeDasharray="10 10" opacity="0.65" />
    {/* Glowing Turquoise Totem Crystal inside Arch */}
    <polygon points="0,-16 14,6 0,28 -14,6" fill="#06B6D4" stroke="#E0F2FE" strokeWidth="2" />
    <StorybookTree x={-64} y={6} scale={0.76} variant="broad" />
    <StorybookTree x={64} y={10} scale={0.72} variant="pine" />
  </g>
);

const RoboticFoundryLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={54} rx={104} depth={72} palette={palette} uid={`rfy-${uid}`} />
    {/* Articulated Robotic Sorting Arm + Conveyor Belt */}
    <rect x="-66" y="28" width="132" height="18" rx="9" fill="#334155" stroke="#94A3B8" strokeWidth="2" />
    <circle cx="-46" cy="37" r="5" fill="#38BDF8" />
    <circle cx="0" cy="37" r="5" fill="#38BDF8" />
    <circle cx="46" cy="37" r="5" fill="#38BDF8" />
    {/* Packages on belt */}
    <rect x="-48" y="8" width="22" height="20" rx="4" fill="#F97316" />
    <rect x="24" y="8" width="22" height="20" rx="4" fill="#0EA5E9" />
    {/* Articulated Arm */}
    <rect x="-12" y="-12" width="24" height="40" rx="6" fill="#475569" />
    <line x1="0" y1="-10" x2="-28" y2="-46" stroke="#F59E0B" strokeWidth="10" strokeLinecap="round" />
    <line x1="-28" y1="-46" x2="22" y2="-38" stroke="#F59E0B" strokeWidth="8" strokeLinecap="round" />
    <circle cx="-28" cy="-46" r="7" fill="#1E293B" stroke="#FDE68A" strokeWidth="2" />
    <path d="M 18 -30 L 28 -38 L 36 -28" fill="none" stroke="#CBD5E1" strokeWidth="4" strokeLinecap="round" />
  </g>
);

const HologramLibraryLandmark: React.FC<{
  x: number;
  y: number;
  scale?: number;
  palette: WorldBiomePalette;
  uid: string;
}> = ({ x, y, scale = 1, palette, uid }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`}>
    <FloatingCliffIsland cx={0} cy={56} rx={110} depth={72} palette={palette} uid={`hl-${uid}`} />
    {/* Translucent Glass Civic Dome + Floating Data Rings */}
    <path d="M -58 48 A 58 56 0 0 1 58 48 Z" fill="#1E3A8A" stroke="#38BDF8" strokeWidth="3" />
    <path d="M -40 48 A 40 38 0 0 1 40 48 Z" fill="#38BDF8" opacity="0.28" />
    <ellipse cx="0" cy="-26" rx="46" ry="12" fill="none" stroke="#818CF8" strokeWidth="4" strokeDasharray="10 6" />
    <polygon points="0,-46 14,-26 0,-6 -14,-26" fill="#7DD3FC" stroke="#FFFFFF" strokeWidth="2" />
    <rect x="-46" y="40" width="92" height="12" rx="6" fill="#0F172A" stroke="#38BDF8" strokeWidth="1.5" />
  </g>
);

/**
 * Rich, living, Pixar/Nintendo-inspired floating sky-island world scenery rendered behind the
 * winding sandstone path & 3D pedestal level marks.
 * Virtualized by viewport window (visibleStartY..visibleEndY) so only ~3-5 scenery slices mount at once
 * (eliminating browser animation lag while preserving all 10 distinct realms, animated waterfalls & rich variety!).
 */
export const WorldBiomeScenerySVG: React.FC<{
  worldNumber: number;
  pathArchetype: PathArchetype;
  height: number;
  isDark: boolean;
  visibleStartY?: number;
  visibleEndY?: number;
  viewportWidth?: number;
}> = React.memo(({ worldNumber, height, isDark, visibleStartY, visibleEndY, viewportWidth = 1000 }) => {
  const palette = getWorldBiomePalette(worldNumber);
  const SECTION_H = 520;
  const totalSections = Math.max(2, Math.ceil(height / SECTION_H));
  const minIdx =
    typeof visibleStartY === 'number'
      ? Math.max(0, Math.floor((visibleStartY - 420) / SECTION_H))
      : 0;
  const maxIdx =
    typeof visibleEndY === 'number'
      ? Math.min(totalSections - 1, Math.ceil((visibleEndY + 420) / SECTION_H))
      : totalSections - 1;

  if (maxIdx < minIdx) return null;

  const sections: number[] = [];
  for (let i = minIdx; i <= maxIdx; i += 1) {
    sections.push(i);
  }

  // Keep SVG vertical scale strictly 1:1 with CSS pixels on ALL screen widths:
  // On mobile/tablet (<=1000px), vbW=1000 with slice gives scale=max(w/1000, 1)=1.0.
  // On PC/widescreen (>1000px), vbW=viewportWidth gives scaleX=1.0 AND scaleY=1.0,
  // preventing the Y-axis magnification that pushed bottom landmarks off-screen!
  const vbW = Math.max(1000, Math.round(viewportWidth));
  const xScale = vbW / 1000;
  const sliceTop = minIdx * SECTION_H;
  const sliceHeight = Math.max(SECTION_H, (maxIdx - minIdx + 1) * SECTION_H);

  const isDaytimeSkyWorld = worldNumber <= 7;
  const isNightCosmosWorld = worldNumber >= 8;
  const allowShootingStars = worldNumber >= 9; // Strictly night/deep-space realms — NEVER daytime!

  return (
    <svg
      className="absolute left-0 right-0 w-full pointer-events-none select-none overflow-visible"
      style={{ top: sliceTop, height: sliceHeight }}
      viewBox={`0 ${sliceTop} ${vbW} ${sliceHeight}`}
      preserveAspectRatio="xMidYMin slice"
      aria-hidden="true"
    >
      {/* Twinkling Starfield ONLY in Evening/Night/Space Worlds (Worlds 8–10); Shooting Stars ONLY in Deep Space (Worlds 9–10) */}
      {isNightCosmosWorld &&
        sections.map((idx) => {
          const y = idx * SECTION_H;
          return (
            <g key={`stars-${idx}`} opacity={worldNumber >= 9 ? 0.94 : 0.62}>
              {[
                [72, 42, 2.8],
                [188, 108, 2.2],
                [318, 56, 3.2],
                [482, 128, 2.4],
                [654, 62, 3.2],
                [810, 98, 2.6],
                [930, 52, 3.3],
                [146, 300, 2.6],
                [378, 360, 3.0],
                [692, 326, 2.4],
                [878, 280, 3.1],
              ].map(([sx, sy, sr], sIdx) => (
                <circle
                  key={sIdx}
                  cx={Math.round(sx * xScale)}
                  cy={y + sy}
                  r={sr}
                  className={sIdx % 3 === 0 ? 'jb-star-twinkle' : undefined}
                  style={sIdx % 3 === 0 ? { animationDelay: `${(sIdx * 0.65) % 4}s` } : undefined}
                  fill={sIdx % 3 === 0 ? '#BAE6FD' : sIdx % 3 === 1 ? '#F5D0FE' : '#FFFFFF'}
                />
              ))}
              {allowShootingStars && idx % 3 === 0 && (
                <ShootingStarStreak
                  x={Math.round((idx % 6 === 0 ? 840 : 620) * xScale)}
                  y={y + 110}
                  delaySec={(worldNumber * 1.3 + idx * 2.1) % 7}
                  uid={`w${worldNumber}-s${idx}`}
                />
              )}
            </g>
          );
        })}

      {/* Virtualized Volumetric Floating Sky-Islands, Animated Waterfalls, Clouds & 3 Distinct Landmarks per World */}
      {sections.map((idx) => {
        const y = idx * SECTION_H;
        const uid = `w${worldNumber}-s${idx}`;
        const flip = idx % 2 === 0;
        const variant = (idx % 3) as 0 | 1 | 2;
        const landmarkX = Math.round((flip ? 155 : 845) * xScale);
        const secondaryX = Math.round((flip ? 845 : 155) * xScale);
        const centerCliffX = Math.round((flip ? 515 : 485) * xScale);
        const centerCliffRx = Math.round(Math.min(360, 275 * Math.min(1.3, xScale)));

        return (
          <g key={uid}>
            {/* Gently Drifting Soft Cloud Banks behind islands */}
            <g className={flip ? 'jb-cloud-drift-a' : 'jb-cloud-drift-b'}>
              <CloudBank
                x={Math.round((flip ? 140 : 860) * xScale)}
                y={y + 92}
                scale={1.18}
                tint={palette.cloudTint}
                opacity={isNightCosmosWorld ? 0.18 : 0.86}
              />
            </g>
            <g className={flip ? 'jb-cloud-drift-b' : 'jb-cloud-drift-a'}>
              <CloudBank
                x={Math.round((flip ? 870 : 120) * xScale)}
                y={y + 370}
                scale={1.26}
                tint={palette.cloudTint}
                opacity={isNightCosmosWorld ? 0.2 : 0.88}
              />
            </g>

            {/* Soaring Birds: Frequent in World 2 (Skybound Rescue), gentle occasional flocks in other sunny worlds */}
            {((worldNumber === 2) || (isDaytimeSkyWorld && worldNumber !== 3 && worldNumber !== 4 && idx % 2 === 0)) && (
              <SoaringBirdFlock
                y={y + (worldNumber === 2 ? 120 : 155)}
                direction={flip ? 'right' : 'left'}
                delaySec={(worldNumber * 2.7 + idx * 3.8) % 16}
                tint={isDark ? '#BAE6FD' : '#1E3A8A'}
              />
            )}

            {/* Central Floating Pathway Cliff Island Supporting the Winding Road */}
            <FloatingCliffIsland
              cx={centerCliffX}
              cy={y + 275}
              rx={centerCliffRx}
              depth={118}
              palette={palette}
              uid={`mid-${uid}`}
            />

            {/* =============================================================== */}
            {/* DISTINCTIVE WORLD-BY-WORLD LANDMARKS (3 VARIATIONS PER WORLD!)  */}
            {/* =============================================================== */}

            {/* WORLD 1: Explorer's Launchpad — Launchpad + Animated Waterfall | Windmill Meadow | Pine Falls */}
            {worldNumber === 1 && (
              variant === 0 ? (
                <g>
                  <FloatingCliffIsland
                    cx={landmarkX}
                    cy={y + 215}
                    rx={150}
                    depth={122}
                    palette={palette}
                    uid={`w1-pad-${uid}`}
                    withWaterfall
                  />
                  <RocketLaunchpadLandmark x={landmarkX + (flip ? 14 : -14)} y={y + 162} scale={0.84} />
                  <StorybookTree x={Math.round((flip ? 44 : 950) * xScale)} y={y + 148} scale={0.88} variant="broad" />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.6s' }}>
                  <WindmillMeadowLandmark
                    x={landmarkX}
                    y={y + 218}
                    scale={0.94}
                    palette={palette}
                    uid={uid}
                  />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '1.1s' }}>
                  <FloatingCliffIsland
                    cx={landmarkX}
                    cy={y + 225}
                    rx={136}
                    depth={108}
                    palette={palette}
                    uid={`w1-isle-${uid}`}
                    withWaterfall
                  />
                  <StorybookTree x={landmarkX - 42} y={y + 174} scale={0.96} variant="broad" />
                  <StorybookTree x={landmarkX + 36} y={y + 186} scale={0.86} variant="pine" />
                </g>
              )
            )}

            {/* WORLD 2: Skybound Rescue — Bird Nest Sanctuary + Waterfall | Sky Aviary Tower | Twin Canopy Falls */}
            {worldNumber === 2 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.4s' }}>
                  <SkyboundNestSanctuaryLandmark x={landmarkX} y={y + 218} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.9s' }}>
                  <SkyAviaryTowerLandmark x={landmarkX} y={y + 218} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : (
                <g>
                  <SkyboundNestSanctuaryLandmark x={landmarkX} y={y + 224} scale={0.84} palette={palette} uid={`${uid}-b`} />
                  <CloudBank x={secondaryX} y={y + 190} scale={0.88} tint={palette.cloudTint} opacity={0.92} />
                </g>
              )
            )}

            {/* WORLD 3: Rocket Frontier — Twin-Gantry Launch | Orbital Space Dock | Observatory Relay */}
            {worldNumber === 3 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.5s' }}>
                  <RocketFrontierLaunchLandmark x={landmarkX} y={y + 218} scale={0.92} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '1.0s' }}>
                  <OrbitalSpaceDockLandmark x={landmarkX} y={y + 220} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '0.7s' }}>
                  <ObservatoryLandmark x={landmarkX} y={y + 215} scale={0.9} uid={`w3-${uid}`} />
                </g>
              )
            )}

            {/* WORLD 4: Pattern Planet — 3 Distinct Patterned Planets (Polka/Striped, Checker/ZigZag, Concentric Spiral!) */}
            {worldNumber === 4 && (
              <g className="jb-island-bob" style={{ animationDelay: `${variant * 0.7}s` }}>
                <PatternPlanetSystemLandmark
                  x={landmarkX}
                  y={y + 205}
                  scale={0.95}
                  uid={uid}
                  variant={variant}
                />
              </g>
            )}

            {/* WORLD 5: Builder's Bay — Construction Crane & Lighthouse | Suspension Bridge Workshop | Windmill Pier */}
            {worldNumber === 5 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.6s' }}>
                  <BuildersBayCraneLandmark x={landmarkX} y={y + 220} scale={0.92} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '1.0s' }}>
                  <HarborBridgeWorkshopLandmark x={landmarkX} y={y + 220} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '0.4s' }}>
                  <WindmillMeadowLandmark x={landmarkX} y={y + 218} scale={0.92} palette={palette} uid={`w5-${uid}`} />
                </g>
              )
            )}

            {/* WORLD 6: Logic Wilds — Safari Giraffe & Acacia | Ancient Stone River-Arch + Falls | Canopy Aviary Falls */}
            {worldNumber === 6 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.5s' }}>
                  <LogicWildsSafariLandmark x={landmarkX} y={y + 218} scale={0.92} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.9s' }}>
                  <WildsRiverArchLandmark x={landmarkX} y={y + 218} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '1.2s' }}>
                  <FloatingCliffIsland cx={landmarkX} cy={y + 225} rx={132} depth={112} palette={palette} uid={`w6-f-${uid}`} withWaterfall />
                  <StorybookTree x={landmarkX - 38} y={y + 170} scale={0.95} variant="broad" />
                  <StorybookTree x={landmarkX + 44} y={y + 184} scale={0.82} variant="pine" />
                </g>
              )
            )}

            {/* WORLD 7: Factory Frontier — Striped Smokestack Gear Factory | Robotic Sorting Foundry | Orbital Power Dock */}
            {worldNumber === 7 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.6s' }}>
                  <FloatingFactoryLandmark x={landmarkX} y={y + 225} scale={0.96} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '1.0s' }}>
                  <RoboticFoundryLandmark x={landmarkX} y={y + 222} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '0.4s' }}>
                  <OrbitalSpaceDockLandmark x={landmarkX} y={y + 222} scale={0.92} palette={palette} uid={`w7-${uid}`} />
                </g>
              )
            )}

            {/* WORLD 8: Function City — Skyscraper Monorail Plaza | Hologram Civic Dome Library | Orbital Hub */}
            {worldNumber === 8 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.6s' }}>
                  <FunctionCitySkylineLandmark x={landmarkX} y={y + 222} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '1.0s' }}>
                  <HologramLibraryLandmark x={landmarkX} y={y + 222} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '0.4s' }}>
                  <ObservatoryLandmark x={landmarkX} y={y + 216} scale={0.9} uid={`w8-${uid}`} />
                </g>
              )
            )}

            {/* WORLD 9: Debugging District — Cyber Magnifier Monolith | Space Observatory | Hologram Scanner Dome */}
            {worldNumber === 9 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.6s' }}>
                  <DebuggingDistrictCyberLandmark x={landmarkX} y={y + 228} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g className="jb-island-bob" style={{ animationDelay: '1.0s' }}>
                  <ObservatoryLandmark x={landmarkX} y={y + 216} scale={0.92} uid={`w9-${uid}`} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '0.4s' }}>
                  <HologramLibraryLandmark x={landmarkX} y={y + 224} scale={0.92} palette={palette} uid={`w9h-${uid}`} />
                </g>
              )
            )}

            {/* WORLD 10: Creator Universe — Arcade Cabinet & Gamepad | Spiral Galaxy & Terracotta Planet | Cosmic Prism Worlds */}
            {worldNumber >= 10 && (
              variant === 0 ? (
                <g className="jb-island-bob" style={{ animationDelay: '0.6s' }}>
                  <CreatorArcadeCosmosLandmark x={landmarkX} y={y + 235} scale={0.94} palette={palette} uid={uid} />
                </g>
              ) : variant === 1 ? (
                <g>
                  <CosmicGalaxyAndPlanet x={Math.round((flip ? 690 : 310) * xScale)} y={y + 155} uid={uid} />
                  <CreatorArcadeCosmosLandmark x={landmarkX} y={y + 265} scale={0.82} palette={palette} uid={`${uid}-c`} />
                </g>
              ) : (
                <g className="jb-island-bob" style={{ animationDelay: '0.8s' }}>
                  <PatternPlanetSystemLandmark x={landmarkX} y={y + 215} scale={0.94} uid={`w10-${uid}`} variant={2} />
                </g>
              )
            )}

            {/* Soft Opposite-Side Foliage Accent (Only in Natural Daylight Biomes 1, 2, 5, 6) */}
            {(worldNumber === 1 || worldNumber === 2 || worldNumber === 5 || worldNumber === 6) && (
              <>
                <StorybookTree
                  x={Math.round((flip ? 275 : 735) * xScale)}
                  y={y + 224}
                  scale={0.72}
                  variant="pine"
                />
                <StorybookTree
                  x={Math.round((flip ? 745 : 265) * xScale)}
                  y={y + 240}
                  scale={0.78}
                  variant="broad"
                />
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
});

WorldBiomeScenerySVG.displayName = 'WorldBiomeScenerySVG';
