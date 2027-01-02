import type { ClassicArcadeGameId } from '../../../../../api/_lib/coding-lab-game/arcade';
import type { ArcadeScene } from '../engine/types';
import { createBalloonBurstScene } from './balloonBurst';
import { createBasketballFlickScene } from './basketballFlick';
import { createDinoDashScene } from './dinoDash';
import { createFruitCatchFrenzyScene } from './fruitCatchFrenzy';
import { createHighwayRacingScene } from './highwayRacing';
import { createJungleDashScene } from './jungleDash';
import { createMiniGolfScene } from './miniGolf';
import { createPenaltyShootoutScene } from './penaltyShootout';
import { createRobotRunScene } from './robotRun';
import { createSkyHopperScene } from './skyHopper';
import { createSnowboardSprintScene } from './snowboardSprint';
import { createSpaceDodgeScene } from './spaceDodge';
import { createStackTowerScene } from './stackTower';
import { createTreasureSubScene } from './treasureSub';

export function createArcadeGameScene(gameId: ClassicArcadeGameId): ArcadeScene {
  switch (gameId) {
    case 'highway_racing':
      return createHighwayRacingScene();
    case 'robot_run':
      return createRobotRunScene();
    case 'sky_hopper':
      return createSkyHopperScene();
    case 'jungle_dash':
      return createJungleDashScene();
    case 'space_dodge':
      return createSpaceDodgeScene();
    case 'snowboard_sprint':
      return createSnowboardSprintScene();
    case 'dino_dash':
      return createDinoDashScene();
    case 'fruit_catch_frenzy':
      return createFruitCatchFrenzyScene();
    case 'balloon_burst':
      return createBalloonBurstScene();
    case 'basketball_flick':
      return createBasketballFlickScene();
    case 'penalty_shootout':
      return createPenaltyShootoutScene();
    case 'treasure_sub':
      return createTreasureSubScene();
    case 'stack_tower':
      return createStackTowerScene();
    case 'mini_golf':
      return createMiniGolfScene();
  }
}
