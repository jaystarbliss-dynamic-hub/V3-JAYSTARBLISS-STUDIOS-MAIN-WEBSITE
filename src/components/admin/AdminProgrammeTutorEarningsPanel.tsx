import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  ExternalLink,
  Layers,
  Percent,
  RotateCcw,
  Users,
} from 'lucide-react';
import { normalizeProgrammeTutorAssignmentsClient } from '../../lib/programHierarchy';

interface AdminProgrammeTutorEarningsPanelProps {
  programmeTutorEarnings: any[];
  programs: any[];
  staff: any[];
  payments: any[];
  staffWallets?: any[];
  serverSummary?: any;
  onSelectSourceFilter?: (filter: 'all' | 'programme' | 'school_direct') => void;
  sourceFilter?: 'all' | 'programme' | 'school_direct';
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

export const AdminProgrammeTutorEarningsPanel: React.FC<
  AdminProgrammeTutorEarningsPanelProps
> = ({
  programmeTutorEarnings,
  programs,
  staff,
  payments,
  staffWallets = [],
  serverSummary,
  sourceFilter = 'all',
  onSelectSourceFilter,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'APPROVED' | 'PAID' | 'REVERSED'>('ALL');
  const [selectedTutorId, setSelectedTutorId] = useState<string>('ALL');

  const computed = useMemo(() => {
    const earnings = Array.isArray(programmeTutorEarnings) ? programmeTutorEarnings : [];
    const progs = Array.isArray(programs) ? programs : [];

    // Prefer live client recomputation when Firestore fallback loaded extra records,
    // while keeping exact parity with serverSummary
    const walletMap = new Map<string, { availableBalance: number; lifetimeEarned: number }>();
    staffWallets.forEach((w: any) => {
      const id = String(w.staffId || w.id || '').trim();
      if (id) {
        walletMap.set(id, {
          availableBalance: Number(w.availableBalance || 0),
          lifetimeEarned: Number(w.lifetimeEarned || 0),
        });
      }
    });

    const configuredProgrammes = progs
      .map((p: any) => ({
        id: String(p.id || ''),
        title: String(p.title || p.name || 'Programme'),
        fee: Number(p.publicGroupPricing?.amount ?? p.pricingConfig?.amount ?? p.price ?? 0) || 0,
        tutorAssignments: normalizeProgrammeTutorAssignmentsClient(p.tutorAssignments),
      }))
      .filter((p) => p.tutorAssignments.length > 0);

    const tutorRowsMap = new Map<
      string,
      {
        tutorId: string;
        tutorName: string;
        tutorEmail: string;
        assignedProgrammes: Array<{
          programId: string;
          programTitle: string;
          percentage: number;
          programmeFee: number;
          enrolmentCount: number;
          totalGenerated: number;
        }>;
        enrolmentCount: number;
        programmeApproved: number;
        programmePaid: number;
        programmeReversed: number;
        programmeTotal: number;
        schoolAndDirectTotal: number;
        walletAvailableBalance: number;
      }
    >();

    const ensureTutor = (id: string, name?: string, email?: string) => {
      let row = tutorRowsMap.get(id);
      if (!row) {
        const w = walletMap.get(id);
        row = {
          tutorId: id,
          tutorName: name || 'Faculty Tutor',
          tutorEmail: email || '',
          assignedProgrammes: [],
          enrolmentCount: 0,
          programmeApproved: 0,
          programmePaid: 0,
          programmeReversed: 0,
          programmeTotal: 0,
          schoolAndDirectTotal: 0,
          walletAvailableBalance: w?.availableBalance || 0,
        };
        tutorRowsMap.set(id, row);
      }
      return row;
    };

    staff.forEach((s: any) => {
      if (s?.id) ensureTutor(String(s.id), s.name || s.displayName, s.email);
    });

    configuredProgrammes.forEach((prog) => {
      prog.tutorAssignments.forEach((ta) => {
        const row = ensureTutor(ta.tutorId, ta.tutorName, ta.tutorEmail);
        if (!row.assignedProgrammes.some((p) => p.programId === prog.id)) {
          row.assignedProgrammes.push({
            programId: prog.id,
            programTitle: prog.title,
            percentage: ta.percentage,
            programmeFee: prog.fee,
            enrolmentCount: 0,
            totalGenerated: 0,
          });
        }
      });
    });

    let programmeTotal = 0;
    let programmeApproved = 0;
    let programmePaid = 0;
    let programmeReversed = 0;
    let flaggedClawbackCount = 0;
    const activePaymentRefs = new Set<string>();

    earnings.forEach((rec: any) => {
      const tid = String(rec.tutorId || '').trim();
      if (!tid) return;
      const row = ensureTutor(tid, rec.tutorName, rec.tutorEmail);
      const amount = Math.max(0, Number(rec.earningAmount || 0));
      const status = String(rec.status || 'APPROVED').toUpperCase();
      const ref = String(rec.paymentReference || rec.id || '').trim();

      if (rec.requiresFinancialReview && Number(rec.clawbackDeficit || 0) > 0) {
        flaggedClawbackCount += 1;
      }

      if (status === 'REVERSED') {
        programmeReversed += amount;
        row.programmeReversed += amount;
        return;
      }

      if (ref) activePaymentRefs.add(ref);
      programmeTotal += amount;
      row.programmeTotal += amount;
      row.enrolmentCount += 1;

      if (status === 'PAID') {
        programmePaid += amount;
        row.programmePaid += amount;
      } else {
        programmeApproved += amount;
        row.programmeApproved += amount;
      }

      const pid = String(rec.programId || '').trim();
      if (pid) {
        let ap = row.assignedProgrammes.find((p) => p.programId === pid);
        if (!ap) {
          ap = {
            programId: pid,
            programTitle: String(rec.programTitle || 'Programme'),
            percentage: Number(rec.percentage || 0),
            programmeFee: Number(rec.grossPaymentAmount || 0),
            enrolmentCount: 0,
            totalGenerated: 0,
          };
          row.assignedProgrammes.push(ap);
        }
        ap.enrolmentCount += 1;
        ap.totalGenerated += amount;
      }
    });

    let schoolAndDirectTotal = 0;
    payments.forEach((p: any) => {
      const status = String(p.status || '').toUpperCase();
      if (!['PAID', 'COMPLETED', 'SUCCESS'].includes(status)) return;
      const ref = String(p.reference || p.id || '').trim();
      if (p.programmeTutorEarningsAllocated || (ref && activePaymentRefs.has(ref))) return;
      const tid = String(p.tutorId || p.staffId || '').trim();
      if (!tid) return;
      const amt = Math.max(0, Number(p.baseAmount ?? p.amount ?? 0));
      if (amt <= 0) return;
      schoolAndDirectTotal += amt;
      const row = ensureTutor(tid, p.tutorName || p.staffName);
      row.schoolAndDirectTotal += amt;
    });

    const tutorRows = Array.from(tutorRowsMap.values())
      .filter((r) => r.assignedProgrammes.length > 0 || r.programmeTotal > 0 || r.programmeReversed > 0)
      .sort((a, b) => b.programmeTotal - a.programmeTotal);

    return {
      programmeTotal: programmeTotal || Number(serverSummary?.programmeBasedTotal || 0),
      programmeApproved: programmeApproved || Number(serverSummary?.programmeApprovedTotal || 0),
      programmePaid: programmePaid || Number(serverSummary?.programmePaidTotal || 0),
      programmeReversed: programmeReversed || Number(serverSummary?.programmeReversedTotal || 0),
      schoolAndDirectTotal: schoolAndDirectTotal || Number(serverSummary?.schoolBasedAndDirectTotal || 0),
      configuredProgrammesCount:
        configuredProgrammes.length || Number(serverSummary?.configuredProgrammesCount || 0),
      activeEnrolmentCount:
        activePaymentRefs.size || Number(serverSummary?.activeProgrammeEnrolmentCount || 0),
      flaggedClawbackCount:
        flaggedClawbackCount || Number(serverSummary?.flaggedClawbackCount || 0),
      tutorRows,
    };
  }, [programmeTutorEarnings, programs, staff, payments, staffWallets, serverSummary]);

  const filteredLedger = useMemo(() => {
    const earnings = Array.isArray(programmeTutorEarnings) ? programmeTutorEarnings : [];
    return earnings.filter((e: any) => {
      const st = String(e.status || 'APPROVED').toUpperCase();
      if (statusFilter !== 'ALL' && st !== statusFilter) return false;
      if (selectedTutorId !== 'ALL' && String(e.tutorId || '') !== selectedTutorId) return false;
      return true;
    });
  }, [programmeTutorEarnings, statusFilter, selectedTutorId]);

  return (
    <div className="space-y-6">
      {/* Earnings Source Filter Bar */}
      {onSelectSourceFilter && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-3.5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
            <Layers size={15} className="text-[#B91C1C]" />
            <span>Compensation Source View:</span>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
            {[
              { id: 'all', label: 'All Tutor Earnings' },
              { id: 'programme', label: 'Programme-Based Splits' },
              { id: 'school_direct', label: 'School-Based & Direct' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectSourceFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                  sourceFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* KPI Cards clearly distinguishing Programme-Based vs School-Based Earnings */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Programme-Based Earnings
            </span>
            <Percent size={16} className="text-emerald-600" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(computed.programmeTotal)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {computed.activeEnrolmentCount} paid programme enrolment{computed.activeEnrolmentCount === 1 ? '' : 's'} · Auto-split
          </p>
        </div>

        <div className="rounded-2xl border border-sky-200/80 dark:border-sky-900/50 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-sky-700 dark:text-sky-400">
              School-Based &amp; Direct
            </span>
            <Building2 size={16} className="text-sky-600" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(computed.schoolAndDirectTotal)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Separate from programme enrolment percentage splits
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
              Programmes With Tutor Splits
            </span>
            <BookOpen size={16} className="text-[#B91C1C]" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {computed.configuredProgrammesCount}
          </p>
          <Link
            to="/admin/programs"
            className="text-[11px] font-bold text-[#B91C1C] hover:underline inline-flex items-center gap-1 mt-1"
          >
            <span>Configure in Programs &amp; Courses</span>
            <ExternalLink size={11} />
          </Link>
        </div>

        <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/50 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Reversed Programme Splits
            </span>
            <RotateCcw size={16} className="text-amber-600" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(computed.programmeReversed)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {computed.flaggedClawbackCount > 0 ? (
              <span className="text-red-600 font-bold">
                {computed.flaggedClawbackCount} clawback deficit(s) flagged
              </span>
            ) : (
              'All reversals reconciled cleanly'
            )}
          </p>
        </div>
      </div>

      {/* Programme-Based Tutor Earnings Overview Table */}
      {sourceFilter !== 'school_direct' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Users size={20} className="text-[#B91C1C]" />
                <span>Programme-Based Tutor Assignments &amp; Earnings</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Per-programme tutor percentage splits, confirmed enrolment counts, and automatically credited earnings.
              </p>
            </div>
            <Link
              to="/admin/programs"
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <BookOpen size={13} />
              <span>Edit Programme Splits</span>
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[880px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3.5 text-left">Tutor</th>
                  <th className="p-3.5 text-left">Assigned Programmes &amp; Share</th>
                  <th className="p-3.5 text-right">Paid Enrolments</th>
                  <th className="p-3.5 text-right">Programme Earnings</th>
                  <th className="p-3.5 text-right">School / Direct</th>
                  <th className="p-3.5 text-right">Status Breakdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {computed.tutorRows.length > 0 ? (
                  computed.tutorRows.map((row) => (
                    <tr
                      key={row.tutorId}
                      className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="p-3.5">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {row.tutorName}
                        </div>
                        {row.tutorEmail && (
                          <div className="text-[10px] font-mono text-slate-400">
                            {row.tutorEmail}
                          </div>
                        )}
                      </td>
                      <td className="p-3.5">
                        <div className="space-y-1">
                          {row.assignedProgrammes.map((ap) => (
                            <div
                              key={ap.programId}
                              className="flex flex-wrap items-center gap-1.5 text-[11px]"
                            >
                              <span className="font-bold text-slate-800 dark:text-slate-200">
                                {ap.programTitle}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 text-[#B91C1C] dark:text-red-300 font-mono font-bold text-[10px]">
                                {ap.percentage}%
                              </span>
                              <span className="text-slate-400">
                                ({ap.enrolmentCount} enrolled · {formatNaira(ap.totalGenerated)})
                              </span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                        {row.enrolmentCount}
                      </td>
                      <td className="p-3.5 text-right font-mono font-black text-emerald-700 dark:text-emerald-400">
                        {formatNaira(row.programmeTotal)}
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold text-sky-700 dark:text-sky-400">
                        {formatNaira(row.schoolAndDirectTotal)}
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="inline-flex flex-col items-end gap-0.5 text-[10px] font-bold">
                          <span className="text-emerald-600">
                            Credited: {formatNaira(row.programmeApproved + row.programmePaid)}
                          </span>
                          {row.programmeReversed > 0 && (
                            <span className="text-amber-600">
                              Reversed: {formatNaira(row.programmeReversed)}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      No programme-specific tutor assignments or enrolment splits recorded yet. Assign tutors in Programs &amp; Courses to activate automatic earnings splits.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Programme-Based Earnings Ledger */}
      {sourceFilter !== 'school_direct' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                Programme Enrolment Earnings Ledger
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable per-enrolment commission records locked at payment confirmation time (Paystack &amp; Admin Manual Payments).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedTutorId}
                onChange={(e) => setSelectedTutorId(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="ALL">All Tutors</option>
                {computed.tutorRows.map((t) => (
                  <option key={t.tutorId} value={t.tutorId}>
                    {t.tutorName}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="ALL">All Statuses</option>
                <option value="APPROVED">Approved / Credited</option>
                <option value="PAID">Paid Out</option>
                <option value="REVERSED">Reversed</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[960px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3 text-left">Date</th>
                  <th className="p-3 text-left">Programme &amp; Ref</th>
                  <th className="p-3 text-left">Student</th>
                  <th className="p-3 text-left">Tutor</th>
                  <th className="p-3 text-right">Paid Fee</th>
                  <th className="p-3 text-right">Share %</th>
                  <th className="p-3 text-right">Tutor Earning</th>
                  <th className="p-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredLedger.length > 0 ? (
                  filteredLedger.slice(0, 100).map((rec: any) => {
                    const st = String(rec.status || 'APPROVED').toUpperCase();
                    const isReversed = st === 'REVERSED';
                    const hasClawback = Number(rec.clawbackDeficit || 0) > 0;
                    return (
                      <tr
                        key={rec.id}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="p-3 font-mono text-slate-500 whitespace-nowrap">
                          {formatShortDate(rec.paidAt || rec.createdAt)}
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {rec.programTitle || 'Programme'}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {rec.paymentReference} · Programme Enrolment
                          </div>
                        </td>
                        <td className="p-3 text-slate-700 dark:text-slate-300 font-semibold">
                          {rec.studentName || 'Student'}
                        </td>
                        <td className="p-3 font-bold text-slate-900 dark:text-white">
                          {rec.tutorName || 'Tutor'}
                        </td>
                        <td className="p-3 text-right font-mono text-slate-600 dark:text-slate-300">
                          {formatNaira(Number(rec.grossPaymentAmount || 0))}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-[#B91C1C]">
                          {Number(rec.percentage || 0)}%
                        </td>
                        <td
                          className={`p-3 text-right font-mono font-black ${
                            isReversed
                              ? 'line-through text-slate-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatNaira(Number(rec.earningAmount || 0))}
                        </td>
                        <td className="p-3 text-right">
                          {isReversed ? (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-black">
                                <RotateCcw size={10} /> REVERSED
                              </span>
                              {hasClawback && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600">
                                  <AlertTriangle size={10} /> Deficit{' '}
                                  {formatNaira(Number(rec.clawbackDeficit))}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                              <CheckCircle2 size={10} /> {st === 'PAID' ? 'PAID' : 'CREDITED'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400">
                      No programme-based tutor earning transactions match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminProgrammeTutorEarningsPanel;
