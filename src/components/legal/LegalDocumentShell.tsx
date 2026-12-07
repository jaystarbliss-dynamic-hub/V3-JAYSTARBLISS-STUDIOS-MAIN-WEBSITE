import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  ChevronDown,
  Cookie,
  FileText,
  Mail,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import MainLayout from '../layout/MainLayout';
import SEO from '../ui/SEO';
import { db } from '../../lib/firebase';
import {
  CANONICAL_LEGAL_IDENTITY,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_POLICY_VERSION,
  type LegalIdentity,
  type LegalSection,
  type LegalTableRow,
  resolveLegalIdentity,
} from '../../lib/legalDocuments';
import { useCookieConsent } from '../../contexts/CookieConsentContext';

export interface LegalTocItem {
  id: string;
  number: string;
  title: string;
}

interface LegalDocumentShellProps {
  seoTitle: string;
  seoDescription: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  frameworkNote: string;
  tocItems?: LegalTocItem[];
  showCookiePreferencesButton?: boolean;
  children: (identity: LegalIdentity) => React.ReactNode;
}

const LEGAL_HUB_LINKS = [
  { to: '/privacy-policy', label: 'Privacy Policy' },
  { to: '/terms-of-service', label: 'Terms of Service' },
  { to: '/cookie-policy', label: 'Cookie Policy' },
  { to: '/refund-policy', label: 'Refund Policy' },
  { to: '/privacy-request', label: 'Privacy Request' },
];

export const LegalSectionBlock: React.FC<{ section: LegalSection }> = ({ section }) => (
  <section
    id={section.id}
    className="scroll-mt-28 py-8 border-b border-slate-200 dark:border-zinc-800 last:border-b-0"
  >
    <div className="flex items-baseline gap-3 mb-4">
      <span className="font-mono text-xs font-bold tracking-wider text-brand-red tabular-nums shrink-0">
        {section.number}
      </span>
      <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-50 leading-snug">
        {section.title}
      </h2>
    </div>

    <div className="space-y-4 text-[15px] leading-[1.75] text-slate-700 dark:text-zinc-300">
      {section.paragraphs.map((paragraph, idx) => (
        <p key={idx}>{paragraph}</p>
      ))}
    </div>

    {section.bullets && section.bullets.length > 0 && (
      <ul className="mt-4 space-y-2.5 pl-5 list-disc marker:text-brand-red text-[15px] leading-[1.7] text-slate-700 dark:text-zinc-300">
        {section.bullets.map((bullet, idx) => (
          <li key={idx}>{bullet}</li>
        ))}
      </ul>
    )}

    {section.callout && (
      <div className="mt-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-900/80 p-5">
        <p className="text-xs font-bold uppercase tracking-wider text-brand-red mb-1.5">
          {section.callout.title}
        </p>
        <p className="text-sm leading-relaxed text-slate-700 dark:text-zinc-300">
          {section.callout.body}
        </p>
      </div>
    )}
  </section>
);

export const LegalReferenceTable: React.FC<{
  id: string;
  caption: string;
  headers: string[];
  rows: LegalTableRow[];
}> = ({ id, caption, headers, rows }) => (
  <section
    id={id}
    className="scroll-mt-28 py-8 border-b border-slate-200 dark:border-zinc-800"
  >
    <h3 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-50 mb-4">
      {caption}
    </h3>
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
      <table className="w-full min-w-[640px] text-left border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/90">
            {headers.map((header) => (
              <th
                key={header}
                className="py-3.5 px-4 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
          {rows.map((row, idx) => (
            <tr
              key={idx}
              className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/40 transition-colors"
            >
              <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-zinc-100 align-top">
                {row.col1}
              </td>
              <td className="py-3.5 px-4 text-slate-700 dark:text-zinc-300 align-top">
                {row.col2}
              </td>
              {headers.length >= 3 && (
                <td className="py-3.5 px-4 text-slate-600 dark:text-zinc-400 align-top leading-relaxed">
                  {row.col3}
                </td>
              )}
              {headers.length >= 4 && (
                <td className="py-3.5 px-4 text-slate-600 dark:text-zinc-400 align-top leading-relaxed">
                  {row.col4}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

const LegalDocumentShell: React.FC<LegalDocumentShellProps> = ({
  seoTitle,
  seoDescription,
  eyebrow,
  title,
  subtitle,
  frameworkNote,
  tocItems = [],
  showCookiePreferencesButton = true,
  children,
}) => {
  const location = useLocation();
  const { openPreferences } = useCookieConsent();
  const [identity, setIdentity] = useState<LegalIdentity>(CANONICAL_LEGAL_IDENTITY);
  const [activeId, setActiveId] = useState<string>(tocItems[0]?.id || '');
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);

  useEffect(() => {
    let active = true;
    const loadIdentity = async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'global'));
        if (active && snap.exists()) {
          setIdentity(resolveLegalIdentity(snap.data()));
        }
      } catch {
        // Keep canonical legal identity fallback
      }
    };
    void loadIdentity();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      const docEl = document.documentElement;
      const total = docEl.scrollHeight - docEl.clientHeight;
      setScrollProgress(total > 0 ? Math.min(100, Math.max(0, (window.scrollY / total) * 100)) : 0);

      if (tocItems.length === 0) return;
      let current = tocItems[0].id;
      for (const item of tocItems) {
        const el = document.getElementById(item.id);
        if (el && el.getBoundingClientRect().top <= 160) {
          current = item.id;
        }
      }
      setActiveId(current);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, [tocItems]);

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <MainLayout>
      <SEO title={seoTitle} description={seoDescription} />

      {/* Hairline reading progress indicator */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 right-0 h-[2px] z-40 pointer-events-none bg-transparent print:hidden"
      >
        <div
          className="h-full bg-brand-red transition-[width] duration-150"
          style={{ width: `${scrollProgress}%` }}
        />
      </div>

      {/* Institutional Legal Header */}
      <header className="bg-white dark:bg-[#09090B] border-b border-slate-200 dark:border-zinc-800 pt-28 pb-10 sm:pt-32 sm:pb-12">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
          {/* Legal Hub Navigation Switcher */}
          <nav
            aria-label="Legal documentation navigation"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 pb-6 mb-8 border-b border-slate-200 dark:border-zinc-800 print:hidden"
          >
            {LEGAL_HUB_LINKS.map((item) => {
              const isActive = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`text-sm font-semibold pb-2 -mb-[25px] border-b-2 transition-colors ${
                    isActive
                      ? 'text-brand-red border-brand-red'
                      : 'text-slate-600 dark:text-zinc-400 border-transparent hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-red mb-3">
              {eyebrow}
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.12] mb-4">
              {title}
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-zinc-400 leading-relaxed">
              {subtitle}
            </p>
          </div>

          {/* Unboxed Metadata & Action Strip */}
          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center md:justify-between gap-4 text-xs text-slate-600 dark:text-zinc-400">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-medium">
              <span>
                Policy Version{' '}
                <strong className="font-mono text-slate-900 dark:text-zinc-100">
                  {LEGAL_POLICY_VERSION}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-zinc-700">
                /
              </span>
              <span>
                Effective{' '}
                <strong className="text-slate-900 dark:text-zinc-100">
                  {LEGAL_EFFECTIVE_DATE}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-zinc-700">
                /
              </span>
              <span>{frameworkNote}</span>
            </div>

            <div className="flex flex-wrap items-center gap-4 print:hidden">
              {showCookiePreferencesButton && (
                <button
                  type="button"
                  onClick={openPreferences}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:text-brand-red dark:hover:text-brand-red transition-colors cursor-pointer"
                >
                  <Cookie className="w-3.5 h-3.5" />
                  Cookie Preferences
                </button>
              )}
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:text-brand-red dark:hover:text-brand-red transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print / Save Copy
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Asymmetric Editorial Body */}
      <div className="bg-[#F8FAFC] dark:bg-[#09090B] py-10 sm:py-14 flex-1">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
          {/* Mobile Collapsible Table of Contents */}
          {tocItems.length > 0 && (
            <div className="lg:hidden mb-8 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] print:hidden">
              <button
                type="button"
                onClick={() => setMobileTocOpen((prev) => !prev)}
                className="w-full flex items-center justify-between px-4 py-3.5 text-left text-sm font-bold text-slate-900 dark:text-white"
              >
                <span className="inline-flex items-center gap-2">
                  <FileText className="w-4 h-4 text-brand-red" />
                  Jump to section ({tocItems.length})
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 transition-transform ${
                    mobileTocOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {mobileTocOpen && (
                <nav
                  aria-label="Document sections"
                  className="border-t border-slate-200 dark:border-zinc-800 px-4 py-3 max-h-72 overflow-y-auto space-y-1.5"
                >
                  {tocItems.map((item) => (
                    <a
                      key={item.id}
                      href={`#${item.id}`}
                      onClick={() => setMobileTocOpen(false)}
                      className="flex items-baseline gap-2.5 py-1 text-sm text-slate-700 dark:text-zinc-300 hover:text-brand-red"
                    >
                      <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500 shrink-0">
                        {item.number}
                      </span>
                      <span>{item.title}</span>
                    </a>
                  ))}
                </nav>
              )}
            </div>
          )}

          <div
            className={
              tocItems.length > 0
                ? 'grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-10 xl:gap-14 items-start'
                : 'max-w-4xl mx-auto'
            }
          >
            {/* Desktop Sticky Table of Contents */}
            {tocItems.length > 0 && (
              <aside className="hidden lg:block sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-3 print:hidden">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-zinc-500 mb-3">
                  On this page
                </p>
                <nav aria-label="Table of contents" className="space-y-1">
                  {tocItems.map((item) => {
                    const isActive = activeId === item.id;
                    return (
                      <a
                        key={item.id}
                        href={`#${item.id}`}
                        className={`flex items-baseline gap-2.5 py-1.5 px-2.5 rounded-lg text-[13px] leading-snug transition-colors ${
                          isActive
                            ? 'bg-slate-200/70 dark:bg-zinc-900 text-brand-red font-semibold'
                            : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-900/50'
                        }`}
                      >
                        <span className="font-mono text-[11px] opacity-70 tabular-nums shrink-0">
                          {item.number}
                        </span>
                        <span>{item.title}</span>
                      </a>
                    );
                  })}
                </nav>

                <div className="mt-8 pt-6 border-t border-slate-200 dark:border-zinc-800 space-y-3 text-xs text-slate-600 dark:text-zinc-400">
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-zinc-100">
                    <ShieldCheck className="w-4 h-4 text-brand-red" />
                    Data Protection Desk
                  </div>
                  <p className="leading-relaxed">
                    Questions about your rights, student records, or agreements? Contact our privacy desk directly.
                  </p>
                  <a
                    href={`mailto:${identity.privacyEmail}`}
                    className="inline-flex items-center gap-1.5 font-semibold text-brand-red hover:underline break-all"
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    {identity.privacyEmail}
                  </a>
                  <div>
                    <Link
                      to="/privacy-request"
                      className="inline-flex items-center justify-center w-full mt-2 px-3.5 py-2.5 rounded-lg bg-brand-red text-white font-semibold hover:bg-red-800 transition-colors"
                    >
                      Submit Privacy Request
                    </Link>
                  </div>
                </div>
              </aside>
            )}

            {/* Editorial Prose Canvas */}
            <article className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl px-6 sm:px-10 py-6 sm:py-8 shadow-sm">
              <div className="max-w-[70ch]">{children(identity)}</div>

              {/* Institutional Contact Footer inside Document */}
              <footer className="mt-10 pt-8 border-t border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-sm text-slate-600 dark:text-zinc-400">
                <div>
                  <p className="font-bold text-slate-900 dark:text-zinc-100">
                    {identity.legalEntityName}
                  </p>
                  <p className="mt-0.5">
                    Canonical website: {identity.canonicalDomain} · Privacy:{' '}
                    <a
                      href={`mailto:${identity.privacyEmail}`}
                      className="text-brand-red font-medium hover:underline"
                    >
                      {identity.privacyEmail}
                    </a>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 print:hidden">
                  <Link
                    to="/privacy-request"
                    className="px-4 py-2 rounded-lg bg-brand-slate dark:bg-zinc-800 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-zinc-700 transition-colors"
                  >
                    Exercise Privacy Rights
                  </Link>
                </div>
              </footer>
            </article>
          </div>
        </div>
      </div>
    </MainLayout>
  );
};

export default LegalDocumentShell;
