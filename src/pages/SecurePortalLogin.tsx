import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
} from "lucide-react";
import {
  GoogleAuthProvider,
  getRedirectResult,
  sendPasswordResetEmail,
  signInWithRedirect,
} from "firebase/auth";
import { auth, getDatabaseHeaders } from "../lib/firebase";
import { useAuth } from "../contexts/AuthContext";
import { useTheme } from "../contexts/ThemeContext";
import { useToast } from "../contexts/ToastContext";
import SEO from "../components/ui/SEO";
import BrandLoader from "../components/ui/BrandLoader";
import { JaystarblissIcon } from "../components/common/JaystarblissLogo";
import { GoogleBrandIcon } from "../components/portal/AccountSignInMethods";
import WorkspaceSelector from "../components/auth/WorkspaceSelector";
import PWAInstallButton from "../components/ui/PWAInstallButton";
import { useStandalonePWA } from "../utils/pwa";
import loginStudioIllustration from "../assets/images/register_studio_illustration_1798317169032.jpg";
import {
  authenticateUnifiedCredentials,
  authenticateWithGoogleOneTap,
  authenticateWithStandardGoogle,
  readPreferredWorkspace,
  type ResolvedAccount,
} from "../lib/unifiedAuthService";
import { cancelGoogleOneTap, initializeAndPromptGoogleOneTap } from "../lib/googleOneTap";
import {
  UNIFIED_AUTH_MESSAGES,
  resolveDestinationForWorkspace,
  type AuthorizedWorkspace,
} from "../../api/_lib/unified-auth-core";
import {
  buildPortalProgramExplorePath,
  buildRegisterProgramUrl,
  clearPortalReturnDestination,
  readPortalReturnDestination,
  savePortalReturnDestination,
  validateSameOriginReturnPath,
} from "../lib/sharing";
import { readPendingProgrammeSelection } from "../lib/pendingProgrammeSelection";
import { getFriendlyErrorMessage, logInternalDiagnostic } from "../utils/friendlyErrors";
import {
  clearGoogleRedirectContext,
  clearGoogleRedirectIntent,
  mapGoogleRedirectAuthError,
  readGoogleRedirectContext,
  readGoogleRedirectIntent,
  saveGoogleRedirectContext,
  saveGoogleRedirectIntent,
} from "../lib/googleAuthRedirect";

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const SecurePortalLogin: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { toast } = useToast();
  const isStandalone = useStandalonePWA();
  const {
    firebaseUser,
    account,
    workspaces,
    authLoading,
    sessionError,
    commitAuthenticatedAccount,
    selectWorkspace,
    logout,
    clearSessionError,
  } = useAuth();

  const isExplicitSwitch = searchParams.get("switch") === "1";
  const roleParam = String(searchParams.get("role") || "").trim().toLowerCase();
  const rawReturnTo = searchParams.get("returnTo");
  const pendingSelection = useMemo(() => readPendingProgrammeSelection(), []);
  const queryProgramId =
    searchParams.get("applyProgram") ||
    searchParams.get("programId") ||
    pendingSelection?.programId ||
    null;
  const queryProgramSlug =
    searchParams.get("programSlug") || pendingSelection?.programSlug || null;

  const [identifier, setIdentifier] = useState("");
  const [credential, setCredential] = useState("");
  const [showCredential, setShowCredential] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState<boolean>(() => {
    const intent = readGoogleRedirectIntent();
    return intent?.mode === "signin" || Boolean(readGoogleRedirectContext());
  });
  const [resetBusy, setResetBusy] = useState(false);
  const [error, setError] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [showWorkspacePicker, setShowWorkspacePicker] = useState(false);

  const redirectHandledRef = useRef(false);
  const redirectStartingRef = useRef(false);

  // Persist validated internal return destination across login/OAuth redirects
  useEffect(() => {
    const safeIncoming = validateSameOriginReturnPath(rawReturnTo);
    if (safeIncoming) {
      savePortalReturnDestination(safeIncoming);
    } else if (roleParam === "school") {
      savePortalReturnDestination("/portal/school");
    } else if (queryProgramId || queryProgramSlug) {
      savePortalReturnDestination(
        buildPortalProgramExplorePath({
          role: roleParam === "parent" ? "parent" : "student",
          programId: queryProgramId,
          programSlug: queryProgramSlug,
        })
      );
    }
  }, [rawReturnTo, roleParam, queryProgramId, queryProgramSlug]);

  // Surface any session error from AuthContext
  useEffect(() => {
    if (sessionError) {
      setError(sessionError);
      clearSessionError();
    }
  }, [sessionError, clearSessionError]);

  const computeWorkspaceDestination = useCallback(
    (workspace: AuthorizedWorkspace): string => {
      const safeReturn =
        validateSameOriginReturnPath(rawReturnTo) || readPortalReturnDestination();
      clearPortalReturnDestination();

      if (workspace.type === "student") {
        if (workspace.isRestrictedIndividual) {
          return "/portal/student";
        }
        if (safeReturn) {
          if (
            workspace.studentRegistrationType === "parent" &&
            (safeReturn.includes("tab=explore") ||
              safeReturn.includes("applyProgram=") ||
              safeReturn.includes("/portal/student/payments"))
          ) {
            return "/portal/student";
          }
          if (
            safeReturn.startsWith("/portal/student") ||
            safeReturn.startsWith("/sso/build-buds") ||
            safeReturn.startsWith("/auth/build-buds/start")
          ) {
            return safeReturn;
          }
        }
        if (
          workspace.studentRegistrationType !== "parent" &&
          (queryProgramId || queryProgramSlug)
        ) {
          return buildPortalProgramExplorePath({
            role: "student",
            programId: queryProgramId,
            programSlug: queryProgramSlug,
          });
        }
      }

      if (workspace.type === "parent") {
        if (safeReturn && safeReturn.startsWith("/portal/student/courses")) {
          return buildPortalProgramExplorePath({
            role: "parent",
            programId: queryProgramId,
            programSlug: queryProgramSlug,
          });
        }
        if (!safeReturn && (queryProgramId || queryProgramSlug)) {
          return buildPortalProgramExplorePath({
            role: "parent",
            programId: queryProgramId,
            programSlug: queryProgramSlug,
          });
        }
      }

      return resolveDestinationForWorkspace(workspace, safeReturn);
    },
    [rawReturnTo, queryProgramId, queryProgramSlug]
  );

  const completeWorkspaceNavigation = useCallback(
    (resolvedAccount: ResolvedAccount) => {
      if (resolvedAccount.workspaces.length === 1) {
        const only = resolvedAccount.workspaces[0];
        const dest = computeWorkspaceDestination(only);
        selectWorkspace(only, dest);
        navigate(dest, { replace: true });
        return;
      }
      setShowWorkspacePicker(true);
    },
    [computeWorkspaceDestination, navigate, selectWorkspace]
  );

  // Automatic session restoration for returning authenticated users (no login flash)
  useEffect(() => {
    if (authLoading || submitting || googleBusy) return;
    if (!firebaseUser || !account || workspaces.length === 0) return;

    if (workspaces.length === 1 && !isExplicitSwitch) {
      const only = workspaces[0];
      const dest = computeWorkspaceDestination(only);
      selectWorkspace(only, dest);
      navigate(dest, { replace: true });
      return;
    }

    if (workspaces.length > 1) {
      setShowWorkspacePicker(true);
    }
  }, [
    authLoading,
    submitting,
    googleBusy,
    firebaseUser,
    account,
    workspaces,
    isExplicitSwitch,
    computeWorkspaceDestination,
    selectWorkspace,
    navigate,
  ]);

  // Complete full-page same-tab Google signInWithRedirect return (single-flight, StrictMode safe)
  useEffect(() => {
    if (redirectHandledRef.current) return;
    redirectHandledRef.current = true;

    const pendingIntent = readGoogleRedirectIntent();
    const pendingCtx = readGoogleRedirectContext();
    const hadPendingSignInRedirect =
      pendingIntent?.mode === "signin" || Boolean(pendingCtx);

    const processGoogleSignIn = async () => {
      if (hadPendingSignInRedirect) {
        setGoogleBusy(true);
        setError("");
        setNotice("");
      }

      try {
        if (typeof (auth as any).authStateReady === "function") {
          await Promise.race([
            (auth as any).authStateReady(),
            new Promise<void>((resolve) => setTimeout(resolve, 2500)),
          ]);
        }

        const result = await getRedirectResult(auth);
        let redirectUser = result?.user ?? null;

        // If Firebase already hydrated the Google redirect session into auth.currentUser
        // before getRedirectResult resolved, verify that exact user cleanly.
        if (
          !redirectUser &&
          hadPendingSignInRedirect &&
          auth.currentUser &&
          (auth.currentUser.providerData || []).some((p) => p.providerId === "google.com")
        ) {
          redirectUser = auth.currentUser;
        }

        if (!redirectUser) {
          if (hadPendingSignInRedirect) {
            clearGoogleRedirectIntent();
            clearGoogleRedirectContext();
            setError(UNIFIED_AUTH_MESSAGES.GOOGLE_CANCELLED);
          }
          return;
        }

        const savedReturn =
          pendingIntent?.returnTo ||
          pendingCtx?.returnTo ||
          validateSameOriginReturnPath(rawReturnTo) ||
          readPortalReturnDestination();
        if (savedReturn) {
          savePortalReturnDestination(savedReturn);
        }

        setGoogleBusy(true);
        const { user, account: resolved } = await authenticateWithStandardGoogle(redirectUser);
        clearGoogleRedirectIntent();
        clearGoogleRedirectContext();
        commitAuthenticatedAccount(user, resolved);
        toast.success(`Welcome back, ${resolved.displayName.split(" ")[0]}.`);
        completeWorkspaceNavigation(resolved);
      } catch (err: any) {
        clearGoogleRedirectIntent();
        clearGoogleRedirectContext();
        logInternalDiagnostic("SecurePortalLogin::googleRedirect", err);
        setError(mapGoogleRedirectAuthError(err));
      } finally {
        redirectStartingRef.current = false;
        setGoogleBusy(false);
      }
    };

    void processGoogleSignIn();
  }, [commitAuthenticatedAccount, completeWorkspaceNavigation, rawReturnTo, toast]);

  // Official Google Identity Services (Google One Tap) prompt on unauthenticated visit
  useEffect(() => {
    if (authLoading || firebaseUser || submitting || googleBusy || showWorkspacePicker) {
      return;
    }

    let cleanup: (() => void) | null = null;
    let active = true;

    void initializeAndPromptGoogleOneTap({
      allowAutoSelect: true,
      onCredential: async (idToken, nonce) => {
        if (!active) return;
        setGoogleBusy(true);
        setError("");
        setNotice("");
        try {
          const { user, account: resolved } = await authenticateWithGoogleOneTap(idToken, nonce);
          if (!active) return;
          commitAuthenticatedAccount(user, resolved);
          toast.success(`Welcome back, ${resolved.displayName.split(" ")[0]}.`);
          completeWorkspaceNavigation(resolved);
        } catch (err: any) {
          if (!active) return;
          logInternalDiagnostic("SecurePortalLogin::googleOneTap", err);
          setError(err?.message || UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED);
        } finally {
          if (active) setGoogleBusy(false);
        }
      },
    }).then((dispose) => {
      if (!active) {
        dispose();
      } else {
        cleanup = dispose;
      }
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [
    authLoading,
    firebaseUser,
    submitting,
    googleBusy,
    showWorkspacePicker,
    commitAuthenticatedAccount,
    completeWorkspaceNavigation,
    toast,
  ]);

  const handleUnifiedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    cancelGoogleOneTap();
    setError("");
    setNotice("");

    if (!identifier.trim() || !credential.trim()) {
      setError("Enter your Email, Username or Student ID and your Password or Access Code.");
      return;
    }

    setSubmitting(true);
    try {
      const { user, account: resolved } = await authenticateUnifiedCredentials(
        identifier,
        credential
      );
      commitAuthenticatedAccount(user, resolved);
      toast.success(`Welcome back, ${resolved.displayName.split(" ")[0]}.`);
      completeWorkspaceNavigation(resolved);
    } catch (err: any) {
      logInternalDiagnostic("SecurePortalLogin::submit", err);
      const friendly =
        err?.message && !String(err?.code || "").startsWith("auth/")
          ? err.message
          : getFriendlyErrorMessage(err, UNIFIED_AUTH_MESSAGES.INVALID_CREDENTIALS);
      setError(friendly);
    } finally {
      setSubmitting(false);
    }
  };

  const handleContinueWithGoogle = async () => {
    if (googleBusy || submitting || redirectStartingRef.current) return;
    redirectStartingRef.current = true;
    cancelGoogleOneTap();
    setError("");
    setNotice("");
    setGoogleBusy(true);

    const safeReturn =
      validateSameOriginReturnPath(rawReturnTo) || readPortalReturnDestination();
    saveGoogleRedirectIntent({
      mode: "signin",
      returnTo: safeReturn,
      programId: queryProgramId,
      programSlug: queryProgramSlug,
    });
    saveGoogleRedirectContext({
      returnTo: safeReturn,
      programId: queryProgramId,
      programSlug: queryProgramSlug,
    });

    try {
      await signInWithRedirect(auth, googleProvider);
      // Browser navigates full-page in the same tab to Google OAuth and returns to /portal.
    } catch (err: any) {
      clearGoogleRedirectIntent();
      clearGoogleRedirectContext();
      redirectStartingRef.current = false;
      setGoogleBusy(false);
      logInternalDiagnostic("SecurePortalLogin::continueWithGoogle", err);
      setError(mapGoogleRedirectAuthError(err));
    }
  };

  const handlePasswordReset = async () => {
    const cleanEmail = identifier.trim().toLowerCase();
    setError("");
    setNotice("");

    if (!cleanEmail || !cleanEmail.includes("@")) {
      setError(
        "Enter your registered email address in the field above, then click Forgot password?"
      );
      return;
    }

    setResetBusy(true);
    try {
      let shouldFallbackToFirebase = false;
      try {
        const res = await fetch("/.netlify/functions/auth-password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getDatabaseHeaders() },
          body: JSON.stringify({ email: cleanEmail }),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok && !data.fallback) {
          const msg =
            data.message ||
            "If an account exists for that email, a branded password reset link has been sent.";
          setNotice(msg);
          toast.success(msg);
          return;
        }

        if (res.status === 429 || res.status === 400) {
          const msg =
            data.error ||
            data.message ||
            "Please wait a few minutes before requesting another password reset.";
          setError(msg);
          return;
        }

        // Only fall back to Firebase native reset email if server explicitly flagged fallback: true
        if (data.fallback === true) {
          shouldFallbackToFirebase = true;
        } else {
          setError(
            data.error ||
              data.message ||
              "Unable to send a password reset email right now. Please try again shortly."
          );
          return;
        }
      } catch {
        // Network error reaching Netlify function (e.g. local Vite preview without functions)
        shouldFallbackToFirebase = true;
      }

      if (shouldFallbackToFirebase) {
        await sendPasswordResetEmail(auth, cleanEmail);
        const msg =
          "If an account exists for that email, a password reset link has been sent. Please check your inbox and spam folder.";
        setNotice(msg);
        toast.success("Password reset link sent.");
      }
    } catch (err: any) {
      logInternalDiagnostic("SecurePortalLogin::passwordReset", err);
      setError(
        getFriendlyErrorMessage(
          err,
          "Unable to send a password reset email right now. Please try again shortly."
        )
      );
    } finally {
      setResetBusy(false);
    }
  };

  const registerLinkHref = buildRegisterProgramUrl({
    mode: queryProgramId || queryProgramSlug ? "student" : undefined,
    programId: queryProgramId,
    programSlug: queryProgramSlug,
    applyProgram: queryProgramId,
    returnTo: validateSameOriginReturnPath(rawReturnTo) || readPortalReturnDestination(),
  });

  // 1. Minimal loading state while checking existing session (prevents login flash)
  if (authLoading && !submitting && !googleBusy) {
    return <BrandLoader fullScreen />;
  }

  // 2. Multi-role Workspace Selector when authenticated user has >1 authorized workspace
  if (showWorkspacePicker && account && workspaces.length > 0) {
    const preferred = readPreferredWorkspace(account.uid);
    return (
      <>
        <SEO
          title="Choose Your Workspace | Jaystarbliss Dynamic Hub"
          description="Select your authorised Jaystarbliss workspace."
          noindex
        />
        <WorkspaceSelector
          displayName={account.displayName}
          email={account.email}
          workspaces={workspaces}
          preferredWorkspaceType={preferred}
          onSelectWorkspace={(ws) => {
            const dest = computeWorkspaceDestination(ws);
            selectWorkspace(ws, dest);
            navigate(dest, { replace: true });
          }}
          onSignOut={() => {
            setShowWorkspacePicker(false);
            void logout();
          }}
        />
      </>
    );
  }

  // 3. Split-Screen Unified Login Experience (Matches Register & Reference Design with Full-Height Persistent Visual)
  const isBusy = submitting || googleBusy || resetBusy;

  return (
    <div
      className={`min-h-screen lg:h-screen lg:overflow-hidden w-full flex flex-col lg:flex-row bg-white dark:bg-[#090D16] text-slate-900 dark:text-slate-100 transition-colors duration-200 relative overflow-x-clip ${
        isDark ? "dark" : ""
      }`}
    >
      <SEO
        title="Sign In | Jaystarbliss Dynamic Hub"
        description="Sign in to Jaystarbliss Dynamic Hub."
        noindex
      />

      {/* LEFT PANEL: Clean Brand-Aligned Unified Sign-In Workspace */}
      <div className="relative z-10 w-full lg:w-[53%] xl:w-[51%] min-h-screen lg:min-h-0 lg:h-full lg:overflow-y-auto custom-scrollbar flex flex-col justify-between bg-white dark:bg-[#090D16]">
        {/* Subtle Brand Bottom-Left Organic Crimson Wave Accent */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 150"
          fill="none"
          className="pointer-events-none select-none fixed lg:absolute bottom-0 left-0 w-48 sm:w-60 h-auto z-0 opacity-90 dark:opacity-75"
        >
          <path
            d="M0 68C58 68 106 96 154 126C180 142 206 148 234 150H0V68Z"
            fill="#DC2626"
            fillOpacity="0.88"
          />
          <path
            d="M0 98C46 98 88 118 128 142C140 148 154 150 170 150H0V98Z"
            fill="#991B1B"
          />
        </svg>

        {/* Top Brand Header */}
        <header className="relative z-10 w-full px-6 sm:px-10 py-6 flex items-center justify-between gap-3">
          {isStandalone ? (
            <div className="inline-flex items-center gap-3 select-none">
              <JaystarblissIcon className="w-9 h-9 shrink-0" />
              <span className="text-[15px] font-bold tracking-tight text-[#14284B] dark:text-white">
                Jaystarbliss Studios
              </span>
            </div>
          ) : (
            <Link
              to="/"
              title="Back to Jaystarbliss Studios"
              aria-label="Back to main website"
              className="inline-flex items-center gap-3 hover:opacity-85 transition-opacity"
            >
              <JaystarblissIcon className="w-9 h-9 shrink-0" />
              <span className="text-[15px] font-bold tracking-tight text-[#14284B] dark:text-white">
                Jaystarbliss Studios
              </span>
            </Link>
          )}

          <div className="flex items-center gap-2.5">
            <PWAInstallButton variant="portal-auth" />
            <Link
              to={registerLinkHref}
              className="lg:hidden inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-slate-200 dark:border-slate-700/80 bg-white/70 dark:bg-white/[0.05] backdrop-blur-md text-xs sm:text-sm font-semibold text-slate-700 hover:text-[#B91C1C] dark:text-slate-200 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <span>Create an account</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </header>

        {/* Main Centered Form Content */}
        <main className="relative z-10 flex-1 flex flex-col justify-center px-6 sm:px-10 py-6 sm:py-8">
          <div className="w-full max-w-[430px] mx-auto">
            {!isStandalone && (
              <div className="mb-5">
                <Link
                  to="/"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#14284B] dark:text-slate-400 dark:hover:text-white transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to website</span>
                </Link>
              </div>
            )}

            {/* Heading (Matches Reference Design — Concise, Zero Redundant Subtitle) */}
            <div className="mb-7">
              <h1 className="text-3xl sm:text-[40px] font-extrabold tracking-tight text-[#14284B] dark:text-white leading-[1.1]">
                Welcome{" "}
                <span className="text-[#DC2626] dark:text-[#F87171]">back</span>
              </h1>
            </div>

            {/* Inline Error or Recovery Notice */}
            {error && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 px-4 py-3 rounded-2xl bg-red-50/90 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 backdrop-blur-sm text-xs sm:text-sm text-red-700 dark:text-red-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626] dark:text-red-400" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="mb-5 flex items-start gap-2.5 px-4 py-3 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 backdrop-blur-sm text-xs sm:text-sm text-emerald-800 dark:text-emerald-200"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <span className="leading-relaxed">{notice}</span>
              </div>
            )}

            {/* Unified Credential Form (Email/Username/Student ID + Password or Access Code) */}
            <form onSubmit={handleUnifiedSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="unified-login-identifier"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Email, Username or Student ID
                </label>
                <div className="relative">
                  <Mail
                    size={16}
                    className="text-slate-400 dark:text-slate-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    id="unified-login-identifier"
                    name="identifier"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    disabled={isBusy}
                    value={identifier}
                    onChange={(e) => {
                      setIdentifier(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="Email, Username or Student ID"
                    className="w-full h-12 pl-11 pr-4 rounded-2xl bg-slate-50/85 dark:bg-white/[0.04] backdrop-blur-md border border-slate-200/90 dark:border-white/12 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14284B]/20 dark:focus:ring-white/15 focus:border-[#14284B] dark:focus:border-slate-400 transition-all disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="unified-login-credential"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Password or Access Code
                  </label>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handlePasswordReset()}
                    className="text-xs font-semibold text-[#DC2626] hover:text-[#991B1B] dark:text-[#F87171] dark:hover:text-red-300 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {resetBusy ? "Sending..." : "Forgot password?"}
                  </button>
                </div>
                <div className="relative">
                  <Lock
                    size={16}
                    className="text-slate-400 dark:text-slate-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    id="unified-login-credential"
                    name="credential"
                    type={showCredential ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    disabled={isBusy}
                    value={credential}
                    onChange={(e) => {
                      setCredential(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="Password or Access Code"
                    aria-describedby="unified-login-credential-help"
                    className="w-full h-12 pl-11 pr-11 rounded-2xl bg-slate-50/85 dark:bg-white/[0.04] backdrop-blur-md border border-slate-200/90 dark:border-white/12 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14284B]/20 dark:focus:ring-white/15 focus:border-[#14284B] dark:focus:border-slate-400 transition-all disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCredential((prev) => !prev)}
                    aria-label={showCredential ? "Hide credential" : "Show credential"}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    {showCredential ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <p
                  id="unified-login-credential-help"
                  className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed"
                >
                  Students: enter your access code. Parents, tutors, staff and administrators: enter your password.
                </p>
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full h-12 px-6 rounded-full bg-gradient-to-r from-[#DC2626] to-[#B91C1C] hover:from-[#B91C1C] hover:to-[#991B1B] text-white text-[15px] font-semibold shadow-lg shadow-red-600/25 hover:shadow-red-600/35 transition-all inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed mt-1"
              >
                {submitting && <Loader2 size={16} className="animate-spin" />}
                <span>{submitting ? "Signing in..." : "Sign in"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {/* Clean Divider */}
            <div className="my-5 flex items-center gap-3" aria-hidden="true">
              <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                OR
              </span>
              <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
            </div>

            {/* Continue with Google Button */}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleContinueWithGoogle()}
              className="w-full h-12 px-5 rounded-full bg-white/85 dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] backdrop-blur-md text-slate-800 dark:text-white text-sm font-semibold border border-slate-200 dark:border-white/15 shadow-xs inline-flex items-center justify-center gap-2.5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {googleBusy ? (
                <Loader2 size={16} className="animate-spin text-[#14284B] dark:text-white" />
              ) : (
                <GoogleBrandIcon className="w-[18px] h-[18px]" />
              )}
              <span>{googleBusy ? "Signing in with Google..." : "Continue with Google"}</span>
            </button>

            {/* Account Registration Entry Point */}
            <div className="mt-6 text-center">
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Don&apos;t have an account?{" "}
                <Link
                  to={registerLinkHref}
                  className="font-semibold text-[#DC2626] dark:text-[#F87171] underline underline-offset-4 hover:text-[#991B1B]"
                >
                  Create an account
                </Link>
              </p>
            </div>
          </div>
        </main>

        {/* Minimal Footer Links */}
        <footer className="relative z-10 px-6 sm:px-10 py-5 flex items-center justify-center sm:justify-end gap-4 text-xs text-slate-400 dark:text-slate-500">
          <Link to="/privacy-policy" className="hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
            Privacy
          </Link>
          <Link to="/terms-of-service" className="hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
            Terms
          </Link>
          <Link to="/contact" className="hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
            Help
          </Link>
        </footer>
      </div>

      {/* RIGHT PANEL: Full-Height Persistent Community Visual Panel (Desktop Only) */}
      <aside className="hidden lg:flex lg:w-[47%] xl:w-[49%] lg:h-full shrink-0 relative overflow-hidden bg-[#0B1120]">
        {/* Organic Curved Wave Edge Blending Left Panel into Right Visual */}
        <svg
          aria-hidden="true"
          viewBox="0 0 110 900"
          preserveAspectRatio="none"
          className="pointer-events-none select-none absolute left-0 top-0 h-full w-20 xl:w-24 z-20 text-white dark:text-[#090D16]"
        >
          <path
            d="M0 0H86C42 135 16 268 44 438C70 595 28 742 54 900H0V0Z"
            fill="currentColor"
          />
          <path
            d="M86 0C42 135 16 268 44 438C70 595 28 742 54 900H72C46 744 88 598 62 438C34 268 62 136 104 0H86Z"
            fill="#DC2626"
            fillOpacity="0.18"
          />
        </svg>

        {/* Top-Right Frosted Glass CTA (Matches Reference Top-Right Pill) */}
        <div className="absolute top-6 right-8 z-30 flex items-center gap-2.5">
          <Link
            to={registerLinkHref}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-white/25 bg-[#090D16]/40 hover:bg-[#090D16]/60 text-white text-sm font-medium backdrop-blur-md shadow-sm transition-all"
          >
            <span>Create an account</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Full-Bleed Jaystarbliss Studio Illustration */}
        <img
          src={loginStudioIllustration}
          alt="Young learner building digital literacy foundations at Jaystarbliss Studios"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        {/* Subtle Top & Bottom Vignettes for Contrast and Brand Integration */}
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#0B1120]/55 to-transparent pointer-events-none z-10" />
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0B1120]/45 to-transparent pointer-events-none z-10" />

        {/* Bottom-Right Brand Crimson Wave Accent */}
        <svg
          aria-hidden="true"
          viewBox="0 0 280 90"
          fill="none"
          className="pointer-events-none select-none absolute bottom-0 right-0 w-60 h-auto z-20"
        >
          <path
            d="M42 90C96 58 168 32 280 12V90H42Z"
            fill="#DC2626"
          />
          <path
            d="M112 90C160 66 214 48 280 34V90H112Z"
            fill="#991B1B"
          />
        </svg>
      </aside>
    </div>
  );
};

export default SecurePortalLogin;
