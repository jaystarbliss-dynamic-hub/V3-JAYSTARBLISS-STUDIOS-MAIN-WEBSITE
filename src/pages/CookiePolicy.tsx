import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import LegalDocumentShell, {
  LegalReferenceTable,
  LegalSectionBlock,
  type LegalTocItem,
} from '../components/legal/LegalDocumentShell';
import {
  CANONICAL_LEGAL_IDENTITY,
  COOKIE_STORAGE_INVENTORY,
  buildCookiePolicySections,
} from '../lib/legalDocuments';
import { useCookieConsent } from '../contexts/CookieConsentContext';

const CookiePolicy: React.FC = () => {
  const { preferences, hasDecided, savePreferences, acceptAll, rejectOptional, openPreferences } =
    useCookieConsent();
  const [preferencesEnabled, setPreferencesEnabled] = useState(preferences.preferences);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(preferences.analytics);
  const [marketingEnabled, setMarketingEnabled] = useState(preferences.marketing);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setPreferencesEnabled(preferences.preferences);
    setAnalyticsEnabled(preferences.analytics);
    setMarketingEnabled(preferences.marketing);
  }, [preferences.preferences, preferences.analytics, preferences.marketing]);

  const tocItems = useMemo<LegalTocItem[]>(() => {
    const sections = buildCookiePolicySections(CANONICAL_LEGAL_IDENTITY);
    return [
      ...sections.map((s) => ({ id: s.id, number: s.number, title: s.title })),
      { id: 'storage-inventory', number: 'C1', title: 'Storage & Cookie Inventory' },
      { id: 'inline-preferences', number: 'C2', title: 'Manage Your Preferences' },
    ];
  }, []);

  const handleSave = () => {
    savePreferences({
      preferences: preferencesEnabled,
      analytics: analyticsEnabled,
      marketing: marketingEnabled,
    });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 3500);
  };

  return (
    <LegalDocumentShell
      seoTitle="Cookie & Device Storage Policy | Jaystarbliss Studios"
      seoDescription="How Jaystarbliss Studios uses cookies, localStorage, sessionStorage, IndexedDB, and service worker caches, and how you can manage optional preferences."
      eyebrow="Cookies & Local Storage"
      title="Cookie & Device Storage Policy"
      subtitle="Clear disclosure of every strictly necessary and optional browser storage mechanism used across jaystarblissstudios.com and our learning portals."
      frameworkNote="NDPA 2023 · GAID 2025 Consent Controls"
      tocItems={tocItems}
    >
      {(identity) => {
        const sections = buildCookiePolicySections(identity);
        return (
          <>
            {sections.map((section) => (
              <LegalSectionBlock key={section.id} section={section} />
            ))}

            <LegalReferenceTable
              id="storage-inventory"
              caption="Appendix C1 — Browser Storage & Cookie Inventory"
              headers={['Mechanism / Key', 'Category', 'Purpose & Duration']}
              rows={COOKIE_STORAGE_INVENTORY}
            />

            {/* Inline Live Preferences Panel */}
            <section id="inline-preferences" className="scroll-mt-28 pt-8 print:hidden">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-red mb-2">
                Live Preference Controls
              </p>
              <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-2">
                Manage Your Cookie &amp; Storage Choices
              </h2>
              <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed mb-6">
                Changes take effect immediately on this browser and can be revised at any time from the footer Cookie Preferences link.
              </p>

              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 divide-y divide-slate-200 dark:divide-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50">
                {/* Necessary */}
                <div className="p-5 flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Strictly Necessary Storage
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                      Required for Firebase Authentication (IndexedDB), active portal sessions, theme choice, security protection, and recording your cookie preferences. Always active.
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Always Active
                  </span>
                </div>

                {/* Preferences */}
                <label className="p-5 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Preferences &amp; Experience
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                      Optional interface conveniences such as saved display preferences and view filters across visits. Never enabled without your consent.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={preferencesEnabled}
                    onChange={(e) => setPreferencesEnabled(e.target.checked)}
                    className="mt-1 h-5 w-5 rounded border-slate-300 dark:border-zinc-700 accent-[#B91C1C] cursor-pointer shrink-0"
                  />
                </label>

                {/* Analytics */}
                <label className="p-5 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Analytics &amp; Performance
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                      Optional aggregated usage insights that help us improve programme pages, load speed, and platform reliability. Never enabled without your consent.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={analyticsEnabled}
                    onChange={(e) => setAnalyticsEnabled(e.target.checked)}
                    className="mt-1 h-5 w-5 rounded border-slate-300 dark:border-zinc-700 accent-[#B91C1C] cursor-pointer shrink-0"
                  />
                </label>

                {/* Marketing */}
                <label className="p-5 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Marketing &amp; Campaign Preferences
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                      Optional storage for measuring promotional banners and remembering campaign dismissal preferences. Never enabled without your consent.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={marketingEnabled}
                    onChange={(e) => setMarketingEnabled(e.target.checked)}
                    className="mt-1 h-5 w-5 rounded border-slate-300 dark:border-zinc-700 accent-[#B91C1C] cursor-pointer shrink-0"
                  />
                </label>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleSave}
                  className="px-5 py-2.5 rounded-lg bg-brand-red text-white text-sm font-semibold hover:bg-red-800 transition-colors cursor-pointer"
                >
                  Save preferences
                </button>
                <button
                  type="button"
                  onClick={() => {
                    acceptAll();
                    setSavedNotice(true);
                    window.setTimeout(() => setSavedNotice(false), 3500);
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Accept all
                </button>
                <button
                  type="button"
                  onClick={() => {
                    rejectOptional();
                    setSavedNotice(true);
                    window.setTimeout(() => setSavedNotice(false), 3500);
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Reject optional
                </button>
                <button
                  type="button"
                  onClick={openPreferences}
                  className="px-4 py-2.5 rounded-lg text-sm font-semibold text-slate-600 dark:text-zinc-300 hover:text-brand-red transition-colors cursor-pointer"
                >
                  Open Preferences Dialog
                </button>
              </div>

              {savedNotice && (
                <p className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  Your cookie preferences have been saved.
                </p>
              )}

              {hasDecided && preferences.decidedAt && (
                <p className="mt-3 text-xs text-slate-500 dark:text-zinc-500">
                  Last recorded on this browser:{' '}
                  {new Date(preferences.decidedAt).toLocaleString()} (Version {preferences.version}).
                </p>
              )}
            </section>
          </>
        );
      }}
    </LegalDocumentShell>
  );
};

export default CookiePolicy;
