import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Clock,
  Gift,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { auth, getDatabaseHeaders } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import {
  ABSENCE_REASON_LABELS,
  type AbsenceReasonCode,
} from '../../../api/_lib/missed-class-core';
import { ORG_DEFAULT_TIME_ZONE } from '../../../api/_lib/timezone-core';

interface MissedClassAllowanceRow {
  id: string;
  studentId: string;
  studentName: string;
  programId: string;
  programTitle: string;
  entitlementYearKey: string;
  windowStartKey: string;
  windowEndKey: string;
  sessionsPerWeek?: number;
  sessionsPerBillingCycle?: number;
  annualCap: number;
  annualAllowanceCapOverride?: number | null;
  creditedCount: number;
  remainingAllowance: number;
  forfeitedCount: number;
  sameWeekDeliveredCount: number;
  sameWeekPendingCount: number;
  complimentaryAwardId?: string | null;
  complimentaryAwardStatus?: string | null;
  scheduleTimeZone?: string;
}

interface MissedClassLedgerRow {
  id: string;
  allowanceId: string;
  studentId: string;
  studentName: string;
  programTitle: string;
  occurrenceDateKey: string;
  weekStartKey: string;
  weekEndKey: string;
  attendanceStatus: 'ABSENT' | 'EXCUSED';
  absenceReasonCode: AbsenceReasonCode;
  eligibleForBank: boolean;
  sameWeekReplacementRequested?: boolean;
  status: string;
  forfeitReason?: string | null;
  notes?: string;
  reversalReason?: string | null;
}

interface ComplimentaryAwardRow {
  id: string;
  allowanceId: string;
  studentId: string;
  studentName: string;
  programTitle: string;
  entitlementYearKey: string;
  annualCapAtAward: number;
  creditedCountAtAward: number;
  status: 'EARNED' | 'APPLIED' | 'EXPIRED' | 'REVOKED';
  redemptionMode?: string | null;
  earnedAt: string;
  appliedAt?: string | null;
  bookedSessionCount?: number;
  deferredToDueDate?: string | null;
  requiresAdminReview?: boolean;
}

interface TutorOption {
  id: string;
  name: string;
}

interface MissedClassBankPanelProps {
  mode: 'admin' | 'staff' | 'student' | 'parent';
  studentId?: string;
  tutors?: TutorOption[];
  compact?: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  SAME_WEEK_MAKEUP_PENDING: 'Same-Week Make-Up Pending',
  SAME_WEEK_MAKEUP_DELIVERED: 'Same-Week Recovery Delivered',
  MISSED_CLASS_CREDITED: 'Credited to Bank',
  MISSED_CLASS_FORFEITED: 'Forfeited',
  REVERSED: 'Reversed',
};

export const MissedClassBankPanel: React.FC<MissedClassBankPanelProps> = ({
  mode,
  studentId,
  tutors = [],
  compact = false,
}) => {
  const { toast } = useToast();
  const { effectiveTimeZone } = useTimeZone();

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [allowances, setAllowances] = useState<MissedClassAllowanceRow[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<MissedClassLedgerRow[]>([]);
  const [awards, setAwards] = useState<ComplimentaryAwardRow[]>([]);

  // Admin modals
  const [capTarget, setCapTarget] = useState<MissedClassAllowanceRow | null>(null);
  const [capInput, setCapInput] = useState('');
  const [capReason, setCapReason] = useState('');

  const [ledgerActionTarget, setLedgerActionTarget] = useState<{
    entry: MissedClassLedgerRow;
    operation: 'REVERSE' | 'CONVERT';
  } | null>(null);
  const [ledgerReason, setLedgerReason] = useState('');
  const [convertReasonCode, setConvertReasonCode] = useState<AbsenceReasonCode>('STUDENT_EXCUSED');
  const [convertForceEligible, setConvertForceEligible] = useState(true);

  const [bookingAward, setBookingAward] = useState<ComplimentaryAwardRow | null>(null);
  const [bookingForm, setBookingForm] = useState({
    startDate: new Date().toISOString().slice(0, 10),
    startTime: '16:00',
    endTime: '17:00',
    weeks: 4,
    tutorId: '',
    tutorName: '',
    deliveryMode: 'online' as 'online' | 'physical',
    meetingLink: '',
    locationRoom: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const user = auth.currentUser;
      const token = user ? await user.getIdToken() : '';
      if (!token) {
        setAllowances([]);
        setLedgerEntries([]);
        setAwards([]);
        return;
      }
      const queryStr = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
      const res = await fetch(`/.netlify/functions/missed-class-admin${queryStr}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          ...getDatabaseHeaders(),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not load Missed Class Bank.');
      setAllowances(Array.isArray(data.allowances) ? data.allowances : []);
      setLedgerEntries(Array.isArray(data.ledgerEntries) ? data.ledgerEntries : []);
      setAwards(Array.isArray(data.complimentaryAwards) ? data.complimentaryAwards : []);
    } catch (err: any) {
      if (mode === 'admin') {
        toast.error(err?.message || 'Unable to load Missed Class Bank records.');
      }
    } finally {
      setLoading(false);
    }
  }, [studentId, mode, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const callAction = async (payload: Record<string, any>) => {
    const user = auth.currentUser;
    const token = user ? await user.getIdToken() : '';
    if (!token) throw new Error('Authentication required.');
    const res = await fetch('/.netlify/functions/missed-class-admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Action failed.');
    return data;
  };

  const handleSaveCapOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capTarget) return;
    setBusyId(capTarget.id);
    try {
      await callAction({
        action: 'configure_allowance',
        allowanceId: capTarget.id,
        annualAllowanceCapOverride: capInput.trim() === '' ? null : Number(capInput),
        reason: capReason.trim() || 'Admin annual missed-class cap adjustment',
      });
      toast.success('Annual Missed Class Bank cap updated and ledger recalculated.');
      setCapTarget(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update cap.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitLedgerAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerActionTarget) return;
    if (!ledgerReason.trim()) {
      return toast.error('Please provide an audit reason.');
    }
    setBusyId(ledgerActionTarget.entry.id);
    try {
      await callAction({
        action: 'reverse_or_convert_entry',
        entryId: ledgerActionTarget.entry.id,
        operation: ledgerActionTarget.operation,
        absenceReasonCode:
          ledgerActionTarget.operation === 'CONVERT' ? convertReasonCode : undefined,
        forceEligible:
          ledgerActionTarget.operation === 'CONVERT' ? convertForceEligible : undefined,
        reason: ledgerReason.trim(),
      });
      toast.success(
        ledgerActionTarget.operation === 'REVERSE'
          ? 'Missed-class entry reversed and bank balance recalculated.'
          : 'Missed-class eligibility updated and bank balance recalculated.'
      );
      setLedgerActionTarget(null);
      setLedgerReason('');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update ledger entry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkSameWeekDelivered = async (entry: MissedClassLedgerRow) => {
    setBusyId(entry.id);
    try {
      await callAction({
        action: 'mark_same_week_delivered',
        entryId: entry.id,
        replacementDateKey: entry.occurrenceDateKey,
        reason: 'Same-week replacement class delivered; bank deduction waived.',
      });
      toast.success('Same-week replacement recorded. Missed Class Bank deduction waived.');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to record same-week replacement.');
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyBillingExtension = async (award: ComplimentaryAwardRow) => {
    setBusyId(award.id);
    try {
      const res = await callAction({
        action: 'apply_billing_extension',
        awardId: award.id,
        reason: 'Non-cash complimentary make-up month billing cycle extension',
      });
      toast.success(
        `Applied 1-cycle non-cash billing extension (new due date: ${
          res.nextDueDateKey || 'updated'
        }).`
      );
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to extend billing cycle.');
    } finally {
      setBusyId(null);
    }
  };

  const handleScheduleComplimentaryMakeUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingAward) return;
    setBusyId(bookingAward.id);
    try {
      const matchedTutor = tutors.find((t) => t.id === bookingForm.tutorId);
      const res = await callAction({
        action: 'schedule_complimentary_makeup',
        awardId: bookingAward.id,
        startDate: bookingForm.startDate,
        startTime: bookingForm.startTime,
        endTime: bookingForm.endTime,
        weeks: bookingForm.weeks,
        tutorId: bookingForm.tutorId || undefined,
        tutorName: matchedTutor?.name || bookingForm.tutorName || undefined,
        deliveryMode: bookingForm.deliveryMode,
        meetingLink: bookingForm.deliveryMode === 'online' ? bookingForm.meetingLink : '',
        locationRoom: bookingForm.deliveryMode === 'physical' ? bookingForm.locationRoom : '',
        scheduleTimeZone: effectiveTimeZone || ORG_DEFAULT_TIME_ZONE,
      });
      toast.success(
        `Booked ${res.bookedSessionCount || 1} complimentary make-up session(s) without additional tuition charges.`
      );
      setBookingAward(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to schedule complimentary make-up sessions.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-6 flex items-center gap-2.5 text-xs text-slate-500">
        <Loader2 size={15} className="animate-spin text-[#B91C1C]" />
        <span>Loading Missed-Class Bank &amp; Make-Up Allowance…</span>
      </div>
    );
  }

  if (compact && allowances.length === 0 && ledgerEntries.length === 0 && awards.length === 0) {
    return null;
  }

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
            <Gift size={16} className="text-[#B91C1C]" />
            <span>Missed-Class Bank &amp; Complimentary Make-Up Policy</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Same-week recoveries (Mon–Sun) waive bank deductions. Reaching the annual programme cap earns one complimentary make-up month or billing deferral.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw size={12} />
          <span>Refresh</span>
        </button>
      </div>

      {allowances.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          No missed-class bank activity recorded yet for the current entitlement year.
        </div>
      ) : (
        <div className="p-5 space-y-6">
          {/* Allowance Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {allowances.map((a) => {
              const pct = Math.min(100, Math.round((a.creditedCount / Math.max(1, a.annualCap)) * 100));
              const award = awards.find((w) => w.allowanceId === a.id);
              return (
                <div
                  key={a.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/50 dark:bg-slate-900/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {a.studentName} · {a.programTitle}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Entitlement Year: {a.windowStartKey} to {a.windowEndKey}
                      </p>
                    </div>
                    {mode === 'admin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCapTarget(a);
                          setCapInput(
                            a.annualAllowanceCapOverride ? String(a.annualAllowanceCapOverride) : ''
                          );
                          setCapReason('');
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 hover:border-[#B91C1C] cursor-pointer shrink-0"
                      >
                        <SlidersHorizontal size={11} />
                        <span>Cap</span>
                      </button>
                    )}
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-bold tabular-nums">
                      <span className="text-slate-700 dark:text-slate-200">
                        {a.creditedCount} / {a.annualCap} Credited Misses
                      </span>
                      <span className="text-slate-500">
                        {a.remainingAllowance} remaining
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-[#B91C1C] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] tabular-nums">
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                      <span className="text-slate-400 block">Same-Week Waived</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {a.sameWeekDeliveredCount}
                      </span>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                      <span className="text-slate-400 block">Pending Recovery</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {a.sameWeekPendingCount}
                      </span>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                      <span className="text-slate-400 block">Forfeited</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {a.forfeitedCount}
                      </span>
                    </div>
                  </div>

                  {award && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-black text-slate-900 dark:text-white">
                          Complimentary Make-Up Month: {award.status}
                        </span>
                        {award.redemptionMode && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            {award.redemptionMode === 'BILLING_CYCLE_EXTENSION'
                              ? `Next Due Extended${award.deferredToDueDate ? ` to ${award.deferredToDueDate.slice(0, 10)}` : ''}`
                              : `${award.bookedSessionCount || 0} Make-Up Sessions Booked`}
                          </span>
                        )}
                      </div>
                      {award.requiresAdminReview && (
                        <p className="text-[11px] font-semibold text-[#B91C1C]">
                          Attendance reversal dropped count below cap after redemption — admin review flagged.
                        </p>
                      )}
                      {mode === 'admin' && award.status === 'EARNED' && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busyId === award.id}
                            onClick={() => {
                              setBookingAward(award);
                              setBookingForm((prev) => ({
                                ...prev,
                                tutorId: tutors[0]?.id || '',
                                tutorName: tutors[0]?.name || '',
                              }));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CalendarPlus size={12} />
                            <span>Book Make-Up Month</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === award.id}
                            onClick={() => void handleApplyBillingExtension(award)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1.5 hover:border-[#1E293B] cursor-pointer disabled:opacity-50"
                          >
                            <Clock size={12} />
                            <span>Defer Next Billing Cycle (+1 Month)</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Ledger Table */}
          {ledgerEntries.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <History size={13} />
                <span>Missed-Class Audit Ledger ({ledgerEntries.length})</span>
              </h3>
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 text-[11px] uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">Date</th>
                      <th className="py-2.5 px-3 font-bold">Student &amp; Programme</th>
                      <th className="py-2.5 px-3 font-bold">Reason</th>
                      <th className="py-2.5 px-3 font-bold">Recovery Window</th>
                      <th className="py-2.5 px-3 font-bold">Status</th>
                      {(mode === 'admin' || mode === 'staff') && (
                        <th className="py-2.5 px-3 font-bold text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ledgerEntries.slice(0, 50).map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                          {entry.occurrenceDateKey}
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-bold text-slate-900 dark:text-white">{entry.studentName}</p>
                          <p className="text-[11px] text-slate-500">{entry.programTitle}</p>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {ABSENCE_REASON_LABELS[entry.absenceReasonCode] || entry.absenceReasonCode}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                          {entry.weekStartKey} – {entry.weekEndKey}
                        </td>
                        <td className="py-2.5 px-3 font-bold">
                          <span
                            className={
                              entry.status === 'MISSED_CLASS_CREDITED'
                                ? 'text-[#B91C1C]'
                                : entry.status === 'SAME_WEEK_MAKEUP_DELIVERED'
                                  ? 'text-slate-900 dark:text-white'
                                  : 'text-slate-500'
                            }
                          >
                            {STATUS_LABELS[entry.status] || entry.status}
                          </span>
                          {entry.forfeitReason && entry.status === 'MISSED_CLASS_FORFEITED' && (
                            <span className="block text-[10px] font-normal text-slate-400">
                              {entry.forfeitReason}
                            </span>
                          )}
                        </td>
                        {(mode === 'admin' || mode === 'staff') && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {entry.status !== 'REVERSED' &&
                                entry.status !== 'SAME_WEEK_MAKEUP_DELIVERED' && (
                                  <button
                                    type="button"
                                    disabled={busyId === entry.id}
                                    onClick={() => void handleMarkSameWeekDelivered(entry)}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:border-[#1E293B] cursor-pointer inline-flex items-center gap-1"
                                    title="Mark Same-Week Make-Up Delivered"
                                  >
                                    <CheckCircle2 size={11} />
                                    <span>Same-Week Done</span>
                                  </button>
                                )}
                              {mode === 'admin' && entry.status !== 'REVERSED' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLedgerActionTarget({ entry, operation: 'CONVERT' });
                                      setConvertReasonCode(entry.absenceReasonCode);
                                      setConvertForceEligible(true);
                                      setLedgerReason('');
                                    }}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:border-[#1E293B] cursor-pointer"
                                  >
                                    Convert
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLedgerActionTarget({ entry, operation: 'REVERSE' });
                                      setLedgerReason('');
                                    }}
                                    className="px-2 py-1 rounded border border-red-200 dark:border-red-900/50 text-[11px] font-bold text-[#B91C1C] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <RotateCcw size={11} />
                                    <span>Reverse</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Override Annual Cap */}
      {capTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCapOverride}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Configure Annual Missed-Class Cap
              </h3>
              <button type="button" onClick={() => setCapTarget(null)}>
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {capTarget.studentName} · {capTarget.programTitle}. Default cycle count is{' '}
              <strong>{capTarget.sessionsPerBillingCycle || capTarget.annualCap}</strong> sessions. Leave blank to restore default.
            </p>
            <div>
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                Annual Allowance Cap Override (Sessions)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
                placeholder={String(capTarget.sessionsPerBillingCycle || capTarget.annualCap)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                Audit Reason
              </label>
              <input
                type="text"
                required
                value={capReason}
                onChange={(e) => setCapReason(e.target.value)}
                placeholder="e.g. Bespoke annual timetable allowance"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCapTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === capTarget.id}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold cursor-pointer"
              >
                Save &amp; Recalculate
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Reverse / Convert Ledger Entry */}
      {ledgerActionTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitLedgerAction}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                {ledgerActionTarget.operation === 'REVERSE'
                  ? 'Reverse Missed-Class Ledger Entry'
                  : 'Convert Absence Reason / Eligibility'}
              </h3>
              <button type="button" onClick={() => setLedgerActionTarget(null)}>
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {ledgerActionTarget.entry.studentName} · {ledgerActionTarget.entry.occurrenceDateKey}
            </p>
            {ledgerActionTarget.operation === 'CONVERT' && (
              <>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    Absence Classification
                  </label>
                  <select
                    value={convertReasonCode}
                    onChange={(e) => setConvertReasonCode(e.target.value as AbsenceReasonCode)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold"
                  >
                    {Object.entries(ABSENCE_REASON_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={convertForceEligible}
                    onChange={(e) => setConvertForceEligible(e.target.checked)}
                    className="rounded border-slate-300 text-[#B91C1C]"
                  />
                  <span>Grant bank credit eligibility override</span>
                </label>
              </>
            )}
            <div>
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                Mandatory Audit Reason
              </label>
              <input
                type="text"
                required
                value={ledgerReason}
                onChange={(e) => setLedgerReason(e.target.value)}
                placeholder="Reason for adjustment or reversal"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLedgerActionTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === ledgerActionTarget.entry.id}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Schedule Complimentary Make-Up Month */}
      {bookingAward && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleScheduleComplimentaryMakeUp}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Book Complimentary Make-Up Month
                </h3>
                <p className="text-xs text-slate-500">
                  {bookingAward.studentName} · {bookingAward.programTitle} (zero tuition charge; conflict-checked)
                </p>
              </div>
              <button type="button" onClick={() => setBookingAward(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="text-[11px] font-bold block mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={bookingForm.startDate}
                  onChange={(e) => setBookingForm({ ...bookingForm, startDate: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold block mb-1">Start Time</label>
                <input
                  type="time"
                  required
                  value={bookingForm.startTime}
                  onChange={(e) => setBookingForm({ ...bookingForm, startTime: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold block mb-1">End Time</label>
                <input
                  type="time"
                  required
                  value={bookingForm.endTime}
                  onChange={(e) => setBookingForm({ ...bookingForm, endTime: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold block mb-1">Weeks</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={bookingForm.weeks}
                  onChange={(e) =>
                    setBookingForm({ ...bookingForm, weeks: Math.max(1, Number(e.target.value) || 4) })
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold tabular-nums"
                />
              </div>
            </div>

            {tutors.length > 0 && (
              <div>
                <label className="text-[11px] font-bold block mb-1">Assigned Tutor</label>
                <select
                  value={bookingForm.tutorId}
                  onChange={(e) => {
                    const t = tutors.find((x) => x.id === e.target.value);
                    setBookingForm({
                      ...bookingForm,
                      tutorId: e.target.value,
                      tutorName: t?.name || '',
                    });
                  }}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold"
                >
                  <option value="">Use student’s assigned tutor</option>
                  {tutors.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold block mb-1">Delivery Mode</label>
                <select
                  value={bookingForm.deliveryMode}
                  onChange={(e) =>
                    setBookingForm({
                      ...bookingForm,
                      deliveryMode: e.target.value as 'online' | 'physical',
                    })
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-bold"
                >
                  <option value="online">Online Classroom</option>
                  <option value="physical">Physical Studio</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold block mb-1">
                  {bookingForm.deliveryMode === 'online' ? 'Meeting Link' : 'Studio Room'}
                </label>
                <input
                  type="text"
                  value={
                    bookingForm.deliveryMode === 'online'
                      ? bookingForm.meetingLink
                      : bookingForm.locationRoom
                  }
                  onChange={(e) =>
                    setBookingForm(
                      bookingForm.deliveryMode === 'online'
                        ? { ...bookingForm, meetingLink: e.target.value }
                        : { ...bookingForm, locationRoom: e.target.value }
                    )
                  }
                  placeholder={
                    bookingForm.deliveryMode === 'online' ? 'https://meet.google.com/...' : 'Studio Lab 1'
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBookingAward(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === bookingAward.id}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
              >
                {busyId === bookingAward.id ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <CalendarPlus size={13} />
                )}
                <span>Confirm Make-Up Booking</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};

export default MissedClassBankPanel;
