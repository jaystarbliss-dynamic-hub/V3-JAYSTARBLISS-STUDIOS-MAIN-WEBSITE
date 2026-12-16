import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { signInWithCustomToken } from 'firebase/auth';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import { auth } from '../lib/firebase';
import { completeBuildBudsPortalHandoff } from '../services/ecosystemService';
import { BuildBudsLogoContainer, BuildBudsWordmark } from '../components/common/BuildBudsBrand';

/**
 * Reciprocal SSO landing page for Build Buds -> Jaystarbliss Student Portal handoff:
 * `/sso/build-buds/return?token=<single-use-handoff-token>`
 *
 * Immediately cleans `?token=` from browser history, exchanges the single-use server token
 * for a short-lived Jaystarbliss Firebase Custom Token bound strictly to the approved
 * canonical identity link, signs the student in, and navigates cleanly to their portal.
 */
const BuildBudsPortalReturn: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const consumedRef = useRef(false);
  const [statusMessage, setStatusMessage] = useState(
    'Verifying your secure Build Buds return handoff...'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (consumedRef.current) return;
    consumedRef.current = true;

    const rawToken = String(searchParams.get('token') || '').trim();

    // Remove the single-use token from browser URL immediately so it never stays in history
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', '/sso/build-buds/return');
    }

    if (!rawToken) {
      setErrorMessage(
        'Missing return handoff token. Please launch the Jaystarbliss Portal again from Build Buds or sign in directly.'
      );
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        setStatusMessage('Validating your approved Jaystarbliss student identity...');
        const response = await completeBuildBudsPortalHandoff(rawToken);
        if (cancelled) return;

        setStatusMessage('Signing you into your Jaystarbliss Studios Student Portal...');
        await signInWithCustomToken(auth, response.customToken);
        if (cancelled) return;

        try {
          sessionStorage.setItem('userRole', 'STUDENT');
          if (response.jaystarblissStudentId) {
            sessionStorage.setItem('studentDocId', response.jaystarblissStudentId);
          }
          if (response.displayName) {
            sessionStorage.setItem('studentName', response.displayName);
            sessionStorage.setItem('userName', response.displayName);
          }
        } catch {
          // ignore storage write failures
        }

        const safeDestination =
          response.destinationPath && response.destinationPath.startsWith('/portal/')
            ? response.destinationPath
            : '/portal/student';

        navigate(safeDestination, { replace: true });
      } catch (err: unknown) {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error && err.message
              ? err.message
              : 'This Build Buds return link has expired, was already used, or your account link is no longer active.'
          );
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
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
                Jaystarbliss Student Portal
              </p>
              <h1 className="text-base font-extrabold text-slate-900 dark:text-white flex flex-wrap items-baseline gap-1.5 mt-0.5">
                <span>Returning from</span>
                <BuildBudsWordmark className="text-lg leading-none" />
              </h1>
            </div>
          </div>

        {errorMessage ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 flex items-start gap-3">
              <AlertTriangle size={18} className="text-[#B91C1C] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Could not complete automatic sign-in
                </p>
                <p className="text-xs text-slate-600 dark:text-zinc-300 mt-1 leading-relaxed">
                  {errorMessage}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/portal"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold hover:bg-red-800"
              >
                <ArrowLeft size={14} />
                Sign In to Portal
              </Link>
              <a
                href="https://buildbuds.jaystarblissstudios.com"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#F97316]/40 bg-[#111827] hover:bg-[#1E293B] text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                <span>Back to</span>
                <BuildBudsWordmark variant="on-dark" className="text-sm leading-none" />
              </a>
            </div>
          </div>
        ) : (
          <div className="py-4 text-center space-y-3">
            <RefreshCw size={22} className="animate-spin text-[#B91C1C] mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              {statusMessage}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Preparing your verified Jaystarbliss learning workspace...
            </p>
          </div>
        )}
        </div>
      </div>
    </div>
  );
};

export default BuildBudsPortalReturn;
