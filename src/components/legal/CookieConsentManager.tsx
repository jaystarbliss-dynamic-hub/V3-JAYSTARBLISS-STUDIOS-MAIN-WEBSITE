import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { useCookieConsent } from '../../contexts/CookieConsentContext';
import { isCookieBannerSuppressedRoute } from '../../lib/legalConsent';
import { LEGAL_POLICY_VERSION } from '../../lib/legalDocuments';

/**
 * Custom Jaystarbliss geometric vector cookie illustration.
 * Uses crisp brand-aligned slate/crimson/warm-biscuit tones — never emojis.
 */
const CookieIllustration: React.FC<{ popping?: boolean; reducedMotion?: boolean }> = ({
  popping = false,
  reducedMotion = false,
}) => {
  return (
    <div className="relative w-11 h-11 shrink-0 flex items-center justify-center" aria-hidden="true">
      <motion.svg
        viewBox="0 0 48 48"
        className="w-11 h-11"
        animate={
          popping && !reducedMotion
            ? { scale: [1, 1.24, 0.88, 1.06, 0], rotate: [0, -8, 10, -4, 12], opacity: [1, 1, 1, 0.8, 0] }
            : { scale: 1, rotate: 0, opacity: 1 }
        }
        transition={{ duration: 0.42, ease: 'easeOut' }}
      >
        {/* Outer biscuit silhouette with neat bite notch */}
        <path
          d="M24 5C13.5 5 5 13.5 5 24s8.5 19 19 19 19-8.5 19-19c0-1.9-.3-3.7-.8-5.4a5.2 5.2 0 0 1-5.8-5.8c-2.6-.5-4.7-2.6-5.2-5.2C28.9 5.9 26.5 5 24 5Z"
          className="fill-[#F3D2A2] dark:fill-[#D4A36A] stroke-[#0C2340] dark:stroke-zinc-900"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Crisp interior rim highlight */}
        <circle
          cx="22"
          cy="24"
          r="13.5"
          fill="none"
          className="stroke-white/40 dark:stroke-white/15"
          strokeWidth="1.2"
          strokeDasharray="3 4"
        />
        {/* Chocolate / crimson chips */}
        <circle cx="16.5" cy="18" r="2.6" className="fill-[#0C2340] dark:fill-[#18181B]" />
        <circle cx="27.5" cy="21" r="2.2" className="fill-[#B91C1C]" />
        <circle cx="19" cy="30.5" r="2.4" className="fill-[#0C2340] dark:fill-[#18181B]" />
        <circle cx="30" cy="30" r="2.8" className="fill-[#0C2340] dark:fill-[#18181B]" />
        <circle cx="24" cy="13.5" r="1.7" className="fill-[#B91C1C]" />
      </motion.svg>

      {/* Brief radiating crumb burst on affirmative consent */}
      {popping && !reducedMotion && (
        <div className="pointer-events-none absolute inset-0">
          {[
            { x: -16, y: -14, size: 5, color: 'bg-[#B91C1C]' },
            { x: 18, y: -12, size: 4, color: 'bg-[#D4A36A]' },
            { x: -18, y: 12, size: 4, color: 'bg-[#D4A36A]' },
            { x: 16, y: 14, size: 5, color: 'bg-[#0C2340] dark:bg-zinc-200' },
            { x: 0, y: -20, size: 4, color: 'bg-[#B91C1C]' },
          ].map((crumb, idx) => (
            <motion.span
              key={idx}
              initial={{ x: 0, y: 0, scale: 0.4, opacity: 1 }}
              animate={{ x: crumb.x, y: crumb.y, scale: [0.6, 1.1, 0], opacity: [1, 1, 0] }}
              transition={{ duration: 0.38, ease: 'easeOut' }}
              style={{ width: crumb.size, height: crumb.size }}
              className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${crumb.color}`}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface PreferenceToggleRowProps {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  badgeText?: string;
  onChange?: (checked: boolean) => void;
}

const PreferenceToggleRow: React.FC<PreferenceToggleRowProps> = ({
  id,
  title,
  description,
  checked,
  disabled = false,
  badgeText,
  onChange,
}) => (
  <div className="p-4 flex items-start justify-between gap-4">
    <div className="min-w-0">
      <label
        htmlFor={id}
        className={`text-sm font-bold text-[#0C2340] dark:text-zinc-100 flex items-center gap-2 ${
          disabled ? '' : 'cursor-pointer'
        }`}
      >
        {disabled && <ShieldCheck className="w-4 h-4 text-[#B91C1C] shrink-0" />}
        <span>{title}</span>
      </label>
      <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
        {description}
      </p>
    </div>

    {disabled ? (
      <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 pt-0.5">
        {badgeText || 'Always Active'}
      </span>
    ) : (
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange?.(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#111114] ${
          checked ? 'bg-[#B91C1C]' : 'bg-slate-300 dark:bg-zinc-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    )}
  </div>
);

const CookieConsentManager: React.FC = () => {
  const location = useLocation();
  const {
    preferences,
    hasDecided,
    isModalOpen,
    openPreferences,
    closePreferences,
    acceptAll,
    rejectOptional,
    savePreferences,
  } = useCookieConsent();

  const [preferencesDraft, setPreferencesDraft] = useState(preferences.preferences);
  const [analyticsDraft, setAnalyticsDraft] = useState(preferences.analytics);
  const [marketingDraft, setMarketingDraft] = useState(preferences.marketing);
  const [isPopping, setIsPopping] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onMq);
    return () => mq.removeEventListener?.('change', onMq);
  }, []);

  useEffect(() => {
    if (isModalOpen) {
      setPreferencesDraft(preferences.preferences);
      setAnalyticsDraft(preferences.analytics);
      setMarketingDraft(preferences.marketing);
    }
  }, [isModalOpen, preferences.preferences, preferences.analytics, preferences.marketing]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreferences();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, closePreferences]);

  const triggerAffirmativePopThen = (commit: () => void) => {
    if (reducedMotion) {
      commit();
      return;
    }
    setIsPopping(true);
    window.setTimeout(() => {
      commit();
      setIsPopping(false);
    }, 420);
  };

  const handleBannerAcceptAll = () => {
    triggerAffirmativePopThen(acceptAll);
  };

  const handleModalSave = () => {
    savePreferences({
      preferences: preferencesDraft,
      analytics: analyticsDraft,
      marketing: marketingDraft,
    });
  };

  const suppressed = isCookieBannerSuppressedRoute(location.pathname);
  const showBanner = (!hasDecided || isPopping) && !isModalOpen && !suppressed;

  return (
    <>
      {/* Full-Width Bottom Cookie Consent Banner */}
      <AnimatePresence>
        {showBanner && (
          <motion.aside
            role="region"
            aria-label="Cookie and storage consent"
            initial={reducedMotion ? false : { y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: isPopping && !reducedMotion ? 0.92 : 1 }}
            exit={reducedMotion ? { opacity: 0 } : { y: 24, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.24, ease: 'easeOut' }}
            className="fixed inset-x-0 bottom-0 z-[75] border-t border-slate-200 dark:border-zinc-800 bg-white/97 dark:bg-[#111114]/97 backdrop-blur-md shadow-[0_-8px_32px_rgba(15,23,42,0.1)] dark:shadow-[0_-8px_32px_rgba(0,0,0,0.55)] print:hidden"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0 max-w-3xl">
                <CookieIllustration popping={isPopping} reducedMotion={reducedMotion} />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0C2340] dark:text-white leading-snug">
                    We respect your privacy on Jaystarbliss Studios
                  </p>
                  <p className="mt-1 text-xs sm:text-[13px] text-slate-600 dark:text-zinc-300 leading-relaxed">
                    We use strictly necessary browser storage to keep portal sign-ins and security reliable. Optional preference, analytics, and marketing storage remain off unless you choose to enable them.{' '}
                    <Link
                      to="/cookie-policy"
                      className="text-[#B91C1C] dark:text-red-400 font-semibold hover:underline"
                    >
                      Learn More
                    </Link>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isPopping}
                  onClick={openPreferences}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:text-[#0C2340] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <SlidersHorizontal size={14} />
                  <span>Manage Preferences</span>
                </button>
                <button
                  type="button"
                  disabled={isPopping}
                  onClick={rejectOptional}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#0C2340] dark:text-zinc-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Reject Optional
                </button>
                <button
                  type="button"
                  disabled={isPopping}
                  onClick={handleBannerAcceptAll}
                  className="px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
                >
                  {isPopping ? 'Preferences Saved' : 'Accept All'}
                </button>
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Cookie Preferences Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-prefs-title"
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs print:hidden"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="px-6 py-5 border-b border-slate-200 dark:border-zinc-800 flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <CookieIllustration reducedMotion={reducedMotion} />
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#B91C1C] dark:text-red-400">
                    NDPA 2023 &middot; Policy v{LEGAL_POLICY_VERSION}
                  </p>
                  <h2
                    id="cookie-prefs-title"
                    className="mt-0.5 text-lg font-extrabold text-[#0C2340] dark:text-white"
                  >
                    Cookie &amp; Storage Preferences
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={closePreferences}
                aria-label="Close cookie preferences"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-5 max-h-[65vh] overflow-y-auto space-y-4">
              <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
                Control which optional storage categories Jaystarbliss Studios may use on this browser. Strictly necessary authentication and security storage remains active so portals work reliably.
              </p>

              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 divide-y divide-slate-200 dark:divide-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50">
                <PreferenceToggleRow
                  id="cookie-cat-necessary"
                  title="Strictly Necessary"
                  description="Firebase Auth session tokens (IndexedDB), active portal security state, light/dark accessibility theme, and storing your consent record."
                  checked={true}
                  disabled={true}
                  badgeText="Always Active"
                />

                <PreferenceToggleRow
                  id="cookie-cat-preferences"
                  title="Preferences & Experience"
                  description="Remembers optional interface conveniences such as saved layout filters and non-essential portal display settings across visits."
                  checked={preferencesDraft}
                  onChange={setPreferencesDraft}
                />

                <PreferenceToggleRow
                  id="cookie-cat-analytics"
                  title="Analytics & Performance"
                  description="Helps us measure aggregate page speed and popular learning tracks so we can improve the platform without selling personal data."
                  checked={analyticsDraft}
                  onChange={setAnalyticsDraft}
                />

                <PreferenceToggleRow
                  id="cookie-cat-marketing"
                  title="Marketing & Campaign Preferences"
                  description="Remembers promotional announcement dismissals and measures enrolment campaign effectiveness when enabled."
                  checked={marketingDraft}
                  onChange={setMarketingDraft}
                />
              </div>

              <p className="text-xs text-slate-500 dark:text-zinc-500">
                Inspect full storage details in our{' '}
                <Link
                  to="/cookie-policy"
                  onClick={closePreferences}
                  className="text-[#B91C1C] dark:text-red-400 font-semibold hover:underline"
                >
                  Cookie &amp; Device Storage Policy
                </Link>{' '}
                and{' '}
                <Link
                  to="/privacy-policy"
                  onClick={closePreferences}
                  className="text-[#B91C1C] dark:text-red-400 font-semibold hover:underline"
                >
                  Privacy Policy
                </Link>
                .
              </p>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={rejectOptional}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#0C2340] dark:text-zinc-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Reject Optional
              </button>
              <button
                type="button"
                onClick={acceptAll}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#0C2340] dark:text-zinc-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Accept All
              </button>
              <button
                type="button"
                onClick={handleModalSave}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Save Preferences
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default CookieConsentManager;
