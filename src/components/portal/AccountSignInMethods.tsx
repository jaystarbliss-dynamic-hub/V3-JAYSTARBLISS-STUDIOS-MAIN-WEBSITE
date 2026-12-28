import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import {
  GoogleAuthProvider,
  getRedirectResult,
  linkWithRedirect,
  reauthenticateWithRedirect,
  unlink,
} from "firebase/auth";
import { auth, getDatabaseHeaders } from "../../lib/firebase";
import { useToast } from "../../contexts/ToastContext";
import {
  STUDENT_GOOGLE_ERROR_MESSAGES,
  isSyntheticLocalEmail,
  isValidRealStudentEmail,
  normalizeStudentEmail,
} from "../../../api/_lib/student-google-auth-core";
import { UNIFIED_AUTH_MESSAGES } from "../../../api/_lib/unified-auth-core";
import {
  clearGoogleRedirectIntent,
  mapGoogleRedirectAuthError,
  readGoogleRedirectIntent,
  saveGoogleRedirectIntent,
} from "../../lib/googleAuthRedirect";

interface AccountGoogleLinkStatus {
  uid: string;
  primaryRole?: string;
  profileEmail: string;
  emailVerified: boolean;
  verificationSource: "firebase_auth" | "profile_otp" | "none";
  pendingEmail: string | null;
  googleConnected: boolean;
  googleProviderLinkedInAuth: boolean;
  googleEmail: string | null;
  googleLinkedAt: string | null;
  needsAttention: boolean;
  hasAlternativeSignIn: boolean;
  providers: string[];
}

export interface AccountSignInMethodsProps {
  onEmailUpdated?: (verifiedEmail: string) => void;
  roleLabel?: string;
}

export const GoogleBrandIcon: React.FC<{ className?: string }> = ({
  className = "w-4 h-4",
}) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
    />
    <path
      fill="#34A853"
      d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
    />
    <path
      fill="#EA4335"
      d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
    />
  </svg>
);

export const AccountSignInMethods: React.FC<AccountSignInMethodsProps> = ({
  onEmailUpdated,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<AccountGoogleLinkStatus | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [editingEmail, setEditingEmail] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [disconnectingGoogle, setDisconnectingGoogle] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const redirectCheckedRef = useRef(false);
  const redirectStartingRef = useRef(false);

  const callUnifiedGoogleApi = useCallback(async (payload: Record<string, unknown>) => {
    const user = auth.currentUser;
    if (!user) throw new Error("Your sign-in session has expired. Please sign in again.");
    const token = await user.getIdToken(true);
    const res = await fetch("/.netlify/functions/unified-google-auth", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const contentType = res.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await res.json().catch(() => ({}))
      : {};
    if (!res.ok) {
      const err: any = new Error(
        data?.error || STUDENT_GOOGLE_ERROR_MESSAGES.CONNECTION_UNAVAILABLE
      );
      err.code = data?.code || `HTTP_${res.status}`;
      throw err;
    }
    return data;
  }, []);

  const buildLocalFallbackStatus = useCallback((): AccountGoogleLinkStatus | null => {
    const user = auth.currentUser;
    if (!user) return null;
    const rawEmail = normalizeStudentEmail(user.email || "");
    const realEmail = rawEmail && !isSyntheticLocalEmail(rawEmail) ? rawEmail : "";
    const googleProvider = (user.providerData || []).find(
      (p) => p.providerId === "google.com"
    );
    const hasPassword = (user.providerData || []).some(
      (p) => p.providerId === "password"
    );
    return {
      uid: user.uid,
      profileEmail: realEmail,
      emailVerified: Boolean(realEmail && user.emailVerified),
      verificationSource: realEmail && user.emailVerified ? "firebase_auth" : "none",
      pendingEmail: null,
      googleConnected: Boolean(googleProvider),
      googleProviderLinkedInAuth: Boolean(googleProvider),
      googleEmail: normalizeStudentEmail(googleProvider?.email) || null,
      googleLinkedAt: null,
      needsAttention: false,
      hasAlternativeSignIn: hasPassword,
      providers: (user.providerData || []).map((p) => p.providerId),
    };
  }, []);

  const loadStatus = useCallback(async () => {
    if (!auth.currentUser) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await callUnifiedGoogleApi({ action: "get_google_link_status" });
      if (data?.status) {
        setStatus(data.status);
        setEmailInput(data.status.pendingEmail || data.status.profileEmail || "");
      } else {
        const fallback = buildLocalFallbackStatus();
        if (fallback) {
          setStatus(fallback);
          setEmailInput(fallback.profileEmail);
        }
      }
    } catch {
      const fallback = buildLocalFallbackStatus();
      if (fallback) {
        setStatus(fallback);
        setEmailInput(fallback.profileEmail);
      }
    } finally {
      setLoading(false);
    }
  }, [callUnifiedGoogleApi, buildLocalFallbackStatus]);

  const mapLinkError = (err: any): string => {
    const code = String(err?.code || "").toLowerCase();
    const msg = String(err?.message || "");
    if (code === "email_mismatch" || msg.includes("does not match the verified email")) {
      return STUDENT_GOOGLE_ERROR_MESSAGES.EMAIL_MISMATCH;
    }
    if (
      code === "auth/credential-already-in-use" ||
      code === "auth/email-already-in-use" ||
      code === "already_linked_to_other"
    ) {
      return STUDENT_GOOGLE_ERROR_MESSAGES.ALREADY_LINKED_TO_OTHER;
    }
    if (code === "auth/provider-already-linked") {
      return STUDENT_GOOGLE_ERROR_MESSAGES.ALREADY_LINKED_TO_SELF;
    }
    if (
      code === "auth/redirect-cancelled-by-user" ||
      code === "auth/popup-closed-by-user" ||
      code === "auth/cancelled-popup-request"
    ) {
      return UNIFIED_AUTH_MESSAGES.GOOGLE_CANCELLED;
    }
    if (code === "auth/network-request-failed") {
      return UNIFIED_AUTH_MESSAGES.NETWORK_FAILURE;
    }
    if (code === "auth/requires-recent-login") {
      return "Please sign out and sign in again before changing your Google connection.";
    }
    if (code === "auth/account-exists-with-different-credential") {
      return "An account already exists for this email address using a different sign-in method. Please sign in with that account directly or contact support.";
    }
    if (code === "auth/invalid-credential") {
      return "Your Google sign-in credential could not be verified or has expired. Please try again.";
    }
    if (code === "auth/redirect-operation-pending") {
      return "A Google sign-in or linking request is already in progress. Please wait a moment and try again.";
    }
    if (code === "auth/operation-not-allowed" || code === "auth/unauthorized-domain") {
      return STUDENT_GOOGLE_ERROR_MESSAGES.CONNECTION_UNAVAILABLE;
    }
    return msg || mapGoogleRedirectAuthError(err) || STUDENT_GOOGLE_ERROR_MESSAGES.CONNECTION_UNAVAILABLE;
  };

  const finalizeServerGoogleLink = useCallback(
    async (isNewLinkAttempt = false) => {
      const user = auth.currentUser;
      if (!user) return;
      await user.reload().catch(() => undefined);
      const data = await callUnifiedGoogleApi({
        action: "sync_google_link",
        isNewLinkAttempt,
      });
      const msg = data?.message || UNIFIED_AUTH_MESSAGES.GOOGLE_CONNECTED;
      setFeedback({ type: "success", text: msg });
      toast.success(msg);
      await loadStatus();
    },
    [callUnifiedGoogleApi, loadStatus, toast]
  );

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Complete full-page same-tab linkWithRedirect / reauthenticateWithRedirect return
  useEffect(() => {
    if (redirectCheckedRef.current) return;
    redirectCheckedRef.current = true;

    const intent = readGoogleRedirectIntent();
    if (!intent || (intent.mode !== "link" && intent.mode !== "reauth_disconnect")) {
      return;
    }

    const completeRedirectAction = async () => {
      if (intent.mode === "link") {
        setConnectingGoogle(true);
      } else {
        setDisconnectingGoogle(true);
      }
      setFeedback(null);

      try {
        if (typeof (auth as any).authStateReady === "function") {
          await Promise.race([
            (auth as any).authStateReady(),
            new Promise<void>((resolve) => setTimeout(resolve, 2500)),
          ]);
        }

        const result = await getRedirectResult(auth);

        if (intent.mode === "reauth_disconnect") {
          clearGoogleRedirectIntent();
          if (!result?.user) {
            setFeedback({ type: "info", text: UNIFIED_AUTH_MESSAGES.GOOGLE_CANCELLED });
            await loadStatus();
            return;
          }
          const retryData = await callUnifiedGoogleApi({ action: "disconnect_google" });
          await auth.currentUser?.reload().catch(() => undefined);
          setConfirmDisconnect(false);
          const msg =
            retryData?.message ||
            "Google has been disconnected from your account. Your existing sign-in method remains active.";
          setFeedback({ type: "success", text: msg });
          toast.success(msg);
          await loadStatus();
          return;
        }

        // intent.mode === "link"
        const activeUser = result?.user || auth.currentUser;
        if (!result?.user) {
          const alreadyHasGoogle = Boolean(
            activeUser?.providerData?.some((p) => p.providerId === "google.com")
          );
          clearGoogleRedirectIntent();
          if (alreadyHasGoogle) {
            await finalizeServerGoogleLink(true);
          } else {
            setFeedback({ type: "info", text: UNIFIED_AUTH_MESSAGES.GOOGLE_CANCELLED });
            await loadStatus();
          }
          return;
        }

        const linkedGoogle = result.user.providerData.find(
          (p) => p.providerId === "google.com"
        );
        const linkedEmail = normalizeStudentEmail(linkedGoogle?.email || "");
        const expectedEmail = normalizeStudentEmail(intent.expectedEmail || "");
        const hasAnotherProvider = result.user.providerData.some(
          (p) => p.providerId !== "google.com"
        );

        if (expectedEmail && linkedEmail && linkedEmail !== expectedEmail) {
          if (hasAnotherProvider) {
            await unlink(result.user, "google.com").catch(() => undefined);
          }
          clearGoogleRedirectIntent();
          setFeedback({ type: "error", text: STUDENT_GOOGLE_ERROR_MESSAGES.EMAIL_MISMATCH });
          toast.error(STUDENT_GOOGLE_ERROR_MESSAGES.EMAIL_MISMATCH);
          await loadStatus();
          return;
        }

        clearGoogleRedirectIntent();
        await finalizeServerGoogleLink(true);
      } catch (err: any) {
        clearGoogleRedirectIntent();
        const code = String(err?.code || "").toLowerCase();
        if (code === "auth/provider-already-linked") {
          try {
            await finalizeServerGoogleLink(false);
            return;
          } catch (syncErr: any) {
            const msg = mapLinkError(syncErr);
            setFeedback({ type: "error", text: msg });
            toast.error(msg);
            await loadStatus();
            return;
          }
        }
        const user = auth.currentUser;
        const hasAnotherProvider = Boolean(
          user?.providerData?.some((p) => p.providerId !== "google.com")
        );
        if (
          intent.mode === "link" &&
          user &&
          hasAnotherProvider &&
          user.providerData.some((p) => p.providerId === "google.com") &&
          (err?.code === "EMAIL_MISMATCH" || err?.code === "UNVERIFIED_GOOGLE_EMAIL")
        ) {
          await unlink(user, "google.com").catch(() => undefined);
        }
        const msg = mapLinkError(err);
        setFeedback({ type: "error", text: msg });
        toast.error(msg);
        await loadStatus();
      } finally {
        redirectStartingRef.current = false;
        setConnectingGoogle(false);
        setDisconnectingGoogle(false);
      }
    };

    void completeRedirectAction();
  }, [callUnifiedGoogleApi, finalizeServerGoogleLink, loadStatus, toast]);

  const handleSendEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const clean = normalizeStudentEmail(emailInput);
    if (!isValidRealStudentEmail(clean)) {
      setFeedback({ type: "error", text: "Please enter a valid personal email address." });
      return;
    }
    setSendingCode(true);
    try {
      const data = await callUnifiedGoogleApi({
        action: "save_and_send_email_verification",
        email: clean,
      });
      if (data?.alreadyVerified) {
        setFeedback({ type: "success", text: data.message });
        toast.success(data.message);
        setEditingEmail(false);
        onEmailUpdated?.(clean);
      } else {
        setFeedback({ type: "info", text: data.message });
        toast.success(data.message);
        setOtpCode("");
      }
      await loadStatus();
    } catch (err: any) {
      const msg = err?.message || "Unable to send verification code right now.";
      setFeedback({ type: "error", text: msg });
      toast.error(msg);
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const cleanedCode = otpCode.replace(/\D/g, "").slice(0, 6);
    const pendingEmail = status?.pendingEmail || normalizeStudentEmail(emailInput);
    if (cleanedCode.length !== 6) {
      setFeedback({
        type: "error",
        text: "Please enter the 6-digit verification code sent to your email.",
      });
      return;
    }
    setVerifyingCode(true);
    try {
      const data = await callUnifiedGoogleApi({
        action: "verify_email_code",
        email: pendingEmail,
        code: cleanedCode,
      });
      setFeedback({ type: "success", text: data.message });
      toast.success(data.message);
      setOtpCode("");
      setEditingEmail(false);
      if (data?.email) onEmailUpdated?.(data.email);
      await loadStatus();
    } catch (err: any) {
      const msg = err?.message || "Unable to verify that code. Please try again.";
      setFeedback({ type: "error", text: msg });
      toast.error(msg);
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleConnectGoogle = async () => {
    const user = auth.currentUser;
    if (!user || !status || connectingGoogle || redirectStartingRef.current) return;
    setFeedback(null);

    if (!status.emailVerified || !status.profileEmail) {
      setFeedback({
        type: "error",
        text: STUDENT_GOOGLE_ERROR_MESSAGES.PROFILE_EMAIL_UNVERIFIED,
      });
      return;
    }

    // If Firebase Auth already has google.com attached to THIS exact UID, confirm metadata directly
    if (status.googleProviderLinkedInAuth && !status.googleConnected) {
      setConnectingGoogle(true);
      try {
        await finalizeServerGoogleLink(false);
      } catch (err: any) {
        const msg = mapLinkError(err);
        setFeedback({ type: "error", text: msg });
        toast.error(msg);
        await loadStatus();
      } finally {
        setConnectingGoogle(false);
      }
      return;
    }

    if (status.googleConnected) {
      setFeedback({ type: "info", text: STUDENT_GOOGLE_ERROR_MESSAGES.ALREADY_LINKED_TO_SELF });
      return;
    }

    redirectStartingRef.current = true;
    setConnectingGoogle(true);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({
      prompt: "select_account",
      login_hint: status.profileEmail,
    });

    saveGoogleRedirectIntent({
      mode: "link",
      expectedEmail: status.profileEmail,
    });

    try {
      await linkWithRedirect(user, provider);
      // Browser redirects full-page in the same tab to Google and returns to this settings page.
    } catch (err: any) {
      clearGoogleRedirectIntent();
      redirectStartingRef.current = false;
      const code = String(err?.code || "").toLowerCase();
      if (code === "auth/provider-already-linked") {
        try {
          await finalizeServerGoogleLink(false);
          return;
        } catch (syncErr: any) {
          const msg = mapLinkError(syncErr);
          setFeedback({ type: "error", text: msg });
          toast.error(msg);
          await loadStatus();
          return;
        } finally {
          setConnectingGoogle(false);
        }
      }

      const msg = mapLinkError(err);
      setFeedback({ type: "error", text: msg });
      toast.error(msg);
      setConnectingGoogle(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    const user = auth.currentUser;
    if (!user || !status || disconnectingGoogle || redirectStartingRef.current) return;
    setFeedback(null);

    if (!status.hasAlternativeSignIn) {
      setFeedback({ type: "error", text: STUDENT_GOOGLE_ERROR_MESSAGES.ONLY_SIGN_IN_METHOD });
      setConfirmDisconnect(false);
      return;
    }

    setDisconnectingGoogle(true);
    try {
      const data = await callUnifiedGoogleApi({ action: "disconnect_google" });
      await user.reload().catch(() => undefined);
      setConfirmDisconnect(false);
      const msg =
        data?.message ||
        "Google has been disconnected from your account. Your existing sign-in method remains active.";
      setFeedback({ type: "success", text: msg });
      toast.success(msg);
      await loadStatus();
    } catch (err: any) {
      if (err?.code === "RECENT_AUTH_REQUIRED") {
        try {
          redirectStartingRef.current = true;
          const provider = new GoogleAuthProvider();
          if (status.googleEmail) {
            provider.setCustomParameters({
              prompt: "select_account",
              login_hint: status.googleEmail,
            });
          } else {
            provider.setCustomParameters({ prompt: "select_account" });
          }
          saveGoogleRedirectIntent({
            mode: "reauth_disconnect",
            expectedEmail: status.googleEmail || status.profileEmail || null,
          });
          await reauthenticateWithRedirect(user, provider);
          return;
        } catch (reauthErr: any) {
          clearGoogleRedirectIntent();
          redirectStartingRef.current = false;
          const msg = mapLinkError(reauthErr);
          setFeedback({ type: "error", text: msg });
          toast.error(msg);
          return;
        }
      }
      const msg = err?.message || "Unable to disconnect your Google account right now.";
      setFeedback({ type: "error", text: msg });
      toast.error(msg);
    } finally {
      if (!redirectStartingRef.current) {
        setDisconnectingGoogle(false);
      }
    }
  };

  const showEmailEditor =
    editingEmail || !status?.profileEmail || (!status.emailVerified && !status.pendingEmail);

  return (
    <section
      aria-labelledby="account-signin-methods-heading"
      className="bg-white dark:bg-[#111114] rounded-2xl border border-slate-200/80 dark:border-zinc-800 p-6 sm:p-8 shadow-2xs space-y-5"
    >
      <div className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-zinc-800 pb-4">
        <div>
          <h2
            id="account-signin-methods-heading"
            className="text-base sm:text-lg font-bold text-[#14284B] dark:text-zinc-100"
          >
            Account &amp; Sign-in Methods
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Update or verify your account email independently, then optionally connect Google sign-in on your existing account without changing your account ID or records.
          </p>
        </div>
        <ShieldCheck size={20} className="text-[#14284B] dark:text-zinc-300 shrink-0 mt-0.5" />
      </div>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-start gap-2.5 border ${
            feedback.type === "success"
              ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300"
              : feedback.type === "error"
              ? "bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-[#B91C1C] dark:text-red-300"
              : "bg-slate-50 dark:bg-zinc-900/70 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
          ) : (
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div className="py-6 flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
          <Loader2 size={15} className="animate-spin" />
          <span>Loading sign-in methods...</span>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-[#F8FAFC]/50 dark:bg-[#09090B]/40 overflow-hidden">
          {/* 1. Email Verification Row */}
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 flex items-center justify-center shrink-0">
                  <Mail size={16} className="text-[#14284B] dark:text-zinc-300" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Email Address
                    </h3>
                    {status?.emailVerified ? (
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                        <CheckCircle2 size={12} />
                        Verified
                      </span>
                    ) : status?.profileEmail || status?.pendingEmail ? (
                      <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                        <AlertCircle size={12} />
                        Unverified
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Not added
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 mt-0.5">
                    {status?.profileEmail
                      ? status.profileEmail
                      : "Add and verify your email address to connect Google sign-in."}
                  </p>
                </div>
              </div>

              {status?.profileEmail && !showEmailEditor && !status.googleConnected && (
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput(status.profileEmail);
                    setEditingEmail(true);
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer self-start sm:self-center"
                >
                  Change Email
                </button>
              )}
            </div>

            {showEmailEditor && !status?.googleConnected && (
              <form onSubmit={handleSendEmailCode} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="name@gmail.com"
                  aria-label="Account email address"
                  className="flex-1 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-slate-900 dark:text-zinc-100 outline-none focus:border-[#14284B] focus:ring-2 focus:ring-[#14284B]/15"
                />
                <button
                  type="submit"
                  disabled={sendingCode}
                  className="px-4 py-2 rounded-lg bg-[#14284B] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {sendingCode && <Loader2 size={13} className="animate-spin" />}
                  <span>{status?.pendingEmail ? "Resend Code" : "Send Verification Code"}</span>
                </button>
                {editingEmail && status?.profileEmail && (
                  <button
                    type="button"
                    onClick={() => setEditingEmail(false)}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </form>
            )}

            {status?.pendingEmail && (
              <form
                onSubmit={handleVerifyEmailCode}
                className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3.5 space-y-2.5"
              >
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  Enter the 6-digit verification code sent to{" "}
                  <strong className="text-slate-900 dark:text-white">{status.pendingEmail}</strong>:
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="6-digit code"
                    aria-label="Email verification code"
                    className="w-full sm:w-44 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm font-mono tracking-widest text-slate-900 dark:text-white outline-none focus:border-[#14284B]"
                  />
                  <button
                    type="submit"
                    disabled={verifyingCode || otpCode.length !== 6}
                    className="px-4 py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {verifyingCode && <Loader2 size={13} className="animate-spin" />}
                    <span>Verify Email</span>
                  </button>
                  <button
                    type="button"
                    disabled={sendingCode}
                    onClick={() => {
                      setEmailInput(status.pendingEmail || "");
                      setEditingEmail(true);
                    }}
                    className="px-3 py-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:underline cursor-pointer"
                  >
                    Resend / Edit
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* 2. Google Account Row */}
          <div className="p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 flex items-center justify-center shrink-0">
                  <GoogleBrandIcon className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      Google Account
                    </h3>
                    {status?.googleConnected ? (
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                        <CheckCircle2 size={12} />
                        Connected
                      </span>
                    ) : status?.needsAttention ? (
                      <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                        <AlertCircle size={12} />
                        Connection requires attention
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Not connected
                      </span>
                    )}
                  </div>

                  {status?.googleConnected && status.googleEmail ? (
                    <p className="text-xs text-slate-600 dark:text-zinc-300 mt-0.5">
                      Connected to <strong className="text-slate-900 dark:text-white">{status.googleEmail}</strong>. You can sign in directly with Continue with Google or Google One Tap.
                    </p>
                  ) : status?.needsAttention ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                      Your Google sign-in link needs to be confirmed so it stays synced with your profile.
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      {status?.emailVerified
                        ? `Connect the Google account matching ${status.profileEmail} to sign in seamlessly without creating a duplicate account.`
                        : "Verify your email address above before connecting your Google account."}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {status?.googleConnected ? (
                  <button
                    type="button"
                    disabled={disconnectingGoogle}
                    onClick={() => setConfirmDisconnect((v) => !v)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-red-300 hover:text-[#B91C1C] dark:hover:border-red-800 dark:hover:text-red-400 text-xs font-semibold text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <Unlink size={13} />
                    <span>Disconnect Google</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={connectingGoogle || !status?.emailVerified}
                    onClick={() => void handleConnectGoogle()}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-900 dark:text-zinc-100 inline-flex items-center gap-2 shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    {connectingGoogle ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <GoogleBrandIcon className="w-4 h-4" />
                    )}
                    <span>
                      {connectingGoogle
                        ? "Connecting..."
                        : status?.needsAttention
                        ? "Confirm Google Connection"
                        : "Connect Google Account"}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {confirmDisconnect && status?.googleConnected && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 space-y-2.5 text-xs">
                {status.hasAlternativeSignIn ? (
                  <>
                    <p className="text-slate-700 dark:text-zinc-200 leading-relaxed">
                      Disconnecting Google removes Google sign-in from your account. Your records and permissions remain untouched, and you can continue signing in with your password or access code.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={disconnectingGoogle}
                        onClick={() => void handleDisconnectGoogle()}
                        className="px-3.5 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        {disconnectingGoogle && <Loader2 size={12} className="animate-spin" />}
                        <span>Confirm Disconnect</span>
                      </button>
                      <button
                        type="button"
                        disabled={disconnectingGoogle}
                        onClick={() => setConfirmDisconnect(false)}
                        className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-[#B91C1C] dark:text-red-300 font-medium">
                    {STUDENT_GOOGLE_ERROR_MESSAGES.ONLY_SIGN_IN_METHOD}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

export default AccountSignInMethods;
