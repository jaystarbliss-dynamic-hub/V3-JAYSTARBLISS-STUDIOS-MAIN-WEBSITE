import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Edit3,
  KeyRound,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  Receipt,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../../../lib/firebase';
import { billingPost, formatNaira } from '../../../lib/billing';
import { useToast } from '../../../contexts/ToastContext';
import { triggerEntitlementRefresh } from '../../../contexts/SubscriptionEntitlementContext';
import { startImpersonation } from '../../../utils/impersonation';
import { ParentTempAccessModal } from './ParentTempAccessModal';
import {
  ProgrammeFeeAgreementEditor,
  type ProgrammeFeeAgreementTarget,
} from './ProgrammeFeeAgreementEditor';
import {
  StudentProgrammeSetup,
  type StudentProgrammeSetupStudent,
} from './StudentProgrammeSetup';
import type { AccountDrawerTarget } from '../AdminAccountBillingDrawer';
import { resolveEarliestPayableDueDate } from '../../../../api/_lib/parent-billing-resolver';
import {
  formatAssignedTutorsDisplay,
  normalizeEnrolmentTutorEntries,
  normalizeTutorPayoutBasis,
  resolveEffectiveTutorPayoutRate,
  type EnrolmentTutorEntry,
  type TutorPayoutBasis,
} from '../../../../api/_lib/programme-tutor-earnings-core';

type WorkspaceTab =
  | 'overview'
  | 'children'
  | 'fees'
  | 'payments'
  | 'access'
  | 'activity';

interface ParentAccountWorkspaceProps {
  open: boolean;
  target: AccountDrawerTarget | null;
  onClose: () => void;
  onRefreshParent?: () => void;
  onOpenLock?: (target: AccountDrawerTarget) => void;
  onOpenManageRestrictions?: (target: AccountDrawerTarget) => void;
}

const VALID_METHODS = [
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
  { value: 'POS', label: 'POS Terminal' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'OTHER', label: 'Other Offline Method' },
];

const formatDate = (iso?: string | null) => {
  if (!iso) return 'Schedule not configured';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Schedule not configured';
  return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
};

const formatDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const StatusPill: React.FC<{ label: string; tone?: 'neutral' | 'navy' | 'red' | 'green' | 'amber' }> = ({
  label,
  tone = 'neutral',
}) => {
  const styles =
    tone === 'red'
      ? 'bg-red-50 text-[#B91C1C] border-red-200 dark:bg-red-950/30 dark:text-red-300 dark:border-red-900/50'
      : tone === 'green'
        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/50'
        : tone === 'amber'
          ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/50'
          : tone === 'navy'
            ? 'bg-white text-slate-700 border-slate-200 dark:bg-zinc-900 dark:text-zinc-200 dark:border-zinc-700'
            : 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-800';
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${styles}`}>
      {label}
    </span>
  );
};

export const ParentAccountWorkspace: React.FC<ParentAccountWorkspaceProps> = ({
  open,
  target,
  onClose,
  onRefreshParent,
  onOpenLock,
  onOpenManageRestrictions,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [details, setDetails] = useState<any | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tempAccessOpen, setTempAccessOpen] = useState(false);

  // Embedded student management setup
  const [managingChild, setManagingChild] = useState<StudentProgrammeSetupStudent | null>(null);

  // Fee agreement modal
  const [feeEditorTarget, setFeeEditorTarget] = useState<ProgrammeFeeAgreementTarget | null>(null);

  // Programme-isolated multi-tutor & private payout editor modal
  const [tutorEditorTarget, setTutorEditorTarget] = useState<{
    childId: string;
    childName: string;
    programmeEnrollmentId?: string;
    programId: string;
    programName: string;
    feeAmount: number;
    deliveryType: 'PUBLIC_GROUP' | 'PRIVATE_MENTORSHIP';
    tutorRows: Array<{
      tutorId: string;
      payoutBasis: TutorPayoutBasis;
      payoutRate: string;
      payoutPercentage: string;
      roleLabel: string;
    }>;
    billingCycle: string;
    notes: string;
  } | null>(null);
  const [availableTutors, setAvailableTutors] = useState<
    Array<{ id: string; name: string; email: string }>
  >([]);
  const [loadingTutors, setLoadingTutors] = useState(false);
  const [savingTutor, setSavingTutor] = useState(false);

  // Batch manual settlement modal
  const [selectedProgrammeKeys, setSelectedProgrammeKeys] = useState<string[]>([]);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [durationWeeks, setDurationWeeks] = useState('4');
  const [reference, setReference] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [advanceToNextStageOnPay, setAdvanceToNextStageOnPay] = useState(false);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [advancingKey, setAdvancingKey] = useState<string | null>(null);

  const ensureTutorsLoaded = useCallback(async () => {
    if (availableTutors.length > 0 || loadingTutors) return;
    setLoadingTutors(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'users'),
          where('role', 'in', ['tutor', 'TUTOR', 'staff', 'STAFF', 'instructor', 'INSTRUCTOR']),
          limit(200)
        )
      );
      const list = snap.docs
        .map((d) => {
          const v = d.data() as any;
          return {
            id: d.id,
            name: String(v.name || v.fullName || v.displayName || v.email || 'Tutor').trim(),
            email: String(v.email || '').trim(),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      setAvailableTutors(list);
    } catch {
      // Non-fatal: admin can still enter/clear or retry
    } finally {
      setLoadingTutors(false);
    }
  }, [availableTutors.length, loadingTutors]);

  const openProgrammeTutorModal = (child: any, prog: any) => {
    void ensureTutorsLoaded();
    const rawDelivery = String(
      prog.deliveryType || prog.teachingMode || child.deliveryType || ''
    ).toUpperCase();
    const deliveryType: 'PUBLIC_GROUP' | 'PRIVATE_MENTORSHIP' =
      rawDelivery.includes('PRIVATE') ||
      rawDelivery.includes('1-ON-1') ||
      rawDelivery.includes('ONE_ON_ONE') ||
      rawDelivery.includes('MENTOR')
        ? 'PRIVATE_MENTORSHIP'
        : 'PUBLIC_GROUP';
    const progFee = Math.max(0, Number(prog.feeAmount || prog.agreedFee || 0));
    const initialEntries = normalizeEnrolmentTutorEntries(
      prog.privateTutorAssignments || prog.tutorAssignments,
      prog.tutorId
        ? {
            tutorId: prog.tutorId,
            tutorName: prog.tutorName,
            payoutRate: Number(prog.tutorPayoutRate || 0),
          }
        : null,
      progFee
    );
    const toRows = (entries: EnrolmentTutorEntry[]) =>
      entries.length > 0
        ? entries.map((entry) => {
            const basis = normalizeTutorPayoutBasis(entry.payoutBasis);
            return {
              tutorId: entry.tutorId,
              payoutBasis: basis,
              payoutRate: entry.payoutRate > 0 ? String(entry.payoutRate) : '',
              payoutPercentage:
                basis === 'PERCENTAGE_OF_PROGRAMME_FEE' &&
                typeof entry.payoutPercentage === 'number' &&
                entry.payoutPercentage > 0
                  ? String(entry.payoutPercentage)
                  : '',
              roleLabel: entry.roleLabel || '',
            };
          })
        : [{ tutorId: '', payoutBasis: 'FIXED_AMOUNT' as TutorPayoutBasis, payoutRate: '', payoutPercentage: '', roleLabel: '' }];

    const enrId = prog.programmeEnrollmentId ? String(prog.programmeEnrollmentId) : undefined;
    setTutorEditorTarget({
      childId: String(child.childId || ''),
      childName: String(child.childName || 'Student'),
      programmeEnrollmentId: enrId,
      programId: String(prog.programId || ''),
      programName: String(prog.programName || 'Programme'),
      feeAmount: progFee,
      deliveryType,
      tutorRows: toRows(initialEntries),
      billingCycle: String(prog.cycle || 'monthly'),
      notes: '',
    });

    if (enrId) {
      void getDoc(doc(db, 'programme_enrollments', enrId))
        .then((snap) => {
          if (!snap.exists()) return;
          const d = snap.data() || {};
          const hydrated = normalizeEnrolmentTutorEntries(
            d.privateTutorAssignments || d.tutorAssignments,
            d.tutorId || d.assignedTutorId
              ? {
                  tutorId: d.tutorId || d.assignedTutorId,
                  tutorName: d.tutorName || d.assignedTutorName,
                  payoutRate: Number(d.tutorPayoutRate || d.privateTutorPayoutRate || 0),
                }
              : null,
            progFee
          );
          if (hydrated.length > 0) {
            setTutorEditorTarget((prev) =>
              prev && prev.programmeEnrollmentId === enrId
                ? {
                    ...prev,
                    tutorRows: toRows(hydrated),
                  }
                : prev
            );
          }
        })
        .catch(() => undefined);
    }
  };

  const handleSaveProgrammeTutor = async () => {
    if (!tutorEditorTarget) return;

    const seen = new Set<string>();
    const assignments: EnrolmentTutorEntry[] = [];
    for (const row of tutorEditorTarget.tutorRows) {
      const tid = row.tutorId.trim();
      if (!tid || seen.has(tid)) continue;
      seen.add(tid);
      const basis = normalizeTutorPayoutBasis(row.payoutBasis);
      const parsedPct = Number(row.payoutPercentage || 0);
      const parsedRate = Number(row.payoutRate || 0);

      if (tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP') {
        if (basis === 'PERCENTAGE_OF_PROGRAMME_FEE') {
          if (!Number.isFinite(parsedPct) || parsedPct < 0 || parsedPct > 100) {
            toast('Each private tutor percentage must be between 0% and 100%.', 'error');
            return;
          }
        } else if (!Number.isFinite(parsedRate) || parsedRate < 0) {
          toast('Each private tutor payout rate must be a valid non-negative Naira amount.', 'error');
          return;
        }
      }

      const resolvedRate =
        tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP'
          ? resolveEffectiveTutorPayoutRate(
              {
                payoutBasis: basis,
                payoutPercentage: basis === 'PERCENTAGE_OF_PROGRAMME_FEE' ? parsedPct : null,
                payoutRate: parsedRate,
              },
              tutorEditorTarget.feeAmount
            )
          : 0;
      const pickedTutor = availableTutors.find((t) => t.id === tid);
      const role = row.roleLabel.trim();
      assignments.push({
        tutorId: tid,
        tutorName: pickedTutor?.name || tid,
        tutorEmail: pickedTutor?.email || '',
        payoutRate: resolvedRate,
        payoutBasis: basis,
        ...(basis === 'PERCENTAGE_OF_PROGRAMME_FEE' && Number.isFinite(parsedPct) && parsedPct > 0
          ? { payoutPercentage: Math.round(Math.min(100, Math.max(0, parsedPct)) * 100) / 100 }
          : {}),
        ...(role ? { roleLabel: role } : {}),
      });
    }

    if (
      tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' &&
      assignments.length > 0 &&
      !assignments.some((a) => a.payoutRate > 0 || (a.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' && (a.payoutPercentage || 0) > 0))
    ) {
      toast('Enter a positive private tutor payout (₦/cycle or % of parent fee) for at least one tutor.', 'error');
      return;
    }

    const primaryTutor = assignments[0] || null;
    const joinedNames = formatAssignedTutorsDisplay(assignments);
    const totalRate = Math.round(assignments.reduce((sum, a) => sum + (a.payoutRate || 0), 0) * 100) / 100;

    setSavingTutor(true);
    try {
      const res = await billingPost<any>('billing-admin', {
        action: 'update_programme_tutor_assignment',
        studentId: tutorEditorTarget.childId,
        programId: tutorEditorTarget.programId,
        programmeEnrollmentId: tutorEditorTarget.programmeEnrollmentId || undefined,
        deliveryType: tutorEditorTarget.deliveryType,
        tutorId: primaryTutor?.tutorId || null,
        tutorName: joinedNames || null,
        tutorEmail: primaryTutor?.tutorEmail || '',
        tutorPayoutRate: tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' ? totalRate : 0,
        programmeAgreedFee: tutorEditorTarget.feeAmount,
        tutorAssignments: assignments,
        billingCycle: tutorEditorTarget.billingCycle || 'monthly',
        notes: tutorEditorTarget.notes.trim() || undefined,
      });

      if (res?.error) {
        toast(res.error, 'error');
        return;
      }

      toast(
        `Updated tutor assignment (${assignments.length} tutor${assignments.length === 1 ? '' : 's'}) for "${tutorEditorTarget.programName}".`,
        'success'
      );
      setTutorEditorTarget(null);
      await loadDetails();
      onRefreshParent?.();
    } catch (err: any) {
      toast(err?.message || 'Unable to save programme tutor assignment.', 'error');
    } finally {
      setSavingTutor(false);
    }
  };

  const loadDetails = useCallback(async () => {
    if (!open || !target) return;
    setLoading(true);
    setError('');
    try {
      const effectiveId =
        target.accountType === 'PARENT_CHILD' && target.parentId
          ? target.parentId
          : target.accountId;

      const res = await billingPost<any>('billing-admin', {
        action: 'get_account_billing_details',
        accountType: 'PARENT',
        accountId: effectiveId,
        parentId: target.parentId || effectiveId,
        accountName: target.accountName,
      });

      if (res?.fallback) {
        setError('Billing admin backend is temporarily unavailable.');
        setDetails(null);
        return;
      }
      setDetails(res);
      setSelectedProgrammeKeys([]);
      setCustomAmounts({});
    } catch (err: any) {
      setError(err?.message || 'Unable to load parent account details.');
      setDetails(null);
    } finally {
      setLoading(false);
    }
  }, [open, target]);

  useEffect(() => {
    if (open && target) {
      setActiveTab('overview');
      setManagingChild(null);
      setMenuOpen(false);
      void loadDetails();
    } else {
      setDetails(null);
      setManagingChild(null);
      setFeeEditorTarget(null);
      setTutorEditorTarget(null);
      setManualModalOpen(false);
    }
  }, [open, target, loadDetails]);

  const childrenList: any[] = useMemo(
    () => (Array.isArray(details?.children) ? details.children : []),
    [details]
  );

  const allBillableRows = useMemo(() => {
    const rows: Array<{ child: any; prog: any }> = [];
    childrenList.forEach((child) => {
      (child.programmes || []).forEach((prog: any) => {
        rows.push({ child, prog });
      });
    });
    return rows;
  }, [childrenList]);

  const eligibleForManualRows = useMemo(
    () =>
      allBillableRows.filter(
        ({ prog }) => prog.billingSource === 'PARENT_FUNDED' && prog.isEligibleForManualPayment
      ),
    [allBillableRows]
  );

  const selectedEntries = useMemo(() => {
    const set = new Set(selectedProgrammeKeys);
    return eligibleForManualRows.filter(({ prog }) => set.has(String(prog.id)));
  }, [eligibleForManualRows, selectedProgrammeKeys]);

  const selectedTotal = useMemo(() => {
    return selectedEntries.reduce((acc, { prog }) => {
      const key = String(prog.id);
      const custom = customAmounts[key];
      const val =
        custom !== undefined && custom !== ''
          ? Number(custom)
          : Number(prog.remainingBalance || prog.feeAmount || 0);
      return acc + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
  }, [selectedEntries, customAmounts]);

  const toggleSelectProgramme = (key: string) => {
    setSelectedProgrammeKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleRecordBatchPayment = async () => {
    if (!details?.account?.id || selectedEntries.length === 0) return;
    if (!reference.trim()) {
      toast('Enter a unique bank transfer or receipt reference.', 'error');
      return;
    }

    setSubmittingPayment(true);
    try {
      const allocations = selectedEntries.map(({ child, prog }) => {
        const key = String(prog.id);
        const rawAmt = customAmounts[key];
        const amountReceived =
          rawAmt !== undefined && rawAmt !== ''
            ? Number(rawAmt)
            : Number(prog.remainingBalance || prog.feeAmount || 0);
        return {
          childId: child.childId,
          childName: child.childName,
          programmeEnrollmentId: prog.programmeEnrollmentId || undefined,
          programId: prog.programId,
          programName: prog.programName,
          amount: amountReceived,
          amountReceived,
          contractAmount: Number(prog.agreedFee ?? prog.feeAmount ?? 0),
          durationWeeks: Number(prog.durationWeeks || durationWeeks) || 4,
          cycle: prog.cycle || 'monthly',
          advanceToNextStage: advanceToNextStageOnPay && Boolean(prog.nextStageProgramId),
        };
      });

      const res = await billingPost<any>('billing-admin', {
        action: 'record_manual_payment_batch',
        parentId: details.account.id,
        accountName: details.account.name,
        email: details.account.email,
        paymentMethod,
        paymentDate,
        durationWeeks: Number(durationWeeks) || 4,
        reference: reference.trim(),
        proofUrl: proofUrl.trim() || undefined,
        notes: notes.trim() || undefined,
        advanceToNextStage: advanceToNextStageOnPay,
        allocations,
      });

      if (res?.error) {
        toast(res.error, 'error');
        return;
      }

      const advancedCount = Array.isArray(res?.advancedStages) ? res.advancedStages.length : 0;
      toast(
        advancedCount > 0
          ? `Manual payment recorded and billing advanced to the next stage for ${advancedCount} learner(s).`
          : 'Manual payment recorded and applied to selected programmes.',
        'success'
      );
      setManualModalOpen(false);
      setReference('');
      setProofUrl('');
      setNotes('');
      setAdvanceToNextStageOnPay(false);
      setSelectedProgrammeKeys([]);
      await loadDetails();
      triggerEntitlementRefresh();
      onRefreshParent?.();
    } catch (err: any) {
      toast(err?.message || 'Unable to record manual payment.', 'error');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleAdvanceSeriesStage = async (child: any, prog: any) => {
    if (!details?.account?.id || !child?.childId) return;
    const key = String(prog.id || child.childId);
    setAdvancingKey(key);
    try {
      const res = await billingPost<any>('billing-admin', {
        action: 'advance_student_series_stage',
        parentId: details.account.id,
        childId: child.childId,
        completedStageProgramId: prog.programId,
        programmeEnrollmentId: prog.programmeEnrollmentId || undefined,
      });
      if (res?.error) {
        toast(res.error, 'error');
        return;
      }
      toast(
        res?.nextStage
          ? `Marked "${prog.programName}" completed and switched billing to "${res.nextStage.title}" (${formatNaira(Number(res.nextStage.fee || 0))}).`
          : `Marked "${prog.programName}" completed — series finished.`,
        'success'
      );
      await loadDetails();
      triggerEntitlementRefresh();
      onRefreshParent?.();
    } catch (err: any) {
      toast(err?.message || 'Unable to advance student stage.', 'error');
    } finally {
      setAdvancingKey(null);
    }
  };

  if (!open || !target) return null;

  const account = details?.account || {
    id: target.accountId,
    name: target.accountName,
    email: '',
    phone: '',
    status: 'ACTIVE',
  };
  const summary = details?.summary || {};
  const overrideHistory: any[] = Array.isArray(details?.overrideHistory) ? details.overrideHistory : [];
  const restrictionsHistory: any[] = Array.isArray(details?.restrictionsHistory)
    ? details.restrictionsHistory
    : [];
  const activeRestrictions: any[] = Array.isArray(details?.activeRestrictions)
    ? details.activeRestrictions
    : [];
  const paymentHistory: any[] = Array.isArray(details?.paymentHistory) ? details.paymentHistory : [];
  const paymentQueries: any[] = Array.isArray(details?.paymentQueries) ? details.paymentQueries : [];
  const activityHistory: any[] = Array.isArray(details?.activityHistory) ? details.activityHistory : [];

  const totalParentPayable = Number(summary.totalParentPayable || 0);
  const earliestDueDate =
    details?.earliestNextDueDate ||
    account.earliestNextDueDate ||
    summary.earliestNextDueDate ||
    resolveEarliestPayableDueDate(
      childrenList.flatMap((c: any) =>
        Array.isArray(c.programmes) && c.programmes.length > 0
          ? c.programmes.map((p: any) => ({
              billingSource: p.billingSource,
              nextDueDate: p.nextDueDate,
              status: p.status,
              amount: p.remainingBalance,
            }))
          : !c.isSchoolStudent && c.earliestNextDueDate
            ? [
                {
                  billingSource: 'PARENT_FUNDED',
                  nextDueDate: c.earliestNextDueDate,
                  status: c.subscriptionStatus,
                  amount: c.parentPayableBalance,
                },
              ]
            : []
      )
    ) ||
    null;
  const unresolvedQueries = Number(
    account.unresolvedQueryCount ?? summary.unresolvedQueryCount ?? 0
  );

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/55 backdrop-blur-[1px]">
      <div className="flex h-full w-full md:max-w-5xl flex-col bg-white shadow-2xl dark:bg-[#0D0F12] border-l border-slate-200 dark:border-zinc-800">
        {/* Top Header */}
        <div className="border-b border-slate-200 bg-[#F8FAFC] px-4 sm:px-6 py-4 dark:border-zinc-800 dark:bg-[#111318]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-[#14284B] dark:text-white truncate">
                  {account.name}
                </h2>
                <StatusPill
                  label={String(account.status || 'ACTIVE')}
                  tone={
                    String(account.status || '').toUpperCase() === 'ACTIVE'
                      ? 'neutral'
                      : 'red'
                  }
                />
                {unresolvedQueries > 0 && (
                  <StatusPill
                    label={`${unresolvedQueries} open ${unresolvedQueries === 1 ? 'query' : 'queries'}`}
                    tone="red"
                  />
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-zinc-400">
                {account.email && <span>{account.email}</span>}
                {account.phone && <span>{account.phone}</span>}
                <span>{childrenList.length} linked {childrenList.length === 1 ? 'child' : 'children'}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void loadDetails()}
                title="Refresh account"
                className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 cursor-pointer"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 cursor-pointer"
                >
                  <MoreHorizontal size={15} />
                  <span className="hidden sm:inline">Actions</span>
                </button>
                {menuOpen && (
                  <div className="absolute right-0 mt-1.5 w-56 rounded-lg border border-slate-200 bg-white py-1 shadow-lg z-30 dark:border-zinc-700 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setTempAccessOpen(true);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <KeyRound size={13} /> Issue Temporary Password
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        startImpersonation(
                          {
                            id: String(account.id || target.accountId || ''),
                            uid: String(account.id || target.accountId || ''),
                            name: String(account.name || target.accountName || 'Parent'),
                            email: String(account.email || ''),
                            role: 'PARENT',
                            phone: String(account.phone || ''),
                          },
                          navigate
                        );
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <UserCheck size={13} /> Log In As Parent
                    </button>
                    {(onOpenManageRestrictions || onOpenLock) && (
                      <div className="my-1 border-t border-slate-100 dark:border-zinc-800" />
                    )}
                    {onOpenManageRestrictions && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenManageRestrictions(target);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <SlidersHorizontal size={13} /> Manage Access &amp; Restrictions
                      </button>
                    )}
                    {onOpenLock && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenLock(target);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#B91C1C] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30 cursor-pointer"
                      >
                        <Lock size={13} /> Restrict Account Access
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Compact Header KPI Strip */}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-200/80 pt-3 dark:border-zinc-800">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">Parent-Payable Balance</div>
              <div className={`text-sm font-semibold tabular-nums ${totalParentPayable > 0 ? 'text-[#B91C1C] dark:text-red-400' : 'text-[#14284B] dark:text-white'}`}>
                {formatNaira(totalParentPayable)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">Earliest Next Payment Due</div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                {formatDate(earliestDueDate)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">Verified Payments</div>
              <div className="text-sm font-medium tabular-nums text-slate-900 dark:text-white">
                {paymentHistory.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-400">Access Status</div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                {activeRestrictions.length > 0
                  ? `${activeRestrictions.length} Active Restriction(s)`
                  : 'Normal Access'}
              </div>
            </div>
          </div>

          {/* Internal 6-Section Segmented Tabs */}
          {!managingChild && (
            <div className="mt-4 flex items-center gap-1 overflow-x-auto border-t border-slate-200/80 pt-3 dark:border-zinc-800">
              {(
                [
                  { id: 'overview', label: 'Overview' },
                  { id: 'children', label: `Children & Pathways (${childrenList.length})` },
                  { id: 'fees', label: `Fees & Billing (${allBillableRows.length})` },
                  { id: 'payments', label: `Payments (${paymentHistory.length})` },
                  { id: 'access', label: 'Access & Overrides' },
                  { id: 'activity', label: 'Activity' },
                ] as Array<{ id: WorkspaceTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-950'
                      : 'text-slate-600 hover:bg-slate-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500 dark:text-zinc-400">
              <Loader2 size={18} className="animate-spin" />
              Loading parent account workspace...
            </div>
          ) : error ? (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : managingChild ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setManagingChild(null)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 cursor-pointer"
                  >
                    <ArrowLeft size={14} /> Back to Children
                  </button>
                  <div>
                    <h3 className="text-sm font-semibold text-[#14284B] dark:text-white">
                      Manage Student — {managingChild.fullName}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Unified learning pathway, tutor, billing responsibility, agreed fee &amp; schedule setup
                    </p>
                  </div>
                </div>
              </div>

              <StudentProgrammeSetup
                student={managingChild}
                onCancel={() => setManagingChild(null)}
                onSaved={() => {
                  setManagingChild(null);
                  void loadDetails();
                  onRefreshParent?.();
                }}
              />
            </div>
          ) : (
            <>
              {/* TAB A: OVERVIEW */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  {unresolvedQueries > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
                      <strong>{unresolvedQueries} open payment {unresolvedQueries === 1 ? 'query' : 'queries'}</strong> from this parent awaiting review in Payments &amp; Queries.
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                        Linked Children &amp; Current Tuition
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('fees')}
                        className="text-xs font-medium text-[#14284B] hover:underline dark:text-slate-300 cursor-pointer"
                      >
                        Open Fees &amp; Billing →
                      </button>
                    </div>
                    {childrenList.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                        No verified children are currently linked to this parent account.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
                        <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-zinc-800">
                          <thead className="bg-[#F8FAFC] dark:bg-zinc-900/60">
                            <tr className="text-left text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                              <th className="px-3.5 py-2.5">Student</th>
                              <th className="px-3.5 py-2.5">Current Programme</th>
                              <th className="px-3.5 py-2.5">Tutor</th>
                              <th className="px-3.5 py-2.5 text-right">Outstanding</th>
                              <th className="px-3.5 py-2.5">Next Due</th>
                              <th className="px-3.5 py-2.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                            {childrenList.map((child) => (
                              <tr key={child.childId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/40">
                                <td className="px-3.5 py-2.5">
                                  <div className="font-semibold text-slate-900 dark:text-white">{child.childName}</div>
                                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                                    {child.className || 'Standard'}
                                    {child.isSchoolStudent && child.schoolName ? ` · ${child.schoolName}` : ''}
                                  </div>
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-700 dark:text-zinc-300">
                                  {(child.programmes || []).length > 1 ? (
                                    <div className="space-y-1">
                                      {(child.programmes || []).map((p: any, pIdx: number) => (
                                        <div key={p.programmeEnrollmentId || p.programId || pIdx} className="leading-snug">
                                          {p.programName || 'Programme'}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    child.currentProgramTitle || 'Not configured'
                                  )}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-600 dark:text-zinc-400">
                                  {(child.programmes || []).length > 1 ? (
                                    <div className="space-y-1">
                                      {(child.programmes || []).map((p: any, pIdx: number) => (
                                        <div key={p.programmeEnrollmentId || p.programId || pIdx} className="leading-snug">
                                          {p.tutorName || 'Unassigned'}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    child.tutorName || 'Unassigned'
                                  )}
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                                  {formatNaira(Number(child.parentPayableBalance || 0))}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-600 dark:text-zinc-400">
                                  {formatDate(child.earliestNextDueDate)}
                                </td>
                                <td className="px-3.5 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const firstProg = (child.programmes || [])[0];
                                      setManagingChild({
                                        id: child.childId,
                                        firebaseUid: child.firebaseUid,
                                        fullName: child.childName,
                                        className: child.className,
                                        isSchoolStudent: child.isSchoolStudent,
                                        schoolId: child.schoolId,
                                        schoolName: child.schoolName,
                                        parentId: account.id,
                                        tutorId: child.tutorId,
                                        tutorName: child.tutorName,
                                        deliveryType: child.deliveryType,
                                        teachingMode: child.teachingMode,
                                        selectedProgramIds: child.selectedProgramIds,
                                        optionalProgramIds: child.optionalProgramIds,
                                        programId: firstProg?.programId,
                                        programTitle: firstProg?.programName,
                                        programmeEnrollmentId: firstProg?.programmeEnrollmentId,
                                        billingSource: firstProg?.billingSource,
                                        agreedFee: firstProg?.agreedFee ?? firstProg?.feeAmount,
                                        cycle: firstProg?.cycle,
                                        nextDueDate: firstProg?.nextDueDate,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-[#14284B] hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                                  >
                                    <UserCog size={12} /> Manage Student
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Open Payment Queries list */}
                  {paymentQueries.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-2">
                        Recent Payment Queries
                      </h3>
                      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
                        {paymentQueries.slice(0, 4).map((q) => (
                          <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                            <div>
                              <span className="font-semibold text-[#14284B] dark:text-white">{q.queryRef}</span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="text-slate-700 dark:text-zinc-300">{q.studentName} ({q.programName})</span>
                              <div className="text-[11px] text-slate-500 dark:text-zinc-400">{q.reasonLabel}</div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium tabular-nums text-slate-700 dark:text-zinc-300">
                                {formatNaira(Number(q.currentAgreedAmount || 0))}
                              </span>
                              <StatusPill
                                label={String(q.status)}
                                tone={q.status === 'RESOLVED' ? 'green' : q.status === 'REJECTED' ? 'neutral' : 'amber'}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB B: CHILDREN & PATHWAYS */}
              {activeTab === 'children' && (
                <div className="space-y-3">
                  {childrenList.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                      No linked children found for this parent account.
                    </p>
                  ) : (
                    childrenList.map((child) => {
                      const firstProg = (child.programmes || [])[0];
                      return (
                        <div
                          key={child.childId}
                          className="rounded-lg border border-slate-200 p-4 dark:border-zinc-800"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="text-sm font-semibold text-[#14284B] dark:text-white">
                                  {child.childName}
                                </h4>
                                <StatusPill
                                  label={child.pathwayConfigured ? 'Pathway Configured' : 'Pathway Pending'}
                                  tone={child.pathwayConfigured ? 'navy' : 'amber'}
                                />
                                {child.isSchoolStudent && (
                                  <StatusPill label={child.schoolName || 'School Student'} tone="neutral" />
                                )}
                              </div>
                              <div className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                                Class: {child.className || 'Standard'} · Tutor: {child.tutorName || 'Unassigned'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setManagingChild({
                                  id: child.childId,
                                  firebaseUid: child.firebaseUid,
                                  fullName: child.childName,
                                  className: child.className,
                                  isSchoolStudent: child.isSchoolStudent,
                                  schoolId: child.schoolId,
                                  schoolName: child.schoolName,
                                  parentId: account.id,
                                  tutorId: child.tutorId,
                                  tutorName: child.tutorName,
                                  deliveryType: child.deliveryType,
                                  teachingMode: child.teachingMode,
                                  selectedProgramIds: child.selectedProgramIds,
                                  optionalProgramIds: child.optionalProgramIds,
                                  programId: firstProg?.programId,
                                  programTitle: firstProg?.programName,
                                  programmeEnrollmentId: firstProg?.programmeEnrollmentId,
                                  billingSource: firstProg?.billingSource,
                                  agreedFee: firstProg?.agreedFee ?? firstProg?.feeAmount,
                                  cycle: firstProg?.cycle,
                                  nextDueDate: firstProg?.nextDueDate,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 cursor-pointer"
                            >
                              <UserCog size={14} /> Manage Student
                            </button>
                          </div>

                          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-100 pt-3 text-xs dark:border-zinc-800/80">
                            <div>
                              <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">
                                {(child.programmes || []).length > 1
                                  ? `Active Programmes (${(child.programmes || []).length})`
                                  : child.enrolledSeriesTitle
                                    ? 'Enrolled Series & Active Stage'
                                    : 'Current Programme'}
                              </span>
                              {child.enrolledSeriesTitle && (
                                <span className="block text-[11px] font-semibold text-[#14284B] dark:text-slate-300">
                                  {child.enrolledSeriesTitle}
                                </span>
                              )}
                              <span className="font-medium text-slate-900 dark:text-white">
                                {(child.programmes || []).length > 1
                                  ? (child.programmes || []).map((p: any) => p.programName).filter(Boolean).join(' · ')
                                  : child.currentProgramTitle || 'Not configured'}
                              </span>
                              {child.nextScheduledStageTitle && (
                                <span className="block text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                                  Next: {child.nextScheduledStageTitle}
                                  {typeof child.nextScheduledStageFee === 'number'
                                    ? ` (${formatNaira(child.nextScheduledStageFee)})`
                                    : ''}
                                </span>
                              )}
                            </div>
                            <div>
                              <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">Billing Payer</span>
                              <span className="font-medium text-slate-900 dark:text-white">
                                {firstProg?.billingSource === 'SCHOOL_FUNDED'
                                  ? 'School-Funded'
                                  : firstProg?.billingSource === 'COMPLIMENTARY'
                                    ? 'Complimentary'
                                    : 'Parent-Funded'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">
                                {(child.programmes || []).length > 1 ? 'Combined Fee / Balance' : 'Current Fee / Balance'}
                              </span>
                              <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                                {formatNaira(
                                  (child.programmes || []).length > 1
                                    ? (child.programmes || []).reduce(
                                        (sum: number, p: any) => sum + Number(p.agreedFee ?? p.feeAmount ?? 0),
                                        0
                                      )
                                    : Number(firstProg?.agreedFee ?? firstProg?.feeAmount ?? 0)
                                )}{' '}
                                /{' '}
                                <span className={Number(child.parentPayableBalance || 0) > 0 ? 'text-[#B91C1C] dark:text-red-400' : ''}>
                                  {formatNaira(Number(child.parentPayableBalance || 0))} due
                                </span>
                              </span>
                            </div>
                            <div>
                              <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">Next Due Date</span>
                              <span className="font-medium text-slate-900 dark:text-white">
                                {formatDate(child.earliestNextDueDate)}
                              </span>
                            </div>
                          </div>

                          {(child.programmes || []).length > 1 && (
                            <div className="mt-3 rounded-lg border border-slate-200 bg-[#F8FAFC] divide-y divide-slate-200 text-xs dark:border-zinc-800 dark:bg-zinc-900/50 dark:divide-zinc-800">
                              {(child.programmes || []).map((p: any, pIdx: number) => {
                                const pFee = Number(p.agreedFee ?? p.feeAmount ?? 0);
                                const pAssignments: any[] = Array.isArray(p.privateTutorAssignments)
                                  ? p.privateTutorAssignments
                                  : [];
                                return (
                                  <div
                                    key={p.programmeEnrollmentId || p.programId || pIdx}
                                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-medium text-slate-900 dark:text-white">
                                        {p.programName || 'Programme'}
                                      </span>
                                      <span className="mx-1.5 text-slate-300 dark:text-zinc-600">·</span>
                                      <span className="tabular-nums text-slate-600 dark:text-zinc-300">
                                        Parent Pays {formatNaira(pFee)}
                                      </span>
                                      <span className="mx-1.5 text-slate-300 dark:text-zinc-600">·</span>
                                      <span className="text-slate-600 dark:text-zinc-400">
                                        {pAssignments.length > 1
                                          ? pAssignments
                                              .map((entry: any) =>
                                                entry.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' &&
                                                Number(entry.payoutPercentage || 0) > 0
                                                  ? `${entry.tutorName || 'Tutor'} (${Number(entry.payoutPercentage)}% · ${formatNaira(Number(entry.payoutRate || 0))})`
                                                  : `${entry.tutorName || 'Tutor'} (${formatNaira(Number(entry.payoutRate || 0))})`
                                              )
                                              .join(', ')
                                          : p.tutorName
                                            ? `${p.tutorName}${Number(p.tutorPayoutRate || 0) > 0 ? ` (${formatNaira(Number(p.tutorPayoutRate || 0))})` : ''}`
                                            : 'Tutor unassigned'}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openProgrammeTutorModal(child, p)}
                                      className="text-[11px] font-medium text-[#14284B] hover:underline dark:text-slate-300 cursor-pointer"
                                    >
                                      Assign / Split Tutor
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {Array.isArray(child.completedStages) && child.completedStages.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 text-[11px] dark:border-zinc-800/80">
                              <span className="font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                <CheckCircle2 size={12} /> Completed Levels ({child.completedStages.length}):
                              </span>
                              <span className="text-slate-600 dark:text-zinc-300">
                                {child.completedStages
                                  .map((cs: any) =>
                                    cs.source === 'TUTOR' ? `${cs.title} (Tutor)` : cs.title
                                  )
                                  .join(', ')}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* TAB C: FEES & BILLING */}
              {activeTab === 'fees' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#14284B] dark:text-white">
                        Current Billable Programmes
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-zinc-400">
                        Only active billable enrolments appear below. Completed and historical programmes are excluded from current dues.
                      </p>
                    </div>
                    {selectedEntries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setManualModalOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] cursor-pointer"
                      >
                        <CreditCard size={14} /> Record Manual Payment ({selectedEntries.length} · {formatNaira(selectedTotal)})
                      </button>
                    )}
                  </div>

                  {allBillableRows.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                      No active billable programmes for this family right now.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
                      <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-zinc-800">
                        <thead className="bg-[#F8FAFC] dark:bg-zinc-900/60">
                          <tr className="text-left text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                            <th className="px-3 py-2.5 w-8">Pay</th>
                            <th className="px-3 py-2.5">Student &amp; Programme</th>
                            <th className="px-3 py-2.5">Payer</th>
                            <th className="px-3 py-2.5 text-right">Catalogue Ref</th>
                            <th className="px-3 py-2.5 text-right">Agreed Fee</th>
                            <th className="px-3 py-2.5 text-right">Paid</th>
                            <th className="px-3 py-2.5 text-right">Outstanding</th>
                            <th className="px-3 py-2.5">Next Due</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                          {allBillableRows.map(({ child, prog }) => {
                            const key = String(prog.id);
                            const isParentFunded = prog.billingSource === 'PARENT_FUNDED';
                            const canSelect = isParentFunded && prog.isEligibleForManualPayment;
                            const isSelected = selectedProgrammeKeys.includes(key);
                            return (
                              <tr key={key} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/40">
                                <td className="px-3 py-2.5">
                                  {canSelect ? (
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => toggleSelectProgramme(key)}
                                      className="h-4 w-4 rounded border-slate-300 accent-[#14284B] cursor-pointer"
                                    />
                                  ) : (
                                    <span className="text-slate-300 dark:text-zinc-700">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  {prog.isMultiStageSeries && prog.enrolledSeriesTitle && (
                                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#14284B] dark:text-slate-300">
                                      {prog.enrolledSeriesTitle}
                                      {prog.currentStageIndex > 0 && prog.totalStages > 0
                                        ? ` · Stage ${prog.currentStageIndex} of ${prog.totalStages}`
                                        : ''}
                                    </div>
                                  )}
                                  <div className="font-semibold text-slate-900 dark:text-white">{prog.programName}</div>
                                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                                    {child.childName} · {prog.cycle || 'monthly'}
                                    {prog.completedStagesCount > 0
                                      ? ` · ${prog.completedStagesCount} completed`
                                      : ''}
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                                      {String(prog.deliveryType || '').toUpperCase() === 'PRIVATE_MENTORSHIP'
                                        ? 'Private 1-on-1'
                                        : 'Public Group'}
                                    </span>
                                    {Array.isArray(prog.privateTutorAssignments) &&
                                    prog.privateTutorAssignments.length > 1 &&
                                    String(prog.deliveryType || '').toUpperCase() === 'PRIVATE_MENTORSHIP' ? (
                                      <span className="text-slate-600 dark:text-zinc-400">
                                        Split:{' '}
                                        {prog.privateTutorAssignments.map((t: any, i: number) => (
                                          <React.Fragment key={`${prog.id}-t-${t.tutorId || i}`}>
                                            {i > 0 ? ', ' : ''}
                                            <strong className="text-slate-800 dark:text-zinc-200">
                                              {t.tutorName || t.tutorId}
                                            </strong>{' '}
                                            <span className="font-mono">
                                              ({formatNaira(Number(t.payoutRate || 0))}
                                              {t.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' && t.payoutPercentage
                                                ? ` · ${t.payoutPercentage}%`
                                                : ''}
                                              )
                                            </span>
                                          </React.Fragment>
                                        ))}
                                      </span>
                                    ) : (
                                      <>
                                        <span className="text-slate-600 dark:text-zinc-400">
                                          Tutor: <strong>{prog.tutorName || 'Unassigned'}</strong>
                                        </span>
                                        {String(prog.deliveryType || '').toUpperCase() === 'PRIVATE_MENTORSHIP' &&
                                          Number(prog.tutorPayoutRate || 0) > 0 && (
                                            <span className="font-mono font-medium text-slate-700 dark:text-zinc-300">
                                              · Payout {formatNaira(Number(prog.tutorPayoutRate))}/{prog.cycle || 'cycle'}
                                            </span>
                                          )}
                                      </>
                                    )}
                                    {(prog.requiresTutorAssignment ||
                                      (String(prog.deliveryType || '').toUpperCase() === 'PRIVATE_MENTORSHIP' &&
                                        (!prog.tutorId || Number(prog.tutorPayoutRate || 0) <= 0))) && (
                                      <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                                        Assign Private Tutor
                                      </span>
                                    )}
                                  </div>
                                  {prog.nextStageTitle && (
                                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-zinc-400">
                                      Next stage: <strong>{prog.nextStageTitle}</strong>
                                      {typeof prog.nextStageFee === 'number'
                                        ? ` (${formatNaira(prog.nextStageFee)})`
                                        : ''}
                                      {prog.autoAdvanceToNextStage ? ' · Auto-switch on cycle' : ''}
                                    </div>
                                  )}
                                  {prog.hasActiveOverride && (
                                    <div className="mt-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                                      Temp override active until {formatDate(prog.overrideExpiresAt)}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <StatusPill
                                    label={
                                      prog.billingSource === 'SCHOOL_FUNDED'
                                        ? 'School'
                                        : prog.billingSource === 'COMPLIMENTARY'
                                          ? 'Complimentary'
                                          : 'Parent'
                                    }
                                    tone={prog.billingSource === 'PARENT_FUNDED' ? 'navy' : 'neutral'}
                                  />
                                </td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-500 dark:text-zinc-400">
                                  {formatNaira(Number(prog.standardCatalogFee ?? prog.catalogFee ?? 0))}
                                </td>
                                <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                                  {formatNaira(Number(prog.agreedFee ?? prog.feeAmount ?? 0))}
                                  {prog.isCustomAgreement ? (
                                    <span className="block text-[10px] font-normal text-slate-500 dark:text-zinc-400">
                                      Custom agreement
                                    </span>
                                  ) : prog.billingSource === 'PARENT_FUNDED' && Number(prog.agreedFee ?? prog.feeAmount ?? 0) > 0 ? (
                                    <span className="block text-[10px] font-normal text-slate-500 dark:text-zinc-400">
                                      Original fee
                                    </span>
                                  ) : null}
                                  {prog.nextPeriodAgreedFee !== null && prog.nextPeriodAgreedFee !== undefined && (
                                    <span className="block text-[10px] font-normal text-slate-500 dark:text-zinc-400">
                                      Next: {formatNaira(Number(prog.nextPeriodAgreedFee))}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-zinc-300">
                                  {formatNaira(Number(prog.amountPaid || 0))}
                                </td>
                                <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                                  <span className={Number(prog.remainingBalance || 0) > 0 ? 'text-[#B91C1C] dark:text-red-400' : ''}>
                                    {formatNaira(Number(prog.remainingBalance || 0))}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-400">
                                  {formatDate(prog.nextDueDate)}
                                </td>
                                <td className="px-3 py-2.5">
                                  <StatusPill
                                    label={String(prog.displayStatus || prog.status || 'DUE').replace(/_/g, ' ')}
                                    tone={
                                      prog.status === 'PAID'
                                        ? 'green'
                                        : prog.displayStatus === 'OVERDUE'
                                          ? 'red'
                                          : prog.status === 'PARTIALLY_PAID'
                                            ? 'amber'
                                            : 'neutral'
                                    }
                                  />
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    {prog.nextStageProgramId && (
                                      <button
                                        type="button"
                                        disabled={advancingKey === key}
                                        onClick={() => void handleAdvanceSeriesStage(child, prog)}
                                        title={`Mark "${prog.programName}" completed and switch billing to "${prog.nextStageTitle}"`}
                                        className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300 cursor-pointer"
                                      >
                                        {advancingKey === key ? (
                                          <Loader2 size={11} className="animate-spin" />
                                        ) : (
                                          <ArrowRight size={11} />
                                        )}
                                        Next Stage
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openProgrammeTutorModal(child, prog)}
                                      title="Assign tutor & private payout rate for this programme only"
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                                    >
                                      <Users size={11} /> Tutor
                                    </button>
                                    {isParentFunded && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setFeeEditorTarget({
                                            parentId: account.id,
                                            childId: child.childId,
                                            childName: child.childName,
                                            programmeEnrollmentId: prog.programmeEnrollmentId,
                                            programId: prog.programId,
                                            programName: prog.programName,
                                            currentAgreedFee: Number(prog.agreedFee ?? prog.feeAmount ?? 0),
                                            standardCatalogFee: Number(prog.standardCatalogFee ?? prog.catalogFee ?? 0),
                                            amountPaid: Number(prog.amountPaid || 0),
                                            cycle: prog.cycle,
                                            nextDueDate: prog.nextDueDate,
                                            negotiatedNotes: prog.negotiatedNotes,
                                            agreedFeeHistory: prog.agreedFeeHistory,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-[11px] font-medium text-[#14284B] hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                                      >
                                        <Edit3 size={11} /> Edit Fee
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB D: PAYMENTS */}
              {activeTab === 'payments' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Verified parent payments and receipts only. School-funded institutional payments remain isolated.
                  </p>
                  {paymentHistory.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                      No parent payments recorded yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
                      <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-zinc-800">
                        <thead className="bg-[#F8FAFC] dark:bg-zinc-900/60">
                          <tr className="text-left text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                            <th className="px-3.5 py-2.5">Date</th>
                            <th className="px-3.5 py-2.5">Reference</th>
                            <th className="px-3.5 py-2.5">Programme / Plan</th>
                            <th className="px-3.5 py-2.5">Method</th>
                            <th className="px-3.5 py-2.5 text-right">Amount</th>
                            <th className="px-3.5 py-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                          {paymentHistory.map((p: any) => (
                            <tr key={p.id}>
                              <td className="px-3.5 py-2.5 text-slate-600 dark:text-zinc-400">
                                {formatDateTime(p.paidAt || p.createdAt)}
                              </td>
                              <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-800 dark:text-zinc-200">
                                {p.reference || p.id.slice(0, 10)}
                              </td>
                              <td className="px-3.5 py-2.5 text-slate-800 dark:text-zinc-200">
                                {p.planName || p.programName || 'Tuition Payment'}
                              </td>
                              <td className="px-3.5 py-2.5 text-slate-600 dark:text-zinc-400">
                                {p.channel || p.paymentMethod || 'Paystack'}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                                {formatNaira(Number(p.amount || 0))}
                              </td>
                              <td className="px-3.5 py-2.5">
                                <StatusPill
                                  label={String(p.status || 'SUCCESS').toUpperCase()}
                                  tone={
                                    String(p.status || '').toUpperCase() === 'SUCCESS' ||
                                    String(p.status || '').toUpperCase() === 'PAID'
                                      ? 'green'
                                      : 'amber'
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB E: ACCESS & OVERRIDES */}
              {activeTab === 'access' && (
                <div className="space-y-6">
                  {/* Parent Portal Access & Recovery */}
                  <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-0.5">
                        <h4 className="text-xs font-semibold text-[#1E293B] dark:text-white">
                          Parent Portal Access &amp; Password Recovery
                        </h4>
                        <p className="text-xs text-slate-600 dark:text-zinc-400">
                          Issue a 72-hour single-use temporary password if the parent forgot their credentials, or open their portal view for support.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setTempAccessOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E293B] hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-2 text-xs font-medium text-white cursor-pointer"
                        >
                          <KeyRound size={13} />
                          Issue Temporary Password
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            startImpersonation(
                              {
                                id: String(account.id || target.accountId || ''),
                                uid: String(account.id || target.accountId || ''),
                                name: String(account.name || target.accountName || 'Parent'),
                                email: String(account.email || ''),
                                role: 'PARENT',
                                phone: String(account.phone || ''),
                              },
                              navigate
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-medium text-[#1E293B] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <UserCheck size={13} />
                          Log In As Parent
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300">
                    <strong>Temporary access overrides</strong> temporarily restore portal access while keeping contractual tuition balances intact. <strong>Complimentary exemptions</strong> formally waive payment obligations.
                  </div>

                  {/* Active & Historical Overrides */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-2">
                      Temporary Access Overrides ({overrideHistory.length})
                    </h4>
                    {overrideHistory.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                        No active or historical access overrides recorded for this account.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
                        {overrideHistory.map((ov, i) => (
                          <div key={i} className="p-3.5 text-xs space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#14284B] dark:text-white">
                                {ov.accountName}
                              </span>
                              <StatusPill
                                label={ov.status}
                                tone={ov.status === 'ACTIVE' ? 'amber' : ov.status === 'REVOKED' ? 'red' : 'neutral'}
                              />
                            </div>
                            <p className="text-slate-600 dark:text-zinc-300">
                              Reason: {ov.reason || 'Not specified'}
                            </p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-zinc-400">
                              <span>Granted by: {ov.grantedBy}</span>
                              <span>Granted: {formatDateTime(ov.grantedAt)}</span>
                              <span>Expires: {formatDateTime(ov.expiresAt)}</span>
                              {ov.revokedAt && (
                                <span className="text-[#B91C1C] dark:text-red-400">
                                  Revoked: {formatDateTime(ov.revokedAt)} ({ov.revokedBy || 'Admin'})
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Restrictions History */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                        Account Restrictions ({restrictionsHistory.length})
                      </h4>
                      {onOpenManageRestrictions && (
                        <button
                          type="button"
                          onClick={() => onOpenManageRestrictions(target)}
                          className="text-xs font-medium text-[#14284B] hover:underline dark:text-slate-300 cursor-pointer"
                        >
                          Manage Restrictions
                        </button>
                      )}
                    </div>
                    {restrictionsHistory.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                        No restrictions have been applied to this account.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
                        {restrictionsHistory.map((r: any) => (
                          <div key={r.id} className="p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {r.restrictionType || 'Portal Restriction'} — {r.reason || 'Billing policy'}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                                Applied {formatDateTime(r.createdAt)} · Scope: {r.scope || 'ACCOUNT'}
                              </div>
                            </div>
                            <StatusPill
                              label={r.status || 'ACTIVE'}
                              tone={String(r.status || '').toUpperCase() === 'ACTIVE' ? 'red' : 'neutral'}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB F: ACTIVITY */}
              {activeTab === 'activity' && (
                <div className="space-y-3">
                  {activityHistory.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                      No administrative audit activity recorded for this family yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
                      {activityHistory.map((item: any) => (
                        <div key={item.id} className="px-4 py-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#14284B] dark:text-white">
                              {String(item.action || 'EVENT').replace(/_/g, ' ')}
                            </span>
                            <span className="text-[11px] tabular-nums text-slate-500 dark:text-zinc-400">
                              {formatDateTime(item.createdAt)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-slate-700 dark:text-zinc-300">{item.summary}</p>
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                            By {item.actorName || 'Administrator'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Parent-Specific Agreed Fee Editor Modal */}
      <ProgrammeFeeAgreementEditor
        open={Boolean(feeEditorTarget)}
        target={feeEditorTarget}
        onClose={() => setFeeEditorTarget(null)}
        onSaved={() => {
          void loadDetails();
          triggerEntitlementRefresh();
          onRefreshParent?.();
        }}
      />

      {/* Batch Manual Settlement Modal */}
      {manualModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-[#111215]">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-sm font-semibold text-[#14284B] dark:text-white">
                  Record Offline / Manual Payment
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {account.name} · {selectedEntries.length} selected programme(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-y-auto px-5 py-4 space-y-3 text-xs">
              <div className="space-y-2 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                {selectedEntries.map(({ child, prog }) => {
                  const key = String(prog.id);
                  const val =
                    customAmounts[key] ?? String(Number(prog.remainingBalance || prog.feeAmount || 0));
                  return (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {child.childName} — {prog.programName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Remaining: {formatNaira(Number(prog.remainingBalance || 0))}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={1}
                        value={val}
                        onChange={(e) =>
                          setCustomAmounts((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                      />
                    </div>
                  );
                })}
                <div className="flex items-center justify-between border-t border-slate-200 pt-2 font-semibold dark:border-zinc-700">
                  <span>Total Applied</span>
                  <span className="tabular-nums text-[#14284B] dark:text-white">{formatNaira(selectedTotal)}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                  >
                    {VALID_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">Payment Date</label>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">Unique Reference *</label>
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="e.g. GTB-2026-8841"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">Coverage Weeks</label>
                  <input
                    type="number"
                    min={1}
                    value={durationWeeks}
                    onChange={(e) => setDurationWeeks(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">Receipt / Proof URL (optional)</label>
                <input
                  type="url"
                  value={proofUrl}
                  onChange={(e) => setProofUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional settlement remark"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                />
              </div>

              {selectedEntries.some(({ prog }) => Boolean(prog.nextStageProgramId)) && (
                <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={advanceToNextStageOnPay}
                    onChange={(e) => setAdvanceToNextStageOnPay(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#14284B]"
                  />
                  <span>
                    <strong className="block text-[#14284B] dark:text-white">
                      Switch billing to the next stage immediately after full payment
                    </strong>
                    Marks the paid stage completed and queues the next stage in the series for upcoming billing. Leave unchecked to auto-switch when the paid cycle expires.
                  </span>
                </label>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:border-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingPayment}
                onClick={handleRecordBatchPayment}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
              >
                {submittingPayment && <Loader2 size={13} className="animate-spin" />}
                Confirm Settlement
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Programme-Isolated Multi-Tutor & Private Payout Assignment Modal */}
      {tutorEditorTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-[#111215] my-8">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-zinc-800">
              <div>
                <h3 className="text-sm font-semibold text-[#14284B] dark:text-white">
                  Programme Tutor &amp; Payout Assignment
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {tutorEditorTarget.childName} · {tutorEditorTarget.programName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTutorEditorTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-y-auto px-5 py-4 space-y-3.5 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
                <span>
                  Applies strictly to <strong>{tutorEditorTarget.programName}</strong> — other programmes for {tutorEditorTarget.childName} remain untouched.
                </span>
                <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                  Parent Pays: {formatNaira(tutorEditorTarget.feeAmount)} / {tutorEditorTarget.billingCycle}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Delivery Mode
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setTutorEditorTarget((prev) =>
                          prev ? { ...prev, deliveryType: 'PUBLIC_GROUP' } : prev
                        )
                      }
                      className={`rounded-lg border px-3 py-2 text-left font-medium cursor-pointer ${
                        tutorEditorTarget.deliveryType === 'PUBLIC_GROUP'
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                          : 'border-slate-300 text-slate-700 dark:border-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      Public Group (%)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTutorEditorTarget((prev) =>
                          prev ? { ...prev, deliveryType: 'PRIVATE_MENTORSHIP' } : prev
                        )
                      }
                      className={`rounded-lg border px-3 py-2 text-left font-medium cursor-pointer ${
                        tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP'
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                          : 'border-slate-300 text-slate-700 dark:border-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      Private 1-on-1 (₦ or %)
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Billing Cycle
                  </label>
                  <select
                    value={tutorEditorTarget.billingCycle}
                    onChange={(e) =>
                      setTutorEditorTarget((prev) =>
                        prev ? { ...prev, billingCycle: e.target.value } : prev
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="termly">Termly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="annual">Annual</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-semibold text-slate-800 dark:text-zinc-200">
                    Assigned Tutors ({tutorEditorTarget.tutorRows.filter((r) => r.tutorId.trim()).length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setTutorEditorTarget((prev) =>
                        prev
                          ? {
                              ...prev,
                              tutorRows: [
                                ...prev.tutorRows,
                                { tutorId: '', payoutBasis: 'FIXED_AMOUNT', payoutRate: '', payoutPercentage: '', roleLabel: '' },
                              ],
                            }
                          : prev
                      )
                    }
                    disabled={
                      availableTutors.length > 0 &&
                      tutorEditorTarget.tutorRows.length >= availableTutors.length
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 cursor-pointer"
                  >
                    <Plus size={12} /> Add Another Tutor
                  </button>
                </div>

                {tutorEditorTarget.tutorRows.map((row, idx) => {
                  const selectedElsewhere = new Set(
                    tutorEditorTarget.tutorRows
                      .filter((_, i) => i !== idx)
                      .map((r) => r.tutorId.trim())
                      .filter(Boolean)
                  );
                  const rowResolvedNaira = resolveEffectiveTutorPayoutRate(
                    {
                      payoutBasis: row.payoutBasis,
                      payoutPercentage:
                        row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                          ? Number(row.payoutPercentage || 0)
                          : null,
                      payoutRate: Number(row.payoutRate || 0),
                    },
                    tutorEditorTarget.feeAmount
                  );
                  const rowResolvedPct =
                    tutorEditorTarget.feeAmount > 0 && rowResolvedNaira > 0
                      ? Math.round((rowResolvedNaira / tutorEditorTarget.feeAmount) * 1000) / 10
                      : 0;
                  return (
                    <div
                      key={`ws-tutor-row-${idx}`}
                      className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 space-y-2 dark:border-zinc-800 dark:bg-zinc-900/60"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                          {idx === 0 ? 'Tutor 1 — Lead Tutor' : `Tutor ${idx + 1} — Co-Tutor`}
                        </span>
                        {(tutorEditorTarget.tutorRows.length > 1 || row.tutorId) && (
                          <button
                            type="button"
                            onClick={() =>
                              setTutorEditorTarget((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      tutorRows:
                                        prev.tutorRows.length <= 1
                                          ? [{ tutorId: '', payoutBasis: 'FIXED_AMOUNT', payoutRate: '', payoutPercentage: '', roleLabel: '' }]
                                          : prev.tutorRows.filter((_, i) => i !== idx),
                                    }
                                  : prev
                              )
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-[#B91C1C] cursor-pointer"
                          >
                            <Trash2 size={12} /> {tutorEditorTarget.tutorRows.length > 1 ? 'Remove' : 'Clear'}
                          </button>
                        )}
                      </div>

                      <div className={`grid grid-cols-1 gap-2 ${tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' ? 'sm:grid-cols-12' : 'sm:grid-cols-2'}`}>
                        <div className={tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' ? 'sm:col-span-4' : ''}>
                          <select
                            value={row.tutorId}
                            onChange={(e) =>
                              setTutorEditorTarget((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      tutorRows: prev.tutorRows.map((item, i) =>
                                        i === idx ? { ...item, tutorId: e.target.value } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            disabled={loadingTutors}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                          >
                            <option value="">
                              {loadingTutors ? 'Loading tutors...' : 'Unassigned'}
                            </option>
                            {availableTutors
                              .filter((t) => !selectedElsewhere.has(t.id) || t.id === row.tutorId)
                              .map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name} {t.email ? `(${t.email})` : ''}
                                </option>
                              ))}
                          </select>
                        </div>

                        <div className={tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' ? 'sm:col-span-3' : ''}>
                          <input
                            type="text"
                            value={row.roleLabel}
                            onChange={(e) =>
                              setTutorEditorTarget((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      tutorRows: prev.tutorRows.map((item, i) =>
                                        i === idx ? { ...item, roleLabel: e.target.value } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            placeholder={idx === 0 ? 'Role (e.g. Lead)' : 'Role (e.g. Practical)'}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                          />
                        </div>

                        {tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' && (
                          <>
                            <div className="sm:col-span-2">
                              <select
                                value={row.payoutBasis}
                                onChange={(e) => {
                                  const nextBasis = e.target.value as TutorPayoutBasis;
                                  setTutorEditorTarget((prev) => {
                                    if (!prev) return prev;
                                    const fee = prev.feeAmount;
                                    return {
                                      ...prev,
                                      tutorRows: prev.tutorRows.map((item, i) => {
                                        if (i !== idx) return item;
                                        if (nextBasis === 'PERCENTAGE_OF_PROGRAMME_FEE') {
                                          const derivedPct =
                                            fee > 0 && Number(item.payoutRate || 0) > 0
                                              ? String(Math.min(100, Math.round((Number(item.payoutRate) / fee) * 1000) / 10))
                                              : item.payoutPercentage;
                                          return { ...item, payoutBasis: nextBasis, payoutPercentage: derivedPct };
                                        }
                                        const derivedNaira =
                                          fee > 0 && Number(item.payoutPercentage || 0) > 0
                                            ? String(Math.round((fee * Number(item.payoutPercentage)) / 100))
                                            : item.payoutRate;
                                        return { ...item, payoutBasis: nextBasis, payoutRate: derivedNaira };
                                      }),
                                    };
                                  });
                                }}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                              >
                                <option value="FIXED_AMOUNT">Fixed ₦</option>
                                <option value="PERCENTAGE_OF_PROGRAMME_FEE">% of Fee</option>
                              </select>
                            </div>
                            <div className="sm:col-span-3">
                              {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step={1}
                                  value={row.payoutPercentage}
                                  onChange={(e) =>
                                    setTutorEditorTarget((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            tutorRows: prev.tutorRows.map((item, i) =>
                                              i === idx ? { ...item, payoutPercentage: e.target.value } : item
                                            ),
                                          }
                                        : prev
                                    )
                                  }
                                  placeholder="% (e.g. 50)"
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono tabular-nums dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                />
                              ) : (
                                <input
                                  type="number"
                                  min={0}
                                  step={500}
                                  value={row.payoutRate}
                                  onChange={(e) =>
                                    setTutorEditorTarget((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            tutorRows: prev.tutorRows.map((item, i) =>
                                              i === idx ? { ...item, payoutRate: e.target.value } : item
                                            ),
                                          }
                                        : prev
                                    )
                                  }
                                  placeholder="₦ / cycle"
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono tabular-nums dark:border-zinc-700 dark:bg-zinc-950 dark:text-white"
                                />
                              )}
                              {tutorEditorTarget.feeAmount > 0 && rowResolvedNaira > 0 && (
                                <div className="mt-1 text-[10px] tabular-nums text-slate-500 dark:text-zinc-400">
                                  {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                                    ? `= ${formatNaira(rowResolvedNaira)}`
                                    : `= ${rowResolvedPct}% of fee`}
                                </div>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {tutorEditorTarget.deliveryType === 'PRIVATE_MENTORSHIP' ? (
                (() => {
                  const combined = tutorEditorTarget.tutorRows.reduce((sum, r) => {
                    if (!r.tutorId.trim()) return sum;
                    return (
                      sum +
                      resolveEffectiveTutorPayoutRate(
                        {
                          payoutBasis: r.payoutBasis,
                          payoutPercentage:
                            r.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                              ? Number(r.payoutPercentage || 0)
                              : null,
                          payoutRate: Number(r.payoutRate || 0),
                        },
                        tutorEditorTarget.feeAmount
                      )
                    );
                  }, 0);
                  const platformRetained = Math.max(0, tutorEditorTarget.feeAmount - combined);
                  const pctOfFee =
                    tutorEditorTarget.feeAmount > 0
                      ? Math.round((combined / tutorEditorTarget.feeAmount) * 1000) / 10
                      : 0;
                  return (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                      <span className="tabular-nums">
                        Parent Pays: <strong className="text-slate-900 dark:text-white">{formatNaira(tutorEditorTarget.feeAmount)}</strong> ·
                        Tutors Total: <strong className="text-slate-900 dark:text-white">{formatNaira(combined)}</strong>
                        {tutorEditorTarget.feeAmount > 0 ? ` (${pctOfFee}%)` : ''} ·
                        Platform Retains: <strong className="text-slate-900 dark:text-white">{formatNaira(platformRetained)}</strong>
                      </span>
                      {tutorEditorTarget.feeAmount > 0 && combined > tutorEditorTarget.feeAmount && (
                        <p className="mt-1 font-semibold text-[#B91C1C]">
                          Combined tutor payouts exceed what the parent pays for this programme ({formatNaira(tutorEditorTarget.feeAmount)}).
                        </p>
                      )}
                    </div>
                  );
                })()
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Public Group enrolments automatically distribute tutor earnings using the programme&apos;s configured percentage splits. Every tutor listed above gets classroom and roster access.
                </p>
              )}

              <div>
                <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Audit Note (optional)
                </label>
                <input
                  type="text"
                  value={tutorEditorTarget.notes}
                  onChange={(e) =>
                    setTutorEditorTarget((prev) =>
                      prev ? { ...prev, notes: e.target.value } : prev
                    )
                  }
                  placeholder="e.g. Reassigned private mentorship tutor for new term"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setTutorEditorTarget(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:border-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingTutor}
                onClick={() => void handleSaveProgrammeTutor()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
              >
                {savingTutor && <Loader2 size={13} className="animate-spin" />}
                Save Tutor Assignment
              </button>
            </div>
          </div>
        </div>
      )}

      <ParentTempAccessModal
        open={tempAccessOpen}
        parentId={String(account.id || target.accountId || '')}
        parentName={String(account.name || target.accountName || 'Parent')}
        parentEmail={String(account.email || '')}
        onClose={() => setTempAccessOpen(false)}
      />
    </div>
  );
};
