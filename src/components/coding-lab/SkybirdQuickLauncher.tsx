import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, Pin, PinOff, X } from 'lucide-react';
import { auth } from '../../lib/firebase';
import { savePortalReturnDestination } from '../../lib/sharing';
import { ALL_BUILTIN_CODING_LAB_LEVELS } from '../../../api/_lib/coding-lab-game/curriculum';
import { SkybirdMascot, type SkybirdMood } from './SkybirdMascot';
import {
  clampDraggingPosition,
  evaluateSkybirdRouteEligibility,
  resolveSkybirdLauncherAction,
  resolveSnappedLauncherGeometry,
  type LauncherEdge,
  type SkybirdSavedPosition,
} from '../../services/skybirdLauncherCore';
import {
  collectLauncherObstacleRects,
  fetchSkybirdLauncherProgressSnapshot,
  hasSkybirdAutoExpandedThisSession,
  loadRemoteSkybirdPosition,
  markSkybirdAutoExpandedThisSession,
  persistSkybirdPosition,
  readSkybirdDismissedForSession,
  resolveInitialSkybirdPosition,
  writeSkybirdDismissedForSession,
  type SkybirdProgressSnapshot,
} from '../../services/skybirdLauncherService';

const ICON_SIZE_DESKTOP = 58;
const ICON_SIZE_MOBILE = 52;
const AUTO_EXPAND_DELAY_MS = 2000;
const AUTO_COLLAPSE_DELAY_MS = 4000;
const DRAG_THRESHOLD_PX = 6;

function readSafeAreaInsets() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const style = window.getComputedStyle(document.documentElement);
  const parsePx = (prop: string) => {
    const val = parseFloat(style.getPropertyValue(prop) || '0');
    return Number.isFinite(val) ? val : 0;
  };
  return {
    top: parsePx('--sat'),
    right: parsePx('--sar'),
    bottom: parsePx('--sab'),
    left: parsePx('--sal'),
  };
}

function detectPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const SkybirdQuickLauncher: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [authUser, setAuthUser] = useState<{
    uid: string | null;
    isAuthenticated: boolean;
    role: string | null;
  }>(() => ({
    uid: auth.currentUser?.uid || null,
    isAuthenticated: Boolean(auth.currentUser),
    role: typeof window !== 'undefined' ? window.sessionStorage.getItem('userRole') : null,
  }));

  const [progressSnapshot, setProgressSnapshot] = useState<SkybirdProgressSnapshot>({
    completedLevelIds: [],
    unlockedWorlds: [1],
    activeSession: null,
    allLevels: ALL_BUILTIN_CODING_LAB_LEVELS,
  });

  const [dismissedForSession, setDismissedForSession] = useState<boolean>(() =>
    readSkybirdDismissedForSession()
  );
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [isPinned, setIsPinned] = useState<boolean>(false);
  const [manuallyClosed, setManuallyClosed] = useState<boolean>(false);
  const [isHovered, setIsHovered] = useState<boolean>(false);
  const [isFocusWithin, setIsFocusWithin] = useState<boolean>(false);
  const [mascotMood, setMascotMood] = useState<SkybirdMood>('idle');
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => detectPrefersReducedMotion());

  const [codingLabActiveAttr, setCodingLabActiveAttr] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.body?.dataset?.codingLabActive === '1' : false
  );

  const [viewport, setViewport] = useState<{ width: number; height: number }>(() =>
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 }
  );

  const iconSize = viewport.width < 640 ? ICON_SIZE_MOBILE : ICON_SIZE_DESKTOP;

  const [savedPosition, setSavedPosition] = useState<SkybirdSavedPosition>(() =>
    resolveInitialSkybirdPosition(auth.currentUser?.uid || null)
  );

  // Live coordinates used smoothly during active drag; otherwise derived strictly from geometry resolver.
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);
  const autoCollapseTimerRef = useRef<number | null>(null);
  const moodResetTimerRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);

  const dragMetaRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startElX: number;
    startElY: number;
    moved: boolean;
    latestX: number;
    latestY: number;
  } | null>(null);

  const eligibility = useMemo(
    () =>
      evaluateSkybirdRouteEligibility({
        pathname: location.pathname,
        codingLabActive: codingLabActiveAttr,
      }),
    [location.pathname, codingLabActiveAttr]
  );

  const shouldRender = eligibility.eligible && !dismissedForSession;

  // Listen to prefers-reduced-motion live changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Listen to Firebase Auth state changes cleanly
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      const uid = user?.uid || null;
      const role = typeof window !== 'undefined' ? window.sessionStorage.getItem('userRole') : null;
      setAuthUser({
        uid,
        isAuthenticated: Boolean(user),
        role,
      });
      setSavedPosition(resolveInitialSkybirdPosition(uid));
      if (uid) {
        void loadRemoteSkybirdPosition(uid).then((remote) => {
          if (remote) {
            setSavedPosition((prev) => {
              const prevMs = new Date(prev.updatedAt).getTime();
              const remMs = new Date(remote.updatedAt).getTime();
              return Number.isFinite(remMs) && (!Number.isFinite(prevMs) || remMs >= prevMs)
                ? remote
                : prev;
            });
          }
        });
      }
    });
    return () => unsub();
  }, []);

  // Refresh genuine progression & unfinished resumable session whenever eligibility activates or route updates
  useEffect(() => {
    if (!shouldRender) return;
    let active = true;
    const scopeUid = authUser.uid || 'guest_trial';
    void fetchSkybirdLauncherProgressSnapshot(scopeUid).then((snap) => {
      if (active) setProgressSnapshot(snap);
    });
    return () => {
      active = false;
    };
  }, [shouldRender, authUser.uid, location.pathname]);

  // Watch body attribute (`data-coding-lab-active`) cleanly without subtree overhead
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncDomGuards = () => {
      const activeAttr = document.body?.dataset?.codingLabActive === '1';
      setCodingLabActiveAttr(activeAttr);
    };
    syncDomGuards();
    const observer = new MutationObserver(syncDomGuards);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-coding-lab-active'],
    });
    return () => observer.disconnect();
  }, []);

  // Keep viewport metrics synced cleanly with requestAnimationFrame throttle on resize/orientationchange
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;
    const syncSize = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        setViewport({ width: window.innerWidth, height: window.innerHeight });
        rafId = null;
      });
    };
    window.addEventListener('resize', syncSize, { passive: true });
    window.addEventListener('orientationchange', syncSize, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
      window.removeEventListener('orientationchange', syncSize);
    };
  }, []);

  const geometry = useMemo(() => {
    const obstacles = shouldRender ? collectLauncherObstacleRects() : [];
    return resolveSnappedLauncherGeometry({
      savedPosition,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      iconSize,
      edgeMargin: viewport.width < 640 ? 12 : 16,
      topSafeMargin: viewport.width < 640 ? 74 : 84,
      bottomSafeMargin: 18,
      safeInsets: readSafeAreaInsets(),
      forbiddenRects: obstacles,
    });
  }, [savedPosition, viewport.width, viewport.height, iconSize, shouldRender]);

  const currentX = dragCoords ? dragCoords.x : geometry.x;
  const currentY = dragCoords ? dragCoords.y : geometry.y;
  const activeEdge: LauncherEdge = dragCoords
    ? dragCoords.x + iconSize / 2 < viewport.width / 2
      ? 'left'
      : 'right'
    : geometry.edge;
  const panelSide = activeEdge === 'right' ? 'left' : 'right';

  const actionState = useMemo(
    () =>
      resolveSkybirdLauncherAction({
        uid: authUser.uid,
        isAuthenticated: authUser.isAuthenticated,
        userRole: authUser.role,
        allLevels: progressSnapshot.allLevels,
        completedLevelIds: progressSnapshot.completedLevelIds,
        unlockedWorlds: progressSnapshot.unlockedWorlds,
        activeSession: progressSnapshot.activeSession,
      }),
    [authUser, progressSnapshot]
  );

  const clearTimers = useCallback(() => {
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }
  }, []);

  // Cleanup all timers cleanly on unmount or when route becomes ineligible
  useEffect(() => {
    if (!shouldRender) {
      clearTimers();
      setIsExpanded(false);
    }
    return () => clearTimers();
  }, [shouldRender, clearTimers]);

  // Brief excited reaction helper
  const triggerExcitedReaction = useCallback(
    (durationMs: number = 1400) => {
      if (reducedMotion) return;
      setMascotMood('excited');
      if (moodResetTimerRef.current !== null) {
        window.clearTimeout(moodResetTimerRef.current);
      }
      moodResetTimerRef.current = window.setTimeout(() => {
        setMascotMood('idle');
        moodResetTimerRef.current = null;
      }, durationMs);
    },
    [reducedMotion]
  );

  useEffect(() => {
    return () => {
      if (moodResetTimerRef.current !== null) {
        window.clearTimeout(moodResetTimerRef.current);
      }
    };
  }, []);

  // Auto-expand once on initial landing if not manually closed or previously shown this session
  useEffect(() => {
    if (!shouldRender || manuallyClosed || hasSkybirdAutoExpandedThisSession()) return;
    if (isExpanded) return;

    autoExpandTimerRef.current = window.setTimeout(() => {
      markSkybirdAutoExpandedThisSession();
      setIsExpanded(true);
      autoExpandTimerRef.current = null;
    }, AUTO_EXPAND_DELAY_MS);

    return () => {
      if (autoExpandTimerRef.current !== null) {
        window.clearTimeout(autoExpandTimerRef.current);
        autoExpandTimerRef.current = null;
      }
    };
  }, [shouldRender, manuallyClosed, isExpanded]);

  // Auto-collapse ~4 seconds after expansion; pauses/resets cleanly while hovered, focused, dragged, or pinned
  useEffect(() => {
    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }

    if (!shouldRender || !isExpanded || isPinned || isHovered || isFocusWithin || isDragging) {
      return;
    }

    autoCollapseTimerRef.current = window.setTimeout(() => {
      setIsExpanded(false);
      autoCollapseTimerRef.current = null;
    }, AUTO_COLLAPSE_DELAY_MS);

    return () => {
      if (autoCollapseTimerRef.current !== null) {
        window.clearTimeout(autoCollapseTimerRef.current);
        autoCollapseTimerRef.current = null;
      }
    };
  }, [shouldRender, isExpanded, isPinned, isHovered, isFocusWithin, isDragging]);

  // Escape collapses the panel cleanly
  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
        setIsPinned(false);
        setManuallyClosed(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded]);

  const handleManualCollapse = useCallback(() => {
    setIsExpanded(false);
    setIsPinned(false);
    setManuallyClosed(true);
    markSkybirdAutoExpandedThisSession();
  }, []);

  const handleDismissForSession = useCallback(() => {
    clearTimers();
    setIsExpanded(false);
    setIsPinned(false);
    setDismissedForSession(true);
    writeSkybirdDismissedForSession(true);
  }, [clearTimers]);

  const handlePrimaryAction = useCallback(() => {
    setIsExpanded(false);
    setIsPinned(false);
    markSkybirdAutoExpandedThisSession();
    if (actionState.requiresAuth) {
      savePortalReturnDestination('/coding-lab');
    }
    navigate(actionState.targetUrl);
  }, [actionState, navigate]);

  const handleToggleIconClick = useCallback(() => {
    markSkybirdAutoExpandedThisSession();
    if (isExpanded) {
      handleManualCollapse();
    } else {
      setManuallyClosed(false);
      setIsExpanded(true);
      triggerExcitedReaction(1600);
    }
  }, [isExpanded, handleManualCollapse, triggerExcitedReaction]);

  // Smooth unified Mouse/Touch/Pen drag system with edge snapping
  const finalizeDrag = useCallback(
    (finalX: number, finalY: number, wasDrag: boolean) => {
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      dragMetaRef.current = null;
      setIsDragging(false);
      setDragCoords(null);

      if (!wasDrag) {
        handleToggleIconClick();
        return;
      }

      const obstacles = collectLauncherObstacleRects();
      const snapped = resolveSnappedLauncherGeometry({
        x: finalX,
        y: finalY,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        iconSize,
        edgeMargin: window.innerWidth < 640 ? 12 : 16,
        topSafeMargin: window.innerWidth < 640 ? 74 : 84,
        bottomSafeMargin: 18,
        safeInsets: readSafeAreaInsets(),
        forbiddenRects: obstacles,
      });

      const nextSaved: SkybirdSavedPosition = {
        edge: snapped.edge,
        yRatio: snapped.yRatio,
        updatedAt: new Date().toISOString(),
      };
      setSavedPosition(nextSaved);
      void persistSkybirdPosition(nextSaved, authUser.uid);
    },
    [authUser.uid, handleToggleIconClick, iconSize]
  );

  const handlePointerDownTrigger = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      // Only ignore clicks originating from explicit action/close buttons inside card
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-skybird-no-drag="true"]')) return;

      e.stopPropagation();

      const meta = {
        active: true,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startElX: currentX,
        startElY: currentY,
        moved: false,
        latestX: currentX,
        latestY: currentY,
      };
      dragMetaRef.current = meta;

      const onPointerMove = (ev: PointerEvent) => {
        const cur = dragMetaRef.current;
        if (!cur || !cur.active || ev.pointerId !== cur.pointerId) return;

        const dx = ev.clientX - cur.startClientX;
        const dy = ev.clientY - cur.startClientY;
        if (!cur.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
          return;
        }
        cur.moved = true;
        setIsDragging(true);

        const clamped = clampDraggingPosition({
          x: cur.startElX + dx,
          y: cur.startElY + dy,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          iconSize,
          margin: 8,
          safeInsets: readSafeAreaInsets(),
        });
        cur.latestX = clamped.x;
        cur.latestY = clamped.y;

        if (dragRafRef.current === null) {
          dragRafRef.current = window.requestAnimationFrame(() => {
            dragRafRef.current = null;
            if (dragMetaRef.current?.active) {
              setDragCoords({
                x: dragMetaRef.current.latestX,
                y: dragMetaRef.current.latestY,
              });
            }
          });
        }
      };

      const cleanupListeners = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
      };

      const onPointerEnd = (ev: PointerEvent) => {
        const cur = dragMetaRef.current;
        if (!cur || ev.pointerId !== cur.pointerId) return;
        cleanupListeners();
        finalizeDrag(cur.latestX, cur.latestY, cur.moved);
      };

      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerEnd, { passive: true });
      window.addEventListener('pointercancel', onPointerEnd, { passive: true });
    },
    [currentX, currentY, finalizeDrag, iconSize]
  );

  // Compute safe expanded card anchoring strictly inside viewport bounds
  const isCompactMobile = viewport.width < 480;
  const panelWidth = isCompactMobile ? Math.min(308, Math.max(256, viewport.width - 24)) : 300;
  const approxPanelHeight = 224;
  const safeTopLimit = viewport.width < 640 ? 70 : 80;
  const safeBottomLimit = viewport.height - 16;

  // Keep panel top aligned softly near Skybird without clipping off top or bottom of screen
  const panelTop = Math.round(
    Math.min(
      Math.max(safeTopLimit, currentY + iconSize - approxPanelHeight),
      Math.max(safeTopLimit, safeBottomLimit - approxPanelHeight)
    )
  );

  // Desktop/Tablet opens inward horizontally beside Skybird; tiny mobile docks cleanly above/inward from the snapped edge
  const panelLeft = isCompactMobile
    ? activeEdge === 'right'
      ? Math.max(12, viewport.width - panelWidth - 12)
      : 12
    : panelSide === 'left'
      ? Math.max(12, currentX - panelWidth - 12)
      : Math.min(viewport.width - panelWidth - 12, currentX + iconSize + 12);

  if (!shouldRender) {
    return null;
  }

  return (
    <div
      ref={rootRef}
      data-skybird-quick-launcher="true"
      className="fixed inset-0 pointer-events-none z-[38] print:hidden"
      onMouseEnter={() => {
        setIsHovered(true);
        if (!reducedMotion && !isExpanded) setMascotMood('happy');
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        setMascotMood('idle');
      }}
      onFocusCapture={() => setIsFocusWithin(true)}
      onBlurCapture={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) {
          setIsFocusWithin(false);
        }
      }}
    >
      {/* Expanded Companion Invitation Panel */}
      {isExpanded && !isDragging && (
        <aside
          role="complementary"
          aria-label="Skybird Quick Launcher"
          className="fixed pointer-events-auto rounded-2xl border border-sky-200/85 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 shadow-[0_18px_46px_-14px_rgba(14,165,233,0.28)] dark:shadow-[0_20px_50px_-14px_rgba(2,6,23,0.75)] backdrop-blur-xl overflow-hidden"
          style={{
            left: `${panelLeft}px`,
            top: `${panelTop}px`,
            width: `${panelWidth}px`,
            transformOrigin: activeEdge === 'right' ? 'right bottom' : 'left bottom',
            transition: reducedMotion
              ? 'opacity 140ms ease'
              : 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* Subtle top sky accent hairline */}
          <div className="h-1 w-full bg-gradient-to-r from-sky-400 via-cyan-400 to-amber-400" />

          {/* Companion Header & Controls */}
          <div
            onPointerDown={handlePointerDownTrigger}
            className="flex items-center justify-between gap-2 px-4 pt-3 pb-1.5 cursor-grab active:cursor-grabbing touch-none"
          >
            <button
              type="button"
              data-skybird-no-drag="true"
              onClick={() => triggerExcitedReaction(1400)}
              className="flex items-center gap-2.5 text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 cursor-pointer"
              aria-label="Say hi to Skybird"
            >
              <span className="flex items-center justify-center w-10 h-10 rounded-xl bg-gradient-to-br from-sky-50 to-cyan-100/90 dark:from-sky-950/70 dark:to-slate-800 border border-sky-200/70 dark:border-sky-800/60 shrink-0">
                <SkybirdMascot
                  size={36}
                  mood={mascotMood}
                  reducedMotion={reducedMotion}
                  facing={activeEdge === 'right' ? 'left' : 'right'}
                />
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                  Skybird
                </span>
                <span className="block text-[11px] font-medium text-sky-700 dark:text-sky-300 leading-tight mt-0.5">
                  Jaystarbliss Coding Lab
                </span>
              </span>
            </button>

            <div className="flex items-center gap-1 shrink-0" data-skybird-no-drag="true">
              <button
                type="button"
                onClick={() => setIsPinned((prev) => !prev)}
                title={isPinned ? 'Unpin panel' : 'Keep panel open'}
                aria-label={isPinned ? 'Unpin panel' : 'Keep panel open'}
                aria-pressed={isPinned}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                  isPinned
                    ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300'
                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
              </button>

              <button
                type="button"
                onClick={handleManualCollapse}
                title="Collapse Skybird"
                aria-label="Collapse Skybird panel"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                {activeEdge === 'right' ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
              </button>

              <button
                type="button"
                onClick={handleDismissForSession}
                title="Hide for this session"
                aria-label="Hide Skybird for this session"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Prompt Message + Single Primary Action */}
          <div className="px-4 pt-1 pb-3.5 space-y-3">
            <div>
              <h3 className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
                {actionState.headline}
              </h3>
              <p className="mt-1 text-[12.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {actionState.supportingLine}
              </p>
            </div>

            <button
              type="button"
              onClick={handlePrimaryAction}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white px-4 py-2.5 text-[13px] font-semibold shadow-sm shadow-sky-600/20 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              <span>{actionState.ctaLabel}</span>
              <ArrowRight size={15} />
            </button>

            <p className="text-[10.5px] text-slate-400 dark:text-slate-500 leading-tight">
              {isPinned
                ? 'Pinned open until you collapse or navigate.'
                : 'Tucks back neatly into Skybird when idle.'}
            </p>
          </div>
        </aside>
      )}

      {/* Collapsed Draggable Circular Skybird Companion Button */}
      <div
        style={{
          transform: `translate3d(${currentX}px, ${currentY}px, 0)`,
          width: `${iconSize}px`,
          height: `${iconSize}px`,
          transition: isDragging
            ? 'none'
            : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="fixed top-0 left-0 pointer-events-auto touch-none select-none"
      >
        {/* Subtle non-distracting outer pulse */}
        {!reducedMotion && !isExpanded && !isDragging && (
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-sky-400/25 dark:bg-sky-400/20 animate-ping"
            style={{ animationDuration: '4.2s' }}
          />
        )}

        <button
          type="button"
          onPointerDown={handlePointerDownTrigger}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleToggleIconClick();
            }
          }}
          aria-label={
            isExpanded
              ? 'Collapse Skybird Coding Lab companion'
              : `Open Skybird Quick Launcher — ${actionState.ctaLabel}`
          }
          aria-expanded={isExpanded}
          title={
            isDragging
              ? 'Drop to snap Skybird to side'
              : isExpanded
                ? 'Collapse Skybird'
                : 'Skybird · Coding Lab Quick Launcher'
          }
          className={`relative flex items-center justify-center w-full h-full rounded-full border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 ${
            isDragging
              ? 'cursor-grabbing scale-105 border-sky-400 bg-white dark:bg-slate-800 shadow-[0_14px_30px_rgba(14,165,233,0.38)]'
              : isExpanded
                ? 'cursor-pointer border-sky-400 bg-sky-50/95 dark:bg-slate-800 shadow-[0_10px_26px_rgba(14,165,233,0.28)]'
                : 'cursor-grab hover:scale-[1.06] border-sky-200/90 dark:border-sky-700/80 bg-white/95 dark:bg-slate-900/95 shadow-[0_10px_28px_-6px_rgba(14,165,233,0.32)] dark:shadow-[0_12px_28px_-6px_rgba(2,6,23,0.75)] backdrop-blur-md'
          }`}
        >
          <SkybirdMascot
            size={Math.round(iconSize * 0.8)}
            mood={isDragging ? 'excited' : mascotMood}
            reducedMotion={reducedMotion}
            facing={activeEdge === 'right' ? 'left' : 'right'}
          />
        </button>
      </div>
    </div>
  );
};

export default SkybirdQuickLauncher;
