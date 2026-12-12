import { auth } from './firebase';
import {
  evaluateCodingLabLaunchEligibility,
  evaluateEdClubAccess,
  type CodingLabLaunchEligibilityResult,
  type EdClubAccessDecision,
  type PortalEntitlementResult,
} from '../../api/_lib/subscription-core';
import { evaluatePortalEntitlementFromFirestore } from './subscriptionEntitlementFallback';
import { isMasqueradingActive } from '../utils/impersonation';
import { invalidatePortalCacheByTag, setPortalCache } from './portalDataCache';

export type AuthoritativeEntitlementResolution =
  | {
      status: 'ok';
      source: 'server' | 'client_fallback';
      entitlement: PortalEntitlementResult;
    }
  | {
      status: 'unauthenticated';
      source: 'none';
      entitlement: null;
    }
  | {
      status: 'error';
      source: 'server';
      entitlement: null;
      reasonCode: string;
      message: string;
    };

export function buildEntitlementSnapshotFingerprint(
  entitlement: PortalEntitlementResult | null | undefined
): string {
  if (!entitlement) return 'none';
  const caps = entitlement.effectiveCapabilities;
  return JSON.stringify({
    accountId: entitlement.accountId || '',
    role: entitlement.role || '',
    status: entitlement.status || '',
    isLocked: Boolean(entitlement.isLocked),
    isManuallyLocked: Boolean(entitlement.isManuallyLocked),
    hasNonPaymentRestriction: Boolean(entitlement.hasNonPaymentRestriction),
    basicHistoricalOnlyMode: Boolean(
      entitlement.basicHistoricalOnlyMode || caps?.basicHistoricalOnlyMode
    ),
    hasActiveProgrammes: Boolean(caps?.hasActiveProgrammes),
    hasCodingLab: Boolean(caps?.hasCodingLab),
    codingLabSource: caps?.codingLabAccess?.source || '',
    hasEdclub: Boolean(caps?.hasEdclub),
    hasResources: Boolean(caps?.hasResources),
    hasAssessments: Boolean(caps?.hasAssessments),
    hasLiveClasses: Boolean(caps?.hasLiveClasses),
    activeProgrammeIds: Array.isArray(caps?.activeProgrammeIds)
      ? [...caps.activeProgrammeIds].sort()
      : [],
  });
}

function withDiagnosticsSource(
  entitlement: PortalEntitlementResult,
  source: 'server' | 'client_fallback'
): PortalEntitlementResult {
  const existing = entitlement.diagnostics;
  return {
    ...entitlement,
    diagnostics: {
      resolutionSource: source,
      studentDocFound: existing?.studentDocFound ?? Boolean(entitlement.accountId),
      matchedProgrammeIds:
        existing?.matchedProgrammeIds ||
        entitlement.effectiveCapabilities?.activeProgrammeIds ||
        [],
      reasonCodes: existing?.reasonCodes || [],
      codingLabReasonCode:
        existing?.codingLabReasonCode ||
        entitlement.effectiveCapabilities?.codingLabAccess?.source,
      edClubReasonCode:
        existing?.edClubReasonCode ||
        (entitlement.effectiveCapabilities?.hasEdclub
          ? 'EDCLUB_ENTITLED'
          : 'EDCLUB_NOT_ENTITLED'),
    },
  };
}

/**
 * Single authoritative client resolver for user portal entitlements.
 *
 * Order of precedence:
 * 1. Masquerading admin view -> evaluates target account cleanly from Firestore (`client_fallback`).
 * 2. Production / serverless runtime -> calls `/api/subscription-status` with Firebase Bearer token.
 * 3. Controlled preview fallback -> invokes `evaluatePortalEntitlementFromFirestore` ONLY when
 *    `/api/subscription-status` explicitly indicates preview fallback (`{ fallback: true }`) or the
 *    serverless route is not mounted (404 / Vite dev transport).
 *
 * Authentication errors (`401`) or unexpected server verification errors are returned as explicit
 * `{ status: 'error' }` states rather than silently masking restrictions or falling open.
 */
export async function resolveAuthoritativePortalEntitlement(
  roleHint: string = 'student'
): Promise<AuthoritativeEntitlementResolution> {
  const normalizedRole = String(roleHint || 'student').toLowerCase();

  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady().catch(() => undefined);
    }
  } catch {
    // Continue to currentUser check
  }

  const user = auth.currentUser;
  const masquerading = isMasqueradingActive();

  if (!user && !masquerading) {
    return {
      status: 'unauthenticated',
      source: 'none',
      entitlement: null,
    };
  }

  const runControlledFallback = async (): Promise<AuthoritativeEntitlementResolution> => {
    try {
      const fallbackResult = await evaluatePortalEntitlementFromFirestore(normalizedRole);
      if (!fallbackResult) {
        return {
          status: 'error',
          source: 'server',
          entitlement: null,
          reasonCode: 'ENTITLEMENT_UNAVAILABLE',
          message:
            'We could not verify your portal entitlement right now. Please try again shortly.',
        };
      }
      const enriched = withDiagnosticsSource(fallbackResult, 'client_fallback');
      if (!masquerading && ['school', 'student', 'parent'].includes(normalizedRole)) {
        setPortalCache('entitlement', enriched, {
          roleHint: normalizedRole,
          sessionOnly: true,
        });
      }
      return {
        status: 'ok',
        source: 'client_fallback',
        entitlement: enriched,
      };
    } catch (err) {
      return {
        status: 'error',
        source: 'server',
        entitlement: null,
        reasonCode: 'VERIFICATION_FAILED',
        message:
          err instanceof Error && err.message
            ? err.message
            : 'Unable to verify your subscription or programme entitlement right now.',
      };
    }
  };

  if (masquerading || !user) {
    return runControlledFallback();
  }

  const fetchServerEndpoint = async (forceRefreshToken: boolean) => {
    const token = await user.getIdToken(forceRefreshToken);
    const response = await fetch('/api/subscription-status', {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-cache',
      },
    });
    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.toLowerCase().includes('application/json');
    const payload = isJson ? await response.json().catch(() => null) : null;
    return { response, isJson, payload };
  };

  try {
    let { response, isJson, payload } = await fetchServerEndpoint(false);

    // Retry once on expired ID token before reporting error
    if (response.status === 401) {
      ({ response, isJson, payload } = await fetchServerEndpoint(true));
    }

    if ((response.ok || response.status === 423) && payload?.entitlement) {
      const enriched = withDiagnosticsSource(
        payload.entitlement as PortalEntitlementResult,
        'server'
      );
      if (['school', 'student', 'parent'].includes(normalizedRole)) {
        setPortalCache('entitlement', enriched, {
          roleHint: normalizedRole,
          sessionOnly: true,
        });
      }
      return {
        status: 'ok',
        source: 'server',
        entitlement: enriched,
      };
    }

    // Controlled Vite / AI Studio preview dev fallback or unmounted serverless route (404 / non-JSON SPA HTML)
    if (
      payload?.fallback === true ||
      response.status === 404 ||
      (!isJson && response.status === 200)
    ) {
      return runControlledFallback();
    }

    if (response.status === 401 || response.status === 403) {
      return {
        status: 'error',
        source: 'server',
        entitlement: null,
        reasonCode: String(payload?.code || 'AUTH_VERIFICATION_FAILED'),
        message:
          String(payload?.error || '') ||
          'Your sign-in session could not be verified. Please refresh or sign in again.',
      };
    }

    // Transient backend failure (e.g. 500/502/503) — try Firestore fallback once; if that fails, return explicit error
    const fallbackAttempt = await runControlledFallback();
    if (fallbackAttempt.status === 'ok') {
      return fallbackAttempt;
    }

    return {
      status: 'error',
      source: 'server',
      entitlement: null,
      reasonCode: String(payload?.code || `HTTP_${response.status}`),
      message:
        String(payload?.error || '') ||
        'Temporary verification error while checking your programme access. Please retry.',
    };
  } catch {
    // Offline or serverless unreachable in preview -> attempt controlled Firestore fallback
    return runControlledFallback();
  }
}

export function invalidateStudentDashboardCache(): void {
  invalidatePortalCacheByTag('student_dashboard');
}

export { evaluateCodingLabLaunchEligibility, evaluateEdClubAccess };
export type { CodingLabLaunchEligibilityResult, EdClubAccessDecision };
