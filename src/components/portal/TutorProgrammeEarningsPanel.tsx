import React, { useMemo } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  Percent,
  RotateCcw,
} from 'lucide-react';

interface TutorProgrammeEarningsPanelProps {
  programmeTutorEarnings: any[];
  assignedProgrammeSplits: Array<{
    programId: string;
    programTitle: string;
    programmeFee: number;
    percentage: number;
    estimatedPerEnrolment: number;
    enrolmentCount: number;
    totalGenerated: number;
    approvedAmount?: number;
    paidAmount?: number;
    reversedAmount?: number;
  }>;
  programmeEarningsSummary?: {
    programmeBasedTotal?: number;
    programmeReversedTotal?: number;
    schoolBasedAndDirectTotal?: number;
    activeProgrammeEnrolmentCount?: number;
  } | null;
  legacyPayments?: any[];
}

function formatNaira(amount: number): string {
  const num = Number(amount || 0);
  return `₦${num.toLocaleString('en-NG', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatShortDate(raw: any): string {
  if (!raw) return '—';
  const d =
    typeof raw?.toDate === 'function'
      ? raw.toDate()
      : typeof raw?.seconds === 'number'
      ? new Date(raw.seconds * 1000)
      : new Date(raw);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const TutorProgrammeEarningsPanel: React.FC<
  TutorProgrammeEarningsPanelProps
> = ({
  programmeTutorEarnings,
  assignedProgrammeSplits,
  programmeEarningsSummary,
  legacyPayments = [],
}) => {
  const stats = useMemo(() => {
    const activeEarnings = (programmeTutorEarnings || []).filter(
      (e: any) => String(e.status || 'APPROVED').toUpperCase() !== 'REVERSED'
    );
    const reversedEarnings = (programmeTutorEarnings || []).filter(
      (e: any) => String(e.status || '').toUpperCase() === 'REVERSED'
    );

    const programmeTotal =
      typeof programmeEarningsSummary?.programmeBasedTotal === 'number'
        ? programmeEarningsSummary.programmeBasedTotal
        : activeEarnings.reduce((sum: number, e: any) => sum + Number(e.earningAmount || 0), 0);

    const reversedTotal =
      typeof programmeEarningsSummary?.programmeReversedTotal === 'number'
        ? programmeEarningsSummary.programmeReversedTotal
        : reversedEarnings.reduce((sum: number, e: any) => sum + Number(e.earningAmount || 0), 0);

    const schoolDirectTotal =
      typeof programmeEarningsSummary?.schoolBasedAndDirectTotal === 'number'
        ? programmeEarningsSummary.schoolBasedAndDirectTotal
        : legacyPayments
            .filter(
              (p: any) =>
                !p.programmeTutorEarningsAllocated &&
                ['PAID', 'COMPLETED', 'SUCCESS'].includes(String(p.status || '').toUpperCase())
            )
            .reduce((sum: number, p: any) => sum + Number(p.baseAmount ?? p.amount ?? 0), 0);

    return {
      programmeTotal,
      reversedTotal,
      schoolDirectTotal,
      enrolmentCount: activeEarnings.length,
    };
  }, [programmeTutorEarnings, programmeEarningsSummary, legacyPayments]);

  return (
    <div className="space-y-5">
      {/* Earnings Breakdown: Programme-Based vs School-Based/Direct */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-white dark:bg-[#111114] p-4 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Programme-Based Earnings
            </span>
            <Percent size={15} className="text-emerald-600" />
          </div>
          <p className="text-xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(stats.programmeTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {stats.enrolmentCount} paid enrolment{stats.enrolmentCount === 1 ? '' : 's'} across{' '}
            {assignedProgrammeSplits.length} assigned programme{assignedProgrammeSplits.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-2xl border border-sky-200/80 dark:border-sky-900/50 bg-white dark:bg-[#111114] p-4 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-sky-700 dark:text-sky-400">
              School-Based &amp; Direct
            </span>
            <Building2 size={15} className="text-sky-600" />
          </div>
          <p className="text-xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(stats.schoolDirectTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            Tracked separately from programme splits
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Reversed Commissions
            </span>
            <RotateCcw size={15} className="text-amber-600" />
          </div>
          <p className="text-xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(stats.reversedTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            Automatically adjusted on payment refunds
          </p>
        </div>
      </div>

      {/* Assigned Programmes & Earning Rates */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
              <BookOpen size={16} className="text-[#B91C1C]" />
              <span>My Assigned Programmes &amp; Earning Rates</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Your configured earning share for each programme you teach. Earnings are credited automatically upon confirmed student payment.
            </p>
          </div>
        </div>

        {assignedProgrammeSplits.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assignedProgrammeSplits.map((prog) => (
              <div
                key={prog.programId}
                className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                    {prog.programTitle}
                  </h4>
                  <span className="px-2.5 py-0.5 rounded-lg bg-red-50 dark:bg-red-950/50 text-[#B91C1C] dark:text-red-300 text-xs font-mono font-black shrink-0">
                    {prog.percentage}% Share
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/70 dark:border-zinc-800 text-xs">
                  <div>
                    <span className="block text-[10px] uppercase font-bold text-slate-400">
                      Est. / Student
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {formatNaira(prog.estimatedPerEnrolment)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase font-bold text-slate-400">
                      Paid Enrolments
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {prog.enrolmentCount}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] uppercase font-bold text-slate-400">
                      Total Earned
                    </span>
                    <span className="font-mono font-black text-emerald-700 dark:text-emerald-400">
                      {formatNaira(prog.totalGenerated)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-zinc-400 italic py-2">
            You are not currently assigned to any programme percentage splits.
          </p>
        )}
      </div>

      {/* Programme Enrolment Commission History */}
      {programmeTutorEarnings.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-4">
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Programme-Based Earnings History
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Individual enrolment commissions credited to your wallet from confirmed student payments.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[700px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-[10px] font-black uppercase text-slate-400">
                  <th className="py-2.5 px-3 text-left">Date</th>
                  <th className="py-2.5 px-3 text-left">Programme</th>
                  <th className="py-2.5 px-3 text-left">Student</th>
                  <th className="py-2.5 px-3 text-right">Fee Paid</th>
                  <th className="py-2.5 px-3 text-right">Your Share</th>
                  <th className="py-2.5 px-3 text-right">Earned</th>
                  <th className="py-2.5 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {programmeTutorEarnings.slice(0, 50).map((rec: any) => {
                  const status = String(rec.status || 'APPROVED').toUpperCase();
                  const isReversed = status === 'REVERSED';
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/50 dark:hover:bg-zinc-900/40">
                      <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                        {formatShortDate(rec.paidAt || rec.createdAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {rec.programTitle || 'Programme'}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {rec.paymentReference} · Programme Enrolment
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-zinc-300 font-semibold">
                        {rec.studentName || 'Student'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-zinc-300">
                        {formatNaira(Number(rec.grossPaymentAmount || 0))}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#B91C1C]">
                        {Number(rec.percentage || 0)}%
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-black ${
                          isReversed
                            ? 'line-through text-slate-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatNaira(Number(rec.earningAmount || 0))}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {isReversed ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-black">
                            <RotateCcw size={10} /> REVERSED
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                            <CheckCircle2 size={10} /> {status === 'PAID' ? 'PAID' : 'CREDITED'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default TutorProgrammeEarningsPanel;
