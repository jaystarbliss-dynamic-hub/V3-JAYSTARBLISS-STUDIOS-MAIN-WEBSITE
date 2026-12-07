import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import LegalDocumentShell from '../components/legal/LegalDocumentShell';
import { type PrivacyRequestType, submitPrivacyRequest } from '../lib/legalConsent';

const REQUEST_TYPE_OPTIONS: Array<{
  value: PrivacyRequestType;
  label: string;
  description: string;
}> = [
  {
    value: 'ACCESS',
    label: 'Access my personal data',
    description: 'Request confirmation and a copy of personal data held by Jaystarbliss Studios.',
  },
  {
    value: 'RECTIFICATION',
    label: 'Correct inaccurate data',
    description: 'Update or correct incomplete or inaccurate profile, student, or billing records.',
  },
  {
    value: 'ERASURE',
    label: 'Request deletion / erasure',
    description: 'Request deletion of personal data where no legal or statutory retention duty applies.',
  },
  {
    value: 'WITHDRAW_CONSENT',
    label: 'Withdraw consent (marketing or student media)',
    description: 'Withdraw optional consent for marketing communications or public student media showcase.',
  },
  {
    value: 'OBJECTION',
    label: 'Object to or restrict processing',
    description: 'Object to specific processing activities or ask us to restrict processing pending review.',
  },
  {
    value: 'PORTABILITY',
    label: 'Data portability export',
    description: 'Request a structured, machine-readable copy of eligible personal data you supplied.',
  },
  {
    value: 'COMPLAINT',
    label: 'Lodge a data-protection complaint',
    description: 'Report a privacy concern or suspected unauthorised access to our Data Protection Desk.',
  },
];

const ROLE_OPTIONS = [
  'Parent / Guardian',
  'Student (18+)',
  'School Administrator',
  'Tutor / Applicant',
  'Client / Website Visitor',
];

const PrivacyRequest: React.FC = () => {
  const [requestType, setRequestType] = useState<PrivacyRequestType>('ACCESS');
  const [requesterName, setRequesterName] = useState('');
  const [requesterEmail, setRequesterEmail] = useState('');
  const [requesterRole, setRequesterRole] = useState(ROLE_OPTIONS[0]);
  const [studentOrAccountRef, setStudentOrAccountRef] = useState('');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    referenceCode: string;
    submittedAt: string;
    message: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await submitPrivacyRequest({
        requestType,
        requesterName,
        requesterEmail,
        requesterRole,
        studentOrAccountRef,
        details,
      });
      setConfirmation({
        referenceCode: res.referenceCode,
        submittedAt: res.submittedAt,
        message: res.message,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not submit your request right now. Please email privacy@jaystarblissstudios.com.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <LegalDocumentShell
      seoTitle="Data Privacy Request Center | Jaystarbliss Studios"
      seoDescription="Submit an NDPA 2023 Data Subject Rights request for access, correction, erasure, portability, consent withdrawal, or a privacy complaint."
      eyebrow="Data Subject Rights Portal"
      title="Data Privacy Request Center"
      subtitle="Exercise your rights under the Nigeria Data Protection Act (NDPA) 2023. Every request is assigned a tracked reference number and routed directly to our Data Protection Desk."
      frameworkNote="Standard Response Window: Within 30 Calendar Days"
    >
      {(identity) => (
        <div className="py-2">
          {confirmation ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-6 sm:p-8 space-y-5">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    Request Logged
                  </p>
                  <h2 className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white">
                    Reference: <span className="font-mono">{confirmation.referenceCode}</span>
                  </h2>
                  <p className="mt-2 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                    {confirmation.message}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 text-sm text-slate-600 dark:text-zinc-400 space-y-1.5">
                <p>
                  <strong className="text-slate-900 dark:text-zinc-100">Submitted:</strong>{' '}
                  {new Date(confirmation.submittedAt).toLocaleString()}
                </p>
                <p>
                  <strong className="text-slate-900 dark:text-zinc-100">What happens next:</strong>{' '}
                  We may verify your identity (or parental/school authority for minor records) before releasing or modifying account data, and will respond without undue delay — ordinarily within 30 calendar days.
                </p>
                <p>
                  <strong className="text-slate-900 dark:text-zinc-100">Follow-up contact:</strong>{' '}
                  Quote <span className="font-mono font-semibold">{confirmation.referenceCode}</span>{' '}
                  when emailing{' '}
                  <a
                    href={`mailto:${identity.privacyEmail}`}
                    className="text-brand-red font-semibold hover:underline"
                  >
                    {identity.privacyEmail}
                  </a>
                  .
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmation(null);
                    setDetails('');
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Submit another request
                </button>
                <Link
                  to="/privacy-policy"
                  className="px-4 py-2.5 rounded-lg bg-brand-slate text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
                >
                  Back to Privacy Policy
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-3">
                  1. Select Request Type <span className="text-brand-red">*</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {REQUEST_TYPE_OPTIONS.map((opt) => {
                    const selected = requestType === opt.value;
                    return (
                      <label
                        key={opt.value}
                        className={`rounded-xl border p-3.5 cursor-pointer transition-colors ${
                          selected
                            ? 'border-brand-red bg-red-50/50 dark:bg-red-950/20'
                            : 'border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-900/50 hover:border-slate-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="radio"
                            name="requestType"
                            value={opt.value}
                            checked={selected}
                            onChange={() => setRequestType(opt.value)}
                            className="mt-1 accent-[#B91C1C]"
                          />
                          <div>
                            <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                              {opt.label}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                              {opt.description}
                            </p>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="dsr-name"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-2"
                  >
                    Full Name <span className="text-brand-red">*</span>
                  </label>
                  <input
                    id="dsr-name"
                    type="text"
                    required
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                    placeholder="e.g. Amina Bello"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-brand-red"
                  />
                </div>

                <div>
                  <label
                    htmlFor="dsr-email"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-2"
                  >
                    Email Address <span className="text-brand-red">*</span>
                  </label>
                  <input
                    id="dsr-email"
                    type="email"
                    required
                    value={requesterEmail}
                    onChange={(e) => setRequesterEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-brand-red"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="dsr-role"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-2"
                  >
                    Your Relationship to {identity.brandName} <span className="text-brand-red">*</span>
                  </label>
                  <select
                    id="dsr-role"
                    value={requesterRole}
                    onChange={(e) => setRequesterRole(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-brand-red"
                  >
                    {ROLE_OPTIONS.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="dsr-ref"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-2"
                  >
                    Student Name, Access Code, or School (Optional)
                  </label>
                  <input
                    id="dsr-ref"
                    type="text"
                    value={studentOrAccountRef}
                    onChange={(e) => setStudentOrAccountRef(e.target.value)}
                    placeholder="Helps locate linked student or school records"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-brand-red"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="dsr-details"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-300 mb-2"
                >
                  Request Details <span className="text-brand-red">*</span>
                </label>
                <textarea
                  id="dsr-details"
                  rows={5}
                  required
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Describe the specific records, correction, deletion, or consent withdrawal you are requesting..."
                  className="w-full p-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-brand-red leading-relaxed"
                />
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
                >
                  {errorMsg}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2">
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed max-w-md">
                  Information entered here is used solely to verify and fulfil your privacy request under the NDPA 2023. Need to unsubscribe from newsletters only? Use our{' '}
                  <Link to="/unsubscribe" className="text-brand-red font-semibold hover:underline">
                    Unsubscribe page
                  </Link>
                  .
                </p>

                <button
                  type="submit"
                  disabled={submitting}
                  className="shrink-0 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-brand-red text-white text-sm font-bold hover:bg-red-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      Submit Privacy Request
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Statutory NDPC Escalation Info */}
          <div className="mt-10 pt-8 border-t border-slate-200 dark:border-zinc-800 space-y-2 text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
            <p className="font-bold uppercase tracking-wider text-slate-900 dark:text-zinc-100">
              Right to Lodge a Complaint with the NDPC
            </p>
            <p>
              We aim to resolve every privacy enquiry promptly and transparently. If you remain dissatisfied after contacting{' '}
              <a
                href={`mailto:${identity.privacyEmail}`}
                className="text-brand-red font-semibold hover:underline"
              >
                {identity.privacyEmail}
              </a>
              , you have the statutory right to lodge a complaint with the{' '}
              <a
                href={identity.ndpcPortalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-brand-red font-semibold hover:underline"
              >
                Nigeria Data Protection Commission (NDPC)
                <ExternalLink className="w-3 h-3" />
              </a>
              .
            </p>
          </div>
        </div>
      )}
    </LegalDocumentShell>
  );
};

export default PrivacyRequest;
