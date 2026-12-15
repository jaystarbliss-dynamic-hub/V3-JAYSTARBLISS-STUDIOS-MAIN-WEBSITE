import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  ListChecks,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import {
  type AdminTourScope,
  buildPortalTourSteps,
  computeSpotlightTooltipPosition,
  filterStepsToAvailableTargets,
  getLocalTourStorageKey,
  PORTAL_TOUR_VERSION,
  type PortalTourRole,
  shouldShowPortalTour,
  type TourRect,
} from '../../lib/portalTour';

interface PortalOnboardingTourProps {
  role: PortalTourRole;
  adminScope?: AdminTourScope;
  studentOriginType?: 'individual' | 'school' | 'parent';
  canAccessStudentBilling?: boolean;
  includeEdClub?: boolean;
  includeCodingLab?: boolean;
  deliveryMode?: string;
  isImpersonating?: boolean;
  forceOpenToken?: number;
}

function getRoleGuideLabel(role: PortalTourRole): string {
  if (role === 'admin') return 'Admin Console Guide';
  if (role === 'staff') return 'Tutor Workspace Guide';
  if (role === 'school') return 'Partner School Guide';
  if (role === 'parent') return 'Family Portal Guide';
  return 'Student Portal Guide';
}

function queryVisibleTourElement(targetId: string): HTMLElement | null {
  if (typeof document === 'undefined' || !targetId) return null;
  const matches = document.querySelectorAll(`[data-tour-id="${targetId}"]`);
  for (let i = 0; i < matches.length; i += 1) {
    const el = matches[i] as HTMLElement;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

const PortalOnboardingTour: React.FC<PortalOnboardingTourProps> = ({
  role,
  adminScope = 'SUPER_ADMIN',
  studentOriginType = 'individual',
  canAccessStudentBilling = false,
  includeEdClub = false,
  includeCodingLab = true,
  deliveryMode = '',
  isImpersonating = false,
  forceOpenToken = 0,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const maskId = useId().replace(/:/g, '');

  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [showSectionIndex, setShowSectionIndex] = useState(false);
  const [showCompletionSummary, setShowCompletionSummary] = useState(false);
  const [visitedStepIds, setVisitedStepIds] = useState<string[]>([]);
  const [quickCheckSelections, setQuickCheckSelections] = useState<Record<string, number>>({});
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() =>
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 }
  );
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [cardHeight, setCardHeight] = useState(360);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [domCheckNonce, setDomCheckNonce] = useState(0);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const isMobile = viewport.width < 768;

  const rawSteps = useMemo(
    () =>
      buildPortalTourSteps({
        role,
        adminScope,
        studentOriginType,
        canAccessStudentBilling,
        includeEdClub,
        includeCodingLab,
        deliveryMode,
      }),
    [role, adminScope, studentOriginType, canAccessStudentBilling, includeEdClub, includeCodingLab, deliveryMode]
  );

  // Dynamically filter steps to elements currently rendered on desktop; on mobile keep role steps
  // so mobile users still receive the full contextual walkthrough with spotlight where visible.
  const steps = useMemo(() => {
    if (!open || isMobile) return rawSteps;
    return filterStepsToAvailableTargets(rawSteps, (targetId) => Boolean(queryVisibleTourElement(targetId)));
  }, [rawSteps, open, isMobile, domCheckNonce]);

  const safeStepIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const activeStep = steps[safeStepIndex];

  useEffect(() => {
    if (!open || !activeStep || showCompletionSummary) return;
    setVisitedStepIds((prev) => (prev.includes(activeStep.id) ? prev : [...prev, activeStep.id]));
  }, [open, activeStep, showCompletionSummary]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onMq);

    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => {
      mq.removeEventListener?.('change', onMq);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Determine first-login visibility from users/{uid} + localStorage fallback
  useEffect(() => {
    if (isImpersonating) {
      setOpen(false);
      return;
    }
    const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
    if (!uid) return;

    let cancelled = false;
    const storageKey = getLocalTourStorageKey(uid, role);
    const localVer = (() => {
      try {
        return localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    })();

    if (localVer === PORTAL_TOUR_VERSION) {
      return;
    }

    const checkUserDoc = async () => {
      try {
        const snap = await getDoc(doc(db, 'users', uid));
        if (cancelled) return;
        const userDoc = snap.exists() ? (snap.data() as Record<string, any>) : null;
        if (
          shouldShowPortalTour({
            userDoc,
            localCompletedVersion: localVer,
            isImpersonating,
          })
        ) {
          setStepIndex(0);
          setShowCompletionSummary(false);
          setShowSectionIndex(false);
          setDomCheckNonce((n) => n + 1);
          setOpen(true);
        } else if (userDoc?.portalTourVersion === PORTAL_TOUR_VERSION) {
          try {
            localStorage.setItem(storageKey, PORTAL_TOUR_VERSION);
          } catch {
            // ignore storage errors
          }
        }
      } catch {
        // Silent fallback: don't block portal rendering on network hiccup
      }
    };

    const timer = window.setTimeout(() => {
      void checkUserDoc();
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [role, isImpersonating]);

  // Allow explicit replay from profile menu or header trigger
  useEffect(() => {
    if (forceOpenToken > 0 && !isImpersonating) {
      setStepIndex(0);
      setShowCompletionSummary(false);
      setShowSectionIndex(false);
      setDomCheckNonce((n) => n + 1);
      setOpen(true);
    }
  }, [forceOpenToken, isImpersonating]);

  const persistCompletion = useCallback(async () => {
    const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
    if (!uid) return;
    const storageKey = getLocalTourStorageKey(uid, role);
    try {
      localStorage.setItem(storageKey, PORTAL_TOUR_VERSION);
    } catch {
      // ignore storage errors
    }
    try {
      await setDoc(
        doc(db, 'users', uid),
        {
          portalTourVersion: PORTAL_TOUR_VERSION,
          portalTourCompletedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // localStorage already recorded completion so user isn't re-prompted
    }
  }, [role]);

  const handleClose = useCallback(() => {
    setOpen(false);
    setShowCompletionSummary(false);
    setShowSectionIndex(false);
    void persistCompletion();
  }, [persistCompletion]);

  const handleNext = useCallback(() => {
    if (showCompletionSummary) {
      handleClose();
      return;
    }
    if (safeStepIndex + 1 >= steps.length) {
      setShowSectionIndex(false);
      setShowCompletionSummary(true);
      void persistCompletion();
    } else {
      setStepIndex((prev) => Math.min(steps.length - 1, prev + 1));
    }
  }, [showCompletionSummary, safeStepIndex, steps.length, handleClose, persistCompletion]);

  const handleBack = useCallback(() => {
    if (showCompletionSummary) {
      setShowCompletionSummary(false);
      return;
    }
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, [showCompletionSummary]);

  const handleJumpToStep = useCallback(
    (idx: number) => {
      setShowCompletionSummary(false);
      setStepIndex(Math.max(0, Math.min(steps.length - 1, idx)));
      setShowSectionIndex(false);
    },
    [steps.length]
  );

  const handlePreviewRoute = useCallback(() => {
    if (!activeStep?.routePath) return;
    navigate(activeStep.routePath);
  }, [activeStep, navigate]);

  // Measure rendered tour card height so desktop positioning never clips off-screen
  useEffect(() => {
    if (!open || isMobile) return;
    const raf = window.requestAnimationFrame(() => {
      if (cardRef.current) {
        setCardHeight(cardRef.current.getBoundingClientRect().height || 360);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, isMobile, safeStepIndex, showSectionIndex, showCompletionSummary, quickCheckSelections]);

  // Locate live target element on desktop & mobile (whenever visible in the viewport)
  const updateTargetPosition = useCallback(() => {
    if (!open || !activeStep || showCompletionSummary) {
      setTargetRect(null);
      return;
    }
    const el = queryVisibleTourElement(activeStep.targetId);
    if (!el) {
      setTargetRect(null);
      return;
    }
    el.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      setTargetRect(null);
      return;
    }
    setTargetRect({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    });
  }, [open, activeStep, showCompletionSummary, reducedMotion]);

  useEffect(() => {
    updateTargetPosition();
    if (!open) return;
    window.addEventListener('resize', updateTargetPosition);
    window.addEventListener('scroll', updateTargetPosition, true);
    const raf = window.setTimeout(updateTargetPosition, 130);
    return () => {
      window.removeEventListener('resize', updateTargetPosition);
      window.removeEventListener('scroll', updateTargetPosition, true);
      window.clearTimeout(raf);
    };
  }, [open, safeStepIndex, showCompletionSummary, updateTargetPosition]);

  // Keyboard navigation + initial focus
  useEffect(() => {
    if (!open) return;
    primaryBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose, handleNext, handleBack]);

  if (!open || !activeStep) return null;

  const isLastStep = safeStepIndex === steps.length - 1;
  const isCurrentRoute =
    Boolean(activeStep.routePath) &&
    location.pathname.replace(/\/+$/, '') === activeStep.routePath?.replace(/\/+$/, '');
  const selectedQuickCheckIndex = quickCheckSelections[activeStep.id];

  const spotlightPad = 6;
  const spotlightBox =
    !showCompletionSummary && targetRect
      ? {
          x: Math.max(4, targetRect.left - spotlightPad),
          y: Math.max(4, targetRect.top - spotlightPad),
          width: targetRect.width + spotlightPad * 2,
          height: targetRect.height + spotlightPad * 2,
        }
      : null;

  const tooltipPos = !isMobile
    ? computeSpotlightTooltipPosition({
        targetRect: showCompletionSummary ? null : targetRect,
        cardWidth: 400,
        cardHeight,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        padding: 16,
        gap: 18,
      })
    : null;

  return (
    <div
      className="fixed inset-0 z-[72] print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="portal-tour-title"
      aria-describedby="portal-tour-body"
    >
      {/* True SVG Spotlight Cutout Overlay — leaves the highlighted UI element 100% sharp */}
      <svg
        className="fixed inset-0 w-full h-full cursor-pointer"
        aria-hidden="true"
        onClick={handleClose}
      >
        <defs>
          <mask id={`tour-spotlight-${maskId}`}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spotlightBox && (
              <rect
                x={spotlightBox.x}
                y={spotlightBox.y}
                width={spotlightBox.width}
                height={spotlightBox.height}
                rx="12"
                ry="12"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(12, 35, 64, 0.62)"
          mask={`url(#tour-spotlight-${maskId})`}
        />
      </svg>

      {/* Crisp Brand Crimson Highlight Ring around Spotlight Target */}
      {spotlightBox && (
        <div
          aria-hidden="true"
          className={`fixed pointer-events-none rounded-xl border-2 border-[#B91C1C] shadow-[0_0_0_4px_rgba(185,28,28,0.18)] ${
            reducedMotion ? '' : 'transition-all duration-200 ease-out'
          }`}
          style={{
            top: spotlightBox.y,
            left: spotlightBox.x,
            width: spotlightBox.width,
            height: spotlightBox.height,
          }}
        />
      )}

      {/* Anchored Popover Card (Desktop) OR Sleek Bottom Sheet (Mobile) */}
      <div
        ref={cardRef}
        style={
          !isMobile && tooltipPos
            ? { top: tooltipPos.top, left: tooltipPos.left }
            : undefined
        }
        className={
          isMobile
            ? 'fixed inset-x-3 bottom-3 z-[73] max-h-[82vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-5'
            : `fixed z-[73] w-[400px] max-w-[calc(100vw-32px)] max-h-[calc(100vh-32px)] overflow-visible rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl ${
                reducedMotion ? '' : 'transition-all duration-200 ease-out'
              }`
        }
      >
        {/* Directional Pointer Arrow on Desktop */}
        {!isMobile && tooltipPos && tooltipPos.placement === 'right' && (
          <span
            aria-hidden="true"
            style={{ top: tooltipPos.arrowOffset - 7 }}
            className="absolute -left-[7px] w-3.5 h-3.5 rotate-45 bg-white dark:bg-[#111114] border-l border-b border-slate-200 dark:border-zinc-800"
          />
        )}
        {!isMobile && tooltipPos && tooltipPos.placement === 'left' && (
          <span
            aria-hidden="true"
            style={{ top: tooltipPos.arrowOffset - 7 }}
            className="absolute -right-[7px] w-3.5 h-3.5 rotate-45 bg-white dark:bg-[#111114] border-r border-t border-slate-200 dark:border-zinc-800"
          />
        )}
        {!isMobile && tooltipPos && tooltipPos.placement === 'bottom' && (
          <span
            aria-hidden="true"
            style={{ left: tooltipPos.arrowOffset - 7 }}
            className="absolute -top-[7px] w-3.5 h-3.5 rotate-45 bg-white dark:bg-[#111114] border-l border-t border-slate-200 dark:border-zinc-800"
          />
        )}
        {!isMobile && tooltipPos && tooltipPos.placement === 'top' && (
          <span
            aria-hidden="true"
            style={{ left: tooltipPos.arrowOffset - 7 }}
            className="absolute -bottom-[7px] w-3.5 h-3.5 rotate-45 bg-white dark:bg-[#111114] border-r border-b border-slate-200 dark:border-zinc-800"
          />
        )}

        <div className={isMobile ? '' : 'max-h-[calc(100vh-34px)] overflow-y-auto p-5 sm:p-6'}>
          {/* Header Row */}
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                <Compass size={14} className="shrink-0" />
                <span className="truncate">
                  {showCompletionSummary
                    ? `${getRoleGuideLabel(role)} · Complete`
                    : `Step ${safeStepIndex + 1} of ${steps.length} · ${activeStep.category}`}
                </span>
              </div>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                {getRoleGuideLabel(role)}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowSectionIndex((v) => !v)}
                aria-expanded={showSectionIndex}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  showSectionIndex
                    ? 'bg-[#0C2340] text-white border-[#0C2340] dark:bg-white dark:text-[#0C2340]'
                    : 'border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
                }`}
              >
                <ListChecks size={13} />
                <span>Steps</span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close portal guide"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Collapsible Step Jumper */}
          {showSectionIndex && (
            <div className="mt-3 p-2 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 max-h-48 overflow-y-auto space-y-1">
              {steps.map((s, idx) => {
                const isActive = !showCompletionSummary && idx === safeStepIndex;
                const visited = visitedStepIds.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleJumpToStep(idx)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#B91C1C] text-white font-bold'
                        : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-200/70 dark:hover:bg-zinc-800 font-semibold'
                    }`}
                  >
                    <span className="truncate">
                      {idx + 1}. {s.title}
                    </span>
                    {visited && !isActive && (
                      <Check size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {showCompletionSummary ? (
            <div className="mt-4 space-y-3.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <CheckCircle2 size={20} />
              </div>
              <div>
                <h2
                  id="portal-tour-title"
                  className="text-base sm:text-lg font-extrabold text-[#0C2340] dark:text-white tracking-tight"
                >
                  You&apos;re All Set
                </h2>
                <p
                  id="portal-tour-body"
                  className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-zinc-300"
                >
                  You reviewed {visitedStepIds.length} of {steps.length} guided highlights tailored to your workspace. Open your top-right avatar menu anytime and select{' '}
                  <strong className="font-bold text-[#0C2340] dark:text-white">Portal Guide</strong> to replay this walkthrough.
                </p>
              </div>
            </div>
          ) : (
            <>
              <h2
                id="portal-tour-title"
                className="mt-3 text-base sm:text-lg font-extrabold text-[#0C2340] dark:text-white tracking-tight leading-snug"
              >
                {activeStep.title}
              </h2>
              <p
                id="portal-tour-body"
                className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-zinc-300"
              >
                {activeStep.body}
              </p>

              {/* Key Actions */}
              {activeStep.highlights?.length > 0 && (
                <div className="mt-3 rounded-xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200/80 dark:border-zinc-800 p-3 space-y-1.5">
                  <ul className="space-y-1.5">
                    {activeStep.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-xs text-slate-700 dark:text-zinc-200 leading-snug"
                      >
                        <CheckCircle2 size={13} className="text-[#B91C1C] dark:text-red-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Optional Interactive Quick Check */}
              {activeStep.quickCheck && (
                <div className="mt-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-3 space-y-2">
                  <p className="text-[11px] font-bold text-[#0C2340] dark:text-zinc-100">
                    Quick Check: {activeStep.quickCheck.prompt}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {activeStep.quickCheck.options.map((opt, idx) => {
                      const isPicked = selectedQuickCheckIndex === idx;
                      const isCorrect = idx === activeStep.quickCheck?.correctIndex;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setQuickCheckSelections((prev) => ({
                              ...prev,
                              [activeStep.id]: idx,
                            }))
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            isPicked
                              ? isCorrect
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-[#B91C1C] text-white border-[#B91C1C]'
                              : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700 hover:border-slate-400'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                  {typeof selectedQuickCheckIndex === 'number' && (
                    <p className="text-[11px] leading-snug text-slate-700 dark:text-zinc-300">
                      {selectedQuickCheckIndex === activeStep.quickCheck.correctIndex ? 'Correct — ' : 'Tip — '}
                      {activeStep.quickCheck.explanation}
                    </p>
                  )}
                </div>
              )}

              {/* Direct Route Preview Button */}
              {activeStep.routePath && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={handlePreviewRoute}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      isCurrentRoute
                        ? 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-700'
                        : 'bg-white dark:bg-zinc-900 text-[#0C2340] dark:text-white border-slate-300 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <ExternalLink size={12} />
                    <span>{isCurrentRoute ? 'Viewing This Section' : activeStep.routeLabel || 'Open Section'}</span>
                  </button>
                </div>
              )}
            </>
          )}

          {/* Segmented Progress Bar */}
          <div className="mt-4 flex items-center gap-1" aria-hidden="true">
            {steps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                tabIndex={-1}
                onClick={() => handleJumpToStep(idx)}
                className={`h-1.5 flex-1 rounded-full transition-colors cursor-pointer ${
                  showCompletionSummary || idx <= safeStepIndex
                    ? 'bg-[#B91C1C]'
                    : 'bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700'
                }`}
              />
            ))}
          </div>

          {/* Footer Navigation Controls */}
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white px-2 py-1.5 rounded-lg cursor-pointer"
            >
              {showCompletionSummary ? 'Close' : 'Skip Guide'}
            </button>

            <div className="flex items-center gap-2">
              {(safeStepIndex > 0 || showCompletionSummary) && (
                <button
                  type="button"
                  onClick={handleBack}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-[#0C2340] dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={13} />
                  Previous
                </button>
              )}
              <button
                ref={primaryBtnRef}
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
              >
                {showCompletionSummary ? (
                  <>
                    <CheckCircle2 size={14} />
                    Done
                  </>
                ) : isLastStep ? (
                  <>
                    <CheckCircle2 size={14} />
                    Finish Guide
                  </>
                ) : (
                  <>
                    Next
                    <ArrowRight size={13} />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PortalOnboardingTour;
