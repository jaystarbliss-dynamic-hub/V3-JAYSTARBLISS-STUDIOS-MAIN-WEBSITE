import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  Loader2,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import {
  getAgreementStatusLabel,
  getApplicationStatusLabel,
  getPaymentStatusLabel,
  getPortalAccessStatusLabel,
  normalizeAgreementStatus,
  normalizeApplicationStatus,
  normalizePaymentStatus,
  normalizePortalAccessStatus,
} from '../../lib/individualOnboarding';

interface Props {
  request: any;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const IndividualStudentOnboardingModal: React.FC<Props> = ({
  request,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'approve' | 'agreement' | 'status'>('approve');
  const [programs, setPrograms] = useState<Array<{ id: string; title: string; description?: string }>>([]);
  const [submitting, setSubmitting] = useState(false);

  // Programme & Fee Approval State
  const [selectedProgramId, setSelectedProgramId] = useState<string>(request?.approvedProgramId || request?.interestedProgramId || '');
  const [programTitle, setProgramTitle] = useState<string>(
    request?.approvedProgramTitle ||
      request?.interestedProgramTitle ||
      (Array.isArray(request?.subjects) && request.subjects.length > 0 ? request.subjects[0] : '') ||
      ''
  );
  const [programDescription, setProgramDescription] = useState<string>(
    request?.approvedProgramDescription || ''
  );
  const [approvedFee, setApprovedFee] = useState<string>(
    request?.approvedFee > 0 ? String(request.approvedFee) : '45000'
  );
  const [billingCycle, setBillingCycle] = useState<string>(request?.billingCycle || 'termly');
  const [durationWeeks, setDurationWeeks] = useState<string>(String(request?.durationWeeks || 12));
  const [paymentTerms, setPaymentTerms] = useState<string>(
    request?.paymentTerms || 'Full payment required prior to programme activation'
  );
  const [invoiceDueDate, setInvoiceDueDate] = useState<string>(request?.invoiceDueDate || '');
  const [allowDepositAccess, setAllowDepositAccess] = useState<boolean>(false);
  const [depositAmount, setDepositAmount] = useState<string>('20000');
  const [adminNotes, setAdminNotes] = useState<string>(request?.adminNotes || '');
  const [sendAgreementNow, setSendAgreementNow] = useState<boolean>(
    normalizeAgreementStatus(request?.agreementStatus) === 'not_sent'
  );

  // Custom Agreement / Proposal Sender State
  const [docCategory, setDocCategory] = useState<'CONTRACT' | 'PROPOSAL' | 'COMMUNICATION'>('CONTRACT');
  const [docTitle, setDocTitle] = useState<string>(
    `${request?.approvedProgramTitle || 'Programme'} — Individual Student Agreement`
  );
  const [docContent, setDocContent] = useState<string>('');

  // Status Action Note (Changes Requested / Rejection)
  const [statusNote, setStatusNote] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    void getDocs(collection(db, 'programs'))
      .then((snap) => {
        const list = snap.docs
          .map((d) => {
            const data = d.data() as any;
            return {
              id: d.id,
              title: String(data.title || data.name || '').trim(),
              description: String(data.shortDescription || data.description || '').trim(),
            };
          })
          .filter((p) => Boolean(p.title))
          .sort((a, b) => a.title.localeCompare(b.title));
        setPrograms(list);
      })
      .catch(() => undefined);
  }, [isOpen]);

  if (!isOpen || !request) return null;

  const appStatus = normalizeApplicationStatus(request.applicationStatus);
  const agreementStatus = normalizeAgreementStatus(request.agreementStatus);
  const paymentStatus = normalizePaymentStatus(request.paymentStatus);
  const portalAccessStatus = normalizePortalAccessStatus(request.portalAccessStatus, 'restricted');

  const callAdminAction = async (payload: Record<string, any>) => {
    const token = await auth.currentUser?.getIdToken().catch(() => '');
    if (!token) throw new Error('Administrator session expired. Please sign in again.');
    const res = await fetch('/.netlify/functions/individual-student-admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        studentRequestId: request.id,
        firebaseUid: request.firebaseUid || request.uid || request.studentId,
        ...payload,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Action failed.');
    }
    return data;
  };

  const handleApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await callAdminAction({
        action: 'APPROVE_AND_ASSIGN',
        approvedProgramId: selectedProgramId || undefined,
        approvedProgramTitle: programTitle.trim(),
        approvedProgramDescription: programDescription.trim(),
        approvedFee: Number(approvedFee),
        billingCycle,
        durationWeeks: Number(durationWeeks) || 12,
        paymentTerms: paymentTerms.trim(),
        invoiceDueDate: invoiceDueDate.trim(),
        allowDepositAccess,
        depositAmount: allowDepositAccess ? Number(depositAmount) : 0,
        adminNotes: adminNotes.trim(),
        sendAgreementNow,
      });
      toast.success(
        sendAgreementNow
          ? 'Application approved, invoice issued, and agreement sent to student!'
          : 'Application approved and fee invoice issued to student!'
      );
      onSuccess();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to approve application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docContent.trim()) {
      toast.error('Enter both document title and agreement content.');
      return;
    }
    setSubmitting(true);
    try {
      await callAdminAction({
        action: 'SEND_AGREEMENT',
        category: docCategory,
        title: docTitle.trim(),
        contentHtml: docContent.trim().includes('<')
          ? docContent.trim()
          : docContent
              .trim()
              .split(/\n{2,}/)
              .map((p) => `<p>${p.replace(/\n/g, '<br/>')}</p>`)
              .join(''),
      });
      toast.success('Document sent to the student’s Agreements & Documents center.');
      setDocContent('');
      onSuccess();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to send document.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickStatus = async (action: 'MARK_UNDER_REVIEW' | 'REQUEST_CHANGES' | 'REJECT') => {
    if ((action === 'REQUEST_CHANGES' || action === 'REJECT') && !statusNote.trim()) {
      toast.error('Please enter a brief note or reason for the student.');
      return;
    }
    setSubmitting(true);
    try {
      await callAdminAction({
        action,
        note: statusNote.trim(),
        reason: statusNote.trim(),
      });
      toast.success(
        action === 'MARK_UNDER_REVIEW'
          ? 'Application marked Under Review.'
          : action === 'REQUEST_CHANGES'
          ? 'Requested changes sent to student.'
          : 'Application marked rejected.'
      );
      onSuccess();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update application status.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-5 sm:p-6 space-y-4 border border-slate-200 dark:border-slate-800 max-h-[92vh] overflow-y-auto text-xs shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3.5">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-brand-red">
              Individual Self-Registered Student Onboarding
            </span>
            <h3 className="text-base font-black text-slate-900 dark:text-white mt-0.5">
              {request.fullName || request.name}
            </h3>
            <p className="text-[11px] text-slate-500">
              {request.email} {request.phone ? `· ${request.phone}` : ''}
              {request.parentPhone ? ` · Guardian: ${request.parentPhone}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Separated Status Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <span className="text-[9px] font-bold uppercase text-slate-400 block">Application</span>
            <strong className="text-slate-900 dark:text-white">{getApplicationStatusLabel(appStatus)}</strong>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <span className="text-[9px] font-bold uppercase text-slate-400 block">Agreement</span>
            <strong className="text-slate-900 dark:text-white">{getAgreementStatusLabel(agreementStatus)}</strong>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <span className="text-[9px] font-bold uppercase text-slate-400 block">Payment</span>
            <strong className="text-slate-900 dark:text-white">{getPaymentStatusLabel(paymentStatus)}</strong>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <span className="text-[9px] font-bold uppercase text-slate-400 block">Portal Access</span>
            <strong className="text-slate-900 dark:text-white">{getPortalAccessStatusLabel(portalAccessStatus)}</strong>
          </div>
        </div>

        {/* Applicant Requested Details */}
        <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700 space-y-1.5 text-[11px]">
          <div>
            <strong className="text-slate-700 dark:text-slate-200">Academic Level:</strong>{' '}
            <span className="text-slate-600 dark:text-slate-300">{request.educationLevel || request.class || request.grade || 'Not specified'}</span>
          </div>
          <div>
            <strong className="text-slate-700 dark:text-slate-200">Requested Programmes / Subjects:</strong>{' '}
            <span className="text-slate-600 dark:text-slate-300">
              {Array.isArray(request.subjects) ? request.subjects.join(', ') : request.subjects || 'None specified'}
            </span>
          </div>
          {(request.additionalInfo || request.goals || request.notes) && (
            <div>
              <strong className="text-slate-700 dark:text-slate-200">Student Notes / Goals:</strong>{' '}
              <span className="text-slate-600 dark:text-slate-300">{request.additionalInfo || request.goals || request.notes}</span>
            </div>
          )}
          <div className="pt-1 text-[10px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
            <ShieldCheck size={12} />
            <span>Existing self-registered login account will be updated in-place (no duplicate account or password overwrite).</span>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('approve')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'approve'
                ? 'bg-brand-red text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CreditCard size={13} /> Approve &amp; Assign Fee
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agreement')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'agreement'
                ? 'bg-brand-red text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileCheck2 size={13} /> Send Agreement / Proposal
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('status')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'status'
                ? 'bg-brand-red text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Clock size={13} /> Review / Reject
          </button>
        </div>

        {/* TAB 1: Approve, Assign Programme & Issue Fee Invoice */}
        {activeTab === 'approve' && (
          <form onSubmit={handleApproveSubmit} className="space-y-3">
            {programs.length > 0 && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Select Catalogue Programme (Optional)
                </label>
                <select
                  value={selectedProgramId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setSelectedProgramId(pid);
                    const found = programs.find((p) => p.id === pid);
                    if (found) {
                      setProgramTitle(found.title);
                      if (found.description) setProgramDescription(found.description);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="">-- Choose from Jaystarbliss Programmes or type custom below --</option>
                  {programs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Approved Programme Title *
              </label>
              <input
                type="text"
                required
                value={programTitle}
                onChange={(e) => setProgramTitle(e.target.value)}
                placeholder="e.g. Full-Stack Web Development Cohort"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-semibold"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Programme Description (Shown in Student Billing &amp; Dashboard)
              </label>
              <textarea
                rows={2}
                value={programDescription}
                onChange={(e) => setProgramDescription(e.target.value)}
                placeholder="Schedule, mentorship format, and learning deliverables..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Approved Fee (NGN) *
                </label>
                <input
                  type="number"
                  min={100}
                  required
                  value={approvedFee}
                  onChange={(e) => setApprovedFee(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Billing Cycle
                </label>
                <select
                  value={billingCycle}
                  onChange={(e) => setBillingCycle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="termly">Termly / Cohort</option>
                  <option value="monthly">Monthly</option>
                  <option value="one_time">One-Time Full Programme</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Invoice Due Date
                </label>
                <input
                  type="date"
                  value={invoiceDueDate}
                  onChange={(e) => setInvoiceDueDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Terms *
                </label>
                <input
                  type="text"
                  required
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  placeholder="e.g. Full payment before classes begin"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Duration (Weeks)
                </label>
                <input
                  type="number"
                  min={1}
                  max={52}
                  value={durationWeeks}
                  onChange={(e) => setDurationWeeks(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  Send Programme Agreement Now
                </span>
                <input
                  type="checkbox"
                  checked={sendAgreementNow}
                  onChange={(e) => setSendAgreementNow(e.target.checked)}
                  className="h-4 w-4 text-brand-red rounded"
                />
              </label>

              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  Allow Partial Deposit to Unlock
                </span>
                <input
                  type="checkbox"
                  checked={allowDepositAccess}
                  onChange={(e) => setAllowDepositAccess(e.target.checked)}
                  className="h-4 w-4 text-brand-red rounded"
                />
              </label>
            </div>

            {allowDepositAccess && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Minimum Deposit Amount (NGN) *
                </label>
                <input
                  type="number"
                  min={100}
                  required
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold tabular-nums"
                />
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Admissions Note (Optional)
              </label>
              <textarea
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Welcome note or onboarding instructions..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                <span>
                  {sendAgreementNow ? 'Approve, Issue Fee & Send Agreement' : 'Approve & Issue Fee Invoice'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: Send Custom Proposal / Contract / Agreement */}
        {activeTab === 'agreement' && (
          <form onSubmit={handleSendAgreement} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Document Type
                </label>
                <select
                  value={docCategory}
                  onChange={(e) => setDocCategory(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="CONTRACT">Agreement / Contract</option>
                  <option value="PROPOSAL">Programme Proposal</option>
                  <option value="COMMUNICATION">Official Notice</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Document Title *
                </label>
                <input
                  type="text"
                  required
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-semibold"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Document Body *
              </label>
              <textarea
                rows={7}
                required
                value={docContent}
                onChange={(e) => setDocContent(e.target.value)}
                placeholder="Write the proposal terms, schedule, fee breakdown, and student obligations..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red hover:bg-red-700 text-white font-extrabold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                <span>Send to Student Agreements</span>
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: Review Status / Request Changes / Reject */}
        {activeTab === 'status' && (
          <div className="space-y-3">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Message / Reason for Student (Required for Request Changes or Reject)
              </label>
              <textarea
                rows={3}
                value={statusNote}
                onChange={(e) => setStatusNote(e.target.value)}
                placeholder="e.g. Please clarify your preferred class schedule or confirm your guardian contact..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleQuickStatus('MARK_UNDER_REVIEW')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                <Clock size={13} /> Mark Under Review
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleQuickStatus('REQUEST_CHANGES')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                Request Changes
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleQuickStatus('REJECT')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                <XCircle size={13} /> Reject Application
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default IndividualStudentOnboardingModal;
