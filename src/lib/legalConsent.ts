import { addDoc, collection } from 'firebase/firestore';
import { auth, db } from './firebase';
import { LEGAL_POLICY_VERSION } from './legalDocuments';

export const COOKIE_CONSENT_STORAGE_KEY = 'jbs_cookie_consent_v1';
export const COOKIE_CONSENT_UPDATED_EVENT = 'jaystarbliss:cookie-consent-updated';
export const COOKIE_PREFERENCES_OPEN_EVENT = 'jaystarbliss:open-cookie-preferences';

export type CookieCategory = 'necessary' | 'preferences' | 'analytics' | 'marketing';

export interface CookieConsentPreferences {
  version: string;
  decidedAt: string;
  necessary: true;
  preferences: boolean;
  analytics: boolean;
  marketing: boolean;
}

export const DEFAULT_COOKIE_PREFERENCES: CookieConsentPreferences = {
  version: LEGAL_POLICY_VERSION,
  decidedAt: '',
  necessary: true,
  preferences: false,
  analytics: false,
  marketing: false,
};

export const COOKIE_BANNER_SUPPRESSED_PREFIXES = [
  '/portal/student/exam/',
  '/portal/student/exams/',
  '/coding-lab/assessment',
];

export function isCookieBannerSuppressedRoute(pathname: string): boolean {
  const clean = String(pathname || '').trim().toLowerCase();
  return COOKIE_BANNER_SUPPRESSED_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function readCookieConsent(): CookieConsentPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.decidedAt || parsed.version !== LEGAL_POLICY_VERSION) return null;
    return {
      version: String(parsed.version),
      decidedAt: String(parsed.decidedAt),
      necessary: true,
      preferences: Boolean(parsed.preferences),
      analytics: Boolean(parsed.analytics),
      marketing: Boolean(parsed.marketing),
    };
  } catch {
    return null;
  }
}

export function writeCookieConsent(input: {
  preferences?: boolean;
  analytics: boolean;
  marketing: boolean;
  now?: Date;
}): CookieConsentPreferences {
  const prefs: CookieConsentPreferences = {
    version: LEGAL_POLICY_VERSION,
    decidedAt: (input.now || new Date()).toISOString(),
    necessary: true,
    preferences: Boolean(input.preferences),
    analytics: Boolean(input.analytics),
    marketing: Boolean(input.marketing),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }
  return prefs;
}

export function hasOptionalCookieConsent(
  prefs: CookieConsentPreferences | null | undefined,
  category: Exclude<CookieCategory, 'necessary'>
): boolean {
  if (!prefs || prefs.version !== LEGAL_POLICY_VERSION || !prefs.decidedAt) return false;
  return Boolean(prefs[category]);
}

function removePrefixedStorageKeys(storage: Storage | undefined, prefix: string): void {
  if (!storage) return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(prefix)) {
        toRemove.push(key);
      }
    }
    toRemove.forEach((key) => storage.removeItem(key));
  } catch {
    // Ignore restricted storage access
  }
}

/**
 * Enforces runtime cookie/storage gating so optional scripts and storage keys
 * remain inactive unless affirmatively consented to by the user.
 */
export function applyCookieConsentGating(prefs: CookieConsentPreferences | null | undefined): {
  necessary: true;
  preferences: boolean;
  analytics: boolean;
  marketing: boolean;
} {
  const effective = {
    necessary: true as const,
    preferences: hasOptionalCookieConsent(prefs, 'preferences'),
    analytics: hasOptionalCookieConsent(prefs, 'analytics'),
    marketing: hasOptionalCookieConsent(prefs, 'marketing'),
  };

  if (typeof window !== 'undefined') {
    const win = window as unknown as Record<string, unknown>;
    win.__jaystarCookieConsent = effective;

    if (!effective.preferences) {
      removePrefixedStorageKeys(window.localStorage, 'jbs_pref_opt_');
      removePrefixedStorageKeys(window.sessionStorage, 'jbs_pref_opt_');
    }
    if (!effective.analytics) {
      removePrefixedStorageKeys(window.localStorage, 'jbs_analytics_');
      removePrefixedStorageKeys(window.sessionStorage, 'jbs_analytics_');
    }
    if (!effective.marketing) {
      removePrefixedStorageKeys(window.localStorage, 'jbs_marketing_');
      removePrefixedStorageKeys(window.sessionStorage, 'jbs_marketing_');
    }

    try {
      window.dispatchEvent(
        new CustomEvent(COOKIE_CONSENT_UPDATED_EVENT, { detail: effective })
      );
    } catch {
      // Ignore event dispatch issues in restricted environments
    }
  }

  return effective;
}

export function openCookiePreferencesDialog(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(COOKIE_PREFERENCES_OPEN_EVENT));
  } catch {
    // Ignore event dispatch errors
  }
}

export type LegalConsentContext =
  | 'registration'
  | 'parent_enrollment'
  | 'school_partnership'
  | 'tutor_application'
  | 'contact_enquiry'
  | 'project_request'
  | 'newsletter'
  | 'cookie_preferences';

export interface LegalConsentInput {
  userId?: string | null;
  email?: string | null;
  userRole?: string | null;
  consentContext: LegalConsentContext;
  acceptedDocuments: string[];
  optionalConsents?: {
    marketingEmails?: boolean;
    studentMediaShowcase?: boolean;
    preferencesCookies?: boolean;
    analyticsCookies?: boolean;
    marketingCookies?: boolean;
  };
  guardianAuthorityAttested?: boolean;
  sourceRoute?: string;
}

export function buildLegalConsentPayload(input: LegalConsentInput, now: Date = new Date()) {
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const docs = Array.from(
    new Set(
      (input.acceptedDocuments || [])
        .map((d) => String(d || '').trim())
        .filter(Boolean)
    )
  );
  return {
    userId: input.userId || null,
    email: cleanEmail || null,
    userRole: String(input.userRole || 'visitor').trim().toLowerCase(),
    consentContext: input.consentContext,
    policyVersion: LEGAL_POLICY_VERSION,
    acceptedDocuments: docs.length > 0 ? docs : ['privacy_policy', 'terms_of_service'],
    optionalConsents: {
      marketingEmails: Boolean(input.optionalConsents?.marketingEmails),
      studentMediaShowcase: Boolean(input.optionalConsents?.studentMediaShowcase),
      preferencesCookies: Boolean(input.optionalConsents?.preferencesCookies),
      analyticsCookies: Boolean(input.optionalConsents?.analyticsCookies),
      marketingCookies: Boolean(input.optionalConsents?.marketingCookies),
    },
    guardianAuthorityAttested: Boolean(input.guardianAuthorityAttested),
    sourceRoute:
      input.sourceRoute ||
      (typeof window !== 'undefined' ? window.location.pathname : '/'),
    acceptedAt: now.toISOString(),
  };
}

async function postComplianceEndpoint<T = any>(
  body: Record<string, unknown>,
  idToken?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const response = await fetch('/.netlify/functions/compliance-center', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      String(payload?.error || payload?.message || `Request failed (${response.status}).`)
    );
  }
  return payload as T;
}

/**
 * Records an immutable, versioned legal consent audit log.
 * Uses Firestore directly when signed in (protected by strict append-only rules)
 * and falls back to the compliance serverless function for public form submissions.
 */
export async function recordLegalConsent(input: LegalConsentInput): Promise<{ recorded: boolean }> {
  const currentUser = auth.currentUser;
  const uid = input.userId || currentUser?.uid || null;
  const payload = buildLegalConsentPayload({
    ...input,
    userId: uid,
    email: input.email || currentUser?.email || null,
  });

  if (uid && currentUser && currentUser.uid === uid) {
    try {
      await addDoc(collection(db, 'legalConsentRecords'), payload);
      return { recorded: true };
    } catch {
      // Fall through to server endpoint
    }
  }

  try {
    const token = currentUser ? await currentUser.getIdToken().catch(() => null) : null;
    await postComplianceEndpoint({ action: 'record_consent', ...payload }, token);
    return { recorded: true };
  } catch {
    return { recorded: false };
  }
}

export function isValidEmailFormat(email: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) && clean.length <= 254;
}

export async function submitNewsletterSubscription(params: {
  email: string;
  marketingOptInAccepted: boolean;
  source?: string;
}): Promise<{
  ok: boolean;
  alreadySubscribed?: boolean;
  unsubscribeToken?: string;
  message: string;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!isValidEmailFormat(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!params.marketingOptInAccepted) {
    throw new Error('Please confirm that you would like to receive newsletter updates.');
  }
  return postComplianceEndpoint({
    action: 'newsletter_subscribe',
    email: cleanEmail,
    marketingOptInAccepted: true,
    policyVersion: LEGAL_POLICY_VERSION,
    source: params.source || 'footer_newsletter',
  });
}

export async function submitNewsletterUnsubscribe(params: {
  email?: string;
  token?: string;
}): Promise<{ ok: boolean; message: string }> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cleanToken = String(params.token || '').trim();
  if (!cleanToken && !isValidEmailFormat(cleanEmail)) {
    throw new Error('Please enter a valid email address or open your unsubscribe link.');
  }
  return postComplianceEndpoint({
    action: 'newsletter_unsubscribe',
    email: cleanEmail || undefined,
    token: cleanToken || undefined,
  });
}

export type PrivacyRequestType =
  | 'ACCESS'
  | 'RECTIFICATION'
  | 'ERASURE'
  | 'OBJECTION'
  | 'PORTABILITY'
  | 'WITHDRAW_CONSENT'
  | 'COMPLAINT';

export async function submitPrivacyRequest(params: {
  requestType: PrivacyRequestType;
  requesterName: string;
  requesterEmail: string;
  requesterRole: string;
  studentOrAccountRef?: string;
  details: string;
}): Promise<{
  ok: boolean;
  referenceCode: string;
  submittedAt: string;
  message: string;
}> {
  const name = params.requesterName.trim();
  const email = params.requesterEmail.trim().toLowerCase();
  const details = params.details.trim();
  if (name.length < 2) throw new Error('Please enter your full name.');
  if (!isValidEmailFormat(email)) throw new Error('Please enter a valid email address.');
  if (details.length < 15) {
    throw new Error('Please provide enough detail (at least 15 characters) so our privacy desk can help you.');
  }

  const currentUser = auth.currentUser;
  const token = currentUser ? await currentUser.getIdToken().catch(() => null) : null;

  try {
    return await postComplianceEndpoint(
      {
        action: 'privacy_request',
        requestType: params.requestType,
        requesterName: name,
        requesterEmail: email,
        requesterRole: params.requesterRole,
        studentOrAccountRef: String(params.studentOrAccountRef || '').trim() || null,
        details,
        policyVersion: LEGAL_POLICY_VERSION,
      },
      token
    );
  } catch (err) {
    // Authenticated fallback directly to Firestore if local preview does not proxy Netlify functions
    if (currentUser) {
      const refCode = `JBS-DSR-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const submittedAt = new Date().toISOString();
      await addDoc(collection(db, 'privacyRequests'), {
        referenceCode: refCode,
        requestType: params.requestType,
        requesterName: name,
        requesterEmail: email,
        requesterRole: params.requesterRole,
        studentOrAccountRef: String(params.studentOrAccountRef || '').trim() || null,
        details,
        status: 'RECEIVED',
        policyVersion: LEGAL_POLICY_VERSION,
        userId: currentUser.uid,
        submittedAt,
      });
      return {
        ok: true,
        referenceCode: refCode,
        submittedAt,
        message: 'Your data privacy request has been received by Jaystarbliss Studios.',
      };
    }
    throw err;
  }
}
