export type CanonicalClassName =
  | "Early Years"
  | "Grade 1"
  | "Grade 2"
  | "Grade 3"
  | "Grade 4"
  | "Grade 5"
  | "Grade 6"
  | "Grade 7"
  | "Grade 8"
  | "Grade 9"
  | "Grade 10"
  | "Grade 11"
  | "Grade 12"
  | "University (Undergraduate)"
  | "Graduate (BSc, HND, ND, etc.)";

export const OBJECTIVE: Set<string>;
export const MANUAL_DELIVERABLE_TYPES: Set<string>;
export const TYPES: Set<string>;
export const CANONICAL_CLASSES: CanonicalClassName[];

export function normalizeClassName(input: unknown, fallback?: string): string;
export function isCanonicalClass(input: unknown): boolean;
export function normalizeClassList(input: unknown): string[];
export function expandGradeRange(fromClass: unknown, toClass: unknown): string[];
export function formatNormalizedClassDisplay(input: unknown, fallback?: string): string;
export function classesMatch(
  studentClass: unknown,
  targetClasses: unknown,
  options?: { allowEmptyTarget?: boolean }
): boolean;

export function isAssessmentStudentRole(role: unknown): boolean;
export function isSchoolAdminRole(role: unknown): boolean;
export function isTutorRole(role: unknown): boolean;
export function isPlatformAdminRole(role: unknown): boolean;
export function canAuthorOrMutateExam(role: unknown): boolean;
export function canManageExamRecord(
  examOrOpts: any,
  callerUid?: string,
  callerRole?: string,
  assignedSchoolIds?: string[]
): boolean;
export function resolveExamDeletionMode(attemptCount: number): "archive" | "delete";
export function resolvePartnerSchoolName(...candidates: unknown[]): string;
export function resolveAttemptQuestions(exam: any, attempt?: any): any[];
export function computeExamMaxScore(exam: any, attempt?: any): number;
export function calculateScorePercentage(score: unknown, maxScore: unknown): number;
export function calculateGradeLetter(percentage: number): string;

export interface ScoreSummary {
  score: number | null;
  maxScore: number;
  percentage: number | null;
  percentageLabel: string;
  fractionLabel: string;
  summaryLabel: string;
  display: string;
  grade: string;
}

export function formatScoreSummary(score: unknown, maxScore: unknown): ScoreSummary;

export interface NormalizedQuestion {
  id: string;
  type: "single_choice" | "multiple_choice" | "true_false" | "dropdown" | "short_answer" | "essay";
  prompt: string;
  options: Array<{ id: string; text: string }>;
  correctOptionIds: string[];
  acceptedAnswers: string[];
  points: number;
  required: boolean;
  explanation?: string;
}

export function normalizeQuestions(
  input: unknown,
  gradingMode?: string
):
  | { questions: NormalizedQuestion[]; maxScore: number; error?: never }
  | { error: string; questions?: never; maxScore?: never };

export function normalizeDeliveryMode(
  input: unknown,
  fallbackExam?: Record<string, any> | null
): "NATIVE" | "EXTERNAL_LINK" | "CODING_LAB";

export function validateExternalExamUrl(
  input: unknown
): { valid: true; url: string; error?: never } | { valid: false; error: string; url?: never };

export function validateExamCreationPayload(
  body?: Record<string, any>,
  existingDoc?: Record<string, any> | null
):
  | {
      deliveryMode: "NATIVE" | "EXTERNAL_LINK" | "CODING_LAB";
      title: string;
      subject: string;
      description: string;
      externalUrl: string;
      classIds: string[];
      questions: NormalizedQuestion[];
      questionCount: number;
      maxScore: number;
      durationMinutes: number | null;
      hasTimeLimit?: boolean;
      hasPasscode?: boolean;
      workType?: AcademicWorkType;
      releaseGradesPolicy?: "immediate" | "manual";
      deliverables?: string;
      resourceTitle?: string;
      resourceUrl?: string;
      videoUrl?: string;
      learningResources?: Array<{
        id: string;
        title: string;
        instructions?: string;
        url: string;
        youtubeUrl?: string;
      }>;
      programId?: string;
      programName?: string;
      programTitle?: string;
      subProgramName?: string;
      gradingMode: "automatic" | "manual";
      codingLabConfig?: Record<string, any> | null;
      status: string;
      error?: never;
    }
  | { error: string };

export function gradeAnswers(
  exam: { gradingMode?: string; questions?: Array<any> },
  answers?: Record<string, any>
): {
  score: number;
  maxScore: number;
  percentage: number;
  autoGraded: boolean;
  questionResults: Array<Record<string, any>>;
};

export interface AttemptTimingUpdateResult {
  changed: boolean;
  previousDurationMinutes?: number;
  allocatedDurationMinutes?: number;
  durationDeltaMinutes?: number;
  deadlineAt?: string | null;
  remainingSecondsAtPause?: number;
}

export function computeUpdatedAttemptTiming(
  exam: Record<string, any>,
  attempt: Record<string, any>,
  previousDurationMinutes?: number | null
): AttemptTimingUpdateResult;

export interface RecalculatedAttemptResult {
  skipped: boolean;
  changed: boolean;
  isSubmitted: boolean;
  score?: number;
  maxScore?: number;
  percentage?: number;
  questionResults?: Array<Record<string, any>>;
  questionsSnapshot?: Array<Record<string, any>>;
  assessmentLayoutSnapshot?: AssessmentLayout;
  deadlineAt?: string | null;
  allocatedDurationMinutes?: number;
  durationDeltaMinutes?: number;
  remainingSecondsAtPause?: number;
}

export function recalculateAttemptForUpdatedExam(
  exam: Record<string, any>,
  attempt: Record<string, any>,
  options?: { previousDurationMinutes?: number | null }
): RecalculatedAttemptResult;

export function schoolSafeQuestion(question: Record<string, any>): {
  id: string;
  prompt: string;
  type: string;
  points: number;
  options: Array<{ id: string; text: string }>;
};

export function schoolSafeQuestionResult(result: Record<string, any>): {
  questionId: string;
  correct?: boolean;
  manualReview: boolean;
  pointsAwarded: number;
  maxPoints: number;
};

export function attemptBelongsToLinkedChild(
  attempt: Record<string, any>,
  child: { id: string; studentUid: string }
): boolean;

export function answersForFinalization<T extends Record<string, any>>(
  currentAnswers?: T,
  requestedAnswers?: T,
  deadlinePassed?: boolean
): T;

export type AcademicWorkType = "ASSIGNMENT" | "ACTIVITY" | "TEST" | "EXAMINATION";
export const WORK_TYPES: AcademicWorkType[];

export function normalizeWorkType(
  input: unknown,
  fallbackObj?: Record<string, any> | null
): AcademicWorkType;

export function validateWorkTypeTransition(
  existingRecordOrOpts: Record<string, any> | null | undefined,
  nextWorkType?: unknown,
  attemptCount?: number
): {
  allowed: boolean;
  workType?: AcademicWorkType;
  requiresConfirmation?: boolean;
  previousWorkType?: AcademicWorkType;
  requestedWorkType?: AcademicWorkType;
  reason?: string;
  error?: string;
};

export function normalizeRecipientTargets(
  body?: Record<string, any>,
  existingDoc?: Record<string, any> | null
): {
  recipientMode: "SCHOOL_CLASS" | "PRIVATE_LEARNERS" | "MULTI_TARGET";
  schoolId: string;
  targetSchoolIds: string[];
  schoolIds: string[];
  classIds: string[];
  targetClass: string;
  gradeTargetMode: "ALL" | "SPECIFIC" | "RANGE";
  gradeRange: { from: string; to: string } | null;
  targetProgramIds: string[];
  targetProgramTitles: string[];
  targetStudentIds: string[];
  excludedStudentIds: string[];
};

export function isStudentEligibleForWork(
  studentOrOpts?: Record<string, any>,
  workItem?: Record<string, any>
): boolean;

export interface BulkStudentParsedRow {
  rowNumber: number;
  fullName: string;
  rawClass: string;
  canonicalClass: string;
  className: string;
  isValidClass: boolean;
  programme: string;
  programName: string;
  email: string;
  username: string;
  status?: "READY" | "DUPLICATE_EXISTING" | "DUPLICATE_IN_BATCH" | "INVALID";
  errors?: string[];
  isValid?: boolean;
  valid?: boolean;
}

export function parseBulkStudentText(
  rawText: string,
  defaultProgramme?: string
): BulkStudentParsedRow[];

export function validateBulkStudentRows(
  rows: Array<Partial<BulkStudentParsedRow>>,
  existingStudentsOrOpts?: Array<Record<string, any>> | {
    existingStudents?: Array<Record<string, any>>;
    existingUsernames?: Iterable<string>;
    existingEmails?: Iterable<string>;
  }
): BulkStudentParsedRow[] & {
  rows: BulkStudentParsedRow[];
  validCount: number;
  invalidCount: number;
};

export function buildAttendanceRecordKey(params?: {
  studentId?: string;
  dateKey?: string;
  date?: string;
  scheduleId?: string;
}): string;

export type AgreementCategory = "PROPOSAL" | "COMMUNICATION" | "CONTRACT";
export type AgreementStatus =
  | "DRAFT"
  | "SHARED"
  | "UNDER_DISCUSSION"
  | "REVISION_REQUESTED"
  | "AGREED"
  | "SIGNED"
  | "DECLINED"
  | "ACTIVE"
  | "EXPIRED"
  | "SUPERSEDED"
  | "ARCHIVED";

export const AGREEMENT_CATEGORIES: AgreementCategory[];
export const AGREEMENT_STATUSES: AgreementStatus[];

export function createAgreementVersionSnapshot(
  agreement: Record<string, any>,
  actor?: { uid?: string; name?: string }
): {
  versionNumber: number;
  immutable: boolean;
  title: string;
  category: AgreementCategory;
  status: AgreementStatus;
  contentHtml: string;
  content: string;
  effectiveDate: string;
  expiryDate: string;
  attachmentUrl: string;
  summary: string;
  createdAt: string;
  createdBy: string;
  createdByName: string;
};

export function canAccessAgreement(
  agreementOrOpts: Record<string, any>,
  actor?: { uid?: string; role?: string; schoolId?: string }
): boolean;

export function shouldAutoReleaseAttemptResult(
  exam?: Record<string, any> | null,
  grading?: Record<string, any> | null
): boolean;

export function isAttemptResultReleased(
  attempt?: Record<string, any> | null,
  exam?: Record<string, any> | null
): boolean;

export function canViewOrPrintAttemptResult(
  attempt?: Record<string, any> | null,
  callerRole?: unknown,
  exam?: Record<string, any> | null
): boolean;

export interface WorkTypeLabels {
  code: AcademicWorkType;
  workType: AcademicWorkType;
  singular: "Assignment" | "Activity" | "Test" | "Examination";
  plural: "Assignments" | "Activities" | "Tests" | "Examinations";
  lowerSingular: "assignment" | "activity" | "test" | "examination";
  lowerPlural: "assignments" | "activities" | "tests" | "examinations";
  articleSingular: "an assignment" | "an activity" | "a test" | "an examination";
  startLabel: "Start Assignment" | "Start Activity" | "Start Test" | "Start Examination";
  startCta: "Start Assignment" | "Start Activity" | "Start Test" | "Start Examination";
  resumeLabel: "Resume Assignment" | "Resume Activity" | "Resume Test" | "Resume Examination";
  resumeCta: "Resume Assignment" | "Resume Activity" | "Resume Test" | "Resume Examination";
  submitLabel: "Submit Assignment" | "Submit Activity" | "Submit Test" | "Submit Examination";
  submitCta: "Submit Assignment" | "Submit Activity" | "Submit Test" | "Submit Examination";
  unlockAndStartCta: "Unlock & Start Assignment" | "Unlock & Start Activity" | "Unlock & Start Test" | "Unlock & Start Examination";
  publishCta: "Publish Assignment" | "Publish Activity" | "Publish Test" | "Publish Examination";
  reportTitle: string;
}

export function getWorkTypeLabels(
  input?: unknown,
  fallbackObj?: Record<string, any> | null
): WorkTypeLabels;

export interface StudentEnrolmentClassification {
  category: "school" | "private_parent" | "private_individual" | "unclassified";
  isSchool: boolean;
  isPrivate: boolean;
  privateSubType: "parent" | "individual" | null;
  privateLabel: string;
}

export function classifyStudentEnrolment(
  studentRecord?: Record<string, any> | null,
  options?: {
    docSource?: string;
    knownSchoolIds?: Set<string> | string[];
    knownParentIds?: Set<string>;
    knownParentEmails?: Set<string>;
    knownParentChildIds?: Set<string>;
  }
): StudentEnrolmentClassification;

export function isAttemptOverdueForExpiry(
  attempt?: Record<string, any> | null,
  exam?: Record<string, any> | null,
  nowMs?: number
): boolean;

export function isExamPastEffectiveDeadline(
  exam?: Record<string, any> | null,
  nowMs?: number
): boolean;

export type CanonicalExamStatus = "draft" | "scheduled" | "active" | "completed" | "archived";

export function resolveCanonicalExamStatus(
  exam?: Record<string, any> | null,
  nowMs?: number
): CanonicalExamStatus;

export function mergeExamRecordByPrecedence(
  existing?: Record<string, any> | null,
  incoming?: Record<string, any> | null,
  incomingSource?: "jdiExams" | "schoolExams" | "exams",
  nowMs?: number
): Record<string, any>;

export type AssessmentContentBlockType = "instruction" | "text";

export interface AssessmentQuestionRefItem {
  id: string;
  kind: "question";
  questionId: string;
}

export interface AssessmentContentBlockItem {
  id: string;
  kind: "content";
  blockType: AssessmentContentBlockType;
  title?: string;
  body: string;
}

export interface AssessmentComprehensionItem {
  id: string;
  kind: "comprehension";
  title?: string;
  body: string;
  questionIds: string[];
}

export type AssessmentSectionItem =
  | AssessmentQuestionRefItem
  | AssessmentContentBlockItem
  | AssessmentComprehensionItem;

export interface AssessmentSection {
  id: string;
  title: string;
  description?: string;
  items: AssessmentSectionItem[];
}

export interface AssessmentLayout {
  version: 1;
  sections: AssessmentSection[];
}

export interface QuestionContextEntry {
  section: AssessmentSection;
  sectionIndex: number;
  comprehension: AssessmentComprehensionItem | null;
  comprehensionQuestionIndex: number;
  comprehensionQuestionTotal: number;
  precedingContentBlocks: AssessmentContentBlockItem[];
  trailingContentBlocks?: AssessmentContentBlockItem[];
  activeContentBlocks?: AssessmentContentBlockItem[];
}

export function hasRichAssessmentLayout(layout?: unknown): boolean;

export function buildDefaultAssessmentLayout(questions?: Array<Record<string, any>>): AssessmentLayout;

export function normalizeAssessmentLayout(
  rawLayout: unknown,
  questions?: Array<Record<string, any>>,
  options?: { dropUnknownQuestions?: boolean }
): { layout: AssessmentLayout; error?: never } | { error: string; layout?: never };

export function resolveAssessmentLayout(
  examOrAttempt?: Record<string, any> | null,
  questions?: Array<Record<string, any>>
): AssessmentLayout;

export function shuffleArrayWithRng<T>(items: T[], rng?: () => number): T[];

export function generateAttemptOrdering(
  exam?: Record<string, any> | null,
  questions?: Array<Record<string, any>>,
  rng?: () => number
): {
  questionOrder: string[];
  optionOrderMap: Record<string, string[]>;
  assessmentLayoutSnapshot: AssessmentLayout;
  questionOrderByGroup: Record<string, string[]>;
};

export function buildQuestionContextMap(
  layout?: AssessmentLayout | null
): Record<string, QuestionContextEntry>;

export function canPauseAssessmentWorkType(workType?: unknown): boolean;




