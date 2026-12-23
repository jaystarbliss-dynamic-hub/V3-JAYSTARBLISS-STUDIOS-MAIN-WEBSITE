import type { CodingLabGameTypeId, CodingLabLevelDefinition } from '../../api/_lib/coding-lab-game/types';

import arenaMazeAsset from '../assets/images/arena_maze_adventures_1797270992385.jpg';
import arenaPatternAsset from '../assets/images/arena_pattern_planet_1797270992986.jpg';
import arenaSpaceAsset from '../assets/images/arena_space_explorer_1797270995576.jpg';
import arenaFactoryAsset from '../assets/images/arena_robot_factory_1797270993839.jpg';
import arenaDebugAsset from '../assets/images/arena_debugging_arena_1797270996130.jpg';
import arenaCreatorAsset from '../assets/images/arena_creator_universe_1797270996354.jpg';
import championsCupAsset from '../assets/images/champions_trophy_cup_1796671769224.jpg';

export const arenaMazeImg = arenaMazeAsset;
export const arenaPatternImg = arenaPatternAsset;
export const arenaSpaceImg = arenaSpaceAsset;
export const arenaFactoryImg = arenaFactoryAsset;
export const arenaDebugImg = arenaDebugAsset;
export const arenaCreatorImg = arenaCreatorAsset;
export const championsCupImg = championsCupAsset;

export const ARENA_ILLUSTRATIONS: Record<CodingLabGameTypeId, string> = {
  maze_adventures: arenaMazeImg,
  pattern_planet: arenaPatternImg,
  space_explorer: arenaSpaceImg,
  builders_bay: arenaFactoryImg,
  robot_factory: arenaFactoryImg,
  debugging_arena: arenaDebugImg,
  arcade_studio: arenaCreatorImg,
  creator_universe: arenaCreatorImg,
};

export const WORLD_ILLUSTRATIONS: Record<number, string> = {
  1: arenaMazeImg,
  2: arenaSpaceImg,
  3: arenaFactoryImg,
  4: arenaPatternImg,
  5: arenaDebugImg,
  6: arenaMazeImg,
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
