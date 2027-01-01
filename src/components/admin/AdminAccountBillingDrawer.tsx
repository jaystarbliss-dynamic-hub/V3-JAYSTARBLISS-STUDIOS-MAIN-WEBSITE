import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  CheckSquare,
  CreditCard,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  Receipt,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { billingPost, formatNaira } from '../../lib/billing';
import { useToast } from '../../contexts/ToastContext';
import { triggerEntitlementRefresh } from '../../contexts/SubscriptionEntitlementContext';
import { ParentTempAccessModal } from './billing/ParentTempAccessModal';

export interface AccountDrawerTarget {
  accountType: 'PARENT' | 'PARENT_CHILD' | 'INDIVIDUAL_STUDENT' | 'SCHOOL' | string;
  accountId: string;
  parentId?: string | null;
  accountName: string;
}

interface AdminAccountBillingDrawerProps {
  open: boolean;
  target: AccountDrawerTarget | null;
  onClose: () => void;
  onRefreshParent?: () => void;
  onOpenLock?: (target: AccountDrawerTarget) => void;
  onOpenManageRestrictions?: (target: AccountDrawerTarget) => void;
}

const VALID_METHODS = [
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
  { value: 'POS', label: 'POS Terminal' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'OTHER', label: 'Other Offline Method' },
];

const formatShortDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
};

const addWeeksPreview = (dateStr: string, weeks: number) => {
  const base = dateStr ? new Date(dateStr) : new Date();
  if (Number.isNaN(base.getTime())) return '—';
  const end = new Date(base.getTime() + Math.max(1, weeks) * 7 * 24 * 60 * 60 * 1000);
  return end.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const AdminAccountBillingDrawer: React.FC<AdminAccountBillingDrawerProps> = ({
  open,
  target,
  onClose,
  onRefreshParent,
  onOpenLock,
  onOpenManageRestrictions,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [details, setDetails] = useState<any | null>(null);

  // Selected parent-funded programme keys (`${childId}::${programmeKey}`)
  const [selectedProgrammeIds, setSelectedProgrammeIds] = useState<string[]>([]);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});

  // Batch Manual Payment Review modal
  const [reviewOpen, setReviewOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [durationWeeks, setDurationWeeks] = useState('4');
  const [reference, setReference] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline programme payer assignment (School vs Parent vs Complimentary)
  const [editingPayerKey, setEditingPayerKey] = useState<string | null>(null);
  const [draftBillingSource, setDraftBillingSource] = useState<'SCHOOL_FUNDED' | 'PARENT_FUNDED' | 'COMPLIMENTARY'>('PARENT_FUNDED');
  const [draftFeeAmount, setDraftFeeAmount] = useState<string>('');
  const [savingPayer, setSavingPayer] = useState(false);

  // Temporary parent portal access modal
  const [tempAccessOpen, setTempAccessOpen] = useState(false);

  const loadDetails = useCallback(async () => {
    if (!open || !target) return;
    setLoading(true);
    setError('');
    try {
      const normalizedType =
        target.accountType === 'PARENT_CHILD' ? 'PARENT' : target.accountType;
      const effectiveId =
        target.accountType === 'PARENT_CHILD' && target.parentId
          ? target.parentId
          : target.accountId;

      const res = await billingPost<any>('billing-admin', {
        action: 'get_account_billing_details',
        accountType: normalizedType,
        accountId: effectiveId,
        parentId: target.parentId || (normalizedType === 'PARENT' ? effectiveId : undefined),
        accountName: target.accountName,
      });

      if (res?.fallback) {
        setError('Billing admin backend is temporarily unavailable.');
        setDetails(null);
        return;
      }

      setDetails(res);
      setSelectedProgrammeIds([]);
      setCustomAmounts({});
    } catch (err: any) {
      setError(err?.message || 'Unable to load account billing details.');
      setDetails(null);
    } finally {
      setLoading(false);
    }
  }, [open, target]);

  useEffect(() => {
    if (open && target) {
      void loadDetails();
    } else {
      setDetails(null);
      setSelectedProgrammeIds([]);
      setReviewOpen(false);
      setError('');
    }
  }, [open, target, loadDetails]);

  const childrenList: any[] = useMemo(
    () => (Array.isArray(details?.children) ? details.children : []),
    [details]
  );

  const allEligibleProgrammes = useMemo(() => {
    const items: Array<{ child: any; prog: any; key: string; defaultAmount: number }> = [];
    childrenList.forEach((child) => {
      (child.programmes || []).forEach((prog: any) => {
        if (prog.billingSource !== 'PARENT_FUNDED' || !prog.isEligibleForManualPayment) return;
        const defaultAmount = Number(prog.remainingBalance || prog.feeAmount || 0);
        items.push({
          child,
          prog,
          key: String(prog.id),
          defaultAmount: defaultAmount > 0 ? defaultAmount : 0,
        });
      });
    });
    return items;
  }, [childrenList]);

  const programmeStatusCounts = useMemo(() => {
    let paid = 0;
    let partial = 0;
    let unpaid = 0;
    let schoolBilled = 0;
    let complimentary = 0;
    childrenList.forEach((child) => {
      (child.programmes || []).forEach((prog: any) => {
        if (prog.billingSource === 'SCHOOL_FUNDED') {
          schoolBilled += 1;
        } else if (prog.billingSource === 'COMPLIMENTARY') {
          complimentary += 1;
        } else if (prog.status === 'PAID' || prog.isPaid) {
          paid += 1;
        } else if (prog.status === 'PARTIALLY_PAID') {
          partial += 1;
        } else {
          unpaid += 1;
        }
      });
    });
    return { paid, partial, unpaid, schoolBilled, complimentary };
  }, [childrenList]);

  const openPayerEditor = (prog: any) => {
    const current =
      prog.billingSource === 'SCHOOL_FUNDED'
        ? 'SCHOOL_FUNDED'
        : prog.billingSource === 'COMPLIMENTARY'
          ? 'COMPLIMENTARY'
          : 'PARENT_FUNDED';
    setEditingPayerKey(String(prog.id));
    setDraftBillingSource(current);
    const suggested = Number(prog.feeAmount || 0) > 0 ? prog.feeAmount : Number(prog.catalogFee || 0);
    setDraftFeeAmount(suggested > 0 ? String(suggested) : '');
  };

  const handleSavePayer = async (child: any, prog: any) => {
    if (!details?.account?.id) return;
    const trimmedFee = draftFeeAmount.trim();
    if (draftBillingSource === 'PARENT_FUNDED' && trimmedFee !== '') {
      const parsed = Number(trimmedFee);
      if (!Number.isFinite(parsed) || parsed < 0) {
        toast('Enter a valid non-negative parent fee amount.', 'error');
        return;
      }
    }
    setSavingPayer(true);
    try {
      const res = await billingPost<any>('billing-admin', {
        action: 'set_programme_billing_source',
        parentId: details.account.id,
        childId: child.childId,
        programmeEnrollmentId: prog.programmeEnrollmentId || undefined,
        programId: prog.programId,
        programName: prog.programName,
        billingSource: draftBillingSource,
        feeAmount:
          draftBillingSource === 'PARENT_FUNDED' && trimmedFee !== ''
            ? Number(trimmedFee)
            : undefined,
      });
      if (res?.error) {
        toast(res.error, 'error');
        return;
      }
      const label =
        draftBillingSource === 'SCHOOL_FUNDED'
          ? 'School-Sponsored'
          : draftBillingSource === 'COMPLIMENTARY'
            ? 'Complimentary'
            : 'Parent-Paid';
      toast(`Updated "${prog.programName}" for ${child.childName} to ${label}.`, 'success');
      setEditingPayerKey(null);
      await loadDetails();
      triggerEntitlementRefresh();
      onRefreshParent?.();
    } catch (err: any) {
      toast(err?.message || 'Could not update programme billing responsibility.', 'error');
    } finally {
      setSavingPayer(false);
    }
  };

  const selectedEntries = useMemo(() => {
    const set = new Set(selectedProgrammeIds);
    return allEligibleProgrammes.filter((entry) => set.has(entry.key));
  }, [allEligibleProgrammes, selectedProgrammeIds]);

  const combinedSelectedTotal = useMemo(() => {
    return selectedEntries.reduce((acc, entry) => {
      const custom = customAmounts[entry.key];
      const val = custom !== undefined && custom !== '' ? Number(custom) : entry.defaultAmount;
      return acc + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
  }, [selectedEntries, customAmounts]);

  const toggleProgramme = (key: string, defaultAmount: number) => {
    setSelectedProgrammeIds((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key);
      }
      setCustomAmounts((amtPrev) =>
        amtPrev[key] !== undefined ? amtPrev : { ...amtPrev, [key]: String(defaultAmount || '') }
      );
      return [...prev, key];
    });
  };

  const toggleChildAllEligible = (child: any) => {
    const childEligible = allEligibleProgrammes.filter((e) => e.child.childId === child.childId);
    if (childEligible.length === 0) return;
    const allChecked = childEligible.every((e) => selectedProgrammeIds.includes(e.key));
    if (allChecked) {
      const keysToRemove = new Set(childEligible.map((e) => e.key));
      setSelectedProgrammeIds((prev) => prev.filter((k) => !keysToRemove.has(k)));
    } else {
      const nextAmounts = { ...customAmounts };
      const nextIds = new Set(selectedProgrammeIds);
      childEligible.forEach((e) => {
        nextIds.add(e.key);
        if (nextAmounts[e.key] === undefined) {
          nextAmounts[e.key] = String(e.defaultAmount || '');
        }
      });
      setCustomAmounts(nextAmounts);
      setSelectedProgrammeIds(Array.from(nextIds));
    }
  };

  const selectAllEligible = () => {
    const nextAmounts = { ...customAmounts };
    const nextIds: string[] = [];
    allEligibleProgrammes.forEach((e) => {
      nextIds.push(e.key);
      if (nextAmounts[e.key] === undefined) {
        nextAmounts[e.key] = String(e.defaultAmount || '');
      }
    });
    setCustomAmounts(nextAmounts);
    setSelectedProgrammeIds(nextIds);
  };

  const handleOpenReview = () => {
    if (selectedEntries.length === 0) {
      toast('Select at least one eligible parent-funded programme first.', 'info');
      return;
    }
    setReference(`MANUAL_FAM_${Date.now().toString(36).toUpperCase()}`);
    setReviewOpen(true);
  };

  const handleConfirmBatchPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details?.account?.id || selectedEntries.length === 0) return;

    const cleanProof = proofUrl.trim();
    if (cleanProof && !/^https?:\/\//i.test(cleanProof)) {
      toast('Proof URL must start with http:// or https://', 'error');
      return;
    }

    const allocations = selectedEntries.map((entry) => {
      const rawAmt = customAmounts[entry.key];
      const amount = rawAmt !== undefined && rawAmt !== '' ? Number(rawAmt) : entry.defaultAmount;
      return {
        childId: entry.child.childId,
        childName: entry.child.childName,
        programId: entry.prog.programId,
        programName: entry.prog.programName,
        programmeEnrollmentId: entry.prog.programmeEnrollmentId || null,
        amount,
        contractAmount: Number(entry.prog.feeAmount || amount),
        durationWeeks: Number(durationWeeks || entry.prog.durationWeeks || 4) || 4,
        cycle: entry.prog.cycle || 'monthly',
      };
    });

    const invalid = allocations.find((a) => !Number.isFinite(a.amount) || a.amount <= 0);
    if (invalid) {
      toast(`Enter a valid amount greater than zero for ${invalid.childName} — ${invalid.programName}.`, 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await billingPost<any>('billing-admin', {
        action: 'record_manual_payment_batch',
        parentId: details.account.id,
        accountName: details.account.name,
        email: details.account.email,
        allocations,
        paymentMethod,
        paymentDate,
        durationWeeks: Number(durationWeeks || 4) || 4,
        reference: reference.trim() || undefined,
        proofUrl: cleanProof || undefined,
        notes: notes.trim() || undefined,
      });

      if (res?.error) {
        toast(res.error, 'error');
        return;
      }

      toast(
        `Verified manual payment of ${formatNaira(res.totalAmount || combinedSelectedTotal)} across ${allocations.length} programme${allocations.length === 1 ? '' : 's'}. Access updated.`,
        'success'
      );
      setReviewOpen(false);
      setNotes('');
      setProofUrl('');
      await loadDetails();
      triggerEntitlementRefresh();
      onRefreshParent?.();
    } catch (err: any) {
      toast(err?.message || 'Unable to record manual payment.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !target) return null;

  const isParent = details?.accountType === 'PARENT' || target.accountType === 'PARENT' || target.accountType === 'PARENT_CHILD';
  const isSchool = details?.accountType === 'SCHOOL' || target.accountType === 'SCHOOL';
  const activeRestrictions: any[] = Array.isArray(details?.activeRestrictions) ? details.activeRestrictions : [];
  const paymentHistory: any[] = Array.isArray(details?.paymentHistory) ? details.paymentHistory : [];

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-slate-950/50 backdrop-blur-[2px]">
      <div className="w-full max-w-3xl bg-white dark:bg-[#0B1120] h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/80 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {isParent ? <Users size={12} /> : isSchool ? <Building2 size={12} /> : <GraduationCap size={12} />}
                {isParent ? 'Parent Account' : isSchool ? 'School Account' : 'Student Account'}
              </span>
              {activeRestrictions.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-[#B91C1C] text-white">
                  <ShieldAlert size={11} /> {activeRestrictions.length} Active {activeRestrictions.length === 1 ? 'Restriction' : 'Restrictions'}
                </span>
              )}
            </div>
            <h2 className="text-lg font-bold text-[#1E293B] dark:text-white mt-1 truncate">
              {details?.account?.name || target.accountName}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {details?.account?.email || 'No email on file'} · ID: {details?.account?.id || target.accountId}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadDetails()}
              disabled={loading}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Refresh details"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Close inspector"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 size={26} className="animate-spin text-[#B91C1C]" />
              <p className="text-xs font-semibold">Loading account subscriptions, children &amp; payment history…</p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/30 flex items-start gap-3">
              <AlertTriangle size={18} className="text-[#B91C1C] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-[#B91C1C]">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadDetails()}
                  className="mt-2 text-xs font-bold underline text-[#1E293B] dark:text-white cursor-pointer"
                >
                  Try again
                </button>
              </div>
            </div>
          ) : details ? (
            <>
              {/* Quick Summary Metrics */}
              {isParent ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Parent Payable</p>
                    <p
                      className={`text-base font-bold tabular-nums mt-0.5 ${
                        Number(details.summary?.totalParentPayable || 0) > 0
                          ? 'text-[#B91C1C] dark:text-red-400'
                          : 'text-[#1E293B] dark:text-white'
                      }`}
                    >
                      {formatNaira(details.summary?.totalParentPayable || 0)}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">Excludes school-billed</p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Verified Children</p>
                    <p className="text-base font-bold text-[#1E293B] dark:text-white tabular-nums mt-0.5">
                      {childrenList.length}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">{details.summary?.eligibleChildIds?.length || 0} with dues</p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">School-Sponsored</p>
                    <p className="text-base font-bold text-[#1E293B] dark:text-white tabular-nums mt-0.5">
                      {details.summary?.schoolSponsoredCount || 0}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">Billed to school</p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Restrictions</p>
                    <p
                      className={`text-base font-bold tabular-nums mt-0.5 ${
                        activeRestrictions.length > 0
                          ? 'text-[#B91C1C] dark:text-red-400'
                          : 'text-[#1E293B] dark:text-white'
                      }`}
                    >
                      {activeRestrictions.length}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">{paymentHistory.length} parent receipts</p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Account Status</p>
                    <p className="text-sm font-bold text-[#1E293B] dark:text-white mt-1">
                      {details.account?.billingStatus || details.account?.status || 'ACTIVE'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Active Restrictions</p>
                    <p
                      className={`text-base font-bold tabular-nums mt-0.5 ${
                        activeRestrictions.length > 0
                          ? 'text-[#B91C1C] dark:text-red-400'
                          : 'text-[#1E293B] dark:text-white'
                      }`}
                    >
                      {activeRestrictions.length}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Verified Payments</p>
                    <p className="text-base font-bold text-[#1E293B] dark:text-white tabular-nums mt-0.5">
                      {paymentHistory.length}
                    </p>
                  </div>
                </div>
              )}

              {/* Quick Account & Restriction Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                {onOpenLock && (
                  <button
                    type="button"
                    onClick={() => onOpenLock(target)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <Lock size={13} /> Apply Restriction
                  </button>
                )}
                {onOpenManageRestrictions && activeRestrictions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenManageRestrictions(target)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-slate-800 dark:bg-white dark:text-[#1E293B] text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <Unlock size={13} /> Manage / Lift Restrictions
                  </button>
                )}
                {isParent && (
                  <button
                    type="button"
                    onClick={() => setTempAccessOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[#1E293B] dark:text-slate-200 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <KeyRound size={13} /> Issue Temp Password
                  </button>
                )}
              </div>

              {/* Active Restrictions List */}
              {activeRestrictions.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-[#B91C1C]">
                    Active Portal Restrictions ({activeRestrictions.length})
                  </h3>
                  <div className="space-y-2">
                    {activeRestrictions.map((r) => (
                      <div
                        key={r.id}
                        className="p-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#B91C1C]">
                            {String(r.restrictionType || 'RESTRICTION').replace(/_/g, ' ')}
                            {r.targetAccountName ? ` · ${r.targetAccountName}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                            {r.restrictionReason || 'Portal access restricted pending review or payment.'}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold text-slate-500 shrink-0">
                          {formatShortDate(r.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* PARENT: Children & Programme Billing Breakdown */}
              {isParent && (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-[#14284B] dark:text-white">
                        Children &amp; Programme Billing ({childrenList.length})
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Select one child, multiple children, or all eligible parent-funded programmes to record a manual payment.
                      </p>
                    </div>
                    {allEligibleProgrammes.length > 0 && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={selectAllEligible}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-[#14284B] dark:text-white cursor-pointer"
                        >
                          Select All Eligible
                        </button>
                        {selectedProgrammeIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedProgrammeIds([])}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:text-[#B91C1C] cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Restrained Programme Payment Status Summary */}
                  {childrenList.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/50 px-3.5 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                        <span>
                          <strong className="text-[#1E293B] dark:text-white">{programmeStatusCounts.paid}</strong> Paid
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span>
                          <strong className="text-[#1E293B] dark:text-white">{programmeStatusCounts.partial}</strong> Partially Paid
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className={programmeStatusCounts.unpaid > 0 ? 'text-[#B91C1C] dark:text-red-400 font-semibold' : ''}>
                          <strong className={programmeStatusCounts.unpaid > 0 ? 'text-[#B91C1C] dark:text-red-400' : 'text-[#1E293B] dark:text-white'}>
                            {programmeStatusCounts.unpaid}
                          </strong>{' '}
                          Unpaid
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span>
                          <strong className="text-[#1E293B] dark:text-white">{programmeStatusCounts.schoolBilled}</strong> School-Billed
                        </span>
                        {programmeStatusCounts.complimentary > 0 && (
                          <>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            <span>
                              <strong className="text-[#1E293B] dark:text-white">{programmeStatusCounts.complimentary}</strong> Free
                            </span>
                          </>
                        )}
                      </div>
                      <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">
                        Use <strong className="text-[#1E293B] dark:text-slate-200">Change Payer</strong> to separate School vs Parent programmes.
                      </span>
                    </div>
                  )}

                  {childrenList.length === 0 ? (
                    <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
                      No verified children are currently linked to this parent account.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {childrenList.map((child) => {
                        const childEligible = allEligibleProgrammes.filter(
                          (e) => e.child.childId === child.childId
                        );
                        const allChildChecked =
                          childEligible.length > 0 &&
                          childEligible.every((e) => selectedProgrammeIds.includes(e.key));

                        return (
                          <div
                            key={child.childId}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900/40"
                          >
                            {/* Child Header */}
                            <div className="px-4 py-3 bg-[#F8FAFC] dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5 min-w-0">
                                {childEligible.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleChildAllEligible(child)}
                                    className="text-[#B91C1C] cursor-pointer shrink-0"
                                    title={allChildChecked ? 'Deselect child programmes' : 'Select child eligible programmes'}
                                  >
                                    {allChildChecked ? <CheckSquare size={18} /> : <Square size={18} className="text-slate-400" />}
                                  </button>
                                ) : (
                                  <Square size={18} className="text-slate-300 dark:text-slate-700 shrink-0" />
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <p className="text-xs font-bold text-[#1E293B] dark:text-white truncate">
                                      {child.childName}
                                    </p>
                                    {child.isSchoolStudent && (
                                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                        · {child.schoolName || 'School Learner'}
                                      </span>
                                    )}
                                    {child.activeRestrictionsCount > 0 && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#B91C1C] text-white">
                                        {child.activeRestrictionsCount} Locked
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {child.className || 'Learner'}
                                    {child.username ? ` · @${child.username}` : ''}
                                    {` · Access: ${child.accessStatus}`}
                                    {(child.programmes || []).length > 1
                                      ? ` · ${(child.programmes || []).length} programmes`
                                      : ''}
                                  </p>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400">Parent Due</p>
                                <p
                                  className={`text-xs font-bold tabular-nums ${
                                    Number(child.parentPayableBalance || 0) > 0
                                      ? 'text-[#B91C1C] dark:text-red-400'
                                      : 'text-[#1E293B] dark:text-white'
                                  }`}
                                >
                                  {formatNaira(child.parentPayableBalance || 0)}
                                </p>
                              </div>
                            </div>

                            {/* Programmes List */}
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                              {(child.programmes || []).map((prog: any) => {
                                const isSchoolFunded = prog.billingSource === 'SCHOOL_FUNDED';
                                const isComplimentary = prog.billingSource === 'COMPLIMENTARY';
                                const isEligible = prog.billingSource === 'PARENT_FUNDED' && prog.isEligibleForManualPayment;
                                const isChecked = selectedProgrammeIds.includes(String(prog.id));
                                const isEditingPayer = editingPayerKey === String(prog.id);
                                const defaultAmt = Number(prog.remainingBalance || prog.feeAmount || 0);
                                const statusLabel = isSchoolFunded
                                  ? 'School-Billed'
                                  : isComplimentary
                                    ? 'Free'
                                    : prog.status === 'PAID'
                                      ? 'Paid'
                                      : prog.status === 'PARTIALLY_PAID'
                                        ? 'Partially Paid'
                                        : 'Unpaid';
                                const payerLabel = isSchoolFunded
                                  ? 'School-billed · excluded'
                                  : isComplimentary
                                    ? 'Complimentary'
                                    : prog.billingSource === 'PARENT_FUNDED'
                                      ? 'Parent-funded'
                                      : String(prog.billingSource || 'Parent-funded');

                                return (
                                  <div
                                    key={prog.id}
                                    className={`px-4 py-3 space-y-2.5 ${
                                      isChecked
                                        ? 'bg-red-50/40 dark:bg-red-950/15'
                                        : ''
                                    }`}
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                      <div className="flex items-start gap-2.5 min-w-0">
                                        {isEligible ? (
                                          <button
                                            type="button"
                                            onClick={() => toggleProgramme(String(prog.id), defaultAmt)}
                                            className="mt-0.5 text-[#B91C1C] cursor-pointer shrink-0"
                                          >
                                            {isChecked ? <CheckSquare size={16} /> : <Square size={16} className="text-slate-400" />}
                                          </button>
                                        ) : (
                                          <span className="mt-0.5 w-4 h-4 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0" />
                                        )}
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                                            <p className="text-xs font-semibold text-[#1E293B] dark:text-white">
                                              {prog.programName}
                                            </p>
                                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                              · {payerLabel}
                                            </span>
                                            {prog.hasActiveOverride && (
                                              <span
                                                className="text-[11px] font-medium text-[#B91C1C] dark:text-red-400"
                                                title={prog.overrideReason || 'Temporary access override is active (fees remain due)'}
                                              >
                                                · Override until {prog.overrideExpiresAt ? formatShortDate(prog.overrideExpiresAt) : 'active'}
                                              </span>
                                            )}
                                            {prog.isExempt && !isComplimentary && (
                                              <span
                                                className="text-[11px] font-medium text-slate-500 dark:text-slate-400"
                                                title={prog.exemptionReason || 'Subscription is marked exempt'}
                                              >
                                                · Exempt
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                            {isSchoolFunded
                                              ? `Billed directly to the affiliated school — excluded from parent dues.${
                                                  Number(prog.feeAmount || prog.catalogFee || 0) > 0
                                                    ? ` (Ref fee: ${formatNaira(Number(prog.feeAmount || prog.catalogFee || 0))})`
                                                    : ''
                                                }`
                                              : isComplimentary
                                                ? 'Waived / free programme — no payment required.'
                                                : `Fee: ${formatNaira(prog.feeAmount || 0)} · Paid: ${formatNaira(prog.amountPaid || 0)}${
                                                    Number(prog.feeAmount || 0) <= 0 && Number(prog.catalogFee || 0) > 0
                                                      ? ` · Catalog: ${formatNaira(prog.catalogFee)}`
                                                      : ''
                                                  }${
                                                    prog.paidThrough ? ` · Valid until ${formatShortDate(prog.paidThrough)}` : ''
                                                  }${
                                                    prog.tutorName ? ` · Tutor: ${prog.tutorName}` : ''
                                                  }`}
                                          </p>
                                          {!isSchoolFunded &&
                                            !isComplimentary &&
                                            prog.status !== 'PAID' &&
                                            Number(prog.feeAmount || 0) <= 0 && (
                                              <p className="text-[10px] font-medium text-[#B91C1C] dark:text-red-400 mt-0.5">
                                                No active parent fee set yet
                                                {Number(prog.catalogFee || 0) > 0
                                                  ? ` — catalog price is ${formatNaira(prog.catalogFee)}. Click "Activate Fee" to apply it.`
                                                  : ' — click "Activate Fee" to set the amount.'}
                                              </p>
                                            )}
                                        </div>
                                      </div>
                                      <div className="flex items-center flex-wrap gap-3 shrink-0 pl-6 sm:pl-0">
                                        <span
                                          className={`text-[11px] font-semibold ${
                                            !isSchoolFunded && !isComplimentary && prog.status === 'UNPAID'
                                              ? 'text-[#B91C1C] dark:text-red-400'
                                              : 'text-slate-600 dark:text-slate-300'
                                          }`}
                                        >
                                          {statusLabel}
                                        </span>
                                        {!isSchoolFunded && !isComplimentary && (
                                          <span
                                            className={`text-xs font-bold tabular-nums ${
                                              Number(prog.remainingBalance || 0) > 0
                                                ? 'text-[#B91C1C] dark:text-red-400'
                                                : 'text-[#1E293B] dark:text-white'
                                            }`}
                                          >
                                            {formatNaira(prog.remainingBalance || 0)}
                                          </span>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            isEditingPayer ? setEditingPayerKey(null) : openPayerEditor(prog)
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-[#1E293B] dark:text-slate-200 cursor-pointer transition-colors"
                                          title="Explicitly assign this programme to School, Parent, or Complimentary billing and activate/update its fee"
                                        >
                                          <SlidersHorizontal size={11} />
                                          <span>
                                            {isEditingPayer
                                              ? 'Close'
                                              : !isSchoolFunded && !isComplimentary && Number(prog.feeAmount || 0) <= 0
                                                ? 'Activate Fee'
                                                : 'Change Payer'}
                                          </span>
                                        </button>
                                      </div>
                                    </div>

                                    {isEditingPayer && (
                                      <div className="ml-6 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/80 space-y-2.5">
                                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                                          <div className="flex-1 min-w-[180px]">
                                            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                              Who pays for this programme?
                                            </label>
                                            <select
                                              value={draftBillingSource}
                                              onChange={(e) =>
                                                setDraftBillingSource(
                                                  e.target.value as 'SCHOOL_FUNDED' | 'PARENT_FUNDED' | 'COMPLIMENTARY'
                                                )
                                              }
                                              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-[#14284B] dark:text-white"
                                            >
                                              <option value="SCHOOL_FUNDED">School-Sponsored (Billed to School)</option>
                                              <option value="PARENT_FUNDED">Parent-Paid (Billed to Parent)</option>
                                              <option value="COMPLIMENTARY">Complimentary / Free (₦0 Due)</option>
                                            </select>
                                          </div>
                                          {draftBillingSource === 'PARENT_FUNDED' && (
                                            <div className="w-full sm:w-40">
                                              <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                                Parent Fee (₦ optional)
                                              </label>
                                              <input
                                                type="number"
                                                min="0"
                                                step="100"
                                                value={draftFeeAmount}
                                                onChange={(e) => setDraftFeeAmount(e.target.value)}
                                                placeholder="Keep current"
                                                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-[#14284B] dark:text-white"
                                              />
                                            </div>
                                          )}
                                          <div className="flex items-center gap-1.5 sm:self-end">
                                            <button
                                              type="button"
                                              disabled={savingPayer}
                                              onClick={() => void handleSavePayer(child, prog)}
                                              className="h-9 px-3 rounded-lg bg-[#14284B] hover:bg-slate-800 dark:bg-[#B91C1C] dark:hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                                            >
                                              {savingPayer ? <Loader2 size={12} className="animate-spin" /> : null}
                                              <span>Save</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setEditingPayerKey(null)}
                                              className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        </div>
                                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                          {draftBillingSource === 'SCHOOL_FUNDED'
                                            ? 'This programme will be excluded from the parent dashboard dues and Paystack checkout. Past receipts remain untouched.'
                                            : draftBillingSource === 'COMPLIMENTARY'
                                              ? 'This programme will be waived with ₦0 due for both school and parent.'
                                              : 'This programme will appear under the parent account for billing and manual/Paystack payment.'}
                                        </p>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* INDIVIDUAL STUDENT: Programme Enrollments */}
              {!isParent && !isSchool && Array.isArray(details.programmes) && details.programmes.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Programme Enrolments ({details.programmes.length})
                  </h3>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {details.programmes.map((p: any) => (
                      <div key={p.id} className="px-4 py-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-bold text-[#14284B] dark:text-white">{p.programName}</p>
                          <p className="text-[11px] text-slate-500">
                            Fee: {formatNaira(p.feeAmount)} · Paid: {formatNaira(p.amountPaid)}
                          </p>
                        </div>
                        <span className="text-xs font-black text-[#14284B] dark:text-white tabular-nums">
                          {formatNaira(p.remainingBalance)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Payment History */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Receipt size={13} />
                    {isSchool ? 'School Payment History' : isParent ? 'Parent Payment History (Excludes School-Billed)' : 'Payment History'} ({paymentHistory.length})
                  </h3>
                </div>
                {paymentHistory.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 text-center">
                    No verified payments recorded for this billing scope yet.
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {paymentHistory.map((p) => (
                      <div key={p.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs font-bold text-[#14284B] dark:text-white truncate">{p.planName}</p>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {p.paymentSource === 'MANUAL_ADMIN' ? 'Manual Admin' : p.paymentMethod}
                            </span>
                            {p.reversed && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-red-100 text-[#B91C1C]">
                                Reversed
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Ref: {p.reference} · {formatShortDate(p.paidAt)}
                            {p.paidThrough ? ` · Valid thru ${formatShortDate(p.paidThrough)}` : ''}
                          </p>
                          {p.proofUrl && /^https?:\/\//i.test(p.proofUrl) && (
                            <a
                              href={p.proofUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#1E293B] dark:text-slate-300 hover:underline mt-0.5"
                            >
                              View Proof <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-bold text-[#1E293B] dark:text-white tabular-nums">
                            {formatNaira(p.amount)}
                          </p>
                          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 uppercase">{p.status}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Sticky Bottom Bar for Parent Multi-Child Selection */}
        {isParent && selectedEntries.length > 0 && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
            <div>
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                {selectedEntries.length} selected parent-funded {selectedEntries.length === 1 ? 'programme' : 'programmes'}
              </p>
              <p className="text-lg font-black text-[#B91C1C] tabular-nums">
                {formatNaira(combinedSelectedTotal)}
              </p>
            </div>
            <button
              type="button"
              onClick={handleOpenReview}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-black uppercase tracking-wider cursor-pointer transition-colors"
            >
              <CreditCard size={15} /> Review &amp; Record Manual Payment
            </button>
          </div>
        )}
      </div>

      {/* Review & Confirm Batch Manual Payment Modal */}
      {reviewOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]">
          <form
            onSubmit={handleConfirmBatchPayment}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-[#14284B] dark:text-white">
                  Confirm Manual Payment for {details?.account?.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unselected children and all school-sponsored programmes will remain completely untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Per-programme editable allocations */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {selectedEntries.map((entry) => (
                <div key={entry.key} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#14284B] dark:text-white">{entry.child.childName}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {entry.prog.programName} · Balance: {formatNaira(entry.defaultAmount)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-bold text-slate-400">₦</span>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={customAmounts[entry.key] ?? String(entry.defaultAmount || '')}
                      onChange={(e) =>
                        setCustomAmounts((prev) => ({ ...prev, [entry.key]: e.target.value }))
                      }
                      className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#14284B] dark:text-white text-right tabular-nums"
                      required
                    />
                  </div>
                </div>
              ))}
              <div className="p-3 bg-slate-50 dark:bg-slate-900 flex items-center justify-between">
                <span className="text-xs font-black uppercase text-slate-500">Total Received</span>
                <span className="text-base font-black text-[#B91C1C] tabular-nums">
                  {formatNaira(combinedSelectedTotal)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#14284B] dark:text-white"
                >
                  {VALID_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Payment Date</label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#14284B] dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Coverage Duration (Weeks)</label>
                <input
                  type="number"
                  min="1"
                  max="104"
                  value={durationWeeks}
                  onChange={(e) => setDurationWeeks(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#14284B] dark:text-white"
                  required
                />
                <p className="text-[10px] text-slate-500 mt-1 flex items-center gap-1">
                  <Calendar size={10} /> Valid through approx. {addWeeksPreview(paymentDate, Number(durationWeeks || 4))}
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Reference</label>
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Optional bank/receipt ref"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#14284B] dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Receipt / Proof URL (optional)</label>
              <input
                type="url"
                value={proofUrl}
                onChange={(e) => setProofUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#14284B] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Admin Notes (optional)</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Bank transfer details, payer name, confirmation note..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#14284B] dark:text-white"
              />
            </div>

            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
              <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-[#1E293B] dark:text-slate-200" />
              <span>
                Confirming will create one verified payment record, activate subscriptions &amp; portal access for the selected children/programmes, allocate tutor earnings, and lift payment-related restrictions on settled accounts.
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-[#1E293B] dark:text-white cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 size={13} className="animate-spin" />}
                Confirm &amp; Record {formatNaira(combinedSelectedTotal)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Temporary Parent Portal Access Modal */}
      {isParent && (
        <ParentTempAccessModal
          open={tempAccessOpen}
          parentId={String(details?.account?.id || target.accountId || '')}
          parentName={String(details?.account?.name || target.accountName || 'Parent Account')}
          parentEmail={String(details?.account?.email || '')}
          onClose={() => setTempAccessOpen(false)}
        />
      )}
    </div>
  );
};

export default AdminAccountBillingDrawer;
