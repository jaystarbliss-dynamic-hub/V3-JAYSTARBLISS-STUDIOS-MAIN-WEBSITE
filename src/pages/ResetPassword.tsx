import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { confirmPasswordReset, verifyPasswordResetCode } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { auth } from '../lib/firebase';

type PageStage = 'verifying' | 'form' | 'success' | 'invalid';

interface PasswordRuleStatus {
  label: string;
  met: boolean;
}

function evaluatePasswordStrength(password: string): {
  rules: PasswordRuleStatus[];
  score: number;
  label: string;
  barColor: string;
  valid: boolean;
} {
  const rules: PasswordRuleStatus[] = [
    { label: 'At least 8 characters', met: password.length >= 8 },
    { label: 'Contains an uppercase letter (A-Z)', met: /[A-Z]/.test(password) },
    { label: 'Contains a lowercase letter (a-z)', met: /[a-z]/.test(password) },
    { label: 'Contains a number (0-9)', met: /[0-9]/.test(password) },
  ];
  const score = rules.filter((r) => r.met).length;
  const label =
    score <= 1 ? 'Weak' : score === 2 ? 'Fair' : score === 3 ? 'Good' : 'Strong';
  const barColor =
    score <= 1
      ? 'bg-red-500'
      : score === 2
      ? 'bg-amber-500'
      : score === 3
      ? 'bg-blue-500'
      : 'bg-emerald-600';

  return {
    rules,
    score,
    label,
    barColor,
    valid: rules.every((r) => r.met),
  };
}

function mapFirebaseResetError(code?: string): string {
  switch (code) {
    case 'auth/expired-action-code':
      return 'This password reset link has expired. For your security, reset links expire after 1 hour. Please request a fresh link from the portal sign-in page.';
    case 'auth/invalid-action-code':
      return 'This password reset link is invalid or has already been used. Please request a new password reset link.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact Jaystarbliss Studios support for assistance.';
    case 'auth/user-not-found':
      return 'We could not find an active account for this reset link. Please request a new link or contact support.';
    case 'auth/weak-password':
      return 'Please choose a stronger password that meets all listed security requirements.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to the authentication server. Please check your internet connection and try again.';
    default:
      return 'We could not complete your password reset with this link. Please request a fresh link from the portal login page.';
  }
}

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const oobCode = useMemo(
    () => (searchParams.get('oobCode') || '').trim(),
    [searchParams]
  );
  const mode = useMemo(
    () => (searchParams.get('mode') || 'resetPassword').trim(),
    [searchParams]
  );

  const [stage, setStage] = useState<PageStage>('verifying');
  const [accountEmail, setAccountEmail] = useState<string>('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const strength = useMemo(() => evaluatePasswordStrength(newPassword), [newPassword]);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  useEffect(() => {
    let active = true;

    async function verifyCode() {
      if (!oobCode || (mode && mode !== 'resetPassword')) {
        if (!active) return;
        setErrorMessage(
          'This password reset link is incomplete or missing its security code. Please request a fresh password reset link from the portal sign-in page.'
        );
        setStage('invalid');
        return;
      }

      try {
        const verifiedEmail = await verifyPasswordResetCode(auth, oobCode);
        if (!active) return;
        setAccountEmail(verifiedEmail || '');
        setErrorMessage('');
        setStage('form');
      } catch (err: any) {
        if (!active) return;
        setErrorMessage(mapFirebaseResetError(err?.code));
        setStage('invalid');
      }
    }

    verifyCode();
    return () => {
      active = false;
    };
  }, [oobCode, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!strength.valid) {
      setErrorMessage('Please meet all password requirements before saving your new password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('The two passwords do not match. Please check and try again.');
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setStage('success');
    } catch (err: any) {
      const code = String(err?.code || '');
      const friendly = mapFirebaseResetError(code);
      setErrorMessage(friendly);
      if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        setStage('invalid');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between px-4 py-10 sm:px-6 lg:px-8">
      <div className="max-w-md w-full mx-auto">
        <div className="mb-8 text-center">
          <Link to="/" className="inline-flex items-center gap-3 group">
            <img
              src="/logo.png"
              alt="Jaystarbliss Studios"
              className="h-11 w-11 rounded-xl object-contain bg-white p-1.5 border border-slate-200 shadow-sm"
            />
            <div className="text-left">
              <div className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                Jaystarbliss Studios
              </div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Portal Account Security
              </div>
            </div>
          </Link>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-red-700 via-red-600 to-slate-900" />

          <div className="p-6 sm:p-8">
            {stage === 'verifying' && (
              <div className="py-10 text-center space-y-4">
                <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-red-600">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
                <div>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                    Verifying Reset Link
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    Please wait while we validate your one-time password reset token.
                  </p>
                </div>
              </div>
            )}

            {stage === 'invalid' && (
              <div className="space-y-5">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 flex items-center justify-center text-red-600 shrink-0">
                    <AlertCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                      Reset Link Unavailable
                    </h1>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {errorMessage}
                    </p>
                  </div>
                </div>

                <div className="pt-2 flex flex-col gap-3">
                  <button
                    type="button"
                    onClick={() => navigate('/portal')}
                    className="w-full py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
                  >
                    <KeyRound className="w-4 h-4" />
                    Request a New Reset Link
                  </button>
                  <Link
                    to="/"
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium text-sm transition-colors flex items-center justify-center gap-2"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Return to Homepage
                  </Link>
                </div>
              </div>
            )}

            {stage === 'form' && (
              <form onSubmit={handleSubmit} className="space-y-5" noValidate>
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-red-600 dark:text-red-400 mb-2">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verified Reset Request
                  </div>
                  <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                    Choose a New Password
                  </h1>
                  {accountEmail && (
                    <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                      Setting a new password for{' '}
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {accountEmail}
                      </span>
                    </p>
                  )}
                </div>

                {errorMessage && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label
                      htmlFor="reset-new-password"
                      className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                    >
                      New Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reset-new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        required
                        placeholder="Enter a strong new password"
                        className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((v) => !v)}
                        aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {newPassword.length > 0 && (
                      <div className="mt-2.5 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500 dark:text-slate-400">Password strength</span>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {strength.label}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-200 ${strength.barColor}`}
                            style={{ width: `${(strength.score / 4) * 100}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <ul className="mt-3 space-y-1.5 text-xs">
                      {strength.rules.map((rule) => (
                        <li
                          key={rule.label}
                          className={`flex items-center gap-2 ${
                            rule.met
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              rule.met ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-300 dark:text-slate-600'
                            }`}
                          />
                          <span>{rule.label}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <label
                      htmlFor="reset-confirm-password"
                      className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                    >
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reset-confirm-password"
                        type={showConfirmPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        required
                        placeholder="Re-enter your new password"
                        className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {confirmPassword.length > 0 && !passwordsMatch && (
                      <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">
                        Passwords do not match yet.
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !strength.valid || !passwordsMatch}
                  className="w-full py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Updating Password...
                    </>
                  ) : (
                    'Save New Password'
                  )}
                </button>
              </form>
            )}

            {stage === 'success' && (
              <div className="py-4 text-center space-y-5">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center text-emerald-600">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                    Password Updated
                  </h1>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Your Jaystarbliss Studios portal password has been changed successfully. You can now sign in with your new password.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/portal')}
                  className="w-full py-3 px-4 rounded-xl bg-slate-900 dark:bg-red-600 hover:bg-slate-800 dark:hover:bg-red-700 text-white font-semibold text-sm transition-colors"
                >
                  Continue to Portal Sign In
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <footer className="mt-8 text-center text-xs text-slate-500 dark:text-slate-400">
        Need help accessing your account? Contact{' '}
        <a
          href="mailto:jaystarblissstudios@gmail.com"
          className="text-red-600 dark:text-red-400 hover:underline font-medium"
        >
          jaystarblissstudios@gmail.com
        </a>
      </footer>
    </div>
  );
}
