import {
  buildLoginReturnUrl,
  buildPortalProgramExplorePath,
  buildRegisterProgramUrl,
  savePortalReturnDestination,
} from './sharing';

export type SchoolOnboardingFocus = 'learners' | 'staff' | 'both';
export type SignInAccountRole = 'student' | 'parent' | 'staff';

export interface PendingProgrammeSelection {
  programId: string;
  programSlug: string;
  title: string;
  category?: string;
  selectedAt: string;
  onboardingFocus?: SchoolOnboardingFocus;
}

const STORAGE_KEY = 'jaystar_pending_programme_selection_v1';
const TTL_MS = 24 * 60 * 60 * 1000;

function sanitizeShortString(value: unknown, maxLen = 140): string {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Persists ONLY non-authoritative programme reference identifiers (never fees, prices, or permissions).
 * Downstream enrolment, billing, and school onboarding flows MUST re-fetch authoritative pricing
 * and eligibility directly from Firestore/backend records.
 */
export function buildSafeProgrammeSelection(input: {
  programId: string;
  programSlug?: string;
  title: string;
  category?: string;
  onboardingFocus?: SchoolOnboardingFocus;
  nowIso?: string;
}): PendingProgrammeSelection | null {
  const programId = sanitizeShortString(input.programId, 120);
  const title = sanitizeShortString(input.title, 180);
  if (!programId || !title) return null;

  const programSlug = sanitizeShortString(input.programSlug || programId, 140);
  const category = sanitizeShortString(input.category || '', 80) || undefined;
  const focus =
    input.onboardingFocus === 'learners' ||
    input.onboardingFocus === 'staff' ||
    input.onboardingFocus === 'both'
      ? input.onboardingFocus
      : undefined;

  return {
    programId,
    programSlug,
    title,
    ...(category ? { category } : {}),
    ...(focus ? { onboardingFocus: focus } : {}),
    selectedAt: input.nowIso || new Date().toISOString(),
  };
}

export function savePendingProgrammeSelection(
  input: Parameters<typeof buildSafeProgrammeSelection>[0],
  storage?: Pick<Storage, 'setItem'>
): PendingProgrammeSelection | null {
  const safe = buildSafeProgrammeSelection(input);
  if (!safe) return null;
  const serialized = JSON.stringify(safe);
  try {
    if (storage) {
      storage.setItem(STORAGE_KEY, serialized);
    } else if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(STORAGE_KEY, serialized);
      window.localStorage.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    // ignore storage quota errors
  }
  return safe;
}

export function readPendingProgrammeSelection(
  storage?: Pick<Storage, 'getItem' | 'removeItem'>,
  nowMs = Date.now()
): PendingProgrammeSelection | null {
  let raw: string | null = null;
  try {
    if (storage) {
      raw = storage.getItem(STORAGE_KEY);
    } else if (typeof window !== 'undefined') {
      raw =
        window.sessionStorage.getItem(STORAGE_KEY) ||
        window.localStorage.getItem(STORAGE_KEY);
    }
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const selectedMs = new Date(parsed.selectedAt || 0).getTime();
    if (!Number.isFinite(selectedMs) || nowMs - selectedMs > TTL_MS) {
      clearPendingProgrammeSelection(storage);
      return null;
    }
    return buildSafeProgrammeSelection({
      programId: parsed.programId,
      programSlug: parsed.programSlug,
      title: parsed.title,
      category: parsed.category,
      onboardingFocus: parsed.onboardingFocus,
      nowIso: parsed.selectedAt,
    });
  } catch {
    return null;
  }
}

export function clearPendingProgrammeSelection(
  storage?: Pick<Storage, 'removeItem'>
): void {
  try {
    if (storage) {
      storage.removeItem(STORAGE_KEY);
    } else if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function buildAccountSelectionPathwayUrls(
  selection: Pick<PendingProgrammeSelection, 'programId' | 'programSlug'>,
  options?: {
    schoolOnboardingFocus?: SchoolOnboardingFocus;
    signInRole?: SignInAccountRole;
  }
) {
  const studentReturnTo = buildPortalProgramExplorePath({
    role: 'student',
    programId: selection.programId,
    programSlug: selection.programSlug,
  });
  const parentReturnTo = buildPortalProgramExplorePath({
    role: 'parent',
    programId: selection.programId,
    programSlug: selection.programSlug,
  });
  const signInRole: SignInAccountRole = options?.signInRole || 'student';
  const signInReturnTo =
    signInRole === 'parent'
      ? parentReturnTo
      : signInRole === 'staff'
        ? '/portal/staff'
        : studentReturnTo;
  const focus = options?.schoolOnboardingFocus || 'both';

  const existingSchoolParams = new URLSearchParams();
  existingSchoolParams.set('role', 'school');
  existingSchoolParams.set('programId', selection.programId);
  existingSchoolParams.set('programSlug', selection.programSlug);
  existingSchoolParams.set('returnTo', '/portal/school/students');

  const newSchoolParams = new URLSearchParams();
  newSchoolParams.set('programId', selection.programId);
  newSchoolParams.set('programSlug', selection.programSlug);
  newSchoolParams.set('onboardingFocus', focus);

  const tutorParams = new URLSearchParams();
  tutorParams.set('mode', 'tutor');
  tutorParams.set('programId', selection.programId);
  tutorParams.set('programSlug', selection.programSlug);

  const baseExistingLoginUrl = buildLoginReturnUrl({
    returnTo: signInReturnTo,
    programId: selection.programId,
    programSlug: selection.programSlug,
    applyProgram: selection.programId,
  });
  const loginSeparator = baseExistingLoginUrl.includes('?') ? '&' : '?';

  return {
    studentReturnTo,
    parentReturnTo,
    signInReturnTo,
    existingAccountLogin: `${baseExistingLoginUrl}${loginSeparator}role=${encodeURIComponent(signInRole)}`,
    newIndividualStudent: buildRegisterProgramUrl({
      mode: 'student',
      programId: selection.programId,
      programSlug: selection.programSlug,
      applyProgram: selection.programId,
      returnTo: studentReturnTo,
    }),
    newParentAccount: buildRegisterProgramUrl({
      mode: 'parent',
      programId: selection.programId,
      programSlug: selection.programSlug,
      applyProgram: selection.programId,
      returnTo: parentReturnTo,
    }),
    existingSchoolLogin: `/portal?${existingSchoolParams.toString()}`,
    newSchoolRegistration: `/school-partnership?${newSchoolParams.toString()}`,
    newSchoolStaffTutor: `/register?${tutorParams.toString()}`,
  };
}

export function preparePathwayRedirect(
  selection: Parameters<typeof buildSafeProgrammeSelection>[0],
  returnTo?: string
): PendingProgrammeSelection | null {
  const saved = savePendingProgrammeSelection(selection);
  if (returnTo) {
    savePortalReturnDestination(returnTo);
  }
  return saved;
}
