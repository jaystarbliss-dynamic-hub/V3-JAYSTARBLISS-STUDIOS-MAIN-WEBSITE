import React, { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Eye, X } from 'lucide-react';
import {
  computeAtmosphereBudgets,
  evaluateAtmosphereRoutePolicy,
} from '../../../api/_lib/atmosphere';
import { useAtmosphere } from '../../contexts/AtmosphereContext';
import { subscribePrimary3DActive } from '../../utils/webglManager';
import { DomSurfaceRegistry } from './domSurfaceRegistry';
import { WinterSnowEngine } from './engines/winterSnowEngine';
import { SpringEngine } from './engines/springEngine';
import { SummerEngine } from './engines/summerEngine';
import { AutumnEngine } from './engines/autumnEngine';
import { EventEffectsEngine } from './engines/eventEffectsEngine';

const SummerBeachBall3D = lazy(() => import('./SummerBeachBall3D'));

class AtmosphereErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Fail silently — atmospheric effects must never disrupt core site functionality
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

const AtmosphereCanvasHost: React.FC = () => {
  const location = useLocation();
  const {
    effectiveConfig,
    resolved,
    isLivePreview,
    deviceTier,
    effectiveReducedMotion,
    setPreviewConfig,
  } = useAtmosphere();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [codingLabActive, setCodingLabActive] = useState<boolean>(
    () => typeof document !== 'undefined' && document.body.dataset.codingLabActive === '1'
  );
  const [primary3DCount, setPrimary3DCount] = useState<number>(0);

  useEffect(() => {
    const sync = () => {
      setCodingLabActive(
        typeof document !== 'undefined' && document.body.dataset.codingLabActive === '1'
      );
    };
    sync();
    window.addEventListener('jdi-coding-lab-visibility', sync);
    return () => window.removeEventListener('jdi-coding-lab-visibility', sync);
  }, []);

  useEffect(() => subscribePrimary3DActive((count) => setPrimary3DCount(count)), []);

  const routePolicy = useMemo(
    () =>
      evaluateAtmosphereRoutePolicy({
        pathname: location.pathname,
        coverage: effectiveConfig.coverage,
        codingLabOverlayActive: codingLabActive,
        isLivePreview,
      }),
    [location.pathname, effectiveConfig.coverage, codingLabActive, isLivePreview]
  );

  const shouldRender = resolved.active && routePolicy.allowed;
  const primary3DActive = primary3DCount > 0;
  const snowActive =
    resolved.season === 'winter' ||
    (resolved.event === 'christmas' && resolved.season === 'none');

  const budgets = useMemo(
    () =>
      computeAtmosphereBudgets({
        intensity: resolved.intensity,
        deviceTier,
        reducedMotion: effectiveReducedMotion,
        primary3DActive,
      }),
    [resolved.intensity, deviceTier, effectiveReducedMotion, primary3DActive]
  );

  useEffect(() => {
    if (!shouldRender) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const registry = new DomSurfaceRegistry();
    registry.start();

    const winter = new WinterSnowEngine();
    const spring = new SpringEngine();
    const summer = new SummerEngine();
    const autumn = new AutumnEngine();
    const events = new EventEffectsEngine();

    let width = window.innerWidth;
    let height = window.innerHeight;

    const applySize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, budgets.maxDpr);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      winter.resize(width, height);
      spring.resize(width, height);
      summer.resize(width, height);
      autumn.resize(width, height);
      events.resize(width, height);
    };
    applySize();

    let lastPtrX = -999;
    let lastPtrY = -999;
    let appliedCursor: '' | 'grab' | 'grabbing' = '';

    const syncCursor = (next: '' | 'grab' | 'grabbing') => {
      if (appliedCursor === next) return;
      appliedCursor = next;
      if (next === '') {
        document.body.style.removeProperty('cursor');
      } else {
        document.body.style.cursor = next;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const vx = lastPtrX > -900 ? (e.clientX - lastPtrX) * 14 : 0;
      const vy = lastPtrY > -900 ? (e.clientY - lastPtrY) * 14 : 0;
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
      if (snowActive) {
        winter.onPointerMove(e.clientX, e.clientY, vx, vy);
        if (winter.isDraggingSnowball()) {
          syncCursor('grabbing');
        } else if (winter.isHoveringGrabbableSnowball()) {
          syncCursor('grab');
        } else {
          syncCursor('');
        }
      }
      if (resolved.season === 'autumn') {
        autumn.onPointerMove(e.clientX, e.clientY, vx);
      }
    };

    // Selective click-drag: ONLY intercepts pointerdown when the pointer hits a formed snowball.
    // Normal website buttons, links, inputs, and cards stay 100% clickable at all times.
    const onPointerDown = (e: PointerEvent) => {
      if (!snowActive || e.button !== 0) return;
      const grabbed = winter.onPointerDown(e.clientX, e.clientY);
      if (grabbed) {
        e.preventDefault();
        syncCursor('grabbing');
      }
    };

    const onPointerUp = () => {
      if (!snowActive) return;
      if (winter.isDraggingSnowball()) {
        winter.onPointerUp();
        syncCursor(winter.isHoveringGrabbableSnowball() ? 'grab' : '');
      }
    };

    window.addEventListener('resize', applySize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: false });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });

    let rafId = 0;
    let lastFrameTime = performance.now();
    let lastRenderedScrollY = window.scrollY || 0;
    const minFrameMs = 1000 / Math.max(15, budgets.targetFps);
    const intensityScale =
      resolved.intensity === 'expressive' ? 1.3 : resolved.intensity === 'standard' ? 1.0 : 0.72;

    const renderFrame = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      const surfaces = registry.getSurfaces();

      if (snowActive) {
        const snowScale = resolved.season === 'winter' ? intensityScale : intensityScale * 0.85;
        winter.updateAndRender(ctx, dt, surfaces, budgets.maxParticles, snowScale);
      } else if (resolved.season === 'spring') {
        spring.updateAndRender(ctx, dt, surfaces, budgets.maxParticles, budgets.maxFoliageAnchors);
      } else if (resolved.season === 'summer') {
        summer.updateAndRender(ctx, dt, budgets.maxParticles, intensityScale);
      } else if (resolved.season === 'autumn') {
        autumn.updateAndRender(ctx, dt, surfaces, budgets.maxParticles, intensityScale);
      }

      if (resolved.event !== 'none') {
        events.updateAndRender(ctx, dt, resolved.event, budgets.maxParticles, intensityScale);
      }
    };

    // Synchronous zero-lag repaint on scroll events so snow never lags or bounces on boxes/letters!
    const onScroll = () => {
      const sy = window.scrollY || 0;
      if (sy === lastRenderedScrollY) return;
      lastRenderedScrollY = sy;
      if (document.hidden) return;
      renderFrame(0.001);
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    const loop = (now: number) => {
      rafId = window.requestAnimationFrame(loop);
      if (document.hidden) {
        lastFrameTime = now;
        return;
      }
      const sy = window.scrollY || 0;
      const scrolled = sy !== lastRenderedScrollY;
      const elapsed = now - lastFrameTime;
      // Never skip a frame while scrolling — keep 1:1 60-120Hz scroll lock even when primary 3D throttles idle FPS
      if (!scrolled && elapsed < minFrameMs) return;

      lastRenderedScrollY = sy;
      const dt = Math.min(0.06, Math.max(0.004, elapsed / 1000));
      lastFrameTime = now;
      renderFrame(dt);
    };

    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', applySize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      syncCursor('');
      registry.stop();
    };
  }, [
    shouldRender,
    snowActive,
    resolved.season,
    resolved.event,
    resolved.intensity,
    budgets.maxDpr,
    budgets.maxParticles,
    budgets.maxFoliageAnchors,
    budgets.targetFps,
  ]);

  if (!shouldRender && !isLivePreview) return null;

  return (
    <>
      {shouldRender && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          data-atmosphere-ignore="true"
          className="pointer-events-none fixed inset-0 z-30 select-none"
        />
      )}

      {/* Lazy composite Three.js Summer Beach Ball (pauses automatically when primary 3D scenes are active) */}
      {shouldRender && resolved.season === 'summer' && budgets.enable3DBeachBall && (
        <Suspense fallback={null}>
          <SummerBeachBall3D reducedMotion={effectiveReducedMotion} paused={primary3DActive} />
        </Suspense>
      )}

      {/* Admin Local Live Preview Pill (never affects public visitors until saved) */}
      {isLivePreview && (
        <div
          data-atmosphere-ignore="true"
          className="fixed top-20 left-1/2 -translate-x-1/2 z-50 inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-indigo-950/95 text-white text-xs font-bold border border-sky-400/50 shadow-2xl backdrop-blur-md"
        >
          <Eye className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span>
            Local Live Preview ({resolved.season !== 'none' ? resolved.season : 'No season'}
            {resolved.event !== 'none' ? ` + ${resolved.event.replace(/_/g, ' ')}` : ''})
          </span>
          <button
            type="button"
            onClick={() => setPreviewConfig(null)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-extrabold cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Exit</span>
          </button>
        </div>
      )}
    </>
  );
};

export const AtmosphereLayer: React.FC = () => (
  <AtmosphereErrorBoundary>
    <AtmosphereCanvasHost />
  </AtmosphereErrorBoundary>
);

export default AtmosphereLayer;
