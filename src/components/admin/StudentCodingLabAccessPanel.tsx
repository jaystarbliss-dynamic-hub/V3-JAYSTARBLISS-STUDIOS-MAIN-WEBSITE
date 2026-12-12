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
import { collection, doc, getDoc, getDocs, limit, query, where, writeBatch } from 'firebase/firestore';
import { useToast } from '../../contexts/ToastContext';
import { auth, db } from '../../lib/firebase';
import {
  buildStudentCodingLabOverridePayload,
  resolveEffectiveCodingLabAccess,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
} from '../../lib/codingLabAccessOverride';
import { resolveSchoolCodingLabEligibility } from '../../lib/schoolProgrammeEntitlement';

interface StudentCodingLabAccessPanelProps {
  student: {
    id: string;
    firebaseUid?: string;
    email?: string;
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
    selectedProgramIds?: string[];
    assignedProgramIds?: string[];
    assignedProgrammeHasCodingLab?: boolean;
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
      programmeHasCodingLab: baseSchoolProgramme || Boolean(student.assignedProgrammeHasCodingLab),
    });
  }, [student, schoolDoc]);

  const sourceBadge = useMemo(() => {
    switch (decision.source) {
      case 'ACCOUNT_BLOCKED':
        return {
          label: 'Account Blocked / Suspended',
          cls: 'text-[#B91C1C] dark:text-red-400',
        };
      case 'STUDENT_REVOKE_OVERRIDE':
        return {
          label: 'Explicitly Revoked (Overrides School)',
          cls: 'text-[#B91C1C] dark:text-red-400',
        };
      case 'STUDENT_GRANT_OVERRIDE':
        return {
          label: 'Direct Individual Student Grant',
          cls: 'text-emerald-700 dark:text-emerald-400',
        };
      case 'SCHOOL_OPEN_OVERRIDE':
        return {
          label: 'Inherited from School-Wide Grant',
          cls: 'text-slate-900 dark:text-white',
        };
      case 'PROGRAMME_ENTITLEMENT':
        return {
          label: 'Active Programme Entitlement',
          cls: 'text-slate-900 dark:text-white',
        };
      case 'OVERRIDE_EXPIRED_NO_ENTITLEMENT':
        return {
          label: 'Override Expired (Restricted)',
          cls: 'text-amber-700 dark:text-amber-400',
        };
      default:
        return {
          label: 'No Active Entitlement',
          cls: 'text-slate-600 dark:text-zinc-400',
        };
    }
  }, [decision.source]);

  const applyDirectFirestoreOverride = async (
    mode: StudentCodingLabOverrideMode,
    trimmedReason: string,
    expiryValue: string | null,
    user: NonNullable<typeof auth.currentUser>
  ): Promise<StudentCodingLabAccessOverride> => {
    const actorName = user.displayName || user.email || 'Super Admin';
    const override = buildStudentCodingLabOverridePayload({
      mode,
      reason: trimmedReason,
      expiresAt: expiryValue,
      actorUid: user.uid,
      actorName,
      previousOverride: student.codingLabAccessOverride || null,
    });

    const targetDocMap = new Map<string, any>();
    const addSnap = (snap: any) => {
      if (snap?.exists?.()) {
        targetDocMap.set(`${snap.ref.parent.id}/${snap.id}`, snap);
      }
    };

    const candidateStdIds = Array.from(
      new Set([student.studentsDocId, student.id, student.firebaseUid].map((s) => String(s || '').trim()).filter(Boolean))
    );
    const candidateIndIds = Array.from(
      new Set([student.individualStudentDocId, student.id, student.firebaseUid].map((s) => String(s || '').trim()).filter(Boolean))
    );
    const candidateUserIds = Array.from(
      new Set([student.firebaseUid, student.docSource === 'users' ? student.id : ''].map((s) => String(s || '').trim()).filter(Boolean))
    );

    const lookupPromises: Promise<any>[] = [
      ...candidateStdIds.map((id) => getDoc(doc(db, 'students', id)).catch(() => null)),
      ...candidateIndIds.map((id) => getDoc(doc(db, 'individualStudents', id)).catch(() => null)),
      ...candidateUserIds.map((id) => getDoc(doc(db, 'users', id)).catch(() => null)),
    ];

    const uid = String(student.firebaseUid || '').trim();
    if (uid) {
      lookupPromises.push(
        getDocs(query(collection(db, 'students'), where('firebaseUid', '==', uid), limit(5))).catch(() => null),
        getDocs(query(collection(db, 'students'), where('userId', '==', uid), limit(5))).catch(() => null),
        getDocs(query(collection(db, 'individualStudents'), where('firebaseUid', '==', uid), limit(5))).catch(() => null),
        getDocs(query(collection(db, 'individualStudents'), where('userId', '==', uid), limit(5))).catch(() => null)
      );
    }

    const snaps = await Promise.all(lookupPromises);
    for (const res of snaps) {
      if (!res) continue;
      if (Array.isArray(res.docs)) {
        res.docs.forEach((d: any) => addSnap(d));
      } else {
        addSnap(res);
      }
    }

    if (targetDocMap.size === 0) {
      throw new Error('Authoritative student record was not found.');
    }

    const docPatch = {
      codingLabAccessOverride: override,
      updatedAt: override.updatedAt,
    };

    const batch = writeBatch(db);
    targetDocMap.forEach((snap) => {
      batch.set(snap.ref, docPatch, { merge: true });
    });

    const primarySnap = Array.from(targetDocMap.values())[0];
    const auditRef = doc(collection(db, 'adminAuditLogs'));
    batch.set(auditRef, {
      action:
        mode === 'GRANT'
          ? 'GRANT_STUDENT_CODING_LAB_ACCESS'
          : mode === 'REVOKE'
          ? 'REVOKE_STUDENT_CODING_LAB_ACCESS'
          : 'RESET_STUDENT_CODING_LAB_ACCESS',
      targetType: 'STUDENT',
      targetId: primarySnap.id,
      targetName: student.fullName || student.id,
      schoolId: student.schoolId || null,
      previousState: student.codingLabAccessOverride || null,
      newState: override,
      reason: override.reason,
      actorUid: user.uid,
      actorName,
      actorEmail: user.email || '',
      createdAt: override.updatedAt,
    });

    await batch.commit();
    return override;
  };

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

    const expiryValue = mode !== 'DEFAULT' && !isPermanent ? expiresAt.trim() : null;
    setSubmitting(mode);
    try {
      let savedOverride: StudentCodingLabAccessOverride | null = null;
      let shouldFallbackToFirestore = false;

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
            firebaseUid: student.firebaseUid || '',
            email: student.email || '',
            studentsDocId: student.studentsDocId || '',
            individualStudentDocId: student.individualStudentDocId || '',
            docSource: student.docSource || '',
            mode,
            reason: trimmedReason,
            expiresAt: expiryValue,
          }),
        });

        if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 404) {
          shouldFallbackToFirestore = true;
        } else {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.ok) {
            throw new Error(data?.error || `Request failed (${res.status}).`);
          }
          savedOverride = data.codingLabAccessOverride as StudentCodingLabAccessOverride;
        }
      } catch (networkErr: any) {
        if (networkErr instanceof TypeError || String(networkErr?.message || '').includes('Failed to fetch')) {
          shouldFallbackToFirestore = true;
        } else {
          throw networkErr;
        }
      }

      if (shouldFallbackToFirestore) {
        savedOverride = await applyDirectFirestoreOverride(mode, trimmedReason, expiryValue, user);
      }

      if (!savedOverride) {
        throw new Error('Failed to update student Coding Lab access.');
      }

      onOverrideUpdated(savedOverride);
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
      const code = err instanceof Error ? err.message : '';
      const friendly =
        code === 'OVERRIDE_EXPIRY_MUST_BE_FUTURE'
          ? 'Expiration date must be today or in the future.'
          : code === 'INVALID_EXPIRY_DATE'
          ? 'Provide a valid expiration date.'
          : err instanceof Error
          ? err.message
          : 'Failed to update student Coding Lab access.';
      toast.error(friendly);
    } finally {
      setSubmitting(null);
    }
  };

  const existingOverride = student.codingLabAccessOverride || null;

  return (
    <div className="rounded-xl border border-slate-200/90 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 size={16} className="text-slate-700 dark:text-zinc-300" />
          <h4 className="text-xs font-bold text-slate-900 dark:text-white">
            Coding Lab Access Control
          </h4>
          <span className="text-[11px] font-medium text-slate-400 dark:text-zinc-500">
            · Super Admin
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 text-xs font-bold ${
            decision.allowed
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-[#B91C1C] dark:text-red-400'
          }`}
        >
          {decision.allowed ? <CheckCircle2 size={13} /> : <Lock size={13} />}
          {decision.allowed ? 'Access Open' : 'Access Restricted'}
        </span>
      </div>

      {/* Effective Status & Source */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800 p-3.5">
          <div className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">
            Effective Source
          </div>
          <p className={`mt-1 text-xs font-bold ${sourceBadge.cls}`}>
            {sourceBadge.label}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
            {decision.reason}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800 p-3.5 space-y-1">
          <div className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">
            Scope &amp; Metadata
          </div>
          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
            <strong>Student:</strong> {student.fullName} ({student.studentType})
          </p>
          {student.schoolName && (
            <p className="text-[11px] text-slate-700 dark:text-zinc-300">
              <strong>School:</strong> {student.schoolName}
              {decision.schoolOverrideActive ? ' (School-Wide Open)' : ''}
            </p>
          )}
          {(decision.activeOverrideGrantedByName || existingOverride?.grantedByName) && (
            <p className="text-[11px] text-slate-600 dark:text-zinc-400">
              <strong>Updated By:</strong>{' '}
              {decision.activeOverrideGrantedByName || existingOverride?.updatedByName || existingOverride?.grantedByName}
            </p>
          )}
          {(decision.activeOverrideExpiresAt || existingOverride?.expiresAt) && (
            <p className="text-[11px] text-slate-600 dark:text-zinc-400">
              <strong>Expiry:</strong>{' '}
              {formatDisplayDate(decision.activeOverrideExpiresAt || existingOverride?.expiresAt)}
            </p>
          )}
        </div>
      </div>

      {decision.source === 'ACCOUNT_BLOCKED' && (
        <div className="rounded-xl bg-red-50/50 dark:bg-red-950/20 border border-red-200/80 dark:border-red-900/50 p-3 text-[11px] text-[#B91C1C] dark:text-red-300 flex items-start gap-2">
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
            className="min-h-9 px-3.5 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] dark:bg-white dark:text-[#0F172A] dark:hover:bg-slate-200 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {submitting === 'GRANT' ? <Loader2 size={13} className="animate-spin" /> : <Unlock size={13} />}
            Grant Open Access
          </button>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => handleSubmit('REVOKE')}
            className="min-h-9 px-3.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {submitting === 'REVOKE' ? <Loader2 size={13} className="animate-spin" /> : <Ban size={13} />}
            Explicitly Revoke
          </button>

          {existingOverride && existingOverride.mode !== 'DEFAULT' && (
            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => handleSubmit('DEFAULT')}
              className="min-h-9 px-3.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
