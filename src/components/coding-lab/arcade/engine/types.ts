import type { ArcadeGameId } from '../../../../../api/_lib/coding-lab-game/arcade';

export type ArcadeControlMode =
  | 'lanes'
  | 'runner'
  | 'steer_lr'
  | 'steer_4way'
  | 'snowboard'
  | 'tap'
  | 'drag_basket'
  | 'flick_aim'
  | 'timing_tap';

export interface ArcadeInputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  action: boolean;
  justLeft: boolean;
  justRight: boolean;
  justUp: boolean;
  justDown: boolean;
  justAction: boolean;
  swipeDir: 'left' | 'right' | 'up' | 'down' | null;
  pointerDown: boolean;
  pointerJustDown: boolean;
  pointerJustUp: boolean;
  pointerX: number;
  pointerY: number;
  pointerStartX: number;
  pointerStartY: number;
  pointerEndX: number;
  pointerEndY: number;
}

export interface ArcadeHudSnapshot {
  score: number;
  secondaryLabel?: string;
  secondaryValue?: string;
  lives?: number;
  maxLives?: number;
  timeRemainingSec?: number;
  combo?: number;
  badgeText?: string;
}

export interface ArcadeRunResult {
  score: number;
  distance?: number;
  durationMs: number;
  summaryText: string;
  stats: Array<{ label: string; value: string }>;
}

export interface ArcadeSceneCallbacks {
  onHud: (hud: ArcadeHudSnapshot) => void;
  onGameOver: (result: ArcadeRunResult) => void;
}

export interface ArcadeScene {
  id: ArcadeGameId;
  controlMode: ArcadeControlMode;
  logicalWidth: number;
  logicalHeight: number;
  init: (width: number, height: number) => void;
  update: (dt: number, input: ArcadeInputState, callbacks: ArcadeSceneCallbacks) => void;
  render: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
}
