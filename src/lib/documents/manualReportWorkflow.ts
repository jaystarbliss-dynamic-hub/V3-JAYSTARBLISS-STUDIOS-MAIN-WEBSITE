/**
 * Manual Performance Report Workflow State & Authorization Helpers
 *
 * Pure, testable logic governing:
 * - School vs Private learner classification & filtering
 * - Strict authorized recipient resolution (Private learners -> Parent/Guardian only;
 *   School learners -> linked Parent/Guardian and/or School Admin / Both)
 * - Dependent revalidation when switching learner/school without erasing document body
 * - Blank document default detection & non-empty template overwrite protection
 */

export type AuthorizedReportRecipientScope =
  | 'PARENT_GUARDIAN'
  | 'SCHOOL_ADMIN'
  | 'BOTH'
  | 'STUDENT_SELF';

export type LearnerCategoryType = 'SCHOOL' | 'PRIVATE';

export interface AuthorizedSchoolOption {
  id: string;
  name: string;
  adminUid?: string;
  adminName?: string;
  adminEmail?: string;
}

export interface AuthorizedLearnerOption {
  id: string;
  uid?: string;
  studentCode?: string;
  studentEmail?: string;
  name: string;
  enrolmentCategory?: 'SCHOOL' | 'PRIVATE' | 'school' | 'parent' | 'individual' | string;
  className?: string;
  programmeName?: string;
  schoolId?: string;
  schoolName?: string;
  schoolAdminUid?: string;
  schoolAdminName?: string;
  schoolAdminEmail?: string;
  parentId?: string;
  parentUid?: string;
  parentEmail?: string;
  parentName?: string;
}

export interface AuthorizedRecipientOption {
  scope: AuthorizedReportRecipientScope;
  label: string;
  description: string;
  recipientDisplayName: string;
  available: boolean;
}

export interface ResolvedRecipientInfo {
  hasParent: boolean;
  parentLabel: string;
  hasSchoolAdmin: boolean;
  schoolAdminLabel: string;
  schoolAdminUid: string;
  schoolAdminName: string;
  schoolAdminEmail: string;
  privateEnrollmentOrigin?: 'PARENT_ENROLLED' | 'INDIVIDUAL';
  studentSelfLabel: string;
  options: AuthorizedRecipientOption[];
}

export interface ManualReportMetadataState {
  learnerType: LearnerCategoryType;
  selectedSchoolId: string;
  selectedClass: string;
  selectedProgrammeFilter: string;
  selectedLearnerId: string;
  recipientScope: AuthorizedReportRecipientScope | '';
  title: string;
  subjectOrProgramme: string;
  reportingPeriod: string;
  reportDate: string;
}

/**
 * Classifies a learner as SCHOOL or PRIVATE consistently across wizard, settings, and reports.
 */
export function classifyLearnerType(
  learner: Pick<AuthorizedLearnerOption, 'enrolmentCategory' | 'schoolId' | 'schoolName'>
): LearnerCategoryType {
  const catUpper = String(learner.enrolmentCategory || '').trim().toUpperCase();
  if (catUpper === 'SCHOOL') return 'SCHOOL';
  if (catUpper === 'PRIVATE' || catUpper === 'PARENT' || catUpper === 'INDIVIDUAL') {
    return 'PRIVATE';
  }
  const sId = String(learner.schoolId || '').trim().toLowerCase();
  const sName = String(learner.schoolName || '').trim().toLowerCase();
  if (sId === 'private' || sName.includes('private')) return 'PRIVATE';
  const hasRealSchool =
    Boolean(sId || sName) &&
    sName !== 'private enrolment' &&
    sName !== 'jaystarbliss dynamic institute';
  return hasRealSchool ? 'SCHOOL' : 'PRIVATE';
}

/**
 * Resolves strictly authorized recipients for the selected learner from verified database links.
 * - Parent-enrolled / Parent-linked PRIVATE learners (`hasParent === true`):
 *   ONLY linked Parent/Guardian is permitted (never delivered to the student directly).
 * - Individually enrolled PRIVATE learners (`hasParent === false`):
 *   Delivered directly to the individual learner (`STUDENT_SELF`).
 * - SCHOOL learners: linked Parent/Guardian, School Administrator, and Both (when both exist).
 */
export function resolveAuthorizedRecipientInfo(
  learner: AuthorizedLearnerOption | null,
  schools: AuthorizedSchoolOption[] = []
): ResolvedRecipientInfo {
  if (!learner) {
    return {
      hasParent: false,
      parentLabel: 'No Parent / Guardian Linked',
      hasSchoolAdmin: false,
      schoolAdminLabel: 'No School Administrator Linked',
      schoolAdminUid: '',
      schoolAdminName: '',
      schoolAdminEmail: '',
      studentSelfLabel: '',
      options: [],
    };
  }

  const cat = classifyLearnerType(learner);
  const hasParent = Boolean(
    String(learner.parentUid || '').trim() ||
      String(learner.parentId || '').trim() ||
      String(learner.parentEmail || '').trim() ||
      String(learner.parentName || '').trim()
  );

  const parentDisplay =
    [learner.parentName, learner.parentEmail].filter(Boolean).join(' — ') ||
    'Linked Parent / Guardian';
  const parentLabel = hasParent
    ? `Parent / Guardian — ${learner.parentName || 'Linked Guardian'}${
        learner.parentEmail ? ` (${learner.parentEmail})` : ''
      }`
    : 'No Parent / Guardian linked to this learner record';

  const matchedSchool = schools.find(
    (s) =>
      (learner.schoolId && s.id === learner.schoolId) ||
      (learner.schoolName && s.name.trim().toLowerCase() === learner.schoolName.trim().toLowerCase())
  );

  const schoolAdminUid =
    cat === 'SCHOOL'
      ? learner.schoolAdminUid || matchedSchool?.adminUid || learner.schoolId || ''
      : '';
  const schoolAdminName =
    cat === 'SCHOOL'
      ? learner.schoolAdminName ||
        matchedSchool?.adminName ||
        (learner.schoolName ? `${learner.schoolName} Administrator` : '')
      : '';
  const schoolAdminEmail =
    cat === 'SCHOOL' ? learner.schoolAdminEmail || matchedSchool?.adminEmail || '' : '';

  const hasSchoolAdmin =
    cat === 'SCHOOL' && Boolean(schoolAdminUid || schoolAdminEmail || learner.schoolName);
  const schoolAdminLabel = hasSchoolAdmin
    ? `School Administrator — ${schoolAdminName}${
        schoolAdminEmail ? ` (${schoolAdminEmail})` : ''
      }`
    : 'No School Administrator linked';

  const studentSelfLabel = `${learner.name}${
    learner.studentEmail ? ` (${learner.studentEmail})` : ''
  }`;

  const options: AuthorizedRecipientOption[] = [];
  let privateEnrollmentOrigin: 'PARENT_ENROLLED' | 'INDIVIDUAL' | undefined;

  if (cat === 'PRIVATE') {
    if (hasParent) {
      privateEnrollmentOrigin = 'PARENT_ENROLLED';
      options.push({
        scope: 'PARENT_GUARDIAN',
        label: 'Parent / Guardian Only',
        description: `Parent-linked private learner — delivered exclusively to ${parentDisplay} (not visible in student portal)`,
        recipientDisplayName: learner.parentName || learner.parentEmail || 'Parent / Guardian',
        available: true,
      });
    } else {
      privateEnrollmentOrigin = 'INDIVIDUAL';
      options.push({
        scope: 'STUDENT_SELF',
        label: 'Individual Private Learner (Direct to Student)',
        description: `Individually enrolled learner with no guardian linked — delivered directly to ${studentSelfLabel}`,
        recipientDisplayName: learner.name || 'Private Learner',
        available: true,
      });
    }
  } else {
    if (hasParent) {
      options.push({
        scope: 'PARENT_GUARDIAN',
        label: 'Parent / Guardian Only',
        description: `Deliver directly to ${parentDisplay}`,
        recipientDisplayName: learner.parentName || learner.parentEmail || 'Parent / Guardian',
        available: true,
      });
    }
    if (hasSchoolAdmin) {
      options.push({
        scope: 'SCHOOL_ADMIN',
        label: 'School Administration Only',
        description: `Deliver to ${schoolAdminName}${schoolAdminEmail ? ` (${schoolAdminEmail})` : ''}`,
        recipientDisplayName: schoolAdminName || learner.schoolName || 'School Administrator',
        available: true,
      });
    }
    if (hasParent && hasSchoolAdmin) {
      options.push({
        scope: 'BOTH',
        label: 'Both Parent & School Administration',
        description: `${learner.parentName || 'Guardian'} & ${learner.schoolName || schoolAdminName}`,
        recipientDisplayName: `${learner.parentName || 'Parent / Guardian'} & ${
          learner.schoolName || schoolAdminName
        }`,
        available: true,
      });
    }
  }

  return {
    hasParent,
    parentLabel,
    hasSchoolAdmin,
    schoolAdminLabel,
    schoolAdminUid,
    schoolAdminName,
    schoolAdminEmail,
    privateEnrollmentOrigin,
    studentSelfLabel,
    options,
  };
}

/**
 * Validates whether `currentScope` is authorized for the given learner.
 * If invalid (e.g., switching from School learner with SCHOOL_ADMIN to Private learner),
 * resets to a valid authorized option or '' if none exist.
 */
export function revalidateRecipientForLearner(
  learner: AuthorizedLearnerOption | null,
  currentScope: AuthorizedReportRecipientScope | '',
  schools: AuthorizedSchoolOption[] = []
): AuthorizedReportRecipientScope | '' {
  const { options } = resolveAuthorizedRecipientInfo(learner, schools);
  if (options.length === 0) return '';
  if (currentScope && options.some((opt) => opt.scope === currentScope)) {
    return currentScope;
  }
  const preferred =
    options.find((o) => o.scope === 'BOTH') ||
    options.find((o) => o.scope === 'PARENT_GUARDIAN') ||
    options.find((o) => o.scope === 'STUDENT_SELF') ||
    options[0];
  return preferred ? preferred.scope : '';
}

/**
 * Filters authorized learners by type, school, class, programme, and search query.
 */
export function filterAuthorizedLearners(
  learners: AuthorizedLearnerOption[],
  filters: {
    learnerType: LearnerCategoryType;
    schoolId?: string;
    className?: string;
    programme?: string;
    searchQuery?: string;
  }
): AuthorizedLearnerOption[] {
  const q = String(filters.searchQuery || '').trim().toLowerCase();
  return learners.filter((learner) => {
    if (classifyLearnerType(learner) !== filters.learnerType) return false;

    if (filters.learnerType === 'SCHOOL') {
      if (filters.schoolId) {
        const matchById = learner.schoolId && learner.schoolId === filters.schoolId;
        const matchByName =
          (learner.schoolName || '').trim().toLowerCase() === filters.schoolId.trim().toLowerCase();
        if (!matchById && !matchByName) return false;
      }
      if (filters.className) {
        if ((learner.className || 'Unassigned Class').trim() !== filters.className.trim()) {
          return false;
        }
      }
    } else if (filters.programme) {
      if ((learner.programmeName || 'Core Programme').trim() !== filters.programme.trim()) {
        return false;
      }
    }

    if (q) {
      const hay = [
        learner.name,
        learner.studentCode,
        learner.className,
        learner.programmeName,
        learner.schoolName,
        learner.parentName,
        learner.parentEmail,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

/**
 * Determines if an HTML document body is genuinely empty (contains no visible text,
 * images, tables, or horizontal rules). Used to enforce overwrite protection before
 * inserting a template into a non-empty document.
 */
export function isDocumentBodyEmpty(html: string | null | undefined): boolean {
  const raw = String(html || '').trim();
  if (!raw) return true;
  if (/<(img|table|hr)\b/i.test(raw)) return false;
  const stripped = raw
    .replace(/<br\s*\/?>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u200B/g, '')
    .trim();
  return stripped.length === 0;
}

/**
 * Builds a clean default report title for a selected learner without modifying any document body.
 */
export function buildDefaultReportTitle(
  learner: Pick<AuthorizedLearnerOption, 'name' | 'programmeName'> | null,
  subjectOrProgramme?: string
): string {
  const student = learner?.name?.trim();
  const subject = (subjectOrProgramme || learner?.programmeName || '').trim();
  if (student && subject) {
    return `${student} — ${subject} Performance Report`;
  }
  if (student) {
    return `${student} — Performance Report`;
  }
  return 'Student Performance Report';
}

/**
 * Revalidates dependent metadata when a user switches learner type, school, or learner
 * inside either the Creation Wizard or the Editor Settings Drawer.
 * Crucially, this NEVER mutates or clears the document body HTML!
 */
export function applyLearnerSelectionRevalidation(
  prev: ManualReportMetadataState,
  nextLearner: AuthorizedLearnerOption | null,
  schools: AuthorizedSchoolOption[] = [],
  options?: { preserveCustomTitle?: boolean }
): ManualReportMetadataState {
  if (!nextLearner) {
    return {
      ...prev,
      selectedLearnerId: '',
      recipientScope: '',
    };
  }

  const nextType = classifyLearnerType(nextLearner);
  const nextRecipient = revalidateRecipientForLearner(nextLearner, prev.recipientScope, schools);
  const nextSubject = nextLearner.programmeName || prev.subjectOrProgramme || '';

  const previousWasAutoOrEmpty =
    !prev.title.trim() ||
    prev.title.endsWith('Performance Report') ||
    prev.title.endsWith('Performance & Progress Report') ||
    prev.title === 'Student Performance Report';

  const nextTitle =
    options?.preserveCustomTitle && !previousWasAutoOrEmpty
      ? prev.title
      : buildDefaultReportTitle(nextLearner, nextSubject);

  return {
    ...prev,
    learnerType: nextType,
    selectedSchoolId:
      nextType === 'SCHOOL'
        ? nextLearner.schoolId || (nextLearner.schoolName || '').trim().toLowerCase()
        : '',
    selectedClass: nextType === 'SCHOOL' ? (nextLearner.className || '').trim() : '',
    selectedLearnerId: nextLearner.id,
    recipientScope: nextRecipient,
    subjectOrProgramme: nextSubject,
    title: nextTitle,
  };
}
