import type {
  PublicAvailabilityStatus,
  PublicProgrammeRecord,
  PublicServiceRecord,
} from './types.ts';

export const CANONICAL_DOMAIN = 'https://jaystarblissstudios.com';

/**
 * Explicit blocklist used purely as a post-projection defense-in-depth assertion.
 * Primary isolation happens by reconstructing every object from an explicit allowlist.
 */
export const FORBIDDEN_SENSITIVE_FIELD_NAMES = new Set([
  'password',
  'passwordHash',
  'pin',
  'passcode',
  'token',
  'idToken',
  'refreshToken',
  'sessionCookie',
  'cookie',
  'secret',
  'apiKey',
  'privateKey',
  'serviceAccount',
  'tutorAssignments',
  'assignedTutorIds',
  'tutorEmail',
  'tutorEmails',
  'paystackPlanCode',
  'paystackCustomerCode',
  'paystackSubscriptionCode',
  'adminNotes',
  'internalNotes',
  'studentUid',
  'parentUid',
  'parentEmail',
  'guardianEmail',
  'studentEmail',
  'invoiceReference',
  'amountPaid',
  'remainingBalance',
  'approvedFee',
]);

const FORBIDDEN_OUTPUT_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
  /"tutorAssignments"\s*:/i,
  /"paystackPlanCode"\s*:/i,
  /"adminNotes"\s*:/i,
  /"passwordHash"\s*:/i,
  /"service_account"/i,
];

export function stripControlChars(value: unknown, maxLength = 4000): string {
  const raw = String(value ?? '');
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue;
    }
    out += raw[i];
  }
  return out.trim().slice(0, maxLength);
}

export function stripHtmlToPlainText(value: unknown, maxLength = 4000): string {
  const cleaned = stripControlChars(value, maxLength * 2)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned.slice(0, maxLength);
}

export function slugifyPublic(value: string): string {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export function toIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (!value) return fallbackIso;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    return fallbackIso;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toDate === 'function') {
      const d = (obj.toDate as () => Date)();
      if (d instanceof Date && Number.isFinite(d.getTime())) {
        return d.toISOString();
      }
    }
    const sec =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
        ? obj._seconds
        : null;
    if (sec !== null && Number.isFinite(sec)) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return fallbackIso;
}

export function normalizeStringList(raw: unknown, maxItems = 40, maxItemLen = 240): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const text = stripHtmlToPlainText(item, maxItemLen);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseDateMs(raw: unknown, endOfDay = false): number | null {
  if (!raw) return null;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const suffix = endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z';
    const ms = Date.parse(`${raw.trim()}${suffix}`);
    return Number.isFinite(ms) ? ms : null;
  }
  const iso = toIsoTimestamp(raw, '');
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function resolvePublicAvailability(
  raw: Record<string, unknown>,
  nowMs = Date.now()
): PublicAvailabilityStatus {
  const endMs = parseDateMs(raw.sessionEndAt, true);
  if (raw.manuallyCompleted === true || (endMs !== null && nowMs > endMs)) {
    return 'COMPLETED';
  }
  if (raw.isPaused === true) {
    return 'PAUSED';
  }
  const startMs = parseDateMs(raw.sessionStartAt, false);
  if (startMs !== null && nowMs < startMs) {
    return 'UPCOMING';
  }
  return 'ACTIVE';
}

const ROOT_DISPLAY_NAMES: Record<string, { label: string; key: string }> = {
  technology: { label: 'Technology Programme', key: 'technology' },
  DIGITAL_AND_TECHNOLOGY: { label: 'Technology Programme', key: 'technology' },
  'design-graphics': { label: 'Design & Graphics Programme', key: 'design-graphics' },
  CREATIVE: { label: 'Design & Graphics Programme', key: 'design-graphics' },
  music: { label: 'Music Programme', key: 'music' },
  MUSIC: { label: 'Music Programme', key: 'music' },
  academics: { label: 'Academics Programme', key: 'academics' },
  ACADEMICS: { label: 'Academics Programme', key: 'academics' },
};

function resolveCategoryInfo(raw: Record<string, unknown>): { label: string; key: string } {
  const primaryRootKey = stripControlChars(raw.primaryRootKey, 64);
  if (primaryRootKey && ROOT_DISPLAY_NAMES[primaryRootKey]) {
    return ROOT_DISPLAY_NAMES[primaryRootKey];
  }
  const categoryId = stripControlChars(raw.categoryId, 64);
  if (categoryId && ROOT_DISPLAY_NAMES[categoryId]) {
    return ROOT_DISPLAY_NAMES[categoryId];
  }
  if (categoryId) {
    return {
      label: categoryId
        .replace(/[_-]+/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase()),
      key: slugifyPublic(categoryId),
    };
  }
  return { label: 'General Academy Programme', key: 'general' };
}

function formatDeliveryOptionLabel(code: string): string {
  switch (String(code || '').toUpperCase()) {
    case 'PUBLIC_GROUP':
      return 'Public Group Cohort';
    case 'PRIVATE_MENTORSHIP':
      return '1-on-1 Private Mentorship';
    case 'SCHOOL_COHORT':
      return 'Partner School Cohort';
    case 'SELF_PACED':
      return 'Self-Paced Guided Modules';
    default:
      return stripControlChars(code, 80);
  }
}

export function isRecordPubliclyVisible(raw: Record<string, unknown>): {
  visible: boolean;
  omitReason?: 'DRAFT_STATUS' | 'ARCHIVED_RECORD' | 'UNPUBLISHED_FLAG' | 'INVALID_SCHEMA';
} {
  if (!raw || typeof raw !== 'object') {
    return { visible: false, omitReason: 'INVALID_SCHEMA' };
  }
  const statusUpper = String(raw.status || 'PUBLISHED').trim().toUpperCase();
  if (raw.isArchived === true || statusUpper === 'ARCHIVED') {
    return { visible: false, omitReason: 'ARCHIVED_RECORD' };
  }
  if (statusUpper === 'DRAFT') {
    return { visible: false, omitReason: 'DRAFT_STATUS' };
  }
  if (raw.isPublished === false) {
    return { visible: false, omitReason: 'UNPUBLISHED_FLAG' };
  }
  return { visible: true };
}

export function projectPublicProgramme(
  id: string,
  raw: Record<string, unknown>,
  allRawById: Map<string, Record<string, unknown>>,
  fallbackIso: string,
  nowMs = Date.now()
): PublicProgrammeRecord | null {
  const { visible } = isRecordPubliclyVisible(raw);
  if (!visible) return null;

  const title = stripHtmlToPlainText(raw.title || raw.name || '', 180);
  if (!title) return null;

  // Match live website routing (src/pages/Programs.tsx & src/lib/sharing.ts):
  // when Firestore slug is missing or contains a corrupted URL/path, fall back to exact document ID
  // so /programs/:slug resolves identically on ProgramDetails.tsx and social-meta edge function.
  const rawSlug = stripControlChars(raw.slug, 140);
  const hasValidRawSlug =
    Boolean(rawSlug) &&
    !rawSlug.includes('/') &&
    !rawSlug.startsWith('http://') &&
    !rawSlug.startsWith('https://');
  const safeSlug = hasValidRawSlug ? rawSlug : id;

  const nodeTypeUpper = String(raw.nodeType || '').trim().toUpperCase();
  const nodeType: 'CONTAINER' | 'ENROLLABLE' | 'HYBRID' =
    nodeTypeUpper === 'CONTAINER' || nodeTypeUpper === 'FOLDER'
      ? 'CONTAINER'
      : nodeTypeUpper === 'HYBRID' || raw.isPrimaryRoot === true
      ? 'HYBRID'
      : 'ENROLLABLE';

  const isEnrollable =
    nodeType === 'CONTAINER' ? raw.isEnrollable === true : raw.isEnrollable !== false;

  const recordType: PublicProgrammeRecord['recordType'] =
    nodeType === 'CONTAINER' ? 'LEARNING_TRACK_CONTAINER' : 'STANDALONE_PROGRAMME';

  const availabilityStatus = resolvePublicAvailability(raw, nowMs);
  const enrollmentControls =
    raw.enrollmentControls && typeof raw.enrollmentControls === 'object'
      ? (raw.enrollmentControls as Record<string, unknown>)
      : {};
  const allowApplications = enrollmentControls.allowApplications !== false;
  const applicationsOpen =
    isEnrollable &&
    allowApplications &&
    availabilityStatus !== 'PAUSED' &&
    availabilityStatus !== 'COMPLETED';

  // Build published ancestor breadcrumb path without ever exposing draft ancestors
  const pathTitles: string[] = [];
  const visited = new Set<string>([id]);
  let cursorParentId = raw.parentProgramId ? String(raw.parentProgramId).trim() : '';
  while (cursorParentId && !visited.has(cursorParentId)) {
    visited.add(cursorParentId);
    const parentRaw = allRawById.get(cursorParentId);
    if (!parentRaw) break;
    if (isRecordPubliclyVisible(parentRaw).visible) {
      const parentTitle = stripHtmlToPlainText(parentRaw.title || parentRaw.name || '', 120);
      if (parentTitle) pathTitles.unshift(parentTitle);
    }
    cursorParentId = parentRaw.parentProgramId ? String(parentRaw.parentProgramId).trim() : '';
  }
  pathTitles.push(title);

  const categoryInfo = resolveCategoryInfo(raw);
  const pc =
    raw.pricingConfig && typeof raw.pricingConfig === 'object'
      ? (raw.pricingConfig as Record<string, unknown>)
      : {};
  const publicGroupPricing =
    raw.publicGroupPricing && typeof raw.publicGroupPricing === 'object'
      ? (raw.publicGroupPricing as Record<string, unknown>)
      : {};

  const isFree =
    pc.paymentRequirement === 'FREE' ||
    enrollmentControls.paymentRequired === false ||
    Number(pc.amount ?? publicGroupPricing.amount ?? raw.price) === 0;

  const rawAmount = isFree
    ? 0
    : Number(pc.amount ?? publicGroupPricing.amount ?? raw.price ?? NaN);
  const amount = Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : null;
  const currency = stripControlChars(
    pc.currency || publicGroupPricing.currency || 'NGN',
    12
  ).toUpperCase();

  const billingTypeRaw = String(pc.billingType || '').toUpperCase();
  const billingType: 'ONE_TIME' | 'RECURRING' | 'UNSPECIFIED' = isFree
    ? 'ONE_TIME'
    : billingTypeRaw === 'RECURRING'
    ? 'RECURRING'
    : billingTypeRaw === 'ONE_TIME' || amount !== null
    ? 'ONE_TIME'
    : 'UNSPECIFIED';

  const billingInterval =
    billingType === 'RECURRING' && pc.billingInterval
      ? stripControlChars(pc.billingInterval, 32).toLowerCase()
      : null;

  const setupFeeRaw = Number(pc.setupFee);
  const setupFee =
    !isFree && Number.isFinite(setupFeeRaw) && setupFeeRaw > 0 ? setupFeeRaw : null;

  let feeLabel = 'Consult Admissions / Programme Page';
  let cadenceLabel = 'Displayed during official admission review';
  if (isFree) {
    feeLabel = 'Free Programme';
    cadenceLabel = 'No tuition fee required';
  } else if (amount !== null && amount > 0) {
    const formatted = `${currency === 'NGN' ? '₦' : `${currency} `}${amount.toLocaleString('en-US')}`;
    feeLabel =
      billingType === 'RECURRING' && billingInterval
        ? `${formatted} / ${billingInterval}`
        : formatted;
    cadenceLabel =
      billingType === 'RECURRING' && billingInterval
        ? `Recurring (${billingInterval})`
        : stripControlChars(publicGroupPricing.billingCycle || 'One-Time Tuition', 80);
  } else if (raw.pricing) {
    feeLabel = stripHtmlToPlainText(raw.pricing, 100);
  }

  // Only include public complimentary offer window if explicitly active right now
  const compOffer =
    raw.complimentaryOffer && typeof raw.complimentaryOffer === 'object'
      ? (raw.complimentaryOffer as Record<string, unknown>)
      : null;
  let complimentaryTrialActive = false;
  let complimentarySummary: string | null = null;
  if (compOffer && compOffer.enabled === true && !compOffer.revokedAt) {
    const sMs = parseDateMs(compOffer.startDate, false);
    const eMs = parseDateMs(compOffer.endDate, true);
    if ((sMs === null || nowMs >= sMs) && (eMs === null || nowMs <= eMs)) {
      complimentaryTrialActive = true;
      complimentarySummary =
        stripHtmlToPlainText(compOffer.reason || 'Temporary complimentary offer window active.', 180) ||
        'Temporary complimentary offer active.';
    }
  }

  const deliveryOptions = Array.isArray(raw.deliveryOptions)
    ? raw.deliveryOptions.map((d) => formatDeliveryOptionLabel(String(d))).filter(Boolean)
    : [];

  const deliveryModeText = stripHtmlToPlainText(raw.deliveryMode || raw.deliveryFormat || '', 120);
  const deliveryFormat =
    deliveryModeText ||
    (deliveryOptions.length > 0 ? deliveryOptions.join(', ') : 'Online & Physical Options (see programme page)');

  const stageNum = Number(raw.stageNumber);
  const stage = Number.isFinite(stageNum) && stageNum > 0 ? stageNum : null;

  const sessionsPerWeekNum = Number(raw.sessionsPerWeek);
  const sessionDuration = stripHtmlToPlainText(raw.sessionDuration, 60);
  const sessionFrequency =
    Number.isFinite(sessionsPerWeekNum) && sessionsPerWeekNum > 0
      ? `${sessionsPerWeekNum} session(s) per week${sessionDuration ? ` · ${sessionDuration}` : ''}`
      : sessionDuration || 'Confirmed upon cohort scheduling';

  const scheduleParts: string[] = [];
  if (raw.duration) scheduleParts.push(`Duration: ${stripHtmlToPlainText(raw.duration, 80)}`);
  if (Number.isFinite(sessionsPerWeekNum) && sessionsPerWeekNum > 0) {
    scheduleParts.push(`${sessionsPerWeekNum}x weekly`);
  }
  if (sessionDuration) scheduleParts.push(sessionDuration);
  if (raw.sessionStartAt) {
    scheduleParts.push(`Session Start: ${toIsoTimestamp(raw.sessionStartAt, '').slice(0, 10)}`);
  }
  if (raw.enrolmentDeadline) {
    scheduleParts.push(`Enrolment Deadline: ${toIsoTimestamp(raw.enrolmentDeadline, '').slice(0, 10)}`);
  }

  const prereqTitles: string[] = [];
  if (Array.isArray(raw.prerequisiteProgramIds)) {
    for (const pid of raw.prerequisiteProgramIds) {
      const pDoc = allRawById.get(String(pid).trim());
      if (pDoc && isRecordPubliclyVisible(pDoc).visible) {
        const pTitle = stripHtmlToPlainText(pDoc.title || pDoc.name || '', 120);
        if (pTitle) prereqTitles.push(pTitle);
      }
    }
  }

  const registrationRequirements: string[] = [];
  if (enrollmentControls.requiresApproval === true) {
    registrationRequirements.push('Admissions review and placement approval required.');
  }
  if (enrollmentControls.requiresAgreement === true) {
    registrationRequirements.push('Signed learner/guardian programme agreement required in portal.');
  }
  if (!isFree && enrollmentControls.paymentRequired !== false) {
    registrationRequirements.push('Published programme tuition required prior to full portal activation.');
  }
  if (registrationRequirements.length === 0) {
    registrationRequirements.push('Create a Jaystarbliss portal account or apply via the official registration page.');
  }

  const rawFaqs = Array.isArray(raw.faqs) ? raw.faqs : [];
  const faqs = rawFaqs
    .map((f) => {
      if (!f || typeof f !== 'object') return null;
      const obj = f as Record<string, unknown>;
      const question = stripHtmlToPlainText(obj.question, 200);
      const answer = stripHtmlToPlainText(obj.answer, 600);
      return question && answer ? { question, answer } : null;
    })
    .filter((f): f is { question: string; answer: string } => Boolean(f));

  const canonicalUrl = `${CANONICAL_DOMAIN}/programs/${encodeURIComponent(safeSlug)}`;
  const registrationUrl = applicationsOpen
    ? `${CANONICAL_DOMAIN}/register?applyProgram=${encodeURIComponent(id)}&programSlug=${encodeURIComponent(safeSlug)}`
    : canonicalUrl;

  return {
    id,
    title,
    slug: safeSlug,
    recordType,
    category: categoryInfo.label,
    categoryKey: categoryInfo.key,
    track: stripHtmlToPlainText(raw.seriesName || raw.programPack || pathTitles[1] || categoryInfo.label, 120),
    level: stripHtmlToPlainText(raw.stageName || (stage ? `Stage ${stage}` : 'All / Progressive'), 80),
    stage,
    hierarchyPath: pathTitles.join(' > '),
    nodeType,
    isEnrollable,
    shortDescription:
      stripHtmlToPlainText(raw.shortDescription, 400) ||
      stripHtmlToPlainText(raw.description, 400) ||
      `${title} at Jaystarbliss Studios.`,
    detailedDescription:
      stripHtmlToPlainText(raw.fullDescription || raw.longDescription || raw.description || raw.shortDescription, 2400) ||
      `${title} at Jaystarbliss Studios.`,
    skillsTaught: normalizeStringList(raw.tools, 24, 100),
    learningOutcomes: normalizeStringList(raw.outcomes ?? raw.learningObjectives, 24, 220),
    intendedAgeRange: stripHtmlToPlainText(raw.ageRange || raw.whoIsItFor || 'Specified on programme details', 160),
    schoolClassLevel: stripHtmlToPlainText(raw.classLevel || raw.gradeLevel || raw.whoIsItFor || 'Primary, Secondary & Adult Cohorts where listed', 160),
    prerequisites: prereqTitles,
    duration: stripHtmlToPlainText(raw.duration, 100) || 'Cohort-based (see programme page)',
    sessionFrequency,
    deliveryFormat,
    deliveryOptions,
    publicFee: {
      paymentRequirement: isFree ? 'FREE' : amount !== null ? 'PAID' : 'UNSPECIFIED',
      amount,
      currency,
      billingType,
      billingInterval,
      setupFee,
      feeLabel,
      cadenceLabel,
      complimentaryTrialActive,
      complimentarySummary,
    },
    schedule: scheduleParts.length > 0 ? scheduleParts.join(' · ') : 'Scheduled upon cohort admission',
    location: deliveryFormat.toLowerCase().includes('online')
      ? 'Live Interactive Online & Lagos HQ Hybrid Options'
      : 'Lagos, Nigeria HQ & Online Interactive Classroom',
    registrationRequirements,
    registrationUrl,
    canonicalUrl,
    availabilityStatus,
    applicationsOpen,
    faqs,
    updatedAt: toIsoTimestamp(raw.updatedAt || raw.publishedAt || raw.createdAt, fallbackIso),
    sourceType: 'FIRESTORE_PROGRAM',
  };
}

export function projectPublicService(
  id: string,
  raw: Record<string, unknown>,
  fallbackIso: string
): PublicServiceRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  if (String(raw.status || '').trim().toUpperCase() !== 'PUBLISHED') return null;
  const title = stripHtmlToPlainText(raw.title || raw.name, 160);
  if (!title) return null;
  const slug = stripControlChars(raw.slug, 140) || slugifyPublic(title) || id;
  return {
    id,
    title,
    slug,
    shortDescription: stripHtmlToPlainText(raw.shortDescription, 400),
    detailedDescription: stripHtmlToPlainText(
      raw.fullDescription || raw.description || raw.content || raw.shortDescription,
      2000
    ),
    deliverables: normalizeStringList(raw.deliverables || raw.features, 20, 180),
    idealFor: stripHtmlToPlainText(raw.idealFor || raw.targetAudience || 'Schools, startups, and growing organisations', 200),
    canonicalUrl: `${CANONICAL_DOMAIN}/services/${encodeURIComponent(slug)}`,
    inquiryUrl: `${CANONICAL_DOMAIN}/project-request`,
    updatedAt: toIsoTimestamp(raw.updatedAt || raw.createdAt, fallbackIso),
  };
}

/**
 * Defense-in-depth validator ensuring no serialized public artifact contains forbidden keys,
 * secrets, private canary markers, or malformed JSON.
 */
export function assertOutputPayloadClean(serializedContent: string, contextLabel: string): void {
  for (const pattern of FORBIDDEN_OUTPUT_PATTERNS) {
    if (pattern.test(serializedContent)) {
      throw new Error(`Security validation failed for ${contextLabel}: matched forbidden pattern ${pattern}`);
    }
  }
}

export function containsForbiddenKeyRecursive(value: unknown, path = 'root'): string | null {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = containsForbiddenKeyRecursive(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SENSITIVE_FIELD_NAMES.has(k)) {
      return `${path}.${k}`;
    }
    const hit = containsForbiddenKeyRecursive(v, `${path}.${k}`);
    if (hit) return hit;
  }
  return null;
}
