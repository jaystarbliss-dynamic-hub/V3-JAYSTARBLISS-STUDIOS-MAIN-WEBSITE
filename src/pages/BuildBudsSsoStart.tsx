import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { AlertTriangle, ArrowLeft, Clock, Link2Off, RefreshCw } from 'lucide-react';
import { auth } from '../lib/firebase';
import { EcosystemApiError, launchBuildBudsStudentSso } from '../services/ecosystemService';
import { BuildBudsLogoContainer, BuildBudsWordmark } from '../components/common/BuildBudsBrand';

const PENDING_SSO_STORAGE_KEY = 'jbs_pending_build_buds_sso_v11';

interface PendingSsoParams {
  redirectUri?: string;
  state?: string;
  nonce?: string;
  storedAt: number;
}

function readPendingParams(): PendingSsoParams | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SSO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingSsoParams;
    if (!parsed || typeof parsed !== 'object') return null;
    if (Date.now() - Number(parsed.storedAt || 0) > 15 * 60 * 1000) {
      sessionStorage.removeItem(PENDING_SSO_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function savePendingParams(params: PendingSsoParams): void {
  try {
    sessionStorage.setItem(PENDING_SSO_STORAGE_KEY, JSON.stringify(params));
  } catch {
    // ignore storage errors
  }
}

function clearPendingParams(): void {
  try {
    sessionStorage.removeItem(PENDING_SSO_STORAGE_KEY);
  } catch {
    // ignore
  }
}

interface SsoErrorDisplay {
  code?: string;
  title: string;
  message: string;
}

function resolveFriendlyError(err: unknown): SsoErrorDisplay {
  const code = err instanceof EcosystemApiError ? err.code : undefined;
  const fallbackMsg =
    err instanceof Error && err.message
      ? err.message
      : 'Only verified active Jaystarbliss Studios student accounts with an approved Build Buds link can sign in.';

  if (code === 'IDENTITY_LINK_REQUIRED') {
    return {
      code,
      title: 'Build Buds Account Link Required',
      message:
        'Your Jaystarbliss Studios student account is not yet linked to a Build Buds account. Please ask your Build Buds administrator to submit an identity-link request for Jaystarbliss Super Admin approval.',
    };
  }
  if (code === 'IDENTITY_LINK_PENDING' || code === 'IDENTITY_LINK_SYNC_PENDING') {
    return {
      code,
      title: 'Account Link Pending Verification',
      message:
        'Your Build Buds identity-link request is currently awaiting final approval or synchronization. Please check back shortly or contact Jaystarbliss support.',
    };
  }
  if (code === 'IDENTITY_LINK_REVOKED') {
    return {
      code,
      title: 'Build Buds Link Revoked',
      message:
        'The connection between your Jaystarbliss Studios student account and Build Buds has been revoked. Contact a Jaystarbliss administrator if you believe this is a mistake.',
    };
  }

  return {
    code,
    title: 'Unable to complete Build Buds sign-in',
    message: fallbackMsg,
  };
}

/**
 * Browser SSO entry point for Build Buds-initiated sign-in redirects:
 * `/sso/build-buds?redirect_uri=...&state=...&nonce=...`
 *
 * Preserves Build Buds cryptographic `state` and `nonce` in sessionStorage while cleaning
 * sensitive query parameters from the URL bar, verifies an active Super Admin-approved
 * identity link, issues a one-time short-lived authorization code, and redirects cleanly
 * to the allowlisted Build Buds callback URL (`?code=...&state=...`).
 */
const BuildBudsSsoStart: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [statusMessage, setStatusMessage] = useState(
    'Verifying your official Jaystarbliss Studios student session...'
  );
  const [errorInfo, setErrorInfo] = useState<SsoErrorDisplay | null>(null);

  useEffect(() => {
    const queryRedirectUri =
      searchParams.get('redirect_uri') || searchParams.get('redirectUri') || undefined;
    const queryState = searchParams.get('state') || undefined;
    const queryNonce = searchParams.get('nonce') || undefined;

    let effectiveParams: PendingSsoParams;
    if (queryRedirectUri || queryState || queryNonce) {
      effectiveParams = {
        redirectUri: queryRedirectUri,
        state: queryState,
        nonce: queryNonce,
        storedAt: Date.now(),
      };
      savePendingParams(effectiveParams);
      // Clean sensitive OAuth query params from the address bar immediately
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } else {
      effectiveParams = readPendingParams() || { storedAt: Date.now() };
    }

    let cancelled = false;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (cancelled) return;

      if (!user) {
        setStatusMessage('Redirecting you to the Jaystarbliss Student Portal to sign in...');
        navigate('/portal?returnTo=%2Fsso%2Fbuild-buds', { replace: true });
        return;
      }

      try {
        setStatusMessage('Authorizing secure single sign-on handoff to Build Buds...');
        const response = await launchBuildBudsStudentSso({
          redirectUri: effectiveParams.redirectUri,
          state: effectiveParams.state,
          nonce: effectiveParams.nonce,
        });
        clearPendingParams();
        if (!cancelled && response.redirectUrl) {
          window.location.assign(response.redirectUrl);
        }
      } catch (err: unknown) {
        clearPendingParams();
        if (!cancelled) {
          setErrorInfo(resolveFriendlyError(err));
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [navigate, searchParams]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#09090B] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#111114] border border-[#F97316]/35 dark:border-[#FFCB05]/25 rounded-2xl overflow-hidden shadow-md">
        <div className="h-1.5 bg-gradient-to-r from-[#FFCB05] via-[#F97316] to-[#D4006A]" />
        <div className="p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-5 p-3 rounded-xl bg-gradient-to-r from-[#FFCB05]/[0.1] via-[#F97316]/[0.06] to-[#D4006A]/[0.09] dark:from-[#FFCB05]/[0.08] dark:via-zinc-900 dark:to-[#D4006A]/[0.12] border border-[#F97316]/25 dark:border-zinc-800">
            <BuildBudsLogoContainer size="md" active />
            <div className="min-w-0">
              <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                Jaystarbliss Identity Authority
              </p>
              <h1 className="text-base font-extrabold text-slate-900 dark:text-white flex flex-wrap items-baseline gap-1.5 mt-0.5">
                <BuildBudsWordmark className="text-lg leading-none" />
                <span>Single Sign-On</span>
              </h1>
            </div>
          </div>

        {errorInfo ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 flex items-start gap-3">
              {errorInfo.code === 'IDENTITY_LINK_PENDING' ||
              errorInfo.code === 'IDENTITY_LINK_SYNC_PENDING' ? (
                <Clock size={18} className="text-amber-600 shrink-0 mt-0.5" />
              ) : errorInfo.code === 'IDENTITY_LINK_REQUIRED' ||
                errorInfo.code === 'IDENTITY_LINK_REVOKED' ? (
                <Link2Off size={18} className="text-[#B91C1C] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle size={18} className="text-[#B91C1C] shrink-0 mt-0.5" />
              )}
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {errorInfo.title}
                </p>
                <p className="text-xs text-slate-600 dark:text-zinc-300 mt-1 leading-relaxed">
                  {errorInfo.message}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/portal/student"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-slate-800"
              >
                <ArrowLeft size={14} />
                Return to Student Portal
              </Link>
              <Link
                to="/portal"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                Switch Account
              </Link>
            </div>
          </div>
        ) : (
          <div className="py-4 text-center space-y-3">
            <RefreshCw size={22} className="animate-spin text-[#B91C1C] mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              {statusMessage}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              You will be redirected to Build Buds automatically once verified.
            </p>
          </div>
        )}
        </div>
      </div>
    </div>
  );
};

export default BuildBudsSsoStart;
