/**
 * Global Coordinated Seasonal & Special Event Atmosphere Layer for Jaystarbliss Studios.
 *
 * - Runs a single coordinated requestAnimationFrame loop across active Season + Event engines.
 * - Pauses automatically when the browser tab is hidden (`document.hidden`).
 * - Tracks visible DOM headings/cards/buttons via DomSurfaceRegistry without mutating DOM text.
 * - Handles passive pointer/touch events so Winter snow & Autumn leaves respond organically.
 * - Lazily mounts the Three.js 3D Summer Beach Ball ONLY when Summer is active, route allows 3D,
 *   device tier is medium/high, and reduced motion is off.
 * - Wrapped in an isolated silent ErrorBoundary so any runtime graphics error NEVER breaks the site.
 */

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Eye, Pause, Play, X } from 'lucide-react';
import {
  EVENT_METADATA,
  SEASON_METADATA,
  computeAtmosphereBudgets,
  evaluateAtmosphereRoutePolicy,
} from '../../../api/_lib/atmosphere';
import { useAtmosphere } from '../../contexts/AtmosphereContext';
import { DomSurfaceRegistry } from './domSurfaceRegistry';
import { WinterSnowEngine } from './engines/winterSnowEngine';
import { SpringEngine } from './engines/springEngine';
import { SummerEngine } from './engines/summerEngine';
import { AutumnEngine } from './engines/autumnEngine';
import { EventEffectsEngine } from './engines/eventEffectsEngine';
import { isPrimary3DSceneActive, subscribePrimary3DActive } from '../../utils/webglManager';

const SummerBeachBall3D = lazy(() => import('./SummerBeachBall3D'));

interface ErrorBoundaryState {
  hasError: boolean;
}

class AtmosphereErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Fail silently — seasonal decoration must never interrupt core site operation
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

const AtmosphereCanvasRunner: React.FC = () => {
  const {
    activeConfig,
    resolved,
    isPreviewActive,
    effectiveReducedMotion,
    userReducedMotion,
    osReducedMotion,
    deviceTier,
    setPreviewConfig,
    toggleUserReducedMotion,
  } = useAtmosphere();
  const location = useLocation();
  const navigate = useNavigate();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const registryRef = useRef<DomSurfaceRegistry | null>(null);
  const winterRef = useRef<WinterSnowEngine | null>(null);
  const springRef = useRef<SpringEngine | null>(null);
  const summerRef = useRef<SummerEngine | null>(null);
  const autumnRef = useRef<AutumnEngine | null>(null);
  const eventRef = useRef<EventEffectsEngine | null>(null);
  const [hasPrimary3D, setHasPrimary3D] = useState<boolean>(() => isPrimary3DSceneActive());
  const primary3DActiveRef = useRef<boolean>(hasPrimary3D);

  useEffect(() => {
    return subscribePrimary3DActive((active) => {
      primary3DActiveRef.current = active;
      setHasPrimary3D(active);
    });
  }, []);

  const policy = useMemo(
    () => evaluateAtmosphereRoutePolicy(activeConfig, location.pathname, isPreviewActive),
    [activeConfig, location.pathname, isPreviewActive]
  );

  const budgets = useMemo(
    () =>
      computeAtmosphereBudgets({
        season: resolved.season,
        event: resolved.event,
        intensity: resolved.intensity,
        deviceTier,
        routeDensityScale: policy.densityScale,
        reducedMotion: effectiveReducedMotion,
      }),
    [
      resolved.season,
      resolved.event,
      resolved.intensity,
      deviceTier,
      policy.densityScale,
      effectiveReducedMotion,
    ]
  );

  const shouldRenderCanvas =
    resolved.enabled && policy.allowed && (resolved.season !== 'none' || resolved.event !== 'none');

  const shouldMountBeachBall3D =
    shouldRenderCanvas &&
    resolved.season === 'summer' &&
    budgets.enableBeachBall3D &&
    policy.allowInteractive3D &&
    !effectiveReducedMotion &&
    !hasPrimary3D;

  // Mark DOM surface registry dirty on route changes so new page headings/cards register cleanly
  useEffect(() => {
    registryRef.current?.markDirty();
  }, [location.pathname]);

  useEffect(() => {
    if (!shouldRenderCanvas) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!registryRef.current) registryRef.current = new DomSurfaceRegistry();
    const registry = registryRef.current;

    const needsSurfaces =
      resolved.season === 'winter' ||
      resolved.season === 'spring' ||
      resolved.season === 'summer' ||
      resolved.season === 'autumn';

    if (needsSurfaces) {
      registry.start({
        maxSurfaces: budgets.maxSurfaceAccumulators,
        enableGlyphSampling: budgets.enableGlyphSampling && resolved.season === 'winter',
      });
      registry.updateOptions({
        maxSurfaces: budgets.maxSurfaceAccumulators,
        enableGlyphSampling: budgets.enableGlyphSampling && resolved.season === 'winter',
      });
    }

    // Lazily instantiate only the engines actually needed right now
    if (resolved.season === 'winter' && !winterRef.current) {
      winterRef.current = new WinterSnowEngine();
    }
    if (resolved.season === 'spring' && !springRef.current) {
      springRef.current = new SpringEngine();
    }
    if (resolved.season === 'summer' && !summerRef.current) {
      summerRef.current = new SummerEngine();
    }
    if (resolved.season === 'autumn' && !autumnRef.current) {
      autumnRef.current = new AutumnEngine();
    }
    if (resolved.event !== 'none' && !eventRef.current) {
      eventRef.current = new EventEffectsEngine();
    }

    let vw = window.innerWidth;
    let vh = window.innerHeight;
    const computeDpr = () =>
      Math.min(
        window.devicePixelRatio || 1,
        deviceTier === 'low' || primary3DActiveRef.current ? 1 : 1.25
      );
    let dpr = computeDpr();

    const applyCanvasSize = () => {
      vw = Math.max(320, window.innerWidth);
      vh = Math.max(320, window.innerHeight);
      dpr = computeDpr();
      const targetW = Math.round(vw * dpr);
      const targetH = Math.round(vh * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
    };

    const configureEngines = () => {
      applyCanvasSize();

      if (resolved.season === 'winter') {
        winterRef.current?.configure({
          width: vw,
          height: vh,
          maxSnowParticles: budgets.maxSnowParticles,
          intensityMultiplier: budgets.intensityMultiplier,
        });
      } else if (resolved.season === 'spring') {
        springRef.current?.configure({
          width: vw,
          height: vh,
          intensityMultiplier: budgets.intensityMultiplier,
          reducedMotion: effectiveReducedMotion,
        });
      } else if (resolved.season === 'summer') {
        summerRef.current?.configure({
          width: vw,
          height: vh,
          intensityMultiplier: budgets.intensityMultiplier,
          allowWarmGlow: policy.allowTwilight,
          reducedMotion: effectiveReducedMotion,
        });
      } else if (resolved.season === 'autumn') {
        autumnRef.current?.configure({
          width: vw,
          height: vh,
          maxLeaves: budgets.maxLeaves,
          intensityMultiplier: budgets.intensityMultiplier,
          allowTwilight: policy.allowTwilight,
        });
      }

      if (resolved.event !== 'none') {
        eventRef.current?.configure({
          event: resolved.event,
          width: vw,
          height: vh,
          maxEventParticles: budgets.maxEventParticles,
          intensityMultiplier: budgets.intensityMultiplier,
          reducedMotion: effectiveReducedMotion,
        });
      }
    };

    configureEngines();
    window.addEventListener('resize', configureEngines, { passive: true });
    const unsubDpr = subscribePrimary3DActive(() => {
      applyCanvasSize();
    });

    // Passive cursor & touch disturbance for interactive Winter snow & Autumn maple leaves
    let lastPtrX = 0;
    let lastPtrY = 0;
    let lastPtrMs = 0;

    const handlePointer = (clientX: number, clientY: number) => {
      if (effectiveReducedMotion) return;
      const now = performance.now();
      const dtSec = Math.max(0.012, (now - lastPtrMs) / 1000);
      if (lastPtrMs > 0 && dtSec < 0.25) {
        const vx = (clientX - lastPtrX) / dtSec;
        const vy = (clientY - lastPtrY) / dtSec;
        if (resolved.season === 'winter') {
          winterRef.current?.handlePointerMove(clientX, clientY, vx, vy, registry.getSurfaces());
        } else if (resolved.season === 'autumn') {
          autumnRef.current?.handlePointerMove(clientX, clientY, vx, vy);
        }
      }
      lastPtrX = clientX;
      lastPtrY = clientY;
      lastPtrMs = now;
    };

    const onPointerMove = (e: PointerEvent) => handlePointer(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        handlePointer(e.touches[0].clientX, e.touches[0].clientY);
      }
    };

    if (resolved.season === 'winter' || resolved.season === 'autumn') {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('touchmove', onTouchMove, { passive: true });
    }

    let rafId = 0;
    let stopped = false;
    let lastMs = performance.now();
    let lastPaintMs = 0;

    const frame = (nowMs: number) => {
      if (stopped) return;

      // Yield GPU/compositor priority to active 3D scenes by pacing Atmosphere at ~30fps
      if (primary3DActiveRef.current && !effectiveReducedMotion && lastPaintMs > 0 && nowMs - lastPaintMs < 32) {
        rafId = requestAnimationFrame(frame);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      lastPaintMs = nowMs;

      if (!document.hidden) {
        const surfaces = needsSurfaces ? registry.getSurfaces() : [];

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, vw, vh);

        // 1. Active Season Layer
        if (resolved.season === 'winter' && winterRef.current) {
          winterRef.current.update(dt, surfaces, effectiveReducedMotion);
          winterRef.current.render(ctx, surfaces);
        } else if (resolved.season === 'spring' && springRef.current) {
          springRef.current.update(dt, surfaces, effectiveReducedMotion);
          springRef.current.render(ctx, surfaces);
        } else if (resolved.season === 'summer' && summerRef.current) {
          summerRef.current.update(dt, surfaces, effectiveReducedMotion);
          summerRef.current.render(ctx, surfaces);
        } else if (resolved.season === 'autumn' && autumnRef.current) {
          autumnRef.current.update(dt, surfaces, effectiveReducedMotion);
          autumnRef.current.render(ctx, surfaces);
        }

        // 2. Harmoniously Composited Active Special Event Layer
        if (resolved.event !== 'none' && eventRef.current) {
          eventRef.current.update(dt, surfaces, effectiveReducedMotion);
          eventRef.current.render(ctx, surfaces);
        }
      }

      // In reduced-motion mode, redraw only occasionally (for scroll/resize alignment) rather than 60fps
      if (effectiveReducedMotion) {
        rafId = window.setTimeout(() => {
          if (!stopped) rafId = requestAnimationFrame(frame);
        }, 420) as unknown as number;
      } else {
        rafId = requestAnimationFrame(frame);
      }
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      window.clearTimeout(rafId);
      unsubDpr();
      window.removeEventListener('resize', configureEngines);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('touchmove', onTouchMove);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [
    shouldRenderCanvas,
    resolved.season,
    resolved.event,
    budgets.maxSnowParticles,
    budgets.maxLeaves,
    budgets.maxEventParticles,
    budgets.maxSurfaceAccumulators,
    budgets.enableGlyphSampling,
    budgets.intensityMultiplier,
    policy.allowTwilight,
    effectiveReducedMotion,
    deviceTier,
  ]);

  // Clean up DOM observers when atmosphere layer unmounts completely
  useEffect(() => {
    return () => {
      registryRef.current?.destroy();
      registryRef.current = null;
    };
  }, []);

  const showPreviewDock = isPreviewActive;
  const showUserMotionToggle =
    shouldRenderCanvas && !isPreviewActive && !osReducedMotion && policy.zone !== 'admin_settings';

  return (
    <>
      {shouldRenderCanvas && (
        <canvas
          ref={canvasRef}
          data-atmosphere-layer="true"
          aria-hidden="true"
          className="fixed inset-0 pointer-events-none z-[35]"
        />
      )}

      {shouldMountBeachBall3D && (
        <Suspense fallback={null}>
          <SummerBeachBall3D intensity={resolved.intensity} />
        </Suspense>
      )}

      {/* Safe Admin Live Preview Floating Bar (visible ONLY to the previewing admin locally) */}
      {showPreviewDock && (
        <div
          data-atmosphere-layer="true"
          className="fixed bottom-4 left-4 z-[60] flex flex-wrap items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/92 text-white px-3.5 py-2 shadow-xl backdrop-blur-md text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
            <Eye size={14} />
            Live Preview
          </span>
          <span className="text-slate-300">
            {SEASON_METADATA[resolved.season].label}
            {resolved.event !== 'none' ? ` + ${EVENT_METADATA[resolved.event].label}` : ''}
          </span>
          <div className="h-3.5 w-px bg-slate-700 mx-0.5" />
          <button
            type="button"
            onClick={() => navigate('/')}
            className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium transition-colors cursor-pointer"
          >
            Homepage
          </button>
          <button
            type="button"
            onClick={() => navigate('/admin/settings')}
            className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium transition-colors cursor-pointer"
          >
            Settings
          </button>
          <button
            type="button"
            onClick={() => setPreviewConfig(null)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-brand-red hover:bg-red-700 text-white font-semibold transition-colors cursor-pointer"
          >
            <X size={13} />
            Exit Preview
          </button>
        </div>
      )}

      {/* Subtle user-level accessibility motion control (stored locally, never alters admin settings) */}
      {showUserMotionToggle && (
        <button
          type="button"
          data-atmosphere-layer="true"
          onClick={toggleUserReducedMotion}
          title={userReducedMotion ? 'Resume seasonal motion' : 'Reduce seasonal motion'}
          aria-label={userReducedMotion ? 'Resume seasonal motion' : 'Reduce seasonal motion'}
          className="fixed bottom-4 left-4 z-[42] inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 hover:bg-white dark:hover:bg-slate-900 text-slate-600 dark:text-slate-300 px-2.5 py-1.5 text-[11px] font-medium shadow-xs transition-colors cursor-pointer"
        >
          {userReducedMotion ? <Play size={12} /> : <Pause size={12} />}
          <span className="hidden sm:inline">
            {userReducedMotion ? 'Resume Motion' : 'Reduce Motion'}
          </span>
        </button>
      )}
    </>
  );
};

export const AtmosphereLayer: React.FC = () => {
  return (
    <AtmosphereErrorBoundary>
      <AtmosphereCanvasRunner />
    </AtmosphereErrorBoundary>
  );
};

export default AtmosphereLayer;
