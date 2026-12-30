import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { 
  Banknote, CheckCircle2, CreditCard, Download, 
  Loader2, RefreshCw, ShieldCheck, Wallet, X, 
  Building2, BookOpen, 
  School, Check, Bell, UserCheck,
  ChevronDown, ChevronRight, ChevronUp,
  CheckSquare, Square, MinusSquare, User, Users,
  Filter, Layers, ArrowRight, Clock, AlertCircle, FileCheck2, Lock, Repeat,
  HelpCircle, MessageSquare
} from 'lucide-react';
import {
  billingGet,
  billingPost,
  dateLabel,
  feeFromBase,
  formatNaira,
  isSuccessfulPaymentRecord,
  isPartiallyPaidStatus,
  extractPaymentAmountNaira,
  waitForAuthenticatedUser
} from '../../lib/billing';
import { useToast } from '../../contexts/ToastContext';
import { triggerEntitlementRefresh } from '../../contexts/SubscriptionEntitlementContext';
import SEO from '../../components/ui/SEO';
import { MetricGridSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { FintechTransactionHistory } from '../../components/portal/FintechTransactionHistory';
import { FintechWalletCard } from '../../components/portal/FintechWalletCard';
import { FintechWithdrawalModal } from '../../components/portal/FintechWithdrawalModal';
import { PaystackPaymentReviewModal } from '../../components/portal/PaystackPaymentReviewModal';
import { TutorProgrammeEarningsPanel } from '../../components/portal/TutorProgrammeEarningsPanel';
import { fetchTutorAssignedProgramStaffMap } from '../../lib/programInternalStaff';
import {
  BillingEditorialShell,
  type BillingSubTab,
  type BillingFeeLineSummary,
} from '../../components/portal/BillingEditorialShell';
import {
  ParentPaymentQueryModal,
  type ParentPaymentQueryTarget,
} from '../../components/portal/ParentPaymentQueryModal';
import {
  computeParentBillingTotals,
  filterGenuinePendingParentEnrollmentRequests,
  isNonBillableOrHistoricalProgramme,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
} from '../../../api/_lib/parent-billing-resolver';
import { auth, db } from '../../lib/firebase';
import { cachedRead } from '../../lib/firestoreReadCache';
import { collection, getDocs, getDoc, doc, query, where, limit } from 'firebase/firestore';
import { Link, useSearchParams } from 'react-router-dom';
import { getEffectiveAuth, isMasqueradingActive } from '../../utils/impersonation';
import { resolveParentLinkedChildren } from '../../lib/academicSyncEngine';
import {
  fetchStudentProgrammeEnrollments,
  isEnrollmentAgreementBlockingPayment,
  type ProgrammeEnrollmentRecord,
} from '../../lib/programmeEnrollments';
import {
  formatPaystackIntervalLabel,
  normalizeProgrammeTutorAssignmentsClient,
} from '../../lib/programHierarchy';
import {
  computeSchoolProgrammeCheckoutSelection,
  type NormalizedSchoolProgramme,
} from '../../lib/schoolProgrammeEntitlement';
import { useIndividualStudentOnboarding } from '../../hooks/useIndividualStudentOnboarding';
import {
  classifyProgrammeBillingSource,
  isPaymentVisibleInParentHistory,
  isSchoolStudentRecord,
  isSubscriptionRecordCurrentlyCovered,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance,
} from '../../../api/_lib/billing-responsibility';
import {
  getAgreementStatusLabel,
  getApplicationStatusLabel,
  getPaymentStatusLabel,
} from '../../lib/individualOnboarding';
import { dedupeParentChildList } from '../../lib/parentChildHelpers';

export type BillingCenterRole = 'student' | 'parent' | 'staff' | 'school';
type PaymentRecord = Record<string, any> & { id: string };
type Plan = { 
  id: string; 
  name: string; 
  baseAmount: number; 
  durationWeeks: number; 
  teachingModes: string[]; 
  description: string; 
  active: boolean; 
  role: string 
};
const dueDateFor = (payment?: PaymentRecord) => { 
  if (!payment?.paidAt) return null; 
  const date = new Date(payment.paidAt); 
  date.setDate(date.getDate() + Number(payment.durationWeeks || 4) * 7); 
  return date; 
};

const BillingCenter: React.FC<{ role: BillingCenterRole }> = ({ role }) => {
  const { toast } = useToast();
  const { state: individualOnboarding } = useIndividualStudentOnboarding(role === 'student');
  const isManagedIndividualStudent =
    role === 'student' && individualOnboarding.isIndividualSelfRegistered;
  const [data, setData] = useState<any>({ 
    payments: [], 
    students: [], 
    withdrawals: [], 
    wallet: {}, 
    config: { plans: {}, parentFeePolicy: {}, schoolFeePolicy: {} },
    isExempt: false,
    managedBy: null,
    managerName: null,
    schoolPrograms: [],
    schoolBilling: null,
    schoolInfo: null
  });
  const [loading, setLoading] = useState(true); 
  const [selectedStudentId, setSelectedStudentId] = useState(''); 
  const [selectedPlanId, setSelectedPlanId] = useState(''); 
  const [selectedMode, setSelectedMode] = useState('advance_termly');
  const [paymentPercentage, setPaymentPercentage] = useState<number>(100);
  const [selectedProgramIds, setSelectedProgramIds] = useState<string[]>([]);
  const [teachingMode, setTeachingMode] = useState(''); 
  const [showCheckout, setShowCheckout] = useState(false); 
  const [paying, setPaying] = useState(false);

  // Parent hierarchical progressive payment states
  const [selectedFeeItemIds, setSelectedFeeItemIds] = useState<string[]>([]);
  const [expandedChildIds, setExpandedChildIds] = useState<string[]>([]);
  const [parentFeeFilter, setParentFeeFilter] = useState<'all' | 'due' | 'paid'>('all');
  const [showParentCheckoutModal, setShowParentCheckoutModal] = useState(false);
  const [queryModalTarget, setQueryModalTarget] = useState<ParentPaymentQueryTarget | null>(null);
  const [parentQueries, setParentQueries] = useState<any[]>([]);
  const [loadingQueries, setLoadingQueries] = useState(false);

  const loadParentQueries = useCallback(async () => {
    if (role !== 'parent') return;
    setLoadingQueries(true);
    try {
      const res = await billingPost<any>('billing-queries', { action: 'list_queries', limit: 50 });
      setParentQueries(Array.isArray(res?.queries) ? res.queries : []);
    } catch {
      // Non-fatal
    } finally {
      setLoadingQueries(false);
    }
  }, [role]);

  useEffect(() => {
    if (role === 'parent') {
      void loadParentQueries();
    }
  }, [role, loadParentQueries]);

  const [searchParams] = useSearchParams();
  const focusEnrollmentId = searchParams.get('enrollmentId') || '';
  const [billingSubTab, setBillingSubTab] = useState<BillingSubTab>(() =>
    focusEnrollmentId ? 'structure' : 'overview'
  );

  // Self-funded student programme enrollment checkout states
  const [programmeEnrollments, setProgrammeEnrollments] = useState<ProgrammeEnrollmentRecord[]>([]);
  const [activeProgEnrollment, setActiveProgEnrollment] = useState<ProgrammeEnrollmentRecord | null>(null);
  const [progPaymentOption, setProgPaymentOption] = useState<'full' | 'deposit' | 'balance' | 'renewal'>('full');
  const [studentPayerEmail, setStudentPayerEmail] = useState<string>('');
  const [expandedProgHistoryIds, setExpandedProgHistoryIds] = useState<Record<string, boolean>>({});
  const [recurringConsentAccepted, setRecurringConsentAccepted] = useState(false);
  const [confirmCancelSubId, setConfirmCancelSubId] = useState<string | null>(null);
  const [cancellingSubId, setCancellingSubId] = useState<string | null>(null);

  // Resilient Paystack return verification state machine
  const [paystackVerification, setPaystackVerification] = useState<{
    status:
      | 'idle'
      | 'awaiting_auth'
      | 'verifying'
      | 'verified'
      | 'pending'
      | 'abandoned'
      | 'cancelled'
      | 'failed'
      | 'reversed'
      | 'unknown'
      | 'verification_unavailable';
    reference: string;
    message?: string;
    alreadyRecorded?: boolean;
    payment?: {
      baseAmount?: number;
      transactionFee?: number;
      customerTotal?: number;
      paymentMethod?: string;
      paidAt?: string;
      planName?: string;
      studentName?: string | null;
    } | null;
  }>({ status: 'idle', reference: '' });
  const verifiedRefsSet = useRef<Set<string>>(new Set());
  const verifyingRefInFlight = useRef<string | null>(null);

  // Staff wallet & Fintech modals
  const [withdrawalAmount, setWithdrawalAmount] = useState(''); 
  const [bankCode, setBankCode] = useState(''); 
  const [accountNumber, setAccountNumber] = useState(''); 
  const [banks, setBanks] = useState<any[]>([]); 
  const [savingBank, setSavingBank] = useState(false); 
  const [withdrawing, setWithdrawing] = useState(false);
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [withdrawMode, setWithdrawMode] = useState<'bank' | 'opay'>('bank');
  const [showStaffTransactionHistory, setShowStaffTransactionHistory] = useState(false);

  const handleConfirmWithdrawal = async (payoutData: {
    destination: 'bank' | 'opay';
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    amount: number;
    fee: number;
    netAmount: number;
  }) => {
    if (isMasqueradingActive()) {
      toast.error('Payout withdrawals are disabled in Superadmin Impersonation Mode.');
      return;
    }
    const result = await billingPost<{ submitted?: boolean; queuedForTreasury?: boolean; message?: string }>('wallet-withdraw', { 
      action: 'withdraw', 
      amount: payoutData.amount,
      bankCode: payoutData.bankCode,
      bankName: payoutData.bankName,
      accountNumber: payoutData.accountNumber,
      accountName: payoutData.accountName
    }); 
    toast.success(
      result?.message ||
        (result?.queuedForTreasury
          ? 'Withdrawal request received and queued for treasury disbursement.'
          : 'Withdrawal request submitted successfully.')
    );
    await load();
  };

  const load = async () => { 
    setLoading(true); 
    try { 
      // Strictly prevent passing schoolParam when role is parent or student
      const rawSchoolParam = sessionStorage.getItem('schoolId') || sessionStorage.getItem('schoolDocId') || localStorage.getItem('jaystar_cached_school_id') || '';
      const schoolParam = (role === 'school' || role === 'staff') ? rawSchoolParam : '';
      const endpoint = 'billing-data' + (schoolParam ? `?schoolId=${encodeURIComponent(schoolParam)}` : '');
      const result = await billingGet<any>(endpoint);
      const currentUser = auth.currentUser;

      // Always fetch live academy programs from Firestore (cached 5m per active database)
      try {
        const liveProgs = await cachedRead(
          'catalog_programs_v1',
          5 * 60 * 1000,
          async () => {
            const progsSnap = await getDocs(query(collection(db, 'programs'), limit(250))).catch(() => ({ docs: [] } as any));
            return (progsSnap.docs || []).map((d: any) => ({ id: d.id, ...d.data() }));
          },
          { shouldCache: (rows) => Array.isArray(rows) && rows.length > 0 }
        );
        if (liveProgs.length > 0) {
          result.programs = liveProgs;
        }
      } catch (pErr) {
        console.warn('Live programs lookup notice:', pErr);
      }

      // Direct Firestore School Fallback if role is school to guarantee live, fresh custom fees
      if (role === 'school') {
        let directSchoolDoc: any = null;
        const targetId = schoolParam || sessionStorage.getItem('schoolDocId') || currentUser?.uid || '';
        if (targetId) {
          const sSnap = await getDoc(doc(db, 'schools', targetId)).catch(() => null);
          if (sSnap && sSnap.exists()) {
            directSchoolDoc = { id: sSnap.id, ...sSnap.data() };
          }
        }
        if (!directSchoolDoc && currentUser) {
          const uEmail = (currentUser.email || '').toLowerCase();
          const schoolsSnap = await getDocs(query(collection(db, 'schools'), limit(100))).catch(() => ({ docs: [] } as any));
          for (const d of schoolsSnap.docs) {
            const data = d.data();
            const contactEmail = String(data.contactEmail || data.email || '').toLowerCase();
            const adminUid = String(data.adminUid || data.firebaseUid || '');
            if (
              d.id === targetId ||
              d.id === currentUser.uid ||
              (uEmail && contactEmail === uEmail) ||
              adminUid === currentUser.uid
            ) {
              directSchoolDoc = { id: d.id, ...data };
              break;
            }
          }
        }
        if (directSchoolDoc) {
          result.schoolDoc = directSchoolDoc;
          result.schoolBilling = directSchoolDoc.billing || result.schoolBilling || null;
          result.schoolPrograms = (directSchoolDoc.programs && directSchoolDoc.programs.length > 0) 
            ? directSchoolDoc.programs 
            : (result.schoolPrograms || []);
          result.schoolInfo = {
            id: directSchoolDoc.id,
            name: directSchoolDoc.name || result.schoolInfo?.name || 'Partner School',
            schoolCode: directSchoolDoc.schoolCode || result.schoolInfo?.schoolCode || '',
            contactEmail: directSchoolDoc.contactEmail || directSchoolDoc.email || result.schoolInfo?.contactEmail || '',
            address: directSchoolDoc.address || '',
            phone: directSchoolDoc.phone || '',
            ...(result.schoolInfo || {})
          };
          if (!Array.isArray(result.schoolBillingSubscriptions)) {
            try {
              const subsSnap = await getDocs(
                query(collection(db, 'billingSubscriptions'), where('schoolId', '==', directSchoolDoc.id), limit(100))
              ).catch(() => ({ docs: [] } as any));
              result.schoolBillingSubscriptions = (subsSnap.docs || []).map((d: any) => ({
                id: d.id,
                ...d.data(),
              }));
            } catch {
              result.schoolBillingSubscriptions = [];
            }
          }
        }
      }
      
      // Fallback query if payments is empty (strictly uses security-rule-permitted owner filters)
      let mergedPayments = Array.isArray(result.payments) ? [...result.payments] : [];
      if (currentUser && mergedPayments.length === 0) {
        try {
          const paymentQueries: Promise<any>[] = [
            getDocs(query(collection(db, 'payments'), where('userId', '==', currentUser.uid))).catch(() => null)
          ];
          if (role === 'school' && (schoolParam || result.schoolInfo?.id)) {
            paymentQueries.push(
              getDocs(query(collection(db, 'payments'), where('schoolId', '==', schoolParam || result.schoolInfo?.id))).catch(() => null)
            );
          }
          if (role === 'parent') {
            paymentQueries.push(
              getDocs(query(collection(db, 'payments'), where('parentId', '==', currentUser.uid))).catch(() => null)
            );
          }
          if (role === 'staff') {
            paymentQueries.push(
              getDocs(query(collection(db, 'payments'), where('tutorId', '==', currentUser.uid))).catch(() => null),
              getDocs(query(collection(db, 'payments'), where('staffId', '==', currentUser.uid))).catch(() => null)
            );
          }
          const snaps = await Promise.all(paymentQueries);
          const map = new Map<string, any>();
          snaps.forEach(snap => {
            if (!snap) return;
            snap.docs.forEach((d: any) => {
              if (!map.has(d.id)) {
                const docData = d.data();
                map.set(d.id, {
                  id: d.id,
                  ...docData,
                  paidAt: docData.paidAt?.toDate ? docData.paidAt.toDate().toISOString() : docData.paidAt || docData.createdAt
                });
              }
            });
          });
          if (map.size > 0) {
            mergedPayments = Array.from(map.values());
          }
        } catch (fsErr) {
          console.warn('Direct Firestore payment fallback in BillingCenter:', fsErr);
        }
      }

      // STRICT DATA ISOLATION FOR PARENT ROLE
      // Strictly resolve parent-child relationships and completely filter out any unrelated students
      if (role === 'parent' && currentUser) {
        const pEmail = (currentUser.email || '').toLowerCase().trim();
        const pUid = currentUser.uid;
        try {
          const linkedLearners = await resolveParentLinkedChildren(pUid, pEmail || undefined);
          const verifiedIdSet = new Set<string>();
          linkedLearners.forEach(l => {
            verifiedIdSet.add(l.id);
            l.allIds.forEach(id => verifiedIdSet.add(id));
          });

          // Strictly filter students from server response
          const sanitizedStudents = (result.students || []).filter((s: any) => {
            const matchesParentId = s.parentId === pUid || s.parentUid === pUid;
            const matchesParentEmail = pEmail && String(s.parentEmail || '').toLowerCase().trim() === pEmail;
            const matchesVerifiedId = verifiedIdSet.has(s.id);
            return matchesParentId || matchesParentEmail || matchesVerifiedId;
          });

          // Add any linked learners missing from result.students by hydrating their full Firestore doc
          // so tuitionFee, agreedFee, enrolledPrograms, remainingBalance, and schoolId are never lost.
          const existingIds = new Set(sanitizedStudents.map((s: any) => s.id));
          const missingLearners = linkedLearners.filter(l => !existingIds.has(l.id));
          if (missingLearners.length > 0) {
            const hydratedEntries = await Promise.all(
              missingLearners.map(async (learner) => {
                const [indSnap, stdSnap] = await Promise.all([
                  getDoc(doc(db, 'individualStudents', learner.id)).catch(() => null),
                  getDoc(doc(db, 'students', learner.id)).catch(() => null),
                ]);
                const rawDoc = {
                  ...(stdSnap && stdSnap.exists() ? stdSnap.data() : {}),
                  ...(indSnap && indSnap.exists() ? indSnap.data() : {}),
                };
                return {
                  ...rawDoc,
                  id: learner.id,
                  fullName: rawDoc.fullName || rawDoc.studentName || learner.fullName,
                  studentName: rawDoc.studentName || rawDoc.fullName || learner.fullName,
                  username: rawDoc.username || learner.username,
                  class: rawDoc.class || rawDoc.grade || learner.className,
                  programName: rawDoc.programName || rawDoc.programTitle || learner.programName,
                  track: rawDoc.track || learner.programName,
                  subjects: rawDoc.subjects || learner.subjects,
                  tutorId: rawDoc.tutorId || rawDoc.assignedTutorId || learner.tutorId,
                  tutorName: rawDoc.tutorName || rawDoc.assignedTutorName || learner.tutorName,
                  parentId: rawDoc.parentId || pUid,
                  parentEmail: rawDoc.parentEmail || pEmail,
                };
              })
            );
            hydratedEntries.forEach((entry) => {
              if (!existingIds.has(entry.id)) {
                sanitizedStudents.push(entry);
                existingIds.add(entry.id);
              }
            });
          }

          const dedupedStudents = dedupeParentChildList(sanitizedStudents);
          result.students = dedupedStudents;
          const allowedStudentIds = new Set(dedupedStudents.map((s: any) => s.id));

          // Strictly filter payments to only this parent and their linked children,
          // and NEVER display school-billed payments in the parent's receipts/history!
          mergedPayments = mergedPayments.filter((p: any) =>
            isPaymentVisibleInParentHistory(p, { parentUid: pUid, childIds: allowedStudentIds })
          );

          // Filter fee items if returned from backend (never show SCHOOL_FUNDED items as payable)
          if (Array.isArray(result.feeItems)) {
            result.feeItems = result.feeItems.filter(
              (fi: any) =>
                allowedStudentIds.has(fi.childId) &&
                fi.billingSource !== 'SCHOOL_FUNDED' &&
                fi.billedTo !== 'SCHOOL'
            );
          }

          // Expand all children cards by default
          setExpandedChildIds(sanitizedStudents.map((s: any) => s.id));
        } catch (cErr) {
          console.warn('Parent verified children sync notice:', cErr);
        }
      }

      if (role === 'staff' && currentUser) {
        try {
          const needsProgEarnings = !Array.isArray(result.programmeTutorEarnings);
          const needsAssignedSplits = !Array.isArray(result.assignedProgrammeSplits);
          if (needsProgEarnings || needsAssignedSplits) {
            const [progEarningsSnap, progsSnap, staffSplitsMap] = await Promise.all([
              getDocs(
                query(
                  collection(db, 'programmeTutorEarnings'),
                  where('tutorId', '==', currentUser.uid),
                  limit(200)
                )
              ).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'programs'), limit(300))).catch(() => ({ docs: [] } as any)),
              needsAssignedSplits
                ? fetchTutorAssignedProgramStaffMap(db, currentUser.uid)
                : Promise.resolve(new Map()),
            ]);
            const fallbackEarnings = (progEarningsSnap.docs || [])
              .map((d: any) => {
                const raw = d.data();
                return {
                  id: d.id,
                  ...raw,
                  paidAt: raw.paidAt?.toDate ? raw.paidAt.toDate().toISOString() : raw.paidAt || raw.createdAt,
                };
              })
              .sort((a: any, b: any) =>
                String(b.paidAt || b.createdAt || '').localeCompare(String(a.paidAt || a.createdAt || ''))
              );
            if (needsProgEarnings) {
              result.programmeTutorEarnings = fallbackEarnings;
            }
            if (needsAssignedSplits) {
              const splits: any[] = [];
              (progsSnap.docs || []).forEach((d: any) => {
                const raw = d.data();
                const staffDoc = staffSplitsMap.get(d.id);
                const assigned = normalizeProgrammeTutorAssignmentsClient(
                  staffDoc?.tutorAssignments ?? raw.tutorAssignments
                ).find((a) => a.tutorId === currentUser.uid);
                if (!assigned) return;
                const fee =
                  Number(raw.publicGroupPricing?.amount ?? raw.pricingConfig?.amount ?? raw.price ?? 0) || 0;
                const matchingEarnings = fallbackEarnings.filter(
                  (e: any) =>
                    String(e.programId || '') === d.id &&
                    String(e.status || 'APPROVED').toUpperCase() !== 'REVERSED'
                );
                splits.push({
                  programId: d.id,
                  programTitle: raw.title || raw.name || 'Programme',
                  programmeFee: fee,
                  percentage: assigned.percentage,
                  estimatedPerEnrolment: Math.round(((fee * assigned.percentage) / 100) * 100) / 100,
                  enrolmentCount: matchingEarnings.length,
                  totalGenerated: matchingEarnings.reduce(
                    (sum: number, e: any) => sum + Number(e.earningAmount || 0),
                    0
                  ),
                });
              });
              result.assignedProgrammeSplits = splits;
            }
          }
        } catch (staffProgErr) {
          console.warn('Tutor programme earnings fallback lookup notice:', staffProgErr);
        }
      }

      if (role === 'student') {
        const uid = currentUser?.uid || sessionStorage.getItem('userId') || '';
        const serverEnrollments = Array.isArray(result.programmeEnrollments)
          ? (result.programmeEnrollments as ProgrammeEnrollmentRecord[])
          : [];
        if (serverEnrollments.length > 0) {
          setProgrammeEnrollments(serverEnrollments);
        } else if (uid) {
          const directEnrollments = await fetchStudentProgrammeEnrollments(uid).catch(() => []);
          setProgrammeEnrollments(directEnrollments);
          if (directEnrollments.some((e) => e.billingResponsibility === 'STUDENT_SELF_FUNDED')) {
            if (!sessionStorage.getItem('parentId') && !sessionStorage.getItem('studentParentId')) {
              result.isExempt = false;
            }
          }
        }
        const defaultEmail = String(currentUser?.email || '').trim();
        if (
          defaultEmail &&
          defaultEmail.includes('@') &&
          !defaultEmail.endsWith('.local') &&
          !defaultEmail.endsWith('.invalid')
        ) {
          setStudentPayerEmail((prev) => prev || defaultEmail);
        }
      }

      setData({ ...result, payments: mergedPayments });
      if (result.schoolBilling?.mode) {
        setSelectedMode(result.schoolBilling.mode);
      }
    } catch (error) { 
      toast.error(error instanceof Error ? error.message : 'Unable to load billing data.'); 
    } finally { 
      setLoading(false); 
    } 
  };

  useEffect(() => { 
    void load(); 
  }, []);

  useEffect(() => { 
    if (role === 'staff') {
      billingGet<any>('paystack-banks').then(result => setBanks(result.banks || [])).catch(() => undefined);
    }
  }, [role]);

  const verifyPaystackReference = useCallback(async (reference: string, isRetry = false) => {
    const cleanRef = String(reference || '').trim();
    if (!cleanRef) return;
    if (!isRetry && (verifiedRefsSet.current.has(cleanRef) || verifyingRefInFlight.current === cleanRef)) {
      return;
    }

    verifyingRefInFlight.current = cleanRef;
    setPaystackVerification({
      status: 'awaiting_auth',
      reference: cleanRef,
      message: 'Restoring your authenticated portal session…',
    });

    try {
      const authedUser = await waitForAuthenticatedUser(6000);
      if (!authedUser) {
        setPaystackVerification({
          status: 'verification_unavailable',
          reference: cleanRef,
          message:
            'Your session needs to be restored before we can confirm this transaction. Sign in again or click Retry Verification below — do not pay again.',
        });
        return;
      }

      setPaystackVerification({
        status: 'verifying',
        reference: cleanRef,
        message: 'Confirming your payment directly with Paystack…',
      });

      const result = await billingPost<any>('paystack-verify', { reference: cleanRef });
      const rawPortalStatus = String(result?.status || '').toLowerCase();
      const rawAppStatus = String(result?.applicationStatus || '').toUpperCase();

      if (rawPortalStatus === 'pending' || rawAppStatus === 'PENDING') {
        setPaystackVerification({
          status: 'pending',
          reference: cleanRef,
          message:
            result?.message ||
            'Payment is still processing with Paystack or your bank. Please wait a moment and click Retry Verification — do not pay again.',
        });
        return;
      }

      if (
        rawPortalStatus === 'verification_unavailable' ||
        rawAppStatus === 'VERIFICATION_UNAVAILABLE'
      ) {
        setPaystackVerification({
          status: 'verification_unavailable',
          reference: cleanRef,
          message:
            result?.message ||
            result?.error ||
            'Payment could not be verified at this moment. Click Retry Verification — do not pay again.',
        });
        return;
      }

      if (rawPortalStatus === 'unknown' || rawAppStatus === 'UNKNOWN') {
        setPaystackVerification({
          status: 'unknown',
          reference: cleanRef,
          message:
            result?.message ||
            result?.error ||
            'Paystack returned an unrecognized transaction status. Click Retry Verification or contact support — do not pay again.',
        });
        return;
      }

      if (
        rawPortalStatus === 'abandoned' ||
        rawPortalStatus === 'cancelled' ||
        rawAppStatus === 'ABANDONED'
      ) {
        setPaystackVerification({
          status: 'abandoned',
          reference: cleanRef,
          message:
            result?.message ||
            result?.error ||
            'This Paystack checkout was abandoned before payment was completed. You may start a new checkout when ready.',
        });
        return;
      }

      if (rawPortalStatus === 'reversed' || rawAppStatus === 'REVERSED') {
        setPaystackVerification({
          status: 'reversed',
          reference: cleanRef,
          message:
            result?.message ||
            result?.error ||
            'This transaction was reversed or refunded by the payment processor and has been flagged for financial review.',
        });
        return;
      }

      if (!result?.verified) {
        setPaystackVerification({
          status: 'failed',
          reference: cleanRef,
          message:
            result?.message ||
            result?.error ||
            'Paystack reported that this payment attempt failed or was declined. No portal access was activated.',
        });
        return;
      }

      verifiedRefsSet.current.add(cleanRef);
      setPaystackVerification({
        status: 'verified',
        reference: cleanRef,
        alreadyRecorded: Boolean(result.alreadyRecorded),
        payment: result.payment || null,
        message: result.alreadyRecorded
          ? 'Payment already verified and reconciled on your account.'
          : 'Payment confirmed with Paystack and recorded on your account.',
      });
      toast.success('Payment verified successfully. Portal access and balances have been refreshed.');
      triggerEntitlementRefresh();

      const params = new URLSearchParams(window.location.search);
      const keepEnrollment = params.get('enrollmentId');
      const cleanUrl = keepEnrollment
        ? `${window.location.pathname}?enrollmentId=${encodeURIComponent(keepEnrollment)}`
        : window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
      await load();
    } catch (error: any) {
      const errMsg = error instanceof Error ? error.message : 'Unable to verify payment right now.';
      setPaystackVerification({
        status: 'verification_unavailable',
        reference: cleanRef,
        message: `${errMsg} Click Retry Verification — do not pay again.`,
      });
      toast.error(errMsg);
    } finally {
      if (verifyingRefInFlight.current === cleanRef) {
        verifyingRefInFlight.current = null;
      }
    }
  }, [toast]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference') || params.get('trxref');
    const cancelled = params.get('cancelled') === '1' || params.get('status') === 'cancelled';
    if (reference) {
      void verifyPaystackReference(reference, false);
    } else if (cancelled) {
      setPaystackVerification({
        status: 'abandoned',
        reference: '',
        message: 'Paystack checkout was abandoned before payment completed. No charge was recorded.',
      });
    }
  }, [verifyPaystackReference]);

  const paystackVerificationBanner = paystackVerification.status !== 'idle' ? (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl border px-4 py-3.5 text-sm ${
        paystackVerification.status === 'verified'
          ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/90 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100'
          : paystackVerification.status === 'awaiting_auth' || paystackVerification.status === 'verifying'
          ? 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100'
          : paystackVerification.status === 'pending' ||
            paystackVerification.status === 'abandoned' ||
            paystackVerification.status === 'cancelled' ||
            paystackVerification.status === 'verification_unavailable' ||
            paystackVerification.status === 'unknown'
          ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100'
          : 'border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/30 text-red-950 dark:text-red-100'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {paystackVerification.status === 'verified' ? (
            <CheckCircle2 size={18} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          ) : paystackVerification.status === 'awaiting_auth' || paystackVerification.status === 'verifying' ? (
            <Loader2 size={18} className="shrink-0 mt-0.5 animate-spin text-brand-red" />
          ) : paystackVerification.status === 'pending' ||
            paystackVerification.status === 'verification_unavailable' ||
            paystackVerification.status === 'unknown' ? (
            <Clock size={18} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          ) : (
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
          )}
          <div className="min-w-0">
            <p className="font-bold">
              {paystackVerification.status === 'verified'
                ? 'Payment Verified & Recorded'
                : paystackVerification.status === 'awaiting_auth'
                ? 'Restoring Portal Session…'
                : paystackVerification.status === 'verifying'
                ? 'Verifying Paystack Transaction…'
                : paystackVerification.status === 'pending'
                ? 'Payment Still Processing'
                : paystackVerification.status === 'abandoned' || paystackVerification.status === 'cancelled'
                ? 'Checkout Abandoned'
                : paystackVerification.status === 'reversed'
                ? 'Payment Reversed / Refunded'
                : paystackVerification.status === 'verification_unavailable'
                ? 'Payment Could Not Be Verified Right Now'
                : paystackVerification.status === 'unknown'
                ? 'Transaction Status Pending Review'
                : 'Payment Failed'}
            </p>
            {paystackVerification.message && (
              <p className="text-xs opacity-90 mt-0.5 leading-relaxed">{paystackVerification.message}</p>
            )}
            {paystackVerification.status === 'verified' && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium tabular-nums">
                {paystackVerification.reference && (
                  <span>
                    Ref: <span className="font-mono font-bold">{paystackVerification.reference}</span>
                  </span>
                )}
                {paystackVerification.payment?.customerTotal != null && (
                  <span>
                    Amount Paid: <strong>{formatNaira(paystackVerification.payment.customerTotal)}</strong>
                  </span>
                )}
                {paystackVerification.payment?.paymentMethod && (
                  <span>Channel: {String(paystackVerification.payment.paymentMethod)}</span>
                )}
                {paystackVerification.payment?.paidAt && (
                  <span>Date: {dateLabel(paystackVerification.payment.paidAt)}</span>
                )}
              </div>
            )}
            {paystackVerification.status !== 'verified' && paystackVerification.reference && (
              <p className="mt-1 text-[11px] font-mono opacity-80">Reference: {paystackVerification.reference}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(paystackVerification.status === 'pending' ||
            paystackVerification.status === 'verification_unavailable' ||
            paystackVerification.status === 'unknown' ||
            paystackVerification.status === 'failed') &&
            paystackVerification.reference && (
              <button
                type="button"
                onClick={() => void verifyPaystackReference(paystackVerification.reference, true)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90 transition cursor-pointer whitespace-nowrap"
              >
                Retry Verification
              </button>
            )}
          {paystackVerification.status !== 'verifying' && paystackVerification.status !== 'awaiting_auth' && (
            <button
              type="button"
              onClick={() => setPaystackVerification({ status: 'idle', reference: '' })}
              className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
              aria-label="Dismiss payment status notice"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  ) : null;

  // Filter plans dynamically based on database programs and configured fee policies
  const standardPlans = useMemo(() => {
    const customConfigPlans = Object.values((data.config?.plans || {}) as Record<string, Plan>)
      .filter(p => p?.active && ((role === 'school' && p.role === 'school') || (role !== 'school' && p.role !== 'school')));
    
    if (customConfigPlans.length > 0) return customConfigPlans;

    const livePrograms: any[] = data.programs || [];
    return livePrograms
      .filter((p: any) => p.status !== 'DRAFT' && p.status !== 'ARCHIVED')
      .map((p: any) => ({
        id: p.id,
        name: p.title || p.name || 'Academy Course Track',
        baseAmount: Number(p.fee || p.price || p.baseAmount || p.tuition || 0),
        durationWeeks: Number(p.durationWeeks || (String(p.duration || '').toLowerCase().includes('month') ? 4 : 4)),
        teachingModes: Array.isArray(p.teachingModes) && p.teachingModes.length ? p.teachingModes : ['Interactive Live Session', 'Personalized Mentorship'],
        description: p.description || p.subtitle || p.curriculumSummary || (p.seriesName ? `Series: ${p.seriesName} • Stage ${p.stageNumber || 1}` : 'Curriculum Track'),
        active: true,
        role: 'student',
        category: p.categoryId || p.category || 'Technology',
        seriesName: p.seriesName,
        stageName: p.stageName,
        stageNumber: p.stageNumber
      }));
  }, [data.config, data.programs, role]);

  const feePolicy = role === 'school' ? data.config?.schoolFeePolicy : data.config?.parentFeePolicy;

  // Active School custom & selective per-programme billing
  const schoolBilling = data.schoolBilling;
  const schoolPrograms = useMemo(
    () => (Array.isArray(data.schoolPrograms) ? data.schoolPrograms : Array.isArray(data.schoolInfo?.programs) ? data.schoolInfo.programs : []),
    [data.schoolPrograms, data.schoolInfo?.programs]
  );
  const configuredFee = Number(schoolBilling?.baseAmount || 0);
  const schoolCycle = schoolBilling?.cycle || 'termly';
  const allowedSchoolModes = schoolBilling?.allowedModes || ['advance_termly', 'advance_monthly', 'post_termly', 'post_monthly'];
  const effectiveSchoolIdForBilling = String(data.schoolInfo?.id || data.schoolDoc?.id || '').trim();

  const schoolSubDocsMap = useMemo(() => {
    const map = new Map<string, Record<string, any>>();
    const subs = Array.isArray(data.schoolBillingSubscriptions) ? data.schoolBillingSubscriptions : [];
    subs.forEach((s: any) => {
      if (!s || typeof s !== 'object') return;
      if (s.id) map.set(String(s.id), s);
      const pid = String(s.programId || s.programmeId || '').trim();
      if (pid) map.set(pid, s);
    });
    return map;
  }, [data.schoolBillingSubscriptions]);

  const schoolCheckoutSummary = useMemo(() => {
    return computeSchoolProgrammeCheckoutSelection({
      rawPrograms: schoolPrograms,
      schoolId: effectiveSchoolIdForBilling,
      rosterStudentCount: Number(data.students?.length || 0),
      subscriptionDocsByProgramId: schoolSubDocsMap,
      selectedProgramIds,
      requestedPercentage: paymentPercentage,
      requireExplicitSelection: false,
    });
  }, [schoolPrograms, effectiveSchoolIdForBilling, data.students?.length, schoolSubDocsMap, selectedProgramIds, paymentPercentage]);

  const allNormalizedSchoolPrograms: NormalizedSchoolProgramme[] = useMemo(() => {
    if (schoolCheckoutSummary.allNormalizedProgrammes.length > 0) {
      return schoolCheckoutSummary.allNormalizedProgrammes;
    }
    if (Array.isArray(data.normalizedSchoolPrograms) && data.normalizedSchoolPrograms.length > 0) {
      return data.normalizedSchoolPrograms;
    }
    return [];
  }, [schoolCheckoutSummary.allNormalizedProgrammes, data.normalizedSchoolPrograms]);

  const isLegacyGlobalBillingMode =
    schoolCheckoutSummary.isLegacyGlobalMode && configuredFee > 0;

  const payableSchoolPrograms = useMemo(
    () => allNormalizedSchoolPrograms.filter((p) => p.isPayableNow),
    [allNormalizedSchoolPrograms]
  );

  // Explicit selection only: NEVER treat empty selectedProgramIds as paying all programmes!
  const selectedSchoolPrograms = useMemo(() => {
    if (isLegacyGlobalBillingMode) return [];
    return schoolCheckoutSummary.selectedProgrammes;
  }, [isLegacyGlobalBillingMode, schoolCheckoutSummary.selectedProgrammes]);

  const selectedSchoolAllocations = useMemo(() => {
    if (isLegacyGlobalBillingMode) return [];
    return schoolCheckoutSummary.allocations;
  }, [isLegacyGlobalBillingMode, schoolCheckoutSummary.allocations]);

  const hasConfiguredSubscription =
    isLegacyGlobalBillingMode || allNormalizedSchoolPrograms.length > 0;

  const baseTotalForPrograms = isLegacyGlobalBillingMode
    ? configuredFee
    : schoolCheckoutSummary.totalPriorBalanceSelected;

  const schoolFee = isLegacyGlobalBillingMode
    ? Math.round(configuredFee * (paymentPercentage / 100))
    : schoolCheckoutSummary.totalPayableNow;

  const remainingBalance = isLegacyGlobalBillingMode
    ? Math.max(0, configuredFee - schoolFee)
    : schoolCheckoutSummary.totalRemainingAfterPayment;

  // All user transactions sorted chronologically (preserving pending/failed/partial statuses and sanitized tutor payouts)
  const allTransactions = useMemo(() => {
    const basePayments = Array.isArray(data.payments) ? [...data.payments] : [];
    const staffWithdrawals =
      role === 'staff' && Array.isArray(data.withdrawals)
        ? data.withdrawals.map((w: any) => {
            const isExternal = String(w.source || '').toUpperCase() === 'EXTERNAL_OFF_PORTAL';
            return {
              id: w.id,
              reference: w.reference || w.transferReference || w.id,
              type: 'outflow',
              category: isExternal ? 'External Payout' : 'Wallet Withdrawal',
              plan: isExternal ? 'External Payout (Recorded by Admin)' : 'Staff Wallet Withdrawal',
              description: isExternal
                ? w.description || 'External Payout (Recorded by Admin)'
                : `Bank payout to ${w.accountName || 'verified account'}`,
              amount: Number(w.amount || w.grossAmount || 0),
              grossAmount: Number(w.grossAmount || w.amount || 0),
              netAmount: Number(w.netAmount || w.amount || 0),
              serviceFee: Number(w.serviceFee || 0),
              paymentMethod: w.paymentMethod || (isExternal ? 'external_transfer' : 'paystack_transfer'),
              source: w.source || 'PORTAL_WITHDRAWAL',
              status: w.status || 'PAID',
              paidAt: w.paidAt || w.createdAt,
              createdAt: w.createdAt || w.paidAt,
            };
          })
        : [];
    return [...basePayments, ...staffWithdrawals].sort(
      (a: PaymentRecord, b: PaymentRecord) =>
        new Date(b.paidAt || b.createdAt || 0).getTime() - new Date(a.paidAt || a.createdAt || 0).getTime()
    );
  }, [data.payments, data.withdrawals, role]);

  // Verified Successful Payments only (missing or unknown status is never treated as paid)
  const payments = useMemo(() => {
    return allTransactions.filter((p: PaymentRecord) => isSuccessfulPaymentRecord(p));
  }, [allTransactions]);

  const dueDate = dueDateFor(payments[0]);

  // -------------------------------------------------------------
  // PARENT HIERARCHICAL BILLING LOGIC & DATA DERIVATION
  // -------------------------------------------------------------
  const parentFeeItems = useMemo<any[]>(() => {
    if (role !== 'parent') return [];
    const validStudentIds = new Set((data.students || []).map((s: any) => s.id));
    const items: any[] = [];
    const coveredChildIds = new Set<string>();
    if (Array.isArray(data.feeItems) && data.feeItems.length > 0) {
      data.feeItems.forEach((fi: any) => {
        if (
          validStudentIds.has(fi.childId) &&
          fi.billingSource !== 'SCHOOL_FUNDED' &&
          fi.billedTo !== 'SCHOOL'
        ) {
          items.push(fi);
          coveredChildIds.add(String(fi.childId));
        }
      });
    }
    const nowMs = Date.now();
    const fourWeeksMs = 28 * 24 * 60 * 60 * 1000;
    const isRecordValidThrough = (rec: any): boolean =>
      isSubscriptionRecordCurrentlyCovered(rec, new Date(nowMs));

    const catalogById = new Map<string, any>();
    const catalogByTitle = new Map<string, any>();
    (Array.isArray(data.programs) ? data.programs : []).forEach((p: any) => {
      if (!p || typeof p !== 'object') return;
      if (p.id) catalogById.set(String(p.id), p);
      const t = String(p.title || p.name || '').trim().toLowerCase();
      if (t) catalogByTitle.set(t, p);
    });
    const lookupCatalogFee = (progId?: string, progName?: string, mode?: string): number => {
      const hit =
        (progId ? catalogById.get(String(progId)) : null) ||
        (progName ? catalogByTitle.get(String(progName).trim().toLowerCase()) : null) ||
        null;
      return resolveCatalogProgramFee(hit, mode);
    };

    // Synthesize active parent-payable programmes for any linked child not yet covered by data.feeItems
    (data.students || []).forEach((child: any) => {
      if (coveredChildIds.has(String(child.id))) return;
      const isSchoolChild = isSchoolStudentRecord(child);
      const childName = child.fullName || child.studentName || child.name || 'Student';
      const childPlan = child.programTitle || child.programName || child.plan || child.track || 'Academy Track';
      const childContractFee = isSchoolChild ? 0 : resolveProgrammeContractFee(child);
      const childAmountPaid = Number(child.amountPaid || 0);
      const childFee = childContractFee;
      const childBillingStatus = String(child.paymentStatus || child.billingStatus || '').toUpperCase();
      const childRemainingBalance = resolveProgrammeRemainingBalance({
        contractFee: childContractFee,
        amountPaid: childAmountPaid,
        rawRemainingBalance: child.remainingBalance,
        isPaid: childBillingStatus === 'PAID',
        billingSource: isSchoolChild ? 'SCHOOL_FUNDED' : 'PARENT_FUNDED',
      });
      const childValidThrough = isRecordValidThrough(child);
      const childValidUntil = child.paidThrough || child.nextDueDate || null;
      const tutorId = String(child.tutorId || child.staffId || child.assignedTutorId || child.assignedStaffId || 'unassigned');
      const tutorName = String(child.tutorName || child.assignedTutorName || child.mentorName || 'Unassigned Tutor');

      // Never include pathway selection arrays (`selectedProgramIds` / `assignedProgramIds`) as active billable IDs
      const activeIds = new Set<string>(
        [
          child.currentBillableProgramId,
          child.currentProgramId,
          child.programId,
          child.approvedProgramId,
        ]
          .map((v: any) => String(v || '').trim())
          .filter(Boolean)
      );
      const activeNames = new Set<string>(
        [child.programTitle, child.programName, child.plan, child.track]
          .map((v: any) => String(v || '').trim().toLowerCase())
          .filter(Boolean)
      );

      const hasRecentPaid = (progId?: string, progName?: string) =>
        (payments || []).some((p: any) => {
          if (!isSuccessfulPaymentRecord(p) || isPartiallyPaidStatus(p.status ?? p.paymentStatus)) return false;
          if (p.reversed === true || String(p.reversalStatus || '').toUpperCase() === 'REVERSED') return false;
          const matchChild = p.studentId === child.id;
          if (!matchChild) return false;
          const validUntil = p.paidThrough || p.nextDueDate || p.currentPeriodEndAt;
          if (validUntil) {
            const ms = new Date(validUntil).getTime();
            if (!Number.isFinite(ms) || ms <= nowMs) return false;
          } else {
            const isRecent = nowMs - new Date(p.paidAt || p.createdAt || 0).getTime() < fourWeeksMs;
            if (!isRecent) return false;
          }
          if (Array.isArray(p.selectedItems) && p.selectedItems.length > 0 && (progId || progName)) {
            return p.selectedItems.some(
              (si: any) =>
                si.childId === child.id &&
                (si.programId === progId ||
                  String(si.programName || '').toLowerCase() === String(progName || '').toLowerCase())
            );
          }
          return true;
        });

      const resolveItemStatus = (progId?: string, progName?: string, ep?: any): 'PAID' | 'PARTIALLY_PAID' | 'DUE' => {
        if (isRecordValidThrough(ep) || childValidThrough || childBillingStatus === 'PAID' || hasRecentPaid(progId, progName)) {
          return 'PAID';
        }
        if (childBillingStatus === 'PARTIALLY_PAID' && childRemainingBalance > 0) return 'PARTIALLY_PAID';
        return 'DUE';
      };

      const activeEnrolledPrograms = Array.isArray(child.enrolledPrograms)
        ? child.enrolledPrograms.filter(
            (ep: any) =>
              ep &&
              typeof ep === 'object' &&
              !isNonBillableOrHistoricalProgramme(ep, { nowMs, child, activeIds, activeNames })
          )
        : [];

      if (activeEnrolledPrograms.length > 0) {
        activeEnrolledPrograms.forEach((ep: any, idx: number) => {
          const billingSource = classifyProgrammeBillingSource(ep, child);
          // Strictly exclude school-sponsored programmes from parent payable items
          if (billingSource !== 'PARENT_FUNDED') return;
          const progId = String(ep.id || ep.programId || `prog_${idx}`);
          const progName = String(ep.name || ep.programName || ep.title || childPlan);
          const catalogFee = lookupCatalogFee(progId, progName, ep.teachingMode || child.teachingMode);
          const explicitEpFee = resolveProgrammeContractFee(ep);
          const splitChildFee = childFee > 0 ? Math.round(childFee / activeEnrolledPrograms.length) : 0;
          const progContractAmt = explicitEpFee > 0 ? explicitEpFee : (catalogFee > 0 ? catalogFee : splitChildFee);
          const epPaid = Number(ep.amountPaid || 0);
          const progTutorId = String(ep.tutorId || tutorId);
          const progTutorName = String(ep.tutorName || tutorName);
          const itemStatus = resolveItemStatus(progId, progName, ep);
          const effectiveProgAmt = resolveProgrammeRemainingBalance({
            contractFee: progContractAmt,
            amountPaid: epPaid,
            rawRemainingBalance: ep.remainingBalance ?? (itemStatus === 'PARTIALLY_PAID' ? childRemainingBalance : undefined),
            isPaid: itemStatus === 'PAID',
            billingSource: 'PARENT_FUNDED',
          });
          items.push({
            id: `${child.id}::${progTutorId}::${progId}`,
            childId: child.id,
            childName,
            childUsername: child.username,
            childClass: child.class || child.grade || 'Standard Track',
            tutorId: progTutorId,
            tutorName: progTutorName,
            programId: progId,
            programName: progName,
            billingSource: 'PARENT_FUNDED',
            billedTo: 'PARENT',
            amount: effectiveProgAmt,
            contractAmount: Math.max(0, progContractAmt),
            amountPaid: Math.max(0, epPaid),
            status: itemStatus,
            cycle: ep.cycle || child.cycle || 'monthly',
            paidThrough: ep.paidThrough || ep.nextDueDate || childValidUntil,
            nextDueDate: ep.nextDueDate || ep.paidThrough || childValidUntil,
          });
        });
      } else if (isSchoolChild && classifyProgrammeBillingSource(null, child) === 'SCHOOL_FUNDED') {
        // School learner's un-switched core programme is strictly billed to their school, never to the parent
        return;
      } else if (!isSchoolChild && Array.isArray(child.subjects) && child.subjects.length > 1) {
        const perSubj = childFee > 0 ? Math.round(childFee / child.subjects.length) : 0;
        child.subjects.forEach((subj: string, idx: number) => {
          const progId = `subj_${idx}_${subj.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
          const itemStatus = resolveItemStatus(progId, subj);
          items.push({
            id: `${child.id}::${tutorId}::${progId}`,
            childId: child.id,
            childName,
            childUsername: child.username,
            childClass: child.class || child.grade || 'Standard Track',
            tutorId,
            tutorName,
            programId: progId,
            programName: subj,
            billingSource: 'PARENT_FUNDED',
            billedTo: 'PARENT',
            amount: itemStatus === 'PAID' ? 0 : Math.max(0, perSubj),
            contractAmount: Math.max(0, perSubj),
            status: itemStatus,
            cycle: child.cycle || 'monthly',
            paidThrough: childValidUntil,
            nextDueDate: childValidUntil,
          });
        });
      } else {
        if (classifyProgrammeBillingSource(null, child) !== 'PARENT_FUNDED') return;
        const coreProgId = String(child.currentBillableProgramId || child.currentProgramId || child.programId || 'core_program');
        const catalogFee = lookupCatalogFee(coreProgId, childPlan, child.teachingMode);
        const effectiveContractFee = childFee > 0 ? childFee : catalogFee;
        const itemStatus = resolveItemStatus(coreProgId, childPlan);
        const effectiveAmt = resolveProgrammeRemainingBalance({
          contractFee: effectiveContractFee,
          amountPaid: childAmountPaid,
          rawRemainingBalance: child.remainingBalance,
          isPaid: itemStatus === 'PAID',
          billingSource: 'PARENT_FUNDED',
        });
        items.push({
          id: `${child.id}::${tutorId}::core_program`,
          childId: child.id,
          childName,
          childUsername: child.username,
          childClass: child.class || child.grade || 'Standard Track',
          tutorId,
          tutorName,
          programId: coreProgId,
          programName: childPlan,
          billingSource: 'PARENT_FUNDED',
          billedTo: 'PARENT',
          amount: effectiveAmt,
          contractAmount: effectiveContractFee,
          amountPaid: childAmountPaid,
          status: itemStatus,
          cycle: child.cycle || 'monthly',
          paidThrough: childValidUntil,
          nextDueDate: childValidUntil,
        });
      }
    });
    return items;
  }, [role, data.feeItems, data.students, data.programs, payments]);

  const schoolSponsoredItems = useMemo<any[]>(() => {
    if (role !== 'parent') return [];
    const validStudentIds = new Set((data.students || []).map((s: any) => s.id));
    if (Array.isArray((data as any).schoolSponsoredItems) && (data as any).schoolSponsoredItems.length > 0) {
      return (data as any).schoolSponsoredItems.filter((item: any) => validStudentIds.has(item.childId));
    }
    const derived: any[] = [];
    (data.students || []).forEach((child: any) => {
      if (!isSchoolStudentRecord(child) || classifyProgrammeBillingSource(null, child) !== 'SCHOOL_FUNDED') return;
      derived.push({
        id: `${child.id}::school_core`,
        childId: child.id,
        childName: child.fullName || child.studentName || child.name || 'Student',
        childClass: child.class || child.grade || 'School Track',
        schoolName: child.schoolName || 'Affiliated School',
        programName: child.programTitle || child.programName || child.plan || child.track || 'School Programme',
        billingSource: 'SCHOOL_FUNDED',
      });
    });
    return derived;
  }, [role, data]);

  // Hierarchical grouping: Child -> Tutor -> Programs
  const childGroups = useMemo(() => {
    const map = new Map<string, {
      childId: string;
      childName: string;
      childUsername?: string;
      childClass?: string;
      tutors: Map<string, { tutorId: string; tutorName: string; programs: any[] }>;
    }>();

    parentFeeItems.forEach(item => {
      if (!map.has(item.childId)) {
        map.set(item.childId, {
          childId: item.childId,
          childName: item.childName,
          childUsername: item.childUsername,
          childClass: item.childClass,
          tutors: new Map()
        });
      }
      const cEntry = map.get(item.childId)!;
      if (!cEntry.tutors.has(item.tutorId)) {
        cEntry.tutors.set(item.tutorId, {
          tutorId: item.tutorId,
          tutorName: item.tutorName,
          programs: []
        });
      }
      cEntry.tutors.get(item.tutorId)!.programs.push(item);
    });

    return Array.from(map.values()).map(c => {
      const tutors = Array.from(c.tutors.values()).map(t => ({
        tutorId: t.tutorId,
        tutorName: t.tutorName,
        programs: t.programs,
        totalAmount: t.programs.reduce(
          (acc, p) => acc + Math.max(0, Number(p.contractAmount ?? p.agreedFee ?? p.amount ?? 0)),
          0
        ),
        dueAmount: t.programs
          .filter(p => String(p.status || '').toUpperCase() !== 'PAID')
          .reduce((acc, p) => acc + Math.max(0, Number(p.amount || 0)), 0)
      }));
      const allPrograms = tutors.flatMap(t => t.programs);
      return {
        childId: c.childId,
        childName: c.childName,
        childUsername: c.childUsername,
        childClass: c.childClass,
        tutors,
        allPrograms,
        totalTuition: allPrograms.reduce(
          (acc, p) => acc + Math.max(0, Number(p.contractAmount ?? p.agreedFee ?? p.amount ?? 0)),
          0
        ),
        totalDue: allPrograms
          .filter(p => String(p.status || '').toUpperCase() !== 'PAID')
          .reduce((acc, p) => acc + Math.max(0, Number(p.amount || 0)), 0),
        allPaid: allPrograms.every(p => String(p.status || '').toUpperCase() === 'PAID')
      };
    });
  }, [parentFeeItems]);

  const pendingParentEnrollments = useMemo(() => {
    if (role !== 'parent') return [];
    return filterGenuinePendingParentEnrollmentRequests({
      requests: data.enrollments,
      linkedChildren: data.students,
    });
  }, [role, data.enrollments, data.students]);

  const selectedItems = useMemo(() => {
    return parentFeeItems.filter(item => selectedFeeItemIds.includes(item.id));
  }, [parentFeeItems, selectedFeeItemIds]);

  const selectedBaseTotal = useMemo(() => {
    return selectedItems.reduce((acc, item) => acc + item.amount, 0);
  }, [selectedItems]);

  const selectedChargePreview = useMemo(() => {
    return feeFromBase(selectedBaseTotal, feePolicy);
  }, [selectedBaseTotal, feePolicy]);

  const isPayableFeeItem = (item: any) =>
    Boolean(item) && Number(item.amount || 0) > 0 && item.status !== 'PAID';

  const toggleProgram = (progId: string) => {
    const target = parentFeeItems.find(i => i.id === progId);
    if (target && !isPayableFeeItem(target)) return;
    setSelectedFeeItemIds(prev => 
      prev.includes(progId) ? prev.filter(id => id !== progId) : [...prev, progId]
    );
  };

  const toggleTutor = (programs: any[]) => {
    const payableIds = programs.filter(isPayableFeeItem).map(p => p.id);
    if (payableIds.length === 0) return;
    const allSelected = payableIds.every(id => selectedFeeItemIds.includes(id));
    if (allSelected) {
      setSelectedFeeItemIds(prev => prev.filter(id => !payableIds.includes(id)));
    } else {
      setSelectedFeeItemIds(prev => Array.from(new Set([...prev, ...payableIds])));
    }
  };

  const toggleChild = (programs: any[]) => {
    const payableIds = programs.filter(isPayableFeeItem).map(p => p.id);
    if (payableIds.length === 0) return;
    const allSelected = payableIds.every(id => selectedFeeItemIds.includes(id));
    if (allSelected) {
      setSelectedFeeItemIds(prev => prev.filter(id => !payableIds.includes(id)));
    } else {
      setSelectedFeeItemIds(prev => Array.from(new Set([...prev, ...payableIds])));
    }
  };

  const selectAllDue = () => {
    const dueIds = parentFeeItems.filter(isPayableFeeItem).map(i => i.id);
    setSelectedFeeItemIds(dueIds);
  };

  const selectAllPrograms = () => {
    setSelectedFeeItemIds(parentFeeItems.filter(isPayableFeeItem).map(i => i.id));
  };

  const clearSelection = () => {
    setSelectedFeeItemIds([]);
  };

  const toggleExpandChild = (childId: string) => {
    setExpandedChildIds(prev => 
      prev.includes(childId) ? prev.filter(id => id !== childId) : [...prev, childId]
    );
  };

  const processParentMultiPayment = async () => {
    if (isMasqueradingActive()) {
      toast.error('Payment authorization is disabled in Superadmin Impersonation Mode.');
      return;
    }
    if (selectedItems.length === 0) {
      toast.error('Please select at least one program or tuition item to pay.');
      return;
    }
    setPaying(true);
    try {
      const payload = {
        role: 'parent',
        paymentPolicyAccepted: true,
        teachingMode: teachingMode || 'Multi-Program Curriculum Delivery',
        selectedItems: selectedItems.map(i => ({
          id: i.id,
          childId: i.childId,
          childName: i.childName,
          tutorId: i.tutorId,
          tutorName: i.tutorName,
          programId: i.programId,
          programName: i.programName,
          amount: i.amount
        })),
        amount: selectedBaseTotal,
        planName: `Tuition Settlement: ${new Set(selectedItems.map(i => i.childName)).size} Learners (${selectedItems.length} Programs)`
      };

      const result = await billingPost<any>('paystack-initialize', payload);
      if (result?.authorizationUrl) {
        if (result.authorizationUrl.startsWith('http://') || result.authorizationUrl.startsWith('https://')) {
          window.location.assign(result.authorizationUrl);
        } else {
          window.location.href = result.authorizationUrl;
        }
      } else {
        throw new Error('Paystack checkout URL was not returned by the payment server.');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to initialize checkout.');
    } finally {
      setPaying(false);
    }
  };

  // Start checkout handler
  const startCheckout = (opts?: { plan?: Plan; studentId?: string; planName?: string }) => {
    if (isMasqueradingActive()) {
      toast.error('Payment checkout is disabled in Impersonation Mode. You are viewing records in read-only mode.');
      return;
    }
    if (role === 'school') {
      setSelectedPlanId('custom_school_billing');
      setTeachingMode('Standard Institutional Curriculum Delivery');
    } else {
      const targetPlan = opts?.plan || standardPlans[0];
      if (!targetPlan) return;
      setSelectedPlanId(targetPlan.id);
      setSelectedStudentId(opts?.studentId || selectedStudentId || data.students?.[0]?.id || '');
      setTeachingMode(targetPlan.teachingModes?.[0] || 'Standard Delivery');
    }
    setShowCheckout(true);
  };

  const processPayment = async () => { 
    if (isMasqueradingActive()) {
      toast.error('Payment authorization is disabled in Superadmin Impersonation Mode.');
      return;
    }
    if (role === 'parent' && !selectedStudentId) { 
      toast.error('Please select the child this payment is for.'); 
      return; 
    } 
    setPaying(true); 
    try { 
      const checkoutPayload: Record<string, any> = {
        role,
        paymentPolicyAccepted: true,
        teachingMode: teachingMode || 'Standard Delivery'
      };

      if (role === 'school') {
        if (!isLegacyGlobalBillingMode) {
          if (selectedSchoolPrograms.length === 0 || schoolFee <= 0) {
            toast.error('Please select at least one payable school programme before proceeding.');
            setPaying(false);
            return;
          }
          const progNames = selectedSchoolPrograms.map((p) => p.name).join(', ');
          checkoutPayload.selectedProgramIds = selectedSchoolPrograms.map((p) => p.id);
          checkoutPayload.selectedPrograms = progNames;
          checkoutPayload.paymentPercentage = paymentPercentage;
          checkoutPayload.planId = 'school_custom_fee';
          checkoutPayload.planName = `Institutional Subscription (${selectedSchoolPrograms.length} Programme${selectedSchoolPrograms.length === 1 ? '' : 's'} · ${paymentPercentage}%)`;
          checkoutPayload.cycle = schoolCycle;
          checkoutPayload.paymentMode = selectedMode;
          checkoutPayload.durationWeeks = schoolCycle === 'monthly' ? 4 : 12;
        } else {
          const progNames =
            schoolPrograms.map((p: any) => p.name).filter(Boolean).join(', ') ||
            'Institutional Technology Partnership';
          checkoutPayload.amount = schoolFee;
          checkoutPayload.baseAmount = schoolFee;
          checkoutPayload.fullProgramFee = baseTotalForPrograms;
          checkoutPayload.paymentPercentage = paymentPercentage;
          checkoutPayload.remainingBalance = remainingBalance;
          checkoutPayload.selectedPrograms = progNames;
          checkoutPayload.planId = 'school_custom_fee';
          checkoutPayload.planName = `Institutional Subscription (${paymentPercentage}% Paid - ${progNames})`;
          checkoutPayload.cycle = schoolCycle;
          checkoutPayload.paymentMode = selectedMode;
          checkoutPayload.durationWeeks = schoolCycle === 'monthly' ? 4 : 12;
        }
      } else {
        const plan = standardPlans.find(p => p.id === selectedPlanId) || standardPlans[0];
        checkoutPayload.planId = plan ? plan.id : 'parent_tuition';
        checkoutPayload.studentId = selectedStudentId || undefined;
        checkoutPayload.durationWeeks = 4;
      }

      const result = await billingPost<any>('paystack-initialize', checkoutPayload); 
      if (result?.authorizationUrl) {
        if (result.authorizationUrl.startsWith('http://') || result.authorizationUrl.startsWith('https://')) {
          window.location.assign(result.authorizationUrl);
        } else {
          window.location.href = result.authorizationUrl;
        }
      } else {
        throw new Error('Paystack checkout URL was not returned by the payment server.');
      } 
    } catch (error) { 
      toast.error(error instanceof Error ? error.message : 'Unable to start checkout.'); 
    } finally { 
      setPaying(false); 
    } 
  };

  const openProgrammeEnrollmentCheckout = (
    enrollment: ProgrammeEnrollmentRecord,
    defaultOpt: 'full' | 'deposit' | 'balance' | 'renewal'
  ) => {
    if (isMasqueradingActive()) {
      toast.error('Payment checkout is disabled in Superadmin Impersonation Mode.');
      return;
    }
    if (isEnrollmentAgreementBlockingPayment(enrollment)) {
      toast.error('Please review and electronically sign your programme agreement in the Agreements section before paying.');
      return;
    }
    setRecurringConsentAccepted(false);
    setActiveProgEnrollment(enrollment);
    setProgPaymentOption(defaultOpt);
    if (!studentPayerEmail && enrollment.studentEmail && !enrollment.studentEmail.endsWith('.local')) {
      setStudentPayerEmail(enrollment.studentEmail);
    }
  };

  const processProgrammeEnrollmentPayment = async () => {
    if (!activeProgEnrollment) return;
    if (isMasqueradingActive()) {
      toast.error('Payment authorization is disabled in Superadmin Impersonation Mode.');
      return;
    }
    if (isEnrollmentAgreementBlockingPayment(activeProgEnrollment)) {
      toast.error('Please sign your required programme agreement before initiating payment.');
      return;
    }
    const isRecurringBilling = activeProgEnrollment.billingType === 'RECURRING';
    if (isRecurringBilling && !recurringConsentAccepted) {
      toast.error('Please review and accept the recurring Paystack subscription terms before continuing.');
      return;
    }
    const cleanEmail = studentPayerEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('.local') || cleanEmail.endsWith('.invalid')) {
      toast.error('Please enter a valid personal email address to receive your Paystack receipt.');
      return;
    }
    setPaying(true);
    try {
      const result = await billingPost<any>('paystack-initialize', {
        role: 'student',
        programmeEnrollmentId: activeProgEnrollment.id,
        paymentOption: progPaymentOption,
        payerEmail: cleanEmail,
        paymentPolicyAccepted: true,
        ...(isRecurringBilling ? { recurringConsentAccepted: true } : {}),
      });
      if (result?.authorizationUrl) {
        if (result.authorizationUrl.startsWith('http://') || result.authorizationUrl.startsWith('https://')) {
          window.location.assign(result.authorizationUrl);
        } else {
          window.location.href = result.authorizationUrl;
        }
      } else {
        throw new Error('Paystack checkout URL was not returned by the payment server.');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to initialize programme checkout.');
    } finally {
      setPaying(false);
    }
  };

  const handleCancelProgrammeSubscription = async (enrollmentId: string) => {
    if (isMasqueradingActive()) {
      toast.error('Subscription changes are disabled in Superadmin Impersonation Mode.');
      return;
    }
    setCancellingSubId(enrollmentId);
    try {
      await billingPost('paystack-subscription', {
        action: 'cancel',
        programmeEnrollmentId: enrollmentId,
      });
      toast.success('Auto-renewal cancelled for this programme. Your access remains active through the current paid period.');
      setConfirmCancelSubId(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to cancel auto-renewal right now.');
    } finally {
      setCancellingSubId(null);
    }
  };

  const saveBank = async (event: React.FormEvent) => { 
    event.preventDefault(); 
    setSavingBank(true); 
    try { 
      await billingPost('wallet-withdraw', { action: 'save_bank', bankCode, accountNumber }); 
      toast.success('Verified bank account saved.'); 
      await load(); 
    } catch (error) { 
      toast.error(error instanceof Error ? error.message : 'Unable to verify bank account.'); 
    } finally { 
      setSavingBank(false); 
    } 
  };

  const withdraw = async (event: React.FormEvent) => { 
    event.preventDefault(); 
    setWithdrawing(true); 
    try { 
      await billingPost('wallet-withdraw', { action: 'withdraw', amount: Number(withdrawalAmount) }); 
      toast.success('Withdrawal submitted.'); 
      setWithdrawalAmount(''); 
      await load(); 
    } catch (error) { 
      toast.error(error instanceof Error ? error.message : 'Unable to submit withdrawal.'); 
    } finally { 
      setWithdrawing(false); 
    } 
  };

  if (loading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-150" aria-label="Loading billing workspace">
        <SEO title="Billing Workspace | Jaystarbliss Studios" description="Loading billing records" noindex={true} />
        <MetricGridSkeleton count={4} />
        <TableSkeleton rows={5} columns={5} />
      </div>
    );
  }

  // 1. CONDITIONAL VIEW: Student registered by School or Parent (EXEMPT)
  if (role === 'student' && data.isExempt) {
    return (
      <section className="space-y-6" aria-label="Billing center">
        <SEO title="Student Billing & Curriculum Status | Jaystarbliss Studios" description="Sponsored student status" noindex={true} />

        <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 md:p-8 shadow-xs">
          <div className="flex items-start gap-4">
            <div className="min-w-12 min-h-12 rounded-xl bg-slate-900 text-white dark:bg-slate-800 flex items-center justify-center">
              <CheckCircle2 size={24} className="text-brand-red" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white">
                No Individual Billing Required
              </h2>
              <p className="text-xs md:text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed max-w-3xl">
                Your account is linked to <strong className="text-slate-900 dark:text-white font-black">{data.managerName || (data.managedBy === 'school' ? 'your partner school' : 'your parent / guardian')}</strong>. 
                All program subscriptions, learning resources, and hands-on lab sessions are centrally administered. 
                Enjoy your learning journey!
              </p>

              <div className="mt-6 flex flex-wrap gap-6 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Curriculum Access:</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    Active &amp; Unlimited
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">CBT &amp; Practical Exams:</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    Passcode Enabled
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // 2. SCHOOL PORTAL: Admin-Controlled Selective Programme Billing
  if (role === 'school') {
    const chargePreview = feeFromBase(schoolFee, feePolicy);
    const hasReminder = Boolean(schoolBilling?.lastReminderSentAt || schoolBilling?.status === 'DUE');
    const selectedModeLabel = selectedMode === 'advance_termly'
      ? 'Advance Termly'
      : selectedMode === 'advance_monthly'
      ? 'Advance Monthly'
      : selectedMode === 'post_termly'
      ? 'Post Termly'
      : 'Post Monthly';

    const schoolVerifiedPaidFromLedger = payments.reduce(
      (acc: number, p: PaymentRecord) => acc + extractPaymentAmountNaira(p),
      0
    );

    const perProgAmountPaidSum = allNormalizedSchoolPrograms.reduce(
      (acc, p) => acc + Math.max(0, Number(p.amountPaid || 0)),
      0
    );
    const perProgBalanceDueSum = allNormalizedSchoolPrograms.reduce(
      (acc, p) => acc + (p.isPayableNow ? Math.max(0, Number(p.remainingBalance || 0)) : 0),
      0
    );

    const schoolVerifiedPaid = isLegacyGlobalBillingMode
      ? schoolVerifiedPaidFromLedger
      : Math.max(perProgAmountPaidSum, schoolVerifiedPaidFromLedger);
    const schoolBalanceDue = isLegacyGlobalBillingMode
      ? schoolBilling?.remainingBalance !== undefined && schoolBilling?.remainingBalance !== null
        ? Math.max(0, Number(schoolBilling.remainingBalance))
        : Math.max(0, configuredFee - schoolVerifiedPaidFromLedger)
      : perProgBalanceDueSum;
    const schoolTotalFees = isLegacyGlobalBillingMode
      ? Math.max(configuredFee, schoolVerifiedPaid + schoolBalanceDue)
      : Math.max(
          allNormalizedSchoolPrograms.reduce(
            (acc, p) =>
              acc +
              (p.paymentRequirement === 'FREE' || p.complimentaryEvaluation.isActiveComplimentary
                ? 0
                : Math.max(p.standardFee, p.amountPaid + (p.isPayableNow ? p.remainingBalance : 0))),
            0
          ),
          schoolVerifiedPaid + schoolBalanceDue
        );

    const earliestDueProg = payableSchoolPrograms
      .filter((p) => p.nextDueDate)
      .sort((a, b) => new Date(a.nextDueDate).getTime() - new Date(b.nextDueDate).getTime())[0];

    const schoolDueDateLabel = earliestDueProg?.nextDueDate
      ? new Date(earliestDueProg.nextDueDate).toLocaleDateString('en-NG', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : schoolBilling?.nextDueDate
      ? new Date(schoolBilling.nextDueDate).toLocaleDateString('en-NG', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : schoolBalanceDue > 0
      ? 'Payment Due'
      : 'Active Access';

    const toggleSchoolProgrammeSelection = (prog: NormalizedSchoolProgramme) => {
      if (!prog.isPayableNow) return;
      setSelectedProgramIds((prev) =>
        prev.includes(prog.id) ? prev.filter((id) => id !== prog.id) : [...prev, prog.id]
      );
    };

    const handleSelectAllDueProgrammes = () => {
      setSelectedProgramIds(payableSchoolPrograms.map((p) => p.id));
    };

    const handleClearSchoolSelection = () => {
      setSelectedProgramIds([]);
    };

    const handlePayAllOutstandingProgrammes = () => {
      if (isMasqueradingActive()) {
        toast.error('Payment checkout is disabled in Impersonation Mode.');
        return;
      }
      if (isLegacyGlobalBillingMode) {
        startCheckout();
        return;
      }
      const allDueIds = payableSchoolPrograms.map((p) => p.id);
      if (allDueIds.length === 0) {
        toast.info('All school programmes are already settled, permanently free, or covered by an active complimentary offer.');
        return;
      }
      setSelectedProgramIds(allDueIds);
      startCheckout();
    };

    const formatPaymentBadge = (prog: NormalizedSchoolProgramme) => {
      if (prog.paymentStatus === 'FREE') {
        return { label: 'Free', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/60' };
      }
      if (prog.paymentStatus === 'COMPLIMENTARY') {
        return { label: 'Complimentary', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/30 dark:text-indigo-300 dark:border-indigo-900/60' };
      }
      if (prog.paymentStatus === 'PAID') {
        return { label: 'Paid', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/60' };
      }
      if (prog.paymentStatus === 'PARTIALLY_PAID') {
        return { label: 'Partially Paid', cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/60' };
      }
      return { label: 'Payment Due', cls: 'bg-red-50 text-[#B91C1C] border-[#B91C1C]/30 dark:bg-red-950/30 dark:text-red-300 dark:border-red-900/60' };
    };

    const formatAccessBadge = (prog: NormalizedSchoolProgramme) => {
      switch (prog.accessStatus) {
        case 'ACTIVE_PAID':
          return 'Active (Paid)';
        case 'COMPLIMENTARY_ACTIVE':
          return 'Active (Complimentary)';
        case 'PERMANENTLY_FREE':
          return 'Active (Free)';
        case 'PARTIALLY_PAID':
          return 'Active (Partial)';
        case 'GRACE_PERIOD':
          return 'Grace Period';
        case 'UPCOMING':
          return 'Upcoming';
        case 'COMPLETED':
          return 'Completed';
        case 'EXPIRED':
          return 'Expired';
        case 'PAUSED':
          return 'Paused';
        default:
          return 'Awaiting Payment';
      }
    };

    const schoolBanners = (
      <>
        {hasReminder && (
          <div className="p-5 rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-brand-red/30 flex items-start gap-3 text-xs text-slate-800 dark:text-slate-200">
            <Bell className="text-brand-red mt-0.5 flex-shrink-0" size={18} />
            <div>
              <strong className="font-black text-sm block text-brand-red">Payment Renewal Notice</strong>
              <span className="mt-1 block leading-relaxed">
                Your institutional subscription has programme balances scheduled for settlement or renewal.
                {schoolBilling?.nextDueDate && ` Scheduled Due Date: ${new Date(schoolBilling.nextDueDate).toLocaleDateString('en-NG', { dateStyle: 'long' })}.`}
              </span>
            </div>
          </div>
        )}
        {isMasqueradingActive() && (
          <div className="p-4 rounded-2xl bg-slate-100 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2.5">
              <ShieldCheck size={18} className="text-brand-red shrink-0" />
              <div>
                <strong className="block font-black">Superadmin Impersonation Mode Active</strong>
                <span>Payment authorization and Paystack checkouts are disabled while impersonating. Invoices, ledger breakdowns, and payment history are available in read-only mode.</span>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider bg-red-50 dark:bg-red-950/50 text-brand-red shrink-0 border border-brand-red/20">
              Payments Disabled
            </span>
          </div>
        )}
      </>
    );

    const schoolFeeSummaryItems: BillingFeeLineSummary[] = isLegacyGlobalBillingMode
      ? [
          {
            id: 'legacy_school_contract',
            title:
              schoolPrograms.map((p: any) => p.name).filter(Boolean).join(', ') ||
              'Institutional Technology Partnership',
            subtitle: 'Legacy Single-Contract Institutional Schedule',
            amount: configuredFee,
            paidAmount: schoolVerifiedPaid,
            remainingAmount: schoolBalanceDue,
            durationLabel: schoolCycle === 'monthly' ? '4 Weeks' : '12 Weeks',
            statusLabel: schoolBalanceDue > 0 ? 'Payment Due' : 'Active',
            statusTone: schoolBalanceDue > 0 ? 'due' : 'active',
          },
        ]
      : allNormalizedSchoolPrograms.map((prog) => ({
          id: prog.id,
          title: prog.name,
          subtitle: prog.complimentaryEvaluation.isActiveComplimentary
            ? `Complimentary Offer (Ends ${prog.complimentaryEvaluation.endDate || 'Scheduled Date'})`
            : prog.paymentRequirement === 'FREE'
            ? 'Permanently Free Programme'
            : prog.billingModel === 'per_head'
            ? `Per Head · ₦${prog.amountPerHead.toLocaleString()}/learner · ${prog.classRange}`
            : `Fixed Package · ${prog.classRange}`,
          amount: prog.complimentaryEvaluation.isActiveComplimentary ? 0 : prog.standardFee,
          paidAmount: prog.amountPaid,
          remainingAmount: prog.remainingBalance,
          durationLabel:
            prog.billingFrequency === 'monthly'
              ? '4 Weeks'
              : prog.billingFrequency === 'annual'
              ? '12 Months'
              : '12 Weeks',
          statusLabel:
            prog.paymentStatus === 'COMPLIMENTARY'
              ? 'Complimentary'
              : prog.paymentStatus === 'FREE'
              ? 'Free'
              : prog.paymentStatus === 'PAID'
              ? 'Paid'
              : prog.paymentStatus === 'PARTIALLY_PAID'
              ? 'Partially Paid'
              : 'Payment Due',
          statusTone:
            prog.paymentStatus === 'PAID' ||
            prog.paymentStatus === 'FREE' ||
            prog.paymentStatus === 'COMPLIMENTARY'
              ? 'active'
              : prog.paymentStatus === 'PARTIALLY_PAID'
              ? 'partial'
              : 'due',
        }));

    const reviewModalLineItems = isLegacyGlobalBillingMode
      ? [
          {
            id: 'legacy_school_contract',
            primary:
              schoolPrograms.map((p: any) => p.name).filter(Boolean).join(', ') ||
              'Institutional Technology Partnership',
            secondary: 'Legacy Single-Contract Institutional Subscription',
            meta: `${paymentPercentage}% settlement schedule`,
            amount: schoolFee,
          },
        ]
      : selectedSchoolAllocations.map((alloc) => ({
          id: alloc.programId,
          primary: alloc.programName,
          secondary: alloc.details,
          meta:
            alloc.remainingBalanceAfterPayment > 0
              ? `Balance after this payment: ${formatNaira(alloc.remainingBalanceAfterPayment)}`
              : `Full remaining balance settled (${formatNaira(alloc.standardFee)} standard fee)`,
          amount: alloc.amountAllocated,
        }));

    return (
      <section aria-label="School billing center">
        <SEO title="Billing & Fees | Jaystarbliss Studios" description="Institutional subscription and billing portal." noindex={true} />

        <BillingEditorialShell
          role="school"
          subtitle="Review each school programme's independent fee status, complimentary offers, and selectively settle one or more programmes."
          sessionLabel={schoolCycle === 'monthly' ? '4 Weeks Cycle' : '12 Weeks Term'}
          totalFees={schoolTotalFees}
          amountPaid={schoolVerifiedPaid}
          balanceDue={schoolBalanceDue}
          payableNowAmount={schoolFee > 0 ? schoolFee : schoolBalanceDue}
          dueDateLabel={schoolDueDateLabel}
          activeTab={billingSubTab}
          onTabChange={setBillingSubTab}
          onRefresh={() => void load()}
          paymentDisabled={isMasqueradingActive() || (!isLegacyGlobalBillingMode && payableSchoolPrograms.length === 0)}
          feeSummaryItems={schoolFeeSummaryItems}
          onMakePayment={() => {
            if (isMasqueradingActive()) return;
            if (isLegacyGlobalBillingMode && schoolFee > 0) {
              startCheckout();
              return;
            }
            if (selectedSchoolPrograms.length > 0 && schoolFee > 0) {
              startCheckout();
              return;
            }
            if (payableSchoolPrograms.length > 0) {
              setBillingSubTab('structure');
              toast.info('Select the specific programmes you want to pay below, or click Pay All Outstanding Programmes.');
            } else {
              setBillingSubTab('structure');
            }
          }}
          banners={
            <>
              {paystackVerificationBanner}
              {schoolBanners}
            </>
          }
          paymentHistorySlot={
            <FintechTransactionHistory
              transactions={allTransactions.map(p => ({ ...p, amount: extractPaymentAmountNaira(p) }))}
              title="Institutional Transactions & Receipts"
              role="school"
              emptyMessage="No transaction records on file"
            />
          }
          feeStructureSlot={
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column (8 cols): Interactive Selective Programme Fee Table + Schedule Controls */}
              <div className="lg:col-span-8 space-y-5">
                <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-2xs">
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm sm:text-base font-bold text-[#14284B] dark:text-white">
                        School Programmes &amp; Selective Billing
                      </h2>
                      <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        Each programme maintains an independent balance. Check the exact programmes you wish to settle today.
                      </p>
                    </div>
                    {!isLegacyGlobalBillingMode && payableSchoolPrograms.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleSelectAllDueProgrammes}
                          className="min-h-8 px-3 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-bold text-[#14284B] dark:text-white cursor-pointer transition-colors"
                        >
                          Select All Due ({payableSchoolPrograms.length})
                        </button>
                        <button
                          type="button"
                          onClick={handleClearSchoolSelection}
                          disabled={selectedSchoolPrograms.length === 0}
                          className="min-h-8 px-3 rounded-lg border border-slate-200 dark:border-zinc-700 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 disabled:opacity-40 cursor-pointer transition-colors"
                        >
                          Clear Selection
                        </button>
                        <button
                          type="button"
                          disabled={isMasqueradingActive()}
                          onClick={handlePayAllOutstandingProgrammes}
                          className="min-h-8 px-3 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer transition-colors"
                        >
                          Pay All Outstanding Programmes
                        </button>
                      </div>
                    )}
                  </div>

                  {isLegacyGlobalBillingMode ? (
                    <div className="p-5 sm:p-6 space-y-3">
                      <div className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-bold text-sm text-[#14284B] dark:text-white">
                              Legacy Single-Contract Partnership Fee
                            </h3>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-200/80 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                              Legacy Mode
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                            {schoolPrograms.length > 0
                              ? `Covers configured tracks: ${schoolPrograms.map((p: any) => p.name).filter(Boolean).join(', ')}`
                              : 'Central institutional fee agreement managed on the school billing contract.'}
                          </p>
                        </div>
                        <div className="text-left sm:text-right shrink-0 tabular-nums">
                          <div className="text-[11px] text-slate-500">Contract Fee</div>
                          <strong className="text-base font-extrabold text-[#14284B] dark:text-white">
                            {formatNaira(configuredFee)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ) : allNormalizedSchoolPrograms.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <p className="text-sm font-bold text-[#14284B] dark:text-white">
                        No Institutional Programmes Assigned
                      </p>
                      <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
                        No programme fee schedule has been assigned to {data.schoolInfo?.name || 'this school'} yet. Please contact the administration desk.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Desktop / Tablet Programme Fee Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-50 dark:bg-zinc-900/70 border-b border-slate-200 dark:border-zinc-800 text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                            <tr>
                              <th className="py-3 pl-5 pr-2 w-10">Pay</th>
                              <th className="py-3 px-3">Programme &amp; Coverage</th>
                              <th className="py-3 px-3">Schedule</th>
                              <th className="py-3 px-3 text-right">Total Fee</th>
                              <th className="py-3 px-3 text-right">Paid</th>
                              <th className="py-3 px-3 text-right">Balance</th>
                              <th className="py-3 pl-3 pr-5 text-right">Status &amp; Access</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                            {allNormalizedSchoolPrograms.map((prog) => {
                              const isSelected = selectedSchoolPrograms.some((sp) => sp.id === prog.id);
                              const badge = formatPaymentBadge(prog);
                              const effectiveTotalDisplay = prog.complimentaryEvaluation.isActiveComplimentary
                                ? 0
                                : prog.standardFee;

                              return (
                                <tr
                                  key={prog.id}
                                  onClick={() => toggleSchoolProgrammeSelection(prog)}
                                  className={`transition-colors ${
                                    prog.isPayableNow
                                      ? isSelected
                                        ? 'bg-red-50/40 dark:bg-[#B91C1C]/12 cursor-pointer'
                                        : 'hover:bg-slate-50 dark:hover:bg-zinc-900/40 cursor-pointer'
                                      : 'bg-slate-50/40 dark:bg-zinc-900/20'
                                  }`}
                                >
                                  <td className="py-3.5 pl-5 pr-2 align-top">
                                    {prog.isPayableNow ? (
                                      <button
                                        type="button"
                                        aria-label={`Select ${prog.name} for payment`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleSchoolProgrammeSelection(prog);
                                        }}
                                        className="mt-0.5 text-[#B91C1C] cursor-pointer"
                                      >
                                        {isSelected ? (
                                          <CheckSquare size={17} />
                                        ) : (
                                          <Square size={17} className="text-slate-400 dark:text-zinc-500" />
                                        )}
                                      </button>
                                    ) : (
                                      <span
                                        title={
                                          prog.paymentStatus === 'PAID'
                                            ? 'Already paid in full'
                                            : prog.paymentStatus === 'COMPLIMENTARY'
                                            ? 'Covered by active complimentary offer (₦0 payable)'
                                            : prog.paymentStatus === 'FREE'
                                            ? 'Permanently free programme'
                                            : 'Not currently payable'
                                        }
                                        className="mt-0.5 inline-flex text-slate-300 dark:text-zinc-600"
                                      >
                                        <Lock size={15} />
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3.5 px-3 align-top max-w-[260px]">
                                    <div className="font-bold text-[#14284B] dark:text-white text-xs sm:text-[13px]">
                                      {prog.name}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                                      {prog.billingModel === 'per_head'
                                        ? `Per Head (₦${prog.amountPerHead.toLocaleString()}/learner)`
                                        : 'Fixed Package'}{' '}
                                      · {prog.classRange}
                                    </div>
                                    {prog.complimentaryEvaluation.isActiveComplimentary && (
                                      <div className="mt-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                                        Complimentary free offer until{' '}
                                        <strong>{prog.complimentaryEvaluation.endDate || 'configured end'}</strong>
                                        {prog.standardFee > 0 && prog.complimentaryEvaluation.resumesStandardBillingOn
                                          ? ` · Standard fee (${formatNaira(prog.standardFee)}) resumes ${prog.complimentaryEvaluation.resumesStandardBillingOn}`
                                          : ''}
                                      </div>
                                    )}
                                    {prog.complimentaryEvaluation.status === 'EXPIRED' && prog.isPayableNow && (
                                      <div className="mt-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                        Complimentary offer ended ({prog.complimentaryEvaluation.endDate}). Standard billing active.
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3.5 px-3 align-top whitespace-nowrap text-slate-600 dark:text-zinc-300">
                                    <div className="font-semibold capitalize">{prog.billingFrequency}</div>
                                    <div className="text-[11px] text-slate-400 dark:text-zinc-500">
                                      {prog.nextDueDate ? `Due ${prog.nextDueDate.slice(0, 10)}` : prog.lifecyclePolicy === 'ONE_OFF' ? 'One-Off' : 'Renewable'}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-3 align-top text-right tabular-nums whitespace-nowrap">
                                    {prog.complimentaryEvaluation.isActiveComplimentary && prog.standardFee > 0 ? (
                                      <div>
                                        <span className="font-bold text-indigo-700 dark:text-indigo-300">{formatNaira(0)}</span>
                                        <span className="block text-[10px] line-through text-slate-400">
                                          {formatNaira(prog.standardFee)}
                                        </span>
                                      </div>
                                    ) : (
                                      <span className="font-bold text-[#14284B] dark:text-white">
                                        {prog.paymentRequirement === 'FREE' ? 'Free (₦0)' : formatNaira(effectiveTotalDisplay)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3.5 px-3 align-top text-right tabular-nums whitespace-nowrap text-slate-700 dark:text-zinc-300 font-semibold">
                                    {formatNaira(prog.amountPaid)}
                                  </td>
                                  <td className="py-3.5 px-3 align-top text-right tabular-nums whitespace-nowrap">
                                    <strong className={prog.remainingBalance > 0 ? 'text-[#B91C1C] dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
                                      {formatNaira(prog.remainingBalance)}
                                    </strong>
                                  </td>
                                  <td className="py-3.5 pl-3 pr-5 align-top text-right whitespace-nowrap">
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${badge.cls}`}>
                                      {badge.label}
                                    </span>
                                    <div className="text-[10px] text-slate-500 dark:text-zinc-400 mt-1">
                                      {formatAccessBadge(prog)}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Card Programme Fee View */}
                      <div className="md:hidden divide-y divide-slate-100 dark:divide-zinc-800/80">
                        {allNormalizedSchoolPrograms.map((prog) => {
                          const isSelected = selectedSchoolPrograms.some((sp) => sp.id === prog.id);
                          const badge = formatPaymentBadge(prog);
                          return (
                            <div
                              key={prog.id}
                              onClick={() => toggleSchoolProgrammeSelection(prog)}
                              className={`p-4 space-y-2.5 ${
                                prog.isPayableNow
                                  ? isSelected
                                    ? 'bg-red-50/40 dark:bg-[#B91C1C]/12 cursor-pointer'
                                    : 'cursor-pointer'
                                  : 'bg-slate-50/40 dark:bg-zinc-900/20'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex items-start gap-2.5 min-w-0">
                                  {prog.isPayableNow ? (
                                    <span className="mt-0.5 text-[#B91C1C] shrink-0">
                                      {isSelected ? <CheckSquare size={17} /> : <Square size={17} className="text-slate-400" />}
                                    </span>
                                  ) : (
                                    <span className="mt-0.5 text-slate-400 shrink-0">
                                      <Lock size={15} />
                                    </span>
                                  )}
                                  <div className="min-w-0">
                                    <h3 className="font-bold text-xs text-[#14284B] dark:text-white">
                                      {prog.name}
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                                      {prog.billingModel === 'per_head'
                                        ? `Per Head (₦${prog.amountPerHead.toLocaleString()})`
                                        : 'Fixed Package'}{' '}
                                      · {prog.classRange} · <span className="capitalize">{prog.billingFrequency}</span>
                                    </p>
                                  </div>
                                </div>
                                <span className={`shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              </div>

                              {prog.complimentaryEvaluation.isActiveComplimentary && (
                                <p className="text-[11px] text-indigo-700 dark:text-indigo-300 pl-6">
                                  Complimentary until {prog.complimentaryEvaluation.endDate || 'configured end'}. Standard fee ({formatNaira(prog.standardFee)}) applies afterwards.
                                </p>
                              )}

                              <div className="grid grid-cols-3 gap-2 pl-6 pt-1 text-[11px] tabular-nums">
                                <div>
                                  <span className="block text-slate-400">Fee</span>
                                  <strong className="text-[#14284B] dark:text-white">
                                    {prog.complimentaryEvaluation.isActiveComplimentary || prog.paymentRequirement === 'FREE'
                                      ? formatNaira(0)
                                      : formatNaira(prog.standardFee)}
                                  </strong>
                                </div>
                                <div>
                                  <span className="block text-slate-400">Paid</span>
                                  <strong className="text-slate-700 dark:text-zinc-200">
                                    {formatNaira(prog.amountPaid)}
                                  </strong>
                                </div>
                                <div>
                                  <span className="block text-slate-400">Balance</span>
                                  <strong className={prog.remainingBalance > 0 ? 'text-[#B91C1C]' : 'text-emerald-700'}>
                                    {formatNaira(prog.remainingBalance)}
                                  </strong>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>

                {/* Settlement Configuration Card (Upfront Percentage & Billing Mode) */}
                {hasConfiguredSubscription && (isLegacyGlobalBillingMode || payableSchoolPrograms.length > 0) && (
                  <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5">
                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-[#14284B] dark:text-white">
                        Settlement Schedule Options
                      </h3>
                      <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        Approved upfront installment percentage applies proportionally across only the selected programmes.
                      </p>
                    </div>

                    {/* Upfront Percentage */}
                    <div className="space-y-2">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                        Upfront Payment Percentage
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {[
                          { pct: 100, label: '100% Full Payment', desc: 'Settle selected balance in full' },
                          { pct: 70, label: '70% Upfront', desc: '30% deferred per programme' },
                          { pct: 50, label: '50% Half Termly', desc: '50% deferred per programme' }
                        ].map(opt => (
                          <button
                            key={opt.pct}
                            type="button"
                            onClick={() => setPaymentPercentage(opt.pct)}
                            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                              paymentPercentage === opt.pct
                                ? 'border-[#B91C1C] bg-red-50/50 dark:bg-[#B91C1C]/12 text-[#14284B] dark:text-white'
                                : 'border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-[#18181B] hover:border-slate-300 dark:hover:border-zinc-700 text-slate-600 dark:text-zinc-300'
                            }`}
                          >
                            <div className="text-xs font-bold">{opt.label}</div>
                            <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">{opt.desc}</div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {paymentPercentage < 100 && baseTotalForPrograms > 0 && (
                      <div className="p-3.5 rounded-xl bg-red-50/60 dark:bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs text-slate-700 dark:text-zinc-300">
                        <strong className="text-[#B91C1C] dark:text-red-400">
                          Upfront Installment ({paymentPercentage}%):
                        </strong>{' '}
                        Paying <strong>{formatNaira(schoolFee)}</strong> now leaves a remaining balance of{' '}
                        <strong className="text-[#B91C1C] dark:text-red-400">{formatNaira(remainingBalance)}</strong> across the selected programme(s).
                      </div>
                    )}

                    {/* Billing Mode */}
                    <div className="space-y-2">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                        Billing Mode
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {[
                          { id: 'advance_termly', label: 'Advance Termly', desc: 'Upfront for the 12-week term.' },
                          { id: 'advance_monthly', label: 'Advance Monthly', desc: 'Upfront for 4 weeks of access.' },
                          { id: 'post_termly', label: 'Post Termly', desc: 'Settle invoice at end of term.' },
                          { id: 'post_monthly', label: 'Post Monthly', desc: 'Settle invoice at end of month.' }
                        ]
                          .filter(m => allowedSchoolModes.includes(m.id))
                          .map(modeOpt => (
                            <button
                              key={modeOpt.id}
                              type="button"
                              onClick={() => setSelectedMode(modeOpt.id)}
                              className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                                selectedMode === modeOpt.id
                                  ? 'border-[#B91C1C] bg-red-50/50 dark:bg-[#B91C1C]/12 text-[#14284B] dark:text-white'
                                  : 'border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-[#18181B] hover:border-slate-300 dark:hover:border-zinc-700 text-slate-600 dark:text-zinc-300'
                              }`}
                            >
                              <div className="flex items-center justify-between font-bold text-xs">
                                <span>{modeOpt.label}</span>
                                {selectedMode === modeOpt.id && <Check size={14} className="text-[#B91C1C]" />}
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">{modeOpt.desc}</p>
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column (4 cols): Selected Programmes Checkout Summary + School Account Status */}
              <div className="lg:col-span-4 space-y-5">
                <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-[#14284B] dark:text-white">
                      Selected Checkout Summary
                    </h3>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800 text-[10px] font-bold text-slate-600 dark:text-zinc-300 tabular-nums">
                      {isLegacyGlobalBillingMode ? 'Legacy Contract' : `${selectedSchoolPrograms.length} selected`}
                    </span>
                  </div>

                  {!isLegacyGlobalBillingMode && selectedSchoolAllocations.length > 0 && (
                    <div className="rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/80 dark:border-zinc-800 p-3 space-y-2 text-xs">
                      {selectedSchoolAllocations.map((alloc) => (
                        <div key={alloc.programId} className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-[#14284B] dark:text-white truncate">
                            {alloc.programName}
                          </span>
                          <span className="font-mono font-bold text-slate-700 dark:text-zinc-200 shrink-0">
                            {formatNaira(alloc.amountAllocated)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {!isLegacyGlobalBillingMode && selectedSchoolPrograms.length === 0 && (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 p-3 text-[11px] text-slate-500 dark:text-zinc-400">
                      {payableSchoolPrograms.length > 0
                        ? 'No programmes selected yet. Check any payable programme on the left, or click Pay All Outstanding Programmes.'
                        : 'No payable outstanding programmes right now.'}
                    </div>
                  )}

                  <div className="divide-y divide-slate-100 dark:divide-zinc-800 text-xs">
                    <div className="py-2.5 flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-zinc-400">Payable Subtotal ({paymentPercentage}%)</span>
                      <span className="font-bold text-[#14284B] dark:text-white tabular-nums">
                        {formatNaira(schoolFee)}
                      </span>
                    </div>
                    <div className="py-2.5 flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-zinc-400">Est. Gateway Fee</span>
                      <span className="font-semibold text-slate-700 dark:text-zinc-300 tabular-nums">
                        {formatNaira(chargePreview.transactionFee)}
                      </span>
                    </div>
                    <div className="py-2.5 flex justify-between gap-2 text-sm">
                      <span className="font-bold text-[#14284B] dark:text-white">Est. Total</span>
                      <strong className="font-extrabold text-[#B91C1C] dark:text-red-400 tabular-nums">
                        {formatNaira(chargePreview.totalAmount)}
                      </strong>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={
                      isMasqueradingActive() ||
                      !hasConfiguredSubscription ||
                      schoolFee <= 0 ||
                      (!isLegacyGlobalBillingMode && selectedSchoolPrograms.length === 0)
                    }
                    onClick={() => startCheckout()}
                    className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-sm transition-all ${
                      isMasqueradingActive() ||
                      !hasConfiguredSubscription ||
                      schoolFee <= 0 ||
                      (!isLegacyGlobalBillingMode && selectedSchoolPrograms.length === 0)
                        ? 'bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed'
                        : 'bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white cursor-pointer'
                    }`}
                  >
                    <CreditCard size={16} />
                    <span className="tabular-nums">
                      {isMasqueradingActive()
                        ? 'Disabled in Impersonation'
                        : isLegacyGlobalBillingMode
                        ? `Pay Now · ${formatNaira(schoolFee)}`
                        : selectedSchoolPrograms.length > 0
                        ? `Pay Selected Programmes (${selectedSchoolPrograms.length}) · ${formatNaira(schoolFee)}`
                        : 'Select Programmes to Pay'}
                    </span>
                  </button>

                  {!isLegacyGlobalBillingMode &&
                    payableSchoolPrograms.length > 0 &&
                    selectedSchoolPrograms.length < payableSchoolPrograms.length && (
                      <button
                        type="button"
                        disabled={isMasqueradingActive()}
                        onClick={handlePayAllOutstandingProgrammes}
                        className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-[#B91C1C]/35 text-[#B91C1C] dark:text-red-400 hover:bg-red-50/60 dark:hover:bg-red-950/20 font-bold text-xs transition-colors cursor-pointer disabled:opacity-40"
                      >
                        Pay All Outstanding ({payableSchoolPrograms.length} ·{' '}
                        {formatNaira(schoolCheckoutSummary.totalOutstandingAllProgrammes)})
                      </button>
                    )}

                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 text-center">
                    Opens Paystack Hosted Checkout. Final fees &amp; per-programme allocations are verified server-side.
                  </p>
                </div>

                <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3 text-xs">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Institutional Account
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                    <div className="py-2 flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-zinc-400">Institution</span>
                      <span className="font-bold text-[#14284B] dark:text-white text-right truncate max-w-[180px]">
                        {data.schoolInfo?.name || 'Partner School'}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-zinc-400">Total Paid To Date</span>
                      <span className="font-bold text-[#14284B] dark:text-white tabular-nums">
                        {formatNaira(schoolVerifiedPaid)}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-zinc-400">Next Due Date</span>
                      <span className="font-bold text-[#B91C1C] dark:text-red-400">
                        {schoolDueDateLabel}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          }
        />

        {/* School Paystack Review Modal */}
        <PaystackPaymentReviewModal
          isOpen={showCheckout}
          onClose={() => { if (!paying) setShowCheckout(false); }}
          reviewKey={`school:${selectedSchoolPrograms.map((p) => p.id).join(',')}:${paymentPercentage}:${selectedMode}:${schoolFee}`}
          subtitle="Institutional Programme Settlement"
          title="Review Selected Programmes"
          description="Confirm the selected school programmes, allocation amounts, and our Payment Policy before proceeding to Paystack."
          contextRows={[
            { label: 'School / Institution', value: data.schoolInfo?.name || 'Partner School' },
            { label: 'Programmes Selected', value: isLegacyGlobalBillingMode ? 'Legacy Global Contract' : `${selectedSchoolPrograms.length} programme${selectedSchoolPrograms.length === 1 ? '' : 's'}` },
            { label: 'Billing Cycle', value: schoolCycle === 'monthly' ? 'Monthly (4 Weeks)' : 'Termly (12 Weeks)' },
            { label: 'Payment Schedule', value: selectedModeLabel },
            { label: 'Settlement Percentage', value: `${paymentPercentage}% of due balance` }
          ]}
          lineItems={reviewModalLineItems}
          installment={paymentPercentage < 100 ? {
            fullAmount: baseTotalForPrograms,
            percentage: paymentPercentage,
            payingNow: schoolFee,
            remainingBalance
          } : null}
          subtotal={schoolFee}
          estimatedFee={chargePreview.transactionFee}
          estimatedTotal={chargePreview.totalAmount}
          feeNote={`Estimated Paystack processing fee is shown for transparency. Your ${formatNaira(schoolFee)} subtotal will be allocated strictly to the listed programme(s) above.`}
          loading={paying}
          disabled={isMasqueradingActive() || (!isLegacyGlobalBillingMode && selectedSchoolPrograms.length === 0) || schoolFee <= 0}
          disabledMessage={
            isMasqueradingActive()
              ? 'Checkout is disabled in Admin Impersonation mode.'
              : 'Please select at least one payable school programme.'
          }
          onConfirmPaystack={processPayment}
        />
      </section>
    );
  }

  // 3. DEFAULT/PARENT/STAFF/INDEPENDENT STUDENT BILLING VIEW
  const verifiedPaidSum = payments.reduce(
    (acc: number, p: PaymentRecord) => acc + extractPaymentAmountNaira(p),
    0
  );

  const parentTotals = computeParentBillingTotals(parentFeeItems);
  const parentTotalTuition = parentTotals.totalAgreedFees;
  const parentBalanceDue = parentTotals.totalOutstandingBalance;
  const parentAmountPaid = parentTotals.totalAmountPaid;
  const parentEarliestDueIso =
    (data as any).earliestNextDueDate || resolveEarliestPayableDueDate(parentFeeItems) || null;

  const studentApprovedTotal = isManagedIndividualStudent
    ? individualOnboarding.applicationStatus === 'approved'
      ? Math.max(
          individualOnboarding.approvedFee,
          programmeEnrollments.reduce((acc, e) => acc + Math.max(0, Number(e.approvedFee || 0)), 0)
        )
      : 0
    : programmeEnrollments.reduce(
        (acc, e) => acc + Math.max(0, Number(e.approvedFee || 0)),
        0
      );
  const studentPaidTotal = isManagedIndividualStudent
    ? individualOnboarding.applicationStatus === 'approved'
      ? Math.max(
          individualOnboarding.amountPaid,
          programmeEnrollments.reduce((acc, e) => acc + Math.max(0, Number(e.amountPaid || 0)), 0),
          verifiedPaidSum
        )
      : 0
    : programmeEnrollments.length > 0
    ? programmeEnrollments.reduce((acc, e) => acc + Math.max(0, Number(e.amountPaid || 0)), 0)
    : verifiedPaidSum;
  const studentBalanceDue = isManagedIndividualStudent
    ? individualOnboarding.applicationStatus === 'approved'
      ? Math.max(0, studentApprovedTotal - studentPaidTotal)
      : 0
    : programmeEnrollments.length > 0
    ? programmeEnrollments.reduce(
        (acc, e) =>
          acc +
          Math.max(
            0,
            Number(e.remainingBalance ?? Math.max(0, Number(e.approvedFee || 0) - Number(e.amountPaid || 0)))
          ),
        0
      )
    : Math.max(0, Number(standardPlans[0]?.baseAmount || 0) - verifiedPaidSum);

  const studentNextDueIso =
    (isManagedIndividualStudent ? individualOnboarding.invoiceDueDate : null) ||
    programmeEnrollments.find((e) => e.nextDueDate)?.nextDueDate;
  // For parents, ALWAYS compute Total Fees, Amount Paid, and Balance Due strictly from active parent-payable programmes
  // (never fall back to cumulative historical Paystack totals or gateway-inclusive customerTotal).
  const roleTotalFees =
    role === 'parent'
      ? parentTotalTuition
      : Math.max(studentApprovedTotal, studentPaidTotal + studentBalanceDue);
  const roleAmountPaid = role === 'parent' ? parentAmountPaid : studentPaidTotal;
  const roleBalanceDue = role === 'parent' ? parentBalanceDue : studentBalanceDue;
  const roleDueDateLabel =
    isManagedIndividualStudent && individualOnboarding.applicationStatus !== 'approved'
      ? 'Awaiting Approval'
      : isManagedIndividualStudent && !individualOnboarding.paymentEligibility.canPay && individualOnboarding.paymentStatus !== 'paid'
      ? individualOnboarding.agreementStatus !== 'signed'
        ? 'Agreement Pending'
        : 'Pending Invoice'
      : role === 'parent' && parentEarliestDueIso
      ? dateLabel(parentEarliestDueIso)
      : role === 'student' && studentNextDueIso
      ? dateLabel(studentNextDueIso)
      : dueDate
      ? dueDate.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
      : roleBalanceDue > 0
      ? 'Payment Due'
      : 'Active Access';

  const impersonationBanner = isMasqueradingActive() ? (
    <div className="p-4 rounded-2xl bg-slate-100 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-slate-800 dark:text-zinc-200 text-xs flex items-center justify-between gap-3 shadow-xs">
      <div className="flex items-center gap-2.5">
        <ShieldCheck size={18} className="text-brand-red shrink-0" />
        <div>
          <strong className="block font-black">Superadmin Impersonation Mode Active</strong>
          <span>Payment processing and withdrawal requests are disabled while impersonating. All ledger histories and account details are available in read-only mode.</span>
        </div>
      </div>
      <span className="px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider bg-red-50 dark:bg-red-950/50 text-brand-red shrink-0 border border-brand-red/20">
        Payments Disabled
      </span>
    </div>
  ) : null;

  const handleEditorialMakePayment = () => {
    if (role === 'parent') {
      if (selectedItems.length > 0 && !isMasqueradingActive()) {
        setShowParentCheckoutModal(true);
      } else {
        selectAllDue();
        setBillingSubTab('structure');
      }
      return;
    }
    if (role === 'student') {
      if (isManagedIndividualStudent && !individualOnboarding.paymentEligibility.canPay) {
        toast.info(individualOnboarding.paymentEligibility.message);
        setBillingSubTab('structure');
        return;
      }
      const payableEnr = programmeEnrollments.find((enr) => {
        const st = String(enr.enrollmentStatus || '').toUpperCase();
        const fee = Number(enr.approvedFee || 0);
        const rem = Number(enr.remainingBalance ?? Math.max(0, fee - Number(enr.amountPaid || 0)));
        return fee > 0 && (st === 'APPROVED_AWAITING_PAYMENT' || st === 'APPROVED_PENDING_PAYMENT' || st === 'PARTIALLY_PAID' || st === 'RENEWAL_DUE' || rem > 0);
      });
      if (payableEnr && !isMasqueradingActive()) {
        const paid = Number(payableEnr.amountPaid || 0);
        const rem = Number(payableEnr.remainingBalance ?? Math.max(0, Number(payableEnr.approvedFee || 0) - paid));
        openProgrammeEnrollmentCheckout(payableEnr, paid > 0 && rem > 0 ? 'balance' : 'full');
      } else {
        setBillingSubTab('structure');
      }
    }
  };

  if (role === 'staff') {
    return (
      <section className="space-y-6" aria-label="Billing center">
        <SEO title="Billing Center | Jaystarbliss Studios" description="Payments, plans, receipts and staff wallet." noindex={true} />

        {impersonationBanner}

        <div className="space-y-6">
          <FintechWalletCard
            userName={data.wallet?.userName || auth.currentUser?.displayName || 'Faculty Instructor'}
            userRole="staff"
            balance={Number(data.wallet?.availableBalance || 0)}
            subTitleText="Teaching Roster"
            subTitleValue={`${data.students?.length || 0} Learners`}
            latestTransaction={payments[0] || null}
            onRefresh={load}
            onViewTransactionHistory={() => setShowStaffTransactionHistory(true)}
            onWithdraw={() => {
              setWithdrawMode('bank');
              setIsWithdrawModalOpen(true);
            }}
            onVaultClick={() => {
              setWithdrawMode('bank');
              setIsWithdrawModalOpen(true);
            }}
          />

          {Number(data.wallet?.reservedBalance || 0) > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-900 dark:text-amber-200">
                Reserved for Pending Payouts: <span className="font-mono font-black">₦{Number(data.wallet?.reservedBalance || 0).toLocaleString('en-NG')}</span>
              </span>
              <span className="text-amber-800/80 dark:text-amber-300/80">
                Held safely while your payout request is being disbursed.
              </span>
            </div>
          )}

          <TutorProgrammeEarningsPanel
            programmeTutorEarnings={Array.isArray(data.programmeTutorEarnings) ? data.programmeTutorEarnings : []}
            assignedProgrammeSplits={Array.isArray(data.assignedProgrammeSplits) ? data.assignedProgrammeSplits : []}
            assignedPrivateMentorships={Array.isArray(data.assignedPrivateMentorships) ? data.assignedPrivateMentorships : []}
            programmeEarningsSummary={data.programmeEarningsSummary || null}
            legacyPayments={payments}
          />

          {Array.isArray(data.withdrawals) && data.withdrawals.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Recent Payouts &amp; Settlements
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Minimum withdrawal: ₦{Number(data.config?.minimumWithdrawalAmount || 1000).toLocaleString('en-NG')}. Includes portal withdrawals and admin-recorded external payouts.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {data.withdrawals.slice(0, 8).map((w: any) => {
                  const isExternal = String(w.source || '').toUpperCase() === 'EXTERNAL_OFF_PORTAL';
                  const statusUpper = String(w.status || 'PAID').toUpperCase();
                  const statusDisplay =
                    statusUpper === 'PENDING_ADMIN_PAYOUT'
                      ? 'Queued for Treasury Payout'
                      : statusUpper === 'PROCESSING'
                      ? 'Processing'
                      : statusUpper === 'PAID'
                      ? 'Paid'
                      : statusUpper === 'CANCELLED'
                      ? 'Cancelled (Refunded)'
                      : statusUpper;
                  return (
                    <div key={w.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white">
                          {isExternal ? 'External Payout (Recorded by Admin)' : 'Portal Wallet Withdrawal'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                          {w.description || (w.bankName ? `${w.bankName} ••••${w.bankLast4 || ''}` : w.paymentMethod ? String(w.paymentMethod).replace(/_/g, ' ') : 'Bank transfer')} • Ref: <span className="font-mono">{w.reference || w.transferReference || w.id}</span>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono font-black text-slate-900 dark:text-white">
                          ₦{Number(w.amount || w.grossAmount || 0).toLocaleString('en-NG')}
                        </p>
                        <p className={`text-[10px] font-bold uppercase ${statusUpper === 'PENDING_ADMIN_PAYOUT' ? 'text-amber-600 dark:text-amber-400' : statusUpper === 'PAID' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-zinc-400'}`}>
                          {statusDisplay} • {dateLabel(w.paidAt || w.createdAt)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {showStaffTransactionHistory && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Teaching settlement history">
              <div className="w-full max-w-4xl max-h-[88vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-5 sm:p-7">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div><p className="text-[10px] font-black uppercase tracking-widest text-brand-red">Billing</p><h2 className="text-lg font-black text-slate-900 dark:text-white">Teaching Payouts &amp; Settlement History</h2></div>
                  <button type="button" onClick={() => setShowStaffTransactionHistory(false)} className="p-2 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"><X size={16}/></button>
                </div>
                <FintechTransactionHistory transactions={allTransactions.map(p => ({ ...p, amount: extractPaymentAmountNaira(p) }))} title="Teaching Payouts & Settlement History" role="staff" emptyMessage="No teaching payout transactions are recorded yet." />
              </div>
            </div>
          )}
        </div>

        <FintechWithdrawalModal
          isOpen={isWithdrawModalOpen}
          onClose={() => setIsWithdrawModalOpen(false)}
          availableBalance={Number(data.wallet?.availableBalance || 0)}
          initialMode="bank"
          savedBankCode={data.wallet?.bankCode || data.wallet?.bankAccount?.bankCode || bankCode}
          savedAccountNumber={data.wallet?.bankAccountNumber || data.wallet?.bankAccount?.accountNumber || accountNumber}
          savedAccountLast4={data.wallet?.bankAccountLast4 || ''}
          savedAccountName={data.wallet?.bankAccountName || data.wallet?.bankAccount?.accountName || ''}
          banksList={banks}
          withdrawalFeePolicy={data.config?.withdrawalFeePolicy}
          minimumWithdrawalAmount={Number(data.config?.minimumWithdrawalAmount || 1000)}
          onConfirmWithdrawal={handleConfirmWithdrawal}
        />
      </section>
    );
  }

  const feeStructureNode = (
    <>
      {/* Parent Hierarchical Progressive Payment & Student Plan Section */}
      {role === 'parent' ? (
        <div className="space-y-5">
          {/* Section Header & Bulk Action Toolbar */}
          <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 shadow-2xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-red-50 dark:bg-[#B91C1C]/15 text-[#B91C1C] flex items-center justify-center shrink-0">
                    <UserCheck size={17} />
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-[#14284B] dark:text-white">
                    Family Fee Structure ({childGroups.length} {childGroups.length === 1 ? 'Learner' : 'Learners'})
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400 max-w-2xl leading-relaxed">
                  Select individual programme tracks, specific instructors, or settle all due family tuition accounts at once via Paystack.
                </p>
              </div>

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={selectAllDue}
                  className="px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-[#B91C1C] dark:bg-[#B91C1C]/15 dark:hover:bg-[#B91C1C]/25 dark:text-red-400 text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Clock size={13} />
                  <span>Select All Due</span>
                </button>

                <button
                  type="button"
                  onClick={selectAllPrograms}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200 text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckSquare size={13} />
                  <span>Select All</span>
                </button>

                {selectedFeeItemIds.length > 0 && (
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200 text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <X size={13} />
                    <span>Clear ({selectedFeeItemIds.length})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (expandedChildIds.length === childGroups.length) {
                      setExpandedChildIds([]);
                    } else {
                      setExpandedChildIds(childGroups.map(c => c.childId));
                    }
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors inline-flex items-center gap-1 cursor-pointer"
                >
                  <Layers size={13} />
                  <span>{expandedChildIds.length === childGroups.length ? 'Collapse All' : 'Expand All'}</span>
                </button>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between flex-wrap gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#18181B] border border-slate-200/70 dark:border-zinc-800 text-xs overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setParentFeeFilter('all')}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                    parentFeeFilter === 'all'
                      ? 'bg-white dark:bg-zinc-800 text-[#14284B] dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-[#14284B] dark:hover:text-white'
                  }`}
                >
                  All Items ({parentFeeItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setParentFeeFilter('due')}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                    parentFeeFilter === 'due'
                      ? 'bg-white dark:bg-zinc-800 text-[#B91C1C] dark:text-red-400 shadow-xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-[#B91C1C]'
                  }`}
                >
                  Payment Due ({parentFeeItems.filter(i => i.status === 'DUE' || i.status === 'PARTIALLY_PAID').length})
                </button>
                <button
                  type="button"
                  onClick={() => setParentFeeFilter('paid')}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                    parentFeeFilter === 'paid'
                      ? 'bg-white dark:bg-zinc-800 text-[#14284B] dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-[#14284B] dark:hover:text-white'
                  }`}
                >
                  Paid &amp; Active ({parentFeeItems.filter(i => i.status === 'PAID').length})
                </button>
              </div>

              {selectedItems.length > 0 && (
                <div className="text-xs text-slate-500 dark:text-zinc-400 flex items-center gap-2 tabular-nums">
                  <span className="font-bold text-[#14284B] dark:text-white">{selectedItems.length}</span> selected:
                  <strong className="font-extrabold text-[#B91C1C] dark:text-red-400">{formatNaira(selectedBaseTotal)}</strong>
                </div>
              )}
            </div>
          </div>

          {/* LEVEL 1: Child Cards & Hierarchy */}
          {childGroups.length > 0 ? (
            <div className="space-y-4">
              {childGroups.map(child => {
                const isExpanded = expandedChildIds.includes(child.childId);
                const filteredPrograms = child.allPrograms.filter(prog => {
                  if (parentFeeFilter === 'due') return prog.status === 'DUE' || prog.status === 'PARTIALLY_PAID';
                  if (parentFeeFilter === 'paid') return prog.status === 'PAID';
                  return true;
                });

                if (filteredPrograms.length === 0 && parentFeeFilter !== 'all') {
                  return null;
                }

                const childProgIds = filteredPrograms.map(p => p.id);
                const allSelected = childProgIds.length > 0 && childProgIds.every(id => selectedFeeItemIds.includes(id));
                const someSelected = childProgIds.some(id => selectedFeeItemIds.includes(id)) && !allSelected;

                return (
                  <div 
                    key={child.childId} 
                    className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-2xs transition-all hover:border-slate-300 dark:hover:border-zinc-700"
                  >
                    {/* LEVEL 1: Child Header */}
                    <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/60 dark:bg-[#18181B] border-b border-slate-100 dark:border-zinc-800">
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Child Checkbox */}
                        <button
                          type="button"
                          onClick={() => toggleChild(filteredPrograms)}
                          className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800 text-brand-red transition-colors shrink-0 cursor-pointer"
                          title={allSelected ? "Deselect child's programs" : "Select all child's programs"}
                          aria-label={`Toggle all programs for ${child.childName}`}
                        >
                          {allSelected ? (
                            <CheckSquare size={20} className="text-brand-red" />
                          ) : someSelected ? (
                            <MinusSquare size={20} className="text-brand-red" />
                          ) : (
                            <Square size={20} className="text-slate-400 dark:text-slate-500" />
                          )}
                        </button>

                        {/* Child Avatar */}
                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-brand-red to-red-700 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                          {child.childName.charAt(0).toUpperCase()}
                        </div>

                        {/* Child Identity */}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-black text-base text-slate-900 dark:text-white truncate">
                              {child.childName}
                            </h3>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {child.childClass || 'Standard Cohort'}
                            </span>
                            {child.allPaid ? (
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                                <CheckCircle2 size={12} className="text-slate-800 dark:text-slate-200" /> All Paid
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-brand-red inline-flex items-center gap-1">
                                <Clock size={12} /> {formatNaira(child.totalDue)} Due
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            @{child.childUsername || 'student'} • {child.allPrograms.length} active learning track{child.allPrograms.length > 1 ? 's' : ''}
                          </p>
                        </div>
                      </div>

                      {/* Right side: Amount & Expand button */}
                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/60 dark:border-zinc-800">
                        <div className="text-left sm:text-right">
                          <span className="text-[10px] uppercase font-bold text-slate-400 dark:text-zinc-500 block tracking-wider">Tuition Fee</span>
                          <strong className="text-sm font-mono font-black text-[#14284B] dark:text-white tabular-nums">
                            {formatNaira(child.totalTuition)}
                          </strong>
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleExpandChild(child.childId)}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-600 dark:text-zinc-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <span>{isExpanded ? 'Hide Details' : 'View Tutors & Programs'}</span>
                          {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                      </div>
                    </div>

                    {/* EXPANDABLE SECTION: Level 2 (Tutors) & Level 3 (Programs) */}
                    {isExpanded && (
                      <div className="p-4 sm:p-6 space-y-5 bg-white dark:bg-[#111114]">
                        {child.tutors.map(tutor => {
                          const tutorFilteredPrograms = tutor.programs.filter(prog => {
                            if (parentFeeFilter === 'due') return prog.status === 'DUE' || prog.status === 'PARTIALLY_PAID';
                            if (parentFeeFilter === 'paid') return prog.status === 'PAID';
                            return true;
                          });

                          if (tutorFilteredPrograms.length === 0 && parentFeeFilter !== 'all') {
                            return null;
                          }

                          const tutorProgIds = tutorFilteredPrograms.map(p => p.id);
                          const tutorAllSelected = tutorProgIds.length > 0 && tutorProgIds.every(id => selectedFeeItemIds.includes(id));
                          const tutorSomeSelected = tutorProgIds.some(id => selectedFeeItemIds.includes(id)) && !tutorAllSelected;

                          return (
                            <div 
                              key={tutor.tutorId} 
                              className="rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/50 dark:bg-[#18181B] p-4"
                            >
                              {/* LEVEL 2: Tutor Group Header */}
                              <div className="flex items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-200/60 dark:border-zinc-800">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => toggleTutor(tutorFilteredPrograms)}
                                    className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-slate-200 dark:hover:bg-zinc-800 text-[#B91C1C] transition-colors shrink-0 cursor-pointer"
                                    title={tutorAllSelected ? "Deselect tutor's programs" : "Select all programs under this tutor"}
                                  >
                                    {tutorAllSelected ? (
                                      <CheckSquare size={17} className="text-[#B91C1C]" />
                                    ) : tutorSomeSelected ? (
                                      <MinusSquare size={17} className="text-[#B91C1C]" />
                                    ) : (
                                      <Square size={17} className="text-slate-400 dark:text-zinc-500" />
                                    )}
                                  </button>

                                  <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-zinc-800 text-[#14284B] dark:text-zinc-300 font-bold text-xs flex items-center justify-center shrink-0">
                                    <User size={14} />
                                  </div>

                                  <div className="min-w-0">
                                    <h4 className="font-bold text-xs sm:text-sm text-[#14284B] dark:text-zinc-100 truncate">
                                      Instructor: {tutor.tutorName}
                                    </h4>
                                    <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                                      {tutorFilteredPrograms.length} assigned program track{tutorFilteredPrograms.length > 1 ? 's' : ''}
                                    </span>
                                  </div>
                                </div>

                                <div className="text-right shrink-0">
                                  <span className="text-[10px] uppercase font-bold text-slate-400 dark:text-zinc-500 block">Tutor Subtotal</span>
                                  <span className="text-xs font-mono font-bold text-[#14284B] dark:text-zinc-200 tabular-nums">
                                    {formatNaira(tutor.totalAmount)}
                                  </span>
                                </div>
                              </div>

                              {/* LEVEL 3: Programs under this Tutor */}
                              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {tutorFilteredPrograms.map(prog => {
                                  const isSelected = selectedFeeItemIds.includes(prog.id);
                                  const isPaid = prog.status === 'PAID';
                                  const agreedFee = Number(prog.contractAmount ?? prog.amount ?? 0);
                                  const paidAmt = Number(prog.amountPaid || 0);
                                  const dueDateIso = prog.nextDueDate || prog.paidThrough || null;
                                  const dueDateDisplay = dueDateIso
                                    ? dateLabel(dueDateIso)
                                    : 'Schedule not configured';
                                  const displayStatus = resolveParentDisplayPaymentStatus({
                                    billingSource: 'PARENT_FUNDED',
                                    isPaid,
                                    remainingBalance: Number(prog.amount || 0),
                                    amountPaid: paidAmt,
                                    rawStatus: prog.status,
                                    nextDueDate: dueDateIso,
                                  });
                                  const statusBadgeText =
                                    displayStatus === 'PAID'
                                      ? 'Paid'
                                      : displayStatus === 'PARTIALLY_PAID'
                                        ? 'Partially Paid'
                                        : displayStatus === 'OVERDUE'
                                          ? 'Overdue'
                                          : displayStatus === 'UPCOMING'
                                            ? 'Upcoming'
                                            : 'Due Now';

                                  return (
                                    <div
                                      key={prog.id}
                                      onClick={() => toggleProgram(prog.id)}
                                      className={`p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                                        isSelected
                                          ? 'border-[#B91C1C] bg-red-50/40 dark:bg-[#B91C1C]/10 shadow-xs'
                                          : 'border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] hover:border-slate-300 dark:hover:border-zinc-700'
                                      }`}
                                    >
                                      <div className="space-y-2">
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span className="text-[#B91C1C] shrink-0">
                                              {isSelected ? <CheckSquare size={16} /> : <Square size={16} className="text-slate-400 dark:text-zinc-500" />}
                                            </span>
                                            <h5 className="font-bold text-xs text-[#14284B] dark:text-white truncate">
                                              {prog.programName}
                                            </h5>
                                          </div>
                                          <span
                                            className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                                              isPaid
                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                : displayStatus === 'OVERDUE' || displayStatus === 'DUE_NOW'
                                                  ? 'text-[#B91C1C] dark:text-red-400'
                                                  : 'text-amber-700 dark:text-amber-400'
                                            }`}
                                          >
                                            {statusBadgeText}
                                          </span>
                                        </div>

                                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 space-y-1">
                                          <div className="flex items-center justify-between gap-2">
                                            <span>Billing Cycle</span>
                                            <span className="font-medium capitalize text-slate-700 dark:text-zinc-300">
                                              {prog.cycle || 'monthly'}
                                            </span>
                                          </div>
                                          <div className="flex items-center justify-between gap-2">
                                            <span>Next Due Date</span>
                                            <span className="font-mono text-[11px] tabular-nums text-slate-700 dark:text-zinc-300">
                                              {dueDateDisplay}
                                            </span>
                                          </div>
                                          {agreedFee > 0 && (
                                            <div className="flex items-center justify-between gap-2">
                                              <span>Agreed Fee</span>
                                              <span className="font-mono tabular-nums text-slate-700 dark:text-zinc-300">
                                                {formatNaira(agreedFee)}
                                              </span>
                                            </div>
                                          )}
                                          {(isPaid ? (paidAmt > 0 ? paidAmt : agreedFee) : paidAmt) > 0 && (
                                            <div className="flex items-center justify-between gap-2">
                                              <span>Amount Paid</span>
                                              <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                                {formatNaira(isPaid ? (paidAmt > 0 ? paidAmt : agreedFee) : paidAmt)}
                                              </span>
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      <div className="pt-2.5 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                                        <div className="flex items-center justify-between text-xs">
                                          <span className="text-slate-400 dark:text-zinc-500 text-[10px] uppercase font-bold">
                                            {isPaid ? 'Balance Due' : 'Outstanding'}
                                          </span>
                                          <strong className="font-mono font-black text-[#B91C1C] dark:text-red-400 tabular-nums">
                                            {formatNaira(prog.amount)}
                                          </strong>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setQueryModalTarget({
                                              childId: child.childId,
                                              studentName: child.childName,
                                              programId: String(prog.programId || prog.id),
                                              programmeEnrollmentId: prog.programmeEnrollmentId || null,
                                              programName: prog.programName,
                                              agreedAmount: agreedFee,
                                              amountPaid: paidAmt,
                                              remainingBalance: Number(prog.amount || 0),
                                              nextDueDate: dueDateIso,
                                            });
                                          }}
                                          className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:border-[#14284B] dark:hover:border-zinc-500 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 hover:text-[#14284B] dark:hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                        >
                                          <HelpCircle size={12} />
                                          <span>Query This Amount</span>
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-8 text-center space-y-2 shadow-2xs">
              <CreditCard size={32} className="mx-auto text-slate-400 dark:text-zinc-500" />
              <h3 className="text-sm font-black text-[#14284B] dark:text-white">No active tuition accounts found</h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
                Once your child's enrollment is registered and approved by the academy admissions desk, customized tuition and learning schedules will appear here.
              </p>
            </div>
          )}

          {/* Read-only notice for linked school-sponsored programmes (billed strictly to the school) */}
          {schoolSponsoredItems.length > 0 && (
            <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-700 dark:text-blue-300 shrink-0">
                    <School size={16} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-[#14284B] dark:text-white">
                      School-Sponsored Programmes ({schoolSponsoredItems.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      These programmes are billed directly to the affiliated school. No parent payment is due for them.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 self-start sm:self-center">
                  Billed to School · ₦0 Due from Parent
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {schoolSponsoredItems.map((item: any) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl border border-blue-100 dark:border-blue-900/40 bg-blue-50/40 dark:bg-blue-950/20 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#14284B] dark:text-white truncate">
                        {item.childName}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400 truncate">
                        {item.programName}
                        {item.schoolName ? ` · ${item.schoolName}` : ''}
                      </p>
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-wide text-blue-700 dark:text-blue-300 shrink-0">
                      School-Billed
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* My Payment Queries Tracker */}
          <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2.5">
                <MessageSquare size={17} className="text-[#14284B] dark:text-white shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-[#14284B] dark:text-white">
                    My Payment Queries ({parentQueries.length})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Track fee questions submitted to Jaystarbliss Studios billing administration.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadParentQueries()}
                disabled={loadingQueries}
                className="self-start sm:self-center px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={12} className={loadingQueries ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
            </div>

            {parentQueries.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400 py-2">
                You have not submitted any payment queries. If a displayed amount looks incorrect, click <strong>Query This Amount</strong> on that programme above.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {parentQueries.map((q: any) => {
                  const status = String(q.status || 'OPEN').toUpperCase();
                  const statusClasses =
                    status === 'RESOLVED'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : status === 'REJECTED'
                        ? 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'
                        : status === 'AWAITING_PARENT'
                          ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                          : 'bg-red-50 text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300';
                  return (
                    <div key={q.id || q.queryRef} className="py-3.5 space-y-2 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#14284B] dark:text-white">
                            {q.queryRef}
                          </span>
                          <span className="text-slate-300 dark:text-zinc-700">·</span>
                          <span className="font-semibold text-slate-800 dark:text-zinc-200">
                            {q.studentName} — {q.programName}
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusClasses}`}>
                            {status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                          {q.createdAt ? dateLabel(q.createdAt) : ''}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-zinc-400">
                        <strong className="text-slate-700 dark:text-zinc-300">{q.reasonLabel || q.reason}:</strong>{' '}
                        {q.description}
                      </p>
                      {q.adminResponse && (
                        <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/60 p-3 space-y-1">
                          <p className="text-[11px] font-bold text-[#14284B] dark:text-white">
                            Billing Team Response
                          </p>
                          <p className="text-slate-700 dark:text-zinc-300">{q.adminResponse}</p>
                          {q.resolutionOutcome && (
                            <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              Outcome: {q.resolutionOutcome}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Genuine Pending Enrollment Requests for Parents (never shows already-enrolled children or fallback plan prices) */}
          {pendingParentEnrollments.length > 0 && (
            <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-2xs">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#14284B] dark:text-white">
                    Pending Enrollment Requests ({pendingParentEnrollments.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Requests awaiting admissions review and fee confirmation before payment is enabled.
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                {pendingParentEnrollments.map((req: any) => {
                  const explicitApprovedFee = Math.max(0, Number(req.approvedFee || req.agreedFee || 0));
                  const reqStatus = String(req.status || 'pending').trim().toLowerCase();
                  const canPayApprovedRequest =
                    explicitApprovedFee > 0 &&
                    (reqStatus === 'approved' || reqStatus === 'payment_pending' || req.paymentReady === true);
                  const matchedPlan = canPayApprovedRequest
                    ? standardPlans.find(
                        (p) =>
                          String(p.name || '').trim().toLowerCase() ===
                          String(req.plan || req.programName || '').trim().toLowerCase()
                      ) || {
                        id: String(req.programId || req.id || 'approved_enrollment'),
                        name: String(req.plan || req.programName || 'Approved Programme'),
                        baseAmount: explicitApprovedFee,
                        durationWeeks: 4,
                        teachingModes: ['online'],
                        description: '',
                        active: true,
                        role: 'parent',
                      }
                    : null;
                  return (
                    <div key={req.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#18181B]">
                      <div>
                        <p className="text-xs font-bold text-[#14284B] dark:text-white">{req.studentName || 'Child'}</p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                          {req.plan || req.programName || 'Learning Track'}
                          {req.studentAge ? ` · ${req.studentAge}` : ''}
                        </p>
                      </div>
                      {canPayApprovedRequest && matchedPlan ? (
                        <button
                          type="button"
                          disabled={isMasqueradingActive()}
                          onClick={() =>
                            startCheckout({
                              plan: { ...matchedPlan, baseAmount: explicitApprovedFee },
                              planName: req.plan || req.programName,
                            })
                          }
                          className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-all shrink-0 cursor-pointer tabular-nums"
                        >
                          {`Pay Now · ${formatNaira(explicitApprovedFee)}`}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 text-[11px] font-bold shrink-0">
                          <Clock size={12} />
                          Awaiting Admissions Review
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* LEVEL 4: STICKY FLOATING PAYMENT CHECKOUT DRAWER */}
          {selectedItems.length > 0 && (
            <div className="sticky bottom-3 sm:bottom-4 z-40 bg-white/95 dark:bg-[#111114]/95 backdrop-blur-md border-2 border-[#B91C1C]/50 rounded-2xl p-3.5 sm:p-5 shadow-2xl transition-all">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="font-bold text-[#B91C1C] dark:text-red-400">
                      {selectedItems.length} {selectedItems.length === 1 ? 'Program' : 'Programs'} Selected
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-700 dark:text-zinc-300">
                      {new Set(selectedItems.map(i => i.childName)).size} {new Set(selectedItems.map(i => i.childName)).size === 1 ? 'Learner' : 'Learners'}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 truncate max-w-xl">
                    {selectedItems.map(i => `${i.childName} (${i.programName})`).join(' · ')}
                  </p>
                </div>

                <div className="flex items-center justify-between md:justify-end gap-4 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100 dark:border-zinc-800">
                  <div className="text-left md:text-right">
                    <span className="text-[10px] uppercase font-bold text-slate-400 dark:text-zinc-500 block tracking-wider">
                      Total Payable
                    </span>
                    <strong className="text-base sm:text-lg font-extrabold text-[#14284B] dark:text-white tabular-nums">
                      {formatNaira(selectedBaseTotal)}
                    </strong>
                  </div>

                  <button
                    type="button"
                    disabled={isMasqueradingActive() || paying}
                    onClick={() => setShowParentCheckoutModal(true)}
                    className="min-h-[42px] px-4 sm:px-6 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] disabled:opacity-50 text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center gap-2 cursor-pointer"
                  >
                    <CreditCard size={15} />
                    <span className="tabular-nums">Pay Now · {formatNaira(selectedBaseTotal)}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : role === 'student' ? (
        /* Independent & Self-Funded School Student Billing View */
        <div className="space-y-6">
          {/* Individual Student Approval-Based Billing Gate */}
          {isManagedIndividualStudent && (
            <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#B91C1C]">
                    Individual Student Approval-Based Billing
                  </span>
                  <h3 className="text-base sm:text-lg font-bold text-[#14284B] dark:text-white mt-0.5">
                    {individualOnboarding.applicationStatus === 'approved'
                      ? individualOnboarding.approvedProgramTitle || 'Approved Programme Billing'
                      : 'Awaiting Admissions Approval'}
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200">
                    Application: {getApplicationStatusLabel(individualOnboarding.applicationStatus)}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200">
                    Agreement: {getAgreementStatusLabel(individualOnboarding.agreementStatus)}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200">
                    Payment: {getPaymentStatusLabel(individualOnboarding.paymentStatus)}
                  </span>
                </div>
              </div>

              {individualOnboarding.applicationStatus !== 'approved' ? (
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-5 flex items-start gap-3">
                  <Clock size={20} className="text-brand-red shrink-0 mt-0.5" />
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-zinc-300">
                    <p className="font-bold text-slate-900 dark:text-white text-sm">
                      No programme fees have been assigned yet
                    </p>
                    <p className="leading-relaxed">
                      Your application is currently <strong>{getApplicationStatusLabel(individualOnboarding.applicationStatus)}</strong>. Jaystarbliss Studios only issues programme fees after reviewing your application and confirming your learning programme. Once approved, your official fee, payment terms, and invoice will appear here.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-900/50 p-4 space-y-3">
                    {individualOnboarding.approvedProgramDescription && (
                      <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                        {individualOnboarding.approvedProgramDescription}
                      </p>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">Approved Fee</span>
                        <strong className="font-mono text-sm text-[#14284B] dark:text-white">
                          {individualOnboarding.approvedFee > 0 ? formatNaira(individualOnboarding.approvedFee) : 'Pending'}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">Payment Terms</span>
                        <strong className="text-slate-900 dark:text-white">
                          {individualOnboarding.paymentTerms || individualOnboarding.billingCycle || 'Standard Schedule'}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">Invoice Ref</span>
                        <strong className="font-mono text-slate-900 dark:text-white">
                          {individualOnboarding.invoiceReference || 'Pending'}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">Due Date</span>
                        <strong className="text-slate-900 dark:text-white">
                          {individualOnboarding.invoiceDueDate ? dateLabel(individualOnboarding.invoiceDueDate) : 'Upon activation'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {!individualOnboarding.paymentEligibility.canPay && individualOnboarding.paymentStatus !== 'paid' && (
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                        <Lock size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                        <div>
                          <p className="font-bold">Payment Locked Until Prerequisite Is Completed</p>
                          <p className="mt-0.5">{individualOnboarding.paymentEligibility.message}</p>
                        </div>
                      </div>
                      {individualOnboarding.agreementStatus !== 'signed' && (
                        <Link
                          to="/portal/student/agreements"
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red text-white text-xs font-bold hover:bg-red-700 shrink-0"
                        >
                          <FileCheck2 size={14} /> Open Agreements &amp; Sign <ArrowRight size={13} />
                        </Link>
                      )}
                    </div>
                  )}

                  {individualOnboarding.paymentStatus === 'paid' && (
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-200">
                      <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
                      <span>
                        <strong>Payment Verified:</strong> Your approved programme fee has been settled and your full student learning portal is active.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Approved & Self-Funded Programme Enrolments */}
          {programmeEnrollments.length > 0 && (!isManagedIndividualStudent || individualOnboarding.applicationStatus === 'approved') && (
            <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#B91C1C]">
                    Personal Self-Funded Programmes
                  </span>
                  <h3 className="text-base sm:text-lg font-bold text-[#14284B] dark:text-white mt-0.5">
                    Approved Programme Tuition &amp; Renewals
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                    Settle approved fees directly via Paystack. Partial deposits, outstanding balances, and cycle renewals update automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="min-h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-[#14284B] hover:bg-[#1E3A6A] dark:bg-zinc-800 dark:hover:bg-zinc-700 px-4 py-2 text-xs font-semibold text-white shrink-0 cursor-pointer"
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>

              {sessionStorage.getItem('studentRegistrationType') === 'school' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 text-xs text-slate-600 dark:text-zinc-300 flex items-start gap-3">
                  <ShieldCheck size={18} className="text-[#B91C1C] shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-bold text-[#14284B] dark:text-white block">
                      Independent Personal Billing Only
                    </strong>
                    Only your personal self-funded programmes appear here. Your school-sponsored classes remain completely unaffected, and your school is never billed for these enrolments.
                  </div>
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                {programmeEnrollments.map((enr) => {
                  const isFocused = focusEnrollmentId === enr.id;
                  const status = String(enr.enrollmentStatus || '').toUpperCase();
                  const approvedFee = Math.max(0, Number(enr.approvedFee || 0));
                  const amountPaid = Math.max(0, Number(enr.amountPaid || 0));
                  const remaining = Math.max(0, Number(enr.remainingBalance ?? Math.max(0, approvedFee - amountPaid)));
                  const cycleNorm = String(enr.billingCycle || 'one_time').toLowerCase();
                  const isRecurring = enr.billingType === 'RECURRING' || cycleNorm === 'monthly' || cycleNorm === 'termly';
                  const intervalLabel = formatPaystackIntervalLabel(enr.billingInterval || (cycleNorm === 'termly' ? 'quarterly' : 'monthly'));
                  const agreementBlocked = isEnrollmentAgreementBlockingPayment(enr);
                  const subStatusUpper = String(enr.subscriptionStatus || '').toUpperCase();
                  const canDeposit = Boolean(enr.allowDepositAccess && Number(enr.depositAmount || 0) > 0 && Number(enr.depositAmount) < approvedFee && amountPaid === 0);
                  const isRenewalDue = status === 'RENEWAL_DUE' || (isRecurring && status === 'ACTIVE' && remaining === 0);
                  const isAwaitingPayment = status === 'APPROVED_AWAITING_PAYMENT' || status === 'APPROVED_PENDING_PAYMENT';
                  const canPay =
                    !agreementBlocked &&
                    approvedFee > 0 &&
                    (isAwaitingPayment ||
                      status === 'PARTIALLY_PAID' ||
                      status === 'RENEWAL_DUE' ||
                      (status === 'ACTIVE' && (remaining > 0 || isRecurring)));
                  const canCancelRecurring =
                    enr.billingType === 'RECURRING' &&
                    status === 'ACTIVE' &&
                    !enr.cancelAtPeriodEnd &&
                    subStatusUpper !== 'NON_RENEWING' &&
                    subStatusUpper !== 'CANCELLED';

                  const primaryOption: 'full' | 'deposit' | 'balance' | 'renewal' =
                    status === 'RENEWAL_DUE' || (status === 'ACTIVE' && remaining === 0 && isRecurring)
                      ? 'renewal'
                      : amountPaid > 0 && remaining > 0
                      ? 'balance'
                      : 'full';

                  const payableForAction =
                    primaryOption === 'renewal'
                      ? approvedFee
                      : primaryOption === 'balance'
                      ? remaining
                      : remaining || approvedFee;

                  const primaryLabel =
                    enr.billingType === 'RECURRING' && primaryOption === 'full'
                      ? `Start ${intervalLabel} Plan · ${formatNaira(payableForAction)}`
                      : `Pay Now · ${formatNaira(payableForAction)}`;

                  const historyList = Array.isArray(enr.paymentHistory) ? enr.paymentHistory : [];
                  const isHistoryOpen = Boolean(expandedProgHistoryIds[enr.id]);

                  return (
                    <article
                      key={enr.id}
                      className={`rounded-2xl border p-4 sm:p-5 flex flex-col justify-between transition-all ${
                        isFocused
                          ? 'border-[#B91C1C] ring-2 ring-[#B91C1C]/20 bg-red-50/20 dark:bg-[#B91C1C]/10'
                          : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B]'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                              {isRecurring && <Repeat size={11} />}
                              {isRecurring ? `Recurring · ${intervalLabel}` : 'One-Time Payment'}
                            </span>
                            <h4 className="font-bold text-sm sm:text-base text-[#14284B] dark:text-white mt-0.5 leading-snug">
                              {enr.programTitle}
                            </h4>
                          </div>
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wider shrink-0 ${
                              status === 'ACTIVE'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isAwaitingPayment || status === 'RENEWAL_DUE'
                                ? 'text-[#B91C1C] dark:text-red-400'
                                : status === 'PARTIALLY_PAID'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500 dark:text-zinc-400'
                            }`}
                          >
                            {status.replace(/_/g, ' ')}
                          </span>
                        </div>

                        {(enr.invoiceStatus || subStatusUpper) && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider">
                            {enr.invoiceStatus && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                                Invoice: {String(enr.invoiceStatus).replace(/_/g, ' ')}
                              </span>
                            )}
                            {subStatusUpper === 'ACTIVE' && !enr.cancelAtPeriodEnd && (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                                Auto-Renew Active
                              </span>
                            )}
                            {(subStatusUpper === 'NON_RENEWING' || enr.cancelAtPeriodEnd) && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300">
                                Non-Renewing
                              </span>
                            )}
                            {subStatusUpper === 'GRACE_PERIOD' && (
                              <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 text-[#B91C1C] dark:text-red-300">
                                Grace Period
                              </span>
                            )}
                          </div>
                        )}

                        <div className="mt-4 grid grid-cols-3 gap-2 text-xs p-3 bg-slate-50 dark:bg-[#111114] border border-slate-100 dark:border-zinc-800 rounded-xl tabular-nums">
                          <div>
                            <span className="block text-slate-400 dark:text-zinc-500 text-[10px] font-bold uppercase">Approved</span>
                            <strong className="font-mono text-[#14284B] dark:text-white">
                              {approvedFee > 0 ? formatNaira(approvedFee) : 'Pending'}
                            </strong>
                          </div>
                          <div>
                            <span className="block text-slate-400 dark:text-zinc-500 text-[10px] font-bold uppercase">Paid</span>
                            <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                              {formatNaira(amountPaid)}
                            </strong>
                          </div>
                          <div>
                            <span className="block text-slate-400 dark:text-zinc-500 text-[10px] font-bold uppercase">Balance</span>
                            <strong className="font-mono text-[#B91C1C] dark:text-red-400 font-black">
                              {formatNaira(remaining)}
                            </strong>
                          </div>
                        </div>

                        {(enr.paidThrough || enr.nextDueDate || enr.invoiceDueDate) && (
                          <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-slate-500 dark:text-zinc-400">
                            {enr.paidThrough && (
                              <span>
                                Paid Through: <strong className="text-[#14284B] dark:text-zinc-200">{dateLabel(enr.paidThrough)}</strong>
                              </span>
                            )}
                            {(enr.nextDueDate || enr.invoiceDueDate) && (
                              <span>
                                Next Due: <strong className="text-[#14284B] dark:text-zinc-200">{dateLabel(enr.nextDueDate || enr.invoiceDueDate)}</strong>
                              </span>
                            )}
                          </div>
                        )}

                        {status === 'PENDING_ADMIN_REVIEW' && (
                          <p className="mt-3 text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                            Your application is under Admissions review. Once approved with your official tuition fee, Paystack payment will unlock here.
                          </p>
                        )}

                        {agreementBlocked && (
                          <div className="mt-3 rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                            <FileCheck2 size={15} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                            <div>
                              <strong className="font-bold block">Electronic Agreement Required First</strong>
                              <span>Sign the agreement for this programme to unlock Paystack payment.</span>
                            </div>
                          </div>
                        )}

                        {historyList.length > 0 && (
                          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-zinc-800">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedProgHistoryIds((prev) => ({ ...prev, [enr.id]: !prev[enr.id] }))
                              }
                              className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-zinc-300 hover:text-[#B91C1C] cursor-pointer"
                            >
                              {isHistoryOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              Payment History ({historyList.length})
                            </button>
                            {isHistoryOpen && (
                              <div className="mt-2 space-y-1.5">
                                {historyList.map((h: any, idx: number) => (
                                  <div
                                    key={h.reference || idx}
                                    className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#111114] border border-slate-100 dark:border-zinc-800"
                                  >
                                    <span className="text-slate-600 dark:text-zinc-300 truncate">
                                      {dateLabel(h.paidAt)} · {h.paymentOption || 'payment'}
                                    </span>
                                    <strong className="font-mono text-[#14284B] dark:text-white shrink-0 tabular-nums">
                                      {formatNaira(Number(h.amount || 0))}
                                    </strong>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {agreementBlocked ? (
                        <div className="mt-5">
                          <Link
                            to="/portal/student/agreements"
                            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl px-4 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm transition-colors"
                          >
                            <FileCheck2 size={14} /> Review &amp; Sign Programme Agreement First
                          </Link>
                        </div>
                      ) : canPay && (!isManagedIndividualStudent || individualOnboarding.paymentEligibility.canPay) ? (
                        <div className="mt-5 flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            disabled={isMasqueradingActive()}
                            onClick={() => openProgrammeEnrollmentCheckout(enr, primaryOption)}
                            className={`flex-1 min-h-[42px] rounded-xl px-4 text-xs font-bold shadow-sm transition-all tabular-nums ${
                              isMasqueradingActive()
                                ? 'bg-slate-300 dark:bg-zinc-800 text-slate-500 cursor-not-allowed opacity-60'
                                : 'bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white cursor-pointer'
                            }`}
                          >
                            {isMasqueradingActive() ? 'Disabled in Impersonation' : primaryLabel}
                          </button>

                          {canDeposit && !isRenewalDue && (
                            <button
                              type="button"
                              disabled={isMasqueradingActive()}
                              onClick={() => openProgrammeEnrollmentCheckout(enr, 'deposit')}
                              className="min-h-[42px] rounded-xl px-4 border border-[#B91C1C]/40 text-[#B91C1C] dark:text-red-400 hover:bg-red-50 dark:hover:bg-[#B91C1C]/10 text-xs font-bold transition-all cursor-pointer shrink-0 tabular-nums"
                            >
                              Pay Deposit · {formatNaira(Number(enr.depositAmount))}
                            </button>
                          )}
                        </div>
                      ) : null}

                      {canCancelRecurring && (
                        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-zinc-800">
                          {confirmCancelSubId === enr.id ? (
                            <div className="rounded-xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 p-3 space-y-2">
                              <p className="text-[11px] text-slate-700 dark:text-zinc-200 leading-relaxed">
                                Stop future automatic renewals for <strong>{enr.programTitle}</strong>? Your other programmes remain unaffected, and you keep access through the current paid cycle.
                              </p>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={cancellingSubId === enr.id}
                                  onClick={() => void handleCancelProgrammeSubscription(enr.id)}
                                  className="px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                                >
                                  {cancellingSubId === enr.id && <Loader2 size={12} className="animate-spin" />}
                                  Confirm Cancel Auto-Renewal
                                </button>
                                <button
                                  type="button"
                                  disabled={cancellingSubId === enr.id}
                                  onClick={() => setConfirmCancelSubId(null)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                                >
                                  Keep Active
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isMasqueradingActive()}
                              onClick={() => setConfirmCancelSubId(enr.id)}
                              className="text-[11px] font-semibold text-slate-500 hover:text-[#B91C1C] dark:text-zinc-400 dark:hover:text-red-400 cursor-pointer disabled:opacity-50"
                            >
                              Cancel Auto-Renewal for this programme
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {/* Legacy Independent Student Standard Plans (NEVER shown for approval-based onboarding individual students) */}
          {!isManagedIndividualStudent && sessionStorage.getItem('studentRegistrationType') === 'individual' && standardPlans.length > 0 && (
            <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-2xs">
              <div className="mb-5">
                <h3 className="text-base sm:text-lg font-bold text-[#14284B] dark:text-white">
                  Available Learning Programs
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  Select your enrolled curriculum track to pay tuition directly via Paystack.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {standardPlans.map(plan => {
                  const hasFee = plan.baseAmount > 0;
                  const fee = hasFee ? feeFromBase(plan.baseAmount, feePolicy) : null;
                  return (
                    <article key={plan.id} className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50/40 dark:bg-[#18181B] p-4 sm:p-5 flex flex-col justify-between hover:border-[#B91C1C]/50 transition-all">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h4 className="font-bold text-[#14284B] dark:text-white text-sm sm:text-base">{plan.name}</h4>
                            {plan.description && (
                              <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-zinc-400">{plan.description}</p>
                            )}
                          </div>
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 shrink-0 tabular-nums">
                            {plan.durationWeeks} weeks
                          </span>
                        </div>

                        {hasFee && fee && (
                          <div className="mt-4 grid grid-cols-3 gap-2 text-xs p-3 bg-white dark:bg-[#111114] border border-slate-100 dark:border-zinc-800 rounded-xl tabular-nums">
                            <div>
                              <span className="block text-slate-400 dark:text-zinc-500 text-[10px] font-bold uppercase">Tuition</span>
                              <strong className="font-mono text-[#14284B] dark:text-white">{formatNaira(plan.baseAmount)}</strong>
                            </div>
                            <div>
                              <span className="block text-slate-400 dark:text-zinc-500 text-[10px] font-bold uppercase">Est. Fee</span>
                              <strong className="font-mono text-slate-700 dark:text-zinc-300">{formatNaira(fee.transactionFee)}</strong>
                            </div>
                            <div>
                              <span className="block text-slate-400 dark:text-zinc-500 text-[10px] font-bold uppercase">Total</span>
                              <strong className="font-mono text-[#B91C1C] dark:text-red-400 font-black">{formatNaira(fee.totalAmount)}</strong>
                            </div>
                          </div>
                        )}
                      </div>

                      <button 
                        type="button" 
                        disabled={isMasqueradingActive()}
                        onClick={() => startCheckout({ plan })} 
                        className={`mt-5 min-h-[42px] w-full rounded-xl px-4 text-xs font-bold shadow-sm transition-all tabular-nums ${
                          isMasqueradingActive()
                            ? 'bg-slate-300 dark:bg-zinc-800 text-slate-500 cursor-not-allowed opacity-60'
                            : 'bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white cursor-pointer'
                        }`}
                      >
                        {isMasqueradingActive()
                          ? 'Payment Disabled in Impersonation Mode'
                          : hasFee
                            ? `Pay Now · ${formatNaira(plan.baseAmount)}`
                            : 'Pay Now'}
                      </button>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </>
  );

  const roleFeeSummaryItems: BillingFeeLineSummary[] =
    role === 'parent'
      ? parentFeeItems.map((fi) => {
          const agreed = Math.max(0, Number(fi.contractAmount ?? fi.agreedFee ?? fi.amount ?? 0));
          const isPaidStatus = String(fi.status || '').toUpperCase() === 'PAID';
          const remaining = isPaidStatus ? 0 : Math.max(0, Number(fi.amount || 0));
          const explicitPaid = Math.max(0, Number(fi.amountPaid || 0));
          const paid = isPaidStatus
            ? agreed > 0
              ? Math.min(agreed, explicitPaid > 0 ? explicitPaid : agreed)
              : explicitPaid
            : Math.min(agreed, Math.max(explicitPaid, agreed > remaining ? agreed - remaining : 0));
          return {
            id: fi.id,
            title: fi.programName || 'Learning Track',
            subtitle: `${fi.childName}${fi.tutorName ? ` · ${fi.tutorName}` : ''}`,
            amount: agreed,
            paidAmount: paid,
            remainingAmount: remaining,
            durationLabel: fi.cycle === 'termly' ? '12 Weeks' : '4 Weeks',
            statusLabel: isPaidStatus
              ? 'Active'
              : fi.status === 'PARTIALLY_PAID'
              ? 'Partial Due'
              : 'Payment Due',
            statusTone: isPaidStatus
              ? 'active'
              : fi.status === 'PARTIALLY_PAID'
              ? 'partial'
              : 'due',
          };
        })
      : programmeEnrollments.length > 0
      ? programmeEnrollments.map((enr) => {
          const st = String(enr.enrollmentStatus || '').toUpperCase();
          const fee = Math.max(0, Number(enr.approvedFee || 0));
          const paid = Math.max(0, Number(enr.amountPaid || 0));
          const rem = Math.max(0, Number(enr.remainingBalance ?? Math.max(0, fee - paid)));
          const cycle = String(enr.billingCycle || 'one_time').toLowerCase();
          return {
            id: enr.id,
            title: enr.programTitle || 'Programme Track',
            subtitle: `Self-Funded · ${cycle.replace(/_/g, ' ')}`,
            amount: fee,
            paidAmount: paid,
            remainingAmount: rem,
            durationLabel:
              cycle === 'monthly' ? '4 Weeks' : cycle === 'termly' ? '12 Weeks' : 'Full Track',
            statusLabel:
              st === 'ACTIVE' && rem === 0
                ? 'Active'
                : st === 'PARTIALLY_PAID'
                ? 'Partially Paid'
                : st === 'PENDING_ADMIN_REVIEW'
                ? 'Pending Review'
                : 'Payment Due',
            statusTone:
              st === 'ACTIVE' && rem === 0
                ? 'active'
                : st === 'PARTIALLY_PAID'
                ? 'partial'
                : st === 'PENDING_ADMIN_REVIEW'
                ? 'pending'
                : 'due',
          };
        })
      : isManagedIndividualStudent
      ? individualOnboarding.applicationStatus === 'approved' && individualOnboarding.approvedFee > 0
        ? [
            {
              id: individualOnboarding.approvedEnrollmentId || 'approved-onboarding-fee',
              title: individualOnboarding.approvedProgramTitle || 'Approved Learning Programme',
              subtitle:
                individualOnboarding.paymentTerms ||
                individualOnboarding.billingCycle ||
                'Approved Individual Programme',
              amount: individualOnboarding.approvedFee,
              paidAmount: individualOnboarding.amountPaid,
              remainingAmount: individualOnboarding.remainingBalance,
              durationLabel: individualOnboarding.billingCycle || 'Approved Term',
              statusLabel:
                individualOnboarding.paymentStatus === 'paid'
                  ? 'Paid'
                  : individualOnboarding.agreementStatus !== 'signed'
                  ? 'Sign Agreement First'
                  : 'Payment Due',
              statusTone:
                individualOnboarding.paymentStatus === 'paid'
                  ? 'active'
                  : individualOnboarding.agreementStatus !== 'signed'
                  ? 'pending'
                  : 'due',
            },
          ]
        : []
      : standardPlans.slice(0, 4).map((p) => ({
          id: p.id,
          title: p.name,
          subtitle: p.description || 'Academy Learning Track',
          amount: Number(p.baseAmount || 0),
          durationLabel: `${p.durationWeeks || 4} Weeks`,
          statusLabel: roleBalanceDue > 0 ? 'Payment Due' : 'Active',
          statusTone: roleBalanceDue > 0 ? 'due' : 'active',
        }));

  const rolePayableNow =
    role === 'parent'
      ? selectedBaseTotal > 0
        ? selectedBaseTotal
        : roleBalanceDue
      : isManagedIndividualStudent && !individualOnboarding.paymentEligibility.canPay
      ? 0
      : roleBalanceDue;

  return (
    <section aria-label="Billing center">
      <SEO title="Billing & Fees | Jaystarbliss Studios" description="View your fee details, track payments, and manage your billing information easily." noindex={true} />

      <BillingEditorialShell
        role={role}
        subtitle={
          role === 'parent'
            ? 'View family tuition details, track verified payments, and settle programme fees in one place.'
            : isManagedIndividualStudent
            ? 'Review your approved programme fees, invoice details, and verified Paystack receipts.'
            : 'View your payment details, explore programmes, and manage your fees in one place.'
        }
        sessionLabel="Current Session"
        totalFees={roleTotalFees}
        amountPaid={roleAmountPaid}
        balanceDue={roleBalanceDue}
        payableNowAmount={rolePayableNow}
        dueDateLabel={roleDueDateLabel}
        activeTab={billingSubTab}
        onTabChange={setBillingSubTab}
        onRefresh={() => void load()}
        onMakePayment={handleEditorialMakePayment}
        paymentDisabled={
          isMasqueradingActive() ||
          (isManagedIndividualStudent && !individualOnboarding.paymentEligibility.canPay)
        }
        feeSummaryItems={roleFeeSummaryItems}
        banners={
          <>
            {paystackVerificationBanner}
            {impersonationBanner}
          </>
        }
        feeStructureSlot={feeStructureNode}
        paymentHistorySlot={
          <div id="fintech-tx-history">
            <FintechTransactionHistory
              transactions={allTransactions.map(p => ({ ...p, amount: extractPaymentAmountNaira(p) }))}
              title="Transactions & Invoices"
              role={role}
              emptyMessage="No transaction receipts on record yet"
            />
          </div>
        }
      />

      {/* PARENT ITEMIZED PAYSTACK REVIEW MODAL */}
      {role === 'parent' && (
        <PaystackPaymentReviewModal
          isOpen={showParentCheckoutModal}
          onClose={() => { if (!paying) setShowParentCheckoutModal(false); }}
          reviewKey={`parent-multi:${selectedItems.map(i => `${i.id}:${i.amount}`).join('|')}`}
          subtitle="Family Tuition Settlement"
          title="Review Your Payment"
          description="Please verify each selected learner, programme track, and our Payment Policy before proceeding to Paystack."
          contextRows={[
            {
              label: 'Learners Included',
              value: Array.from(new Set(selectedItems.map(i => i.childName))).join(', ')
            },
            {
              label: 'Selected Programmes',
              value: `${selectedItems.length} programme track${selectedItems.length === 1 ? '' : 's'}`
            },
            {
              label: 'Account Role',
              value: 'Parent / Guardian'
            }
          ]}
          lineItems={selectedItems.map(item => ({
            id: item.id,
            primary: item.childName,
            secondary: item.programName,
            meta: item.tutorName ? `Assigned Instructor: ${item.tutorName}` : undefined,
            amount: Number(item.amount || 0)
          }))}
          subtotal={selectedBaseTotal}
          estimatedFee={selectedChargePreview.transactionFee}
          estimatedTotal={selectedChargePreview.totalAmount}
          feeNote="Estimated Paystack fee is displayed for transparency. Only the exact verified base tuition items are settled, and Paystack confirms final gateway charges on checkout."
          loading={paying}
          disabled={isMasqueradingActive()}
          disabledMessage="Payment checkout is restricted in Superadmin Impersonation mode."
          onConfirmPaystack={processParentMultiPayment}
        />
      )}

      {/* Self-Funded Student Programme Paystack Review Modal */}
      {role === 'student' && activeProgEnrollment && (() => {
        const approvedFee = Math.max(0, Number(activeProgEnrollment.approvedFee || 0));
        const amountPaid = Math.max(0, Number(activeProgEnrollment.amountPaid || 0));
        const remaining = Math.max(0, Number(activeProgEnrollment.remainingBalance ?? Math.max(0, approvedFee - amountPaid)));
        const depositAmt = Math.max(0, Number(activeProgEnrollment.depositAmount || 0));
        const canDeposit = Boolean(activeProgEnrollment.allowDepositAccess && depositAmt > 0 && depositAmt < approvedFee && amountPaid === 0);
        const isRecurringBilling = activeProgEnrollment.billingType === 'RECURRING';
        const intervalDisplay = formatPaystackIntervalLabel(activeProgEnrollment.billingInterval || 'monthly');

        const subtotal =
          progPaymentOption === 'renewal'
            ? approvedFee
            : progPaymentOption === 'deposit' && canDeposit
            ? depositAmt
            : remaining > 0
            ? remaining
            : approvedFee;

        const selfFundedPolicy = data.config?.studentSelfFundedFeePolicy || feePolicy;
        const preview = feeFromBase(subtotal, selfFundedPolicy);
        const emailValid =
          studentPayerEmail.trim().includes('@') &&
          !studentPayerEmail.trim().toLowerCase().endsWith('.local') &&
          !studentPayerEmail.trim().toLowerCase().endsWith('.invalid');
        const modalDisabled = isMasqueradingActive() || !emailValid || (isRecurringBilling && !recurringConsentAccepted);
        const modalDisabledMessage = isMasqueradingActive()
          ? 'Disabled in Impersonation mode.'
          : !emailValid
          ? 'Please provide a valid personal email address for your receipt.'
          : isRecurringBilling && !recurringConsentAccepted
          ? 'Please confirm your consent to recurring Paystack billing below.'
          : undefined;

        return (
          <PaystackPaymentReviewModal
            isOpen={Boolean(activeProgEnrollment)}
            onClose={() => { if (!paying) setActiveProgEnrollment(null); }}
            reviewKey={`self-prog:${activeProgEnrollment.id}:${progPaymentOption}:${subtotal}:${isRecurringBilling ? 'rec' : 'one'}`}
            subtitle={isRecurringBilling ? 'Recurring Programme Subscription' : 'Student Self-Funded Programme'}
            title="Review Programme Payment"
            description="Verify your approved fee, billing arrangement, and receipt email before proceeding to Paystack."
            contextRows={[
              { label: 'Programme', value: activeProgEnrollment.programTitle },
              { label: 'Billing Responsibility', value: 'Student Self-Funded (Personal)' },
              {
                label: 'Billing Arrangement',
                value: isRecurringBilling ? `Recurring (${intervalDisplay})` : 'One-Time Payment',
              },
              { label: 'Payment Option', value: progPaymentOption.toUpperCase() },
              ...(activeProgEnrollment.invoiceStatus
                ? [{ label: 'Invoice Status', value: String(activeProgEnrollment.invoiceStatus).replace(/_/g, ' ') }]
                : []),
            ]}
            subtotal={subtotal}
            estimatedFee={preview.transactionFee}
            estimatedTotal={preview.totalAmount}
            feeNote="The final amount is computed authoritatively on our server from your approved tuition record."
            loading={paying}
            disabled={modalDisabled}
            disabledMessage={modalDisabledMessage}
            onConfirmPaystack={processProgrammeEnrollmentPayment}
          >
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/40">
              {canDeposit && (
                <div>
                  <span className="mb-1.5 block text-[11px] font-black uppercase tracking-wider text-slate-500">
                    Choose Payment Amount
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setProgPaymentOption('full')}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        progPaymentOption === 'full'
                          ? 'border-brand-red bg-red-50 text-brand-red dark:bg-red-950/30'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Full Tuition ({formatNaira(remaining || approvedFee)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setProgPaymentOption('deposit')}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        progPaymentOption === 'deposit'
                          ? 'border-brand-red bg-red-50 text-brand-red dark:bg-red-950/30'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Min. Deposit ({formatNaira(depositAmt)})
                    </button>
                  </div>
                </div>
              )}

              <label className="block">
                <span className="mb-1.5 block text-[11px] font-black uppercase tracking-wider text-slate-500">
                  Personal Receipt Email (Required by Paystack)
                </span>
                <input
                  type="email"
                  required
                  value={studentPayerEmail}
                  onChange={(e) => setStudentPayerEmail(e.target.value)}
                  placeholder="your.email@example.com"
                  className="min-h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                />
                <span className="mt-1 block text-[11px] text-slate-500">
                  Enter your personal email address for official Paystack receipts. Do not enter a school email.
                </span>
              </label>

              {isRecurringBilling && (
                <div className="rounded-xl border border-[#B91C1C]/25 bg-red-50/50 dark:bg-red-950/20 p-3 space-y-2.5">
                  <div className="flex items-start gap-2 text-xs text-slate-700 dark:text-zinc-200">
                    <Repeat size={15} className="text-[#B91C1C] shrink-0 mt-0.5" />
                    <div>
                      <strong className="block font-bold text-[#14284B] dark:text-white">
                        Automatic Recurring Billing ({intervalDisplay})
                      </strong>
                      <p className="mt-0.5 text-[11px] text-slate-600 dark:text-zinc-300 leading-relaxed">
                        You are enrolling in a recurring Paystack subscription of <strong>{formatNaira(approvedFee)}</strong> billed <strong>{intervalDisplay.toLowerCase()}</strong>
                        {activeProgEnrollment.billingCycleCount ? ` for up to ${activeProgEnrollment.billingCycleCount} billing cycles` : ''}.
                        You can cancel auto-renewal at any time from your Billing Center without affecting any other enrolled programmes.
                      </p>
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-zinc-100 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recurringConsentAccepted}
                      onChange={(e) => setRecurringConsentAccepted(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#B91C1C] focus:ring-[#B91C1C]"
                    />
                    <span className="leading-snug">
                      I authorize recurring Paystack billing of <strong>{formatNaira(approvedFee)}</strong> ({intervalDisplay.toLowerCase()}) for <strong>{activeProgEnrollment.programTitle}</strong> and understand I can cancel auto-renewal before the next cycle.
                    </span>
                  </label>
                </div>
              )}
            </div>
          </PaystackPaymentReviewModal>
        );
      })()}

      {/* Single Paystack Review Modal for Parents / Independent Students */}
      {(() => {
        const activeSinglePlan = standardPlans.find(p => p.id === selectedPlanId) || standardPlans[0];
        const activeStudentRecord = (data.students || []).find((s: any) => s.id === selectedStudentId);
        const singleSubtotal = Number(activeSinglePlan?.baseAmount || 0);
        const singleFeePreview = feeFromBase(singleSubtotal, feePolicy);
        const learnerNameDisplay = role === 'parent'
          ? (activeStudentRecord?.fullName || activeStudentRecord?.studentName || activeStudentRecord?.username || 'Select learner above')
          : (auth.currentUser?.displayName || 'Student Account');

        return (
          <PaystackPaymentReviewModal
            isOpen={showCheckout}
            onClose={() => { if (!paying) setShowCheckout(false); }}
            reviewKey={`single:${activeSinglePlan?.id || ''}:${selectedStudentId}:${teachingMode}:${role}`}
            subtitle="Tuition Settlement"
            title="Review Your Payment"
            description="Please review the learner, programme track, and our Payment Policy before proceeding to Paystack."
            contextRows={[
              { label: 'Learner', value: learnerNameDisplay },
              { label: 'Programme / Track', value: activeSinglePlan?.name || 'Academy Learning Track' },
              { label: 'Billing Cycle', value: `${activeSinglePlan?.durationWeeks || 4} Weeks` },
              { label: 'Delivery Mode', value: teachingMode || 'Standard Delivery' },
              { label: 'Tutor', value: activeStudentRecord?.tutorName || activeStudentRecord?.assignedTutorName || undefined }
            ]}
            subtotal={singleSubtotal}
            estimatedFee={singleFeePreview.transactionFee}
            estimatedTotal={singleFeePreview.totalAmount}
            feeNote="Estimated Paystack processing fee is shown for transparency. Paystack confirms the final charge dynamically at hosted checkout."
            loading={paying}
            disabled={isMasqueradingActive() || (role === 'parent' && !selectedStudentId)}
            disabledMessage={role === 'parent' && !selectedStudentId ? 'Please select the learner for this payment first.' : 'Payment checkout is restricted in Superadmin Impersonation mode.'}
            onConfirmPaystack={processPayment}
          >
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/40">
              {role === 'parent' && (
                <label className="block">
                  <span className="mb-1.5 block text-[11px] font-black uppercase tracking-wider text-slate-500">Select Child / Student</span>
                  <select
                    required
                    value={selectedStudentId}
                    onChange={e => setSelectedStudentId(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">Select Child</option>
                    {(data.students || []).map((student: any) => (
                      <option key={student.id} value={student.id}>
                        {student.fullName || student.studentName || student.username}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block">
                <span className="mb-1.5 block text-[11px] font-black uppercase tracking-wider text-slate-500">Teaching Delivery Mode</span>
                <select
                  value={teachingMode}
                  onChange={e => setTeachingMode(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                >
                  <option value="Physical Lab / In-Person">Physical Lab / In-Person</option>
                  <option value="Online 1-on-1 Mentorship">Online 1-on-1 Mentorship</option>
                  <option value="Hybrid (Lab + Virtual Sessions)">Hybrid (Lab + Virtual Sessions)</option>
                </select>
              </label>
            </div>
          </PaystackPaymentReviewModal>
        );
      })()}
      {role === 'parent' && (
        <ParentPaymentQueryModal
          open={Boolean(queryModalTarget)}
          target={queryModalTarget}
          onClose={() => setQueryModalTarget(null)}
          onSubmitted={() => {
            toast.success('Payment query submitted to billing administration.');
            void loadParentQueries();
          }}
        />
      )}
    </section>
  );
};

export default BillingCenter;
