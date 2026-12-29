import React, { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { AlertCircle, CheckCircle2, Globe, Loader2, Save, ShieldAlert } from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import {
  ORG_DEFAULT_TIME_ZONE,
  getSupportedTimeZoneOptions,
  isValidIanaTimeZone,
  resolveEffectiveTimeZone,
} from '../../../api/_lib/timezone-core';

interface AdminStudentTimeZoneControlProps {
  studentId: string;
  studentUid?: string;
  studentName: string;
}

export const AdminStudentTimeZoneControl: React.FC<AdminStudentTimeZoneControlProps> = ({
  studentId,
  studentUid,
  studentName,
}) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [studentSavedTz, setStudentSavedTz] = useState<string | null>(null);
  const [assignedTz, setAssignedTz] = useState<string>('');
  const [enforcePolicy, setEnforcePolicy] = useState<boolean>(false);
  const [searchText, setSearchText] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const tzOptions = useMemo(() => getSupportedTimeZoneOptions(), []);
  const filteredOptions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return tzOptions;
    return tzOptions.filter(
      (o) =>
        o.id.toLowerCase().includes(q) ||
        o.label.toLowerCase().includes(q) ||
        o.city.toLowerCase().includes(q)
    );
  }, [tzOptions, searchText]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setFeedback(null);
      try {
        const uidCandidate = String(studentUid || '').trim();
        let saved: string | null = null;
        let assigned = '';
        let enforced = '';

        if (uidCandidate) {
          const uSnap = await getDoc(doc(db, 'users', uidCandidate)).catch(() => null);
          if (uSnap?.exists()) {
            const d = uSnap.data() || {};
            if (isValidIanaTimeZone(d.timeZone)) saved = String(d.timeZone);
            if (isValidIanaTimeZone(d.adminAssignedTimeZone)) assigned = String(d.adminAssignedTimeZone);
            if (isValidIanaTimeZone(d.adminEnforcedTimeZone)) enforced = String(d.adminEnforcedTimeZone);
          }
        }

        if (studentId) {
          const sSnap = await getDoc(doc(db, 'individualStudents', studentId)).catch(() => null);
          if (sSnap?.exists()) {
            const d = sSnap.data() || {};
            if (!saved && isValidIanaTimeZone(d.timeZone)) saved = String(d.timeZone);
            if (!assigned && isValidIanaTimeZone(d.adminAssignedTimeZone)) {
              assigned = String(d.adminAssignedTimeZone);
            }
            if (!enforced && isValidIanaTimeZone(d.adminEnforcedTimeZone)) {
              enforced = String(d.adminEnforcedTimeZone);
            }
          }
        }

        if (!active) return;
        setStudentSavedTz(saved);
        setAssignedTz(enforced || assigned || '');
        setEnforcePolicy(Boolean(enforced));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [studentId, studentUid]);

  const effectivePreview = useMemo(
    () =>
      resolveEffectiveTimeZone({
        adminEnforcedTimeZone: enforcePolicy && assignedTz ? assignedTz : null,
        userTimeZone: studentSavedTz,
        adminAssignedTimeZone: !enforcePolicy && assignedTz ? assignedTz : null,
        orgDefaultTimeZone: ORG_DEFAULT_TIME_ZONE,
      }),
    [enforcePolicy, assignedTz, studentSavedTz]
  );

  const handleSave = async () => {
    setFeedback(null);
    if (assignedTz && !isValidIanaTimeZone(assignedTz)) {
      setFeedback({ type: 'error', text: 'Select a valid IANA time zone identifier.' });
      return;
    }

    setSaving(true);
    try {
      const actorUid = auth.currentUser?.uid || 'admin';
      const payload: Record<string, unknown> = {
        adminAssignedTimeZone: assignedTz ? assignedTz : deleteField(),
        adminEnforcedTimeZone: enforcePolicy && assignedTz ? assignedTz : deleteField(),
        timeZonePolicyUpdatedAt: serverTimestamp(),
        timeZonePolicyUpdatedBy: actorUid,
      };

      const writes: Promise<unknown>[] = [];
      if (studentId) {
        writes.push(
          setDoc(doc(db, 'individualStudents', studentId), payload, { merge: true }).catch(() => {})
        );
      }
      if (studentUid) {
        writes.push(setDoc(doc(db, 'users', studentUid), payload, { merge: true }).catch(() => {}));
      }
      await Promise.all(writes);

      await addDoc(collection(db, 'adminAuditLogs'), {
        action: 'ADMIN_STUDENT_TIMEZONE_UPDATED',
        actorUid,
        actorEmail: auth.currentUser?.email || '',
        studentId,
        studentUid: studentUid || '',
        studentName,
        adminAssignedTimeZone: assignedTz || null,
        adminEnforcedTimeZone: enforcePolicy && assignedTz ? assignedTz : null,
        timestamp: serverTimestamp(),
      }).catch(() => {});

      setFeedback({
        type: 'success',
        text: assignedTz
          ? enforcePolicy
            ? `Enforced time zone policy (${assignedTz}) applied for ${studentName}.`
            : `Default time zone (${assignedTz}) saved for ${studentName}. The student may still override it in their settings.`
          : `Administrator time zone default cleared for ${studentName}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Unable to update student time zone settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 p-4 flex items-center gap-2 text-xs text-slate-500">
        <Loader2 size={14} className="animate-spin" />
        <span>Loading student time zone preferences...</span>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe size={15} className="text-[#B91C1C]" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-zinc-200">
            Student Time Zone Default
          </h4>
        </div>
        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
          Effective: {effectivePreview.timeZone}
        </span>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-relaxed">
        Assign a default IANA time zone for {studentName}. Students can override an assigned default unless administrator policy enforcement is explicitly enabled.
        {studentSavedTz ? (
          <>
            {' '}
            Student&apos;s own saved zone: <span className="font-mono font-semibold text-slate-700 dark:text-zinc-200">{studentSavedTz}</span>.
          </>
        ) : null}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-4">
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Filter zone (e.g. London, Lagos)..."
            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100"
          />
        </div>
        <div className="sm:col-span-5">
          <select
            value={assignedTz}
            onChange={(e) => setAssignedTz(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100"
          >
            <option value="">No administrator default (use student/browser/org)</option>
            {assignedTz && !filteredOptions.some((o) => o.id === assignedTz) && (
              <option value={assignedTz}>{assignedTz}</option>
            )}
            {filteredOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-3">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            <span>Save Zone</span>
          </button>
        </div>
      </div>

      {assignedTz && (
        <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-zinc-400 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={enforcePolicy}
            onChange={(e) => setEnforcePolicy(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-[#B91C1C] focus:ring-[#B91C1C]"
          />
          <span className="flex items-center gap-1">
            <ShieldAlert size={12} className="text-amber-600 shrink-0" />
            Enforce this time zone as a locked policy (prevents the student from overriding it; visibly disclosed in their settings).
          </span>
        </label>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2 p-2.5 rounded-lg text-[11px] border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
          ) : (
            <AlertCircle size={13} className="shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
};

export default AdminStudentTimeZoneControl;
