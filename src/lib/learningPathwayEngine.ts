import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  updateDoc,
  serverTimestamp,
  type Firestore,
} from 'firebase/firestore';
import { db, getAllClientDatabases } from './firebase';
import {
  type ProgramRecord,
  type ProgramDeliveryOption,
  type ProgramProgressionRule,
  type PartitionedSeriesPathway,
  compareProgramsByCanonicalOrder,
  getAncestors,
  getAllDescendants,
  getDirectChildren,
  getProgramBreadcrumbs,
  getRootProgram,
  partitionProgramsIntoPathways,
  resolveProgramPathwayScope,
} from './programHierarchy';

export type LearningUnitStatus =
  | 'NOT_STARTED'
  | 'UPCOMING'
  | 'CURRENT'
  | 'COMPLETED'
  | 'LOCKED'
  | 'OPTIONAL'
  | 'PRIOR_LEARNING_APPROVED';

export type PriorLearningStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type PriorLearningRecognitionType =
  | 'PRIOR_COMPLETION'
  | 'PORTFOLIO_VERIFIED'
  | 'ASSESSMENT_PASSED'
  | 'CREDIT_TRANSFER'
  | 'EXEMPTION';

export interface PriorLearningRecognitionRecord {
  id: string;
  studentId: string;
  studentName?: string;
  enrolmentId?: string;
  programId: string;
  programTitle: string;
  programPath: string;
  status: PriorLearningStatus;
  recognitionType: PriorLearningRecognitionType;
  evidenceReference: string;
  verificationNotes: string;
  requestedByUid: string;
  requestedByName: string;
  requestedByRole: 'STUDENT' | 'PARENT' | 'TUTOR' | 'ADMIN';
  requestedAt?: any;
  verifiedByUid?: string;
  verifiedByName?: string;
  verifiedByRole?: 'TUTOR' | 'ADMIN';
  verifiedAt?: any;
  updatedAt?: any;
}

export interface StudentUnitProgressRecord {
  id: string;
  studentId: string;
  programId: string;
  programTitle: string;
  programPath: string;
  progress: number; // 0 to 100
  selfProgress?: number; // For HYBRID nodes that have both own curriculum and child programmes
  status: LearningUnitStatus;
  completedLessons: number;
  totalLessons: number;
  completedTopics: string[];
  tutorNotes: string;
  evidenceReference: string;
  assessmentIds: string[];
  isManualOverride?: boolean;
  lastUpdatedByUid?: string;
  lastUpdatedByName?: string;
  completedAt?: string | null;
  updatedAt?: any;
}

export interface StudentPathwayConfig {
  pathwayStatus: 'CONFIGURED' | 'PENDING_PROGRAMME_CONFIRMATION';
  enrolledRootProgramIds: string[];
  selectedProgramIds: string[]; // Exact nodes chosen by admin/student during enrolment
  assignedProgramIds: string[]; // Expanded leaf/hybrid learning unit IDs in scope
  optionalProgramIds: string[]; // Specific units marked optional for this student
  excludedProgramIds: string[]; // Units explicitly excluded from a branch enrolment
  currentFocusProgramIds: string[]; // Active learning units currently being taught
  deliveryType: ProgramDeliveryOption;
  pricingArrangement: {
    mode: 'PUBLIC_GROUP' | 'PRIVATE_MENTORSHIP' | 'SCHOOL_COHORT' | 'CUSTOM';
    amount: number;
    currency: string;
    billingCycle: string;
    notes?: string;
  };
  assignedTutorId?: string;
  assignedTutorName?: string;
}

export interface ResolvedEnrolmentScope {
  enrolledRootPrograms: ProgramRecord[];
  enrolledSeriesIds: string[];
  seriesPathways: PartitionedSeriesPathway[];
  standalonePrograms: ProgramRecord[];
  selectedNodes: ProgramRecord[];
  visibleTreeProgramIds: Set<string>; // Includes ancestors for context + selected nodes + in-scope descendants
  assignedLearningUnits: ProgramRecord[]; // Only ENROLLABLE or HYBRID nodes in scope (excludes CONTAINER)
  requiredLearningUnits: ProgramRecord[];
  optionalLearningUnits: ProgramRecord[];
  structuralContainersInScope: ProgramRecord[];
}

export interface ComputedProgramNodeProgress {
  program: ProgramRecord;
  breadcrumbPath: string;
  depth: number;
  isContainer: boolean;
  isHybrid: boolean;
  isEnrollableLeaf: boolean;
  isDirectlyEnrolledScope: boolean;
  isAncestorContextOnly: boolean;
  isRequiredForStudent: boolean;
  status: LearningUnitStatus;
  // Direct unit metrics (applicable to ENROLLABLE and HYBRID self-requirement)
  selfProgress: number; // 0 - 100
  selfStatus: LearningUnitStatus;
  completedLessons: number;
  totalLessons: number;
  completedTopics: string[];
  tutorNotes: string;
  evidenceReference: string;
  // Aggregate metrics (for CONTAINER, HYBRID, and Root/Branch parents)
  aggregateProgress: number; // 0 - 100 across required learning units in this branch
  completedRequiredUnitsCount: number;
  totalRequiredUnitsCount: number;
  completedOptionalUnitsCount: number;
  totalOptionalUnitsCount: number;
  // Attendance-driven automatic progress & manual tutor override metadata
  isManualOverride: boolean;
  progressSource: 'MANUAL_OVERRIDE' | 'AUTO_ATTENDANCE' | 'PRIOR_LEARNING' | 'NONE';
  autoAttendanceProgress: number;
  attendedSessionsCount: number;
  expectedDurationSessions: number;
  // Prerequisites
  missingPrerequisites: ProgramRecord[];
  isLockedByPrerequisite: boolean;
  // Prior learning recognition
  priorLearningRecord: PriorLearningRecognitionRecord | null;
  children: ComputedProgramNodeProgress[];
}

export interface ComputedSeriesPathwaySummary {
  seriesId: string;
  seriesProgram: ProgramRecord;
  parentBranch: ProgramRecord | null;
  progressionRule: ProgramProgressionRule;
  stages: ComputedProgramNodeProgress[];
  currentStage: ComputedProgramNodeProgress | null;
  nextEligibleStage: ComputedProgramNodeProgress | null;
  completedRequiredCount: number;
  totalRequiredCount: number;
  progressPercent: number;
  isCompleted: boolean;
}

export interface StudentPathwayProgressSummary {
  pathwayStatus: 'CONFIGURED' | 'PENDING_PROGRAMME_CONFIRMATION';
  overallProgress: number; // 0 - 100 across all required learning units in student's pathway
  totalRequiredUnits: number;
  completedRequiredUnits: number;
  priorLearningApprovedUnits: number;
  inProgressUnits: number;
  upcomingUnits: number;
  lockedUnits: number;
  optionalUnits: number;
  rootBranches: ComputedProgramNodeProgress[];
  seriesPathways: ComputedSeriesPathwaySummary[];
  standaloneUnits: ComputedProgramNodeProgress[];
  flatUnitsMap: Map<string, ComputedProgramNodeProgress>;
  currentUnits: ComputedProgramNodeProgress[];
  nextRecommendedUnits: ComputedProgramNodeProgress[];
  completedUnitsList: ComputedProgramNodeProgress[];
}

/**
 * Resolves a student's existing record into a normalized list of selected programme IDs
 * without EVER inventing a default or choosing programs[0].
 * If the student has legacy track names or titles that match a known programme with high confidence,
 * it maps them; otherwise it returns an empty selection and `PENDING_PROGRAMME_CONFIRMATION`.
 */
export function extractStudentSelectedProgramIds(
  studentRecord: any,
  programsMap: Map<string, ProgramRecord>
): {
  selectedProgramIds: string[];
  optionalProgramIds: string[];
  excludedProgramIds: string[];
  currentFocusProgramIds: string[];
  hasExplicitConfiguration: boolean;
} {
  if (!studentRecord) {
    return {
      selectedProgramIds: [],
      optionalProgramIds: [],
      excludedProgramIds: [],
      currentFocusProgramIds: [],
      hasExplicitConfiguration: false,
    };
  }

  const validIds = new Set<string>();
  const optionalIds = new Set<string>();
  const excludedIds = new Set<string>();
  const currentFocusIds = new Set<string>();

  if (Array.isArray(studentRecord.excludedProgramIds)) {
    for (const id of studentRecord.excludedProgramIds) {
      if (typeof id === 'string' && programsMap.has(id)) {
        excludedIds.add(id);
      }
    }
  }

  if (Array.isArray(studentRecord.optionalProgramIds)) {
    for (const id of studentRecord.optionalProgramIds) {
      if (typeof id === 'string' && programsMap.has(id)) {
        optionalIds.add(id);
      }
    }
  }

  if (Array.isArray(studentRecord.currentFocusProgramIds)) {
    for (const id of studentRecord.currentFocusProgramIds) {
      if (typeof id === 'string' && programsMap.has(id)) {
        currentFocusIds.add(id);
      }
    }
  }

  // 1. Check explicit Phase 4 fields first
  const candidateArrays = [
    studentRecord.selectedProgramIds,
    studentRecord.assignedProgramIds,
    studentRecord.assignedTrackIds,
    studentRecord.enrolledProgramIds,
  ];

  for (const arr of candidateArrays) {
    if (Array.isArray(arr)) {
      for (const rawId of arr) {
        if (typeof rawId === 'string' && programsMap.has(rawId)) {
          validIds.add(rawId);
        }
      }
    }
  }

  if (typeof studentRecord.programId === 'string' && programsMap.has(studentRecord.programId)) {
    validIds.add(studentRecord.programId);
  }

  if (validIds.size > 0) {
    return {
      selectedProgramIds: Array.from(validIds),
      optionalProgramIds: Array.from(optionalIds),
      excludedProgramIds: Array.from(excludedIds),
      currentFocusProgramIds: Array.from(currentFocusIds),
      hasExplicitConfiguration: true,
    };
  }

  // 2. Check exact title match from enrolledPrograms or explicitly named program (excluding generic placeholders)
  const genericPlaceholders = new Set([
    'general track',
    'standard tech track',
    'general tech track',
    'technology & hardware & electronics foundation',
    'technology, hardware and electronics foundation',
    'unassigned',
    'pending',
    'none',
    'n/a',
  ]);

  const titleCandidates: string[] = [];
  if (Array.isArray(studentRecord.enrolledPrograms)) {
    for (const item of studentRecord.enrolledPrograms) {
      if (typeof item === 'string') titleCandidates.push(item);
      else if (item && typeof item.programId === 'string' && programsMap.has(item.programId)) {
        validIds.add(item.programId);
      } else if (item && typeof item.title === 'string') {
        titleCandidates.push(item.title);
      }
    }
  }
  if (typeof studentRecord.programName === 'string') titleCandidates.push(studentRecord.programName);
  if (typeof studentRecord.chosenProgram === 'string') titleCandidates.push(studentRecord.chosenProgram);
  if (typeof studentRecord.selectedPlan === 'string') titleCandidates.push(studentRecord.selectedPlan);
  if (typeof studentRecord.track === 'string') titleCandidates.push(studentRecord.track);

  const allPrograms = Array.from(programsMap.values());
  for (const rawTitle of titleCandidates) {
    const clean = rawTitle.trim().toLowerCase();
    if (!clean || genericPlaceholders.has(clean)) continue;
    const exactMatch = allPrograms.find(
      (p) =>
        !p.isArchived &&
        (p.title.trim().toLowerCase() === clean ||
          p.id.toLowerCase() === clean ||
          p.slug.toLowerCase() === clean)
    );
    if (exactMatch) {
      validIds.add(exactMatch.id);
    }
  }

  return {
    selectedProgramIds: Array.from(validIds),
    optionalProgramIds: Array.from(optionalIds),
    excludedProgramIds: Array.from(excludedIds),
    currentFocusProgramIds: Array.from(currentFocusIds),
    hasExplicitConfiguration: validIds.size > 0,
  };
}

/**
 * Resolves the exact enrolment scope for a student given their selected programme IDs.
 * - If a parent/root or sub-programme branch is selected, all non-archived descendants in that branch
 *   are included unless listed in `excludedProgramIds`.
 * - If a specific nested sub-programme is selected, ONLY that nested sub-programme (and its own descendants)
 *   are enrolled — sibling branches are NOT included.
 * - Ancestors of selected nested programmes are included in `visibleTreeProgramIds` as structural context
 *   so the full breadcrumb hierarchy is always visible.
 */
export function resolveEnrolmentScope(
  selectedProgramIds: string[],
  programsMap: Map<string, ProgramRecord>,
  options?: {
    optionalProgramIds?: string[];
    excludedProgramIds?: string[];
  }
): ResolvedEnrolmentScope {
  const optionalSet = new Set(options?.optionalProgramIds || []);
  const excludedSet = new Set(options?.excludedProgramIds || []);

  const selectedNodes: ProgramRecord[] = [];
  const inScopeIds = new Set<string>();
  const visibleTreeProgramIds = new Set<string>();
  const rootMap = new Map<string, ProgramRecord>();

  for (const id of selectedProgramIds) {
    const prog = programsMap.get(id);
    if (!prog || prog.isArchived || excludedSet.has(prog.id)) continue;
    selectedNodes.push(prog);
    inScopeIds.add(prog.id);
    visibleTreeProgramIds.add(prog.id);

    // Include ancestors in visibleTreeProgramIds for tree context
    const ancestors = getAncestors(prog.id, programsMap);
    for (const anc of ancestors) {
      visibleTreeProgramIds.add(anc.id);
    }

    const root = getRootProgram(prog.id, programsMap);
    if (root) {
      rootMap.set(root.id, root);
      visibleTreeProgramIds.add(root.id);
    }

    // Include non-archived descendants of the selected node (unless explicitly excluded)
    const descendants = getAllDescendants(prog.id, programsMap.values());
    for (const desc of descendants) {
      if (desc.isArchived || excludedSet.has(desc.id)) continue;
      // Also check if any ancestor between prog and desc was excluded
      const descAncestors = getAncestors(desc.id, programsMap);
      if (descAncestors.some((a) => excludedSet.has(a.id))) continue;

      inScopeIds.add(desc.id);
      visibleTreeProgramIds.add(desc.id);
    }
  }

  const assignedLearningUnits: ProgramRecord[] = [];
  const requiredLearningUnits: ProgramRecord[] = [];
  const optionalLearningUnits: ProgramRecord[] = [];
  const structuralContainersInScope: ProgramRecord[] = [];

  for (const id of inScopeIds) {
    const prog = programsMap.get(id);
    if (!prog) continue;

    if (prog.nodeType === 'CONTAINER' || !prog.isEnrollable) {
      structuralContainersInScope.push(prog);
      continue;
    }

    assignedLearningUnits.push(prog);
    const isOptional = !prog.isRequired || optionalSet.has(prog.id);
    if (isOptional) {
      optionalLearningUnits.push(prog);
    } else {
      requiredLearningUnits.push(prog);
    }
  }

  const assignedSorted = assignedLearningUnits.sort(compareProgramsByCanonicalOrder);
  const partitioned = partitionProgramsIntoPathways(
    assignedSorted.map((u) => u.id),
    programsMap
  );

  return {
    enrolledRootPrograms: Array.from(rootMap.values()).sort(compareProgramsByCanonicalOrder),
    enrolledSeriesIds: partitioned.enrolledSeriesIds,
    seriesPathways: partitioned.seriesPathways,
    standalonePrograms: partitioned.standalonePrograms,
    selectedNodes,
    visibleTreeProgramIds,
    assignedLearningUnits: assignedSorted,
    requiredLearningUnits: requiredLearningUnits.sort(compareProgramsByCanonicalOrder),
    optionalLearningUnits: optionalLearningUnits.sort(compareProgramsByCanonicalOrder),
    structuralContainersInScope: structuralContainersInScope.sort(compareProgramsByCanonicalOrder),
  };
}

/**
 * Parses a programme's expected session duration (used as the denominator for
 * attendance-driven automatic learning progress).
 */
export function parseProgramDurationSessions(
  program?: Partial<ProgramRecord> | Record<string, any> | null,
  fallbackTopicsCount?: number
): number {
  if (!program) {
    return fallbackTopicsCount && fallbackTopicsCount > 0 ? Math.round(fallbackTopicsCount) : 12;
  }

  const p = program as Record<string, any>;
  const explicitNumeric = [
    p.durationSessions,
    p.totalSessions,
    p.expectedSessions,
    p.durationWeeks,
  ]
    .map((v) => Number(v))
    .find((n) => Number.isFinite(n) && n > 0);
  if (explicitNumeric) return Math.max(1, Math.round(explicitNumeric));

  const durationStr = String(p.duration || p.durationLabel || '').trim().toLowerCase();
  if (durationStr) {
    const match = durationStr.match(/(\d+(?:\.\d+)?)\s*(week|wk|session|class|lesson|month|term|year|topic)/i);
    if (match) {
      const qty = parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      if (Number.isFinite(qty) && qty > 0) {
        if (unit.startsWith('month')) return Math.max(1, Math.round(qty * 4));
        if (unit.startsWith('term')) return Math.max(1, Math.round(qty * 12));
        if (unit.startsWith('year')) return Math.max(1, Math.round(qty * 36));
        return Math.max(1, Math.round(qty));
      }
    }
    const bareNumber = durationStr.match(/^(\d+)$/);
    if (bareNumber) {
      const n = parseInt(bareNumber[1], 10);
      if (n > 0) return n;
    }
  }

  if (typeof p.lessonsCount === 'number' && p.lessonsCount > 0) {
    return Math.round(p.lessonsCount);
  }
  if (Array.isArray(p.curriculum) && p.curriculum.length > 0) {
    return p.curriculum.length;
  }
  if (Array.isArray(p.topics) && p.topics.length > 0) {
    return p.topics.length;
  }
  if (fallbackTopicsCount && fallbackTopicsCount > 0) {
    return Math.round(fallbackTopicsCount);
  }
  return 12;
}

export interface AttendanceDerivedProgress {
  attendedSessions: number;
  expectedSessions: number;
  percentage: number;
}

/**
 * Calculates automatic learning progress strictly as:
 *   clamp(round((attendedSessions / expectedDurationSessions) * 100), 0, 100)
 * where attended sessions are attendance records with status PRESENT or LATE.
 */
export function computeAttendanceDerivedProgress(
  attendanceRecords: any[] = [],
  program?: Partial<ProgramRecord> | Record<string, any> | null,
  options?: { studentIds?: string[]; fallbackTopicsCount?: number }
): AttendanceDerivedProgress {
  const expectedSessions = parseProgramDurationSessions(program, options?.fallbackTopicsCount);
  if (!Array.isArray(attendanceRecords) || attendanceRecords.length === 0) {
    return { attendedSessions: 0, expectedSessions, percentage: 0 };
  }

  const studentIdSet = new Set(
    (options?.studentIds || []).map((id) => String(id || '').trim()).filter(Boolean)
  );

  const progId = String((program as any)?.id || '').trim().toLowerCase();
  const progTitle = String((program as any)?.title || (program as any)?.name || '')
    .trim()
    .toLowerCase();

  const seenSessionKeys = new Set<string>();
  const matchedProgramSessions: any[] = [];
  const allAttendedSessions: any[] = [];

  for (const rec of attendanceRecords) {
    if (!rec) continue;
    let statusRaw = String(rec.status || '').trim().toUpperCase();
    let recStudentId = String(rec.studentId || rec.studentUid || '').trim();

    // Support roster-style attendance documents if encountered
    if (!statusRaw && Array.isArray(rec.records || rec.students || rec.attendees)) {
      const roster: any[] = rec.records || rec.students || rec.attendees;
      const entry = roster.find((r) => {
        if (!r) return false;
        const rid = String(r.studentId || r.studentUid || r.id || '').trim();
        return studentIdSet.size === 0 || (rid && studentIdSet.has(rid));
      });
      if (!entry) continue;
      statusRaw = String(entry.status || (entry.present ? 'PRESENT' : 'ABSENT')).trim().toUpperCase();
      recStudentId = String(entry.studentId || entry.studentUid || entry.id || recStudentId).trim();
    } else if (studentIdSet.size > 0 && recStudentId && !studentIdSet.has(recStudentId)) {
      continue;
    }

    const isAttended = statusRaw === 'PRESENT' || statusRaw === 'LATE' || rec.present === true;
    if (!isAttended) continue;

    const datePart = String(rec.date || rec.sessionDate || '').slice(0, 10);
    const schedPart = String(rec.scheduleId || rec.sessionId || '');
    const dedupKey = rec.id
      ? String(rec.id)
      : `${schedPart || 'session'}__${recStudentId || 'stu'}__${datePart || Math.random()}`;
    if (seenSessionKeys.has(dedupKey)) continue;
    seenSessionKeys.add(dedupKey);

    allAttendedSessions.push(rec);

    if (progId || progTitle) {
      const recProgId = String(rec.programId || rec.courseId || '').trim().toLowerCase();
      const recProgTitle = String(
        rec.programTitle || rec.programName || rec.courseName || rec.subject || ''
      )
        .trim()
        .toLowerCase();
      const matchesProg =
        (progId && recProgId && recProgId === progId) ||
        (progTitle &&
          recProgTitle &&
          (recProgTitle === progTitle ||
            recProgTitle.includes(progTitle) ||
            progTitle.includes(recProgTitle)));
      if (matchesProg) {
        matchedProgramSessions.push(rec);
      }
    }
  }

  // If attendance records are tagged to this specific programme, count those; otherwise use all attended student sessions.
  const attendedSessions =
    matchedProgramSessions.length > 0 ? matchedProgramSessions.length : allAttendedSessions.length;
  const percentage = Math.min(100, Math.max(0, Math.round((attendedSessions / expectedSessions) * 100)));

  return {
    attendedSessions,
    expectedSessions,
    percentage,
  };
}

/**
 * Fetches attendance records for a student across configured client databases.
 */
export async function fetchStudentAttendanceRecords(
  studentIds: string | string[]
): Promise<any[]> {
  const idList = Array.from(
    new Set(
      (Array.isArray(studentIds) ? studentIds : [studentIds])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  if (idList.length === 0) return [];

  const dbs = getAllClientDatabases();
  const recordsMap = new Map<string, any>();

  const queries: Promise<any>[] = [];
  for (const database of dbs) {
    for (const sid of idList) {
      queries.push(
        getDocs(query(collection(database, 'attendance'), where('studentId', '==', sid))).catch(
          () => null
        )
      );
      queries.push(
        getDocs(query(collection(database, 'attendance'), where('studentUid', '==', sid))).catch(
          () => null
        )
      );
    }
  }

  const snaps = await Promise.all(queries);
  for (const snap of snaps) {
    if (!snap?.docs) continue;
    for (const d of snap.docs) {
      if (!recordsMap.has(d.id)) {
        recordsMap.set(d.id, { id: d.id, ...d.data() });
      }
    }
  }

  return Array.from(recordsMap.values());
}

/**
 * Computes the complete recursive learning progress tree and summary for a student.
 * Enforces all Phase 5 rules + Attendance-Driven Auto Progress (with Tutor Manual Override):
 * 1. Structural containers (`CONTAINER`) never count in the denominator; they show the aggregate of their required descendants.
 * 2. Leaf enrollable programmes (`ENROLLABLE`) count their own curriculum/lesson completion.
 * 3. Hybrid programmes (`HYBRID`) track their own direct requirement (`selfProgress`) + descendant units without double-counting.
 * 4. Optional programmes (`isRequired === false` or in `optionalProgramIds`) are marked `OPTIONAL` and do not block mandatory completion.
 * 5. Prior-Learning Approved (`PRIOR_LEARNING_APPROVED`) satisfies that exact unit (`100%`) and its prerequisite role without completing unrelated branches.
 * 6. Prerequisites (`prerequisiteProgramIds`) mark a unit as `LOCKED` if any prerequisite is not yet completed or prior-learning-approved.
 * 7. When no manual tutor override is active, unit progress is computed automatically from attended sessions / programme duration sessions.
 */
export function calculateStudentPathwayProgress(input: {
  studentRecord: any;
  programsMap: Map<string, ProgramRecord>;
  progressRecords: StudentUnitProgressRecord[];
  priorLearningRecords: PriorLearningRecognitionRecord[];
  attendanceRecords?: any[];
}): StudentPathwayProgressSummary {
  const { studentRecord, programsMap, progressRecords, priorLearningRecords, attendanceRecords = [] } = input;

  const studentIdCandidates = [
    studentRecord?.id,
    studentRecord?.studentId,
    studentRecord?.studentDocId,
    studentRecord?.firebaseUid,
    studentRecord?.uid,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  const extracted = extractStudentSelectedProgramIds(studentRecord, programsMap);
  const scope = resolveEnrolmentScope(extracted.selectedProgramIds, programsMap, {
    optionalProgramIds: extracted.optionalProgramIds,
    excludedProgramIds: extracted.excludedProgramIds,
  });

  const currentFocusSet = new Set(extracted.currentFocusProgramIds);

  // Index progress records by programId (and fallback title match for legacy courseProgress docs)
  const progressByProgramId = new Map<string, StudentUnitProgressRecord>();
  for (const rec of progressRecords) {
    if (rec.programId && programsMap.has(rec.programId)) {
      progressByProgramId.set(rec.programId, rec);
    } else if (rec.programTitle) {
      const cleanTitle = rec.programTitle.trim().toLowerCase();
      for (const prog of programsMap.values()) {
        if (prog.title.trim().toLowerCase() === cleanTitle && !progressByProgramId.has(prog.id)) {
          progressByProgramId.set(prog.id, { ...rec, programId: prog.id });
        }
      }
    }
  }

  // Index prior learning records by programId (prefer APPROVED over PENDING over REJECTED)
  const priorLearningByProgramId = new Map<string, PriorLearningRecognitionRecord>();
  for (const rec of priorLearningRecords) {
    if (!rec.programId) continue;
    const existing = priorLearningByProgramId.get(rec.programId);
    if (!existing) {
      priorLearningByProgramId.set(rec.programId, rec);
    } else if (rec.status === 'APPROVED' && existing.status !== 'APPROVED') {
      priorLearningByProgramId.set(rec.programId, rec);
    }
  }

  const inScopeSet = new Set<string>([
    ...scope.assignedLearningUnits.map((u) => u.id),
    ...scope.structuralContainersInScope.map((c) => c.id),
  ]);
  const optionalSet = new Set<string>(scope.optionalLearningUnits.map((u) => u.id));

  // Helper to check if a single programme's direct requirement is satisfied (for prerequisite resolution)
  const isProgramRequirementSatisfied = (progId: string, visited = new Set<string>()): boolean => {
    if (visited.has(progId)) return false;
    visited.add(progId);

    const prior = priorLearningByProgramId.get(progId);
    if (prior && prior.status === 'APPROVED') return true;

    const prog = programsMap.get(progId);
    if (!prog) return false;

    const progRec = progressByProgramId.get(progId);
    if (prog.nodeType === 'CONTAINER') {
      const children = getDirectChildren(prog.id, programsMap.values()).filter((c) => !c.isArchived);
      const reqChildren = children.filter((c) => c.isRequired && !optionalSet.has(c.id));
      if (reqChildren.length === 0) return false;
      return reqChildren.every((c) => isProgramRequirementSatisfied(c.id, new Set(visited)));
    }

    const autoForPrereq = computeAttendanceDerivedProgress(attendanceRecords, prog, {
      studentIds: studentIdCandidates,
    });
    const hasManualPrereqOverride = Boolean(
      progRec &&
        (progRec.isManualOverride === true ||
          (progRec.isManualOverride !== false &&
            ((typeof progRec.selfProgress === 'number' && prog.nodeType === 'HYBRID'
              ? progRec.selfProgress
              : progRec.progress) > 0 ||
              progRec.status === 'COMPLETED')))
    );

    const rawPct = hasManualPrereqOverride
      ? typeof progRec!.selfProgress === 'number' && prog.nodeType === 'HYBRID'
        ? progRec!.selfProgress
        : progRec!.progress
      : autoForPrereq.percentage;
    const selfDone: boolean =
      rawPct >= 100 || (hasManualPrereqOverride && progRec?.status === 'COMPLETED');

    if (prog.nodeType === 'HYBRID') {
      const children = getDirectChildren(prog.id, programsMap.values()).filter(
        (c) => !c.isArchived && inScopeSet.has(c.id)
      );
      const reqChildren = children.filter((c) => c.isRequired && !optionalSet.has(c.id));
      if (reqChildren.length === 0) return selfDone;
      return (
        selfDone && reqChildren.every((c) => isProgramRequirementSatisfied(c.id, new Set(visited)))
      );
    }

    return selfDone;
  };

  const flatUnitsMap = new Map<string, ComputedProgramNodeProgress>();

  const buildComputedNode = (
    prog: ProgramRecord,
    depth: number,
    ancestorsVisited: Set<string>
  ): ComputedProgramNodeProgress => {
    const nextVisited = new Set(ancestorsVisited);
    nextVisited.add(prog.id);

    const breadcrumbs = getProgramBreadcrumbs(prog.id, programsMap);
    const breadcrumbPath = breadcrumbs.map((b) => b.title).join(' › ');

    const directChildren = getDirectChildren(prog.id, programsMap.values()).filter(
      (c) => !c.isArchived && scope.visibleTreeProgramIds.has(c.id) && !nextVisited.has(c.id)
    );

    const computedChildren = directChildren.map((child) =>
      buildComputedNode(child, depth + 1, nextVisited)
    );

    const isContainer = prog.nodeType === 'CONTAINER' || !prog.isEnrollable;
    const isHybrid = prog.nodeType === 'HYBRID' && prog.isEnrollable;
    const isEnrollableLeaf = prog.nodeType === 'ENROLLABLE' && prog.isEnrollable && computedChildren.length === 0;
    const isDirectlyEnrolledScope = inScopeSet.has(prog.id);
    const isAncestorContextOnly = !isDirectlyEnrolledScope && scope.visibleTreeProgramIds.has(prog.id);
    const isRequiredForStudent = prog.isRequired && !optionalSet.has(prog.id);

    const priorRec = priorLearningByProgramId.get(prog.id) || null;
    const isPriorApproved = priorRec?.status === 'APPROVED';

    // Check explicit prerequisites AND series-scoped sequential ordering
    const missingPrerequisites: ProgramRecord[] = [];
    const missingPrereqIds = new Set<string>();
    for (const prereqId of prog.prerequisiteProgramIds || []) {
      const prereqProg = programsMap.get(prereqId);
      if (prereqProg && !isProgramRequirementSatisfied(prereqId)) {
        missingPrerequisites.push(prereqProg);
        missingPrereqIds.add(prereqProg.id);
      }
    }

    // Enforce sequential ordering strictly within this stage's nearest governing series.
    // Flexible series and standalone programmes under an organisational branch do NOT inherit sequential locking.
    if (!isContainer && !isPriorApproved) {
      const pathwayScope = resolveProgramPathwayScope(prog.id, programsMap);
      if (pathwayScope?.kind === 'series' && pathwayScope.progressionRule === 'sequential') {
        const stageIdx = pathwayScope.stages.findIndex((s) => s.id === prog.id);
        if (stageIdx > 0) {
          const earlierStages = pathwayScope.stages.slice(0, stageIdx);
          for (const earlier of earlierStages) {
            const earlierIsOptional = earlier.isRequired === false || optionalSet.has(earlier.id);
            if (earlierIsOptional) continue;
            if (!isProgramRequirementSatisfied(earlier.id) && !missingPrereqIds.has(earlier.id)) {
              missingPrerequisites.push(earlier);
              missingPrereqIds.add(earlier.id);
            }
          }
        }
      }
    }

    const isLockedByPrerequisite = !isPriorApproved && missingPrerequisites.length > 0;

    // Direct unit progress (for ENROLLABLE or HYBRID)
    const progRec = progressByProgramId.get(prog.id);
    const autoAttendance = computeAttendanceDerivedProgress(attendanceRecords, prog, {
      studentIds: studentIdCandidates,
    });
    const totalLessons =
      progRec?.totalLessons ||
      prog.lessonsCount ||
      (Array.isArray(prog.curriculum) && prog.curriculum.length > 0
        ? prog.curriculum.length
        : autoAttendance.expectedSessions);

    const storedManualValue = progRec
      ? isHybrid && typeof progRec.selfProgress === 'number'
        ? Math.min(100, Math.max(0, Math.round(progRec.selfProgress)))
        : Math.min(100, Math.max(0, Math.round(progRec.progress || 0)))
      : 0;

    // A record is a manual tutor override if explicitly flagged true, or legacy record with progress > 0 / COMPLETED and not reset to auto.
    const isManualOverride = Boolean(
      !isPriorApproved &&
        progRec &&
        (progRec.isManualOverride === true ||
          (progRec.isManualOverride !== false &&
            (storedManualValue > 0 || progRec.status === 'COMPLETED')))
    );

    let selfProgress = 0;
    let completedLessons = progRec?.completedLessons || 0;
    let progressSource: 'MANUAL_OVERRIDE' | 'AUTO_ATTENDANCE' | 'PRIOR_LEARNING' | 'NONE' = 'NONE';

    if (isPriorApproved) {
      selfProgress = 100;
      completedLessons = totalLessons;
      progressSource = 'PRIOR_LEARNING';
    } else if (isManualOverride) {
      selfProgress = storedManualValue;
      progressSource = 'MANUAL_OVERRIDE';
    } else if (autoAttendance.attendedSessions > 0) {
      selfProgress = autoAttendance.percentage;
      completedLessons = Math.min(
        totalLessons,
        Math.round((selfProgress / 100) * totalLessons)
      );
      progressSource = 'AUTO_ATTENDANCE';
    } else if (progRec) {
      selfProgress = 0;
      progressSource = 'AUTO_ATTENDANCE';
    }

    let selfStatus: LearningUnitStatus = 'NOT_STARTED';
    if (isPriorApproved) {
      selfStatus = 'PRIOR_LEARNING_APPROVED';
    } else if (isLockedByPrerequisite) {
      selfStatus = 'LOCKED';
    } else if (selfProgress >= 100 || (isManualOverride && progRec?.status === 'COMPLETED')) {
      selfStatus = 'COMPLETED';
      selfProgress = 100;
    } else if (
      selfProgress > 0 ||
      (isManualOverride && progRec?.status === 'CURRENT') ||
      currentFocusSet.has(prog.id)
    ) {
      selfStatus = 'CURRENT';
    } else if (!isRequiredForStudent) {
      selfStatus = 'OPTIONAL';
    } else {
      selfStatus = 'UPCOMING';
    }

    // Aggregate calculation across this node and its descendants
    let completedRequiredUnitsCount = 0;
    let totalRequiredUnitsCount = 0;
    let completedOptionalUnitsCount = 0;
    let totalOptionalUnitsCount = 0;
    let weightedProgressSum = 0;

    // Does this node itself count as a learning unit?
    // Rule: CONTAINER never counts. ENROLLABLE or HYBRID counts as 1 unit if it is in the student's enrolled scope
    // AND (it has no children OR it is explicitly HYBRID).
    // Note: If an ENROLLABLE node has children assigned under it, we treat it as having its own unit only if it's a leaf or HYBRID,
    // preventing accidental double-counting when a parent was marked ENROLLABLE before children were added.
    const countsOwnRequirement =
      isDirectlyEnrolledScope &&
      !isContainer &&
      (computedChildren.length === 0 || prog.nodeType === 'HYBRID');

    if (countsOwnRequirement) {
      if (isRequiredForStudent) {
        totalRequiredUnitsCount += 1;
        weightedProgressSum += selfProgress;
        if (selfStatus === 'COMPLETED' || selfStatus === 'PRIOR_LEARNING_APPROVED') {
          completedRequiredUnitsCount += 1;
        }
      } else {
        totalOptionalUnitsCount += 1;
        if (selfStatus === 'COMPLETED' || selfStatus === 'PRIOR_LEARNING_APPROVED') {
          completedOptionalUnitsCount += 1;
        }
      }
    }

    for (const child of computedChildren) {
      completedRequiredUnitsCount += child.completedRequiredUnitsCount;
      totalRequiredUnitsCount += child.totalRequiredUnitsCount;
      completedOptionalUnitsCount += child.completedOptionalUnitsCount;
      totalOptionalUnitsCount += child.totalOptionalUnitsCount;
      weightedProgressSum += child.aggregateProgress * child.totalRequiredUnitsCount;
    }

    let aggregateProgress = 0;
    if (isPriorApproved && computedChildren.length === 0) {
      aggregateProgress = 100;
    } else if (totalRequiredUnitsCount > 0) {
      aggregateProgress = Math.min(100, Math.max(0, Math.round(weightedProgressSum / totalRequiredUnitsCount)));
    } else if (countsOwnRequirement) {
      aggregateProgress = selfProgress;
    } else if (computedChildren.length > 0) {
      // All children are optional
      const optAvg =
        computedChildren.reduce((acc, c) => acc + c.aggregateProgress, 0) / computedChildren.length;
      aggregateProgress = Math.round(optAvg);
    }

    // Determine overall node status
    let nodeStatus: LearningUnitStatus = selfStatus;
    if (isPriorApproved && computedChildren.length === 0) {
      nodeStatus = 'PRIOR_LEARNING_APPROVED';
    } else if (isLockedByPrerequisite) {
      nodeStatus = 'LOCKED';
    } else if (computedChildren.length > 0) {
      if (totalRequiredUnitsCount > 0 && completedRequiredUnitsCount === totalRequiredUnitsCount) {
        nodeStatus = 'COMPLETED';
      } else if (
        aggregateProgress > 0 ||
        computedChildren.some((c) => c.status === 'CURRENT' || c.status === 'COMPLETED')
      ) {
        nodeStatus = 'CURRENT';
      } else if (!isRequiredForStudent && totalRequiredUnitsCount === 0) {
        nodeStatus = 'OPTIONAL';
      } else {
        nodeStatus = 'UPCOMING';
      }
    }

    const computedNode: ComputedProgramNodeProgress = {
      program: prog,
      breadcrumbPath,
      depth,
      isContainer,
      isHybrid,
      isEnrollableLeaf,
      isDirectlyEnrolledScope,
      isAncestorContextOnly,
      isRequiredForStudent,
      status: nodeStatus,
      selfProgress,
      selfStatus,
      completedLessons,
      totalLessons,
      completedTopics: progRec?.completedTopics || [],
      tutorNotes: progRec?.tutorNotes || '',
      evidenceReference: progRec?.evidenceReference || priorRec?.evidenceReference || '',
      aggregateProgress,
      completedRequiredUnitsCount,
      totalRequiredUnitsCount,
      completedOptionalUnitsCount,
      totalOptionalUnitsCount,
      isManualOverride,
      progressSource,
      autoAttendanceProgress: autoAttendance.percentage,
      attendedSessionsCount: autoAttendance.attendedSessions,
      expectedDurationSessions: autoAttendance.expectedSessions,
      missingPrerequisites,
      isLockedByPrerequisite,
      priorLearningRecord: priorRec,
      children: computedChildren,
    };

    flatUnitsMap.set(prog.id, computedNode);
    return computedNode;
  };

  // Build root branches for all visible roots
  const rootNodes: ProgramRecord[] = [];
  for (const id of scope.visibleTreeProgramIds) {
    const p = programsMap.get(id);
    if (!p) continue;
    if (!p.parentProgramId || !scope.visibleTreeProgramIds.has(p.parentProgramId)) {
      rootNodes.push(p);
    }
  }
  rootNodes.sort(compareProgramsByCanonicalOrder);

  const rootBranches = rootNodes.map((r) => buildComputedNode(r, 0, new Set()));

  // Compute summary metrics across all learning units in scope
  let totalRequiredUnits = 0;
  let completedRequiredUnits = 0;
  let priorLearningApprovedUnits = 0;
  let inProgressUnits = 0;
  let upcomingUnits = 0;
  let lockedUnits = 0;
  let optionalUnits = 0;
  let requiredProgressSum = 0;

  const currentUnits: ComputedProgramNodeProgress[] = [];
  const nextRecommendedUnits: ComputedProgramNodeProgress[] = [];
  const completedUnitsList: ComputedProgramNodeProgress[] = [];

  for (const node of flatUnitsMap.values()) {
    const countsAsLearningUnit =
      node.isDirectlyEnrolledScope &&
      !node.isContainer &&
      (node.children.length === 0 || node.isHybrid);

    if (!countsAsLearningUnit) continue;

    if (node.selfStatus === 'PRIOR_LEARNING_APPROVED') {
      priorLearningApprovedUnits += 1;
    }

    if (node.isRequiredForStudent) {
      totalRequiredUnits += 1;
      requiredProgressSum += node.selfProgress;

      if (node.selfStatus === 'COMPLETED' || node.selfStatus === 'PRIOR_LEARNING_APPROVED') {
        completedRequiredUnits += 1;
        completedUnitsList.push(node);
      } else if (node.selfStatus === 'CURRENT') {
        inProgressUnits += 1;
        currentUnits.push(node);
      } else if (node.selfStatus === 'LOCKED') {
        lockedUnits += 1;
      } else {
        upcomingUnits += 1;
        nextRecommendedUnits.push(node);
      }
    } else {
      optionalUnits += 1;
      if (node.selfStatus === 'COMPLETED' || node.selfStatus === 'PRIOR_LEARNING_APPROVED') {
        completedUnitsList.push(node);
      } else if (node.selfStatus === 'CURRENT') {
        currentUnits.push(node);
      }
    }
  }

  // Build structured independent Series Pathways & Standalone Programmes summaries
  const savedSeriesProgressionMap: Record<string, any> =
    studentRecord?.seriesProgression && typeof studentRecord.seriesProgression === 'object'
      ? studentRecord.seriesProgression
      : {};

  const seriesPathways: ComputedSeriesPathwaySummary[] = scope.seriesPathways.map((sp) => {
    const stageNodes = sp.stages
      .map((s) => flatUnitsMap.get(s.id))
      .filter((n): n is ComputedProgramNodeProgress => Boolean(n));

    const requiredStages = stageNodes.filter((n) => n.isRequiredForStudent);
    const completedRequiredCount = requiredStages.filter(
      (n) => n.selfStatus === 'COMPLETED' || n.selfStatus === 'PRIOR_LEARNING_APPROVED'
    ).length;
    const totalRequiredCount = requiredStages.length;
    const progressPercent =
      totalRequiredCount > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(
                requiredStages.reduce((sum, n) => sum + n.selfProgress, 0) / totalRequiredCount
              )
            )
          )
        : stageNodes.length > 0
        ? Math.round(stageNodes.reduce((sum, n) => sum + n.selfProgress, 0) / stageNodes.length)
        : 0;

    const savedCurrentId = savedSeriesProgressionMap[sp.seriesId]?.currentStageProgramId;
    const savedCurrentNode = savedCurrentId
      ? stageNodes.find(
          (n) =>
            n.program.id === savedCurrentId &&
            n.selfStatus !== 'COMPLETED' &&
            n.selfStatus !== 'PRIOR_LEARNING_APPROVED' &&
            !n.isLockedByPrerequisite
        ) || null
      : null;

    const currentStage =
      savedCurrentNode ||
      stageNodes.find((n) => n.selfStatus === 'CURRENT') ||
      stageNodes.find(
        (n) =>
          n.isRequiredForStudent &&
          n.selfStatus !== 'COMPLETED' &&
          n.selfStatus !== 'PRIOR_LEARNING_APPROVED' &&
          !n.isLockedByPrerequisite
      ) ||
      stageNodes.find(
        (n) =>
          n.selfStatus !== 'COMPLETED' &&
          n.selfStatus !== 'PRIOR_LEARNING_APPROVED' &&
          !n.isLockedByPrerequisite
      ) ||
      null;

    const nextEligibleStage =
      stageNodes.find(
        (n) =>
          n.program.id !== currentStage?.program.id &&
          n.selfStatus !== 'COMPLETED' &&
          n.selfStatus !== 'PRIOR_LEARNING_APPROVED' &&
          !n.isLockedByPrerequisite
      ) ||
      (currentStage &&
      currentStage.selfStatus !== 'COMPLETED' &&
      currentStage.selfStatus !== 'PRIOR_LEARNING_APPROVED'
        ? currentStage
        : null);

    return {
      seriesId: sp.seriesId,
      seriesProgram: sp.seriesProgram,
      parentBranch: sp.parentBranch,
      progressionRule: sp.progressionRule,
      stages: stageNodes,
      currentStage,
      nextEligibleStage,
      completedRequiredCount,
      totalRequiredCount,
      progressPercent,
      isCompleted: totalRequiredCount > 0 && completedRequiredCount === totalRequiredCount,
    };
  });

  const standaloneUnits: ComputedProgramNodeProgress[] = scope.standalonePrograms
    .map((p) => flatUnitsMap.get(p.id))
    .filter((n): n is ComputedProgramNodeProgress => Boolean(n));

  // If no unit is explicitly CURRENT yet, promote the first unlocked UPCOMING required unit as recommended/active
  if (currentUnits.length === 0 && nextRecommendedUnits.length > 0) {
    const firstUnlocked = nextRecommendedUnits.find((u) => !u.isLockedByPrerequisite);
    if (firstUnlocked) {
      currentUnits.push(firstUnlocked);
    }
  }

  const overallProgress =
    totalRequiredUnits > 0 ? Math.min(100, Math.max(0, Math.round(requiredProgressSum / totalRequiredUnits))) : 0;

  return {
    pathwayStatus:
      extracted.selectedProgramIds.length > 0 ? 'CONFIGURED' : 'PENDING_PROGRAMME_CONFIRMATION',
    overallProgress,
    totalRequiredUnits,
    completedRequiredUnits,
    priorLearningApprovedUnits,
    inProgressUnits,
    upcomingUnits,
    lockedUnits,
    optionalUnits,
    rootBranches,
    seriesPathways,
    standaloneUnits,
    flatUnitsMap,
    currentUnits,
    nextRecommendedUnits,
    completedUnitsList,
  };
}

/**
 * Fetches all courseProgress records for a given student across all configured client databases.
 */
export async function fetchStudentProgressRecords(
  studentId: string
): Promise<StudentUnitProgressRecord[]> {
  if (!studentId) return [];
  const dbs = getAllClientDatabases();
  const recordsMap = new Map<string, StudentUnitProgressRecord>();

  const snaps = await Promise.all(
    dbs.map((database: Firestore) =>
      getDocs(query(collection(database, 'courseProgress'), where('studentId', '==', studentId))).catch(
        () => null
      )
    )
  );

  for (const snap of snaps) {
    if (!snap) continue;
    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      const programId = data.programId || data.courseId || docSnap.id.replace(`${studentId}_`, '');
      recordsMap.set(programId, {
        id: docSnap.id,
        studentId: data.studentId || studentId,
        programId,
        programTitle: data.programTitle || data.courseTitle || '',
        programPath: data.programPath || '',
        progress: typeof data.progress === 'number' ? data.progress : 0,
        selfProgress: typeof data.selfProgress === 'number' ? data.selfProgress : undefined,
        status: (data.status as LearningUnitStatus) || 'NOT_STARTED',
        completedLessons: typeof data.completedLessons === 'number' ? data.completedLessons : 0,
        totalLessons: typeof data.totalLessons === 'number' ? data.totalLessons : 8,
        completedTopics: Array.isArray(data.completedTopics) ? data.completedTopics : [],
        tutorNotes: data.tutorNotes || '',
        evidenceReference: data.evidenceReference || '',
        assessmentIds: Array.isArray(data.assessmentIds) ? data.assessmentIds : [],
        isManualOverride: typeof data.isManualOverride === 'boolean' ? data.isManualOverride : undefined,
        lastUpdatedByUid: data.lastUpdatedByUid,
        lastUpdatedByName: data.lastUpdatedByName,
        completedAt: data.completedAt || null,
        updatedAt: data.updatedAt,
      });
    }
  }

  return Array.from(recordsMap.values());
}

/**
 * Fetches all priorLearningRecognitions for a student across all client databases.
 */
export async function fetchStudentPriorLearningRecognitions(
  studentId?: string
): Promise<PriorLearningRecognitionRecord[]> {
  const dbs = getAllClientDatabases();
  const map = new Map<string, PriorLearningRecognitionRecord>();

  const snaps = await Promise.all(
    dbs.map((database: Firestore) => {
      const q = studentId
        ? query(collection(database, 'priorLearningRecognitions'), where('studentId', '==', studentId))
        : collection(database, 'priorLearningRecognitions');
      return getDocs(q).catch(() => null);
    })
  );

  for (const snap of snaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      const data = d.data();
      map.set(d.id, {
        id: d.id,
        studentId: data.studentId || '',
        studentName: data.studentName || '',
        enrolmentId: data.enrolmentId || '',
        programId: data.programId || '',
        programTitle: data.programTitle || '',
        programPath: data.programPath || '',
        status: (data.status as PriorLearningStatus) || 'PENDING',
        recognitionType:
          (data.recognitionType as PriorLearningRecognitionType) || 'PRIOR_COMPLETION',
        evidenceReference: data.evidenceReference || '',
        verificationNotes: data.verificationNotes || '',
        requestedByUid: data.requestedByUid || '',
        requestedByName: data.requestedByName || '',
        requestedByRole: data.requestedByRole || 'STUDENT',
        requestedAt: data.requestedAt,
        verifiedByUid: data.verifiedByUid,
        verifiedByName: data.verifiedByName,
        verifiedByRole: data.verifiedByRole,
        verifiedAt: data.verifiedAt,
        updatedAt: data.updatedAt,
      });
    }
  }

  return Array.from(map.values());
}

/**
 * Submits or records a Prior-Learning Recognition entry.
 * - Students and Parents create records with status = 'PENDING' (cannot self-approve).
 * - Tutors and Admins can either create with status = 'APPROVED' directly or verify a pending request.
 */
export async function submitPriorLearningRecognition(input: {
  studentId: string;
  studentName?: string;
  enrolmentId?: string;
  program: ProgramRecord;
  programsMap: Map<string, ProgramRecord>;
  recognitionType: PriorLearningRecognitionType;
  evidenceReference: string;
  verificationNotes: string;
  actorUid: string;
  actorName: string;
  actorRole: 'STUDENT' | 'PARENT' | 'TUTOR' | 'ADMIN';
  approveImmediately?: boolean;
}): Promise<PriorLearningRecognitionRecord> {
  const breadcrumbs = getProgramBreadcrumbs(input.program.id, input.programsMap);
  const programPath = breadcrumbs.map((b) => b.title).join(' › ');

  const canSelfVerify = input.actorRole === 'ADMIN' || input.actorRole === 'TUTOR';
  const status: PriorLearningStatus =
    canSelfVerify && input.approveImmediately !== false ? 'APPROVED' : 'PENDING';

  const recordId = `${input.studentId}_${input.program.id}`;
  const payload: any = {
    studentId: input.studentId,
    studentName: input.studentName || '',
    enrolmentId: input.enrolmentId || '',
    programId: input.program.id,
    programTitle: input.program.title,
    programPath,
    status,
    recognitionType: input.recognitionType,
    evidenceReference: input.evidenceReference.trim(),
    verificationNotes: input.verificationNotes.trim(),
    requestedByUid: input.actorUid,
    requestedByName: input.actorName,
    requestedByRole: input.actorRole,
    requestedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (status === 'APPROVED') {
    payload.verifiedByUid = input.actorUid;
    payload.verifiedByName = input.actorName;
    payload.verifiedByRole = input.actorRole === 'ADMIN' ? 'ADMIN' : 'TUTOR';
    payload.verifiedAt = serverTimestamp();
  }

  const dbs = getAllClientDatabases();
  await Promise.all(
    dbs.map((database: Firestore) =>
      setDoc(doc(database, 'priorLearningRecognitions', recordId), payload, { merge: true }).catch(
        (err) => {
          if (database === db) throw err;
        }
      )
    )
  );

  // If approved immediately, also reflect in courseProgress for this exact programId
  if (status === 'APPROVED') {
    await Promise.all(
      dbs.map((database: Firestore) =>
        setDoc(
          doc(database, 'courseProgress', recordId),
          {
            studentId: input.studentId,
            programId: input.program.id,
            courseId: input.program.id,
            programTitle: input.program.title,
            courseTitle: input.program.title,
            programPath,
            progress: 100,
            selfProgress: 100,
            status: 'PRIOR_LEARNING_APPROVED',
            evidenceReference: input.evidenceReference.trim(),
            tutorNotes: input.verificationNotes.trim(),
            lastUpdatedByUid: input.actorUid,
            lastUpdatedByName: input.actorName,
            completedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => null)
      )
    );
  }

  return {
    id: recordId,
    ...payload,
  };
}

/**
 * Allows an authorised Tutor or Admin to approve or reject a Prior-Learning Recognition record.
 */
export async function reviewPriorLearningRecognition(input: {
  recordId: string;
  studentId: string;
  programId: string;
  programTitle: string;
  programPath: string;
  decision: 'APPROVED' | 'REJECTED';
  verificationNotes: string;
  evidenceReference?: string;
  verifierUid: string;
  verifierName: string;
  verifierRole: 'TUTOR' | 'ADMIN';
}): Promise<void> {
  const dbs = getAllClientDatabases();
  const updatePayload: any = {
    status: input.decision,
    verificationNotes: input.verificationNotes.trim(),
    verifiedByUid: input.verifierUid,
    verifiedByName: input.verifierName,
    verifiedByRole: input.verifierRole,
    verifiedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.evidenceReference !== undefined) {
    updatePayload.evidenceReference = input.evidenceReference.trim();
  }

  await Promise.all(
    dbs.map((database: Firestore) =>
      setDoc(doc(database, 'priorLearningRecognitions', input.recordId), updatePayload, {
        merge: true,
      }).catch((err) => {
        if (database === db) throw err;
      })
    )
  );

  const progressDocId = `${input.studentId}_${input.programId}`;
  if (input.decision === 'APPROVED') {
    await Promise.all(
      dbs.map((database: Firestore) =>
        setDoc(
          doc(database, 'courseProgress', progressDocId),
          {
            studentId: input.studentId,
            programId: input.programId,
            courseId: input.programId,
            programTitle: input.programTitle,
            courseTitle: input.programTitle,
            programPath: input.programPath,
            progress: 100,
            selfProgress: 100,
            status: 'PRIOR_LEARNING_APPROVED',
            tutorNotes: input.verificationNotes.trim(),
            evidenceReference: input.evidenceReference || '',
            lastUpdatedByUid: input.verifierUid,
            lastUpdatedByName: input.verifierName,
            completedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => null)
      )
    );
  }
}

/**
 * Updates a student's learning unit progress in `courseProgress` and synchronises summary metrics.
 */
export async function updateStudentUnitProgress(input: {
  studentId: string;
  program: ProgramRecord;
  programsMap: Map<string, ProgramRecord>;
  progress: number;
  selfProgress?: number;
  status?: LearningUnitStatus;
  completedLessons?: number;
  totalLessons?: number;
  completedTopics?: string[];
  tutorNotes?: string;
  evidenceReference?: string;
  isManualOverride?: boolean;
  resetToAuto?: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const breadcrumbs = getProgramBreadcrumbs(input.program.id, input.programsMap);
  const programPath = breadcrumbs.map((b) => b.title).join(' › ');
  const docId = `${input.studentId}_${input.program.id}`;

  const isResetting = Boolean(input.resetToAuto);
  const isManualOverride = isResetting ? false : input.isManualOverride !== false;

  const clampedProgress = isResetting
    ? 0
    : Math.min(100, Math.max(0, Math.round(input.progress)));
  const clampedSelf = isResetting
    ? 0
    : typeof input.selfProgress === 'number'
    ? Math.min(100, Math.max(0, Math.round(input.selfProgress)))
    : clampedProgress;

  const status: LearningUnitStatus = isResetting
    ? 'UPCOMING'
    : input.status ||
      (clampedProgress >= 100 ? 'COMPLETED' : clampedProgress > 0 ? 'CURRENT' : 'UPCOMING');

  const payload: any = {
    studentId: input.studentId,
    programId: input.program.id,
    courseId: input.program.id,
    programTitle: input.program.title,
    courseTitle: input.program.title,
    programPath,
    progress: clampedProgress,
    selfProgress: clampedSelf,
    status,
    isManualOverride,
    completedLessons: isResetting
      ? 0
      : typeof input.completedLessons === 'number'
      ? input.completedLessons
      : Math.round((clampedProgress / 100) * (input.totalLessons || 8)),
    totalLessons: input.totalLessons || input.program.lessonsCount || 8,
    completedTopics: input.completedTopics || [],
    tutorNotes: input.tutorNotes ?? '',
    evidenceReference: input.evidenceReference ?? '',
    lastUpdatedByUid: input.actorUid,
    lastUpdatedByName: input.actorName,
    completedAt: status === 'COMPLETED' ? new Date().toISOString() : null,
    updatedAt: serverTimestamp(),
  };

  const dbs = getAllClientDatabases();
  await Promise.all(
    dbs.map((database: Firestore) =>
      setDoc(doc(database, 'courseProgress', docId), payload, { merge: true }).catch((err) => {
        if (database === db) throw err;
      })
    )
  );
}

/**
 * Persists a student's configured recursive programme pathway across `students`, `individualStudents`, and `users`.
 * Never invents fallback tracks — if `selectedProgramIds` is empty, marks the student as `PENDING_PROGRAMME_CONFIRMATION`.
 */
export async function saveStudentPathwayConfiguration(input: {
  studentId: string;
  studentUid?: string;
  studentName?: string;
  selectedProgramIds: string[];
  optionalProgramIds?: string[];
  priorRecognisedProgramIds?: string[];
  excludedProgramIds?: string[];
  currentFocusProgramIds?: string[];
  deliveryType: ProgramDeliveryOption;
  agreedFee?: number;
  pricingArrangement?: {
    mode: 'PUBLIC_GROUP' | 'PRIVATE_MENTORSHIP' | 'SCHOOL_COHORT' | 'CUSTOM';
    amount: number;
    currency: string;
    billingCycle: string;
    notes?: string;
  };
  assignedTutorId?: string;
  assignedTutorName?: string;
  actorUid?: string;
  actorName?: string;
  actorRole?: string;
  programsMap: Map<string, ProgramRecord>;
}): Promise<ResolvedEnrolmentScope> {
  const scope = resolveEnrolmentScope(input.selectedProgramIds, input.programsMap, {
    optionalProgramIds: input.optionalProgramIds,
    excludedProgramIds: input.excludedProgramIds,
  });

  const pathwayStatus =
    scope.selectedNodes.length > 0 ? 'CONFIGURED' : 'PENDING_PROGRAMME_CONFIRMATION';

  const rootIds = scope.enrolledRootPrograms.map((r) => r.id);
  const rootTitles = scope.enrolledRootPrograms.map((r) => r.title);
  const selectedTitles = scope.selectedNodes.map((n) => n.title);
  const assignedUnitIds = scope.assignedLearningUnits.map((u) => u.id);
  const assignedUnitTitles = scope.assignedLearningUnits.map((u) => u.title);

  // Primary display label derived strictly from actual selected nodes (never a hardcoded fallback)
  const primaryTrackLabel =
    selectedTitles.length > 0
      ? selectedTitles.join(', ')
      : 'Pending Programme Confirmation';

  const enrolledProgramsMetadata = scope.selectedNodes.map((node) => {
    const breadcrumbs = getProgramBreadcrumbs(node.id, input.programsMap);
    return {
      programId: node.id,
      title: node.title,
      breadcrumbPath: breadcrumbs.map((b) => b.title).join(' › '),
      nodeType: node.nodeType,
      rootProgramId: node.rootProgramId || node.id,
      deliveryType: input.deliveryType,
    };
  });

  const updatePayload: any = {
    pathwayStatus,
    enrolledRootProgramIds: rootIds,
    enrolledRootProgramTitles: rootTitles,
    enrolledSeriesIds: scope.enrolledSeriesIds,
    selectedProgramIds: scope.selectedNodes.map((n) => n.id),
    assignedProgramIds: assignedUnitIds,
    assignedTrackIds: scope.selectedNodes.map((n) => n.id),
    optionalProgramIds: input.optionalProgramIds || [],
    excludedProgramIds: input.excludedProgramIds || [],
    currentFocusProgramIds: input.currentFocusProgramIds || [],
    enrolledProgramTitles: selectedTitles,
    enrolledProgramsMetadata,
    programId: scope.selectedNodes[0]?.id || null,
    programTitle: selectedTitles[0] || null,
    programName: selectedTitles[0] || null,
    track: primaryTrackLabel,
    subjects: assignedUnitTitles.slice(0, 8).join(', '),
    deliveryType: input.deliveryType,
    updatedAt: serverTimestamp(),
  };

  const isTutorActor = String(input.actorRole || '').trim().toLowerCase() === 'tutor';

  // CRITICAL FINANCIAL SEPARATION RULE: Tutors are NEVER permitted to modify pricingArrangement, agreedFee, or billingModel
  if (input.pricingArrangement && !isTutorActor) {
    updatePayload.pricingArrangement = input.pricingArrangement;
    updatePayload.agreedFee = input.pricingArrangement.amount;
    updatePayload.billingModel = input.pricingArrangement.mode;
  }

  if (input.assignedTutorId !== undefined && !isTutorActor) {
    updatePayload.assignedTutorId = input.assignedTutorId;
    updatePayload.tutorId = input.assignedTutorId;
  }
  if (input.assignedTutorName !== undefined && !isTutorActor) {
    updatePayload.assignedTutorName = input.assignedTutorName;
    updatePayload.tutorName = input.assignedTutorName;
  }

  const mergeEnrolledProgramsPreservingBilling = (existingRaw: any): any[] => {
    const existingArr = Array.isArray(existingRaw) ? existingRaw : [];
    const hasStructured = existingArr.some((item) => item && typeof item === 'object');
    if (!hasStructured) {
      return selectedTitles;
    }
    const existingObjects = existingArr.filter((item) => item && typeof item === 'object');
    return scope.selectedNodes.map((node) => {
      const existingMatch = existingObjects.find(
        (ep) =>
          String(ep.programId || ep.id || '').trim() === node.id ||
          String(ep.title || ep.programName || ep.name || '').trim().toLowerCase() ===
            node.title.trim().toLowerCase()
      );
      return {
        ...(existingMatch || {}),
        programId: node.id,
        id: existingMatch?.id || node.id,
        title: node.title,
        programName: node.title,
        deliveryType: existingMatch?.deliveryType || input.deliveryType,
      };
    });
  };

  const dbs = getAllClientDatabases();
  const targetDocIds = Array.from(
    new Set([input.studentId, input.studentUid].filter((x): x is string => Boolean(x)))
  );

  await Promise.all(
    dbs.map(async (database: Firestore) => {
      const targetSnapshots = await Promise.all(
        targetDocIds.map(async (docId) => {
          const stdRef = doc(database, 'students', docId);
          const indRef = doc(database, 'individualStudents', docId);
          const [stdSnap, indSnap] = await Promise.all([
            getDoc(stdRef).catch(() => null),
            getDoc(indRef).catch(() => null),
          ]);
          return { docId, stdRef, indRef, stdSnap, indSnap };
        })
      );

      const writes: Promise<any>[] = [];
      let matchedAnyStudentDoc = false;

      for (const { docId, stdRef, indRef, stdSnap, indSnap } of targetSnapshots) {
        if (stdSnap?.exists()) {
          matchedAnyStudentDoc = true;
          writes.push(
            setDoc(
              stdRef,
              {
                ...updatePayload,
                enrolledPrograms: mergeEnrolledProgramsPreservingBilling(stdSnap.data()?.enrolledPrograms),
              },
              { merge: true }
            ).catch(() => null)
          );
        }
        if (indSnap?.exists()) {
          matchedAnyStudentDoc = true;
          writes.push(
            setDoc(
              indRef,
              {
                ...updatePayload,
                enrolledPrograms: mergeEnrolledProgramsPreservingBilling(indSnap.data()?.enrolledPrograms),
              },
              { merge: true }
            ).catch(() => null)
          );
        }
        writes.push(
          updateDoc(doc(database, 'users', docId), {
            ...updatePayload,
            enrolledPrograms: selectedTitles,
          }).catch(() => null)
        );
      }

      // Only create a doc on the primary studentId if no existing doc was found anywhere AND we have a real studentName
      if (!matchedAnyStudentDoc && input.studentId && String(input.studentName || '').trim()) {
        writes.push(
          setDoc(
            doc(database, 'individualStudents', input.studentId),
            {
              ...updatePayload,
              fullName: String(input.studentName).trim(),
              studentName: String(input.studentName).trim(),
              enrolledPrograms: selectedTitles,
            },
            { merge: true }
          ).catch(() => null)
        );
      }

      await Promise.all(writes);
    })
  );

  return scope;
}

export type TutorProgressionActionType =
  | 'MARK_STAGE_COMPLETED'
  | 'ADVANCE_TO_NEXT_STAGE'
  | 'UNLOCK_STAGE'
  | 'ASSIGN_STAGE'
  | 'ADMIN_CORRECTION';

export interface StudentProgressionHistoryEntry {
  id: string;
  studentId: string;
  studentName: string;
  studentSourceCollection: 'students' | 'individualStudents';
  schoolId?: string | null;
  parentId?: string | null;
  rootProgramId: string;
  rootProgramName: string;
  seriesId?: string | null;
  seriesTitle?: string | null;
  previousStageId: string | null;
  previousStageName: string | null;
  newStageId: string;
  newStageName: string;
  actionType: TutorProgressionActionType;
  completionDate?: string | null;
  tutorId: string;
  tutorName: string;
  actorRole: 'tutor' | 'admin';
  notes: string;
  evidenceReference?: string | null;
  createdAt: string;
}

/**
 * Fetches immutable progression audit history for a student from `studentProgressionHistory`.
 */
export async function fetchStudentProgressionHistory(
  studentId: string,
  authToken?: string | null
): Promise<StudentProgressionHistoryEntry[]> {
  if (!studentId) return [];

  if (authToken) {
    try {
      const res = await fetch('/.netlify/functions/tutor-progression', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          action: 'get_progression_history',
          studentId,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.history)) {
          return data.history as StudentProgressionHistoryEntry[];
        }
      }
    } catch {
      // Fallback to direct client Firestore query
    }
  }

  const dbs = getAllClientDatabases();
  const map = new Map<string, StudentProgressionHistoryEntry>();

  const snaps = await Promise.all(
    dbs.map((database: Firestore) =>
      getDocs(
        query(collection(database, 'studentProgressionHistory'), where('studentId', '==', studentId))
      ).catch(() => null)
    )
  );

  for (const snap of snaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      const data = d.data() || {};
      map.set(d.id, {
        id: d.id,
        studentId: String(data.studentId || studentId),
        studentName: String(data.studentName || 'Learner'),
        studentSourceCollection:
          data.studentSourceCollection === 'individualStudents' ? 'individualStudents' : 'students',
        schoolId: data.schoolId || null,
        parentId: data.parentId || null,
        rootProgramId: String(data.rootProgramId || ''),
        rootProgramName: String(data.rootProgramName || ''),
        previousStageId: data.previousStageId ? String(data.previousStageId) : null,
        previousStageName: data.previousStageName ? String(data.previousStageName) : null,
        newStageId: String(data.newStageId || ''),
        newStageName: String(data.newStageName || ''),
        actionType: (data.actionType as TutorProgressionActionType) || 'MARK_STAGE_COMPLETED',
        completionDate: data.completionDate ? String(data.completionDate) : null,
        tutorId: String(data.tutorId || ''),
        tutorName: String(data.tutorName || 'Tutor'),
        actorRole: data.actorRole === 'admin' ? 'admin' : 'tutor',
        notes: String(data.notes || ''),
        evidenceReference: data.evidenceReference ? String(data.evidenceReference) : null,
        createdAt: String(data.createdAt || new Date().toISOString()),
      });
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
}

/**
 * Executes a tutor-led or admin-led academic stage progression action (`mark_stage_completed`,
 * `advance_to_next_stage`, or `correct_progression_stage`), enforces zero financial mutation,
 * validates commercial enrolment boundaries (`REQUIRES_ADMIN_ENROLLMENT`), and records an
 * immutable audit entry in `studentProgressionHistory`.
 */
export async function recordTutorStageProgression(input: {
  action: 'mark_stage_completed' | 'advance_to_next_stage' | 'correct_progression_stage';
  studentId: string;
  studentName: string;
  sourceCollection?: 'students' | 'individualStudents';
  schoolId?: string | null;
  parentId?: string | null;
  seriesId?: string | null;
  stageProgramId: string;
  nextStageProgramId?: string | null;
  previousStageId?: string | null;
  enrolledRootProgramIds?: string[];
  notes?: string;
  evidenceReference?: string;
  completionDate?: string;
  autoAdvanceToNext?: boolean;
  actorUid: string;
  actorName: string;
  actorRole: 'tutor' | 'admin';
  authToken?: string | null;
  programsMap: Map<string, ProgramRecord>;
}): Promise<{
  ok: boolean;
  alreadyCompleted?: boolean;
  code?: string;
  error?: string;
  seriesId?: string;
  seriesTitle?: string;
  currentStageProgramId?: string;
  currentStageTitle?: string;
  historyRecord?: StudentProgressionHistoryEntry;
}> {
  const targetStage = input.programsMap.get(input.stageProgramId);
  if (!targetStage) {
    return {
      ok: false,
      code: 'STAGE_NOT_FOUND',
      error: 'Selected programme stage could not be found.',
    };
  }

  const nextStage = input.nextStageProgramId
    ? input.programsMap.get(input.nextStageProgramId) || null
    : null;
  const effectiveTargetForScopeCheck =
    input.action === 'advance_to_next_stage' && nextStage ? nextStage : targetStage;
  const targetRoot = getRootProgram(effectiveTargetForScopeCheck.id, input.programsMap);
  const targetRootId =
    targetRoot?.id || effectiveTargetForScopeCheck.rootProgramId || effectiveTargetForScopeCheck.id;

  const targetPathwayScope = resolveProgramPathwayScope(
    effectiveTargetForScopeCheck.id,
    input.programsMap
  );
  const resolvedSeriesId =
    targetPathwayScope?.kind === 'series'
      ? targetPathwayScope.seriesProgram.id
      : effectiveTargetForScopeCheck.id;
  const resolvedSeriesTitle =
    targetPathwayScope?.kind === 'series'
      ? targetPathwayScope.seriesProgram.title
      : effectiveTargetForScopeCheck.title;

  if (input.seriesId && input.seriesId !== resolvedSeriesId) {
    return {
      ok: false,
      code: 'SERIES_MISMATCH',
      error: `"${effectiveTargetForScopeCheck.title}" does not belong to the selected series.`,
    };
  }

  // Enforce commercial enrolment boundary for tutors
  if (
    input.actorRole === 'tutor' &&
    Array.isArray(input.enrolledRootProgramIds) &&
    input.enrolledRootProgramIds.length > 0
  ) {
    const enrolledRootSet = new Set(
      input.enrolledRootProgramIds
        .map((id) => getRootProgram(id, input.programsMap)?.id || id)
        .filter(Boolean)
    );
    if (!enrolledRootSet.has(targetRootId)) {
      return {
        ok: false,
        code: 'REQUIRES_ADMIN_ENROLLMENT',
        error: `Advancing to "${effectiveTargetForScopeCheck.title}" requires enrolment in "${
          targetRoot?.title || effectiveTargetForScopeCheck.title
        }". Please request administrative programme enrolment or billing approval.`,
      };
    }
  }

  // Try server-authoritative Netlify function first when authToken is present
  if (input.authToken) {
    try {
      const res = await fetch('/.netlify/functions/tutor-progression', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.authToken}`,
        },
        body: JSON.stringify({
          action: input.action,
          studentId: input.studentId,
          sourceCollection: input.sourceCollection || 'students',
          seriesId: input.seriesId || (targetPathwayScope?.kind === 'series' ? resolvedSeriesId : undefined),
          stageProgramId: input.stageProgramId,
          nextStageProgramId: input.nextStageProgramId || undefined,
          notes: input.notes || '',
          evidenceReference: input.evidenceReference || '',
          completionDate: input.completionDate || new Date().toISOString(),
          autoAdvanceToNext: Boolean(input.autoAdvanceToNext),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        return {
          ok: true,
          alreadyCompleted: Boolean(data.alreadyCompleted),
          seriesId: data.seriesId || resolvedSeriesId,
          seriesTitle: data.seriesTitle || resolvedSeriesTitle,
          currentStageProgramId: data.currentStageProgramId,
          currentStageTitle: data.currentStageTitle,
          historyRecord: data.historyRecord,
        };
      }
      if (
        data?.code === 'REQUIRES_ADMIN_ENROLLMENT' ||
        data?.code === 'PREREQUISITE_NOT_MET' ||
        data?.code === 'SEQUENTIAL_ORDER_VIOLATION' ||
        data?.code === 'SERIES_MISMATCH' ||
        data?.code === 'INVALID_STAGE_CONTAINER'
      ) {
        return {
          ok: false,
          code: data.code,
          error: data.error || 'Stage transition is not eligible.',
        };
      }
    } catch {
      // Fallback to client Firestore when Netlify function is offline in local dev
    }
  }

  // Client Firestore execution (strictly academic fields only — zero financial mutation)
  const nowIso = new Date().toISOString();
  const completionDate = input.completionDate || nowIso;

  if (input.action === 'mark_stage_completed' || input.action === 'advance_to_next_stage') {
    await updateStudentUnitProgress({
      studentId: input.studentId,
      program: targetStage,
      programsMap: input.programsMap,
      progress: 100,
      selfProgress: 100,
      status: 'COMPLETED',
      tutorNotes: input.notes || '',
      evidenceReference: input.evidenceReference || '',
      isManualOverride: true,
      actorUid: input.actorUid,
      actorName: input.actorName,
    });
  }

  if (nextStage && (input.action === 'advance_to_next_stage' || input.autoAdvanceToNext)) {
    await updateStudentUnitProgress({
      studentId: input.studentId,
      program: nextStage,
      programsMap: input.programsMap,
      progress: 10,
      selfProgress: 10,
      status: 'CURRENT',
      tutorNotes: input.notes || `Advanced to ${nextStage.title}`,
      isManualOverride: true,
      actorUid: input.actorUid,
      actorName: input.actorName,
    });
  }

  const resolvedNewStage = nextStage || targetStage;
  const previousStageProg = input.previousStageId
    ? input.programsMap.get(input.previousStageId) || null
    : targetStage;

  // Update ONLY academic stage pointers & THIS series's entry on student doc (NEVER financial fields)
  const academicStudentPatch: Record<string, any> = {
    currentStageProgramId: resolvedNewStage.id,
    currentStageTitle: resolvedNewStage.title,
    seriesProgression: {
      [resolvedSeriesId]: {
        seriesId: resolvedSeriesId,
        seriesTitle: resolvedSeriesTitle,
        scopeKind: targetPathwayScope?.kind === 'series' ? 'series' : 'standalone',
        progressionRule:
          targetPathwayScope?.kind === 'series'
            ? targetPathwayScope.progressionRule
            : 'flexible',
        currentStageProgramId: resolvedNewStage.id,
        currentStageTitle: resolvedNewStage.title,
        updatedAt: nowIso,
      },
    },
    lastProgressionUpdatedAt: nowIso,
    lastProgressionUpdatedByUid: input.actorUid,
    lastProgressionUpdatedByName: input.actorName,
  };

  const dbs = getAllClientDatabases();
  const colName = input.sourceCollection || 'students';
  const historyId = `${input.studentId}_${Date.now()}`;
  const actionType: TutorProgressionActionType =
    input.action === 'correct_progression_stage'
      ? 'ADMIN_CORRECTION'
      : input.action === 'advance_to_next_stage'
      ? 'ADVANCE_TO_NEXT_STAGE'
      : 'MARK_STAGE_COMPLETED';

  const historyRecord: StudentProgressionHistoryEntry = {
    id: historyId,
    studentId: input.studentId,
    studentName: input.studentName || 'Learner',
    studentSourceCollection: colName,
    schoolId: input.schoolId || null,
    parentId: input.parentId || null,
    rootProgramId: targetRootId,
    rootProgramName: targetRoot?.title || targetStage.title,
    seriesId: targetPathwayScope?.kind === 'series' ? resolvedSeriesId : null,
    seriesTitle: resolvedSeriesTitle,
    previousStageId: previousStageProg?.id || null,
    previousStageName: previousStageProg?.title || null,
    newStageId: resolvedNewStage.id,
    newStageName: resolvedNewStage.title,
    actionType,
    completionDate,
    tutorId: input.actorUid,
    tutorName: input.actorName,
    actorRole: input.actorRole,
    notes:
      input.notes ||
      (actionType === 'MARK_STAGE_COMPLETED'
        ? `Marked "${targetStage.title}" as completed in "${resolvedSeriesTitle}".`
        : `Advanced learner to "${resolvedNewStage.title}" in "${resolvedSeriesTitle}".`),
    evidenceReference: input.evidenceReference || null,
    createdAt: nowIso,
  };

  await Promise.all(
    dbs.flatMap((database: Firestore) => [
      setDoc(doc(database, colName, input.studentId), academicStudentPatch, { merge: true }).catch(
        () => null
      ),
      setDoc(doc(database, 'studentProgressionHistory', historyId), historyRecord).catch(
        () => null
      ),
    ])
  );

  return {
    ok: true,
    alreadyCompleted: false,
    seriesId: resolvedSeriesId,
    seriesTitle: resolvedSeriesTitle,
    currentStageProgramId: resolvedNewStage.id,
    currentStageTitle: resolvedNewStage.title,
    historyRecord,
  };
}

