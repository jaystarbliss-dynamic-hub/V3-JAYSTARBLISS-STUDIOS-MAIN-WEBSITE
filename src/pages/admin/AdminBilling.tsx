import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { 
  Activity, CheckCircle2, DollarSign, Loader2, Save, 
  TrendingUp, Users, Wallet, School, 
  Send, CreditCard, RefreshCw, ArrowLeft,
  Building2, Plus, Eye, EyeOff,
  Search, ChevronRight, FileText, Download, Calendar, Layers,
  Sliders, UserCheck, AlertCircle, ExternalLink,
  ChevronDown, ChevronUp, Settings, User, BookOpen,
  MessageSquareWarning, Scale, ShieldCheck, Link2
} from 'lucide-react';
import {
  billingGet,
  billingPost,
  dateLabel,
  formatNaira,
  isSuccessfulPaymentStatus,
  isPartiallyPaidStatus,
  isSuccessfulPaymentRecord,
  extractPaymentAmountNaira,
  extractPaymentBaseAmountNaira
} from '../../lib/billing';
import SEO from '../../components/ui/SEO';
import { useToast } from '../../contexts/ToastContext';
import { triggerEntitlementRefresh } from '../../contexts/SubscriptionEntitlementContext';
import { collection, getDocs, getDoc, doc, limit, query, setDoc, updateDoc, increment, serverTimestamp } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { FintechTransactionHistory } from '../../components/portal/FintechTransactionHistory';
import { FintechWithdrawalModal } from '../../components/portal/FintechWithdrawalModal';
import { FintechAddMoneyModal } from '../../components/portal/FintechAddMoneyModal';
import { TransferToTutorModal } from '../../components/portal/TransferToTutorModal';
import { ParentTuitionModal } from '../../components/portal/ParentTuitionModal';
import type { UnifiedParentStudent } from '../../components/portal/ParentTuitionModal';
import { TutorAllocationModal } from '../../components/portal/TutorAllocationModal';
import { AdminSubscriptionGuardrailsPanel } from '../../components/admin/AdminSubscriptionGuardrailsPanel';
import { FinancialReconciliationCenter } from '../../components/admin/FinancialReconciliationCenter';
import { AdminFamilyLinkingPanel } from '../../components/admin/AdminFamilyLinkingPanel';
import { AdminProgrammeTutorEarningsPanel } from '../../components/admin/AdminProgrammeTutorEarningsPanel';
import { AdminAccountBillingDrawer, type AccountDrawerTarget } from '../../components/admin/AdminAccountBillingDrawer';
import { ParentAccountWorkspace } from '../../components/admin/billing/ParentAccountWorkspace';
import { BillingPaymentQueriesPanel } from '../../components/admin/billing/BillingPaymentQueriesPanel';
import billingEditorialBanner from '../../assets/images/billing_fees_editorial_3d_1795295812678.jpg';
import billingObsidianBanner from '../../assets/images/billing_fees_obsidian_3d_1795350258348.jpg';
import { formatCurrency, generatePdfReceipt, generatePdfStatement } from '../../lib/receiptGenerator';
import type { TransactionReceiptData } from '../../lib/receiptGenerator';
import {
  classifyProgrammeBillingSource,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance
} from '../../../api/_lib/billing-responsibility';
import { resolveCanonicalProgrammeFee } from '../../../api/_lib/parent-billing-resolver';
import {
  extractBestAccountContact,
  extractBestStudentName,
  getCanonicalStudentDedupKeys,
  hasParentAccountLink,
  isApprovedEnrollmentRequestForBilling,
  isApprovedIndependentScholarForBilling,
  isDeletedOrArchivedBillingRecord,
  isGhostOrNamelessStudentRecord,
} from '../../../api/_lib/billing-account-hygiene';

export interface ParentFamilyGroup {
  id: string;
  parentId?: string;
  type: 'parent' | 'independent_student';
  parentName: string;
  parentEmail: string;
  parentPhone?: string;
  children: UnifiedParentStudent[];
  totalBilled: number;
}

type Plan = Record<string, any> & { id: string };
type Policy = { percentage: string; flat: string; cap: string; waiveFlatBelow?: string; enabled: boolean };
type ActiveView =
  | 'hub'
  | 'overview'
  | 'accounts'
  | 'payments'
  | 'pricing'
  | 'reconciliation'
  | 'transactions'
  | 'monthly'
  | 'queries'
  | 'schools'
  | 'tutors'
  | 'policies'
  | 'parents'
  | 'subscriptions';

type PrimaryWorkspace = 'overview' | 'accounts' | 'payments' | 'tutors' | 'pricing' | 'reconciliation';

const resolveWorkspaceFromView = (
  view: string | null | undefined,
  subtab?: string | null
): {
  workspace: PrimaryWorkspace;
  accountsTab: 'families' | 'schools';
  paymentsTab: 'ledger' | 'manual' | 'queries';
  pricingTab: 'policies' | 'subscriptions';
  legacyView: ActiveView;
} => {
  const v = String(view || 'overview').toLowerCase();
  const s = String(subtab || '').toLowerCase();
  if (v === 'parents' || (v === 'accounts' && s !== 'schools')) {
    return { workspace: 'accounts', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'parents' };
  }
  if (v === 'schools' || (v === 'accounts' && s === 'schools')) {
    return { workspace: 'accounts', accountsTab: 'schools', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'schools' };
  }
  if (v === 'queries' || (v === 'payments' && s === 'queries')) {
    return { workspace: 'payments', accountsTab: 'families', paymentsTab: 'queries', pricingTab: 'policies', legacyView: 'queries' };
  }
  if (v === 'monthly' || (v === 'payments' && s === 'manual')) {
    return { workspace: 'payments', accountsTab: 'families', paymentsTab: 'manual', pricingTab: 'policies', legacyView: 'monthly' };
  }
  if (v === 'transactions' || v === 'payments') {
    return { workspace: 'payments', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'transactions' };
  }
  if (v === 'tutors') {
    return { workspace: 'tutors', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'tutors' };
  }
  if (v === 'subscriptions' || (v === 'pricing' && s === 'subscriptions')) {
    return { workspace: 'pricing', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'subscriptions', legacyView: 'subscriptions' };
  }
  if (v === 'policies' || v === 'pricing') {
    return { workspace: 'pricing', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'policies' };
  }
  if (v === 'reconciliation') {
    return { workspace: 'reconciliation', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'reconciliation' };
  }
  return { workspace: 'overview', accountsTab: 'families', paymentsTab: 'ledger', pricingTab: 'policies', legacyView: 'hub' };
};

const money = (v: any) => formatNaira(Number(v || 0));
const monthKey = (v: any) => { 
  const d = new Date(v); 
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 7); 
};

const inputClass = 'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#14284B]/30 focus:border-[#14284B]';

export interface AdminBillingProps {
  initialView?: ActiveView;
}

const AdminBilling: React.FC<AdminBillingProps> = ({ initialView = 'hub' }) => {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialResolved = resolveWorkspaceFromView(
    searchParams.get('view') || initialView,
    searchParams.get('subtab')
  );
  const [data, setData] = useState<any>({
    config: { plans: {}, parentFeePolicy: {}, schoolFeePolicy: {}, withdrawalFeePolicy: {} },
    payments: [],
    enrollments: [],
    withdrawals: [],
    staff: [],
    programmeTutorEarnings: [],
    programs: [],
    staffWallets: [],
    programmeEarningsSummary: null,
  });
  const [tutorEarningsSourceFilter, setTutorEarningsSourceFilter] = useState<'all' | 'programme' | 'school_direct'>('all');
  const [schools, setSchools] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeView, setActiveView] = useState<ActiveView>(initialResolved.legacyView);
  const [primaryWorkspace, setPrimaryWorkspace] = useState<PrimaryWorkspace>(initialResolved.workspace);
  const [accountsSubTab, setAccountsSubTab] = useState<'families' | 'schools'>(initialResolved.accountsTab);
  const [paymentsSubTab, setPaymentsSubTab] = useState<'ledger' | 'manual' | 'queries'>(initialResolved.paymentsTab);
  const [pricingSubTab, setPricingSubTab] = useState<'policies' | 'subscriptions'>(initialResolved.pricingTab);
  const [showFamilyLinking, setShowFamilyLinking] = useState(false);
  const [showAlignCycleModal, setShowAlignCycleModal] = useState(false);
  const [alignCycleDate, setAlignCycleDate] = useState('2027-02-01');
  const [alignCycleReason, setAlignCycleReason] = useState(
    'All active learners paid for current year — next renewal due 1 Feb 2027 by programme'
  );
  const [aligningCycle, setAligningCycle] = useState(false);
  const [openQueriesCount, setOpenQueriesCount] = useState(0);

  const navigateWorkspace = useCallback(
    (
      workspace: PrimaryWorkspace,
      opts?: {
        accountsTab?: 'families' | 'schools';
        paymentsTab?: 'ledger' | 'manual' | 'queries';
        pricingTab?: 'policies' | 'subscriptions';
      }
    ) => {
      setPrimaryWorkspace(workspace);
      if (workspace === 'overview') {
        setActiveView('hub');
        setSearchParams({});
      } else if (workspace === 'accounts') {
        const tab = opts?.accountsTab || accountsSubTab;
        setAccountsSubTab(tab);
        setActiveView(tab === 'schools' ? 'schools' : 'parents');
        setSearchParams({ view: tab === 'schools' ? 'schools' : 'parents' });
      } else if (workspace === 'payments') {
        const tab = opts?.paymentsTab || paymentsSubTab;
        setPaymentsSubTab(tab);
        setActiveView(tab === 'queries' ? 'queries' : tab === 'manual' ? 'monthly' : 'transactions');
        setSearchParams(
          tab === 'queries'
            ? { view: 'payments', subtab: 'queries' }
            : tab === 'manual'
              ? { view: 'monthly' }
              : { view: 'transactions' }
        );
      } else if (workspace === 'tutors') {
        setActiveView('tutors');
        setSearchParams({ view: 'tutors' });
      } else if (workspace === 'pricing') {
        const tab = opts?.pricingTab || pricingSubTab;
        setPricingSubTab(tab);
        setActiveView(tab === 'subscriptions' ? 'subscriptions' : 'policies');
        setSearchParams({ view: tab === 'subscriptions' ? 'subscriptions' : 'policies' });
      } else if (workspace === 'reconciliation') {
        setActiveView('reconciliation');
        setSearchParams({ view: 'reconciliation' });
      }
    },
    [accountsSubTab, paymentsSubTab, pricingSubTab, setSearchParams]
  );

  const openParentWorkspaceByUid = useCallback((parentUid: string, parentName?: string) => {
    setBillingDrawerTarget({
      accountType: 'PARENT',
      accountId: parentUid,
      parentId: parentUid,
      accountName: parentName || 'Parent Account',
    });
  }, []);

  useEffect(() => {
    const requested = searchParams.get('view');
    const subtab = searchParams.get('subtab');
    const resolved = resolveWorkspaceFromView(requested || initialView, subtab);
    setPrimaryWorkspace(resolved.workspace);
    setActiveView(resolved.legacyView);
    if (requested === 'parents' || requested === 'schools' || requested === 'accounts') {
      setAccountsSubTab(resolved.accountsTab);
    }
    if (requested === 'transactions' || requested === 'monthly' || requested === 'queries' || requested === 'payments') {
      setPaymentsSubTab(resolved.paymentsTab);
    }
    if (requested === 'policies' || requested === 'subscriptions' || requested === 'pricing') {
      setPricingSubTab(resolved.pricingTab);
    }
  }, [searchParams, initialView]);

  const [saving, setSaving] = useState('');
  const [role, setRole] = useState('admin');
  const [showBalance, setShowBalance] = useState(true);
  
  // Plans & Policies State
  const [selectedPlan, setSelectedPlan] = useState('');
  const [planDraft, setPlanDraft] = useState({ name: '', baseAmount: '', durationWeeks: '', teachingModes: '' });
  const [parentPolicy, setParentPolicy] = useState<Policy>({ percentage: '', flat: '', cap: '', waiveFlatBelow: '', enabled: true });
  const [schoolPolicy, setSchoolPolicy] = useState<Policy>({ percentage: '', flat: '', cap: '', waiveFlatBelow: '', enabled: true });
  const [withdrawalPolicy, setWithdrawalPolicy] = useState<Policy>({ percentage: '', flat: '', cap: '', enabled: false });
  const [minimumWithdrawal, setMinimumWithdrawal] = useState('1000');

  // Quick school fee editor & Full School Workspace
  const [editingSchoolBilling, setEditingSchoolBilling] = useState<any | null>(null);
  const [selectedSchoolWorkspace, setSelectedSchoolWorkspace] = useState<any | null>(null);
  const [activeSchoolTab, setActiveSchoolTab] = useState<'config' | 'margin' | 'record_payment' | 'invoices'>('config');
  const [schoolSearchQuery, setSchoolSearchQuery] = useState('');
  const [schoolBillingConfig, setSchoolBillingConfig] = useState({
    baseAmount: 0,
    cycle: 'termly',
    mode: 'advance_termly',
    nextDueDate: '',
    allowedModes: ['advance_termly', 'advance_monthly', 'post_termly', 'post_monthly'],
    discountPercent: 0,
    notes: '',
    status: 'ACTIVE'
  });
  const [offlinePaymentDraft, setOfflinePaymentDraft] = useState({
    amount: '',
    reference: '',
    date: new Date().toISOString().slice(0, 10),
    payerName: '',
    description: 'Institutional Tuition Payment',
    notes: 'Direct Bank Settlement'
  });

  // Parent filter & expand state
  const [parentSearch, setParentSearch] = useState('');
  const [parentStatusFilter, setParentStatusFilter] = useState('ALL');
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const toggleParentExpand = (id: string) => {
    setExpandedParents(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Fintech Modals
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [withdrawMode, setWithdrawMode] = useState<'bank' | 'opay'>('bank');
  const [isAddMoneyModalOpen, setIsAddMoneyModalOpen] = useState(false);
  const [isTransferToTutorOpen, setIsTransferToTutorOpen] = useState(false);

  // Parent & Tutor Modals
  const [isParentModalOpen, setIsParentModalOpen] = useState(false);
  const [selectedParentStudent, setSelectedParentStudent] = useState<UnifiedParentStudent | null>(null);
  const [billingDrawerTarget, setBillingDrawerTarget] = useState<AccountDrawerTarget | null>(null);
  const [isTutorAllocModalOpen, setIsTutorAllocModalOpen] = useState(false);
  const [defaultAllocTutorId, setDefaultAllocTutorId] = useState<string | undefined>(undefined);
  const [defaultAllocSchoolId, setDefaultAllocSchoolId] = useState<string | undefined>(undefined);

  // Load all billing data with direct Firestore fallback and sync
  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Fetch from Netlify backend
      const billingResult = await billingGet<any>('billing-data').catch(() => null);

      // 2. Fetch directly from Firestore collections to ensure 100% test transfers and direct payments appear
      const [schoolSnap, paymentsSnap, withdrawalsSnap, usersSnap, parentsSnap, enrollSnap, indivSnap, studSnap, progEarningsSnap, programsSnap, programStaffSnap, staffWalletsSnap] = await Promise.all([
        getDocs(query(collection(db, 'schools'), limit(200))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'payments'), limit(400))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'walletWithdrawals'), limit(200))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'users'), limit(500))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'parents'), limit(300))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'enrollment_requests'), limit(200))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'individualStudents'), limit(500))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'students'), limit(500))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'programmeTutorEarnings'), limit(400))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'programs'), limit(250))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'programInternalStaff'), limit(250))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'staffWallets'), limit(200))).catch(() => ({ docs: [] } as any)),
      ]);

      const loadedSchools = schoolSnap.docs.map((d: any) => {
        const item = d.data();
        const fallbackName = item.name || item.schoolName || item.institutionName || (item.contactEmail ? item.contactEmail.split('@')[0] : '') || (item.email ? item.email.split('@')[0] : '') || item.schoolCode || 'Partner Institution';
        return {
          id: d.id,
          ...item,
          name: fallbackName,
          code: item.code || item.schoolCode || d.id
        };
      });
      setSchools(loadedSchools);

      // Build parent lookup maps by ID, email, and child ID
      const parentById = new Map<string, { id: string; name: string; email: string; phone: string }>();
      const parentByEmail = new Map<string, { id: string; name: string; email: string; phone: string }>();
      const parentByChildId = new Map<string, { id: string; name: string; email: string; phone: string }>();

      const registerParentRecord = (docId: string, raw: any) => {
        const pId = String(raw.uid || raw.parentId || docId || '').trim();
        const pName = String(raw.fullName || raw.name || raw.displayName || '').trim();
        const pEmail = String(raw.email || raw.parentEmail || '').trim().toLowerCase();
        const pPhone = String(raw.phone || raw.phoneNumber || raw.whatsapp || raw.parentPhone || '').trim();
        if (!pName && !pEmail) return;
        const entry = {
          id: pId || docId,
          name: pName || (pEmail ? pEmail.split('@')[0] : 'Parent'),
          email: pEmail,
          phone: pPhone,
        };
        if (docId) parentById.set(docId, entry);
        if (pId) parentById.set(pId, entry);
        if (pEmail) parentByEmail.set(pEmail, entry);
        if (Array.isArray(raw.children)) {
          raw.children.forEach((cid: any) => {
            const cleanCid = String(cid || '').trim();
            if (cleanCid) parentByChildId.set(cleanCid, entry);
          });
        }
      };

      parentsSnap.docs.forEach((d: any) => registerParentRecord(d.id, d.data()));
      usersSnap.docs.forEach((d: any) => {
        const u = d.data();
        if (String(u.role || '').toLowerCase() === 'parent' || u.isParent) {
          registerParentRecord(d.id, u);
        }
      });

      // Index users by uid / studentDocId / email for contact & independent scholar approval lookup (zero extra reads)
      const userByAnyId = new Map<string, any>();
      usersSnap.docs.forEach((d: any) => {
        const u = d.data();
        if (!u) return;
        userByAnyId.set(d.id, u);
        if (u.uid) userByAnyId.set(String(u.uid), u);
        if (u.studentDocId) userByAnyId.set(String(u.studentDocId), u);
        const uEmail = String(u.email || '').trim().toLowerCase();
        if (uEmail) userByAnyId.set(`email:${uEmail}`, u);
      });

      const findLinkedUser = (docId: string, item: any) => {
        const emailKey = String(item.email || item.studentEmail || '').trim().toLowerCase();
        return (
          userByAnyId.get(docId) ||
          (item.firebaseUid ? userByAnyId.get(String(item.firebaseUid)) : null) ||
          (item.uid ? userByAnyId.get(String(item.uid)) : null) ||
          (item.userId ? userByAnyId.get(String(item.userId)) : null) ||
          (item.studentDocId ? userByAnyId.get(String(item.studentDocId)) : null) ||
          (emailKey ? userByAnyId.get(`email:${emailKey}`) : null) ||
          null
        );
      };

      // Index published catalog programs by ID & title so original catalogue fees (e.g. ₦25,000) resolve immediately
      const catalogById = new Map<string, any>();
      const catalogByTitle = new Map<string, any>();
      programsSnap.docs.forEach((d: any) => {
        const p = d.data();
        if (!p) return;
        catalogById.set(d.id, { id: d.id, ...p });
        const titleKey = String(p.title || p.name || '').trim().toLowerCase();
        if (titleKey) catalogByTitle.set(titleKey, { id: d.id, ...p });
      });

      const lookupCatalogFeeForItem = (item: any): { programId: string; catalogFee: number } => {
        const candidateId = String(
          item.currentBillableProgramId ||
            item.currentProgramId ||
            item.programId ||
            (Array.isArray(item.selectedProgramIds) ? item.selectedProgramIds[0] : '') ||
            ''
        ).trim();
        const candidateTitle = String(
          item.currentBillableProgramTitle ||
            item.programTitle ||
            item.programName ||
            item.track ||
            item.plan ||
            ''
        ).trim();
        const mode = String(item.deliveryType || item.teachingMode || item.mode || '').trim();
        const progDoc =
          (candidateId && catalogById.get(candidateId)) ||
          (candidateTitle && catalogByTitle.get(candidateTitle.toLowerCase())) ||
          null;
        return {
          programId: progDoc?.id || candidateId,
          catalogFee: progDoc ? resolveCatalogProgramFee(progDoc, mode) : 0,
        };
      };

      const resolveParentForStudent = (docId: string, item: any) => {
        const pId = String(item.parentId || item.parentUid || item.parent_id || '').trim();
        const rawParentEmail = String(item.parentEmail || item.guardianEmail || '').trim().toLowerCase();
        const matched =
          (pId && parentById.get(pId)) ||
          (rawParentEmail && parentByEmail.get(rawParentEmail)) ||
          parentByChildId.get(docId) ||
          (item.firebaseUid ? parentByChildId.get(String(item.firebaseUid)) : null) ||
          null;
        return {
          parentId: pId || matched?.id || '',
          parentName: item.parentName || item.guardianName || matched?.name || '',
          parentEmail: item.parentEmail || item.guardianEmail || matched?.email || '',
          parentPhone: item.parentPhone || item.guardianPhone || matched?.phone || '',
        };
      };

      const schoolNameById = new Map<string, string>();
      loadedSchools.forEach((sch: any) => {
        if (sch.id) schoolNameById.set(String(sch.id), String(sch.name || 'Partner Institution'));
      });

      const normalizePlanText = (raw: unknown): string => {
        if (!raw) return '';
        if (Array.isArray(raw)) {
          return raw
            .map((entry) => (typeof entry === 'object' && entry !== null ? String((entry as any).title || (entry as any).name || (entry as any).programName || '') : String(entry ?? '')))
            .map((s) => s.trim())
            .filter(Boolean)
            .join(', ');
        }
        if (typeof raw === 'object') {
          const obj = raw as Record<string, any>;
          return String(obj.title || obj.name || obj.programName || obj.track || obj.plan || '').trim();
        }
        return String(raw).trim();
      };

      const hasExplicitParentUid = (item: any): boolean =>
        Boolean(String(item.parentId || item.parentUid || item.parent_id || '').trim());

      const isSchoolStudentDoc = (item: any): boolean =>
        Boolean(
          (item.schoolId && String(item.schoolId).trim()) ||
          String(item.studentType || '').trim().toLowerCase() === 'school'
        );

      // Build Unified Parents & Approved Independent Scholars List from individualStudents, students, and approved enrollment_requests.
      // Filters out deleted/ghost stubs, excludes unapproved independent scholars, and deduplicates across collections.
      const parentStudentsMap = new Map<string, UnifiedParentStudent>();
      const dedupKeyToMapId = new Map<string, string>();

      const findExistingMapId = (item: any, docId: string): string | null => {
        if (parentStudentsMap.has(docId)) return docId;
        const keys = getCanonicalStudentDedupKeys(item, docId);
        for (const k of keys) {
          const matchedId = dedupKeyToMapId.get(k);
          if (matchedId && parentStudentsMap.has(matchedId)) return matchedId;
        }
        return null;
      };

      const registerDedupKeys = (item: any, docId: string, canonicalMapId: string) => {
        const keys = getCanonicalStudentDedupKeys(item, docId);
        keys.forEach((k) => {
          if (!dedupKeyToMapId.has(k)) dedupKeyToMapId.set(k, canonicalMapId);
        });
      };

      const resolveIsSchoolBilled = (item: any, fallbackFlag: boolean): boolean => {
        if (!fallbackFlag) return false;
        const coreSource = classifyProgrammeBillingSource(null, item);
        if (coreSource !== 'SCHOOL_FUNDED') return false;
        if (Array.isArray(item.enrolledPrograms)) {
          const hasParentEmbedded = item.enrolledPrograms.some(
            (ep: any) => ep && typeof ep === 'object' && classifyProgrammeBillingSource(ep, item) === 'PARENT_FUNDED'
          );
          if (hasParentEmbedded) return false;
        }
        return true;
      };

      const resolveItemFeeSummary = (item: any, isSchoolBilled: boolean, isComplimentaryCore: boolean) => {
        const { programId, catalogFee } = lookupCatalogFeeForItem(item);
        if (isSchoolBilled || isComplimentaryCore) {
          return {
            programId,
            contractFee: 0,
            standardCatalogFee: catalogFee,
            feeSource: isSchoolBilled ? 'SCHOOL_FUNDED' : 'COMPLIMENTARY',
            isCustomAgreement: false,
          };
        }
        const resolved = resolveCanonicalProgrammeFee({
          record: item,
          catalogFee,
          billingSource: 'PARENT_FUNDED',
        });
        return {
          programId,
          contractFee: resolved.agreedFee,
          standardCatalogFee: resolved.standardCatalogFee,
          feeSource: resolved.feeSource,
          isCustomAgreement: resolved.isCustomAgreement,
        };
      };

      const buildOrMergeStudentRecord = (
        docId: string,
        item: any,
        source: 'individualStudents' | 'students' | 'enrollment_requests'
      ) => {
        if (!item || typeof item !== 'object') return;
        if (isDeletedOrArchivedBillingRecord(item) || isGhostOrNamelessStudentRecord(item)) return;
        if (source === 'enrollment_requests' && !isApprovedEnrollmentRequestForBilling(item)) return;

        const isSchoolChild = isSchoolStudentDoc(item);
        if (source === 'enrollment_requests' && isSchoolChild) return;

        const resolvedParent = resolveParentForStudent(docId, item);
        const linkedUser = findLinkedUser(docId, item);
        const isLinkedToParent = Boolean(
          resolvedParent.parentId ||
            resolvedParent.parentEmail ||
            resolvedParent.parentName ||
            hasParentAccountLink(item)
        );

        // Enforce strict approval check for independent scholars (no parent link, no school sponsor)
        if (!isSchoolChild && !isLinkedToParent) {
          if (!isApprovedIndependentScholarForBilling(item, linkedUser)) return;
        }

        const realStudentName = extractBestStudentName(item) || extractBestStudentName(linkedUser);
        if (!realStudentName) return;

        const isSchoolBilled = resolveIsSchoolBilled(item, isSchoolChild);
        const coreSource = classifyProgrammeBillingSource(null, item);
        const isComplimentaryCore = coreSource === 'COMPLIMENTARY';
        const feeSummary = resolveItemFeeSummary(item, isSchoolBilled, isComplimentaryCore);
        const contact = extractBestAccountContact(
          {
            ...item,
            parentEmail: resolvedParent.parentEmail || item.parentEmail,
            parentPhone: resolvedParent.parentPhone || item.parentPhone,
          },
          { isParentAccount: isLinkedToParent, fallbackUser: linkedUser }
        );

        const existingMapId = findExistingMapId(item, docId);
        if (existingMapId) {
          const existing = parentStudentsMap.get(existingMapId)!;
          registerDedupKeys(item, docId, existingMapId);

          if (isSchoolChild) {
            const sId = String(item.schoolId || existing.schoolId || '').trim();
            existing.schoolId = sId || undefined;
            existing.schoolName = String(
              item.schoolName || existing.schoolName || (sId ? schoolNameById.get(sId) : '') || 'Affiliated School'
            );
            if (!existing.parentId && (hasExplicitParentUid(item) || resolvedParent.parentId)) {
              existing.parentId = resolvedParent.parentId || undefined;
              existing.parentUid = String(item.parentUid || resolvedParent.parentId || '').trim() || undefined;
              if (!existing.parentName) existing.parentName = resolvedParent.parentName;
              if (!existing.parentEmail) existing.parentEmail = contact.email;
              if (!existing.parentPhone) existing.parentPhone = contact.phone;
            }
          }
          if (!existing.parentEmail && contact.email) existing.parentEmail = contact.email;
          if (!existing.parentPhone && contact.phone) existing.parentPhone = contact.phone;
          if (!isSchoolBilled && !isComplimentaryCore && existing.isSchoolStudent) {
            const paidAmt = Number(item.amountPaid || 0);
            const rawPayStatus = String(item.paymentStatus || '').toUpperCase();
            const isPaidRaw = rawPayStatus === 'PAID' || rawPayStatus === 'COMPLETED';
            const remBal = resolveProgrammeRemainingBalance({
              contractFee: feeSummary.contractFee,
              amountPaid: paidAmt,
              rawRemainingBalance: item.remainingBalance,
              isPaid: isPaidRaw,
              billingSource: 'PARENT_FUNDED',
            });
            existing.isSchoolStudent = false;
            existing.amount = feeSummary.contractFee;
            existing.standardCatalogFee = feeSummary.standardCatalogFee;
            existing.feeSource = feeSummary.feeSource;
            existing.isCustomAgreement = feeSummary.isCustomAgreement;
            existing.amountPaid = paidAmt;
            existing.remainingBalance = remBal;
            existing.paymentStatus =
              rawPayStatus || (paidAmt > 0 && remBal > 0 ? 'PARTIALLY_PAID' : paidAmt > 0 && remBal === 0 ? 'PAID' : 'UNPAID');
          } else if (isSchoolBilled && existing.isSchoolStudent) {
            existing.amount = 0;
          }
          const incomingPlan = normalizePlanText(
            item.currentBillableProgramTitle || item.programTitle || item.programName || item.track || item.plan || item.courseName || item.program || item.subjects
          );
          if ((!existing.plan || existing.plan === 'Standard Programme') && incomingPlan) {
            existing.plan = incomingPlan;
          }
          if (!existing.programId && feeSummary.programId) existing.programId = feeSummary.programId;
          if (!existing.tutorId && (item.tutorId || item.assignedTutorId)) {
            existing.tutorId = item.tutorId || item.assignedTutorId;
          }
          if (
            (!existing.tutorName || existing.tutorName === 'Unassigned') &&
            (item.tutorName || item.assignedTutorName) &&
            String(item.tutorName || item.assignedTutorName).trim().toLowerCase() !== 'unassigned'
          ) {
            existing.tutorName = item.tutorName || item.assignedTutorName;
          }
          if (!existing.teachingMode && (item.teachingMode || item.deliveryType || item.mode)) {
            existing.teachingMode = item.teachingMode || item.deliveryType || item.mode;
          }
          if (!existing.cycle && (item.cycle || item.billingCycle)) {
            existing.cycle = item.cycle || item.billingCycle;
          }
          if (!existing.amount && !isSchoolBilled && !isComplimentaryCore && feeSummary.contractFee > 0) {
            existing.amount = feeSummary.contractFee;
            existing.standardCatalogFee = feeSummary.standardCatalogFee;
            existing.feeSource = feeSummary.feeSource;
            existing.isCustomAgreement = feeSummary.isCustomAgreement;
          }
          if (Array.isArray(item.enrolledPrograms) && item.enrolledPrograms.length > 0) {
            const incomingSummary = item.enrolledPrograms
              .filter(
                (ep: any) =>
                  ep &&
                  typeof ep === 'object' &&
                  String(ep.programId || ep.id || '').trim() &&
                  !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(
                    String(ep.status || ep.enrollmentStatus || '').toUpperCase()
                  )
              )
              .map((ep: any) => {
                const epTutors = Array.isArray(ep.privateTutorAssignments)
                  ? ep.privateTutorAssignments
                  : [];
                const epTutorDisplay =
                  epTutors.length > 0
                    ? epTutors
                        .map((entry: any) => String(entry?.tutorName || '').trim())
                        .filter(Boolean)
                        .join(', ')
                    : String(ep.tutorName || ep.assignedTutorName || '').trim();
                const epFee = Number(
                  ep.agreedFee ?? ep.parentAgreedFee ?? ep.tuitionFee ?? ep.fee ?? 0
                );
                return {
                  programId: String(ep.programId || ep.id || '').trim(),
                  programName:
                    String(ep.programTitle || ep.programName || ep.title || '').trim() ||
                    'Programme',
                  agreedFee: Number.isFinite(epFee) && epFee >= 0 ? epFee : 0,
                  tutorName: epTutorDisplay || 'Unassigned',
                  tutorPayoutRate: Number(ep.tutorPayoutRate || 0),
                  deliveryType: ep.deliveryType || ep.teachingMode || undefined,
                  privateTutorAssignments: epTutors.length > 0 ? epTutors : undefined,
                };
              });
            if (incomingSummary.length > (existing.enrolledProgramsSummary?.length || 0)) {
              existing.enrolledProgramsSummary = incomingSummary;
              if (!existing.isSchoolStudent && incomingSummary.length > 1) {
                const combinedFee = incomingSummary.reduce((sum: number, p: any) => sum + (p.agreedFee || 0), 0);
                if (combinedFee > 0) existing.amount = combinedFee;
              }
            }
          }
          return;
        }

        if (isSchoolChild && !hasExplicitParentUid(item) && !resolvedParent.parentId) return;

        const sId = isSchoolChild ? String(item.schoolId || '').trim() : '';
        const sName = isSchoolChild
          ? String(item.schoolName || (sId ? schoolNameById.get(sId) : '') || 'Affiliated School')
          : '';
        const paidAmt = isSchoolBilled || isComplimentaryCore ? 0 : Number(item.amountPaid || 0);
        const rawPayStatus = String(item.paymentStatus || '').toUpperCase();
        const isPaidRaw = rawPayStatus === 'PAID' || rawPayStatus === 'COMPLETED';
        const remBal = isSchoolBilled || isComplimentaryCore
          ? 0
          : resolveProgrammeRemainingBalance({
              contractFee: feeSummary.contractFee,
              amountPaid: paidAmt,
              rawRemainingBalance: item.remainingBalance,
              isPaid: isPaidRaw,
              billingSource: 'PARENT_FUNDED',
            });
        const resolvedPayStatus = isSchoolBilled
          ? 'SCHOOL_BILLED'
          : isComplimentaryCore
            ? 'EXEMPT'
            : rawPayStatus || (paidAmt > 0 && remBal > 0 ? 'PARTIALLY_PAID' : paidAmt > 0 && remBal === 0 ? 'PAID' : 'UNPAID');

        const structuredEnrolledSummary = Array.isArray(item.enrolledPrograms)
          ? item.enrolledPrograms
              .filter(
                (ep: any) =>
                  ep &&
                  typeof ep === 'object' &&
                  String(ep.programId || ep.id || '').trim() &&
                  !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(
                    String(ep.status || ep.enrollmentStatus || '').toUpperCase()
                  )
              )
              .map((ep: any) => {
                const epTutors = Array.isArray(ep.privateTutorAssignments)
                  ? ep.privateTutorAssignments
                  : [];
                const epTutorDisplay =
                  epTutors.length > 0
                    ? epTutors
                        .map((entry: any) => String(entry?.tutorName || '').trim())
                        .filter(Boolean)
                        .join(', ')
                    : String(ep.tutorName || ep.assignedTutorName || '').trim();
                const epFee = Number(
                  ep.agreedFee ?? ep.parentAgreedFee ?? ep.tuitionFee ?? ep.fee ?? 0
                );
                return {
                  programId: String(ep.programId || ep.id || '').trim(),
                  programName:
                    String(ep.programTitle || ep.programName || ep.title || '').trim() ||
                    'Programme',
                  agreedFee: Number.isFinite(epFee) && epFee >= 0 ? epFee : 0,
                  tutorName: epTutorDisplay || 'Unassigned',
                  tutorPayoutRate: Number(ep.tutorPayoutRate || 0),
                  deliveryType: ep.deliveryType || ep.teachingMode || undefined,
                  privateTutorAssignments: epTutors.length > 0 ? epTutors : undefined,
                };
              })
          : [];
        const multiProgCombinedFee =
          !isSchoolBilled && !isComplimentaryCore && structuredEnrolledSummary.length > 1
            ? structuredEnrolledSummary.reduce((sum: number, p: any) => sum + (p.agreedFee || 0), 0)
            : 0;
        const effectiveRowFee =
          multiProgCombinedFee > 0 ? multiProgCombinedFee : feeSummary.contractFee;

        const canonicalRecord: UnifiedParentStudent = {
          id: docId,
          source,
          studentName: realStudentName,
          parentId: resolvedParent.parentId || undefined,
          parentUid: String(item.parentUid || resolvedParent.parentId || '').trim() || undefined,
          parentName: resolvedParent.parentName,
          parentEmail: contact.email,
          parentPhone: contact.phone,
          plan: normalizePlanText(
            item.currentBillableProgramTitle || item.programTitle || item.programName || item.track || item.plan || item.courseName || item.program || item.subjects
          ),
          programId: feeSummary.programId || undefined,
          amount: effectiveRowFee,
          standardCatalogFee: feeSummary.standardCatalogFee,
          feeSource: feeSummary.feeSource,
          isCustomAgreement: feeSummary.isCustomAgreement,
          cycle: item.cycle || item.billingCycle || (isSchoolBilled ? 'termly' : 'monthly'),
          teachingMode: item.teachingMode || item.deliveryType || item.mode || (isSchoolBilled ? 'School Programme' : 'Public Group Class'),
          tutorId: item.tutorId || item.assignedTutorId,
          tutorName:
            Array.isArray(item.privateTutorAssignments) && item.privateTutorAssignments.length > 0
              ? item.privateTutorAssignments
                  .map((entry: any) => String(entry?.tutorName || '').trim())
                  .filter(Boolean)
                  .join(', ') || item.tutorName || item.assignedTutorName
              : item.tutorName || item.assignedTutorName,
          tutorPayoutRate: Number(item.tutorPayoutRate || 0),
          privateTutorAssignments: Array.isArray(item.privateTutorAssignments)
            ? item.privateTutorAssignments
            : undefined,
          assignedTutorIds: Array.isArray(item.assignedTutorIds)
            ? item.assignedTutorIds
            : undefined,
          enrolledProgramsSummary:
            structuredEnrolledSummary.length > 0 ? structuredEnrolledSummary : undefined,
          status: String(item.accountStatus || item.status || 'ACTIVE').toUpperCase(),
          paymentStatus: resolvedPayStatus,
          amountPaid: paidAmt,
          remainingBalance: remBal,
          isSchoolStudent: isSchoolBilled,
          schoolId: sId || undefined,
          schoolName: sName || undefined,
          age: item.age,
          grade: item.grade || item.class,
          createdAt: item.createdAt?.toDate ? item.createdAt.toDate().toISOString() : (item.createdAt || new Date().toISOString()),
        };

        parentStudentsMap.set(docId, canonicalRecord);
        registerDedupKeys(item, docId, docId);
      };

      // 1. From individualStudents
      indivSnap.docs.forEach((d: any) => buildOrMergeStudentRecord(d.id, d.data(), 'individualStudents'));
      // 2. From students collection (private learners + explicitly parent-linked school learners)
      studSnap.docs.forEach((d: any) => buildOrMergeStudentRecord(d.id, d.data(), 'students'));
      // 3. From enrollment_requests (approved & non-duplicate only)
      enrollSnap.docs.forEach((d: any) => buildOrMergeStudentRecord(d.id, d.data(), 'enrollment_requests'));

      // Parent/student records are database-driven. Do not seed families, programmes or fees in the UI.
      const unifiedParentsList = Array.from(parentStudentsMap.values());

      // Merge Payments from Firestore and API
      const directPayments = paymentsSnap.docs.map((d: any) => {
        const item = d.data();
        return {
          id: d.id,
          ...item,
          paidAt: item.paidAt || item.paymentDate || item.createdAt || new Date().toISOString()
        };
      });

      // Extract school billing payments
      const schoolBillingPayments: any[] = [];
      loadedSchools.forEach((sch: any) => {
        if (Array.isArray(sch.billing?.payments)) {
          sch.billing.payments.forEach((p: any, idx: number) => {
            schoolBillingPayments.push({
              id: p.id || `school-${sch.id}-${idx}`,
              schoolId: sch.id,
              schoolName: sch.name,
              payerName: sch.name,
              description: `Institutional Tuition - ${sch.name}`,
              plan: 'Partner School Term Subscription',
              category: 'school_tuition',
              type: 'inflow',
              amount: p.amount || sch.billing?.baseAmount || 0,
              customerTotal: p.amount || sch.billing?.baseAmount || 0,
              baseAmount: p.amount || sch.billing?.baseAmount || 0,
              transactionFee: Number(p.transactionFee || 0),
              status: p.status || 'PAID',
              paidAt: p.paidAt || p.date || sch.billing?.lastPaymentDate || new Date().toISOString()
            });
          });
        }
      });

      // Combine and deduplicate payments by ID/reference
      const paymentMap = new Map<string, any>();
      (billingResult?.payments || []).forEach((p: any) => {
        const key = p.reference || p.id;
        if (key) paymentMap.set(key, p);
      });
      directPayments.forEach((p: any) => {
        const key = p.reference || p.id;
        if (key) paymentMap.set(key, { ...(paymentMap.get(key) || {}), ...p });
      });
      schoolBillingPayments.forEach((p: any) => {
        const key = p.reference || p.id;
        if (key && !paymentMap.has(key)) paymentMap.set(key, p);
      });

      const allMergedPayments = Array.from(paymentMap.values());

      // Staff users list
      const staffList: any[] = [];
      usersSnap.docs.forEach((d: any) => {
        const u = d.data();
        const r = String(u.role || '').toLowerCase();
        if (['tutor', 'staff', 'instructor'].includes(r)) {
          staffList.push({
            id: d.id,
            name: u.name || u.displayName || u.email || 'Faculty Tutor',
            email: u.email || '',
            role: r,
            accountStatus: u.accountStatus || 'ACTIVE'
          });
        }
      });

      // Merge withdrawals
      const directWithdrawals = withdrawalsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      const withdrawalMap = new Map<string, any>();
      (billingResult?.withdrawals || []).forEach((w: any) => withdrawalMap.set(w.id, w));
      directWithdrawals.forEach((w: any) => withdrawalMap.set(w.id, { ...(withdrawalMap.get(w.id) || {}), ...w }));

      const progEarningMap = new Map<string, any>();
      (billingResult?.programmeTutorEarnings || []).forEach((e: any) => {
        if (e?.id) progEarningMap.set(e.id, e);
      });
      (progEarningsSnap?.docs || []).forEach((d: any) => {
        const raw = d.data();
        progEarningMap.set(d.id, {
          ...(progEarningMap.get(d.id) || {}),
          id: d.id,
          ...raw,
          paidAt: raw.paidAt?.toDate ? raw.paidAt.toDate().toISOString() : raw.paidAt || raw.createdAt,
        });
      });
      const mergedProgrammeEarnings = Array.from(progEarningMap.values()).sort((a: any, b: any) =>
        String(b.paidAt || b.createdAt || '').localeCompare(String(a.paidAt || a.createdAt || ''))
      );
      const programStaffMap = new Map<string, any>();
      (programStaffSnap?.docs || []).forEach((d: any) => {
        programStaffMap.set(d.id, d.data());
      });
      const mergedPrograms = (programsSnap?.docs || []).map((d: any) => {
        const raw = d.data();
        const staffDoc = programStaffMap.get(d.id);
        return {
          id: d.id,
          ...raw,
          tutorAssignments: staffDoc?.tutorAssignments ?? raw.tutorAssignments ?? [],
          assignedTutorIds: staffDoc?.assignedTutorIds ?? raw.assignedTutorIds ?? [],
        };
      });
      const mergedStaffWallets = (staffWalletsSnap?.docs || []).length > 0
        ? (staffWalletsSnap.docs || []).map((d: any) => ({ id: d.id, staffId: d.id, ...d.data() }))
        : (billingResult?.staffWallets || []);

      const mergedData = {
        config: billingResult?.config || {
          plans: {},
          parentFeePolicy: { percentage: '1.5', flat: '100', cap: '2000', enabled: true },
          schoolFeePolicy: { percentage: '1.5', flat: '100', cap: '2500', enabled: true },
          withdrawalFeePolicy: { percentage: '1.0', flat: '50', cap: '1000', enabled: false },
          minimumWithdrawalAmount: 1000
        },
        payments: allMergedPayments,
        enrollments: unifiedParentsList,
        withdrawals: Array.from(withdrawalMap.values()),
        staff: staffList.length > 0 ? staffList : (billingResult?.staff || []),
        programmeTutorEarnings: mergedProgrammeEarnings,
        programs: mergedPrograms.length > 0 ? mergedPrograms : (billingResult?.programmeAssignments || []),
        staffWallets: mergedStaffWallets,
        programmeEarningsSummary: billingResult?.programmeEarningsSummary || null,
      };

      setData(mergedData);
      setRole(String(sessionStorage.getItem('userRole') || billingResult?.role || 'admin').toLowerCase());
      setParentPolicy({ ...mergedData.config.parentFeePolicy });
      setSchoolPolicy({ ...mergedData.config.schoolFeePolicy });
      setWithdrawalPolicy({ ...mergedData.config.withdrawalFeePolicy });
      setMinimumWithdrawal(String(mergedData.config.minimumWithdrawalAmount || 1000));

      // Non-blocking fetch of open parent payment queries count for Operational Attention Queue & tab badge
      billingPost<any>('billing-queries', { action: 'list_queries', limit: 100 })
        .then((res) => {
          const list = Array.isArray(res?.queries) ? res.queries : [];
          const unresolved = list.filter((q: any) =>
            ['OPEN', 'IN_REVIEW', 'AWAITING_PARENT'].includes(String(q.status || '').toUpperCase())
          ).length;
          setOpenQueriesCount(unresolved);
        })
        .catch(() => undefined);
    } catch (e) {
      console.warn('Billing load error:', e);
      toast.error(e instanceof Error ? e.message : 'Unable to load billing operations.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Calculations for Financial Metrics
  const plans = Object.values((data.config?.plans || {}) as Record<string, Plan>);
  
  // Normalized Paid / Partially Paid Payments (never default missing status to PAID)
  const paid = useMemo(() => {
    return (data.payments || []).filter((p: any) => {
      return isSuccessfulPaymentRecord(p) || isPartiallyPaidStatus(p.status ?? p.paymentStatus);
    });
  }, [data.payments]);

  // Normalized Paid Withdrawals & Disbursals
  const withdrawals = useMemo(() => data.withdrawals || [], [data.withdrawals]);
  const paidWithdrawals = useMemo(() => {
    return withdrawals.filter((w: any) => {
      return isSuccessfulPaymentStatus(w.status);
    });
  }, [withdrawals]);

  // Total Inflow Collections (Tuitions, School fees, Parent payments - excluding internal transfers)
  const totalInflows = useMemo(() => {
    return paid.reduce((sum: number, p: any) => {
      const isOutflow = p.type === 'transfer_to' || p.type === 'outflow' || p.category === 'transfer_to';
      if (isOutflow) return sum;
      return sum + extractPaymentAmountNaira(p);
    }, 0);
  }, [paid]);

  // Total Transfers to Faculty/Tutors
  const totalTransfersToTutors = useMemo(() => {
    return paid.reduce((sum: number, p: any) => {
      const isTransfer = p.type === 'transfer_to' || p.category === 'transfer_to';
      if (!isTransfer) return sum;
      return sum + extractPaymentAmountNaira(p);
    }, 0);
  }, [paid]);

  // Total Gross Collections
  const totalGross = totalInflows;

  // Paystack Gateway Fees
  const totalFees = useMemo(() => {
    return paid.reduce((sum: number, p: any) => sum + Number(p.transactionFee || 0), 0);
  }, [paid]);

  // Tutor Allocations (strictly use tutorPayoutRate / baseAmount so Paystack gateway fees are never added to tutor payouts)
  const tutorAllocated = useMemo(() => {
    return paid.reduce((sum: number, p: any) => {
      if (p.tutorId || p.assignedTutorId || p.type === 'transfer_to' || p.category === 'transfer_to') {
        const alloc = Number(p.tutorPayoutRate || p.walletCreditedAmount || extractPaymentBaseAmountNaira(p));
        return sum + alloc;
      }
      return sum;
    }, 0);
  }, [paid]);

  // Withdrawal Service Fees
  const withdrawalFees = useMemo(() => {
    return paidWithdrawals.reduce((sum: number, w: any) => sum + Number(w.serviceFee || w.fee || 0), 0);
  }, [paidWithdrawals]);

  // Total Disbursed to Tutors / Banks
  const totalDisbursed = useMemo(() => {
    return paidWithdrawals.reduce((sum: number, w: any) => sum + Number(w.netAmount || w.amount || 0), 0);
  }, [paidWithdrawals]);

  // Live Calculated Dynamic Available Balance (Treasury Pool minus Withdrawals and Transfers to Tutors)
  const calculatedAvailableBalance = useMemo(() => {
    const netPool = totalInflows - totalDisbursed - totalTransfersToTutors;
    return netPool >= 0 ? netPool : 0;
  }, [totalInflows, totalDisbursed, totalTransfersToTutors]);

  // Platform Net Retained Revenue
  const platformNet = useMemo(() => {
    return totalFees + withdrawalFees;
  }, [totalFees, withdrawalFees]);

  // Monthly Financial Breakdown Matrix
  const monthly = useMemo(() => {
    const map: Record<string, any> = {};
    paid.forEach((p: any) => {
      const k = monthKey(p.paidAt || p.updatedAt || p.createdAt);
      if (!k) return;
      map[k] ??= { gross: 0, gatewayFees: 0, tutorAllocated: 0, withdrawals: 0, withdrawalFees: 0, transactions: 0 };
      const isOutflow = p.type === 'transfer_to' || p.type === 'outflow' || p.category === 'transfer_to';
      const amt = extractPaymentAmountNaira(p);
      const baseAmt = Number(p.tutorPayoutRate || p.walletCreditedAmount || extractPaymentBaseAmountNaira(p));
      if (!isOutflow) {
        map[k].gross += amt;
        map[k].gatewayFees += Number(p.transactionFee || 0);
        map[k].transactions++;
      }
      map[k].tutorAllocated += (p.tutorId || p.assignedTutorId || isOutflow) ? baseAmt : 0;
    });
    paidWithdrawals.forEach((w: any) => {
      const k = monthKey(w.paidAt || w.updatedAt || w.createdAt);
      if (!k) return;
      map[k] ??= { gross: 0, gatewayFees: 0, tutorAllocated: 0, withdrawals: 0, withdrawalFees: 0, transactions: 0 };
      map[k].withdrawals += Number(w.netAmount || w.amount || 0);
      map[k].withdrawalFees += Number(w.serviceFee || w.fee || 0);
    });
    return Object.entries(map).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([month, v]) => ({
      month,
      ...v,
      platformRevenue: v.gatewayFees + v.withdrawalFees
    }));
  }, [paid, paidWithdrawals]);

  // Format all transactions for FintechTransactionHistory (preserving pending/failed/partial statuses and never defaulting missing status to PAID)
  const formattedTransactions: TransactionReceiptData[] = useMemo(() => {
    return (data.payments || []).map((p: any) => {
      const amt = extractPaymentAmountNaira(p);
      const baseAmt = extractPaymentBaseAmountNaira(p);
      const isTransferToTutor = p.type === 'transfer_to' || p.category === 'transfer_to';
      const isSchoolTuition = p.category === 'school_tuition' || Boolean(p.schoolId);

      return {
        ...p,
        id: p.id || p.reference || `TXN-${Math.random().toString(36).slice(2, 8)}`,
        reference: p.reference || p.id,
        amount: amt,
        customerTotal: amt,
        baseAmount: baseAmt,
        transactionFee: Number(p.transactionFee || 0),
        status: String(p.status ?? p.paymentStatus ?? 'UNKNOWN').toUpperCase() || 'UNKNOWN',
        paidAt: p.paidAt || p.createdAt,
        type: isTransferToTutor ? 'outflow' : (p.type || 'inflow'),
        category: isTransferToTutor ? 'transfer_to' : (isSchoolTuition ? 'school_tuition' : (p.category || 'parent_tuition')),
        description: p.description || p.plan || (isSchoolTuition ? `Partner School - ${p.schoolName || 'Tuition'}` : (p.studentName ? `Tuition - ${p.studentName}` : 'Tuition Settlement')),
        plan: p.plan || p.paymentPlanName || p.programName || 'Technology Curriculum',
        programName: p.programName || p.plan || p.paymentPlanName || '',
        payerName: p.payerName || p.customerName || p.schoolName || p.studentName || 'Guardian',
        payerEmail: p.payerEmail || p.customerEmail || '',
        payerRole: p.payerRole || (p.schoolId ? 'School' : (p.parentId ? 'Parent' : undefined)),
        studentName: p.studentName || p.metadata?.studentName || '',
        schoolName: p.schoolName || '',
        tutorName: p.tutorName || '',
        students: p.students || p.metadata?.students || [],
        metadata: p.metadata || {}
      };
    });
  }, [data.payments]);


  // Action: Transfer to Tutor Wallet
  const handleTransferToTutor = async (tutorId: string, tutorName: string, amount: number, notes: string) => {
    try {
      const txReference = `TRF-TUTOR-${tutorId.slice(0, 6)}-${Date.now()}`;
      try {
        await billingPost('billing-admin', {
          action: 'transfer_to_tutor',
          tutorId,
          amount,
          description: notes || `Direct Transfer to Faculty Wallet (${tutorName})`,
          reference: txReference
        });
      } catch (serverErr: any) {
        const msg = serverErr?.message || '';
        if (
          msg.includes('Invalid') ||
          msg.includes('already') ||
          msg.includes('not found') ||
          msg.includes('Forbidden')
        ) {
          throw serverErr;
        }
        // Safe local fallback checking for duplicate reference first
        const existingTx = await getDoc(doc(db, 'payments', txReference));
        if (existingTx.exists()) {
          throw new Error('This transfer reference has already been processed.');
        }
        const walletRef = doc(db, 'staffWallets', tutorId);
        await setDoc(walletRef, {
          staffId: tutorId,
          staffName: tutorName,
          availableBalance: increment(amount),
          lifetimeEarned: increment(amount),
          updatedAt: serverTimestamp()
        }, { merge: true });

        await setDoc(doc(db, 'payments', txReference), {
          type: 'transfer_to',
          category: 'transfer_to',
          source: 'treasury',
          destination: 'tutor_wallet',
          tutorId,
          tutorName,
          amount,
          amountInNaira: true,
          customerTotal: amount,
          baseAmount: amount,
          status: 'PAID',
          description: notes || `Direct Transfer to Faculty Wallet (${tutorName})`,
          plan: 'Faculty Allocation',
          payerName: 'Platform Treasury',
          reference: txReference,
          paidAt: new Date().toISOString(),
          createdAt: serverTimestamp()
        });
      }

      // Dispatch Notification to Tutor
      const notifRef = doc(collection(db, 'notifications'));
      await setDoc(notifRef, {
        recipientId: tutorId,
        title: 'Wallet Credit Received',
        message: `Platform Treasury credited ₦${amount.toLocaleString()} to your available wallet balance.`,
        type: 'WALLET_CREDIT',
        read: false,
        createdAt: serverTimestamp()
      }).catch(() => undefined);

      toast.success(`Successfully transferred ₦${amount.toLocaleString()} to ${tutorName}'s wallet.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transfer to tutor failed.');
      throw err;
    }
  };

  // Action: Disburse Bank Settlement
  const handleTreasuryDisbursal = async (payoutData: {
    destination: 'bank' | 'opay';
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    amount: number;
    fee: number;
    netAmount: number;
  }) => {
    try {
      await billingPost('wallet-withdraw', {
        action: 'admin_disburse',
        amount: payoutData.amount,
        bankCode: payoutData.bankCode,
        bankName: payoutData.bankName,
        accountNumber: payoutData.accountNumber,
        accountName: payoutData.accountName
      });
      toast.success(`Treasury disbursal of ₦${payoutData.amount.toLocaleString()} to ${payoutData.bankName} initiated!`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Treasury disbursal failed. Paystack transfer could not be confirmed.');
      throw err;
    }
  };

  // Action: Settle, retry, or refund a queued staff wallet withdrawal
  const handleAdminWithdrawalAction = async (
    withdrawalId: string,
    action: 'mark_withdrawal_paid' | 'retry_paystack_payout' | 'reject_withdrawal'
  ) => {
    if (!withdrawalId) return;
    setSaving(withdrawalId);
    try {
      const payload: Record<string, unknown> = { action, withdrawalId };
      if (action === 'mark_withdrawal_paid') {
        payload.adminNote = 'Settled via manual treasury transfer by admin.';
      } else if (action === 'reject_withdrawal') {
        payload.reason = 'Cancelled by administration — full amount refunded to tutor wallet.';
      }
      await billingPost('wallet-withdraw', payload);
      toast.success(
        action === 'mark_withdrawal_paid'
          ? 'Withdrawal marked as paid and tutor notified.'
          : action === 'retry_paystack_payout'
          ? 'Paystack instant transfer re-initiated successfully.'
          : 'Withdrawal cancelled and full amount returned to tutor wallet.'
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update withdrawal request.');
    } finally {
      setSaving('');
    }
  };

  // Action: Assign Tutor to Invoiced Payment (idempotent & supports safe reassignment)
  const assignTutor = async (payment: any, tutorId: string) => {
    if (!tutorId || !payment?.id) return;
    setSaving(payment.id);
    const tutor = (data.staff || []).find((s: any) => s.id === tutorId);
    const tutorName = tutor?.name || 'Assigned Tutor';

    try {
      try {
        await billingPost('billing-admin', {
          action: 'assign_tutor',
          paymentId: payment.id,
          tutorId,
          studentId: payment.studentId
        });
      } catch (serverErr: any) {
        const msg = serverErr?.message || '';
        if (
          msg.includes('only be assigned') ||
          msg.includes('not found') ||
          msg.includes('already withdrawn') ||
          msg.includes('Forbidden')
        ) {
          throw serverErr;
        }
        // Safe local fallback with duplicate credit protection and reassignment reversal
        const payRef = doc(db, 'payments', payment.id);
        const freshPaySnap = await getDoc(payRef);
        const freshPay = freshPaySnap.exists() ? freshPaySnap.data() : payment;

        if (!isSuccessfulPaymentRecord(freshPay) && !isPartiallyPaidStatus(freshPay.status ?? freshPay.paymentStatus)) {
          throw new Error('Tutor can only be assigned to a verified paid or partially paid invoice.');
        }

        const prevTutorId = String(freshPay.tutorId || '');
        const alreadyCredited = Boolean(freshPay.walletCredited);
        if (prevTutorId === tutorId && alreadyCredited) {
          toast.success(`Invoice is already allocated to ${tutorName}.`);
          await load();
          return;
        }

        const allocAmount = Number(
          freshPay.tutorPayoutRate || freshPay.walletCreditedAmount || extractPaymentBaseAmountNaira(freshPay)
        );

        if (alreadyCredited && prevTutorId && prevTutorId !== tutorId && allocAmount > 0) {
          const prevWalletRef = doc(db, 'staffWallets', prevTutorId);
          const prevSnap = await getDoc(prevWalletRef);
          const prevAvail = Number(prevSnap.data()?.availableBalance || 0);
          if (prevAvail < allocAmount) {
            throw new Error('Cannot reassign tutor: previous tutor has already withdrawn these funds.');
          }
          await setDoc(prevWalletRef, {
            availableBalance: increment(-allocAmount),
            lifetimeEarned: increment(-allocAmount),
            updatedAt: serverTimestamp()
          }, { merge: true });
        }

        if (allocAmount > 0 && (!alreadyCredited || prevTutorId !== tutorId)) {
          const walletRef = doc(db, 'staffWallets', tutorId);
          await setDoc(walletRef, {
            staffId: tutorId,
            staffName: tutorName,
            availableBalance: increment(allocAmount),
            lifetimeEarned: increment(allocAmount),
            updatedAt: serverTimestamp()
          }, { merge: true });
        }

        await setDoc(payRef, {
          tutorId,
          tutorName,
          walletCredited: allocAmount > 0,
          walletCreditedAmount: allocAmount,
          allocatedAt: serverTimestamp()
        }, { merge: true });
      }

      toast.success(`Allocated invoice to ${tutorName} and updated faculty wallet.`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to allocate tutor.');
    } finally {
      setSaving('');
    }
  };

  // Action: Open Comprehensive School Billing Workspace
  const openSchoolWorkspace = (school: any) => {
    setSelectedSchoolWorkspace(school);
    setActiveSchoolTab('config');
    setSchoolBillingConfig({
      baseAmount: school.billing?.baseAmount || 0,
      cycle: school.billing?.cycle || 'termly',
      mode: school.billing?.mode || 'advance_termly',
      nextDueDate: school.billing?.nextDueDate || '',
      allowedModes: Array.isArray(school.billing?.allowedModes) 
        ? school.billing.allowedModes 
        : ['advance_termly', 'advance_monthly', 'post_termly', 'post_monthly'],
      discountPercent: Number(school.billing?.discountPercent || 0),
      notes: school.billing?.notes || '',
      status: school.billing?.status || 'ACTIVE'
    });
    setOfflinePaymentDraft({
      amount: String(school.billing?.remainingBalance || school.billing?.baseAmount || 0),
      reference: `TX-BANK-${Date.now().toString().slice(-6)}`,
      date: new Date().toISOString().slice(0, 10),
      payerName: school.name || '',
      description: `Institutional workspace & Tuition Payment - ${school.name}`,
      notes: 'Direct Bank Settlement'
    });
  };

  // Action: Save Full School Billing Configuration
  const saveSchoolFullBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchoolWorkspace) return;
    setSaving('school-full');
    try {
      const schRef = doc(db, 'schools', selectedSchoolWorkspace.id);
      const cleanBaseAmount = Number(String(schoolBillingConfig.baseAmount || 0).replace(/[^0-9.]/g, '')) || 0;
      const updatedBilling = {
        ...(selectedSchoolWorkspace.billing || {}),
        baseAmount: cleanBaseAmount,
        cycle: schoolBillingConfig.cycle,
        mode: schoolBillingConfig.mode,
        nextDueDate: schoolBillingConfig.nextDueDate || '',
        allowedModes: schoolBillingConfig.allowedModes,
        discountPercent: Number(schoolBillingConfig.discountPercent || 0),
        notes: schoolBillingConfig.notes || '',
        status: schoolBillingConfig.status || 'ACTIVE',
        updatedAt: new Date().toISOString()
      };
      
      // 1. Update schools document with merge
      await setDoc(schRef, {
        billing: updatedBilling,
        updatedAt: serverTimestamp()
      }, { merge: true });

      // 2. Sync to school user document if linked
      const adminUid = selectedSchoolWorkspace.adminUid || selectedSchoolWorkspace.firebaseUid;
      if (adminUid) {
        await setDoc(doc(db, 'users', adminUid), {
          schoolId: selectedSchoolWorkspace.id,
          billing: updatedBilling,
          updatedAt: serverTimestamp()
        }, { merge: true }).catch(err => console.warn('School user billing sync notice:', err));
      }

      // 3. Post to backend endpoint to keep function data synchronized
      billingPost('billing-admin', {
        action: 'set_school_billing',
        schoolId: selectedSchoolWorkspace.id,
        baseAmount: cleanBaseAmount,
        cycle: schoolBillingConfig.cycle,
        allowedModes: schoolBillingConfig.allowedModes,
        mode: schoolBillingConfig.mode,
        nextDueDate: schoolBillingConfig.nextDueDate || '',
        status: schoolBillingConfig.status || 'ACTIVE',
        notes: schoolBillingConfig.notes || ''
      }).catch(pErr => console.debug('Background billing post notice:', pErr));

      toast.success(`Billing configuration updated for ${selectedSchoolWorkspace.name}.`);
      setSelectedSchoolWorkspace({
        ...selectedSchoolWorkspace,
        billing: updatedBilling
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save school billing.');
    } finally {
      setSaving('');
    }
  };

  // Action: Record Offline Bank Settlement for School
  const handleRecordSchoolOfflinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchoolWorkspace) return;
    setSaving('record-offline');
    try {
      const payAmount = Number(offlinePaymentDraft.amount);
      if (!payAmount || payAmount <= 0) {
        toast.error('Please specify a valid payment amount.');
        return;
      }

      const txRef = offlinePaymentDraft.reference.trim() || `TX-OFFLINE-${Date.now()}`;
      const contractAmount = Math.max(
        0,
        Number(selectedSchoolWorkspace.billing?.baseAmount || 0)
      );
      const currentSchoolPayments = Array.isArray(selectedSchoolWorkspace.billing?.payments)
        ? selectedSchoolWorkspace.billing.payments
        : [];
      const previouslyPaid = currentSchoolPayments.reduce((sum: number, p: any) => {
        const st = String(p?.status || '').toUpperCase();
        if (['PAID', 'SUCCESS', 'SUCCESSFUL', 'COMPLETED', 'PARTIALLY_PAID', 'PARTIAL'].includes(st)) {
          return sum + Number(p?.amount || p?.baseAmount || 0);
        }
        return sum;
      }, 0);
      const cumulativePaid = previouslyPaid + payAmount;
      const isPartial = contractAmount > 0 && cumulativePaid < contractAmount;
      const remainingBalance = isPartial ? Math.max(0, contractAmount - cumulativePaid) : 0;
      const resolvedStatus = isPartial ? 'PARTIALLY_PAID' : 'PAID';
      const paidAtIso = offlinePaymentDraft.date
        ? new Date(offlinePaymentDraft.date).toISOString()
        : new Date().toISOString();

      try {
        await billingPost('billing-admin', {
          action: 'record_offline_payment',
          targetType: 'SCHOOL',
          schoolId: selectedSchoolWorkspace.id,
          schoolName: selectedSchoolWorkspace.name,
          payerName: offlinePaymentDraft.payerName || selectedSchoolWorkspace.name,
          payerEmail: selectedSchoolWorkspace.contactEmail || selectedSchoolWorkspace.email || '',
          amount: payAmount,
          contractAmount,
          reference: txRef,
          paymentDate: paidAtIso,
          description: offlinePaymentDraft.description || `Institutional Tuition - ${selectedSchoolWorkspace.name}`,
          notes: offlinePaymentDraft.notes
        });
      } catch (serverErr: any) {
        const msg = serverErr?.message || '';
        if (msg.includes('already exists') || msg.includes('Invalid') || msg.includes('Forbidden')) {
          throw serverErr;
        }
        // Safe local fallback: never overwrite an existing transaction reference
        const existingSnap = await getDoc(doc(db, 'payments', txRef));
        if (existingSnap.exists()) {
          throw new Error(`A transaction with reference "${txRef}" already exists. Cannot overwrite existing payment.`);
        }

        const paymentRecord = {
          schoolId: selectedSchoolWorkspace.id,
          schoolName: selectedSchoolWorkspace.name,
          payerName: offlinePaymentDraft.payerName || selectedSchoolWorkspace.name,
          payerEmail: selectedSchoolWorkspace.contactEmail || selectedSchoolWorkspace.email || '',
          amount: payAmount,
          amountInNaira: true,
          customerTotal: payAmount,
          baseAmount: payAmount,
          fullContractAmount: contractAmount || payAmount,
          remainingBalance,
          transactionFee: 0,
          type: 'inflow',
          category: 'school_tuition',
          status: resolvedStatus,
          paymentStatus: resolvedStatus,
          method: 'bank_transfer',
          channel: 'bank_transfer',
          reference: txRef,
          description: offlinePaymentDraft.description || `Institutional Tuition - ${selectedSchoolWorkspace.name}`,
          notes: offlinePaymentDraft.notes,
          paidAt: paidAtIso,
          createdAt: serverTimestamp()
        };

        await setDoc(doc(db, 'payments', txRef), paymentRecord);

        const updatedBilling = {
          ...(selectedSchoolWorkspace.billing || {}),
          baseAmount: contractAmount || payAmount,
          lastPaymentDate: paidAtIso,
          lastPaymentAmount: payAmount,
          remainingBalance,
          status: resolvedStatus,
          payments: [paymentRecord, ...currentSchoolPayments]
        };

        await updateDoc(doc(db, 'schools', selectedSchoolWorkspace.id), {
          billing: updatedBilling,
          updatedAt: serverTimestamp()
        });
      }

      const freshSchoolSnap = await getDoc(doc(db, 'schools', selectedSchoolWorkspace.id)).catch(() => null);
      const updatedBilling = freshSchoolSnap?.exists()
        ? freshSchoolSnap.data()?.billing
        : {
            ...(selectedSchoolWorkspace.billing || {}),
            lastPaymentDate: paidAtIso,
            lastPaymentAmount: payAmount,
            remainingBalance,
            status: resolvedStatus
          };

      toast.success(
        isPartial
          ? `Partial bank settlement of ${formatNaira(payAmount)} recorded (${formatNaira(remainingBalance)} remaining).`
          : `Offline bank payment of ${formatNaira(payAmount)} successfully recorded for ${selectedSchoolWorkspace.name}!`
      );
      
      // Reset draft
      setOfflinePaymentDraft({
        amount: String(remainingBalance > 0 ? remainingBalance : (selectedSchoolWorkspace.billing?.baseAmount || 0)),
        reference: `TX-BANK-${Date.now().toString().slice(-6)}`,
        date: new Date().toISOString().slice(0, 10),
        payerName: selectedSchoolWorkspace.name,
        description: `Institutional workspace & Tuition Payment - ${selectedSchoolWorkspace.name}`,
        notes: 'Direct Bank Settlement'
      });

      setSelectedSchoolWorkspace({
        ...selectedSchoolWorkspace,
        billing: updatedBilling
      });

      await load();
      triggerEntitlementRefresh();
    } catch (err: any) {
      toast.error('Failed to record bank settlement: ' + err.message);
    } finally {
      setSaving('');
    }
  };

  // Action: Save School Quick Billing
  const saveSchoolQuickBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSchoolBilling) return;
    setSaving('school-quick');
    try {
      const schRef = doc(db, 'schools', editingSchoolBilling.id);
      const cleanBaseAmount = Number(String(editingSchoolBilling.billing?.baseAmount || 0).replace(/[^0-9.]/g, '')) || 0;
      const updatedBilling = {
        ...(editingSchoolBilling.billing || {}),
        baseAmount: cleanBaseAmount,
        updatedAt: new Date().toISOString()
      };
      await setDoc(schRef, {
        billing: updatedBilling,
        updatedAt: serverTimestamp()
      }, { merge: true });

      const adminUid = editingSchoolBilling.adminUid || editingSchoolBilling.firebaseUid;
      if (adminUid) {
        await setDoc(doc(db, 'users', adminUid), {
          schoolId: editingSchoolBilling.id,
          billing: updatedBilling,
          updatedAt: serverTimestamp()
        }, { merge: true }).catch(err => console.warn('School user billing sync notice:', err));
      }

      billingPost('billing-admin', {
        action: 'set_school_billing',
        schoolId: editingSchoolBilling.id,
        baseAmount: cleanBaseAmount,
        cycle: updatedBilling.cycle || 'termly',
        allowedModes: updatedBilling.allowedModes || ['advance_termly', 'advance_monthly'],
        mode: updatedBilling.mode || 'advance_termly',
        nextDueDate: updatedBilling.nextDueDate || '',
        status: updatedBilling.status || 'ACTIVE',
        notes: updatedBilling.notes || ''
      }).catch(pErr => console.debug('Background billing post notice:', pErr));

      toast.success(`Billing settings for ${editingSchoolBilling.name} saved.`);
      setEditingSchoolBilling(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update school billing.');
    } finally {
      setSaving('');
    }
  };

  // Action: Send School Payment Reminder
  const sendSchoolReminder = async (school: any) => {
    setSaving(`reminder-${school.id}`);
    try {
      const res: any = await billingPost('billing-admin', {
        action: 'send_payment_reminder',
        targetType: 'SCHOOL',
        targetId: school.id,
        recipientId: school.adminUid || school.id,
        amount: school.billing?.baseAmount || 0,
        nextDueDate: school.billing?.nextDueDate,
        title: `Tuition & Workspace Subscription Due - ${school.name}`
      });
      if (res?.emailAccepted) {
        toast.success(`Payment reminder posted to portal and email accepted by Resend for ${school.name}.`);
      } else if (res?.portalNotificationSent) {
        toast.info(
          `Portal reminder posted for ${school.name}, but email was not sent (${res?.emailError || res?.emailStatus || 'check Email Delivery Centre'}).`
        );
      } else {
        toast.error(res?.emailError || `Unable to deliver payment reminder to ${school.name}.`);
      }
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to dispatch payment reminder.');
    } finally {
      setSaving('');
    }
  };

  // Action: Edit & Save Standard Plan
  const editPlan = (p: Plan) => {
    setSelectedPlan(p.id);
    setPlanDraft({
      name: p.name || '',
      baseAmount: String(p.baseAmount ?? ''),
      durationWeeks: String(p.durationWeeks ?? ''),
      teachingModes: Array.isArray(p.teachingModes) ? p.teachingModes.join(', ') : ''
    });
  };

  const savePlan = async () => {
    if (!selectedPlan) return;
    setSaving('plan');
    try {
      await billingPost('billing-admin', {
        action: 'update_plan',
        planId: selectedPlan,
        name: planDraft.name,
        baseAmount: Number(planDraft.baseAmount),
        durationWeeks: Number(planDraft.durationWeeks),
        teachingModes: planDraft.teachingModes.split(',').map(s => s.trim()).filter(Boolean)
      });
      toast.success('Payment plan updated.');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to save plan.');
    } finally {
      setSaving('');
    }
  };

  // Action: Save Fee Policy
  const saveFee = async (policyRole: 'parent' | 'school', policy: Policy) => {
    setSaving(policyRole);
    try {
      await billingPost('billing-admin', {
        action: 'update_fee_policy',
        role: policyRole,
        percentage: Number(policy.percentage),
        flat: Number(policy.flat),
        cap: Number(policy.cap),
        waiveFlatBelow: Number(policy.waiveFlatBelow),
        enabled: policy.enabled
      });
      toast.success('Transaction fee policy updated.');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to save fee policy.');
    } finally {
      setSaving('');
    }
  };

  // Action: Save Withdrawal Policy & Minimum Threshold
  const saveWithdrawalFee = async () => {
    setSaving('withdrawal-fee');
    try {
      await billingPost('billing-admin', {
        action: 'set_withdrawal_fee_policy',
        percentage: Number(withdrawalPolicy.percentage),
        flat: Number(withdrawalPolicy.flat),
        cap: Number(withdrawalPolicy.cap),
        enabled: withdrawalPolicy.enabled
      });
      toast.success('Withdrawal fee policy updated.');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to save withdrawal policy.');
    } finally {
      setSaving('');
    }
  };

  const saveMinimum = async () => {
    setSaving('minimum');
    try {
      await billingPost('billing-admin', {
        action: 'set_minimum_withdrawal',
        amount: Number(minimumWithdrawal)
      });
      toast.success('Minimum withdrawal threshold saved.');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to save threshold.');
    } finally {
      setSaving('');
    }
  };

  if (loading) {
    return (
      <div className="py-24 flex flex-col justify-center items-center text-xs text-slate-500 gap-3">
        <Loader2 className="animate-spin text-sky-600" size={24} />
        <span className="font-bold tracking-wide">Loading Financial Operations & Treasury...</span>
      </div>
    );
  }

  const renderWorkspaceNav = () => {
    const navItems: Array<{ id: PrimaryWorkspace; label: string; badge?: number }> = [
      { id: 'overview', label: 'Overview' },
      { id: 'accounts', label: 'Accounts' },
      { id: 'payments', label: 'Payments & Queries', badge: openQueriesCount > 0 ? openQueriesCount : undefined },
      { id: 'tutors', label: 'Tutor Finance' },
      { id: 'pricing', label: 'Pricing & Access' },
      { id: 'reconciliation', label: 'Reconciliation' },
    ];

    return (
      <div className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <nav
            aria-label="Billing workspaces"
            className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0 -mx-1 px-1"
          >
            {navItems.map((item) => {
              const active = primaryWorkspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateWorkspace(item.id)}
                  className={`shrink-0 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    active
                      ? 'bg-[#14284B] text-white dark:bg-white dark:text-[#14284B]'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-[#B91C1C] text-white'
                          : 'bg-red-100 dark:bg-red-950/60 text-[#B91C1C] dark:text-red-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowBalance((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              title={showBalance ? 'Hide figures' : 'Show figures'}
            >
              {showBalance ? <EyeOff size={13} /> : <Eye size={13} />}
              <span className="hidden sm:inline">{showBalance ? 'Mask' : 'Show'}</span>
            </button>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Workspace-level segmented sub-tabs */}
        {primaryWorkspace === 'accounts' && !selectedSchoolWorkspace && (
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-1">
              <button
                type="button"
                onClick={() => navigateWorkspace('accounts', { accountsTab: 'families' })}
                className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  accountsSubTab === 'families'
                    ? 'bg-white dark:bg-slate-800 text-[#14284B] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Families
              </button>
              <button
                type="button"
                onClick={() => navigateWorkspace('accounts', { accountsTab: 'schools' })}
                className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  accountsSubTab === 'schools'
                    ? 'bg-white dark:bg-slate-800 text-[#14284B] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Schools ({schools.length})
              </button>
            </div>
            {accountsSubTab === 'families' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAlignCycleModal(true)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Calendar size={13} />
                  <span>Align Billing Cycle</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFamilyLinking((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Link2 size={13} />
                  <span>{showFamilyLinking ? 'Hide Family Linking' : 'Link Child to Family'}</span>
                </button>
                <Link
                  to="/admin/approvals"
                  className="px-3 py-1.5 rounded-lg bg-[#14284B] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <UserCheck size={13} />
                  <span>Enrollment Approvals</span>
                </Link>
              </div>
            )}
          </div>
        )}

        {primaryWorkspace === 'payments' && (
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-1">
            {[
              { id: 'ledger' as const, label: 'Transaction Ledger' },
              { id: 'manual' as const, label: 'Manual Settlements & Monthly' },
              { id: 'queries' as const, label: `Payment Queries${openQueriesCount > 0 ? ` (${openQueriesCount})` : ''}` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigateWorkspace('payments', { paymentsTab: tab.id })}
                className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  paymentsSubTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-[#14284B] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {primaryWorkspace === 'pricing' && (
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => navigateWorkspace('pricing', { pricingTab: 'policies' })}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                pricingSubTab === 'policies'
                  ? 'bg-white dark:bg-slate-800 text-[#14284B] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Plans &amp; Fee Policies
            </button>
            <button
              type="button"
              onClick={() => navigateWorkspace('pricing', { pricingTab: 'subscriptions' })}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                pricingSubTab === 'subscriptions'
                  ? 'bg-white dark:bg-slate-800 text-[#14284B] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Subscriptions, Overrides &amp; Restrictions
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderViewContent = () => {
    if (primaryWorkspace === 'reconciliation' || activeView === 'reconciliation') {
      return (
        <FinancialReconciliationCenter
          onBack={() => navigateWorkspace('overview')}
          onLedgerUpdated={() => void load()}
        />
      );
    }

    if (primaryWorkspace === 'pricing' && pricingSubTab === 'subscriptions') {
      return (
        <AdminSubscriptionGuardrailsPanel
          onBack={() => navigateWorkspace('overview')}
          onRefreshParent={() => void load()}
        />
      );
    }

    // PAYMENTS & QUERIES -> Payment Queries Tab
    if (primaryWorkspace === 'payments' && paymentsSubTab === 'queries') {
      return (
        <div className="space-y-4">
          <SEO title="Parent Payment Queries | Admin Billing" description="Review and resolve parent billing queries." noindex={true} />
          <BillingPaymentQueriesPanel
            onOpenParentAccount={(parentUid, parentName) => openParentWorkspaceByUid(parentUid, parentName)}
            onQueriesLoaded={(count) => setOpenQueriesCount(count)}
          />
        </div>
      );
    }

    // PAYMENTS & QUERIES -> Transaction Ledger
    if (primaryWorkspace === 'payments' && paymentsSubTab === 'ledger') {
      return (
        <div className="space-y-4">
          <SEO title="Verified Transactions Ledger | Admin" description="Complete verified platform statement records." noindex={true} />
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Verified platform receipts, Paystack payments, and manual bank settlements.</span>
            <span className="font-mono tabular-nums">
              Verified Records: <strong className="text-slate-900 dark:text-white">{paid.length}</strong>
            </span>
          </div>
          <FintechTransactionHistory 
            transactions={formattedTransactions} 
            title="Verified Transactions & Platform Invoices"
            role="admin"
            showBack={false}
            onBack={() => navigateWorkspace('overview')}
            emptyMessage="No verified student, parent, or partner school payments on file"
          />
        </div>
      );
    }

  // PAYMENTS & QUERIES -> Manual Settlements & Monthly Breakdown
  if (primaryWorkspace === 'payments' && paymentsSubTab === 'manual') {
    return (
      <div className="space-y-6">
        <SEO title="Manual Settlements & Monthly Breakdown | Admin" description="Record offline family or school settlements and review monthly financial totals." noindex={true} />

        {/* Quick Manual Settlement Launcher */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Manual &amp; Offline Settlements</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Record verified bank transfers, cash, or POS payments directly inside a family or partner school workspace with automatic partial-payment tracking and receipt generation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateWorkspace('accounts', { accountsTab: 'families' })}
              className="px-3.5 py-2 rounded-lg bg-[#14284B] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              Settle Family Account
            </button>
            <button
              type="button"
              onClick={() => navigateWorkspace('accounts', { accountsTab: 'schools' })}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
            >
              Settle School Account
            </button>
            <button
              type="button"
              onClick={() => {
                if (formattedTransactions.length > 0) {
                  generatePdfStatement(formattedTransactions, {
                    title: 'Platform Treasury & Monthly Statement'
                  });
                  toast.success(`Generated financial statement PDF (${formattedTransactions.length} transactions)`);
                } else {
                  toast.error('No transactions available to export.');
                }
              }}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={13} /> Export Summary PDF
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">Monthly Financial Breakdown</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Historical monthly gross volume, gateway deductions, faculty disbursements, and net revenue yield.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 text-xs font-mono font-bold">
              12-Month Window
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[900px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3.5 text-left">Month</th>
                  <th className="p-3.5 text-left">Transactions</th>
                  <th className="p-3.5 text-left">Gross Collections</th>
                  <th className="p-3.5 text-left">Gateway Fees</th>
                  <th className="p-3.5 text-left">Tutor Allocations</th>
                  <th className="p-3.5 text-left">Staff Payouts</th>
                  <th className="p-3.5 text-left">Platform Net Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {monthly.length ? (
                  monthly.map((m: any) => (
                    <tr key={m.month} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="p-3.5 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Calendar size={14} className="text-sky-500" />
                        <span>{m.month}</span>
                      </td>
                      <td className="p-3.5 font-mono">{m.transactions} txns</td>
                      <td className="p-3.5 font-mono font-bold text-slate-900 dark:text-white">{money(m.gross)}</td>
                      <td className="p-3.5 font-mono text-slate-600 dark:text-slate-400">{money(m.gatewayFees)}</td>
                      <td className="p-3.5 font-mono text-slate-600 dark:text-slate-400">{money(m.tutorAllocated)}</td>
                      <td className="p-3.5 font-mono text-slate-600 dark:text-slate-400">{money(m.withdrawals)}</td>
                      <td className="p-3.5 font-mono font-black text-emerald-600 dark:text-emerald-400">{money(m.platformRevenue)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-slate-400">No monthly financial records logged yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ACCOUNTS -> Partner School Billings
  if (primaryWorkspace === 'accounts' && accountsSubTab === 'schools') {
    // If a school is selected for full workspace management
    if (selectedSchoolWorkspace) {
      const sch = selectedSchoolWorkspace;
      const schoolDisplayName = sch.name || sch.schoolName || sch.institutionName || sch.contactEmail?.split('@')[0] || sch.email?.split('@')[0] || 'Partner Institution';
      const safeLower = schoolDisplayName.toLowerCase();
      const schoolPrograms = Array.isArray(sch.programs) ? sch.programs : [];
      
      // Calculate Faculty Payouts for this school's programs
      let totalFacultyPayout = 0;
      schoolPrograms.forEach((p: any) => {
        if (Array.isArray(p.tutorAssignments) && p.tutorAssignments.length > 0) {
          p.tutorAssignments.forEach((ta: any) => {
            totalFacultyPayout += Number(ta.payoutRate || 0);
          });
        } else if (p.tutorPayoutRate) {
          totalFacultyPayout += Number(p.tutorPayoutRate || 0);
        }
      });

      const invoicedFee = Number(schoolBillingConfig.baseAmount || sch.billing?.baseAmount || 0);
      const institutionalMargin = invoicedFee - totalFacultyPayout;

      // Filter payments specific to this school
      const schoolPayments = (data.payments || []).filter((p: any) => 
        p.schoolId === sch.id || 
        (p.description && String(p.description).toLowerCase().includes(safeLower)) ||
        (p.payerName && String(p.payerName).toLowerCase().includes(safeLower))
      );

      return (
        <div className="space-y-6">
          <SEO title={`Billing Workspace: ${schoolDisplayName} | Admin`} description="School custom billing, faculty margin allocations, and offline settlements." noindex={true} />

          {/* Top Bar: Back navigation & actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedSchoolWorkspace(null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shadow-xs self-start"
            >
              <ArrowLeft size={16} />
              <span>Back to All Partner Schools</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving === `reminder-${sch.id}`}
                onClick={() => void sendSchoolReminder(sch)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-slate-900 dark:bg-slate-800 hover:bg-black dark:hover:bg-slate-700 text-white text-xs font-bold transition-all shadow-xs"
              >
                {saving === `reminder-${sch.id}` ? <Loader2 className="animate-spin" size={14} /> : <Send size={14} />}
                <span>Send Payment Notice</span>
              </button>
            </div>
          </div>

          {/* School Banner Card */}
          <div className="p-6 md:p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-600 dark:text-sky-400 flex items-center justify-center font-black text-xl shadow-xs">
                <Building2 size={28} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white">
                    {sch.name}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400">
                    {sch.status || 'Active Partner'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span>Code: <strong className="font-mono text-slate-700 dark:text-slate-300">{sch.code || sch.id}</strong></span>
                  {sch.contactEmail && <span>• Email: {sch.contactEmail}</span>}
                  {sch.contactPhone && <span>• Phone: {sch.contactPhone}</span>}
                  <span>• Active Tracks: <strong className="text-slate-700 dark:text-slate-300">{schoolPrograms.length}</strong></span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-right min-w-[150px]">
                <div className="text-[10px] uppercase font-bold text-slate-400">Current Invoiced Fee</div>
                <div className="text-lg font-black font-mono text-slate-900 dark:text-white mt-0.5">
                  {formatNaira(invoicedFee)}
                </div>
                <div className="text-[10px] text-slate-500 capitalize">{schoolBillingConfig.cycle} • {schoolBillingConfig.mode.replace('_', ' ')}</div>
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <button
              type="button"
              onClick={() => setActiveSchoolTab('config')}
              className={`px-4 py-2 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
                activeSchoolTab === 'config'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Sliders size={14} />
              <span>Billing &amp; Custom Fees</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSchoolTab('margin')}
              className={`px-4 py-2 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
                activeSchoolTab === 'margin'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <TrendingUp size={14} />
              <span>Programmes &amp; Faculty Margin</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSchoolTab('record_payment')}
              className={`px-4 py-2 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
                activeSchoolTab === 'record_payment'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Plus size={14} />
              <span>Record Bank Settlement</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSchoolTab('invoices')}
              className={`px-4 py-2 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
                activeSchoolTab === 'invoices'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <FileText size={14} />
              <span>Payment History &amp; Receipts ({schoolPayments.length})</span>
            </button>
          </div>

          {/* TAB 1: Billing & Custom Fees Configuration */}
          {activeSchoolTab === 'config' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Sliders size={18} className="text-sky-500" />
                  <span>school fee &amp; Billing Cycle Settings</span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Configure custom contract base fees, billing cadence, payment options, and termly discounts for {sch.name}.
                </p>
              </div>

              <form onSubmit={saveSchoolFullBilling} className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Base Invoiced Fee (₦ NGN) <span className="text-brand-red">*</span>
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      step={5000}
                      value={schoolBillingConfig.baseAmount}
                      onChange={e => setSchoolBillingConfig({ ...schoolBillingConfig, baseAmount: Number(e.target.value) })}
                      className={inputClass}
                    />
                    <p className="text-[10px] text-slate-400 mt-1">Contract base amount per billing cycle</p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Billing Cycle Frequency
                    </label>
                    <select
                      value={schoolBillingConfig.cycle}
                      onChange={e => setSchoolBillingConfig({ ...schoolBillingConfig, cycle: e.target.value })}
                      className={inputClass}
                    >
                      <option value="termly">Termly (12 Weeks Academic Cycle)</option>
                      <option value="monthly">Monthly (4 Weeks Cycle)</option>
                    </select>
                    <p className="text-[10px] text-slate-400 mt-1">Recurrence frequency for invoicing</p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Default Payment Mode
                    </label>
                    <select
                      value={schoolBillingConfig.mode}
                      onChange={e => setSchoolBillingConfig({ ...schoolBillingConfig, mode: e.target.value })}
                      className={inputClass}
                    >
                      <option value="advance_termly">Advance Termly (Beginning of Term)</option>
                      <option value="advance_monthly">Advance Monthly (Beginning of Month)</option>
                      <option value="post_termly">Post Termly (End of Term)</option>
                      <option value="post_monthly">Post Monthly (End of Month)</option>
                    </select>
                    <p className="text-[10px] text-slate-400 mt-1">Default payment timing structure</p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Next Billing Due Date
                    </label>
                    <input
                      type="date"
                      value={schoolBillingConfig.nextDueDate}
                      onChange={e => setSchoolBillingConfig({ ...schoolBillingConfig, nextDueDate: e.target.value })}
                      className={inputClass}
                    />
                    <p className="text-[10px] text-slate-400 mt-1">Date when the next invoice must be settled</p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Institutional Discount (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={schoolBillingConfig.discountPercent}
                      onChange={e => setSchoolBillingConfig({ ...schoolBillingConfig, discountPercent: Number(e.target.value) })}
                      className={inputClass}
                    />
                    <p className="text-[10px] text-slate-400 mt-1">Special concession or multi-campus discount</p>
                  </div>
                </div>

                {/* Allowed Payment Modes Selection */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="block text-[11px] font-black uppercase text-slate-600 dark:text-slate-300">
                    Allowed Payment Options for School Administrator
                  </label>
                  <p className="text-xs text-slate-500">
                    Select which payment options are accessible on the School Administrator's portal checkout.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                    {[
                      { key: 'advance_termly', label: 'Advance Termly' },
                      { key: 'advance_monthly', label: 'Advance Monthly' },
                      { key: 'post_termly', label: 'Post Termly' },
                      { key: 'post_monthly', label: 'Post Monthly' }
                    ].map(opt => {
                      const isChecked = schoolBillingConfig.allowedModes.includes(opt.key);
                      return (
                        <label key={opt.key} className="flex items-center gap-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer hover:border-sky-500 transition-colors">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSchoolBillingConfig({
                                  ...schoolBillingConfig,
                                  allowedModes: [...schoolBillingConfig.allowedModes, opt.key]
                                });
                              } else {
                                setSchoolBillingConfig({
                                  ...schoolBillingConfig,
                                  allowedModes: schoolBillingConfig.allowedModes.filter(m => m !== opt.key)
                                });
                              }
                            }}
                            className="rounded text-sky-600 focus:ring-sky-500"
                          />
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Billing Notes & Special Terms */}
                <div>
                  <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                    Contract Terms &amp; Billing Notes
                  </label>
                  <textarea
                    rows={3}
                    value={schoolBillingConfig.notes}
                    onChange={e => setSchoolBillingConfig({ ...schoolBillingConfig, notes: e.target.value })}
                    placeholder="Enter contractual terms, workspace equipment provisioning terms, or renewal conditions..."
                    className={inputClass}
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={saving === 'school-full'}
                    className="min-h-11 px-6 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-black inline-flex items-center gap-2 shadow-md shadow-sky-600/20"
                  >
                    {saving === 'school-full' ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
                    <span>Save Institutional Billing Settings</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 2: Programmes & Faculty Margin Breakdown */}
          {activeSchoolTab === 'margin' && (
            <div className="space-y-6">
              {/* 4 Financial Margin Metric Blocks */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
                    <DollarSign size={16} className="text-slate-500 dark:text-slate-400" />
                    <span>School Invoiced Fee</span>
                  </div>
                  <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-2">
                    {formatNaira(invoicedFee)}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">Configured contract revenue</p>
                </div>

                <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
                    <Users size={16} className="text-slate-500 dark:text-slate-400" />
                    <span>Total Faculty Payout</span>
                  </div>
                  <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-2">
                    {formatNaira(totalFacultyPayout)}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">Assigned tutor compensation</p>
                </div>

                <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
                    <TrendingUp size={16} className="text-emerald-500" />
                    <span>Net Institutional Margin</span>
                  </div>
                  <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-2">
                    {formatNaira(institutionalMargin)}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {invoicedFee > 0 ? `${Math.round((institutionalMargin / invoicedFee) * 100)}% margin surplus` : '0% margin'}
                  </p>
                </div>

                <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
                  <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
                    <School size={16} className="text-brand-red" />
                    <span>Active Technology Tracks</span>
                  </div>
                  <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-2">
                    {schoolPrograms.length}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">Undergoing workspace programmes</p>
                </div>
              </div>

              {/* Active Programmes & Faculty Allocation Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white">
                      Undergoing Programmes &amp; Assigned Instructors
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Review all Technology tracks deployed at {sch.name}, along with the faculty instructors and payout rates allocated.
                    </p>
                  </div>

                  <Link
                    to="/admin/schools"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <span>Manage in School Directory</span>
                    <ExternalLink size={13} />
                  </Link>
                </div>

                {schoolPrograms.length === 0 ? (
                  <div className="p-10 text-center text-slate-400 text-xs">
                    No active programmes currently registered for this school.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[700px]">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                          <th className="py-3 px-3">Programme Track</th>
                          <th className="py-3 px-3">Assigned Faculty Tutors</th>
                          <th className="py-3 px-3">Schedule / Delivery</th>
                          <th className="py-3 px-3 text-right">Faculty Payout</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {schoolPrograms.map((p: any, idx: number) => {
                          const tutorAssignments = Array.isArray(p.tutorAssignments) && p.tutorAssignments.length > 0
                            ? p.tutorAssignments
                            : p.tutorId ? [{ tutorId: p.tutorId, tutorName: p.tutorName || 'Primary Tutor', role: 'Lead Instructor', payoutRate: p.tutorPayoutRate || 0 }] : [];

                          const programPayout = tutorAssignments.reduce((acc: number, item: any) => acc + Number(item.payoutRate || 0), 0);

                          return (
                            <tr key={p.id || idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                              <td className="py-3.5 px-3">
                                <div className="font-bold text-slate-900 dark:text-white">{p.name || 'Technology Programme Track'}</div>
                                <div className="text-[11px] text-slate-400 font-mono">{p.code || `PROG-${idx + 1}`}</div>
                              </td>
                              <td className="py-3.5 px-3">
                                {tutorAssignments.length > 0 ? (
                                  <div className="flex flex-wrap gap-1.5">
                                    {tutorAssignments.map((ta: any, tidx: number) => (
                                      <span key={tidx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 font-bold text-[10px]">
                                        <UserCheck size={10} />
                                        {ta.tutorName}
                                        <span className="text-[9px] text-slate-500 dark:text-slate-400 font-normal">({ta.role || 'Instructor'})</span>
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="italic text-slate-400">No tutors assigned</span>
                                )}
                              </td>
                              <td className="py-3.5 px-3 text-slate-600 dark:text-slate-400 capitalize">
                                {p.schedule || p.mode || 'Weekly Physical workspace'}
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono font-black text-slate-900 dark:text-white">
                                {formatNaira(programPayout)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Record Direct / Offline Settlement */}
          {activeSchoolTab === 'record_payment' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <CreditCard size={18} className="text-emerald-500" />
                  <span>Record Direct Bank Settlement / Offline Payment</span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Log a manual institutional wire transfer, cash settlement, or cheque received from {sch.name}. This will update the school billing status and generate an official receipt.
                </p>
              </div>

              <form onSubmit={handleRecordSchoolOfflinePayment} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Amount Paid (₦ NGN) <span className="text-brand-red">*</span>
                    </label>
                    <input
                      type="number"
                      required
                      min={1000}
                      step={1000}
                      value={offlinePaymentDraft.amount}
                      onChange={e => setOfflinePaymentDraft({ ...offlinePaymentDraft, amount: e.target.value })}
                      className={inputClass}
                      placeholder="Enter amount"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Bank Transfer Reference / Cheque No. <span className="text-brand-red">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={offlinePaymentDraft.reference}
                      onChange={e => setOfflinePaymentDraft({ ...offlinePaymentDraft, reference: e.target.value })}
                      className={inputClass}
                      placeholder="e.g. GTB-NIP-993821039"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Payment Date
                    </label>
                    <input
                      type="date"
                      value={offlinePaymentDraft.date}
                      onChange={e => setOfflinePaymentDraft({ ...offlinePaymentDraft, date: e.target.value })}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Payer / Depositor Name
                    </label>
                    <input
                      type="text"
                      value={offlinePaymentDraft.payerName}
                      onChange={e => setOfflinePaymentDraft({ ...offlinePaymentDraft, payerName: e.target.value })}
                      className={inputClass}
                      placeholder="e.g. St. Gregory College Bursary"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                      Payment Purpose / Description
                    </label>
                    <input
                      type="text"
                      value={offlinePaymentDraft.description}
                      onChange={e => setOfflinePaymentDraft({ ...offlinePaymentDraft, description: e.target.value })}
                      className={inputClass}
                      placeholder="e.g. First Term 2026 Technology & Hardware & Electronics workspace Subscription"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                    Internal Verification Notes
                  </label>
                  <textarea
                    rows={2}
                    value={offlinePaymentDraft.notes}
                    onChange={e => setOfflinePaymentDraft({ ...offlinePaymentDraft, notes: e.target.value })}
                    placeholder="Verified with Zenith Bank statement / Bursar confirmation..."
                    className={inputClass}
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={saving === 'record-offline'}
                    className="min-h-11 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-2 shadow-md shadow-emerald-600/20"
                  >
                    {saving === 'record-offline' ? <Loader2 className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}
                    <span>Record Payment &amp; Issue Receipt</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 4: Invoices & Payment History Ledger */}
          {activeSchoolTab === 'invoices' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Institutional Payments &amp; Invoices Ledger
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Complete verifiable record of all payments, online receipts, and bank settlements logged for {sch.name}.
                  </p>
                </div>
              </div>

              {schoolPayments.length === 0 ? (
                <div className="p-10 text-center text-slate-400 text-xs">
                  No payment records found for {sch.name}. You can record a payment in the "Record Bank Settlement" tab.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[750px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                        <th className="py-3 px-3">Date</th>
                        <th className="py-3 px-3">Reference</th>
                        <th className="py-3 px-3">Description</th>
                        <th className="py-3 px-3">Method</th>
                        <th className="py-3 px-3">Amount</th>
                        <th className="py-3 px-3 text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {schoolPayments.map((p: any) => {
                        const receiptData: TransactionReceiptData = {
                          id: p.id || p.reference || 'TX-INST',
                          transactionNo: p.reference || p.id,
                          reference: p.reference || p.id,
                          type: 'inflow',
                          description: p.description || `Tuition Payment - ${sch.name}`,
                          category: 'school_tuition',
                          amount: Number(p.amount || p.customerTotal || 0),
                          customerTotal: Number(p.amount || p.customerTotal || 0),
                          baseAmount: Number(p.amount || p.baseAmount || 0),
                          status: p.status || 'PAID',
                          paymentMethod: p.method || 'bank_transfer',
                          payerName: p.payerName || sch.name,
                          payerEmail: p.payerEmail || sch.contactEmail,
                          schoolName: sch.name,
                          paidAt: p.paidAt || p.createdAt || new Date().toISOString()
                        };

                        return (
                          <tr key={p.id || p.reference} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                            <td className="py-3.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                              {dateLabel(p.paidAt || p.date || p.createdAt)}
                            </td>
                            <td className="py-3.5 px-3 font-mono text-slate-700 dark:text-slate-300 font-bold">
                              {p.reference || p.id}
                            </td>
                            <td className="py-3.5 px-3 text-slate-800 dark:text-slate-200">
                              <div className="font-bold">{p.description || 'Institutional Tuition'}</div>
                              <div className="text-[10px] text-slate-400">{p.payerName || sch.name}</div>
                            </td>
                            <td className="py-3.5 px-3 uppercase text-[10px] font-black text-slate-500">
                              {p.method || p.channel || 'Bank Transfer'}
                            </td>
                            <td className="py-3.5 px-3 font-mono font-black text-emerald-600 dark:text-emerald-400">
                              {money(p.amount || p.customerTotal)}
                            </td>
                            <td className="py-3.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => generatePdfReceipt(receiptData)}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold transition-colors"
                              >
                                <Download size={12} />
                                <span>PDF Receipt</span>
                              </button>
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
        </div>
      );
    }

    // MAIN PARTNER SCHOOLS LIST (When no school is selected for deep workspace)
    const filteredSchools = schools.filter((sch: any) => {
      const q = String(schoolSearchQuery ?? '').toLowerCase().trim();
      if (!q) return true;
      return (
        String(sch.name ?? '').toLowerCase().includes(q) ||
        String(sch.code ?? '').toLowerCase().includes(q) ||
        String(sch.contactEmail ?? '').toLowerCase().includes(q) ||
        String(sch.email ?? '').toLowerCase().includes(q)
      );
    });

    const totalSchoolInvoicedVolume = schools.reduce((acc: number, sch: any) => {
      return acc + Number(sch.billing?.baseAmount || 0);
    }, 0);

    return (
      <div className="space-y-6">
        <SEO title="Partner School Billings &amp; Custom Fees | Admin" description="Manage school institutional subscriptions, custom fees, and renewal schedules." noindex={true} />
        
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>Partner school custom billing profiles, faculty margin splits, and offline settlements.</span>
          <span>
            Total Partner Schools: <strong className="text-slate-900 dark:text-white">{schools.length}</strong>
          </span>
        </div>

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
              <School size={16} className="text-brand-red" />
              <span>Partner Institutions</span>
            </div>
            <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-2">
              {schools.length}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">Active school subscriptions</p>
          </div>

          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
              <DollarSign size={16} className="text-emerald-500" />
              <span>Institutional Billing Volume</span>
            </div>
            <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-2">
              {formatNaira(totalSchoolInvoicedVolume)}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">Total contracted revenue base</p>
          </div>

          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
              <Layers size={16} className="text-slate-500 dark:text-slate-400" />
              <span>Deployed Technology Tracks</span>
            </div>
            <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-2">
              {schools.reduce((acc: number, s: any) => acc + (s.programs?.length || 0), 0)}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">Active curriculum programmes</p>
          </div>

          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase">
              <CheckCircle2 size={16} className="text-slate-500 dark:text-slate-400" />
              <span>Verified Billing Contracts</span>
            </div>
            <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-2">
              {schools.filter((s: any) => Number(s.billing?.baseAmount) > 0).length}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">Schools with custom fee profile</p>
          </div>
        </div>

        {/* Schools List & Workspace Hub */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">Partner School Custom Billing Management</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Manage partner school custom fees, termly billing schedules, faculty margin allocations, and direct bank settlements.
              </p>
            </div>

            <div className="relative min-w-[240px]">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={schoolSearchQuery}
                onChange={(e) => setSchoolSearchQuery(e.target.value)}
                placeholder="Search school name, code, email..."
                className="w-full pl-9 pr-3.5 py-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[850px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="py-3 px-3">School Name &amp; Code</th>
                  <th className="py-3 px-3">Active Programmes</th>
                  <th className="py-3 px-3">Configured Fee (₦)</th>
                  <th className="py-3 px-3">Cycle &amp; Mode</th>
                  <th className="py-3 px-3">Next Due Date</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredSchools.length > 0 ? (
                  filteredSchools.map(sch => {
                    const progCount = sch.programs?.length || 0;
                    const baseFee = Number(sch.billing?.baseAmount || 0);
                    const cycle = sch.billing?.cycle || 'termly';
                    const mode = sch.billing?.mode || 'advance_termly';
                    const nextDueDate = sch.billing?.nextDueDate;

                    return (
                      <tr key={sch.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-3.5 px-3">
                          <div className="font-bold text-slate-900 dark:text-white">{sch.name}</div>
                          <div className="text-[11px] text-slate-400">{sch.contactEmail || sch.email} {sch.code ? `• ${sch.code}` : ''}</div>
                        </td>
                        <td className="py-3.5 px-3">
                          <span className="px-2.5 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 text-[10px] font-bold uppercase">
                            {progCount} Tracks
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-mono font-black text-slate-900 dark:text-white">
                          {baseFee > 0 ? (
                            formatNaira(baseFee)
                          ) : (
                            <span className="text-slate-400 font-medium italic">Not Configured (₦0)</span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 capitalize text-slate-600 dark:text-slate-400">
                          {cycle} • {mode.replace('_', ' ')}
                        </td>
                        <td className="py-3.5 px-3 text-slate-600 dark:text-slate-400 font-mono">
                          {nextDueDate ? new Date(nextDueDate).toLocaleDateString('en-NG') : '—'}
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openSchoolWorkspace(sch)}
                              className="min-h-8 px-3.5 rounded-xl bg-brand-red hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                            >
                              <Settings size={13} />
                              <span>Manage Billing &amp; Fees</span>
                            </button>
                            <button
                              type="button"
                              disabled={saving === `reminder-${sch.id}`}
                              onClick={() => void sendSchoolReminder(sch)}
                              className="min-h-8 px-3 rounded-xl bg-slate-900 hover:bg-black dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-[11px] font-black inline-flex items-center gap-1 transition-colors"
                            >
                              {saving === `reminder-${sch.id}` ? <Loader2 className="animate-spin" size={13} /> : <Send size={13} />}
                              <span>Send Notice</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-400">
                      No partner schools found matching the search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // TUTOR FINANCE WORKSPACE
  if (primaryWorkspace === 'tutors') {
    const tutorsList = data.staff || [];

    return (
      <div className="space-y-6">
        <SEO title="Tutor Finance & Disbursals | Admin" description="Assign invoices to faculty and manage teaching credits." noindex={true} />
        
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Tutor Finance &amp; Faculty Disbursals</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Programme commissions, school allocations, wallet credits, and payout queue.</p>
          </div>
          
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDefaultAllocTutorId(undefined);
                setDefaultAllocSchoolId(undefined);
                setIsTutorAllocModalOpen(true);
              }}
              className="min-h-9 px-4 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-black dark:hover:bg-slate-700 text-white font-black text-xs inline-flex items-center gap-1.5 transition-all shadow-sm"
            >
              <School size={14} /> Allocate Tutor to Partner School &amp; Fee
            </button>
            <button
              type="button"
              onClick={() => setIsTransferToTutorOpen(true)}
              className="min-h-9 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs inline-flex items-center gap-1.5 transition-all shadow-sm"
            >
              <Send size={14} /> Transfer to Tutor Wallet
            </button>
          </div>
        </div>

        {/* Programme-Based Tutor Assignments, Earnings Summary & Commission Ledger */}
        <AdminProgrammeTutorEarningsPanel
          programmeTutorEarnings={data.programmeTutorEarnings || []}
          programs={data.programs || []}
          staff={tutorsList}
          payments={data.payments || []}
          staffWallets={data.staffWallets || []}
          serverSummary={data.programmeEarningsSummary || null}
          sourceFilter={tutorEarningsSourceFilter}
          onSelectSourceFilter={setTutorEarningsSourceFilter}
          onRefresh={load}
        />

        {/* Faculty Tutors & School Allocation Matrix (School-Based & Direct Compensation) */}
        {tutorEarningsSourceFilter !== 'programme' && (
        <>
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Users size={20} className="text-sky-500" />
                <span>Faculty Tutors &amp; Institutional Allocations</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Assign faculty mentors to specific partner schools, manage customized teaching stipends, and credit their wallets.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400">
              {tutorsList.length} Active Instructors
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[850px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3.5 text-left">Faculty Instructor</th>
                  <th className="p-3.5 text-left">Role / Designation</th>
                  <th className="p-3.5 text-left">Allocated Schools &amp; Tracks</th>
                  <th className="p-3.5 text-left">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {tutorsList.length ? (
                  tutorsList.map((tutor: any) => {
                    // Find all school programs where this tutor is assigned
                    const assignedPrograms: Array<{ schoolName: string; programName: string; payoutRate: number; payoutType: string }> = [];
                    schools.forEach(sch => {
                      if (Array.isArray(sch.programs)) {
                        sch.programs.forEach((prog: any) => {
                          if (prog.tutorId === tutor.id) {
                            assignedPrograms.push({
                              schoolName: sch.name,
                              programName: prog.name,
                              payoutRate: Number(prog.tutorPayoutRate || 0),
                              payoutType: prog.payoutType || 'per_term'
                            });
                          } else if (Array.isArray(prog.tutorAssignments)) {
                            prog.tutorAssignments.forEach((ta: any) => {
                              if (ta.tutorId === tutor.id) {
                                assignedPrograms.push({
                                  schoolName: sch.name,
                                  programName: ta.programName || prog.name,
                                  payoutRate: Number(ta.payoutRate || 0),
                                  payoutType: ta.payoutType || 'per_term'
                                });
                              }
                            });
                          }
                        });
                      }
                    });

                    return (
                      <tr key={tutor.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="p-3.5">
                          <div className="font-bold text-slate-900 dark:text-white">{tutor.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{tutor.email}</div>
                        </td>
                        <td className="p-3.5 capitalize font-semibold text-slate-600 dark:text-slate-300">
                          {tutor.role || 'Faculty Tutor'}
                        </td>
                        <td className="p-3.5">
                          {assignedPrograms.length > 0 ? (
                            <div className="space-y-1">
                              {assignedPrograms.map((ap, i) => (
                                <div key={i} className="flex items-center gap-1.5 text-[11px]">
                                  <span className="font-bold text-slate-800 dark:text-slate-200">{ap.schoolName}:</span>
                                  <span className="text-slate-500">{ap.programName}</span>
                                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                    ({formatCurrency(ap.payoutRate)})
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">No schools assigned yet</span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40">
                            {tutor.accountStatus || 'ACTIVE'}
                          </span>
                        </td>
                        <td className="p-3.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setDefaultAllocTutorId(tutor.id);
                                setIsTutorAllocModalOpen(true);
                              }}
                              className="min-h-8 px-3 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 text-[11px] font-bold inline-flex items-center gap-1 border border-sky-200 dark:border-sky-800"
                            >
                              <School size={12} />
                              <span>Allocate School &amp; Fee</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsTransferToTutorOpen(true)}
                              className="min-h-8 px-3 rounded-xl bg-slate-900 hover:bg-black dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-[11px] font-black inline-flex items-center gap-1"
                            >
                              <Send size={12} />
                              <span>Send Funds</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-400">No active faculty instructors registered.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Invoice Allocation Ledger */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
          <div>
            <h2 className="text-xl font-black text-slate-900 dark:text-white">Tutor Allocation by Invoice</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign verified student enrollments directly to active instructors and automatically credit their wallet balance.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[850px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3.5 text-left">Date</th>
                  <th className="p-3.5 text-left">Reference / Plan</th>
                  <th className="p-3.5 text-left">Student / Institution</th>
                  <th className="p-3.5 text-left">Amount</th>
                  <th className="p-3.5 text-left">Assigned Tutor</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {paid.length ? (
                  paid.map((p: any) => (
                    <tr key={p.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="p-3.5 text-slate-500 whitespace-nowrap font-mono">{dateLabel(p.paidAt)}</td>
                      <td className="p-3.5">
                        <div className="font-bold text-slate-900 dark:text-white">{p.plan || p.paymentPlanName || 'Subscription'}</div>
                        <div className="text-[10px] font-mono text-slate-400">{p.reference || p.id}</div>
                      </td>
                      <td className="p-3.5 text-slate-700 dark:text-slate-300">
                        {p.studentName || p.enrollmentStudentName || p.schoolName || 'Institutional Account'}
                      </td>
                      <td className="p-3.5 font-mono font-bold text-slate-900 dark:text-white">
                        {formatCurrency(p.customerTotal || p.amount || 0)}
                      </td>
                      <td className="p-3.5 font-semibold">
                        {p.programmeTutorEarningsAllocated
                          ? `Programme Split (${Array.isArray(p.programmeTutorEarningIds) ? p.programmeTutorEarningIds.length : 'Auto'})`
                          : p.tutorName || (p.tutorId ? 'Assigned' : 'Unassigned')}
                      </td>
                      <td className="p-3.5 text-right">
                        {p.programmeTutorEarningsAllocated ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 font-bold text-xs">
                            <CheckCircle2 size={14} /> Programme Split Credited
                          </span>
                        ) : p.tutorId ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 font-bold text-xs">
                            <CheckCircle2 size={14} /> Credited
                          </span>
                        ) : (
                          <select 
                            defaultValue="" 
                            disabled={saving === p.id} 
                            onChange={e => void assignTutor(p, e.target.value)} 
                            className="min-h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                          >
                            <option value="">Assign &amp; Credit Tutor</option>
                            {(data.staff || []).map((s: any) => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">No verified payments on file to allocate.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>
        )}
      </div>
    );
  }

  // PRICING & ACCESS -> Plans & Fee Policies
  if (primaryWorkspace === 'pricing' && pricingSubTab === 'policies') {
    return (
      <div className="space-y-6">
        <SEO title="Pricing, Plans & Fee Policies | Admin" description="Platform transaction fees, withdrawal policies and pricing plans." noindex={true} />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Plans &amp; Platform Fee Policies</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Configure gateway pass-through policies, withdrawal service fees, minimum thresholds, and default plans.</p>
          </div>
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Role: <strong className="uppercase text-slate-900 dark:text-white">{role}</strong>
          </span>
        </div>

        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PolicyCard 
              title="Parent Transaction Fee Policy" 
              policy={parentPolicy} 
              setPolicy={setParentPolicy} 
              saving={saving === 'parent'} 
              onSave={() => void saveFee('parent', parentPolicy)} 
            />
            <PolicyCard 
              title="School Transaction Fee Policy" 
              policy={schoolPolicy} 
              setPolicy={setSchoolPolicy} 
              saving={saving === 'school'} 
              onSave={() => void saveFee('school', schoolPolicy)} 
            />
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
            <h2 className="font-black text-base text-slate-900 dark:text-white">Staff Withdrawal Service Fee</h2>
            <p className="text-xs text-slate-500 mt-1">Deducted from tutor gross withdrawal before payout.</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mt-4">
              <input type="number" step="0.01" value={withdrawalPolicy.percentage} onChange={e => setWithdrawalPolicy({ ...withdrawalPolicy, percentage: e.target.value })} placeholder="Percent %" className={inputClass} />
              <input type="number" value={withdrawalPolicy.flat} onChange={e => setWithdrawalPolicy({ ...withdrawalPolicy, flat: e.target.value })} placeholder="Flat fee (₦)" className={inputClass} />
              <input type="number" value={withdrawalPolicy.cap} onChange={e => setWithdrawalPolicy({ ...withdrawalPolicy, cap: e.target.value })} placeholder="Fee Cap (₦)" className={inputClass} />
              <label className="min-h-11 rounded-2xl border border-slate-200 dark:border-slate-800 px-3 flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={withdrawalPolicy.enabled} onChange={e => setWithdrawalPolicy({ ...withdrawalPolicy, enabled: e.target.checked })} />
                Enable Fee
              </label>
            </div>
            <button disabled={saving === 'withdrawal-fee'} onClick={() => void saveWithdrawalFee()} className="min-h-11 mt-4 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white px-5 text-xs font-black inline-flex items-center gap-2">
              <Save size={14} /> {saving === 'withdrawal-fee' ? 'Saving…' : 'Save Withdrawal Fee Policy'}
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
            <h2 className="font-black text-base text-slate-900 dark:text-white">Minimum Staff Wallet Withdrawal Amount</h2>
            <p className="text-xs text-slate-500 mt-1">Enforced threshold when instructors submit payout requests.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4 max-w-md">
              <input type="number" value={minimumWithdrawal} onChange={e => setMinimumWithdrawal(e.target.value)} placeholder="Minimum amount (₦)" className={inputClass} />
              <button disabled={saving === 'minimum'} onClick={() => void saveMinimum()} className="min-h-11 rounded-2xl bg-slate-900 hover:bg-black text-white px-5 text-xs font-black inline-flex items-center justify-center gap-2">
                <Save size={14} /> {saving === 'minimum' ? 'Saving…' : 'Save Minimum Threshold'}
              </button>
            </div>
          </div>

          {/* Standard Plans Editor */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
            <h2 className="font-black text-base text-slate-900 dark:text-white mb-4">Default Standard Plans</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {plans.map(plan => (
                <div key={plan.id} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <h3 className="font-black text-sm">{plan.name}</h3>
                  <div className="text-xs text-slate-500 mt-1">{plan.role} • {plan.durationWeeks} weeks</div>
                  <div className="text-xl font-black font-mono mt-2">{money(plan.baseAmount)}</div>
                  <button type="button" onClick={() => editPlan(plan)} className="min-h-9 mt-3 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-bold">
                    Edit Plan
                  </button>
                </div>
              ))}
            </div>

            {selectedPlan && (
              <div className="mt-6 p-5 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-black uppercase tracking-wider mb-3">Edit Plan: {selectedPlan}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input value={planDraft.name} onChange={e => setPlanDraft({ ...planDraft, name: e.target.value })} placeholder="Plan Name" className={inputClass} />
                  <input type="number" value={planDraft.baseAmount} onChange={e => setPlanDraft({ ...planDraft, baseAmount: e.target.value })} placeholder="Base Amount (₦)" className={inputClass} />
                  <input type="number" value={planDraft.durationWeeks} onChange={e => setPlanDraft({ ...planDraft, durationWeeks: e.target.value })} placeholder="Duration Weeks" className={inputClass} />
                  <input value={planDraft.teachingModes} onChange={e => setPlanDraft({ ...planDraft, teachingModes: e.target.value })} placeholder="Teaching Modes (comma separated)" className={inputClass} />
                </div>
                <div className="flex justify-end gap-2 mt-3">
                  <button type="button" onClick={() => setSelectedPlan('')} className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">Close</button>
                  <button disabled={saving === 'plan'} onClick={() => void savePlan()} className="min-h-10 px-5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-black inline-flex items-center gap-1">
                    <Save size={14} /> {saving === 'plan' ? 'Saving…' : 'Save Plan'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ACCOUNTS -> Families
  if (primaryWorkspace === 'accounts' && accountsSubTab === 'families') {
    const parentEnrollments: UnifiedParentStudent[] = data.enrollments || [];
    const pendingCount = parentEnrollments.filter((e: any) => String(e.status || '').toLowerCase() === 'pending').length;
    const approvedCount = parentEnrollments.filter((e: any) => String(e.status || '').toLowerCase() === 'approved').length;
    
    // Parent payments
    const parentPaymentsList = paid.filter((p: any) => !p.schoolId);
    const totalParentTuition = parentPaymentsList.reduce((acc: number, p: any) => acc + Number(p.customerTotal || p.amount || 0), 0);

    // Group enrollments strictly by parent family account and independent self-registered scholars
    const parentGroups: ParentFamilyGroup[] = [];
    const groupsByEmail = new Map<string, ParentFamilyGroup>();
    const groupsById = new Map<string, ParentFamilyGroup>();
    const groupsByName = new Map<string, ParentFamilyGroup>();

    parentEnrollments.forEach((student: UnifiedParentStudent) => {
      const pId = String(student.parentId || student.parentUid || '').trim();
      const pName = String(student.parentName ?? '').trim();
      const pNameKey = pName.toLowerCase();
      const hasDistinctParent = Boolean(pId || (pNameKey && pNameKey !== 'scholar' && pNameKey !== 'student'));
      const pEmail = hasDistinctParent ? String(student.parentEmail ?? '').trim().toLowerCase() : '';
      const isParentAccount = hasDistinctParent;

      if (isParentAccount) {
        let grp =
          (pId && groupsById.get(pId)) ||
          (pEmail && groupsByEmail.get(pEmail)) ||
          (!pId && !pEmail && pNameKey ? groupsByName.get(pNameKey) : undefined);

        if (!grp) {
          const canonicalKey = pId || pEmail || pNameKey;
          grp = {
            id: `parent-${canonicalKey}`,
            parentId: pId || undefined,
            type: 'parent',
            parentName: pName || (pEmail ? pEmail.split('@')[0] : 'Parent Family Account'),
            parentEmail: String(student.parentEmail ?? ''),
            parentPhone: String(student.parentPhone ?? ''),
            children: [],
            totalBilled: 0
          };
          parentGroups.push(grp);
        }

        if (pId) {
          groupsById.set(pId, grp);
          if (!grp.parentId) grp.parentId = pId;
        }
        if (pEmail) groupsByEmail.set(pEmail, grp);
        if (!pId && !pEmail && pNameKey) groupsByName.set(pNameKey, grp);

        grp.children.push(student);
        // Never include school-sponsored tuition inside the parent's payable total
        if (!student.isSchoolStudent) {
          grp.totalBilled += Number(student.amount || 0);
        }
        if (!grp.parentPhone && student.parentPhone) grp.parentPhone = String(student.parentPhone);
        if (!grp.parentEmail && student.parentEmail) grp.parentEmail = String(student.parentEmail);
        if ((!grp.parentName || grp.parentName === 'Parent' || grp.parentName === 'Parent Family Account') && pName) grp.parentName = pName;
      } else {
        // Approved self-registered independent scholar
        parentGroups.push({
          id: `indiv-${student.id}`,
          type: 'independent_student',
          parentName: String(student.studentName || ''),
          parentEmail: String(student.parentEmail ?? ''),
          parentPhone: String(student.parentPhone ?? ''),
          children: [student],
          totalBilled: student.isSchoolStudent ? 0 : Number(student.amount || 0)
        });
      }
    });

    const filteredParentGroups = parentGroups.filter(g => {
      const q = String(parentSearch ?? '').toLowerCase().trim();
      const matchesQuery = !q ||
        String(g.parentName ?? '').toLowerCase().includes(q) ||
        String(g.parentEmail ?? '').toLowerCase().includes(q) ||
        String(g.parentPhone ?? '').toLowerCase().includes(q) ||
        g.children.some(c => {
          const planStr = Array.isArray(c.plan)
            ? c.plan.map((item: any) => String(item ?? '')).join(', ')
            : String(c.plan ?? '');
          return (
            String(c.studentName ?? '').toLowerCase().includes(q) ||
            planStr.toLowerCase().includes(q) ||
            String(c.schoolName ?? '').toLowerCase().includes(q)
          );
        });
      if (!matchesQuery) return false;
      if (parentStatusFilter === 'ALL') return true;
      return g.children.some(c => String(c.status || '').toUpperCase() === parentStatusFilter);
    });

    return (
      <div className="space-y-5">
        <SEO title="Family Accounts & Parent Billing | Admin" description="Manage parent family accounts, children pathways, agreed fees and manual settlements." noindex={true} />

        {/* Compact Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Family &amp; Scholar Accounts</div>
            <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">{parentGroups.length}</div>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Pending Approvals</div>
            <div className="text-xl font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-1">{pendingCount}</div>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Verified Family Collections</div>
            <div className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">{showBalance ? money(totalParentTuition) : '₦••••••'}</div>
          </div>
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Active Enrolments</div>
            <div className="text-xl font-bold tabular-nums text-[#14284B] dark:text-white mt-1">{approvedCount}</div>
          </div>
        </div>

        {/* Collapsible Family Account Linking & Billing Transfer */}
        {showFamilyLinking && (
          <AdminFamilyLinkingPanel onLinkedChanged={() => void load()} />
        )}

        {/* Families Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                Parent Enrollment &amp; Tuition Billing
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Manage parent family accounts, inspect registered children, assign dynamic program plans, and set custom tuition rates.
              </p>
            </div>

            {/* Search & Filter Controls */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[220px]">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={parentSearch}
                  onChange={(e) => setParentSearch(e.target.value)}
                  placeholder="Search parent name, email, child..."
                  className="w-full pl-9 pr-3.5 py-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <select
                value={parentStatusFilter}
                onChange={(e) => setParentStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-bold text-slate-700 dark:text-slate-300 focus:outline-none"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="PAID">Paid</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[850px] w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                  <th className="p-3.5 text-left">Parent / Scholar Account</th>
                  <th className="p-3.5 text-left">Contact Info</th>
                  <th className="p-3.5 text-left">Enrolled Children</th>
                  <th className="p-3.5 text-left">Total Configured Tuition</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredParentGroups.length ? (
                  filteredParentGroups.map((group) => {
                    const isExpanded = Boolean(expandedParents[group.id]);
                    const isSelfRegistered = group.type === 'independent_student';

                    return (
                      <React.Fragment key={group.id}>
                        <tr 
                          onClick={() => toggleParentExpand(group.id)}
                          className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors ${
                            isExpanded ? 'bg-slate-50/50 dark:bg-slate-800/30' : ''
                          }`}
                        >
                          <td className="p-3.5">
                            <div className="flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 flex items-center justify-center font-bold text-xs shrink-0">
                                {isSelfRegistered ? <User size={14} /> : <Users size={14} />}
                              </div>
                              <div>
                                <div className="font-bold text-slate-900 dark:text-white flex items-center flex-wrap gap-1.5">
                                  <span>{group.parentName}</span>
                                  {isSelfRegistered ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-slate-100 text-slate-700 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 text-[9px] font-semibold uppercase tracking-wide">
                                      Independent Scholar
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 text-[9px] font-semibold uppercase tracking-wide">
                                      Family Account
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="p-3.5 text-slate-600 dark:text-slate-300">
                            <div className="font-mono text-[11px]">{group.parentEmail || 'No email provided'}</div>
                            {group.parentPhone && (
                              <div className="text-[10px] text-slate-400">{group.parentPhone}</div>
                            )}
                          </td>

                          <td className="p-3.5">
                            {isSelfRegistered ? (
                              <span className="px-2.5 py-0.5 rounded-md border border-slate-200 bg-white text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 text-[10px] font-semibold uppercase tracking-wide">
                                Self-Funded
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 text-[10px] font-semibold uppercase tracking-wide">
                                {group.children.length} {group.children.length === 1 ? 'Child' : 'Children'}
                              </span>
                            )}
                          </td>

                          <td className="p-3.5 font-mono font-black text-slate-900 dark:text-white">
                            {group.totalBilled > 0 ? (
                              formatNaira(group.totalBilled)
                            ) : (
                              <span className="text-slate-400 font-medium italic">Unset (₦0)</span>
                            )}
                          </td>

                          <td className="p-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {group.type === 'parent' && group.parentId && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openParentWorkspaceByUid(group.parentId!, group.parentName);
                                  }}
                                  className="min-h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  <span>Open Workspace</span>
                                  <ChevronRight size={13} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleParentExpand(group.id);
                                }}
                                className="min-h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <span>{isExpanded ? 'Hide' : 'Quick View'}</span>
                                {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Expandable Children & Plans Drawer */}
                        {isExpanded && (
                          <tr className="bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800">
                            <td colSpan={5} className="p-4 sm:p-5">
                              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 shadow-inner">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                                  <div className="flex items-center gap-2">
                                    <BookOpen size={16} className="text-brand-red" />
                                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                                      Registered Children &amp; Program Plans for {group.parentName}
                                    </h4>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[11px] text-slate-400">
                                      View paid/unpaid status and choose which programme is School vs Parent.
                                    </span>
                                    {group.type === 'parent' && group.parentId && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBillingDrawerTarget({
                                            accountType: 'PARENT',
                                            accountId: group.parentId!,
                                            parentId: group.parentId!,
                                            accountName: group.parentName,
                                          })
                                        }
                                        className="min-h-8 px-3 rounded-xl bg-[#14284B] hover:bg-slate-800 dark:bg-white dark:text-[#14284B] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                      >
                                        <Sliders size={12} />
                                        <span>Programmes &amp; Payer</span>
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="space-y-3">
                                  {group.children.map((child) => {
                                    const st = String(child.status || 'pending').toUpperCase();
                                    const isApproved = st === 'APPROVED' || st === 'PAID';
                                    const paySt = child.isSchoolStudent
                                      ? 'SCHOOL_BILLED'
                                      : String(child.paymentStatus || (st === 'PAID' ? 'PAID' : 'UNPAID')).toUpperCase();
                                    const isPaid = paySt === 'PAID' || paySt === 'COMPLETED';
                                    const isPartial = paySt === 'PARTIALLY_PAID' || paySt === 'PARTIAL';
                                    const childFee = Number(child.amount || 0);
                                    const resolvedDrawerParentId = String(group.parentId || child.parentId || child.parentUid || '').trim();

                                    return (
                                      <div
                                        key={child.id}
                                        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                                      >
                                        <div className="space-y-1 min-w-[200px]">
                                          <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center flex-wrap gap-2">
                                            <span>{child.studentName}</span>
                                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase inline-flex items-center gap-1 ${
                                              isApproved 
                                                ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400' 
                                                : 'bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400'
                                            }`}>
                                              {isApproved ? <CheckCircle2 size={10} /> : <AlertCircle size={10} />}
                                              {st}
                                            </span>
                                            {child.isSchoolStudent ? (
                                              <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 text-[9px] font-bold uppercase">
                                                School-Sponsored
                                              </span>
                                            ) : (
                                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                                isPaid
                                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                                  : isPartial
                                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                                    : 'bg-red-100 text-[#B91C1C] dark:bg-red-950/50 dark:text-red-300'
                                              }`}>
                                                {isPaid ? 'Paid' : isPartial ? 'Partially Paid' : 'Unpaid'}
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-[11px] text-slate-500">
                                            {child.isSchoolStudent && child.schoolName ? (
                                              <span>{child.schoolName}{child.grade ? ` • Grade/Class: ${child.grade}` : ''}</span>
                                            ) : (
                                              <span>{child.age ? `Age: ${child.age}` : 'Age not provided'} {child.grade ? `• Grade/Class: ${child.grade}` : ''}</span>
                                            )}
                                          </div>
                                        </div>

                                        <div className="space-y-1 min-w-[200px]">
                                          <span className="text-[10px] font-bold text-slate-400 uppercase">
                                            {child.enrolledProgramsSummary && child.enrolledProgramsSummary.length > 1
                                              ? `Assigned Programmes (${child.enrolledProgramsSummary.length})`
                                              : 'Assigned Program'}
                                          </span>
                                          {child.enrolledProgramsSummary && child.enrolledProgramsSummary.length > 1 ? (
                                            <div className="space-y-1">
                                              {child.enrolledProgramsSummary.map((progItem) => (
                                                <div
                                                  key={progItem.programId}
                                                  className="text-xs text-slate-800 dark:text-zinc-100 leading-snug"
                                                >
                                                  <span className="font-semibold">{progItem.programName}</span>
                                                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                                                    {' '}· {formatNaira(progItem.agreedFee)} · {progItem.tutorName}
                                                  </span>
                                                </div>
                                              ))}
                                            </div>
                                          ) : (
                                            <>
                                              <div>
                                                {child.plan ? (
                                                  <span className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 text-xs font-semibold inline-block">
                                                    {String(child.plan)}
                                                  </span>
                                                ) : (
                                                  <span className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 text-xs font-medium inline-block">
                                                    {child.isSchoolStudent ? 'School Programme' : 'No Current Plan'}
                                                  </span>
                                                )}
                                              </div>
                                              <div className="text-[10px] text-slate-400 capitalize">
                                                {child.teachingMode || (child.isSchoolStudent ? 'School Programme' : 'Public Group Class')} • {child.cycle || (child.isSchoolStudent ? 'Termly' : 'Monthly')}
                                              </div>
                                            </>
                                          )}
                                        </div>

                                        <div className="space-y-0.5 min-w-[140px]">
                                          <span className="text-[10px] font-bold text-slate-400 uppercase">
                                            {child.isSchoolStudent ? 'Billing Responsibility' : 'Configured Fee'}
                                          </span>
                                          <div className="font-mono font-black text-sm text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                            {child.isSchoolStudent ? (
                                              <span className="text-slate-600 dark:text-zinc-300 font-sans font-semibold text-xs">
                                                Billed to School (₦0 Parent Due)
                                              </span>
                                            ) : childFee > 0 ? (
                                              <>
                                                <span>{formatNaira(childFee)}</span>
                                                <span className="font-sans text-[10px] font-medium px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
                                                  {child.enrolledProgramsSummary && child.enrolledProgramsSummary.length > 1
                                                    ? `${child.enrolledProgramsSummary.length} programmes`
                                                    : child.feeSource === 'CATALOG_DEFAULT'
                                                      ? 'Original fee'
                                                      : child.isCustomAgreement
                                                        ? 'Custom fee'
                                                        : 'Configured'}
                                                </span>
                                              </>
                                            ) : (
                                              <span className="text-slate-400 font-normal italic text-xs">Fee Not Set (₦0)</span>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-slate-400">
                                            {!child.isSchoolStudent && Number(child.amountPaid || 0) > 0 ? (
                                              <span>Paid: <strong className="text-emerald-600 dark:text-emerald-400">{formatNaira(Number(child.amountPaid || 0))}</strong> • </span>
                                            ) : null}
                                            Faculty: <strong className="text-slate-600 dark:text-slate-300">{child.tutorName || 'Unassigned'}</strong>
                                          </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-200 dark:border-slate-800">
                                          {child.isSchoolStudent ? (
                                            <>
                                              <span
                                                className="min-h-8 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 text-[11px] font-semibold inline-flex items-center gap-1.5"
                                                title="Core tuition is managed under School Billing so it does not transfer to the parent."
                                              >
                                                <Building2 size={12} />
                                                <span>Managed by School</span>
                                              </span>
                                              {resolvedDrawerParentId && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setBillingDrawerTarget({
                                                      accountType: 'PARENT',
                                                      accountId: resolvedDrawerParentId,
                                                      parentId: resolvedDrawerParentId,
                                                      accountName: group.parentName,
                                                    })
                                                  }
                                                  className="min-h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                                >
                                                  <Sliders size={12} />
                                                  <span>Programmes &amp; Payer</span>
                                                </button>
                                              )}
                                            </>
                                          ) : (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setSelectedParentStudent(child);
                                                  setIsParentModalOpen(true);
                                                }}
                                                className="min-h-8 px-3.5 rounded-xl bg-brand-red hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                                              >
                                                <Sliders size={12} />
                                                <span>Set Plan &amp; Billing</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setSelectedParentStudent(child);
                                                  setIsParentModalOpen(true);
                                                }}
                                                className="min-h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                              >
                                                <UserCheck size={12} />
                                                <span>Allocate Tutor</span>
                                              </button>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-slate-400">
                      No parent records or independent scholars found matching the filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // OVERVIEW WORKSPACE (Default)
  const pendingWithdrawalQueue = (withdrawals || []).filter((w: any) =>
    ['PENDING_ADMIN_PAYOUT', 'PROCESSING'].includes(String(w.status || '').toUpperCase())
  );
  const outstandingReceivables = (data.enrollments || []).reduce((sum: number, s: any) => {
    if (s.isSchoolStudent) return sum;
    const billed = Number(s.amount || 0);
    const paidAmt = Number(s.amountPaid || 0);
    const st = String(s.paymentStatus || '').toUpperCase();
    if (st === 'PAID' || st === 'COMPLETED') return sum;
    return sum + Math.max(0, billed - paidAmt);
  }, 0);
  const overdueOrUnpaidAccountsCount = (data.enrollments || []).filter((s: any) => {
    if (s.isSchoolStudent) return false;
    const billed = Number(s.amount || 0);
    const paidAmt = Number(s.amountPaid || 0);
    const st = String(s.paymentStatus || '').toUpperCase();
    return billed > paidAmt && st !== 'PAID' && st !== 'COMPLETED';
  }).length;
  const tutorLiabilities = Math.max(0, tutorAllocated - totalDisbursed);

  return (
    <div className="space-y-6">
      <SEO title="Billing Operations & Treasury | Admin" description="Manage platform treasury, family accounts, partner schools, payment queries, and tutor finance." noindex={true} />

      {/* Subtle Editorial Header Banner (Light & Dark Parity) */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#14284B] text-white">
        <img
          src={billingEditorialBanner}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover opacity-20 dark:hidden pointer-events-none"
        />
        <img
          src={billingObsidianBanner}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover opacity-25 hidden dark:block pointer-events-none"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#14284B]/95 via-[#14284B]/88 to-[#14284B]/75 pointer-events-none" />

        <div className="relative z-10 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                Jaystarbliss Studios Financial Operations
              </p>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white mt-0.5">
                Billing Overview &amp; Treasury Control
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigateWorkspace('accounts', { accountsTab: 'families' })}
                className="px-3.5 py-2 rounded-lg bg-white text-[#14284B] hover:bg-slate-100 text-xs font-bold transition-colors cursor-pointer"
              >
                Manage Families
              </button>
              <button
                type="button"
                onClick={() => navigateWorkspace('reconciliation')}
                className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Live Paystack Reconciliation
              </button>
            </div>
          </div>

          {/* 4 Primary Executive KPI Figures */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 p-4">
              <p className="text-[11px] font-semibold text-slate-300">Total Verified Collections</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-white">
                {showBalance ? formatCurrency(totalInflows) : '₦••••••'}
              </p>
              <p className="text-[11px] text-slate-300 mt-1 tabular-nums">{paid.length} verified records</p>
            </div>
            <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 p-4">
              <p className="text-[11px] font-semibold text-slate-300">Outstanding Receivables</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-white">
                {showBalance ? formatCurrency(outstandingReceivables) : '₦••••••'}
              </p>
              <p className="text-[11px] text-slate-300 mt-1 tabular-nums">{overdueOrUnpaidAccountsCount} open student balances</p>
            </div>
            <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 p-4">
              <p className="text-[11px] font-semibold text-slate-300">Portal-Calculated Balance</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-white">
                {showBalance ? formatCurrency(calculatedAvailableBalance) : '₦••••••'}
              </p>
              <p className="text-[11px] text-slate-300 mt-1">Compare with Live Paystack in Reconciliation</p>
            </div>
            <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 p-4">
              <p className="text-[11px] font-semibold text-slate-300">Tutor Liabilities</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-white">
                {showBalance ? formatCurrency(tutorLiabilities) : '₦••••••'}
              </p>
              <p className="text-[11px] text-slate-300 mt-1 tabular-nums">{pendingWithdrawalQueue.length} pending withdrawal{pendingWithdrawalQueue.length === 1 ? '' : 's'}</p>
            </div>
          </div>
        </div>
      </section>

      {/* Secondary Financial Distinction Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Gateway Fees Processed</p>
            <p className="text-base font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
              {showBalance ? money(totalFees) : '₦••••'}
            </p>
          </div>
          <CreditCard size={16} className="text-slate-400" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Tutor Allocations (Cumulative)</p>
            <p className="text-base font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
              {showBalance ? money(tutorAllocated) : '₦••••'}
            </p>
          </div>
          <Users size={16} className="text-slate-400" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Platform Operational Revenue</p>
            <p className="text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
              {showBalance ? money(platformNet) : '₦••••'}
            </p>
          </div>
          <TrendingUp size={16} className="text-emerald-600 dark:text-emerald-400" />
        </div>
      </div>

      {/* Operational Attention Queue */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Operational Attention Queue</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Items requiring billing review, payout approval, or reconciliation.</p>
          </div>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          <button
            type="button"
            onClick={() => navigateWorkspace('payments', { paymentsTab: 'queries' })}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <MessageSquareWarning size={16} className={openQueriesCount > 0 ? 'text-[#B91C1C]' : 'text-slate-400'} />
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">Open Parent Payment Queries</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Review parent questions on displayed fees before adjusting agreed amounts.</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`px-2 py-0.5 rounded text-xs font-bold tabular-nums ${openQueriesCount > 0 ? 'bg-red-100 dark:bg-red-950/60 text-[#B91C1C] dark:text-red-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                {openQueriesCount}
              </span>
              <ChevronRight size={14} className="text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateWorkspace('accounts', { accountsTab: 'families' })}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <AlertCircle size={16} className={overdueOrUnpaidAccountsCount > 0 ? 'text-amber-600' : 'text-slate-400'} />
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">Unpaid &amp; Partially Paid Student Accounts</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Open any family workspace to configure agreed fees, record manual settlements, or manage access.</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="px-2 py-0.5 rounded text-xs font-bold tabular-nums bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                {overdueOrUnpaidAccountsCount}
              </span>
              <ChevronRight size={14} className="text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateWorkspace('tutors')}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Wallet size={16} className={pendingWithdrawalQueue.length > 0 ? 'text-amber-600' : 'text-slate-400'} />
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">Pending Tutor Withdrawal Requests</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Approve Paystack settlements, mark manual payouts paid, or refund to tutor wallets.</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`px-2 py-0.5 rounded text-xs font-bold tabular-nums ${pendingWithdrawalQueue.length > 0 ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                {pendingWithdrawalQueue.length}
              </span>
              <ChevronRight size={14} className="text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateWorkspace('reconciliation')}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Scale size={16} className="text-[#14284B] dark:text-slate-300" />
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">Paystack Balance &amp; Ledger Reconciliation</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Verify live Paystack balance against portal records and log external payouts.</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] font-semibold text-[#14284B] dark:text-slate-300">Inspect</span>
              <ChevronRight size={14} className="text-slate-400" />
            </div>
          </button>
        </div>
      </section>

      {/* Active Staff Withdrawal Queue (Actionable directly on Overview if non-empty) */}
      {pendingWithdrawalQueue.length > 0 && (
        <section className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Staff Withdrawal Requests Queue ({pendingWithdrawalQueue.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tutor withdrawals reserved from their wallet awaiting Paystack settlement or manual bank disbursement.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 text-[11px] font-bold">
              Action Required
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pendingWithdrawalQueue.map((w: any) => {
              const isBusy = saving === w.id;
              const netAmt = Number(w.netAmount ?? w.amount ?? w.grossAmount ?? 0);
              const grossAmt = Number(w.grossAmount ?? w.amount ?? 0);
              return (
                <div key={w.id} className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 text-xs min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {w.staffName || 'Faculty Staff'}
                      </span>
                      <span className="font-mono tabular-nums font-bold text-[#B91C1C] dark:text-red-400">
                        Net ₦{netAmt.toLocaleString('en-NG')}
                      </span>
                      {grossAmt !== netAmt && (
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          (Gross ₦{grossAmt.toLocaleString('en-NG')})
                        </span>
                      )}
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {String(w.status || '').replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Account: <strong className="text-slate-900 dark:text-white">{w.accountName || 'Verified Account'}</strong>
                      {w.bankName ? ` · ${w.bankName}` : ''}
                      {w.bankAccountNumber ? ` · ${w.bankAccountNumber}` : w.bankLast4 ? ` · ••••${w.bankLast4}` : ''}
                      {' · '}Ref: <span className="font-mono">{w.transferReference || w.id}</span>
                    </p>
                    {w.adminDiagnostic && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        Gateway note: {w.adminDiagnostic}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAdminWithdrawalAction(w.id, 'mark_withdrawal_paid')}
                      className="px-3 py-1.5 rounded-lg bg-[#14284B] hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {isBusy ? 'Saving...' : 'Mark Paid'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAdminWithdrawalAction(w.id, 'retry_paystack_payout')}
                      className="px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      Retry Paystack
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAdminWithdrawalAction(w.id, 'reject_withdrawal')}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      Refund to Wallet
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
  };

  const isParentWorkspaceTarget = Boolean(
    billingDrawerTarget &&
      (billingDrawerTarget.accountType === 'PARENT' || billingDrawerTarget.accountType === 'PARENT_CHILD')
  );

  return (
    <div className="space-y-6">
      {renderWorkspaceNav()}
      {renderViewContent()}

      {/* Parent Tuition & Program Schedule Modal */}
      <ParentTuitionModal
        isOpen={isParentModalOpen}
        onClose={() => {
          setIsParentModalOpen(false);
          setSelectedParentStudent(null);
        }}
        student={selectedParentStudent}
        tutors={data.staff || []}
        onSaved={load}
      />

      {/* Tutor School & Program Allocation Modal */}
      <TutorAllocationModal
        isOpen={isTutorAllocModalOpen}
        onClose={() => {
          setIsTutorAllocModalOpen(false);
          setDefaultAllocTutorId(undefined);
          setDefaultAllocSchoolId(undefined);
        }}
        tutors={data.staff || []}
        schools={schools}
        onSaved={load}
        defaultTutorId={defaultAllocTutorId}
        defaultSchoolId={defaultAllocSchoolId}
      />

      {/* Transfer to Tutor Wallet Modal */}
      <TransferToTutorModal
        isOpen={isTransferToTutorOpen}
        onClose={() => setIsTransferToTutorOpen(false)}
        tutors={data.staff || []}
        availableTreasuryBalance={calculatedAvailableBalance}
        onTransfer={handleTransferToTutor}
      />

      {/* Fintech Treasury Disbursal Modal */}
      <FintechWithdrawalModal
        isOpen={isWithdrawModalOpen}
        onClose={() => setIsWithdrawModalOpen(false)}
        availableBalance={calculatedAvailableBalance}
        initialMode="bank"
        onConfirmWithdrawal={handleTreasuryDisbursal}
      />

      {/* Fintech Treasury Top-Up Modal */}
      <FintechAddMoneyModal
        isOpen={isAddMoneyModalOpen}
        onClose={() => setIsAddMoneyModalOpen(false)}
        userName="Platform Treasury"
        userEmail="admin@jaystarbliss-studios.name.ng"
        onPaystackTopUp={async (amt) => {
          const result = await billingPost<any>('paystack-initialize', {
            role: 'admin',
            planId: 'treasury_topup',
            planName: 'Platform Treasury Funding',
            amount: amt,
            paymentPolicyAccepted: true
          });
          if (result?.authorizationUrl) {
            window.location.assign(result.authorizationUrl);
          } else {
            throw new Error('Paystack checkout URL was not returned by the payment server.');
          }
        }}
      />
      {/* Parent Account Workspace (Full-height 6-section parent billing management) */}
      <ParentAccountWorkspace
        open={isParentWorkspaceTarget}
        target={isParentWorkspaceTarget ? billingDrawerTarget : null}
        onClose={() => setBillingDrawerTarget(null)}
        onRefreshParent={() => {
          void load();
        }}
        onOpenManageRestrictions={() => {
          setBillingDrawerTarget(null);
          navigateWorkspace('pricing', { pricingTab: 'subscriptions' });
        }}
      />

      {/* Non-Parent Account Billing Drawer (Schools / Independent Scholars) */}
      <AdminAccountBillingDrawer
        open={Boolean(billingDrawerTarget) && !isParentWorkspaceTarget}
        target={!isParentWorkspaceTarget ? billingDrawerTarget : null}
        onClose={() => setBillingDrawerTarget(null)}
        onRefreshParent={() => {
          void load();
        }}
      />

      {/* Super-Admin Billing Cycle Alignment Modal */}
      {showAlignCycleModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="align-billing-cycle-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 id="align-billing-cycle-title" className="text-base font-bold text-slate-900 dark:text-white">
                  Align Active Billing Cycle
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Mark all active non-school learners paid with ₦0 owing until the next renewal date.
                </p>
              </div>
              <button
                type="button"
                disabled={aligningCycle}
                onClick={() => setShowAlignCycleModal(false)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
                <p className="font-semibold text-slate-800 dark:text-slate-100">What this updates safely:</p>
                <p>• Sets every active parent-funded &amp; independent learner to Paid (₦0 due) through the selected date.</p>
                <p>• Keeps every learner&apos;s exact agreed programme fee intact so the next payment is due by programme on that date.</p>
                <p>• Lifts any active payment-arrears access locks without deleting or altering payment history or ghost stubs.</p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Next Payment Due Date
                </label>
                <input
                  type="date"
                  value={alignCycleDate}
                  onChange={(e) => setAlignCycleDate(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Audit Note
                </label>
                <input
                  type="text"
                  value={alignCycleReason}
                  onChange={(e) => setAlignCycleReason(e.target.value)}
                  placeholder="Reason for renewal cycle alignment"
                  className={inputClass}
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={aligningCycle}
                onClick={() => setShowAlignCycleModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={aligningCycle || !alignCycleDate}
                onClick={async () => {
                  setAligningCycle(true);
                  try {
                    const res = await billingPost<any>('billing-admin', {
                      action: 'align_active_billing_cycle',
                      nextDueDate: alignCycleDate,
                      reason: alignCycleReason,
                    });
                    const count = Number(res?.updatedStudents || 0);
                    const enrCount = Number(res?.updatedEnrollments || 0);
                    const subCount = Number(res?.updatedSubscriptions || 0);
                    toast.success(
                      `Billing cycle aligned through ${alignCycleDate} (${count} learner records, ${enrCount} enrolments, ${subCount} subscriptions updated).`
                    );
                    setShowAlignCycleModal(false);
                    triggerEntitlementRefresh();
                    void load();
                  } catch (err: any) {
                    toast.error(err?.message || 'Unable to align billing cycle.');
                  } finally {
                    setAligningCycle(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#14284B] hover:bg-slate-800 dark:bg-brand-red dark:hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {aligningCycle ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                <span>{aligningCycle ? 'Aligning…' : 'Confirm Alignment'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const PolicyCard = ({ title, policy, setPolicy, saving, onSave }: { title: string; policy: Policy; setPolicy: (p: Policy) => void; saving: boolean; onSave: () => void }) => (
  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
    <h2 className="font-black text-base text-slate-900 dark:text-white">{title}</h2>
    <p className="text-xs text-slate-500 mt-0.5">Passed through to customer at Paystack checkout.</p>
    <div className="grid grid-cols-2 gap-3 mt-4">
      <input type="number" step="0.01" value={policy.percentage} onChange={e => setPolicy({ ...policy, percentage: e.target.value })} placeholder="Percent %" className={inputClass} />
      <input type="number" value={policy.flat} onChange={e => setPolicy({ ...policy, flat: e.target.value })} placeholder="Flat Fee (₦)" className={inputClass} />
      <input type="number" value={policy.cap} onChange={e => setPolicy({ ...policy, cap: e.target.value })} placeholder="Fee Cap (₦)" className={inputClass} />
      <input type="number" value={policy.waiveFlatBelow || ''} onChange={e => setPolicy({ ...policy, waiveFlatBelow: e.target.value })} placeholder="Waive Below (₦)" className={inputClass} />
    </div>
    <button disabled={saving} type="button" onClick={onSave} className="min-h-11 mt-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-brand-red dark:hover:bg-red-800 text-white px-5 text-xs font-black inline-flex items-center gap-2 shadow-sm cursor-pointer">
      <Save size={14} /> {saving ? 'Saving…' : 'Save Fee Policy'}
    </button>
  </div>
);

export default AdminBilling;
