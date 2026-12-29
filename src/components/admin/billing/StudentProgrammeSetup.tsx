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
import { collection, deleteField, doc, getDoc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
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
import { resolveStudentSeriesBillingState } from '../../../../api/_lib/series-billing-progression';
import AdminStudentTimeZoneControl from '../AdminStudentTimeZoneControl';

function mergeNonEmptyStudentFields(...sources: Array<Record<string, any> | null | undefined>): Record<string, any> {
  const merged: Record<string, any> = {};
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string' && v.trim() === '') continue;
      if (Array.isArray(v)) {
        const existingArr = merged[k];
        if (v.length === 0 && Array.isArray(existingArr) && existingArr.length > 0) continue;
        // Prefer structured objects array over plain string array
        if (
          Array.isArray(existingArr) &&
          existingArr.some((item) => item && typeof item === 'object') &&
          !v.some((item) => item && typeof item === 'object')
        ) {
          continue;
        }
      }
      merged[k] = v;
    }
  }
  return merged;
}

function toDateInputValue(raw: unknown): string {
  if (!raw) return '';
  if (typeof (raw as any)?.toDate === 'function') {
    try {
      const d = (raw as any).toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    } catch {
      return '';
    }
  }
  if (typeof (raw as any)?.seconds === 'number') {
    const d = new Date(Number((raw as any).seconds) * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';
}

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
  const [adminCompletedIds, setAdminCompletedIds] = useState<string[]>([]);
  const [courseProgressRecords, setCourseProgressRecords] = useState<Array<Record<string, any>>>([]);
  const [priorLearningRecords, setPriorLearningRecords] = useState<Array<Record<string, any>>>([]);
  const [loadedStudentRaw, setLoadedStudentRaw] = useState<Record<string, any> | null>(null);
  const [autoAdvanceToNextStage, setAutoAdvanceToNextStage] = useState<boolean>(true);

  // Step 2: Teaching arrangement
  const [deliveryType, setDeliveryType] = useState<ProgramDeliveryOption>(
    student.deliveryType || 'PUBLIC_GROUP'
  );
  const [sessionFormat, setSessionFormat] = useState<'ONLINE' | 'PHYSICAL' | 'HYBRID'>('ONLINE');
  const [tutorId, setTutorId] = useState<string>(student.tutorId || '');
  const [tutorName, setTutorName] = useState<string>(student.tutorName || '');
  const [tutorPayoutRate, setTutorPayoutRate] = useState<string>('');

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
  const [feeModifiedManually, setFeeModifiedManually] = useState(false);
  const [feeNotes, setFeeNotes] = useState('');
  const [effectiveScope, setEffectiveScope] = useState<'CURRENT_PERIOD' | 'NEXT_PERIOD'>(
    'CURRENT_PERIOD'
  );

  // Step 5: Billing schedule
  const [billingCycle, setBillingCycle] = useState<string>(student.cycle || 'monthly');
  const [nextDueDate, setNextDueDate] = useState<string>(
    toDateInputValue(student.nextDueDate)
  );
  const [durationWeeks, setDurationWeeks] = useState<string>('4');

  const handleDeliveryTypeChange = (nextMode: ProgramDeliveryOption) => {
    setDeliveryType(nextMode);
    if (!feeModifiedManually) {
      setUseStandardCatalogFee(true);
      setCustomAgreedFee('');
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoadingInit(true);
      setFeeModifiedManually(false);
      try {
        const studentLookupIds = Array.from(
          new Set([student.id, String(student.firebaseUid || '').trim()].filter(Boolean))
        );
        const subCandidates = Array.from(
          new Set([
            ...(student.programmeEnrollmentId ? [`prog_enr_${student.programmeEnrollmentId}`] : []),
            ...(student.parentId ? [`parent_${student.parentId}_child_${student.id}`] : []),
            `student_${student.id}`,
          ])
        );
        const [
          pMap,
          tutorsSnap,
          tutorUsersSnap,
          studentIndSnap,
          studentStdSnap,
          enrDocSnap,
          subDocSnaps,
          progressSnap,
          priorSnap,
        ] = await Promise.all([
          externalProgramsMap && externalProgramsMap.size > 0
            ? Promise.resolve(externalProgramsMap)
            : fetchAllProgramsMap(),
          getDocs(query(collection(db, 'tutors'), limit(200))).catch(() => ({ docs: [] as any[] })),
          getDocs(
            query(
              collection(db, 'users'),
              where('role', 'in', ['tutor', 'TUTOR', 'staff', 'STAFF', 'instructor', 'INSTRUCTOR']),
              limit(200)
            )
          ).catch(() => ({ docs: [] as any[] })),
          getDoc(doc(db, 'individualStudents', student.id)).catch(() => null),
          getDoc(doc(db, 'students', student.id)).catch(() => null),
          student.programmeEnrollmentId
            ? getDoc(doc(db, 'programme_enrollments', student.programmeEnrollmentId)).catch(() => null)
            : Promise.resolve(null),
          Promise.all(subCandidates.map((sid) => getDoc(doc(db, 'billingSubscriptions', sid)).catch(() => null))),
          studentLookupIds.length > 0
            ? getDocs(query(collection(db, 'courseProgress'), where('studentId', 'in', studentLookupIds), limit(100))).catch(() => ({ docs: [] as any[] }))
            : Promise.resolve({ docs: [] as any[] }),
          studentLookupIds.length > 0
            ? getDocs(query(collection(db, 'priorLearningRecognitions'), where('studentId', 'in', studentLookupIds), limit(100))).catch(() => ({ docs: [] as any[] }))
            : Promise.resolve({ docs: [] as any[] }),
        ]);

        if (!active) return;
        setProgramsMap(pMap);

        const enrData: Record<string, any> | null =
          enrDocSnap?.exists() ? { id: enrDocSnap.id, ...(enrDocSnap.data() || {}) } : null;
        const subData: Record<string, any> | null =
          subDocSnaps.find((s) => s?.exists())?.data() || null;

        const rawStudent = mergeNonEmptyStudentFields(
          student as any,
          studentStdSnap?.exists() ? studentStdSnap.data() : null,
          studentIndSnap?.exists() ? studentIndSnap.data() : null
        );
        setLoadedStudentRaw(rawStudent);

        const loadedProgress = (progressSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
        const loadedPrior = (priorSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
        setCourseProgressRecords(loadedProgress);
        setPriorLearningRecords(loadedPrior);

        const savedAdminCompleted = Array.from(
          new Set(
            [
              ...(Array.isArray(rawStudent.completedProgramIds) ? rawStudent.completedProgramIds : []),
              ...(Array.isArray(rawStudent.completedStageProgramIds) ? rawStudent.completedStageProgramIds : []),
            ]
              .map((v: any) => String(v || '').trim())
              .filter(Boolean)
          )
        );
        setAdminCompletedIds(savedAdminCompleted);
        setAutoAdvanceToNextStage(rawStudent.autoAdvanceToNextStage !== false);

        const extracted = extractStudentSelectedProgramIds(rawStudent as any, pMap);
        setInitialSelectedIds(extracted.selectedProgramIds);
        setSelectedProgramIds(extracted.selectedProgramIds);
        setOptionalProgramIds(extracted.optionalProgramIds);
        setHasExplicitlyEditedPathway(false);

        const modeHintRaw = String(
          enrData?.deliveryType ||
            rawStudent.deliveryType ||
            enrData?.teachingMode ||
            rawStudent.teachingMode ||
            student.teachingMode ||
            ''
        ).toLowerCase();
        const loadedDelivery: ProgramDeliveryOption =
          enrData?.deliveryType === 'PRIVATE_MENTORSHIP' ||
          rawStudent.deliveryType === 'PRIVATE_MENTORSHIP' ||
          modeHintRaw.includes('private') ||
          modeHintRaw.includes('1-on-1') ||
          modeHintRaw.includes('one-on-one') ||
          modeHintRaw.includes('mentorship')
            ? 'PRIVATE_MENTORSHIP'
            : 'PUBLIC_GROUP';
        setDeliveryType(loadedDelivery);

        const modeRaw = String(enrData?.teachingMode || rawStudent.teachingMode || student.teachingMode || '').toUpperCase();
        if (modeRaw.includes('PHYS')) setSessionFormat('PHYSICAL');
        else if (modeRaw.includes('HYBRID')) setSessionFormat('HYBRID');
        else setSessionFormat('ONLINE');

        const tutorById = new Map<string, { id: string; name: string; email?: string }>();
        for (const d of [...(tutorUsersSnap.docs || []), ...(tutorsSnap.docs || [])]) {
          const t = d.data() || {};
          const tid = String(t.uid || d.id || '').trim();
          const tname = String(t.fullName || t.name || t.displayName || '').trim();
          if (!tid) continue;
          const prev = tutorById.get(tid);
          tutorById.set(tid, {
            id: tid,
            name: tname || prev?.name || 'Tutor',
            email: String(t.email || prev?.email || ''),
          });
        }
        const loadedTutors = Array.from(tutorById.values()).sort((a, b) => a.name.localeCompare(b.name));
        setTutors(loadedTutors);

        let resolvedTutorId = String(
          enrData?.tutorId ||
            enrData?.assignedTutorId ||
            rawStudent.tutorId ||
            rawStudent.assignedTutorId ||
            rawStudent.staffId ||
            rawStudent.instructorId ||
            student.tutorId ||
            ''
        ).trim();
        let resolvedTutorName = String(
          enrData?.tutorName ||
            enrData?.assignedTutorName ||
            rawStudent.tutorName ||
            rawStudent.assignedTutorName ||
            rawStudent.mentorName ||
            student.tutorName ||
            ''
        ).trim();
        if (resolvedTutorId && (!resolvedTutorName || resolvedTutorName.toLowerCase() === 'unassigned')) {
          resolvedTutorName = tutorById.get(resolvedTutorId)?.name || '';
        }
        if (!resolvedTutorId && resolvedTutorName) {
          const foundByName = loadedTutors.find(
            (t) => t.name.toLowerCase() === resolvedTutorName.toLowerCase()
          );
          if (foundByName) resolvedTutorId = foundByName.id;
        }
        setTutorId(resolvedTutorId);
        setTutorName(resolvedTutorName);
        const loadedPayoutRate = Number(
          enrData?.tutorPayoutRate ??
            enrData?.privateTutorPayoutRate ??
            rawStudent.tutorPayoutRate ??
            0
        );
        setTutorPayoutRate(
          Number.isFinite(loadedPayoutRate) && loadedPayoutRate > 0 ? String(loadedPayoutRate) : ''
        );

        const loadedCycle = String(
          enrData?.cycle ||
            enrData?.billingCycle ||
            subData?.billingCycle ||
            rawStudent.cycle ||
            rawStudent.billingCycle ||
            student.cycle ||
            'monthly'
        )
          .trim()
          .toLowerCase();
        setBillingCycle(loadedCycle || 'monthly');

        const loadedDueDate =
          toDateInputValue(
            enrData?.nextDueDate ||
              enrData?.paidThrough ||
              subData?.nextDueDate ||
              subData?.currentPeriodEndAt ||
              subData?.nextDueAt ||
              rawStudent.nextDueDate ||
              rawStudent.paidThrough ||
              student.nextDueDate
          );
        setNextDueDate(loadedDueDate);

        const loadedWeeks = Number(
          enrData?.durationWeeks || subData?.durationWeeks || rawStudent.durationWeeks || 4
        );
        if (Number.isFinite(loadedWeeks) && loadedWeeks > 0) {
          setDurationWeeks(String(Math.round(loadedWeeks)));
        }

        const explicitSource = String(
          enrData?.billingSource || rawStudent.billingSource || student.billingSource || ''
        )
          .trim()
          .toUpperCase();
        if (
          explicitSource === 'PARENT_FUNDED' ||
          explicitSource === 'SCHOOL_FUNDED' ||
          explicitSource === 'COMPLIMENTARY'
        ) {
          setBillingSource(explicitSource);
        }

        const feeSourceTag = String(
          enrData?.feeAgreementSource || rawStudent.feeAgreementSource || ''
        ).toUpperCase();
        const isExplicitCustomFee =
          feeSourceTag === 'ADMIN_CUSTOM' ||
          enrData?.agreedFeeSetByAdmin === true ||
          rawStudent.agreedFeeSetByAdmin === true;
        const loadedFeeAmount = Number(
          enrData?.agreedFee ??
            enrData?.feeAmount ??
            rawStudent.agreedFee ??
            rawStudent.tuitionFee ??
            student.agreedFee ??
            0
        );
        if (isExplicitCustomFee && Number.isFinite(loadedFeeAmount) && loadedFeeAmount >= 0) {
          setCustomAgreedFee(String(loadedFeeAmount));
          setUseStandardCatalogFee(false);
        } else {
          setUseStandardCatalogFee(true);
          setCustomAgreedFee(loadedFeeAmount > 0 ? String(loadedFeeAmount) : '');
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
  }, [student.id, student.firebaseUid, student.programmeEnrollmentId, externalProgramsMap]);

  // Series-aware current-stage billing resolution (unifies Tutor + Prior Learning + Admin completions)
  const seriesBilling = useMemo(() => {
    const cleanStudent = {
      ...(loadedStudentRaw || {}),
      optionalProgramIds,
      // Exclude rawStudent.completedProgramIds here because adminCompletedIds tracks the live editable list
      completedProgramIds: [],
      completedStageProgramIds: [],
    };
    return resolveStudentSeriesBillingState({
      student: cleanStudent,
      catalogPrograms: programsMap as Map<string, Record<string, any>>,
      courseProgressRecords,
      priorLearningRecords,
      selectedProgramIdsOverride: selectedProgramIds,
      extraCompletedIds: [...adminCompletedIds, ...priorRecognisedIds],
      teachingMode: deliveryType,
    });
  }, [
    loadedStudentRaw,
    optionalProgramIds,
    programsMap,
    courseProgressRecords,
    priorLearningRecords,
    selectedProgramIds,
    adminCompletedIds,
    priorRecognisedIds,
    deliveryType,
  ]);

  const tutorCompletedIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...Array.from(seriesBilling.completedInfo.tutorCompletedIds),
          ...Array.from(seriesBilling.completedInfo.priorApprovedIds),
        ])
      ),
    [seriesBilling]
  );

  const completionLabelsByProgramId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [pid, meta] of seriesBilling.completedInfo.metaByProgramId.entries()) {
      map[pid] = meta.label;
    }
    return map;
  }, [seriesBilling]);

  // Primary billable programme: ALWAYS the resolved current uncompleted stage (never a container or completed stage!)
  const primaryProgram = useMemo<ProgramRecord | null>(() => {
    if (seriesBilling.primaryBillableStage?.programId) {
      const stageRec = programsMap.get(seriesBilling.primaryBillableStage.programId);
      if (stageRec) return stageRec;
    }
    for (const pid of selectedProgramIds) {
      const rec = programsMap.get(pid);
      if (rec && rec.nodeType !== 'CONTAINER' && !seriesBilling.completedInfo.completedIds.has(pid)) {
        return rec;
      }
    }
    if (student.programId && programsMap.has(student.programId)) {
      return programsMap.get(student.programId) || null;
    }
    return null;
  }, [seriesBilling, selectedProgramIds, programsMap, student.programId]);

  const standardCatalogFee = useMemo(() => {
    if (seriesBilling.primaryBillableStage && seriesBilling.primaryBillableStage.fee >= 0) {
      return seriesBilling.primaryBillableStage.fee;
    }
    if (!primaryProgram) return 0;
    if (deliveryType === 'PRIVATE_MENTORSHIP') {
      return (
        primaryProgram.privateMentorshipPricing?.amount ??
        Math.round((primaryProgram.price || 35000) * 1.6)
      );
    }
    return primaryProgram.publicGroupPricing?.amount ?? (primaryProgram.price || 35000);
  }, [seriesBilling.primaryBillableStage, primaryProgram, deliveryType]);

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
      const resolvedTutorName =
        (tutorId ? tutors.find((t) => t.id === tutorId)?.name : '') || tutorName || '';
      const nextDueIso = nextDueDate
        ? new Date(`${nextDueDate}T23:59:59.000Z`).toISOString()
        : undefined;
      const numericDurationWeeks = Math.max(1, Number(durationWeeks) || 4);

      // 1. Save canonical learning pathway configuration (respects intentional clearing!)
      const scope = await saveStudentPathwayConfiguration({
        studentId: student.id,
        studentUid: student.firebaseUid || undefined,
        selectedProgramIds,
        optionalProgramIds,
        deliveryType,
        assignedTutorId: tutorId,
        assignedTutorName: resolvedTutorName,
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

      // 3. Persist teaching format, lead tutor, schedule, completed levels, & current billable stage on existing student docs
      const mergedCompletedIds = Array.from(
        new Set([...seriesBilling.allCompletedStageIds, ...adminCompletedIds, ...priorRecognisedIds])
      );
      const targetProgramId =
        seriesBilling.primaryBillableStage?.programId ||
        primaryProgram?.id ||
        student.programId ||
        'core_program';
      const targetProgramName =
        seriesBilling.primaryBillableStage?.title ||
        primaryProgram?.title ||
        student.programTitle ||
        (scope.selectedNodes.length > 0 ? scope.selectedNodes[0].title : 'Academy Programme');

      const teachingPayload: Record<string, any> = {
        deliveryType,
        teachingMode: `${deliveryType}_${sessionFormat}`,
        sessionFormat,
        billingSource,
        completedProgramIds: mergedCompletedIds,
        completedStageProgramIds: mergedCompletedIds,
        autoAdvanceToNextStage,
        programId: targetProgramId,
        programTitle: targetProgramName,
        programName: targetProgramName,
        currentBillableProgramId: targetProgramId,
        currentBillableProgramTitle: targetProgramName,
        currentStageProgramId: targetProgramId,
        cycle: billingCycle,
        billingCycle,
        durationWeeks: numericDurationWeeks,
        ...(nextDueIso ? { nextDueDate: nextDueIso } : { nextDueDate: null }),
        ...(billingSource === 'PARENT_FUNDED' && effectiveScope === 'CURRENT_PERIOD'
          ? {
              parentAgreedFee: useStandardCatalogFee ? deleteField() : effectiveAgreedFee,
              agreedFee: effectiveAgreedFee,
              approvedFee: effectiveAgreedFee,
              tuitionFee: effectiveAgreedFee,
              fee: effectiveAgreedFee,
              amount: effectiveAgreedFee,
              agreedFeeSetByAdmin: !useStandardCatalogFee,
              agreedFeeConfigured: !useStandardCatalogFee,
              agreedFeeZeroApproved: !useStandardCatalogFee && effectiveAgreedFee === 0,
              feeAgreementSource: useStandardCatalogFee ? 'CATALOG_DEFAULT' : 'ADMIN_CUSTOM',
            }
          : {}),
        ...(seriesBilling.primarySeriesPathway
          ? {
              enrolledSeriesId: seriesBilling.primarySeriesPathway.seriesId,
              enrolledSeriesTitle: seriesBilling.primarySeriesPathway.seriesTitle,
            }
          : {}),
        tutorId: tutorId || '',
        assignedTutorId: tutorId || '',
        tutorName: resolvedTutorName || '',
        assignedTutorName: resolvedTutorName || '',
        updatedAt: new Date().toISOString(),
      };
      const [indExistSnap, stdExistSnap] = await Promise.all([
        getDoc(doc(db, 'individualStudents', student.id)).catch(() => null),
        getDoc(doc(db, 'students', student.id)).catch(() => null),
      ]);
      const studentDocWrites: Promise<any>[] = [];
      if (indExistSnap?.exists()) {
        studentDocWrites.push(
          setDoc(doc(db, 'individualStudents', student.id), teachingPayload, { merge: true }).catch(() => undefined)
        );
      }
      if (stdExistSnap?.exists()) {
        studentDocWrites.push(
          setDoc(doc(db, 'students', student.id), teachingPayload, { merge: true }).catch(() => undefined)
        );
      }
      if (!indExistSnap?.exists() && !stdExistSnap?.exists() && String(student.fullName || '').trim()) {
        studentDocWrites.push(
          setDoc(
            doc(db, 'individualStudents', student.id),
            {
              ...teachingPayload,
              fullName: String(student.fullName).trim(),
              studentName: String(student.fullName).trim(),
              ...(student.parentId ? { parentId: student.parentId } : {}),
            },
            { merge: true }
          ).catch(() => undefined)
        );
      }
      await Promise.all(studentDocWrites);

      // 4. Persist billing responsibility & parent-specific agreed fee via canonical billing-admin backend
      if (student.parentId || !student.isSchoolStudent) {
        const srcRes = await billingPost<any>('billing-admin', {
          action: 'set_programme_billing_source',
          parentId: student.parentId || undefined,
          childId: student.id,
          programmeEnrollmentId: student.programmeEnrollmentId || undefined,
          programId: targetProgramId,
          programName: targetProgramName,
          billingSource,
          feeAmount: billingSource === 'PARENT_FUNDED' ? effectiveAgreedFee : undefined,
          deliveryType,
          teachingMode: deliveryType,
          sessionFormat,
          tutorId: tutorId || undefined,
          tutorName: resolvedTutorName || undefined,
          cycle: billingCycle,
          nextDueDate: nextDueIso,
          clearNextDueDate: !nextDueIso,
          durationWeeks: numericDurationWeeks,
          completedProgramIds: mergedCompletedIds,
          autoAdvanceToNextStage,
          currentBillableProgramId: targetProgramId,
          currentBillableProgramTitle: targetProgramName,
          enrolledSeriesId: seriesBilling.primarySeriesPathway?.seriesId || undefined,
          enrolledSeriesTitle: seriesBilling.primarySeriesPathway?.seriesTitle || undefined,
        });
        if (srcRes?.error) {
          throw new Error(srcRes.error);
        }
      }

      if (billingSource === 'PARENT_FUNDED') {
        const feeRes = await billingPost<any>('billing-admin', {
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
          deliveryType,
          teachingMode: deliveryType,
          sessionFormat,
          tutorId: tutorId || undefined,
          tutorName: resolvedTutorName || undefined,
          cycle: billingCycle,
          nextDueDate: nextDueIso,
          clearNextDueDate: !nextDueIso,
          durationWeeks: numericDurationWeeks,
          notes: feeNotes.trim() || undefined,
          completedProgramIds: mergedCompletedIds,
          autoAdvanceToNextStage,
          currentBillableProgramId: targetProgramId,
          currentBillableProgramTitle: targetProgramName,
          enrolledSeriesId: seriesBilling.primarySeriesPathway?.seriesId || undefined,
          enrolledSeriesTitle: seriesBilling.primarySeriesPathway?.seriesTitle || undefined,
        });
        if (feeRes?.error) {
          throw new Error(feeRes.error);
        }
      }

      // 5. Persist programme-isolated tutor assignment & private mentorship payout rate (₦/cycle)
      //    so changing one programme's tutor never overwrites another programme for this student
      const parsedPrivatePayoutRate = Number(tutorPayoutRate || 0);
      await billingPost<any>('billing-admin', {
        action: 'update_programme_tutor_assignment',
        studentId: student.id,
        programmeEnrollmentId: student.programmeEnrollmentId || undefined,
        programId: targetProgramId,
        programTitle: targetProgramName,
        deliveryType,
        tutorId: tutorId || null,
        tutorName: resolvedTutorName || null,
        tutorPayoutRate:
          deliveryType === 'PRIVATE_MENTORSHIP' && Number.isFinite(parsedPrivatePayoutRate) && parsedPrivatePayoutRate > 0
            ? parsedPrivatePayoutRate
            : 0,
        billingCycle,
        notes: 'Updated via Student Programme Setup',
      }).catch((assignErr) => {
        console.warn('[StudentProgrammeSetup] Programme tutor assignment sync warning:', assignErr);
      });

      const trackLabel =
        seriesBilling.primarySeriesPathway?.seriesTitle
          ? `${seriesBilling.primarySeriesPathway.seriesTitle} — ${targetProgramName}`
          : scope.selectedNodes.length > 0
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
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-950'
                  : isCompleted
                    ? 'bg-slate-100 text-slate-800 dark:bg-zinc-800 dark:text-zinc-200'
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

          {/* Live Series & Current-Stage Billing Summary */}
          {(seriesBilling.primarySeriesPathway || seriesBilling.allCompletedStageIds.length > 0) && (
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-xs space-y-1.5 dark:border-zinc-800 dark:bg-zinc-900/60">
              {seriesBilling.primarySeriesPathway && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-zinc-400">
                    Enrolled Series:{' '}
                    <strong className="text-[#14284B] dark:text-white">
                      {seriesBilling.primarySeriesPathway.seriesTitle}
                    </strong>{' '}
                    ({seriesBilling.primarySeriesPathway.completedCount} of{' '}
                    {seriesBilling.primarySeriesPathway.totalStages} stages completed)
                  </span>
                </div>
              )}
              {seriesBilling.primaryBillableStage && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-zinc-400">
                    Current Billable Stage:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {seriesBilling.primaryBillableStage.title}
                    </strong>
                  </span>
                  <span className="font-semibold tabular-nums text-[#14284B] dark:text-white">
                    {formatNaira(seriesBilling.primaryBillableStage.fee)}
                  </span>
                </div>
              )}
              {seriesBilling.primarySeriesPathway?.nextStage && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                  <span>
                    Next Scheduled Stage: <strong>{seriesBilling.primarySeriesPathway.nextStage.title}</strong>
                  </span>
                  <span className="tabular-nums">
                    {formatNaira(seriesBilling.primarySeriesPathway.nextStage.fee)}
                  </span>
                </div>
              )}
              {seriesBilling.allCompletedStageIds.length > 0 && (
                <div className="pt-1 border-t border-slate-200/80 dark:border-zinc-800 text-[11px] text-emerald-700 dark:text-emerald-400">
                  Completed (skipped from billing):{' '}
                  {seriesBilling.allCompletedStageIds
                    .map((pid) => {
                      const title = programsMap.get(pid)?.title || pid;
                      const meta = seriesBilling.completedInfo.metaByProgramId.get(pid);
                      return meta?.source === 'TUTOR' ? `${title} (Tutor)` : title;
                    })
                    .join(', ')}
                </div>
              )}
            </div>
          )}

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
            tutorCompletedProgramIds={tutorCompletedIds}
            completedProgramIds={adminCompletedIds}
            onChangeCompletedProgramIds={setAdminCompletedIds}
            completionLabelsByProgramId={completionLabelsByProgramId}
            deliveryType={deliveryType}
            onChangeDeliveryType={handleDeliveryTypeChange}
            allowOptionalToggle={true}
            allowCompletedToggle={true}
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
                onChange={(e) => handleDeliveryTypeChange(e.target.value as ProgramDeliveryOption)}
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

          {deliveryType === 'PRIVATE_MENTORSHIP' ? (
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 space-y-2 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                  Private Tutor Payout Rate (₦ / billing cycle)
                </label>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Fixed Naira payout · Not a percentage split
                </span>
              </div>
              <input
                type="number"
                min={0}
                step={500}
                value={tutorPayoutRate}
                onChange={(e) => setTutorPayoutRate(e.target.value)}
                placeholder="e.g. 25000"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
              />
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Payments for this private mentorship programme will credit ONLY the tutor assigned above up to this fixed Naira amount per billing cycle. Public group programme percentage splits will not be applied.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-[11px] text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
              Public Group Cohort enrolments automatically distribute revenue according to the programme&apos;s configured public group percentage splits in Programs &amp; Courses.
            </div>
          )}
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
              {seriesBilling.primaryBillableStage && (
                <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-xs space-y-1 dark:border-zinc-800 dark:bg-zinc-900/50">
                  {seriesBilling.primarySeriesPathway?.isMultiStageSeries && (
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Full Enrolled Programme:{' '}
                      <strong className="text-slate-800 dark:text-zinc-200">
                        {seriesBilling.primarySeriesPathway.seriesTitle}
                      </strong>{' '}
                      (Stage {seriesBilling.primarySeriesPathway.currentStageIndex} of{' '}
                      {seriesBilling.primarySeriesPathway.totalStages} ·{' '}
                      {seriesBilling.primarySeriesPathway.completedCount} completed)
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-600 dark:text-zinc-400">
                      Billing Current Active Stage:{' '}
                      <strong className="text-[#14284B] dark:text-white">
                        {seriesBilling.primaryBillableStage.title}
                      </strong>
                    </span>
                    <span className="font-semibold tabular-nums text-[#14284B] dark:text-white">
                      {formatNaira(standardCatalogFee)}
                    </span>
                  </div>
                  {seriesBilling.primarySeriesPathway?.nextStage && (
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Next auto-scheduled stage:{' '}
                      <strong>{seriesBilling.primarySeriesPathway.nextStage.title}</strong> (
                      {formatNaira(seriesBilling.primarySeriesPathway.nextStage.fee)})
                    </div>
                  )}
                </div>
              )}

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
                    setFeeModifiedManually(true);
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
                      onChange={(e) => {
                        setFeeModifiedManually(true);
                        setCustomAgreedFee(e.target.value);
                      }}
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

          {seriesBilling.primarySeriesPathway?.isMultiStageSeries && (
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAdvanceToNextStage}
                onChange={(e) => setAutoAdvanceToNextStage(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#14284B]"
              />
              <span>
                <strong className="block text-[#14284B] dark:text-white">
                  Automatically advance billing to the next stage in {seriesBilling.primarySeriesPathway.seriesTitle}
                </strong>
                When the current paid billing cycle arrives or a tutor marks the current stage completed, billing switches automatically to the next stage
                {seriesBilling.primarySeriesPathway.nextStage
                  ? ` (${seriesBilling.primarySeriesPathway.nextStage.title} — ${formatNaira(seriesBilling.primarySeriesPathway.nextStage.fee)})`
                  : ''}.
              </span>
            </label>
          )}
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
                <dt className="text-slate-500 dark:text-zinc-400">Enrolled Programme / Pathway</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  {seriesBilling.primarySeriesPathway?.seriesTitle
                    ? `${seriesBilling.primarySeriesPathway.seriesTitle} (${seriesBilling.primarySeriesPathway.totalStages} stages)`
                    : selectedProgramIds.length > 0
                      ? selectedProgramIds.map((id) => programsMap.get(id)?.title || id).join(', ')
                      : 'Cleared / Pending Confirmation'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Current Billable Stage</dt>
                <dd className="font-semibold text-[#14284B] dark:text-white">
                  {seriesBilling.primaryBillableStage?.title || primaryProgram?.title || 'Not configured'}
                </dd>
              </div>
              {seriesBilling.primarySeriesPathway?.nextStage && (
                <div>
                  <dt className="text-slate-500 dark:text-zinc-400">Next Scheduled Stage</dt>
                  <dd className="font-medium text-slate-900 dark:text-white">
                    {seriesBilling.primarySeriesPathway.nextStage.title} (
                    {formatNaira(seriesBilling.primarySeriesPathway.nextStage.fee)}) ·{' '}
                    {autoAdvanceToNextStage ? 'Auto-advance on' : 'Manual advance'}
                  </dd>
                </div>
              )}
              {seriesBilling.allCompletedStageIds.length > 0 && (
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 dark:text-zinc-400">Completed Levels (Excluded from Billing)</dt>
                  <dd className="font-medium text-emerald-700 dark:text-emerald-400">
                    {seriesBilling.allCompletedStageIds
                      .map((pid) => programsMap.get(pid)?.title || pid)
                      .join(', ')}
                  </dd>
                </div>
              )}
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
                <dt className="text-slate-500 dark:text-zinc-400">Agreed Tuition (Current Stage)</dt>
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

          <AdminStudentTimeZoneControl
            studentId={student.id}
            studentUid={student.firebaseUid || undefined}
            studentName={student.fullName || 'Student'}
          />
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
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 cursor-pointer"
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
