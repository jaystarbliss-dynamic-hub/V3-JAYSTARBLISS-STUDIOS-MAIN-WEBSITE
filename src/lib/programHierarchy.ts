import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  addDoc,
  writeBatch,
  serverTimestamp,
  type Firestore,
} from 'firebase/firestore';
import { db, getAllClientDatabases } from './firebase';

export type ProgramNodeType = 'CONTAINER' | 'ENROLLABLE' | 'HYBRID';

export type ProgramDeliveryOption =
  | 'PUBLIC_GROUP'
  | 'PRIVATE_MENTORSHIP'
  | 'SCHOOL_COHORT'
  | 'SELF_PACED';

export interface ProgramPriceConfig {
  amount: number;
  currency: string;
  billingCycle: string;
  label?: string;
}

export type ProgramPaymentRequirement = 'FREE' | 'PAID';
export type ProgramBillingType = 'ONE_TIME' | 'RECURRING';
export type ProgramLifecyclePolicy = 'ONE_OFF' | 'RENEWABLE';
export type ProgramRenewalMethod = 'MANUAL' | 'AUTOMATIC';
export type ComplimentaryOfferType =
  | 'TEMPORARY_COMPLIMENTARY'
  | 'PROMOTIONAL_TRIAL'
  | 'SCHOLARSHIP_GRANT';
export type ComplimentaryOfferStatus =
  | 'UNCONFIGURED'
  | 'UPCOMING'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'REVOKED';

export interface ComplimentaryOfferConfig {
  enabled: boolean;
  offerType: ComplimentaryOfferType;
  startDate: string;
  endDate: string;
  durationMonths?: number | null;
  durationUnit?: 'MONTHS' | 'DAYS' | null;
  standardFee: number;
  complimentaryFee: number;
  reason?: string;
  schoolId?: string | null;
  programId?: string | null;
  grantedByUid?: string | null;
  grantedByName?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  revokedAt?: string | null;
  revokedByUid?: string | null;
  revokeReason?: string | null;
}

export interface ComplimentaryOfferEvaluation {
  status: ComplimentaryOfferStatus;
  isActiveComplimentary: boolean;
  standardFee: number;
  effectivePayableFee: number;
  startDate: string | null;
  endDate: string | null;
  resumesStandardBillingOn: string | null;
  daysRemaining: number | null;
  offerType: ComplimentaryOfferType | null;
  reason: string | null;
}

export type PaystackBillingInterval =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'biannually'
  | 'annually';

export interface ProgramStructuredPricingConfig {
  paymentRequirement: 'FREE' | 'PAID';
  billingType: ProgramBillingType;
  lifecyclePolicy?: ProgramLifecyclePolicy;
  renewalMethod?: ProgramRenewalMethod;
  currency: string;
  amount: number;
  amountMinorUnits: number;
  setupFee: number;
  setupFeeMinorUnits: number;
  billingInterval: PaystackBillingInterval | null;
  billingCycleCount: number | null;
  firstBillingCondition: string;
  renewalTerms: string;
  cancellationTerms: string;
  gracePeriodDays: number;
  paystackPlanCode?: string | null;
}

export interface ProgramEnrollmentControls {
  requiresApproval: boolean;
  requiresAgreement: boolean;
  paymentRequired: boolean;
  allowApplications: boolean;
  allowPricingOverride: boolean;
}

export const PAYSTACK_BILLING_INTERVALS: Array<{
  value: PaystackBillingInterval;
  label: string;
  shortLabel: string;
  approxWeeks: number;
}> = [
  { value: 'daily', label: 'Daily', shortLabel: 'per day', approxWeeks: 1 },
  { value: 'weekly', label: 'Weekly', shortLabel: 'per week', approxWeeks: 1 },
  { value: 'monthly', label: 'Monthly', shortLabel: 'per month', approxWeeks: 4 },
  { value: 'quarterly', label: 'Quarterly (Every 3 Months)', shortLabel: 'per quarter', approxWeeks: 12 },
  { value: 'biannually', label: 'Bi-Annually (Every 6 Months)', shortLabel: 'every 6 months', approxWeeks: 26 },
  { value: 'annually', label: 'Annually (Yearly)', shortLabel: 'per year', approxWeeks: 52 },
];

export function normalizePaystackBillingInterval(raw?: unknown): PaystackBillingInterval | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'daily') return 'daily';
  if (s === 'weekly') return 'weekly';
  if (s === 'monthly' || s.includes('month')) return 'monthly';
  if (s === 'quarterly' || s === 'termly' || s.includes('quarter') || s.includes('term')) return 'quarterly';
  if (s === 'biannually' || s === 'biannual' || s === 'semi-annually' || s.includes('6 month')) return 'biannually';
  if (s === 'annually' || s === 'annual' || s === 'yearly' || s.includes('year')) return 'annually';
  return null;
}

export function formatPaystackIntervalLabel(interval?: string | null): string {
  const norm = normalizePaystackBillingInterval(interval);
  const found = PAYSTACK_BILLING_INTERVALS.find((i) => i.value === norm);
  return found ? found.label : 'One-Time';
}

export function formatProgramBillingSummary(program: Partial<ProgramRecord>): {
  isFree: boolean;
  isRecurring: boolean;
  amount: number;
  amountMinorUnits: number;
  setupFee: number;
  currency: string;
  billingInterval: PaystackBillingInterval | null;
  feeLabel: string;
  cadenceLabel: string;
  badge: string;
} {
  const pc = program.pricingConfig;
  const currency = String(pc?.currency || program.publicGroupPricing?.currency || 'NGN').toUpperCase();
  const isFree =
    pc?.paymentRequirement === 'FREE' ||
    program.enrollmentControls?.paymentRequired === false;
  const amount = isFree
    ? 0
    : Math.max(
        0,
        Number(
          pc?.amount ??
            program.publicGroupPricing?.amount ??
            program.price ??
            0
        )
      );
  const amountMinorUnits = isFree
    ? 0
    : Math.max(0, Number(pc?.amountMinorUnits ?? Math.round(amount * 100)));
  const setupFee = isFree ? 0 : Math.max(0, Number(pc?.setupFee || 0));
  const isRecurring = !isFree && pc?.billingType === 'RECURRING';
  const billingInterval = isRecurring
    ? normalizePaystackBillingInterval(pc?.billingInterval) || 'monthly'
    : null;
  const intervalObj = billingInterval
    ? PAYSTACK_BILLING_INTERVALS.find((i) => i.value === billingInterval)
    : null;

  if (isFree) {
    return {
      isFree: true,
      isRecurring: false,
      amount: 0,
      amountMinorUnits: 0,
      setupFee: 0,
      currency,
      billingInterval: null,
      feeLabel: 'Free Programme',
      cadenceLabel: 'No tuition fee required',
      badge: 'Free',
    };
  }

  const formattedAmount = amount > 0 ? `₦${amount.toLocaleString()}` : String(program.pricing || 'Fee Set on Approval');
  if (isRecurring && intervalObj) {
    return {
      isFree: false,
      isRecurring: true,
      amount,
      amountMinorUnits,
      setupFee,
      currency,
      billingInterval,
      feeLabel: amount > 0 ? `${formattedAmount} / ${intervalObj.value}` : formattedAmount,
      cadenceLabel: `Recurring · ${intervalObj.label}${
        pc?.billingCycleCount ? ` (${pc.billingCycleCount} cycles)` : ' (Ongoing until cancelled)'
      }`,
      badge: `Recurring · ${intervalObj.label}`,
    };
  }

  return {
    isFree: false,
    isRecurring: false,
    amount,
    amountMinorUnits,
    setupFee,
    currency,
    billingInterval: null,
    feeLabel: formattedAmount,
    cadenceLabel: program.publicGroupPricing?.billingCycle || 'One-Time Payment',
    badge: 'One-Time',
  };
}

/**
 * Converts a Date or date string to YYYY-MM-DD in Africa/Lagos timezone (UTC+1).
 */
export function getLagosCalendarDateKey(input: Date | string | number | null | undefined): string {
  if (input === null || input === undefined || input === '') return '';
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  const d = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/**
 * Computes an end date (YYYY-MM-DD) from a start date + durationMonths or durationDays.
 */
export function computeComplimentaryOfferEndDate(
  startDateStr: string,
  durationValue: number,
  durationUnit: 'MONTHS' | 'DAYS' = 'MONTHS'
): string {
  const startKey = getLagosCalendarDateKey(startDateStr) || getLagosCalendarDateKey(new Date());
  const [y, m, d] = startKey.split('-').map(Number);
  if (!y || !m || !d || !Number.isFinite(durationValue) || durationValue <= 0) {
    return startKey;
  }
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (durationUnit === 'DAYS') {
    dt.setUTCDate(dt.getUTCDate() + Math.round(durationValue));
  } else {
    dt.setUTCMonth(dt.getUTCMonth() + Math.round(durationValue));
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Evaluates a time-limited complimentary offer in Africa/Lagos timezone.
 * - Preserves standardFee while returning effectivePayableFee = 0 during the active window.
 * - Automatically transitions to EXPIRED and restores effectivePayableFee = standardFee
 *   as soon as the end date passes in Africa/Lagos.
 */
export function evaluateComplimentaryOfferStatus(
  offer: Partial<ComplimentaryOfferConfig> | null | undefined,
  fallbackStandardFee: number = 0,
  nowInput: Date | string | number = new Date()
): ComplimentaryOfferEvaluation {
  const standardFee = Math.max(
    0,
    Number(offer?.standardFee ?? fallbackStandardFee ?? 0) || 0
  );

  if (!offer) {
    return {
      status: 'UNCONFIGURED',
      isActiveComplimentary: false,
      standardFee,
      effectivePayableFee: standardFee,
      startDate: null,
      endDate: null,
      resumesStandardBillingOn: null,
      daysRemaining: null,
      offerType: null,
      reason: null,
    };
  }

  const offerType: ComplimentaryOfferType =
    offer.offerType === 'PROMOTIONAL_TRIAL' || offer.offerType === 'SCHOLARSHIP_GRANT'
      ? offer.offerType
      : 'TEMPORARY_COMPLIMENTARY';
  const startKey = getLagosCalendarDateKey(offer.startDate);
  let endKey = getLagosCalendarDateKey(offer.endDate);
  if (!endKey && startKey && Number(offer.durationMonths) > 0) {
    endKey = computeComplimentaryOfferEndDate(
      startKey,
      Number(offer.durationMonths),
      offer.durationUnit === 'DAYS' ? 'DAYS' : 'MONTHS'
    );
  }

  if (offer.revokedAt) {
    return {
      status: 'REVOKED',
      isActiveComplimentary: false,
      standardFee,
      effectivePayableFee: standardFee,
      startDate: startKey || null,
      endDate: endKey || null,
      resumesStandardBillingOn: getLagosCalendarDateKey(offer.revokedAt) || null,
      daysRemaining: 0,
      offerType,
      reason: offer.revokeReason || offer.reason || null,
    };
  }

  if (!offer.enabled || !startKey || !endKey) {
    return {
      status: 'UNCONFIGURED',
      isActiveComplimentary: false,
      standardFee,
      effectivePayableFee: standardFee,
      startDate: startKey || null,
      endDate: endKey || null,
      resumesStandardBillingOn: endKey || null,
      daysRemaining: null,
      offerType,
      reason: offer.reason || null,
    };
  }

  const nowKey = getLagosCalendarDateKey(nowInput) || getLagosCalendarDateKey(new Date());
  const parseKeyMs = (key: string) => {
    const [yy, mm, dd] = key.split('-').map(Number);
    return Date.UTC(yy, (mm || 1) - 1, dd || 1);
  };
  const nowMs = parseKeyMs(nowKey);
  const startMs = parseKeyMs(startKey);
  const endMs = parseKeyMs(endKey);

  // Day after endDate is when standard billing resumes
  const resumeDt = new Date(endMs + 24 * 60 * 60 * 1000);
  const resumesStandardBillingOn = resumeDt.toISOString().slice(0, 10);

  if (nowMs < startMs) {
    const daysUntilStart = Math.max(0, Math.round((startMs - nowMs) / 86400000));
    return {
      status: 'UPCOMING',
      isActiveComplimentary: false,
      standardFee,
      effectivePayableFee: standardFee,
      startDate: startKey,
      endDate: endKey,
      resumesStandardBillingOn,
      daysRemaining: daysUntilStart,
      offerType,
      reason: offer.reason || null,
    };
  }

  if (nowMs <= endMs) {
    const daysRemaining = Math.max(0, Math.round((endMs - nowMs) / 86400000));
    return {
      status: 'ACTIVE',
      isActiveComplimentary: true,
      standardFee,
      effectivePayableFee: 0,
      startDate: startKey,
      endDate: endKey,
      resumesStandardBillingOn,
      daysRemaining,
      offerType,
      reason: offer.reason || null,
    };
  }

  return {
    status: 'EXPIRED',
    isActiveComplimentary: false,
    standardFee,
    effectivePayableFee: standardFee,
    startDate: startKey,
    endDate: endKey,
    resumesStandardBillingOn,
    daysRemaining: 0,
    offerType,
    reason: offer.reason || null,
  };
}

export type ProgramProgressionRule = 'sequential' | 'flexible';
export type ProgramContainerRole = 'branch' | 'series' | null;

export interface ProgramRecord {
  id: string;
  title: string;
  slug: string;
  categoryId: string;
  shortDescription: string;
  fullDescription: string;
  longDescription?: string;
  description?: string;
  duration: string;
  deliveryMode: string;
  pricing: string;
  price?: number;
  featuredImage: string;
  curriculum: string[];
  curriculumPdfUrl: string;
  curriculumTitle: string;
  curriculumSummary: string;
  outcomes: string[];
  learningObjectives: string[];
  whoIsItFor: string;
  tools: string[];
  hasEdclub: boolean;
  hasCodingLab?: boolean;
  isGeneralProgram: boolean;
  hasResources: boolean;
  hasAssessments: boolean;
  hasLiveClasses: boolean;
  sessionsPerWeek: number;
  sessionDuration: string;
  // Legacy series / stage fields (preserved for backwards compatibility)
  seriesName: string;
  programPack: string;
  stageNumber: number;
  stageName: string;
  nextProgramTitle: string;
  order: number;
  status: 'PUBLISHED' | 'DRAFT' | 'ARCHIVED';
  // New Phase 2 Recursive Hierarchy Fields
  parentProgramId: string | null;
  rootProgramId: string | null;
  ancestorIds: string[];
  sortOrder: number;
  /** True when sortOrder/order was explicitly stored (not solely inferred from legacy stageNumber). */
  hasExplicitSortOrder?: boolean;
  nodeType: ProgramNodeType;
  /**
   * Explicit hierarchy grouping classification for containers/hybrids:
   * - 'branch': organisational grouping (e.g. Technology Programme, Smart Techies); does NOT impose one shared sequence on descendants.
   * - 'series': learning sequence (e.g. Web Development Series, Python Programming Series); owns its own progressionRule & ordered stages.
   * - null: leaf enrollable programme or unset legacy record (safely inferred via resolveProgramContainerRole).
   */
  containerRole?: ProgramContainerRole;
  canContainChildren: boolean;
  isEnrollable: boolean;
  showAsStandalone?: boolean;
  isPublished: boolean;
  isArchived: boolean;
  isUnassigned: boolean;
  isPrimaryRoot: boolean;
  primaryRootKey?:
    | 'technology'
    | 'design-graphics'
    | 'music'
    | 'academics'
    | 'smart-techies'
    | 'digital-literacy'
    | 'graphic-design'
    | null;
  prerequisiteProgramIds: string[];
  progressionRule: ProgramProgressionRule;
  isRequired: boolean;
  deliveryOptions: ProgramDeliveryOption[];
  publicGroupPricing: ProgramPriceConfig | null;
  privateMentorshipPricing: ProgramPriceConfig | null;
  pricingConfig: ProgramStructuredPricingConfig;
  enrollmentControls: ProgramEnrollmentControls;
  lifecyclePolicy: ProgramLifecyclePolicy;
  renewalMethod: ProgramRenewalMethod;
  complimentaryOffer?: ComplimentaryOfferConfig | null;
  lessonsCount?: number;
  publishedAt?: any;
  isHot?: boolean;
  sessionStartAt?: any;
  sessionEndAt?: any;
  enrolmentDeadline?: any;
  isLimitedTime?: boolean;
  isPaused?: boolean;
  pausedAt?: string | null;
  pausedReason?: string | null;
  manuallyCompleted?: boolean;
  tutorAssignments?: ProgrammeTutorAssignment[];
  assignedTutorIds?: string[];
  createdAt?: any;
  updatedAt?: any;
}

export interface ProgrammeTutorAssignment {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  percentage: number;
  assignedAt?: string;
  assignedBy?: string;
}

export function normalizeProgrammeTutorAssignmentsClient(
  raw: unknown
): ProgrammeTutorAssignment[] {
  if (!Array.isArray(raw)) return [];
  const results: ProgrammeTutorAssignment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const tutorId = String(obj.tutorId ?? obj.staffId ?? obj.uid ?? '').trim();
    if (!tutorId) continue;
    const tutorName = String(obj.tutorName ?? obj.staffName ?? obj.name ?? '').trim();
    const tutorEmail = String(obj.tutorEmail ?? obj.email ?? '').trim();
    const pct = Number(obj.percentage ?? obj.sharePercentage ?? obj.earningPercentage ?? 0);
    results.push({
      tutorId,
      tutorName: tutorName || 'Assigned Tutor',
      ...(tutorEmail ? { tutorEmail } : {}),
      percentage: Number.isFinite(pct) ? Math.round(pct * 100) / 100 : 0,
      ...(obj.assignedAt ? { assignedAt: String(obj.assignedAt) } : {}),
      ...(obj.assignedBy ? { assignedBy: String(obj.assignedBy) } : {}),
    });
  }
  return results;
}

export function validateProgrammeTutorAssignmentsClient(
  assignments: ProgrammeTutorAssignment[]
): {
  valid: boolean;
  errors: string[];
  totalPercentage: number;
  remainingPlatformPercentage: number;
  normalized: ProgrammeTutorAssignment[];
} {
  const errors: string[] = [];
  if (!Array.isArray(assignments) || assignments.length === 0) {
    return {
      valid: true,
      errors: [],
      totalPercentage: 0,
      remainingPlatformPercentage: 100,
      normalized: [],
    };
  }

  const seen = new Set<string>();
  const normalized: ProgrammeTutorAssignment[] = [];
  let totalBps = 0;

  assignments.forEach((item, index) => {
    const tutorId = String(item?.tutorId || '').trim();
    const tutorName = String(item?.tutorName || '').trim();
    const pct = Number(item?.percentage);

    if (!tutorId) {
      errors.push(`Tutor row ${index + 1} must select a tutor.`);
      return;
    }
    if (seen.has(tutorId)) {
      errors.push(
        `${tutorName || tutorId} is assigned more than once on this programme.`
      );
      return;
    }
    seen.add(tutorId);

    if (!Number.isFinite(pct) || pct <= 0) {
      errors.push(`Earning share for ${tutorName || tutorId} must be greater than 0%.`);
      return;
    }
    if (pct > 100) {
      errors.push(`Earning share for ${tutorName || tutorId} cannot exceed 100%.`);
      return;
    }

    const cleanPct = Math.round(pct * 100) / 100;
    totalBps += Math.round(cleanPct * 100);
    normalized.push({
      tutorId,
      tutorName: tutorName || 'Assigned Tutor',
      ...(item.tutorEmail ? { tutorEmail: String(item.tutorEmail).trim() } : {}),
      percentage: cleanPct,
      ...(item.assignedAt ? { assignedAt: String(item.assignedAt) } : {}),
      ...(item.assignedBy ? { assignedBy: String(item.assignedBy) } : {}),
    });
  });

  const totalPercentage = Math.round(totalBps) / 100;
  if (totalBps > 10_000) {
    errors.push(
      `Combined tutor earning shares (${totalPercentage}%) cannot exceed 100% of the programme fee.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    totalPercentage,
    remainingPlatformPercentage: Math.max(
      0,
      Math.round((10_000 - totalBps)) / 100
    ),
    normalized,
  };
}

export type CanonicalRootKey = 'technology' | 'design-graphics' | 'music' | 'academics';

export type ProgramIndicatorLabel = 'HOT' | 'IN SESSION' | 'LIMITED TIME';

export type ProgramAvailabilityStatus = 'ACTIVE' | 'PAUSED' | 'UPCOMING' | 'COMPLETED';

export interface CanonicalRootResolution {
  rootKey: CanonicalRootKey | null;
  rootDefinition: PrimaryRootDefinition | null;
  rootProgram: ProgramRecord | null;
  ancestorIds: string[];
  hasInvalidParent: boolean;
  hasCycle: boolean;
}

export interface ProgramTreeNode {
  program: ProgramRecord;
  children: ProgramTreeNode[];
  depth: number;
  breadcrumbIds: string[];
  breadcrumbTitles: string[];
  breadcrumbPath: string;
  directChildCount: number;
  totalDescendantCount: number;
}

export interface ProgramTreeResult {
  roots: ProgramTreeNode[];
  unassigned: ProgramTreeNode[];
  archived: ProgramTreeNode[];
  allNodesMap: Map<string, ProgramTreeNode>;
  programsMap: Map<string, ProgramRecord>;
  circularIds: string[];
  invalidParentIds: string[];
}

export interface PrimaryRootDefinition {
  key: 'technology' | 'design-graphics' | 'music' | 'academics';
  canonicalId: string;
  title: string;
  slug: string;
  categoryId: string;
  shortDescription: string;
  matchAliases: string[];
  sortOrder: number;
}

export interface KnownSubProgrammeDefinition {
  title: string;
  slug: string;
  parentRootKey: 'technology' | 'design-graphics' | 'music' | 'academics';
  parentRootCanonicalId: string;
  matchAliases: string[];
  shortDescription: string;
}

export const PRIMARY_PROGRAM_ROOTS: PrimaryRootDefinition[] = [
  {
    key: 'technology',
    canonicalId: 'root-technology-programme',
    title: 'Technology Programme',
    slug: 'technology-programme',
    categoryId: 'DIGITAL_AND_TECHNOLOGY',
    shortDescription:
      'Comprehensive software engineering, coding, web development, digital literacy, cybersecurity, AI, and robotics pathways.',
    matchAliases: [
      'technology programme',
      'technology program',
      'technology',
      'tech & coding',
      'tech and coding',
      'school of technology & programming',
      'tech-programming',
      'digital and technology',
      'digital & technology',
    ],
    sortOrder: 1,
  },
  {
    key: 'design-graphics',
    canonicalId: 'root-design-graphics-programme',
    title: 'Design & Graphics Programme',
    slug: 'design-graphics-programme',
    categoryId: 'CREATIVE',
    shortDescription:
      'Primary category for creative visual arts, graphic design, branding, UI/UX architecture, digital illustration, motion design, and print media.',
    matchAliases: [
      'design & graphics programme',
      'design and graphics programme',
      'design & graphics program',
      'design and graphics program',
      'design & graphics',
      'design and graphics',
      'creative design',
      'creative arts & design',
      'graphic design and branding',
    ],
    sortOrder: 2,
  },
  {
    key: 'music',
    canonicalId: 'root-music-programme',
    title: 'Music Programme',
    slug: 'music-programme',
    categoryId: 'MUSIC',
    shortDescription:
      'Instrumental mastery (piano, keyboard, guitar, drums, violin, recorder), vocal coaching, music theory, sight reading, and digital audio production.',
    matchAliases: [
      'music programme',
      'music program',
      'music & performing arts',
      'music and performing arts',
      'music',
      'performing arts',
    ],
    sortOrder: 3,
  },
  {
    key: 'academics',
    canonicalId: 'root-academics-programme',
    title: 'Academics Programme',
    slug: 'academics-programme',
    categoryId: 'ACADEMICS',
    shortDescription:
      'Formal academic education, STEM foundations, WAEC preparation, JAMB preparation, and subject-specific tutoring across sciences, arts, and commercial tracks.',
    matchAliases: [
      'academics programme',
      'academics program',
      'academic excellence',
      'school of academic excellence',
      'academics',
      'academic tutoring',
      'waec and jamb prep',
    ],
    sortOrder: 4,
  },
];

export const KNOWN_SUB_PROGRAMMES: KnownSubProgrammeDefinition[] = [
  {
    title: 'Smart Techies Programme',
    slug: 'smart-techies-programme',
    parentRootKey: 'technology',
    parentRootCanonicalId: 'root-technology-programme',
    shortDescription:
      'Software engineering, web development, Python, artificial intelligence, cybersecurity, game development, and robotics.',
    matchAliases: [
      'smart techies programme',
      'smart techies program',
      'smart techies',
      'smart techie programme',
    ],
  },
  {
    title: 'Digital Literacy Programme',
    slug: 'digital-literacy-programme',
    parentRootKey: 'technology',
    parentRootCanonicalId: 'root-technology-programme',
    shortDescription:
      'Foundational computer operations, keyboarding mastery, productivity suites, internet safety, and cloud workspace skills.',
    matchAliases: [
      'digital literacy programme',
      'digital literacy program',
      'digital literacy',
    ],
  },
  {
    title: 'Graphic Design Programme',
    slug: 'graphic-design-programme',
    parentRootKey: 'design-graphics',
    parentRootCanonicalId: 'root-design-graphics-programme',
    shortDescription:
      'Visual branding & identity, UI/UX design, digital illustration, motion graphics, and print media layout.',
    matchAliases: [
      'graphic design programme',
      'graphic design program',
      'graphic design',
    ],
  },
  {
    title: 'WAEC Preparation Track',
    slug: 'waec-prep-track',
    parentRootKey: 'academics',
    parentRootCanonicalId: 'root-academics-programme',
    shortDescription:
      'Rigorous West African Senior School Certificate Examination preparation with syllabus coverage, past questions, and practicals.',
    matchAliases: [
      'waec preparation track',
      'waec prep',
      'waec preparation',
      'waec',
    ],
  },
  {
    title: 'JAMB Preparation Track',
    slug: 'jamb-prep-track',
    parentRootKey: 'academics',
    parentRootCanonicalId: 'root-academics-programme',
    shortDescription:
      'Joint Admissions and Matriculation Board CBT training, speed problem solving, and scoring mastery.',
    matchAliases: [
      'jamb preparation track',
      'jamb prep',
      'jamb preparation',
      'jamb',
      'utme',
    ],
  },
];

export interface TutorProgramProposal {
  id: string;
  title: string;
  slug: string;
  description: string;
  parentProgramId: string;
  parentProgramTitle: string;
  parentBreadcrumbPath?: string;
  rootProgramId: string | null;
  ancestorIds: string[];
  proposedNodeType: ProgramNodeType;
  canContainChildren: boolean;
  isEnrollable: boolean;
  isRequired: boolean;
  curriculum: string[];
  learningObjectives: string[];
  prerequisiteProgramIds: string[];
  deliveryOptions: ProgramDeliveryOption[];
  duration: string;
  sessionsPerWeek: number;
  sessionDuration: string;
  proposedByUid: string;
  proposedByName: string;
  proposedByEmail: string;
  tutorUid?: string;
  tutorName?: string;
  tutorEmail?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED';
  adminReviewNotes?: string;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedAt?: any;
  createdProgramId?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface MigrationProposedMapping {
  programId: string;
  title: string;
  currentParentId: string | null;
  proposedParentId: string | null;
  proposedParentTitle: string;
  proposedRootId: string | null;
  proposedRootTitle: string;
  proposedAncestorIds: string[];
  proposedNodeType: ProgramNodeType;
  proposedSortOrder: number;
  confidence: 'HIGH' | 'UNCERTAIN' | 'EXACT_EXISTING' | 'PRIMARY_ROOT_MATCH' | 'SERIES_PACK_GROUP' | 'UNASSIGNED';
  action: 'NO_CHANGE_NEEDED' | 'PROMOTE_TO_PRIMARY_ROOT' | 'ASSIGN_TO_ROOT' | 'FLAG_UNASSIGNED';
  reason: string;
  legacyFields: {
    seriesName: string;
    programPack: string;
    stageNumber: number;
    stageName: string;
    categoryId: string;
  };
}

export interface MigrationPreviewReport {
  generatedAt: string;
  totalProgramsInspected: number;
  totalExistingPrograms: number;
  highConfidenceMatches: number;
  unassignedForReviewCount: number;
  alreadyConfiguredCount: number;
  existingRootsFound: { rootKey: string; programId: string; title: string }[];
  missingRootsToCreate: PrimaryRootDefinition[];
  proposedMappings: MigrationProposedMapping[];
  items: MigrationProposedMapping[];
  unassignedPrograms: MigrationProposedMapping[];
  alreadyMigratedCount: number;
  invalidParentReferences: { programId: string; title: string; invalidParentId: string }[];
  circularRelationships: string[][];
  exportBackupJson: string;
}

export type HierarchyMigrationPreviewReport = MigrationPreviewReport;

export interface BranchMovePreviewItem {
  id: string;
  programId: string;
  title: string;
  oldParentId: string | null;
  newParentId: string | null;
  oldRootId: string | null;
  newRootId: string | null;
  oldAncestorIds: string[];
  newAncestorIds: string[];
  oldPath: string;
  newPath: string;
  newSortOrder: number;
  isUnassigned: boolean;
}

export interface BranchMoveValidationResult {
  valid: boolean;
  isValid: boolean;
  error?: string;
  affectedItems: BranchMovePreviewItem[];
  affectedNodeIds: string[];
  oldBreadcrumbPath: string;
  newBreadcrumbPath: string;
  descendantUpdates: BranchMovePreviewItem[];
}

export const normalizeText = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

export const slugifyTitle = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export function parseNumericPrice(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

export function matchPrimaryRootDefinition(
  raw: Record<string, any>,
  id: string
): PrimaryRootDefinition | null {
  if (raw.primaryRootKey) {
    const byKey = PRIMARY_PROGRAM_ROOTS.find((r) => r.key === raw.primaryRootKey);
    if (byKey) return byKey;
  }
  const normId = normalizeText(id);
  const normSlug = normalizeText(raw.slug);
  const normTitle = normalizeText(raw.title || raw.name);

  for (const root of PRIMARY_PROGRAM_ROOTS) {
    if (normId === normalizeText(root.canonicalId) || normSlug === normalizeText(root.slug)) {
      return root;
    }
    if (root.matchAliases.some((alias) => normTitle === alias)) {
      return root;
    }
  }
  return null;
}

/**
 * Normalizes canonical root keys and legacy URL/category filter aliases
 * strictly to one of the four canonical root keys defined in PRIMARY_PROGRAM_ROOTS.
 */
export function normalizeCanonicalRootKey(
  raw?: string | null
): CanonicalRootKey | null {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!clean || clean === 'all') return null;
  if (
    clean === 'technology' ||
    clean === 'technology-programme' ||
    clean === 'technology-programming' ||
    clean === 'tech-programming' ||
    clean === 'digital-and-technology' ||
    clean === 'digital-literacy' ||
    clean === 'young-creators' ||
    clean === 'strategy-games' ||
    clean === 'tech' ||
    clean === 'coding' ||
    clean === 'root-technology-programme'
  ) {
    return 'technology';
  }
  if (
    clean === 'music' ||
    clean === 'music-programme' ||
    clean === 'music-performing-arts' ||
    clean === 'root-music-programme'
  ) {
    return 'music';
  }
  if (
    clean === 'academics' ||
    clean === 'academics-programme' ||
    clean === 'academic-excellence' ||
    clean === 'private-tutoring' ||
    clean === 'exam-preparation' ||
    clean === 'root-academics-programme'
  ) {
    return 'academics';
  }
  if (
    clean === 'design-graphics' ||
    clean === 'design-and-graphics' ||
    clean === 'design-graphics-programme' ||
    clean === 'creative-design' ||
    clean === 'creative' ||
    clean === 'graphic-design' ||
    clean === 'root-design-graphics-programme'
  ) {
    return 'design-graphics';
  }
  return null;
}

/**
 * Cycle-safe parent-traversal root resolver.
 * Starts from the target programme, follows parentProgramId links to the real root,
 * identifies it against PRIMARY_PROGRAM_ROOTS, detects cycles and missing/invalid parents,
 * and never assigns an uncertain programme to an arbitrary root.
 */
export function resolveProgramCanonicalRoot(
  program: ProgramRecord,
  programsMap: Map<string, ProgramRecord>
): CanonicalRootResolution {
  const visited = new Set<string>([program.id]);
  const chain: ProgramRecord[] = [program];
  let current: ProgramRecord = program;

  while (current.parentProgramId) {
    const parentId = String(current.parentProgramId).trim();
    if (!parentId) break;
    if (visited.has(parentId)) {
      return {
        rootKey: null,
        rootDefinition: null,
        rootProgram: null,
        ancestorIds: chain
          .slice(1)
          .reverse()
          .map((n) => n.id),
        hasInvalidParent: false,
        hasCycle: true,
      };
    }
    const parent = programsMap.get(parentId);
    if (!parent) {
      return {
        rootKey: null,
        rootDefinition: null,
        rootProgram: null,
        ancestorIds: chain
          .slice(1)
          .reverse()
          .map((n) => n.id),
        hasInvalidParent: true,
        hasCycle: false,
      };
    }
    visited.add(parent.id);
    chain.push(parent);
    current = parent;
  }

  const topNode = chain[chain.length - 1];
  const rootDefinition = matchPrimaryRootDefinition(topNode, topNode.id);
  const ancestorIds = chain
    .slice(1)
    .reverse()
    .map((n) => n.id);

  if (!rootDefinition) {
    return {
      rootKey: null,
      rootDefinition: null,
      rootProgram: topNode,
      ancestorIds,
      hasInvalidParent: false,
      hasCycle: false,
    };
  }

  return {
    rootKey: rootDefinition.key,
    rootDefinition,
    rootProgram: topNode,
    ancestorIds,
    hasInvalidParent: false,
    hasCycle: false,
  };
}

/**
 * Parses Firestore Timestamps, serialized { seconds }, Date instances, epoch numbers,
 * and ISO date strings into epoch milliseconds. Returns null when missing or unparseable.
 */
export function parseProgramTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return typeof ms === 'number' && Number.isFinite(ms) ? ms : null;
    }
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      const ms = d instanceof Date ? d.getTime() : NaN;
      return Number.isFinite(ms) ? ms : null;
    }
    const seconds =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
        ? obj._seconds
        : null;
    if (seconds !== null && Number.isFinite(seconds)) {
      const nanos =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
          ? obj._nanoseconds
          : 0;
      return seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

/**
 * Stable newest-first sorting for public catalogue programmes:
 * 1. publishedAt (when available)
 * 2. createdAt (otherwise)
 * 3. deterministic title -> id fallback for legacy records without dates
 */
export function sortProgramsNewestFirst<
  T extends Pick<ProgramRecord, 'id' | 'title' | 'publishedAt' | 'createdAt'>
>(programs: T[]): T[] {
  return [...programs].sort((a, b) => {
    const aMs =
      parseProgramTimestampMs(a.publishedAt) ?? parseProgramTimestampMs(a.createdAt);
    const bMs =
      parseProgramTimestampMs(b.publishedAt) ?? parseProgramTimestampMs(b.createdAt);

    if (aMs !== null && bMs !== null && aMs !== bMs) {
      return bMs - aMs;
    }
    if (aMs !== null && bMs === null) return -1;
    if (aMs === null && bMs !== null) return 1;

    const titleDiff = String(a.title || '').localeCompare(String(b.title || ''));
    if (titleDiff !== 0) return titleDiff;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

/**
 * Determines whether a programme node should be displayed as a registerable course
 * in the public catalogue. Structural CONTAINER nodes are excluded unless explicitly
 * configured enrollable.
 */
export function isProgramPubliclyEnrollable(
  program: Pick<ProgramRecord, 'status' | 'isArchived' | 'nodeType' | 'isEnrollable'>
): boolean {
  if (program.status !== 'PUBLISHED' || program.isArchived) return false;
  if (program.nodeType === 'CONTAINER') {
    return program.isEnrollable === true;
  }
  return program.isEnrollable !== false;
}

/**
 * Computes active managed availability/promotional indicators strictly from
 * explicit admin fields and date windows (never inferred from title/description).
 */
export function computeProgramIndicators(
  program: Pick<
    ProgramRecord,
    'isHot' | 'sessionStartAt' | 'sessionEndAt' | 'enrolmentDeadline' | 'isLimitedTime'
  >,
  nowMs: number = Date.now()
): ProgramIndicatorLabel[] {
  const labels: ProgramIndicatorLabel[] = [];

  if (program.isHot === true) {
    labels.push('HOT');
  }

  const startMs = parseProgramTimestampMs(program.sessionStartAt);
  const endMs = parseProgramTimestampMs(program.sessionEndAt);
  if (startMs !== null && nowMs >= startMs && (endMs === null || nowMs <= endMs)) {
    labels.push('IN SESSION');
  }

  const deadlineMs = parseProgramTimestampMs(program.enrolmentDeadline);
  if (deadlineMs !== null) {
    if (nowMs <= deadlineMs) {
      labels.push('LIMITED TIME');
    }
  } else if (program.isLimitedTime === true) {
    labels.push('LIMITED TIME');
  }

  return labels;
}

function parseProgramDateEndOfDayMs(raw: any): number | null {
  if (!raw) return null;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const d = new Date(`${raw.trim()}T23:59:59.999Z`);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  return parseProgramTimestampMs(raw);
}

/**
 * Resolves the authoritative real-time lifecycle availability status of a programme:
 * - COMPLETED: End date has passed (automatic) or admin marked manuallyCompleted.
 * - PAUSED: Admin manually paused the programme.
 * - UPCOMING: Start date is in the future.
 * - ACTIVE: Open and running normally.
 */
export function resolveProgramAvailabilityStatus(
  program: Pick<
    ProgramRecord,
    'sessionStartAt' | 'sessionEndAt' | 'isPaused' | 'manuallyCompleted'
  >,
  nowMs: number = Date.now()
): ProgramAvailabilityStatus {
  const endMs = parseProgramDateEndOfDayMs(program.sessionEndAt);
  if (program.manuallyCompleted === true || (endMs !== null && nowMs > endMs)) {
    return 'COMPLETED';
  }
  if (program.isPaused === true) {
    return 'PAUSED';
  }
  const startMs = parseProgramTimestampMs(program.sessionStartAt);
  if (startMs !== null && nowMs < startMs) {
    return 'UPCOMING';
  }
  return 'ACTIVE';
}

export function getProgramAvailabilityBadgeMeta(status: ProgramAvailabilityStatus): {
  label: string;
  shortLabel: string;
  badgeClass: string;
} {
  switch (status) {
    case 'COMPLETED':
      return {
        label: 'Completed / Concluded',
        shortLabel: 'Completed',
        badgeClass:
          'bg-slate-200/90 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
    case 'PAUSED':
      return {
        label: 'Paused',
        shortLabel: 'Paused',
        badgeClass:
          'bg-amber-100/95 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
      };
    case 'UPCOMING':
      return {
        label: 'Upcoming',
        shortLabel: 'Upcoming',
        badgeClass:
          'bg-sky-100/95 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
      };
    case 'ACTIVE':
    default:
      return {
        label: 'Active',
        shortLabel: 'Active',
        badgeClass:
          'bg-emerald-100/95 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
      };
  }
}

/**
 * Returns true only when a programme is publicly enrollable, allows applications,
 * and is neither PAUSED nor COMPLETED.
 */
export function isProgramOpenForEnrollment(
  program: Pick<
    ProgramRecord,
    | 'status'
    | 'isArchived'
    | 'nodeType'
    | 'isEnrollable'
    | 'enrollmentControls'
    | 'sessionStartAt'
    | 'sessionEndAt'
    | 'isPaused'
    | 'manuallyCompleted'
  >,
  nowMs: number = Date.now()
): boolean {
  if (!isProgramPubliclyEnrollable(program)) return false;
  if (program.enrollmentControls?.allowApplications === false) return false;
  const availability = resolveProgramAvailabilityStatus(program, nowMs);
  return availability !== 'PAUSED' && availability !== 'COMPLETED';
}

/**
 * Builds the canonical public catalogue URL for any of the four primary roots.
 */
export function buildProgramCatalogueUrl(rootKey?: CanonicalRootKey | null): string {
  const normalized = normalizeCanonicalRootKey(rootKey);
  if (!normalized) {
    return '/programs?tab=catalog#catalog-section';
  }
  return `/programs?tab=catalog&category=${normalized}#catalog-section`;
}

export function normalizeProgramRecord(id: string, raw: Record<string, any> = {}): ProgramRecord {
  const title = String(raw.title || raw.name || 'Untitled Programme').trim();
  const slug = String(raw.slug || slugifyTitle(title)).trim();
  const matchedRoot = matchPrimaryRootDefinition(raw, id);
  const isPrimaryRoot = Boolean(
    raw.isPrimaryRoot === true || (matchedRoot && !raw.parentProgramId)
  );

  const statusRaw = String(raw.status || 'PUBLISHED').toUpperCase();
  const status: 'PUBLISHED' | 'DRAFT' | 'ARCHIVED' =
    statusRaw === 'ARCHIVED' || raw.isArchived === true
      ? 'ARCHIVED'
      : statusRaw === 'DRAFT' || raw.isPublished === false
      ? 'DRAFT'
      : 'PUBLISHED';

  const nodeTypeRaw = String(raw.nodeType || '').toUpperCase();
  let nodeType: ProgramNodeType = 'ENROLLABLE';
  if (nodeTypeRaw === 'CONTAINER' || nodeTypeRaw === 'FOLDER') {
    nodeType = 'CONTAINER';
  } else if (nodeTypeRaw === 'HYBRID') {
    nodeType = 'HYBRID';
  } else if (nodeTypeRaw === 'ENROLLABLE' || nodeTypeRaw === 'PROGRAMME') {
    nodeType = 'ENROLLABLE';
  } else if (isPrimaryRoot) {
    nodeType = 'HYBRID';
  }

  const canContainChildren =
    typeof raw.canContainChildren === 'boolean'
      ? raw.canContainChildren
      : nodeType === 'CONTAINER' || nodeType === 'HYBRID';

  const isEnrollable =
    nodeType === 'CONTAINER'
      ? false
      : typeof raw.isEnrollable === 'boolean'
      ? raw.isEnrollable
      : true;

  const parentProgramId =
    raw.parentProgramId && String(raw.parentProgramId).trim()
      ? String(raw.parentProgramId).trim()
      : null;

  const rootProgramId =
    isPrimaryRoot && !parentProgramId
      ? id
      : raw.rootProgramId && String(raw.rootProgramId).trim()
      ? String(raw.rootProgramId).trim()
      : null;

  const ancestorIds = Array.isArray(raw.ancestorIds)
    ? raw.ancestorIds.map((a: unknown) => String(a).trim()).filter(Boolean)
    : parentProgramId
    ? [parentProgramId]
    : [];

  const isUnassigned =
    typeof raw.isUnassigned === 'boolean'
      ? raw.isUnassigned && !parentProgramId && !isPrimaryRoot
      : !parentProgramId && !isPrimaryRoot;

  const rawStageNum = Number(raw.stageNumber ?? raw.stage);
  const stageNumber = Number.isFinite(rawStageNum) && rawStageNum > 0 ? rawStageNum : 1;
  const hasRawSortOrder = typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder);
  const hasRawOrder = typeof raw.order === 'number' && Number.isFinite(raw.order);
  const hasExplicitSortOrder = hasRawSortOrder || hasRawOrder;
  const sortOrder = hasRawSortOrder
    ? raw.sortOrder
    : hasRawOrder
    ? raw.order
    : matchedRoot
    ? matchedRoot.sortOrder
    : Number.isFinite(rawStageNum) && rawStageNum > 0
    ? rawStageNum
    : 0;
  const order = sortOrder;

  const containerRoleRaw = String(raw.containerRole || '').trim().toLowerCase();
  const containerRole: ProgramContainerRole =
    containerRoleRaw === 'branch'
      ? 'branch'
      : containerRoleRaw === 'series'
      ? 'series'
      : null;

  const curriculum = Array.isArray(raw.curriculum)
    ? raw.curriculum.map((c: unknown) => String(c).trim()).filter(Boolean)
    : Array.isArray(raw.topics)
    ? raw.topics.map((c: unknown) => String(c).trim()).filter(Boolean)
    : [];

  const outcomes = Array.isArray(raw.outcomes)
    ? raw.outcomes.map((o: unknown) => String(o).trim()).filter(Boolean)
    : [];

  const learningObjectives = Array.isArray(raw.learningObjectives)
    ? raw.learningObjectives.map((o: unknown) => String(o).trim()).filter(Boolean)
    : outcomes;

  const prerequisiteProgramIds = Array.isArray(raw.prerequisiteProgramIds)
    ? raw.prerequisiteProgramIds.map((p: unknown) => String(p).trim()).filter(Boolean)
    : [];

  const deliveryOptions: ProgramDeliveryOption[] = Array.isArray(raw.deliveryOptions) &&
    raw.deliveryOptions.length > 0
    ? raw.deliveryOptions
    : ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP', 'SCHOOL_COHORT'];

  const legacyNumericPrice =
    parseNumericPrice(raw.price) ??
    parseNumericPrice(raw.tuition) ??
    parseNumericPrice(raw.fee) ??
    parseNumericPrice(raw.pricing);

  const publicGroupPricing: ProgramPriceConfig | null =
    raw.publicGroupPricing && typeof raw.publicGroupPricing === 'object'
      ? {
          amount: Number(raw.publicGroupPricing.amount ?? legacyNumericPrice ?? 35000),
          currency: String(raw.publicGroupPricing.currency || 'NGN'),
          billingCycle: String(raw.publicGroupPricing.billingCycle || 'Per Term / Cohort'),
          label: String(raw.publicGroupPricing.label || 'Public Group Class'),
        }
      : legacyNumericPrice !== null
      ? {
          amount: legacyNumericPrice,
          currency: 'NGN',
          billingCycle: 'Per Term / Cohort',
          label: 'Public Group Class',
        }
      : null;

  const privateMentorshipPricing: ProgramPriceConfig | null =
    raw.privateMentorshipPricing && typeof raw.privateMentorshipPricing === 'object'
      ? {
          amount: Number(raw.privateMentorshipPricing.amount ?? 0),
          currency: String(raw.privateMentorshipPricing.currency || 'NGN'),
          billingCycle: String(raw.privateMentorshipPricing.billingCycle || 'Per Month / Private 1-on-1'),
          label: String(raw.privateMentorshipPricing.label || 'Private 1-on-1 Mentorship'),
        }
      : typeof raw.privatePrice === 'number'
      ? {
          amount: raw.privatePrice,
          currency: 'NGN',
          billingCycle: 'Per Month / Private 1-on-1',
          label: 'Private 1-on-1 Mentorship',
        }
      : null;

  const rawPricingCfg =
    raw.pricingConfig && typeof raw.pricingConfig === 'object' ? raw.pricingConfig : {};
  const rawControls =
    raw.enrollmentControls && typeof raw.enrollmentControls === 'object'
      ? raw.enrollmentControls
      : {};

  const resolvedPaymentRequirement: 'FREE' | 'PAID' =
    String(rawPricingCfg.paymentRequirement || raw.paymentRequirement || '').toUpperCase() === 'FREE' ||
    rawControls.paymentRequired === false ||
    raw.paymentRequired === false
      ? 'FREE'
      : 'PAID';

  const resolvedBillingType: ProgramBillingType =
    resolvedPaymentRequirement === 'FREE'
      ? 'ONE_TIME'
      : String(rawPricingCfg.billingType || raw.billingType || '').toUpperCase() === 'RECURRING'
      ? 'RECURRING'
      : 'ONE_TIME';

  const resolvedAmount =
    resolvedPaymentRequirement === 'FREE'
      ? 0
      : Math.max(
          0,
          Number(
            rawPricingCfg.amount ??
              publicGroupPricing?.amount ??
              legacyNumericPrice ??
              0
          )
        );
  const resolvedAmountMinorUnits =
    resolvedPaymentRequirement === 'FREE'
      ? 0
      : Math.max(
          0,
          Math.round(
            Number(rawPricingCfg.amountMinorUnits ?? resolvedAmount * 100) || 0
          )
        );
  const resolvedSetupFee =
    resolvedPaymentRequirement === 'FREE'
      ? 0
      : Math.max(0, Number(rawPricingCfg.setupFee ?? raw.setupFee ?? 0));
  const resolvedSetupFeeMinorUnits =
    resolvedPaymentRequirement === 'FREE'
      ? 0
      : Math.max(
          0,
          Math.round(
            Number(rawPricingCfg.setupFeeMinorUnits ?? resolvedSetupFee * 100) || 0
          )
        );
  const resolvedInterval =
    resolvedBillingType === 'RECURRING'
      ? normalizePaystackBillingInterval(
          rawPricingCfg.billingInterval || raw.billingInterval || publicGroupPricing?.billingCycle
        ) || 'monthly'
      : null;
  const resolvedCycleCountRaw = Number(rawPricingCfg.billingCycleCount ?? raw.billingCycleCount ?? 0);
  const resolvedCycleCount =
    resolvedBillingType === 'RECURRING' && Number.isFinite(resolvedCycleCountRaw) && resolvedCycleCountRaw > 0
      ? Math.round(resolvedCycleCountRaw)
      : null;

  const pricingConfig: ProgramStructuredPricingConfig = {
    paymentRequirement: resolvedPaymentRequirement,
    billingType: resolvedBillingType,
    currency: String(rawPricingCfg.currency || publicGroupPricing?.currency || 'NGN').toUpperCase(),
    amount: resolvedAmount,
    amountMinorUnits: resolvedAmountMinorUnits,
    setupFee: resolvedSetupFee,
    setupFeeMinorUnits: resolvedSetupFeeMinorUnits,
    billingInterval: resolvedInterval,
    billingCycleCount: resolvedCycleCount,
    firstBillingCondition: String(
      rawPricingCfg.firstBillingCondition ||
        'Charged upon approval and student payment confirmation'
    ).trim(),
    renewalTerms: String(
      rawPricingCfg.renewalTerms ||
        (resolvedBillingType === 'RECURRING'
          ? 'Automatically renews at the configured billing interval via Paystack until cancelled or completed.'
          : 'Single payment covers the full programme term.')
    ).trim(),
    cancellationTerms: String(
      rawPricingCfg.cancellationTerms ||
        'Students may request cancellation before the next billing cycle from their Billing Center.'
    ).trim(),
    gracePeriodDays: Math.max(
      0,
      Math.min(30, Number(rawPricingCfg.gracePeriodDays ?? 7) || 7)
    ),
    paystackPlanCode: rawPricingCfg.paystackPlanCode
      ? String(rawPricingCfg.paystackPlanCode).trim()
      : null,
  };

  const enrollmentControls: ProgramEnrollmentControls = {
    requiresApproval:
      typeof rawControls.requiresApproval === 'boolean'
        ? rawControls.requiresApproval
        : typeof raw.requiresApproval === 'boolean'
        ? raw.requiresApproval
        : true,
    requiresAgreement:
      typeof rawControls.requiresAgreement === 'boolean'
        ? rawControls.requiresAgreement
        : typeof raw.requiresAgreement === 'boolean'
        ? raw.requiresAgreement
        : false,
    paymentRequired:
      resolvedPaymentRequirement === 'FREE'
        ? false
        : typeof rawControls.paymentRequired === 'boolean'
        ? rawControls.paymentRequired
        : typeof raw.paymentRequired === 'boolean'
        ? raw.paymentRequired
        : true,
    allowApplications:
      typeof rawControls.allowApplications === 'boolean'
        ? rawControls.allowApplications
        : typeof raw.allowApplications === 'boolean'
        ? raw.allowApplications
        : isEnrollable,
    allowPricingOverride:
      typeof rawControls.allowPricingOverride === 'boolean'
        ? rawControls.allowPricingOverride
        : true,
  };

  const rawLifecyclePolicy = String(
    raw.lifecyclePolicy || rawPricingCfg.lifecyclePolicy || ''
  )
    .trim()
    .toUpperCase();
  const resolvedLifecyclePolicy: ProgramLifecyclePolicy =
    rawLifecyclePolicy === 'ONE_OFF'
      ? 'ONE_OFF'
      : rawLifecyclePolicy === 'RENEWABLE'
      ? 'RENEWABLE'
      : resolvedBillingType === 'RECURRING'
      ? 'RENEWABLE'
      : 'RENEWABLE';

  const rawRenewalMethod = String(
    raw.renewalMethod || rawPricingCfg.renewalMethod || ''
  )
    .trim()
    .toUpperCase();
  const resolvedRenewalMethod: ProgramRenewalMethod =
    resolvedLifecyclePolicy === 'ONE_OFF'
      ? 'MANUAL'
      : rawRenewalMethod === 'AUTOMATIC' && resolvedBillingType === 'RECURRING'
      ? 'AUTOMATIC'
      : rawRenewalMethod === 'MANUAL'
      ? 'MANUAL'
      : resolvedBillingType === 'RECURRING'
      ? 'AUTOMATIC'
      : 'MANUAL';

  const rawCompOffer =
    raw.complimentaryOffer && typeof raw.complimentaryOffer === 'object'
      ? raw.complimentaryOffer
      : null;
  const normalizedComplimentaryOffer: ComplimentaryOfferConfig | null = rawCompOffer
    ? {
        enabled: Boolean(rawCompOffer.enabled),
        offerType:
          rawCompOffer.offerType === 'PROMOTIONAL_TRIAL' ||
          rawCompOffer.offerType === 'SCHOLARSHIP_GRANT'
            ? rawCompOffer.offerType
            : 'TEMPORARY_COMPLIMENTARY',
        startDate: String(rawCompOffer.startDate || '').trim(),
        endDate: String(rawCompOffer.endDate || '').trim(),
        durationMonths:
          rawCompOffer.durationMonths !== undefined && rawCompOffer.durationMonths !== null
            ? Number(rawCompOffer.durationMonths)
            : null,
        durationUnit:
          rawCompOffer.durationUnit === 'DAYS' || rawCompOffer.durationUnit === 'MONTHS'
            ? rawCompOffer.durationUnit
            : 'MONTHS',
        standardFee: Math.max(
          0,
          Number(rawCompOffer.standardFee ?? resolvedAmount ?? legacyNumericPrice ?? 0)
        ),
        complimentaryFee: 0,
        reason: String(rawCompOffer.reason || '').trim(),
        schoolId: rawCompOffer.schoolId ? String(rawCompOffer.schoolId).trim() : null,
        programId: String(rawCompOffer.programId || id).trim(),
        grantedByUid: rawCompOffer.grantedByUid ? String(rawCompOffer.grantedByUid).trim() : null,
        grantedByName: rawCompOffer.grantedByName ? String(rawCompOffer.grantedByName).trim() : null,
        createdAt: rawCompOffer.createdAt ? String(rawCompOffer.createdAt) : null,
        updatedAt: rawCompOffer.updatedAt ? String(rawCompOffer.updatedAt) : null,
        revokedAt: rawCompOffer.revokedAt ? String(rawCompOffer.revokedAt) : null,
        revokedByUid: rawCompOffer.revokedByUid ? String(rawCompOffer.revokedByUid).trim() : null,
        revokeReason: rawCompOffer.revokeReason ? String(rawCompOffer.revokeReason).trim() : null,
      }
    : null;

  const isTechCategoryOrRoot =
    matchedRoot?.key === 'technology' ||
    String(raw.primaryRootKey || '').toLowerCase() === 'technology' ||
    String(raw.categoryId || '').toUpperCase() === 'DIGITAL_AND_TECHNOLOGY' ||
    /\b(tech|coding|programming|smart\s*techie|python|javascript|web\s*dev|game\s*dev|robotics)\b/i.test(
      `${title} ${raw.seriesName || ''} ${raw.programPack || ''}`
    );

  const hasCodingLab =
    typeof raw.hasCodingLab === 'boolean'
      ? raw.hasCodingLab
      : isTechCategoryOrRoot;

  pricingConfig.lifecyclePolicy = resolvedLifecyclePolicy;
  pricingConfig.renewalMethod = resolvedRenewalMethod;

  return {
    id,
    title,
    slug,
    categoryId: String(
      raw.categoryId || (matchedRoot ? matchedRoot.categoryId : 'DIGITAL_AND_TECHNOLOGY')
    ),
    shortDescription: String(raw.shortDescription || raw.description || ''),
    fullDescription: String(raw.fullDescription || raw.longDescription || raw.description || ''),
    longDescription: String(raw.longDescription || raw.fullDescription || raw.description || ''),
    description: String(raw.description || raw.shortDescription || ''),
    duration: String(raw.duration || '8 Weeks'),
    deliveryMode: String(raw.deliveryMode || 'Online / Hybrid'),
    pricing: String(
      raw.pricing ||
        (resolvedPaymentRequirement === 'FREE'
          ? 'Free'
          : publicGroupPricing
          ? `₦${publicGroupPricing.amount.toLocaleString()}`
          : 'Contact Us')
    ),
    price: resolvedAmount || publicGroupPricing?.amount || legacyNumericPrice || undefined,
    featuredImage: String(
      raw.featuredImage || raw.image || raw.coverImage || raw.bannerImage || raw.bannerUrl || ''
    ),
    curriculum,
    curriculumPdfUrl: String(raw.curriculumPdfUrl || ''),
    curriculumTitle: String(raw.curriculumTitle || ''),
    curriculumSummary: String(raw.curriculumSummary || ''),
    outcomes,
    learningObjectives,
    whoIsItFor: String(raw.whoIsItFor || ''),
    tools: Array.isArray(raw.tools)
      ? raw.tools.map((t: unknown) => String(t).trim()).filter(Boolean)
      : [],
    hasEdclub: Boolean(raw.hasEdclub ?? raw.hasEdClub ?? false),
    hasCodingLab,
    isGeneralProgram: Boolean(raw.isGeneralProgram ?? false),
    hasResources: raw.hasResources !== false,
    hasAssessments: raw.hasAssessments !== false,
    hasLiveClasses: raw.hasLiveClasses !== false,
    sessionsPerWeek: Number(raw.sessionsPerWeek || 2),
    sessionDuration: String(raw.sessionDuration || '60 mins'),
    seriesName: String(raw.seriesName || ''),
    programPack: String(raw.programPack || raw.seriesName || ''),
    stageNumber,
    stageName: String(raw.stageName || ''),
    nextProgramTitle: String(raw.nextProgramTitle || ''),
    order,
    status,
    parentProgramId,
    rootProgramId,
    ancestorIds,
    sortOrder,
    hasExplicitSortOrder,
    nodeType,
    containerRole,
    canContainChildren,
    isEnrollable,
    showAsStandalone: Boolean(raw.showAsStandalone === true),
    isPublished: status === 'PUBLISHED',
    isArchived: status === 'ARCHIVED',
    isUnassigned,
    isPrimaryRoot,
    primaryRootKey: matchedRoot?.key ?? raw.primaryRootKey ?? null,
    prerequisiteProgramIds,
    progressionRule:
      String(raw.progressionRule || '').toLowerCase() === 'flexible'
        ? 'flexible'
        : 'sequential',
    isRequired: raw.isRequired !== false,
    deliveryOptions,
    publicGroupPricing,
    privateMentorshipPricing,
    pricingConfig,
    enrollmentControls,
    lifecyclePolicy: resolvedLifecyclePolicy,
    renewalMethod: resolvedRenewalMethod,
    complimentaryOffer: normalizedComplimentaryOffer,
    lessonsCount: Number(raw.lessonsCount || curriculum.length || 0),
    publishedAt: raw.publishedAt || null,
    isHot: Boolean(raw.isHot),
    sessionStartAt: raw.sessionStartAt || null,
    sessionEndAt: raw.sessionEndAt || null,
    enrolmentDeadline: raw.enrolmentDeadline || null,
    isLimitedTime: Boolean(raw.isLimitedTime),
    isPaused: Boolean(raw.isPaused),
    pausedAt: raw.pausedAt ? String(raw.pausedAt) : null,
    pausedReason: raw.pausedReason ? String(raw.pausedReason) : null,
    manuallyCompleted: Boolean(raw.manuallyCompleted),
    tutorAssignments: normalizeProgrammeTutorAssignmentsClient(raw.tutorAssignments),
    assignedTutorIds: Array.isArray(raw.assignedTutorIds)
      ? raw.assignedTutorIds.map((tid: unknown) => String(tid).trim()).filter(Boolean)
      : normalizeProgrammeTutorAssignmentsClient(raw.tutorAssignments).map(
          (a) => a.tutorId
        ),
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  };
}

/**
 * Fetches all programmes across configured client Firestore instances, deduplicating by ID.
 * Uses in-memory + localStorage Stale-While-Revalidate caching and in-flight request deduplication
 * so Dashboard, Learning Workspace, and Assessment views do not re-download the entire programmes collection on every tab switch.
 */
const PROGRAMS_CACHE_STORAGE_KEY = 'jaystar_programs_catalogue_v2';
const PROGRAMS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
let cachedProgramsMapMemory: Map<string, ProgramRecord> | null = null;
let cachedProgramsAt = 0;
let inFlightProgramsPromise: Promise<Map<string, ProgramRecord>> | null = null;

export function invalidateProgramsMapCache(): void {
  cachedProgramsMapMemory = null;
  cachedProgramsAt = 0;
  inFlightProgramsPromise = null;
  const g: any = globalThis;
  if (typeof g.window !== 'undefined' && g.localStorage) {
    try {
      g.localStorage.removeItem(PROGRAMS_CACHE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

async function fetchProgramsMapFromFirestore(): Promise<Map<string, ProgramRecord>> {
  const map = new Map<string, ProgramRecord>();
  const dbs = getAllClientDatabases();
  const snaps = await Promise.all(
    dbs.map((database) =>
      getDocs(query(collection(database, 'programs'), limit(300))).catch(() => ({ docs: [] } as any))
    )
  );
  // Process standby first, primary `db` last so primary wins on conflict
  for (let i = snaps.length - 1; i >= 0; i--) {
    snaps[i].docs.forEach((d: any) => {
      map.set(d.id, normalizeProgramRecord(d.id, d.data()));
    });
  }
  if (map.size > 0) {
    cachedProgramsMapMemory = map;
    cachedProgramsAt = Date.now();
    const g: any = globalThis;
    if (typeof g.window !== 'undefined' && g.localStorage) {
      try {
        const serialized = JSON.stringify({
          savedAt: cachedProgramsAt,
          entries: Array.from(map.entries()),
        });
        g.localStorage.setItem(PROGRAMS_CACHE_STORAGE_KEY, serialized);
      } catch {
        // ignore quota errors
      }
    }
  }
  return map;
}

export async function fetchAllProgramsMap(forceRefresh = false): Promise<Map<string, ProgramRecord>> {
  const now = Date.now();
  if (!forceRefresh && cachedProgramsMapMemory && cachedProgramsMapMemory.size > 0) {
    if (now - cachedProgramsAt < PROGRAMS_CACHE_TTL_MS) {
      return new Map(cachedProgramsMapMemory);
    }
    // Stale-while-revalidate: trigger background refresh and return cached immediately
    if (!inFlightProgramsPromise) {
      inFlightProgramsPromise = fetchProgramsMapFromFirestore().finally(() => {
        inFlightProgramsPromise = null;
      });
    }
    return new Map(cachedProgramsMapMemory);
  }

  const g: any = globalThis;
  if (!forceRefresh && typeof g.window !== 'undefined' && g.localStorage) {
    try {
      const raw = g.localStorage.getItem(PROGRAMS_CACHE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { savedAt?: number; entries?: [string, ProgramRecord][] };
        if (Array.isArray(parsed?.entries) && parsed.entries.length > 0) {
          const hydrated = new Map<string, ProgramRecord>(parsed.entries);
          cachedProgramsMapMemory = hydrated;
          cachedProgramsAt = Number(parsed.savedAt || 0);
          if (now - cachedProgramsAt >= PROGRAMS_CACHE_TTL_MS && !inFlightProgramsPromise) {
            inFlightProgramsPromise = fetchProgramsMapFromFirestore().finally(() => {
              inFlightProgramsPromise = null;
            });
          }
          return new Map(hydrated);
        }
      }
    } catch {
      // ignore storage parse error
    }
  }

  if (inFlightProgramsPromise) {
    const shared = await inFlightProgramsPromise;
    return new Map(shared);
  }

  inFlightProgramsPromise = fetchProgramsMapFromFirestore().finally(() => {
    inFlightProgramsPromise = null;
  });
  const fresh = await inFlightProgramsPromise;
  return new Map(fresh);
}

/**
 * Hierarchy traversal helpers with cycle protection.
 */
export function getDirectParent(
  programId: string,
  programsMap: Map<string, ProgramRecord>
): ProgramRecord | null {
  const prog = programsMap.get(programId);
  if (!prog || !prog.parentProgramId) return null;
  if (prog.parentProgramId === programId) return null;
  return programsMap.get(prog.parentProgramId) || null;
}

export function getAncestors(
  programId: string,
  programsMap: Map<string, ProgramRecord>
): ProgramRecord[] {
  const ancestors: ProgramRecord[] = [];
  const visited = new Set<string>([programId]);
  let current = programsMap.get(programId);

  while (current && current.parentProgramId) {
    const parentId = current.parentProgramId;
    if (visited.has(parentId)) {
      break; // Prevent infinite loop on circular data
    }
    const parent = programsMap.get(parentId);
    if (!parent) break;
    visited.add(parentId);
    ancestors.unshift(parent); // Root first, direct parent last
    current = parent;
  }
  return ancestors;
}

export function getRootProgram(
  programId: string,
  programsMap: Map<string, ProgramRecord>
): ProgramRecord | null {
  const ancestors = getAncestors(programId, programsMap);
  if (ancestors.length > 0) return ancestors[0];
  return programsMap.get(programId) || null;
}

/**
 * Single authoritative comparator for ordering sibling programmes or stages within a series.
 * Primary key: canonical `sortOrder` (which falls back to legacy `stageNumber` only when `sortOrder` was absent).
 * Deterministic tie-breakers: `title` (case-insensitive / locale), then `id`.
 * Never lets a stale legacy `stageNumber` silently override an explicitly configured `sortOrder`.
 */
export function compareProgramsByCanonicalOrder(
  a: Pick<ProgramRecord, 'id' | 'title' | 'sortOrder' | 'stageNumber'>,
  b: Pick<ProgramRecord, 'id' | 'title' | 'sortOrder' | 'stageNumber'>
): number {
  const aOrder =
    typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder)
      ? a.sortOrder
      : typeof a.stageNumber === 'number' && Number.isFinite(a.stageNumber)
      ? a.stageNumber
      : Number.MAX_SAFE_INTEGER;
  const bOrder =
    typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder)
      ? b.sortOrder
      : typeof b.stageNumber === 'number' && Number.isFinite(b.stageNumber)
      ? b.stageNumber
      : Number.MAX_SAFE_INTEGER;
  if (aOrder !== bOrder) return aOrder - bOrder;
  const titleCmp = String(a.title || '').localeCompare(String(b.title || ''));
  if (titleCmp !== 0) return titleCmp;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function getDirectChildren(
  parentProgramId: string | null,
  programs: Iterable<ProgramRecord>
): ProgramRecord[] {
  const list: ProgramRecord[] = [];
  for (const p of programs) {
    if (p.parentProgramId === parentProgramId) {
      list.push(p);
    }
  }
  return list.sort(compareProgramsByCanonicalOrder);
}

export function getAllDescendants(
  programId: string,
  programs: Iterable<ProgramRecord>
): ProgramRecord[] {
  const all = Array.from(programs);
  const childrenByParent = new Map<string, ProgramRecord[]>();
  for (const p of all) {
    if (p.parentProgramId) {
      const group = childrenByParent.get(p.parentProgramId) || [];
      group.push(p);
      childrenByParent.set(p.parentProgramId, group);
    }
  }

  const descendants: ProgramRecord[] = [];
  const visited = new Set<string>([programId]);
  const queue: string[] = [programId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const children = (childrenByParent.get(currentId) || []).sort(
      compareProgramsByCanonicalOrder
    );
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      descendants.push(child);
      queue.push(child.id);
    }
  }

  return descendants;
}

export interface ProgramHierarchyIndex {
  byId: Map<string, ProgramRecord>;
  all: ProgramRecord[];
}

export function buildProgramHierarchyIndex(
  programsInput: Iterable<ProgramRecord>
): ProgramHierarchyIndex {
  const byId = new Map<string, ProgramRecord>();
  const all: ProgramRecord[] = [];
  for (const p of programsInput) {
    if (!p || !p.id) continue;
    byId.set(p.id, p);
    all.push(p);
  }
  return { byId, all };
}

export function getRootCategoryId(
  programId: string,
  index: ProgramHierarchyIndex
): string {
  const cleanId = String(programId || '').trim();
  if (!cleanId) return '';
  const prog = index.byId.get(cleanId);
  if (!prog) return '';
  const root = getRootProgram(cleanId, index.byId);
  if (root && root.id) {
    if (!root.parentProgramId && root.rootProgramId && index.byId.has(root.rootProgramId)) {
      return root.rootProgramId;
    }
    return root.id;
  }
  return prog.rootProgramId || cleanId;
}

/**
 * Resolves the effective structural role of a programme node:
 * - 'branch': Organisational grouping (e.g. Technology Programme, Smart Techies). Organises child branches, series, and standalone programmes without imposing one shared sequence.
 * - 'series': Learning sequence (e.g. Web Development Series, Python Series). Owns its own progressionRule and ordered stages.
 * - null: Concrete leaf enrollable programme (either a stage inside a series, or a standalone programme under a branch).
 *
 * Backward-compatible inference for legacy records where `containerRole` was not explicitly saved:
 * - Containers/Hybrids that hold sub-containers (or nested parent nodes) are treated as 'branch'.
 * - Containers/Hybrids that directly hold only enrollable leaf stages (no child containers) are treated as 'series'.
 * - Empty containers default to 'branch'.
 */
export function resolveProgramContainerRole(
  program: ProgramRecord | null | undefined,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): ProgramContainerRole {
  if (!program) return null;
  if (program.containerRole === 'branch' || program.containerRole === 'series') {
    return program.containerRole;
  }

  const allPrograms: Iterable<ProgramRecord> =
    programsInput instanceof Map ? programsInput.values() : programsInput.all;
  const directChildren = getDirectChildren(program.id, allPrograms).filter((c) => !c.isArchived);

  // Primary root programmes (Technology, Design & Graphics, Music, Academics) are ALWAYS
  // organisational branches unless explicitly classified as 'series' — placing ordinary programmes
  // directly beneath a primary root must never turn that primary root into a sequential series.
  // Backward-compatible exception: legacy flat roots whose direct leaf children explicitly chain
  // to each other via sibling `prerequisiteProgramIds` (and have no sub-containers) remain readable as a series.
  if (
    program.isPrimaryRoot ||
    (!program.parentProgramId && matchPrimaryRootDefinition(program, program.id) !== null)
  ) {
    const hasSubContainer = directChildren.some(
      (child) =>
        child.nodeType === 'CONTAINER' ||
        child.containerRole === 'branch' ||
        child.containerRole === 'series' ||
        getDirectChildren(child.id, allPrograms).some((gc) => !gc.isArchived)
    );
    if (!hasSubContainer && directChildren.length >= 2) {
      const siblingIds = new Set(directChildren.map((c) => c.id));
      const hasSiblingPrerequisiteChain = directChildren.some((c) =>
        (c.prerequisiteProgramIds || []).some((pid) => siblingIds.has(pid))
      );
      if (hasSiblingPrerequisiteChain) {
        return 'series';
      }
    }
    return 'branch';
  }

  if (program.nodeType === 'ENROLLABLE' && directChildren.length === 0) {
    return null;
  }

  if (directChildren.length === 0) {
    return program.nodeType === 'CONTAINER' ? 'branch' : null;
  }

  // Check if any direct child is itself a container, an explicit series/branch, or has children of its own
  const hasSubGroupChild = directChildren.some((child) => {
    if (child.nodeType === 'CONTAINER') return true;
    if (child.containerRole === 'branch' || child.containerRole === 'series') return true;
    const grandChildren = getDirectChildren(child.id, allPrograms).filter((gc) => !gc.isArchived);
    return grandChildren.length > 0;
  });

  if (hasSubGroupChild) {
    return 'branch';
  }

  // Legacy container/hybrid holding direct enrollable leaf stages -> acts as a learning series
  return 'series';
}

export function isSeriesContainer(
  program: ProgramRecord | null | undefined,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): boolean {
  return resolveProgramContainerRole(program, programsInput) === 'series';
}

export function isBranchContainer(
  program: ProgramRecord | null | undefined,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): boolean {
  return resolveProgramContainerRole(program, programsInput) === 'branch';
}

/**
 * Returns ONLY the existing, non-archived Primary Parent Programme records actually present
 * in the Firestore-loaded catalogue (ordered canonically: Technology, Design & Graphics,
 * Music, Academics). Never fabricates synthetic records when missing from Firestore.
 */
export function getExistingPrimaryParentPrograms<T extends ProgramRecord>(
  programsInput: Map<string, T> | Iterable<T>
): T[] {
  const all = programsInput instanceof Map ? Array.from(programsInput.values()) : Array.from(programsInput);
  const byRootKey = new Map<CanonicalRootKey, T>();

  for (const prog of all) {
    if (!prog || prog.isArchived) continue;
    // Only top-level records without a parent can be primary parent roots
    if (prog.parentProgramId) continue;
    const matchedDef = matchPrimaryRootDefinition(prog, prog.id);
    if (!matchedDef && !prog.isPrimaryRoot) continue;
    const key = matchedDef?.key || normalizeCanonicalRootKey(prog.primaryRootKey);
    if (!key) continue;

    const existing = byRootKey.get(key);
    if (!existing) {
      byRootKey.set(key, prog);
    } else if (
      matchedDef &&
      prog.id === matchedDef.canonicalId &&
      existing.id !== matchedDef.canonicalId
    ) {
      byRootKey.set(key, prog);
    }
  }

  const ordered: T[] = [];
  for (const rootDef of PRIMARY_PROGRAM_ROOTS) {
    const found = byRootKey.get(rootDef.key);
    if (found) {
      ordered.push(found);
    }
  }
  return ordered;
}

/**
 * Returns valid direct child programmes under `parentId` that can themselves act as a parent
 * location (non-archived, able to contain children, and not in `excludedIds` such as self/descendants).
 */
export function getSelectableChildParents<T extends ProgramRecord>(
  parentId: string,
  programsInput: Map<string, T> | Iterable<T>,
  excludedIds?: Set<string>
): T[] {
  const cleanParentId = String(parentId || '').trim();
  if (!cleanParentId) return [];
  const all = programsInput instanceof Map ? Array.from(programsInput.values()) : Array.from(programsInput);
  return all
    .filter((p) => {
      if (!p || p.isArchived) return false;
      if (p.parentProgramId !== cleanParentId) return false;
      if (excludedIds?.has(p.id)) return false;
      return Boolean(p.canContainChildren || p.nodeType === 'CONTAINER' || p.nodeType === 'HYBRID');
    })
    .sort(compareProgramsByCanonicalOrder);
}

/**
 * Returns actual non-archived Learning Series containers present in Firestore,
 * optionally excluding self/descendants when editing an existing programme.
 */
export function getAvailableSeriesContainers<T extends ProgramRecord>(
  programsInput: Map<string, T>,
  options?: {
    excludedIds?: Set<string>;
  }
): Array<{
  program: T;
  primaryParentId: string | null;
  breadcrumbPath: string;
}> {
  const results: Array<{
    program: T;
    primaryParentId: string | null;
    breadcrumbPath: string;
  }> = [];

  for (const prog of programsInput.values()) {
    if (!prog || prog.isArchived) continue;
    if (options?.excludedIds?.has(prog.id)) continue;
    if (resolveProgramContainerRole(prog, programsInput) !== 'series') continue;

    const crumbs = getProgramBreadcrumbs(prog.id, programsInput);
    const rootRes = resolveProgramCanonicalRoot(prog, programsInput);
    results.push({
      program: prog,
      primaryParentId: rootRes.rootProgram?.id || crumbs[0]?.id || null,
      breadcrumbPath: crumbs.map((c) => c.title).join(' → '),
    });
  }

  return results.sort((a, b) => a.breadcrumbPath.localeCompare(b.breadcrumbPath));
}

export interface ParentPlacementContext<T extends ProgramRecord = ProgramRecord> {
  primaryParent: T | null;
  selectedParent: T | null;
  isDirectPrimaryChild: boolean;
  expandedAncestorIds: string[];
  breadcrumbTitles: string[];
  governingSeries: T | null;
  nearestNonSeriesParent: T | null;
}

/**
 * Resolves the exact primary parent, nested parent, expanded ancestor chain, breadcrumb path,
 * governing Learning Series (if any), and nearest ordinary branch/primary parent for a `parentProgramId`.
 */
export function resolveParentPlacementContext<T extends ProgramRecord>(
  parentProgramId: string | null | undefined,
  programsMap: Map<string, T>
): ParentPlacementContext<T> {
  const cleanParentId = String(parentProgramId || '').trim();
  if (!cleanParentId || !programsMap.has(cleanParentId)) {
    return {
      primaryParent: null,
      selectedParent: null,
      isDirectPrimaryChild: false,
      expandedAncestorIds: [],
      breadcrumbTitles: [],
      governingSeries: null,
      nearestNonSeriesParent: null,
    };
  }

  const selectedParent = programsMap.get(cleanParentId)!;
  const ancestors = getAncestors(cleanParentId, programsMap) as T[];
  const chain: T[] = [...ancestors, selectedParent];
  const topNode = chain[0] || selectedParent;
  const primaryRoots = getExistingPrimaryParentPrograms(programsMap);
  const primaryParent =
    primaryRoots.find((r) => r.id === topNode.id) ||
    (matchPrimaryRootDefinition(topNode, topNode.id) ? topNode : null);

  const isDirectPrimaryChild = Boolean(primaryParent && selectedParent.id === primaryParent.id);

  // Ancestors that need to be expanded in the hierarchy picker to reveal `selectedParent`
  const expandedAncestorIds = isDirectPrimaryChild
    ? []
    : chain.slice(0, chain.length - 1).map((n) => n.id);

  // Walk from selectedParent upward to detect whether placement sits inside a Learning Series
  // and find the nearest ordinary non-series ancestor (used when removing from a series).
  let governingSeries: T | null = null;
  let hitBranchBeforeSeries = false;
  let nearestNonSeriesParent: T | null = null;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const node = chain[i];
    const role = resolveProgramContainerRole(node, programsMap);
    if (!governingSeries && !hitBranchBeforeSeries) {
      if (role === 'series') {
        governingSeries = node;
      } else if (role === 'branch') {
        hitBranchBeforeSeries = true;
      }
    }
    if (!nearestNonSeriesParent && role !== 'series') {
      nearestNonSeriesParent = node;
    }
  }

  return {
    primaryParent,
    selectedParent,
    isDirectPrimaryChild,
    expandedAncestorIds,
    breadcrumbTitles: chain.map((n) => n.title),
    governingSeries,
    nearestNonSeriesParent: nearestNonSeriesParent || primaryParent,
  };
}

export type ProgrammeBehaviourOption =
  | 'STANDARD_ENROLLABLE'
  | 'ORGANISATIONAL_GROUP'
  | 'HYBRID';

export interface CanonicalProgrammeStructureValues {
  nodeType: ProgramNodeType;
  containerRole: ProgramContainerRole;
  isEnrollable: boolean;
  canContainChildren: boolean;
  progressionRule: ProgramProgressionRule;
}

/**
 * Single authoritative mapper ensuring both programme editors produce consistent,
 * non-contradictory nodeType / containerRole / isEnrollable / canContainChildren values.
 *
 * Truth table:
 * - Standard Enrollable Programme: ENROLLABLE, isEnrollable=true,  canContainChildren=false, containerRole=null
 * - Ordinary Programme Group:      CONTAINER,  isEnrollable=false, canContainChildren=true,  containerRole='branch'
 * - Learning Series Container:     CONTAINER,  isEnrollable=false, canContainChildren=true,  containerRole='series'
 * - Hybrid Programme (default):    HYBRID,     isEnrollable=true,  canContainChildren=true,  containerRole='branch' (or 'series' if explicitly marked as a Learning Series)
 */
export function buildCanonicalStructureValues(input: {
  behaviour: ProgrammeBehaviourOption;
  isLearningSeriesContainer?: boolean;
  progressionRule?: ProgramProgressionRule;
}): CanonicalProgrammeStructureValues {
  const rule: ProgramProgressionRule =
    input.progressionRule === 'flexible' ? 'flexible' : 'sequential';

  if (input.behaviour === 'ORGANISATIONAL_GROUP') {
    return {
      nodeType: 'CONTAINER',
      containerRole: input.isLearningSeriesContainer ? 'series' : 'branch',
      isEnrollable: false,
      canContainChildren: true,
      progressionRule: rule,
    };
  }

  if (input.behaviour === 'HYBRID') {
    return {
      nodeType: 'HYBRID',
      containerRole: input.isLearningSeriesContainer ? 'series' : 'branch',
      isEnrollable: true,
      canContainChildren: true,
      progressionRule: rule,
    };
  }

  return {
    nodeType: 'ENROLLABLE',
    containerRole: null,
    isEnrollable: true,
    canContainChildren: false,
    progressionRule: rule,
  };
}

export function deriveProgrammeBehaviourFromRecord(
  nodeType: ProgramNodeType
): ProgrammeBehaviourOption {
  if (nodeType === 'CONTAINER') return 'ORGANISATIONAL_GROUP';
  if (nodeType === 'HYBRID') return 'HYBRID';
  return 'STANDARD_ENROLLABLE';
}

/**
 * Resolves the nearest applicable Series container governing a given programme/stage.
 * Walks upward from the programme's parent:
 * - If the programme is directly inside a 'series' container, returns that series.
 * - If the walk hits a 'branch' container BEFORE finding any 'series' container, stops and returns `null`
 *   (so standalone programmes directly under a branch are NEVER absorbed into sibling series or branch roots).
 */
export function resolveNearestSeriesContainer(
  programId: string,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): ProgramRecord | null {
  const byId = programsInput instanceof Map ? programsInput : programsInput.byId;
  const prog = byId.get(String(programId || '').trim());
  if (!prog) return null;

  const visited = new Set<string>([prog.id]);
  let parentId = prog.parentProgramId;
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    const role = resolveProgramContainerRole(parent, programsInput);
    if (role === 'series') {
      return parent;
    }
    if (role === 'branch') {
      return null;
    }
    parentId = parent.parentProgramId;
  }
  return null;
}

/**
 * Returns ONLY the ordered learning stages belonging to a specific Series container.
 * Uses canonical `sortOrder` ordering and NEVER crosses into sibling series, nested branches,
 * or standalone programmes outside this series.
 */
export function getSeriesStagePrograms(
  seriesId: string,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): ProgramRecord[] {
  const byId = programsInput instanceof Map ? programsInput : programsInput.byId;
  const all = programsInput instanceof Map ? Array.from(programsInput.values()) : programsInput.all;
  const cleanId = String(seriesId || '').trim();
  const seriesProg = byId.get(cleanId);
  if (!seriesProg) return [];

  const stages: ProgramRecord[] = [];
  const visited = new Set<string>([cleanId]);

  const collect = (parentId: string) => {
    const children = getDirectChildren(parentId, all).filter((c) => !c.isArchived);
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const childRole = resolveProgramContainerRole(child, programsInput);
      // Do not cross into a nested branch or nested independent series
      if (childRole === 'branch' || childRole === 'series') {
        continue;
      }
      if (child.nodeType !== 'CONTAINER') {
        stages.push(child);
      }
      // If an enrollable/hybrid stage has sub-stages that aren't separate series/branches, collect them in order
      if (child.canContainChildren && child.nodeType !== 'CONTAINER') {
        const subChildren = getDirectChildren(child.id, all).filter((c) => !c.isArchived);
        if (subChildren.length > 0) {
          collect(child.id);
        }
      }
    }
  };

  collect(cleanId);

  // If a Hybrid series has no enrollable child stages, it functions as a single stage itself
  if (stages.length === 0 && seriesProg.nodeType === 'HYBRID' && !seriesProg.isArchived) {
    return [seriesProg];
  }

  return stages;
}

export type ResolvedProgramPathwayScope =
  | {
      kind: 'series';
      scopeId: string;
      seriesProgram: ProgramRecord;
      parentBranch: ProgramRecord | null;
      progressionRule: ProgramProgressionRule;
      stages: ProgramRecord[];
    }
  | {
      kind: 'standalone';
      scopeId: string;
      program: ProgramRecord;
      parentBranch: ProgramRecord | null;
      progressionRule: ProgramProgressionRule;
      stages: ProgramRecord[];
    }
  | {
      kind: 'branch';
      scopeId: string;
      branchProgram: ProgramRecord;
      seriesScopes: Array<{
        seriesProgram: ProgramRecord;
        progressionRule: ProgramProgressionRule;
        stages: ProgramRecord[];
      }>;
      standalonePrograms: ProgramRecord[];
    };

/**
 * Authoritatively resolves the progression scope for any programme node (Branch, Series, Series Stage, or Standalone Programme).
 */
export function resolveProgramPathwayScope(
  programId: string,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): ResolvedProgramPathwayScope | null {
  const byId = programsInput instanceof Map ? programsInput : programsInput.byId;
  const all = programsInput instanceof Map ? Array.from(programsInput.values()) : programsInput.all;
  const cleanId = String(programId || '').trim();
  const prog = byId.get(cleanId);
  if (!prog) return null;

  const ownRole = resolveProgramContainerRole(prog, programsInput);

  if (ownRole === 'series') {
    const parentBranch = prog.parentProgramId ? byId.get(prog.parentProgramId) || null : null;
    return {
      kind: 'series',
      scopeId: prog.id,
      seriesProgram: prog,
      parentBranch,
      progressionRule: prog.progressionRule === 'flexible' ? 'flexible' : 'sequential',
      stages: getSeriesStagePrograms(prog.id, programsInput),
    };
  }

  if (ownRole === 'branch') {
    const descendants = getAllDescendants(prog.id, all).filter((d) => !d.isArchived);
    const seriesScopes: Array<{
      seriesProgram: ProgramRecord;
      progressionRule: ProgramProgressionRule;
      stages: ProgramRecord[];
    }> = [];
    const seriesMemberIds = new Set<string>();

    for (const d of descendants) {
      if (resolveProgramContainerRole(d, programsInput) === 'series') {
        const stages = getSeriesStagePrograms(d.id, programsInput);
        stages.forEach((s) => seriesMemberIds.add(s.id));
        seriesScopes.push({
          seriesProgram: d,
          progressionRule: d.progressionRule === 'flexible' ? 'flexible' : 'sequential',
          stages,
        });
      }
    }

    const standalonePrograms = descendants
      .filter((d) => {
        if (d.nodeType === 'CONTAINER') return false;
        if (seriesMemberIds.has(d.id)) return false;
        const role = resolveProgramContainerRole(d, programsInput);
        if (role === 'branch' || role === 'series') return false;
        return resolveNearestSeriesContainer(d.id, programsInput) === null;
      })
      .sort(compareProgramsByCanonicalOrder);

    return {
      kind: 'branch',
      scopeId: prog.id,
      branchProgram: prog,
      seriesScopes,
      standalonePrograms,
    };
  }

  // Concrete enrollable (or non-container hybrid) learning unit: check if governed by a nearest series
  const nearestSeries = resolveNearestSeriesContainer(prog.id, programsInput);
  if (nearestSeries) {
    const parentBranch = nearestSeries.parentProgramId
      ? byId.get(nearestSeries.parentProgramId) || null
      : null;
    return {
      kind: 'series',
      scopeId: nearestSeries.id,
      seriesProgram: nearestSeries,
      parentBranch,
      progressionRule: nearestSeries.progressionRule === 'flexible' ? 'flexible' : 'sequential',
      stages: getSeriesStagePrograms(nearestSeries.id, programsInput),
    };
  }

  const parentBranch = prog.parentProgramId ? byId.get(prog.parentProgramId) || null : null;
  return {
    kind: 'standalone',
    scopeId: prog.id,
    program: prog,
    parentBranch,
    progressionRule: prog.progressionRule === 'flexible' ? 'flexible' : 'sequential',
    stages: [prog],
  };
}

export interface PartitionedSeriesPathway {
  seriesId: string;
  seriesProgram: ProgramRecord;
  parentBranch: ProgramRecord | null;
  progressionRule: ProgramProgressionRule;
  /** Full canonical ordered stages in this series (only those within the student's enrolled scope when filtered). */
  stages: ProgramRecord[];
  /** All stages belonging to the series definition in canonical order. */
  allSeriesStages: ProgramRecord[];
}

export interface PartitionedProgramPathways {
  seriesPathways: PartitionedSeriesPathway[];
  standalonePrograms: ProgramRecord[];
  enrolledSeriesIds: string[];
}

/**
 * Partitions any collection of assigned/selected programme IDs into strictly independent
 * Series pathways and Standalone programmes. Never flattens separate series together and never
 * attaches standalone programmes to a sibling series.
 */
export function partitionProgramsIntoPathways(
  assignedProgramIds: Iterable<string>,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): PartitionedProgramPathways {
  const byId = programsInput instanceof Map ? programsInput : programsInput.byId;
  const assignedSet = new Set<string>();
  for (const rawId of assignedProgramIds) {
    const clean = String(rawId || '').trim();
    if (clean && byId.has(clean)) assignedSet.add(clean);
  }

  // Expand any selected branch or series containers into their constituent series/stages
  const seriesStageIdsMap = new Map<string, Set<string>>();
  const standaloneMap = new Map<string, ProgramRecord>();

  for (const id of assignedSet) {
    const prog = byId.get(id);
    if (!prog || prog.isArchived) continue;
    const scope = resolveProgramPathwayScope(id, programsInput);
    if (!scope) continue;

    if (scope.kind === 'branch') {
      for (const sScope of scope.seriesScopes) {
        const set = seriesStageIdsMap.get(sScope.seriesProgram.id) || new Set<string>();
        sScope.stages.forEach((st) => set.add(st.id));
        seriesStageIdsMap.set(sScope.seriesProgram.id, set);
      }
      for (const sp of scope.standalonePrograms) {
        standaloneMap.set(sp.id, sp);
      }
    } else if (scope.kind === 'series') {
      const set = seriesStageIdsMap.get(scope.seriesProgram.id) || new Set<string>();
      if (id === scope.seriesProgram.id) {
        scope.stages.forEach((st) => set.add(st.id));
      } else {
        set.add(id);
      }
      seriesStageIdsMap.set(scope.seriesProgram.id, set);
    } else if (scope.kind === 'standalone') {
      standaloneMap.set(scope.program.id, scope.program);
    }
  }

  const seriesPathways: PartitionedSeriesPathway[] = [];
  for (const [seriesId, includedStageIds] of seriesStageIdsMap.entries()) {
    const seriesProgram = byId.get(seriesId);
    if (!seriesProgram || seriesProgram.isArchived) continue;
    const allSeriesStages = getSeriesStagePrograms(seriesId, programsInput);
    const stages = allSeriesStages.filter((st) => includedStageIds.has(st.id));
    if (stages.length === 0) continue;
    const parentBranch = seriesProgram.parentProgramId
      ? byId.get(seriesProgram.parentProgramId) || null
      : null;
    seriesPathways.push({
      seriesId,
      seriesProgram,
      parentBranch,
      progressionRule: seriesProgram.progressionRule === 'flexible' ? 'flexible' : 'sequential',
      stages,
      allSeriesStages,
    });
  }

  seriesPathways.sort((a, b) =>
    compareProgramsByCanonicalOrder(a.seriesProgram, b.seriesProgram)
  );

  // Remove any programme that is already a stage of an included series
  const allSeriesStageIds = new Set<string>();
  seriesPathways.forEach((sp) => sp.stages.forEach((st) => allSeriesStageIds.add(st.id)));
  const standalonePrograms = Array.from(standaloneMap.values())
    .filter((p) => !allSeriesStageIds.has(p.id))
    .sort(compareProgramsByCanonicalOrder);

  return {
    seriesPathways,
    standalonePrograms,
    enrolledSeriesIds: seriesPathways.map((sp) => sp.seriesId),
  };
}

/**
 * Pure validator that checks whether setting `targetParentId` as the parent of `programId`
 * would create a self-parent reference or circular parent chain.
 */
export function wouldCreateHierarchyCycle(
  programId: string,
  targetParentId: string | null | undefined,
  programsInput: Map<string, ProgramRecord> | ProgramHierarchyIndex
): { invalid: boolean; reason?: string } {
  const cleanId = String(programId || '').trim();
  const cleanParent = targetParentId ? String(targetParentId).trim() : '';
  if (!cleanParent) return { invalid: false };
  if (cleanId && cleanId === cleanParent) {
    return {
      invalid: true,
      reason: 'A programme cannot be assigned as its own parent.',
    };
  }
  const byId = programsInput instanceof Map ? programsInput : programsInput.byId;
  const visited = new Set<string>([cleanId]);
  let cursor = byId.get(cleanParent);
  while (cursor) {
    if (visited.has(cursor.id)) {
      return {
        invalid: true,
        reason: `Circular parent relationship detected involving "${cursor.title || cursor.id}".`,
      };
    }
    visited.add(cursor.id);
    if (!cursor.parentProgramId) break;
    cursor = byId.get(cursor.parentProgramId);
  }
  return { invalid: false };
}

/**
 * Returns ordered stage programmes beneath a given container/root.
 * - When `rootProgramId` is a Series container, returns ONLY that series' stages in canonical `sortOrder`.
 * - Otherwise returns non-archived enrollable descendants in canonical `sortOrder` (preserving legacy callers while fixing `sortOrder` priority over stale `stageNumber`).
 */
export function getDescendantStagePrograms(
  rootProgramId: string,
  index: ProgramHierarchyIndex
): ProgramRecord[] {
  const cleanRoot = String(rootProgramId || '').trim();
  if (!cleanRoot) return [];
  const rootProg = index.byId.get(cleanRoot);
  if (rootProg && resolveProgramContainerRole(rootProg, index) === 'series') {
    return getSeriesStagePrograms(cleanRoot, index);
  }
  const descendants = getAllDescendants(cleanRoot, index.all);
  const stages = descendants.filter((p) => !p.isArchived && p.nodeType !== 'CONTAINER');
  const list = stages.length > 0 ? stages : descendants.filter((p) => !p.isArchived);
  return list.sort(compareProgramsByCanonicalOrder);
}

export type ProgramBreadcrumbsResult = ProgramRecord[] & {
  ids: string[];
  titles: string[];
  path: string;
  nodes: ProgramRecord[];
};

export function getProgramBreadcrumbs(
  programId: string,
  programsMap: Map<string, ProgramRecord>
): ProgramBreadcrumbsResult {
  const self = programsMap.get(programId);
  if (!self) {
    return Object.assign([] as ProgramRecord[], {
      ids: [] as string[],
      titles: [] as string[],
      path: '',
      nodes: [] as ProgramRecord[],
    });
  }
  const ancestors = getAncestors(programId, programsMap);
  const nodes = [...ancestors, self];
  const ids = nodes.map((n) => n.id);
  const titles = nodes.map((n) => n.title);
  return Object.assign([...nodes], {
    ids,
    titles,
    path: titles.join(' → '),
    nodes,
  });
}

/**
 * Detects any circular parent references in a set of programmes.
 */
export function detectCircularRelationships(
  programsMap: Map<string, ProgramRecord>
): string[][] {
  const cycles: string[][] = [];
  const globallyChecked = new Set<string>();

  for (const prog of programsMap.values()) {
    if (globallyChecked.has(prog.id)) continue;
    const pathIds: string[] = [];
    const pathSet = new Set<string>();
    let curr: ProgramRecord | undefined = prog;

    while (curr && curr.parentProgramId) {
      pathIds.push(curr.id);
      pathSet.add(curr.id);
      globallyChecked.add(curr.id);
      const nextId = curr.parentProgramId;
      if (pathSet.has(nextId)) {
        const cycleStart = pathIds.indexOf(nextId);
        cycles.push([...pathIds.slice(cycleStart), nextId]);
        break;
      }
      curr = programsMap.get(nextId);
    }
  }
  return cycles;
}

/**
 * Constructs a complete recursive tree from flat programme records.
 */
export function buildProgramTree(programsInput: Iterable<ProgramRecord>): ProgramTreeResult {
  const programsMap = new Map<string, ProgramRecord>();
  for (const p of programsInput) {
    programsMap.set(p.id, p);
  }

  const cycles = detectCircularRelationships(programsMap);
  const circularIds = Array.from(new Set(cycles.flat()));
  const invalidParentIds: string[] = [];

  const childrenMap = new Map<string, ProgramRecord[]>();
  const topLevelCandidates: ProgramRecord[] = [];

  for (const prog of programsMap.values()) {
    if (prog.parentProgramId) {
      if (
        !programsMap.has(prog.parentProgramId) ||
        prog.parentProgramId === prog.id ||
        circularIds.includes(prog.id)
      ) {
        invalidParentIds.push(prog.id);
        topLevelCandidates.push(prog);
      } else {
        const list = childrenMap.get(prog.parentProgramId) || [];
        list.push(prog);
        childrenMap.set(prog.parentProgramId, list);
      }
    } else {
      topLevelCandidates.push(prog);
    }
  }

  const allNodesMap = new Map<string, ProgramTreeNode>();
  const visitedBuild = new Set<string>();

  const buildNode = (
    prog: ProgramRecord,
    depth: number,
    ancestorIds: string[],
    ancestorTitles: string[]
  ): ProgramTreeNode => {
    visitedBuild.add(prog.id);
    const breadcrumbIds = [...ancestorIds, prog.id];
    const breadcrumbTitles = [...ancestorTitles, prog.title];
    const rawChildren = (childrenMap.get(prog.id) || []).sort(
      compareProgramsByCanonicalOrder
    );

    const childNodes: ProgramTreeNode[] = [];
    for (const child of rawChildren) {
      if (visitedBuild.has(child.id)) continue;
      childNodes.push(buildNode(child, depth + 1, breadcrumbIds, breadcrumbTitles));
    }

    const totalDescendantCount = childNodes.reduce(
      (sum, c) => sum + 1 + c.totalDescendantCount,
      0
    );

    const node: ProgramTreeNode = {
      program: {
        ...prog,
        ancestorIds,
        rootProgramId: breadcrumbIds[0] || prog.id,
      },
      children: childNodes,
      depth,
      breadcrumbIds,
      breadcrumbTitles,
      breadcrumbPath: breadcrumbTitles.join(' → '),
      directChildCount: childNodes.length,
      totalDescendantCount,
    };

    allNodesMap.set(prog.id, node);
    return node;
  };

  const roots: ProgramTreeNode[] = [];
  const unassigned: ProgramTreeNode[] = [];
  const archived: ProgramTreeNode[] = [];

  const sortedTopLevel = [...topLevelCandidates].sort((a, b) => {
    const aRootIdx = PRIMARY_PROGRAM_ROOTS.findIndex((r) => r.key === a.primaryRootKey);
    const bRootIdx = PRIMARY_PROGRAM_ROOTS.findIndex((r) => r.key === b.primaryRootKey);
    if (aRootIdx !== -1 && bRootIdx !== -1) return aRootIdx - bRootIdx;
    if (aRootIdx !== -1) return -1;
    if (bRootIdx !== -1) return 1;
    return compareProgramsByCanonicalOrder(a, b);
  });

  for (const top of sortedTopLevel) {
    if (visitedBuild.has(top.id)) continue;
    const treeNode = buildNode(top, 0, [], []);
    if (top.isArchived) {
      archived.push(treeNode);
    } else if (top.isPrimaryRoot || (!top.isUnassigned && !invalidParentIds.includes(top.id))) {
      roots.push(treeNode);
    } else {
      unassigned.push(treeNode);
    }
  }

  return {
    roots,
    unassigned,
    archived,
    allNodesMap,
    programsMap,
    circularIds,
    invalidParentIds,
  };
}

/**
 * Validates and previews moving a programme (and all its descendants) to a new parent or to Unassigned.
 */
export function previewBranchMove(
  programId: string,
  targetParentId: string | null,
  arg3: boolean | Map<string, ProgramRecord>,
  arg4?: number | undefined,
  arg5?: Map<string, ProgramRecord>
): BranchMoveValidationResult {
  const isShortOverload = arg3 instanceof Map;
  const moveToUnassigned = isShortOverload ? false : Boolean(arg3);
  const newSortOrder = isShortOverload ? undefined : arg4;
  const programsMap = (isShortOverload ? arg3 : arg5) || new Map<string, ProgramRecord>();

  const makeInvalid = (error: string): BranchMoveValidationResult => ({
    valid: false,
    isValid: false,
    error,
    affectedItems: [],
    affectedNodeIds: [],
    oldBreadcrumbPath: '',
    newBreadcrumbPath: '',
    descendantUpdates: [],
  });

  const subject = programsMap.get(programId);
  if (!subject) {
    return makeInvalid('Selected programme record was not found.');
  }

  if (targetParentId === programId) {
    return makeInvalid('Invalid move: A programme cannot be assigned as its own parent.');
  }

  const descendants = getAllDescendants(programId, programsMap.values());
  const descendantIds = new Set(descendants.map((d) => d.id));

  if (targetParentId && descendantIds.has(targetParentId)) {
    const target = programsMap.get(targetParentId);
    return makeInvalid(
      `Circular hierarchy prevented: Cannot move "${subject.title}" beneath its own descendant "${target?.title || targetParentId}".`
    );
  }

  let newParentAncestors: ProgramRecord[] = [];
  let targetParent: ProgramRecord | null = null;
  if (targetParentId) {
    targetParent = programsMap.get(targetParentId) || null;
    if (!targetParent) {
      return makeInvalid('Target parent programme does not exist.');
    }
    if (!targetParent.canContainChildren) {
      return makeInvalid(
        `"${targetParent.title}" is configured to not contain child programmes. Enable "Can contain children" or change its node behaviour first.`
      );
    }
    newParentAncestors = [...getAncestors(targetParentId, programsMap), targetParent];
  }

  const siblings = getDirectChildren(targetParentId, programsMap.values()).filter(
    (s) => s.id !== programId
  );
  const resolvedSortOrder =
    typeof newSortOrder === 'number' ? newSortOrder : siblings.length + 1;

  // Simulate updated map to compute accurate descendant paths
  const simulatedMap = new Map<string, ProgramRecord>(programsMap);
  const newSubjectAncestorIds = newParentAncestors.map((a) => a.id);
  const newSubjectRootId =
    newSubjectAncestorIds.length > 0
      ? newSubjectAncestorIds[0]
      : moveToUnassigned
      ? null
      : subject.id;

  simulatedMap.set(programId, {
    ...subject,
    parentProgramId: targetParentId,
    rootProgramId: newSubjectRootId,
    ancestorIds: newSubjectAncestorIds,
    sortOrder: resolvedSortOrder,
    isUnassigned: moveToUnassigned && !targetParentId,
  });

  const affectedItems: BranchMovePreviewItem[] = [];
  const allBranchNodes = [subject, ...descendants];

  for (const node of allBranchNodes) {
    const oldBc = getProgramBreadcrumbs(node.id, programsMap);
    const updatedParentId = node.id === programId ? targetParentId : node.parentProgramId;
    const currentSim = simulatedMap.get(node.id)!;
    const simAncestors = getAncestors(node.id, simulatedMap);
    const simAncestorIds = simAncestors.map((a) => a.id);
    const simRootId =
      simAncestorIds.length > 0
        ? simAncestorIds[0]
        : currentSim.isUnassigned
        ? null
        : node.id;

    simulatedMap.set(node.id, {
      ...currentSim,
      parentProgramId: updatedParentId,
      ancestorIds: simAncestorIds,
      rootProgramId: simRootId,
    });

    const newBc = getProgramBreadcrumbs(node.id, simulatedMap);

    affectedItems.push({
      id: node.id,
      programId: node.id,
      title: node.title,
      oldParentId: node.parentProgramId,
      newParentId: updatedParentId,
      oldRootId: node.rootProgramId,
      newRootId: simRootId,
      oldAncestorIds: node.ancestorIds,
      newAncestorIds: simAncestorIds,
      oldPath: oldBc.path,
      newPath: newBc.path,
      newSortOrder: node.id === programId ? resolvedSortOrder : node.sortOrder,
      isUnassigned: node.id === programId ? Boolean(moveToUnassigned && !targetParentId) : false,
    });
  }

  return {
    valid: true,
    isValid: true,
    affectedItems,
    affectedNodeIds: affectedItems.map((i) => i.programId),
    oldBreadcrumbPath: affectedItems[0]?.oldPath || subject.title,
    newBreadcrumbPath: affectedItems[0]?.newPath || subject.title,
    descendantUpdates: affectedItems,
  };
}

/**
 * Executes a validated branch move across all client databases without deleting or recreating any records.
 */
export async function executeBranchMove(
  previewOrProgramId: BranchMoveValidationResult | string,
  actorUidOrTargetParentId?: string | null,
  programsMap?: Map<string, ProgramRecord>,
  actorUid?: string | null
): Promise<void> {
  const preview: BranchMoveValidationResult =
    typeof previewOrProgramId === 'string'
      ? previewBranchMove(
          previewOrProgramId,
          actorUidOrTargetParentId ?? null,
          programsMap || new Map()
        )
      : previewOrProgramId;

  const resolvedActor =
    typeof previewOrProgramId === 'string' ? actorUid : actorUidOrTargetParentId;

  if (!preview.valid || preview.affectedItems.length === 0) {
    throw new Error(preview.error || 'No valid hierarchy changes to apply.');
  }

  const dbs = getAllClientDatabases();
  const rootById = new Map<string, PrimaryRootDefinition>();
  if (programsMap) {
    for (const p of programsMap.values()) {
      const def = matchPrimaryRootDefinition(p, p.id);
      if (def) rootById.set(p.id, def);
    }
  }
  for (const r of PRIMARY_PROGRAM_ROOTS) {
    rootById.set(r.canonicalId, r);
  }

  for (const database of dbs) {
    try {
      const batch = writeBatch(database);
      for (const item of preview.affectedItems) {
        const ref = doc(database, 'programs', item.programId);
        const resolvedRootDef = item.newRootId ? rootById.get(item.newRootId) : undefined;
        batch.set(
          ref,
          {
            parentProgramId: item.newParentId,
            rootProgramId: item.newRootId,
            ancestorIds: item.newAncestorIds,
            ...(resolvedRootDef
              ? {
                  primaryRootKey: resolvedRootDef.key,
                  categoryId: resolvedRootDef.categoryId,
                }
              : {}),
            sortOrder: item.newSortOrder,
            order: item.newSortOrder,
            isUnassigned: item.isUnassigned,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      await batch.commit();
    } catch (err) {
      if (database === db) throw err;
      console.warn('Secondary database branch move sync notice:', err);
    }
  }

  const rootItem = preview.affectedItems[0];
  await addDoc(collection(db, 'activityLogs'), {
    actorId: resolvedActor || 'admin',
    action: 'PROGRAM_HIERARCHY_BRANCH_MOVED',
    targetId: rootItem.programId,
    targetType: 'program',
    timestamp: serverTimestamp(),
    metadata: {
      title: rootItem.title,
      oldPath: rootItem.oldPath,
      newPath: rootItem.newPath,
      affectedDescendantsCount: preview.affectedItems.length - 1,
    },
  }).catch(() => undefined);
}

/**
 * Reorders sibling programmes beneath the same parent.
 */
export async function reorderSiblingPrograms(
  orderedProgramIds: string[],
  actorUid?: string | null
): Promise<void> {
  const dbs = getAllClientDatabases();
  for (const database of dbs) {
    try {
      const batch = writeBatch(database);
      orderedProgramIds.forEach((id, index) => {
        const nextOrder = index + 1;
        batch.set(
          doc(database, 'programs', id),
          {
            sortOrder: nextOrder,
            order: nextOrder,
            stageNumber: nextOrder,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });
      await batch.commit();
    } catch (err) {
      if (database === db) throw err;
    }
  }

  await addDoc(collection(db, 'activityLogs'), {
    actorId: actorUid || 'admin',
    action: 'PROGRAM_SIBLINGS_REORDERED',
    targetId: orderedProgramIds[0] || 'programs',
    targetType: 'program',
    timestamp: serverTimestamp(),
    metadata: { orderedProgramIds },
  }).catch(() => undefined);
}

export function exportProgramsBackupJson(programsInput: Iterable<any>): string {
  const list = Array.from(programsInput);
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      version: 'JDI-PROGRAM-HIERARCHY-BACKUP-V1',
      count: list.length,
      programs: list,
    },
    null,
    2
  );
}

/**
 * Generates a non-destructive dry-run migration preview for existing flat programmes.
 * Never guesses uncertain parents from partial names; places uncertain records into Unassigned Programmes.
 */
export function generateHierarchyMigrationPreview(
  programsInput: Iterable<any>
): MigrationPreviewReport {
  const list = Array.from(programsInput).map((raw) =>
    raw && typeof raw.nodeType === 'string' && Array.isArray(raw.ancestorIds)
      ? (raw as ProgramRecord)
      : normalizeProgramRecord(String(raw?.id || ''), raw || {})
  );
  const programsMap = new Map<string, ProgramRecord>(list.map((p) => [p.id, p]));

  const existingRootsFound: { rootKey: string; programId: string; title: string }[] = [];
  const missingRootsToCreate: PrimaryRootDefinition[] = [];
  const rootIdByKey = new Map<string, { id: string; title: string }>();

  for (const rootDef of PRIMARY_PROGRAM_ROOTS) {
    const existing = list.find((p) => {
      const matched = matchPrimaryRootDefinition(p, p.id);
      return matched?.key === rootDef.key;
    });
    if (existing) {
      existingRootsFound.push({
        rootKey: rootDef.key,
        programId: existing.id,
        title: existing.title,
      });
      rootIdByKey.set(rootDef.key, { id: existing.id, title: existing.title });
    } else {
      missingRootsToCreate.push(rootDef);
      rootIdByKey.set(rootDef.key, { id: rootDef.canonicalId, title: rootDef.title });
    }
  }

  const circularRelationships = detectCircularRelationships(programsMap);
  const circularSet = new Set(circularRelationships.flat());
  const invalidParentReferences: {
    programId: string;
    title: string;
    invalidParentId: string;
  }[] = [];

  for (const prog of list) {
    if (prog.parentProgramId && !programsMap.has(prog.parentProgramId)) {
      invalidParentReferences.push({
        programId: prog.id,
        title: prog.title,
        invalidParentId: prog.parentProgramId,
      });
    }
  }

  const proposedMappings: MigrationProposedMapping[] = [];
  const unassignedPrograms: MigrationProposedMapping[] = [];
  let alreadyMigratedCount = 0;
  let highConfidenceMatches = 0;

  const byExactTitle = new Map<string, ProgramRecord>();
  list.forEach((p) => byExactTitle.set(normalizeText(p.title), p));

  for (const prog of list) {
    const legacyFields = {
      seriesName: prog.seriesName || '',
      programPack: prog.programPack || '',
      stageNumber: prog.stageNumber || 1,
      stageName: prog.stageName || '',
      categoryId: prog.categoryId || '',
    };

    const rootMatch = matchPrimaryRootDefinition(prog, prog.id);
    if (rootMatch && !prog.parentProgramId) {
      const alreadyMarkedRoot = prog.isPrimaryRoot && prog.rootProgramId === prog.id;
      if (alreadyMarkedRoot) alreadyMigratedCount++;
      else highConfidenceMatches++;
      proposedMappings.push({
        programId: prog.id,
        title: prog.title,
        currentParentId: null,
        proposedParentId: null,
        proposedParentTitle: 'Top-Level Primary Root',
        proposedRootId: prog.id,
        proposedRootTitle: prog.title,
        proposedAncestorIds: [],
        proposedNodeType: prog.nodeType === 'CONTAINER' ? 'CONTAINER' : 'HYBRID',
        proposedSortOrder: rootMatch.sortOrder,
        confidence: 'HIGH',
        action: alreadyMarkedRoot ? 'NO_CHANGE_NEEDED' : 'PROMOTE_TO_PRIMARY_ROOT',
        reason: `Matches primary catalogue root "${rootMatch.title}". Preserves existing document ID (${prog.id}).`,
        legacyFields,
      });
      continue;
    }

    if (
      prog.parentProgramId &&
      programsMap.has(prog.parentProgramId) &&
      !circularSet.has(prog.id)
    ) {
      alreadyMigratedCount++;
      const ancestors = getAncestors(prog.id, programsMap);
      const parent = programsMap.get(prog.parentProgramId)!;
      const root = ancestors[0] || parent;
      proposedMappings.push({
        programId: prog.id,
        title: prog.title,
        currentParentId: prog.parentProgramId,
        proposedParentId: prog.parentProgramId,
        proposedParentTitle: parent.title,
        proposedRootId: root.id,
        proposedRootTitle: root.title,
        proposedAncestorIds: ancestors.map((a) => a.id),
        proposedNodeType: prog.nodeType,
        proposedSortOrder: prog.sortOrder,
        confidence: 'HIGH',
        action: 'NO_CHANGE_NEEDED',
        reason: `Already linked to valid parent "${parent.title}" (${parent.id}).`,
        legacyFields,
      });
      continue;
    }

    const seriesKey = normalizeText(prog.seriesName || prog.programPack);
    const exactSeriesParent =
      seriesKey && byExactTitle.get(seriesKey)?.id !== prog.id
        ? byExactTitle.get(seriesKey)
        : undefined;

    if (exactSeriesParent && !circularSet.has(exactSeriesParent.id)) {
      highConfidenceMatches++;
      const parentAncestors = getAncestors(exactSeriesParent.id, programsMap);
      const ancestorIds = [...parentAncestors.map((a) => a.id), exactSeriesParent.id];
      const rootId = ancestorIds[0] || exactSeriesParent.id;
      const rootProg = programsMap.get(rootId) || exactSeriesParent;
      const mapping: MigrationProposedMapping = {
        programId: prog.id,
        title: prog.title,
        currentParentId: prog.parentProgramId,
        proposedParentId: exactSeriesParent.id,
        proposedParentTitle: exactSeriesParent.title,
        proposedRootId: rootId,
        proposedRootTitle: rootProg.title,
        proposedAncestorIds: ancestorIds,
        proposedNodeType: prog.nodeType,
        proposedSortOrder: prog.stageNumber || prog.sortOrder || 1,
        confidence: 'HIGH',
        action: 'ASSIGN_TO_ROOT',
        reason: `Explicit seriesName/programPack "${prog.seriesName || prog.programPack}" matches programme "${exactSeriesParent.title}".`,
        legacyFields,
      };
      proposedMappings.push(mapping);
      continue;
    }

    const normTitle = normalizeText(prog.title);
    const subMatch = KNOWN_SUB_PROGRAMMES.find((s) =>
      s.matchAliases.includes(normTitle) || normalizeText(s.title) === normTitle
    );

    if (subMatch) {
      highConfidenceMatches++;
      const targetRootInfo = rootIdByKey.get(subMatch.parentRootKey) || {
        id: subMatch.parentRootCanonicalId,
        title:
          PRIMARY_PROGRAM_ROOTS.find((r) => r.key === subMatch.parentRootKey)?.title ||
          'Primary Root',
      };
      const mapping: MigrationProposedMapping = {
        programId: prog.id,
        title: prog.title,
        currentParentId: prog.parentProgramId,
        proposedParentId: targetRootInfo.id,
        proposedParentTitle: targetRootInfo.title,
        proposedRootId: targetRootInfo.id,
        proposedRootTitle: targetRootInfo.title,
        proposedAncestorIds: [targetRootInfo.id],
        proposedNodeType: prog.nodeType === 'CONTAINER' ? 'CONTAINER' : 'HYBRID',
        proposedSortOrder: prog.sortOrder || 1,
        confidence: 'HIGH',
        action: 'ASSIGN_TO_ROOT',
        reason: `Canonical sub-programme belonging under primary category "${targetRootInfo.title}". Preserves existing document ID (${prog.id}).`,
        legacyFields,
      };
      proposedMappings.push(mapping);
      continue;
    }

    const unassignedEntry: MigrationProposedMapping = {
      programId: prog.id,
      title: prog.title,
      currentParentId: prog.parentProgramId,
      proposedParentId: null,
      proposedParentTitle: 'Unassigned Programmes (Awaiting Admin Placement)',
      proposedRootId: null,
      proposedRootTitle: 'Unassigned',
      proposedAncestorIds: [],
      proposedNodeType: prog.nodeType,
      proposedSortOrder: prog.stageNumber || prog.sortOrder || 1,
      confidence: 'UNCERTAIN',
      action: 'FLAG_UNASSIGNED',
      reason: prog.seriesName
        ? `Has legacy series "${prog.seriesName}" (Stage ${prog.stageNumber}), but no confirmed parent container ID yet. Placed in Unassigned Programmes for safe review.`
        : 'No explicit parentProgramId or verified series parent container. Preserved in Unassigned Programmes without guessing.',
      legacyFields,
    };
    proposedMappings.push(unassignedEntry);
    unassignedPrograms.push(unassignedEntry);
  }

  const exportBackupJson = exportProgramsBackupJson(list);

  return {
    generatedAt: new Date().toISOString(),
    totalProgramsInspected: list.length,
    totalExistingPrograms: list.length,
    highConfidenceMatches,
    unassignedForReviewCount: unassignedPrograms.length,
    alreadyConfiguredCount: alreadyMigratedCount,
    existingRootsFound,
    missingRootsToCreate,
    proposedMappings,
    items: proposedMappings,
    unassignedPrograms,
    alreadyMigratedCount,
    invalidParentReferences,
    circularRelationships,
    exportBackupJson,
  };
}

/**
 * Executes the authorised, idempotent hierarchy migration after administrator review.
 */
export async function executeAuthorisedHierarchyMigration(
  preview: MigrationPreviewReport,
  arg2:
    | string[]
    | {
        ensureFourPrimaryRoots?: boolean;
        approvedProgramIds: string[];
        actorUid?: string | null;
        actorEmail?: string | null;
      },
  arg3?: boolean,
  arg4?: string | null
): Promise<{
  rootsCreated: number;
  rootsCreatedOrUpdated: number;
  programsUpdated: number;
  unassignedFlagged: number;
  migrationId: string;
}> {
  const isOptionsObj = !Array.isArray(arg2);
  const approvedProgramIds = isOptionsObj ? arg2.approvedProgramIds : arg2;
  const createMissingPrimaryRoots = isOptionsObj
    ? arg2.ensureFourPrimaryRoots !== false
    : arg3 !== false;
  const actorUid = isOptionsObj ? arg2.actorUid : arg4;

  const approvedSet = new Set(approvedProgramIds);
  const dbs = getAllClientDatabases();
  let rootsCreated = 0;
  let programsUpdated = 0;
  let unassignedFlagged = 0;

  for (const database of dbs) {
    try {
      const batch = writeBatch(database);

      if (createMissingPrimaryRoots) {
        for (const rootDef of preview.missingRootsToCreate) {
          const ref = doc(database, 'programs', rootDef.canonicalId);
          batch.set(
            ref,
            {
              title: rootDef.title,
              slug: rootDef.slug,
              categoryId: rootDef.categoryId,
              shortDescription: rootDef.shortDescription,
              fullDescription: rootDef.shortDescription,
              parentProgramId: null,
              rootProgramId: rootDef.canonicalId,
              ancestorIds: [],
              sortOrder: rootDef.sortOrder,
              order: rootDef.sortOrder,
              nodeType: 'HYBRID',
              canContainChildren: true,
              isEnrollable: true,
              isPublished: true,
              isArchived: false,
              isUnassigned: false,
              isPrimaryRoot: true,
              primaryRootKey: rootDef.key,
              status: 'PUBLISHED',
              isRequired: true,
              deliveryOptions: ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP', 'SCHOOL_COHORT'],
              updatedAt: serverTimestamp(),
              createdAt: serverTimestamp(),
            },
            { merge: true }
          );
          if (database === db) rootsCreated++;
        }
      }

      for (const mapping of preview.proposedMappings) {
        const isPrimaryRoot =
          mapping.action === 'PROMOTE_TO_PRIMARY_ROOT' ||
          mapping.confidence === 'PRIMARY_ROOT_MATCH';
        const isUnassigned =
          mapping.action === 'FLAG_UNASSIGNED' ||
          (mapping.confidence === 'UNCERTAIN' && !mapping.proposedParentId);

        if (!approvedSet.has(mapping.programId) && !isUnassigned) continue;

        const ref = doc(database, 'programs', mapping.programId);
        const matchedRootDef = PRIMARY_PROGRAM_ROOTS.find(
          (r) =>
            r.canonicalId === mapping.programId ||
            r.matchAliases.includes(normalizeText(mapping.title))
        );

        batch.set(
          ref,
          {
            parentProgramId: approvedSet.has(mapping.programId)
              ? mapping.proposedParentId
              : mapping.currentParentId,
            rootProgramId: approvedSet.has(mapping.programId) ? mapping.proposedRootId : null,
            ancestorIds: approvedSet.has(mapping.programId) ? mapping.proposedAncestorIds : [],
            sortOrder: mapping.proposedSortOrder,
            nodeType: mapping.proposedNodeType,
            canContainChildren: true,
            isEnrollable: mapping.proposedNodeType !== 'CONTAINER',
            isUnassigned,
            isPrimaryRoot,
            ...(isPrimaryRoot && matchedRootDef ? { primaryRootKey: matchedRootDef.key } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        if (database === db) {
          if (isUnassigned) unassignedFlagged++;
          else programsUpdated++;
        }
      }

      await batch.commit();
    } catch (err) {
      if (database === db) throw err;
      console.warn('Secondary database migration sync notice:', err);
    }
  }

  const migrationRecord = await addDoc(collection(db, 'programHierarchyMigrations'), {
    executedBy: actorUid || 'admin',
    executedAt: serverTimestamp(),
    rootsCreated,
    programsUpdated,
    unassignedPreservedCount: preview.unassignedPrograms.length,
    totalInspected: preview.totalProgramsInspected,
    existingRootsFound: preview.existingRootsFound,
    missingRootsCreated: createMissingPrimaryRoots
      ? preview.missingRootsToCreate.map((r) => r.canonicalId)
      : [],
  });

  await addDoc(collection(db, 'activityLogs'), {
    actorId: actorUid || 'admin',
    action: 'PROGRAM_HIERARCHY_MIGRATION_EXECUTED',
    targetId: migrationRecord.id,
    targetType: 'programHierarchyMigration',
    timestamp: serverTimestamp(),
    metadata: {
      rootsCreated,
      programsUpdated,
      unassignedCount: preview.unassignedPrograms.length,
    },
  }).catch(() => undefined);

  return {
    rootsCreated,
    rootsCreatedOrUpdated: rootsCreated + preview.existingRootsFound.length,
    programsUpdated,
    unassignedFlagged,
    migrationId: migrationRecord.id,
  };
}

export async function fetchTutorProgramProposals(
  tutorUid?: string
): Promise<TutorProgramProposal[]> {
  const snap = await getDocs(query(collection(db, 'programProposals'), limit(200))).catch(() => ({ docs: [] } as any));
  const list: TutorProgramProposal[] = snap.docs.map((d: any) => {
    const raw = d.data() || {};
    return {
      id: d.id,
      title: String(raw.title || ''),
      slug: String(raw.slug || ''),
      description: String(raw.description || ''),
      parentProgramId: String(raw.parentProgramId || ''),
      parentProgramTitle: String(raw.parentProgramTitle || ''),
      parentBreadcrumbPath: String(
        raw.parentBreadcrumbPath || raw.parentProgramTitle || ''
      ),
      rootProgramId: raw.rootProgramId || null,
      ancestorIds: Array.isArray(raw.ancestorIds) ? raw.ancestorIds : [],
      proposedNodeType: (raw.proposedNodeType as ProgramNodeType) || 'ENROLLABLE',
      canContainChildren: raw.canContainChildren !== false,
      isEnrollable: raw.isEnrollable !== false,
      isRequired: raw.isRequired !== false,
      curriculum: Array.isArray(raw.curriculum) ? raw.curriculum : [],
      learningObjectives: Array.isArray(raw.learningObjectives) ? raw.learningObjectives : [],
      prerequisiteProgramIds: Array.isArray(raw.prerequisiteProgramIds)
        ? raw.prerequisiteProgramIds
        : [],
      deliveryOptions: Array.isArray(raw.deliveryOptions)
        ? raw.deliveryOptions
        : ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP'],
      duration: String(raw.duration || '8 Weeks'),
      sessionsPerWeek: Number(raw.sessionsPerWeek || 2),
      sessionDuration: String(raw.sessionDuration || '60 mins'),
      proposedByUid: String(raw.proposedByUid || raw.tutorUid || ''),
      proposedByName: String(raw.proposedByName || raw.tutorName || 'Tutor'),
      proposedByEmail: String(raw.proposedByEmail || raw.tutorEmail || ''),
      tutorUid: String(raw.tutorUid || raw.proposedByUid || ''),
      tutorName: String(raw.tutorName || raw.proposedByName || 'Tutor'),
      tutorEmail: String(raw.tutorEmail || raw.proposedByEmail || ''),
      status: raw.status || 'PENDING',
      adminReviewNotes: raw.adminReviewNotes || '',
      reviewedByUid: raw.reviewedByUid || '',
      reviewedByName: raw.reviewedByName || '',
      reviewedAt: raw.reviewedAt || null,
      createdProgramId: raw.createdProgramId || undefined,
      createdAt: raw.createdAt || null,
      updatedAt: raw.updatedAt || null,
    };
  });

  if (tutorUid) {
    return list.filter(
      (item) => item.proposedByUid === tutorUid || item.tutorUid === tutorUid
    );
  }
  return list;
}

/**
 * Tutor Programme Proposal Services (Phase 3 Section 7)
 */
export async function submitTutorProgramProposal(input: {
  title: string;
  description: string;
  parentProgramId: string;
  proposedNodeType: ProgramNodeType;
  isRequired: boolean;
  curriculum: string[];
  learningObjectives: string[];
  prerequisiteProgramIds: string[];
  deliveryOptions: ProgramDeliveryOption[];
  duration: string;
  sessionsPerWeek: number;
  sessionDuration: string;
  proposedByUid?: string;
  proposedByName?: string;
  proposedByEmail?: string;
  tutorUid?: string;
  tutorName?: string;
  tutorEmail?: string;
  programsMap: Map<string, ProgramRecord>;
}): Promise<string> {
  if (!input.title.trim()) {
    throw new Error('Proposed sub-programme title is required.');
  }
  if (!input.parentProgramId) {
    throw new Error(
      'Tutors must select an existing parent programme. Only administrators can create top-level root programmes.'
    );
  }
  const parent = input.programsMap.get(input.parentProgramId);
  if (!parent) {
    throw new Error('Selected parent programme could not be found.');
  }
  if (!parent.canContainChildren) {
    throw new Error(`"${parent.title}" is not configured to contain nested sub-programmes.`);
  }

  const parentAncestors = getAncestors(parent.id, input.programsMap);
  const ancestorIds = [...parentAncestors.map((a) => a.id), parent.id];
  const rootProgramId = ancestorIds[0] || parent.id;
  const parentBreadcrumbPath = [...parentAncestors.map((a) => a.title), parent.title].join(' › ');
  const resolvedUid = input.proposedByUid || input.tutorUid || '';
  const resolvedName = input.proposedByName || input.tutorName || 'Tutor';
  const resolvedEmail = input.proposedByEmail || input.tutorEmail || '';

  const payload = {
    title: input.title.trim(),
    slug: slugifyTitle(input.title),
    description: input.description.trim(),
    parentProgramId: parent.id,
    parentProgramTitle: parent.title,
    parentBreadcrumbPath,
    rootProgramId,
    ancestorIds,
    proposedNodeType: input.proposedNodeType,
    canContainChildren: true,
    isEnrollable: input.proposedNodeType !== 'CONTAINER',
    isRequired: input.isRequired,
    curriculum: input.curriculum.filter(Boolean),
    learningObjectives: input.learningObjectives.filter(Boolean),
    prerequisiteProgramIds: input.prerequisiteProgramIds.filter(Boolean),
    deliveryOptions: input.deliveryOptions,
    duration: input.duration || '8 Weeks',
    sessionsPerWeek: Number(input.sessionsPerWeek || 2),
    sessionDuration: input.sessionDuration || '60 mins',
    proposedByUid: resolvedUid,
    proposedByName: resolvedName,
    proposedByEmail: resolvedEmail,
    tutorUid: resolvedUid,
    tutorName: resolvedName,
    tutorEmail: resolvedEmail,
    status: 'PENDING' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const docRef = await addDoc(collection(db, 'programProposals'), payload);
  await addDoc(collection(db, 'activityLogs'), {
    actorId: resolvedUid,
    action: 'TUTOR_PROGRAM_PROPOSAL_SUBMITTED',
    targetId: docRef.id,
    targetType: 'programProposal',
    timestamp: serverTimestamp(),
    metadata: {
      title: payload.title,
      parentProgramId: parent.id,
      parentProgramTitle: parent.title,
    },
  }).catch(() => undefined);

  return docRef.id;
}

export async function reviewTutorProgramProposal(input: {
  proposal: TutorProgramProposal;
  decision: 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED';
  adminReviewNotes: string;
  reviewerUid: string;
  reviewerName: string;
  publicGroupPrice?: number;
  privateMentorshipPrice?: number;
  publishImmediately?: boolean;
  programsMap: Map<string, ProgramRecord>;
}): Promise<{ createdProgramId?: string }> {
  const { proposal, decision, adminReviewNotes, reviewerUid, reviewerName, programsMap } = input;

  if (decision === 'REJECTED' || decision === 'CHANGES_REQUESTED') {
    await updateDoc(doc(db, 'programProposals', proposal.id), {
      status: decision,
      adminReviewNotes: adminReviewNotes.trim(),
      reviewedByUid: reviewerUid,
      reviewedByName: reviewerName,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {};
  }

  const parent = programsMap.get(proposal.parentProgramId);
  if (!parent) {
    throw new Error('Cannot approve proposal: The target parent programme no longer exists.');
  }
  const siblings = getDirectChildren(parent.id, programsMap.values());
  const parentAncestors = getAncestors(parent.id, programsMap);
  const ancestorIds = [...parentAncestors.map((a) => a.id), parent.id];
  const rootProgramId = ancestorIds[0] || parent.id;
  const sortOrder = siblings.length + 1;

  const newProgRef = doc(collection(db, 'programs'));
  const pubPrice = typeof input.publicGroupPrice === 'number' ? input.publicGroupPrice : 35000;
  const privPrice =
    typeof input.privateMentorshipPrice === 'number' ? input.privateMentorshipPrice : 60000;
  const isPublished = input.publishImmediately !== false;

  const programData = {
    title: proposal.title,
    slug: proposal.slug || slugifyTitle(proposal.title),
    categoryId: parent.categoryId || 'DIGITAL_AND_TECHNOLOGY',
    shortDescription: proposal.description,
    fullDescription: proposal.description,
    description: proposal.description,
    parentProgramId: parent.id,
    rootProgramId,
    ancestorIds,
    sortOrder,
    order: sortOrder,
    stageNumber: sortOrder,
    stageName: `Stage ${sortOrder}: ${proposal.title}`,
    seriesName: parent.title,
    programPack: parent.title,
    nodeType: proposal.proposedNodeType || 'ENROLLABLE',
    canContainChildren: true,
    isEnrollable: proposal.proposedNodeType !== 'CONTAINER',
    isPublished,
    isArchived: false,
    isUnassigned: false,
    isPrimaryRoot: false,
    status: isPublished ? 'PUBLISHED' : 'DRAFT',
    isRequired: proposal.isRequired !== false,
    curriculum: proposal.curriculum || [],
    outcomes: proposal.learningObjectives || [],
    learningObjectives: proposal.learningObjectives || [],
    prerequisiteProgramIds: proposal.prerequisiteProgramIds || [],
    deliveryOptions: proposal.deliveryOptions || ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP'],
    duration: proposal.duration || '8 Weeks',
    deliveryMode: 'Online / Hybrid',
    sessionsPerWeek: proposal.sessionsPerWeek || 2,
    sessionDuration: proposal.sessionDuration || '60 mins',
    pricing: `₦${pubPrice.toLocaleString()}`,
    price: pubPrice,
    publicGroupPricing: {
      amount: pubPrice,
      currency: 'NGN',
      billingCycle: 'Per Term / Cohort',
      label: 'Public Group Class',
    },
    privateMentorshipPricing: {
      amount: privPrice,
      currency: 'NGN',
      billingCycle: 'Per Month / Private 1-on-1',
      label: 'Private 1-on-1 Mentorship',
    },
    proposedByTutorUid: proposal.proposedByUid,
    proposedByTutorName: proposal.proposedByName,
    approvedFromProposalId: proposal.id,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const dbs = getAllClientDatabases();
  await Promise.all(
    dbs.map((database: Firestore) =>
      setDoc(doc(database, 'programs', newProgRef.id), programData, { merge: true }).catch(
        (err) => {
          if (database === db) throw err;
        }
      )
    )
  );

  await updateDoc(doc(db, 'programProposals', proposal.id), {
    status: 'APPROVED',
    adminReviewNotes: adminReviewNotes.trim(),
    reviewedByUid: reviewerUid,
    reviewedByName: reviewerName,
    reviewedAt: serverTimestamp(),
    createdProgramId: newProgRef.id,
    updatedAt: serverTimestamp(),
  });

  return { createdProgramId: newProgRef.id };
}

/**
 * Resolves the registered programmes for selected Partner School(s) or Individual Learner(s).
 * Matches by program ID, title, slug, or primary root alias.
 * Falls back to top-level / enrollable programmes if the recipient record has no explicit programme list.
 */
export function resolveRecipientEnrolledPrograms(
  programsMap: Map<string, ProgramRecord>,
  options: {
    schools?: Array<Record<string, any>>;
    students?: Array<Record<string, any>>;
  }
): Array<{ id: string; title: string; categoryId?: string; isMatchedEnrolment: boolean }> {
  const allPrograms = Array.from(programsMap.values()).filter((p) => !p.isArchived);

  // Ensure the 4 primary roots are always available in lookup
  const fallbackRoots = PRIMARY_PROGRAM_ROOTS.map((r) => {
    const existing = allPrograms.find(
      (p) =>
        p.id === r.canonicalId ||
        p.primaryRootKey === r.key ||
        normalizeText(p.title) === normalizeText(r.title)
    );
    return (
      existing || {
        id: r.canonicalId,
        title: r.title,
        categoryId: r.categoryId,
      }
    );
  });

  const rawTokens = new Set<string>();
  const addToken = (val: unknown) => {
    if (!val) return;
    if (Array.isArray(val)) {
      val.forEach(addToken);
      return;
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, any>;
      addToken(obj.id || obj.programId || obj.title || obj.name || obj.programName);
      return;
    }
    const str = String(val).trim();
    if (!str) return;
    // Split comma-separated lists if present
    str.split(/[,;|]/).forEach((part) => {
      const cleaned = normalizeText(part);
      if (cleaned && cleaned !== 'general' && cleaned !== 'n/a' && cleaned !== 'none') {
        rawTokens.add(cleaned);
      }
    });
  };

  for (const s of options.schools || []) {
    if (!s) continue;
    addToken(s.programs);
    addToken(s.enrolledPrograms);
    addToken(s.programIds);
    addToken(s.selectedProgramIds);
    addToken(s.assignedProgramIds);
    addToken(s.programName);
    addToken(s.programTitle);
    addToken(s.programId);
    addToken(s.tracks);
    addToken(s.track);
    addToken(s.subjects);
  }

  for (const st of options.students || []) {
    if (!st) continue;
    addToken(st.programs);
    addToken(st.enrolledPrograms);
    addToken(st.programIds);
    addToken(st.selectedProgramIds);
    addToken(st.assignedProgramIds);
    addToken(st.programName);
    addToken(st.programTitle);
    addToken(st.programId);
    addToken(st.plan);
    addToken(st.track);
    addToken(st.subjects);
    addToken(st.subject);
    addToken(st.enrolledCategories);
  }

  const matchedMap = new Map<
    string,
    { id: string; title: string; categoryId?: string; isMatchedEnrolment: boolean }
  >();

  if (rawTokens.size > 0) {
    for (const token of rawTokens) {
      // 1. Check direct match in allPrograms
      for (const prog of allPrograms) {
        const normId = normalizeText(prog.id);
        const normTitle = normalizeText(prog.title);
        const normSlug = normalizeText(prog.slug);
        if (
          token === normId ||
          token === normTitle ||
          token === normSlug ||
          normTitle.includes(token) ||
          token.includes(normTitle)
        ) {
          // Include the matched program (and its root or direct parent if it's a deep child)
          matchedMap.set(prog.id, {
            id: prog.id,
            title: prog.title,
            categoryId: prog.categoryId,
            isMatchedEnrolment: true,
          });
          if (prog.parentProgramId && programsMap.has(prog.parentProgramId)) {
            const parent = programsMap.get(prog.parentProgramId)!;
            matchedMap.set(parent.id, {
              id: parent.id,
              title: parent.title,
              categoryId: parent.categoryId,
              isMatchedEnrolment: true,
            });
          }
        }
      }

      // 2. Check PRIMARY_PROGRAM_ROOTS aliases
      for (const rootDef of PRIMARY_PROGRAM_ROOTS) {
        if (
          token === normalizeText(rootDef.canonicalId) ||
          token === normalizeText(rootDef.title) ||
          rootDef.matchAliases.some((a) => token.includes(a) || a.includes(token))
        ) {
          const existing = allPrograms.find(
            (p) =>
              p.id === rootDef.canonicalId ||
              p.primaryRootKey === rootDef.key ||
              normalizeText(p.title) === normalizeText(rootDef.title)
          );
          const id = existing ? existing.id : rootDef.canonicalId;
          const title = existing ? existing.title : rootDef.title;
          matchedMap.set(id, {
            id,
            title,
            categoryId: rootDef.categoryId,
            isMatchedEnrolment: true,
          });
        }
      }

      // 3. Check KNOWN_SUB_PROGRAMMES aliases
      for (const subDef of KNOWN_SUB_PROGRAMMES) {
        if (
          token === normalizeText(subDef.title) ||
          subDef.matchAliases.some((a) => token.includes(a) || a.includes(token))
        ) {
          const existing = allPrograms.find(
            (p) =>
              normalizeText(p.title) === normalizeText(subDef.title) ||
              normalizeText(p.slug) === normalizeText(subDef.slug)
          );
          const id = existing ? existing.id : subDef.slug;
          const title = existing ? existing.title : subDef.title;
          matchedMap.set(id, {
            id,
            title,
            isMatchedEnrolment: true,
          });
        }
      }
    }
  }

  if (matchedMap.size > 0) {
    return Array.from(matchedMap.values());
  }

  // Fallback when recipient has no explicit program restrictions recorded: return primary roots + top-level programs
  const defaultList = new Map<
    string,
    { id: string; title: string; categoryId?: string; isMatchedEnrolment: boolean }
  >();
  for (const r of fallbackRoots) {
    defaultList.set(r.id, {
      id: r.id,
      title: r.title,
      categoryId: r.categoryId,
      isMatchedEnrolment: false,
    });
  }
  for (const p of allPrograms) {
    if (!p.parentProgramId || p.isPrimaryRoot || p.nodeType !== 'CONTAINER') {
      defaultList.set(p.id, {
        id: p.id,
        title: p.title,
        categoryId: p.categoryId,
        isMatchedEnrolment: false,
      });
    }
  }
  return Array.from(defaultList.values());
}

/**
 * Resolves the child Subjects / Sub-Programmes / Modules belonging to a selected Programme.
 */
export function resolveProgramSubjectsAndModules(
  selectedProgramIdOrTitle: string,
  programsMap: Map<string, ProgramRecord>
): Array<{ id: string; title: string; type: 'subprogram' | 'module' }> {
  const normTarget = normalizeText(selectedProgramIdOrTitle);
  if (!normTarget) return [];

  const allPrograms = Array.from(programsMap.values()).filter((p) => !p.isArchived);
  let targetProg =
    programsMap.get(selectedProgramIdOrTitle) ||
    allPrograms.find(
      (p) =>
        normalizeText(p.id) === normTarget ||
        normalizeText(p.title) === normTarget ||
        normalizeText(p.slug) === normTarget
    );

  // Also check if selectedProgramIdOrTitle matches one of the 4 primary roots
  const matchedRootDef = PRIMARY_PROGRAM_ROOTS.find(
    (r) =>
      normalizeText(r.canonicalId) === normTarget ||
      normalizeText(r.title) === normTarget ||
      r.matchAliases.includes(normTarget) ||
      (targetProg && targetProg.primaryRootKey === r.key)
  );

  const results = new Map<string, { id: string; title: string; type: 'subprogram' | 'module' }>();

  if (targetProg) {
    // 1. Direct children and all descendants in programsMap
    const descendants = getAllDescendants(targetProg.id, allPrograms);
    for (const desc of descendants) {
      results.set(normalizeText(desc.title), {
        id: desc.id,
        title: desc.title,
        type: 'subprogram',
      });
    }

    // 2. Also check any program whose seriesName or programPack matches targetProg.title
    for (const p of allPrograms) {
      if (
        p.id !== targetProg.id &&
        (normalizeText(p.seriesName) === normalizeText(targetProg.title) ||
          normalizeText(p.programPack) === normalizeText(targetProg.title))
      ) {
        results.set(normalizeText(p.title), {
          id: p.id,
          title: p.title,
          type: 'subprogram',
        });
      }
    }

    // 3. Curriculum modules/topics defined on targetProg itself
    for (const topic of targetProg.curriculum || []) {
      const cleaned = String(topic).trim();
      if (cleaned) {
        results.set(normalizeText(cleaned), {
          id: `mod-${slugifyTitle(cleaned)}`,
          title: cleaned,
          type: 'module',
        });
      }
    }
  }

  // 4. If it belongs to or is a Primary Root, include matching sub-programmes & canonical subjects
  if (matchedRootDef) {
    for (const p of allPrograms) {
      if (
        p.id !== targetProg?.id &&
        (p.rootProgramId === matchedRootDef.canonicalId ||
          p.primaryRootKey === matchedRootDef.key ||
          p.categoryId === matchedRootDef.categoryId)
      ) {
        results.set(normalizeText(p.title), {
          id: p.id,
          title: p.title,
          type: 'subprogram',
        });
      }
    }

    for (const sub of KNOWN_SUB_PROGRAMMES) {
      if (sub.parentRootKey === matchedRootDef.key) {
        results.set(normalizeText(sub.title), {
          id: sub.slug,
          title: sub.title,
          type: 'subprogram',
        });
      }
    }

    const canonicalRootSubjects: Record<string, string[]> = {
      technology: [
        'Smart Techies Programme',
        'Digital Literacy Programme',
        'Web Development (HTML, CSS & JavaScript)',
        'Python Programming & Software Engineering',
        'Scratch & Game Development',
        'Robotics & Embedded Systems',
        'Artificial Intelligence & Machine Learning',
        'Cybersecurity & Digital Safety',
      ],
      'design-graphics': [
        'Graphic Design Programme',
        'Visual Branding & Identity Design',
        'UI/UX Product Design (Figma)',
        'Digital Illustration & Print Media',
        'Motion Graphics & Video Editing',
        'Canva & Creative Layout Design',
      ],
      music: [
        'Piano & Keyboard Mastery',
        'Guitar & String Instruments',
        'Drums & Percussion',
        'Violin & Orchestral Strings',
        'Vocal Coaching & Ear Training',
        'Music Theory & Sight Reading',
        'Digital Audio Production',
      ],
      academics: [
        'Mathematics & Further Mathematics',
        'English Language & Literature',
        'Physics, Chemistry & Biology (Sciences)',
        'Basic Science & Technology',
        'Quantitative & Verbal Reasoning',
        'WAEC Preparation Track',
        'JAMB Preparation Track',
      ],
    };

    for (const subj of canonicalRootSubjects[matchedRootDef.key] || []) {
      if (!results.has(normalizeText(subj))) {
        results.set(normalizeText(subj), {
          id: `subj-${slugifyTitle(subj)}`,
          title: subj,
          type: 'module',
        });
      }
    }
  }

  // If still empty (e.g., leaf program with no curriculum array), include the program's own title as subject option
  if (results.size === 0 && targetProg) {
    results.set(normalizeText(targetProg.title), {
      id: targetProg.id,
      title: targetProg.title,
      type: 'subprogram',
    });
  }

  return Array.from(results.values());
}

/**
 * Pure predicate: true if a programme is publicly published and active (not draft/archived).
 */
export function isProgramPublished(
  program: Pick<ProgramRecord, 'status' | 'isArchived' | 'isPublished'> | null | undefined
): boolean {
  if (!program) return false;
  return program.status === 'PUBLISHED' && !program.isArchived && program.isPublished !== false;
}

/**
 * Returns direct published children of a programme node, sorted deterministically by
 * sortOrder ascending, then stageNumber ascending, then newest-first.
 */
export function getPublishedDirectChildren(
  parentId: string,
  programsMap: Map<string, ProgramRecord>
): ProgramRecord[] {
  if (!parentId) return [];
  const children: ProgramRecord[] = [];
  for (const candidate of programsMap.values()) {
    if (candidate.id === parentId) continue;
    if (candidate.parentProgramId !== parentId) continue;
    if (!isProgramPublished(candidate)) continue;
    children.push(candidate);
  }
  return children.sort(compareProgramsByCanonicalOrder);
}

/**
 * Counts published discoverable descendants of a node using cycle-safe traversal.
 */
export function countPublishedDiscoverableDescendants(
  programId: string,
  programsMap: Map<string, ProgramRecord>
): number {
  const visited = new Set<string>([programId]);
  const stack: string[] = [programId];
  let count = 0;

  while (stack.length > 0) {
    const currentId = stack.pop()!;
    const children = getPublishedDirectChildren(currentId, programsMap);
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      if (child.nodeType !== 'CONTAINER' || child.isEnrollable) {
        count += 1;
      }
      stack.push(child.id);
    }
  }
  return count;
}

/**
 * Determines whether a programme node should be discoverable in the hierarchy-aware
 * public or portal catalogue:
 *  - Must be PUBLISHED and not ARCHIVED.
 *  - Either enrollable itself (ENROLLABLE / HYBRID / enrollable container)
 *    OR a published container/parent with at least one published discoverable descendant.
 */
export function isProgramCatalogDiscoverable(
  program: ProgramRecord,
  programsMap: Map<string, ProgramRecord>
): boolean {
  if (!isProgramPublished(program)) return false;
  if (isProgramPubliclyEnrollable(program)) return true;
  return countPublishedDiscoverableDescendants(program.id, programsMap) > 0;
}

export interface TopLevelCatalogEntry {
  program: ProgramRecord;
  rootKey: CanonicalRootKey | null;
  rootTitle: string;
  indicators: ProgramIndicatorLabel[];
  directChildrenCount: number;
  totalDescendantsCount: number;
  isContainer: boolean;
  breadcrumbPath: string[];
  descendantSearchText: string;
}

const CATALOG_ROOT_LABELS: Record<CanonicalRootKey, string> = {
  technology: 'Technology',
  music: 'Music',
  academics: 'Academics',
  'design-graphics': 'Design & Graphics',
};

function hasValidPublishedParent(
  program: ProgramRecord,
  programsMap: Map<string, ProgramRecord>
): ProgramRecord | null {
  if (!program.parentProgramId || program.parentProgramId === program.id) return null;
  const parent = programsMap.get(program.parentProgramId);
  if (!parent || !isProgramPublished(parent)) return null;

  // Cycle guard: ensure walking up from parent does not loop back to program
  const seen = new Set<string>([program.id]);
  let cursor: ProgramRecord | undefined = parent;
  let guard = 0;
  while (cursor && guard < 30) {
    if (seen.has(cursor.id)) return null;
    seen.add(cursor.id);
    if (!cursor.parentProgramId) break;
    cursor = programsMap.get(cursor.parentProgramId);
    guard += 1;
  }
  return parent;
}

function collectDescendantSearchText(
  programId: string,
  programsMap: Map<string, ProgramRecord>
): string {
  const visited = new Set<string>([programId]);
  const stack = [programId];
  const parts: string[] = [];

  while (stack.length > 0) {
    const currentId = stack.pop()!;
    const children = getPublishedDirectChildren(currentId, programsMap);
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      parts.push(child.title, child.shortDescription);
      stack.push(child.id);
    }
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
}

/**
 * Returns top-level hierarchy-aware catalogue entries for the public & portal catalogue:
 * - Children with a valid published parent are NEVER surfaced independently at the top level
 *   unless explicitly configured with `showAsStandalone: true`.
 * - Structural CONTAINER parents are surfaced if they have at least one published discoverable
 *   descendant so learners can browse into containers (e.g. Technology -> Smart Techies -> Python).
 * - When `rootFilter` is `'ALL'`, returns top-level published discoverable entries (the 4 primary
 *   roots if present, plus any published standalone top-level programmes, plus any explicitly
 *   `showAsStandalone: true` child programmes).
 * - When `rootFilter` is a specific `CanonicalRootKey`, drills one level inside that primary root
 *   (showing its direct published containers & courses, or the root itself if it has no children)
 *   so grandchildren remain nested inside their parent container instead of flattening.
 */
export function getTopLevelCatalogEntries(
  programsMap: Map<string, ProgramRecord>,
  rootFilter: CanonicalRootKey | 'ALL' = 'ALL',
  nowMs: number = Date.now()
): TopLevelCatalogEntry[] {
  const allPublished = Array.from(programsMap.values()).filter((p) =>
    isProgramCatalogDiscoverable(p, programsMap)
  );

  // Identify canonical primary root documents if they exist in the map
  const primaryRootByKey = new Map<CanonicalRootKey, ProgramRecord>();
  for (const p of allPublished) {
    if (p.isPrimaryRoot && !p.parentProgramId) {
      const res = resolveProgramCanonicalRoot(p, programsMap);
      if (res.rootKey && !primaryRootByKey.has(res.rootKey)) {
        primaryRootByKey.set(res.rootKey, p);
      }
    }
  }

  let selected: ProgramRecord[] = [];

  if (rootFilter === 'ALL') {
    selected = allPublished.filter((p) => {
      const validParent = hasValidPublishedParent(p, programsMap);
      if (!validParent) return true;
      // If parent is one of the 4 primary roots AND user wants top-level overview,
      // check whether primary roots themselves are in the published catalog:
      // If primary roots exist as published docs, keep children nested under their parent
      // unless explicitly marked showAsStandalone.
      return p.showAsStandalone === true;
    });
  } else {
    const rootDoc = primaryRootByKey.get(rootFilter);
    const rootDirectChildren = rootDoc
      ? getPublishedDirectChildren(rootDoc.id, programsMap).filter((c) =>
          isProgramCatalogDiscoverable(c, programsMap)
        )
      : [];

    if (rootDoc && rootDirectChildren.length > 0) {
      const directIds = new Set(rootDirectChildren.map((c) => c.id));
      const extras = allPublished.filter((p) => {
        if (p.id === rootDoc.id || directIds.has(p.id)) return false;
        const res = resolveProgramCanonicalRoot(p, programsMap);
        if (res.rootKey !== rootFilter) return false;
        const validParent = hasValidPublishedParent(p, programsMap);
        return !validParent || p.showAsStandalone === true;
      });
      selected = [...rootDirectChildren, ...extras];
    } else {
      selected = allPublished.filter((p) => {
        const res = resolveProgramCanonicalRoot(p, programsMap);
        if (res.rootKey !== rootFilter) return false;
        const validParent = hasValidPublishedParent(p, programsMap);
        return !validParent || p.showAsStandalone === true;
      });
    }
  }

  // Sort: primary roots by canonical order if rootFilter === 'ALL', otherwise sortOrder / newest-first
  const sorted = [...selected].sort((a, b) => {
    if (a.isPrimaryRoot && b.isPrimaryRoot) {
      return (a.sortOrder ?? 99) - (b.sortOrder ?? 99);
    }
    if (a.isPrimaryRoot !== b.isPrimaryRoot) {
      return a.isPrimaryRoot ? -1 : 1;
    }
    const aHasChildren = getPublishedDirectChildren(a.id, programsMap).length > 0;
    const bHasChildren = getPublishedDirectChildren(b.id, programsMap).length > 0;
    if (aHasChildren !== bHasChildren) {
      return aHasChildren ? -1 : 1;
    }
    const aTime = parseProgramTimestampMs(a.publishedAt) ?? parseProgramTimestampMs(a.createdAt) ?? 0;
    const bTime = parseProgramTimestampMs(b.publishedAt) ?? parseProgramTimestampMs(b.createdAt) ?? 0;
    if (bTime !== aTime) return bTime - aTime;
    return (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
  });

  return sorted.map((program) => {
    const resolution = resolveProgramCanonicalRoot(program, programsMap);
    const directChildren = getPublishedDirectChildren(program.id, programsMap).filter((c) =>
      isProgramCatalogDiscoverable(c, programsMap)
    );
    const totalDescendantsCount = countPublishedDiscoverableDescendants(program.id, programsMap);
    const breadcrumbs = getProgramBreadcrumbs(program.id, programsMap);
    const isContainer = program.nodeType === 'CONTAINER' || directChildren.length > 0;
    return {
      program,
      rootKey: resolution.rootKey,
      rootTitle: resolution.rootKey ? CATALOG_ROOT_LABELS[resolution.rootKey] : 'Specialised Track',
      indicators: computeProgramIndicators(program, nowMs),
      directChildrenCount: directChildren.length,
      totalDescendantsCount,
      isContainer,
      breadcrumbPath: breadcrumbs.map((b) => b.title),
      descendantSearchText: collectDescendantSearchText(program.id, programsMap),
    };
  });
}


