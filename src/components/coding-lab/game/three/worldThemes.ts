/**
 * Distinct 3D World Visual Themes & Lighting Presets for all 10 redesigned Coding Lab Worlds.
 * Ensures every world looks and feels like its own memorable 3D environment instead of a repeated maze.
 */

import type { WorldThemeId } from '../../../../../api/_lib/coding-lab-game/types';

export interface WorldVisualTheme3D {
  id: WorldThemeId;
  label: string;
  skyBg: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  ambientIntensity: number;
  keyLightColor: string;
  keyLightIntensity: number;
  rimLightColor: string;
  groundPrimary: string;
  groundSecondary: string;
  wallColor: string;
  accentColor: string;
  waterColor: string;
  sceneryStyle:
    | 'coastal_meadow'
    | 'forest_canopy'
    | 'deep_space'
    | 'crystal_mosaic'
    | 'canyon_bay'
    | 'emerald_sanctuary'
    | 'factory_floor'
    | 'sky_towers'
    | 'cyber_lab'
    | 'creator_arena';
}

export const WORLD_THEMES_3D: Record<WorldThemeId, WorldVisualTheme3D> = {
  // World 1: Explorer's Launchpad — bright sunlit coastal meadow & lighthouse hills
  command_garden: {
    id: 'command_garden',
    label: "Explorer's Launchpad",
    skyBg: '#BAE6FD',
    fogColor: '#E0F2FE',
    fogNear: 20,
    fogFar: 55,
    ambientIntensity: 0.9,
    keyLightColor: '#FFF7ED',
    keyLightIntensity: 1.45,
    rimLightColor: '#38BDF8',
    groundPrimary: '#86EFAC',
    groundSecondary: '#4ADE80',
    wallColor: '#F59E0B',
    accentColor: '#0284C7',
    waterColor: '#0EA5E9',
    sceneryStyle: 'coastal_meadow',
  },
  // World 2: Skybound Rescue — lush vibrant forest canopy & warm sunlit branches
  navigation_canyon: {
    id: 'navigation_canyon',
    label: 'Skybound Rescue',
    skyBg: '#A7F3D0',
    fogColor: '#D1FAE5',
    fogNear: 18,
    fogFar: 52,
    ambientIntensity: 0.92,
    keyLightColor: '#FEF3C7',
    keyLightIntensity: 1.5,
    rimLightColor: '#34D399',
    groundPrimary: '#6EE7B7',
    groundSecondary: '#34D399',
    wallColor: '#78350F',
    accentColor: '#F97316',
    waterColor: '#06B6D4',
    sceneryStyle: 'forest_canopy',
  },
  // World 3: Rocket Frontier — rich cosmic deep-space nebula & orbital stars
  loop_citadel: {
    id: 'loop_citadel',
    label: 'Rocket Frontier',
    skyBg: '#090D24',
    fogColor: '#111838',
    fogNear: 24,
    fogFar: 68,
    ambientIntensity: 0.65,
    keyLightColor: '#E0E7FF',
    keyLightIntensity: 1.35,
    rimLightColor: '#38BDF8',
    groundPrimary: '#1E1B4B',
    groundSecondary: '#312E81',
    wallColor: '#475569',
    accentColor: '#38BDF8',
    waterColor: '#1E3A8A',
    sceneryStyle: 'deep_space',
  },
  // World 4: Pattern Planet — crisp luminous crystal studio & mosaic plaza
  pattern_archipelago: {
    id: 'pattern_archipelago',
    label: 'Pattern Planet',
    skyBg: '#FCE7F3',
    fogColor: '#FDF2F8',
    fogNear: 20,
    fogFar: 56,
    ambientIntensity: 0.95,
    keyLightColor: '#FFFFFF',
    keyLightIntensity: 1.4,
    rimLightColor: '#EC4899',
    groundPrimary: '#F5D0FE',
    groundSecondary: '#E9D5FF',
    wallColor: '#A855F7',
    accentColor: '#EC4899',
    waterColor: '#C084FC',
    sceneryStyle: 'crystal_mosaic',
  },
  // World 5: Builder's Bay — warm terracotta coastal canyon & construction bay
  logic_island: {
    id: 'logic_island',
    label: "Builder's Bay",
    skyBg: '#FED7AA',
    fogColor: '#FFEDD5',
    fogNear: 20,
    fogFar: 58,
    ambientIntensity: 0.9,
    keyLightColor: '#FFFBEB',
    keyLightIntensity: 1.5,
    rimLightColor: '#F59E0B',
    groundPrimary: '#FCD34D',
    groundSecondary: '#F59E0B',
    wallColor: '#B45309',
    accentColor: '#EA580C',
    waterColor: '#0284C7',
    sceneryStyle: 'canyon_bay',
  },
  // World 6: Logic Wilds — misty emerald sanctuary & glowing rune stones
  sensor_safari: {
    id: 'sensor_safari',
    label: 'Logic Wilds',
    skyBg: '#CCFBF1',
    fogColor: '#E0F2FE',
    fogNear: 18,
    fogFar: 52,
    ambientIntensity: 0.88,
    keyLightColor: '#ECFDF5',
    keyLightIntensity: 1.4,
    rimLightColor: '#10B981',
    groundPrimary: '#5EEAD4',
    groundSecondary: '#2DD4BF',
    wallColor: '#0F766E',
    accentColor: '#059669',
    waterColor: '#0891B2',
    sceneryStyle: 'emerald_sanctuary',
  },
  // World 7: Factory Frontier — crisp playful cyan & industrial yellow automation studio
  variable_city: {
    id: 'variable_city',
    label: 'Factory Frontier',
    skyBg: '#CFFAFE',
    fogColor: '#E0F2FE',
    fogNear: 22,
    fogFar: 60,
    ambientIntensity: 0.92,
    keyLightColor: '#FFFFFF',
    keyLightIntensity: 1.45,
    rimLightColor: '#F59E0B',
    groundPrimary: '#CBD5E1',
    groundSecondary: '#94A3B8',
    wallColor: '#F59E0B',
    accentColor: '#0284C7',
    waterColor: '#0EA5E9',
    sceneryStyle: 'factory_floor',
  },
  // World 8: Function City — bright twilight skyline & modular neon pads
  function_factory: {
    id: 'function_factory',
    label: 'Function City',
    skyBg: '#DDD6FE',
    fogColor: '#EDE9FE',
    fogNear: 20,
    fogFar: 58,
    ambientIntensity: 0.9,
    keyLightColor: '#F5F3FF',
    keyLightIntensity: 1.45,
    rimLightColor: '#8B5CF6',
    groundPrimary: '#C4B5FD',
    groundSecondary: '#A78BFA',
    wallColor: '#6D28D9',
    accentColor: '#7C3AED',
    waterColor: '#6366F1',
    sceneryStyle: 'sky_towers',
  },
  // World 9: Debugging District — crisp slate diagnostic lab & amber beacon grid
  debugging_district: {
    id: 'debugging_district',
    label: 'Debugging District',
    skyBg: '#1E293B',
    fogColor: '#0F172A',
    fogNear: 22,
    fogFar: 60,
    ambientIntensity: 0.78,
    keyLightColor: '#F8FAFC',
    keyLightIntensity: 1.4,
    rimLightColor: '#F97316',
    groundPrimary: '#334155',
    groundSecondary: '#1E293B',
    wallColor: '#EA580C',
    accentColor: '#FB923C',
    waterColor: '#0369A1',
    sceneryStyle: 'cyber_lab',
  },
  // World 10: Creator Universe — luminous sky-blue & golden arcade sandbox
  creator_universe: {
    id: 'creator_universe',
    label: 'Creator Universe',
    skyBg: '#7DD3FC',
    fogColor: '#BAE6FD',
    fogNear: 22,
    fogFar: 62,
    ambientIntensity: 0.95,
    keyLightColor: '#FFFBEB',
    keyLightIntensity: 1.5,
    rimLightColor: '#F43F5E',
    groundPrimary: '#4ADE80',
    groundSecondary: '#22C55E',
    wallColor: '#E11D48',
    accentColor: '#F59E0B',
    waterColor: '#0284C7',
    sceneryStyle: 'creator_arena',
  },
};

export function getWorldTheme3D(theme?: WorldThemeId): WorldVisualTheme3D {
  if (theme && WORLD_THEMES_3D[theme]) return WORLD_THEMES_3D[theme];
  return WORLD_THEMES_3D.command_garden;
}
