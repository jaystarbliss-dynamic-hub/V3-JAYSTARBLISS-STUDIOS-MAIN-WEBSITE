import React, { useMemo } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  Percent,
  RotateCcw,
  UserCheck,
} from 'lucide-react';

interface AssignedPrivateMentorshipItem {
  id?: string;
  studentId?: string;
  studentName?: string;
  programId?: string;
  programTitle?: string;
  tutorPayoutRate?: number;
  billingCycle?: string;
  status?: string;
}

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
  assignedPrivateMentorships?: AssignedPrivateMentorshipItem[];
  programmeEarningsSummary?: {
    programmeBasedTotal?: number;
    publicGroupTotal?: number;
    privateMentorshipTotal?: number;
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

function isPrivateMentorshipRecord(rec: any): boolean {
  const model = String(rec?.allocationModel || '').toUpperCase();
  const payoutMethod = String(rec?.payoutMethod || '').toUpperCase();
  const delivery = String(rec?.deliveryMode || rec?.deliveryType || '').toUpperCase();
  if (
    model === 'PRIVATE_FIXED_CYCLE' ||
    model === 'PRIVATE_MENTORSHIP_FIXED' ||
    payoutMethod === 'FIXED_PER_CYCLE'
  ) {
    return true;
  }
  if (delivery === 'PRIVATE_MENTORSHIP') return true;
  const rate = Number(rec?.configuredPayoutRate ?? rec?.tutorPayoutRate ?? 0);
  return rate > 0 && Number(rec?.percentage || 0) === 0;
}

export const TutorProgrammeEarningsPanel: React.FC<
  TutorProgrammeEarningsPanelProps
> = ({
  programmeTutorEarnings,
  assignedProgrammeSplits,
  assignedPrivateMentorships = [],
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

    const activePublic = activeEarnings.filter((e: any) => !isPrivateMentorshipRecord(e));
    const activePrivate = activeEarnings.filter((e: any) => isPrivateMentorshipRecord(e));

    const publicGroupTotal =
      activePublic.length > 0
        ? activePublic.reduce((sum: number, e: any) => sum + Number(e.earningAmount || 0), 0)
        : Number(
            (programmeEarningsSummary as any)?.publicGroupProgrammeTotal ??
              programmeEarningsSummary?.publicGroupTotal ??
              0
          );

    const privateMentorshipTotal =
      activePrivate.length > 0
        ? activePrivate.reduce((sum: number, e: any) => sum + Number(e.earningAmount || 0), 0)
        : Number(programmeEarningsSummary?.privateMentorshipTotal ?? 0);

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
                !p.tutorAllocationModel &&
                ['PAID', 'COMPLETED', 'SUCCESS'].includes(String(p.status || '').toUpperCase())
            )
            .reduce((sum: number, p: any) => sum + Number(p.baseAmount ?? p.amount ?? 0), 0);

    // Derive fallback private mentorship list strictly from this tutor's own private earning rows if server list is empty
    const privateList: AssignedPrivateMentorshipItem[] =
      assignedPrivateMentorships.length > 0
        ? assignedPrivateMentorships
        : Array.from(
            activePrivate
              .reduce((acc: Map<string, AssignedPrivateMentorshipItem>, rec: any) => {
                const key = `${rec.studentId || rec.studentName || 'student'}::${rec.programId || rec.programTitle || 'prog'}`;
                if (!acc.has(key)) {
                  acc.set(key, {
                    id: key,
                    studentId: rec.studentId,
                    studentName: rec.studentName || 'Student',
                    programId: rec.programId,
                    programTitle: rec.programTitle || 'Programme',
                    tutorPayoutRate: Number(
                      rec.configuredPayoutRate ?? rec.tutorPayoutRate ?? rec.earningAmount ?? 0
                    ),
                    billingCycle: rec.billingCycle || 'monthly',
                    status: 'ACTIVE',
                  });
                }
                return acc;
              }, new Map<string, AssignedPrivateMentorshipItem>())
              .values()
          );

    return {
      publicGroupTotal,
      privateMentorshipTotal,
      publicGroupCount: activePublic.length,
      privateMentorshipCount: activePrivate.length,
      reversedTotal,
      schoolDirectTotal,
      privateList,
    };
  }, [programmeTutorEarnings, assignedPrivateMentorships, programmeEarningsSummary, legacyPayments]);

  return (
    <div className="space-y-5">
      {/* Earnings Breakdown: Public Group %, Private Mentorship (₦), School/Direct, and Reversed */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Public Group Splits (%)
            </span>
            <Percent size={15} className="text-emerald-600" />
          </div>
          <p className="text-xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(stats.publicGroupTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {stats.publicGroupCount} enrolment{stats.publicGroupCount === 1 ? '' : 's'} across{' '}
            {assignedProgrammeSplits.length} group programme{assignedProgrammeSplits.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-zinc-300">
              Private Mentorship (₦/cycle)
            </span>
            <UserCheck size={15} className="text-[#B91C1C]" />
          </div>
          <p className="text-xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(stats.privateMentorshipTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {stats.privateMentorshipCount} fixed payout{stats.privateMentorshipCount === 1 ? '' : 's'} ·{' '}
            {stats.privateList.length} assigned student{stats.privateList.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              School-Based &amp; Direct
            </span>
            <Building2 size={15} className="text-slate-500" />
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
            <span className="text-[11px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Reversed Earnings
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

      {/* My Assigned Private Mentorship Students (Strictly Tutor-Scoped) */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-4">
        <div>
          <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
            <UserCheck size={16} className="text-[#B91C1C]" />
            <span>My Assigned Private Mentorship Students</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Students individually assigned to you for private 1-on-1 mentorship, with your configured fixed payout per billing cycle.
          </p>
        </div>

        {stats.privateList.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {stats.privateList.map((item, idx) => (
              <div
                key={item.id || `${item.studentId}-${item.programId}-${idx}`}
                className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                    {item.studentName || 'Student'}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 truncate mt-0.5">
                    {item.programTitle || 'Programme Mentorship'}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1 capitalize">
                    Billing cycle: {item.billingCycle || 'monthly'}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-xs font-mono font-black text-slate-900 dark:text-white shrink-0">
                  {Number(item.tutorPayoutRate || 0) > 0
                    ? `${formatNaira(Number(item.tutorPayoutRate))} / cycle`
                    : 'Rate Pending'}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-zinc-400 italic py-1">
            You do not currently have any individual private mentorship enrolments assigned.
          </p>
        )}
      </div>

      {/* Assigned Public Group Programmes & Earning Rates */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
              <BookOpen size={16} className="text-[#B91C1C]" />
              <span>My Assigned Public Group Programmes &amp; Percentage Splits</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Your configured percentage share for public group enrolments. Private mentorship payments use fixed student payouts instead.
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
                      Est. / Group Student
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
          <p className="text-xs text-slate-500 dark:text-zinc-400 italic py-1">
            You are not currently assigned to any public group programme percentage splits.
          </p>
        )}
      </div>

      {/* Programme & Mentorship Earnings History */}
      {programmeTutorEarnings.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-4">
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Programme &amp; Mentorship Earnings History
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Individual public group commissions and private mentorship payouts credited to your wallet from confirmed student payments.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[740px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-[10px] font-black uppercase text-slate-400">
                  <th className="py-2.5 px-3 text-left">Date</th>
                  <th className="py-2.5 px-3 text-left">Programme &amp; Model</th>
                  <th className="py-2.5 px-3 text-left">Student</th>
                  <th className="py-2.5 px-3 text-right">Fee Paid</th>
                  <th className="py-2.5 px-3 text-right">Rate / Share</th>
                  <th className="py-2.5 px-3 text-right">Earned</th>
                  <th className="py-2.5 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {programmeTutorEarnings.slice(0, 50).map((rec: any) => {
                  const status = String(rec.status || 'APPROVED').toUpperCase();
                  const isReversed = status === 'REVERSED';
                  const isPrivate = isPrivateMentorshipRecord(rec);
                  const cycleLabel = rec.billingCycle ? ` / ${rec.billingCycle}` : ' / cycle';
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/50 dark:hover:bg-zinc-900/40">
                      <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                        {formatShortDate(rec.paidAt || rec.createdAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {rec.programTitle || 'Programme'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700 text-[10px] font-bold text-slate-600 dark:text-zinc-300">
                            {isPrivate ? 'Private 1-on-1' : 'Public Group %'}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {rec.paymentReference}
                          {rec.billingCycleKey ? ` · ${rec.billingCycleKey}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-zinc-300 font-semibold">
                        {rec.studentName || 'Student'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-zinc-300">
                        {formatNaira(Number(rec.grossPaymentAmount || 0))}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#B91C1C] whitespace-nowrap">
                        {isPrivate
                          ? `${formatNaira(
                              Number(
                                rec.configuredPayoutRate ??
                                  rec.tutorPayoutRate ??
                                  rec.earningAmount ??
                                  0
                              )
                            )}${cycleLabel}`
                          : `${Number(rec.percentage || 0)}%`}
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
