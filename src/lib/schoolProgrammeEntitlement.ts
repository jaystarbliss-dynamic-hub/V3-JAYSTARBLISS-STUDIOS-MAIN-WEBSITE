import {
  CANONICAL_CLASSES as RAW_CANONICAL_CLASSES,
  normalizeClassName as rawNormalizeClassName,
} from './jdi-assessment.js';
import {
  evaluateComplimentaryOfferStatus,
  getLagosCalendarDateKey,
  type ComplimentaryOfferConfig,
  type ComplimentaryOfferEvaluation,
  type ProgramLifecyclePolicy,
  type ProgramRenewalMethod,
} from './programHierarchy.js';
import {
  evaluateSchoolCodingLabOverrideStatus,
  isCodingLabOverrideExpired,
  isStudentAccountBlockedForCodingLab,
  normalizeSchoolCodingLabOverride,
  normalizeStudentCodingLabOverride,
  pickLatestStudentCodingLabOverride,
  resolveEffectiveCodingLabAccess,
  type CodingLabAccessSource,
  type CodingLabOverrideStatus,
  type EffectiveCodingLabAccessResult,
  type SchoolCodingLabAccessOverride,
  type SchoolCodingLabOverrideMode,
  type SchoolCodingLabOverrideSummary,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
} from './codingLabAccessOverride.js';

export {
  evaluateSchoolCodingLabOverrideStatus,
  isCodingLabOverrideExpired,
  isStudentAccountBlockedForCodingLab,
  normalizeSchoolCodingLabOverride,
  normalizeStudentCodingLabOverride,
  pickLatestStudentCodingLabOverride,
  resolveEffectiveCodingLabAccess,
  type CodingLabAccessSource,
  type CodingLabOverrideStatus,
  type EffectiveCodingLabAccessResult,
  type SchoolCodingLabAccessOverride,
  type SchoolCodingLabOverrideMode,
  type SchoolCodingLabOverrideSummary,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
};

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

export type SchoolProgrammePaymentStatus =
  | 'PAID'
  | 'PARTIALLY_PAID'
  | 'PAYMENT_DUE'
  | 'COMPLIMENTARY'
  | 'FREE';

export type SchoolProgrammeAccessStatus =
  | 'ACTIVE_PAID'
  | 'COMPLIMENTARY_ACTIVE'
  | 'PERMANENTLY_FREE'
  | 'PARTIALLY_PAID'
  | 'GRACE_PERIOD'
  | 'PAYMENT_DUE'
  | 'UPCOMING'
  | 'EXPIRED'
  | 'COMPLETED'
  | 'PAUSED';

export interface ProgrammeCapabilityFlags {
  hasResources: boolean;
  hasAssessments: boolean;
  hasLiveClasses: boolean;
  hasCodingLab: boolean;
  hasEdclub: boolean;
}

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
  lifecyclePolicy: ProgramLifecyclePolicy;
  renewalMethod: ProgramRenewalMethod;
  paymentRequirement: 'FREE' | 'PAID';
  standardFee: number;
  computedFee: number;
  amountPaid: number;
  remainingBalance: number;
  paymentStatus: SchoolProgrammePaymentStatus;
  accessStatus: SchoolProgrammeAccessStatus;
  isPayableNow: boolean;
  isAccessEntitled: boolean;
  complimentaryOffer: ComplimentaryOfferConfig | null;
  complimentaryEvaluation: ComplimentaryOfferEvaluation;
  nextDueDate: string;
  paidThrough: string;
  lastPaidAt: string;
  lastPaymentReference: string;
  subscriptionId: string;
  hasEdclub: boolean;
  hasResources: boolean;
  hasAssessments: boolean;
  hasLiveClasses: boolean;
  hasCodingLab: boolean;
  isGeneralProgram?: boolean;
  assignedTutors?: any[];
}

export interface SchoolProgrammeAllocationItem {
  programId: string;
  programName: string;
  subscriptionId: string;
  billingModel: 'package' | 'per_head';
  billingFrequency: 'monthly' | 'termly' | 'annual';
  durationWeeks: number;
  lifecyclePolicy: ProgramLifecyclePolicy;
  renewalMethod: ProgramRenewalMethod;
  standardFee: number;
  priorAmountPaid: number;
  priorRemainingBalance: number;
  amountAllocated: number;
  remainingBalanceAfterPayment: number;
  paymentStatusAfterPayment: 'PAID' | 'PARTIALLY_PAID';
  details: string;
}

export interface SchoolProgrammeCheckoutValidationError {
  code:
    | 'SCHOOL_PROGRAMME_SELECTION_REQUIRED'
    | 'INVALID_SCHOOL_PROGRAMME_SELECTION'
    | 'SCHOOL_PROGRAMME_FREE_OR_COMPLIMENTARY'
    | 'SCHOOL_PROGRAMME_ALREADY_PAID'
    | 'SCHOOL_PROGRAMME_INACTIVE';
  message: string;
  invalidIds?: string[];
}

export interface SchoolProgrammeCheckoutSummary {
  valid: boolean;
  error?: SchoolProgrammeCheckoutValidationError;
  isLegacyGlobalMode: boolean;
  validPercentage: 100 | 70 | 50;
  allNormalizedProgrammes: NormalizedSchoolProgramme[];
  payableProgrammes: NormalizedSchoolProgramme[];
  selectedProgrammes: NormalizedSchoolProgramme[];
  allocations: SchoolProgrammeAllocationItem[];
  totalStandardSelected: number;
  totalPriorBalanceSelected: number;
  totalPayableNow: number;
  totalRemainingAfterPayment: number;
  totalOutstandingAllProgrammes: number;
}

export function buildSchoolProgrammeSubscriptionId(schoolId: string, programId: string): string {
  const cleanSchool = String(schoolId || '').trim();
  const cleanProg = String(programId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  return `school_${cleanSchool}_programme_${cleanProg}`;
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
 * Normalizes a raw school programme object and computes its authoritative financial & access snapshot.
 * CRITICAL: Existing programme records that do not have `hasCodingLab` explicitly set to `true`
 * are ALWAYS treated as `hasCodingLab: false`.
 */
export function normalizeSchoolProgrammeRecord(
  raw: any,
  index = 0,
  options?: {
    schoolId?: string;
    billableStudentCount?: number;
    now?: Date;
    canonicalSubDoc?: Record<string, any> | null;
  }
): NormalizedSchoolProgramme {
  const now = options?.now || new Date();
  const schoolId = String(options?.schoolId || raw?.schoolId || '').trim();
  const hasExplicitStudentCount = options?.billableStudentCount !== undefined;
  const billableStudentCount = Math.max(0, Number(options?.billableStudentCount ?? 0) || 0);
  const subDoc = options?.canonicalSubDoc || null;

  if (!raw || typeof raw !== 'object') {
    const name = String(raw || `Programme ${index + 1}`).trim();
    const id = `prog-${index + 1}`;
    const emptyCompEval = evaluateComplimentaryOfferStatus(null, 0, now);
    return {
      id,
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
      lifecyclePolicy: 'RENEWABLE',
      renewalMethod: 'MANUAL',
      paymentRequirement: 'PAID',
      standardFee: 0,
      computedFee: 0,
      amountPaid: 0,
      remainingBalance: 0,
      paymentStatus: 'PAYMENT_DUE',
      accessStatus: 'ACTIVE_PAID',
      isPayableNow: false,
      isAccessEntitled: true,
      complimentaryOffer: null,
      complimentaryEvaluation: emptyCompEval,
      nextDueDate: '',
      paidThrough: '',
      lastPaidAt: '',
      lastPaymentReference: '',
      subscriptionId: schoolId ? buildSchoolProgrammeSubscriptionId(schoolId, id) : '',
      hasEdclub: false,
      hasResources: true,
      hasAssessments: true,
      hasLiveClasses: true,
      hasCodingLab: false,
      isGeneralProgram: true,
      assignedTutors: [],
    };
  }

  const id = String(raw.id || raw.programId || `prog-${index + 1}`).trim();
  const name = String(raw.name || raw.title || raw.programName || `Programme ${index + 1}`).trim();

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

  const billingModel: 'package' | 'per_head' = raw.billingModel === 'per_head' ? 'per_head' : 'package';
  const baseFee = Math.max(0, Number(raw.baseFee ?? raw.standardFee ?? raw.price ?? raw.fee ?? 0) || 0);
  const amountPerHead = Math.max(0, Number(raw.amountPerHead ?? 0) || 0);
  const studentAdjustment = Number(raw.studentAdjustment || 0) || 0;
  const effectiveHeadCount = Math.max(0, billableStudentCount + studentAdjustment);

  const rawLifecycle = String(raw.lifecyclePolicy || '').trim().toUpperCase();
  const lifecyclePolicy: ProgramLifecyclePolicy =
    rawLifecycle === 'ONE_OFF' ? 'ONE_OFF' : 'RENEWABLE';
  const rawRenewal = String(raw.renewalMethod || '').trim().toUpperCase();
  const renewalMethod: ProgramRenewalMethod =
    lifecyclePolicy === 'ONE_OFF'
      ? 'MANUAL'
      : rawRenewal === 'AUTOMATIC'
      ? 'AUTOMATIC'
      : 'MANUAL';

  const isPermanentlyFree =
    String(raw.paymentRequirement || '').trim().toUpperCase() === 'FREE' ||
    raw.isPermanentlyFree === true ||
    raw.paymentRequired === false;
  const paymentRequirement: 'FREE' | 'PAID' = isPermanentlyFree ? 'FREE' : 'PAID';

  // Compute standard fee (package vs per_head)
  const rawStandardFee =
    billingModel === 'per_head'
      ? hasExplicitStudentCount
        ? effectiveHeadCount > 0
          ? amountPerHead * effectiveHeadCount
          : Number(raw.standardFee ?? baseFee ?? 0)
        : Math.max(amountPerHead, Number(raw.standardFee ?? baseFee ?? 0))
      : Math.max(baseFee, Number(raw.standardFee ?? 0));

  const rawOffer =
    raw.complimentaryOffer && typeof raw.complimentaryOffer === 'object'
      ? (raw.complimentaryOffer as Partial<ComplimentaryOfferConfig>)
      : null;

  const complimentaryOffer: ComplimentaryOfferConfig | null = rawOffer
    ? {
        enabled: Boolean(rawOffer.enabled),
        offerType:
          rawOffer.offerType === 'PROMOTIONAL_TRIAL' ||
          rawOffer.offerType === 'SCHOLARSHIP_GRANT'
            ? rawOffer.offerType
            : 'TEMPORARY_COMPLIMENTARY',
        startDate: String(rawOffer.startDate || '').trim(),
        endDate: String(rawOffer.endDate || '').trim(),
        durationMonths:
          rawOffer.durationMonths !== undefined && rawOffer.durationMonths !== null
            ? Number(rawOffer.durationMonths)
            : null,
        durationUnit:
          rawOffer.durationUnit === 'DAYS' || rawOffer.durationUnit === 'MONTHS'
            ? rawOffer.durationUnit
            : 'MONTHS',
        standardFee: Math.max(0, Number(rawOffer.standardFee ?? rawStandardFee ?? 0)),
        complimentaryFee: 0,
        reason: String(rawOffer.reason || '').trim(),
        schoolId: String(rawOffer.schoolId || schoolId || '').trim() || null,
        programId: id,
        grantedByUid: rawOffer.grantedByUid ? String(rawOffer.grantedByUid) : null,
        grantedByName: rawOffer.grantedByName ? String(rawOffer.grantedByName) : null,
        createdAt: rawOffer.createdAt ? String(rawOffer.createdAt) : null,
        updatedAt: rawOffer.updatedAt ? String(rawOffer.updatedAt) : null,
        revokedAt: rawOffer.revokedAt ? String(rawOffer.revokedAt) : null,
        revokedByUid: rawOffer.revokedByUid ? String(rawOffer.revokedByUid) : null,
        revokeReason: rawOffer.revokeReason ? String(rawOffer.revokeReason) : null,
      }
    : null;

  const complimentaryEvaluation = evaluateComplimentaryOfferStatus(
    complimentaryOffer,
    rawStandardFee,
    now
  );

  const standardFee = isPermanentlyFree ? 0 : Math.max(rawStandardFee, complimentaryEvaluation.standardFee);
  const computedFee = isPermanentlyFree
    ? 0
    : complimentaryEvaluation.isActiveComplimentary
    ? 0
    : standardFee;

  const amountPaid = Math.max(
    0,
    Number(subDoc?.amountPaid ?? raw.amountPaid ?? 0) || 0
  );

  const hasExplicitRemaining =
    (subDoc && subDoc.remainingBalance !== undefined && subDoc.remainingBalance !== null) ||
    (raw.remainingBalance !== undefined && raw.remainingBalance !== null);

  const rawPaymentStatus = String(
    subDoc?.status || raw.paymentStatus || ''
  )
    .trim()
    .toUpperCase();

  let remainingBalance = 0;
  if (isPermanentlyFree || complimentaryEvaluation.isActiveComplimentary) {
    remainingBalance = 0;
  } else if (
    rawPaymentStatus === 'PAID' ||
    (rawPaymentStatus === 'ACTIVE' && amountPaid >= computedFee && computedFee > 0)
  ) {
    remainingBalance = hasExplicitRemaining
      ? Math.max(0, Number(subDoc?.remainingBalance ?? raw.remainingBalance ?? 0))
      : 0;
  } else if (hasExplicitRemaining && complimentaryEvaluation.status !== 'EXPIRED') {
    remainingBalance = Math.max(0, Number(subDoc?.remainingBalance ?? raw.remainingBalance ?? 0));
  } else {
    remainingBalance = Math.max(0, Number((computedFee - amountPaid).toFixed(2)));
  }

  // If a complimentary offer just expired and no paid cycle covers the standard fee, ensure remainingBalance reflects standardFee
  if (
    !isPermanentlyFree &&
    complimentaryEvaluation.status === 'EXPIRED' &&
    amountPaid < standardFee &&
    rawPaymentStatus !== 'PAID'
  ) {
    remainingBalance = Math.max(0, Number((standardFee - amountPaid).toFixed(2)));
  }

  let paymentStatus: SchoolProgrammePaymentStatus = 'PAYMENT_DUE';
  if (isPermanentlyFree) {
    paymentStatus = 'FREE';
  } else if (complimentaryEvaluation.isActiveComplimentary) {
    paymentStatus = 'COMPLIMENTARY';
  } else if (computedFee > 0 && remainingBalance <= 0 && (amountPaid >= computedFee || rawPaymentStatus === 'PAID')) {
    paymentStatus = 'PAID';
  } else if (amountPaid > 0 && remainingBalance > 0) {
    paymentStatus = 'PARTIALLY_PAID';
  } else {
    paymentStatus = 'PAYMENT_DUE';
  }

  // Check fixed_date term window in Africa/Lagos
  const startDate = String(raw.startDate || '').trim();
  const endDate = String(raw.endDate || '').trim();
  const nowKey = getLagosCalendarDateKey(now);
  const startKey = getLagosCalendarDateKey(startDate);
  const endKey = getLagosCalendarDateKey(endDate);
  const isFixedDate = raw.durationMode !== 'admin_controlled';
  const isBeforeStart = Boolean(isFixedDate && startKey && nowKey && nowKey < startKey);
  const isAfterEnd = Boolean(isFixedDate && endKey && nowKey && nowKey > endKey);

  let accessStatus: SchoolProgrammeAccessStatus = 'ACTIVE_PAID';
  if (status === 'PAUSED') {
    accessStatus = 'PAUSED';
  } else if (status === 'COMPLETED' || status === 'HISTORICAL') {
    accessStatus = 'COMPLETED';
  } else if (status === 'UPCOMING' || isBeforeStart) {
    accessStatus = 'UPCOMING';
  } else if (isAfterEnd) {
    accessStatus = lifecyclePolicy === 'ONE_OFF' ? 'COMPLETED' : 'EXPIRED';
  } else if (isPermanentlyFree) {
    accessStatus = 'PERMANENTLY_FREE';
  } else if (complimentaryEvaluation.isActiveComplimentary) {
    accessStatus = 'COMPLIMENTARY_ACTIVE';
  } else if (paymentStatus === 'PAID') {
    accessStatus = 'ACTIVE_PAID';
  } else if (paymentStatus === 'PARTIALLY_PAID') {
    accessStatus = 'PARTIALLY_PAID';
  } else {
    accessStatus = 'PAYMENT_DUE';
  }

  const isAccessEntitled =
    accessStatus === 'ACTIVE_PAID' ||
    accessStatus === 'COMPLIMENTARY_ACTIVE' ||
    accessStatus === 'PERMANENTLY_FREE' ||
    accessStatus === 'PARTIALLY_PAID' ||
    (accessStatus as SchoolProgrammeAccessStatus) === 'GRACE_PERIOD';

  const isPayableNow =
    !isPermanentlyFree &&
    !complimentaryEvaluation.isActiveComplimentary &&
    status !== 'COMPLETED' &&
    status !== 'HISTORICAL' &&
    status !== 'PAUSED' &&
    !(lifecyclePolicy === 'ONE_OFF' && isAfterEnd && paymentStatus === 'PAID') &&
    remainingBalance > 0;

  const nextDueDate = String(
    subDoc?.nextDueAt ||
      raw.nextDueDate ||
      (complimentaryEvaluation.isActiveComplimentary
        ? complimentaryEvaluation.resumesStandardBillingOn || ''
        : '') ||
      endDate ||
      ''
  ).trim();
  const paidThrough = String(
    subDoc?.currentPeriodEndAt ||
      raw.paidThrough ||
      (complimentaryEvaluation.isActiveComplimentary ? complimentaryEvaluation.endDate || '' : '') ||
      ''
  ).trim();
  const lastPaidAt = String(subDoc?.lastSuccessfulPaymentAt || raw.lastPaidAt || '').trim();
  const lastPaymentReference = String(
    subDoc?.lastPaymentReference || raw.lastPaymentReference || ''
  ).trim();
  const subscriptionId = String(
    subDoc?.id ||
      raw.subscriptionId ||
      (schoolId ? buildSchoolProgrammeSubscriptionId(schoolId, id) : '')
  ).trim();

  return {
    id,
    name,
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
    startDate,
    endDate,
    billingModel,
    baseFee,
    amountPerHead,
    billingFrequency:
      raw.billingFrequency === 'monthly'
        ? 'monthly'
        : raw.billingFrequency === 'annual'
        ? 'annual'
        : 'termly',
    defaultPaymentMode: String(raw.defaultPaymentMode || 'advance_termly').trim(),
    lifecyclePolicy,
    renewalMethod,
    paymentRequirement,
    standardFee,
    computedFee,
    amountPaid,
    remainingBalance,
    paymentStatus,
    accessStatus,
    isPayableNow,
    isAccessEntitled,
    complimentaryOffer,
    complimentaryEvaluation,
    nextDueDate,
    paidThrough,
    lastPaidAt,
    lastPaymentReference,
    subscriptionId,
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
    const nowKey = getLagosCalendarDateKey(now);
    const startKey = getLagosCalendarDateKey(prog.startDate);
    const endKey = getLagosCalendarDateKey(prog.endDate);
    if (startKey && nowKey && nowKey < startKey) return false;
    if (endKey && nowKey && nowKey > endKey) return false;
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
  now?: Date;
}): boolean {
  const { schoolDoc, subscriptionDoc, isLocked, now = new Date() } = params;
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

  // Check if any individual programme on the school is currently active via payment, complimentary offer, or free status
  const rawPrograms = Array.isArray(schoolDoc.programs) ? schoolDoc.programs : [];
  const normalizedPrograms = rawPrograms
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) => normalizeSchoolProgrammeRecord(p, idx, { now }));

  const hasPerProgrammeEntitlement = normalizedPrograms.some(
    (p) =>
      isSchoolProgrammeActiveForTerm(p, now) &&
      (p.complimentaryEvaluation.isActiveComplimentary ||
        p.paymentRequirement === 'FREE' ||
        p.paymentStatus === 'PAID' ||
        p.paymentStatus === 'PARTIALLY_PAID')
  );

  if (billingStatus === 'LOCKED' || billingStatus === 'SUSPENDED' || billingStatus === 'CANCELLED') {
    if (
      !billing.manuallyUnlocked &&
      !subscriptionDoc?.override?.active &&
      !subscriptionDoc?.exemption?.exempt &&
      !hasPerProgrammeEntitlement
    ) {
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
      Boolean(subscriptionDoc?.exemption?.exempt) ||
      hasPerProgrammeEntitlement;

    if (!isMarkedPaid && paidAmount <= 0) {
      return false;
    }
  }

  return true;
}

/**
 * Evaluates whether a specific normalized school programme is entitled to grant its capabilities.
 * - If the school uses per-programme payment status or complimentary offers, checks the programme's own
 *   `isAccessEntitled` (active paid, partially paid, permanently free, or active complimentary offer).
 * - If the programme has no individual payment status recorded yet (`amountPaid === 0` and no explicit per-programme
 *   `paymentStatus`), falls back to the school's legacy global billing status for backward compatibility.
 */
export function isSpecificSchoolProgrammeEntitled(params: {
  programme: NormalizedSchoolProgramme;
  schoolDoc?: Record<string, any> | null;
  subscriptionDoc?: Record<string, any> | null;
  rawProgramme?: Record<string, any> | null;
  now?: Date;
}): boolean {
  const { programme, schoolDoc, subscriptionDoc, rawProgramme, now = new Date() } = params;
  if (!isSchoolProgrammeActiveForTerm(programme, now)) return false;

  if (
    programme.paymentRequirement === 'FREE' ||
    programme.complimentaryEvaluation.isActiveComplimentary
  ) {
    return true;
  }

  // If complimentary offer explicitly expired and programme hasn't been paid for standardFee, restrict this programme
  if (
    programme.complimentaryEvaluation.status === 'EXPIRED' &&
    programme.paymentStatus !== 'PAID' &&
    programme.paymentStatus !== 'PARTIALLY_PAID'
  ) {
    return false;
  }

  const rawProgramsList = Array.isArray(schoolDoc?.programs) ? schoolDoc!.programs : [];
  const hasAnyPerProgrammeTracking =
    Boolean(schoolDoc?.billing?.perProgrammeBillingActive) ||
    rawProgramsList.some(
      (r: any) =>
        r &&
        typeof r === 'object' &&
        (r.paymentStatus !== undefined ||
          r.amountPaid !== undefined ||
          r.remainingBalance !== undefined ||
          Boolean(r.complimentaryOffer && r.complimentaryOffer.enabled))
    );

  const hasExplicitProgrammePaymentField = Boolean(
    rawProgramme &&
      (rawProgramme.paymentStatus !== undefined ||
        rawProgramme.amountPaid !== undefined ||
        rawProgramme.remainingBalance !== undefined)
  );

  if (hasExplicitProgrammePaymentField || (hasAnyPerProgrammeTracking && programme.standardFee > 0)) {
    return (
      programme.paymentStatus === 'PAID' ||
      programme.paymentStatus === 'PARTIALLY_PAID' ||
      programme.paymentStatus === 'COMPLIMENTARY' ||
      programme.paymentStatus === 'FREE'
    );
  }

  // Legacy school contract fallback when per-programme payment tracking hasn't been used yet on this school
  const billing = schoolDoc?.billing || {};
  const globalStatus = String(
    billing.status || subscriptionDoc?.status || schoolDoc?.paymentStatus || 'ACTIVE'
  )
    .trim()
    .toUpperCase();
  return (
    globalStatus === 'PAID' ||
    globalStatus === 'PARTIALLY_PAID' ||
    globalStatus === 'ACTIVE' ||
    globalStatus === 'EXEMPT' ||
    globalStatus === 'DUE_SOON' ||
    globalStatus === 'GRACE_PERIOD'
  );
}

/**
 * Computes authoritative normalized programme list and selective checkout allocations for a school.
 * Never defaults empty `selectedProgramIds` to paying everything when `requireExplicitSelection` is true.
 */
export function computeSchoolProgrammeCheckoutSelection(params: {
  rawPrograms: any[];
  schoolId: string;
  rosterStudentCount: number;
  subscriptionDocsByProgramId?: Map<string, Record<string, any>>;
  selectedProgramIds?: string[];
  requestedPercentage?: number;
  requireExplicitSelection?: boolean;
  now?: Date;
}): SchoolProgrammeCheckoutSummary {
  const {
    rawPrograms,
    schoolId,
    rosterStudentCount,
    subscriptionDocsByProgramId,
    selectedProgramIds,
    requestedPercentage = 100,
    requireExplicitSelection = true,
    now = new Date(),
  } = params;

  const pctNum = Number(requestedPercentage || 100);
  const validPercentage: 100 | 70 | 50 =
    pctNum === 70 ? 70 : pctNum === 50 ? 50 : 100;

  const validRawPrograms = (Array.isArray(rawPrograms) ? rawPrograms : []).filter(
    (p) => p && typeof p === 'object'
  );

  const allNormalizedProgrammes = validRawPrograms.map((raw, idx) => {
    const rawId = String(raw.id || raw.programId || `prog-${idx + 1}`).trim();
    const subId = schoolId ? buildSchoolProgrammeSubscriptionId(schoolId, rawId) : '';
    const subDoc =
      subscriptionDocsByProgramId?.get(rawId) ||
      (subId ? subscriptionDocsByProgramId?.get(subId) : undefined) ||
      null;
    return normalizeSchoolProgrammeRecord(raw, idx, {
      schoolId,
      billableStudentCount: rosterStudentCount,
      canonicalSubDoc: subDoc,
      now,
    });
  });

  const hasPerProgrammeConfig = allNormalizedProgrammes.some(
    (p) =>
      p.paymentRequirement === 'FREE' ||
      p.standardFee > 0 ||
      Boolean(p.complimentaryOffer?.enabled)
  );
  const isLegacyGlobalMode = !hasPerProgrammeConfig;

  const payableProgrammes = allNormalizedProgrammes.filter((p) => p.isPayableNow);
  const totalOutstandingAllProgrammes = Number(
    payableProgrammes.reduce((sum, p) => sum + Math.max(0, p.remainingBalance), 0).toFixed(2)
  );

  const dedupedSelection = Array.isArray(selectedProgramIds)
    ? Array.from(
        new Set(
          selectedProgramIds
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        )
      )
    : [];

  if (requireExplicitSelection && dedupedSelection.length === 0) {
    return {
      valid: false,
      error: {
        code: 'SCHOOL_PROGRAMME_SELECTION_REQUIRED',
        message: 'Please select at least one outstanding school programme to pay for.',
      },
      isLegacyGlobalMode,
      validPercentage,
      allNormalizedProgrammes,
      payableProgrammes,
      selectedProgrammes: [],
      allocations: [],
      totalStandardSelected: 0,
      totalPriorBalanceSelected: 0,
      totalPayableNow: 0,
      totalRemainingAfterPayment: 0,
      totalOutstandingAllProgrammes,
    };
  }

  const byId = new Map(allNormalizedProgrammes.map((p) => [p.id, p]));
  const invalidIds = dedupedSelection.filter((id) => !byId.has(id));
  if (invalidIds.length > 0) {
    return {
      valid: false,
      error: {
        code: 'INVALID_SCHOOL_PROGRAMME_SELECTION',
        message: `Unknown or unauthorized school programme selection: ${invalidIds.join(', ')}.`,
        invalidIds,
      },
      isLegacyGlobalMode,
      validPercentage,
      allNormalizedProgrammes,
      payableProgrammes,
      selectedProgrammes: [],
      allocations: [],
      totalStandardSelected: 0,
      totalPriorBalanceSelected: 0,
      totalPayableNow: 0,
      totalRemainingAfterPayment: 0,
      totalOutstandingAllProgrammes,
    };
  }

  const selectedProgrammes = dedupedSelection
    .map((id) => byId.get(id)!)
    .filter(Boolean);

  for (const prog of selectedProgrammes) {
    if (prog.paymentRequirement === 'FREE' || prog.complimentaryEvaluation.isActiveComplimentary) {
      return {
        valid: false,
        error: {
          code: 'SCHOOL_PROGRAMME_FREE_OR_COMPLIMENTARY',
          message: `Programme "${prog.name}" is currently ${
            prog.paymentRequirement === 'FREE' ? 'permanently free' : 'under an active complimentary offer (₦0 payable)'
          } and cannot be billed right now.`,
        },
        isLegacyGlobalMode,
        validPercentage,
        allNormalizedProgrammes,
        payableProgrammes,
        selectedProgrammes,
        allocations: [],
        totalStandardSelected: 0,
        totalPriorBalanceSelected: 0,
        totalPayableNow: 0,
        totalRemainingAfterPayment: 0,
        totalOutstandingAllProgrammes,
      };
    }
    if (
      prog.status === 'COMPLETED' ||
      prog.status === 'HISTORICAL' ||
      prog.status === 'PAUSED'
    ) {
      return {
        valid: false,
        error: {
          code: 'SCHOOL_PROGRAMME_INACTIVE',
          message: `Programme "${prog.name}" is currently ${prog.status.toLowerCase()} and cannot be billed.`,
        },
        isLegacyGlobalMode,
        validPercentage,
        allNormalizedProgrammes,
        payableProgrammes,
        selectedProgrammes,
        allocations: [],
        totalStandardSelected: 0,
        totalPriorBalanceSelected: 0,
        totalPayableNow: 0,
        totalRemainingAfterPayment: 0,
        totalOutstandingAllProgrammes,
      };
    }
    if (!(prog.remainingBalance > 0)) {
      return {
        valid: false,
        error: {
          code: 'SCHOOL_PROGRAMME_ALREADY_PAID',
          message: `Programme "${prog.name}" has no remaining balance due.`,
        },
        isLegacyGlobalMode,
        validPercentage,
        allNormalizedProgrammes,
        payableProgrammes,
        selectedProgrammes,
        allocations: [],
        totalStandardSelected: 0,
        totalPriorBalanceSelected: 0,
        totalPayableNow: 0,
        totalRemainingAfterPayment: 0,
        totalOutstandingAllProgrammes,
      };
    }
  }

  const allocations: SchoolProgrammeAllocationItem[] = selectedProgrammes.map((prog) => {
    const rawMatch = validRawPrograms.find(
      (r, idx) => String(r.id || r.programId || `prog-${idx + 1}`).trim() === prog.id
    );
    const adj = Number(rawMatch?.studentAdjustment || 0) || 0;
    const effectiveHeads = Math.max(0, rosterStudentCount + adj);
    const details =
      prog.billingModel === 'per_head'
        ? `${effectiveHeads} learners × ₦${prog.amountPerHead.toLocaleString('en-NG')}`
        : 'Fixed Package Fee';

    const priorRemaining = Math.max(0, Number(prog.remainingBalance.toFixed(2)));
    const amountAllocated =
      validPercentage === 100
        ? priorRemaining
        : Number(((priorRemaining * validPercentage) / 100).toFixed(2));
    const remainingAfter = Number(Math.max(0, priorRemaining - amountAllocated).toFixed(2));
    const durationWeeks =
      prog.billingFrequency === 'monthly' ? 4 : prog.billingFrequency === 'annual' ? 52 : 12;

    return {
      programId: prog.id,
      programName: prog.name,
      subscriptionId: prog.subscriptionId || buildSchoolProgrammeSubscriptionId(schoolId, prog.id),
      billingModel: prog.billingModel,
      billingFrequency: prog.billingFrequency,
      durationWeeks,
      lifecyclePolicy: prog.lifecyclePolicy,
      renewalMethod: prog.renewalMethod,
      standardFee: Number(prog.standardFee.toFixed(2)),
      priorAmountPaid: Number(prog.amountPaid.toFixed(2)),
      priorRemainingBalance: priorRemaining,
      amountAllocated,
      remainingBalanceAfterPayment: remainingAfter,
      paymentStatusAfterPayment: remainingAfter > 0 ? 'PARTIALLY_PAID' : 'PAID',
      details,
    };
  });

  const totalStandardSelected = Number(
    allocations.reduce((sum, a) => sum + a.standardFee, 0).toFixed(2)
  );
  const totalPriorBalanceSelected = Number(
    allocations.reduce((sum, a) => sum + a.priorRemainingBalance, 0).toFixed(2)
  );
  const totalPayableNow = Number(
    allocations.reduce((sum, a) => sum + a.amountAllocated, 0).toFixed(2)
  );
  const totalRemainingAfterPayment = Number(
    allocations.reduce((sum, a) => sum + a.remainingBalanceAfterPayment, 0).toFixed(2)
  );

  return {
    valid: true,
    isLegacyGlobalMode,
    validPercentage,
    allNormalizedProgrammes,
    payableProgrammes,
    selectedProgrammes,
    allocations,
    totalStandardSelected,
    totalPriorBalanceSelected,
    totalPayableNow,
    totalRemainingAfterPayment,
    totalOutstandingAllProgrammes,
  };
}

/**
 * Computes the union of capabilities across all currently active and entitled school programmes
 * (optionally filtered to a specific student's class/assigned programmes).
 */
export function resolveSchoolProgrammeCapabilities(params: {
  schoolDoc?: Record<string, any> | null;
  subscriptionDoc?: Record<string, any> | null;
  studentDoc?: Record<string, any> | null;
  targetClass?: string | null;
  billableStudentCount?: number;
  now?: Date;
}): {
  capabilities: ProgrammeCapabilityFlags;
  activeEntitledProgrammes: NormalizedSchoolProgramme[];
  expiredOrUnpaidProgrammes: NormalizedSchoolProgramme[];
  allNormalizedProgrammes: NormalizedSchoolProgramme[];
  hasAnyActiveProgramme: boolean;
  hasOnlyExpiredOrUnpaidProgrammes: boolean;
} {
  const {
    schoolDoc,
    subscriptionDoc,
    studentDoc,
    targetClass,
    billableStudentCount = 0,
    now = new Date(),
  } = params;

  const rawPrograms = Array.isArray(schoolDoc?.programs) ? schoolDoc!.programs : [];
  const schoolId = String(schoolDoc?.id || schoolDoc?.schoolId || '').trim();

  const allNormalizedProgrammes = rawPrograms
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) =>
      normalizeSchoolProgrammeRecord(p, idx, {
        schoolId,
        billableStudentCount,
        now,
      })
    );

  // Filter to programmes relevant to the student's class/assignment if studentDoc or targetClass is provided
  const studentClass = String(
    targetClass ||
      studentDoc?.class ||
      studentDoc?.className ||
      studentDoc?.grade ||
      studentDoc?.classLevel ||
      ''
  ).trim();

  const studentProgTokens = new Set<string>();
  if (studentDoc) {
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
  }

  const matchesExplicitStudentProg =
    studentProgTokens.size > 0 &&
    allNormalizedProgrammes.some(
      (p) =>
        studentProgTokens.has(p.id.toLowerCase()) ||
        studentProgTokens.has(p.name.toLowerCase())
    );

  const relevantProgrammes = allNormalizedProgrammes.filter((p) => {
    if (studentClass && !doesProgrammeCoverClass(p, studentClass)) {
      return false;
    }
    if (matchesExplicitStudentProg) {
      return (
        studentProgTokens.has(p.id.toLowerCase()) ||
        studentProgTokens.has(p.name.toLowerCase()) ||
        Boolean(p.isGeneralProgram)
      );
    }
    return true;
  });

  const activeEntitledProgrammes: NormalizedSchoolProgramme[] = [];
  const expiredOrUnpaidProgrammes: NormalizedSchoolProgramme[] = [];

  relevantProgrammes.forEach((prog) => {
    const rawMatch = rawPrograms.find(
      (r: any) =>
        r &&
        typeof r === 'object' &&
        String(r.id || r.programId || '').trim() === prog.id
    );
    const entitled = isSpecificSchoolProgrammeEntitled({
      programme: prog,
      schoolDoc,
      subscriptionDoc,
      rawProgramme: rawMatch,
      now,
    });
    if (entitled) {
      activeEntitledProgrammes.push(prog);
    } else {
      expiredOrUnpaidProgrammes.push(prog);
    }
  });

  const capabilities: ProgrammeCapabilityFlags = {
    hasResources: activeEntitledProgrammes.some((p) => p.hasResources),
    hasAssessments: activeEntitledProgrammes.some((p) => p.hasAssessments),
    hasLiveClasses: activeEntitledProgrammes.some((p) => p.hasLiveClasses),
    hasCodingLab: activeEntitledProgrammes.some((p) => p.hasCodingLab),
    hasEdclub: activeEntitledProgrammes.some((p) => p.hasEdclub),
  };

  return {
    capabilities,
    activeEntitledProgrammes,
    expiredOrUnpaidProgrammes,
    allNormalizedProgrammes,
    hasAnyActiveProgramme: activeEntitledProgrammes.length > 0,
    hasOnlyExpiredOrUnpaidProgrammes:
      relevantProgrammes.length > 0 && activeEntitledProgrammes.length === 0,
  };
}

export function resolveSchoolCodingLabEligibility(params: {
  schoolDoc?: Record<string, any> | null;
  subscriptionDoc?: Record<string, any> | null;
  isLocked?: boolean;
  targetClass?: string | null;
  targetClasses?: string[] | null;
  programmeId?: string | null;
  studentDoc?: Record<string, any> | null;
  userDoc?: Record<string, any> | null;
  now?: Date;
}): {
  eligible: boolean;
  reason: string;
  source: CodingLabAccessSource;
  qualifyingProgrammes: NormalizedSchoolProgramme[];
  overrideDecision: EffectiveCodingLabAccessResult;
} {
  const {
    schoolDoc,
    subscriptionDoc,
    isLocked,
    targetClass,
    targetClasses,
    programmeId,
    studentDoc,
    userDoc,
    now = new Date(),
  } = params;

  const finalize = (
    programmeHasCodingLab: boolean,
    programmeEligibleReason: string,
    qualifyingProgrammes: NormalizedSchoolProgramme[]
  ) => {
    const decision = resolveEffectiveCodingLabAccess({
      studentDoc,
      userDoc,
      schoolDoc,
      schoolId: schoolDoc?.id || schoolDoc?.schoolId || studentDoc?.schoolId || null,
      programmeHasCodingLab,
      programmeEligibleReason,
      hasNonPaymentAccountLock: false,
      now,
    });
    return {
      eligible: decision.allowed,
      reason: decision.reason,
      source: decision.source,
      qualifyingProgrammes: decision.allowed ? qualifyingProgrammes : [],
      overrideDecision: decision,
    };
  };

  if (!schoolDoc) {
    return finalize(
      false,
      'Coding Lab is only available to partner schools with an approved Coding Lab programme.',
      []
    );
  }

  const schoolId = String(schoolDoc.id || schoolDoc.schoolId || '').trim();
  if (!schoolId || schoolId === 'PRIVATE_LEARNERS' || schoolId.toLowerCase() === 'private' || schoolId.toLowerCase() === 'individual') {
    return finalize(false, 'Coding Lab is not available for private or unassigned learners.', []);
  }

  if (!isSchoolBillingEntitledForOperations({ schoolDoc, subscriptionDoc, isLocked, now })) {
    return finalize(
      false,
      'School programme payment activation is required before Coding Lab can be accessed.',
      []
    );
  }

  const rawPrograms = Array.isArray(schoolDoc.programs) ? schoolDoc.programs : [];
  const normalizedPrograms = rawPrograms
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) => normalizeSchoolProgrammeRecord(p, idx, { schoolId, now }));

  // Filter to active AND financially/complimentary entitled programmes for current term that explicitly have hasCodingLab === true
  const activeCodingLabProgs = normalizedPrograms.filter((p) => {
    if (p.hasCodingLab !== true) return false;
    const rawMatch = rawPrograms.find(
      (r: any) =>
        r &&
        typeof r === 'object' &&
        String(r.id || r.programId || '').trim() === p.id
    );
    return isSpecificSchoolProgrammeEntitled({
      programme: p,
      schoolDoc,
      subscriptionDoc,
      rawProgramme: rawMatch,
      now,
    });
  });

  if (activeCodingLabProgs.length === 0) {
    return finalize(
      false,
      'No active paid or complimentary programme with Coding Lab enabled is configured for this school.',
      []
    );
  }

  // Filter by requested programmeId if provided
  let candidateProgs = activeCodingLabProgs;
  if (programmeId && String(programmeId).trim()) {
    const reqId = String(programmeId).trim().toLowerCase();
    candidateProgs = candidateProgs.filter(
      (p) => p.id.toLowerCase() === reqId || p.name.toLowerCase() === reqId
    );
    if (candidateProgs.length === 0) {
      return finalize(
        false,
        'The selected school programme does not have Coding Lab enabled or is not active.',
        []
      );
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
      return finalize(
        false,
        'No active Coding Lab programme covers the selected class/grade at this school.',
        []
      );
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
          return finalize(
            false,
            'Learner is enrolled in a school programme that does not include Coding Lab or whose Coding Lab programme has expired.',
            []
          );
        }
      }
    }
  }

  return finalize(
    true,
    'Qualifies for Coding Lab under active paid or complimentary school programme.',
    candidateProgs
  );
}
