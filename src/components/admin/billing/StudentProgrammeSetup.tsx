import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCcw,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, updateDoc } from 'firebase/firestore';
import { auth, db } from '../../../lib/firebase';
import {
  fetchAllProgramsMap,
  type ProgramDeliveryOption,
  type ProgramRecord,
} from '../../../lib/programHierarchy';
import {
  extractStudentSelectedProgramIds,
  saveStudentPathwayConfiguration,
  submitPriorLearningRecognition,
} from '../../../lib/learningPathwayEngine';
import { ProgramHierarchySelector } from '../ProgramHierarchySelector';
import { billingPost, formatNaira } from '../../../lib/billing';
import { useToast } from '../../../contexts/ToastContext';

export interface StudentProgrammeSetupStudent {
  id: string;
  firebaseUid?: string | null;
  fullName: string;
  className?: string;
  isSchoolStudent?: boolean;
  schoolId?: string;
  schoolName?: string;
  parentId?: string | null;
  tutorId?: string;
  tutorName?: string;
  deliveryType?: ProgramDeliveryOption;
  teachingMode?: string;
  selectedProgramIds?: string[];
  optionalProgramIds?: string[];
  programId?: string;
  programTitle?: string;
  programmeEnrollmentId?: string | null;
  billingSource?: 'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY';
  agreedFee?: number;
  cycle?: string;
  nextDueDate?: string | null;
}

interface StudentProgrammeSetupProps {
  student: StudentProgrammeSetupStudent;
  programsMap?: Map<string, ProgramRecord>;
  compact?: boolean;
  onCancel?: () => void;
  onSaved?: (summary: {
    selectedProgramIds: string[];
    optionalProgramIds: string[];
    deliveryType: ProgramDeliveryOption;
    trackLabel: string;
  }) => void;
}

const STEPS = [
  { id: 1, label: 'Learning Pathway' },
  { id: 2, label: 'Teaching & Tutor' },
  { id: 3, label: 'Billing Responsibility' },
  { id: 4, label: 'Agreed Fee' },
  { id: 5, label: 'Schedule' },
  { id: 6, label: 'Review & Save' },
] as const;

export const StudentProgrammeSetup: React.FC<StudentProgrammeSetupProps> = ({
  student,
  programsMap: externalProgramsMap,
  compact = false,
  onCancel,
  onSaved,
}) => {
  const { toast } = useToast();
  const [step, setStep] = useState<number>(1);
  const [loadingInit, setLoadingInit] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(
    () => externalProgramsMap || new Map()
  );
  const [tutors, setTutors] = useState<Array<{ id: string; name: string; email?: string }>>([]);

  // Explicit edit state (NEVER falls back to old selection when intentionally cleared!)
  const [initialSelectedIds, setInitialSelectedIds] = useState<string[]>([]);
  const [selectedProgramIds, setSelectedProgramIds] = useState<string[]>([]);
  const [hasExplicitlyEditedPathway, setHasExplicitlyEditedPathway] = useState(false);
  const [optionalProgramIds, setOptionalProgramIds] = useState<string[]>([]);
  const [priorRecognisedIds, setPriorRecognisedIds] = useState<string[]>([]);

  // Step 2: Teaching arrangement
  const [deliveryType, setDeliveryType] = useState<ProgramDeliveryOption>(
    student.deliveryType || 'PUBLIC_GROUP'
  );
  const [sessionFormat, setSessionFormat] = useState<'ONLINE' | 'PHYSICAL' | 'HYBRID'>('ONLINE');
  const [tutorId, setTutorId] = useState<string>(student.tutorId || '');
  const [tutorName, setTutorName] = useState<string>(student.tutorName || '');

  // Step 3: Billing responsibility
  const [billingSource, setBillingSource] = useState<
    'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY'
  >(
    student.billingSource ||
      (student.isSchoolStudent ? 'SCHOOL_FUNDED' : 'PARENT_FUNDED')
  );

  // Step 4: Agreed programme fee
  const [useStandardCatalogFee, setUseStandardCatalogFee] = useState(true);
  const [customAgreedFee, setCustomAgreedFee] = useState<string>(
    student.agreedFee !== undefined && student.agreedFee > 0 ? String(student.agreedFee) : ''
  );
  const [feeNotes, setFeeNotes] = useState('');
  const [effectiveScope, setEffectiveScope] = useState<'CURRENT_PERIOD' | 'NEXT_PERIOD'>(
    'CURRENT_PERIOD'
  );

  // Step 5: Billing schedule
  const [billingCycle, setBillingCycle] = useState<string>(student.cycle || 'monthly');
  const [nextDueDate, setNextDueDate] = useState<string>(
    student.nextDueDate ? String(student.nextDueDate).slice(0, 10) : ''
  );
  const [durationWeeks, setDurationWeeks] = useState<string>('4');

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoadingInit(true);
      try {
        const [pMap, tutorsSnap, studentIndSnap, studentStdSnap] = await Promise.all([
          externalProgramsMap && externalProgramsMap.size > 0
            ? Promise.resolve(externalProgramsMap)
            : fetchAllProgramsMap(),
          getDocs(collection(db, 'tutors')).catch(() => ({ docs: [] as any[] })),
          getDoc(doc(db, 'individualStudents', student.id)).catch(() => null),
          getDoc(doc(db, 'students', student.id)).catch(() => null),
        ]);

        if (!active) return;
        setProgramsMap(pMap);

        const rawStudent =
          (studentIndSnap?.exists() ? studentIndSnap.data() : null) ||
          (studentStdSnap?.exists() ? studentStdSnap.data() : null) ||
          student;

        const extracted = extractStudentSelectedProgramIds(rawStudent as any, pMap);
        setInitialSelectedIds(extracted.selectedProgramIds);
        setSelectedProgramIds(extracted.selectedProgramIds);
        setOptionalProgramIds(extracted.optionalProgramIds);
        setHasExplicitlyEditedPathway(false);

        const loadedDelivery =
          ((rawStudent as any).deliveryType as ProgramDeliveryOption) ||
          student.deliveryType ||
          'PUBLIC_GROUP';
        setDeliveryType(loadedDelivery);

        const modeRaw = String((rawStudent as any).teachingMode || student.teachingMode || '').toUpperCase();
        if (modeRaw.includes('PHYS')) setSessionFormat('PHYSICAL');
        else if (modeRaw.includes('HYBRID')) setSessionFormat('HYBRID');
        else setSessionFormat('ONLINE');

        setTutorId(String((rawStudent as any).tutorId || (rawStudent as any).assignedTutorId || student.tutorId || ''));
        setTutorName(
          String((rawStudent as any).tutorName || (rawStudent as any).assignedTutorName || student.tutorName || '')
        );

        const loadedTutors = (tutorsSnap.docs || [])
          .map((d: any) => {
            const t = d.data() || {};
            return {
              id: t.uid || d.id,
              name: String(t.fullName || t.name || t.displayName || 'Tutor'),
              email: t.email || '',
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
        setTutors(loadedTutors);

        if (student.agreedFee !== undefined && student.agreedFee > 0) {
          setCustomAgreedFee(String(student.agreedFee));
          setUseStandardCatalogFee(false);
        }
      } catch (err) {
        console.warn('StudentProgrammeSetup init warning:', err);
      } finally {
        if (active) setLoadingInit(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [student.id, externalProgramsMap]);

  // Primary billable programme selected (first selected node or explicit student program)
  const primaryProgram = useMemo<ProgramRecord | null>(() => {
    for (const pid of selectedProgramIds) {
      const rec = programsMap.get(pid);
      if (rec) return rec;
    }
    if (student.programId && programsMap.has(student.programId)) {
      return programsMap.get(student.programId) || null;
    }
    return null;
  }, [selectedProgramIds, programsMap, student.programId]);

  const standardCatalogFee = useMemo(() => {
    if (!primaryProgram) return 0;
    if (deliveryType === 'PRIVATE_MENTORSHIP') {
      return (
        primaryProgram.privateMentorshipPricing?.amount ??
        Math.round((primaryProgram.price || 35000) * 1.6)
      );
    }
    return primaryProgram.publicGroupPricing?.amount ?? (primaryProgram.price || 35000);
  }, [primaryProgram, deliveryType]);

  const effectiveAgreedFee = useMemo(() => {
    if (billingSource === 'COMPLIMENTARY' || billingSource === 'SCHOOL_FUNDED') return 0;
    if (useStandardCatalogFee) return standardCatalogFee;
    const parsed = Number(customAgreedFee);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : standardCatalogFee;
  }, [billingSource, useStandardCatalogFee, customAgreedFee, standardCatalogFee]);

  const handleSave = async () => {
    setError('');
    if (billingSource === 'PARENT_FUNDED' && !useStandardCatalogFee) {
      const parsed = Number(customAgreedFee);
      if (customAgreedFee.trim() === '' || !Number.isFinite(parsed) || parsed < 0) {
        setError('Enter a valid non-negative parent-specific agreed fee, or select Standard Catalogue Price.');
        return;
      }
    }

    setSaving(true);
    try {
      // 1. Save canonical learning pathway configuration (respects intentional clearing!)
      const scope = await saveStudentPathwayConfiguration({
        studentId: student.id,
        studentUid: student.firebaseUid || undefined,
        selectedProgramIds,
        optionalProgramIds,
        deliveryType,
        programsMap,
      });

      // 2. Approve any newly checked prior-learning credits
      const actorUid = auth.currentUser?.uid || 'admin';
      const actorName = auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator';
      for (const pid of priorRecognisedIds) {
        const prog = programsMap.get(pid);
        if (prog) {
          await submitPriorLearningRecognition({
            studentId: student.id,
            studentName: student.fullName,
            program: prog,
            programsMap,
            recognitionType: 'PRIOR_COMPLETION',
            evidenceReference: 'Verified by administrator in Student Programme Setup',
            verificationNotes: 'Prior-learning recognition approved.',
            actorUid,
            actorName,
            actorRole: 'ADMIN',
            approveImmediately: true,
          });
        }
      }

      // 3. Persist teaching format & lead tutor assignment on student docs (does NOT alter financial history)
      const teachingPayload: Record<string, any> = {
        deliveryType,
        teachingMode: `${deliveryType}_${sessionFormat}`,
        sessionFormat,
        ...(tutorId ? { tutorId, assignedTutorId: tutorId, tutorName, assignedTutorName: tutorName } : {}),
        updatedAt: new Date().toISOString(),
      };
      await Promise.all([
        updateDoc(doc(db, 'individualStudents', student.id), teachingPayload).catch(() => undefined),
        updateDoc(doc(db, 'students', student.id), teachingPayload).catch(() => undefined),
      ]);

      // 4. Persist billing responsibility & parent-specific agreed fee via canonical billing-admin backend
      const targetProgramId = primaryProgram?.id || student.programId || 'core_program';
      const targetProgramName =
        primaryProgram?.title ||
        student.programTitle ||
        (scope.selectedNodes.length > 0 ? scope.selectedNodes[0].title : 'Academy Programme');

      if (student.parentId || !student.isSchoolStudent) {
        await billingPost<any>('billing-admin', {
          action: 'set_programme_billing_source',
          parentId: student.parentId || undefined,
          childId: student.id,
          programmeEnrollmentId: student.programmeEnrollmentId || undefined,
          programId: targetProgramId,
          programName: targetProgramName,
          billingSource,
          feeAmount: billingSource === 'PARENT_FUNDED' ? effectiveAgreedFee : undefined,
        }).catch(() => undefined);
      }

      if (billingSource === 'PARENT_FUNDED') {
        await billingPost<any>('billing-admin', {
          action: 'update_programme_fee_agreement',
          parentId: student.parentId || undefined,
          childId: student.id,
          programmeEnrollmentId: student.programmeEnrollmentId || undefined,
          programId: targetProgramId,
          programName: targetProgramName,
          newAgreedFee: effectiveAgreedFee,
          standardCatalogFee,
          useCatalogDefault: useStandardCatalogFee,
          effectiveScope,
          cycle: billingCycle,
          nextDueDate: nextDueDate ? new Date(`${nextDueDate}T23:59:59.000Z`).toISOString() : undefined,
          durationWeeks: Number(durationWeeks) || 4,
          notes: feeNotes.trim() || undefined,
        });
      }

      const trackLabel =
        scope.selectedNodes.length > 0
          ? scope.selectedNodes.map((n) => n.title).join(', ')
          : 'Pending Programme Confirmation';

      toast(`Saved programme & billing setup for ${student.fullName}.`, 'success');
      onSaved?.({
        selectedProgramIds,
        optionalProgramIds,
        deliveryType,
        trackLabel,
      });
    } catch (err: any) {
      const msg = err?.message || 'Unable to save student programme configuration.';
      setError(msg);
      toast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loadingInit) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500 dark:text-zinc-400">
        <Loader2 size={16} className="animate-spin" />
        Loading student programme configuration...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact step bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3 dark:border-zinc-800">
        {STEPS.map((s) => {
          const isCurrent = step === s.id;
          const isCompleted = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                isCurrent
                  ? 'bg-[#14284B] text-white'
                  : isCompleted
                    ? 'bg-slate-100 text-[#14284B] dark:bg-zinc-800 dark:text-zinc-200'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-900'
              }`}
            >
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold bg-black/10 dark:bg-white/10">
                {isCompleted ? <Check size={10} /> : s.id}
              </span>
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* STEP 1 — LEARNING PATHWAY */}
      {step === 1 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
                Learning Pathway &amp; Prior-Learning Credits
              </h4>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Selecting pathway units defines academic progression only — it never automatically bills every nested child unit.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {hasExplicitlyEditedPathway && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedProgramIds(initialSelectedIds);
                    setHasExplicitlyEditedPathway(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <RotateCcw size={12} /> Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedProgramIds([]);
                  setHasExplicitlyEditedPathway(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Trash2 size={12} /> Clear Selection
              </button>
            </div>
          </div>

          <ProgramHierarchySelector
            programsMap={programsMap}
            selectedProgramIds={selectedProgramIds}
            onChangeSelectedProgramIds={(ids) => {
              setSelectedProgramIds(ids);
              setHasExplicitlyEditedPathway(true);
            }}
            optionalProgramIds={optionalProgramIds}
            onChangeOptionalProgramIds={setOptionalProgramIds}
            priorRecognisedProgramIds={priorRecognisedIds}
            onChangePriorRecognisedProgramIds={setPriorRecognisedIds}
            deliveryType={deliveryType}
            onChangeDeliveryType={(deliv) => setDeliveryType(deliv)}
            allowOptionalToggle={true}
            allowPriorLearningToggle={true}
            defaultCollapsed={true}
            compact={compact}
          />
        </div>
      )}

      {/* STEP 2 — TEACHING ARRANGEMENT & TUTOR */}
      {step === 2 && (
        <div className="space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
              Teaching Arrangement &amp; Tutor Assignment
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Configure how {student.fullName} learns and who leads their sessions.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Delivery Mode
              </label>
              <select
                value={deliveryType}
                onChange={(e) => setDeliveryType(e.target.value as ProgramDeliveryOption)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              >
                <option value="PUBLIC_GROUP">Group Cohort Class</option>
                <option value="PRIVATE_MENTORSHIP">Private 1-on-1 Mentorship</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Session Format
              </label>
              <select
                value={sessionFormat}
                onChange={(e) => setSessionFormat(e.target.value as 'ONLINE' | 'PHYSICAL' | 'HYBRID')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              >
                <option value="ONLINE">Online Live Sessions</option>
                <option value="PHYSICAL">Physical / In-Person</option>
                <option value="HYBRID">Hybrid</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Assigned Lead Tutor
            </label>
            <select
              value={tutorId}
              onChange={(e) => {
                const selected = tutors.find((t) => t.id === e.target.value);
                setTutorId(e.target.value);
                setTutorName(selected ? selected.name : '');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
            >
              <option value="">Unassigned (assign later)</option>
              {tutors.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.email ? `(${t.email})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* STEP 3 — BILLING RESPONSIBILITY */}
      {step === 3 && (
        <div className="space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
              Billing Responsibility
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Specify who is contractually responsible for this programme. School-sponsored programmes never appear as parent debts.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              {
                value: 'PARENT_FUNDED' as const,
                title: 'Parent-Funded',
                desc: 'Parent/guardian pays the agreed tuition for this programme.',
              },
              {
                value: 'SCHOOL_FUNDED' as const,
                title: 'School-Funded',
                desc: 'Partner school covers tuition; excluded from parent checkout.',
              },
              {
                value: 'COMPLIMENTARY' as const,
                title: 'Complimentary',
                desc: 'Explicit waived/scholarship arrangement (₦0 parent obligation).',
              },
            ].map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setBillingSource(opt.value)}
                className={`rounded-lg border p-3.5 text-left transition-colors cursor-pointer ${
                  billingSource === opt.value
                    ? 'border-[#14284B] bg-[#14284B]/5 dark:border-slate-300 dark:bg-white/10'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                }`}
              >
                <div className="text-xs font-semibold text-[#14284B] dark:text-white">
                  {opt.title}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">{opt.desc}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* STEP 4 — AGREED PROGRAMME FEES */}
      {step === 4 && (
        <div className="space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
              Agreed Programme Fee
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Parents see only their final agreed tuition amount. Standard catalogue price and notes remain internal.
            </p>
          </div>

          {billingSource !== 'PARENT_FUNDED' ? (
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-4 text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300">
              This programme is configured as{' '}
              <strong>{billingSource === 'SCHOOL_FUNDED' ? 'School-Funded' : 'Complimentary'}</strong>.
              Parent payable tuition is <strong>₦0</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
                <span className="text-slate-600 dark:text-zinc-400">
                  Standard catalogue price ({deliveryType === 'PRIVATE_MENTORSHIP' ? 'Private Mentorship' : 'Group Cohort'}):
                </span>
                <span className="font-semibold tabular-nums text-[#14284B] dark:text-white">
                  {formatNaira(standardCatalogFee)}
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useStandardCatalogFee}
                  onChange={(e) => {
                    setUseStandardCatalogFee(e.target.checked);
                    if (e.target.checked) setCustomAgreedFee(String(standardCatalogFee));
                  }}
                  className="h-4 w-4 rounded border-slate-300 accent-[#14284B]"
                />
                Accept standard catalogue price ({formatNaira(standardCatalogFee)})
              </label>

              {!useStandardCatalogFee && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Parent-Specific Agreed Fee (₦) — lower or higher than standard price
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={customAgreedFee}
                      onChange={(e) => setCustomAgreedFee(e.target.value)}
                      placeholder={String(standardCatalogFee)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold tabular-nums text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Effective Scope
                    </label>
                    <select
                      value={effectiveScope}
                      onChange={(e) =>
                        setEffectiveScope(e.target.value as 'CURRENT_PERIOD' | 'NEXT_PERIOD')
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                    >
                      <option value="CURRENT_PERIOD">Current open billing period</option>
                      <option value="NEXT_PERIOD">Next billing period / renewal</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Internal Fee Agreement Notes (admin-only)
                    </label>
                    <input
                      type="text"
                      value={feeNotes}
                      onChange={(e) => setFeeNotes(e.target.value)}
                      placeholder="Optional internal explanation for audit log"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 5 — BILLING SCHEDULE */}
      {step === 5 && (
        <div className="space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
              Billing Schedule
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Leave next due date blank if no payment schedule has been agreed yet.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Billing Cycle
              </label>
              <select
                value={billingCycle}
                onChange={(e) => setBillingCycle(e.target.value)}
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
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Coverage Duration (Weeks)
              </label>
              <input
                type="number"
                min={1}
                max={52}
                value={durationWeeks}
                onChange={(e) => setDurationWeeks(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* STEP 6 — REVIEW & SAVE */}
      {step === 6 && (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
            Review &amp; Save Configuration
          </h4>
          <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Student</dt>
                <dd className="font-semibold text-slate-900 dark:text-white">{student.fullName}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Selected Pathway Nodes</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  {selectedProgramIds.length > 0
                    ? selectedProgramIds
                        .map((id) => programsMap.get(id)?.title || id)
                        .join(', ')
                    : 'Cleared / Pending Confirmation'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Teaching Mode &amp; Tutor</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  {deliveryType === 'PRIVATE_MENTORSHIP' ? 'Private 1-on-1' : 'Group Cohort'} ({sessionFormat})
                  {tutorName ? ` · ${tutorName}` : ' · Unassigned'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Billing Responsibility</dt>
                <dd className="font-semibold text-[#14284B] dark:text-white">
                  {billingSource === 'SCHOOL_FUNDED'
                    ? 'School-Funded'
                    : billingSource === 'COMPLIMENTARY'
                      ? 'Complimentary'
                      : 'Parent-Funded'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Agreed Tuition</dt>
                <dd className="font-semibold tabular-nums text-slate-900 dark:text-white">
                  {billingSource === 'PARENT_FUNDED' ? formatNaira(effectiveAgreedFee) : '₦0 (Non-parent billed)'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Cycle &amp; Next Due</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  {billingCycle} · {nextDueDate || 'Schedule not configured'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {/* Footer Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-zinc-800">
        <div>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {step > 1 && (
            <button
              type="button"
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 cursor-pointer"
            >
              <ChevronLeft size={14} /> Back
            </button>
          )}
          {step < 6 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(6, s + 1))}
              className="inline-flex items-center gap-1 rounded-lg bg-[#14284B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0f1f3b] cursor-pointer"
            >
              Continue <ChevronRight size={14} />
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              Save Programme Setup
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
