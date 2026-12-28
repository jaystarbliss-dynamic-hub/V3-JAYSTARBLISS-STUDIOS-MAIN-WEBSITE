import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ShieldCheck, FileSearch, Loader2, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import SEO from '../../components/ui/SEO';
import {
  LearningOperationsWorkspaceNav,
  AssessmentsSubWorkspaceNav,
} from '../../components/admin/ui/AdminWorkspacePrimitives';
import { ReferenceLookupPanel } from '../../components/academic-reporting/ReferenceLookupPanel';
import {
  type ReportAuthorityContext,
  resolveReportAuthorityContext,
  runAdminReferenceBackfill,
} from '../../lib/academic-reporting';

export const ReferenceVerificationCenter: React.FC = () => {
  const location = useLocation();
  const [authority, setAuthority] = useState<ReportAuthorityContext | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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

  const handleSyncReferences = async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await runAdminReferenceBackfill(200);
      const indexedCount = Number(res?.indexedRefs ?? 0);
      const scannedCount = Number(res?.scanned ?? 0);
      const updatedCount = Number(res?.updatedDocs ?? 0);
      const summary = `Indexed ${indexedCount.toLocaleString()} official references across ${scannedCount.toLocaleString()} historical records (${updatedCount.toLocaleString()} records updated with permanent JDI references).`;
      setSyncMessage({
        type: 'success',
        text: res?.note ? `${summary} ${res.note}` : summary,
      });
    } catch (err: any) {
      setSyncMessage({
        type: 'error',
        text: err?.message || 'Unable to synchronize historical report references.',
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {location.pathname.startsWith('/admin') && (
        <div className="space-y-2.5">
          <LearningOperationsWorkspaceNav />
          <AssessmentsSubWorkspaceNav />
        </div>
      )}
      <SEO
        title="Reference Lookup & Document Verification | Jaystarbliss Studios"
        description="Search and verify official JDI reference numbers across academic performance reports, assessment attempt scripts, assessments, progress reports, and institutional documents."
        noindex={true}
      />

      <div className="bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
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
                Enter any official <span className="font-mono font-bold text-slate-700 dark:text-slate-200">JDI-*</span> reference code printed in the top-right corner of an academic performance report, assessment script, tutor progress report, examination paper, or institutional document to inspect or download the verified record.
              </p>
            </div>
          </div>

          {authority?.isPlatformAdmin && (
            <button
              type="button"
              onClick={() => void handleSyncReferences()}
              disabled={syncing}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg inline-flex items-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Indexing Historical Reports...' : 'Sync Historical References'}
            </button>
          )}
        </div>

        {syncMessage && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              syncMessage.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300'
            }`}
          >
            {syncMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{syncMessage.text}</span>
          </div>
        )}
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
