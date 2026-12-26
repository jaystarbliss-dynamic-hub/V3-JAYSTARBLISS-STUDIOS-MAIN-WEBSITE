import React, { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Eye, X } from 'lucide-react';
import {
  computeAtmosphereBudgets,
  evaluateAtmosphereRoutePolicy,
} from '../../../api/_lib/atmosphere';
import { useAtmosphere } from '../../contexts/AtmosphereContext';
import { subscribePrimary3DActive } from '../../utils/webglManager';
import { DomSurfaceRegistry } from './domSurfaceRegistry';
import { WinterSnowEngine, type WinterDocCanvasLayer } from './engines/winterSnowEngine';
import { SpringEngine } from './engines/springEngine';
import { SummerEngine } from './engines/summerEngine';
import { AutumnEngine } from './engines/autumnEngine';
import { EventEffectsEngine } from './engines/eventEffectsEngine';

const SummerBeachBall3D = lazy(() => import('./SummerBeachBall3D'));

const DOC_CANVAS_OVERSCAN = 320;
const DOC_CANVAS_RECENTER_MARGIN = 120;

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
  const docCanvasRef = useRef<HTMLCanvasElement | null>(null);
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

    const docCanvas = snowActive ? docCanvasRef.current : null;
    const docCtx = docCanvas ? docCanvas.getContext('2d', { alpha: true }) : null;

    const registry = new DomSurfaceRegistry();
    registry.start();

    const winter = new WinterSnowEngine();
    const spring = new SpringEngine();
    const summer = new SummerEngine();
    const autumn = new AutumnEngine();
    const events = new EventEffectsEngine();

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, budgets.maxDpr);
    let docOriginY = 0;
    let docCanvasHeight = height;

    const getPageContentHeight = (): number => {
      const rootEl = document.getElementById('root');
      const measured = rootEl
        ? Math.max(rootEl.scrollHeight, rootEl.offsetHeight)
        : document.documentElement.scrollHeight;
      return Math.max(height, measured);
    };

    const syncDocCanvasGeometry = (forceResize = false): boolean => {
      if (!docCanvas || !docCtx) return false;
      const sy = window.scrollY || 0;
      const contentH = getPageContentHeight();
      const desiredHeight = Math.min(height + DOC_CANVAS_OVERSCAN * 2, contentH);
      const maxOrigin = Math.max(0, contentH - desiredHeight);

      const docWidth = document.documentElement.clientWidth || width;
      let shifted = false;
      if (forceResize || Math.abs(desiredHeight - docCanvasHeight) > 4) {
        docCanvasHeight = desiredHeight;
        docCanvas.width = Math.max(1, Math.round(docWidth * dpr));
        docCanvas.height = Math.max(1, Math.round(docCanvasHeight * dpr));
        docCanvas.style.width = `${docWidth}px`;
        docCanvas.style.height = `${docCanvasHeight}px`;
        docCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        shifted = true;
      }

      const needsShift =
        forceResize ||
        shifted ||
        docOriginY > maxOrigin ||
        (sy < docOriginY + DOC_CANVAS_RECENTER_MARGIN && docOriginY > 0) ||
        (sy + height > docOriginY + docCanvasHeight - DOC_CANVAS_RECENTER_MARGIN &&
          docOriginY < maxOrigin);

      if (needsShift) {
        const nextOrigin = Math.max(
          0,
          Math.min(Math.round(sy - DOC_CANVAS_OVERSCAN), maxOrigin)
        );
        if (nextOrigin !== docOriginY || forceResize || shifted) {
          docOriginY = nextOrigin;
          docCanvas.style.transform = `translate3d(0, ${docOriginY}px, 0)`;
          return true;
        }
      }
      return shifted;
    };

    const applySize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, budgets.maxDpr);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      syncDocCanvasGeometry(true);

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

    // Mouse / Pen pointer handlers (touch is handled by dedicated gesture state machine below)
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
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

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !snowActive || e.button !== 0) return;
      const grabbed = winter.onPointerDown(e.clientX, e.clientY, 8);
      if (grabbed) {
        e.preventDefault();
        syncCursor('grabbing');
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !snowActive) return;
      if (winter.isDraggingSnowball()) {
        winter.onPointerUp();
        syncCursor(winter.isHoveringGrabbableSnowball() ? 'grab' : '');
      }
    };

    // Dedicated Mobile Touch Gesture Controller:
    // - Horizontal left/right swipe => roll & grow snowballs in the swipe direction
    // - Press & hold (200ms) on a snowball or snowman => pick up, drag & stack just like PC
    // - Vertical swipe => 100% native browser scrolling (never blocked)
    // - Quick taps => 100% native button/link clicks
    type TouchMode = 'idle' | 'pending' | 'grab' | 'roll' | 'scroll';
    let touchMode: TouchMode = 'idle';
    let touchId: number | null = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchLastX = 0;
    let touchLastY = 0;
    let touchLastTime = 0;
    let holdTimer: number | null = null;

    const clearHoldTimer = () => {
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const resetTouch = () => {
      clearHoldTimer();
      if (touchMode === 'grab' && winter.isDraggingSnowball()) {
        winter.onPointerUp();
      }
      touchMode = 'idle';
      touchId = null;
    };

    const isInteractiveFormControl = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.closest('[data-atmosphere-ignore="true"]')) return true;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onTouchStart = (e: TouchEvent) => {
      if (!snowActive) return;
      if (e.touches.length !== 1) {
        resetTouch();
        return;
      }
      if (isInteractiveFormControl(e.target)) {
        resetTouch();
        return;
      }

      const t = e.touches[0];
      touchId = t.identifier;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      touchLastX = t.clientX;
      touchLastY = t.clientY;
      touchLastTime = performance.now();
      touchMode = 'pending';

      clearHoldTimer();
      if (winter.hitTestGrabbable(t.clientX, t.clientY, 20)) {
        holdTimer = window.setTimeout(() => {
          holdTimer = null;
          if (touchMode !== 'pending') return;
          const grabbed = winter.onPointerDown(touchLastX, touchLastY, 22);
          if (grabbed) {
            touchMode = 'grab';
            try {
              navigator.vibrate?.(14);
            } catch {
              // Ignore unsupported haptics
            }
          }
        }, 200);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!snowActive || touchMode === 'idle' || touchId === null) return;
      if (e.touches.length !== 1) {
        resetTouch();
        return;
      }

      let t: Touch | null = null;
      for (let i = 0; i < e.touches.length; i += 1) {
        if (e.touches[i].identifier === touchId) {
          t = e.touches[i];
          break;
        }
      }
      if (!t) return;

      const now = performance.now();
      const dtMs = Math.max(8, now - touchLastTime);
      const dx = t.clientX - touchLastX;
      const dy = t.clientY - touchLastY;
      const vx = (dx / dtMs) * 1000;
      const vy = (dy / dtMs) * 1000;

      touchLastX = t.clientX;
      touchLastY = t.clientY;
      touchLastTime = now;

      if (touchMode === 'grab') {
        if (e.cancelable) e.preventDefault();
        winter.onPointerMove(t.clientX, t.clientY, vx, vy);
        return;
      }

      if (touchMode === 'roll') {
        if (e.cancelable) e.preventDefault();
        winter.onTouchSwipeRoll(t.clientX, t.clientY, vx, vy);
        return;
      }

      if (touchMode === 'pending') {
        const totalDx = t.clientX - touchStartX;
        const totalDy = t.clientY - touchStartY;
        const movedDist = Math.hypot(totalDx, totalDy);
        if (movedDist > 10) {
          clearHoldTimer();
          if (Math.abs(totalDx) > Math.abs(totalDy) * 1.15) {
            touchMode = 'roll';
            if (e.cancelable) e.preventDefault();
            winter.onTouchSwipeRoll(t.clientX, t.clientY, vx, vy);
          } else {
            touchMode = 'scroll';
          }
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (touchId === null) return;
      let stillActive = false;
      for (let i = 0; i < e.touches.length; i += 1) {
        if (e.touches[i].identifier === touchId) {
          stillActive = true;
          break;
        }
      }
      if (!stillActive) {
        resetTouch();
      }
    };

    window.addEventListener('resize', applySize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: false });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    let rafId = 0;
    let lastFrameTime = performance.now();
    let lastRenderedScrollY = window.scrollY || 0;
    const minFrameMs = 1000 / Math.max(15, budgets.targetFps);
    const intensityScale =
      resolved.intensity === 'expressive' ? 1.3 : resolved.intensity === 'standard' ? 1.0 : 0.72;

    const renderFrame = (dt: number) => {
      syncDocCanvasGeometry(false);
      ctx.clearRect(0, 0, width, height);
      if (docCtx) {
        docCtx.clearRect(0, 0, width, docCanvasHeight);
      }

      const surfaces = registry.getSurfaces();
      const scrollY = window.scrollY || 0;
      const scrollX = window.scrollX || 0;

      if (snowActive) {
        const snowScale = resolved.season === 'winter' ? intensityScale : intensityScale * 0.85;
        const docLayer: WinterDocCanvasLayer | undefined = docCtx
          ? {
              ctx: docCtx,
              originY: docOriginY,
              height: docCanvasHeight,
              scrollY,
              scrollX,
            }
          : undefined;
        winter.updateAndRender(ctx, dt, surfaces, budgets.maxParticles, snowScale, docLayer);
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

    // Only repaint synchronously during scroll when the sliding docCanvas window shifts
    // (between shifts, the GPU compositor scrolls docCanvas with 0.00ms lag automatically!)
    const onScroll = () => {
      const sy = window.scrollY || 0;
      if (sy === lastRenderedScrollY) return;
      if (document.hidden) return;
      if (snowActive && docCtx) {
        const windowShifted = syncDocCanvasGeometry(false);
        if (windowShifted) {
          lastRenderedScrollY = sy;
          renderFrame(0.001);
        }
      } else {
        lastRenderedScrollY = sy;
        renderFrame(0.001);
      }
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
      if (!scrolled && elapsed < minFrameMs) return;

      lastRenderedScrollY = sy;
      const dt = Math.min(0.06, Math.max(0.004, elapsed / 1000));
      lastFrameTime = now;
      renderFrame(dt);
    };

    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      clearHoldTimer();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', applySize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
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
      {shouldRender &&
        snowActive &&
        typeof document !== 'undefined' &&
        createPortal(
          <canvas
            ref={docCanvasRef}
            aria-hidden="true"
            data-atmosphere-ignore="true"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              maxWidth: '100%',
              willChange: 'transform',
            }}
            className="pointer-events-none z-30 select-none"
          />,
          document.body
        )}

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
