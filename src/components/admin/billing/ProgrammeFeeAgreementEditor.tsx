import React, { useMemo, useState } from 'react';
import { X, Loader2, ShieldCheck, AlertCircle } from 'lucide-react';
import { billingPost, formatNaira } from '../../../lib/billing';
import { useToast } from '../../../contexts/ToastContext';

export interface ProgrammeFeeAgreementTarget {
  parentId: string;
  childId: string;
  childName: string;
  programmeEnrollmentId?: string | null;
  programId: string;
  programName: string;
  currentAgreedFee: number;
  standardCatalogFee: number;
  amountPaid: number;
  cycle?: string;
  nextDueDate?: string | null;
  negotiatedNotes?: string | null;
  agreedFeeHistory?: Array<{
    changedAt?: string;
    changedByName?: string;
    previousAgreedFee?: number;
    newAgreedFee?: number;
    effectiveScope?: string;
    notes?: string | null;
  }>;
}

interface ProgrammeFeeAgreementEditorProps {
  open: boolean;
  target: ProgrammeFeeAgreementTarget | null;
  onClose: () => void;
  onSaved: () => void;
}

export const ProgrammeFeeAgreementEditor: React.FC<ProgrammeFeeAgreementEditorProps> = ({
  open,
  target,
  onClose,
  onSaved,
}) => {
  const { toast } = useToast();
  const [useCatalogDefault, setUseCatalogDefault] = useState(false);
  const [agreedFeeInput, setAgreedFeeInput] = useState(
    target ? String(target.currentAgreedFee) : ''
  );
  const [effectiveScope, setEffectiveScope] = useState<'CURRENT_PERIOD' | 'NEXT_PERIOD'>(
    'CURRENT_PERIOD'
  );
  const [cycle, setCycle] = useState(target?.cycle || 'monthly');
  const [nextDueDate, setNextDueDate] = useState(
    target?.nextDueDate ? String(target.nextDueDate).slice(0, 10) : ''
  );
  const [notes, setNotes] = useState(target?.negotiatedNotes || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => {
    if (open && target) {
      setUseCatalogDefault(false);
      setAgreedFeeInput(String(target.currentAgreedFee ?? 0));
      setEffectiveScope('CURRENT_PERIOD');
      setCycle(target.cycle || 'monthly');
      setNextDueDate(target.nextDueDate ? String(target.nextDueDate).slice(0, 10) : '');
      setNotes(target.negotiatedNotes || '');
      setError('');
    }
  }, [open, target]);

  const preview = useMemo(() => {
    if (!target) return null;
    const existing = Math.max(0, Number(target.currentAgreedFee || 0));
    const catalog = Math.max(0, Number(target.standardCatalogFee || 0));
    const paid = Math.max(0, Number(target.amountPaid || 0));
    const parsed = useCatalogDefault ? catalog : Number(agreedFeeInput);
    const valid = Number.isFinite(parsed) && parsed >= 0;
    const newFee = valid ? Math.round(parsed) : existing;
    const currentEffectiveFee = effectiveScope === 'CURRENT_PERIOD' ? newFee : existing;
    const newOutstanding = Math.max(0, currentEffectiveFee - paid);
    const overpaid = currentEffectiveFee < paid ? paid - currentEffectiveFee : 0;
    const diffFromCatalog = catalog > 0 ? newFee - catalog : 0;
    return {
      valid,
      existing,
      catalog,
      paid,
      newFee,
      newOutstanding,
      overpaid,
      diffFromCatalog,
    };
  }, [target, useCatalogDefault, agreedFeeInput, effectiveScope]);

  if (!open || !target || !preview) return null;

  const handleSave = async () => {
    setError('');
    if (!preview.valid) {
      setError('Enter a valid non-negative agreed fee amount.');
      return;
    }

    setSaving(true);
    try {
      const res = await billingPost<any>('billing-admin', {
        action: 'update_programme_fee_agreement',
        parentId: target.parentId,
        childId: target.childId,
        programmeEnrollmentId: target.programmeEnrollmentId || undefined,
        programId: target.programId,
        programName: target.programName,
        newAgreedFee: preview.newFee,
        standardCatalogFee: target.standardCatalogFee,
        useCatalogDefault,
        effectiveScope,
        cycle,
        nextDueDate: nextDueDate ? new Date(`${nextDueDate}T23:59:59.000Z`).toISOString() : undefined,
        notes: notes.trim() || undefined,
      });

      if (res?.error) {
        setError(res.error);
        return;
      }

      toast(
        `Agreed fee for ${target.childName} (${target.programName}) updated to ${formatNaira(preview.newFee)}.`,
        'success'
      );
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to save fee agreement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-[#111215]">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h3 className="text-base font-semibold text-[#14284B] dark:text-white">
              Edit Parent-Specific Agreed Fee
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              {target.childName} · {target.programName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="max-h-[75vh] overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Internal admin reference strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/60">
            <div>
              <span className="text-slate-500 dark:text-zinc-400">Standard catalogue price (internal ref): </span>
              <span className="font-semibold tabular-nums text-[#14284B] dark:text-white">
                {formatNaira(preview.catalog)}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
              <ShieldCheck size={13} className="text-[#14284B] dark:text-slate-300" />
              Hidden from parent portal
            </span>
          </div>

          {/* Pricing input */}
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useCatalogDefault}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setUseCatalogDefault(checked);
                  if (checked) setAgreedFeeInput(String(preview.catalog));
                }}
                className="h-4 w-4 rounded border-slate-300 accent-[#14284B]"
              />
              Use standard catalogue price ({formatNaira(preview.catalog)})
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Agreed Tuition Amount (₦) — may be lower or higher than catalogue price
              </label>
              <input
                type="number"
                min={0}
                step={500}
                disabled={useCatalogDefault}
                value={agreedFeeInput}
                onChange={(e) => setAgreedFeeInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold tabular-nums text-slate-900 focus:border-[#14284B] focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              />
              {!useCatalogDefault && preview.catalog > 0 && preview.diffFromCatalog !== 0 && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                  {preview.diffFromCatalog < 0
                    ? `${formatNaira(Math.abs(preview.diffFromCatalog))} below standard catalogue price (internal only)`
                    : `${formatNaira(preview.diffFromCatalog)} above standard catalogue price (internal only)`}
                </p>
              )}
            </div>
          </div>

          {/* Scope selector */}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
              Effective Scope
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEffectiveScope('CURRENT_PERIOD')}
                className={`rounded-lg border px-3 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                  effectiveScope === 'CURRENT_PERIOD'
                    ? 'border-[#14284B] bg-[#14284B]/5 text-[#14284B] dark:border-slate-300 dark:bg-white/10 dark:text-white'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900'
                }`}
              >
                <div className="font-semibold">Current open billing period</div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  Recalculates current remaining balance safely.
                </div>
              </button>
              <button
                type="button"
                onClick={() => setEffectiveScope('NEXT_PERIOD')}
                className={`rounded-lg border px-3 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                  effectiveScope === 'NEXT_PERIOD'
                    ? 'border-[#14284B] bg-[#14284B]/5 text-[#14284B] dark:border-slate-300 dark:bg-white/10 dark:text-white'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900'
                }`}
              >
                <div className="font-semibold">Next billing period / renewal</div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  Leaves current invoice unchanged; applies on renewal.
                </div>
              </button>
            </div>
          </div>

          {/* Optional schedule adjustment */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Billing Cycle
              </label>
              <select
                value={cycle}
                onChange={(e) => setCycle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              >
                <option value="monthly">Monthly</option>
                <option value="termly">Termly</option>
                <option value="annual">Annual</option>
                <option value="one_off">One-Off</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Next Payment Due Date
              </label>
              <input
                type="date"
                value={nextDueDate}
                onChange={(e) => setNextDueDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              />
            </div>
          </div>

          {/* Internal notes */}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Internal Admin Notes (never displayed to parent)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Sibling discount agreed with guardian, or custom 1-on-1 intensive arrangement"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#14284B] focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
            />
          </div>

          {/* Compact Financial Preview */}
          <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-2">
              Financial Impact Preview
            </div>
            <div className="grid grid-cols-2 gap-y-1.5 text-xs">
              <span className="text-slate-500 dark:text-zinc-400">Existing agreed fee</span>
              <span className="text-right font-medium tabular-nums text-slate-900 dark:text-white">
                {formatNaira(preview.existing)}
              </span>

              <span className="text-slate-500 dark:text-zinc-400">New agreed fee</span>
              <span className="text-right font-semibold tabular-nums text-[#14284B] dark:text-white">
                {formatNaira(preview.newFee)}
              </span>

              <span className="text-slate-500 dark:text-zinc-400">Amount already paid</span>
              <span className="text-right font-medium tabular-nums text-slate-900 dark:text-white">
                {formatNaira(preview.paid)}
              </span>

              <span className="text-slate-500 dark:text-zinc-400">New outstanding balance</span>
              <span className="text-right font-semibold tabular-nums text-[#B91C1C] dark:text-red-400">
                {formatNaira(preview.newOutstanding)}
              </span>

              <span className="text-slate-500 dark:text-zinc-400">Effective scope</span>
              <span className="text-right font-medium text-slate-800 dark:text-zinc-200">
                {effectiveScope === 'CURRENT_PERIOD' ? 'Current open period' : 'Next billing period'}
              </span>
            </div>
            {preview.overpaid > 0 && effectiveScope === 'CURRENT_PERIOD' && (
              <p className="mt-2 border-t border-slate-200 pt-2 text-[11px] text-amber-700 dark:border-zinc-800 dark:text-amber-400">
                Note: Amount already paid exceeds the new fee by {formatNaira(preview.overpaid)}. Historical transactions remain intact; remaining balance will be ₦0.
              </p>
            )}
          </div>

          {/* Audit history snippet if available */}
          {Array.isArray(target.agreedFeeHistory) && target.agreedFeeHistory.length > 0 && (
            <div className="border-t border-slate-200 pt-3 dark:border-zinc-800">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-2">
                Previous Fee Changes
              </div>
              <div className="space-y-1.5 max-h-28 overflow-y-auto">
                {target.agreedFeeHistory
                  .slice()
                  .reverse()
                  .slice(0, 5)
                  .map((h, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between text-[11px] text-slate-600 dark:text-zinc-400"
                    >
                      <span>
                        {formatNaira(Number(h.previousAgreedFee || 0))} →{' '}
                        <strong className="text-slate-900 dark:text-zinc-200">
                          {formatNaira(Number(h.newAgreedFee || 0))}
                        </strong>{' '}
                        ({h.changedByName || 'Admin'})
                      </span>
                      <span className="tabular-nums text-[10px]">
                        {h.changedAt ? new Date(h.changedAt).toLocaleDateString('en-NG') : '—'}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#14284B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0f1f3b] disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save Agreed Fee
          </button>
        </div>
      </div>
    </div>
  );
};
