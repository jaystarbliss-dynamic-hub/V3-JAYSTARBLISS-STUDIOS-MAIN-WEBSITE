import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Code2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { auth } from '../../lib/firebase';
import {
  resolveEffectiveCodingLabAccess,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
} from '../../lib/codingLabAccessOverride';
import { resolveSchoolCodingLabEligibility } from '../../lib/schoolProgrammeEntitlement';

interface StudentCodingLabAccessPanelProps {
  student: {
    id: string;
    studentsDocId?: string;
    individualStudentDocId?: string;
    docSource?: 'students' | 'individualStudents' | 'users';
    fullName: string;
    studentType: 'school' | 'personal' | 'parent';
    schoolId?: string;
    schoolName?: string;
    accountStatus: string;
    class?: string;
    programId?: string;
    codingLabAccessOverride?: StudentCodingLabAccessOverride | null;
  };
  schoolDoc?: Record<string, any> | null;
  onOverrideUpdated: (nextOverride: StudentCodingLabAccessOverride) => void;
}

const formatDisplayDate = (raw?: string | null): string => {
  if (!raw) return 'Permanent (until revoked)';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw} (End of day, Lagos time)`;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });
};

export const StudentCodingLabAccessPanel: React.FC<StudentCodingLabAccessPanelProps> = ({
  student,
  schoolDoc,
  onOverrideUpdated,
}) => {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [isPermanent, setIsPermanent] = useState(true);
  const [expiresAt, setExpiresAt] = useState('');
  const [submitting, setSubmitting] = useState<StudentCodingLabOverrideMode | null>(null);

  const decision = useMemo(() => {
    const baseSchoolProgramme =
      schoolDoc && student.schoolId
        ? resolveSchoolCodingLabEligibility({
            schoolDoc: { ...schoolDoc, codingLabAccessOverride: null },
            studentDoc: { ...student, codingLabAccessOverride: null },
          }).eligible
        : false;

    return resolveEffectiveCodingLabAccess({
      studentDoc: student,
      schoolDoc: schoolDoc || null,
      schoolId: student.schoolId || null,
      programmeHasCodingLab: baseSchoolProgramme,
    });
  }, [student, schoolDoc]);

  const sourceBadge = useMemo(() => {
    switch (decision.source) {
      case 'ACCOUNT_BLOCKED':
        return {
          label: 'Account Blocked / Suspended',
          cls: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
        };
      case 'STUDENT_REVOKE_OVERRIDE':
        return {
          label: 'Explicitly Revoked (Overrides School)',
          cls: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
        };
      case 'STUDENT_GRANT_OVERRIDE':
        return {
          label: 'Direct Individual Student Grant',
          cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
        };
      case 'SCHOOL_OPEN_OVERRIDE':
        return {
          label: 'Inherited from School-Wide Grant',
          cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300',
        };
      case 'PROGRAMME_ENTITLEMENT':
        return {
          label: 'Active Programme Entitlement',
          cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
        };
      case 'OVERRIDE_EXPIRED_NO_ENTITLEMENT':
        return {
          label: 'Override Expired (Restricted)',
          cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
        };
      default:
        return {
          label: 'No Active Entitlement',
          cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
        };
    }
  }, [decision.source]);

  const handleSubmit = async (mode: StudentCodingLabOverrideMode) => {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      toast.error('Please enter an administrative reason before updating Coding Lab access.');
      return;
    }
    if (mode !== 'DEFAULT' && !isPermanent && !expiresAt.trim()) {
      toast.error('Select an expiration date or choose Permanent.');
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
          action: 'set_student_coding_lab_override',
          studentId: student.id,
          studentsDocId: student.studentsDocId || '',
          individualStudentDocId: student.individualStudentDocId || '',
          docSource: student.docSource || '',
          mode,
          reason: trimmedReason,
          expiresAt: mode !== 'DEFAULT' && !isPermanent ? expiresAt.trim() : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `Request failed (${res.status}).`);
      }

      onOverrideUpdated(data.codingLabAccessOverride as StudentCodingLabAccessOverride);
      setReason('');
      if (mode === 'DEFAULT') {
        setExpiresAt('');
        setIsPermanent(true);
      }
      toast.success(
        mode === 'GRANT'
          ? `Direct Coding Lab access granted for ${student.fullName}.`
          : mode === 'REVOKE'
          ? `Coding Lab access explicitly revoked for ${student.fullName}.`
          : `${student.fullName} returned to default school/programme Coding Lab policy.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update student Coding Lab access.');
    } finally {
      setSubmitting(null);
    }
  };

  const existingOverride = student.codingLabAccessOverride || null;

  return (
    <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/15 p-4 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 size={16} className="text-indigo-600 dark:text-indigo-400" />
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
            Coding Lab Access Control
          </h4>
          <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            Super Admin
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
            decision.allowed
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
          }`}
        >
          {decision.allowed ? <CheckCircle2 size={11} /> : <Lock size={11} />}
          {decision.allowed ? 'Access Open' : 'Access Restricted'}
        </span>
      </div>

      {/* Effective Status & Source */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Effective Source
          </div>
          <div className="mt-1">
            <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-extrabold ${sourceBadge.cls}`}>
              {sourceBadge.label}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400">
            {decision.reason}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Scope &amp; Metadata
          </div>
          <p className="text-[11px] text-slate-700 dark:text-slate-300">
            <strong>Student:</strong> {student.fullName} ({student.studentType})
          </p>
          {student.schoolName && (
            <p className="text-[11px] text-slate-700 dark:text-slate-300">
              <strong>School:</strong> {student.schoolName}
              {decision.schoolOverrideActive ? ' (School-Wide Open)' : ''}
            </p>
          )}
          {(decision.activeOverrideGrantedByName || existingOverride?.grantedByName) && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              <strong>Granted/Updated By:</strong>{' '}
              {decision.activeOverrideGrantedByName || existingOverride?.updatedByName || existingOverride?.grantedByName}
            </p>
          )}
          {(decision.activeOverrideExpiresAt || existingOverride?.expiresAt) && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              <strong>Expiry:</strong>{' '}
              {formatDisplayDate(decision.activeOverrideExpiresAt || existingOverride?.expiresAt)}
            </p>
          )}
        </div>
      </div>

      {decision.source === 'ACCOUNT_BLOCKED' && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 p-2.5 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <ShieldAlert size={14} className="shrink-0 mt-0.5" />
          <span>
            This student account is currently <strong>{student.accountStatus}</strong>. Coding Lab overrides never reactivate suspended or disabled accounts.
          </span>
        </div>
      )}

      {/* Override Controls */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsPermanent(true)}
              className={`flex-1 min-h-9 rounded-lg text-[11px] font-bold border ${
                isPermanent
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              Permanent
            </button>
            <button
              type="button"
              onClick={() => setIsPermanent(false)}
              className={`flex-1 min-h-9 rounded-lg text-[11px] font-bold border ${
                !isPermanent
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              Expiry Date
            </button>
          </div>
          <input
            type="date"
            disabled={isPermanent}
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="min-h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white disabled:opacity-50"
          />
        </div>

        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Required reason / audit note (does not alter fees or other students)..."
          className="w-full min-h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
        />

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => handleSubmit('GRANT')}
            className="min-h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-black inline-flex items-center gap-1.5"
          >
            {submitting === 'GRANT' ? <Loader2 size={13} className="animate-spin" /> : <Unlock size={13} />}
            Grant Open Access
          </button>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => handleSubmit('REVOKE')}
            className="min-h-9 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-black inline-flex items-center gap-1.5"
          >
            {submitting === 'REVOKE' ? <Loader2 size={13} className="animate-spin" /> : <Ban size={13} />}
            Explicitly Revoke
          </button>

          {existingOverride && existingOverride.mode !== 'DEFAULT' && (
            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => handleSubmit('DEFAULT')}
              className="min-h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              {submitting === 'DEFAULT' ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
              Reset to Default
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
