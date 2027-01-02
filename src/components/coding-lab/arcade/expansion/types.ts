import type { ArcadeGameDefinition } from '../../../../../api/_lib/coding-lab-game/arcade';
import type { ArcadeHudSnapshot, ArcadeRunResult } from '../engine/types';

export interface ExpansionGameEngineProps {
  game: ArcadeGameDefinition;
  paused: boolean;
  runKey: number;
  onHudUpdate: (hud: ArcadeHudSnapshot) => void;
  onGameOver: (result: ArcadeRunResult) => void;
}
