import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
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
import {
  resolveActiveBillableProgrammesFromSeriesState,
  resolveStudentSeriesBillingState,
  type ActiveBillableProgrammeTarget,
} from '../../../../api/_lib/series-billing-progression';
import {
  formatAssignedTutorsDisplay,
  normalizeEnrolmentTutorEntries,
  normalizeTutorPayoutBasis,
  resolveEffectiveTutorPayoutRate,
  type EnrolmentTutorEntry,
  type TutorPayoutBasis,
} from '../../../../api/_lib/programme-tutor-earnings-core';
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

function inferDeliveryType(rawDelivery?: unknown, rawTeachingMode?: unknown): ProgramDeliveryOption {
  const hint = `${String(rawDelivery || '')} ${String(rawTeachingMode || '')}`.toLowerCase();
  if (
    hint.includes('private') ||
    hint.includes('1-on-1') ||
    hint.includes('one-on-one') ||
    hint.includes('mentorship')
  ) {
    return 'PRIVATE_MENTORSHIP';
  }
  return 'PUBLIC_GROUP';
}

function inferSessionFormat(rawFormat?: unknown, rawTeachingMode?: unknown): 'ONLINE' | 'PHYSICAL' | 'HYBRID' {
  const hint = `${String(rawFormat || '')} ${String(rawTeachingMode || '')}`.toUpperCase();
  if (hint.includes('PHYS')) return 'PHYSICAL';
  if (hint.includes('HYBRID')) return 'HYBRID';
  return 'ONLINE';
}

function resolveCatalogFeeForMode(
  prog: ProgramRecord | undefined,
  deliveryType: ProgramDeliveryOption,
  fallbackFee = 0
): number {
  if (!prog) return Math.max(0, Number(fallbackFee) || 0);
  if (deliveryType === 'PRIVATE_MENTORSHIP') {
    return (
      prog.privateMentorshipPricing?.amount ??
      Math.round((prog.price || fallbackFee || 35000) * 1.6)
    );
  }
  return prog.publicGroupPricing?.amount ?? (prog.price || fallbackFee || 35000);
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

interface TutorRowDraft {
  tutorId: string;
  payoutBasis: TutorPayoutBasis;
  payoutRate: string;
  payoutPercentage: string;
  roleLabel: string;
}

interface ProgrammeConfigDraft {
  programmeEnrollmentId?: string | null;
  billingSource: 'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY';
  deliveryType: ProgramDeliveryOption;
  sessionFormat: 'ONLINE' | 'PHYSICAL' | 'HYBRID';
  useStandardCatalogFee: boolean;
  customAgreedFee: string;
  feeModifiedManually: boolean;
  effectiveScope: 'CURRENT_PERIOD' | 'NEXT_PERIOD';
  feeNotes: string;
  tutorRows: TutorRowDraft[];
  fallbackTutorName?: string;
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
  { id: 2, label: 'Billing & Programme Fees' },
  { id: 3, label: 'Teaching & Tutor Payouts' },
  { id: 4, label: 'Schedule' },
  { id: 5, label: 'Review & Save' },
] as const;

function createEmptyTutorRow(): TutorRowDraft {
  return {
    tutorId: '',
    payoutBasis: 'FIXED_AMOUNT',
    payoutRate: '',
    payoutPercentage: '',
    roleLabel: '',
  };
}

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

  // Step 1: Learning Pathway state (never falls back to old selection when intentionally cleared)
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

  // Default delivery/billing settings for newly added programmes
  const [defaultDeliveryType, setDefaultDeliveryType] = useState<ProgramDeliveryOption>(
    student.deliveryType || 'PUBLIC_GROUP'
  );
  const [defaultSessionFormat, setDefaultSessionFormat] = useState<'ONLINE' | 'PHYSICAL' | 'HYBRID'>('ONLINE');
  const [defaultBillingSource, setDefaultBillingSource] = useState<
    'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY'
  >(
    student.billingSource || (student.isSchoolStudent ? 'SCHOOL_FUNDED' : 'PARENT_FUNDED')
  );

  // Per-programme configuration keyed by programId
  const [programmeConfigs, setProgrammeConfigs] = useState<Record<string, ProgrammeConfigDraft>>({});

  // Step 4: Billing schedule
  const [billingCycle, setBillingCycle] = useState<string>(student.cycle || 'monthly');
  const [nextDueDate, setNextDueDate] = useState<string>(toDateInputValue(student.nextDueDate));
  const [durationWeeks, setDurationWeeks] = useState<string>('4');

  const buildDefaultProgrammeConfig = (
    programId: string,
    overrides?: Partial<ProgrammeConfigDraft>
  ): ProgrammeConfigDraft => ({
    programmeEnrollmentId:
      programId === student.programId ? student.programmeEnrollmentId || null : null,
    billingSource: defaultBillingSource,
    deliveryType: defaultDeliveryType,
    sessionFormat: defaultSessionFormat,
    useStandardCatalogFee: true,
    customAgreedFee: '',
    feeModifiedManually: false,
    effectiveScope: 'CURRENT_PERIOD',
    feeNotes: '',
    tutorRows: [createEmptyTutorRow()],
    fallbackTutorName: '',
    ...overrides,
  });

  const getProgrammeConfig = (programId: string): ProgrammeConfigDraft => {
    return programmeConfigs[programId] || buildDefaultProgrammeConfig(programId);
  };

  const updateProgrammeConfig = (
    programId: string,
    updater: (prev: ProgrammeConfigDraft) => ProgrammeConfigDraft
  ) => {
    setProgrammeConfigs((prev) => {
      const current = prev[programId] || buildDefaultProgrammeConfig(programId);
      return {
        ...prev,
        [programId]: updater(current),
      };
    });
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoadingInit(true);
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
          enrByStudentDocSnap,
          enrByStudentIdSnap,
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
          getDocs(
            query(collection(db, 'programme_enrollments'), where('studentDocId', '==', student.id), limit(30))
          ).catch(() => ({ docs: [] as any[] })),
          getDocs(
            query(collection(db, 'programme_enrollments'), where('studentId', '==', student.id), limit(30))
          ).catch(() => ({ docs: [] as any[] })),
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

        // Deduplicate ALL programme_enrollments docs for this student
        const allEnrById = new Map<string, Record<string, any>>();
        for (const d of [...(enrByStudentDocSnap.docs || []), ...(enrByStudentIdSnap.docs || [])]) {
          if (d?.id) allEnrById.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
        if (enrDocSnap?.exists()) {
          allEnrById.set(enrDocSnap.id, { id: enrDocSnap.id, ...(enrDocSnap.data() || {}) });
        }
        const allEnrollments = Array.from(allEnrById.values());
        const primaryEnrData =
          (student.programmeEnrollmentId ? allEnrById.get(student.programmeEnrollmentId) : null) ||
          allEnrollments[0] ||
          null;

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
        // Also ensure any active programme_enrollments programIds are included in initial selection
        const enrollmentProgramIds = allEnrollments
          .filter((e) => !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(String(e.status || '').toUpperCase()))
          .map((e) => String(e.programId || e.programmeId || '').trim())
          .filter((pid) => pid && pid !== 'core_program' && pMap.has(pid));
        const mergedSelectedIds = Array.from(new Set([...extracted.selectedProgramIds, ...enrollmentProgramIds]));
        setInitialSelectedIds(mergedSelectedIds);
        setSelectedProgramIds(mergedSelectedIds);
        setOptionalProgramIds(extracted.optionalProgramIds);
        setHasExplicitlyEditedPathway(false);

        const loadedDelivery = inferDeliveryType(
          primaryEnrData?.deliveryType || rawStudent.deliveryType || student.deliveryType,
          primaryEnrData?.teachingMode || rawStudent.teachingMode || student.teachingMode
        );
        setDefaultDeliveryType(loadedDelivery);

        const loadedSessionFormat = inferSessionFormat(
          primaryEnrData?.sessionFormat || rawStudent.sessionFormat,
          primaryEnrData?.teachingMode || rawStudent.teachingMode || student.teachingMode
        );
        setDefaultSessionFormat(loadedSessionFormat);

        const explicitDefaultSource = String(
          primaryEnrData?.billingSource || rawStudent.billingSource || student.billingSource || ''
        )
          .trim()
          .toUpperCase();
        const resolvedDefaultBillingSource: 'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY' =
          explicitDefaultSource === 'PARENT_FUNDED' ||
          explicitDefaultSource === 'SCHOOL_FUNDED' ||
          explicitDefaultSource === 'COMPLIMENTARY'
            ? explicitDefaultSource
            : student.isSchoolStudent
              ? 'SCHOOL_FUNDED'
              : 'PARENT_FUNDED';
        setDefaultBillingSource(resolvedDefaultBillingSource);

        // Load tutors directory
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

        // Hydrate per-programme configuration map from ALL programme_enrollments + structured enrolledPrograms
        const nextConfigs: Record<string, ProgrammeConfigDraft> = {};
        const hydrateFromRecord = (
          pid: string,
          rec: Record<string, any>,
          allowStudentRootFallback: boolean
        ) => {
          if (!pid) return;
          const recDelivery = inferDeliveryType(
            rec.deliveryType || (allowStudentRootFallback ? rawStudent.deliveryType : ''),
            rec.teachingMode || (allowStudentRootFallback ? rawStudent.teachingMode : '')
          );
          const recFormat = inferSessionFormat(
            rec.sessionFormat || (allowStudentRootFallback ? rawStudent.sessionFormat : ''),
            rec.teachingMode || (allowStudentRootFallback ? rawStudent.teachingMode : '')
          );
          const srcRaw = String(
            rec.billingSource || (allowStudentRootFallback ? rawStudent.billingSource : '') || resolvedDefaultBillingSource
          )
            .trim()
            .toUpperCase();
          const recBillingSource: 'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY' =
            srcRaw === 'SCHOOL_FUNDED' || srcRaw === 'COMPLIMENTARY' || srcRaw === 'PARENT_FUNDED'
              ? srcRaw
              : resolvedDefaultBillingSource;

          const feeSourceTag = String(
            rec.feeAgreementSource || (allowStudentRootFallback ? rawStudent.feeAgreementSource : '') || ''
          ).toUpperCase();
          const isExplicitCustomFee =
            feeSourceTag === 'ADMIN_CUSTOM' ||
            rec.agreedFeeSetByAdmin === true ||
            (allowStudentRootFallback && rawStudent.agreedFeeSetByAdmin === true);
          const loadedFeeAmount = Number(
            rec.agreedFee ??
              rec.parentAgreedFee ??
              rec.feeAmount ??
              rec.tuitionFee ??
              (allowStudentRootFallback
                ? rawStudent.agreedFee ?? rawStudent.tuitionFee ?? student.agreedFee
                : undefined) ??
              0
          );

          let resolvedTutorId = String(
            rec.tutorExplicitlyUnassigned === true
              ? ''
              : rec.tutorId ||
                  rec.assignedTutorId ||
                  (allowStudentRootFallback
                    ? rawStudent.tutorId || rawStudent.assignedTutorId || student.tutorId
                    : '') ||
                  ''
          ).trim();
          let resolvedTutorName = String(
            rec.tutorExplicitlyUnassigned === true
              ? ''
              : rec.tutorName ||
                  rec.assignedTutorName ||
                  (allowStudentRootFallback
                    ? rawStudent.tutorName || rawStudent.assignedTutorName || student.tutorName
                    : '') ||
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
          const loadedPayoutRate = Number(
            rec.tutorPayoutRate ??
              rec.privateTutorPayoutRate ??
              (allowStudentRootFallback ? rawStudent.tutorPayoutRate : 0) ??
              0
          );
          const rawMulti =
            rec.tutorExplicitlyUnassigned === true
              ? []
              : Array.isArray(rec.privateTutorAssignments) && rec.privateTutorAssignments.length > 0
                ? rec.privateTutorAssignments
                : Array.isArray(rec.tutorAssignments) && rec.tutorAssignments.length > 0
                  ? rec.tutorAssignments
                  : allowStudentRootFallback &&
                      Array.isArray(rawStudent.privateTutorAssignments) &&
                      rawStudent.privateTutorAssignments.length > 0
                    ? rawStudent.privateTutorAssignments
                    : null;

          const normalizedEntries = normalizeEnrolmentTutorEntries(
            rawMulti,
            resolvedTutorId
              ? {
                  tutorId: resolvedTutorId,
                  tutorName: resolvedTutorName,
                  payoutRate: Number.isFinite(loadedPayoutRate) && loadedPayoutRate > 0 ? loadedPayoutRate : 0,
                }
              : null,
            Number.isFinite(loadedFeeAmount) && loadedFeeAmount > 0 ? loadedFeeAmount : undefined
          );

          const tutorRows: TutorRowDraft[] =
            normalizedEntries.length > 0
              ? normalizedEntries.map((entry) => {
                  const basis = normalizeTutorPayoutBasis(entry.payoutBasis);
                  return {
                    tutorId: entry.tutorId,
                    payoutBasis: basis,
                    payoutRate: entry.payoutRate > 0 ? String(entry.payoutRate) : '',
                    payoutPercentage:
                      basis === 'PERCENTAGE_OF_PROGRAMME_FEE' &&
                      typeof entry.payoutPercentage === 'number' &&
                      entry.payoutPercentage > 0
                        ? String(entry.payoutPercentage)
                        : '',
                    roleLabel: entry.roleLabel || '',
                  };
                })
              : [createEmptyTutorRow()];

          nextConfigs[pid] = {
            programmeEnrollmentId: rec.programmeEnrollmentId || (rec.id && String(rec.id).startsWith('enr_') ? rec.id : rec._enrDocId || null),
            billingSource: recBillingSource,
            deliveryType: recDelivery,
            sessionFormat: recFormat,
            useStandardCatalogFee: !isExplicitCustomFee,
            customAgreedFee:
              isExplicitCustomFee && Number.isFinite(loadedFeeAmount) && loadedFeeAmount >= 0
                ? String(loadedFeeAmount)
                : loadedFeeAmount > 0
                  ? String(loadedFeeAmount)
                  : '',
            feeModifiedManually: false,
            effectiveScope: 'CURRENT_PERIOD',
            feeNotes: String(rec.negotiatedNotes || rec.feeAgreementNotes || ''),
            tutorRows,
            fallbackTutorName: resolvedTutorName,
          };
        };

        const structuredEmbedded = Array.isArray(rawStudent.enrolledPrograms)
          ? rawStudent.enrolledPrograms.filter((ep: any) => ep && typeof ep === 'object')
          : [];
        const hasMultipleRecords = allEnrollments.length > 1 || structuredEmbedded.length > 1;

        for (const ep of structuredEmbedded) {
          const epPid = String(ep.programId || ep.id || '').trim();
          if (epPid) hydrateFromRecord(epPid, ep, !hasMultipleRecords);
        }
        // Authoritative programme_enrollments take priority over embedded entries
        for (const enr of allEnrollments) {
          const enrPid = String(enr.programId || enr.programmeId || '').trim();
          if (enrPid) {
            hydrateFromRecord(enrPid, { ...enr, _enrDocId: enr.id }, !hasMultipleRecords);
          }
        }
        // Fallback for legacy single-programme student with no programme_enrollments yet
        if (Object.keys(nextConfigs).length === 0) {
          const fallbackPid = String(
            rawStudent.currentBillableProgramId ||
              rawStudent.programId ||
              student.programId ||
              mergedSelectedIds[0] ||
              ''
          ).trim();
          if (fallbackPid) {
            hydrateFromRecord(fallbackPid, rawStudent, true);
          }
        }

        setProgrammeConfigs(nextConfigs);

        const loadedCycle = String(
          primaryEnrData?.cycle ||
            primaryEnrData?.billingCycle ||
            subData?.billingCycle ||
            rawStudent.cycle ||
            rawStudent.billingCycle ||
            student.cycle ||
            'monthly'
        )
          .trim()
          .toLowerCase();
        setBillingCycle(loadedCycle || 'monthly');

        const loadedDueDate = toDateInputValue(
          primaryEnrData?.nextDueDate ||
            primaryEnrData?.paidThrough ||
            subData?.nextDueDate ||
            subData?.currentPeriodEndAt ||
            subData?.nextDueAt ||
            rawStudent.nextDueDate ||
            rawStudent.paidThrough ||
            student.nextDueDate
        );
        setNextDueDate(loadedDueDate);

        const loadedWeeks = Number(
          primaryEnrData?.durationWeeks || subData?.durationWeeks || rawStudent.durationWeeks || 4
        );
        if (Number.isFinite(loadedWeeks) && loadedWeeks > 0) {
          setDurationWeeks(String(Math.round(loadedWeeks)));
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
      teachingMode: defaultDeliveryType,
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
    defaultDeliveryType,
  ]);

  // EVERY active (uncompleted) billable programme this student is currently on!
  const activeProgrammes = useMemo<ActiveBillableProgrammeTarget[]>(() => {
    const resolved = resolveActiveBillableProgrammesFromSeriesState(seriesBilling);
    if (resolved.length > 0) return resolved;

    // Fallback when pathway hasn't been picked yet or uses legacy programId
    const fallbackTargets: ActiveBillableProgrammeTarget[] = [];
    const seen = new Set<string>();
    for (const pid of selectedProgramIds) {
      const rec = programsMap.get(pid);
      if (rec && rec.nodeType !== 'CONTAINER' && !seriesBilling.completedInfo.completedIds.has(pid) && !seen.has(pid)) {
        seen.add(pid);
        fallbackTargets.push({
          programId: pid,
          title: rec.title,
          catalogFee: resolveCatalogFeeForMode(rec, defaultDeliveryType),
          seriesId: null,
          seriesTitle: null,
          isMultiStageSeries: false,
          stageOrder: 1,
          totalStages: 1,
        });
      }
    }
    if (fallbackTargets.length === 0 && student.programId) {
      const rec = programsMap.get(student.programId);
      fallbackTargets.push({
        programId: student.programId,
        title: rec?.title || student.programTitle || 'Academy Programme',
        catalogFee: resolveCatalogFeeForMode(rec, defaultDeliveryType, student.agreedFee || 0),
        seriesId: null,
        seriesTitle: null,
        isMultiStageSeries: false,
        stageOrder: 1,
        totalStages: 1,
      });
    }
    return fallbackTargets;
  }, [seriesBilling, selectedProgramIds, programsMap, defaultDeliveryType, student.programId, student.programTitle, student.agreedFee]);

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

  // Derived per-programme financial & tutor calculations (single source of truth for UI + Save!)
  const resolvedProgrammes = useMemo(() => {
    return activeProgrammes.map((prog) => {
      const cfg = programmeConfigs[prog.programId] || buildDefaultProgrammeConfig(prog.programId);
      const catalogRec = programsMap.get(prog.programId);
      const standardCatalogFee = resolveCatalogFeeForMode(catalogRec, cfg.deliveryType, prog.catalogFee);
      const effectiveAgreedFee = (() => {
        if (cfg.billingSource === 'COMPLIMENTARY' || cfg.billingSource === 'SCHOOL_FUNDED') return 0;
        if (cfg.useStandardCatalogFee) return standardCatalogFee;
        const parsed = Number(cfg.customAgreedFee);
        return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : standardCatalogFee;
      })();

      const seen = new Set<string>();
      const tutorAssignments: EnrolmentTutorEntry[] = [];
      for (const row of cfg.tutorRows) {
        const tid = row.tutorId.trim();
        if (!tid || seen.has(tid)) continue;
        seen.add(tid);
        const matched = tutors.find((t) => t.id === tid);
        const basis = normalizeTutorPayoutBasis(row.payoutBasis);
        const pctNum = Number(row.payoutPercentage || 0);
        const rateNum = Number(row.payoutRate || 0);
        const resolvedRate =
          cfg.deliveryType === 'PRIVATE_MENTORSHIP'
            ? resolveEffectiveTutorPayoutRate(
                {
                  payoutBasis: basis,
                  payoutPercentage: basis === 'PERCENTAGE_OF_PROGRAMME_FEE' && Number.isFinite(pctNum) ? pctNum : null,
                  payoutRate: Number.isFinite(rateNum) && rateNum > 0 ? rateNum : 0,
                },
                effectiveAgreedFee
              )
            : 0;
        const role = row.roleLabel.trim();
        tutorAssignments.push({
          tutorId: tid,
          tutorName: matched?.name || tid,
          tutorEmail: matched?.email || '',
          payoutRate: resolvedRate,
          payoutBasis: basis,
          ...(basis === 'PERCENTAGE_OF_PROGRAMME_FEE' && Number.isFinite(pctNum) && pctNum > 0
            ? { payoutPercentage: Math.round(Math.min(100, Math.max(0, pctNum)) * 100) / 100 }
            : {}),
          ...(role ? { roleLabel: role } : {}),
        });
      }

      const combinedTutorPayout = Math.round(
        tutorAssignments.reduce((sum, e) => sum + (e.payoutRate || 0), 0) * 100
      ) / 100;
      const platformRetained = Math.max(0, Math.round((effectiveAgreedFee - combinedTutorPayout) * 100) / 100);
      const payoutPercentOfFee =
        effectiveAgreedFee > 0 ? Math.round((combinedTutorPayout / effectiveAgreedFee) * 1000) / 10 : 0;
      const primaryTutorId = tutorAssignments[0]?.tutorId || '';
      const displayTutorNames = formatAssignedTutorsDisplay(
        tutorAssignments,
        primaryTutorId ? cfg.fallbackTutorName : ''
      );

      return {
        prog,
        cfg,
        standardCatalogFee,
        effectiveAgreedFee,
        tutorAssignments,
        combinedTutorPayout,
        platformRetained,
        payoutPercentOfFee,
        primaryTutorId,
        displayTutorNames,
      };
    });
  }, [activeProgrammes, programmeConfigs, programsMap, tutors, defaultBillingSource, defaultDeliveryType, defaultSessionFormat]);

  const totalParentCycleFee = useMemo(
    () =>
      resolvedProgrammes.reduce(
        (sum, item) => sum + (item.cfg.billingSource === 'PARENT_FUNDED' ? item.effectiveAgreedFee : 0),
        0
      ),
    [resolvedProgrammes]
  );

  const handleSave = async () => {
    setError('');
    for (const item of resolvedProgrammes) {
      const { prog, cfg } = item;
      if (cfg.billingSource === 'PARENT_FUNDED' && !cfg.useStandardCatalogFee) {
        const parsed = Number(cfg.customAgreedFee);
        if (cfg.customAgreedFee.trim() === '' || !Number.isFinite(parsed) || parsed < 0) {
          setError(`Enter a valid non-negative parent fee for "${prog.title}", or select Standard Catalogue Price.`);
          setStep(2);
          return;
        }
      }
      if (cfg.deliveryType === 'PRIVATE_MENTORSHIP') {
        for (const row of cfg.tutorRows) {
          if (!row.tutorId.trim()) continue;
          if (row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE') {
            const pct = Number(row.payoutPercentage || 0);
            if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
              setError(`Each tutor percentage for "${prog.title}" must be between 0% and 100%.`);
              setStep(3);
              return;
            }
          } else {
            const rate = Number(row.payoutRate || 0);
            if (!Number.isFinite(rate) || rate < 0) {
              setError(`Each tutor Naira payout for "${prog.title}" must be a valid non-negative amount.`);
              setStep(3);
              return;
            }
          }
        }
      }
    }

    setSaving(true);
    try {
      const nextDueIso = nextDueDate
        ? new Date(`${nextDueDate}T23:59:59.000Z`).toISOString()
        : undefined;
      const numericDurationWeeks = Math.max(1, Number(durationWeeks) || 4);

      const primaryItem = resolvedProgrammes[0] || null;
      const primaryDelivery = primaryItem?.cfg.deliveryType || defaultDeliveryType;
      const primarySessionFormat = primaryItem?.cfg.sessionFormat || defaultSessionFormat;
      const primaryBillingSource = primaryItem?.cfg.billingSource || defaultBillingSource;
      const primaryTutorId = primaryItem?.primaryTutorId || '';
      const primaryTutorNames = primaryItem?.displayTutorNames || '';

      // 1. Save canonical learning pathway configuration (respects intentional clearing!)
      const scope = await saveStudentPathwayConfiguration({
        studentId: student.id,
        studentUid: student.firebaseUid || undefined,
        selectedProgramIds,
        optionalProgramIds,
        deliveryType: primaryDelivery,
        assignedTutorId: primaryTutorId,
        assignedTutorName: primaryTutorNames,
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

      // 3. Persist top-level summary fields on existing student docs (union of all tutors across all active programmes)
      const mergedCompletedIds = Array.from(
        new Set([...seriesBilling.allCompletedStageIds, ...adminCompletedIds, ...priorRecognisedIds])
      );
      const targetProgramId =
        primaryItem?.prog.programId ||
        seriesBilling.primaryBillableStage?.programId ||
        student.programId ||
        'core_program';
      const targetProgramName =
        primaryItem?.prog.title ||
        seriesBilling.primaryBillableStage?.title ||
        student.programTitle ||
        (scope.selectedNodes.length > 0 ? scope.selectedNodes[0].title : 'Academy Programme');

      const allAssignedTutorIdsUnion = Array.from(
        new Set(
          resolvedProgrammes.flatMap((item) => item.tutorAssignments.map((t) => t.tutorId))
        )
      );
      const allAssignedTutorNamesDisplay = formatAssignedTutorsDisplay(
        resolvedProgrammes.flatMap((item) => item.tutorAssignments),
        primaryTutorNames
      );

      const teachingPayload: Record<string, any> = {
        deliveryType: primaryDelivery,
        teachingMode: `${primaryDelivery}_${primarySessionFormat}`,
        sessionFormat: primarySessionFormat,
        billingSource: primaryBillingSource,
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
        ...(primaryItem &&
        primaryItem.cfg.billingSource === 'PARENT_FUNDED' &&
        primaryItem.cfg.effectiveScope === 'CURRENT_PERIOD'
          ? {
              parentAgreedFee: primaryItem.cfg.useStandardCatalogFee
                ? deleteField()
                : primaryItem.effectiveAgreedFee,
              agreedFee: primaryItem.effectiveAgreedFee,
              approvedFee: primaryItem.effectiveAgreedFee,
              tuitionFee: primaryItem.effectiveAgreedFee,
              fee: primaryItem.effectiveAgreedFee,
              amount: primaryItem.effectiveAgreedFee,
              agreedFeeSetByAdmin: !primaryItem.cfg.useStandardCatalogFee,
              agreedFeeConfigured: !primaryItem.cfg.useStandardCatalogFee,
              agreedFeeZeroApproved:
                !primaryItem.cfg.useStandardCatalogFee && primaryItem.effectiveAgreedFee === 0,
              feeAgreementSource: primaryItem.cfg.useStandardCatalogFee
                ? 'CATALOG_DEFAULT'
                : 'ADMIN_CUSTOM',
            }
          : {}),
        ...(seriesBilling.primarySeriesPathway
          ? {
              enrolledSeriesId: seriesBilling.primarySeriesPathway.seriesId,
              enrolledSeriesTitle: seriesBilling.primarySeriesPathway.seriesTitle,
            }
          : {}),
        tutorId: primaryTutorId || '',
        assignedTutorId: primaryTutorId || '',
        tutorName: allAssignedTutorNamesDisplay || '',
        assignedTutorName: allAssignedTutorNamesDisplay || '',
        privateTutorAssignments: primaryItem?.tutorAssignments || [],
        assignedTutorIds: allAssignedTutorIdsUnion,
        tutorPayoutRate:
          primaryItem && primaryItem.cfg.deliveryType === 'PRIVATE_MENTORSHIP'
            ? primaryItem.combinedTutorPayout
            : 0,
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

      // 4. Persist EACH active billable programme's own billing source, parent agreed fee, and isolated tutor payout(s)!
      const programmesToPersist =
        resolvedProgrammes.length > 0
          ? resolvedProgrammes
          : [
              {
                prog: {
                  programId: targetProgramId,
                  title: targetProgramName,
                  catalogFee: 0,
                  seriesId: seriesBilling.primarySeriesPathway?.seriesId || null,
                  seriesTitle: seriesBilling.primarySeriesPathway?.seriesTitle || null,
                  isMultiStageSeries: Boolean(seriesBilling.primarySeriesPathway?.isMultiStageSeries),
                  stageOrder: 1,
                  totalStages: 1,
                },
                cfg: buildDefaultProgrammeConfig(targetProgramId),
                standardCatalogFee: 0,
                effectiveAgreedFee: 0,
                tutorAssignments: [] as EnrolmentTutorEntry[],
                combinedTutorPayout: 0,
                platformRetained: 0,
                payoutPercentOfFee: 0,
                primaryTutorId: '',
                displayTutorNames: '',
              },
            ];

      for (const item of programmesToPersist) {
        const { prog, cfg, standardCatalogFee, effectiveAgreedFee, tutorAssignments, combinedTutorPayout, primaryTutorId: progTutorId, displayTutorNames } = item;
        const enrIdHint = cfg.programmeEnrollmentId || undefined;

        const payloadAssignments = tutorAssignments.map((entry) => ({
          ...entry,
          payoutRate: cfg.deliveryType === 'PRIVATE_MENTORSHIP' ? entry.payoutRate : 0,
        }));

        // 4a. Upsert the programme_enrollments record & per-programme tutor payout(s) FIRST so newly added
        // programmes have a canonical programmeEnrollmentId before billing source & fee updates execute.
        const tutorRes = await billingPost<any>('billing-admin', {
          action: 'update_programme_tutor_assignment',
          studentId: student.id,
          programmeEnrollmentId: enrIdHint,
          programId: prog.programId,
          programTitle: prog.title,
          deliveryType: cfg.deliveryType,
          tutorId: progTutorId || null,
          tutorName: displayTutorNames || null,
          tutorPayoutRate: cfg.deliveryType === 'PRIVATE_MENTORSHIP' ? combinedTutorPayout : 0,
          programmeAgreedFee: effectiveAgreedFee,
          tutorAssignments: payloadAssignments,
          billingCycle,
          notes: 'Updated via Student Programme Setup',
        });
        if (tutorRes?.error) {
          throw new Error(tutorRes.error);
        }

        const resolvedEnrId = String(tutorRes?.programmeEnrollmentId || enrIdHint || '').trim() || undefined;

        // 4b. Persist billing source against the resolved programme_enrollments doc
        if (student.parentId || !student.isSchoolStudent) {
          const srcRes = await billingPost<any>('billing-admin', {
            action: 'set_programme_billing_source',
            parentId: student.parentId || undefined,
            childId: student.id,
            programmeEnrollmentId: resolvedEnrId,
            programId: prog.programId,
            programName: prog.title,
            billingSource: cfg.billingSource,
            feeAmount: cfg.billingSource === 'PARENT_FUNDED' ? effectiveAgreedFee : undefined,
            deliveryType: cfg.deliveryType,
            teachingMode: cfg.deliveryType,
            sessionFormat: cfg.sessionFormat,
            tutorId: progTutorId || undefined,
            tutorName: displayTutorNames || undefined,
            cycle: billingCycle,
            nextDueDate: nextDueIso,
            clearNextDueDate: !nextDueIso,
            durationWeeks: numericDurationWeeks,
            completedProgramIds: mergedCompletedIds,
            autoAdvanceToNextStage,
            currentBillableProgramId: targetProgramId,
            currentBillableProgramTitle: targetProgramName,
            enrolledSeriesId: prog.seriesId || undefined,
            enrolledSeriesTitle: prog.seriesTitle || undefined,
          });
          if (srcRes?.error) {
            throw new Error(srcRes.error);
          }
        }

        // 4c. Persist parent agreed fee against the resolved programme_enrollments doc
        if (cfg.billingSource === 'PARENT_FUNDED') {
          const feeRes = await billingPost<any>('billing-admin', {
            action: 'update_programme_fee_agreement',
            parentId: student.parentId || undefined,
            childId: student.id,
            programmeEnrollmentId: resolvedEnrId,
            programId: prog.programId,
            programName: prog.title,
            newAgreedFee: effectiveAgreedFee,
            standardCatalogFee,
            useCatalogDefault: cfg.useStandardCatalogFee,
            effectiveScope: cfg.effectiveScope,
            deliveryType: cfg.deliveryType,
            teachingMode: cfg.deliveryType,
            sessionFormat: cfg.sessionFormat,
            tutorId: progTutorId || undefined,
            tutorName: displayTutorNames || undefined,
            cycle: billingCycle,
            nextDueDate: nextDueIso,
            clearNextDueDate: !nextDueIso,
            durationWeeks: numericDurationWeeks,
            notes: cfg.feeNotes.trim() || undefined,
            completedProgramIds: mergedCompletedIds,
            autoAdvanceToNextStage,
            currentBillableProgramId: targetProgramId,
            currentBillableProgramTitle: targetProgramName,
            enrolledSeriesId: prog.seriesId || undefined,
            enrolledSeriesTitle: prog.seriesTitle || undefined,
          });
          if (feeRes?.error) {
            throw new Error(feeRes.error);
          }
        }
      }

      const trackLabel =
        resolvedProgrammes.length > 1
          ? resolvedProgrammes.map((r) => r.prog.title).join(', ')
          : seriesBilling.primarySeriesPathway?.seriesTitle
            ? `${seriesBilling.primarySeriesPathway.seriesTitle} — ${targetProgramName}`
            : scope.selectedNodes.length > 0
              ? scope.selectedNodes.map((n) => n.title).join(', ')
              : 'Pending Programme Confirmation';

      toast(
        resolvedProgrammes.length > 1
          ? `Saved ${resolvedProgrammes.length} programmes, fees & tutor payouts for ${student.fullName}.`
          : `Saved programme & billing setup for ${student.fullName}.`,
        'success'
      );
      onSaved?.({
        selectedProgramIds,
        optionalProgramIds,
        deliveryType: primaryDelivery,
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
                Select one or more programmes for {student.fullName}. Each active programme gets its own agreed parent fee and tutor payout configuration in the next steps.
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

          {/* Live Active Billable Programmes Summary */}
          {(activeProgrammes.length > 0 || seriesBilling.allCompletedStageIds.length > 0) && (
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-xs space-y-1.5 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                Active Billable {activeProgrammes.length === 1 ? 'Programme' : `Programmes (${activeProgrammes.length})`}
              </div>
              {resolvedProgrammes.map(({ prog, effectiveAgreedFee, cfg }) => (
                <div key={prog.programId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-700 dark:text-zinc-300">
                    {prog.isMultiStageSeries && prog.seriesTitle ? (
                      <span className="text-slate-500 dark:text-zinc-400">
                        {prog.seriesTitle} (Stage {prog.stageOrder}/{prog.totalStages}) —{' '}
                      </span>
                    ) : null}
                    <strong className="text-[#14284B] dark:text-white">{prog.title}</strong>
                  </span>
                  <span className="font-semibold tabular-nums text-[#14284B] dark:text-white">
                    {cfg.billingSource === 'PARENT_FUNDED'
                      ? formatNaira(effectiveAgreedFee)
                      : cfg.billingSource === 'SCHOOL_FUNDED'
                        ? 'School-Funded'
                        : 'Complimentary'}
                  </span>
                </div>
              ))}
              {seriesBilling.allCompletedStageIds.length > 0 && (
                <div className="pt-1.5 border-t border-slate-200/80 dark:border-zinc-800 text-[11px] text-emerald-700 dark:text-emerald-400">
                  Completed (excluded from billing):{' '}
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
            deliveryType={defaultDeliveryType}
            onChangeDeliveryType={(mode) => setDefaultDeliveryType(mode)}
            allowOptionalToggle={true}
            allowCompletedToggle={true}
            allowPriorLearningToggle={true}
            defaultCollapsed={true}
            compact={compact}
          />
        </div>
      )}

      {/* STEP 2 — BILLING RESPONSIBILITY & PARENT AGREED FEES (PER PROGRAMME) */}
      {step === 2 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
                Billing Responsibility &amp; Agreed Programme Fees
              </h4>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Set what the parent is paying for each active programme first. Tutor payout rates in Step 3 are anchored directly to each programme&apos;s agreed fee.
              </p>
            </div>
            {resolvedProgrammes.length > 1 && (
              <div className="text-right">
                <div className="text-[11px] text-slate-500 dark:text-zinc-400">Combined Parent Tuition</div>
                <div className="text-sm font-semibold tabular-nums text-[#14284B] dark:text-white">
                  {formatNaira(totalParentCycleFee)} / {billingCycle}
                </div>
              </div>
            )}
          </div>

          {resolvedProgrammes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
              Select at least one active programme in Step 1 (Learning Pathway) to configure fees.
            </div>
          ) : (
            <div className="space-y-3">
              {resolvedProgrammes.map(({ prog, cfg, standardCatalogFee, effectiveAgreedFee }) => (
                <div
                  key={prog.programId}
                  className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-zinc-800">
                    <div>
                      {prog.isMultiStageSeries && prog.seriesTitle && (
                        <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                          {prog.seriesTitle} · Stage {prog.stageOrder} of {prog.totalStages}
                        </div>
                      )}
                      <h5 className="text-sm font-semibold text-[#14284B] dark:text-white">
                        {prog.title}
                      </h5>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        Parent Pays
                      </div>
                      <div className="text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                        {cfg.billingSource === 'PARENT_FUNDED'
                          ? `${formatNaira(effectiveAgreedFee)} / ${billingCycle}`
                          : '₦0 (Non-parent billed)'}
                      </div>
                    </div>
                  </div>

                  {/* Payer & Delivery Mode Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                        Billing Responsibility
                      </label>
                      <select
                        value={cfg.billingSource}
                        onChange={(e) => {
                          const nextSource = e.target.value as 'PARENT_FUNDED' | 'SCHOOL_FUNDED' | 'COMPLIMENTARY';
                          updateProgrammeConfig(prog.programId, (prev) => ({
                            ...prev,
                            billingSource: nextSource,
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                      >
                        <option value="PARENT_FUNDED">Parent-Funded (Parent pays)</option>
                        <option value="SCHOOL_FUNDED">School-Funded (Covered by partner school)</option>
                        <option value="COMPLIMENTARY">Complimentary / Waived (₦0)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                        Delivery Mode (affects catalogue reference price)
                      </label>
                      <select
                        value={cfg.deliveryType}
                        onChange={(e) => {
                          const nextMode = e.target.value as ProgramDeliveryOption;
                          updateProgrammeConfig(prog.programId, (prev) => ({
                            ...prev,
                            deliveryType: nextMode,
                            ...(!prev.feeModifiedManually
                              ? { useStandardCatalogFee: true, customAgreedFee: '' }
                              : {}),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                      >
                        <option value="PRIVATE_MENTORSHIP">Private 1-on-1 Mentorship</option>
                        <option value="PUBLIC_GROUP">Group Cohort Class</option>
                      </select>
                    </div>
                  </div>

                  {/* Agreed Fee Configuration */}
                  {cfg.billingSource !== 'PARENT_FUNDED' ? (
                    <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                      Configured as{' '}
                      <strong>{cfg.billingSource === 'SCHOOL_FUNDED' ? 'School-Funded' : 'Complimentary'}</strong>.
                      Excluded from parent billing (₦0 parent obligation).
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
                        <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfg.useStandardCatalogFee}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateProgrammeConfig(prog.programId, (prev) => ({
                                ...prev,
                                feeModifiedManually: true,
                                useStandardCatalogFee: checked,
                                customAgreedFee: checked ? String(standardCatalogFee) : prev.customAgreedFee || String(standardCatalogFee),
                              }));
                            }}
                            className="h-4 w-4 rounded border-slate-300 accent-[#14284B]"
                          />
                          Use standard catalogue fee ({formatNaira(standardCatalogFee)})
                        </label>
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Catalogue ref: <strong className="tabular-nums">{formatNaira(standardCatalogFee)}</strong>
                        </span>
                      </div>

                      {!cfg.useStandardCatalogFee && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                              Parent Agreed Fee (₦ / {billingCycle})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step={500}
                              value={cfg.customAgreedFee}
                              onChange={(e) =>
                                updateProgrammeConfig(prog.programId, (prev) => ({
                                  ...prev,
                                  feeModifiedManually: true,
                                  customAgreedFee: e.target.value,
                                }))
                              }
                              placeholder={String(standardCatalogFee)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold tabular-nums text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                              Effective Scope
                            </label>
                            <select
                              value={cfg.effectiveScope}
                              onChange={(e) =>
                                updateProgrammeConfig(prog.programId, (prev) => ({
                                  ...prev,
                                  effectiveScope: e.target.value as 'CURRENT_PERIOD' | 'NEXT_PERIOD',
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                            >
                              <option value="CURRENT_PERIOD">Current open billing period</option>
                              <option value="NEXT_PERIOD">Next billing period / renewal</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                              Internal Fee Notes (admin-only)
                            </label>
                            <input
                              type="text"
                              value={cfg.feeNotes}
                              onChange={(e) =>
                                updateProgrammeConfig(prog.programId, (prev) => ({
                                  ...prev,
                                  feeNotes: e.target.value,
                                }))
                              }
                              placeholder="Optional audit note"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STEP 3 — TEACHING ARRANGEMENT & TUTOR PAYOUTS (PER PROGRAMME) */}
      {step === 3 && (
        <div className="space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
              Teaching Arrangement &amp; Programme-Based Tutor Payouts
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Assign tutor(s) for each programme {student.fullName} is enrolled in. You can assign a dedicated tutor to each programme, or add co-tutors under one programme to split that programme&apos;s fee.
            </p>
          </div>

          {resolvedProgrammes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
              Select at least one active programme in Step 1 (Learning Pathway) to assign tutors.
            </div>
          ) : (
            <div className="space-y-4">
              {resolvedProgrammes.map(
                ({
                  prog,
                  cfg,
                  effectiveAgreedFee,
                  tutorAssignments,
                  combinedTutorPayout,
                  platformRetained,
                  payoutPercentOfFee,
                }) => {
                  const exceedsParentFee =
                    cfg.deliveryType === 'PRIVATE_MENTORSHIP' &&
                    effectiveAgreedFee > 0 &&
                    combinedTutorPayout > effectiveAgreedFee;

                  return (
                    <div
                      key={prog.programId}
                      className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
                    >
                      {/* Programme Header anchored to what Parent Pays */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-zinc-800">
                        <div>
                          {prog.isMultiStageSeries && prog.seriesTitle && (
                            <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                              {prog.seriesTitle} · Stage {prog.stageOrder} of {prog.totalStages}
                            </div>
                          )}
                          <h5 className="text-sm font-semibold text-[#14284B] dark:text-white">
                            {prog.title}
                          </h5>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <div className="text-right">
                            <span className="text-[11px] text-slate-500 dark:text-zinc-400 mr-1.5">
                              Parent Pays:
                            </span>
                            <strong className="tabular-nums text-slate-900 dark:text-white">
                              {cfg.billingSource === 'PARENT_FUNDED'
                                ? `${formatNaira(effectiveAgreedFee)} / ${billingCycle}`
                                : cfg.billingSource === 'SCHOOL_FUNDED'
                                  ? 'School-Funded'
                                  : 'Complimentary (₦0)'}
                            </strong>
                          </div>
                          <button
                            type="button"
                            onClick={() => setStep(2)}
                            className="text-[11px] font-medium text-slate-600 underline hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
                          >
                            Edit Fee
                          </button>
                        </div>
                      </div>

                      {/* Delivery Mode & Session Format for THIS Programme */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                            Delivery Mode
                          </label>
                          <select
                            value={cfg.deliveryType}
                            onChange={(e) => {
                              const nextMode = e.target.value as ProgramDeliveryOption;
                              updateProgrammeConfig(prog.programId, (prev) => ({
                                ...prev,
                                deliveryType: nextMode,
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                          >
                            <option value="PRIVATE_MENTORSHIP">Private 1-on-1 Mentorship</option>
                            <option value="PUBLIC_GROUP">Group Cohort Class</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                            Session Format
                          </label>
                          <select
                            value={cfg.sessionFormat}
                            onChange={(e) =>
                              updateProgrammeConfig(prog.programId, (prev) => ({
                                ...prev,
                                sessionFormat: e.target.value as 'ONLINE' | 'PHYSICAL' | 'HYBRID',
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                          >
                            <option value="ONLINE">Online Live Sessions</option>
                            <option value="PHYSICAL">Physical / In-Person</option>
                            <option value="HYBRID">Hybrid</option>
                          </select>
                        </div>
                      </div>

                      {/* Assigned Tutors for THIS Programme */}
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                              Tutors for {prog.title} ({tutorAssignments.length})
                            </span>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                              {cfg.deliveryType === 'PRIVATE_MENTORSHIP'
                                ? 'Assign one tutor or add a co-tutor to split this programme’s payout by fixed Naira or % of what the parent pays.'
                                : 'Assign tutor(s) with roster & classroom access. Group cohort revenue uses programme-level splits.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateProgrammeConfig(prog.programId, (prev) => ({
                                ...prev,
                                tutorRows: [...prev.tutorRows, createEmptyTutorRow()],
                              }))
                            }
                            disabled={tutors.length > 0 && cfg.tutorRows.length >= tutors.length}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Plus size={13} /> Add Another Tutor
                          </button>
                        </div>

                        <div className="space-y-2">
                          {cfg.tutorRows.map((row, idx) => {
                            const selectedElsewhere = new Set(
                              cfg.tutorRows
                                .filter((_, i) => i !== idx)
                                .map((r) => r.tutorId.trim())
                                .filter(Boolean)
                            );
                            const rowResolvedNaira = resolveEffectiveTutorPayoutRate(
                              {
                                payoutBasis: row.payoutBasis,
                                payoutPercentage:
                                  row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                                    ? Number(row.payoutPercentage || 0)
                                    : null,
                                payoutRate: Number(row.payoutRate || 0),
                              },
                              effectiveAgreedFee
                            );
                            const rowResolvedPct =
                              effectiveAgreedFee > 0 && rowResolvedNaira > 0
                                ? Math.round((rowResolvedNaira / effectiveAgreedFee) * 1000) / 10
                                : 0;

                            return (
                              <div
                                key={`${prog.programId}-tutor-${idx}`}
                                className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 space-y-2 dark:border-zinc-800 dark:bg-zinc-900/60"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                                    {idx === 0 ? 'Tutor 1 — Lead Tutor' : `Tutor ${idx + 1} — Co-Tutor`}
                                  </span>
                                  {(cfg.tutorRows.length > 1 || row.tutorId) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateProgrammeConfig(prog.programId, (prev) => ({
                                          ...prev,
                                          tutorRows:
                                            prev.tutorRows.length <= 1
                                              ? [createEmptyTutorRow()]
                                              : prev.tutorRows.filter((_, i) => i !== idx),
                                        }))
                                      }
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-[#B91C1C] cursor-pointer"
                                    >
                                      <Trash2 size={12} /> {cfg.tutorRows.length > 1 ? 'Remove' : 'Clear'}
                                    </button>
                                  )}
                                </div>

                                <div
                                  className={`grid grid-cols-1 gap-2.5 ${
                                    cfg.deliveryType === 'PRIVATE_MENTORSHIP'
                                      ? 'sm:grid-cols-12'
                                      : 'sm:grid-cols-2'
                                  }`}
                                >
                                  <div className={cfg.deliveryType === 'PRIVATE_MENTORSHIP' ? 'sm:col-span-4' : ''}>
                                    <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                                      Tutor
                                    </label>
                                    <select
                                      value={row.tutorId}
                                      onChange={(e) =>
                                        updateProgrammeConfig(prog.programId, (prev) => ({
                                          ...prev,
                                          tutorRows: prev.tutorRows.map((item, i) =>
                                            i === idx ? { ...item, tutorId: e.target.value } : item
                                          ),
                                        }))
                                      }
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                    >
                                      <option value="">Unassigned (assign later)</option>
                                      {tutors
                                        .filter((t) => !selectedElsewhere.has(t.id) || t.id === row.tutorId)
                                        .map((t) => (
                                          <option key={t.id} value={t.id}>
                                            {t.name} {t.email ? `(${t.email})` : ''}
                                          </option>
                                        ))}
                                    </select>
                                  </div>

                                  <div className={cfg.deliveryType === 'PRIVATE_MENTORSHIP' ? 'sm:col-span-3' : ''}>
                                    <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                                      Role / Focus (Optional)
                                    </label>
                                    <input
                                      type="text"
                                      value={row.roleLabel}
                                      onChange={(e) =>
                                        updateProgrammeConfig(prog.programId, (prev) => ({
                                          ...prev,
                                          tutorRows: prev.tutorRows.map((item, i) =>
                                            i === idx ? { ...item, roleLabel: e.target.value } : item
                                          ),
                                        }))
                                      }
                                      placeholder={idx === 0 ? 'e.g. Lead' : 'e.g. Practical'}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                    />
                                  </div>

                                  {cfg.deliveryType === 'PRIVATE_MENTORSHIP' && (
                                    <>
                                      <div className="sm:col-span-2">
                                        <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                                          Basis
                                        </label>
                                        <select
                                          value={row.payoutBasis}
                                          onChange={(e) => {
                                            const nextBasis = e.target.value as TutorPayoutBasis;
                                            updateProgrammeConfig(prog.programId, (prev) => ({
                                              ...prev,
                                              tutorRows: prev.tutorRows.map((item, i) => {
                                                if (i !== idx) return item;
                                                if (nextBasis === 'PERCENTAGE_OF_PROGRAMME_FEE') {
                                                  const derivedPct =
                                                    effectiveAgreedFee > 0 && Number(item.payoutRate || 0) > 0
                                                      ? String(
                                                          Math.min(
                                                            100,
                                                            Math.round(
                                                              (Number(item.payoutRate) / effectiveAgreedFee) * 1000
                                                            ) / 10
                                                          )
                                                        )
                                                      : item.payoutPercentage;
                                                  return {
                                                    ...item,
                                                    payoutBasis: nextBasis,
                                                    payoutPercentage: derivedPct,
                                                  };
                                                }
                                                const derivedNaira =
                                                  effectiveAgreedFee > 0 && Number(item.payoutPercentage || 0) > 0
                                                    ? String(
                                                        Math.round(
                                                          (effectiveAgreedFee * Number(item.payoutPercentage)) / 100
                                                        )
                                                      )
                                                    : item.payoutRate;
                                                return {
                                                  ...item,
                                                  payoutBasis: nextBasis,
                                                  payoutRate: derivedNaira,
                                                };
                                              }),
                                            }));
                                          }}
                                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                        >
                                          <option value="FIXED_AMOUNT">Fixed ₦</option>
                                          <option value="PERCENTAGE_OF_PROGRAMME_FEE">% of Fee</option>
                                        </select>
                                      </div>

                                      <div className="sm:col-span-3">
                                        <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                                          {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                                            ? '% of Parent Fee'
                                            : `Payout (₦ / ${billingCycle})`}
                                        </label>
                                        {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' ? (
                                          <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            step={1}
                                            value={row.payoutPercentage}
                                            onChange={(e) =>
                                              updateProgrammeConfig(prog.programId, (prev) => ({
                                                ...prev,
                                                tutorRows: prev.tutorRows.map((item, i) =>
                                                  i === idx
                                                    ? { ...item, payoutPercentage: e.target.value }
                                                    : item
                                                ),
                                              }))
                                            }
                                            placeholder="e.g. 50"
                                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                          />
                                        ) : (
                                          <input
                                            type="number"
                                            min={0}
                                            step={500}
                                            value={row.payoutRate}
                                            onChange={(e) =>
                                              updateProgrammeConfig(prog.programId, (prev) => ({
                                                ...prev,
                                                tutorRows: prev.tutorRows.map((item, i) =>
                                                  i === idx ? { ...item, payoutRate: e.target.value } : item
                                                ),
                                              }))
                                            }
                                            placeholder="e.g. 15000"
                                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                          />
                                        )}
                                        {effectiveAgreedFee > 0 && rowResolvedNaira > 0 && (
                                          <div className="mt-1 text-[10px] tabular-nums text-slate-500 dark:text-zinc-400">
                                            {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                                              ? `= ${formatNaira(rowResolvedNaira)} / ${billingCycle}`
                                              : `= ${rowResolvedPct}% of ${formatNaira(effectiveAgreedFee)}`}
                                          </div>
                                        )}
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Per-Programme Financial Breakdown Footer */}
                      {cfg.deliveryType === 'PRIVATE_MENTORSHIP' ? (
                        <div
                          className={`rounded-lg border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                            exceedsParentFee
                              ? 'border-red-300 bg-red-50/70 text-[#B91C1C] dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300'
                              : 'border-slate-200 bg-[#F8FAFC] text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400'
                          }`}
                        >
                          <span className="tabular-nums">
                            Parent Pays:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {formatNaira(effectiveAgreedFee)}
                            </strong>{' '}
                            · Tutor Payout{tutorAssignments.length > 1 ? 's' : ''}:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {formatNaira(combinedTutorPayout)}
                            </strong>
                            {effectiveAgreedFee > 0 ? ` (${payoutPercentOfFee}%)` : ''} · Platform Retains:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {formatNaira(platformRetained)}
                            </strong>
                          </span>
                          {exceedsParentFee && (
                            <span className="font-semibold">
                              Exceeds what parent pays for {prog.title} ({formatNaira(effectiveAgreedFee)})
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-[11px] text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                          Public Group Cohort: payments for <strong>{prog.title}</strong> follow the programme-level group percentage split in Programs &amp; Courses.
                        </div>
                      )}
                    </div>
                  );
                }
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 4 — BILLING SCHEDULE */}
      {step === 4 && (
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

      {/* STEP 5 — REVIEW & SAVE */}
      {step === 5 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
                Review &amp; Save Configuration
              </h4>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {student.fullName} · {billingCycle} · Next due: {nextDueDate || 'Not configured'}
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">Total Parent Tuition</div>
              <div className="text-sm font-semibold tabular-nums text-[#14284B] dark:text-white">
                {formatNaira(totalParentCycleFee)} / {billingCycle}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
            <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-zinc-800">
              <thead className="bg-[#F8FAFC] dark:bg-zinc-900/60">
                <tr className="text-left text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  <th className="px-3 py-2">Programme</th>
                  <th className="px-3 py-2">Payer &amp; Mode</th>
                  <th className="px-3 py-2 text-right">Parent Pays</th>
                  <th className="px-3 py-2">Assigned Tutor(s) &amp; Payout</th>
                  <th className="px-3 py-2 text-right">Platform Retains</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                {resolvedProgrammes.map(
                  ({
                    prog,
                    cfg,
                    effectiveAgreedFee,
                    tutorAssignments,
                    platformRetained,
                  }) => (
                    <tr key={prog.programId}>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white">{prog.title}</div>
                        {prog.isMultiStageSeries && prog.seriesTitle && (
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400">
                            {prog.seriesTitle} · Stage {prog.stageOrder}/{prog.totalStages}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 dark:text-zinc-300">
                        <div>
                          {cfg.billingSource === 'SCHOOL_FUNDED'
                            ? 'School-Funded'
                            : cfg.billingSource === 'COMPLIMENTARY'
                              ? 'Complimentary'
                              : 'Parent-Funded'}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-zinc-400">
                          {cfg.deliveryType === 'PRIVATE_MENTORSHIP' ? 'Private 1-on-1' : 'Group Cohort'} ({cfg.sessionFormat})
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                        {cfg.billingSource === 'PARENT_FUNDED' ? formatNaira(effectiveAgreedFee) : '₦0'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 dark:text-zinc-300">
                        {tutorAssignments.length === 0 ? (
                          <span className="text-slate-400">Unassigned</span>
                        ) : (
                          <div className="space-y-0.5">
                            {tutorAssignments.map((t) => (
                              <div key={t.tutorId} className="tabular-nums">
                                <span className="font-medium text-slate-900 dark:text-white">
                                  {t.tutorName}
                                </span>
                                {t.roleLabel ? ` (${t.roleLabel})` : ''}
                                {cfg.deliveryType === 'PRIVATE_MENTORSHIP' && t.payoutRate > 0 ? (
                                  <span className="text-slate-500 dark:text-zinc-400">
                                    {' '}— {formatNaira(t.payoutRate)}
                                    {t.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' && t.payoutPercentage
                                      ? ` (${t.payoutPercentage}%)`
                                      : ''}
                                  </span>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-zinc-300">
                        {cfg.deliveryType === 'PRIVATE_MENTORSHIP' && cfg.billingSource === 'PARENT_FUNDED'
                          ? formatNaira(platformRetained)
                          : '—'}
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>

          {seriesBilling.allCompletedStageIds.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-xs text-emerald-700 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-emerald-400">
              Completed levels excluded from billing:{' '}
              {seriesBilling.allCompletedStageIds
                .map((pid) => programsMap.get(pid)?.title || pid)
                .join(', ')}
            </div>
          )}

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
          {step < STEPS.length ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(STEPS.length, s + 1))}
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
