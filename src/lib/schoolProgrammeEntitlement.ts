import {
  CANONICAL_CLASSES as RAW_CANONICAL_CLASSES,
  normalizeClassName as rawNormalizeClassName,
} from './jdi-assessment.js';

export const CANONICAL_CLASSES: string[] = RAW_CANONICAL_CLASSES.filter(
  (c: string) => c && c.toLowerCase() !== 'all'
);
export const normalizeClassName = (raw: unknown, fallback = ''): string =>
  rawNormalizeClassName(String(raw || '')) || fallback;

export type SchoolPartnershipLifecycleStatus =
  | 'PENDING_APPROVAL'
  | 'APPROVED_AWAITING_PAYMENT'
  | 'ACTIVE'
  | 'REJECTED'
  | 'SUSPENDED';

export interface NormalizedSchoolProgramme {
  id: string;
  name: string;
  description: string;
  level: string;
  classRange: string;
  targetClasses: string[];
  status: 'ACTIVE' | 'UPCOMING' | 'COMPLETED' | 'PAUSED' | 'HISTORICAL';
  durationMode: 'fixed_date' | 'admin_controlled';
  startDate: string;
  endDate: string;
  billingModel: 'package' | 'per_head';
  baseFee: number;
  amountPerHead: number;
  billingFrequency: 'monthly' | 'termly' | 'annual';
  defaultPaymentMode: string;
  hasEdclub: boolean;
  hasResources: boolean;
  hasAssessments: boolean;
  hasLiveClasses: boolean;
  hasCodingLab: boolean;
  isGeneralProgram?: boolean;
  assignedTutors?: any[];
}

export function expandCanonicalClassRangeString(rawInput: string | string[] | undefined | null): {
  coversAllClasses: boolean;
  classes: string[];
} {
  if (!rawInput) {
    return { coversAllClasses: true, classes: [...CANONICAL_CLASSES] };
  }

  const rawList = Array.isArray(rawInput)
    ? rawInput.map((v) => String(v || '').trim()).filter(Boolean)
    : String(rawInput || '')
        .split(/[,;|]+/)
        .map((v) => v.trim())
        .filter(Boolean);

  if (rawList.length === 0) {
    return { coversAllClasses: true, classes: [...CANONICAL_CLASSES] };
  }

  const joinedLower = rawList.join(' ').toLowerCase();
  if (
    joinedLower.includes('all class') ||
    joinedLower.includes('all cohort') ||
    joinedLower.includes('all level') ||
    joinedLower.includes('all grade') ||
    joinedLower.includes('entire school') ||
    joinedLower.includes('whole school') ||
    joinedLower === 'all'
  ) {
    return { coversAllClasses: true, classes: [...CANONICAL_CLASSES] };
  }

  const matched = new Set<string>();

  for (const token of rawList) {
    // Check for range like "Grade 4 - Grade 9" or "Grade 1 to Grade 6" or "JSS 1 - SSS 3"
    const rangeParts = token.split(/\s*(?:-|–|—|\bto\b)\s*/i).map((p) => p.trim()).filter(Boolean);
    if (rangeParts.length === 2) {
      const startNorm = normalizeClassName(rangeParts[0], '');
      const endNorm = normalizeClassName(rangeParts[1], '');
      const startIdx = CANONICAL_CLASSES.indexOf(startNorm as any);
      const endIdx = CANONICAL_CLASSES.indexOf(endNorm as any);
      if (startIdx !== -1 && endIdx !== -1) {
        const low = Math.min(startIdx, endIdx);
        const high = Math.max(startIdx, endIdx);
        for (let i = low; i <= high; i++) {
          matched.add(CANONICAL_CLASSES[i]);
        }
        continue;
      }
    }

    const singleNorm = normalizeClassName(token, '');
    if (singleNorm && CANONICAL_CLASSES.includes(singleNorm as any)) {
      matched.add(singleNorm);
      continue;
    }

    // Check broad category keywords like "Primary", "Junior Secondary", "Senior Secondary"
    const lower = token.toLowerCase();
    if (lower.includes('primary') || lower.includes('elementary')) {
      ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'].forEach((c) => matched.add(c));
    }
    if (lower.includes('junior') || lower.includes('jss') || lower.includes('middle')) {
      ['Grade 7', 'Grade 8', 'Grade 9'].forEach((c) => matched.add(c));
    }
    if (lower.includes('senior') || lower.includes('sss') || lower.includes('high')) {
      ['Grade 10', 'Grade 11', 'Grade 12'].forEach((c) => matched.add(c));
    }
    if (lower.includes('secondary')) {
      ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].forEach((c) => matched.add(c));
    }
  }

  if (matched.size === 0) {
    return { coversAllClasses: true, classes: [...CANONICAL_CLASSES] };
  }

  return {
    coversAllClasses: matched.size === CANONICAL_CLASSES.length,
    classes: CANONICAL_CLASSES.filter((c) => matched.has(c)),
  };
}

/**
 * Normalizes a raw school programme object.
 * CRITICAL: Existing programme records that do not have `hasCodingLab` explicitly set to `true`
 * are ALWAYS treated as `hasCodingLab: false`.
 */
export function normalizeSchoolProgrammeRecord(raw: any, index = 0): NormalizedSchoolProgramme {
  if (!raw || typeof raw !== 'object') {
    const name = String(raw || `Programme ${index + 1}`).trim();
    return {
      id: `prog-${index + 1}`,
      name,
      description: '',
      level: 'All Cohorts',
      classRange: 'Grade 1 - Grade 12',
      targetClasses: [...CANONICAL_CLASSES],
      status: 'ACTIVE',
      durationMode: 'fixed_date',
      startDate: '',
      endDate: '',
      billingModel: 'package',
      baseFee: 0,
      amountPerHead: 0,
      billingFrequency: 'termly',
      defaultPaymentMode: 'advance_termly',
      hasEdclub: false,
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: true,
      hasCodingLab: false,
      isGeneralProgram: true,
      assignedTutors: [],
    };
  }

  const rawTargetClasses = Array.isArray(raw.targetClasses)
    ? raw.targetClasses.map((c: any) => normalizeClassName(String(c || ''), '')).filter(Boolean)
    : [];
  const rawClassRange = String(raw.classRange || raw.level || '').trim();
  const expanded =
    rawTargetClasses.length > 0
      ? expandCanonicalClassRangeString(rawTargetClasses)
      : expandCanonicalClassRangeString(rawClassRange);

  const rawStatus = String(raw.status || 'ACTIVE').trim().toUpperCase();
  const validStatuses = ['ACTIVE', 'UPCOMING', 'COMPLETED', 'PAUSED', 'HISTORICAL'];
  const status = (validStatuses.includes(rawStatus) ? rawStatus : 'ACTIVE') as NormalizedSchoolProgramme['status'];

  return {
    id: String(raw.id || raw.programId || `prog-${index + 1}`).trim(),
    name: String(raw.name || raw.title || raw.programName || `Programme ${index + 1}`).trim(),
    description: String(raw.description || '').trim(),
    level: String(raw.level || raw.classRange || 'All Cohorts').trim(),
    classRange:
      rawClassRange ||
      (expanded.coversAllClasses
        ? 'Grade 1 - Grade 12'
        : expanded.classes.length > 0
        ? `${expanded.classes[0]} - ${expanded.classes[expanded.classes.length - 1]}`
        : 'Grade 1 - Grade 12'),
    targetClasses: expanded.classes,
    status,
    durationMode: raw.durationMode === 'admin_controlled' ? 'admin_controlled' : 'fixed_date',
    startDate: String(raw.startDate || '').trim(),
    endDate: String(raw.endDate || '').trim(),
    billingModel: raw.billingModel === 'per_head' ? 'per_head' : 'package',
    baseFee: Math.max(0, Number(raw.baseFee ?? raw.price ?? raw.fee ?? 0) || 0),
    amountPerHead: Math.max(0, Number(raw.amountPerHead ?? 0) || 0),
    billingFrequency:
      raw.billingFrequency === 'monthly'
        ? 'monthly'
        : raw.billingFrequency === 'annual'
        ? 'annual'
        : 'termly',
    defaultPaymentMode: String(raw.defaultPaymentMode || 'advance_termly').trim(),
    hasEdclub: Boolean(raw.hasEdclub === true),
    hasResources: raw.hasResources !== false,
    hasAssessments: raw.hasAssessments !== false,
    hasLiveClasses: raw.hasLiveClasses !== false,
    // Strictly false unless explicitly enabled by admin
    hasCodingLab: Boolean(raw.hasCodingLab === true),
    isGeneralProgram: Boolean(raw.isGeneralProgram),
    assignedTutors: Array.isArray(raw.assignedTutors) ? raw.assignedTutors : [],
  };
}

export function isSchoolProgrammeActiveForTerm(prog: any, now: Date = new Date()): boolean {
  if (!prog || typeof prog !== 'object') return false;
  const status = String(prog.status || 'ACTIVE').trim().toUpperCase();
  if (status !== 'ACTIVE') return false;

  if (prog.durationMode !== 'admin_controlled') {
    if (prog.startDate) {
      const start = new Date(prog.startDate);
      if (!Number.isNaN(start.getTime())) {
        const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0);
        if (now.getTime() < startDay.getTime()) return false;
      }
    }
    if (prog.endDate) {
      const end = new Date(prog.endDate);
      if (!Number.isNaN(end.getTime())) {
        const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999);
        if (now.getTime() > endDay.getTime()) return false;
      }
    }
  }
  return true;
}

export function doesProgrammeCoverClass(prog: any, targetClass?: string | null): boolean {
  if (!prog || typeof prog !== 'object') return false;
  if (!targetClass || !String(targetClass).trim()) return true;
  const trimmed = String(targetClass).trim();
  if (trimmed.toLowerCase() === 'all classes' || trimmed.toLowerCase() === 'all') return true;

  if (prog.isGeneralProgram && !prog.classRange && (!Array.isArray(prog.targetClasses) || prog.targetClasses.length === 0)) {
    return true;
  }

  const normalizedTarget = normalizeClassName(trimmed, '');
  if (!normalizedTarget) return true;

  const targetClasses = Array.isArray(prog.targetClasses) && prog.targetClasses.length > 0
    ? prog.targetClasses
    : prog.classRange || prog.level || '';

  const expanded = expandCanonicalClassRangeString(targetClasses);
  if (expanded.coversAllClasses) return true;
  return expanded.classes.includes(normalizedTarget);
}

export function isSchoolBillingEntitledForOperations(params: {
  schoolDoc?: Record<string, any> | null;
  subscriptionDoc?: Record<string, any> | null;
  isLocked?: boolean;
}): boolean {
  const { schoolDoc, subscriptionDoc, isLocked } = params;
  if (!schoolDoc) return false;

  if (isLocked === true) return false;

  const onboardingStatus = String(
    schoolDoc.onboardingStatus ||
      schoolDoc.partnershipStatus ||
      schoolDoc.applicationStatus ||
      subscriptionDoc?.onboardingStatus ||
      ''
  )
    .trim()
    .toUpperCase();

  if (
    onboardingStatus === 'PENDING_APPROVAL' ||
    onboardingStatus === 'REJECTED' ||
    onboardingStatus === 'SUSPENDED'
  ) {
    return false;
  }

  const billing = schoolDoc.billing || {};
  const billingStatus = String(billing.status || subscriptionDoc?.status || '').trim().toUpperCase();
  if (billing.manuallyLocked === true) return false;
  if (billingStatus === 'LOCKED' || billingStatus === 'SUSPENDED' || billingStatus === 'CANCELLED') {
    if (!billing.manuallyUnlocked && !subscriptionDoc?.override?.active && !subscriptionDoc?.exemption?.exempt) {
      return false;
    }
  }

  if (onboardingStatus === 'APPROVED_AWAITING_PAYMENT' || subscriptionDoc?.initialPaymentRequired === true) {
    const paidAmount = Math.max(
      Number(billing.amountPaid || 0),
      Number(subscriptionDoc?.amountPaid || 0)
    );
    const isMarkedPaid =
      billingStatus === 'PAID' ||
      (billingStatus === 'ACTIVE' && paidAmount > 0) ||
      Boolean(billing.manuallyUnlocked) ||
      Boolean(subscriptionDoc?.override?.active) ||
      Boolean(subscriptionDoc?.exemption?.exempt);

    if (!isMarkedPaid && paidAmount <= 0) {
      return false;
    }
  }

  return true;
}

export function resolveSchoolCodingLabEligibility(params: {
  schoolDoc?: Record<string, any> | null;
  subscriptionDoc?: Record<string, any> | null;
  isLocked?: boolean;
  targetClass?: string | null;
   targetClasses?: string[] | null;
  programmeId?: string | null;
  studentDoc?: Record<string, any> | null;
  now?: Date;
}): {
  eligible: boolean;
  reason: string;
  qualifyingProgrammes: NormalizedSchoolProgramme[];
} {
  const {
    schoolDoc,
    subscriptionDoc,
    isLocked,
    targetClass,
    targetClasses,
    programmeId,
    studentDoc,
    now = new Date(),
  } = params;

  if (!schoolDoc) {
    return {
      eligible: false,
      reason: 'Coding Lab is only available to partner schools with an approved Coding Lab programme.',
      qualifyingProgrammes: [],
    };
  }

  const schoolId = String(schoolDoc.id || schoolDoc.schoolId || '').trim();
  if (!schoolId || schoolId === 'PRIVATE_LEARNERS' || schoolId.toLowerCase() === 'private' || schoolId.toLowerCase() === 'individual') {
    return {
      eligible: false,
      reason: 'Coding Lab is not available for private or unassigned learners.',
      qualifyingProgrammes: [],
    };
  }

  if (!isSchoolBillingEntitledForOperations({ schoolDoc, subscriptionDoc, isLocked })) {
    return {
      eligible: false,
      reason: 'School programme payment activation is required before Coding Lab can be accessed.',
      qualifyingProgrammes: [],
    };
  }

  const rawPrograms = Array.isArray(schoolDoc.programs) ? schoolDoc.programs : [];
  const normalizedPrograms = rawPrograms
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) => normalizeSchoolProgrammeRecord(p, idx));

  // Filter to active programmes for current term that explicitly have hasCodingLab === true
  const activeCodingLabProgs = normalizedPrograms.filter(
    (p) => p.hasCodingLab === true && isSchoolProgrammeActiveForTerm(p, now)
  );

  if (activeCodingLabProgs.length === 0) {
    return {
      eligible: false,
      reason: 'No active approved programme with Coding Lab enabled is configured for this school.',
      qualifyingProgrammes: [],
    };
  }

  // Filter by requested programmeId if provided
  let candidateProgs = activeCodingLabProgs;
  if (programmeId && String(programmeId).trim()) {
    const reqId = String(programmeId).trim().toLowerCase();
    candidateProgs = candidateProgs.filter(
      (p) => p.id.toLowerCase() === reqId || p.name.toLowerCase() === reqId
    );
    if (candidateProgs.length === 0) {
      return {
        eligible: false,
        reason: 'The selected school programme does not have Coding Lab enabled or is not active.',
        qualifyingProgrammes: [],
      };
    }
  }

  // Filter by targetClass / targetClasses
  const classesToCheck: string[] = [];
  if (targetClass && String(targetClass).trim()) {
    classesToCheck.push(String(targetClass).trim());
  }
  if (Array.isArray(targetClasses)) {
    targetClasses.forEach((c) => {
      if (c && String(c).trim()) classesToCheck.push(String(c).trim());
    });
  }
  if (studentDoc) {
    const stClass = String(
      studentDoc.class || studentDoc.className || studentDoc.grade || studentDoc.classLevel || ''
    ).trim();
    if (stClass) classesToCheck.push(stClass);
  }

  if (classesToCheck.length > 0) {
    candidateProgs = candidateProgs.filter((prog) =>
      classesToCheck.some((cls) => doesProgrammeCoverClass(prog, cls))
    );
    if (candidateProgs.length === 0) {
      return {
        eligible: false,
        reason: 'No active Coding Lab programme covers the selected class/grade at this school.',
        qualifyingProgrammes: [],
      };
    }
  }

  // If evaluating for a specific student, verify student's programme assignment if the student has explicit school programme assignments
  if (studentDoc) {
    const studentProgTokens = new Set<string>();
    const pushToken = (val: unknown) => {
      const s = String(val || '').trim().toLowerCase();
      if (s && s !== 'general' && s !== 'school' && s !== 'none') studentProgTokens.add(s);
    };

    pushToken(studentDoc.programId);
    pushToken(studentDoc.programName);
    pushToken(studentDoc.programTitle);
    [
      studentDoc.programIds,
      studentDoc.selectedProgramIds,
      studentDoc.assignedProgramIds,
      studentDoc.enrolledPrograms,
      studentDoc.programs,
    ].forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((item) => {
          if (typeof item === 'string') pushToken(item);
          else if (item && typeof item === 'object') {
            pushToken(item.id || item.programId);
            pushToken(item.name || item.title || item.programName);
          }
        });
      }
    });

    // Check if the student's tokens match any known programme on this school
    if (studentProgTokens.size > 0) {
      const matchesAnySchoolProgramme = normalizedPrograms.some(
        (p) =>
          studentProgTokens.has(p.id.toLowerCase()) ||
          studentProgTokens.has(p.name.toLowerCase())
      );

      // If the student is explicitly assigned to a specific school programme, they must be assigned to one of the qualifying Coding Lab programmes
      if (matchesAnySchoolProgramme) {
        candidateProgs = candidateProgs.filter(
          (p) =>
            studentProgTokens.has(p.id.toLowerCase()) ||
            studentProgTokens.has(p.name.toLowerCase()) ||
            Boolean(p.isGeneralProgram)
        );
        if (candidateProgs.length === 0) {
          return {
            eligible: false,
            reason: 'Learner is enrolled in a school programme that does not include Coding Lab.',
            qualifyingProgrammes: [],
          };
        }
      }
    }
  }

  return {
    eligible: true,
    reason: 'Qualifies for Coding Lab under active paid school programme.',
    qualifyingProgrammes: candidateProgs,
  };
}
