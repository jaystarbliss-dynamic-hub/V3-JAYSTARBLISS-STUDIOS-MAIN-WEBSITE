import React, { useEffect, useState } from 'react';
import { ShieldCheck, FileSearch, Loader2 } from 'lucide-react';
import SEO from '../../components/ui/SEO';
import { ReferenceLookupPanel } from '../../components/academic-reporting/ReferenceLookupPanel';
import {
  type ReportAuthorityContext,
  resolveReportAuthorityContext,
} from '../../lib/academic-reporting';

export const ReferenceVerificationCenter: React.FC = () => {
  const [authority, setAuthority] = useState<ReportAuthorityContext | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    resolveReportAuthorityContext()
      .then((ctx) => {
        if (mounted) setAuthority(ctx);
      })
      .catch(() => {
        // Fallback handled inside ReferenceLookupPanel
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SEO
        title="Reference Lookup & Document Verification | Jaystarbliss Studios"
        description="Search and verify official JDI reference numbers across academic performance reports, assessment attempt scripts, assessments, and curriculum resources."
        noindex={true}
      />

      <div className="bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#B91C1C]/10 text-[#B91C1C] flex items-center justify-center shrink-0">
              <FileSearch className="w-5 h-5" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#B91C1C] mb-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Document Reference Registry</span>
              </div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-tight">
                Reference Number Lookup &amp; Verification
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
                Enter any official <span className="font-mono font-bold text-slate-700 dark:text-slate-200">JDI-*</span> reference code printed in the top-right corner of an academic performance report, assessment script, examination paper, or curriculum resource to inspect or download the record within your assigned school and learner scope.
              </p>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center text-center bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800 rounded-2xl">
          <Loader2 className="w-7 h-7 animate-spin text-[#B91C1C] mb-2.5" />
          <p className="text-xs text-slate-500 font-medium">
            Loading assigned school &amp; learner verification scope...
          </p>
        </div>
      ) : (
        <ReferenceLookupPanel authority={authority} />
      )}
    </div>
  );
};

export default ReferenceVerificationCenter;
