import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  ExternalLink,
  Layers,
  Loader2,
  Percent,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { normalizeProgrammeTutorAssignmentsClient } from '../../lib/programHierarchy';
import { billingPost } from '../../lib/billing';
import { useToast } from '../../contexts/ToastContext';

interface AdminProgrammeTutorEarningsPanelProps {
  programmeTutorEarnings: any[];
  programs: any[];
  staff: any[];
  payments: any[];
  staffWallets?: any[];
  serverSummary?: any;
  onSelectSourceFilter?: (filter: 'all' | 'programme' | 'school_direct') => void;
  sourceFilter?: 'all' | 'programme' | 'school_direct';
  onRefresh?: () => void | Promise<void>;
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
  onRefresh,
}) => {
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'APPROVED' | 'PAID' | 'REVERSED'>('ALL');
  const [modelFilter, setModelFilter] = useState<'ALL' | 'PUBLIC_GROUP' | 'PRIVATE_MENTORSHIP'>('ALL');
  const [selectedTutorId, setSelectedTutorId] = useState<string>('ALL');

  // Inline review/reallocation modal state
  const [reviewTarget, setReviewTarget] = useState<any | null>(null);
  const [reviewDeliveryType, setReviewDeliveryType] = useState<'PRIVATE_MENTORSHIP' | 'PUBLIC_GROUP'>(
    'PRIVATE_MENTORSHIP'
  );
  const [reviewTutorId, setReviewTutorId] = useState('');
  const [reviewPayoutRate, setReviewPayoutRate] = useState('');
  const [reviewBillingCycle, setReviewBillingCycle] = useState('monthly');
  const [reviewReason, setReviewReason] = useState(
    'Assigned private mentorship tutor and reallocated held funds'
  );
  const [submittingReview, setSubmittingReview] = useState(false);

  const computed = useMemo(() => {
    const earnings = Array.isArray(programmeTutorEarnings) ? programmeTutorEarnings : [];
    const progs = Array.isArray(programs) ? programs : [];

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
        publicGroupTotal: number;
        privateMentorshipTotal: number;
        privateMentorshipCount: number;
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
          publicGroupTotal: 0,
          privateMentorshipTotal: 0,
          privateMentorshipCount: 0,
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
    let publicGroupTotal = 0;
    let privateMentorshipTotal = 0;
    let publicGroupCount = 0;
    let privateMentorshipCount = 0;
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
      const isPrivate = isPrivateMentorshipRecord(rec);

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

      if (isPrivate) {
        privateMentorshipTotal += amount;
        privateMentorshipCount += 1;
        row.privateMentorshipTotal += amount;
        row.privateMentorshipCount += 1;
      } else {
        publicGroupTotal += amount;
        publicGroupCount += 1;
        row.publicGroupTotal += amount;
      }

      if (status === 'PAID') {
        programmePaid += amount;
        row.programmePaid += amount;
      } else {
        programmeApproved += amount;
        row.programmeApproved += amount;
      }

      const pid = String(rec.programId || '').trim();
      if (pid && !isPrivate) {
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
    const pendingReviewPayments: any[] = [];

    payments.forEach((p: any) => {
      const status = String(p.status || '').toUpperCase();
      const isPaid = ['PAID', 'COMPLETED', 'SUCCESS'].includes(status);

      if (
        isPaid &&
        (String(p.tutorAllocationStatus || '').toUpperCase() === 'REQUIRES_ADMIN_REVIEW' ||
          p.unallocatedTutorFundsHeld === true)
      ) {
        pendingReviewPayments.push(p);
      }

      if (!isPaid) return;
      const ref = String(p.reference || p.id || '').trim();
      if (
        p.programmeTutorEarningsAllocated ||
        p.tutorAllocationModel ||
        p.unallocatedTutorFundsHeld ||
        (ref && activePaymentRefs.has(ref))
      ) {
        return;
      }
      const tid = String(p.tutorId || p.staffId || '').trim();
      if (!tid) return;
      const amt = Math.max(0, Number(p.baseAmount ?? p.amount ?? 0));
      if (amt <= 0) return;
      schoolAndDirectTotal += amt;
      const row = ensureTutor(tid, p.tutorName || p.staffName);
      row.schoolAndDirectTotal += amt;
    });

    const tutorRows = Array.from(tutorRowsMap.values())
      .filter(
        (r) =>
          r.assignedProgrammes.length > 0 ||
          r.programmeTotal > 0 ||
          r.privateMentorshipTotal > 0 ||
          r.programmeReversed > 0
      )
      .sort((a, b) => b.programmeTotal - a.programmeTotal);

    return {
      programmeTotal: programmeTotal || Number(serverSummary?.programmeBasedTotal || 0),
      publicGroupTotal:
        publicGroupTotal ||
        Number(serverSummary?.publicGroupProgrammeTotal ?? serverSummary?.publicGroupTotal ?? 0),
      privateMentorshipTotal:
        privateMentorshipTotal || Number(serverSummary?.privateMentorshipTotal || 0),
      publicGroupCount,
      privateMentorshipCount,
      programmeApproved: programmeApproved || Number(serverSummary?.programmeApprovedTotal || 0),
      programmePaid: programmePaid || Number(serverSummary?.programmePaidTotal || 0),
      programmeReversed: programmeReversed || Number(serverSummary?.programmeReversedTotal || 0),
      schoolAndDirectTotal:
        schoolAndDirectTotal || Number(serverSummary?.schoolBasedAndDirectTotal || 0),
      configuredProgrammesCount:
        configuredProgrammes.length || Number(serverSummary?.configuredProgrammesCount || 0),
      activeEnrolmentCount:
        activePaymentRefs.size || Number(serverSummary?.activeProgrammeEnrolmentCount || 0),
      flaggedClawbackCount:
        flaggedClawbackCount || Number(serverSummary?.flaggedClawbackCount || 0),
      pendingReviewPayments,
      tutorRows,
    };
  }, [programmeTutorEarnings, programs, staff, payments, staffWallets, serverSummary]);

  const filteredLedger = useMemo(() => {
    const earnings = Array.isArray(programmeTutorEarnings) ? programmeTutorEarnings : [];
    return earnings.filter((e: any) => {
      const st = String(e.status || 'APPROVED').toUpperCase();
      if (statusFilter !== 'ALL' && st !== statusFilter) return false;
      if (selectedTutorId !== 'ALL' && String(e.tutorId || '') !== selectedTutorId) return false;
      if (modelFilter === 'PRIVATE_MENTORSHIP' && !isPrivateMentorshipRecord(e)) return false;
      if (modelFilter === 'PUBLIC_GROUP' && isPrivateMentorshipRecord(e)) return false;
      return true;
    });
  }, [programmeTutorEarnings, statusFilter, modelFilter, selectedTutorId]);

  const openReviewModal = (payment: any) => {
    setReviewTarget(payment);
    const inferredMode =
      String(payment.deliveryType || payment.teachingMode || '').toUpperCase().includes('PUBLIC') ||
      String(payment.deliveryType || payment.teachingMode || '').toUpperCase().includes('GROUP')
        ? 'PUBLIC_GROUP'
        : 'PRIVATE_MENTORSHIP';
    setReviewDeliveryType(inferredMode);
    setReviewTutorId(String(payment.tutorId || ''));
    setReviewPayoutRate(
      Number(payment.tutorPayoutRate || 0) > 0 ? String(Number(payment.tutorPayoutRate)) : ''
    );
    setReviewBillingCycle(String(payment.billingCycle || payment.cycle || 'monthly'));
    setReviewReason(
      inferredMode === 'PRIVATE_MENTORSHIP'
        ? 'Assigned private mentorship tutor and reallocated held funds'
        : 'Confirmed public group delivery mode and applied programme splits'
    );
  };

  const handleResolveReview = async () => {
    if (!reviewTarget) return;
    const selectedTutor = staff.find((s: any) => String(s.id) === reviewTutorId);
    const parsedRate = Number(reviewPayoutRate || 0);

    if (reviewDeliveryType === 'PRIVATE_MENTORSHIP') {
      if (!reviewTutorId) {
        toast('Select a tutor to assign for this private mentorship payment.', 'error');
        return;
      }
      if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
        toast('Enter a valid positive fixed payout rate (₦ / billing cycle).', 'error');
        return;
      }
    }

    if (!reviewReason.trim()) {
      toast('Enter a brief audit reason for this reallocation.', 'error');
      return;
    }

    setSubmittingReview(true);
    try {
      const studentId = String(
        reviewTarget.studentId || reviewTarget.childId || reviewTarget.userId || ''
      ).trim();
      const programId = String(reviewTarget.programId || reviewTarget.planId || '').trim();
      const programmeEnrollmentId = String(reviewTarget.programmeEnrollmentId || '').trim();

      // 1. Persist programme-specific tutor assignment on enrolment first (when identifiers exist)
      if ((studentId && programId) || programmeEnrollmentId) {
        await billingPost('billing-admin', {
          action: 'update_programme_tutor_assignment',
          studentId: studentId || undefined,
          programId: programId || undefined,
          programmeEnrollmentId: programmeEnrollmentId || undefined,
          deliveryType: reviewDeliveryType,
          tutorId: reviewDeliveryType === 'PRIVATE_MENTORSHIP' ? reviewTutorId : null,
          tutorName:
            reviewDeliveryType === 'PRIVATE_MENTORSHIP'
              ? selectedTutor?.name || selectedTutor?.displayName || 'Faculty Tutor'
              : null,
          tutorEmail:
            reviewDeliveryType === 'PRIVATE_MENTORSHIP' ? selectedTutor?.email || '' : '',
          tutorPayoutRate: reviewDeliveryType === 'PRIVATE_MENTORSHIP' ? parsedRate : 0,
          billingCycle: reviewBillingCycle,
          notes: reviewReason.trim(),
        });
      }

      // 2. Execute audited reallocation on the held payment
      const res = await billingPost<any>('billing-admin', {
        action: 'reallocate_payment_tutor_earnings',
        paymentId: reviewTarget.id || undefined,
        paymentReference: reviewTarget.reference || reviewTarget.id,
        programmeEnrollmentId: programmeEnrollmentId || undefined,
        programId: programId || undefined,
        studentId: studentId || undefined,
        deliveryType: reviewDeliveryType,
        tutorId: reviewDeliveryType === 'PRIVATE_MENTORSHIP' ? reviewTutorId : undefined,
        tutorName:
          reviewDeliveryType === 'PRIVATE_MENTORSHIP'
            ? selectedTutor?.name || selectedTutor?.displayName || undefined
            : undefined,
        tutorPayoutRate: reviewDeliveryType === 'PRIVATE_MENTORSHIP' ? parsedRate : undefined,
        reason: reviewReason.trim(),
      });

      if (res?.error) {
        toast(res.error, 'error');
        return;
      }

      toast(
        res?.status === 'REQUIRES_ADMIN_REVIEW'
          ? 'Payment still requires configuration before funds can be released.'
          : 'Tutor assigned and held earnings reallocated cleanly.',
        res?.status === 'REQUIRES_ADMIN_REVIEW' ? 'error' : 'success'
      );
      setReviewTarget(null);
      await onRefresh?.();
    } catch (err: any) {
      toast(err?.message || 'Failed to reallocate payment earnings.', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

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
              { id: 'programme', label: 'Public Group & Private Mentorship' },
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

      {/* KPI Cards clearly distinguishing Public Group %, Private Mentorship (₦), School/Direct, and Review Queue */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Public Group Splits (%)
            </span>
            <Percent size={16} className="text-emerald-600" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(computed.publicGroupTotal)}
          </p>
          <div className="flex items-center justify-between gap-2 mt-1">
            <p className="text-[11px] text-slate-500">
              {computed.publicGroupCount} split{computed.publicGroupCount === 1 ? '' : 's'} ·{' '}
              {computed.configuredProgrammesCount} programme{computed.configuredProgrammesCount === 1 ? '' : 's'}
            </p>
            <Link
              to="/admin/programs"
              className="text-[11px] font-bold text-[#B91C1C] hover:underline inline-flex items-center gap-0.5 shrink-0"
            >
              <span>Splits</span>
              <ExternalLink size={10} />
            </Link>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Private Mentorship (₦/cycle)
            </span>
            <UserCheck size={16} className="text-[#B91C1C]" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(computed.privateMentorshipTotal)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {computed.privateMentorshipCount} student-specific fixed payout
            {computed.privateMentorshipCount === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              School-Based &amp; Direct
            </span>
            <Building2 size={16} className="text-slate-500" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {formatNaira(computed.schoolAndDirectTotal)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Isolated from public group &amp; private mentorship
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/50 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Review Queue &amp; Reversals
            </span>
            <RotateCcw size={16} className="text-amber-600" />
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 dark:text-white tabular-nums">
            {computed.pendingReviewPayments.length > 0
              ? `${computed.pendingReviewPayments.length} Pending`
              : formatNaira(computed.programmeReversed)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {computed.pendingReviewPayments.length > 0 ? (
              <span className="text-amber-700 dark:text-amber-400 font-bold">
                Funds held safely · Reversed: {formatNaira(computed.programmeReversed)}
              </span>
            ) : computed.flaggedClawbackCount > 0 ? (
              <span className="text-red-600 font-bold">
                {computed.flaggedClawbackCount} clawback deficit(s) flagged
              </span>
            ) : (
              'All allocations & reversals reconciled'
            )}
          </p>
        </div>
      </div>

      {/* Payments Requiring Tutor Assignment / Admin Review Queue */}
      {sourceFilter !== 'school_direct' && computed.pendingReviewPayments.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-amber-300/80 dark:border-amber-900/60 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-100 dark:border-amber-900/40 pb-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400">
                <ShieldAlert size={18} />
              </div>
              <div>
                <h2 className="text-base font-black text-slate-900 dark:text-white">
                  Payments Requiring Tutor Assignment / Admin Review ({computed.pendingReviewPayments.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  No tutor wallet was credited for these payments. Funds remain safely in platform balance until you confirm the programme tutor and payout rate.
                </p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[820px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3 text-left">Date</th>
                  <th className="p-3 text-left">Student &amp; Programme</th>
                  <th className="p-3 text-left">Payment Ref</th>
                  <th className="p-3 text-right">Amount Held</th>
                  <th className="p-3 text-left">Review Reason</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {computed.pendingReviewPayments.map((p: any) => (
                  <tr key={p.id || p.reference} className="hover:bg-amber-50/30 dark:hover:bg-amber-950/10">
                    <td className="p-3 font-mono text-slate-500 whitespace-nowrap">
                      {formatShortDate(p.paidAt || p.createdAt)}
                    </td>
                    <td className="p-3">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {p.studentName || p.accountName || 'Student'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {p.programTitle || p.planName || 'Programme Enrolment'}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {p.reference || p.id}
                    </td>
                    <td className="p-3 text-right font-mono font-black text-slate-900 dark:text-white">
                      {formatNaira(Number(p.baseAmount ?? p.amount ?? 0))}
                    </td>
                    <td className="p-3 text-amber-800 dark:text-amber-300 max-w-xs">
                      {p.tutorAllocationReviewReason ||
                        p.tutorAllocationReason ||
                        'Missing programme-specific tutor assignment or private payout rate.'}
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => openReviewModal(p)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <UserCheck size={13} />
                        <span>Assign Tutor &amp; Reallocate</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Programme-Based & Private Mentorship Tutor Summary Table */}
      {sourceFilter !== 'school_direct' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Users size={20} className="text-[#B91C1C]" />
                <span>Programme Splits &amp; Private Mentorship Summary</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Public group percentage splits apply only to public group enrolments. Private mentorship earnings reflect fixed per-student payouts.
              </p>
            </div>
            <Link
              to="/admin/programs"
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <BookOpen size={13} />
              <span>Edit Public Group Splits</span>
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[940px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3.5 text-left">Tutor</th>
                  <th className="p-3.5 text-left">Public Group Programmes (%)</th>
                  <th className="p-3.5 text-right">Public Group</th>
                  <th className="p-3.5 text-right">Private 1-on-1</th>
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
                        {row.assignedProgrammes.length > 0 ? (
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
                                  ({ap.enrolmentCount} paid · {formatNaira(ap.totalGenerated)})
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            Private mentorship only
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        {formatNaira(row.publicGroupTotal)}
                      </td>
                      <td className="p-3.5 text-right font-mono font-black text-slate-900 dark:text-white">
                        <div>{formatNaira(row.privateMentorshipTotal)}</div>
                        {row.privateMentorshipCount > 0 && (
                          <div className="text-[10px] font-normal text-slate-400">
                            {row.privateMentorshipCount} payout{row.privateMentorshipCount === 1 ? '' : 's'}
                          </div>
                        )}
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold text-slate-600 dark:text-slate-300">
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
                      No programme-based or private mentorship tutor earnings recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Programme & Mentorship Earnings Ledger */}
      {sourceFilter !== 'school_direct' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                Programme &amp; Private Mentorship Earnings Ledger
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable per-payment tutor allocation records locked at confirmation (Paystack, renewals, manual payments, and audited reallocations).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="ALL">All Models</option>
                <option value="PUBLIC_GROUP">Public Group (%)</option>
                <option value="PRIVATE_MENTORSHIP">Private Mentorship (₦)</option>
              </select>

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
            <table className="min-w-[1000px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3 text-left">Date</th>
                  <th className="p-3 text-left">Programme &amp; Model</th>
                  <th className="p-3 text-left">Student</th>
                  <th className="p-3 text-left">Tutor</th>
                  <th className="p-3 text-right">Paid Fee</th>
                  <th className="p-3 text-right">Rate / Share</th>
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
                    const isPrivate = isPrivateMentorshipRecord(rec);
                    const cycleLabel = rec.billingCycle ? ` / ${rec.billingCycle}` : ' / cycle';
                    return (
                      <tr
                        key={rec.id}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="p-3 font-mono text-slate-500 whitespace-nowrap">
                          {formatShortDate(rec.paidAt || rec.createdAt)}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {rec.programTitle || 'Programme'}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                                isPrivate
                                  ? 'bg-slate-100 border-slate-300 text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200'
                                  : 'bg-white border-slate-200 text-slate-600 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isPrivate ? 'Private 1-on-1' : 'Public Group %'}
                            </span>
                            {rec.reallocationGroupId && (
                              <span className="px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300 text-[10px] font-bold">
                                Reallocated
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            {rec.paymentReference}
                            {rec.billingCycleKey ? ` · ${rec.billingCycleKey}` : ''}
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
                        <td className="p-3 text-right font-mono font-bold text-[#B91C1C] whitespace-nowrap">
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
                      No programme or mentorship tutor earning transactions match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Assign Tutor & Reallocate Modal for Held Review Payments */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Assign Tutor &amp; Reallocate Payment
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {reviewTarget.studentName || reviewTarget.accountName || 'Student'} ·{' '}
                  {reviewTarget.programTitle || reviewTarget.planName || 'Programme'} (
                  {formatNaira(Number(reviewTarget.baseAmount ?? reviewTarget.amount ?? 0))})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Delivery &amp; Allocation Model
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewDeliveryType('PRIVATE_MENTORSHIP')}
                    className={`px-3 py-2 rounded-xl border text-left font-bold cursor-pointer ${
                      reviewDeliveryType === 'PRIVATE_MENTORSHIP'
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Private 1-on-1 (₦/cycle)
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewDeliveryType('PUBLIC_GROUP')}
                    className={`px-3 py-2 rounded-xl border text-left font-bold cursor-pointer ${
                      reviewDeliveryType === 'PUBLIC_GROUP'
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Public Group (%)
                  </button>
                </div>
              </div>

              {reviewDeliveryType === 'PRIVATE_MENTORSHIP' ? (
                <>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Assigned Private Mentorship Tutor *
                    </label>
                    <select
                      value={reviewTutorId}
                      onChange={(e) => setReviewTutorId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="">Select tutor...</option>
                      {staff.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.name || t.displayName || t.email || t.id}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Tutor Payout (₦ / cycle) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        step={500}
                        value={reviewPayoutRate}
                        onChange={(e) => setReviewPayoutRate(e.target.value)}
                        placeholder="e.g. 25000"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Billing Cycle
                      </label>
                      <select
                        value={reviewBillingCycle}
                        onChange={(e) => setReviewBillingCycle(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                      >
                        <option value="monthly">Monthly</option>
                        <option value="termly">Termly</option>
                        <option value="quarterly">Quarterly</option>
                        <option value="annual">Annual</option>
                      </select>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 text-slate-600 dark:text-slate-300">
                  Public Group mode distributes this payment using the programme&apos;s configured percentage splits in <strong>Programs &amp; Courses</strong>.
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Audit Reason *
                </label>
                <input
                  type="text"
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingReview}
                onClick={() => void handleResolveReview()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {submittingReview && <Loader2 size={13} className="animate-spin" />}
                <span>Confirm &amp; Reallocate</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminProgrammeTutorEarningsPanel;
