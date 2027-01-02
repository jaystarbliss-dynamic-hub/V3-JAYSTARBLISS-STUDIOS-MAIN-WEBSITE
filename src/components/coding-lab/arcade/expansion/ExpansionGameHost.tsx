import React, { Component, Suspense, lazy, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import type { ArcadeEngineFamily } from '../../../../../api/_lib/coding-lab-game/arcade';
import type { ExpansionGameEngineProps } from './types';

type ExpansionFamilyKey = Exclude<ArcadeEngineFamily, 'classic_canvas'>;

const LAZY_ENGINES: Record<
  ExpansionFamilyKey,
  React.LazyExoticComponent<React.ComponentType<ExpansionGameEngineProps>>
> = {
  detective: lazy(() =>
    import('./engines/DetectiveEngine').then((m) => ({ default: m.DetectiveEngine }))
  ),
  word: lazy(() => import('./engines/WordEngine').then((m) => ({ default: m.WordEngine }))),
  memory: lazy(() => import('./engines/MemoryEngine').then((m) => ({ default: m.MemoryEngine }))),
  strategy: lazy(() =>
    import('./engines/StrategyEngine').then((m) => ({ default: m.StrategyEngine }))
  ),
  spatial: lazy(() =>
    import('./engines/SpatialEngine').then((m) => ({ default: m.SpatialEngine }))
  ),
  physics: lazy(() =>
    import('./engines/PhysicsEngine').then((m) => ({ default: m.PhysicsEngine }))
  ),
  music: lazy(() => import('./engines/MusicEngine').then((m) => ({ default: m.MusicEngine }))),
  creative: lazy(() =>
    import('./engines/CreativeEngine').then((m) => ({ default: m.CreativeEngine }))
  ),
  science: lazy(() =>
    import('./engines/ScienceEngine').then((m) => ({ default: m.ScienceEngine }))
  ),
  nature: lazy(() => import('./engines/NatureEngine').then((m) => ({ default: m.NatureEngine }))),
  exploration: lazy(() =>
    import('./engines/ExplorationEngine').then((m) => ({ default: m.ExplorationEngine }))
  ),
  simulation: lazy(() =>
    import('./engines/SimulationEngine').then((m) => ({ default: m.SimulationEngine }))
  ),
  math: lazy(() => import('./engines/MathEngine').then((m) => ({ default: m.MathEngine }))),
  crafting: lazy(() =>
    import('./engines/CraftingEngine').then((m) => ({ default: m.CraftingEngine }))
  ),
  trivia: lazy(() => import('./engines/TriviaEngine').then((m) => ({ default: m.TriviaEngine }))),
};

interface BoundaryProps {
  resetKey: string;
  gameTitle: string;
  children: ReactNode;
}

interface BoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class ExpansionGameErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected error while loading this voxel game.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Handled gracefully in fallback UI
  }

  componentDidUpdate(prevProps: BoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-full flex items-center justify-center p-6 bg-slate-950/90 rounded-2xl border border-slate-800">
          <div className="max-w-sm text-center space-y-3">
            <AlertTriangle className="w-9 h-9 text-amber-400 mx-auto" />
            <h3 className="text-lg font-black text-white">Could not load {this.props.gameTitle}</h3>
            <p className="text-xs text-slate-400">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry Game
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const ExpansionGameHost: React.FC<ExpansionGameEngineProps> = ({
  game,
  paused,
  runKey,
  onHudUpdate,
  onGameOver,
}) => {
  const family = (game.engineFamily && game.engineFamily !== 'classic_canvas'
    ? game.engineFamily
    : 'trivia') as ExpansionFamilyKey;

  const EngineComponent = LAZY_ENGINES[family] || LAZY_ENGINES.trivia;

  return (
    <div className="w-full max-w-4xl h-full max-h-[680px] rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 shadow-2xl flex flex-col">
      <ExpansionGameErrorBoundary resetKey={`${game.id}:${runKey}`} gameTitle={game.title}>
        <Suspense
          fallback={
            <div className="w-full h-full min-h-[360px] flex flex-col items-center justify-center gap-3 text-slate-300 bg-slate-950">
              <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
              <div className="text-sm font-extrabold text-white">Building {game.title}...</div>
              <div className="text-xs text-slate-400">Preparing voxel stage and game controls</div>
            </div>
          }
        >
          <EngineComponent
            game={game}
            paused={paused}
            runKey={runKey}
            onHudUpdate={onHudUpdate}
            onGameOver={onGameOver}
          />
        </Suspense>
      </ExpansionGameErrorBoundary>
    </div>
  );
};
