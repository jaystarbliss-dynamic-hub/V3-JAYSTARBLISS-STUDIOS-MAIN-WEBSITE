import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { sendEmailVerification } from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  GraduationCap,
  Lock,
  MailCheck,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import SEO from '../ui/SEO';
import {
  type IndividualStudentOnboardingState,
  getAgreementStatusLabel,
  getApplicationStatusLabel,
  getPaymentStatusLabel,
  getPortalAccessStatusLabel,
} from '../../lib/individualOnboarding';
import type { StudentOnboardingNotification } from '../../hooks/useIndividualStudentOnboarding';

interface Props {
  state: IndividualStudentOnboardingState;
  notifications: StudentOnboardingNotification[];
}

const formatNaira = (n: number) =>
  `₦${Math.max(0, Number(n || 0)).toLocaleString('en-NG', { maximumFractionDigits: 0 })}`;

export const RestrictedStudentOnboardingDashboard: React.FC<Props> = ({
  state,
  notifications,
}) => {
  const { toast } = useToast();
  const [resendingEmail, setResendingEmail] = useState(false);

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setResendingEmail(true);
    try {
      await sendEmailVerification(auth.currentUser);
      toast.success('Verification email sent. Please check your inbox and spam folder.');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to send verification email right now.');
    } finally {
      setResendingEmail(false);
    }
  };

  const step1Done = true;
  const step2Done = state.applicationStatus === 'approved';
  const step3Done = state.agreementStatus === 'signed';
  const step4Done = state.paymentStatus === 'paid' && state.portalAccessStatus === 'active';

  const steps = [
    {
      num: 1,
      title: 'Application Submitted',
      desc: 'Your student account is active and your application is on file.',
      done: step1Done,
      active: !step2Done && state.applicationStatus !== 'rejected',
    },
    {
      num: 2,
      title: 'Admissions Review & Programme',
      desc:
        state.applicationStatus === 'approved'
          ? `Approved for ${state.approvedProgramTitle || 'your assigned programme'}.`
          : state.applicationStatus === 'changes_requested'
          ? 'Admissions requested an update to your application details.'
          : state.applicationStatus === 'rejected'
          ? 'Application was not approved.'
          : 'Our team is reviewing your application and confirming your programme.',
      done: step2Done,
      active: !step2Done && state.applicationStatus !== 'rejected',
    },
    {
      num: 3,
      title: 'Agreement Review & Signature',
      desc:
        state.agreementStatus === 'signed'
          ? 'Programme agreement electronically signed.'
          : state.agreementStatus === 'sent'
          ? 'An agreement is ready for your review and signature.'
          : state.agreementStatus === 'declined'
          ? 'Agreement was declined. Contact admissions if you need a revised copy.'
          : 'Waiting for Jaystarbliss Studios to send your agreement.',
      done: step3Done,
      active: step2Done && !step3Done,
    },
    {
      num: 4,
      title: 'Programme Payment & Activation',
      desc:
        step4Done
          ? 'Payment verified. Full student learning facilities unlocked.'
          : state.paymentEligibility.canPay
          ? 'Ready for payment in your Billing Center to unlock full portal access.'
          : 'Payment unlocks once your application is approved, your agreement is signed, and your fee invoice is issued.',
      done: step4Done,
      active: step2Done && step3Done && !step4Done,
    },
  ];

  const appBadgeClass =
    state.applicationStatus === 'approved'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60'
      : state.applicationStatus === 'rejected'
      ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800/60'
      : state.applicationStatus === 'changes_requested'
      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60'
      : 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60';

  const agreementBadgeClass =
    state.agreementStatus === 'signed'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60'
      : state.agreementStatus === 'sent'
      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60'
      : state.agreementStatus === 'declined'
      ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800/60'
      : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700';

  const paymentBadgeClass =
    state.paymentStatus === 'paid'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60'
      : state.paymentEligibility.canPay
      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60'
      : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700';

  return (
    <div className="space-y-6 pb-10">
      <SEO
        title="Student Onboarding Portal | Jaystarbliss Studios"
        description="Track your application review, agreements, and approved programme billing."
        noindex={true}
      />

      {/* Top Welcome & Account Identity Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="h-12 w-12 rounded-2xl bg-brand-red/10 border border-brand-red/20 text-brand-red flex items-center justify-center shrink-0">
              <GraduationCap size={24} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-tight">
                  Welcome, {state.fullName}
                </h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700">
                  <Lock size={11} /> {getPortalAccessStatusLabel(state.portalAccessStatus)}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                {state.email}
                {state.academicLevel ? ` · ${state.academicLevel}` : ''}
              </p>
              <p className="text-xs text-slate-600 dark:text-zinc-300 mt-2 max-w-2xl leading-relaxed">
                Your student login account is active in onboarding mode. While your application is being processed, you have access to your{' '}
                <strong>Dashboard</strong>, <strong>Agreements &amp; Documents</strong>, and{' '}
                <strong>Billing Center</strong>. Full learning facilities unlock automatically once your application is approved, your agreement is signed, and your approved programme fee is verified.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-col gap-2 shrink-0">
            <Link
              to="/portal/student/agreements"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90 transition-all"
            >
              <FileCheck2 size={14} /> Agreements &amp; Documents <ArrowRight size={13} />
            </Link>
            <Link
              to="/portal/student/payments"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-red text-white text-xs font-bold hover:bg-red-700 transition-all"
            >
              <CreditCard size={14} /> Billing Center <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        {/* Email verification status — strictly separated from administrative approval */}
        {!state.emailVerified && auth.currentUser && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-zinc-300">
              <MailCheck size={16} className="text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
              <span>
                <strong>Email Verification Recommended:</strong> Please verify your email address ({state.email}) so you never miss admission or agreement updates. Verifying your email confirms your contact address and is separate from administrative admissions approval.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleResendVerification()}
              disabled={resendingEmail}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 shrink-0 cursor-pointer disabled:opacity-50"
            >
              {resendingEmail ? 'Sending…' : 'Resend Verification Email'}
            </button>
          </div>
        )}
      </div>

      {/* Special Notice Banner for Changes Requested or Rejection */}
      {state.applicationStatus === 'changes_requested' && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3">
          <AlertCircle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-bold">Additional Information Requested by Admissions</p>
            <p>
              {state.changesRequestedNote ||
                state.adminNotes ||
                'Our admissions team reviewed your application and requested clarification. Please check your Agreements & Documents or email for details.'}
            </p>
          </div>
        </div>
      )}

      {state.applicationStatus === 'rejected' && (
        <div className="rounded-2xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-4 flex items-start gap-3">
          <XCircle size={18} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="text-xs text-red-900 dark:text-red-200 space-y-1">
            <p className="font-bold">Application Not Approved</p>
            <p>
              {state.rejectionReason ||
                state.adminNotes ||
                'Your application was not approved at this time. Please contact Jaystarbliss Studios admissions for guidance.'}
            </p>
          </div>
        </div>
      )}

      {/* Separated Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Application Status
          </span>
          <div className="mt-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${appBadgeClass}`}>
              {state.applicationStatus === 'approved' ? <CheckCircle2 size={13} /> : <Clock size={13} />}
              {getApplicationStatusLabel(state.applicationStatus)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Agreement Status
          </span>
          <div className="mt-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${agreementBadgeClass}`}>
              <FileCheck2 size={13} />
              {getAgreementStatusLabel(state.agreementStatus)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Payment Status
          </span>
          <div className="mt-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${paymentBadgeClass}`}>
              <CreditCard size={13} />
              {getPaymentStatusLabel(state.paymentStatus)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Portal Access
          </span>
          <div className="mt-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700">
              <ShieldCheck size={13} />
              {getPortalAccessStatusLabel(state.portalAccessStatus)}
            </span>
          </div>
        </div>
      </div>

      {/* Onboarding Progress Steps */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 sm:p-6">
        <h2 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider mb-4">
          Onboarding Progress
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
          {steps.map((step) => (
            <div
              key={step.num}
              className={`rounded-xl border p-4 transition-all ${
                step.done
                  ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                  : step.active
                  ? 'border-brand-red/40 bg-red-50/30 dark:bg-red-950/10'
                  : 'border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span
                  className={`h-6 w-6 rounded-full text-[11px] font-black flex items-center justify-center ${
                    step.done
                      ? 'bg-emerald-600 text-white'
                      : step.active
                      ? 'bg-brand-red text-white'
                      : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300'
                  }`}
                >
                  {step.done ? <CheckCircle2 size={13} /> : step.num}
                </span>
                <span className="text-[10px] font-bold uppercase text-slate-400">
                  {step.done ? 'Completed' : step.active ? 'Current' : 'Upcoming'}
                </span>
              </div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">{step.title}</h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                {step.desc}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Programme Details + Next Actions + Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Programme & Application Summary */}
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-3">
            <h2 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
              <BookOpen size={16} className="text-brand-red" />
              {state.applicationStatus === 'approved'
                ? 'Approved Programme & Billing Summary'
                : 'Your Submitted Application Details'}
            </h2>
          </div>

          {state.applicationStatus === 'approved' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  Assigned Programme
                </span>
                <h3 className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                  {state.approvedProgramTitle || 'Assigned Learning Programme'}
                </h3>
                {state.approvedProgramDescription && (
                  <p className="text-xs text-slate-600 dark:text-zinc-300 mt-1">
                    {state.approvedProgramDescription}
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Approved Fee</span>
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {state.approvedFee > 0 ? formatNaira(state.approvedFee) : 'Pending invoice'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Payment Terms</span>
                    <strong className="text-slate-900 dark:text-white">
                      {state.paymentTerms || state.billingCycle || 'Per approved schedule'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Balance Due</span>
                    <strong className="font-mono text-brand-red dark:text-red-400">
                      {state.approvedFee > 0 ? formatNaira(state.remainingBalance) : '—'}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Next Action Callout */}
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="text-xs text-slate-700 dark:text-zinc-300">
                  <p className="font-bold text-slate-900 dark:text-white">Next Required Step</p>
                  <p className="mt-0.5">{state.paymentEligibility.message}</p>
                </div>
                {state.agreementStatus !== 'signed' ? (
                  <Link
                    to="/portal/student/agreements"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red text-white text-xs font-bold hover:bg-red-700 shrink-0"
                  >
                    Review &amp; Sign Agreement <ArrowRight size={13} />
                  </Link>
                ) : state.paymentEligibility.canPay ? (
                  <Link
                    to="/portal/student/payments"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shrink-0"
                  >
                    Proceed to Payment <ArrowRight size={13} />
                  </Link>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Academic Level</span>
                  <p className="font-bold text-slate-900 dark:text-white mt-0.5">
                    {state.academicLevel || 'Not specified'}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Phone Contact</span>
                  <p className="font-bold text-slate-900 dark:text-white mt-0.5">
                    {state.phone || 'Not specified'}
                    {state.parentPhone ? ` · Guardian: ${state.parentPhone}` : ''}
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800">
                <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">
                  Requested Programmes / Subjects of Interest
                </span>
                {state.requestedSubjects.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {state.requestedSubjects.map((s) => (
                      <span
                        key={s}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-[11px] font-semibold text-slate-700 dark:text-zinc-200"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500">Submitted for academic placement review.</p>
                )}
              </div>

              {state.additionalInfo && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                    Additional Information / Learning Goals
                  </span>
                  <p className="text-slate-700 dark:text-zinc-300 leading-relaxed">{state.additionalInfo}</p>
                </div>
              )}
            </div>
          )}

          {/* Locked Learning Facilities Info */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/40 p-3.5 text-[11px] text-slate-600 dark:text-zinc-400 flex items-start gap-2.5">
            <Lock size={14} className="text-slate-400 shrink-0 mt-0.5" />
            <span>
              <strong>Learning Facilities Locked Until Activation:</strong> Courses &amp; learning tracks, lesson resources, assessments &amp; exams, class schedules, live classrooms, achievements, and Coding Lab will automatically unlock once onboarding and payment verification are complete.
            </span>
          </div>
        </div>

        {/* Notifications & Updates */}
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-3 mb-3">
            <h2 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
              <Bell size={15} className="text-brand-red" /> Notifications
            </h2>
            <span className="text-[10px] font-bold text-slate-400">{notifications.length}</span>
          </div>

          {notifications.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-3">
              <Bell size={22} className="text-slate-300 dark:text-zinc-700 mb-2" />
              <p className="text-xs font-bold text-slate-700 dark:text-zinc-300">No new notifications yet</p>
              <p className="text-[11px] text-slate-400 mt-1">
                Updates about your application review, agreements, and approved billing will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {notifications.slice(0, 8).map((n) => (
                <div
                  key={n.id}
                  className="p-3 rounded-xl border border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 text-xs"
                >
                  <p className="font-bold text-slate-900 dark:text-white">{n.title}</p>
                  <p className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    {n.message}
                  </p>
                  {n.actionPath && (
                    <Link
                      to={n.actionPath}
                      className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-bold text-brand-red hover:underline"
                    >
                      Open <ArrowRight size={11} />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default RestrictedStudentOnboardingDashboard;
