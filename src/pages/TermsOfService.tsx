import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import LegalDocumentShell, {
  LegalSectionBlock,
  type LegalTocItem,
} from '../components/legal/LegalDocumentShell';
import {
  CANONICAL_LEGAL_IDENTITY,
  type LegalSchedule,
  SUPPLEMENTARY_LEGAL_SCHEDULES,
  buildTermsOfServiceSections,
} from '../lib/legalDocuments';

const TermsOfService: React.FC = () => {
  const [activeScheduleId, setActiveScheduleId] =
    useState<LegalSchedule['id']>('education');

  const tocItems = useMemo<LegalTocItem[]>(() => {
    const sections = buildTermsOfServiceSections(CANONICAL_LEGAL_IDENTITY);
    return [
      ...sections.map((s) => ({ id: s.id, number: s.number, title: s.title })),
      { id: 'supplementary-schedules', number: 'S1–S5', title: 'Supplementary Schedules' },
    ];
  }, []);

  const activeSchedule =
    SUPPLEMENTARY_LEGAL_SCHEDULES.find((s) => s.id === activeScheduleId) ||
    SUPPLEMENTARY_LEGAL_SCHEDULES[0];

  return (
    <LegalDocumentShell
      seoTitle="Terms of Service | Jaystarbliss Studios"
      seoDescription="Master Terms of Service and five business-line schedules governing Jaystarbliss Studios programmes, portals, school partnerships, tutor services, and digital projects."
      eyebrow="Master Agreement & Schedules"
      title="Terms of Service"
      subtitle="Binding terms governing access to jaystarblissstudios.com, student and parent learning portals, institutional school partnerships, tutor engagements, and custom technology services."
      frameworkNote="Master Terms + 5 Business-Line Schedules · Nigerian Law"
      tocItems={tocItems}
    >
      {(identity) => {
        const sections = buildTermsOfServiceSections(identity);
        return (
          <>
            {sections.map((section) => (
              <LegalSectionBlock key={section.id} section={section} />
            ))}

            {/* Five Supplementary Business-Line Schedules */}
            <section id="supplementary-schedules" className="scroll-mt-28 pt-10">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-red mb-2">
                Supplementary Schedules (S1 – S5)
              </p>
              <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-3">
                Role &amp; Service-Specific Terms
              </h2>
              <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed mb-6">
                Select the schedule relevant to your relationship with {identity.brandName}. Each schedule forms an integral part of these Terms alongside any signed programme agreement, school MOU, or project Statement of Work.
              </p>

              {/* Segmented Schedule Switcher */}
              <div
                role="tablist"
                aria-label="Supplementary legal schedules"
                className="flex flex-wrap gap-2 pb-4 border-b border-slate-200 dark:border-zinc-800 print:hidden"
              >
                {SUPPLEMENTARY_LEGAL_SCHEDULES.map((schedule) => {
                  const selected = schedule.id === activeSchedule.id;
                  return (
                    <button
                      key={schedule.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveScheduleId(schedule.id)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-brand-red text-white border-brand-red'
                          : 'bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-slate-400 dark:hover:border-zinc-600'
                      }`}
                    >
                      {schedule.label}
                    </button>
                  );
                })}
              </div>

              {/* Active Schedule Panel (on screen) */}
              <div className="mt-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/60 p-6 print:hidden">
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                  {activeSchedule.title}
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
                  {activeSchedule.summary}
                </p>

                <div className="mt-6 space-y-6">
                  {activeSchedule.clauses.map((clause, idx) => (
                    <div
                      key={idx}
                      className="pt-5 border-t border-slate-200 dark:border-zinc-800 first:border-t-0 first:pt-0"
                    >
                      <h4 className="text-base font-bold text-slate-900 dark:text-zinc-100 mb-2">
                        {clause.heading}
                      </h4>
                      <p className="text-[15px] leading-[1.7] text-slate-700 dark:text-zinc-300">
                        {clause.body}
                      </p>
                      {clause.points && clause.points.length > 0 && (
                        <ul className="mt-3 space-y-2 pl-5 list-disc marker:text-brand-red text-sm leading-relaxed text-slate-700 dark:text-zinc-300">
                          {clause.points.map((pt, pIdx) => (
                            <li key={pIdx}>{pt}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Print-Only View: Render ALL 5 Schedules so printed/PDF copy is legally complete */}
              <div className="hidden print:block mt-6 space-y-8">
                {SUPPLEMENTARY_LEGAL_SCHEDULES.map((schedule) => (
                  <div key={schedule.id} className="pt-4 border-t border-slate-300">
                    <h3 className="text-lg font-bold text-slate-900">{schedule.title}</h3>
                    <p className="mt-1 text-sm text-slate-700">{schedule.summary}</p>
                    <div className="mt-4 space-y-4">
                      {schedule.clauses.map((clause, idx) => (
                        <div key={idx}>
                          <h4 className="text-sm font-bold text-slate-900">{clause.heading}</h4>
                          <p className="text-sm text-slate-700 mt-1">{clause.body}</p>
                          {clause.points && (
                            <ul className="mt-2 pl-5 list-disc text-sm text-slate-700 space-y-1">
                              {clause.points.map((pt, pIdx) => (
                                <li key={pIdx}>{pt}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Related Policies Strip */}
              <div className="mt-8 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
                <p className="text-sm text-slate-600 dark:text-zinc-400">
                  Looking for tuition refund windows or cookie disclosures?
                </p>
                <div className="flex flex-wrap items-center gap-4 text-sm font-semibold">
                  <Link to="/refund-policy" className="text-brand-red hover:underline">
                    Refund &amp; Cancellation Policy
                  </Link>
                  <Link to="/privacy-policy" className="text-brand-red hover:underline">
                    Privacy Policy
                  </Link>
                  <Link to="/cookie-policy" className="text-brand-red hover:underline">
                    Cookie Policy
                  </Link>
                </div>
              </div>
            </section>
          </>
        );
      }}
    </LegalDocumentShell>
  );
};

export default TermsOfService;
