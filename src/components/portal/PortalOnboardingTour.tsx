import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  ListChecks,
  Sparkles,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import {
  buildPortalTourSteps,
  getLocalTourStorageKey,
  PORTAL_TOUR_VERSION,
  type PortalTourRole,
  shouldShowPortalTour,
} from '../../lib/portalTour';

interface PortalOnboardingTourProps {
  role: PortalTourRole;
  studentOriginType?: 'individual' | 'school' | 'parent';
  canAccessStudentBilling?: boolean;
  includeEdClub?: boolean;
  includeCodingLab?: boolean;
  deliveryMode?: string;
  isImpersonating?: boolean;
  forceOpenToken?: number;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function getRoleGuideLabel(role: PortalTourRole): string {
  if (role === 'staff') return 'Tutor Workspace Guide';
  if (role === 'school') return 'Partner School Guide';
  if (role === 'parent') return 'Family Portal Guide';
  return 'Student Portal Guide';
}

const PortalOnboardingTour: React.FC<PortalOnboardingTourProps> = ({
  role,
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

  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [showSectionIndex, setShowSectionIndex] = useState(false);
  const [showCompletionSummary, setShowCompletionSummary] = useState(false);
  const [visitedStepIds, setVisitedStepIds] = useState<string[]>([]);
  const [quickCheckSelections, setQuickCheckSelections] = useState<Record<string, number>>({});
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [cardHeight, setCardHeight] = useState(380);
  const [reducedMotion, setReducedMotion] = useState(false);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const steps = useMemo(
    () =>
      buildPortalTourSteps({
        role,
        studentOriginType,
        canAccessStudentBilling,
        includeEdClub,
        includeCodingLab,
        deliveryMode,
      }),
    [role, studentOriginType, canAccessStudentBilling, includeEdClub, includeCodingLab, deliveryMode]
  );

  const activeStep = steps[Math.min(stepIndex, Math.max(0, steps.length - 1))];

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

    const onResize = () => setIsMobile(window.innerWidth < 768);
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
    }, 600);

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
    if (stepIndex + 1 >= steps.length) {
      setShowSectionIndex(false);
      setShowCompletionSummary(true);
      void persistCompletion();
    } else {
      setStepIndex((prev) => prev + 1);
    }
  }, [showCompletionSummary, stepIndex, steps.length, handleClose, persistCompletion]);

  const handleBack = useCallback(() => {
    if (showCompletionSummary) {
      setShowCompletionSummary(false);
      return;
    }
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, [showCompletionSummary]);

  const handleJumpToStep = useCallback((idx: number) => {
    setShowCompletionSummary(false);
    setStepIndex(Math.max(0, Math.min(steps.length - 1, idx)));
    setShowSectionIndex(false);
  }, [steps.length]);

  const handlePreviewRoute = useCallback(() => {
    if (!activeStep?.routePath) return;
    navigate(activeStep.routePath);
  }, [activeStep, navigate]);

  // Measure rendered tour card height so desktop positioning never clips off-screen
  useEffect(() => {
    if (!open || isMobile) return;
    const raf = window.requestAnimationFrame(() => {
      if (cardRef.current) {
        setCardHeight(cardRef.current.getBoundingClientRect().height || 380);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, isMobile, stepIndex, showSectionIndex, showCompletionSummary, quickCheckSelections]);

  // Locate target anchor element for desktop popover positioning
  const updateTargetPosition = useCallback(() => {
    if (!open || !activeStep || isMobile || showCompletionSummary) {
      setTargetRect(null);
      return;
    }
    const el = document.querySelector(`[data-tour-id="${activeStep.targetId}"]`) as HTMLElement | null;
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
    if (rect.width === 0 && rect.height === 0) {
      setTargetRect(null);
      return;
    }
    setTargetRect({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    });
  }, [open, activeStep, isMobile, showCompletionSummary, reducedMotion]);

  useEffect(() => {
    updateTargetPosition();
    if (!open) return;
    window.addEventListener('resize', updateTargetPosition);
    window.addEventListener('scroll', updateTargetPosition, true);
    const raf = window.setTimeout(updateTargetPosition, 120);
    return () => {
      window.removeEventListener('resize', updateTargetPosition);
      window.removeEventListener('scroll', updateTargetPosition, true);
      window.clearTimeout(raf);
    };
  }, [open, stepIndex, showCompletionSummary, updateTargetPosition]);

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

  const isLastStep = stepIndex === steps.length - 1;
  const isCurrentRoute =
    Boolean(activeStep.routePath) &&
    location.pathname.replace(/\/+$/, '') === activeStep.routePath?.replace(/\/+$/, '');
  const selectedQuickCheckIndex = quickCheckSelections[activeStep.id];

  // Compute safe desktop card coordinates clamped within viewport
  const desktopCardStyle = (() => {
    if (isMobile || typeof window === 'undefined') return undefined;
    const cardW = 420;
    const measuredH = Math.min(window.innerHeight - 32, Math.max(280, cardHeight));
    const pad = 16;
    if (!targetRect || showCompletionSummary) {
      return {
        top: Math.max(pad, Math.round((window.innerHeight - measuredH) / 2)),
        left: Math.max(pad, Math.round((window.innerWidth - cardW) / 2)),
      };
    }

    const canFitRight = targetRect.left + targetRect.width + 18 + cardW <= window.innerWidth - pad;
    const canFitLeft = targetRect.left - cardW - 18 >= pad;
    const left = canFitRight
      ? targetRect.left + targetRect.width + 18
      : canFitLeft
      ? targetRect.left - cardW - 18
      : Math.max(pad, Math.round((window.innerWidth - cardW) / 2));

    const top = Math.max(
      pad,
      Math.min(window.innerHeight - measuredH - pad, targetRect.top - 12)
    );

    return { top, left };
  })();

  return (
    <div
      className="fixed inset-0 z-[70]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="portal-tour-title"
      aria-describedby="portal-tour-body"
    >
      {/* Backdrop scrim */}
      <div
        className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px]"
        onClick={handleClose}
      />

      {/* Desktop spotlight highlight ring around target element */}
      {!isMobile && !showCompletionSummary && targetRect && (
        <div
          aria-hidden="true"
          className={`fixed pointer-events-none rounded-xl ring-2 ring-[#B91C1C] ring-offset-2 ring-offset-white dark:ring-offset-slate-900 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] ${
            reducedMotion ? '' : 'transition-all duration-200'
          }`}
          style={{
            top: Math.max(4, targetRect.top - 4),
            left: Math.max(4, targetRect.left - 4),
            width: targetRect.width + 8,
            height: targetRect.height + 8,
          }}
        />
      )}

      {/* Desktop anchored popover OR mobile pinned bottom sheet */}
      <div
        ref={cardRef}
        style={isMobile ? undefined : desktopCardStyle}
        className={
          isMobile
            ? 'fixed inset-x-3 bottom-3 z-[71] max-h-[84vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#14284B] border border-slate-200 dark:border-slate-700 shadow-2xl p-5'
            : `fixed z-[71] w-[420px] max-w-[calc(100vw-32px)] max-h-[calc(100vh-32px)] overflow-y-auto rounded-2xl bg-white dark:bg-[#14284B] border border-slate-200 dark:border-slate-700 shadow-2xl p-5 sm:p-6 ${
                reducedMotion ? '' : 'transition-all duration-200'
              }`
        }
      >
        {/* Top bar */}
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
              <Compass size={14} />
              <span>
                {showCompletionSummary
                  ? `${getRoleGuideLabel(role)} • Complete`
                  : `${getRoleGuideLabel(role)} • ${stepIndex + 1} of ${steps.length}`}
              </span>
            </div>
            {!showCompletionSummary && (
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-300 uppercase tracking-wider">
                Section: {activeStep.category}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowSectionIndex((v) => !v)}
              aria-expanded={showSectionIndex}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                showSectionIndex
                  ? 'bg-[#14284B] text-white border-[#14284B] dark:bg-white dark:text-[#14284B]'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10'
              }`}
            >
              <ListChecks size={13} />
              <span>Sections</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close portal guide"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Collapsible Section Index Jumper */}
        {showSectionIndex && (
          <div className="mt-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/80 max-h-52 overflow-y-auto space-y-1">
            {steps.map((s, idx) => {
              const isActive = !showCompletionSummary && idx === stepIndex;
              const visited = visitedStepIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleJumpToStep(idx)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#B91C1C] text-white font-bold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10 font-semibold'
                  }`}
                >
                  <span className="truncate">
                    {idx + 1}. {s.title}
                  </span>
                  <span className="shrink-0 flex items-center gap-1 text-[10px] opacity-85">
                    {visited && !isActive && <Check size={12} className="text-emerald-600 dark:text-emerald-400" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {showCompletionSummary ? (
          <div className="mt-4 space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
              <Sparkles size={20} />
            </div>
            <div>
              <h2
                id="portal-tour-title"
                className="text-base sm:text-lg font-black text-[#14284B] dark:text-white tracking-tight"
              >
                You&apos;re Ready to Explore Your Portal!
              </h2>
              <p
                id="portal-tour-body"
                className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-slate-300"
              >
                You explored {visitedStepIds.length} of {steps.length} guided sections tailored for your{' '}
                {role === 'staff' ? 'tutor' : role} account. Whenever you want a quick refresher, open your top-right avatar menu and choose{' '}
                <strong className="font-bold text-[#14284B] dark:text-white">Portal Guide</strong>.
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/70 p-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              <p className="font-bold text-[#14284B] dark:text-white">Quick Tips:</p>
              <p>• Use the left sidebar to switch workspaces seamlessly.</p>
              <p>• Watch the top notification bell for grades, schedules, and approvals.</p>
              <p>• Switch between Light, Dark, or High-Contrast modes anytime in Settings.</p>
            </div>
          </div>
        ) : (
          <>
            <h2
              id="portal-tour-title"
              className="mt-3 text-base sm:text-lg font-black text-[#14284B] dark:text-white tracking-tight"
            >
              {activeStep.title}
            </h2>
            <p
              id="portal-tour-body"
              className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-slate-300"
            >
              {activeStep.body}
            </p>

            {/* Key Actions / Highlights */}
            {activeStep.highlights?.length > 0 && (
              <div className="mt-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-700/80 p-3 space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  What You Can Do Here
                </p>
                <ul className="space-y-1.5">
                  {activeStep.highlights.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 leading-snug"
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
              <div className="mt-3 rounded-xl bg-amber-50/70 dark:bg-slate-900/70 border border-amber-200/80 dark:border-slate-700 p-3 space-y-2">
                <p className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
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
                              : 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {typeof selectedQuickCheckIndex === 'number' && (
                  <p className="text-[11px] leading-snug text-slate-700 dark:text-slate-200">
                    {selectedQuickCheckIndex === activeStep.quickCheck.correctIndex ? 'Correct — ' : 'Tip — '}
                    {activeStep.quickCheck.explanation}
                  </p>
                )}
              </div>
            )}

            {/* Interactive Preview Page Navigation */}
            {activeStep.routePath && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={handlePreviewRoute}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                    isCurrentRoute
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      : 'bg-white dark:bg-slate-800 text-[#14284B] dark:text-white border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  <ExternalLink size={12} />
                  <span>{isCurrentRoute ? 'Viewing This Page' : activeStep.routeLabel || 'Preview Section'}</span>
                </button>
              </div>
            )}
          </>
        )}

        {/* Progress segments */}
        <div className="mt-4 flex items-center gap-1" aria-hidden="true">
          {steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              tabIndex={-1}
              onClick={() => handleJumpToStep(idx)}
              className={`h-1.5 flex-1 rounded-full transition-colors cursor-pointer ${
                showCompletionSummary || idx <= stepIndex
                  ? 'bg-[#B91C1C]'
                  : 'bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600'
              }`}
            />
          ))}
        </div>

        {/* Footer controls */}
        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleClose}
            className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white px-2 py-1.5 rounded-lg cursor-pointer"
          >
            {showCompletionSummary ? 'Close' : 'Skip Guide'}
          </button>

          <div className="flex items-center gap-2">
            {(stepIndex > 0 || showCompletionSummary) && (
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#14284B] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <ArrowLeft size={13} />
                Back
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
                  Start Exploring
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
  );
};

export default PortalOnboardingTour;
