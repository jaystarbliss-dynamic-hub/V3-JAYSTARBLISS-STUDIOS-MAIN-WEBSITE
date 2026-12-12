import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { auth } from '../../lib/firebase';
import {
  evaluateSchoolCodingLabOverrideStatus,
  type SchoolCodingLabAccessOverride,
} from '../../lib/codingLabAccessOverride';

interface SchoolCodingLabAccessPanelProps {
  school: {
    id: string;
    name: string;
    status?: string;
    codingLabAccessOverride?: SchoolCodingLabAccessOverride | null;
    programs?: any[];
  };
  eligibleActiveStudentCount: number;
  programmeCodingLabCount: number;
  onOverrideUpdated: (nextOverride: SchoolCodingLabAccessOverride) => void;
}

const formatDisplayDate = (raw?: string | null): string => {
  if (!raw) return 'Permanent (until revoked)';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw} (End of day, Lagos time)`;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
};

export const SchoolCodingLabAccessPanel: React.FC<SchoolCodingLabAccessPanelProps> = ({
  school,
  eligibleActiveStudentCount,
  programmeCodingLabCount,
  onOverrideUpdated,
}) => {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [isPermanent, setIsPermanent] = useState(true);
  const [expiresAt, setExpiresAt] = useState('');
  const [submitting, setSubmitting] = useState<'OPEN' | 'DEFAULT' | null>(null);

  const summary = useMemo(
    () => evaluateSchoolCodingLabOverrideStatus(school),
    [school]
  );

  const accessSourceLabel = summary.isOpen
    ? 'Super Admin School-Wide Grant'
    : programmeCodingLabCount > 0
    ? `Normal Programme Entitlement (${programmeCodingLabCount} Coding Lab programme${programmeCodingLabCount === 1 ? '' : 's'})`
    : summary.isExpired
    ? 'Expired Grant — Normal Programme Entitlement'
    : 'Normal Programme Entitlement (Not Enabled)';

  const handleSubmit = async (mode: 'OPEN' | 'DEFAULT') => {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      toast.error('Please enter an administrative reason before updating Coding Lab access.');
      return;
    }
    if (mode === 'OPEN' && !isPermanent && !expiresAt.trim()) {
      toast.error('Select an expiration date or switch to Permanent Access.');
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      toast.error('You must be signed in as Super Admin to perform this action.');
      return;
    }

    setSubmitting(mode);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-coding-lab-access', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'set_school_coding_lab_override',
          schoolId: school.id,
          mode,
          reason: trimmedReason,
          expiresAt: mode === 'OPEN' && !isPermanent ? expiresAt.trim() : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `Request failed (${res.status}).`);
      }

      onOverrideUpdated(data.codingLabAccessOverride as SchoolCodingLabAccessOverride);
      setReason('');
      if (mode === 'DEFAULT') {
        setExpiresAt('');
        setIsPermanent(true);
      }
      toast.success(
        mode === 'OPEN'
          ? `Open Coding Lab access enabled for ${school.name}. Programme billing remains unchanged.`
          : `${school.name} returned to normal programme-based Coding Lab entitlement.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update school Coding Lab access.');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Code2 size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Coding Lab Access Control
              </h3>
              <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                Super Admin Only
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              School-wide Coding Lab override for <strong className="text-slate-800 dark:text-slate-200">{school.name}</strong>. Grants Coding Lab access only without modifying tuition fees, subscriptions, or balances.
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-wide ${
            summary.isOpen
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
              : summary.isExpired
              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
              : programmeCodingLabCount > 0
              ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
          }`}
        >
          {summary.isOpen ? (
            <>
              <Unlock size={12} /> School-Wide Open
            </>
          ) : summary.isExpired ? (
            <>
              <ShieldAlert size={12} /> Override Expired
            </>
          ) : programmeCodingLabCount > 0 ? (
            <>
              <CheckCircle2 size={12} /> Programme Entitled
            </>
          ) : (
            <>
              <Lock size={12} /> Default (Restricted)
            </>
          )}
        </span>
      </div>

      {/* Authoritative Status Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Access Source
          </div>
          <div className="mt-1 font-bold text-slate-900 dark:text-white">
            {accessSourceLabel}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Eligible Active Students
          </div>
          <div className="mt-1 font-black text-slate-900 dark:text-white">
            {eligibleActiveStudentCount} Active Learner{eligibleActiveStudentCount === 1 ? '' : 's'}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            Suspended accounts &amp; student-level revokes remain blocked
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Override Expiry
          </div>
          <div className="mt-1 font-bold text-slate-900 dark:text-white">
            {summary.override && summary.override.mode === 'OPEN'
              ? formatDisplayDate(summary.override.expiresAt)
              : 'No active override'}
          </div>
        </div>
      </div>

      {/* Previous / Active Audit Metadata */}
      {summary.override && (summary.override.grantedByName || summary.override.reason) && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 text-xs space-y-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-indigo-500" />
              Last Policy Action ({summary.status})
            </span>
            <span className="text-[11px] text-slate-500">
              {summary.override.updatedAt
                ? formatDisplayDate(summary.override.updatedAt)
                : summary.override.grantedAt
                ? formatDisplayDate(summary.override.grantedAt)
                : ''}
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-300">
            <strong>By:</strong>{' '}
            {summary.override.updatedByName || summary.override.grantedByName || 'Super Admin'}
          </p>
          {summary.override.reason && (
            <p className="text-slate-600 dark:text-slate-300">
              <strong>Note:</strong> {summary.override.reason}
            </p>
          )}
        </div>
      )}

      {/* Controls */}
      <div className="space-y-3 pt-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              Duration Policy (for Open Access)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPermanent(true)}
                className={`flex-1 min-h-10 rounded-xl text-xs font-bold border transition-all ${
                  isPermanent
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
              >
                Permanent
              </button>
              <button
                type="button"
                onClick={() => setIsPermanent(false)}
                className={`flex-1 min-h-10 rounded-xl text-xs font-bold border transition-all ${
                  !isPermanent
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
              >
                Set Expiry Date
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              Expiration Date (Lagos Time)
            </label>
            <input
              type="date"
              disabled={isPermanent}
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-white disabled:opacity-50"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
            Administrative Reason / Audit Note <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Approved 30-day Coding Lab pilot for Term 2 showcase"
            className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => handleSubmit('OPEN')}
            className="min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black inline-flex items-center gap-2 transition-all"
          >
            {submitting === 'OPEN' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Unlock size={14} />
            )}
            {summary.isOpen ? 'Update School-Wide Open Grant' : 'Open Coding Lab for Whole School'}
          </button>

          {(summary.isOpen || summary.isExpired || summary.override?.mode === 'OPEN') && (
            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => handleSubmit('DEFAULT')}
              className="min-h-10 px-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-300 text-xs font-black inline-flex items-center gap-2 transition-all"
            >
              {submitting === 'DEFAULT' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <RotateCcw size={14} />
              )}
              Revoke &amp; Return to Programme Entitlement
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
