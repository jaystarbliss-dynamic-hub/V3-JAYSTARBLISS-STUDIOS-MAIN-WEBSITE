import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { db } from '../../lib/firebase';
import { billingPost } from '../../lib/billing';
import { triggerEntitlementRefresh } from '../../contexts/SubscriptionEntitlementContext';

export interface StudentProgrammeEnrollmentRow {
  id: string;
  studentUid: string;
  studentDocId: string;
  studentName: string;
  studentEmail: string;
  programId: string;
  programTitle: string;
  billingResponsibility: string;
  approvedFee: number;
  amountPaid: number;
  remainingBalance: number;
  paymentStatus: string;
  enrollmentStatus: string;
  paymentRequired: boolean;
  feeSource: string | null;
  lastPaymentSource: string | null;
  lastPaidAt: string | null;
  lastPaymentReference: string | null;
  paymentHistory: Array<Record<string, any>>;
}

// Per-student in-memory cache while admin session stays open (avoids duplicate reads on re-open)
const studentEnrollmentsCache = new Map<string, StudentProgrammeEnrollmentRow[]>();

const formatNaira = (amount: number): string =>
  `₦${Math.max(0, Number(amount || 0)).toLocaleString('en-NG')}`;

const formatShortDate = (raw?: string | null): string => {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString('en-NG', { day: '2-digit', month: 'short', year: 'numeric' });
};

function resolveResponsibilityMeta(raw: unknown): {
  code: 'STUDENT' | 'PARENT' | 'SCHOOL';
  label: string;
  badgeClass: string;
} {
  const upper = String(raw || 'STUDENT_SELF_FUNDED').trim().toUpperCase();
  if (upper === 'SCHOOL_FUNDED' || upper === 'SCHOOL') {
    return {
      code: 'SCHOOL',
      label: 'School Covered',
      badgeClass: 'text-slate-700 dark:text-zinc-300',
    };
  }
  if (upper === 'PARENT_FUNDED' || upper === 'PARENT') {
    return {
      code: 'PARENT',
      label: 'Parent Funded',
      badgeClass: 'text-slate-700 dark:text-zinc-300',
    };
  }
  return {
    code: 'STUDENT',
    label: 'Student Self-Funded',
    badgeClass: 'text-slate-700 dark:text-zinc-300',
  };
}

function isComplimentaryEnrollment(row: StudentProgrammeEnrollmentRow): boolean {
  const status = String(row.enrollmentStatus || '').toUpperCase();
  const feeSource = String(row.feeSource || '').toUpperCase();
  return (
    row.paymentRequired === false ||
    status === 'EXEMPT' ||
    feeSource === 'COMPLIMENTARY' ||
    feeSource === 'FREE' ||
    row.approvedFee <= 0
  );
}

function resolvePaymentSourceLabel(row: StudentProgrammeEnrollmentRow): string {
  const resp = resolveResponsibilityMeta(row.billingResponsibility);
  if (resp.code === 'SCHOOL') return 'School Billing';
  if (isComplimentaryEnrollment(row)) return 'Complimentary / Free';
  const activeHistory = (row.paymentHistory || []).filter(
    (h) => h && h.reversed !== true && String(h.status || '').toUpperCase() !== 'REVERSED'
  );
  const latest = activeHistory.length > 0 ? activeHistory[activeHistory.length - 1] : null;
  const src = String(latest?.paymentSource || row.lastPaymentSource || '').trim().toUpperCase();
  if (src === 'MANUAL_ADMIN') return 'Manual Admin';
  if (src === 'PAYSTACK') return 'Paystack';
  if (latest?.channel || latest?.method) {
    const ch = String(latest.channel || latest.method).toLowerCase();
    if (['bank_transfer', 'cash', 'pos', 'cheque', 'other'].includes(ch)) return 'Manual Admin';
    return 'Paystack';
  }
  if (row.amountPaid > 0) return 'Recorded Payment';
  return 'Not Yet Paid';
}

interface StudentProgrammePaymentsPanelProps {
  student: {
    id: string;
    firebaseUid?: string;
    studentsDocId?: string;
    individualStudentDocId?: string;
    fullName: string;
    email?: string;
    schoolId?: string;
    schoolName?: string;
  };
}

export const StudentProgrammePaymentsPanel: React.FC<StudentProgrammePaymentsPanelProps> = ({
  student,
}) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<StudentProgrammeEnrollmentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Record Manual Payment modal state
  const [recordingRow, setRecordingRow] = useState<StudentProgrammeEnrollmentRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payDurationWeeks, setPayDurationWeeks] = useState('8');
  const [payMethod, setPayMethod] = useState<'bank_transfer' | 'cash' | 'pos' | 'cheque' | 'other'>(
    'bank_transfer'
  );
  const [payRef, setPayRef] = useState('');
  const [payProofUrl, setPayProofUrl] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Reverse Manual Payment modal state
  const [reversingRow, setReversingRow] = useState<StudentProgrammeEnrollmentRow | null>(null);
  const [selectedReverseRef, setSelectedReverseRef] = useState('');
  const [reversalReason, setReversalReason] = useState('');
  const [submittingReversal, setSubmittingReversal] = useState(false);

  const cacheKey = useMemo(
    () =>
      [student.id, student.firebaseUid || '', student.studentsDocId || '', student.individualStudentDocId || '']
        .filter(Boolean)
        .join('|'),
    [student.id, student.firebaseUid, student.studentsDocId, student.individualStudentDocId]
  );

  const fetchEnrollmentsForStudent = useCallback(
    async (forceRefresh = false) => {
      if (!forceRefresh && studentEnrollmentsCache.has(cacheKey)) {
        setRows(studentEnrollmentsCache.get(cacheKey) || []);
        return;
      }

      setLoading(true);
      setError('');
      try {
        const docIds = Array.from(
          new Set([student.id, student.studentsDocId, student.individualStudentDocId].filter(Boolean) as string[])
        );
        const uidCandidates = Array.from(
          new Set([student.firebaseUid, student.id].filter(Boolean) as string[])
        );

        const queries: Promise<any>[] = [];
        for (const did of docIds.slice(0, 2)) {
          queries.push(
            getDocs(
              query(collection(db, 'programme_enrollments'), where('studentDocId', '==', did), limit(50))
            ).catch(() => null)
          );
        }
        for (const uid of uidCandidates.slice(0, 2)) {
          queries.push(
            getDocs(
              query(collection(db, 'programme_enrollments'), where('studentUid', '==', uid), limit(50))
            ).catch(() => null)
          );
        }

        const snaps = await Promise.all(queries);
        const deduped = new Map<string, StudentProgrammeEnrollmentRow>();

        for (const snap of snaps) {
          if (!snap?.docs) continue;
          for (const d of snap.docs) {
            if (deduped.has(d.id)) continue;
            const data = d.data() || {};
            const approvedFee = Math.max(0, Number(data.approvedFee ?? 0) || 0);
            const amountPaid = Math.max(0, Number(data.amountPaid ?? 0) || 0);
            const remainingBalance =
              data.remainingBalance !== undefined && data.remainingBalance !== null
                ? Math.max(0, Number(data.remainingBalance) || 0)
                : Math.max(0, approvedFee - amountPaid);
            const history = Array.isArray(data.paymentHistory) ? data.paymentHistory : [];
            const activeHistory = history.filter(
              (h: any) => h && h.reversed !== true && String(h.status || '').toUpperCase() !== 'REVERSED'
            );
            const latestActive =
              activeHistory.length > 0 ? activeHistory[activeHistory.length - 1] : null;

            deduped.set(d.id, {
              id: d.id,
              studentUid: String(data.studentUid || ''),
              studentDocId: String(data.studentDocId || ''),
              studentName: String(data.studentName || student.fullName),
              studentEmail: String(data.studentEmail || student.email || ''),
              programId: String(data.programId || ''),
              programTitle: String(data.programTitle || 'Untitled Programme'),
              billingResponsibility: String(data.billingResponsibility || 'STUDENT_SELF_FUNDED'),
              approvedFee,
              amountPaid,
              remainingBalance,
              paymentStatus: String(data.paymentStatus || 'UNPAID').toUpperCase(),
              enrollmentStatus: String(data.enrollmentStatus || 'PENDING_ADMIN_REVIEW').toUpperCase(),
              paymentRequired: data.paymentRequired !== false,
              feeSource: data.feeSource ? String(data.feeSource) : null,
              lastPaymentSource: data.lastPaymentSource ? String(data.lastPaymentSource) : null,
              lastPaidAt:
                String(data.lastPaidAt || latestActive?.paidAt || '').trim() || null,
              lastPaymentReference:
                String(data.lastPaymentReference || latestActive?.reference || '').trim() || null,
              paymentHistory: history,
            });
          }
        }

        const list = Array.from(deduped.values()).sort((a, b) =>
          a.programTitle.localeCompare(b.programTitle)
        );
        studentEnrollmentsCache.set(cacheKey, list);
        setRows(list);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to load programme payment records.'
        );
      } finally {
        setLoading(false);
      }
    },
    [cacheKey, student.email, student.firebaseUid, student.fullName, student.id, student.individualStudentDocId, student.studentsDocId]
  );

  useEffect(() => {
    void fetchEnrollmentsForStudent(false);
  }, [fetchEnrollmentsForStudent]);

  const openRecordModal = (row: StudentProgrammeEnrollmentRow) => {
    setRecordingRow(row);
    setPayAmount(row.remainingBalance > 0 ? String(row.remainingBalance) : '');
    setPayDate(new Date().toISOString().slice(0, 10));
    setPayDurationWeeks('8');
    setPayMethod('bank_transfer');
    setPayRef(`MAN-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`);
    setPayProofUrl('');
    setPayNotes('');
  };

  const openReverseModal = (row: StudentProgrammeEnrollmentRow) => {
    setReversingRow(row);
    const reversibleEntry = (row.paymentHistory || []).find((h) => {
      if (!h || h.reversed === true || String(h.status || '').toUpperCase() === 'REVERSED') return false;
      const src = String(h.paymentSource || '').toUpperCase();
      return src === 'MANUAL_ADMIN';
    });
    setSelectedReverseRef(String(reversibleEntry?.reference || ''));
    setReversalReason('');
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recordingRow) return;
    const numericAmount = Number(String(payAmount || '').replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error('Enter a valid payment amount greater than ₦0.');
      return;
    }
    if (!payRef.trim()) {
      toast.error('A unique payment reference is required.');
      return;
    }

    setSubmittingPayment(true);
    try {
      const durationWeeksNum = Math.max(1, Math.round(Number(payDurationWeeks || 8)));
      const resp = await billingPost<Record<string, any>>('billing-admin', {
        action: 'record_manual_payment',
        targetType: 'PROGRAMME_ENROLLMENT',
        targetId: recordingRow.id,
        amount: numericAmount,
        paymentDate: payDate,
        overrideEffectiveStartAt: payDate,
        durationWeeks: durationWeeksNum,
        paymentMethod: payMethod,
        reference: payRef.trim(),
        proofUrl: payProofUrl.trim() || null,
        notes: payNotes.trim(),
      });
      if ((resp as any)?.fallback) {
        throw new Error('Server billing backend is unavailable right now. Manual payment was not recorded.');
      }
      toast.success(`Verified manual payment of ${formatNaira(numericAmount)} recorded for ${recordingRow.programTitle}.`);
      setRecordingRow(null);
      studentEnrollmentsCache.delete(cacheKey);
      await fetchEnrollmentsForStudent(true);
      triggerEntitlementRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record manual payment.');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleReversePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingRow) return;
    if (!selectedReverseRef.trim()) {
      toast.error('Select a manual payment entry to reverse.');
      return;
    }
    if (!reversalReason.trim()) {
      toast.error('An explanation is required to reverse a manual payment.');
      return;
    }

    setSubmittingReversal(true);
    try {
      const resp = await billingPost<Record<string, any>>('billing-admin', {
        action: 'reverse_manual_payment',
        reference: selectedReverseRef.trim(),
        programmeEnrollmentId: reversingRow.id,
        reason: reversalReason.trim(),
      });
      if ((resp as any)?.fallback) {
        throw new Error('Server billing backend is unavailable right now. Reversal was not completed.');
      }
      toast.success(`Manual payment ${selectedReverseRef} reversed and balance recalculated.`);
      setReversingRow(null);
      studentEnrollmentsCache.delete(cacheKey);
      await fetchEnrollmentsForStudent(true);
      triggerEntitlementRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reverse manual payment.');
    } finally {
      setSubmittingReversal(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200/90 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CreditCard size={16} className="text-slate-700 dark:text-zinc-300" />
          <h4 className="text-xs font-bold text-slate-900 dark:text-white">
            Per-Programme Payments
          </h4>
          <span className="text-[11px] font-medium text-slate-400 dark:text-zinc-500">
            · Super Admin
          </span>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => {
            studentEnrollmentsCache.delete(cacheKey);
            void fetchEnrollmentsForStudent(true);
          }}
          className="min-h-8 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-bold text-slate-600 dark:text-zinc-300 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      <p className="text-[11px] text-slate-600 dark:text-slate-400">
        Each programme enrollment carries its own fee, payment balance, and billing responsibility. Paying or reversing one programme never alters another programme.
      </p>

      {loading ? (
        <div className="flex items-center justify-center py-6 text-xs text-slate-500 gap-2">
          <Loader2 size={15} className="animate-spin" />
          Loading programme payment records...
        </div>
      ) : error ? (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 p-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500">
          No individual programme enrolments found for {student.fullName}.
          {student.schoolName
            ? ` School-funded programmes for ${student.schoolName} are billed through the school workspace.`
            : ''}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <table className="w-full text-left border-collapse text-[11px]">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                <th className="px-3 py-2.5 font-bold">Programme</th>
                <th className="px-3 py-2.5 font-bold">Programme ID</th>
                <th className="px-3 py-2.5 font-bold">Responsibility</th>
                <th className="px-3 py-2.5 font-bold text-right">Approved Fee</th>
                <th className="px-3 py-2.5 font-bold text-right">Amount Paid</th>
                <th className="px-3 py-2.5 font-bold text-right">Remaining</th>
                <th className="px-3 py-2.5 font-bold">Payment Status</th>
                <th className="px-3 py-2.5 font-bold">Enrollment Status</th>
                <th className="px-3 py-2.5 font-bold">Source</th>
                <th className="px-3 py-2.5 font-bold">Last Payment</th>
                <th className="px-3 py-2.5 font-bold">Reference</th>
                <th className="px-3 py-2.5 font-bold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row) => {
                const resp = resolveResponsibilityMeta(row.billingResponsibility);
                const isComp = isComplimentaryEnrollment(row);
                const canRecordManual =
                  resp.code !== 'SCHOOL' && !isComp && row.remainingBalance > 0;
                const activeManualPayments = (row.paymentHistory || []).filter(
                  (h) =>
                    h &&
                    h.reversed !== true &&
                    String(h.status || '').toUpperCase() !== 'REVERSED' &&
                    String(h.paymentSource || '').toUpperCase() === 'MANUAL_ADMIN'
                );
                const hasManualHistory = activeManualPayments.length > 0;
                const displayPayStatus = isComp
                  ? 'COMPLIMENTARY'
                  : resp.code === 'SCHOOL'
                  ? 'SCHOOL_COVERED'
                  : row.paymentStatus;

                return (
                  <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {row.programTitle}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px] text-slate-500 whitespace-nowrap">
                      {row.programId || row.id}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`text-[11px] font-semibold ${resp.badgeClass}`}>
                        {resp.label}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                      {isComp ? '₦0 (Free)' : formatNaira(row.approvedFee)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {formatNaira(row.amountPaid)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                      {isComp ? '₦0' : formatNaira(row.remainingBalance)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`text-[11px] font-bold uppercase ${
                          displayPayStatus === 'PAID'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : displayPayStatus === 'PARTIALLY_PAID'
                            ? 'text-amber-700 dark:text-amber-400'
                            : displayPayStatus === 'COMPLIMENTARY' || displayPayStatus === 'SCHOOL_COVERED'
                            ? 'text-slate-600 dark:text-zinc-300'
                            : 'text-[#B91C1C] dark:text-red-400'
                        }`}
                      >
                        {displayPayStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600 dark:text-zinc-300 font-semibold">
                      {row.enrollmentStatus.replace(/_/g, ' ')}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600 dark:text-zinc-300">
                      {resolvePaymentSourceLabel(row)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600 dark:text-zinc-300">
                      {formatShortDate(row.lastPaidAt)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px] text-slate-500 whitespace-nowrap">
                      {row.lastPaymentReference || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {canRecordManual && (
                          <button
                            type="button"
                            onClick={() => openRecordModal(row)}
                            className="px-2.5 py-1 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] dark:bg-white dark:text-[#0F172A] text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Banknote size={11} />
                            Record Manual
                          </button>
                        )}
                        {hasManualHistory && (
                          <button
                            type="button"
                            onClick={() => openReverseModal(row)}
                            className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/30 hover:bg-red-100 text-[#B91C1C] dark:text-red-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw size={11} />
                            Reverse
                          </button>
                        )}
                        {resp.code === 'SCHOOL' && (
                          <span className="text-[10px] text-slate-400 italic">
                            Billed via School
                          </span>
                        )}
                        {isComp && resp.code !== 'SCHOOL' && (
                          <span className="text-[10px] text-slate-400 italic">
                            Complimentary
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Record Manual Payment Modal */}
      {recordingRow && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h5 className="text-sm font-black text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <ShieldCheck size={16} className="text-emerald-600" />
                  Record Verified Manual Payment
                </h5>
                <p className="text-xs text-slate-500 mt-0.5">
                  {student.fullName} · <strong>{recordingRow.programTitle}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecordingRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs">
              <div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Approved Fee</div>
                <div className="font-black">{formatNaira(recordingRow.approvedFee)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Already Paid</div>
                <div className="font-black text-emerald-600">{formatNaira(recordingRow.amountPaid)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Remaining</div>
                <div className="font-black text-rose-600">{formatNaira(recordingRow.remainingBalance)}</div>
              </div>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Amount Paid (NGN) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={recordingRow.remainingBalance || undefined}
                    step="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Effective Start / Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Duration (Weeks) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="104"
                    required
                    value={payDurationWeeks}
                    onChange={(e) => setPayDurationWeeks(e.target.value)}
                    className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
                  />
                </div>
              </div>

              {(() => {
                const startDateObj = payDate ? new Date(`${payDate}T00:00:00`) : null;
                const weeksNum = Math.max(1, Math.round(Number(payDurationWeeks || 8)));
                if (!startDateObj || Number.isNaN(startDateObj.getTime())) return null;
                const endDateObj = new Date(startDateObj.getTime() + weeksNum * 7 * 24 * 60 * 60 * 1000);
                const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
                return (
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div>
                      <div className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                        Calculated Payment Validity Period
                      </div>
                      <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                        {fmt(startDateObj)} → {fmt(endDateObj)} ({weeksNum} week{weeksNum === 1 ? '' : 's'})
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {[4, 8, 12].map((wk) => (
                        <button
                          key={wk}
                          type="button"
                          onClick={() => setPayDurationWeeks(String(wk))}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            weeksNum === wk
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {wk}w
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Payment Method *
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as any)}
                    className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
                  >
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="cash">Cash</option>
                    <option value="pos">POS</option>
                    <option value="cheque">Cheque</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Unique Reference *
                  </label>
                  <input
                    type="text"
                    required
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Optional Payment Proof URL
                </label>
                <input
                  type="url"
                  value={payProofUrl}
                  onChange={(e) => setPayProofUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Administrative Notes
                </label>
                <textarea
                  rows={2}
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Verified bank credit receipt..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRecordingRow(null)}
                  className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="min-h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black inline-flex items-center gap-2"
                >
                  {submittingPayment ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  Record Verified Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Auditable Manual Payment Reversal Modal */}
      {reversingRow && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h5 className="text-sm font-black text-rose-700 dark:text-rose-400 inline-flex items-center gap-2">
                  <AlertTriangle size={16} />
                  Auditable Manual Payment Reversal
                </h5>
                <p className="text-xs text-slate-500 mt-0.5">
                  {student.fullName} · <strong>{reversingRow.programTitle}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReversingRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>

            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 p-3 text-[11px] text-amber-800 dark:text-amber-200">
              Original payment records are never deleted. Reversing marks the selected manual entry as <strong>REVERSED</strong>, records an audit log, and recalculates paid totals and enrolment status atomically. Paystack payments cannot be reversed here.
            </div>

            <form onSubmit={handleReversePayment} className="space-y-3 text-xs">
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(reversingRow.paymentHistory || []).map((entry, idx) => {
                  const ref = String(entry?.reference || `entry-${idx}`);
                  const isManual = String(entry?.paymentSource || '').toUpperCase() === 'MANUAL_ADMIN';
                  const isAlreadyReversed =
                    entry?.reversed === true || String(entry?.status || '').toUpperCase() === 'REVERSED';
                  const selectable = isManual && !isAlreadyReversed;
                  return (
                    <label
                      key={ref}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                        selectable
                          ? 'border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          : 'border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 opacity-65 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="radio"
                          name="reverseRef"
                          disabled={!selectable}
                          checked={selectedReverseRef === ref}
                          onChange={() => setSelectedReverseRef(ref)}
                        />
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-[11px] truncate">{ref}</div>
                          <div className="text-[10px] text-slate-500">
                            {formatNaira(Number(entry?.baseAmount ?? entry?.amount ?? 0))} ·{' '}
                            {formatShortDate(entry?.paidAt)} ·{' '}
                            {isManual ? 'Manual Admin' : 'Paystack / Gateway'}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-black uppercase shrink-0">
                        {isAlreadyReversed
                          ? 'Already Reversed'
                          : !isManual
                          ? 'Use Paystack Refund'
                          : 'Reversible'}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Required Reversal Explanation *
                </label>
                <textarea
                  rows={2}
                  required
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  placeholder="Explain why this manual payment entry is being reversed..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReversingRow(null)}
                  className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingReversal || !selectedReverseRef}
                  className="min-h-10 px-5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-black inline-flex items-center gap-2"
                >
                  {submittingReversal ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                  Confirm Reversal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
