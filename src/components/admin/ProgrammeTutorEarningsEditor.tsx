import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Percent,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import {
  type ProgrammeTutorAssignment,
  validateProgrammeTutorAssignmentsClient,
} from '../../lib/programHierarchy';

interface TutorOption {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface ProgrammeTutorEarningsEditorProps {
  assignments: ProgrammeTutorAssignment[];
  onChange: (next: ProgrammeTutorAssignment[]) => void;
  programmeFee: number;
  programmeTitle?: string;
  compact?: boolean;
  darkSurface?: boolean;
}

const TUTOR_ROLES = new Set([
  'staff',
  'tutor',
  'instructor',
  'faculty',
  'mentor',
  'teacher',
]);

function formatNaira(amount: number): string {
  return `₦${Math.round(Number(amount || 0) * 100) / 100 === Math.floor(Number(amount || 0))
    ? Math.floor(Number(amount || 0)).toLocaleString('en-NG')
    : Number(amount || 0).toLocaleString('en-NG', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
}

export const ProgrammeTutorEarningsEditor: React.FC<
  ProgrammeTutorEarningsEditorProps
> = ({
  assignments,
  onChange,
  programmeFee,
  programmeTitle,
  compact = false,
  darkSurface = false,
}) => {
  const [tutors, setTutors] = useState<TutorOption[]>([]);
  const [loadingTutors, setLoadingTutors] = useState(true);
  const [selectedTutorId, setSelectedTutorId] = useState('');
  const [newPercentage, setNewPercentage] = useState('50');

  useEffect(() => {
    let active = true;
    const loadTutors = async () => {
      setLoadingTutors(true);
      try {
        const snap = await getDocs(query(collection(db, 'users'), limit(300)));
        if (!active) return;

        const list: TutorOption[] = [];
        snap.docs.forEach((d) => {
          const data = d.data() as Record<string, any>;
          const roleLower = String(data.role || '').trim().toLowerCase();
          const statusUpper = String(data.accountStatus || data.status || 'ACTIVE')
            .trim()
            .toUpperCase();
          if (statusUpper === 'DELETED' || statusUpper === 'SUSPENDED') return;
          if (!TUTOR_ROLES.has(roleLower)) return;

          const name = String(
            data.displayName || data.name || data.fullName || data.email || 'Tutor'
          ).trim();
          list.push({
            id: d.id,
            name,
            email: String(data.email || '').trim(),
            role: String(data.role || 'Tutor'),
          });
        });

        list.sort((a, b) => a.name.localeCompare(b.name));
        setTutors(list);
      } catch (err) {
        console.error('Failed to load tutors for programme assignment:', err);
      } finally {
        if (active) setLoadingTutors(false);
      }
    };
    void loadTutors();
    return () => {
      active = false;
    };
  }, []);

  const validation = useMemo(
    () => validateProgrammeTutorAssignmentsClient(assignments),
    [assignments]
  );

  const assignedIds = useMemo(
    () => new Set(assignments.map((a) => a.tutorId)),
    [assignments]
  );

  const availableTutors = useMemo(
    () => tutors.filter((t) => !assignedIds.has(t.id)),
    [tutors, assignedIds]
  );

  const safeFee = Math.max(0, Number(programmeFee || 0));

  const handleAddTutor = () => {
    if (!selectedTutorId) return;
    const found = tutors.find((t) => t.id === selectedTutorId);
    if (!found) return;
    if (assignedIds.has(found.id)) return;

    const parsedPct = Number(newPercentage);
    const defaultRemaining = Math.max(
      1,
      Math.min(100, validation.remainingPlatformPercentage || 10)
    );
    const pct =
      Number.isFinite(parsedPct) && parsedPct > 0 && parsedPct <= 100
        ? Math.round(parsedPct * 100) / 100
        : defaultRemaining;

    onChange([
      ...assignments,
      {
        tutorId: found.id,
        tutorName: found.name,
        tutorEmail: found.email,
        percentage: pct,
        assignedAt: new Date().toISOString(),
      },
    ]);
    setSelectedTutorId('');
    const nextRemaining = Math.max(
      0,
      Math.round((100 - (validation.totalPercentage + pct)) * 100) / 100
    );
    setNewPercentage(nextRemaining > 0 ? String(Math.min(nextRemaining, 25)) : '10');
  };

  const handlePercentageChange = (tutorId: string, rawValue: string) => {
    const num = rawValue === '' ? 0 : Number(rawValue);
    onChange(
      assignments.map((item) =>
        item.tutorId === tutorId
          ? {
              ...item,
              percentage: Number.isFinite(num)
                ? Math.round(num * 100) / 100
                : 0,
            }
          : item
      )
    );
  };

  const handleReplaceTutor = (oldTutorId: string, nextTutorId: string) => {
    if (!nextTutorId || nextTutorId === oldTutorId) return;
    const replacement = tutors.find((t) => t.id === nextTutorId);
    if (!replacement) return;
    if (assignedIds.has(replacement.id)) return;

    onChange(
      assignments.map((item) =>
        item.tutorId === oldTutorId
          ? {
              ...item,
              tutorId: replacement.id,
              tutorName: replacement.name,
              tutorEmail: replacement.email,
              assignedAt: new Date().toISOString(),
            }
          : item
      )
    );
  };

  const handleRemoveTutor = (tutorId: string) => {
    onChange(assignments.filter((item) => item.tutorId !== tutorId));
  };

  const progressWidth = Math.min(100, Math.max(0, validation.totalPercentage));
  const isOverLimit = validation.totalPercentage > 100;

  return (
    <div
      className={`rounded-2xl border ${
        darkSurface
          ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
          : 'bg-slate-50/80 border-slate-200'
      } ${compact ? 'p-4 space-y-4' : 'p-5 space-y-5'}`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h3
            className={`text-sm font-black uppercase tracking-wider flex items-center gap-2 ${
              darkSurface
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-900'
            }`}
          >
            <Users size={16} className="text-[#B91C1C]" />
            <span>Public Group Tutor Revenue Split Configuration</span>
          </h3>
          <p
            className={`text-xs mt-1 leading-relaxed ${
              darkSurface
                ? 'text-slate-500 dark:text-slate-400'
                : 'text-slate-500'
            }`}
          >
            Assign one or more tutors to{' '}
            <strong className={darkSurface ? 'text-slate-800 dark:text-slate-200' : 'text-slate-800'}>
              {programmeTitle || 'this programme'}
            </strong>{' '}
            and set the percentage share each tutor earns from confirmed{' '}
            <strong className={darkSurface ? 'text-slate-800 dark:text-slate-200' : 'text-slate-800'}>
              Public Group
            </strong>{' '}
            enrolments. Private 1-on-1 mentorship payments are routed exclusively to the student&apos;s individually assigned tutor at their configured Naira payout rate.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold tabular-nums ${
              isOverLimit
                ? 'bg-red-50 border-red-300 text-red-700'
                : validation.totalPercentage > 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-white border-slate-200 text-slate-600'
            }`}
          >
            Allocated: {validation.totalPercentage}% / 100%
          </div>
          <div className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 tabular-nums">
            Platform: {validation.remainingPlatformPercentage}%
          </div>
        </div>
      </div>

      {/* Allocation Bar */}
      <div className="space-y-1.5">
        <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              isOverLimit
                ? 'bg-red-600'
                : validation.totalPercentage === 100
                ? 'bg-emerald-600'
                : 'bg-[#B91C1C]'
            }`}
            style={{ width: `${progressWidth}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Reference Programme Fee:{' '}
            <strong className="font-mono text-slate-800 dark:text-slate-200">
              {formatNaira(safeFee)}
            </strong>{' '}
            per enrolment
          </span>
          <span>
            Platform Retained Share:{' '}
            <strong className="font-mono text-slate-800 dark:text-slate-200">
              {formatNaira((safeFee * validation.remainingPlatformPercentage) / 100)}
            </strong>{' '}
            ({validation.remainingPlatformPercentage}%)
          </span>
        </div>
      </div>

      {/* Validation Errors */}
      {!validation.valid && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <div className="space-y-0.5 font-semibold">
            {validation.errors.map((err, idx) => (
              <p key={idx}>{err}</p>
            ))}
          </div>
        </div>
      )}

      {/* Add Tutor Row */}
      <div
        className={`p-3.5 rounded-xl border ${
          darkSurface
            ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
            : 'bg-white border-slate-200'
        } grid grid-cols-1 sm:grid-cols-12 gap-3 items-end`}
      >
        <div className="sm:col-span-6 space-y-1">
          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            Select Tutor to Assign
          </label>
          <select
            value={selectedTutorId}
            onChange={(e) => setSelectedTutorId(e.target.value)}
            disabled={loadingTutors || availableTutors.length === 0}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white"
          >
            <option value="">
              {loadingTutors
                ? 'Loading faculty tutors...'
                : availableTutors.length === 0
                ? 'All active tutors assigned'
                : 'Choose a tutor...'}
            </option>
            {availableTutors.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} {t.email ? `(${t.email})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3 space-y-1">
          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            Earning Share (%)
          </label>
          <div className="relative">
            <input
              type="number"
              min={0.5}
              max={100}
              step={0.5}
              value={newPercentage}
              onChange={(e) => setNewPercentage(e.target.value)}
              placeholder="50"
              className="w-full pl-3 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold text-slate-900 dark:text-white"
            />
            <Percent
              size={13}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
          </div>
        </div>

        <div className="sm:col-span-3">
          <button
            type="button"
            onClick={handleAddTutor}
            disabled={!selectedTutorId}
            className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-black disabled:opacity-40 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <UserPlus size={14} />
            <span>Assign Tutor</span>
          </button>
        </div>
      </div>

      {/* Assigned Tutors Earnings Table */}
      {assignments.length > 0 ? (
        <div
          className={`rounded-xl border overflow-hidden ${
            darkSurface
              ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-[10px] font-black uppercase tracking-wider text-slate-500">
                  <th className="px-3.5 py-2.5 text-left">Assigned Tutor</th>
                  <th className="px-3.5 py-2.5 text-left w-36">Earning Share (%)</th>
                  <th className="px-3.5 py-2.5 text-right">Earnings / Student</th>
                  <th className="px-3.5 py-2.5 text-right w-20">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {assignments.map((item) => {
                  const perStudent =
                    Math.round(((safeFee * Number(item.percentage || 0)) / 100) * 100) /
                    100;
                  const invalidRow =
                    !Number.isFinite(item.percentage) ||
                    item.percentage <= 0 ||
                    item.percentage > 100;

                  const replacementOptions = tutors.filter(
                    (t) => t.id === item.tutorId || !assignedIds.has(t.id)
                  );

                  return (
                    <tr key={item.tutorId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                      <td className="px-3.5 py-2.5">
                        {replacementOptions.length > 0 ? (
                          <select
                            value={item.tutorId}
                            onChange={(e) =>
                              handleReplaceTutor(item.tutorId, e.target.value)
                            }
                            aria-label={`Replace assigned tutor ${item.tutorName}`}
                            className="w-full max-w-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                          >
                            {replacementOptions.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-bold text-slate-900 dark:text-white">
                            {item.tutorName}
                          </span>
                        )}
                        {item.tutorEmail && (
                          <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                            {item.tutorEmail}
                          </p>
                        )}
                      </td>

                      <td className="px-3.5 py-2.5">
                        <div className="relative w-28">
                          <input
                            type="number"
                            min={0.5}
                            max={100}
                            step={0.5}
                            value={item.percentage || ''}
                            onChange={(e) =>
                              handlePercentageChange(item.tutorId, e.target.value)
                            }
                            aria-label={`Earning percentage for ${item.tutorName}`}
                            className={`w-full pl-2.5 pr-7 py-1.5 rounded-lg border text-xs font-mono font-bold ${
                              invalidRow
                                ? 'border-red-400 bg-red-50 text-red-700'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white'
                            }`}
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                            %
                          </span>
                        </div>
                      </td>

                      <td className="px-3.5 py-2.5 text-right font-mono font-black text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatNaira(perStudent)}
                      </td>

                      <td className="px-3.5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveTutor(item.tutorId)}
                          title="Remove tutor from programme"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {/* Live Summary Row */}
                <tr className="bg-slate-50/80 dark:bg-slate-800/40 font-bold">
                  <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300">
                    Total Tutor Payout ({assignments.length}{' '}
                    {assignments.length === 1 ? 'Tutor' : 'Tutors'})
                  </td>
                  <td
                    className={`px-3.5 py-2.5 font-mono font-black tabular-nums ${
                      isOverLimit ? 'text-red-600' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {validation.totalPercentage}%
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-black text-slate-900 dark:text-white tabular-nums">
                    {formatNaira((safeFee * validation.totalPercentage) / 100)}
                  </td>
                  <td className="px-3.5 py-2.5 text-right">
                    {validation.valid ? (
                      <CheckCircle2 size={15} className="text-emerald-600 inline" />
                    ) : (
                      <AlertTriangle size={15} className="text-red-600 inline" />
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div
          className={`p-4 rounded-xl border border-dashed text-center text-xs ${
            darkSurface
              ? 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              : 'border-slate-300 text-slate-500'
          }`}
        >
          <Plus size={16} className="mx-auto mb-1 text-slate-400" />
          No programme-specific tutors assigned yet. Add one or more tutors above to automatically distribute enrolment earnings upon payment confirmation.
        </div>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Stored privately in <code className="font-mono text-[10px]">programInternalStaff</code>. These percentage shares apply strictly to Public Group enrolments and lock immutably at payment confirmation time. Private 1-on-1 mentorship and school-based tutor compensation are calculated separately.
      </p>
    </div>
  );
};

export default ProgrammeTutorEarningsEditor;
