import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, MailX } from 'lucide-react';
import LegalDocumentShell from '../components/legal/LegalDocumentShell';
import { submitNewsletterUnsubscribe } from '../lib/legalConsent';

const Unsubscribe: React.FC = () => {
  const [searchParams] = useSearchParams();
  const tokenFromUrl = (searchParams.get('token') || '').trim();
  const emailFromUrl = (searchParams.get('email') || '').trim();

  const [email, setEmail] = useState(emailFromUrl);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!tokenFromUrl) return;
    let active = true;
    const processToken = async () => {
      setSubmitting(true);
      try {
        const res = await submitNewsletterUnsubscribe({
          token: tokenFromUrl,
          email: emailFromUrl || undefined,
        });
        if (active) {
          setStatus('success');
          setMessage(res.message);
        }
      } catch (err) {
        if (active) {
          setStatus('error');
          setMessage(
            err instanceof Error
              ? err.message
              : 'We could not process that unsubscribe link automatically. Enter your email below.'
          );
        }
      } finally {
        if (active) setSubmitting(false);
      }
    };
    void processToken();
    return () => {
      active = false;
    };
  }, [tokenFromUrl, emailFromUrl]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatus('idle');
    setMessage('');
    try {
      const res = await submitNewsletterUnsubscribe({ email });
      setStatus('success');
      setMessage(res.message);
    } catch (err) {
      setStatus('error');
      setMessage(
        err instanceof Error
          ? err.message
          : 'Unable to update your subscription right now. Please email privacy@jaystarblissstudios.com.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <LegalDocumentShell
      seoTitle="Unsubscribe from Marketing Emails | Jaystarbliss Studios"
      seoDescription="Withdraw marketing newsletter consent and stop promotional emails from Jaystarbliss Studios at any time."
      eyebrow="Marketing Consent Withdrawal"
      title="Unsubscribe from Newsletters"
      subtitle="Withdraw your consent to receive Jaystarbliss Studios promotional emails and newsletter updates at any time. Essential account, enrolment, and billing notices remain unaffected."
      frameworkNote="Immediate Opt-Out · NDPA 2023 Consent Withdrawal"
    >
      {(identity) => (
        <div className="py-4 space-y-6">
          {status === 'success' ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    You have been unsubscribed
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                    {message}
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                Note: If you hold an active student, parent, school, or tutor account with {identity.brandName}, you will still receive essential transactional notices such as login verification, payment receipts, and class schedule updates.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/"
                  className="px-4 py-2.5 rounded-lg bg-brand-slate text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
                >
                  Return to Home
                </Link>
                <Link
                  to="/privacy-request"
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
                >
                  Submit a Data Privacy Request
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleManualSubmit} className="space-y-5 max-w-lg">
              <div>
                <label
                  htmlFor="unsubscribe-email"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-2"
                >
                  Email Address to Unsubscribe <span className="text-brand-red">*</span>
                </label>
                <input
                  id="unsubscribe-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-brand-red"
                />
              </div>

              {status === 'error' && message && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
                >
                  {message}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-brand-red text-white text-sm font-bold hover:bg-red-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Updating preferences...
                  </>
                ) : (
                  <>
                    <MailX className="w-4 h-4" />
                    Unsubscribe from Promotional Emails
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      )}
    </LegalDocumentShell>
  );
};

export default Unsubscribe;
