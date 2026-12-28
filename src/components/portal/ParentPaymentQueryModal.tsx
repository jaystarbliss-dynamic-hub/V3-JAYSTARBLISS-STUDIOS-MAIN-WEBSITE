import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, HelpCircle, Loader2, Send, X } from 'lucide-react';
import { billingPost, formatNaira } from '../../lib/billing';
import { PAYMENT_QUERY_REASONS, type PaymentQueryReasonCode } from '../../../api/_lib/billing-queries-core';

export interface ParentPaymentQueryTarget {
  childId: string;
  studentName: string;
  programId: string;
  programmeEnrollmentId?: string | null;
  programName: string;
  agreedAmount: number;
  amountPaid: number;
  remainingBalance: number;
  nextDueDate?: string | null;
}

interface ParentPaymentQueryModalProps {
  open: boolean;
  target: ParentPaymentQueryTarget | null;
  onClose: () => void;
  onSubmitted?: (queryRecord: any) => void;
}

export const ParentPaymentQueryModal: React.FC<ParentPaymentQueryModalProps> = ({
  open,
  target,
  onClose,
  onSubmitted,
}) => {
  const [reason, setReason] = useState<PaymentQueryReasonCode>('INCORRECT_FEE_AMOUNT');
  const [expectedAmount, setExpectedAmount] = useState('');
  const [description, setDescription] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  if (!open || !target) return null;

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    setSubmittedRef(null);
    setExpectedAmount('');
    setDescription('');
    setEvidenceUrl('');
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedDesc = description.trim();
    if (trimmedDesc.length < 10) {
      setError('Please explain your question in at least 10 characters so our billing team can review it accurately.');
      return;
    }

    const parsedExpected =
      expectedAmount.trim() !== '' ? Number(expectedAmount.replace(/,/g, '')) : null;
    if (parsedExpected !== null && (!Number.isFinite(parsedExpected) || parsedExpected < 0)) {
      setError('Expected amount must be a valid non-negative number.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await billingPost<any>('billing-queries', {
        action: 'submit_query',
        childId: target.childId,
        programId: target.programId,
        programmeEnrollmentId: target.programmeEnrollmentId || undefined,
        programName: target.programName,
        reason,
        expectedAmount: parsedExpected,
        description: trimmedDesc,
        evidenceUrl: evidenceUrl.trim() || undefined,
      });

      if (res?.duplicate && res?.existingQueryRef) {
        setError(
          `An open query (${res.existingQueryRef}) is already under review for this programme. You can track its status below in My Payment Queries.`
        );
        return;
      }

      const refCode = res?.query?.queryRef || res?.queryRef || 'SUBMITTED';
      setSubmittedRef(refCode);
      onSubmitted?.(res?.query);
    } catch (err: any) {
      setError(err?.message || 'Unable to submit your payment query right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="parent-payment-query-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
          <div>
            <div className="flex items-center gap-2">
              <HelpCircle size={17} className="text-[#14284B] dark:text-slate-200 shrink-0" />
              <h3
                id="parent-payment-query-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Query Displayed Fee
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Send a structured question to Jaystarbliss Studios billing administration for review.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        {submittedRef ? (
          <div className="p-6 space-y-4">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 flex items-start gap-3">
              <CheckCircle2 size={18} className="text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Query Submitted — Ref {submittedRef}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Our billing team has been notified and will review{' '}
                  <strong>{target.programName}</strong> for <strong>{target.studentName}</strong>.
                  You can track status updates in the <strong>My Payment Queries</strong> section.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-lg bg-[#14284B] hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {/* Read-only context summary (never displays catalogue or admin metadata) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Student
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {target.studentName}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Programme
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {target.programName}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Displayed Fee
                </span>
                <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {formatNaira(target.agreedAmount)}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                  Outstanding Balance
                </span>
                <span className="font-mono font-bold tabular-nums text-[#B91C1C] dark:text-red-400">
                  {formatNaira(target.remainingBalance)}
                </span>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-3 text-xs font-medium text-[#B91C1C] dark:text-red-300 flex items-start gap-2"
              >
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Reason for Query *
              </label>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as PaymentQueryReasonCode)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#14284B]/30"
              >
                {PAYMENT_QUERY_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Expected Amount (₦) <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={expectedAmount}
                onChange={(e) => setExpectedAmount(e.target.value)}
                placeholder="e.g. 25000"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#14284B]/30"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Explanation *
              </label>
              <textarea
                rows={3}
                required
                minLength={10}
                maxLength={1500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Briefly describe the discrepancy, agreed fee, payment receipt reference, or schedule question..."
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#14284B]/30"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Receipt / Evidence Link{' '}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                type="url"
                value={evidenceUrl}
                onChange={(e) => setEvidenceUrl(e.target.value)}
                placeholder="https://... (optional payment slip or supporting link)"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#14284B]/30"
              />
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Submitting a query notifies billing administration for review and does not automatically modify your balance until verified.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-[#14284B] hover:bg-slate-800 dark:bg-[#B91C1C] dark:hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Send size={13} />
                )}
                <span>{submitting ? 'Submitting...' : 'Submit Query'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default ParentPaymentQueryModal;
