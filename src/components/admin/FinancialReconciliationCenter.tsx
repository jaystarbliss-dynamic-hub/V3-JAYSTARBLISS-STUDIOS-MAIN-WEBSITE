import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { formatNaira, dateLabel } from '../../lib/billing';
import {
  fetchFinancialReconciliationOverview,
  matchLedgerEntryToPaystack,
  recordExternalTutorPayout,
  reverseFinancialLedgerEntry,
  type FinancialLedgerEntry,
  type ReconciliationOverviewResponse,
} from '../../lib/financialReconciliation';

export interface FinancialReconciliationCenterProps {
  onBack?: () => void;
  onLedgerUpdated?: () => void | Promise<void>;
}

const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Direct Bank Transfer' },
  { value: 'paystack_dashboard_transfer', label: 'Paystack Dashboard Transfer (Off-Portal)' },
  { value: 'mobile_money', label: 'Mobile Money / Instant Transfer' },
  { value: 'cash', label: 'Cash Settlement' },
  { value: 'cheque', label: 'Bank Cheque' },
  { value: 'other', label: 'Other Verified External Channel' },
];

type SubTab = 'ledger' | 'liabilities' | 'paystack' | 'audit';

const inputCls =
  'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/30 focus:border-[#B91C1C]';

export const FinancialReconciliationCenter: React.FC<FinancialReconciliationCenterProps> = ({
  onBack,
  onLedgerUpdated,
}) => {
  const { toast } = useToast();
  const [overview, setOverview] = useState<ReconciliationOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<SubTab>('ledger');

  // External Payout Modal
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [submittingPayout, setSubmittingPayout] = useState(false);
  const [payoutForm, setPayoutForm] = useState({
    tutorId: '',
    amountNaira: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    paymentReference: '',
    paymentMethod: 'bank_transfer',
    reason: '',
    internalNotes: '',
    matchedPaystackReference: '',
    allowOverdraftAdjustment: false,
  });

  // Reverse Modal
  const [reversingEntry, setReversingEntry] = useState<FinancialLedgerEntry | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [submittingReversal, setSubmittingReversal] = useState(false);

  // Match Modal
  const [matchingEntry, setMatchingEntry] = useState<FinancialLedgerEntry | null>(null);
  const [matchRefInput, setMatchRefInput] = useState('');
  const [submittingMatch, setSubmittingMatch] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchFinancialReconciliationOverview();
      setOverview(result);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load reconciliation data.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const selectedTutorWallet = useMemo(
    () => overview?.tutorWallets.find((t) => t.id === payoutForm.tutorId) || null,
    [overview?.tutorWallets, payoutForm.tutorId]
  );

  const handleRecordExternalPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutForm.tutorId) {
      toast.error('Select the tutor who received this payment.');
      return;
    }
    const amt = Number(payoutForm.amountNaira);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a valid amount greater than ₦0.');
      return;
    }
    if (!payoutForm.paymentReference.trim()) {
      toast.error('Enter the unique bank or Paystack payment reference.');
      return;
    }
    if (!payoutForm.reason.trim()) {
      toast.error('Provide a brief description or reason for this settlement.');
      return;
    }

    setSubmittingPayout(true);
    try {
      const res = await recordExternalTutorPayout({
        tutorId: payoutForm.tutorId,
        tutorName: selectedTutorWallet?.name,
        tutorEmail: selectedTutorWallet?.email,
        amountNaira: amt,
        paymentDate: payoutForm.paymentDate,
        paymentReference: payoutForm.paymentReference.trim(),
        paymentMethod: payoutForm.paymentMethod,
        reason: payoutForm.reason.trim(),
        internalNotes: payoutForm.internalNotes.trim(),
        matchedPaystackReference: payoutForm.matchedPaystackReference.trim() || undefined,
        allowOverdraftAdjustment: payoutForm.allowOverdraftAdjustment,
      });
      toast.success(
        `External payout of ${formatNaira(amt)} recorded. Tutor payable balance updated to ${formatNaira(res.newTutorAvailableBalance)}. No Paystack transfer was initiated.`
      );
      setPayoutModalOpen(false);
      setPayoutForm({
        tutorId: '',
        amountNaira: '',
        paymentDate: new Date().toISOString().slice(0, 10),
        paymentReference: '',
        paymentMethod: 'bank_transfer',
        reason: '',
        internalNotes: '',
        matchedPaystackReference: '',
        allowOverdraftAdjustment: false,
      });
      await loadOverview();
      if (onLedgerUpdated) await onLedgerUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to record external payout.');
    } finally {
      setSubmittingPayout(false);
    }
  };

  const handleReverseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingEntry) return;
    setSubmittingReversal(true);
    try {
      await reverseFinancialLedgerEntry({
        entryId: reversingEntry.id,
        reason: reversalReason.trim(),
      });
      toast.success(
        `Reversing entry posted for ${reversingEntry.paymentReference}. Original record preserved for audit.`
      );
      setReversingEntry(null);
      setReversalReason('');
      await loadOverview();
      if (onLedgerUpdated) await onLedgerUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to post reversing entry.');
    } finally {
      setSubmittingReversal(false);
    }
  };

  const handleMatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchingEntry) return;
    setSubmittingMatch(true);
    try {
      await matchLedgerEntryToPaystack({
        entryId: matchingEntry.id,
        paystackReference: matchRefInput.trim(),
      });
      toast.success(`Ledger entry matched to Paystack reference ${matchRefInput.trim()}.`);
      setMatchingEntry(null);
      setMatchRefInput('');
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to match Paystack record.');
    } finally {
      setSubmittingMatch(false);
    }
  };

  const summary = overview?.summary;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ArrowLeft size={15} />
              <span>Financial Operations</span>
            </button>
          )}
          <div>
            <h2 className="text-lg font-black text-slate-900 dark:text-white">
              Financial Reconciliation &amp; Adjustment Centre
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compare live Paystack balances against portal records and log off-portal tutor payouts without initiating duplicate transfers.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Sync Paystack &amp; Ledger</span>
          </button>
          <button
            type="button"
            onClick={() => setPayoutModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
          >
            <Plus size={15} />
            <span>Record External Payout</span>
          </button>
        </div>
      </div>

      {/* Honest Paystack Connection Status Banner */}
      {summary && !summary.paystackConnected && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 dark:text-amber-200 space-y-1">
            <p className="font-bold">Live Paystack API balance unavailable in this environment</p>
            <p className="text-amber-900/80 dark:text-amber-300/90 leading-relaxed">
              {summary.paystackError ||
                'Configure PAYSTACK_SECRET_KEY on the server to fetch live Paystack balances and transfer feeds. No Paystack figures are fabricated.'}
            </p>
          </div>
        </div>
      )}

      {/* 4 Distinct Reconciliation Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Paystack Available Balance
            </span>
            <ShieldCheck
              size={16}
              className={summary?.paystackConnected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}
            />
          </div>
          <div className="mt-2.5 text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-white">
            {loading
              ? '—'
              : summary?.paystackConnected && summary.paystackAvailableBalanceNaira !== null
              ? formatNaira(summary.paystackAvailableBalanceNaira)
              : 'Not Synced'}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            {summary?.paystackConnected
              ? 'Live balance fetched from Paystack API'
              : 'Requires live server PAYSTACK_SECRET_KEY'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Portal-Recorded Balance
            </span>
            <Scale size={16} className="text-[#0C2340] dark:text-slate-300" />
          </div>
          <div className="mt-2.5 text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : formatNaira(summary?.portalRecordedBalanceNaira ?? 0)}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            External payouts logged: {formatNaira((summary?.portalExternalPayoutsKobo ?? 0) / 100)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Outstanding Tutor Liabilities
            </span>
            <Wallet size={16} className="text-[#B91C1C]" />
          </div>
          <div className="mt-2.5 text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : formatNaira(summary?.outstandingTutorLiabilitiesNaira ?? 0)}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            Across {overview?.tutorWallets.length ?? 0} tutor wallet accounts
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Unreconciled Records
            </span>
            <AlertTriangle
              size={16}
              className={(summary?.unreconciledCount ?? 0) > 0 ? 'text-amber-600' : 'text-emerald-600'}
            />
          </div>
          <div className="mt-2.5 text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-white">
            {loading ? '—' : summary?.unreconciledCount ?? 0}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            {summary?.paystackConnected && summary.balanceDiscrepancyNaira !== null
              ? `Variance: ${formatNaira(summary.balanceDiscrepancyNaira)}`
              : `${summary?.matchedCount ?? 0} matched records`}
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {(
          [
            ['ledger', `External Payouts & Ledger (${overview?.ledgerEntries.length ?? 0})`],
            ['liabilities', `Tutor Payable Balances (${overview?.tutorWallets.length ?? 0})`],
            ['paystack', `Unmatched Paystack Feed (${summary?.unmatchedPaystackItems.length ?? 0})`],
            ['audit', `Reconciliation Audit Log (${overview?.auditLogs.length ?? 0})`],
          ] as Array<[SubTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              subTab === id
                ? 'bg-[#0C2340] dark:bg-[#B91C1C] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: Immutable Ledger & External Payouts */}
      {subTab === 'ledger' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Immutable Adjustment &amp; External Payout Ledger
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Posted records are never overwritten or deleted. Corrections use linked reversing entries.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[880px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="p-3.5 text-left">Date</th>
                  <th className="p-3.5 text-left">Type / Status</th>
                  <th className="p-3.5 text-left">Tutor</th>
                  <th className="p-3.5 text-left">Reference &amp; Method</th>
                  <th className="p-3.5 text-right">Amount</th>
                  <th className="p-3.5 text-left">Reconciliation</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-slate-400">
                      <Loader2 size={18} className="animate-spin inline mr-2" /> Loading financial ledger…
                    </td>
                  </tr>
                ) : overview && overview.ledgerEntries.length > 0 ? (
                  overview.ledgerEntries.map((entry) => {
                    const isReversal = entry.entryType === 'REVERSAL';
                    const isReversed = entry.status === 'REVERSED';
                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="p-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {dateLabel(entry.paymentDate || entry.createdAt)}
                        </td>
                        <td className="p-3.5">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {isReversal ? 'Reversal Entry' : 'External Payout'}
                          </div>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              isReversed
                                ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                : isReversal
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            }`}
                          >
                            {entry.status}
                          </span>
                        </td>
                        <td className="p-3.5">
                          <div className="font-bold text-slate-900 dark:text-white">{entry.tutorName}</div>
                          <div className="text-[11px] text-slate-500">{entry.reason}</div>
                          {entry.internalNotes && (
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              Admin note: {entry.internalNotes}
                            </div>
                          )}
                        </td>
                        <td className="p-3.5">
                          <div className="font-mono font-bold text-slate-800 dark:text-slate-200">
                            {entry.paymentReference}
                          </div>
                          <div className="text-[11px] text-slate-500 capitalize">
                            {String(entry.paymentMethod || '').replace(/_/g, ' ')}
                          </div>
                        </td>
                        <td className="p-3.5 text-right font-mono tabular-nums font-black text-slate-900 dark:text-white whitespace-nowrap">
                          {isReversal ? '+' : '−'}
                          {formatNaira(entry.amountNaira)}
                        </td>
                        <td className="p-3.5">
                          {entry.reconciliationStatus === 'MATCHED' ? (
                            <div className="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1">
                              <CheckCircle2 size={13} />
                              <span>Matched</span>
                            </div>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-bold">Unmatched</span>
                          )}
                          {entry.matchedPaystackReference && (
                            <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                              {entry.matchedPaystackReference}
                            </div>
                          )}
                        </td>
                        <td className="p-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {!isReversal && !isReversed && entry.reconciliationStatus !== 'MATCHED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMatchingEntry(entry);
                                  setMatchRefInput(entry.matchedPaystackReference || '');
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Link2 size={12} /> Match
                              </button>
                            )}
                            {!isReversal && !isReversed && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReversingEntry(entry);
                                  setReversalReason('');
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-[11px] font-bold text-[#B91C1C] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw size={12} /> Reverse
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-slate-500">
                      No external payouts or reconciliation entries recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Tutor Payable Liabilities */}
      {subTab === 'liabilities' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-[720px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="p-3.5 text-left">Tutor / Staff</th>
                  <th className="p-3.5 text-right">Available Payable</th>
                  <th className="p-3.5 text-right">Reserved (In-Flight)</th>
                  <th className="p-3.5 text-right">External Payouts Logged</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(overview?.tutorWallets || []).map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="p-3.5">
                      <div className="font-bold text-slate-900 dark:text-white">{t.name}</div>
                      <div className="text-[11px] text-slate-500">{t.email || t.id}</div>
                    </td>
                    <td className="p-3.5 text-right font-mono tabular-nums font-black text-slate-900 dark:text-white">
                      {formatNaira(t.availableBalance)}
                    </td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatNaira(t.reservedBalance)}
                    </td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatNaira(t.totalExternalPayouts)}
                    </td>
                    <td className="p-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setPayoutForm((prev) => ({ ...prev, tutorId: t.id }));
                          setPayoutModalOpen(true);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-black text-white text-[11px] font-bold cursor-pointer"
                      >
                        Log External Payout
                      </button>
                    </td>
                  </tr>
                ))}
                {(!overview || overview.tutorWallets.length === 0) && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-500">
                      No tutor wallet accounts found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Unmatched Paystack Transactions & Transfers */}
      {subTab === 'paystack' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Unmatched Paystack Transactions &amp; Transfers
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Successful Paystack records not yet linked to a portal payment, withdrawal, or external payout reference.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-[740px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="p-3.5 text-left">Kind</th>
                  <th className="p-3.5 text-left">Paystack Reference</th>
                  <th className="p-3.5 text-left">Counterparty</th>
                  <th className="p-3.5 text-left">Date</th>
                  <th className="p-3.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(summary?.unmatchedPaystackItems || []).map((item) => (
                  <tr key={`${item.kind}-${item.id}`}>
                    <td className="p-3.5 capitalize font-bold text-slate-800 dark:text-slate-200">
                      {item.kind}
                    </td>
                    <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">
                      {item.reference}
                    </td>
                    <td className="p-3.5 text-slate-600 dark:text-slate-400">{item.counterparty}</td>
                    <td className="p-3.5 text-slate-500">
                      {dateLabel(item.paidAt || item.createdAt || '')}
                    </td>
                    <td className="p-3.5 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                      {formatNaira(item.amountNaira)}
                    </td>
                  </tr>
                ))}
                {(!summary || summary.unmatchedPaystackItems.length === 0) && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-500">
                      {summary?.paystackConnected
                        ? 'All recent Paystack transactions and transfers match portal records.'
                        : 'Connect PAYSTACK_SECRET_KEY on the server to load live Paystack transfers and transactions.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Audit Log */}
      {subTab === 'audit' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-[720px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="p-3.5 text-left">Timestamp</th>
                  <th className="p-3.5 text-left">Action</th>
                  <th className="p-3.5 text-left">Administrator</th>
                  <th className="p-3.5 text-left">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(overview?.auditLogs || []).map((log) => (
                  <tr key={log.id}>
                    <td className="p-3.5 text-slate-500 whitespace-nowrap">
                      {dateLabel(log.createdAt)}
                    </td>
                    <td className="p-3.5 font-mono font-bold text-slate-900 dark:text-white">
                      {log.action}
                    </td>
                    <td className="p-3.5 text-slate-700 dark:text-slate-300">
                      {log.actorName || log.actorEmail}
                    </td>
                    <td className="p-3.5 text-slate-600 dark:text-slate-400">
                      {log.tutorName ? `${log.tutorName} • ` : ''}
                      {typeof log.amountNaira === 'number' ? `${formatNaira(log.amountNaira)} • ` : ''}
                      {log.paymentReference || log.matchedPaystackReference || log.reason || 'Recorded'}
                    </td>
                  </tr>
                ))}
                {(!overview || overview.auditLogs.length === 0) && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-slate-500">
                      No financial reconciliation audit entries yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: Record External Payout */}
      {payoutModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Record external tutor payout"
        >
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Record External Tutor Payout
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Log a payment already disbursed outside the portal to reconcile tutor payable balances.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayoutModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 p-3.5 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
              <ShieldCheck size={16} className="text-[#B91C1C] shrink-0 mt-0.5" />
              <span>
                <strong>Ledger recording only:</strong> Saving this form deducts the tutor&apos;s payable balance and records an audit trail. It will <strong>never</strong> trigger a Paystack transfer.
              </span>
            </div>

            <form onSubmit={handleRecordExternalPayout} className="mt-4 space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Tutor / Staff Account *
                </label>
                <select
                  required
                  value={payoutForm.tutorId}
                  onChange={(e) => setPayoutForm((p) => ({ ...p, tutorId: e.target.value }))}
                  className={inputCls}
                >
                  <option value="">Select tutor…</option>
                  {(overview?.tutorWallets || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} — Payable: {formatNaira(t.availableBalance)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Amount Paid (₦ NGN) *
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={payoutForm.amountNaira}
                    onChange={(e) => setPayoutForm((p) => ({ ...p, amountNaira: e.target.value }))}
                    placeholder="e.g. 25000"
                    className={`${inputCls} font-mono`}
                  />
                  {selectedTutorWallet && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Current payable balance: <strong className="font-mono">{formatNaira(selectedTutorWallet.availableBalance)}</strong>
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Payment Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={payoutForm.paymentDate}
                    onChange={(e) => setPayoutForm((p) => ({ ...p, paymentDate: e.target.value }))}
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Unique Payment Reference *
                  </label>
                  <input
                    type="text"
                    required
                    value={payoutForm.paymentReference}
                    onChange={(e) =>
                      setPayoutForm((p) => ({ ...p, paymentReference: e.target.value }))
                    }
                    placeholder="e.g. GTB-20261215-9914"
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Payment Method / Source *
                  </label>
                  <select
                    value={payoutForm.paymentMethod}
                    onChange={(e) => setPayoutForm((p) => ({ ...p, paymentMethod: e.target.value }))}
                    className={inputCls}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Reason / Description (Visible on Tutor Statement) *
                </label>
                <input
                  type="text"
                  required
                  value={payoutForm.reason}
                  onChange={(e) => setPayoutForm((p) => ({ ...p, reason: e.target.value }))}
                  placeholder="e.g. November teaching settlement paid via bank transfer"
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Optional Paystack Ref (If sent via Paystack Dashboard)
                  </label>
                  <input
                    type="text"
                    value={payoutForm.matchedPaystackReference}
                    onChange={(e) =>
                      setPayoutForm((p) => ({ ...p, matchedPaystackReference: e.target.value }))
                    }
                    placeholder="TRF_..."
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Internal Admin Notes (Never Shown to Tutor)
                  </label>
                  <input
                    type="text"
                    value={payoutForm.internalNotes}
                    onChange={(e) => setPayoutForm((p) => ({ ...p, internalNotes: e.target.value }))}
                    placeholder="Internal reconciliation notes only"
                    className={inputCls}
                  />
                </div>
              </div>

              {selectedTutorWallet &&
                Number(payoutForm.amountNaira || 0) > selectedTutorWallet.availableBalance && (
                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-950 dark:text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payoutForm.allowOverdraftAdjustment}
                      onChange={(e) =>
                        setPayoutForm((p) => ({
                          ...p,
                          allowOverdraftAdjustment: e.target.checked,
                        }))
                      }
                      className="mt-0.5"
                    />
                    <span>
                      Amount exceeds this tutor&apos;s current payable balance ({formatNaira(selectedTutorWallet.availableBalance)}). Confirm recording as an advance / overdraft adjustment.
                    </span>
                  </label>
                )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setPayoutModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayout}
                  className="px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {submittingPayout ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Save External Payout</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Reverse Ledger Entry */}
      {reversingEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reverse ledger entry"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6">
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              Post Reversing Entry
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              This will create a linked reversal entry for{' '}
              <strong className="font-mono text-slate-900 dark:text-white">
                {reversingEntry.paymentReference}
              </strong>{' '}
              ({formatNaira(reversingEntry.amountNaira)}) and restore {reversingEntry.tutorName}&apos;s payable balance. The original record will remain archived for audit.
            </p>
            <form onSubmit={handleReverseSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Reversal Reason *
                </label>
                <textarea
                  required
                  rows={3}
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  placeholder="Explain why this entry is being reversed..."
                  className={inputCls}
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReversingEntry(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingReversal || reversalReason.trim().length < 3}
                  className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {submittingReversal ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                  <span>Confirm Reversal</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Match to Paystack Reference */}
      {matchingEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Match ledger entry to Paystack reference"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6">
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              Match to Paystack Record
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Link external payout <strong className="font-mono">{matchingEntry.paymentReference}</strong> to its Paystack transfer or transaction reference.
            </p>
            <form onSubmit={handleMatchSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Paystack Reference *
                </label>
                <input
                  type="text"
                  required
                  value={matchRefInput}
                  onChange={(e) => setMatchRefInput(e.target.value)}
                  placeholder="e.g. TRF_... or paystack reference"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMatchingEntry(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingMatch || !matchRefInput.trim()}
                  className="px-4 py-2 rounded-xl bg-[#0C2340] dark:bg-[#B91C1C] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {submittingMatch ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
                  <span>Save Match</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
