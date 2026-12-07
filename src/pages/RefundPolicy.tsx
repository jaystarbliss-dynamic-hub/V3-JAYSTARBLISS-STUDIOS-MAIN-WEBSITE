import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import LegalDocumentShell, {
  LegalSectionBlock,
  type LegalTocItem,
} from '../components/legal/LegalDocumentShell';
import {
  CANONICAL_LEGAL_IDENTITY,
  buildRefundPolicySections,
} from '../lib/legalDocuments';

const RefundPolicy: React.FC = () => {
  const tocItems = useMemo<LegalTocItem[]>(() => {
    const sections = buildRefundPolicySections(CANONICAL_LEGAL_IDENTITY);
    return sections.map((s) => ({ id: s.id, number: s.number, title: s.title }));
  }, []);

  return (
    <LegalDocumentShell
      seoTitle="Refund & Cancellation Policy | Jaystarbliss Studios"
      seoDescription="Clear FCCPA-aligned refund, cancellation, Paystack verification, recurring subscription, and school billing rules for Jaystarbliss Studios."
      eyebrow="Billing & Consumer Fairness"
      title="Refund & Cancellation Policy"
      subtitle="Transparent pre-payment rules governing tuition cancellations, our 7-day pre-start refund window, Paystack settlement reversals, recurring billing, and project milestones."
      frameworkNote="FCCPA Compliant · 7-Day Pre-Start Refund Window"
      tocItems={tocItems}
    >
      {(identity) => {
        const sections = buildRefundPolicySections(identity);
        return (
          <>
            {/* At-a-Glance Policy Summary */}
            <div className="mb-4 pb-6 border-b border-slate-200 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Pre-Start Window
                </p>
                <p className="mt-1 text-base font-extrabold text-slate-900 dark:text-white">
                  7 Days Before Start
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
                  100% tuition refund before cohort launch
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Refund Settlement
                </p>
                <p className="mt-1 text-base font-extrabold text-slate-900 dark:text-white">
                  7 – 14 Business Days
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
                  Returned to original Paystack channel
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Billing Support
                </p>
                <a
                  href={`mailto:${identity.supportEmail}`}
                  className="mt-1 block text-sm font-bold text-brand-red hover:underline break-all"
                >
                  {identity.supportEmail}
                </a>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
                  Include your Paystack reference
                </p>
              </div>
            </div>

            {sections.map((section) => (
              <LegalSectionBlock key={section.id} section={section} />
            ))}

            <div className="mt-8 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-100/80 dark:bg-zinc-900/80 p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-brand-red">
                  Need Billing or Refund Assistance?
                </p>
                <p className="mt-1 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                  Reach out with your invoice number or Paystack transaction reference and our billing team will verify your request promptly.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <Link
                  to="/contact"
                  className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-brand-red text-white text-sm font-semibold hover:bg-red-800 transition-colors"
                >
                  Contact Billing Support
                </Link>
                <Link
                  to="/terms-of-service"
                  className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
                >
                  Read Terms of Service
                </Link>
              </div>
            </div>
          </>
        );
      }}
    </LegalDocumentShell>
  );
};

export default RefundPolicy;
