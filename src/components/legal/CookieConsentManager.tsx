import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Cookie, ShieldCheck, X } from 'lucide-react';
import { useCookieConsent } from '../../contexts/CookieConsentContext';
import { isCookieBannerSuppressedRoute } from '../../lib/legalConsent';
import { LEGAL_POLICY_VERSION } from '../../lib/legalDocuments';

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

  const [analyticsDraft, setAnalyticsDraft] = useState(preferences.analytics);
  const [marketingDraft, setMarketingDraft] = useState(preferences.marketing);

  useEffect(() => {
    if (isModalOpen) {
      setAnalyticsDraft(preferences.analytics);
      setMarketingDraft(preferences.marketing);
    }
  }, [isModalOpen, preferences.analytics, preferences.marketing]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreferences();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, closePreferences]);

  const suppressed = isCookieBannerSuppressedRoute(location.pathname);
  const showBanner = !hasDecided && !isModalOpen && !suppressed;

  return (
    <>
      {/* Compact Bottom-Docked Consent Banner (<= 15% viewport height) */}
      {showBanner && (
        <aside
          role="region"
          aria-label="Cookie and privacy choices"
          className="fixed bottom-3 left-3 right-3 sm:left-5 sm:right-auto sm:max-w-xl z-[75] rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-[#111114]/95 backdrop-blur-md shadow-2xl px-4 py-3.5 sm:px-5 sm:py-4 print:hidden"
        >
          <div className="flex items-start gap-3">
            <Cookie className="w-4 h-4 text-brand-red shrink-0 mt-1 hidden sm:block" />
            <div className="min-w-0 flex-1">
              <p className="text-xs sm:text-[13px] text-slate-700 dark:text-zinc-300 leading-snug">
                <strong className="text-slate-900 dark:text-white font-bold">
                  Your privacy choices:
                </strong>{' '}
                We use strictly necessary browser storage for sign-in and portal security. Optional analytics or marketing storage stays off unless you consent.{' '}
                <Link
                  to="/cookie-policy"
                  className="text-brand-red font-semibold hover:underline"
                >
                  Cookie Policy
                </Link>
                .
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={acceptAll}
                  className="px-3.5 py-1.5 rounded-lg bg-brand-red text-white text-xs font-semibold hover:bg-red-800 transition-colors cursor-pointer"
                >
                  Accept all
                </button>
                <button
                  type="button"
                  onClick={rejectOptional}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Reject optional
                </button>
                <button
                  type="button"
                  onClick={openPreferences}
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-zinc-400 hover:text-brand-red dark:hover:text-brand-red transition-colors cursor-pointer"
                >
                  Manage preferences
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Cookie Preferences Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-prefs-title"
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm print:hidden"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="px-6 py-5 border-b border-slate-200 dark:border-zinc-800 flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-red">
                  NDPA 2023 · Policy v{LEGAL_POLICY_VERSION}
                </p>
                <h2
                  id="cookie-prefs-title"
                  className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white"
                >
                  Cookie &amp; Storage Preferences
                </h2>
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
                Choose which optional browser storage categories Jaystarbliss Studios may use on this device. Strictly necessary authentication and security storage cannot be disabled because the learning portals depend on it.
              </p>

              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 divide-y divide-slate-200 dark:divide-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50">
                {/* Necessary */}
                <div className="p-4 flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-brand-red shrink-0" />
                      <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                        Strictly Necessary
                      </p>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                      Firebase Auth session tokens (IndexedDB), active portal navigation state, light/dark theme preference, and saving your consent decision.
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Always on
                  </span>
                </div>

                {/* Analytics */}
                <label className="p-4 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Analytics &amp; Performance
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                      Helps us understand aggregate site performance and popular learning tracks without selling personal data.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={analyticsDraft}
                    onChange={(e) => setAnalyticsDraft(e.target.checked)}
                    className="mt-1 h-5 w-5 rounded border-slate-300 dark:border-zinc-700 accent-[#B91C1C] cursor-pointer shrink-0"
                  />
                </label>

                {/* Marketing */}
                <label className="p-4 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Marketing &amp; Campaign Preferences
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                      Remembers promotional campaign dismissals and measures enrolment banner effectiveness when enabled.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={marketingDraft}
                    onChange={(e) => setMarketingDraft(e.target.checked)}
                    className="mt-1 h-5 w-5 rounded border-slate-300 dark:border-zinc-700 accent-[#B91C1C] cursor-pointer shrink-0"
                  />
                </label>
              </div>

              <p className="text-xs text-slate-500 dark:text-zinc-500">
                Read full storage details in our{' '}
                <Link
                  to="/cookie-policy"
                  onClick={closePreferences}
                  className="text-brand-red font-semibold hover:underline"
                >
                  Cookie &amp; Device Storage Policy
                </Link>{' '}
                and{' '}
                <Link
                  to="/privacy-policy"
                  onClick={closePreferences}
                  className="text-brand-red font-semibold hover:underline"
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
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Reject optional
              </button>
              <button
                type="button"
                onClick={acceptAll}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Accept all
              </button>
              <button
                type="button"
                onClick={() =>
                  savePreferences({ analytics: analyticsDraft, marketing: marketingDraft })
                }
                className="px-4 py-2 rounded-lg bg-brand-red text-white text-xs font-semibold hover:bg-red-800 transition-colors cursor-pointer"
              >
                Save preferences
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default CookieConsentManager;
