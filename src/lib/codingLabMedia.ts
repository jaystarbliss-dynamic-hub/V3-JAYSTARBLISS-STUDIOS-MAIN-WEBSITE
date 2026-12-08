import type { CodingLabGameTypeId, CodingLabLevelDefinition } from '../../api/_lib/coding-lab-game/types';

// Glob all bundled images in src/assets/images so builds never fail if local
// binary assets have not been pushed to a remote Git branch, falling back
// cleanly to verified outsourced image URLs.
const BUNDLED_IMAGES = import.meta.glob<string>('../assets/images/*.jpg', {
  eager: true,
  import: 'default',
});

function pickBundledImage(filenamePrefix: string, fallbackUrl: string): string {
  const match = Object.entries(BUNDLED_IMAGES).find(([path]) =>
    path.includes(`/${filenamePrefix}`)
  );
  return match?.[1] || fallbackUrl;
}

// Verified outsourced CDN image URLs (all tested HTTP 200 image/jpeg)
const OUTSOURCED_ARENA_URLS: Record<CodingLabGameTypeId, string> = {
  maze_adventures:
    'https://images.pexels.com/photos/8566472/pexels-photo-8566472.jpeg?auto=compress&cs=tinysrgb&w=1000',
  pattern_planet:
    'https://images.unsplash.com/photo-1614728894747-a83421e2b9c9?auto=format&fit=crop&w=1000&q=80',
  space_explorer:
    'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=1000&q=80',
  robot_factory:
    'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?auto=format&fit=crop&w=1000&q=80',
  debugging_arena:
    'https://images.unsplash.com/photo-1526379095098-d400fd0bf935?auto=format&fit=crop&w=1000&q=80',
  creator_universe:
    'https://images.unsplash.com/photo-1626785774573-4b799315345d?auto=format&fit=crop&w=1000&q=80',
};

const OUTSOURCED_STRATEGY_BOARD_URL =
  'https://images.pexels.com/photos/260024/pexels-photo-260024.jpeg?auto=compress&cs=tinysrgb&w=1000';

const OUTSOURCED_CHAMPIONS_CUP_URL =
  'https://images.unsplash.com/photo-1527871369852-eb58cb2b54e2?auto=format&fit=crop&w=800&q=80';

export const arenaMazeImg = pickBundledImage(
  'arena_maze_adventures_',
  OUTSOURCED_ARENA_URLS.maze_adventures
);
export const arenaPatternImg = pickBundledImage(
  'arena_pattern_planet_',
  OUTSOURCED_ARENA_URLS.pattern_planet
);
export const arenaSpaceImg = pickBundledImage(
  'arena_space_explorer_',
  OUTSOURCED_ARENA_URLS.space_explorer
);
export const arenaFactoryImg = pickBundledImage(
  'arena_robot_factory_',
  OUTSOURCED_ARENA_URLS.robot_factory
);
export const arenaDebugImg = pickBundledImage(
  'arena_debugging_arena_',
  OUTSOURCED_ARENA_URLS.debugging_arena
);
export const arenaCreatorImg = pickBundledImage(
  'arena_creator_universe_',
  OUTSOURCED_ARENA_URLS.creator_universe
);

export const championsCupImg = pickBundledImage(
  'champions_trophy_cup_',
  OUTSOURCED_CHAMPIONS_CUP_URL
);

export const ARENA_ILLUSTRATIONS: Record<CodingLabGameTypeId, string> = {
  maze_adventures: arenaMazeImg,
  pattern_planet: arenaPatternImg,
  space_explorer: arenaSpaceImg,
  robot_factory: arenaFactoryImg,
  debugging_arena: arenaDebugImg,
  creator_universe: arenaCreatorImg,
};

export const WORLD_ILLUSTRATIONS: Record<number, string> = {
  1: arenaMazeImg,
  2: arenaSpaceImg,
  3: arenaPatternImg,
  4: arenaPatternImg,
  5: pickBundledImage('arena_maze_adventures_', OUTSOURCED_STRATEGY_BOARD_URL),
  6: arenaDebugImg,
  7: arenaSpaceImg,
  8: arenaFactoryImg,
  9: arenaDebugImg,
  10: arenaCreatorImg,
};

export function getIllustrationForLevel(level?: Partial<CodingLabLevelDefinition> | null): string {
  if (!level) return arenaMazeImg;
  if (level.gameType && ARENA_ILLUSTRATIONS[level.gameType]) {
    return ARENA_ILLUSTRATIONS[level.gameType];
  }
  if (level.worldNumber && WORLD_ILLUSTRATIONS[level.worldNumber]) {
    return WORLD_ILLUSTRATIONS[level.worldNumber];
  }
  return arenaMazeImg;
}
