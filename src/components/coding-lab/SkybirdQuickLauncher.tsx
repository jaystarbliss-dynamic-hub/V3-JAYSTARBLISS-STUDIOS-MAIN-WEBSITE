import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { ArrowRight, X } from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  canDismissSkybirdOnRoute,
  computeExpandedPanelGeometry,
  DEFAULT_SKYBIRD_POSITION,
  isIntentionalDrag,
  isSkybirdVisibleOnRoute,
  resolvePositionFromNormalized,
  snapLauncherPosition,
  type NormalizedLauncherPosition,
  type SkybirdPromptResolution,
  type SnappedLauncherGeometry,
  type ViewportRect,
} from '../../services/skybirdLauncherCore';
import {
  dismissSkybirdForSession,
  isSkybirdSessionDismissed,
  loadLocalSkybirdPosition,
  loadSkybirdPositionPreference,
  markSkybirdAutoExpandedInSession,
  resolveLiveSkybirdPrompt,
  saveSkybirdPositionPreference,
} from '../../services/skybirdLauncherService';
import { SkybirdMascot } from './SkybirdMascot';

const DESKTOP_LAUNCHER_SIZE = 58;
const MOBILE_LAUNCHER_SIZE = 36;
const DESKTOP_SLIM_BAR_HEIGHT = 58;
const MOBILE_SLIM_BAR_HEIGHT = 38;
const CODING_LAB_RETURN_PATH_KEY = 'jdi_coding_lab_return_path';
const INITIAL_OPEN_DELAY_MS = 350;
const AUTO_COLLAPSE_DELAY_MS = 5500;
const HOVER_LEAVE_CLOSE_MS = 220;

function getReservedFloatingRects(viewportWidth: number, viewportHeight: number, pathname: string): ViewportRect[] {
  const rects: ViewportRect[] = [];
  const p = pathname.toLowerCase();
  const whatsappVisible =
    p !== '/portal' &&
    p !== '/login' &&
    p !== '/register' &&
    !p.startsWith('/portal') &&
    !p.startsWith('/admin') &&
    !p.startsWith('/coding-lab') &&
    !p.startsWith('/coding-game');

  if (whatsappVisible) {
    rects.push({
      left: viewportWidth - 96,
      top: viewportHeight - 96,
      right: viewportWidth,
      bottom: viewportHeight,
    });
  }
  return rects;
}

export const SkybirdQuickLauncher: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);
  const [codingLabActive, setCodingLabActive] = useState<boolean>(
    () => typeof document !== 'undefined' && document.body.dataset.codingLabActive === '1'
  );
  const [dismissedForSession, setDismissedForSession] = useState<boolean>(() =>
    isSkybirdSessionDismissed()
  );
  const [isExpanded, setIsExpanded] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const [isExcited, setIsExcited] = useState(false);

  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      : false
  );

  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const [normalizedPos, setNormalizedPos] = useState<NormalizedLauncherPosition>(() =>
    loadLocalSkybirdPosition(auth.currentUser?.uid || null)
  );

  const [dragCoord, setDragCoord] = useState<{ x: number; y: number } | null>(null);
  const [promptData, setPromptData] = useState<SkybirdPromptResolution>(() => ({
    scenario: 'visitor',
    headline: 'Ready for an adventure?',
    subtext: 'Try interactive 3D coding missions and explore the map with Skybird.',
    slimPrompt: 'Try the coding game now',
    slimActionLabel: 'Play Now',
    buttonLabel: 'Play Coding Game Now',
    statusLabel: 'Ready to play',
    targetPath: '/coding-game',
    requiresAuthRedirect: false,
  }));

  const autoExpandTimerRef = useRef<number | null>(null);
  const autoCollapseTimerRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const excitedTimerRef = useRef<number | null>(null);
  const hasRunInitialOpenRef = useRef(false);
  const dragCoordRef = useRef<{ x: number; y: number } | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
    startedFromExpanded: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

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

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    let rafId = 0;
    const onResize = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        setViewport({ w: window.innerWidth, h: window.innerHeight });
      });
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUid(user?.uid || null);
    });
    return () => unsub();
  }, []);

  const canDismissHere = useMemo(
    () => canDismissSkybirdOnRoute(location.pathname),
    [location.pathname]
  );

  const isVisible = useMemo(
    () => isSkybirdVisibleOnRoute(location.pathname, dismissedForSession, codingLabActive),
    [location.pathname, dismissedForSession, codingLabActive]
  );

  useEffect(() => {
    if (!isVisible) return;
    let active = true;
    void loadSkybirdPositionPreference(authUid).then((pos) => {
      if (active) setNormalizedPos(pos || DEFAULT_SKYBIRD_POSITION);
    });
    void resolveLiveSkybirdPrompt(authUid).then((resolved) => {
      if (active) setPromptData(resolved);
    });
    return () => {
      active = false;
    };
  }, [authUid, isVisible, location.pathname]);

  const clearHoverCloseTimer = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const clearAutoTimers = useCallback(() => {
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }
    clearHoverCloseTimer();
  }, [clearHoverCloseTimer]);

  useEffect(() => {
    return () => {
      clearAutoTimers();
      if (excitedTimerRef.current !== null) {
        window.clearTimeout(excitedTimerRef.current);
      }
    };
  }, [clearAutoTimers]);

  // Open shortly after the website loads and stay open for a few seconds before closing
  useEffect(() => {
    if (!isVisible) {
      clearAutoTimers();
      setIsExpanded(false);
      return;
    }
    if (hasRunInitialOpenRef.current) return;
    hasRunInitialOpenRef.current = true;

    autoExpandTimerRef.current = window.setTimeout(() => {
      autoExpandTimerRef.current = null;
      markSkybirdAutoExpandedInSession();
      setIsExpanded(true);
    }, INITIAL_OPEN_DELAY_MS);

    return () => {
      if (autoExpandTimerRef.current !== null) {
        window.clearTimeout(autoExpandTimerRef.current);
        autoExpandTimerRef.current = null;
      }
    };
  }, [isVisible, clearAutoTimers]);

  // Automatic collapse timer after auto-peek (pauses while hovered, focused, or dragging)
  useEffect(() => {
    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }
    if (!isVisible || !isExpanded || isHovered || hasFocus || dragCoord !== null) {
      return;
    }
    autoCollapseTimerRef.current = window.setTimeout(() => {
      autoCollapseTimerRef.current = null;
      setIsExpanded(false);
    }, AUTO_COLLAPSE_DELAY_MS);

    return () => {
      if (autoCollapseTimerRef.current !== null) {
        window.clearTimeout(autoCollapseTimerRef.current);
        autoCollapseTimerRef.current = null;
      }
    };
  }, [isVisible, isExpanded, isHovered, hasFocus, dragCoord]);

  // Keyboard Escape to collapse cleanly
  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded]);

  const isMobile = viewport.w < 640;
  const launcherSize = isMobile ? MOBILE_LAUNCHER_SIZE : DESKTOP_LAUNCHER_SIZE;
  const slimBarHeight = isMobile ? MOBILE_SLIM_BAR_HEIGHT : DESKTOP_SLIM_BAR_HEIGHT;

  const reservedRects = useMemo(
    () => getReservedFloatingRects(viewport.w, viewport.h, location.pathname),
    [viewport.w, viewport.h, location.pathname]
  );

  const snappedAnchor: SnappedLauncherGeometry = useMemo(
    () =>
      resolvePositionFromNormalized({
        normalized: normalizedPos,
        viewportWidth: viewport.w,
        viewportHeight: viewport.h,
        launcherSize,
        safeTop: 80,
        safeBottom: isMobile ? 16 : 24,
        safeEdge: isMobile ? 10 : 18,
        reservedRects,
      }),
    [normalizedPos, viewport.w, viewport.h, launcherSize, isMobile, reservedRects]
  );

  const activeX = dragCoord ? dragCoord.x : snappedAnchor.x;
  const activeY = dragCoord ? dragCoord.y : snappedAnchor.y;

  // Compute crisp slim bar width: compact on mobile (~40% smaller, never fills full width) and generous on desktop
  const slimBarWidth = useMemo(() => {
    if (isMobile) {
      const maxMobileWidth = Math.min(268, Math.max(196, viewport.w - 40));
      const estimatedPromptPx = Math.ceil(promptData.slimPrompt.length * 5.8);
      const estimatedButtonPx = Math.ceil(promptData.slimActionLabel.length * 5.6) + 26;
      const dismissPx = canDismissHere ? 22 : 0;
      const needed = 42 + estimatedPromptPx + estimatedButtonPx + dismissPx + 14;
      return Math.min(Math.max(204, needed), maxMobileWidth);
    }
    const maxAllowed = viewport.w - 20;
    const estimatedPromptPx = Math.ceil(promptData.slimPrompt.length * 7.6);
    const estimatedButtonPx = Math.ceil(promptData.slimActionLabel.length * 7.4) + 38;
    const dismissPx = canDismissHere ? 32 : 0;
    const needed = 68 + estimatedPromptPx + estimatedButtonPx + dismissPx + 24;
    return Math.min(Math.max(310, needed), maxAllowed);
  }, [isMobile, viewport.w, promptData.slimPrompt, promptData.slimActionLabel, canDismissHere]);

  const panelGeometry = useMemo(
    () =>
      computeExpandedPanelGeometry({
        anchor: snappedAnchor,
        viewportWidth: viewport.w,
        viewportHeight: viewport.h,
        launcherSize,
        panelWidth: slimBarWidth,
        panelHeight: slimBarHeight,
      }),
    [snappedAnchor, viewport.w, viewport.h, launcherSize, slimBarWidth, slimBarHeight]
  );

  const latestDragEnvRef = useRef({
    viewport,
    launcherSize,
    isMobile,
    reservedRects,
    authUid,
    isExpanded,
  });
  latestDragEnvRef.current = {
    viewport,
    launcherSize,
    isMobile,
    reservedRects,
    authUid,
    isExpanded,
  };

  const cleanupWindowDragListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupWindowDragListenersRef.current?.();
      cleanupWindowDragListenersRef.current = null;
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    // Allow dragging effortlessly from anywhere on the launcher or expanded bar,
    // excluding only the tiny dismiss (X) button.
    if (target?.closest('button[data-skybird-dismiss="true"]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    cleanupWindowDragListenersRef.current?.();

    const env = latestDragEnvRef.current;
    const startedFromExpanded = env.isExpanded;
    const clampedOriginX = startedFromExpanded
      ? Math.max(8, Math.min(env.viewport.w - env.launcherSize - 8, e.clientX - env.launcherSize / 2))
      : snappedAnchor.x;
    const clampedOriginY = startedFromExpanded
      ? Math.max(72, Math.min(env.viewport.h - env.launcherSize - 12, e.clientY - env.launcherSize / 2))
      : snappedAnchor.y;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: clampedOriginX,
      originY: clampedOriginY,
      moved: false,
      startedFromExpanded,
    };

    const onWindowPointerMove = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;

      const curEnv = latestDragEnvRef.current;
      const dx = ev.clientX - drag.startClientX;
      const dy = ev.clientY - drag.startClientY;

      if (!drag.moved && isIntentionalDrag(dx, dy)) {
        drag.moved = true;
        suppressClickRef.current = true;
        clearHoverCloseTimer();
        setIsHovered(false);
        if (curEnv.isExpanded) {
          setIsExpanded(false);
        }
      }

      if (drag.moved) {
        ev.preventDefault();
        const clampedX = Math.max(
          8,
          Math.min(curEnv.viewport.w - curEnv.launcherSize - 8, drag.originX + dx)
        );
        const clampedY = Math.max(
          72,
          Math.min(curEnv.viewport.h - curEnv.launcherSize - 12, drag.originY + dy)
        );
        const nextCoord = { x: clampedX, y: clampedY };
        dragCoordRef.current = nextCoord;
        setDragCoord(nextCoord);
      }
    };

    const onWindowPointerEnd = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;

      cleanupWindowDragListenersRef.current?.();
      cleanupWindowDragListenersRef.current = null;

      const curEnv = latestDragEnvRef.current;
      const wasMoved = drag.moved;
      const latestCoord = dragCoordRef.current;
      const finalX = latestCoord ? latestCoord.x : drag.originX + (ev.clientX - drag.startClientX);
      const finalY = latestCoord ? latestCoord.y : drag.originY + (ev.clientY - drag.startClientY);

      dragStateRef.current = null;
      dragCoordRef.current = null;
      setDragCoord(null);

      if (wasMoved) {
        const snapped = snapLauncherPosition({
          x: finalX,
          y: finalY,
          viewportWidth: curEnv.viewport.w,
          viewportHeight: curEnv.viewport.h,
          launcherSize: curEnv.launcherSize,
          safeTop: 80,
          safeBottom: curEnv.isMobile ? 16 : 24,
          safeEdge: curEnv.isMobile ? 10 : 18,
          reservedRects: curEnv.reservedRects,
        });
        const nextNorm: NormalizedLauncherPosition = {
          side: snapped.side,
          yRatio: snapped.yRatio,
        };
        setNormalizedPos(nextNorm);
        saveSkybirdPositionPreference(nextNorm, curEnv.authUid);

        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 160);
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);

    cleanupWindowDragListenersRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
    };
  };

  const handlePrimaryAction = () => {
    if (suppressClickRef.current) return;
    clearHoverCloseTimer();
    setIsHovered(false);
    setIsExpanded(false);
    const currentPath = `${location.pathname}${location.search}${location.hash}`;
    try {
      sessionStorage.setItem(CODING_LAB_RETURN_PATH_KEY, currentPath);
    } catch {
      // Ignore storage errors
    }
    if (promptData.requiresAuthRedirect) {
      navigate(`/portal?redirect=${encodeURIComponent(promptData.targetPath)}`, {
        state: { from: currentPath },
      });
      return;
    }
    navigate(promptData.targetPath, { state: { from: currentPath } });
  };

  const handleCollapsedClick = () => {
    if (suppressClickRef.current) return;
    setIsExcited(true);
    if (excitedTimerRef.current !== null) window.clearTimeout(excitedTimerRef.current);
    excitedTimerRef.current = window.setTimeout(() => {
      setIsExcited(false);
    }, 450);
    markSkybirdAutoExpandedInSession();
    handlePrimaryAction();
  };

  const handleDismissForSession = () => {
    if (!canDismissHere) return;
    clearAutoTimers();
    dismissSkybirdForSession();
    setDismissedForSession(true);
    setIsExpanded(false);
  };

  if (!isVisible) return null;

  const opensLeft = panelGeometry.openDirection === 'left';

  // Exact cohesive Skybird sky-blue background shared across both circular emblem AND expanded bar
  const skybirdSurfaceClass =
    'bg-gradient-to-br from-[#F0F9FF] via-[#E0F2FE] to-[#BAE6FD] dark:from-[#122659] dark:via-[#16347A] dark:to-[#1E40AF] border-2 border-white/95 dark:border-sky-300/60 shadow-[0_12px_28px_-6px_rgba(14,74,158,0.42),inset_0_2px_4px_rgba(255,255,255,0.85)]';

  return (
    <div
      data-atmosphere-ignore="true"
      className="fixed inset-0 z-[60] pointer-events-none"
      aria-live="polite"
    >
      {/* COLLAPSED FLOATING CIRCULAR SKYBIRD BUTTON */}
      {!isExpanded && (
        <div
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onMouseEnter={() => {
            if (!dragCoord && !dragStateRef.current) {
              clearHoverCloseTimer();
              setIsHovered(true);
              markSkybirdAutoExpandedInSession();
              setIsExpanded(true);
            }
          }}
          onPointerDown={handlePointerDown}
          style={{
            transform: `translate3d(${activeX}px, ${activeY}px, 0)`,
            width: launcherSize,
            height: launcherSize,
            touchAction: 'none',
          }}
          className={`pointer-events-auto fixed top-0 left-0 select-none ${
            dragCoord ? 'cursor-grabbing scale-105' : 'cursor-grab transition-transform duration-300 ease-out'
          }`}
        >
          {!reducedMotion && !dragCoord && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute ${
                isMobile ? '-inset-1' : '-inset-1.5'
              } rounded-full bg-sky-400/22 animate-pulse`}
            />
          )}

          <button
            type="button"
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            onClick={handleCollapsedClick}
            aria-label={promptData.buttonLabel}
            title={`${promptData.slimPrompt} — Click to open Coding Lab or drag to move`}
            className={`relative w-full h-full rounded-full flex items-center justify-center ${skybirdSurfaceClass} hover:scale-105 active:scale-95 transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
              dragCoord ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <SkybirdMascot
              size={isMobile ? 26 : 44}
              mood={isExcited ? 'excited' : 'idle'}
              reducedMotion={reducedMotion}
            />
          </button>
        </div>
      )}

      {/* ULTRA-SLIM HORIZONTAL EXPANDED SKYBIRD BAR (Same sky-blue color, draggable from anywhere, closes smoothly) */}
      {isExpanded && (
        <aside
          role="region"
          aria-label="Skybird Quick Launcher"
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onMouseEnter={() => {
            clearHoverCloseTimer();
            setIsHovered(true);
          }}
          onMouseLeave={() => {
            setIsHovered(false);
            clearHoverCloseTimer();
            hoverCloseTimerRef.current = window.setTimeout(() => {
              hoverCloseTimerRef.current = null;
              setIsExpanded(false);
            }, HOVER_LEAVE_CLOSE_MS);
          }}
          onFocus={() => {
            clearHoverCloseTimer();
            setHasFocus(true);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setHasFocus(false);
              clearHoverCloseTimer();
              hoverCloseTimerRef.current = window.setTimeout(() => {
                hoverCloseTimerRef.current = null;
                setIsExpanded(false);
              }, HOVER_LEAVE_CLOSE_MS);
            }
          }}
          onPointerDown={handlePointerDown}
          style={{
            transform: `translate3d(${panelGeometry.x}px, ${panelGeometry.y}px, 0)`,
            width: panelGeometry.width,
            height: slimBarHeight,
            touchAction: 'none',
          }}
          className={`pointer-events-auto fixed top-0 left-0 rounded-full ${skybirdSurfaceClass} text-[#0C2D57] dark:text-white ${
            isMobile ? 'px-1.5 gap-1.5' : 'px-2 gap-2'
          } flex items-center transition-all duration-300 ease-out select-none cursor-grab active:cursor-grabbing ${
            opensLeft ? 'flex-row-reverse' : 'flex-row'
          }`}
        >
          {/* Seamless Circular Skybird Emblem */}
          <button
            type="button"
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            onClick={handlePrimaryAction}
            aria-label={promptData.buttonLabel}
            className={`${
              isMobile ? 'w-7 h-7' : 'w-11 h-11'
            } rounded-full bg-white/55 dark:bg-sky-950/35 border border-white/80 dark:border-sky-300/35 shadow-xs flex items-center justify-center shrink-0 hover:scale-105 active:scale-95 transition-transform cursor-grab active:cursor-grabbing`}
          >
            <SkybirdMascot
              size={isMobile ? 22 : 38}
              mood="panel"
              reducedMotion={reducedMotion}
            />
          </button>

          {/* Complete Single-Line Contextual Prompt + Crisp Play Now Button */}
          <button
            type="button"
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            onClick={handlePrimaryAction}
            className={`flex-1 min-w-0 flex items-center justify-between ${
              isMobile ? 'gap-1.5 py-0.5 px-0.5' : 'gap-2.5 py-1 px-1'
            } text-left group cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-sky-500 rounded-full`}
          >
            <span
              className={`${
                isMobile ? 'text-[10.5px] truncate' : 'text-[13px] whitespace-nowrap'
              } font-extrabold tracking-tight text-[#0C2D57] dark:text-white`}
            >
              {promptData.slimPrompt}
            </span>
            <span
              className={`inline-flex items-center gap-1 ${
                isMobile ? 'px-2 py-1 text-[10px]' : 'px-3 py-1.5 text-[11px]'
              } rounded-full bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] group-hover:from-[#1D4ED8] group-hover:to-[#1E40AF] text-white font-black shadow-sm whitespace-nowrap shrink-0 transition-all`}
            >
              <span>{promptData.slimActionLabel}</span>
              <ArrowRight className={`${isMobile ? 'w-2.5 h-2.5' : 'w-3 h-3'} shrink-0`} />
            </span>
          </button>

          {/* Optional Session Hide (NEVER shown on Homepage `/`) */}
          {canDismissHere && (
            <button
              type="button"
              data-skybird-dismiss="true"
              onClick={handleDismissForSession}
              aria-label="Hide Skybird launcher on secondary pages for this session"
              title="Hide on this page"
              className={`${
                isMobile ? 'w-5 h-5' : 'w-6 h-6'
              } rounded-full flex items-center justify-center text-[#1E4E8C]/75 hover:bg-sky-900/10 hover:text-[#0C2D57] dark:text-sky-200/80 dark:hover:bg-white/15 dark:hover:text-white transition-colors cursor-pointer shrink-0`}
            >
              <X className={isMobile ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
            </button>
          )}
        </aside>
      )}
    </div>
  );
};

export default SkybirdQuickLauncher;
