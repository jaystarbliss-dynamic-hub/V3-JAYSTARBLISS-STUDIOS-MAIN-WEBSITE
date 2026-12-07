import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import LegalDocumentShell, {
  LegalReferenceTable,
  LegalSectionBlock,
  type LegalTocItem,
} from '../components/legal/LegalDocumentShell';
import {
  CANONICAL_LEGAL_IDENTITY,
  DATA_RETENTION_SCHEDULE,
  THIRD_PARTY_PROCESSORS,
  buildPrivacyPolicySections,
} from '../lib/legalDocuments';
import { useCookieConsent } from '../contexts/CookieConsentContext';

const PrivacyPolicy: React.FC = () => {
  const { openPreferences } = useCookieConsent();

  const tocItems = useMemo<LegalTocItem[]>(() => {
    const sections = buildPrivacyPolicySections(CANONICAL_LEGAL_IDENTITY);
    return [
      ...sections.map((s) => ({ id: s.id, number: s.number, title: s.title })),
      { id: 'subprocessor-register', number: 'A1', title: 'Third-Party Processors Register' },
      { id: 'retention-schedule', number: 'A2', title: 'Data Retention Schedule' },
    ];
  }, []);

  return (
    <LegalDocumentShell
      seoTitle="Privacy Policy | Jaystarbliss Studios"
      seoDescription="How Jaystarbliss Studios collects, uses, safeguards, and retains personal data under the Nigeria Data Protection Act (NDPA) 2023 and NDPC GAID 2025."
      eyebrow="Legal & Data Protection"
      title="Privacy Policy"
      subtitle="Transparent notice explaining how Jaystarbliss Studios handles personal, student, parent, school, tutor, and client data across our websites, learning portals, and digital services."
      frameworkNote="NDPA 2023 · NDPC GAID 2025"
      tocItems={tocItems}
    >
      {(identity) => {
        const sections = buildPrivacyPolicySections(identity);
        return (
          <>
            {/* Quick Summary Strip */}
            <div className="mb-4 pb-6 border-b border-slate-200 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Data Controller
                </p>
                <p className="mt-1 text-sm font-bold text-slate-900 dark:text-zinc-100">
                  {identity.legalEntityName}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
                  {identity.address}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Privacy Desk Email
                </p>
                <a
                  href={`mailto:${identity.privacyEmail}`}
                  className="mt-1 block text-sm font-bold text-brand-red hover:underline break-all"
                >
                  {identity.privacyEmail}
                </a>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
                  Rights requests &amp; complaints
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Student Media &amp; Cookies
                </p>
                <p className="mt-1 text-sm font-bold text-slate-900 dark:text-zinc-100">
                  Strictly Opt-In Only
                </p>
                <button
                  type="button"
                  onClick={openPreferences}
                  className="mt-0.5 text-xs font-semibold text-brand-red hover:underline cursor-pointer"
                >
                  Manage cookie preferences
                </button>
              </div>
            </div>

            {sections.map((section) => (
              <LegalSectionBlock key={section.id} section={section} />
            ))}

            <LegalReferenceTable
              id="subprocessor-register"
              caption="Appendix A1 — Third-Party Processors & Infrastructure Partners"
              headers={['Provider', 'Role', 'Purpose', 'Location & Safeguards']}
              rows={THIRD_PARTY_PROCESSORS}
            />

            <LegalReferenceTable
              id="retention-schedule"
              caption="Appendix A2 — Personal Data Retention Schedule"
              headers={['Record Category', 'Retention Period', 'Legal Basis & Disposal Standard']}
              rows={DATA_RETENTION_SCHEDULE}
            />

            {/* Direct Rights Action Callout */}
            <div className="mt-8 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-900/80 p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-brand-red">
                  Exercise Your NDPA Rights
                </p>
                <p className="mt-1 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                  Request access, correction, deletion, portability, or withdraw marketing or student-media consent using our logged Privacy Request Desk.
                </p>
              </div>
              <Link
                to="/privacy-request"
                className="shrink-0 inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-brand-red text-white text-sm font-semibold hover:bg-red-800 transition-colors"
              >
                Open Privacy Request Center
              </Link>
            </div>
          </>
        );
      }}
    </LegalDocumentShell>
  );
};

export default PrivacyPolicy;
