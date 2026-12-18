import React, { useState, useMemo, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  Eye,
  Save,
  CheckCircle2,
  AlertCircle,
  Clock,
  KeyRound,
  Calendar,
  Settings as SettingsIcon,
  Users,
  FileText,
  BarChart3,
  Activity,
  Copy,
  Trash2,
  Download,
  ExternalLink,
  ChevronDown,
  ChevronLeft,
  Link2,
  Lock,
  Layers,
  School,
  User,
  Check,
  X,
  MessageSquare,
  HelpCircle,
  Shuffle,
  ShieldCheck,
  BookOpen,
  Play,
  RotateCcw,
  Code2,
  List,
  ChevronRight,
  Plus,
  Upload,
  Video,
} from 'lucide-react';
import {
  type AcademicWorkType,
  type AssessmentLayout,
  WORK_TYPES,
  normalizeWorkType,
  validateExternalExamUrl,
  CANONICAL_CLASSES,
  resolveAssessmentLayout,
  buildQuestionContextMap,
  hasRichAssessmentLayout,
  getWorkTypeLabels,
  canPauseAssessmentWorkType,
  gradeAnswers,
} from '../../lib/classes';
import {
  RecipientSelectorModal,
  type RecipientSchool,
  type RecipientPrivateStudent,
} from './RecipientSelectorModal';
import { NativeQuestionCard, type NativeQuestionData, type QuestionTypeChoice } from './NativeQuestionCard';
import { AssessmentLayoutBuilder } from './AssessmentLayoutBuilder';
import {
  ExternalExamResultModal,
  type ExternalResultCandidateStudent,
} from './ExternalExamResultModal';
import {
  SectionBanner,
  ContentBlockCard,
  ComprehensionPassagePanel,
} from './AssessmentContentBlocks';
import { ImportQuestionsModal, type QuestionBankItem } from './ImportQuestionsModal';
import { AssessmentProgramPicker, type SelectedProgramPathway } from './AssessmentProgramPicker';
import EmbeddedLearningMedia from '../portal/EmbeddedLearningMedia';
import {
  type ProgramRecord,
  fetchAllProgramsMap,
  resolveRecipientEnrolledPrograms,
  resolveProgramSubjectsAndModules,
} from '../../lib/programHierarchy';
import { CODING_LAB_CONFIG } from '../../config/codingLabConfig';
import type { CodingLabAssessmentConfig } from '../../types/codingLab';
import type { CodingLabGameAssessmentConfig } from '../../../api/_lib/coding-lab-game/types';
import {
  CodingLabAssessmentConfigPanel,
  buildDefaultGameAssessmentConfig,
} from '../coding-lab/CodingLabAssessmentConfigPanel';
import { CodingLabSubmissionReviewModal } from '../coding-lab/CodingLabSubmissionReviewModal';
import {
  expandCanonicalClassRangeString,
  isSchoolProgrammeActiveForTerm,
  normalizeSchoolProgrammeRecord,
} from '../../lib/schoolProgrammeEntitlement';

const generateAccessCode = () =>
  Math.random().toString(36).substring(2, 8).toUpperCase();

const makeId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'q-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);

const NON_MCQ_QUESTION_TYPES = new Set([
  'short_answer',
  'long_answer',
  'essay',
  'link_submission',
  'file_submission',
  'image_submission',
  'learning_resource',
  'practical_task',
]);

const isMcqQuestion = (q: Pick<NativeQuestionData, 'type'>): boolean => {
  const normalizedType = String(q.type || 'multiple_choice').trim().toLowerCase();
  return !NON_MCQ_QUESTION_TYPES.has(normalizedType);
};

const TUTOR_REMARK_PRESETS = [
  { id: '1', label: 'Distinction', text: 'Exceptional work. Demonstrated outstanding mastery of all concepts.' },
  { id: '2', label: 'Very Good', text: 'Very impressive performance with strong conceptual understanding.' },
  { id: '3', label: 'Good Effort', text: 'Good effort demonstrated. Keep practicing the practical applications.' },
  { id: '4', label: 'Fair Progress', text: 'Fair submission. Review the lesson materials and attempt revision tasks.' },
  { id: '5', label: 'Needs Improvement', text: 'Needs more dedicated attention and tutor-guided practice.' },
];

export interface AssessmentEditorProps {
  initialExam?: any;
  isCreatingNew?: boolean;
  assignedSchools: Array<{ id: string; name: string; [key: string]: any }>;
  assignedPrivateStudents: RecipientPrivateStudent[];
  assignedSchoolStudents?: RecipientPrivateStudent[];
  questionBankItems: QuestionBankItem[];
  currentUserRole: string;
  isTutor?: boolean;
  onBackToOverview: () => void;
  onSaveAssessment: (payload: any) => Promise<{ recalculatedCount?: number } | void>;
  // Response management props
  examAttempts?: any[];
  onReleaseResult?: (attempt: any) => Promise<void>;
  onReleaseAllSubmitted?: () => Promise<void>;
  onSaveManualGrade?: (
    attempt: any,
    andRelease?: boolean,
    overrides?: { totalOverride?: string; itemScores?: Record<string, number>; remark?: string }
  ) => Promise<void>;
  onSaveTutorRemark?: (attempt: any, remark: string) => Promise<void>;
  onExportCsv?: () => void;
  onPreviewStudent?: (exam: any) => void;
  onChangeAssessmentStatus?: (nextStatus: 'active' | 'completed') => Promise<void>;
  initialTab?: 'questions' | 'responses' | 'settings';
  initialPreviewOpen?: boolean;
}

export const AssessmentEditor: React.FC<AssessmentEditorProps> = ({
  initialExam,
  isCreatingNew = false,
  assignedSchools,
  assignedPrivateStudents,
  assignedSchoolStudents = [],
  questionBankItems = [],
  isTutor = false,
  onBackToOverview,
  onSaveAssessment,
  examAttempts = [],
  onReleaseResult,
  onReleaseAllSubmitted,
  onSaveManualGrade,
  onSaveTutorRemark,
  onExportCsv,
  onPreviewStudent,
  onChangeAssessmentStatus,
  initialTab = 'questions',
  initialPreviewOpen = false,
}) => {
  // Whether initial 5-stage setup modal is open (only when creating brand new)
  const [showInitialSetupModal, setShowInitialSetupModal] = useState<boolean>(isCreatingNew);
  const [setupStep, setSetupStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  // Active Workspace Tab (Questions | Responses | Settings)
  const [activeTab, setActiveTab] = useState<'questions' | 'responses' | 'settings'>(initialTab);

  // Interactive Student Preview Modal State
  const [showPreviewModal, setShowPreviewModal] = useState<boolean>(Boolean(initialPreviewOpen));
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, any>>({});
  const [previewSubmitted, setPreviewSubmitted] = useState<boolean>(false);
  const [previewConfirmingSubmit, setPreviewConfirmingSubmit] = useState<boolean>(false);
  const [previewShowKey, setPreviewShowKey] = useState<boolean>(false);
  const [externalResultModalOpen, setExternalResultModalOpen] = useState<boolean>(false);
  const [externalResultInitialStudentId, setExternalResultInitialStudentId] = useState<string | undefined>(undefined);

  const externalResultCandidates = useMemo<ExternalResultCandidateStudent[]>(() => {
    const map = new Map<string, ExternalResultCandidateStudent>();
    const absorb = (st: RecipientPrivateStudent) => {
      const sid = String(st.id || '').trim();
      if (!sid || map.has(sid)) return;
      map.set(sid, {
        id: sid,
        studentUid: String((st as any).firebaseUid || (st as any).uid || sid),
        name: String(st.name || 'Student'),
        className: String(st.className || ''),
        schoolId: String(st.schoolId || ''),
        schoolName: String(st.schoolName || ''),
        email: st.email,
      });
    };
    assignedPrivateStudents.forEach(absorb);
    assignedSchoolStudents.forEach(absorb);
    return Array.from(map.values());
  }, [assignedPrivateStudents, assignedSchoolStudents]);

  useEffect(() => {
    if (initialPreviewOpen) {
      setShowPreviewModal(true);
    }
  }, [initialPreviewOpen]);

  // Unsaved changes tracking
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveBannerMessage, setSaveBannerMessage] = useState<string>('');
  const [saveErrorMessage, setSaveErrorMessage] = useState<string>('');
  const [publishPopup, setPublishPopup] = useState<{
    title: string;
    subtitle: string;
    status: 'active' | 'scheduled' | 'completed' | 'archived';
  } | null>(null);

  // -------------------------------------------------------------
  // Assessment Core State
  // -------------------------------------------------------------
  const [workType, setWorkType] = useState<AcademicWorkType>(
    initialExam ? normalizeWorkType(initialExam.workType, initialExam) : 'ASSIGNMENT'
  );
  const [deliveryMode, setDeliveryMode] = useState<'NATIVE' | 'EXTERNAL_LINK' | 'CODING_LAB'>(
    initialExam?.deliveryMode === 'CODING_LAB'
      ? 'CODING_LAB'
      : initialExam?.deliveryMode === 'EXTERNAL_LINK'
      ? 'EXTERNAL_LINK'
      : 'NATIVE'
  );
  const isLegacyScratchExam = Boolean(
    initialExam?.deliveryMode === 'CODING_LAB' &&
      (initialExam?.engineVersion === 'scratch-v1' ||
        (initialExam?.codingLabConfig && !initialExam?.codingLabGameConfig))
  );
  const codingLabEngineVersion: 'game-v2' | 'scratch-v1' = isLegacyScratchExam
    ? 'scratch-v1'
    : 'game-v2';
  const [codingLabConfig, setCodingLabConfig] = useState<CodingLabAssessmentConfig>(() => {
    const existing = initialExam?.codingLabConfig;
    return {
      programmingEnvironment: 'scratch-3-visual',
      gradingMethod: existing?.gradingMethod || 'hybrid',
      rubricCriteria: Array.isArray(existing?.rubricCriteria) ? existing.rubricCriteria : [],
      manualRubricMaxMarks: existing?.manualRubricMaxMarks ?? 0,
      passMark: existing?.passMark ?? Math.round((Number(initialExam?.maxScore) || 20) * 0.5),
      starterProject: existing?.starterProject || null,
      allowSb3Import: existing?.allowSb3Import !== false,
      disableCustomAudio: true,
      disableMicrophoneRecording: true,
    };
  });
  const [codingLabGameConfig, setCodingLabGameConfig] = useState<CodingLabGameAssessmentConfig>(() => {
    if (initialExam?.codingLabGameConfig && initialExam.codingLabGameConfig.challengeSnapshot) {
      return initialExam.codingLabGameConfig as CodingLabGameAssessmentConfig;
    }
    return buildDefaultGameAssessmentConfig(undefined, Number(initialExam?.maxScore) || 20);
  });
  const [codingLabMaxScore, setCodingLabMaxScore] = useState<number>(
    Number(initialExam?.maxScore) > 0 ? Number(initialExam.maxScore) : 20
  );
  const [reviewCodingAttempt, setReviewCodingAttempt] = useState<any | null>(null);
  const [title, setTitle] = useState<string>(initialExam?.title || '');
  const [description, setDescription] = useState<string>(
    initialExam?.description || initialExam?.instructions || ''
  );
  const [subject, setSubject] = useState<string>(initialExam?.subject || 'Technology & Digital Skills');
  const [programTitle, setProgramTitle] = useState<string>(
    initialExam?.programTitle || initialExam?.programName || 'Technology Programme'
  );
  const [programId, setProgramId] = useState<string>(
    initialExam?.programId || 'root-technology-programme'
  );
  const [programBreadcrumbs, setProgramBreadcrumbs] = useState<string>(
    initialExam?.programPath || initialExam?.programBreadcrumbs || 'Technology Programme'
  );
  const [primaryCategory, setPrimaryCategory] = useState<string>(
    initialExam?.primaryCategory || initialExam?.category || 'Technology Programme'
  );
  const [targetClass, setTargetClass] = useState<string>(
    initialExam?.targetClass || initialExam?.className || CANONICAL_CLASSES[1] || 'Grade 1'
  );
  const [classIds, setClassIds] = useState<string[]>(
    Array.isArray(initialExam?.classIds) && initialExam.classIds.length > 0
      ? initialExam.classIds.filter((c: string) => c && c.toLowerCase() !== 'all')
      : initialExam?.targetClass && String(initialExam.targetClass).toLowerCase() !== 'all'
      ? [initialExam.targetClass]
      : []
  );
  const [gradeTargetMode, setGradeTargetMode] = useState<'ALL' | 'SPECIFIC' | 'RANGE'>(
    initialExam?.gradeTargetMode ||
      (initialExam?.gradeRange?.from && initialExam?.gradeRange?.to
        ? 'RANGE'
        : Array.isArray(initialExam?.classIds) && initialExam.classIds.length > 0
        ? 'SPECIFIC'
        : 'SPECIFIC')
  );
  const [gradeRange, setGradeRange] = useState<{ from: string; to: string } | null>(
    initialExam?.gradeRange || null
  );
  const [targetProgramIds, setTargetProgramIds] = useState<string[]>(
    Array.isArray(initialExam?.targetProgramIds) ? initialExam.targetProgramIds : []
  );
  const [targetProgramTitles, setTargetProgramTitles] = useState<string[]>(
    Array.isArray(initialExam?.targetProgramTitles) ? initialExam.targetProgramTitles : []
  );
  const [excludedStudentIds, setExcludedStudentIds] = useState<string[]>(
    Array.isArray(initialExam?.excludedStudentIds) ? initialExam.excludedStudentIds : []
  );
  const [externalUrl, setExternalUrl] = useState<string>(initialExam?.externalUrl || '');
  const [status, setStatus] = useState<'draft' | 'active' | 'scheduled' | 'completed' | 'archived'>(
    initialExam?.status || 'draft'
  );
  const [manualStatusBusy, setManualStatusBusy] = useState(false);
  const [pendingHeaderStatusChange, setPendingHeaderStatusChange] = useState<'active' | 'completed' | null>(null);

  // -------------------------------------------------------------
  // Recipients State
  // -------------------------------------------------------------
  const [recipientMode, setRecipientMode] = useState<'SCHOOL_CLASS' | 'PRIVATE_LEARNERS' | 'MULTI_TARGET'>(
    initialExam?.recipientMode || 'SCHOOL_CLASS'
  );
  const [targetSchoolIds, setTargetSchoolIds] = useState<string[]>(
    initialExam?.targetSchoolIds ||
      (initialExam?.schoolId && initialExam.schoolId !== 'private' ? [initialExam.schoolId] : [])
  );
  const [targetStudentIds, setTargetStudentIds] = useState<string[]>(
    initialExam?.targetStudentIds || []
  );
  const [showRecipientModal, setShowRecipientModal] = useState<boolean>(false);

  const canonicalSelectableClasses = useMemo(
    () => CANONICAL_CLASSES.filter((c) => c && c.toLowerCase() !== 'all'),
    []
  );

  // Preselect first authorized school (or private learners mode if tutor only has private learners) when creating a new assessment
  useEffect(() => {
    if (!isCreatingNew) return;
    if (targetSchoolIds.length === 0 && targetStudentIds.length === 0) {
      if (assignedSchools.length > 0) {
        const firstSchool = assignedSchools[0];
        setRecipientMode('SCHOOL_CLASS');
        setTargetSchoolIds([firstSchool.id]);
      } else if (assignedPrivateStudents.length > 0) {
        setRecipientMode('PRIVATE_LEARNERS');
      }
    }
  }, [isCreatingNew, assignedSchools, assignedPrivateStudents, targetSchoolIds.length, targetStudentIds.length]);

  const selectedSchoolForSetup = useMemo(() => {
    if (recipientMode === 'PRIVATE_LEARNERS' || targetSchoolIds.length === 0) return null;
    return assignedSchools.find((s) => s.id === targetSchoolIds[0]) || null;
  }, [assignedSchools, recipientMode, targetSchoolIds]);

  const availableSchoolClassesForSetup = useMemo(() => {
    if (!selectedSchoolForSetup) return canonicalSelectableClasses;
    const rawPrograms = Array.isArray(selectedSchoolForSetup.programs)
      ? selectedSchoolForSetup.programs
      : Array.isArray(selectedSchoolForSetup.approvedPrograms)
      ? selectedSchoolForSetup.approvedPrograms
      : [];
    const coveredSet = new Set<string>();
    rawPrograms.forEach((rawProg: any, idx: number) => {
      const prog = normalizeSchoolProgrammeRecord(rawProg, idx);
      if (!isSchoolProgrammeActiveForTerm(prog)) return;
      prog.targetClasses.forEach((cls) => coveredSet.add(cls));
      expandCanonicalClassRangeString(prog.classRange).classes.forEach((cls) => coveredSet.add(cls));
    });
    if (coveredSet.size === 0) return canonicalSelectableClasses;
    return canonicalSelectableClasses.filter((cls) => coveredSet.has(cls));
  }, [selectedSchoolForSetup, canonicalSelectableClasses]);

  // Keep selected class valid for the selected school during new assessment setup
  useEffect(() => {
    if (!isCreatingNew || recipientMode === 'PRIVATE_LEARNERS') return;
    if (availableSchoolClassesForSetup.length === 0) return;
    const currentEffective =
      classIds.length > 0 ? classIds[0] : targetClass && targetClass.toLowerCase() !== 'all' ? targetClass : '';
    if (!currentEffective || !availableSchoolClassesForSetup.includes(currentEffective as any)) {
      const fallbackClass = availableSchoolClassesForSetup[0];
      setTargetClass(fallbackClass);
      setClassIds([fallbackClass]);
      setGradeTargetMode('SPECIFIC');
    } else if (classIds.length === 0) {
      setClassIds([currentEffective]);
      setGradeTargetMode('SPECIFIC');
    }
  }, [isCreatingNew, recipientMode, availableSchoolClassesForSetup, targetClass, classIds]);

  const effectiveTargetClasses = useMemo(() => {
    if (gradeTargetMode === 'ALL') return canonicalSelectableClasses;
    if (classIds.length > 0) return classIds;
    if (targetClass && targetClass.toLowerCase() !== 'all') return [targetClass];
    return [];
  }, [gradeTargetMode, classIds, targetClass, canonicalSelectableClasses]);

  // Coding Lab is universally available to all authenticated students (school & private/individual)
  const codingLabFormatEligibility = useMemo(() => {
    if (!CODING_LAB_CONFIG.enabled) {
      return {
        eligible: false,
        qualifyingProgrammes: [] as ReturnType<typeof normalizeSchoolProgrammeRecord>[],
        reason: 'Coding Lab is disabled by platform configuration.',
      };
    }
    return {
      eligible: true,
      qualifyingProgrammes: [] as ReturnType<typeof normalizeSchoolProgrammeRecord>[],
      reason: undefined,
    };
  }, []);

  // Reactive guard: only fall back if Coding Lab is globally disabled
  useEffect(() => {
    if (deliveryMode === 'CODING_LAB' && !codingLabFormatEligibility.eligible) {
      setDeliveryMode('NATIVE');
    }
  }, [deliveryMode, codingLabFormatEligibility.eligible]);

  // -------------------------------------------------------------
  // Questions State
  // -------------------------------------------------------------
  const [questions, setQuestions] = useState<NativeQuestionData[]>(() => {
    if (initialExam?.questions && Array.isArray(initialExam.questions) && initialExam.questions.length > 0) {
      return initialExam.questions.map((q: any) => ({
        id: q.id || makeId(),
        prompt: q.prompt || '',
        type: q.type || 'multiple_choice',
        points: Number(q.points ?? 2),
        required: q.required !== false,
        options: q.options || [
          { id: 'A', text: 'Option 1' },
          { id: 'B', text: 'Option 2' },
          { id: 'C', text: 'Option 3' },
          { id: 'D', text: 'Option 4' },
        ],
        correctOptionIds: q.correctOptionIds || ['A'],
        acceptedAnswers: q.acceptedAnswers || [],
        deliverableInstructions: q.deliverableInstructions || '',
      }));
    }
    return [
      {
        id: makeId(),
        prompt: '',
        type: 'multiple_choice',
        points: 2,
        required: true,
        options: [
          { id: 'A', text: 'Option 1' },
          { id: 'B', text: 'Option 2' },
          { id: 'C', text: 'Option 3' },
          { id: 'D', text: 'Option 4' },
        ],
        correctOptionIds: ['A'],
      },
    ];
  });
  const [assessmentLayout, setAssessmentLayout] = useState<AssessmentLayout>(() =>
    resolveAssessmentLayout(initialExam || null, questions)
  );
  const [activeQuestionId, setActiveQuestionId] = useState<string>(questions[0]?.id || '');
  const [showImportModal, setShowImportModal] = useState<boolean>(false);
  const resourcesSectionRef = useRef<HTMLDivElement | null>(null);
  const importTargetRef = useRef<{ sectionId: string; insertIndex?: number } | null>(null);
  const [previewViewMode, setPreviewViewMode] = useState<'all' | 'focused'>('focused');
  const [previewFocusedIdx, setPreviewFocusedIdx] = useState<number>(0);
  const [openSettingsGroups, setOpenSettingsGroups] = useState<{
    access: boolean;
    timing: boolean;
    randomization: boolean;
    grading: boolean;
  }>({
    access: true,
    timing: true,
    randomization: true,
    grading: true,
  });

  // -------------------------------------------------------------
  // Settings State
  // -------------------------------------------------------------
  const [makeQuiz, setMakeQuiz] = useState<boolean>(initialExam?.makeQuiz !== false);
  const [gradingMode, setGradingMode] = useState<'automatic' | 'manual'>(
    initialExam?.gradingMode || 'automatic'
  );
  const [releaseGradesPolicy, setReleaseGradesPolicy] = useState<'immediate' | 'manual'>(
    initialExam?.releaseGradesPolicy ||
      (initialExam?.gradingMode === 'manual' ? 'manual' : 'immediate')
  );
  const [showMissedQuestions, setShowMissedQuestions] = useState<boolean>(
    initialExam?.showMissedQuestions !== false
  );
  const [showCorrectAnswers, setShowCorrectAnswers] = useState<boolean>(
    initialExam?.showCorrectAnswers !== false
  );
  const [showPointValues, setShowPointValues] = useState<boolean>(
    initialExam?.showPointValues !== false
  );
  const [defaultPointValue, setDefaultPointValue] = useState<number>(
    Number(initialExam?.defaultPointValue || 2)
  );
  const [uniformMcqPointsEnabled, setUniformMcqPointsEnabled] = useState<boolean>(
    Boolean(initialExam?.uniformMcqPointsEnabled)
  );
  const [uniformMcqInput, setUniformMcqInput] = useState<string>(
    String(Number(initialExam?.defaultPointValue || 2))
  );
  const [uniformMcqFeedback, setUniformMcqFeedback] = useState<string>('');
  const isPasscodeMandatory = workType === 'TEST' || workType === 'EXAMINATION';
  const [hasPasscode, setHasPasscode] = useState<boolean>(
    workType === 'TEST' || workType === 'EXAMINATION'
      ? true
      : Boolean(initialExam?.hasPasscode ?? initialExam?.passcode)
  );
  const [passcode, setPasscode] = useState<string>(
    initialExam?.passcode || generateAccessCode()
  );
  const [hasTimeLimit, setHasTimeLimit] = useState<boolean>(
    initialExam?.hasTimeLimit !== undefined
      ? Boolean(initialExam.hasTimeLimit)
      : initialExam?.durationMinutes !== null &&
          initialExam?.durationMinutes !== undefined &&
          Number(initialExam?.durationMinutes) > 0
  );
  const [durationMinutes, setDurationMinutes] = useState<number>(
    Number(initialExam?.durationMinutes) > 0
      ? Number(initialExam.durationMinutes)
      : workType === 'TEST'
      ? 20
      : workType === 'ACTIVITY'
      ? 15
      : 30
  );
  const [activationMode, setActivationMode] = useState<'now' | 'scheduled'>(
    initialExam?.status === 'scheduled' ||
      (initialExam?.availableFrom && new Date(initialExam.availableFrom).getTime() > Date.now())
      ? 'scheduled'
      : 'now'
  );
  const [availableFrom, setAvailableFrom] = useState<string>(initialExam?.availableFrom || '');
  const [availableUntil, setAvailableUntil] = useState<string>(initialExam?.availableUntil || '');
  const [dueDate, setDueDate] = useState<string>(initialExam?.dueDate || '');
  const [deliverables, setDeliverables] = useState<string>(initialExam?.deliverables || '');
  const [learningResources, setLearningResources] = useState<
    Array<{ id: string; title: string; instructions: string; url: string; youtubeUrl: string }>
  >(() => {
    if (Array.isArray(initialExam?.learningResources) && initialExam.learningResources.length > 0) {
      return initialExam.learningResources.map((r: any) => ({
        id: r.id || makeId(),
        title: String(r.title || ''),
        instructions: String(r.instructions || ''),
        url: String(r.url || ''),
        youtubeUrl: String(r.youtubeUrl || ''),
      }));
    }
    const legacyUrl = String(initialExam?.resourceUrl || '').trim();
    const legacyVideo = String(
      initialExam?.videoUrl || initialExam?.learningVideoUrl || ''
    ).trim();
    const legacyTitle = String(initialExam?.resourceTitle || '').trim();
    if (legacyUrl || legacyVideo || legacyTitle) {
      return [
        {
          id: makeId(),
          title: legacyTitle || 'Reference Learning Material',
          instructions: '',
          url: legacyUrl,
          youtubeUrl: legacyVideo,
        },
      ];
    }
    return [];
  });
  const [limitOneAttempt, setLimitOneAttempt] = useState<boolean>(
    initialExam?.limitOneAttempt !== false
  );
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(
    Boolean(initialExam?.shuffleQuestions)
  );
  const [shuffleOptions, setShuffleOptions] = useState<boolean>(
    Boolean(initialExam?.shuffleOptions)
  );
  const [confirmationMessage, setConfirmationMessage] = useState<string>(
    initialExam?.confirmationMessage || 'Your response has been recorded. Good job!'
  );

  // Enforce mandatory passcode whenever workType is TEST or EXAMINATION
  useEffect(() => {
    if (workType === 'TEST' || workType === 'EXAMINATION') {
      setHasPasscode(true);
      setPasscode((prev) => (prev && prev.trim() ? prev.trim().toUpperCase() : generateAccessCode()));
    }
  }, [workType]);

  // Load canonical programme hierarchy for dynamic recipient-based Program & Subject selection
  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  useEffect(() => {
    let active = true;
    fetchAllProgramsMap()
      .then((map) => {
        if (active) setProgramsMap(map);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Dynamically resolve enrolled programs for currently selected recipients
  const recipientEnrolledPrograms = useMemo(() => {
    const selectedSchools = assignedSchools.filter((s) => targetSchoolIds.includes(s.id));
    const allStudents = [...assignedPrivateStudents, ...assignedSchoolStudents];
    const selectedStudents = allStudents.filter((st) => targetStudentIds.includes(st.id));
    return resolveRecipientEnrolledPrograms(programsMap, {
      schools: selectedSchools,
      students: selectedStudents,
    });
  }, [
    programsMap,
    assignedSchools,
    assignedPrivateStudents,
    assignedSchoolStudents,
    targetSchoolIds,
    targetStudentIds,
  ]);

  // Dynamically resolve child Subjects / Sub-Programmes / Modules for the selected Program
  const availableProgramSubjects = useMemo(() => {
    return resolveProgramSubjectsAndModules(programId || programTitle, programsMap);
  }, [programId, programTitle, programsMap]);

  // Ensure selected Program stays aligned with recipient's enrolled programs when recipients change
  useEffect(() => {
    if (recipientEnrolledPrograms.length === 0) return;
    const normId = programId.trim().toLowerCase();
    const normTitle = programTitle.trim().toLowerCase();
    const matchesCurrent = recipientEnrolledPrograms.some(
      (p) => p.id.toLowerCase() === normId || p.title.toLowerCase() === normTitle
    );
    if (!matchesCurrent) {
      const first = recipientEnrolledPrograms[0];
      setProgramId(first.id);
      setProgramTitle(first.title);
      setProgramBreadcrumbs(first.title);
      setPrimaryCategory(first.title);
    }
  }, [recipientEnrolledPrograms]);

  // Ensure Subject defaults to a valid subject belonging to the selected Program if empty
  useEffect(() => {
    if (availableProgramSubjects.length === 0) return;
    const normSub = subject.trim().toLowerCase();
    const matchesSub = availableProgramSubjects.some(
      (s) => s.title.toLowerCase() === normSub
    );
    if (!normSub || (!matchesSub && isCreatingNew)) {
      setSubject(availableProgramSubjects[0].title);
    }
  }, [availableProgramSubjects, isCreatingNew]);

  // -------------------------------------------------------------
  // Responses Tab State
  // -------------------------------------------------------------
  const [responsesSubTab, setResponsesSubTab] = useState<'live' | 'summary' | 'question' | 'individual'>('live');
  const [selectedAttemptId, setSelectedAttemptId] = useState<string>('');
  const [selectedQuestionIndex, setSelectedQuestionIndex] = useState<number>(0);
  const [manualScoresByAttempt, setManualScoresByAttempt] = useState<Record<string, Record<string, number>>>({});
  const [manualTotalScoreByAttempt, setManualTotalScoreByAttempt] = useState<Record<string, string>>({});
  const [tutorRemarksByAttempt, setTutorRemarksByAttempt] = useState<Record<string, string>>({});
  const [releasingResultId, setReleasingResultId] = useState<string | null>(null);
  const [bulkReleasingResults, setBulkReleasingResults] = useState<boolean>(false);
  const [savingGradeId, setSavingGradeId] = useState<string | null>(null);

  const titleFieldRef = useRef<HTMLTextAreaElement | null>(null);
  const syncTitleFieldHeight = useCallback(() => {
    const el = titleFieldRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    syncTitleFieldHeight();
  }, [title, activeTab, syncTitleFieldHeight]);

  useLayoutEffect(() => {
    const el = titleFieldRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => syncTitleFieldHeight());
    obs.observe(el);
    return () => obs.disconnect();
  }, [syncTitleFieldHeight]);

  // Mark form as dirty when edits occur
  const markDirty = () => {
    if (!isDirty) setIsDirty(true);
  };

  // Total possible score computed from questions or Coding Lab configuration
  const totalMarks = useMemo(() => {
    if (deliveryMode === 'EXTERNAL_LINK') return initialExam?.maxScore || 100;
    if (deliveryMode === 'CODING_LAB') {
      if (codingLabEngineVersion === 'game-v2') {
        const rubricTotal = (codingLabGameConfig.rubricCriteria || []).reduce(
          (sum, c) => sum + (Number(c.marks) || 0),
          0
        );
        const manualPart = Number(codingLabGameConfig.manualRubricMaxMarks || 0);
        return Math.max(codingLabMaxScore || 0, rubricTotal + manualPart, 1);
      }
      const rubricTotal = (codingLabConfig.rubricCriteria || []).reduce(
        (sum, c) => sum + (Number(c.marks) || 0),
        0
      );
      const manualPart = Number(codingLabConfig.manualRubricMaxMarks || 0);
      return Math.max(codingLabMaxScore || 0, rubricTotal + manualPart, 1);
    }
    return questions.reduce((acc, q) => acc + (Number(q.points) || 0), 0);
  }, [questions, deliveryMode, initialExam, codingLabEngineVersion, codingLabGameConfig, codingLabConfig, codingLabMaxScore]);

  // Recipient names summary
  const recipientSummary = useMemo(() => {
    const schoolNames = assignedSchools
      .filter((s) => targetSchoolIds.includes(s.id))
      .map((s) => s.name);
    const allKnownStudents = [...assignedPrivateStudents, ...assignedSchoolStudents];
    const studentMap = new Map<string, string>();
    allKnownStudents.forEach((st) => {
      if (st?.id && targetStudentIds.includes(st.id)) {
        studentMap.set(st.id, st.fullName || st.name || 'Student');
      }
    });
    const studentNames = Array.from(studentMap.values());

    return {
      schools: schoolNames,
      students: studentNames,
      totalCount: schoolNames.length + studentNames.length,
      label:
        schoolNames.length > 0 && studentNames.length > 0
          ? `${schoolNames.length} School(s) & ${studentNames.length} Student(s)`
          : schoolNames.length > 0
          ? `${schoolNames.length} School(s)`
          : studentNames.length > 0
          ? `${studentNames.length} Student(s)`
          : 'None Selected',
    };
  }, [assignedSchools, assignedPrivateStudents, assignedSchoolStudents, targetSchoolIds, targetStudentIds]);

  // Proctor Metrics for Responses Tab
  const proctorMetrics = useMemo(() => {
    const now = Date.now();
    let onlineActiveCount = 0;
    let offlineInProgressCount = 0;
    let submittedCompletedCount = 0;

    examAttempts.forEach((at) => {
      let heartbeatTime = 0;
      if (at.lastHeartbeat?.toMillis) heartbeatTime = at.lastHeartbeat.toMillis();
      else if (typeof at.lastHeartbeat === 'string') heartbeatTime = new Date(at.lastHeartbeat).getTime();

      const isHeartbeatFresh = heartbeatTime > 0 && now - heartbeatTime < 150000;
      if (at.status === 'in_progress') {
        if (at.isOnline !== false && isHeartbeatFresh) {
          onlineActiveCount++;
        } else {
          offlineInProgressCount++;
        }
      } else if (['submitted', 'completed', 'graded', 'expired'].includes(at.status)) {
        submittedCompletedCount++;
      }
    });

    const totalEligible = Math.max(
      examAttempts.length,
      recipientSummary.students.length || (targetSchoolIds.length > 0 ? 25 : 0)
    );
    const notStartedCount = Math.max(0, totalEligible - (onlineActiveCount + offlineInProgressCount + submittedCompletedCount));

    return {
      onlineActiveCount,
      offlineInProgressCount,
      submittedCompletedCount,
      notStartedCount,
      totalEligible,
    };
  }, [examAttempts, recipientSummary, targetSchoolIds]);

  // Summary Insights for Responses Tab
  const summaryInsights = useMemo(() => {
    const scoredAttempts = examAttempts.filter(
      (at) => ['submitted', 'completed', 'graded', 'expired'].includes(at.status) && at.score !== undefined
    );
    if (!scoredAttempts.length) {
      return {
        avgScore: 0,
        medianScore: 0,
        rangeMin: 0,
        rangeMax: 0,
        distribution: [] as Array<{ points: number; count: number }>,
        frequentlyMissed: [] as Array<{ prompt: string; correctRate: number }>,
      };
    }

    const scores = scoredAttempts.map((at) => Number(at.score || 0)).sort((a, b) => a - b);
    const sum = scores.reduce((acc, s) => acc + s, 0);
    const avgScore = Number((sum / scores.length).toFixed(1));
    const medianScore = scores[Math.floor(scores.length / 2)] || 0;
    const rangeMin = scores[0];
    const rangeMax = scores[scores.length - 1];

    // Distribution
    const distMap: Record<number, number> = {};
    scores.forEach((sc) => {
      const rounded = Math.round(sc);
      distMap[rounded] = (distMap[rounded] || 0) + 1;
    });
    const distribution = Object.entries(distMap).map(([pts, count]) => ({
      points: Number(pts),
      count,
    }));

    // Frequently Missed Questions
    const missedList: Array<{ prompt: string; correctRate: number }> = [];
    questions.forEach((q) => {
      if (q.type === 'multiple_choice' && q.correctOptionIds && q.correctOptionIds.length > 0) {
        let correctCount = 0;
        let attemptCount = 0;
        scoredAttempts.forEach((at) => {
          const ans = at.answers?.[q.id];
          if (ans !== undefined) {
            attemptCount++;
            if (Array.isArray(ans) ? ans.some((a) => q.correctOptionIds?.includes(a)) : (q.correctOptionIds ? q.correctOptionIds.includes(ans) : false)) {
              correctCount++;
            }
          }
        });
        if (attemptCount > 0) {
          const rate = Math.round((correctCount / attemptCount) * 100);
          if (rate < 60) {
            missedList.push({ prompt: q.prompt || 'Untitled Question', correctRate: rate });
          }
        }
      }
    });

    return {
      avgScore,
      medianScore,
      rangeMin,
      rangeMax,
      distribution,
      frequentlyMissed: missedList,
    };
  }, [examAttempts, questions]);

  // Question Management Callbacks
  const createBlankQuestion = (): NativeQuestionData => ({
    id: makeId(),
    prompt: '',
    type: 'multiple_choice',
    points: defaultPointValue,
    required: true,
    options: [
      { id: 'A', text: 'Option 1' },
      { id: 'B', text: 'Option 2' },
      { id: 'C', text: 'Option 3' },
      { id: 'D', text: 'Option 4' },
    ],
    correctOptionIds: ['A'],
  });

  const handleLayoutAndQuestionsChange = (
    nextLayout: AssessmentLayout,
    nextQuestions: NativeQuestionData[]
  ) => {
    markDirty();
    setAssessmentLayout(nextLayout);
    setQuestions(nextQuestions);
  };

  const handleAddResource = () => {
    setLearningResources((prev) => [
      ...prev,
      {
        id: makeId(),
        title: '',
        instructions: '',
        url: '',
        youtubeUrl: '',
      },
    ]);
    markDirty();
    window.requestAnimationFrame(() => {
      resourcesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleOpenImportModal = (target?: { sectionId: string; insertIndex?: number }) => {
    importTargetRef.current = target || null;
    setShowImportModal(true);
  };

  const handleUpdateQuestionById = (questionId: string, updatedQ: NativeQuestionData) => {
    markDirty();
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== questionId) return q;
        if (uniformMcqPointsEnabled && isMcqQuestion(updatedQ) && !isMcqQuestion(q)) {
          return { ...updatedQ, points: defaultPointValue };
        }
        return updatedQ;
      })
    );
  };

  const handleDuplicateQuestionInLayout = (
    questionId: string,
    sectionId: string,
    comprehensionId?: string
  ) => {
    const sourceIdx = questions.findIndex((q) => q.id === questionId);
    if (sourceIdx === -1) return;
    markDirty();
    const source = questions[sourceIdx];
    const duplicated: NativeQuestionData = {
      ...source,
      id: makeId(),
      prompt: source.prompt ? `${source.prompt} (Copy)` : 'Copy of Question',
      options: source.options ? source.options.map((opt) => ({ ...opt, id: opt.id })) : undefined,
    };
    const nextQuestions = [...questions];
    nextQuestions.splice(sourceIdx + 1, 0, duplicated);

    const nextLayout: AssessmentLayout = {
      ...assessmentLayout,
      sections: assessmentLayout.sections.map((sec) => {
        if (sec.id !== sectionId) return sec;
        if (comprehensionId) {
          return {
            ...sec,
            items: sec.items.map((it) => {
              if (it.kind !== 'comprehension' || it.id !== comprehensionId) return it;
              const idx = it.questionIds.indexOf(questionId);
              const nextIds = [...it.questionIds];
              nextIds.splice(idx >= 0 ? idx + 1 : nextIds.length, 0, duplicated.id);
              return { ...it, questionIds: nextIds };
            }),
          };
        }
        const idx = sec.items.findIndex(
          (it) => it.kind === 'question' && it.questionId === questionId
        );
        const nextItems = [...sec.items];
        nextItems.splice(idx >= 0 ? idx + 1 : nextItems.length, 0, {
          id: `qref-${makeId().slice(0, 8)}`,
          kind: 'question',
          questionId: duplicated.id,
        });
        return { ...sec, items: nextItems };
      }),
    };

    setQuestions(nextQuestions);
    setAssessmentLayout(nextLayout);
    setActiveQuestionId(duplicated.id);
  };

  const handleDeleteQuestionById = (questionId: string) => {
    if (questions.length <= 1) {
      setSaveErrorMessage('An assessment must have at least one question.');
      setTimeout(() => setSaveErrorMessage(''), 4000);
      return;
    }
    markDirty();
    const idx = questions.findIndex((q) => q.id === questionId);
    const updatedQuestions = questions.filter((q) => q.id !== questionId);
    const nextLayout: AssessmentLayout = {
      ...assessmentLayout,
      sections: assessmentLayout.sections.map((sec) => ({
        ...sec,
        items: sec.items
          .map((it) => {
            if (it.kind === 'question' && it.questionId === questionId) return null;
            if (it.kind === 'comprehension') {
              return {
                ...it,
                questionIds: it.questionIds.filter((qid) => qid !== questionId),
              };
            }
            return it;
          })
          .filter(Boolean) as AssessmentLayout['sections'][number]['items'],
      })),
    };
    setQuestions(updatedQuestions);
    setAssessmentLayout(nextLayout);
    if (activeQuestionId === questionId) {
      setActiveQuestionId(updatedQuestions[Math.max(0, idx - 1)]?.id || '');
    }
  };

  const mcqCount = useMemo(
    () => questions.filter((q) => isMcqQuestion(q)).length,
    [questions]
  );

  const parseValidPointValue = (raw: string | number): number | null => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.min(100, Math.max(0.5, parsed));
  };

  const applyUniformMcqPoints = (explicitValue?: number) => {
    const parsed =
      explicitValue !== undefined
        ? parseValidPointValue(explicitValue)
        : parseValidPointValue(uniformMcqInput);
    const normalized = parsed ?? Math.min(100, Math.max(0.5, defaultPointValue || 1));
    setDefaultPointValue(normalized);
    setUniformMcqInput(String(normalized));
    setQuestions((prev) =>
      prev.map((q) => (isMcqQuestion(q) ? { ...q, points: normalized } : q))
    );
    markDirty();
    const unitLabel = normalized === 1 ? 'pt' : 'pts';
    setUniformMcqFeedback(
      mcqCount > 0
        ? `Updated all ${mcqCount} MCQ question${mcqCount === 1 ? '' : 's'} to ${normalized} ${unitLabel} each.`
        : `Uniform MCQ value set to ${normalized} ${unitLabel} for new MCQs.`
    );
    setTimeout(() => setUniformMcqFeedback(''), 4000);
  };

  const handleUniformMcqInputChange = (raw: string) => {
    setUniformMcqInput(raw);
    const parsed = parseValidPointValue(raw);
    if (parsed !== null) {
      setDefaultPointValue(parsed);
      if (uniformMcqPointsEnabled) {
        setQuestions((prev) =>
          prev.map((q) => (isMcqQuestion(q) ? { ...q, points: parsed } : q))
        );
      }
      markDirty();
    }
  };

  const handleToggleUniformMcq = (enabled: boolean) => {
    setUniformMcqPointsEnabled(enabled);
    if (enabled) {
      applyUniformMcqPoints();
    } else {
      markDirty();
    }
  };

  const handleImportBatchQuestions = (importedList: any[]) => {
    markDirty();
    const target = importTargetRef.current;
    importTargetRef.current = null;

    const formatted: NativeQuestionData[] = importedList.map((item) => {
      const resolvedType = item.type || 'multiple_choice';
      const itemIsMcq = isMcqQuestion({ type: resolvedType });
      return {
        id: item.id || makeId(),
        prompt: item.prompt || '',
        type: resolvedType,
        points:
          uniformMcqPointsEnabled && itemIsMcq
            ? defaultPointValue
            : Number(item.points || defaultPointValue),
        required: item.required !== false,
        options: item.options || [
          { id: 'A', text: 'Option A' },
          { id: 'B', text: 'Option B' },
        ],
        correctOptionIds: item.correctOptionIds || ['A'],
        acceptedAnswers: item.acceptedAnswers || [],
        deliverableInstructions: item.deliverableInstructions || '',
      };
    });

    const sections =
      assessmentLayout.sections.length > 0
        ? assessmentLayout.sections.map((s) => ({ ...s, items: [...s.items] }))
        : [{ id: 'sec-1', title: 'Section 1', description: '', items: [] }];

    const targetIdx = target
      ? sections.findIndex((s) => s.id === target.sectionId)
      : sections.length - 1;
    const resolvedSection = sections[targetIdx >= 0 ? targetIdx : sections.length - 1];
    const newRefs = formatted.map((q) => ({
      id: `qref-${makeId().slice(0, 8)}`,
      kind: 'question' as const,
      questionId: q.id,
    }));

    if (
      target?.insertIndex !== undefined &&
      target.insertIndex >= 0 &&
      target.insertIndex <= resolvedSection.items.length
    ) {
      resolvedSection.items.splice(target.insertIndex, 0, ...newRefs);
    } else {
      resolvedSection.items.push(...newRefs);
    }

    const nextLayout: AssessmentLayout = { version: 1, sections };
    const combinedQuestions = [...questions, ...formatted];
    const qMap = new Map<string, NativeQuestionData>();
    combinedQuestions.forEach((q) => qMap.set(q.id, q));
    const ordered: NativeQuestionData[] = [];
    const seen = new Set<string>();
    nextLayout.sections.forEach((sec) => {
      sec.items.forEach((it) => {
        if (it.kind === 'question') {
          const found = qMap.get(it.questionId);
          if (found && !seen.has(found.id)) {
            seen.add(found.id);
            ordered.push(found);
          }
        } else if (it.kind === 'comprehension') {
          it.questionIds.forEach((qid) => {
            const found = qMap.get(qid);
            if (found && !seen.has(found.id)) {
              seen.add(found.id);
              ordered.push(found);
            }
          });
        }
      });
    });
    combinedQuestions.forEach((q) => {
      if (!seen.has(q.id)) ordered.push(q);
    });

    setQuestions(ordered);
    setAssessmentLayout(nextLayout);
    if (formatted[0]?.id) {
      setActiveQuestionId(formatted[0].id);
    }
    setShowImportModal(false);
    setSaveBannerMessage(`Imported ${formatted.length} question(s) successfully.`);
    setTimeout(() => setSaveBannerMessage(''), 4000);
  };

  // Save / Publish Pipeline
  const handleSaveWorkspace = async (
    targetStatus?: 'draft' | 'active' | 'scheduled' | 'completed' | 'archived'
  ) => {
    setSaveErrorMessage('');
    if (!title.trim()) {
      setSaveErrorMessage('Please enter an assessment title before saving.');
      setActiveTab('questions');
      return;
    }

    if (deliveryMode === 'EXTERNAL_LINK') {
      const urlCheck = validateExternalExamUrl(externalUrl);
      if (!urlCheck.valid) {
        setSaveErrorMessage(urlCheck.error || 'Please enter a valid external assessment link.');
        setActiveTab('questions');
        return;
      }
    }

    if (deliveryMode === 'CODING_LAB' && (targetStatus || status) !== 'draft') {
      if (codingLabEngineVersion === 'game-v2') {
        if (!codingLabGameConfig.challengeSnapshot) {
          setSaveErrorMessage('Please select a 3D Coding Lab mission before publishing.');
          setActiveTab('questions');
          return;
        }
        if (
          codingLabGameConfig.gradingMethod === 'automatic' &&
          (!Array.isArray(codingLabGameConfig.rubricCriteria) ||
            codingLabGameConfig.rubricCriteria.length === 0)
        ) {
          setSaveErrorMessage(
            'Automatic Coding Lab grading requires at least one execution rubric criterion before publishing.'
          );
          setActiveTab('questions');
          return;
        }
      } else if (
        codingLabConfig.gradingMethod === 'automatic' &&
        (!Array.isArray(codingLabConfig.rubricCriteria) || codingLabConfig.rubricCriteria.length === 0)
      ) {
        setSaveErrorMessage(
          'Automatic Coding Lab grading requires at least one structural rubric criterion before publishing.'
        );
        setActiveTab('questions');
        return;
      }
    }

    if (targetSchoolIds.length === 0 && targetStudentIds.length === 0) {
      setSaveErrorMessage('Please assign at least one recipient school or private learner.');
      setShowRecipientModal(true);
      return;
    }

    // Determine effective status based on targetStatus and activationMode
    let resolvedStatus: 'draft' | 'active' | 'scheduled' | 'completed' | 'archived' =
      targetStatus || status;
    if (targetStatus === 'active' && activationMode === 'scheduled') {
      resolvedStatus = 'scheduled';
    }
    if (resolvedStatus === 'scheduled') {
      if (!availableFrom) {
        setSaveErrorMessage(
          'Please select a future activation date & time ("Available From") to schedule this assessment.'
        );
        setOpenSettingsGroups((prev) => ({ ...prev, access: true }));
        setActiveTab('settings');
        return;
      }
      const scheduledTime = new Date(availableFrom).getTime();
      if (!Number.isFinite(scheduledTime) || scheduledTime <= Date.now()) {
        setSaveErrorMessage(
          'Scheduled activation date & time must be in the future, or switch Activation Mode to "Activate Now".'
        );
        setOpenSettingsGroups((prev) => ({ ...prev, access: true }));
        setActiveTab('settings');
        return;
      }
    }

    const effectiveHasPasscode = isPasscodeMandatory || hasPasscode;
    const effectivePasscode = effectiveHasPasscode
      ? passcode.trim().toUpperCase() || generateAccessCode()
      : '';
    if (effectiveHasPasscode && effectivePasscode !== passcode) {
      setPasscode(effectivePasscode);
    }

    const cleanedResources = learningResources
      .map((r) => ({
        id: r.id || makeId(),
        title: r.title.trim() || 'Learning Resource',
        instructions: r.instructions.trim(),
        url: r.url.trim(),
        youtubeUrl: r.youtubeUrl.trim(),
      }))
      .filter((r) => r.url || r.youtubeUrl || r.instructions);
    const primaryResource = cleanedResources[0];

    setIsSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        instructions: description.trim(),
        deliverables: deliverables.trim(),
        subject: subject.trim(),
        subProgramName: subject.trim(),
        programTitle: programTitle.trim(),
        programName: programTitle.trim(),
        programId: programId.trim(),
        programPath: programBreadcrumbs.trim(),
        programBreadcrumbs: programBreadcrumbs.trim(),
        primaryCategory: primaryCategory.trim(),
        workType,
        deliveryMode,
        externalUrl: deliveryMode === 'EXTERNAL_LINK' ? externalUrl.trim() : '',
        resourceTitle: primaryResource?.title || '',
        resourceUrl: primaryResource?.url || primaryResource?.youtubeUrl || '',
        videoUrl: primaryResource?.youtubeUrl || '',
        learningVideoUrl: primaryResource?.youtubeUrl || '',
        learningResources: cleanedResources,
        status: resolvedStatus,
        targetClass:
          gradeTargetMode === 'ALL'
            ? 'all'
            : classIds.length > 0
            ? classIds[0]
            : targetClass,
        classIds:
          gradeTargetMode === 'ALL'
            ? []
            : classIds.length > 0
            ? classIds
            : targetClass && targetClass.toLowerCase() !== 'all'
            ? [targetClass]
            : [],
        gradeTargetMode,
        gradeRange: gradeTargetMode === 'RANGE' ? gradeRange : null,
        targetProgramIds,
        targetProgramTitles,
        excludedStudentIds,
        recipientMode,
        targetSchoolIds,
        targetStudentIds,
        questions: deliveryMode === 'NATIVE' ? questions : [],
        assessmentLayout: deliveryMode === 'NATIVE' ? assessmentLayout : null,
        ...(deliveryMode === 'CODING_LAB'
          ? codingLabEngineVersion === 'game-v2'
            ? {
                engineVersion: 'game-v2',
                codingLabGameConfig,
                schoolProgramId: programId.trim(),
              }
            : {
                engineVersion: 'scratch-v1',
                codingLabConfig,
                schoolProgramId: programId.trim(),
              }
          : {}),
        // Settings
        makeQuiz,
        gradingMode:
          deliveryMode === 'CODING_LAB'
            ? (codingLabEngineVersion === 'game-v2'
                ? codingLabGameConfig.gradingMethod
                : codingLabConfig.gradingMethod) === 'automatic'
              ? 'automatic'
              : 'manual'
            : gradingMode,
        releaseGradesPolicy:
          deliveryMode === 'CODING_LAB'
            ? (codingLabEngineVersion === 'game-v2'
                ? codingLabGameConfig.gradingMethod
                : codingLabConfig.gradingMethod) === 'automatic'
              ? releaseGradesPolicy
              : 'manual'
            : gradingMode === 'automatic'
            ? releaseGradesPolicy
            : 'manual',
        showMissedQuestions,
        showCorrectAnswers,
        showPointValues,
        defaultPointValue,
        uniformMcqPointsEnabled,
        hasPasscode: effectiveHasPasscode,
        passcode: effectivePasscode,
        hasTimeLimit,
        durationMinutes: hasTimeLimit ? Math.max(1, Number(durationMinutes) || 30) : null,
        availableFrom:
          resolvedStatus === 'scheduled'
            ? availableFrom || null
            : activationMode === 'now'
            ? null
            : availableFrom || null,
        availableUntil: availableUntil || null,
        dueDate: dueDate || null,
        limitOneAttempt: Boolean(limitOneAttempt),
        maxAttempts: limitOneAttempt ? 1 : 10,
        shuffleQuestions,
        shuffleOptions,
        confirmationMessage: confirmationMessage.trim(),
        maxScore: totalMarks,
      };

      const saveResult = await onSaveAssessment(payload);
      const recalculatedCount = Number(
        saveResult && typeof saveResult === 'object' ? saveResult.recalculatedCount || 0 : 0
      );
      const recalcSentence =
        recalculatedCount > 0
          ? ` Automatically updated scores for ${recalculatedCount} existing student submission${
              recalculatedCount === 1 ? '' : 's'
            }.`
          : '';
      const wasAlreadyActive = status === 'active';
      setStatus(resolvedStatus);
      setIsDirty(false);
      if (resolvedStatus === 'active') {
        const heading = wasAlreadyActive
          ? 'Assessment updated successfully.'
          : 'Successfully published assessment.';
        setPublishPopup({
          title: heading,
          subtitle: wasAlreadyActive
            ? `Your changes to "${title.trim()}" have been saved.${recalcSentence} You will remain on this assessment until you choose to close it.`
            : `"${title.trim()}" is now live for assigned students.${recalcSentence} You will remain on this assessment until you choose to close it.`,
          status: 'active',
        });
        setSaveBannerMessage(`${heading}${recalcSentence}`);
      } else if (resolvedStatus === 'scheduled') {
        setPublishPopup({
          title: 'Successfully scheduled assessment.',
          subtitle: `"${title.trim()}" will automatically activate on ${new Date(
            availableFrom
          ).toLocaleString()}.${recalcSentence} You will remain on this assessment until you choose to close it.`,
          status: 'scheduled',
        });
        setSaveBannerMessage(
          `Assessment scheduled for ${new Date(availableFrom).toLocaleString()}.${recalcSentence}`
        );
      } else if (resolvedStatus === 'completed' || resolvedStatus === 'archived') {
        const closedLabel = resolvedStatus === 'completed' ? 'Closed (Inactive)' : 'Archived';
        setPublishPopup({
          title: 'Assessment updated successfully.',
          subtitle: `Your updates to "${title.trim()}" were saved while keeping the assessment ${closedLabel}.${recalcSentence}`,
          status: resolvedStatus,
        });
        setSaveBannerMessage(`Assessment updated (${closedLabel}).${recalcSentence}`);
      } else {
        setSaveBannerMessage(`Assessment draft saved successfully.${recalcSentence}`);
      }
      setTimeout(() => setSaveBannerMessage(''), 6000);
    } catch (err) {
      setSaveErrorMessage(err instanceof Error ? err.message : 'Failed to save assessment.');
    } finally {
      setIsSaving(false);
    }
  };

  // Warn before leaving if dirty
  const handleBackSafe = () => {
    if (isDirty) {
      if (window.confirm('You have unsaved changes in this assessment. Return to Overview anyway?')) {
        onBackToOverview();
      }
    } else {
      onBackToOverview();
    }
  };

  return (
    <div className="assessment-workspace min-h-screen min-w-0 w-full bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* ============================================================== */}
      {/* STAGE 1-5 INITIAL SETUP MODAL (Only when creating brand new)   */}
      {/* Step 1: Select School -> Step 2: Select Class ->               */}
      {/* Step 3: Select Assessment Type -> Step 4: Select Format ->     */}
      {/* Step 5: Configure and Publish                                  */}
      {/* ============================================================== */}
      {showInitialSetupModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white dark:bg-[#121620] border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-900/50">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#B91C1C] dark:text-red-400 tabular-nums">
                  Step {setupStep} of 5
                </span>
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  {setupStep === 1
                    ? 'Step 1 — Select School'
                    : setupStep === 2
                    ? 'Step 2 — Select Class'
                    : setupStep === 3
                    ? 'Step 3 — Select Assessment Type'
                    : setupStep === 4
                    ? 'Step 4 — Select Assessment Format'
                    : 'Step 5 — Configure and Publish'}
                </h3>
              </div>
              <button
                type="button"
                onClick={onBackToOverview}
                className="text-slate-400 hover:text-slate-600 p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
              {/* STEP 1: Select School */}
              {setupStep === 1 && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 mb-2">
                    Select the partner school for which you are creating this assessment. Only schools assigned to your account are shown:
                  </p>

                  {assignedSchools.length === 0 && assignedPrivateStudents.length === 0 ? (
                    <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                      <School size={28} className="mx-auto text-slate-400" />
                      <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        No assigned partner schools found
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Please contact the platform administrator to be assigned to a school or learner cohort.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {assignedSchools.map((sch) => {
                        const isSelected =
                          recipientMode !== 'PRIVATE_LEARNERS' && targetSchoolIds.includes(sch.id);
                        const activeProgs = (
                          Array.isArray(sch.programs) ? sch.programs : []
                        )
                          .map((p: any, idx: number) => normalizeSchoolProgrammeRecord(p, idx))
                          .filter((p) => isSchoolProgrammeActiveForTerm(p));

                        return (
                          <label
                            key={sch.id}
                            onClick={() => {
                              setRecipientMode('SCHOOL_CLASS');
                              setTargetSchoolIds([sch.id]);
                              setTargetStudentIds([]);
                            }}
                            className={`p-4 rounded-2xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                              isSelected
                                ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                            }`}
                          >
                            <input
                              type="radio"
                              name="initSelectSchool"
                              checked={isSelected}
                              onChange={() => {
                                setRecipientMode('SCHOOL_CLASS');
                                setTargetSchoolIds([sch.id]);
                                setTargetStudentIds([]);
                              }}
                              className="mt-1 w-4 h-4 accent-[#B91C1C]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                                  <School size={15} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                                  {sch.name}
                                </span>
                                {CODING_LAB_CONFIG.enabled && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                    <Code2 size={11} /> 3D Coding Lab Ready
                                  </span>
                                )}
                              </div>
                              {activeProgs.length > 0 ? (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {activeProgs.map((prog) => (
                                    <span
                                      key={prog.id}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300"
                                    >
                                      {prog.name}
                                      {prog.classRange ? ` (${prog.classRange})` : ''}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-500 mt-0.5 block">
                                  Authorized Partner School
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}

                      {assignedPrivateStudents.length > 0 && (
                        <label
                          onClick={() => {
                            setRecipientMode('PRIVATE_LEARNERS');
                            setTargetSchoolIds([]);
                          }}
                          className={`p-4 rounded-2xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                            recipientMode === 'PRIVATE_LEARNERS'
                              ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                          }`}
                        >
                          <input
                            type="radio"
                            name="initSelectSchool"
                            checked={recipientMode === 'PRIVATE_LEARNERS'}
                            onChange={() => {
                              setRecipientMode('PRIVATE_LEARNERS');
                              setTargetSchoolIds([]);
                            }}
                            className="mt-1 w-4 h-4 accent-[#B91C1C]"
                          />
                          <div className="min-w-0 flex-1">
                            <span className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Users size={15} className="text-slate-600 dark:text-slate-300 shrink-0" />
                              Private / Individual Learners ({assignedPrivateStudents.length})
                            </span>
                            <span className="text-xs text-slate-500 mt-0.5 block">
                              Create a Native, 3D Coding Lab, or External Link assessment for assigned private learners.
                            </span>
                          </div>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 2: Select Class */}
              {setupStep === 2 && (
                <div className="space-y-4">
                  {recipientMode === 'PRIVATE_LEARNERS' ? (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-500">
                        Select the private learner(s) who will receive this assessment:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                        {assignedPrivateStudents.map((st) => {
                          const checked = targetStudentIds.includes(st.id);
                          return (
                            <label
                              key={st.id}
                              className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer text-xs transition-all ${
                                checked
                                  ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100 dark:bg-slate-800 font-bold'
                                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setTargetStudentIds((prev) =>
                                    prev.includes(st.id)
                                      ? prev.filter((id) => id !== st.id)
                                      : [...prev, st.id]
                                  );
                                }}
                                className="w-4 h-4 accent-[#B91C1C]"
                              />
                              <div className="min-w-0 flex-1">
                                <span className="block truncate text-slate-900 dark:text-white">
                                  {st.fullName || st.name}
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  {st.class || st.className || 'Private Learner'}
                                </span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-slate-500">
                          Select the target class/grade at{' '}
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {selectedSchoolForSetup?.name || 'the selected school'}
                          </span>
                          :
                        </p>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
                        {availableSchoolClassesForSetup.map((cls) => {
                          const isSelected =
                            (classIds.length > 0 && classIds.includes(cls)) ||
                            (classIds.length === 0 && targetClass === cls);

                          return (
                            <button
                              key={cls}
                              type="button"
                              onClick={() => {
                                setTargetClass(cls);
                                setClassIds([cls]);
                                setGradeTargetMode('SPECIFIC');
                              }}
                              className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                                isSelected
                                  ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/90 dark:bg-slate-800/80 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-bold text-slate-900 dark:text-white">
                                  {cls}
                                </span>
                                {isSelected && (
                                  <Check size={14} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                                )}
                              </div>
                              {CODING_LAB_CONFIG.enabled && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  <Code2 size={10} /> 3D Coding Lab
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: Select Assessment Type */}
              {setupStep === 3 && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 mb-2">
                    Select the assessment classification. This controls student portal display and weighting:
                  </p>
                  {(
                    [
                      {
                        type: 'ASSIGNMENT' as const,
                        label: 'Assignment',
                        desc: 'Homework, practical tasks, or project work with a submission deadline.',
                      },
                      {
                        type: 'TEST' as const,
                        label: 'Test',
                        desc: 'Timed periodic test evaluating topic or module retention.',
                      },
                      {
                        type: 'ACTIVITY' as const,
                        label: 'Activity',
                        desc: 'In-class practice, coding challenge, or collaborative deliverable.',
                      },
                      {
                        type: 'EXAMINATION' as const,
                        label: 'Examination',
                        desc: 'Formal end-of-term assessment with passcodes and strict proctoring.',
                      },
                    ] satisfies Array<{ type: AcademicWorkType; label: string; desc: string }>
                  ).map((item) => (
                    <label
                      key={item.type}
                      onClick={() => setWorkType(item.type)}
                      className={`p-4 rounded-2xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                        workType === item.type
                          ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                      }`}
                    >
                      <input
                        type="radio"
                        name="initWorkType"
                        checked={workType === item.type}
                        onChange={() => setWorkType(item.type)}
                        className="mt-1 w-4 h-4 accent-[#B91C1C]"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-sm text-slate-900 dark:text-white block">
                          {item.label}
                        </span>
                        <span className="text-xs text-slate-500 mt-0.5 block leading-relaxed">
                          {item.desc}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {/* STEP 4: Select Assessment Format */}
              {setupStep === 4 && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 mb-2">
                    Choose how students in{' '}
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {recipientMode === 'PRIVATE_LEARNERS'
                        ? 'Private Learners'
                        : `${selectedSchoolForSetup?.name || 'Selected School'} (${
                            effectiveTargetClasses.join(', ') || targetClass
                          })`}
                    </span>{' '}
                    will complete this assessment:
                  </p>
                  <label
                    onClick={() => setDeliveryMode('NATIVE')}
                    className={`p-4 rounded-2xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                      deliveryMode === 'NATIVE'
                        ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="initFormat"
                      checked={deliveryMode === 'NATIVE'}
                      onChange={() => setDeliveryMode('NATIVE')}
                      className="mt-1 w-4 h-4 accent-[#B91C1C]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <FileText size={16} className="text-[#B91C1C] dark:text-red-400" />
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          Option A: Native Assessment (Recommended)
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 mt-1 block leading-relaxed">
                        Create questions directly in Jaystarbliss Studios with structured authoring,
                        automatic scoring, live candidate proctoring, and question bank importing.
                      </span>
                    </div>
                  </label>

                  <label
                    onClick={() => setDeliveryMode('EXTERNAL_LINK')}
                    className={`p-4 rounded-2xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                      deliveryMode === 'EXTERNAL_LINK'
                        ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="initFormat"
                      checked={deliveryMode === 'EXTERNAL_LINK'}
                      onChange={() => setDeliveryMode('EXTERNAL_LINK')}
                      className="mt-1 w-4 h-4 accent-[#B91C1C]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <ExternalLink size={16} className="text-[#1E293B] dark:text-slate-300" />
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          Option B: External Third-Party Link
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 mt-1 block leading-relaxed">
                        Link out to Google Forms, Microsoft Forms, Kahoot, or an external portal. Students will be redirected with their session preserved.
                      </span>
                    </div>
                  </label>

                  {CODING_LAB_CONFIG.enabled && codingLabFormatEligibility.eligible && (
                    <label
                      onClick={() => {
                        setDeliveryMode('CODING_LAB');
                        const qp = codingLabFormatEligibility.qualifyingProgrammes[0];
                        if (qp) {
                          setProgramId(qp.id);
                          setProgramTitle(qp.name);
                          setProgramBreadcrumbs(qp.name);
                          setPrimaryCategory(qp.name);
                        }
                      }}
                      className={`p-4 rounded-2xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                        deliveryMode === 'CODING_LAB'
                          ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-[#1E293B]/15 dark:ring-white/15'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900/40'
                      }`}
                    >
                      <input
                        type="radio"
                        name="initFormat"
                        checked={deliveryMode === 'CODING_LAB'}
                        onChange={() => {
                          setDeliveryMode('CODING_LAB');
                          const qp = codingLabFormatEligibility.qualifyingProgrammes[0];
                          if (qp) {
                            setProgramId(qp.id);
                            setProgramTitle(qp.name);
                            setProgramBreadcrumbs(qp.name);
                            setPrimaryCategory(qp.name);
                          }
                        }}
                        className="mt-1 w-4 h-4 accent-[#B91C1C]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Code2 size={16} className="text-[#B91C1C] dark:text-red-400" />
                          <span className="font-bold text-sm text-slate-900 dark:text-white">
                            Option C: Integrated Coding Lab (Visual Block Coding)
                          </span>
                        </div>
                        <span className="text-xs text-slate-500 mt-1 block leading-relaxed">
                          Interactive Scratch 3 visual programming workspace with starter .sb3 templates, automatic structural grading rules, manual/hybrid review, and cloud autosave.
                        </span>
                        {codingLabFormatEligibility.qualifyingProgrammes[0] && (
                          <span className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            Programme: {codingLabFormatEligibility.qualifyingProgrammes[0].name}
                          </span>
                        )}
                      </div>
                    </label>
                  )}
                </div>
              )}

              {/* STEP 5: Configure and Publish Summary */}
              {setupStep === 5 && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-500">
                    Review your assessment setup below, then open the editor workspace to configure questions or Coding Lab rules and publish:
                  </p>

                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          1. Target School / Cohort
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                          {recipientMode === 'PRIVATE_LEARNERS'
                            ? `Private Learners (${targetStudentIds.length} selected)`
                            : selectedSchoolForSetup?.name || recipientSummary.schools.join(', ') || 'None'}
                        </span>
                      </div>

                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          2. Selected Class
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                          {recipientMode === 'PRIVATE_LEARNERS'
                            ? 'Individual Learner Grades'
                            : effectiveTargetClasses.join(', ') || targetClass}
                        </span>
                      </div>

                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          3. Assessment Type
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                          {workType.charAt(0) + workType.slice(1).toLowerCase()}
                        </span>
                      </div>

                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          4. Assessment Format
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                          {deliveryMode === 'CODING_LAB'
                            ? 'Integrated Coding Lab (Visual Block Coding)'
                            : deliveryMode === 'EXTERNAL_LINK'
                            ? 'External Third-Party Link'
                            : 'Native Assessment'}
                        </span>
                      </div>
                    </div>

                    {deliveryMode === 'CODING_LAB' && codingLabFormatEligibility.qualifyingProgrammes[0] && (
                      <div className="p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 flex items-center justify-between text-xs">
                        <span className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                          <Code2 size={14} /> Linked School Programme:
                        </span>
                        <span className="font-bold text-emerald-900 dark:text-emerald-200">
                          {codingLabFormatEligibility.qualifyingProgrammes[0].name}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer Controls */}
            <div className="p-4 sm:p-5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex items-center justify-between">
              {setupStep > 1 ? (
                <button
                  type="button"
                  onClick={() => setSetupStep((prev) => (prev - 1) as 1 | 2 | 3 | 4 | 5)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  ← Back
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onBackToOverview}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
              )}

              {setupStep < 5 ? (
                <button
                  type="button"
                  disabled={
                    (setupStep === 1 &&
                      recipientMode !== 'PRIVATE_LEARNERS' &&
                      targetSchoolIds.length === 0) ||
                    (setupStep === 2 &&
                      recipientMode === 'PRIVATE_LEARNERS' &&
                      targetStudentIds.length === 0) ||
                    (setupStep === 2 &&
                      recipientMode !== 'PRIVATE_LEARNERS' &&
                      effectiveTargetClasses.length === 0)
                  }
                  onClick={() => setSetupStep((prev) => (prev + 1) as 1 | 2 | 3 | 4 | 5)}
                  className="px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 disabled:opacity-50 text-white text-xs font-bold transition-colors"
                >
                  Continue →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      deliveryMode === 'CODING_LAB' &&
                      codingLabFormatEligibility.qualifyingProgrammes[0]
                    ) {
                      const qp = codingLabFormatEligibility.qualifyingProgrammes[0];
                      setProgramId(qp.id);
                      setProgramTitle(qp.name);
                      setProgramBreadcrumbs(qp.name);
                      setPrimaryCategory(qp.name);
                    }
                    setShowInitialSetupModal(false);
                    setActiveTab('questions');
                  }}
                  className="px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  Configure &amp; Publish Assessment →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* CLEAN TWO-ROW STICKY WORKSPACE HEADER                          */}
      {/* Row 1: Back, Assessment Identity & Primary Actions             */}
      {/* Row 2: Workspace Navigation Tabs (Questions / Responses / Settings) */}
      {/* ============================================================== */}
      <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#121620]/95 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-3 sm:px-6">
          {/* Row 1: Back, Static Title Summary & Actions */}
          <div className="py-2 sm:py-2.5 min-h-[3.25rem] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2.5 min-w-0 w-full sm:w-auto sm:flex-1">
              <button
                type="button"
                onClick={handleBackSafe}
                className="no-mobile-scale compact-icon-btn w-9 h-9 p-0 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                title="Return to Assessment Overview"
              >
                <ArrowLeft size={16} />
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-[#B91C1C] dark:text-red-400 whitespace-nowrap">
                    {workType.charAt(0) + workType.slice(1).toLowerCase()}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize whitespace-nowrap">{status}</span>
                  {isDirty && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700 dark:text-amber-400 font-semibold whitespace-nowrap">
                        Unsaved changes
                      </span>
                    </>
                  )}
                </div>
                <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                  {title.trim() || 'Untitled Assessment'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 sm:gap-2 w-full sm:w-auto overflow-x-auto no-scrollbar shrink-0">
              <button
                type="button"
                onClick={() => setShowRecipientModal(true)}
                className="no-mobile-scale hidden md:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 tabular-nums cursor-pointer"
                title="Target Cohort Configuration"
              >
                <Users size={13} className="text-slate-500 dark:text-slate-400 shrink-0" />
                <span>{recipientSummary.totalCount} Cohorts</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPreviewAnswers({});
                  setPreviewSubmitted(false);
                  setPreviewConfirmingSubmit(false);
                  setPreviewFocusedIdx(0);
                  setPreviewViewMode('focused');
                  setShowPreviewModal(true);
                  if (onPreviewStudent) {
                    onPreviewStudent({ title, questions, passcode, workType });
                  }
                }}
                className="no-mobile-scale h-8 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                title="Interactive Student Preview"
              >
                <Eye size={13} className="shrink-0 text-[#B91C1C] dark:text-red-400" />
                <span>Preview</span>
              </button>

              {(isCreatingNew || status === 'draft' || status === 'scheduled') && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleSaveWorkspace('draft')}
                  className="no-mobile-scale h-8 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Save as Draft"
                >
                  <Save size={13} className="shrink-0" />
                  <span className="sm:hidden">Draft</span>
                  <span className="hidden sm:inline">Save Draft</span>
                </button>
              )}

              <button
                type="button"
                disabled={isSaving}
                onClick={() =>
                  void handleSaveWorkspace(
                    status === 'completed' || status === 'archived'
                      ? status
                      : activationMode === 'scheduled'
                      ? 'scheduled'
                      : 'active'
                  )
                }
                className="no-mobile-scale h-8 px-3 sm:px-4 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                title={
                  status === 'completed' || status === 'archived'
                    ? 'Save Changes & Recalculate Existing Student Scores (Keeps Assessment Inactive)'
                    : activationMode === 'scheduled'
                    ? 'Schedule Assessment for Later'
                    : status === 'active'
                    ? 'Update Active Assessment & Recalculate Student Scores'
                    : 'Publish & Activate Assessment Now'
                }
              >
                {status !== 'completed' && status !== 'archived' && activationMode === 'scheduled' ? (
                  <Calendar size={13} className="shrink-0" />
                ) : (
                  <CheckCircle2 size={13} className="shrink-0" />
                )}
                <span className="whitespace-nowrap">
                  {status === 'completed' || status === 'archived'
                    ? 'Update'
                    : activationMode === 'scheduled'
                    ? status === 'scheduled'
                      ? 'Update Schedule'
                      : 'Schedule'
                    : status === 'active'
                    ? 'Update'
                    : 'Publish'}
                </span>
              </button>

              {onChangeAssessmentStatus && !isCreatingNew && status !== 'draft' && status !== 'archived' && (
                <button
                  type="button"
                  disabled={manualStatusBusy || isSaving}
                  onClick={() => {
                    const next: 'active' | 'completed' = status === 'active' ? 'completed' : 'active';
                    setPendingHeaderStatusChange(next);
                  }}
                  className={`no-mobile-scale h-8 px-2.5 sm:px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 cursor-pointer ${
                    status === 'active'
                      ? 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-[#991B1B] dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50'
                      : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50'
                  }`}
                  title={
                    status === 'active'
                      ? 'Close Assessment'
                      : status === 'completed'
                      ? 'Reopen Assessment'
                      : 'Activate Assessment'
                  }
                >
                  {status === 'active' ? (
                    <Lock size={13} className="shrink-0" />
                  ) : status === 'completed' ? (
                    <RotateCcw size={13} className="shrink-0" />
                  ) : (
                    <Play size={13} className="shrink-0" />
                  )}
                  <span className="hidden lg:inline">
                    {manualStatusBusy
                      ? 'Updating...'
                      : status === 'active'
                      ? 'Close'
                      : status === 'completed'
                      ? 'Reopen'
                      : 'Activate'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Clean Workspace Navigation Tabs */}
          <nav
            aria-label="Assessment workspace sections"
            className="flex items-center gap-5 sm:gap-6 border-t border-slate-100 dark:border-slate-800/80 overflow-x-auto no-scrollbar"
          >
            <button
              type="button"
              onClick={() => setActiveTab('questions')}
              className={`no-mobile-scale relative py-2.5 px-0.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'questions'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Questions
              {activeTab === 'questions' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#B91C1C]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('responses')}
              className={`no-mobile-scale relative py-2.5 px-0.5 text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'responses'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span>Responses</span>
              {examAttempts.length > 0 && (
                <span className="text-xs font-bold text-[#B91C1C] dark:text-red-400 tabular-nums">
                  ({examAttempts.length})
                </span>
              )}
              {activeTab === 'responses' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#B91C1C]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`no-mobile-scale relative py-2.5 px-0.5 text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'settings'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <SettingsIcon size={13} className="shrink-0" />
              <span>Settings</span>
              {activeTab === 'settings' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#B91C1C]" />
              )}
            </button>
          </nav>
        </div>
      </header>

      {/* Banner Notifications */}
      {saveBannerMessage && (
        <div className="bg-[#1E293B] text-white px-4 py-2 text-xs font-bold text-center flex items-center justify-center gap-2">
          <CheckCircle2 size={15} className="text-red-400 shrink-0" /> <span>{saveBannerMessage}</span>
        </div>
      )}
      {saveErrorMessage && (
        <div className="bg-[#B91C1C] text-white px-4 py-2 text-xs font-bold text-center flex items-center justify-center gap-2">
          <AlertCircle size={15} className="shrink-0" /> <span>{saveErrorMessage}</span>
        </div>
      )}

      {/* ============================================================== */}
      {/* WORKSPACE CONTENT BODY (DYNAMICALLY SWITCHES TABS)             */}
      {/* ============================================================== */}
      <main className="flex-1 max-w-5xl w-full min-w-0 mx-auto px-3 py-4 sm:p-6 pb-20 space-y-4 sm:space-y-5">
        {/* ============================================================== */}
        {/* TAB 1: QUESTIONS                                               */}
        {/* ============================================================== */}
        {activeTab === 'questions' && (
          <div className="space-y-4">
            {/* Assessment Details Top Header Card */}
            <div className="rounded-2xl border-t-8 border-t-[#1E293B] border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] p-4 sm:p-7 shadow-xs space-y-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Assessment Details
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {deliveryMode === 'NATIVE' ? (
                      <>
                        <span className="font-semibold text-slate-600 dark:text-slate-300">
                          {questions.length} {questions.length === 1 ? 'Question' : 'Questions'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {totalMarks} Total {totalMarks === 1 ? 'Mark' : 'Marks'}
                        </span>
                      </>
                    ) : (
                      <span className="font-bold text-slate-900 dark:text-white">
                        {deliveryMode === 'CODING_LAB'
                          ? `Coding Lab Workspace · ${totalMarks} Total ${totalMarks === 1 ? 'Mark' : 'Marks'}`
                          : 'External Assessment'}
                      </span>
                    )}
                    {learningResources.length > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="font-semibold text-slate-500 dark:text-slate-400">
                          {learningResources.length}{' '}
                          {learningResources.length === 1 ? 'Resource' : 'Resources'}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <textarea
                  ref={titleFieldRef}
                  rows={1}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value.replace(/\r?\n/g, ' '));
                    markDirty();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder="Assessment Title (e.g. Term 1 Web Development Exam)"
                  className="assessment-underline-field w-full text-xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white bg-transparent border-0 border-b border-slate-200 dark:border-slate-700 focus:border-[#B91C1C] dark:focus:border-red-400 rounded-none py-1.5 px-0 focus:outline-none resize-none overflow-hidden leading-snug"
                />
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    markDirty();
                  }}
                  placeholder="Detailed instructions / assessment brief for students..."
                  className="assessment-underline-field w-full text-xs sm:text-sm text-slate-600 dark:text-slate-300 bg-transparent border-0 border-b border-slate-200 dark:border-slate-700 focus:border-[#B91C1C] dark:focus:border-red-400 rounded-none resize-none py-1.5 px-0 focus:outline-none leading-relaxed"
                />
              </div>

              {/* Assessment Type, Registered Program, Subprogram & Target Class Row */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block min-w-0">
                    <span className="block truncate text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Assessment Type
                    </span>
                    <select
                      value={workType}
                      onChange={(e) => {
                        const nextType = e.target.value as AcademicWorkType;
                        setWorkType(nextType);
                        if (nextType === 'TEST' || nextType === 'EXAMINATION') {
                          setHasPasscode(true);
                          if (!passcode.trim()) setPasscode(generateAccessCode());
                        }
                        markDirty();
                      }}
                      className="no-mobile-scale w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900 px-2.5 text-xs font-bold truncate"
                    >
                      <option value="ASSIGNMENT">Assignment</option>
                      <option value="ACTIVITY">Activity</option>
                      <option value="TEST">Test (Passcode Required)</option>
                      <option value="EXAMINATION">Examination (Passcode Required)</option>
                    </select>
                  </label>

                  <label className="block min-w-0">
                    <span className="block truncate text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Registered Program ({recipientEnrolledPrograms.length})
                    </span>
                    <select
                      value={programId || programTitle}
                      onChange={(e) => {
                        const chosenVal = e.target.value;
                        const found = recipientEnrolledPrograms.find(
                          (p) => p.id === chosenVal || p.title === chosenVal
                        );
                        if (found) {
                          setProgramId(found.id);
                          setProgramTitle(found.title);
                          setProgramBreadcrumbs(found.title);
                          setPrimaryCategory(found.title);
                        } else {
                          setProgramId(chosenVal);
                          setProgramTitle(chosenVal);
                        }
                        markDirty();
                      }}
                      className="no-mobile-scale w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900 px-2.5 text-xs font-semibold truncate"
                    >
                      {recipientEnrolledPrograms.map((prog) => (
                        <option key={prog.id} value={prog.id}>
                          {prog.title}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block min-w-0">
                    <span className="block truncate text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Subprogram
                    </span>
                    {availableProgramSubjects.length > 0 ? (
                      <select
                        value={
                          availableProgramSubjects.some(
                            (s) => s.title.toLowerCase() === subject.trim().toLowerCase()
                          )
                            ? availableProgramSubjects.find(
                                (s) => s.title.toLowerCase() === subject.trim().toLowerCase()
                              )!.title
                            : subject
                        }
                        onChange={(e) => {
                          setSubject(e.target.value);
                          markDirty();
                        }}
                        className="no-mobile-scale w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900 px-2.5 text-xs font-semibold truncate"
                      >
                        {!availableProgramSubjects.some(
                          (s) => s.title.toLowerCase() === subject.trim().toLowerCase()
                        ) &&
                          subject.trim() && <option value={subject}>{subject}</option>}
                        {availableProgramSubjects.map((sub) => (
                          <option key={sub.id} value={sub.title}>
                            {sub.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={subject}
                        onChange={(e) => {
                          setSubject(e.target.value);
                          markDirty();
                        }}
                        placeholder="Select or enter subprogram..."
                        className="w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900 px-2.5 text-xs font-semibold"
                      />
                    )}
                  </label>

                  <label className="block min-w-0">
                    <span className="block truncate text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Target Class
                    </span>
                    {gradeTargetMode === 'RANGE' && gradeRange ? (
                      <button
                        type="button"
                        onClick={() => setShowRecipientModal(true)}
                        className="no-mobile-scale w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-[#09090B] px-2.5 text-left text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between gap-1 cursor-pointer hover:border-[#B91C1C]"
                      >
                        <span className="truncate">
                          {gradeRange.from} – {gradeRange.to} ({classIds.length})
                        </span>
                        <span className="text-[10px] font-semibold text-[#B91C1C] dark:text-red-400 shrink-0">
                          Edit
                        </span>
                      </button>
                    ) : classIds.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setShowRecipientModal(true)}
                        className="no-mobile-scale w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-[#09090B] px-2.5 text-left text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between gap-1 cursor-pointer hover:border-[#B91C1C]"
                      >
                        <span className="truncate">{classIds.length} Grades</span>
                        <span className="text-[10px] font-semibold text-[#B91C1C] dark:text-red-400 shrink-0">
                          Edit
                        </span>
                      </button>
                    ) : (
                      <select
                        value={gradeTargetMode === 'ALL' ? 'all' : targetClass}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'all') {
                            setGradeTargetMode('ALL');
                            setClassIds([]);
                            setGradeRange(null);
                            setTargetClass('all');
                          } else {
                            setGradeTargetMode('SPECIFIC');
                            setClassIds([val]);
                            setGradeRange(null);
                            setTargetClass(val);
                          }
                          markDirty();
                        }}
                        className="no-mobile-scale w-full min-w-0 mt-1 h-9 sm:h-8 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-[#09090B] px-2.5 text-xs font-semibold truncate"
                      >
                        <option value="all">All Grades</option>
                        {CANONICAL_CLASSES.map((cls) => (
                          <option key={cls} value={cls}>
                            {cls}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                </div>
              </div>

              {(targetProgramTitles.length > 0 || excludedStudentIds.length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-600 dark:text-zinc-400">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {targetProgramTitles.length > 0 && (
                      <span>
                        <strong className="text-slate-800 dark:text-zinc-200">
                          Target Programmes ({targetProgramTitles.length}):
                        </strong>{' '}
                        {targetProgramTitles.slice(0, 3).join(', ')}
                        {targetProgramTitles.length > 3 ? ` +${targetProgramTitles.length - 3} more` : ''}
                      </span>
                    )}
                    {excludedStudentIds.length > 0 && (
                      <span className="font-semibold text-[#B91C1C] dark:text-red-400">
                        {excludedStudentIds.length} student{excludedStudentIds.length === 1 ? '' : 's'} excluded
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRecipientModal(true)}
                    className="text-xs font-bold text-[#14284B] dark:text-zinc-200 hover:text-[#B91C1C] cursor-pointer"
                  >
                    Configure Targeting
                  </button>
                </div>
              )}

              {/* External Link Setup Banner (If External Link delivery mode) */}
              {deliveryMode === 'EXTERNAL_LINK' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[#1E293B] dark:text-slate-200 flex items-center gap-1.5">
                    <ExternalLink size={13} className="text-[#B91C1C] dark:text-red-400" /> External Third-Party Assessment URL
                  </span>
                  <input
                    type="url"
                    value={externalUrl}
                    onChange={(e) => {
                      setExternalUrl(e.target.value);
                      markDirty();
                    }}
                    placeholder="https://docs.google.com/forms/d/e/... or https://forms.office.com/..."
                    className="w-full h-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold focus:border-[#1E293B] focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-500">
                    Students will click to launch this external test. Their participation will be marked when they submit.
                  </p>
                </div>
              )}
            </div>

            {/* Assessment Content / Question Builder Area */}
            <div className="space-y-4">
              {/* Attached Learning Resources (Managed inside Content Area via + menu or Attach Resource) */}
              {learningResources.length > 0 && (
                <div
                  ref={resourcesSectionRef}
                  className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] p-4 sm:p-5 space-y-3 shadow-2xs"
                >
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5 tabular-nums">
                      <BookOpen size={14} className="text-[#B91C1C] dark:text-red-400" />
                      <span>Learning Resources &amp; Reference Materials ({learningResources.length})</span>
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Lesson documents, Google Drive PDFs, slides, or YouTube tutorials shown to students alongside this assessment.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {learningResources.map((resItem, rIdx) => (
                      <div
                        key={resItem.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                            Resource #{rIdx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setLearningResources((prev) =>
                                prev.filter((_, i) => i !== rIdx)
                              );
                              markDirty();
                            }}
                            className="text-red-600 hover:text-red-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 size={12} /> Remove
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={resItem.title}
                            onChange={(e) => {
                              const val = e.target.value;
                              setLearningResources((prev) =>
                                prev.map((item, i) =>
                                  i === rIdx ? { ...item, title: val } : item
                                )
                              );
                              markDirty();
                            }}
                            placeholder="Resource Title (e.g. Module 2 Lecture Notes)"
                            className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={resItem.instructions}
                            onChange={(e) => {
                              const val = e.target.value;
                              setLearningResources((prev) =>
                                prev.map((item, i) =>
                                  i === rIdx ? { ...item, instructions: val } : item
                                )
                              );
                              markDirty();
                            }}
                            placeholder="Study instructions / notes for this resource..."
                            className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
                          />
                          <input
                            type="url"
                            value={resItem.url}
                            onChange={(e) => {
                              const val = e.target.value;
                              setLearningResources((prev) =>
                                prev.map((item, i) =>
                                  i === rIdx ? { ...item, url: val } : item
                                )
                              );
                              markDirty();
                            }}
                            placeholder="Document / Google Drive / Slide Link (https://...)"
                            className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
                          />
                          <input
                            type="url"
                            value={resItem.youtubeUrl}
                            onChange={(e) => {
                              const val = e.target.value;
                              setLearningResources((prev) =>
                                prev.map((item, i) =>
                                  i === rIdx ? { ...item, youtubeUrl: val } : item
                                )
                              );
                              markDirty();
                            }}
                            placeholder="YouTube Video URL (optional, https://youtube.com/...)"
                            className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Native Question Builder List (Only if Native delivery mode) */}
              {deliveryMode === 'NATIVE' ? (
                <AssessmentLayoutBuilder
                  layout={assessmentLayout}
                  questions={questions}
                  activeQuestionId={activeQuestionId}
                  defaultPointValue={defaultPointValue}
                  onSelectQuestion={setActiveQuestionId}
                  onChangeLayoutAndQuestions={handleLayoutAndQuestionsChange}
                  onUpdateQuestion={handleUpdateQuestionById}
                  onDuplicateQuestion={handleDuplicateQuestionInLayout}
                  onDeleteQuestion={handleDeleteQuestionById}
                  onRequestImportQuestions={handleOpenImportModal}
                  onRequestAddResource={handleAddResource}
                  createBlankQuestion={createBlankQuestion}
                />
              ) : deliveryMode === 'CODING_LAB' ? (
                <div className="space-y-4">
                  <CodingLabAssessmentConfigPanel
                    assessmentId={initialExam?.id}
                    engineVersion={codingLabEngineVersion}
                    gameConfig={codingLabGameConfig}
                    config={codingLabConfig}
                    maxScore={totalMarks}
                    onGameConfigChange={(nextGameConfig, suggestedMax) => {
                      setCodingLabGameConfig(nextGameConfig);
                      if (typeof suggestedMax === 'number' && Number.isFinite(suggestedMax) && suggestedMax > 0) {
                        setCodingLabMaxScore(suggestedMax);
                      }
                      markDirty();
                    }}
                    onChange={(nextConfig, suggestedMax) => {
                      setCodingLabConfig(nextConfig);
                      if (typeof suggestedMax === 'number' && Number.isFinite(suggestedMax) && suggestedMax > 0) {
                        setCodingLabMaxScore(suggestedMax);
                      }
                      markDirty();
                    }}
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleAddResource}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121620] hover:border-[#B91C1C] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#B91C1C] transition-colors cursor-pointer"
                    >
                      <Plus size={14} /> Attach Learning Resource
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center border border-dashed rounded-2xl border-slate-300 dark:border-slate-700 text-xs text-slate-500 space-y-3">
                  <p>
                    Native question builder is disabled because this assessment uses an <strong>External Link</strong>.
                  </p>
                  <button
                    type="button"
                    onClick={handleAddResource}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121620] hover:border-[#B91C1C] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#B91C1C] transition-colors cursor-pointer"
                  >
                    <Plus size={14} /> Attach Learning Resource
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 2: RESPONSES                                              */}
        {/* ============================================================== */}
        {activeTab === 'responses' && (
          <div className="space-y-5">
            {/* Responses Top Action Bar */}
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                  {examAttempts.length} Response(s)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Real-time participant activity, automatic grading, submissions, and marks release.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Accepting responses</span>
                  <input
                    type="checkbox"
                    checked={status === 'active'}
                    onChange={(e) => {
                      setStatus(e.target.checked ? 'active' : 'draft');
                      markDirty();
                    }}
                    className="w-4 h-4 accent-[#B91C1C] rounded"
                  />
                </label>

                {examAttempts.some(
                  (at) =>
                    !at.resultReleased &&
                    ['submitted', 'completed', 'graded', 'expired'].includes(at.status)
                ) &&
                  onReleaseAllSubmitted && (
                    <button
                      type="button"
                      disabled={bulkReleasingResults}
                      onClick={async () => {
                        setBulkReleasingResults(true);
                        try {
                          await onReleaseAllSubmitted();
                          setSaveBannerMessage('Released all pending student results.');
                        } finally {
                          setBulkReleasingResults(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs tabular-nums transition-colors"
                    >
                      <CheckCircle2 size={14} />
                      <span>
                        {bulkReleasingResults
                          ? 'Releasing…'
                          : `Release All Pending (${
                              examAttempts.filter(
                                (at) =>
                                  !at.resultReleased &&
                                  ['submitted', 'completed', 'graded', 'expired'].includes(at.status)
                              ).length
                            })`}
                      </span>
                    </button>
                  )}

                {deliveryMode === 'EXTERNAL_LINK' && initialExam?.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setExternalResultInitialStudentId(undefined);
                      setExternalResultModalOpen(true);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Record External Results</span>
                  </button>
                )}

                {onExportCsv && (
                  <button
                    type="button"
                    onClick={onExportCsv}
                    disabled={!examAttempts.length}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-[#1E293B] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Download size={14} className="text-[#B91C1C] dark:text-red-400" /> Export CSV
                  </button>
                )}
              </div>
            </div>

            {/* 4 Summary Stat Strip */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121620] grid grid-cols-2 sm:grid-cols-4 overflow-hidden shadow-2xs">
              <div className="p-3.5 sm:p-4 border-b border-r sm:border-b-0 border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Taking Exam
                  </span>
                  {proctorMetrics.onlineActiveCount > 0 && (
                    <span className="w-2 h-2 rounded-full bg-[#B91C1C] animate-ping" />
                  )}
                </div>
                <p className="text-xl sm:text-2xl font-black text-[#1E293B] dark:text-white mt-1 tabular-nums">
                  {proctorMetrics.onlineActiveCount}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Online &amp; Active
                </p>
              </div>

              <div className="p-3.5 sm:p-4 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-800">
                <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Offline / Stalled
                </span>
                <p className="text-xl sm:text-2xl font-black text-[#B91C1C] dark:text-red-400 mt-1 tabular-nums">
                  {proctorMetrics.offlineInProgressCount}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Disconnected &gt; 2m
                </p>
              </div>

              <div className="p-3.5 sm:p-4 border-r border-slate-200 dark:border-slate-800">
                <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Completed
                </span>
                <p className="text-xl sm:text-2xl font-black text-[#1E293B] dark:text-white mt-1 tabular-nums">
                  {proctorMetrics.submittedCompletedCount}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Submitted final answers
                </p>
              </div>

              <div className="p-3.5 sm:p-4">
                <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Not Started
                </span>
                <p className="text-xl sm:text-2xl font-black text-slate-700 dark:text-slate-200 mt-1 tabular-nums">
                  {proctorMetrics.notStartedCount}
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">Eligible candidates</p>
              </div>
            </div>

            {/* Responses Sub-Tabs Bar */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-slate-800 pb-3">
              {(
                [
                  { id: 'live', label: `Live Roster (${proctorMetrics.onlineActiveCount})`, icon: Activity },
                  { id: 'summary', label: 'Summary Insights', icon: BarChart3 },
                  { id: 'question', label: 'By Question', icon: FileText },
                  { id: 'individual', label: 'Individual Review', icon: Users },
                ] as const
              ).map((sub) => {
                const Icon = sub.icon;
                const isCur = responsesSubTab === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setResponsesSubTab(sub.id)}
                    className={`no-mobile-scale px-3 sm:px-4 py-2 text-xs font-bold rounded-xl transition-all inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap shrink-0 cursor-pointer ${
                      isCur
                        ? 'bg-[#1E293B] dark:bg-white text-white dark:text-[#1E293B] shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon size={13} className={`shrink-0 ${isCur ? 'text-red-400 dark:text-[#B91C1C]' : ''}`} />
                    <span>{sub.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Sub-Tab 1: Live Roster Table */}
            {responsesSubTab === 'live' && (
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] overflow-hidden shadow-xs">
                {examAttempts.length === 0 ? (
                  <div className="p-8 sm:p-10 text-center text-xs text-slate-500 space-y-3">
                    {deliveryMode === 'EXTERNAL_LINK' ? (
                      <>
                        <p>
                          No external exam results have been recorded yet. Record student scores or detailed question-by-question results once learners complete the external link.
                        </p>
                        {initialExam?.id && (
                          <button
                            type="button"
                            onClick={() => {
                              setExternalResultInitialStudentId(undefined);
                              setExternalResultModalOpen(true);
                            }}
                            className="px-4 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus size={14} /> Record First External Result
                          </button>
                        )}
                      </>
                    ) : (
                      <p>
                        No student has started this assessment yet. Share the access code{' '}
                        <strong className="font-mono">{passcode}</strong> with eligible learners.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="px-4 py-3">Student Name</th>
                          <th className="px-4 py-3">Class / School</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Progress</th>
                          <th className="px-4 py-3">Score</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {examAttempts.map((at) => {
                          const isSubmitted = ['submitted', 'completed', 'graded', 'expired'].includes(at.status);
                          const answeredCount = Object.keys(at.answers || {}).length;
                          const isExternalEntry = deliveryMode === 'EXTERNAL_LINK' || Boolean(at.externalResultEntry);

                          return (
                            <tr
                              key={at.id}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                                {at.studentName}
                              </td>
                              <td className="px-4 py-3 text-slate-500">
                                {at.className || at.schoolName || 'Enrolled Student'}
                              </td>
                              <td className="px-4 py-3">
                                {isSubmitted ? (
                                  <span
                                    className={`inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider ${
                                      at.resultReleased
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-[#B91C1C] dark:text-red-400'
                                    }`}
                                  >
                                    <CheckCircle2 size={11} />
                                    {at.resultReleased
                                      ? 'Released'
                                      : isExternalEntry
                                      ? 'Draft (Hidden)'
                                      : 'Submitted'}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                    <Activity size={11} className="text-[#B91C1C] dark:text-red-400" /> In Progress
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                                {deliveryMode === 'CODING_LAB'
                                  ? isSubmitted
                                    ? 'Project Submitted'
                                    : 'Working in Coding Lab'
                                  : isExternalEntry
                                  ? Array.isArray(at.questionResults) && at.questionResults.length > 0
                                    ? `${at.questionResults.length} Q&A item(s) recorded`
                                    : 'Score Only Recorded'
                                  : `${answeredCount} / ${questions.length} answered`}
                              </td>
                              <td className="px-4 py-3 font-bold tabular-nums">
                                {isSubmitted
                                  ? `${at.score ?? 0} / ${at.maxScore ?? totalMarks} (${at.percentage ?? 0}%)`
                                  : '—'}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center justify-end gap-2">
                                  {isExternalEntry && initialExam?.id && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setExternalResultInitialStudentId(String(at.studentId || at.studentUid || ''));
                                        setExternalResultModalOpen(true);
                                      }}
                                      className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold transition-colors cursor-pointer"
                                    >
                                      Edit Result
                                    </button>
                                  )}
                                  {deliveryMode === 'CODING_LAB' && isSubmitted && (
                                    <button
                                      type="button"
                                      onClick={() => setReviewCodingAttempt(at)}
                                      className="px-3 py-1 rounded-lg bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                                    >
                                      <Code2 size={13} />
                                      Inspect &amp; Grade
                                    </button>
                                  )}
                                  {isSubmitted && onReleaseResult && (
                                    <button
                                      type="button"
                                      disabled={releasingResultId === at.id}
                                      onClick={async () => {
                                        setReleasingResultId(at.id);
                                        try {
                                          await onReleaseResult(at);
                                        } finally {
                                          setReleasingResultId(null);
                                        }
                                      }}
                                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                                        at.resultReleased
                                          ? 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                                          : 'bg-[#B91C1C] text-white hover:bg-red-800'
                                      }`}
                                    >
                                      {at.resultReleased ? 'Released' : 'Release Result'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedAttemptId(at.id);
                                      setResponsesSubTab('individual');
                                    }}
                                    className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    View
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Sub-Tab 2: Summary Insights */}
            {responsesSubTab === 'summary' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] p-5 shadow-xs space-y-4">
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <BarChart3 size={16} className="text-[#B91C1C] dark:text-red-400" /> Performance Insights
                  </h4>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
                    <div className="p-4 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Average
                      </span>
                      <p className="text-xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                        {summaryInsights.avgScore} / {totalMarks} pts
                      </p>
                    </div>
                    <div className="p-4 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Median
                      </span>
                      <p className="text-xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                        {summaryInsights.medianScore} / {totalMarks} pts
                      </p>
                    </div>
                    <div className="p-4 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Score Range
                      </span>
                      <p className="text-xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                        {summaryInsights.rangeMin} - {summaryInsights.rangeMax} pts
                      </p>
                    </div>
                  </div>

                  {/* Frequently Missed Questions */}
                  {summaryInsights.frequentlyMissed.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <span className="text-xs font-bold text-[#B91C1C] dark:text-red-400">
                        Frequently Missed Questions (&lt; 60% accuracy)
                      </span>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {summaryInsights.frequentlyMissed.map((item, idx) => (
                          <div key={idx} className="py-2 flex items-center justify-between gap-3 text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {item.prompt}
                            </span>
                            <span className="text-[11px] font-black text-[#B91C1C] dark:text-red-400 shrink-0 tabular-nums">
                              {item.correctRate}% correct
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Sub-Tab 3: By Question */}
            {responsesSubTab === 'question' && (
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={selectedQuestionIndex <= 0}
                      onClick={() => setSelectedQuestionIndex((prev) => Math.max(0, prev - 1))}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30"
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                      Question {selectedQuestionIndex + 1} of {questions.length}
                    </span>
                    <button
                      type="button"
                      disabled={selectedQuestionIndex >= questions.length - 1}
                      onClick={() =>
                        setSelectedQuestionIndex((prev) => Math.min(questions.length - 1, prev + 1))
                      }
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 rotate-180"
                    >
                      <ArrowLeft size={14} />
                    </button>
                  </div>
                </div>

                {questions[selectedQuestionIndex] && (
                  <div className="space-y-3 pt-2">
                    <h4 className="font-black text-sm text-slate-900 dark:text-white">
                      {questions[selectedQuestionIndex].prompt || 'Untitled Question'}
                    </h4>
                    <div className="space-y-2">
                      {questions[selectedQuestionIndex].options?.map((opt) => {
                        const isCorrect = questions[selectedQuestionIndex].correctOptionIds?.includes(opt.id);
                        return (
                          <div
                            key={opt.id}
                            className={`p-3 rounded-xl border flex items-center justify-between gap-2 text-xs font-semibold ${
                              isCorrect
                                ? 'border-[#1E293B] dark:border-slate-300 bg-slate-100/80 dark:bg-slate-800/70 text-[#1E293B] dark:text-white'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40'
                            }`}
                          >
                            <span>
                              {opt.id}. {opt.text}
                            </span>
                            {isCorrect && (
                              <span className="text-[10px] uppercase font-black tracking-wider text-[#B91C1C] dark:text-red-400 shrink-0">
                                Correct Answer
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Sub-Tab 4: Individual Review & Grading Workbench */}
            {responsesSubTab === 'individual' && (
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] p-4 sm:p-5 shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0 w-full sm:w-auto">
                    <span className="text-xs font-bold text-slate-500 shrink-0">Student:</span>
                    <select
                      value={selectedAttemptId || examAttempts[0]?.id || ''}
                      onChange={(e) => setSelectedAttemptId(e.target.value)}
                      className="w-full sm:w-auto max-w-full h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold focus:border-[#1E293B] focus:outline-none tabular-nums"
                    >
                      {examAttempts.map((at, i) => (
                        <option key={at.id} value={at.id}>
                          {i + 1}. {at.studentName} ({at.score ?? 0}/{at.maxScore ?? totalMarks} pts)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(() => {
                  const targetAttempt = examAttempts.find(
                    (a) => a.id === (selectedAttemptId || examAttempts[0]?.id)
                  );
                  if (!targetAttempt) {
                    return (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No attempt selected or available.
                      </div>
                    );
                  }

                  const attemptMax = Number(targetAttempt.maxScore ?? totalMarks) || 100;
                  const itemScores = manualScoresByAttempt[targetAttempt.id] || {};
                  const currentRemark =
                    tutorRemarksByAttempt[targetAttempt.id] ??
                    targetAttempt.feedback ??
                    targetAttempt.tutorFeedback ??
                    '';
                  const autoPreview =
                    questions.length > 0
                      ? gradeAnswers(
                          { gradingMode: gradingMode || 'manual', questions },
                          targetAttempt.answers || {}
                        )
                      : null;
                  const autoByQId = new Map<string, any>();
                  (autoPreview?.questionResults || []).forEach((ar: any, i: number) => {
                    autoByQId.set(String(ar?.questionId ?? `q${i + 1}`), ar);
                  });

                  const effectiveItemScores: Record<string, number> = {};
                  let liveTotalScore = 0;
                  questions.forEach((q, idx) => {
                    const qId = String(q.id || `q${idx + 1}`);
                    const existingQr = Array.isArray(targetAttempt.questionResults)
                      ? targetAttempt.questionResults.find((r: any) => String(r.questionId) === qId)
                      : null;
                    const autoRes = autoByQId.get(qId);
                    const alreadyTutorGraded =
                      Boolean(existingQr?.gradedByTutor) || targetAttempt.status === 'graded';
                    let resolvedScore = 0;
                    if (itemScores[q.id] !== undefined) {
                      resolvedScore = Number(itemScores[q.id]) || 0;
                    } else if (
                      !alreadyTutorGraded &&
                      Boolean(autoRes?.autoScored) &&
                      (!existingQr || existingQr.manualReview !== false || existingQr.pointsAwarded === undefined)
                    ) {
                      resolvedScore = Number(autoRes.pointsAwarded ?? 0) || 0;
                    } else if (existingQr?.pointsAwarded !== undefined) {
                      resolvedScore = Number(existingQr.pointsAwarded) || 0;
                    }
                    effectiveItemScores[q.id] = resolvedScore;
                    liveTotalScore += resolvedScore;
                  });
                  const displayedTotal =
                    questions.length > 0 ? Number(liveTotalScore.toFixed(2)) : Number(targetAttempt.score ?? 0);
                  const displayedPct =
                    attemptMax > 0 ? Math.min(100, Number(((displayedTotal / attemptMax) * 100).toFixed(2))) : 0;

                  return (
                    <div className="space-y-4">
                      {/* Overall Score Override Bar */}
                      <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                        <div className="min-w-0">
                          <p className="font-black text-sm text-slate-900 dark:text-white truncate">
                            {targetAttempt.studentName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {targetAttempt.className || 'Enrolled Student'} · Status: {targetAttempt.status}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-3">
                          <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                            Total Score:
                          </span>
                          <span className="font-black text-sm sm:text-base text-[#1E293B] dark:text-white tabular-nums">
                            {displayedTotal} / {attemptMax} pts ({displayedPct}%)
                          </span>
                        </div>
                      </div>

                      {/* Tutor Feedback Panel */}
                      <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <MessageSquare size={14} className="text-[#B91C1C] dark:text-red-400" /> Tutor Feedback &amp; Remarks
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {TUTOR_REMARK_PRESETS.map((pre) => (
                            <button
                              key={pre.id}
                              type="button"
                              onClick={() => {
                                setTutorRemarksByAttempt((prev) => ({
                                  ...prev,
                                  [targetAttempt.id]: pre.text,
                                }));
                              }}
                              className="no-mobile-scale px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:border-[#1E293B] dark:hover:border-slate-400 transition-colors whitespace-nowrap"
                            >
                              {pre.label}
                            </button>
                          ))}
                        </div>
                        <textarea
                          rows={2}
                          value={currentRemark}
                          onChange={(e) => {
                            setTutorRemarksByAttempt((prev) => ({
                              ...prev,
                              [targetAttempt.id]: e.target.value,
                            }));
                          }}
                          placeholder="Constructive feedback for this student's result..."
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs focus:border-[#1E293B] focus:outline-none"
                        />
                        {onSaveTutorRemark && (
                          <div className="text-right">
                            <button
                              type="button"
                              onClick={() => void onSaveTutorRemark(targetAttempt, currentRemark)}
                              className="no-mobile-scale px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#0F172A] dark:bg-white dark:text-[#1E293B] text-white text-xs font-bold transition-colors"
                            >
                              Save Feedback Only
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Question Breakdown and Student Answers */}
                      <div className="space-y-3">
                        {questions.map((q, idx) => {
                          const qId = String(q.id || `q${idx + 1}`);
                          const rawAns = targetAttempt.answers?.[q.id] ?? targetAttempt.answers?.[String(idx + 1)];
                          const existingQr = Array.isArray(targetAttempt.questionResults)
                            ? targetAttempt.questionResults.find((r: any) => String(r.questionId) === qId)
                            : null;
                          const autoRes = autoByQId.get(qId);
                          const isAutoScoredItem =
                            !existingQr?.gradedByTutor &&
                            (Boolean(existingQr?.autoScored) ||
                              (Boolean(autoRes?.autoScored) &&
                                (!existingQr || existingQr.manualReview !== false)));
                          const autoIsCorrect =
                            typeof existingQr?.correct === 'boolean' && !existingQr?.manualReview
                              ? existingQr.correct
                              : Boolean(autoRes?.correct);
                          const needsManual =
                            !existingQr?.gradedByTutor &&
                            !isAutoScoredItem &&
                            String(q.type || '') !== 'learning_resource';
                          const currentScore =
                            effectiveItemScores[q.id] !== undefined ? effectiveItemScores[q.id] : 0;

                          return (
                            <div
                              key={q.id || idx}
                              className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 text-xs space-y-2.5"
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {isAutoScoredItem && (
                                      <span
                                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                          autoIsCorrect
                                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                        }`}
                                      >
                                        Auto-scored · {autoIsCorrect ? 'Correct' : 'Incorrect'}
                                      </span>
                                    )}
                                    {needsManual && (
                                      <span className="rounded bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                                        Manual Review Required
                                      </span>
                                    )}
                                    {existingQr?.gradedByTutor && (
                                      <span className="rounded bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                                        Tutor Graded
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-bold text-slate-900 dark:text-white break-words block">
                                    {idx + 1}. {q.prompt}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 tabular-nums shrink-0">
                                  <span className="font-semibold text-slate-500">Marks:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={q.points}
                                    step={0.5}
                                    value={currentScore}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      setManualScoresByAttempt((prev) => ({
                                        ...prev,
                                        [targetAttempt.id]: {
                                          ...(prev[targetAttempt.id] || {}),
                                          [q.id]: val,
                                        },
                                      }));
                                    }}
                                    className="compact-inline-input w-16 h-8 rounded-lg border border-slate-300 dark:border-slate-700 px-2 text-center font-bold tabular-nums focus:border-[#1E293B] focus:outline-none"
                                  />
                                  <span className="whitespace-nowrap">/ {q.points} pts</span>
                                </div>
                              </div>

                              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 space-y-2">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                                  Student Response:
                                </span>
                                {(() => {
                                  if (rawAns === undefined || rawAns === null || rawAns === '') {
                                    return (
                                      <p className="italic text-slate-400">No response provided</p>
                                    );
                                  }
                                  let displayText = '';
                                  let linkUrl = '';
                                  let fileDataUrl = '';
                                  let fileName = '';

                                  if (typeof rawAns === 'string') {
                                    const trimmed = rawAns.trim();
                                    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
                                      try {
                                        const parsed = JSON.parse(trimmed);
                                        displayText = String(parsed.textResponse || '').trim();
                                        linkUrl = String(parsed.linkUrl || '').trim();
                                        fileDataUrl = String(parsed.fileDataUrl || '').trim();
                                        fileName = String(parsed.fileName || '').trim();
                                      } catch {
                                        displayText = trimmed;
                                      }
                                    } else if (/^https?:\/\//i.test(trimmed)) {
                                      linkUrl = trimmed;
                                      displayText = trimmed;
                                    } else {
                                      displayText = trimmed;
                                      const match = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
                                      if (match) linkUrl = match[0];
                                    }
                                  } else if (Array.isArray(rawAns)) {
                                    displayText = rawAns
                                      .map((id) => {
                                        const opt = q.options?.find((o) => String(o.id) === String(id));
                                        return opt ? `${opt.id}. ${opt.text}` : String(id);
                                      })
                                      .join(', ');
                                  } else if (typeof rawAns === 'object') {
                                    displayText = String((rawAns as any).textResponse || '').trim();
                                    linkUrl = String((rawAns as any).linkUrl || '').trim();
                                    fileDataUrl = String((rawAns as any).fileDataUrl || '').trim();
                                    fileName = String((rawAns as any).fileName || '').trim();
                                  } else {
                                    displayText = String(rawAns);
                                  }

                                  if (
                                    !linkUrl &&
                                    !fileDataUrl &&
                                    ['single_choice', 'true_false', 'dropdown'].includes(q.type)
                                  ) {
                                    const opt = q.options?.find(
                                      (o) => String(o.id) === String(rawAns)
                                    );
                                    if (opt) displayText = `${opt.id}. ${opt.text}`;
                                  }

                                  return (
                                    <div className="space-y-2">
                                      {displayText && (
                                        <p className="font-semibold whitespace-pre-wrap break-words text-slate-900 dark:text-white">
                                          {displayText}
                                        </p>
                                      )}
                                      {linkUrl && (
                                        <div className="flex flex-wrap items-center gap-2 pt-1">
                                            <a
                                              href={linkUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E293B] hover:bg-[#0F172A] dark:bg-white dark:text-[#1E293B] px-3 py-1.5 text-[11px] font-bold text-white transition-colors"
                                            >
                                              <ExternalLink size={12} />
                                              Open Submitted Link
                                            </a>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                navigator.clipboard?.writeText(linkUrl);
                                                setSaveBannerMessage('Submitted link copied to clipboard!');
                                              }}
                                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                                            >
                                              <Copy size={12} />
                                              Copy Link
                                            </button>
                                          </div>
                                        )}
                                        {fileDataUrl && (
                                          <div className="pt-1">
                                            <a
                                              href={fileDataUrl}
                                              download={fileName || 'submitted-file'}
                                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E293B] hover:bg-[#0F172A] dark:bg-white dark:text-[#1E293B] px-3 py-1.5 text-[11px] font-bold text-white transition-colors"
                                            >
                                              <Download size={12} />
                                              Download Attached File ({fileName || 'Deliverable'})
                                            </a>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Grade Save Action Footer */}
                        {onSaveManualGrade && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={savingGradeId === targetAttempt.id}
                              onClick={async () => {
                                setSavingGradeId(targetAttempt.id);
                                try {
                                  await onSaveManualGrade(targetAttempt, false, {
                                    itemScores: effectiveItemScores,
                                    remark: currentRemark,
                                  });
                                  setSaveBannerMessage(`Saved grade for ${targetAttempt.studentName}.`);
                                } finally {
                                  setSavingGradeId(null);
                                }
                              }}
                              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold hover:bg-slate-50"
                            >
                              Save Grade
                            </button>
                            <button
                              type="button"
                              disabled={savingGradeId === targetAttempt.id}
                              onClick={async () => {
                                setSavingGradeId(targetAttempt.id);
                                try {
                                  await onSaveManualGrade(targetAttempt, true, {
                                    itemScores: effectiveItemScores,
                                    remark: currentRemark,
                                  });
                                  setSaveBannerMessage(`Saved and released result to ${targetAttempt.studentName}.`);
                                } finally {
                                  setSavingGradeId(null);
                                }
                              }}
                              className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold transition-colors"
                            >
                              Save Grade &amp; Release Result
                            </button>
                          </div>
                        )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 3: SETTINGS (Grouped Collapsible Academic Categories)       */}
        {/* ============================================================== */}
        {activeTab === 'settings' && (
          <div className="space-y-4">
            {/* GROUP 1: Assessment Access & Scheduling */}
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] overflow-hidden shadow-2xs">
              <button
                type="button"
                onClick={() =>
                  setOpenSettingsGroups((prev) => ({ ...prev, access: !prev.access }))
                }
                className="w-full px-5 py-4 sm:px-6 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
              >
                <div>
                  <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                    Assessment Access &amp; Availability
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Passcode gate, activation mode, submission due date, deliverables, and closing schedule.
                  </p>
                </div>
                {openSettingsGroups.access ? (
                  <ChevronDown size={18} className="text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight size={18} className="text-slate-400 shrink-0" />
                )}
              </button>

              {openSettingsGroups.access && (
                <div className="px-5 pb-6 sm:px-6 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-6">
                  {/* Passcode Protection */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                            Passcode Protection
                          </span>
                          {isPasscodeMandatory && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                              <span aria-hidden="true">·</span>
                              <Lock size={11} /> Mandatory for {workType === 'TEST' ? 'Tests' : 'Examinations'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {isPasscodeMandatory
                            ? `Passcode protection is required for all ${
                                workType === 'TEST' ? 'Tests' : 'Examinations'
                              } and cannot be unchecked. Students will receive this passcode when the assessment becomes active.`
                            : 'Optional for Assignments and Activities. Require students to enter an access code before beginning.'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={isPasscodeMandatory ? true : hasPasscode}
                        disabled={isPasscodeMandatory}
                        onChange={(e) => {
                          if (isPasscodeMandatory) return;
                          setHasPasscode(e.target.checked);
                          markDirty();
                        }}
                        className={`w-4 h-4 accent-[#B91C1C] rounded ${
                          isPasscodeMandatory ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                        }`}
                      />
                    </div>

                    {(isPasscodeMandatory || hasPasscode) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={passcode}
                          onChange={(e) => {
                            setPasscode(e.target.value.toUpperCase());
                            markDirty();
                          }}
                          className="h-10 flex-1 max-w-xs rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-mono font-bold uppercase bg-white dark:bg-slate-900 focus:border-[#1E293B] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setPasscode(generateAccessCode());
                            markDirty();
                          }}
                          className="px-3 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Generate New
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(passcode);
                            setSaveBannerMessage('Passcode copied to clipboard.');
                            setTimeout(() => setSaveBannerMessage(''), 3000);
                          }}
                          className="px-3 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Copy
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Activation & Scheduling Options */}
                  <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Assessment Availability &amp; Scheduling
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label
                        onClick={() => {
                          setActivationMode('now');
                          markDirty();
                        }}
                        className={`p-4 rounded-xl border cursor-pointer flex items-start gap-3 transition-all ${
                          activationMode === 'now'
                            ? 'border-[#1E293B] dark:border-slate-300 bg-slate-50 dark:bg-slate-800/70'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name="settingsActivationMode"
                          checked={activationMode === 'now'}
                          onChange={() => setActivationMode('now')}
                          className="mt-1 accent-[#B91C1C]"
                        />
                        <div>
                          <p className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                            Activate Now
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Make active immediately upon publishing and notify eligible students right away.
                          </p>
                        </div>
                      </label>

                      <label
                        onClick={() => {
                          setActivationMode('scheduled');
                          markDirty();
                        }}
                        className={`p-4 rounded-xl border cursor-pointer flex items-start gap-3 transition-all ${
                          activationMode === 'scheduled'
                            ? 'border-[#1E293B] dark:border-slate-300 bg-slate-50 dark:bg-slate-800/70'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name="settingsActivationMode"
                          checked={activationMode === 'scheduled'}
                          onChange={() => setActivationMode('scheduled')}
                          className="mt-1 accent-[#B91C1C]"
                        />
                        <div>
                          <p className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                            Schedule for Later
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Keep locked until the scheduled date &amp; time, then automatically activate.
                          </p>
                        </div>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                      {activationMode === 'scheduled' && (
                        <label className="block">
                          <span className="text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                            Scheduled Activation Date &amp; Time *
                          </span>
                          <input
                            type="datetime-local"
                            value={availableFrom}
                            onChange={(e) => {
                              setAvailableFrom(e.target.value);
                              markDirty();
                            }}
                            className="w-full mt-1 h-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold tabular-nums focus:border-[#1E293B] focus:outline-none"
                          />
                        </label>
                      )}

                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Available Until / Closing Deadline (Optional)
                        </span>
                        <input
                          type="datetime-local"
                          value={availableUntil}
                          onChange={(e) => {
                            setAvailableUntil(e.target.value);
                            markDirty();
                          }}
                          className="w-full mt-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs tabular-nums focus:border-[#1E293B] focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Submission Deadlines & Deliverables */}
                  <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Submission Deadlines &amp; Deliverables
                      </span>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Define the expected submission due date and deliverables guidance shown to students.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Submission Due Date (Optional)
                        </span>
                        <input
                          type="date"
                          value={dueDate ? dueDate.slice(0, 10) : ''}
                          onChange={(e) => {
                            setDueDate(e.target.value);
                            markDirty();
                          }}
                          className="w-full mt-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold tabular-nums focus:border-[#1E293B] focus:outline-none"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Deliverables / Submission Expectations
                        </span>
                        <input
                          type="text"
                          value={deliverables}
                          onChange={(e) => {
                            setDeliverables(e.target.value);
                            markDirty();
                          }}
                          placeholder="e.g. Complete all questions or attach project link"
                          className="w-full mt-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold focus:border-[#1E293B] focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* GROUP 2: Timing & Attempts */}
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] overflow-hidden shadow-2xs">
              <button
                type="button"
                onClick={() =>
                  setOpenSettingsGroups((prev) => ({ ...prev, timing: !prev.timing }))
                }
                className="w-full px-5 py-4 sm:px-6 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
              >
                <div>
                  <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                    Timing &amp; Attempts
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Countdown duration, pause behavior by work type, and retake policy.
                  </p>
                </div>
                {openSettingsGroups.timing ? (
                  <ChevronDown size={18} className="text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight size={18} className="text-slate-400 shrink-0" />
                )}
              </button>

              {openSettingsGroups.timing && (
                <div className="px-5 pb-6 sm:px-6 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-5">
                  {/* Optional Time Limit */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Set a Time Limit (Optional)
                        </span>
                        <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          {hasTimeLimit
                            ? `Students will see a ${durationMinutes}-minute floating countdown timer and the assessment will auto-submit when time expires.`
                            : 'No time limit is set. No countdown timer will be shown to students.'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={hasTimeLimit}
                        onChange={(e) => {
                          setHasTimeLimit(e.target.checked);
                          markDirty();
                        }}
                        className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                      />
                    </div>

                    {hasTimeLimit && (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="number"
                          min={1}
                          max={525600}
                          value={durationMinutes}
                          onChange={(e) => {
                            setDurationMinutes(Math.max(1, Number(e.target.value) || 30));
                            markDirty();
                          }}
                          className="compact-inline-input w-24 sm:w-28 h-10 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-bold text-center bg-white dark:bg-slate-900 tabular-nums focus:border-[#1E293B] focus:outline-none"
                        />
                        <span className="text-xs font-semibold text-slate-500">minutes</span>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5">
                      {workType === 'ASSIGNMENT' || workType === 'ACTIVITY'
                        ? `${workType === 'ASSIGNMENT' ? 'Assignments' : 'Activities'} support Save & Pause so students can save progress and resume later from their remaining time.`
                        : `${workType === 'TEST' ? 'Tests' : 'Examinations'} enforce strict continuous timing — students cannot pause once started.`}
                    </p>
                  </div>

                  {/* Attempt Limits */}
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <label className="flex items-center justify-between gap-3 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p>Limit to 1 attempt</p>
                          <span
                            className={`text-xs font-semibold ${
                              limitOneAttempt
                                ? 'text-slate-500 dark:text-slate-400'
                                : 'text-[#B91C1C] dark:text-red-400'
                            }`}
                          >
                            <span aria-hidden="true">· </span>
                            {limitOneAttempt ? '1 Attempt Only' : 'Retakes Enabled'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-normal mt-0.5">
                          {limitOneAttempt
                            ? 'Students can only submit once per student record. Uncheck to allow retakes.'
                            : 'Unchecked — Students will see a "Retake" option after submitting.'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={limitOneAttempt}
                        onChange={(e) => {
                          setLimitOneAttempt(e.target.checked);
                          markDirty();
                        }}
                        className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* GROUP 3: Question Randomization & Completion */}
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] overflow-hidden shadow-2xs">
              <button
                type="button"
                onClick={() =>
                  setOpenSettingsGroups((prev) => ({
                    ...prev,
                    randomization: !prev.randomization,
                  }))
                }
                className="w-full px-5 py-4 sm:px-6 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
              >
                <div>
                  <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                    Question Randomization &amp; Submission Message
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Comprehension-aware question shuffling, option randomization, and confirmation note.
                  </p>
                </div>
                {openSettingsGroups.randomization ? (
                  <ChevronDown size={18} className="text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight size={18} className="text-slate-400 shrink-0" />
                )}
              </button>

              {openSettingsGroups.randomization && (
                <div className="px-5 pb-6 sm:px-6 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4 text-xs">
                  <label className="flex items-start justify-between gap-3 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <div>
                      <span>Shuffle question order for each candidate</span>
                      <p className="text-[11px] text-slate-500 font-normal mt-0.5">
                        Comprehension passages stay intact — linked questions shuffle only inside their passage group, and standalone questions never cross section or instruction boundaries.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => {
                        setShuffleQuestions(e.target.checked);
                        markDirty();
                      }}
                      className="w-4 h-4 mt-0.5 accent-[#B91C1C] rounded cursor-pointer shrink-0"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <span>Shuffle option choices for multiple choice questions</span>
                      <p className="text-[11px] text-slate-500 font-normal mt-0.5">
                        Randomizes answer choice order per attempt while preserving exact grading keys.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={shuffleOptions}
                      onChange={(e) => {
                        setShuffleOptions(e.target.checked);
                        markDirty();
                      }}
                      className="w-4 h-4 mt-0.5 accent-[#B91C1C] rounded cursor-pointer shrink-0"
                    />
                  </label>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Submission Confirmation Message
                    </span>
                    <input
                      type="text"
                      value={confirmationMessage}
                      onChange={(e) => {
                        setConfirmationMessage(e.target.value);
                        markDirty();
                      }}
                      placeholder="e.g. Your response has been recorded. Good job!"
                      className="w-full mt-1.5 h-10 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs bg-white dark:bg-slate-900 focus:border-[#1E293B] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* GROUP 4: Grading & Results */}
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#121620] overflow-hidden shadow-2xs">
              <button
                type="button"
                onClick={() =>
                  setOpenSettingsGroups((prev) => ({ ...prev, grading: !prev.grading }))
                }
                className="w-full px-5 py-4 sm:px-6 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
              >
                <div>
                  <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                    Grading &amp; Results
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Automatic vs manual review, grade release policy, visibility rules, and uniform MCQ points.
                  </p>
                </div>
                {openSettingsGroups.grading ? (
                  <ChevronDown size={18} className="text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight size={18} className="text-slate-400 shrink-0" />
                )}
              </button>

              {openSettingsGroups.grading && (
                <div className="px-5 pb-6 sm:px-6 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        Enable Graded Quiz Scoring
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Assign points and compute percentage scores for this assessment.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={makeQuiz}
                      onChange={(e) => {
                        setMakeQuiz(e.target.checked);
                        markDirty();
                      }}
                      className="w-5 h-5 accent-[#B91C1C] rounded cursor-pointer"
                    />
                  </div>

                  {/* Grading Mode */}
                  <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Grading Mode
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label
                        onClick={() => {
                          setGradingMode('automatic');
                          setReleaseGradesPolicy('immediate');
                          markDirty();
                        }}
                        className={`p-4 rounded-xl border cursor-pointer flex items-start gap-3 transition-all ${
                          gradingMode === 'automatic'
                            ? 'border-[#1E293B] dark:border-slate-300 bg-slate-50 dark:bg-slate-800/70'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name="settingsGradingMode"
                          checked={gradingMode === 'automatic'}
                          onChange={() => {
                            setGradingMode('automatic');
                            setReleaseGradesPolicy('immediate');
                          }}
                          className="mt-1 accent-[#B91C1C]"
                        />
                        <div>
                          <p className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                            Automatic Objective Grading
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Automatically score objective responses and show results immediately.
                          </p>
                        </div>
                      </label>

                      <label
                        onClick={() => {
                          setGradingMode('manual');
                          setReleaseGradesPolicy('manual');
                          markDirty();
                        }}
                        className={`p-4 rounded-xl border cursor-pointer flex items-start gap-3 transition-all ${
                          gradingMode === 'manual'
                            ? 'border-[#1E293B] dark:border-slate-300 bg-slate-50 dark:bg-slate-800/70'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name="settingsGradingMode"
                          checked={gradingMode === 'manual'}
                          onChange={() => {
                            setGradingMode('manual');
                            setReleaseGradesPolicy('manual');
                          }}
                          className="mt-1 accent-[#B91C1C]"
                        />
                        <div>
                          <p className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                            Manual Tutor Review
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Hold submissions for tutor marking before releasing grades.
                          </p>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Release Grades Policy */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Release Grades Policy
                    </span>
                    <div className="space-y-2 text-xs">
                      <label className="flex items-center gap-2.5 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <input
                          type="radio"
                          name="releasePolicy"
                          checked={releaseGradesPolicy === 'immediate'}
                          onChange={() => {
                            setReleaseGradesPolicy('immediate');
                            setGradingMode('automatic');
                            markDirty();
                          }}
                          className="accent-[#B91C1C]"
                        />
                        <span>Immediately after each student submission (Automatic Grading)</span>
                      </label>
                      <label className="flex items-center gap-2.5 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <input
                          type="radio"
                          name="releasePolicy"
                          checked={releaseGradesPolicy === 'manual'}
                          onChange={() => {
                            setReleaseGradesPolicy('manual');
                            markDirty();
                          }}
                          className="accent-[#B91C1C]"
                        />
                        <span>Later, after manual review (requires explicit tutor result release)</span>
                      </label>
                    </div>
                  </div>

                  {/* Respondent Visibility */}
                  <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Respondent Visibility
                    </span>
                    <div className="space-y-3">
                      <label className="flex items-center justify-between gap-3 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <div>
                          <p>Missed questions</p>
                          <p className="text-[11px] text-slate-500 font-normal">
                            Candidates can see which questions were answered incorrectly.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={showMissedQuestions}
                          onChange={(e) => {
                            setShowMissedQuestions(e.target.checked);
                            markDirty();
                          }}
                          className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                        />
                      </label>

                      <label className="flex items-center justify-between gap-3 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <div>
                          <p>Correct answers</p>
                          <p className="text-[11px] text-slate-500 font-normal">
                            Candidates can view correct answer keys after grades are released.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={showCorrectAnswers}
                          onChange={(e) => {
                            setShowCorrectAnswers(e.target.checked);
                            markDirty();
                          }}
                          className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                        />
                      </label>

                      <label className="flex items-center justify-between gap-3 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <div>
                          <p>Point values</p>
                          <p className="text-[11px] text-slate-500 font-normal">
                            Candidates can view total points and points received for each question.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={showPointValues}
                          onChange={(e) => {
                            setShowPointValues(e.target.checked);
                            markDirty();
                          }}
                          className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Uniform MCQ Points */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs font-semibold">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-slate-900 dark:text-white font-bold">
                          Uniform MCQ Point Value
                        </p>
                        <p className="text-[11px] text-slate-500 font-normal">
                          Set one consistent point value for all Multiple Choice questions.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums">
                        <input
                          type="number"
                          min={0.5}
                          max={100}
                          step="0.5"
                          value={uniformMcqInput}
                          onChange={(e) => handleUniformMcqInputChange(e.target.value)}
                          onBlur={() => {
                            if (parseValidPointValue(uniformMcqInput) === null) {
                              setUniformMcqInput(String(defaultPointValue));
                            }
                          }}
                          className="compact-inline-input w-16 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-center font-bold bg-white dark:bg-slate-900 tabular-nums focus:border-[#1E293B] focus:outline-none"
                        />
                        <span>points</span>
                        <button
                          type="button"
                          onClick={() => applyUniformMcqPoints()}
                          className="no-mobile-scale px-3 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-bold transition-colors whitespace-nowrap"
                        >
                          Apply to All MCQs ({mcqCount})
                        </button>
                      </div>
                    </div>

                    <label className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 cursor-pointer">
                      <div>
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Automatically keep all MCQs uniform
                        </p>
                        <p className="text-[11px] text-slate-500 font-normal">
                          When enabled, changing the point value above updates every MCQ question right away.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={uniformMcqPointsEnabled}
                        onChange={(e) => handleToggleUniformMcq(e.target.checked)}
                        className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer shrink-0"
                      />
                    </label>

                    {uniformMcqFeedback && (
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 size={14} className="shrink-0" />
                        <span>{uniformMcqFeedback}</span>
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Exact Student-End Assessment Preview Modal */}
      {showPreviewModal && (() => {
        const typeLabels = getWorkTypeLabels(workType, { title });
        const allowPause = canPauseAssessmentWorkType(workType);
        const formattedLimitTime = `${String(Math.max(1, Number(durationMinutes) || 0)).padStart(2, '0')}:00`;
        const resolvedTitle = title.trim() || 'Untitled Assessment';
        const resolvedSubject = subject.trim() || programTitle || 'Subject';
        const activeResources = learningResources.filter((r) => r.url.trim() || r.youtubeUrl.trim());
        const isAnswerFilled = (q: NativeQuestionData) => {
          const val = previewAnswers[q.id];
          if (Array.isArray(val)) return val.length > 0;
          return val !== undefined && val !== null && String(val).trim() !== '';
        };
        const answeredCount = questions.filter(isAnswerFilled).length;
        const previewLayout = resolveAssessmentLayout({ assessmentLayout }, questions);
        const contextMap = buildQuestionContextMap(previewLayout);
        const isImmediateRelease = gradingMode === 'automatic' && releaseGradesPolicy === 'immediate';
        const earnedScore = questions.reduce((acc, q) => {
          const ans = previewAnswers[q.id];
          const expected = Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [];
          if (['multiple_choice', 'single_choice', 'true_false', 'dropdown'].includes(q.type)) {
            if (Array.isArray(ans)) {
              const allMatched =
                expected.length > 0 &&
                expected.length === ans.length &&
                expected.every((id) => ans.includes(id));
              return allMatched ? acc + (Number(q.points) || 0) : acc;
            }
            return expected.includes(String(ans || '')) ? acc + (Number(q.points) || 0) : acc;
          }
          return acc;
        }, 0);
        const earnedPercent = totalMarks > 0 ? Math.round((earnedScore / totalMarks) * 100) : 0;

        const renderStudentQuestionInputs = (q: NativeQuestionData, variant: 'focused' | 'all') => {
          const selectedVal = previewAnswers[q.id];
          const correctIds = Array.isArray(q.correctOptionIds) ? q.correctOptionIds : [];
          const hasMultiCorrect = correctIds.length > 1 || q.type === 'checkboxes';

          if (['multiple_choice', 'single_choice', 'true_false', 'checkboxes'].includes(q.type)) {
            if (hasMultiCorrect) {
              return (
                <div className={variant === 'focused' ? 'space-y-2.5' : 'space-y-2'}>
                  {(q.options || []).map((opt) => {
                    const isSelected = Array.isArray(selectedVal) && selectedVal.includes(opt.id);
                    const isCorrectOpt = correctIds.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={previewSubmitted}
                        onClick={() => {
                          const current = Array.isArray(selectedVal) ? selectedVal : [];
                          const next = isSelected
                            ? current.filter((v) => v !== opt.id)
                            : [...current, opt.id];
                          setPreviewAnswers((p) => ({ ...p, [q.id]: next }));
                        }}
                        className={`w-full text-left rounded-xl ${
                          variant === 'focused' ? 'p-4 text-sm sm:text-[15px]' : 'p-3.5 text-xs sm:text-sm'
                        } font-medium cursor-pointer select-none flex items-center justify-between gap-3 transition-colors ${
                          isSelected
                            ? 'bg-slate-100 dark:bg-slate-800 border-2 border-[#1E293B] dark:border-slate-200 text-slate-900 dark:text-white font-semibold'
                            : 'bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <span className="leading-relaxed min-w-0 break-words">{opt.text}</span>
                        <span className="flex items-center gap-2 shrink-0">
                          {previewShowKey && isCorrectOpt && (
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                              Key
                            </span>
                          )}
                          <span
                            className={`w-5 h-5 rounded-md flex items-center justify-center border transition-colors ${
                              isSelected
                                ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                            }`}
                          >
                            {isSelected && <Check size={13} className="stroke-[3]" />}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            }

            return (
              <div className={variant === 'focused' ? 'space-y-2.5' : 'space-y-2'}>
                {(q.options || []).map((opt) => {
                  const isSelected = String(selectedVal || '') === String(opt.id);
                  const isCorrectOpt = correctIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={previewSubmitted}
                      onClick={() => setPreviewAnswers((p) => ({ ...p, [q.id]: opt.id }))}
                      className={`w-full text-left rounded-xl ${
                        variant === 'focused' ? 'p-4 text-sm sm:text-[15px]' : 'p-3.5 text-xs sm:text-sm'
                      } font-medium cursor-pointer select-none flex items-start justify-between gap-3 transition-colors ${
                        isSelected
                          ? 'bg-slate-100 dark:bg-slate-800 border-2 border-[#1E293B] dark:border-slate-200 text-slate-900 dark:text-white font-semibold'
                          : 'bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="flex items-start gap-3 min-w-0">
                        <span
                          className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isSelected && <span className="w-2 h-2 rounded-full bg-white" />}
                        </span>
                        <span className="leading-relaxed break-words">{opt.text}</span>
                      </span>
                      {previewShowKey && isCorrectOpt && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400 shrink-0 mt-0.5">
                          <Check size={11} /> Key
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          }

          if (q.type === 'dropdown') {
            return (
              <select
                disabled={previewSubmitted}
                value={String(selectedVal || '')}
                onChange={(e) => setPreviewAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 text-sm sm:text-base font-medium text-slate-900 dark:text-white outline-none focus:border-[#1E293B] dark:focus:border-slate-300 transition-colors"
              >
                <option value="">Select an option…</option>
                {(q.options || []).map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.text}
                  </option>
                ))}
              </select>
            );
          }

          if (q.type === 'link_submission') {
            return (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Link2 size={15} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                  Submit Project or Shared Link (Google Drive, Scratch, GitHub, Canva, etc.)
                </label>
                <input
                  type="url"
                  disabled={previewSubmitted}
                  value={String(selectedVal || '')}
                  onChange={(e) => setPreviewAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                  placeholder="https://drive.google.com/... or https://scratch.mit.edu/projects/..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#1E293B]"
                />
              </div>
            );
          }

          if (q.type === 'image_submission' || q.type === 'file_submission' || q.type === 'practical_task') {
            return (
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <Upload size={15} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                    Attach File Deliverable (PDF, Code, ZIP, Scratch .sb3, Screenshots)
                  </label>
                  <div className="flex flex-col items-center justify-center p-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center">
                    <Upload size={22} className="text-slate-400 mb-2" />
                    <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">
                      Click to select a file from your device
                    </p>
                  </div>
                </div>
                <textarea
                  rows={2}
                  disabled={previewSubmitted}
                  value={String(selectedVal || '')}
                  onChange={(e) => setPreviewAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                  placeholder="Add any notes or written response here…"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#1E293B]"
                />
              </div>
            );
          }

          if (q.type === 'learning_resource') {
            return (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 flex items-center gap-3 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Video size={18} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                <span>
                  Review the learning resource above carefully. No written answer is required for this step.
                </span>
              </div>
            );
          }

          return (
            <div className="space-y-2">
              <textarea
                rows={q.type === 'short_answer' ? 3 : 6}
                disabled={previewSubmitted}
                value={String(selectedVal || '')}
                onChange={(e) => setPreviewAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                placeholder={
                  q.type === 'short_answer'
                    ? 'Type your short answer here…'
                    : 'Type your detailed response here…'
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 text-sm sm:text-base text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-[#1E293B] dark:focus:border-slate-300 transition-colors leading-relaxed"
              />
              {previewShowKey && Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0 && (
                <p className="text-[11px] font-bold text-[#1E293B] dark:text-white">
                  Accepted Answer Key: {q.acceptedAnswers.join(', ')}
                </p>
              )}
            </div>
          );
        };

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
            <div className="bg-slate-50 dark:bg-[#0D1117] border border-slate-200 dark:border-slate-800 rounded-2xl max-w-5xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]">
              {/* Minimal Frame Exit Bar (Outside the Student Viewport) */}
              <div className="px-4 py-2 bg-white dark:bg-[#161B22] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <Eye size={14} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                  <span>Student View</span>
                </div>
                <div className="flex items-center gap-2">
                  {deliveryMode === 'NATIVE' && (
                    <button
                      type="button"
                      onClick={() => setPreviewShowKey((prev) => !prev)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                        previewShowKey
                          ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {previewShowKey ? 'Hide Key' : 'Answer Key'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPreviewModal(false)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    aria-label="Close preview"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Exact Student Viewport Body */}
              <div className="relative flex-1 overflow-y-auto bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
                {deliveryMode === 'EXTERNAL_LINK' ? (
                  <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
                    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm text-center space-y-4">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-[#1E293B] dark:text-slate-200">
                        <ExternalLink size={28} />
                      </div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                        {typeLabels.singular}
                      </p>
                      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                        {resolvedTitle}
                      </h1>
                      <p className="text-sm text-slate-600 dark:text-slate-300 max-w-lg mx-auto whitespace-pre-line">
                        {description.trim() ||
                          `This ${typeLabels.lowerSingular} is hosted externally. Click the button below to launch your ${typeLabels.lowerSingular}.`}
                      </p>
                      {activeResources.map((res, rIdx) => (
                        <div key={res.id || rIdx} className="text-left pt-2">
                          <EmbeddedLearningMedia
                            url={res.youtubeUrl.trim() || res.url.trim()}
                            title={res.title || 'Reference Learning Resource'}
                            hideExternalLink={true}
                          />
                        </div>
                      ))}
                      <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                        {externalUrl ? (
                          <a
                            href={externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-6 py-3 text-sm font-bold text-white hover:bg-red-800 shadow-sm"
                          >
                            Open {typeLabels.singular}
                            <ExternalLink size={16} />
                          </a>
                        ) : (
                          <span className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-200 dark:bg-slate-800 px-6 py-3 text-sm font-bold text-slate-500">
                            Open {typeLabels.singular}
                            <ExternalLink size={16} />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowPreviewModal(false)}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <ArrowLeft size={16} />
                          Return to Assessments
                        </button>
                      </div>
                    </section>
                  </main>
                ) : deliveryMode === 'CODING_LAB' ? (
                  <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
                    <header className="space-y-4 border-b border-slate-200 dark:border-slate-800 pb-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setShowPreviewModal(false)}
                          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                        >
                          <ArrowLeft size={15} />
                          <span>Assessments</span>
                        </button>
                        {hasTimeLimit && (
                          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B22] px-3 py-1.5 flex items-center gap-2">
                            <Clock size={14} className="text-slate-500 dark:text-slate-400" />
                            <span className="font-mono text-sm font-bold tabular-nums">
                              {formattedLimitTime}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                          <span className="text-[#B91C1C] dark:text-red-400">{typeLabels.singular}</span>
                          <span aria-hidden="true">·</span>
                          <span>{resolvedSubject}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums text-slate-700 dark:text-slate-300">
                            {totalMarks} {totalMarks === 1 ? 'mark' : 'marks'}
                          </span>
                        </div>
                        <h1 className="text-xl sm:text-2xl md:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight leading-snug break-words">
                          {resolvedTitle}
                        </h1>
                      </div>
                    </header>

                    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 sm:p-7 space-y-5 shadow-2xs">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[#B91C1C] dark:text-red-400 shrink-0">
                          <Code2 size={20} />
                        </div>
                        <div className="space-y-1 min-w-0">
                          <h2 className="text-base font-bold text-slate-900 dark:text-white">
                            Coding Lab Assessment Workspace
                          </h2>
                          <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                            {description.trim() ||
                              'Build your interactive Scratch project inside the protected Coding Lab editor and submit directly for grading.'}
                          </p>
                        </div>
                      </div>

                      {activeResources.map((res, rIdx) => (
                        <EmbeddedLearningMedia
                          key={res.id || rIdx}
                          url={res.youtubeUrl.trim() || res.url.trim()}
                          title={res.title || `Reference Material ${rIdx + 1}`}
                          hideExternalLink={true}
                        />
                      ))}

                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          Students launch straight into the full-screen Coding Lab workspace with these instructions and timer active.
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white">
                          <Play size={13} /> Open Coding Lab Workspace
                        </span>
                      </div>
                    </section>
                  </main>
                ) : (
                  <>
                    {/* Floating Countdown Timer matching StudentExamAttempt */}
                    {hasTimeLimit && !previewSubmitted && (
                      <div
                        role="timer"
                        aria-label={`Time left ${formattedLimitTime}`}
                        className="sticky top-3 float-right mr-3 sm:mr-5 z-20 rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-[#161B22]/95 px-3.5 py-2 shadow-md backdrop-blur-md"
                      >
                        <div className="flex items-center gap-2">
                          <Clock size={15} className="text-slate-500 dark:text-slate-400 shrink-0" />
                          <div className="leading-none">
                            <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                              Time left
                            </span>
                            <span className="font-mono text-sm sm:text-base font-bold tabular-nums">
                              {formattedLimitTime}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
                      {/* Clean Academic Overview Header matching StudentExamAttempt */}
                      <header
                        className={`space-y-4 border-b border-slate-200 dark:border-slate-800 pb-5 ${
                          hasTimeLimit && !previewSubmitted ? 'pr-28 sm:pr-36' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => setShowPreviewModal(false)}
                            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                          >
                            <ArrowLeft size={15} />
                            <span>Assessments</span>
                          </button>

                          {!previewSubmitted &&
                            (questions.length > 1 || hasRichAssessmentLayout(previewLayout)) && (
                            <div
                              role="group"
                              aria-label="Assessment viewing mode"
                              className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewViewMode('focused');
                                  setPreviewFocusedIdx((idx) =>
                                    Math.min(idx, Math.max(0, questions.length - 1))
                                  );
                                }}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                  previewViewMode === 'focused'
                                    ? 'bg-white dark:bg-[#161B22] text-slate-900 dark:text-white shadow-2xs'
                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                }`}
                              >
                                <Layers size={13} />
                                <span>One at a time</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setPreviewViewMode('all')}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                  previewViewMode === 'all'
                                    ? 'bg-white dark:bg-[#161B22] text-slate-900 dark:text-white shadow-2xs'
                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                }`}
                              >
                                <List size={13} />
                                <span>All questions</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                            <span className="text-[#B91C1C] dark:text-red-400">{typeLabels.singular}</span>
                            <span aria-hidden="true">·</span>
                            <span>{resolvedSubject}</span>
                            {!previewSubmitted && questions.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums text-slate-700 dark:text-slate-300">
                                  {answeredCount} of {questions.length} answered
                                </span>
                              </>
                            )}
                            {previewSubmitted && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="capitalize text-slate-700 dark:text-slate-300">
                                  {isImmediateRelease ? 'Result Released' : 'Submitted'}
                                </span>
                              </>
                            )}
                          </div>
                          <h1 className="text-xl sm:text-2xl md:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight leading-snug break-words">
                            {resolvedTitle}
                          </h1>
                        </div>
                      </header>

                      {/* Submitted State Matching StudentExamAttempt */}
                      {previewSubmitted ? (
                        <section className="space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 md:p-8 shadow-sm">
                          {isImmediateRelease ? (
                            <div className="space-y-6">
                              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
                                <div className="min-w-0">
                                  <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                                    <CheckCircle2 size={14} /> Official Released Performance Report
                                  </p>
                                  <h2 className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white break-words">
                                    {resolvedTitle}
                                  </h2>
                                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                                    {resolvedSubject} · Released immediately upon submission
                                  </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {!limitOneAttempt && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPreviewAnswers({});
                                        setPreviewSubmitted(false);
                                        setPreviewConfirmingSubmit(false);
                                        setPreviewFocusedIdx(0);
                                      }}
                                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-5 py-2.5 text-xs sm:text-sm font-bold text-white cursor-pointer"
                                    >
                                      <RotateCcw size={16} /> Retake {typeLabels.singular}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setPreviewSubmitted(false)}
                                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                                  >
                                    Back to Attempt
                                  </button>
                                </div>
                              </div>

                              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
                                <div className="p-4 text-center">
                                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                    Score Obtained
                                  </span>
                                  <span className="mt-1 block text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                                    {earnedScore} / {totalMarks}
                                  </span>
                                </div>
                                <div className="p-4 text-center">
                                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                    Percentage
                                  </span>
                                  <span className="mt-1 block text-xl sm:text-2xl font-black text-[#B91C1C] dark:text-red-400 tabular-nums">
                                    {earnedPercent}%
                                  </span>
                                </div>
                                <div className="p-4 text-center col-span-2 sm:col-span-1">
                                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                    Confirmation
                                  </span>
                                  <span className="mt-1 block text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">
                                    {confirmationMessage || 'Recorded'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="text-center py-6 space-y-4">
                              <CheckCircle2 size={48} className="mx-auto text-[#1E293B] dark:text-slate-200" />
                              <div>
                                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                                  {typeLabels.singular} Submitted Successfully
                                </h2>
                                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                                  {confirmationMessage ||
                                    `Your ${typeLabels.lowerSingular} submission has been securely recorded in the central academic ledger.`}
                                </p>
                              </div>
                              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 max-w-md mx-auto text-xs text-slate-800 dark:text-slate-200 space-y-1">
                                <p className="font-bold flex items-center justify-center gap-1.5 text-slate-900 dark:text-white">
                                  <Lock size={14} className="shrink-0 text-[#B91C1C] dark:text-red-400" />
                                  Awaiting Tutor Review &amp; Result Release
                                </p>
                                <p className="text-slate-600 dark:text-slate-300">
                                  Official scores, tutor remarks, and your printable performance report remain locked
                                  until your tutor reviews and releases the results.
                                </p>
                              </div>
                              <div className="pt-2 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3">
                                {!limitOneAttempt && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPreviewAnswers({});
                                      setPreviewSubmitted(false);
                                      setPreviewConfirmingSubmit(false);
                                      setPreviewFocusedIdx(0);
                                    }}
                                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-5 py-3 text-xs sm:text-sm font-bold text-white cursor-pointer"
                                  >
                                    <RotateCcw size={16} /> Retake {typeLabels.singular}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setShowPreviewModal(false)}
                                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                                >
                                  <ArrowLeft size={16} /> Return to Assessments
                                </button>
                              </div>
                            </div>
                          )}
                        </section>
                      ) : (
                        <>
                          {/* Focused One-at-a-Time Student View (Default) */}
                          {previewViewMode === 'focused' && questions.length > 0 ? (
                            (() => {
                              const safeIdx = Math.max(0, Math.min(questions.length - 1, previewFocusedIdx));
                              const currentQ = questions[safeIdx];
                              const ctx = contextMap[currentQ.id];
                              const secObj = ctx?.section || previewLayout.sections[ctx?.sectionIndex ?? 0];
                              const passageRangeLabel = (() => {
                                if (!ctx?.comprehension) return undefined;
                                const indices = ctx.comprehension.questionIds
                                  .map((id) => questions.findIndex((q) => q.id === id))
                                  .filter((i) => i >= 0)
                                  .sort((a, b) => a - b);
                                if (indices.length === 1) return `Question ${indices[0] + 1}`;
                                if (indices.length > 1) return `Questions ${indices[0] + 1}–${indices[indices.length - 1] + 1}`;
                                return undefined;
                              })();

                              return (
                                <section className="space-y-5 pb-6 max-w-3xl mx-auto">
                                  {(description.trim() || deliverables.trim() || activeResources.length > 0) && (
                                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 space-y-3.5">
                                      {description.trim() && (
                                        <div className="space-y-1">
                                          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                            {typeLabels.singular} Instructions
                                          </p>
                                          <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                                            {description}
                                          </p>
                                        </div>
                                      )}
                                      {deliverables.trim() && (
                                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                                          <p className="text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                                            Expected Deliverables
                                          </p>
                                          <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                                            {deliverables}
                                          </p>
                                        </div>
                                      )}
                                      {activeResources.map((res, rIdx) => (
                                        <div key={res.id || rIdx} className="space-y-1.5">
                                          {res.instructions && (
                                            <p className="text-xs text-slate-600 dark:text-slate-300">
                                              {res.instructions}
                                            </p>
                                          )}
                                          <EmbeddedLearningMedia
                                            url={res.youtubeUrl.trim() || res.url.trim()}
                                            title={res.title || `Learning Resource ${rIdx + 1}`}
                                            hideExternalLink={true}
                                          />
                                        </div>
                                      ))}
                                    </div>
                                  )}

                                  {/* Progress Bar */}
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400 tabular-nums">
                                      <span>
                                        Question {safeIdx + 1} of {questions.length}
                                      </span>
                                      <span>
                                        {answeredCount} of {questions.length} answered
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                      <div
                                        className="h-full bg-[#B91C1C] rounded-full transition-all duration-300"
                                        style={{
                                          width: `${Math.max(4, Math.min(100, ((safeIdx + 1) / questions.length) * 100))}%`,
                                        }}
                                      />
                                    </div>
                                  </div>

                                  {(() => {
                                    const trailingBlocks = ctx?.trailingContentBlocks || [];
                                    const trailingIds = new Set(trailingBlocks.map((b) => b.id));
                                    const leadingBlocks = (
                                      ctx?.activeContentBlocks ||
                                      ctx?.precedingContentBlocks ||
                                      []
                                    ).filter((b) => !trailingIds.has(b.id));

                                    return (
                                      <>
                                        {secObj && (
                                          <SectionBanner
                                            section={secObj}
                                            sectionIndex={ctx?.sectionIndex ?? 0}
                                            totalSections={previewLayout.sections.length}
                                            compact
                                          />
                                        )}
                                        {leadingBlocks.map((blk) => (
                                          <ContentBlockCard key={blk.id} block={blk} compact />
                                        ))}
                                        {ctx?.comprehension && (
                                          <ComprehensionPassagePanel
                                            comprehension={ctx.comprehension}
                                            questionRangeLabel={passageRangeLabel}
                                          />
                                        )}
                                      </>
                                    );
                                  })()}

                                  {/* Focused Question Card */}
                                  <article className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 sm:p-7 shadow-2xs space-y-6">
                                    <div className="flex items-start justify-between gap-4">
                                      <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white leading-relaxed whitespace-pre-line">
                                        <span className="text-[#B91C1C] dark:text-red-400 font-bold mr-2 tabular-nums">
                                          {safeIdx + 1}.
                                        </span>
                                        {currentQ.prompt || (
                                          <span className="italic text-slate-400">Untitled question prompt</span>
                                        )}
                                      </h2>
                                      {showPointValues && currentQ.points > 0 && (
                                        <span className="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                          {currentQ.points} {currentQ.points === 1 ? 'mark' : 'marks'}
                                        </span>
                                      )}
                                    </div>

                                    {currentQ.deliverableInstructions && (
                                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line">
                                        {currentQ.deliverableInstructions}
                                      </div>
                                    )}

                                    {renderStudentQuestionInputs(currentQ, 'focused')}
                                  </article>

                                  {(ctx?.trailingContentBlocks || []).map((blk) => (
                                    <ContentBlockCard key={blk.id} block={blk} compact />
                                  ))}

                                  {/* Navigation Controls */}
                                  <div className="flex items-center justify-between pt-1">
                                    <button
                                      type="button"
                                      disabled={safeIdx === 0}
                                      onClick={() => setPreviewFocusedIdx((i) => Math.max(0, i - 1))}
                                      className="inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                    >
                                      <ChevronLeft size={16} /> Previous
                                    </button>
                                    {safeIdx < questions.length - 1 ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewFocusedIdx((i) => Math.min(questions.length - 1, i + 1))
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 text-white font-semibold px-6 py-2.5 text-sm transition-colors cursor-pointer"
                                      >
                                        Next <ChevronRight size={16} />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setPreviewConfirmingSubmit(true)}
                                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white font-semibold px-6 py-2.5 text-sm transition-colors cursor-pointer"
                                      >
                                        Review &amp; Finish <ChevronRight size={16} />
                                      </button>
                                    )}
                                  </div>

                                  {/* Question Number Navigator */}
                                  {questions.length > 1 && (
                                    <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                                      {questions.map((q, idx) => {
                                        const isCurrent = idx === safeIdx;
                                        const isAns = isAnswerFilled(q);
                                        return (
                                          <button
                                            key={q.id}
                                            type="button"
                                            onClick={() => setPreviewFocusedIdx(idx)}
                                            className={`no-mobile-scale w-9 h-9 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center transition-colors border cursor-pointer ${
                                              isCurrent
                                                ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                                                : isAns
                                                ? 'bg-slate-900/10 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'
                                                : 'bg-white dark:bg-[#161B22] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400'
                                            }`}
                                          >
                                            {idx + 1}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </section>
                              );
                            })()
                          ) : (
                            /* All Questions Document View */
                            <div className="space-y-6">
                              {(description.trim() || deliverables.trim()) && (
                                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-5 text-sm text-slate-700 dark:text-slate-200 space-y-3">
                                  {description.trim() && (
                                    <div className="space-y-1">
                                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                        {typeLabels.singular} Instructions
                                      </p>
                                      <p className="leading-relaxed whitespace-pre-line break-words">
                                        {description}
                                      </p>
                                    </div>
                                  )}
                                  {deliverables.trim() && (
                                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                                      <p className="text-xs font-semibold text-[#B91C1C] dark:text-red-400">
                                        Expected Deliverables
                                      </p>
                                      <p className="leading-relaxed whitespace-pre-line break-words">
                                        {deliverables}
                                      </p>
                                    </div>
                                  )}
                                </section>
                              )}

                              {activeResources.map((res, rIdx) => (
                                <section
                                  key={res.id || rIdx}
                                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] p-4 sm:p-5 space-y-2"
                                >
                                  {res.instructions && (
                                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                                      {res.instructions}
                                    </p>
                                  )}
                                  <EmbeddedLearningMedia
                                    url={res.youtubeUrl.trim() || res.url.trim()}
                                    title={res.title || `Learning Resource ${rIdx + 1}`}
                                    hideExternalLink={true}
                                  />
                                </section>
                              ))}

                              {(() => {
                                const qMap = new Map<string, { q: NativeQuestionData; idx: number }>();
                                questions.forEach((q, idx) => qMap.set(q.id, { q, idx }));
                                const renderAllQuestionCard = (q: NativeQuestionData, i: number) => (
                                  <article
                                    key={q.id || i}
                                    className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2 sm:gap-4">
                                      <div className="space-y-1 min-w-0">
                                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                          Item {i + 1} · {q.type.replace(/_/g, ' ')}
                                        </p>
                                        <h2 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base whitespace-pre-wrap break-words">
                                          {i + 1}.{' '}
                                          {q.prompt || (
                                            <span className="italic text-slate-400">Untitled question prompt</span>
                                          )}
                                        </h2>
                                      </div>
                                      {showPointValues && (
                                        <span className="self-start text-xs font-bold tabular-nums text-[#1E293B] dark:text-slate-200 shrink-0">
                                          {q.points} {q.points === 1 ? 'mark' : 'marks'}
                                        </span>
                                      )}
                                    </div>
                                    {q.deliverableInstructions && (
                                      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                                        {q.deliverableInstructions}
                                      </div>
                                    )}
                                    {renderStudentQuestionInputs(q, 'all')}
                                  </article>
                                );

                                return (
                                  <div className="space-y-6">
                                    {previewLayout.sections.map((section, secIdx) => (
                                      <div key={section.id} className="space-y-4">
                                        <SectionBanner
                                          section={section}
                                          sectionIndex={secIdx}
                                          totalSections={previewLayout.sections.length}
                                        />
                                        {section.items.map((item) => {
                                          if (item.kind === 'content') {
                                            return <ContentBlockCard key={item.id} block={item} />;
                                          }
                                          if (item.kind === 'comprehension') {
                                            const childEntries = item.questionIds
                                              .map((qid) => qMap.get(qid))
                                              .filter(Boolean) as Array<{ q: NativeQuestionData; idx: number }>;
                                            const rangeLabel =
                                              childEntries.length === 1
                                                ? `Question ${childEntries[0].idx + 1}`
                                                : childEntries.length > 1
                                                ? `Questions ${childEntries[0].idx + 1}–${childEntries[childEntries.length - 1].idx + 1}`
                                                : undefined;
                                            return (
                                              <div key={item.id} className="space-y-4">
                                                <ComprehensionPassagePanel
                                                  comprehension={item}
                                                  questionRangeLabel={rangeLabel}
                                                />
                                                <div className="space-y-4">
                                                  {childEntries.map(({ q, idx }) => renderAllQuestionCard(q, idx))}
                                                </div>
                                              </div>
                                            );
                                          }
                                          if (item.kind === 'question') {
                                            const entry = qMap.get(item.questionId);
                                            if (!entry) return null;
                                            return renderAllQuestionCard(entry.q, entry.idx);
                                          }
                                          return null;
                                        })}
                                      </div>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          )}

                          {/* Sticky Student Autosave & Submit Footer matching StudentExamAttempt */}
                          <footer className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-md p-3.5 sm:p-4 shadow-md space-y-3">
                            {previewConfirmingSubmit ? (
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-800/70 p-3">
                                <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                                  Submit your {typeLabels.lowerSingular} now? Submissions are sent directly to your
                                  tutor for grading.
                                </p>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewConfirmingSubmit(false)}
                                    className="flex-1 sm:flex-initial rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPreviewConfirmingSubmit(false);
                                      setPreviewSubmitted(true);
                                    }}
                                    className="flex-1 sm:flex-initial rounded-xl bg-[#B91C1C] px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-red-800 cursor-pointer"
                                  >
                                    Confirm {typeLabels.submitLabel}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                                  All progress saved
                                </span>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    className="flex-1 sm:flex-initial rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200"
                                  >
                                    Save Progress
                                  </button>
                                  {allowPause && (
                                    <button
                                      type="button"
                                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200"
                                    >
                                      <span>Pause &amp; Exit</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setPreviewConfirmingSubmit(true)}
                                    className="flex-1 sm:flex-initial rounded-xl bg-[#B91C1C] px-5 sm:px-6 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-red-800 shadow-xs cursor-pointer"
                                  >
                                    {typeLabels.submitLabel}
                                  </button>
                                </div>
                              </div>
                            )}
                          </footer>
                        </>
                      )}
                    </main>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Recipient Selector Modal */}
      <RecipientSelectorModal
        isOpen={showRecipientModal}
        onClose={() => setShowRecipientModal(false)}
        availableSchools={assignedSchools}
        availablePrivateStudents={assignedPrivateStudents}
        schoolStudents={assignedSchoolStudents}
        programsMap={programsMap}
        initialSelectedSchoolIds={targetSchoolIds}
        initialSelectedStudentIds={targetStudentIds}
        initialExcludedStudentIds={excludedStudentIds}
        initialClassScopeMode={
          gradeTargetMode === 'RANGE'
            ? 'RANGE'
            : gradeTargetMode === 'SPECIFIC' && classIds.length > 0
            ? 'SELECTED'
            : 'ALL'
        }
        initialGradeRange={gradeRange}
        initialSelectedClasses={classIds}
        initialTargetProgramIds={targetProgramIds}
        isTutor={isTutor}
        onConfirm={(res) => {
          setTargetSchoolIds(res.targetSchoolIds);
          setTargetStudentIds(res.targetStudentIds);
          setExcludedStudentIds(res.excludedStudentIds || []);
          setRecipientMode(res.recipientMode);
          setGradeTargetMode(res.gradeTargetMode);
          setGradeRange(res.gradeRange);
          setClassIds(res.selectedClasses || []);
          setTargetProgramIds(res.targetProgramIds || []);
          setTargetProgramTitles(res.targetProgramTitles || []);
          if (res.gradeTargetMode === 'ALL') {
            setTargetClass('all');
          } else if (res.selectedClasses && res.selectedClasses.length > 0) {
            setTargetClass(res.selectedClasses[0]);
          }
          if (res.targetProgramIds && res.targetProgramIds.length > 0) {
            const firstProg = programsMap.get(res.targetProgramIds[0]);
            if (firstProg) {
              setProgramId(firstProg.id);
              setProgramTitle(firstProg.title);
            }
          }
          markDirty();
          setShowRecipientModal(false);
        }}
      />

      {/* Import Questions Modal (Text, CSV, Bank) */}
      <ImportQuestionsModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImportQuestions={handleImportBatchQuestions}
        questionBankItems={questionBankItems}
        defaultPointValue={defaultPointValue}
      />

      {/* Confirmation Modal for Header Manual Status Change */}
      {pendingHeaderStatusChange && onChangeAssessmentStatus && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {pendingHeaderStatusChange === 'completed'
                    ? 'Close Assessment?'
                    : status === 'completed'
                    ? 'Reopen Assessment?'
                    : 'Activate Assessment?'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                  {title || 'Untitled Assessment'}
                </p>
              </div>
              <button
                type="button"
                disabled={manualStatusBusy}
                onClick={() => setPendingHeaderStatusChange(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
              >
                <X size={16} />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
              {pendingHeaderStatusChange === 'completed'
                ? 'Learners will no longer be able to start or submit responses while this assessment is closed. All existing learner submissions, scores, attempts, and assessment history will remain intact and accessible.'
                : 'This assessment will become active and available again to eligible learners according to its target school, class, programme, or learner settings. Existing learner submissions, scores, and attempt limits will be preserved.'}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={manualStatusBusy}
                onClick={() => setPendingHeaderStatusChange(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={manualStatusBusy}
                onClick={async () => {
                  const target = pendingHeaderStatusChange;
                  setManualStatusBusy(true);
                  try {
                    await onChangeAssessmentStatus(target);
                    setStatus(target);
                    setPendingHeaderStatusChange(null);
                  } catch {
                    // Error handled by parent toast banner
                  } finally {
                    setManualStatusBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors disabled:opacity-60 ${
                  pendingHeaderStatusChange === 'completed'
                    ? 'bg-[#991B1B] hover:bg-[#7F1D1D]'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {manualStatusBusy
                  ? 'Updating...'
                  : pendingHeaderStatusChange === 'completed'
                  ? 'Close Assessment'
                  : status === 'completed'
                  ? 'Reopen Assessment'
                  : 'Activate Assessment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* On-Screen Pop-Up Notification on Successful Publish / Schedule */}
      {publishPopup && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assessment-publish-popup-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121620] border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={24} />
                </div>
                <div>
                  <h3
                    id="assessment-publish-popup-title"
                    className="text-base font-black text-slate-900 dark:text-white"
                  >
                    {publishPopup.title}
                  </h3>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {publishPopup.status === 'active'
                      ? 'Published & Active'
                      : publishPopup.status === 'scheduled'
                      ? 'Scheduled'
                      : publishPopup.status === 'completed'
                      ? 'Closed (Inactive) • Scores Synced'
                      : 'Archived • Scores Synced'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPublishPopup(null)}
                aria-label="Dismiss notification"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {publishPopup.subtitle}
            </p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPublishPopup(null);
                  onBackToOverview();
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                Close Assessment
              </button>
              <button
                type="button"
                onClick={() => setPublishPopup(null)}
                className="px-4 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold transition-colors"
              >
                Stay on Assessment
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewCodingAttempt && (
        <CodingLabSubmissionReviewModal
          open={Boolean(reviewCodingAttempt)}
          assessmentId={initialExam?.id || ''}
          assessmentTitle={title || initialExam?.title || 'Coding Lab Assessment'}
          attempt={reviewCodingAttempt}
          maxScore={totalMarks}
          canGrade={true}
          actorRole={isTutor ? 'TUTOR' : 'ADMIN'}
          onClose={() => setReviewCodingAttempt(null)}
          onGraded={() => {
            setSaveBannerMessage('Coding Lab grade and feedback saved.');
            setTimeout(() => setSaveBannerMessage(''), 4000);
          }}
        />
      )}

      {deliveryMode === 'EXTERNAL_LINK' && initialExam?.id && (
        <ExternalExamResultModal
          open={externalResultModalOpen}
          onClose={() => setExternalResultModalOpen(false)}
          examId={String(initialExam.id)}
          examTitle={title || initialExam.title || 'External Assessment'}
          defaultMaxScore={totalMarks || 100}
          students={externalResultCandidates}
          existingAttempts={examAttempts}
          initialStudentId={externalResultInitialStudentId}
          onSaved={() => {
            setSaveBannerMessage('External exam result saved.');
            setTimeout(() => setSaveBannerMessage(''), 4000);
          }}
        />
      )}
    </div>
  );
};
