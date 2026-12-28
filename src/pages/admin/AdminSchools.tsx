import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { 
  collection, getDocs, getDoc, addDoc, deleteDoc, doc, 
  setDoc, query, serverTimestamp, updateDoc, where, limit
} from 'firebase/firestore';
import { sendPasswordResetEmail } from 'firebase/auth';
import { db, auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { type ImpersonationTarget } from '../../utils/impersonation';
import { SchoolSupportAccessModal } from '../../components/admin/SchoolSupportAccessModal';
import { 
  School, BookOpen, Plus, Trash2, ExternalLink, 
  FileText, RefreshCw, Loader2, 
  Key, Copy, 
  X, Search,
  KeyRound, ArrowLeft,
  CreditCard, Bell, ShieldCheck, Check,
  Users, Code, ChevronRight, ChevronLeft, Edit3, Send, UserCheck, AlertTriangle,
  Calendar, CheckCircle2, History as HistoryIcon, Lock, Unlock,
  RotateCcw, Keyboard, Video, ClipboardCheck, Sliders, Archive
} from 'lucide-react';
import { formatNaira, billingPost } from '../../lib/billing';
import { invalidatePortalCacheByTag } from '../../lib/portalDataCache';
import { CANONICAL_CLASSES, formatNormalizedClassDisplay, normalizeClassName } from '../../lib/classes';
import {
  ApplyRestrictionModal,
  UnlockRestrictionsModal,
} from '../../components/admin/AdminRestrictionModals';
import {
  computeComplimentaryOfferEndDate,
  evaluateComplimentaryOfferStatus,
  getLagosCalendarDateKey,
  type ComplimentaryOfferConfig,
  type ProgramLifecyclePolicy,
  type ProgramRenewalMethod,
} from '../../lib/programHierarchy';
import {
  normalizeSchoolProgrammeRecord,
} from '../../lib/schoolProgrammeEntitlement';
import { SchoolCodingLabAccessPanel } from '../../components/admin/SchoolCodingLabAccessPanel';
import type { SchoolCodingLabAccessOverride } from '../../lib/codingLabAccessOverride';

/**
 * Recursively removes `undefined` properties and array entries before writing to Firestore.
 * Preserves `null`, primitives, `Date`, and Firestore sentinels (`serverTimestamp`, `Timestamp`, etc.).
 */
function sanitizeForFirestore<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeForFirestore(item))
      .filter((item) => item !== undefined) as unknown as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(value as Record<string, any>)) {
    if (val !== undefined) {
      const nextVal = sanitizeForFirestore(val);
      if (nextVal !== undefined) {
        cleaned[key] = nextVal;
      }
    }
  }
  return cleaned as T;
}

export interface AssignedTutorAllocation {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  payoutRate: number; // in NGN
  payoutType: 'per_student' | 'per_term' | 'per_month' | 'fixed_stipend';
  role?: 'lead' | 'co_tutor' | 'assistant' | 'technical_facilitator';
  notes?: string;
}

export interface SchoolProgram {
  id: string;
  name: string;
  description: string;
  level?: string;
  schedule?: string;
  status: 'ACTIVE' | 'UPCOMING' | 'COMPLETED' | 'PAUSED' | 'HISTORICAL';
  startDate?: string;
  endDate?: string;
  durationMode?: 'fixed_dates' | 'admin_controlled';
  completedAt?: string;
  isHistorical?: boolean;
  notes?: string;
  assignedTutors?: AssignedTutorAllocation[];
  
  // Independent Multi-Model Program Billing Configuration
  billingModel?: 'package' | 'per_head'; // package = fixed fee, per_head = amountPerHead * student count
  baseFee?: number; // package fixed fee (e.g. 180,000 NGN)
  amountPerHead?: number; // per student rate (e.g. 3,500 NGN)
  classRange?: string; // target class range (e.g. "Primary 1 - Primary 6" or "All Cadets")
  studentAdjustment?: number; // student count offset / subtraction (e.g. -2 for withdrawn students)
  billingFrequency?: 'termly' | 'monthly' | 'per_session' | 'annual';
  defaultPaymentMode?: 'advance_termly' | 'advance_monthly' | 'post_termly' | 'post_monthly' | 'bank_transfer' | 'paystack_card';
  nextBillingDueDate?: string;
  billingTermsAndNotes?: string;

  costPerStudent?: number;
  hasEdclub?: boolean;
  hasEdclubCustomized?: boolean;
  hasResources?: boolean;
  hasAssessments?: boolean;
  hasLiveClasses?: boolean;
  hasCodingLab?: boolean;
  hasCodingLabCustomized?: boolean;
  catalogProgramId?: string;
  isGeneralProgram?: boolean;
  sessionsPerWeek?: number;
  sessionDuration?: string;
  seriesName?: string;
  nextProgramTitle?: string;
  stageNumber?: number;
  // Lifecycle, Renewal & Complimentary Offer Fields
  lifecyclePolicy?: ProgramLifecyclePolicy;
  renewalMethod?: ProgramRenewalMethod;
  paymentRequirement?: 'FREE' | 'PAID';
  standardFee?: number;
  complimentaryOffer?: ComplimentaryOfferConfig | null;
  amountPaid?: number;
  remainingBalance?: number;
  paymentStatus?: string;
  paidThrough?: string;
  lastPaidAt?: string;
  lastPaymentReference?: string;
  subscriptionId?: string;
  historicalMilestones?: Array<{
    id: string;
    title: string;
    date: string;
    description?: string;
  }>;
}

export interface SchoolBillingConfig {
  baseAmount: number;
  cycle: 'monthly' | 'termly'; // monthly = 4 weeks, termly = 12 weeks
  allowedModes: ('advance_monthly' | 'advance_termly' | 'post_monthly' | 'post_termly')[];
  mode: 'advance_monthly' | 'advance_termly' | 'post_monthly' | 'post_termly';
  nextDueDate?: string;
  status?: 'ACTIVE' | 'PAID' | 'DUE' | 'OVERDUE' | 'LOCKED';
  manuallyLocked?: boolean;
  manuallyUnlocked?: boolean;
  manualLockReason?: string | null;
  notes?: string;
  lastReminderSentAt?: string;
}

export interface SchoolData {
  id: string;
  name: string;
  schoolCode?: string;
  contactName?: string;
  contactEmail?: string;
  email?: string;
  phone?: string;
  address?: string;
  state?: string;
  notes?: string;
  status?: string;
  accountStatus?: string;
  icon?: string;
  studentCount?: number;
  programs?: SchoolProgram[];
  assignedTutors?: AssignedTutorAllocation[];
  billing?: SchoolBillingConfig;
  createdAt?: any;
  updatedAt?: any;
  createdBy?: string;
  createdByEmail?: string;
  adminUid?: string;
  codingLabAccessOverride?: SchoolCodingLabAccessOverride | null;
}

interface ExamPasscode {
  id: string;
  schoolId: string;
  schoolName?: string;
  examTitle: string;
  subject?: string;
  classLevel?: string;
  passcode: string;
  isActive: boolean;
  validUntil?: string;
  invigilatorName?: string;
  allocatedCadetsCount?: number;
  createdAt?: any;
}

interface SchoolResource {
  id: string;
  schoolId: string;
  title: string;
  url: string;
  category?: string;
  description?: string;
  createdAt?: any;
}

interface CadetRecord {
  id: string;
  fullName?: string;
  studentName?: string;
  username?: string;
  email?: string;
  class?: string;
  grade?: string;
  status?: string;
  schoolId?: string;
}

const DEFAULT_PROGRAMS: SchoolProgram[] = [];

const DEFAULT_SCHOOLS: SchoolData[] = [];

const inputClass = 'w-full px-3.5 py-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-red focus:border-brand-red transition-all';
const labelClass = 'block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5';

const redactDiagnosticObject = (value: unknown, depth = 0): unknown => {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => redactDiagnosticObject(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(secret|token|password|hash|apikey|privatekey|credential)/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactDiagnosticObject(v, depth + 1);
      }
    }
    return out;
  }
  return value;
};

const AdminSchools: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkSchoolId = searchParams.get('schoolId');
  const { toast } = useToast();
  const isSuperAdmin =
    ['super_admin', 'superadmin'].includes(String(sessionStorage.getItem('userRole') || '').toLowerCase()) ||
    String(auth.currentUser?.email || sessionStorage.getItem('userEmail') || '').toLowerCase() === 'johnrufai242@gmail.com';
  
  // State
  const [schools, setSchools] = useState<SchoolData[]>(DEFAULT_SCHOOLS);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);
  const [activeSchoolTab, setActiveSchoolTab] = useState<'profile' | 'programs' | 'tutors' | 'billing' | 'passcodes' | 'resources' | 'cadets'>('profile');
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState(false);
  const [archivingSchool, setArchivingSchool] = useState(false);

  // Canonical School 360 deep-link support (/admin/schools?schoolId=...)
  useEffect(() => {
    if (!deepLinkSchoolId || schools.length === 0) return;
    const match = schools.find(
      (s) =>
        s.id === deepLinkSchoolId ||
        String(s.schoolCode || '').toLowerCase() === deepLinkSchoolId.toLowerCase()
    );
    if (match) {
      setSelectedSchoolId(match.id);
    }
  }, [deepLinkSchoolId, schools]);

  // Sub-stores for selected school
  const [passcodes, setPasscodes] = useState<ExamPasscode[]>([]);
  const [resources, setResources] = useState<SchoolResource[]>([]);
  const [cadets, setCadets] = useState<CadetRecord[]>([]);
  const [payments, setPayments] = useState<any[]>([]);

  // Modals & Forms
  const [showOnboardModal, setShowOnboardModal] = useState(false);
  const [onboardingSaving, setOnboardingSaving] = useState(false);
  const [onboardForm, setOnboardForm] = useState({
    name: '',
    schoolCode: '',
    contactName: '',
    contactEmail: '',
    phone: '',
    state: 'Lagos',
    address: '',
    initialFee: '',
    cycle: 'termly' as 'monthly' | 'termly',
    mode: 'advance_termly' as any,
    initialProgramName: '',
    initialProgramDesc: ''
  });

  // Selected school edit forms
  const [profileForm, setProfileForm] = useState<Partial<SchoolData>>({});
  const [billingForm, setBillingForm] = useState<SchoolBillingConfig>({
    baseAmount: 0,
    cycle: 'termly',
    allowedModes: ['advance_termly', 'advance_monthly', 'post_monthly', 'post_termly'],
    mode: 'advance_termly',
    nextDueDate: '',
    status: 'ACTIVE',
    notes: ''
  });
  const [programsList, setProgramsList] = useState<SchoolProgram[]>([]);
  const [editingProgram, setEditingProgram] = useState<SchoolProgram | null>(null);
  const [isNewProgram, setIsNewProgram] = useState(false);
  const [programEditorTab, setProgramEditorTab] = useState<'basics' | 'schedule' | 'billing' | 'access'>('basics');
  const [showAdvancedProgramMeta, setShowAdvancedProgramMeta] = useState(false);
  const [completionRevertedNotice, setCompletionRevertedNotice] = useState(false);
  const [declareCompleteTarget, setDeclareCompleteTarget] = useState<SchoolProgram | null>(null);
  const [declareCompleteDate, setDeclareCompleteDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [staffList, setStaffList] = useState<{ id: string; name: string; email: string; role?: string }[]>([]);
  const [catalogPrograms, setCatalogPrograms] = useState<{
    id: string;
    name: string;
    description: string;
    level?: string;
    hasCodingLab?: boolean;
    hasEdclub?: boolean;
    hasResources?: boolean;
    hasAssessments?: boolean;
    hasLiveClasses?: boolean;
  }[]>([]);

  // New Passcode Form
  const [passcodeForm, setPasscodeForm] = useState({
    examTitle: '',
    subject: '',
    classLevel: '',
    passcode: '',
    invigilatorName: '',
    validUntil: ''
  });
  const [showPasscodeModal, setShowPasscodeModal] = useState(false);
  const [supportAccessTarget, setSupportAccessTarget] = useState<ImpersonationTarget | null>(null);
  const [issuingTempPassword, setIssuingTempPassword] = useState(false);
  const [issuedTempCredential, setIssuedTempCredential] = useState<{
    schoolName: string;
    email: string;
    temporaryPassword: string;
    expiresAt: string;
  } | null>(null);

  // New Resource Form
  const [resourceForm, setResourceForm] = useState({
    title: '',
    url: '',
    category: 'Curriculum & workspace Manual',
    description: ''
  });
  const [showResourceModal, setShowResourceModal] = useState(false);

  const [savingAction, setSavingAction] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);
  const [showSchoolLockModal, setShowSchoolLockModal] = useState(false);
  const [showSchoolUnlockModal, setShowSchoolUnlockModal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showDeleteSchoolModal, setShowDeleteSchoolModal] = useState(false);
  const [deleteConfirmationInput, setDeleteConfirmationInput] = useState('');
  const [deletingSchool, setDeletingSchool] = useState(false);

  // Load all schools and faculty/catalog
  const loadSchools = useCallback(async () => {
    setLoading(true);
    try {
      const [snap, usersSnap, progsSnap] = await Promise.all([
        getDocs(query(collection(db, 'schools'), limit(300))),
        getDocs(
          query(
            collection(db, 'users'),
            where('role', 'in', ['tutor', 'TUTOR', 'staff', 'STAFF', 'instructor', 'INSTRUCTOR', 'faculty', 'FACULTY']),
            limit(200)
          )
        ).catch(() => null),
        getDocs(query(collection(db, 'programs'), limit(250))).catch(() => null)
      ]);

      if (usersSnap && !usersSnap.empty) {
        const staffUsers: { id: string; name: string; email: string; role?: string }[] = [];
        usersSnap.docs.forEach(d => {
          const u = d.data();
          const r = String(u.role || '').toLowerCase();
          if (['tutor', 'staff', 'instructor', 'faculty'].includes(r)) {
            staffUsers.push({
              id: d.id,
              name: u.name || u.displayName || u.fullName || u.email || 'Faculty Instructor',
              email: u.email || '',
              role: r
            });
          }
        });
        if (staffUsers.length > 0) setStaffList(staffUsers);
      }

      if (progsSnap && !progsSnap.empty) {
        const catProgs = progsSnap.docs.map(d => {
          const p = d.data();
          return {
            id: d.id,
            name: p.title || p.name || 'Technology Programme',
            description: p.shortDescription || p.description || '',
            level: p.targetAudience || p.level || p.grade || 'All Grades',
            hasCodingLab: p.hasCodingLab === true,
            hasEdclub: p.hasEdclub === true,
            hasResources: p.hasResources !== false,
            hasAssessments: p.hasAssessments !== false,
            hasLiveClasses: p.hasLiveClasses !== false,
          };
        });
        setCatalogPrograms(catProgs);
      } else {
        setCatalogPrograms([]);
      }

      if (!snap.empty) {
        const firestoreSchools = snap.docs.map(d => ({
          id: d.id,
          programs: [],
          ...(d.data() as Omit<SchoolData, 'id'>)
        }));
        setSchools(firestoreSchools);
      } else {
        setSchools([]);
      }
    } catch (err) {
      console.warn('Unable to load schools from firestore:', err);
      setSchools([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSchools();
  }, [loadSchools]);

  // Selected school object
  const selectedSchool = useMemo(() => {
    if (!selectedSchoolId) return null;
    return schools.find(s => s.id === selectedSchoolId) || null;
  }, [selectedSchoolId, schools]);

  // Load school specific data when a school is opened
  useEffect(() => {
    if (!selectedSchool) return;

    // Populate local edit forms
    setProfileForm({
      name: selectedSchool.name || '',
      schoolCode: selectedSchool.schoolCode || '',
      contactName: selectedSchool.contactName || '',
      contactEmail: selectedSchool.contactEmail || selectedSchool.email || '',
      phone: selectedSchool.phone || '',
      state: selectedSchool.state || 'Lagos',
      address: selectedSchool.address || '',
      status: selectedSchool.status || 'ACTIVE',
      notes: selectedSchool.notes || ''
    });

    setBillingForm({
      baseAmount: selectedSchool.billing?.baseAmount ?? 0,
      cycle: selectedSchool.billing?.cycle || 'termly',
      allowedModes: selectedSchool.billing?.allowedModes || ['advance_termly', 'advance_monthly', 'post_monthly', 'post_termly'],
      mode: selectedSchool.billing?.mode || 'advance_termly',
      nextDueDate: selectedSchool.billing?.nextDueDate || '',
      status: selectedSchool.billing?.status || 'ACTIVE',
      notes: selectedSchool.billing?.notes || '',
      lastReminderSentAt: selectedSchool.billing?.lastReminderSentAt || ''
    });

    setProgramsList(Array.isArray(selectedSchool.programs) ? selectedSchool.programs : []);

    // Fetch related records: passcodes, resources, cadets, payments
    const fetchSchoolDetails = async () => {
      try {
        const emptySnap = { docs: [] as any[] };
        const [passSnap, resSnap, studSnap, indivSnap, paySnap] = await Promise.all([
          getDocs(query(collection(db, 'schoolPasscodes'), where('schoolId', '==', selectedSchool.id))).catch(() => emptySnap),
          getDocs(query(collection(db, 'schoolLinks'), where('schoolId', '==', selectedSchool.id))).catch(() => emptySnap),
          getDocs(query(collection(db, 'students'), where('schoolId', '==', selectedSchool.id))).catch(() => emptySnap),
          getDocs(query(collection(db, 'individualStudents'), where('schoolId', '==', selectedSchool.id))).catch(() => emptySnap),
          getDocs(query(collection(db, 'payments'), where('schoolId', '==', selectedSchool.id))).catch(() => emptySnap)
        ]);

        setPasscodes(passSnap.docs.map(d => ({ id: d.id, ...d.data() } as ExamPasscode)));
        setResources(resSnap.docs.map(d => ({ id: d.id, ...d.data() } as SchoolResource)));
        
        const cadetMap = new Map<string, CadetRecord>();
        studSnap.docs.forEach(d => cadetMap.set(d.id, { id: d.id, ...d.data() } as CadetRecord));
        indivSnap.docs.forEach(d => {
          if (!cadetMap.has(d.id)) {
            cadetMap.set(d.id, { id: d.id, ...d.data() } as CadetRecord);
          }
        });
        setCadets(Array.from(cadetMap.values()));
        setPayments(paySnap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (err) {
        console.warn('Error fetching school sub-records:', err);
      }
    };

    void fetchSchoolDetails();
  }, [selectedSchool]);

  // Copy helper
  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Filtered Schools list
  const filteredSchools = useMemo(() => {
    return schools.filter(s => {
      const q = search.toLowerCase();
      return (
        s.name?.toLowerCase().includes(q) ||
        s.schoolCode?.toLowerCase().includes(q) ||
        s.contactEmail?.toLowerCase().includes(q) ||
        s.contactName?.toLowerCase().includes(q) ||
        s.state?.toLowerCase().includes(q)
      );
    });
  }, [schools, search]);

  // Save Profile Changes
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchool) return;
    setSavingAction(true);
    try {
      if (!profileForm.name?.trim() || !profileForm.contactEmail?.trim()) {
        toast.error('School name and administrator email are required.');
        return;
      }

      // Direct Firestore update on school document
      await setDoc(doc(db, 'schools', selectedSchool.id), sanitizeForFirestore({
        ...profileForm,
        name: profileForm.name.trim(),
        contactEmail: profileForm.contactEmail.trim().toLowerCase(),
        updatedAt: serverTimestamp()
      }), { merge: true });

      // Sync to local state
      setSchools(prev => prev.map(s => s.id === selectedSchool.id ? { ...s, ...profileForm } : s));
      toast.success('School profile updated successfully.');
    } catch (err) {
      console.error('Save profile failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to save school profile.');
    } finally {
      setSavingAction(false);
    }
  };

  // Safe primary lifecycle action: Archive or Restore school while preserving all historical student, payment, and assessment records.
  const handleArchiveOrRestoreSchool = async () => {
    if (!selectedSchool) return;
    const isCurrentlyArchived = String(selectedSchool.status || '').toUpperCase() === 'ARCHIVED';
    const nextStatus = isCurrentlyArchived ? 'ACTIVE' : 'ARCHIVED';
    setArchivingSchool(true);
    try {
      await setDoc(
        doc(db, 'schools', selectedSchool.id),
        sanitizeForFirestore({
          status: nextStatus,
          archivedAt: isCurrentlyArchived ? null : serverTimestamp(),
          archivedBy: isCurrentlyArchived ? null : auth.currentUser?.uid || 'admin',
          updatedAt: serverTimestamp(),
        }),
        { merge: true }
      );
      setSchools((prev) =>
        prev.map((s) => (s.id === selectedSchool.id ? { ...s, status: nextStatus } : s))
      );
      setProfileForm((prev) => ({ ...prev, status: nextStatus }));
      toast.success(
        isCurrentlyArchived
          ? `${selectedSchool.name} restored to ACTIVE status.`
          : `${selectedSchool.name} archived. Portal access is suspended while preserving all historical student, assessment, and payment records.`
      );
      setShowDeleteSchoolModal(false);
    } catch (err) {
      console.error('Archive/restore school failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to update school lifecycle status.');
    } finally {
      setArchivingSchool(false);
    }
  };

  // Super-Admin-only permanent deletion: blocks silent destruction when historical student, assessment, or payment records exist.
  const handleDeleteSchool = async () => {
    if (!selectedSchool) return;
    if (!isSuperAdmin) {
      toast.error('Only Super Administrators can permanently remove a school record.');
      return;
    }
    if (deleteConfirmationInput.trim() !== selectedSchool.name.trim()) {
      toast.error('Type the exact school name to confirm deletion.');
      return;
    }

    setDeletingSchool(true);
    try {
      const [studentsSnap, indStudentsSnap, paymentsSnap, examsSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), where('schoolId', '==', selectedSchool.id), limit(1))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'individualStudents'), where('schoolId', '==', selectedSchool.id), limit(1))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'payments'), where('schoolId', '==', selectedSchool.id), limit(1))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'schoolExams'), where('schoolId', '==', selectedSchool.id), limit(1))).catch(() => ({ docs: [] } as any)),
      ]);

      const hasProtectedHistory =
        studentsSnap.docs.length > 0 ||
        indStudentsSnap.docs.length > 0 ||
        paymentsSnap.docs.length > 0 ||
        examsSnap.docs.length > 0;

      if (hasProtectedHistory) {
        toast.error(
          'Permanent deletion blocked because this school has linked historical student, assessment, or payment records. Use Archive School instead to preserve institutional history.'
        );
        return;
      }

      const safeShellCollections = ['schoolPasscodes', 'schoolOnboarding'];
      for (const collectionName of safeShellCollections) {
        const snap = await getDocs(query(collection(db, collectionName), where('schoolId', '==', selectedSchool.id))).catch(() => ({ docs: [] } as any));
        for (const item of snap.docs) await deleteDoc(doc(db, collectionName, item.id));
      }
      await deleteDoc(doc(db, 'schools', selectedSchool.id));

      const deletedName = selectedSchool.name;
      setSchools(prev => prev.filter(s => s.id !== selectedSchool.id));
      setSelectedSchoolId(null);
      setShowDeleteSchoolModal(false);
      setDeleteConfirmationInput('');
      if (searchParams.has('schoolId')) {
        const next = new URLSearchParams(searchParams);
        next.delete('schoolId');
        setSearchParams(next, { replace: true });
      }
      toast.success(`${deletedName} (empty shell record) was permanently removed.`);
    } catch (err) {
      console.error('Delete school failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to delete school.');
    } finally {
      setDeletingSchool(false);
    }
  };

  // Save Billing Changes
  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchool) return;
    setSavingAction(true);
    try {
      const cleanBaseAmount = Number(String(billingForm.baseAmount || 0).replace(/[^0-9.]/g, '')) || 0;
      const updatedBilling = {
        ...billingForm,
        baseAmount: cleanBaseAmount
      };

      // 1. Direct Firestore update on school document
      await setDoc(doc(db, 'schools', selectedSchool.id), sanitizeForFirestore({
        billing: updatedBilling,
        updatedAt: serverTimestamp()
      }), { merge: true });

      // 2. Sync to linked school administrator user record in Firestore
      try {
        const uidsToSync = new Set<string>();
        if (selectedSchool.adminUid) uidsToSync.add(selectedSchool.adminUid);
        if ((selectedSchool as any).firebaseUid) uidsToSync.add((selectedSchool as any).firebaseUid);

        const usersSnap = await getDocs(query(collection(db, 'users'), where('schoolId', '==', selectedSchool.id))).catch(() => ({ docs: [] } as any));
        usersSnap.docs.forEach((uDoc: any) => uidsToSync.add(uDoc.id));

        const schoolEmail = selectedSchool.contactEmail || selectedSchool.email;
        if (schoolEmail) {
          const emailSnap = await getDocs(query(collection(db, 'users'), where('email', '==', schoolEmail))).catch(() => ({ docs: [] } as any));
          emailSnap.docs.forEach((uDoc: any) => uidsToSync.add(uDoc.id));
        }

        for (const uid of uidsToSync) {
          await setDoc(doc(db, 'users', uid), {
            schoolId: selectedSchool.id,
            billing: updatedBilling,
            updatedAt: serverTimestamp()
          }, { merge: true }).catch(() => undefined);
        }
      } catch (uErr) {
        console.warn('School user billing sync notice:', uErr);
      }

      // 3. Billing post helper for backend / notifications
      try {
        await billingPost('billing-admin', {
          action: 'set_school_billing',
          schoolId: selectedSchool.id,
          baseAmount: cleanBaseAmount,
          cycle: billingForm.cycle,
          allowedModes: billingForm.allowedModes,
          mode: billingForm.mode,
          nextDueDate: billingForm.nextDueDate || '',
          status: billingForm.status,
          notes: billingForm.notes || ''
        });
      } catch (postErr) {
        console.debug('Background billing post notice:', postErr);
      }

      setBillingForm(updatedBilling);
      setSchools(prev => prev.map(s => s.id === selectedSchool.id ? { ...s, billing: updatedBilling } : s));
      toast.success(`Institutional billing configuration saved for ${selectedSchool.name}.`);
    } catch (err) {
      console.error('Save billing failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to update billing configuration.');
    } finally {
      setSavingAction(false);
    }
  };

  // Send Payment Reminder
  const handleSendReminder = async () => {
    if (!selectedSchool) return;
    setSendingReminder(true);
    try {
      const res: any = await billingPost('billing-admin', {
        action: 'send_payment_reminder',
        targetType: 'SCHOOL',
        targetId: selectedSchool.id,
        recipientId: selectedSchool.adminUid || selectedSchool.id,
        amount: billingForm.baseAmount,
        nextDueDate: billingForm.nextDueDate,
        title: `Tuition & Workspace Subscription Due - ${selectedSchool.name}`
      });

      if (res?.emailAccepted) {
        const sentAt = res.sentAt || new Date().toISOString();
        setBillingForm(prev => ({ ...prev, lastReminderSentAt: sentAt }));
        setSchools(prev => prev.map(s => s.id === selectedSchool.id ? {
          ...s,
          billing: { ...(s.billing || billingForm), lastReminderSentAt: sentAt }
        } : s));
        toast.success(`Portal notice posted & payment reminder email accepted by Resend for ${selectedSchool.name}.`);
      } else if (res?.portalNotificationSent) {
        toast.info(
          `Portal notice posted for ${selectedSchool.name}, but email was not sent (${res?.emailError || res?.emailStatus || 'verify school email'}).`
        );
      } else {
        toast.error(res?.emailError || `Unable to deliver payment reminder to ${selectedSchool.name}.`);
      }
    } catch (err) {
      console.error('Send reminder failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to dispatch payment reminder.');
    } finally {
      setSendingReminder(false);
    }
  };

  // Open Declare Completed confirmation dialog
  const handleDeclareCompleted = (prog: SchoolProgram) => {
    setDeclareCompleteTarget(prog);
    setDeclareCompleteDate(prog.completedAt || new Date().toISOString().slice(0, 10));
  };

  // Confirm Declare Completed (Moves from active to historical record)
  const handleConfirmDeclareCompleted = async () => {
    if (!declareCompleteTarget) return;
    const dateInput = declareCompleteDate || new Date().toISOString().slice(0, 10);
    const targetName = declareCompleteTarget.name;
    const updated = programsList.map(p => p.id === declareCompleteTarget.id ? {
      ...p,
      status: 'COMPLETED' as const,
      completedAt: dateInput
    } : p);
    setDeclareCompleteTarget(null);
    await handleSavePrograms(updated, `Programme "${targetName}" declared completed and moved to historical records.`);
  };

  // Undeclare Completed (Restore a completed/historical programme back to Active)
  const handleUndeclareCompletedInEditor = async (saveImmediately = false) => {
    if (!editingProgram) return;
    const restored: SchoolProgram = {
      ...editingProgram,
      status: 'ACTIVE',
      isHistorical: false,
      completedAt: '',
    };
    delete restored.completedAt;

    if (saveImmediately && !isNewProgram && editingProgram.id) {
      const updated = programsList.map(p => (p.id === editingProgram.id ? restored : p));
      await handleSavePrograms(updated, `Completion removed — "${editingProgram.name}" is back in Active Programmes.`);
      setCompletionRevertedNotice(false);
      return;
    }

    setEditingProgram(restored);
    setCompletionRevertedNotice(true);
    toast.success('Completion removed. Click "Save Changes" to return this programme to Active Programmes.');
  };

  // Helper to open the editor cleanly at the first tab
  const openProgramEditor = (prog: SchoolProgram, isNew: boolean) => {
    setEditingProgram(prog);
    setIsNewProgram(isNew);
    setProgramEditorTab('basics');
    setCompletionRevertedNotice(false);
    setShowAdvancedProgramMeta(Boolean(prog.seriesName || prog.nextProgramTitle));
  };

  // Open Historical Record Form
  const handleOpenHistoricalRecord = () => {
    openProgramEditor({
      id: `hist-${Date.now()}`,
      name: '',
      description: '',
      level: 'All Classes',
      schedule: 'Completed Cohort',
      status: 'COMPLETED',
      isHistorical: true,
      startDate: '',
      endDate: '',
      completedAt: new Date().toISOString().slice(0, 10),
      durationMode: 'fixed_dates',
      baseFee: 0,
      assignedTutors: [],
      historicalMilestones: []
    }, true);
  };

  // Save Programs List
  const handleSavePrograms = async (updatedPrograms: SchoolProgram[], successMessage?: string) => {
    if (!selectedSchool) return;
    setSavingAction(true);
    try {
      const cleanPrograms = sanitizeForFirestore(updatedPrograms);
      await setDoc(doc(db, 'schools', selectedSchool.id), {
        programs: cleanPrograms,
        updatedAt: serverTimestamp()
      }, { merge: true });

      try {
        await billingPost('billing-admin', {
          action: 'update_school_programs',
          schoolId: selectedSchool.id,
          programs: cleanPrograms
        });
      } catch (postErr) {
        console.debug('Background programs sync notice:', postErr);
      }

      invalidatePortalCacheByTag('school');
      invalidatePortalCacheByTag('dashboard');

      setProgramsList(cleanPrograms);
      setSchools(prev => prev.map(s => s.id === selectedSchool.id ? { ...s, programs: cleanPrograms } : s));
      toast.success(successMessage || 'Programmes list updated.');
      setEditingProgram(null);
      setIsNewProgram(false);
      setCompletionRevertedNotice(false);
    } catch (err) {
      console.error('Save programs failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to update programmes.');
    } finally {
      setSavingAction(false);
    }
  };

  // Add / Edit Program Submit
  const handleProgramSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProgram || !editingProgram.name.trim()) {
      setProgramEditorTab('basics');
      toast.error('Programme title is required.');
      return;
    }
    if (!editingProgram.description?.trim()) {
      setProgramEditorTab('basics');
      toast.error('Please enter a brief programme description.');
      return;
    }

    const resolvedProgramId = editingProgram.id?.trim() || `prog-${Date.now()}`;
    const isPermanentlyFree = editingProgram.paymentRequirement === 'FREE';
    const rawCount = cadets.length;
    const adj = Number(editingProgram.studentAdjustment || 0);
    const billableCount = Math.max(0, rawCount + adj);
    const standardFee = isPermanentlyFree
      ? 0
      : editingProgram.billingModel === 'per_head'
      ? (billableCount > 0 ? billableCount : 1) * Number(editingProgram.amountPerHead || 0)
      : Number(editingProgram.baseFee || 0);

    let normalizedOffer = editingProgram.complimentaryOffer || null;
    if (isPermanentlyFree) {
      normalizedOffer = null;
    } else if (normalizedOffer?.enabled) {
      const startDate = normalizedOffer.startDate || getLagosCalendarDateKey(new Date());
      const durationMonths = Number(normalizedOffer.durationMonths || 3);
      const endDate =
        normalizedOffer.endDate ||
        computeComplimentaryOfferEndDate(startDate, durationMonths, 'MONTHS');
      if (!endDate || endDate < startDate) {
        setProgramEditorTab('billing');
        toast.error('Complimentary offer end date must be on or after the start date.');
        return;
      }
      normalizedOffer = {
        ...normalizedOffer,
        enabled: true,
        offerType: normalizedOffer.offerType || 'TEMPORARY_COMPLIMENTARY',
        startDate,
        endDate,
        durationMonths,
        durationUnit: normalizedOffer.durationUnit || 'MONTHS',
        standardFee: Math.max(standardFee, Number(normalizedOffer.standardFee || 0)),
        complimentaryFee: 0,
        schoolId: selectedSchool?.id || null,
        programId: resolvedProgramId,
        revokedAt: null,
        revokedByUid: null,
        revokeReason: null,
        updatedAt: new Date().toISOString(),
        createdAt: normalizedOffer.createdAt || new Date().toISOString(),
      };
    } else if (normalizedOffer) {
      normalizedOffer = {
        ...normalizedOffer,
        enabled: false,
        programId: resolvedProgramId,
        schoolId: selectedSchool?.id || null,
        updatedAt: new Date().toISOString(),
      };
    }

    const isCompletedStatus = editingProgram.status === 'COMPLETED' || editingProgram.status === 'HISTORICAL';

    const preparedProgram: SchoolProgram = sanitizeForFirestore({
      ...editingProgram,
      id: resolvedProgramId,
      name: editingProgram.name.trim(),
      description: editingProgram.description.trim(),
      isHistorical: isCompletedStatus ? Boolean(editingProgram.isHistorical || editingProgram.status === 'HISTORICAL') : false,
      ...(isCompletedStatus
        ? { completedAt: editingProgram.completedAt || editingProgram.endDate || new Date().toISOString().slice(0, 10) }
        : { completedAt: undefined }),
      lifecyclePolicy: editingProgram.lifecyclePolicy === 'ONE_OFF' ? 'ONE_OFF' : 'RENEWABLE',
      renewalMethod:
        editingProgram.lifecyclePolicy === 'ONE_OFF'
          ? 'MANUAL'
          : editingProgram.renewalMethod === 'AUTOMATIC'
          ? 'AUTOMATIC'
          : 'MANUAL',
      paymentRequirement: isPermanentlyFree ? 'FREE' : 'PAID',
      standardFee,
      complimentaryOffer: normalizedOffer,
    });

    let updated: SchoolProgram[];
    if (isNewProgram) {
      updated = [...programsList, preparedProgram];
    } else {
      updated = programsList.map(p => p.id === editingProgram.id ? preparedProgram : p);
    }

    void handleSavePrograms(
      updated,
      isNewProgram
        ? `Programme "${preparedProgram.name}" deployed successfully.`
        : `Programme "${preparedProgram.name}" updated successfully.`
    );
  };

  // Revoke Active Complimentary Offer for a School Programme
  const handleRevokeComplimentaryOffer = async (prog: SchoolProgram) => {
    if (!selectedSchool) return;
    const reason = window.prompt(
      `Revoke complimentary offer for "${prog.name}"? Standard billing (₦${Number(
        prog.complimentaryOffer?.standardFee || prog.baseFee || 0
      ).toLocaleString()}) will resume immediately.\n\nEnter audit reason:`,
      'Administrative revocation — resume standard billing'
    );
    if (!reason || !reason.trim()) return;

    setSavingAction(true);
    try {
      const res = await billingPost<any>('billing-admin', {
        action: 'revoke_school_programme_complimentary_offer',
        schoolId: selectedSchool.id,
        programId: prog.id,
        reason: reason.trim(),
      });

      const updated = sanitizeForFirestore(programsList.map(p =>
        p.id === prog.id
          ? {
              ...p,
              complimentaryOffer: p.complimentaryOffer
                ? {
                    ...p.complimentaryOffer,
                    enabled: false,
                    revokedAt: new Date().toISOString(),
                    revokeReason: reason.trim(),
                  }
                : null,
            }
          : p
      ));

      if (res?.fallback) {
        await setDoc(
          doc(db, 'schools', selectedSchool.id),
          { programs: updated, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      setProgramsList(updated);
      setSchools(prev =>
        prev.map(s => (s.id === selectedSchool.id ? { ...s, programs: updated } : s))
      );
      if (editingProgram?.id === prog.id) {
        setEditingProgram(prev =>
          prev
            ? {
                ...prev,
                complimentaryOffer: prev.complimentaryOffer
                  ? {
                      ...prev.complimentaryOffer,
                      enabled: false,
                      revokedAt: new Date().toISOString(),
                      revokeReason: reason.trim(),
                    }
                  : null,
              }
            : null
        );
      }
      toast.success(`Complimentary offer revoked for "${prog.name}". Standard billing resumed.`);
    } catch (err) {
      console.error('Revoke complimentary offer failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to revoke complimentary offer.');
    } finally {
      setSavingAction(false);
    }
  };

  // Delete Program
  const handleDeleteProgram = (progId: string) => {
    if (!window.confirm('Are you sure you want to delete this programme? It will be removed from this school.')) {
      return;
    }
    const updated = programsList.filter(p => p.id !== progId);
    void handleSavePrograms(updated);
  };

  // Create Passcode
  const handleCreatePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchool) return;
    if (!passcodeForm.examTitle.trim() || !passcodeForm.passcode.trim()) {
      toast.error('Exam title and passcode are required.');
      return;
    }
    setSavingAction(true);
    try {
      const passcodeData = {
        schoolId: selectedSchool.id,
        schoolName: selectedSchool.name,
        examTitle: passcodeForm.examTitle.trim(),
        subject: passcodeForm.subject.trim(),
        classLevel: passcodeForm.classLevel.trim(),
        passcode: passcodeForm.passcode.trim().toUpperCase(),
        invigilatorName: passcodeForm.invigilatorName.trim(),
        validUntil: passcodeForm.validUntil || '',
        isActive: true,
        createdAt: serverTimestamp()
      };

      const docRef = await addDoc(collection(db, 'schoolPasscodes'), passcodeData);
      setPasscodes(prev => [{ id: docRef.id, ...passcodeData }, ...prev]);
      setShowPasscodeModal(false);
      setPasscodeForm({ examTitle: '', subject: '', classLevel: '', passcode: '', invigilatorName: '', validUntil: '' });
      toast.success('Exam passcode generated.');
    } catch (err) {
      console.error('Create passcode failed:', err);
      toast.error('Unable to generate passcode.');
    } finally {
      setSavingAction(false);
    }
  };

  // Delete Passcode
  const handleDeletePasscode = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'schoolPasscodes', id));
      setPasscodes(prev => prev.filter(p => p.id !== id));
      toast.success('Passcode removed.');
    } catch {
      toast.error('Unable to remove passcode.');
    }
  };

  // Toggle Passcode Status
  const handleTogglePasscode = async (id: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, 'schoolPasscodes', id), { isActive: !currentStatus });
      setPasscodes(prev => prev.map(p => p.id === id ? { ...p, isActive: !currentStatus } : p));
      toast.success(`Passcode ${!currentStatus ? 'activated' : 'deactivated'}.`);
    } catch {
      toast.error('Unable to update passcode status.');
    }
  };

  // Create Resource Link
  const handleCreateResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchool) return;
    if (!resourceForm.title.trim() || !resourceForm.url.trim()) {
      toast.error('Resource title and URL are required.');
      return;
    }
    setSavingAction(true);
    try {
      const resData = {
        schoolId: selectedSchool.id,
        title: resourceForm.title.trim(),
        url: resourceForm.url.trim(),
        category: resourceForm.category.trim(),
        description: resourceForm.description.trim(),
        createdAt: serverTimestamp()
      };

      const docRef = await addDoc(collection(db, 'schoolLinks'), resData);
      setResources(prev => [{ id: docRef.id, ...resData }, ...prev]);
      setShowResourceModal(false);
      setResourceForm({ title: '', url: '', category: 'Curriculum & workspace Manual', description: '' });
      toast.success('Resource link published for school.');
    } catch (err) {
      console.error('Create resource failed:', err);
      toast.error('Unable to add resource.');
    } finally {
      setSavingAction(false);
    }
  };

  // Delete Resource
  const handleDeleteResource = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'schoolLinks', id));
      setResources(prev => prev.filter(r => r.id !== id));
      toast.success('Resource removed.');
    } catch {
      toast.error('Unable to delete resource.');
    }
  };

  // Send Password Reset Link
  const handleSendPasswordReset = async (email: string) => {
    if (!email) {
      toast.error('No contact email configured for this school.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    try {
      // 1. Try sending branded email via Resend
      const res = await fetch('/.netlify/functions/auth-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail })
      });
      if (res.ok) {
        toast.success(`Password reset link dispatched to ${cleanEmail} via Resend.`);
        return;
      }
    } catch {
      // Fallback
    }

    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      toast.success(`Password reset email sent to ${cleanEmail}`);
    } catch (err: any) {
      console.error('Password reset failed:', err);
      toast.error(err?.message || 'Unable to send password reset email.');
    }
  };

  // Issue a unique expiring 72h single-use temporary password for a school admin
  const handleIssueTempPassword = async (school: SchoolData) => {
    const candidateEmail = (
      school.contactEmail ||
      school.email ||
      (selectedSchool?.id === school.id ? profileForm.contactEmail : '') ||
      `${school.id.toLowerCase().replace(/[^a-z0-9]/g, '')}@jaystarblissstudios.com`
    )
      .trim()
      .toLowerCase();

    setIssuingTempPassword(true);
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      let issuedPassword = '';
      let issuedExpiresAt = '';

      if (token) {
        try {
          const res = await fetch('/.netlify/functions/admin-school-temp-password', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              schoolId: school.id,
              schoolName: school.name,
              adminEmail: candidateEmail,
              email: candidateEmail,
              contactName: school.contactName || 'School Administrator',
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.temporaryPassword && !data?.fallback) {
            issuedPassword = String(data.temporaryPassword);
            issuedExpiresAt = String(
              data.expiresAt ||
                data.tempPasswordExpiresAt ||
                new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()
            );
          }
        } catch {
          // Proceed to client-side cryptographic fallback below
        }
      }

      if (!issuedPassword) {
        // Generate cryptographically unique temporary password & store only its SHA-256 hash in Firestore
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
        const randomBytes = new Uint8Array(10);
        if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
          window.crypto.getRandomValues(randomBytes);
        } else {
          for (let i = 0; i < randomBytes.length; i++) {
            randomBytes[i] = Math.floor(Math.random() * 256);
          }
        }
        let tokenPart = '';
        for (let i = 0; i < randomBytes.length; i++) {
          tokenPart += alphabet[randomBytes[i] % alphabet.length];
        }
        issuedPassword = `JdH-${tokenPart}-26!`;
        const expiresDate = new Date(Date.now() + 72 * 60 * 60 * 1000);
        issuedExpiresAt = expiresDate.toISOString();
        const issuedAtIso = new Date().toISOString();

        // Compute SHA-256 hash
        let tempPasswordHash = '';
        if (typeof window !== 'undefined' && window.crypto?.subtle) {
          const encoded = new TextEncoder().encode(issuedPassword);
          const digest = await window.crypto.subtle.digest('SHA-256', encoded);
          tempPasswordHash = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
        }

        const credentialMeta = {
          contactEmail: candidateEmail,
          tempPasswordHash,
          forcePasswordReset: true,
          tempPasswordSingleUse: true,
          tempPasswordIssuedAt: issuedAtIso,
          tempPasswordExpiresAt: issuedExpiresAt,
          tempPasswordIssuedBy: auth.currentUser?.uid || 'super_admin',
          updatedAt: serverTimestamp(),
        };

        await setDoc(doc(db, 'schools', school.id), credentialMeta, { merge: true });
        await setDoc(
          doc(db, 'invites', candidateEmail),
          {
            email: candidateEmail,
            name: school.contactName || `${school.name} Administrator`,
            role: 'SCHOOL',
            schoolId: school.id,
            schoolName: school.name,
            schoolCode: school.schoolCode || school.id.toUpperCase(),
            status: 'ACTIVE',
            ...credentialMeta,
          },
          { merge: true }
        ).catch(() => undefined);

        // Also update any existing users document linked to this school or email
        const existingUsersSnap = await getDocs(
          query(collection(db, 'users'), where('email', '==', candidateEmail))
        ).catch(() => null);
        if (existingUsersSnap && !existingUsersSnap.empty) {
          await Promise.all(
            existingUsersSnap.docs.map((uDoc) =>
              setDoc(
                doc(db, 'users', uDoc.id),
                {
                  role: 'SCHOOL',
                  schoolId: school.id,
                  schoolName: school.name,
                  accountStatus: 'ACTIVE',
                  ...credentialMeta,
                },
                { merge: true }
              ).catch(() => undefined)
            )
          );
        }

        await addDoc(collection(db, 'adminAuditLogs'), {
          action: 'SCHOOL_ADMIN_TEMP_PASSWORD_ISSUED',
          actorUid: auth.currentUser?.uid || 'super_admin',
          actorEmail: auth.currentUser?.email || '',
          actorRole: 'SUPER_ADMIN',
          targetEmail: candidateEmail,
          schoolId: school.id,
          schoolName: school.name,
          reason: 'Administrator-initiated credential issuance',
          expiresAt: issuedExpiresAt,
          timestamp: serverTimestamp(),
        }).catch(() => undefined);
      }

      if (!school.contactEmail && candidateEmail) {
        setSchools((prev) =>
          prev.map((s) => (s.id === school.id ? { ...s, contactEmail: candidateEmail } : s))
        );
        if (selectedSchool?.id === school.id) {
          setProfileForm((p) => ({ ...p, contactEmail: p.contactEmail || candidateEmail }));
        }
      }

      setIssuedTempCredential({
        schoolName: school.name,
        email: candidateEmail,
        temporaryPassword: issuedPassword,
        expiresAt: issuedExpiresAt,
      });
      toast.success(`Unique temporary password issued for ${school.name}.`);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to issue temporary password.');
    } finally {
      setIssuingTempPassword(false);
    }
  };

  // Onboard New School
  const handleOnboardSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = onboardForm.name.trim();
    const contactEmail = onboardForm.contactEmail.trim().toLowerCase();
    if (!name || !contactEmail) {
      toast.error('School name and administrator email are required.');
      return;
    }

    setOnboardingSaving(true);
    try {
      const requestedCode = onboardForm.schoolCode.trim().toUpperCase();
      const baseId = (requestedCode || name).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 15);
      const initialId = baseId || `school-${Date.now()}`;

      // Check if doc already exists in Firestore
      let finalSchoolId = initialId;
      try {
        const existingSnap = await getDoc(doc(db, 'schools', initialId));
        if (existingSnap.exists()) {
          finalSchoolId = `${baseId}-${Date.now().toString().slice(-4)}`;
        }
      } catch {
        // Continue with initialId if check fails
      }

      const generatedCode = requestedCode || `${name.slice(0, 4).toUpperCase()}-${new Date().getFullYear()}`;
      const initialFee = Number(String(onboardForm.initialFee || 0).replace(/[^0-9.]/g, '')) || 0;
      const initialProgramName = onboardForm.initialProgramName.trim();
      const initialProgramDesc = onboardForm.initialProgramDesc.trim();

      const newSchoolRecord: SchoolData = {
        id: finalSchoolId,
        name,
        schoolCode: generatedCode,
        contactName: onboardForm.contactName.trim() || 'School Administrator',
        contactEmail,
        phone: onboardForm.phone.trim(),
        state: onboardForm.state.trim() || 'Lagos',
        address: onboardForm.address.trim(),
        status: 'ACTIVE',
        programs: initialProgramName ? [{
          id: `prog-${Date.now()}`,
          name: initialProgramName,
          description: initialProgramDesc,
          status: 'ACTIVE'
        }] : [],
        billing: {
          baseAmount: initialFee,
          cycle: (onboardForm.cycle === 'monthly' ? 'monthly' : 'termly') as 'termly' | 'monthly',
          allowedModes: [onboardForm.mode || 'advance_termly', 'advance_termly', 'advance_monthly'],
          mode: onboardForm.mode || 'advance_termly',
          nextDueDate: initialFee > 0 ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) : '',
          status: initialFee > 0 ? 'ACTIVE' : undefined,
          notes: ''
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: auth.currentUser?.uid || 'admin',
        createdByEmail: auth.currentUser?.email || ''
      };

      // 1. Direct Firestore write for the new school
      await setDoc(doc(db, 'schools', finalSchoolId), newSchoolRecord);

      // 2. Set up invitation for school administrator
      try {
        await setDoc(doc(db, 'invites', contactEmail), {
          email: contactEmail,
          name: onboardForm.contactName.trim() || 'School Administrator',
          role: 'SCHOOL',
          schoolId: finalSchoolId,
          schoolName: name,
          status: 'PENDING',
          createdAt: serverTimestamp(),
          createdBy: auth.currentUser?.uid || 'admin',
          createdByEmail: auth.currentUser?.email || ''
        }, { merge: true });
      } catch (inviteErr) {
        console.warn('Invite creation non-fatal warning:', inviteErr);
      }

      // 3. Link existing user account if already registered with this email
      try {
        const userQuery = query(collection(db, 'users'), where('email', '==', contactEmail), limit(1));
        const userSnap = await getDocs(userQuery);
        if (!userSnap.empty) {
          const userDoc = userSnap.docs[0];
          await setDoc(doc(db, 'users', userDoc.id), {
            role: 'SCHOOL',
            schoolId: finalSchoolId,
            schoolName: name,
            accountStatus: 'ACTIVE',
            billing: newSchoolRecord.billing,
            updatedAt: serverTimestamp()
          }, { merge: true });
        }
      } catch (syncErr) {
        console.warn('User link sync non-fatal warning:', syncErr);
      }

      // 4. Log audit activity
      try {
        await addDoc(collection(db, 'activityLogs'), {
          action: 'school_onboarded',
          schoolId: finalSchoolId,
          schoolName: name,
          contactEmail,
          actorId: auth.currentUser?.uid || 'admin',
          userEmail: auth.currentUser?.email || '',
          createdAt: serverTimestamp(),
          timestamp: new Date().toISOString()
        });
      } catch (actErr) {
        console.warn('Activity log non-fatal warning:', actErr);
      }

      // 5. Create notification
      try {
        await addDoc(collection(db, 'notifications'), {
          title: `New School Onboarded: ${name}`,
          message: `${name} (${generatedCode}) has been successfully onboarded.`,
          type: 'school_onboarded',
          recipientId: 'all_admins',
          recipientType: 'all_admins',
          targetRole: 'admin',
          schoolId: finalSchoolId,
          timestamp: serverTimestamp(),
          createdAt: serverTimestamp()
        });
      } catch (notifErr) {
        console.warn('Notification non-fatal warning:', notifErr);
      }

      // 6. Update local state and reset modal
      setSchools(prev => [newSchoolRecord, ...prev]);
      setShowOnboardModal(false);
      setSelectedSchoolId(finalSchoolId);
      setOnboardForm({
        name: '',
        schoolCode: '',
        contactName: '',
        contactEmail: '',
        phone: '',
        state: 'Lagos',
        address: '',
        initialProgramName: 'Kids Coding & AI Essentials',
        initialProgramDesc: 'Comprehensive coding, robotics, and creative tech curriculum for students.',
        initialFee: '',
        cycle: 'termly',
        mode: 'advance_termly'
      });
      toast.success(`${name} onboarded successfully!`);
    } catch (err) {
      console.error('Onboarding failed:', err);
      toast.error(err instanceof Error ? err.message : 'Unable to onboard new school.');
    } finally {
      setOnboardingSaving(false);
    }
  };

  // Quick stats
  const totalSchoolsCount = schools.length;
  const activeSchoolsCount = schools.filter(s => s.status !== 'SUSPENDED').length;
  const totalProgramsCount = schools.reduce((acc, s) => acc + (s.programs?.length || 0), 0);

  return (
    <div className="space-y-6">
      {/* View 1: Detailed Single School Workspace */}
      {selectedSchool ? (
        <div className="space-y-6 animate-fadeIn">
          {/* Top Bar with Back Button */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white/80 dark:bg-slate-900/80 backdrop-blur border border-slate-200/80 dark:border-slate-800 rounded-3xl p-5 md:p-6 shadow-sm">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setSelectedSchoolId(null)}
                className="min-h-11 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-2 transition-all"
              >
                <ArrowLeft size={16} /> Back to Schools
              </button>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white">
                    {selectedSchool.name}
                  </h1>
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    selectedSchool.status === 'SUSPENDED' 
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400' 
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400'
                  }`}>
                    {selectedSchool.status || 'ACTIVE'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 mt-1">
                  <span className="font-mono font-bold text-brand-red bg-red-50 dark:bg-red-950/30 px-2 py-0.5 rounded-md">
                    {selectedSchool.schoolCode || selectedSchool.id.toUpperCase()}
                  </span>
                  <span>•</span>
                  <span>{selectedSchool.contactEmail || selectedSchool.email || 'No email registered'}</span>
                  <span>•</span>
                  <span>{selectedSchool.state || 'Lagos'}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={archivingSchool}
                onClick={() => void handleArchiveOrRestoreSchool()}
                className="min-h-10 px-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
              >
                {archivingSchool ? <Loader2 size={14} className="animate-spin" /> : <Archive size={14} />}
                {String(selectedSchool.status || '').toUpperCase() === 'ARCHIVED' ? 'Restore School' : 'Archive School'}
              </button>

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => setShowDiagnosticsModal(true)}
                  className="min-h-10 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
                  title="Super-Admin read-only diagnostics"
                >
                  <Code size={14} /> Diagnostics
                </button>
              )}

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => setShowDeleteSchoolModal(true)}
                  className="min-h-10 px-3.5 rounded-xl border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Trash2 size={14} /> Remove School
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSupportAccessTarget({
                    id: selectedSchool.id,
                    uid: (selectedSchool as any).adminUid || selectedSchool.id,
                    name: selectedSchool.name,
                    email: selectedSchool.contactEmail || selectedSchool.email,
                    role: 'SCHOOL',
                    schoolId: selectedSchool.id,
                    schoolName: selectedSchool.name,
                    phone: selectedSchool.phone,
                  });
                }}
                className="min-h-10 px-3.5 rounded-xl bg-[#14284B] hover:bg-[#1E3A6D] text-white font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <UserCheck size={14} /> Support Access
              </button>

              <button
                type="button"
                disabled={issuingTempPassword}
                onClick={() => handleIssueTempPassword(selectedSchool)}
                className="min-h-10 px-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-xs font-bold text-[#991B1B] dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50 flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
              >
                {issuingTempPassword ? <Loader2 size={14} className="animate-spin" /> : <Key size={14} />}
                Issue Temp Password
              </button>

              <button
                type="button"
                onClick={() => handleSendPasswordReset(selectedSchool.contactEmail || selectedSchool.email || '')}
                className="min-h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <KeyRound size={14} /> Send Password Reset
              </button>
            </div>
          </div>

          {/* School 360 Workspace Tabs (7 Billing-Aligned Operational Sections — Diagnostics Separated for Super Admin) */}
          <div className="flex items-center gap-1 border-b border-slate-200 dark:border-zinc-800 pb-3 overflow-x-auto">
            {[
              { id: 'profile', label: 'Overview & Profile', icon: <School size={14} /> },
              { id: 'programs', label: `Programmes & Curriculum (${programsList.length})`, icon: <BookOpen size={14} /> },
              { id: 'tutors', label: 'Faculty & Assignments', icon: <Users size={14} /> },
              { id: 'cadets', label: `Enrolled Students (${cadets.length})`, icon: <Users size={14} /> },
              { id: 'passcodes', label: `Assessments & Access (${passcodes.length})`, icon: <Key size={14} /> },
              { id: 'resources', label: `Resources (${resources.length})`, icon: <FileText size={14} /> },
              { id: 'billing', label: 'Institutional Billing', icon: <CreditCard size={14} /> },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSchoolTab(tab.id as any)}
                className={`shrink-0 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-2 transition-colors cursor-pointer ${
                  activeSchoolTab === tab.id
                    ? 'bg-[#14284B] text-white dark:bg-white dark:text-[#14284B]'
                    : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800/80'
                }`}
              >
                {tab.icon} {tab.label}
              </button>
            ))}
          </div>

          {showDeleteSchoolModal && selectedSchool && (
            <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 md:p-7">
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 rounded-2xl bg-red-100 dark:bg-red-950/50 text-[#B91C1C] dark:text-red-400 flex items-center justify-center shrink-0">
                    <AlertTriangle size={22} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-black text-slate-900 dark:text-white">School Lifecycle &amp; Removal</h2>
                    <p className="text-xs leading-5 text-slate-500 dark:text-slate-400 mt-1">
                      <strong className="text-slate-900 dark:text-white">Archiving is strongly recommended</strong> so all historical student records, assessments, payments, and audit logs remain intact.
                    </p>
                  </div>
                </div>

                {/* Dependency Safety Summary */}
                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/60">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Enrolled Students</p>
                    <p className="text-base font-black tabular-nums text-[#14284B] dark:text-white mt-0.5">{cadets.length}</p>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/60">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Payment Records</p>
                    <p className="text-base font-black tabular-nums text-[#14284B] dark:text-white mt-0.5">{payments.length}</p>
                  </div>
                </div>

                {(cadets.length > 0 || payments.length > 0) ? (
                  <div className="mt-4 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/50">
                    <p className="text-[11px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">Historical Records Protected</p>
                    <p className="text-xs text-amber-900 dark:text-amber-200 mt-1 leading-relaxed">
                      Because <strong className="font-bold">{selectedSchool.name}</strong> has historical students or payment records, permanent deletion is disabled to prevent data loss. Archive the school instead to suspend portal access safely.
                    </p>
                  </div>
                ) : (
                  <div className="mt-4">
                    <label className={labelClass}>
                      Type <span className="text-[#B91C1C] dark:text-red-400 normal-case tracking-normal">{selectedSchool.name}</span> to permanently remove this empty school record
                    </label>
                    <input
                      autoFocus
                      value={deleteConfirmationInput}
                      onChange={e => setDeleteConfirmationInput(e.target.value)}
                      placeholder={selectedSchool.name}
                      className={inputClass}
                      disabled={deletingSchool}
                    />
                  </div>
                )}

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 mt-6">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeleteSchoolModal(false);
                      setDeleteConfirmationInput('');
                    }}
                    disabled={deletingSchool || archivingSchool}
                    className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleArchiveOrRestoreSchool()}
                    disabled={archivingSchool}
                    className="min-h-10 px-4 rounded-xl bg-[#14284B] hover:bg-[#1E3A6D] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {archivingSchool ? <Loader2 className="animate-spin" size={14} /> : <Archive size={14} />}
                    Archive School (Recommended)
                  </button>
                  {cadets.length === 0 && payments.length === 0 && isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteSchool()}
                      disabled={deletingSchool || deleteConfirmationInput.trim() !== selectedSchool.name.trim()}
                      className="min-h-10 px-4 rounded-xl bg-[#B91C1C] hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {deletingSchool ? <Loader2 className="animate-spin" size={14} /> : <Trash2 size={14} />}
                      {deletingSchool ? 'Removing…' : 'Remove Permanently'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: Profile & Overview */}
          {activeSchoolTab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white">School Profile & Institutional Details</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Primary administrative credentials, coordinator contacts, and location data.</p>
                  </div>
                  <School className="text-brand-red" size={20} />
                </div>

                <form onSubmit={handleSaveProfile} className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>School Name</label>
                      <input
                        required
                        value={profileForm.name || ''}
                        onChange={e => setProfileForm(p => ({ ...p, name: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Institutional School Code</label>
                      <input
                        required
                        value={profileForm.schoolCode || ''}
                        onChange={e => setProfileForm(p => ({ ...p, schoolCode: e.target.value.toUpperCase() }))}
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>Administrator / Coordinator Name</label>
                      <input
                        value={profileForm.contactName || ''}
                        onChange={e => setProfileForm(p => ({ ...p, contactName: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Administrator Email Address</label>
                      <input
                        type="email"
                        required
                        value={profileForm.contactEmail || ''}
                        onChange={e => setProfileForm(p => ({ ...p, contactEmail: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>Phone Number</label>
                      <input
                        value={profileForm.phone || ''}
                        onChange={e => setProfileForm(p => ({ ...p, phone: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>State / Region</label>
                      <input
                        value={profileForm.state || ''}
                        onChange={e => setProfileForm(p => ({ ...p, state: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={labelClass}>Campus Physical Address</label>
                    <input
                      value={profileForm.address || ''}
                      onChange={e => setProfileForm(p => ({ ...p, address: e.target.value }))}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Administrative Notes & Partnership Context</label>
                    <textarea
                      rows={3}
                      value={profileForm.notes || ''}
                      onChange={e => setProfileForm(p => ({ ...p, notes: e.target.value }))}
                      className={inputClass}
                      placeholder="Special curriculum requests, equipment notes, or partnership terms..."
                    />
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingAction}
                      className="min-h-11 px-6 rounded-xl bg-brand-red hover:bg-red-700 text-white font-black text-xs inline-flex items-center gap-2 shadow-sm transition-all"
                    >
                      {savingAction ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
                      Save Profile Changes
                    </button>
                  </div>
                </form>
              </div>

              {/* Quick Summary Card */}
              <div className="space-y-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-4">Quick Institutional Snapshot</h3>
                  <div className="space-y-3.5 text-xs">
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">School ID:</span>
                      <span className="font-mono font-bold">{selectedSchool.id}</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">Active Programmes:</span>
                      <span className="font-bold text-brand-red">{programsList.length} Active</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">Enrolled Students:</span>
                      <span className="font-bold text-emerald-600">{cadets.length} Students</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">Configured Fee:</span>
                      <span className="font-black">{formatNaira(billingForm.baseAmount)} / {billingForm.cycle}</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-slate-500">Active Passcodes:</span>
                      <span className="font-bold">{passcodes.filter(p => p.isActive).length} Valid</span>
                    </div>
                  </div>
                </div>

                {isSuperAdmin && selectedSchool && (
                  <SchoolCodingLabAccessPanel
                    school={{
                      id: selectedSchool.id,
                      name: selectedSchool.name,
                      status: selectedSchool.status || selectedSchool.accountStatus,
                      codingLabAccessOverride: selectedSchool.codingLabAccessOverride || null,
                      programs: programsList,
                    }}
                    eligibleActiveStudentCount={
                      cadets.filter(
                        (c) =>
                          !['SUSPENDED', 'DISABLED', 'BANNED', 'BLOCKED'].includes(
                            String(c.status || 'ACTIVE').toUpperCase()
                          )
                      ).length
                    }
                    programmeCodingLabCount={
                      programsList.filter(
                        (p) =>
                          p.hasCodingLab === true &&
                          String(p.status || 'ACTIVE').toUpperCase() === 'ACTIVE'
                      ).length
                    }
                    onOverrideUpdated={(nextOverride) => {
                      setSchools((prev) =>
                        prev.map((sc) =>
                          sc.id === selectedSchool.id
                            ? { ...sc, codingLabAccessOverride: nextOverride }
                            : sc
                        )
                      );
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Undergoing Programmes (Lifecycle, Multi-Tutor Deployment, Historical Records) */}
          {activeSchoolTab === 'programs' && (
            <div className="space-y-6">
              {/* Top Action Header */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                    Programmes &amp; Lifecycle Management
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Manage active curriculum tracks, schedules, tuition billing, module access, and completed cohorts for {selectedSchool.name}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleOpenHistoricalRecord}
                    className="min-h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <HistoryIcon size={14} className="text-slate-500" /> Add Historical Record
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openProgramEditor({
                        id: '',
                        name: '',
                        description: '',
                        level: 'Primary 1 - JSS 3',
                        schedule: 'Weekly Tech Lab (2 Sessions / Week)',
                        status: 'ACTIVE',
                        durationMode: 'admin_controlled',
                        startDate: '',
                        billingModel: 'package',
                        baseFee: 180000,
                        amountPerHead: 3500,
                        classRange: 'All Enrolled Cadets',
                        studentAdjustment: 0,
                        billingFrequency: 'termly',
                        defaultPaymentMode: 'advance_termly',
                        nextBillingDueDate: '',
                        billingTermsAndNotes: '',
                        hasEdclub: true,
                        hasResources: true,
                        hasAssessments: true,
                        hasLiveClasses: true,
                        hasCodingLab: false,
                        lifecyclePolicy: 'RENEWABLE',
                        renewalMethod: 'MANUAL',
                        paymentRequirement: 'PAID',
                        complimentaryOffer: null,
                        isGeneralProgram: programsList.length === 0,
                        assignedTutors: [],
                        historicalMilestones: []
                      }, true);
                    }}
                    className="min-h-10 px-4 rounded-xl bg-brand-red hover:bg-red-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus size={15} /> Deploy New Programme
                  </button>
                </div>
              </div>

              {/* Clean 4-Section Programme Deploy / Edit Workspace */}
              {editingProgram && (() => {
                const editorSteps: Array<{
                  id: 'basics' | 'schedule' | 'billing' | 'access';
                  step: string;
                  label: string;
                  icon: React.ReactNode;
                  meta?: string;
                }> = [
                  {
                    id: 'basics',
                    step: '1',
                    label: 'Details',
                    icon: <BookOpen size={14} />,
                    meta: editingProgram.name.trim() ? 'Ready' : 'Required',
                  },
                  {
                    id: 'schedule',
                    step: '2',
                    label: 'Schedule & Lifecycle',
                    icon: <Calendar size={14} />,
                    meta: editingProgram.status === 'ACTIVE' ? 'Active' : editingProgram.status.charAt(0) + editingProgram.status.slice(1).toLowerCase(),
                  },
                  {
                    id: 'billing',
                    step: '3',
                    label: 'Pricing & Billing',
                    icon: <CreditCard size={14} />,
                    meta: editingProgram.paymentRequirement === 'FREE'
                      ? 'Free'
                      : editingProgram.billingModel === 'per_head'
                      ? 'Per Student'
                      : 'Package',
                  },
                  {
                    id: 'access',
                    step: '4',
                    label: 'Modules & Instructors',
                    icon: <Users size={14} />,
                    meta: `${editingProgram.assignedTutors?.length || 0} tutor${(editingProgram.assignedTutors?.length || 0) === 1 ? '' : 's'}`,
                  },
                ];

                const currentStepIndex = editorSteps.findIndex((s) => s.id === programEditorTab);
                const isCurrentlyCompleted =
                  editingProgram.status === 'COMPLETED' ||
                  editingProgram.status === 'HISTORICAL' ||
                  Boolean(editingProgram.isHistorical);

                const rawCount = cadets.length;
                const adj = Number(editingProgram.studentAdjustment || 0);
                const netCount = Math.max(0, rawCount + adj);
                const rate = Number(editingProgram.amountPerHead || 0);
                const computedFeePreview =
                  editingProgram.paymentRequirement === 'FREE'
                    ? 0
                    : editingProgram.billingModel === 'per_head'
                    ? netCount * rate
                    : Number(editingProgram.baseFee || 0);

                return (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm animate-fadeIn">
                    {/* Workspace Header */}
                    <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <span className="text-brand-red font-bold uppercase tracking-wider">
                            {editingProgram.isHistorical && isNewProgram
                              ? 'Historical Archive'
                              : isNewProgram
                              ? 'New Deployment'
                              : 'Editing Programme'}
                          </span>
                          <span>•</span>
                          <span>{selectedSchool.name}</span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                          {editingProgram.isHistorical && isNewProgram
                            ? 'Add Historical Programme Record'
                            : isNewProgram
                            ? 'Deploy New Programme'
                            : editingProgram.name || 'Edit Programme'}
                        </h3>
                      </div>

                      <div className="flex items-center gap-3 self-end sm:self-center">
                        <div className="hidden md:flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 pr-2 border-r border-slate-200 dark:border-slate-800">
                          <div>
                            <span className="text-[10px] uppercase tracking-wider block text-slate-400">Tuition</span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                              {editingProgram.paymentRequirement === 'FREE'
                                ? '₦0 (Free)'
                                : `₦${computedFeePreview.toLocaleString()}`}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider block text-slate-400">Instructors</span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                              {editingProgram.assignedTutors?.length || 0}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingProgram(null);
                            setCompletionRevertedNotice(false);
                          }}
                          className="min-h-9 min-w-9 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors"
                          aria-label="Close programme editor"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>

                    {/* Completed Programme Banner — Always visible when editing a completed/historical programme */}
                    {!isNewProgram && isCurrentlyCompleted && (
                      <div className="px-6 py-3.5 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <HistoryIcon size={16} className="text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                          <div className="text-xs">
                            <p className="font-bold text-amber-950 dark:text-amber-200">
                              This programme is currently marked as completed
                              {editingProgram.completedAt
                                ? ` (${new Date(editingProgram.completedAt).toLocaleDateString('en-NG', { dateStyle: 'medium' })})`
                                : ''}.
                            </p>
                            <p className="text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                              Declared completed by mistake? Undeclare completion to return this track to Active Programmes.
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={savingAction}
                            onClick={() => void handleUndeclareCompletedInEditor(false)}
                            className="min-h-9 px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 hover:bg-amber-100/60 dark:hover:bg-amber-950 text-amber-900 dark:text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <RotateCcw size={13} /> Undeclare Completed
                          </button>
                          <button
                            type="button"
                            disabled={savingAction}
                            onClick={() => void handleUndeclareCompletedInEditor(true)}
                            className="min-h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            {savingAction ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                            Restore to Active Now
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Confirmation strip after undeclaring completion in editor */}
                    {completionRevertedNotice && !isCurrentlyCompleted && (
                      <div className="px-6 py-3 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200/80 dark:border-emerald-900/50 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span>
                            <strong>Completion removed.</strong> Status is now <strong>Active</strong> — click <strong>Save Changes</strong> below to move this programme back to Active Programmes.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* 4-Section Step / Tab Bar */}
                    <div className="px-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 overflow-x-auto">
                      <div className="flex items-center gap-1 min-w-max py-2">
                        {editorSteps.map((tab) => {
                          const isActive = programEditorTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setProgramEditorTab(tab.id)}
                              className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                                isActive
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 shadow-xs'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/50 border border-transparent'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-md text-[10px] font-bold inline-flex items-center justify-center tabular-nums ${
                                  isActive
                                    ? 'bg-brand-red text-white'
                                    : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {tab.step}
                              </span>
                              <span>{tab.label}</span>
                              {tab.meta && (
                                <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium hidden sm:inline">
                                  · {tab.meta}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <form onSubmit={handleProgramSubmit}>
                      <div className="p-6 space-y-6">
                        {/* SECTION 1: DETAILS & TARGET CLASSES */}
                        {programEditorTab === 'basics' && (
                          <div className="space-y-5">
                            {isNewProgram && catalogPrograms.length > 0 && !editingProgram.isHistorical && (
                              <div className="pb-5 border-b border-slate-100 dark:border-slate-800">
                                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                                  Start from Catalog Template (Optional)
                                </label>
                                <div className="flex flex-wrap gap-2">
                                  {catalogPrograms.map((cat) => {
                                    const selected = editingProgram.name === cat.name;
                                    return (
                                      <button
                                        key={cat.id}
                                        type="button"
                                        onClick={() => {
                                          setEditingProgram((prev) =>
                                            prev
                                              ? {
                                                  ...prev,
                                                  catalogProgramId: cat.id,
                                                  name: cat.name,
                                                  description: cat.description,
                                                  level: cat.level || 'All Grades',
                                                  hasCodingLab: Boolean(cat.hasCodingLab),
                                                  hasCodingLabCustomized: false,
                                                  hasEdclub: Boolean(cat.hasEdclub),
                                                  hasEdclubCustomized: false,
                                                  hasResources: cat.hasResources !== false,
                                                  hasAssessments: cat.hasAssessments !== false,
                                                  hasLiveClasses: cat.hasLiveClasses !== false,
                                                }
                                              : null
                                          );
                                        }}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                                          selected
                                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                                        }`}
                                      >
                                        {cat.name}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              <div className="md:col-span-2">
                                <label className={labelClass}>Programme Title *</label>
                                <input
                                  required
                                  value={editingProgram.name}
                                  onChange={(e) => setEditingProgram((p) => (p ? { ...p, name: e.target.value } : null))}
                                  placeholder="e.g. Digital Literacy & Smart Web Engineering"
                                  className={inputClass}
                                />
                              </div>
                              <div>
                                <label className={labelClass}>Target Grade / Cohort</label>
                                <input
                                  value={editingProgram.level || ''}
                                  onChange={(e) => setEditingProgram((p) => (p ? { ...p, level: e.target.value } : null))}
                                  placeholder="e.g. Primary 1 - JSS 3"
                                  className={inputClass}
                                />
                              </div>
                            </div>

                            <div>
                              <label className={labelClass}>Programme Description &amp; Curriculum Scope *</label>
                              <textarea
                                rows={3}
                                required
                                value={editingProgram.description}
                                onChange={(e) => setEditingProgram((p) => (p ? { ...p, description: e.target.value } : null))}
                                placeholder="Outline the curriculum focus, tools taught, and student outcomes..."
                                className={inputClass}
                              />
                            </div>

                            {/* Progressive disclosure for Series & Track Hierarchy */}
                            <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                              <button
                                type="button"
                                onClick={() => setShowAdvancedProgramMeta((v) => !v)}
                                className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 transition-colors"
                              >
                                <Sliders size={13} />
                                {showAdvancedProgramMeta ? 'Hide' : 'Show'} Track Series &amp; Default Assignment Options
                                <ChevronRight
                                  size={13}
                                  className={`transition-transform ${showAdvancedProgramMeta ? 'rotate-90' : ''}`}
                                />
                              </button>

                              {showAdvancedProgramMeta && (
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                                  <div>
                                    <label className={labelClass}>Default School Programme?</label>
                                    <select
                                      value={editingProgram.isGeneralProgram ? 'yes' : 'no'}
                                      onChange={(e) =>
                                        setEditingProgram((p) =>
                                          p ? { ...p, isGeneralProgram: e.target.value === 'yes' } : null
                                        )
                                      }
                                      className={inputClass}
                                    >
                                      <option value="yes">Yes (General default track)</option>
                                      <option value="no">No (Specialized stream)</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label className={labelClass}>Series / Track Name</label>
                                    <input
                                      value={editingProgram.seriesName || ''}
                                      onChange={(e) =>
                                        setEditingProgram((p) => (p ? { ...p, seriesName: e.target.value } : null))
                                      }
                                      placeholder="e.g. Primary Coding Track"
                                      className={inputClass}
                                    />
                                  </div>
                                  <div>
                                    <label className={labelClass}>Next Stage in Series</label>
                                    <input
                                      value={editingProgram.nextProgramTitle || ''}
                                      onChange={(e) =>
                                        setEditingProgram((p) => (p ? { ...p, nextProgramTitle: e.target.value } : null))
                                      }
                                      placeholder="e.g. Stage 2: Web Dev"
                                      className={inputClass}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* SECTION 2: SCHEDULE & LIFECYCLE */}
                        {programEditorTab === 'schedule' && (
                          <div className="space-y-6">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <label className={labelClass}>Lifecycle Status</label>
                                <select
                                  value={editingProgram.status}
                                  onChange={(e) => {
                                    const nextStatus = e.target.value as SchoolProgram['status'];
                                    const nextIsCompleted = nextStatus === 'COMPLETED' || nextStatus === 'HISTORICAL';
                                    setEditingProgram((p) => {
                                      if (!p) return null;
                                      const next: SchoolProgram = {
                                        ...p,
                                        status: nextStatus,
                                        isHistorical: nextIsCompleted ? Boolean(p.isHistorical || nextStatus === 'HISTORICAL') : false,
                                      };
                                      if (!nextIsCompleted) {
                                        delete next.completedAt;
                                      } else if (!next.completedAt) {
                                        next.completedAt = new Date().toISOString().slice(0, 10);
                                      }
                                      return next;
                                    });
                                    if (!nextIsCompleted && isCurrentlyCompleted) {
                                      setCompletionRevertedNotice(true);
                                    }
                                  }}
                                  className={inputClass}
                                >
                                  <option value="ACTIVE">Active (Ongoing)</option>
                                  <option value="UPCOMING">Upcoming / Next Term</option>
                                  <option value="PAUSED">Paused</option>
                                  <option value="COMPLETED">Completed</option>
                                  <option value="HISTORICAL">Historical Record</option>
                                </select>
                                <p className="text-[11px] text-slate-500 mt-1">
                                  Switch from Completed back to Active anytime to undeclare completion.
                                </p>
                              </div>

                              <div>
                                <label className={labelClass}>Duration Control</label>
                                <select
                                  value={editingProgram.durationMode || 'admin_controlled'}
                                  onChange={(e) =>
                                    setEditingProgram((p) => (p ? { ...p, durationMode: e.target.value as any } : null))
                                  }
                                  className={inputClass}
                                >
                                  <option value="admin_controlled">Admin-Controlled (Ends when declared completed)</option>
                                  <option value="fixed_dates">Fixed Start &amp; End Dates</option>
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                              <div>
                                <label className={labelClass}>Programme Start Date</label>
                                <input
                                  type="date"
                                  value={editingProgram.startDate || ''}
                                  onChange={(e) =>
                                    setEditingProgram((p) => (p ? { ...p, startDate: e.target.value } : null))
                                  }
                                  className={inputClass}
                                />
                              </div>

                              {editingProgram.durationMode === 'fixed_dates' && (
                                <div>
                                  <label className={labelClass}>Expected End Date</label>
                                  <input
                                    type="date"
                                    value={editingProgram.endDate || ''}
                                    onChange={(e) =>
                                      setEditingProgram((p) => (p ? { ...p, endDate: e.target.value } : null))
                                    }
                                    className={inputClass}
                                  />
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                              <div>
                                <label className={labelClass}>Lab Days &amp; Timetable</label>
                                <input
                                  value={editingProgram.schedule || ''}
                                  onChange={(e) =>
                                    setEditingProgram((p) => (p ? { ...p, schedule: e.target.value } : null))
                                  }
                                  placeholder="e.g. Tuesdays & Thursdays, 10am - 12pm"
                                  className={inputClass}
                                />
                              </div>

                              <div>
                                <label className={labelClass}>Sessions / Week</label>
                                <select
                                  value={editingProgram.sessionsPerWeek || 2}
                                  onChange={(e) =>
                                    setEditingProgram((p) =>
                                      p ? { ...p, sessionsPerWeek: Number(e.target.value) || 1 } : null
                                    )
                                  }
                                  className={inputClass}
                                >
                                  <option value={1}>1 Session / Week</option>
                                  <option value={2}>2 Sessions / Week</option>
                                  <option value={3}>3 Sessions / Week</option>
                                  <option value={4}>4 Sessions / Week</option>
                                  <option value={5}>5 Sessions / Week</option>
                                </select>
                              </div>

                              <div>
                                <label className={labelClass}>Session Duration</label>
                                <input
                                  value={editingProgram.sessionDuration || '1 hour'}
                                  onChange={(e) =>
                                    setEditingProgram((p) => (p ? { ...p, sessionDuration: e.target.value } : null))
                                  }
                                  placeholder="e.g. 45 mins, 1 hour"
                                  className={inputClass}
                                />
                              </div>
                            </div>

                            {isCurrentlyCompleted && (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                                <div>
                                  <label className={labelClass}>Recorded Completion Date</label>
                                  <input
                                    type="date"
                                    value={editingProgram.completedAt || editingProgram.endDate || ''}
                                    onChange={(e) =>
                                      setEditingProgram((p) => (p ? { ...p, completedAt: e.target.value } : null))
                                    }
                                    className={inputClass}
                                  />
                                </div>
                                <div>
                                  <label className={labelClass}>Completion / Archive Notes</label>
                                  <input
                                    type="text"
                                    value={editingProgram.notes || ''}
                                    onChange={(e) =>
                                      setEditingProgram((p) => (p ? { ...p, notes: e.target.value } : null))
                                    }
                                    placeholder="e.g. Completed with 98% pass rate across 45 learners"
                                    className={inputClass}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* SECTION 3: PRICING & BILLING */}
                        {programEditorTab === 'billing' && (
                          <div className="space-y-6">
                            {/* Step 1: Single Clean 3-Way Fee Model Selector */}
                            <div>
                              <label className={labelClass}>How is this programme billed?</label>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {[
                                  {
                                    key: 'package',
                                    title: 'Fixed Package',
                                    desc: 'Single flat fee for the entire track',
                                    active:
                                      (editingProgram.paymentRequirement || 'PAID') === 'PAID' &&
                                      (editingProgram.billingModel || 'package') === 'package',
                                    onSelect: () =>
                                      setEditingProgram((p) =>
                                        p ? { ...p, paymentRequirement: 'PAID', billingModel: 'package' } : null
                                      ),
                                  },
                                  {
                                    key: 'per_head',
                                    title: 'Per Student',
                                    desc: 'Auto-calculated by enrolled learners',
                                    active:
                                      (editingProgram.paymentRequirement || 'PAID') === 'PAID' &&
                                      editingProgram.billingModel === 'per_head',
                                    onSelect: () =>
                                      setEditingProgram((p) =>
                                        p ? { ...p, paymentRequirement: 'PAID', billingModel: 'per_head' } : null
                                      ),
                                  },
                                  {
                                    key: 'free',
                                    title: 'Permanently Free',
                                    desc: '₦0 tuition — no invoices generated',
                                    active: editingProgram.paymentRequirement === 'FREE',
                                    onSelect: () =>
                                      setEditingProgram((p) =>
                                        p ? { ...p, paymentRequirement: 'FREE', complimentaryOffer: null } : null
                                      ),
                                  },
                                ].map((opt) => (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    onClick={opt.onSelect}
                                    className={`text-left p-3.5 rounded-xl border transition-colors ${
                                      opt.active
                                        ? 'border-brand-red bg-red-50/50 dark:bg-red-950/20'
                                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                                        {opt.title}
                                      </span>
                                      <span
                                        className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                                          opt.active
                                            ? 'border-brand-red bg-brand-red text-white'
                                            : 'border-slate-300 dark:border-slate-700'
                                        }`}
                                      >
                                        {opt.active && <Check size={10} />}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                                  </button>
                                ))}
                              </div>
                            </div>

                            {editingProgram.paymentRequirement === 'FREE' ? (
                              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                                <div>
                                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                                    Permanently Free Track
                                  </p>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    No tuition invoices or Paystack checkout charges will be generated for this school programme.
                                  </p>
                                </div>
                                <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                                  ₦0
                                </span>
                              </div>
                            ) : (
                              <>
                                {/* Fee Inputs */}
                                {(editingProgram.billingModel || 'package') === 'package' ? (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                                    <div>
                                      <label className={labelClass}>Fixed Programme Fee (₦ NGN)</label>
                                      <div className="relative">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">₦</span>
                                        <input
                                          type="number"
                                          min="0"
                                          step="1000"
                                          value={editingProgram.baseFee || ''}
                                          onChange={(e) =>
                                            setEditingProgram((p) =>
                                              p ? { ...p, baseFee: Number(e.target.value) || 0 } : null
                                            )
                                          }
                                          placeholder="180000"
                                          className={`${inputClass} pl-8 font-mono tabular-nums`}
                                        />
                                      </div>
                                    </div>
                                    <div>
                                      <label className={labelClass}>Billing Cycle</label>
                                      <select
                                        value={editingProgram.billingFrequency || 'termly'}
                                        onChange={(e) =>
                                          setEditingProgram((p) =>
                                            p ? { ...p, billingFrequency: e.target.value as any } : null
                                          )
                                        }
                                        className={inputClass}
                                      >
                                        <option value="termly">Termly (12 Weeks)</option>
                                        <option value="monthly">Monthly (4 Weeks)</option>
                                        <option value="per_session">Per Academic Session (Annual)</option>
                                      </select>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                      <div>
                                        <label className={labelClass}>Amount Per Student (₦)</label>
                                        <div className="relative">
                                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">₦</span>
                                          <input
                                            type="number"
                                            min="0"
                                            step="500"
                                            value={editingProgram.amountPerHead || ''}
                                            onChange={(e) =>
                                              setEditingProgram((p) =>
                                                p ? { ...p, amountPerHead: Number(e.target.value) || 0 } : null
                                              )
                                            }
                                            placeholder="3500"
                                            className={`${inputClass} pl-8 font-mono tabular-nums`}
                                          />
                                        </div>
                                      </div>

                                      <div>
                                        <label className={labelClass}>Target Class Range</label>
                                        <input
                                          type="text"
                                          value={editingProgram.classRange || ''}
                                          onChange={(e) =>
                                            setEditingProgram((p) => (p ? { ...p, classRange: e.target.value } : null))
                                          }
                                          placeholder="e.g. Primary 1 - Primary 6"
                                          className={inputClass}
                                        />
                                      </div>

                                      <div>
                                        <label className={labelClass}>Student Count Offset (±)</label>
                                        <input
                                          type="number"
                                          value={editingProgram.studentAdjustment || 0}
                                          onChange={(e) =>
                                            setEditingProgram((p) =>
                                              p ? { ...p, studentAdjustment: Number(e.target.value) || 0 } : null
                                            )
                                          }
                                          placeholder="0"
                                          className={`${inputClass} font-mono tabular-nums`}
                                        />
                                      </div>
                                    </div>

                                    <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                                      <span className="text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                                        {rawCount} enrolled {adj !== 0 ? `(${adj > 0 ? `+${adj}` : adj} offset)` : ''} = <strong className="text-slate-900 dark:text-white">{netCount} billable</strong> × ₦{rate.toLocaleString()}
                                      </span>
                                      <span className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums">
                                        Total: ₦{computedFeePreview.toLocaleString()}
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {/* Payment Schedule & Renewal Policy */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                                  {editingProgram.billingModel === 'per_head' && (
                                    <div>
                                      <label className={labelClass}>Billing Cycle</label>
                                      <select
                                        value={editingProgram.billingFrequency || 'termly'}
                                        onChange={(e) =>
                                          setEditingProgram((p) =>
                                            p ? { ...p, billingFrequency: e.target.value as any } : null
                                          )
                                        }
                                        className={inputClass}
                                      >
                                        <option value="termly">Termly (12 Weeks)</option>
                                        <option value="monthly">Monthly (4 Weeks)</option>
                                        <option value="per_session">Per Academic Session (Annual)</option>
                                      </select>
                                    </div>
                                  )}

                                  <div>
                                    <label className={labelClass}>Default Payment Mode</label>
                                    <select
                                      value={editingProgram.defaultPaymentMode || 'advance_termly'}
                                      onChange={(e) =>
                                        setEditingProgram((p) =>
                                          p ? { ...p, defaultPaymentMode: e.target.value as any } : null
                                        )
                                      }
                                      className={inputClass}
                                    >
                                      <option value="advance_termly">Advance Termly (Upfront)</option>
                                      <option value="advance_monthly">Advance Monthly (Upfront)</option>
                                      <option value="post_termly">Post Termly (End of Term)</option>
                                      <option value="post_monthly">Post Monthly (End of Month)</option>
                                      <option value="bank_transfer">Bank Transfer / Remittance</option>
                                      <option value="paystack_card">Online Card / Paystack</option>
                                    </select>
                                  </div>

                                  <div>
                                    <label className={labelClass}>Next Billing Due Date</label>
                                    <input
                                      type="date"
                                      value={editingProgram.nextBillingDueDate || ''}
                                      onChange={(e) =>
                                        setEditingProgram((p) =>
                                          p ? { ...p, nextBillingDueDate: e.target.value } : null
                                        )
                                      }
                                      className={inputClass}
                                    />
                                  </div>

                                  <div>
                                    <label className={labelClass}>Renewal Policy</label>
                                    <select
                                      value={editingProgram.lifecyclePolicy || 'RENEWABLE'}
                                      onChange={(e) => {
                                        const nextPolicy = e.target.value as ProgramLifecyclePolicy;
                                        setEditingProgram((p) =>
                                          p
                                            ? {
                                                ...p,
                                                lifecyclePolicy: nextPolicy,
                                                renewalMethod:
                                                  nextPolicy === 'ONE_OFF' ? 'MANUAL' : p.renewalMethod || 'MANUAL',
                                              }
                                            : null
                                        );
                                      }}
                                      className={inputClass}
                                    >
                                      <option value="RENEWABLE">Renewable (Recurring)</option>
                                      <option value="ONE_OFF">One-Off (No Auto-Renewal)</option>
                                    </select>
                                  </div>

                                  {(editingProgram.lifecyclePolicy || 'RENEWABLE') === 'RENEWABLE' && (
                                    <div>
                                      <label className={labelClass}>Renewal Collection</label>
                                      <select
                                        value={editingProgram.renewalMethod || 'MANUAL'}
                                        onChange={(e) =>
                                          setEditingProgram((p) =>
                                            p ? { ...p, renewalMethod: e.target.value as ProgramRenewalMethod } : null
                                          )
                                        }
                                        className={inputClass}
                                      >
                                        <option value="MANUAL">Manual Checkout / Bank Transfer</option>
                                        <option value="AUTOMATIC">Automatic (Verified Consent)</option>
                                      </select>
                                    </div>
                                  )}

                                  <div className={editingProgram.billingModel === 'per_head' ? 'md:col-span-1' : 'md:col-span-2'}>
                                    <label className={labelClass}>Billing Notes (Optional)</label>
                                    <input
                                      type="text"
                                      value={editingProgram.billingTermsAndNotes || ''}
                                      onChange={(e) =>
                                        setEditingProgram((p) =>
                                          p ? { ...p, billingTermsAndNotes: e.target.value } : null
                                        )
                                      }
                                      placeholder="e.g. Includes robotics hardware kit and EdClub lab access"
                                      className={inputClass}
                                    />
                                  </div>
                                </div>

                                {/* Optional Time-Limited Complimentary Offer (Progressive Disclosure) */}
                                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
                                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                    <div>
                                      <h5 className="text-xs font-bold text-slate-900 dark:text-white">
                                        Time-Limited Complimentary Offer
                                      </h5>
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Optionally waive fees for a set period (Africa/Lagos) before standard billing resumes automatically.
                                      </p>
                                    </div>
                                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(editingProgram.complimentaryOffer?.enabled)}
                                        onChange={(e) => {
                                          const enabled = e.target.checked;
                                          const todayLagos = getLagosCalendarDateKey(new Date());
                                          const defaultMonths = 3;
                                          const computedEnd = computeComplimentaryOfferEndDate(
                                            todayLagos,
                                            defaultMonths,
                                            'MONTHS'
                                          );
                                          const preservedFee =
                                            editingProgram.billingModel === 'per_head'
                                              ? (netCount > 0 ? netCount : 1) * rate
                                              : Number(editingProgram.baseFee || 0);

                                          setEditingProgram((p) =>
                                            p
                                              ? {
                                                  ...p,
                                                  complimentaryOffer: enabled
                                                    ? {
                                                        enabled: true,
                                                        offerType:
                                                          p.complimentaryOffer?.offerType || 'TEMPORARY_COMPLIMENTARY',
                                                        startDate: p.complimentaryOffer?.startDate || todayLagos,
                                                        endDate: p.complimentaryOffer?.endDate || computedEnd,
                                                        durationMonths:
                                                          p.complimentaryOffer?.durationMonths ?? defaultMonths,
                                                        durationUnit: 'MONTHS',
                                                        standardFee: Math.max(
                                                          preservedFee,
                                                          Number(p.complimentaryOffer?.standardFee || 0)
                                                        ),
                                                        complimentaryFee: 0,
                                                        reason:
                                                          p.complimentaryOffer?.reason ||
                                                          'Introductory institutional complimentary period',
                                                        schoolId: selectedSchool?.id || null,
                                                        programId: p.id || null,
                                                      }
                                                    : p.complimentaryOffer
                                                    ? { ...p.complimentaryOffer, enabled: false }
                                                    : null,
                                                }
                                              : null
                                          );
                                        }}
                                        className="rounded text-brand-red focus:ring-brand-red"
                                      />
                                      <span>Enable complimentary period</span>
                                    </label>
                                  </div>

                                  {editingProgram.complimentaryOffer?.enabled && (() => {
                                    const offer = editingProgram.complimentaryOffer!;
                                    const standardFeePreview =
                                      editingProgram.billingModel === 'per_head'
                                        ? (netCount > 0 ? netCount : 1) * rate
                                        : Number(editingProgram.baseFee || 0);
                                    const evalStatus = evaluateComplimentaryOfferStatus(offer, standardFeePreview);

                                    return (
                                      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-4">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                          <div>
                                            <label className={labelClass}>Offer Type</label>
                                            <select
                                              value={offer.offerType || 'TEMPORARY_COMPLIMENTARY'}
                                              onChange={(e) =>
                                                setEditingProgram((p) =>
                                                  p?.complimentaryOffer
                                                    ? {
                                                        ...p,
                                                        complimentaryOffer: {
                                                          ...p.complimentaryOffer,
                                                          offerType: e.target.value as any,
                                                        },
                                                      }
                                                    : p
                                                )
                                              }
                                              className={inputClass}
                                            >
                                              <option value="TEMPORARY_COMPLIMENTARY">Temporary Complimentary</option>
                                              <option value="PROMOTIONAL_TRIAL">Promotional Trial</option>
                                              <option value="SCHOLARSHIP_GRANT">Scholarship Grant</option>
                                            </select>
                                          </div>

                                          <div>
                                            <label className={labelClass}>Start Date</label>
                                            <input
                                              type="date"
                                              value={offer.startDate || ''}
                                              onChange={(e) => {
                                                const startDate = e.target.value;
                                                const months = Number(offer.durationMonths || 3);
                                                const endDate = startDate
                                                  ? computeComplimentaryOfferEndDate(startDate, months, 'MONTHS')
                                                  : offer.endDate;
                                                setEditingProgram((p) =>
                                                  p?.complimentaryOffer
                                                    ? {
                                                        ...p,
                                                        complimentaryOffer: {
                                                          ...p.complimentaryOffer,
                                                          startDate,
                                                          endDate,
                                                        },
                                                      }
                                                    : p
                                                );
                                              }}
                                              className={inputClass}
                                            />
                                          </div>

                                          <div>
                                            <label className={labelClass}>Duration</label>
                                            <select
                                              value={offer.durationMonths ?? 3}
                                              onChange={(e) => {
                                                const months = Number(e.target.value) || 3;
                                                const startDate = offer.startDate || getLagosCalendarDateKey(new Date());
                                                const endDate = computeComplimentaryOfferEndDate(
                                                  startDate,
                                                  months,
                                                  'MONTHS'
                                                );
                                                setEditingProgram((p) =>
                                                  p?.complimentaryOffer
                                                    ? {
                                                        ...p,
                                                        complimentaryOffer: {
                                                          ...p.complimentaryOffer,
                                                          startDate,
                                                          durationMonths: months,
                                                          endDate,
                                                        },
                                                      }
                                                    : p
                                                );
                                              }}
                                              className={inputClass}
                                            >
                                              <option value={1}>1 Month</option>
                                              <option value={2}>2 Months</option>
                                              <option value={3}>3 Months (1 Term)</option>
                                              <option value={6}>6 Months</option>
                                              <option value={12}>12 Months</option>
                                            </select>
                                          </div>

                                          <div>
                                            <label className={labelClass}>End Date</label>
                                            <input
                                              type="date"
                                              value={offer.endDate || ''}
                                              onChange={(e) =>
                                                setEditingProgram((p) =>
                                                  p?.complimentaryOffer
                                                    ? {
                                                        ...p,
                                                        complimentaryOffer: {
                                                          ...p.complimentaryOffer,
                                                          endDate: e.target.value,
                                                        },
                                                      }
                                                    : p
                                                )
                                              }
                                              className={inputClass}
                                            />
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                                          <div>
                                            <label className={labelClass}>Approval Note</label>
                                            <input
                                              type="text"
                                              value={offer.reason || ''}
                                              onChange={(e) =>
                                                setEditingProgram((p) =>
                                                  p?.complimentaryOffer
                                                    ? {
                                                        ...p,
                                                        complimentaryOffer: {
                                                          ...p.complimentaryOffer,
                                                          reason: e.target.value,
                                                        },
                                                      }
                                                    : p
                                                )
                                              }
                                              placeholder="e.g. 3-month partnership pilot waiver"
                                              className={inputClass}
                                            />
                                          </div>

                                          <div className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                                            <div>
                                              <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                                                Standard Billing Resumes
                                              </span>
                                              <strong className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                                                {evalStatus.resumesStandardBillingOn || offer.endDate || 'After offer'} · ₦{standardFeePreview.toLocaleString()}
                                              </strong>
                                            </div>
                                            {!isNewProgram && editingProgram.id && (
                                              <button
                                                type="button"
                                                disabled={savingAction}
                                                onClick={() => void handleRevokeComplimentaryOffer(editingProgram)}
                                                className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold shrink-0"
                                              >
                                                Revoke Now
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {/* SECTION 4: MODULES & INSTRUCTORS */}
                        {programEditorTab === 'access' && (
                          <div className="space-y-6">
                            {/* Portal Modules */}
                            <div>
                              <label className={labelClass}>Enabled Learning Modules</label>
                              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                                {[
                                  {
                                    key: 'hasEdclub',
                                    label: 'EdClub Typing',
                                    icon: <Keyboard size={14} />,
                                    checked: Boolean(editingProgram.hasEdclub),
                                    onChange: (checked: boolean) =>
                                      setEditingProgram((p) =>
                                        p ? { ...p, hasEdclub: checked, hasEdclubCustomized: !checked } : null
                                      ),
                                  },
                                  {
                                    key: 'hasResources',
                                    label: 'Resources',
                                    icon: <BookOpen size={14} />,
                                    checked: editingProgram.hasResources !== false,
                                    onChange: (checked: boolean) =>
                                      setEditingProgram((p) => (p ? { ...p, hasResources: checked } : null)),
                                  },
                                  {
                                    key: 'hasAssessments',
                                    label: 'CBT Exams',
                                    icon: <ClipboardCheck size={14} />,
                                    checked: editingProgram.hasAssessments !== false,
                                    onChange: (checked: boolean) =>
                                      setEditingProgram((p) => (p ? { ...p, hasAssessments: checked } : null)),
                                  },
                                  {
                                    key: 'hasLiveClasses',
                                    label: 'Live Classes',
                                    icon: <Video size={14} />,
                                    checked: editingProgram.hasLiveClasses !== false,
                                    onChange: (checked: boolean) =>
                                      setEditingProgram((p) => (p ? { ...p, hasLiveClasses: checked } : null)),
                                  },
                                  {
                                    key: 'hasCodingLab',
                                    label: 'Coding Lab',
                                    icon: <Code size={14} />,
                                    checked: Boolean(editingProgram.hasCodingLab === true),
                                    onChange: (checked: boolean) =>
                                      setEditingProgram((p) =>
                                        p ? { ...p, hasCodingLab: checked, hasCodingLabCustomized: !checked } : null
                                      ),
                                  },
                                ].map((mod) => (
                                  <label
                                    key={mod.key}
                                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                                      mod.checked
                                        ? 'border-slate-900 dark:border-slate-300 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white'
                                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={mod.checked}
                                      onChange={(e) => mod.onChange(e.target.checked)}
                                      className="rounded text-brand-red focus:ring-brand-red"
                                    />
                                    <span className="text-slate-500 dark:text-slate-400">{mod.icon}</span>
                                    <span className="truncate">{mod.label}</span>
                                  </label>
                                ))}
                              </div>
                            </div>

                            {/* Assigned Instructors */}
                            <div className="pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
                              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                <div>
                                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                                    Assigned Instructors
                                  </h4>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    Assign lead or co-tutors and specify their contractual payout rates.
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const defaultTutor = staffList[0] || { id: `staff-${Date.now()}`, name: '', email: '' };
                                    const newAlloc: AssignedTutorAllocation = {
                                      tutorId: defaultTutor.id,
                                      tutorName: defaultTutor.name,
                                      tutorEmail: defaultTutor.email,
                                      payoutRate: 0,
                                      payoutType: 'per_term',
                                      role: (editingProgram.assignedTutors?.length || 0) === 0 ? 'lead' : 'co_tutor',
                                      notes: ''
                                    };
                                    setEditingProgram((p) =>
                                      p
                                        ? {
                                            ...p,
                                            assignedTutors: [...(p.assignedTutors || []), newAlloc],
                                          }
                                        : null
                                    );
                                  }}
                                  className="min-h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors self-start sm:self-auto"
                                >
                                  <Plus size={14} className="text-brand-red" /> Add Instructor
                                </button>
                              </div>

                              {(!editingProgram.assignedTutors || editingProgram.assignedTutors.length === 0) ? (
                                <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
                                  No instructors assigned yet. Click <strong>Add Instructor</strong> to assign tutors and set payouts.
                                </div>
                              ) : (
                                <div className="space-y-2.5">
                                  {editingProgram.assignedTutors.map((alloc, idx) => (
                                    <div
                                      key={idx}
                                      className="p-3.5 bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-xl grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
                                    >
                                      <div className="md:col-span-4">
                                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                          Instructor
                                        </label>
                                        {staffList.length > 0 ? (
                                          <select
                                            value={alloc.tutorId}
                                            onChange={(e) => {
                                              const selected = staffList.find((s) => s.id === e.target.value);
                                              const updatedAlloc = [...(editingProgram.assignedTutors || [])];
                                              updatedAlloc[idx] = {
                                                ...alloc,
                                                tutorId: e.target.value,
                                                tutorName: selected?.name || '',
                                                tutorEmail: selected?.email || '',
                                              };
                                              setEditingProgram((p) =>
                                                p ? { ...p, assignedTutors: updatedAlloc } : null
                                              );
                                            }}
                                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white"
                                          >
                                            {staffList.map((s) => (
                                              <option key={s.id} value={s.id}>
                                                {s.name} ({s.email})
                                              </option>
                                            ))}
                                          </select>
                                        ) : (
                                          <input
                                            value={alloc.tutorName}
                                            onChange={(e) => {
                                              const updatedAlloc = [...(editingProgram.assignedTutors || [])];
                                              updatedAlloc[idx] = { ...alloc, tutorName: e.target.value };
                                              setEditingProgram((p) =>
                                                p ? { ...p, assignedTutors: updatedAlloc } : null
                                              );
                                            }}
                                            placeholder="Instructor Full Name"
                                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white"
                                          />
                                        )}
                                      </div>

                                      <div className="md:col-span-2">
                                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                          Role
                                        </label>
                                        <select
                                          value={alloc.role || 'lead'}
                                          onChange={(e) => {
                                            const updatedAlloc = [...(editingProgram.assignedTutors || [])];
                                            updatedAlloc[idx] = { ...alloc, role: e.target.value as any };
                                            setEditingProgram((p) => (p ? { ...p, assignedTutors: updatedAlloc } : null));
                                          }}
                                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white"
                                        >
                                          <option value="lead">Lead Instructor</option>
                                          <option value="co_tutor">Co-Tutor</option>
                                          <option value="technical_facilitator">Lab Facilitator</option>
                                          <option value="assistant">Assistant</option>
                                        </select>
                                      </div>

                                      <div className="md:col-span-3">
                                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                          Payout (₦ NGN)
                                        </label>
                                        <input
                                          type="number"
                                          min="0"
                                          step="1000"
                                          value={alloc.payoutRate}
                                          onChange={(e) => {
                                            const updatedAlloc = [...(editingProgram.assignedTutors || [])];
                                            updatedAlloc[idx] = { ...alloc, payoutRate: Number(e.target.value) || 0 };
                                            setEditingProgram((p) => (p ? { ...p, assignedTutors: updatedAlloc } : null));
                                          }}
                                          placeholder="50000"
                                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400"
                                        />
                                      </div>

                                      <div className="md:col-span-2">
                                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                          Frequency
                                        </label>
                                        <select
                                          value={alloc.payoutType || 'per_term'}
                                          onChange={(e) => {
                                            const updatedAlloc = [...(editingProgram.assignedTutors || [])];
                                            updatedAlloc[idx] = { ...alloc, payoutType: e.target.value as any };
                                            setEditingProgram((p) => (p ? { ...p, assignedTutors: updatedAlloc } : null));
                                          }}
                                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white"
                                        >
                                          <option value="per_term">Per Term</option>
                                          <option value="per_month">Per Month</option>
                                          <option value="per_student">Per Student</option>
                                          <option value="fixed_stipend">Fixed Stipend</option>
                                        </select>
                                      </div>

                                      <div className="md:col-span-1 flex justify-end">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const updatedAlloc = (editingProgram.assignedTutors || []).filter(
                                              (_, i) => i !== idx
                                            );
                                            setEditingProgram((p) => (p ? { ...p, assignedTutors: updatedAlloc } : null));
                                          }}
                                          className="min-h-9 min-w-9 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg flex items-center justify-center transition-colors"
                                          title="Remove Instructor"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Workspace Footer Bar */}
                      <div className="px-6 py-4 bg-slate-50/70 dark:bg-slate-950/40 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={currentStepIndex <= 0}
                            onClick={() => {
                              if (currentStepIndex > 0) {
                                setProgramEditorTab(editorSteps[currentStepIndex - 1].id);
                              }
                            }}
                            className="min-h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
                          >
                            <ChevronLeft size={14} /> Previous
                          </button>
                          {currentStepIndex < editorSteps.length - 1 && (
                            <button
                              type="button"
                              onClick={() => setProgramEditorTab(editorSteps[currentStepIndex + 1].id)}
                              className="min-h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 transition-colors"
                            >
                              Next: {editorSteps[currentStepIndex + 1].label} <ChevronRight size={14} />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProgram(null);
                              setCompletionRevertedNotice(false);
                            }}
                            className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold transition-colors"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingAction}
                            className="min-h-10 px-5 rounded-xl bg-brand-red hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-60"
                          >
                            {savingAction ? <Loader2 className="animate-spin" size={14} /> : <Check size={14} />}
                            {isNewProgram ? 'Deploy Programme' : 'Save Changes'}
                          </button>
                        </div>
                      </div>
                    </form>
                  </div>
                );
              })()}

              {/* SECTIONS: ACTIVE PROGRAMMES vs HISTORICAL RECORDS */}
              {(() => {
                const activeList = programsList.filter((p) => p.status !== 'COMPLETED' && p.status !== 'HISTORICAL');
                const historyList = programsList.filter((p) => p.status === 'COMPLETED' || p.status === 'HISTORICAL');

                return (
                  <div className="space-y-8">
                    {/* 1. ACTIVE PROGRAMMES */}
                    <div className="space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                        <div className="flex items-center gap-2">
                          <BookOpen size={16} className="text-brand-red" />
                          <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                            Active Programmes ({activeList.length})
                          </h3>
                        </div>
                        <span className="text-xs text-slate-500">
                          Tracks currently scheduled or active for this institution
                        </span>
                      </div>

                      {activeList.length === 0 ? (
                        <div className="text-center py-12 px-6 bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl space-y-2">
                          <BookOpen size={24} className="mx-auto text-slate-300 dark:text-slate-600" />
                          <h4 className="font-semibold text-xs text-slate-800 dark:text-slate-200">
                            No active programmes assigned
                          </h4>
                          <p className="text-xs text-slate-500 max-w-sm mx-auto">
                            Deploy a programme above to configure curriculum access, tuition billing, and instructor allocations.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          {activeList.map((prog) => {
                            const norm = normalizeSchoolProgrammeRecord(prog, 0, {
                              schoolId: selectedSchool?.id,
                              billableStudentCount:
                                prog.billingModel === 'per_head'
                                  ? Math.max(0, cadets.length + Number(prog.studentAdjustment || 0))
                                  : 0,
                            });

                            const enabledModules = [
                              prog.hasEdclub ? 'EdClub' : null,
                              prog.hasResources !== false ? 'Resources' : null,
                              prog.hasAssessments !== false ? 'CBT Exams' : null,
                              prog.hasLiveClasses !== false ? 'Live Classes' : null,
                              prog.hasCodingLab === true ? 'Coding Lab' : null,
                            ].filter(Boolean);

                            const feeSummary =
                              norm.paymentRequirement === 'FREE'
                                ? 'Permanently Free'
                                : norm.complimentaryEvaluation.isActiveComplimentary
                                ? `Complimentary until ${norm.complimentaryEvaluation.endDate}`
                                : `₦${norm.standardFee.toLocaleString()} / ${prog.billingFrequency || 'termly'}`;

                            return (
                              <div
                                key={prog.id}
                                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
                              >
                                <div className="space-y-3">
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                          {prog.status === 'ACTIVE' ? 'Active' : prog.status}
                                        </span>
                                        <span className="text-slate-300 dark:text-slate-700">·</span>
                                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                                          {feeSummary}
                                        </span>
                                        {prog.isGeneralProgram && (
                                          <>
                                            <span className="text-slate-300 dark:text-slate-700">·</span>
                                            <span className="text-slate-500">Default Track</span>
                                          </>
                                        )}
                                      </div>
                                      <h4 className="text-base font-bold text-slate-900 dark:text-white mt-1 truncate">
                                        {prog.name}
                                      </h4>
                                    </div>

                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => openProgramEditor(prog, false)}
                                        className="min-h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                                      >
                                        <Edit3 size={13} /> Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteProgram(prog.id)}
                                        className="min-h-8 min-w-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center transition-colors"
                                        title="Delete Programme"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </div>
                                  </div>

                                  {prog.description && (
                                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                                      {prog.description}
                                    </p>
                                  )}

                                  {/* Structured Metadata Row */}
                                  <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-100 dark:border-slate-800 text-[11px]">
                                    <div>
                                      <span className="text-slate-400 block">Cohort</span>
                                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate block">
                                        {prog.level || 'All Cohorts'}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block">Duration</span>
                                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate block">
                                        {prog.durationMode === 'fixed_dates' && prog.endDate
                                          ? `Ends ${new Date(prog.endDate).toLocaleDateString('en-NG', { dateStyle: 'medium' })}`
                                          : 'Admin Controlled'}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block">Instructors</span>
                                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate block">
                                        {prog.assignedTutors && prog.assignedTutors.length > 0
                                          ? prog.assignedTutors.map((t) => t.tutorName).join(', ')
                                          : 'Unassigned'}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-[11px] text-slate-500 truncate">
                                    {enabledModules.length > 0 ? enabledModules.join(' · ') : 'No modules enabled'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleDeclareCompleted(prog)}
                                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-black dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                                  >
                                    <CheckCircle2 size={13} className="text-emerald-400" />
                                    Declare Completed
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 2. PROGRAMME HISTORY & COMPLETED RECORDS */}
                    <div className="space-y-4 pt-6 border-t border-slate-200/80 dark:border-slate-800">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                        <div className="flex items-center gap-2">
                          <HistoryIcon size={16} className="text-slate-400" />
                          <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                            Programme History &amp; Completed Records ({historyList.length})
                          </h3>
                        </div>
                        <span className="text-xs text-slate-500">
                          Click Edit on any completed record to review or undeclare completion
                        </span>
                      </div>

                      {historyList.length === 0 ? (
                        <div className="text-center py-10 px-6 bg-slate-50/50 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                          <HistoryIcon size={22} className="mx-auto text-slate-300 dark:text-slate-600 mb-1" />
                          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            No completed programmes yet.
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Programmes declared completed or manually archived will appear here.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          {historyList.map((prog) => (
                            <div
                              key={prog.id}
                              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-3"
                            >
                              <div>
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-400">
                                        <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
                                        Completed
                                      </span>
                                      {prog.completedAt && (
                                        <>
                                          <span className="text-slate-300 dark:text-slate-700">·</span>
                                          <span className="font-mono text-slate-500 tabular-nums">
                                            {new Date(prog.completedAt).toLocaleDateString('en-NG', { dateStyle: 'medium' })}
                                          </span>
                                        </>
                                      )}
                                    </div>
                                    <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1 truncate">
                                      {prog.name}
                                    </h4>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => openProgramEditor(prog, false)}
                                      className="min-h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                      title="Edit or undeclare completion"
                                    >
                                      <Edit3 size={13} /> Edit Programme
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteProgram(prog.id)}
                                      className="min-h-8 min-w-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center transition-colors"
                                      title="Delete Record"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </div>

                                {prog.description && (
                                  <p className="text-xs text-slate-500 mt-2 line-clamp-2">
                                    {prog.description}
                                  </p>
                                )}

                                {prog.notes && (
                                  <div className="mt-2.5 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-[11px] text-slate-600 dark:text-slate-300">
                                    <strong>Archive note:</strong> {prog.notes}
                                  </div>
                                )}
                              </div>

                              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 flex justify-between items-center">
                                <span>Cohort: {prog.level || 'All Cohorts'}</span>
                                <span>
                                  {prog.assignedTutors?.length
                                    ? `${prog.assignedTutors.length} instructor${prog.assignedTutors.length === 1 ? '' : 's'}`
                                    : 'Archived track'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Clean In-App Declare Completed Confirmation Modal */}
              {declareCompleteTarget && (
                <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
                  <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          Declare Programme Completed
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">
                          Move <strong>{declareCompleteTarget.name}</strong> to Programme History. You can undeclare completion later via Edit Programme.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDeclareCompleteTarget(null)}
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <X size={15} />
                      </button>
                    </div>

                    <div>
                      <label className={labelClass}>Completion Date</label>
                      <input
                        type="date"
                        value={declareCompleteDate}
                        onChange={(e) => setDeclareCompleteDate(e.target.value)}
                        className={inputClass}
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setDeclareCompleteTarget(null)}
                        className="min-h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingAction}
                        onClick={() => void handleConfirmDeclareCompleted()}
                        className="min-h-9 px-4 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        {savingAction ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                        Confirm Completion
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: Assigned Tutors & Institutional Payout Overview */}
          {activeSchoolTab === 'tutors' && (
            <div className="space-y-6">
              {/* Financial Commitment & Payout Margin Metrics */}
              {(() => {
                const allAssigned = programsList.flatMap(p => (p.assignedTutors || []).map(t => ({ ...t, programName: p.name })));
                const totalTutorCommitment = allAssigned.reduce((sum, t) => sum + (Number(t.payoutRate) || 0), 0);
                const schoolFee = Number(billingForm.baseAmount || 0);
                const netMargin = Math.max(0, schoolFee - totalTutorCommitment);

                return (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm">
                        <span className="text-[11px] font-bold text-slate-400 uppercase">Assigned Instructors</span>
                        <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                          {allAssigned.length}
                        </div>
                        <span className="text-[11px] text-slate-500">Across {programsList.length} programs</span>
                      </div>

                      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm">
                        <span className="text-[11px] font-bold text-slate-400 uppercase">Total Faculty Payout</span>
                        <div className="text-2xl font-black text-red-600 dark:text-red-400 mt-1 font-mono">
                          ₦{totalTutorCommitment.toLocaleString()}
                        </div>
                        <span className="text-[11px] text-slate-500">Per billing cycle</span>
                      </div>

                      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm">
                        <span className="text-[11px] font-bold text-slate-400 uppercase">School Invoiced Fee</span>
                        <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
                          ₦{schoolFee.toLocaleString()}
                        </div>
                        <span className="text-[11px] text-slate-500">{billingForm.cycle} cycle</span>
                      </div>

                      <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm">
                        <span className="text-[11px] font-bold text-slate-400 uppercase">Net Institutional Margin</span>
                        <div className="text-2xl font-black text-brand-red mt-1 font-mono">
                          ₦{netMargin.toLocaleString()}
                        </div>
                        <span className="text-[11px] text-slate-500">Platform operational surplus</span>
                      </div>
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
                        <div>
                          <h3 className="text-base font-black text-slate-900 dark:text-white">Assigned Faculty Directory & Payment Rates</h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Instructors actively assigned to {selectedSchool.name} programmes and their contractual compensation.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveSchoolTab('programs')}
                          className="min-h-10 px-4 rounded-xl bg-brand-red hover:bg-red-700 text-white font-bold text-xs inline-flex items-center gap-1.5 transition-all"
                        >
                          <Edit3 size={14} /> Manage Programmes & Tutor Allocations
                        </button>
                      </div>

                      {allAssigned.length === 0 ? (
                        <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-500">
                          No faculty assigned to {selectedSchool.name} yet. Switch to the <strong>Undergoing Programmes</strong> tab to assign tutors and define their payout rates.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-black uppercase text-slate-400">
                                <th className="py-3 px-4">Faculty / Tutor</th>
                                <th className="py-3 px-4">Assigned Programme</th>
                                <th className="py-3 px-4">Role</th>
                                <th className="py-3 px-4">Assigned Payout Rate</th>
                                <th className="py-3 px-4">Frequency</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                              {allAssigned.map((item, idx) => (
                                <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                                  <td className="py-3 px-4 font-bold text-slate-900 dark:text-white">
                                    <div>{item.tutorName}</div>
                                    {item.tutorEmail && <div className="text-[10px] text-slate-400 font-normal">{item.tutorEmail}</div>}
                                  </td>
                                  <td className="py-3 px-4 font-medium text-slate-700 dark:text-slate-300">
                                    {item.programName}
                                  </td>
                                  <td className="py-3 px-4">
                                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-red-50 text-brand-red dark:bg-red-950/40">
                                      {item.role || 'Tutor'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 font-mono font-black text-emerald-600 dark:text-emerald-400 text-sm">
                                    ₦{Number(item.payoutRate || 0).toLocaleString()}
                                  </td>
                                  <td className="py-3 px-4 text-slate-500 capitalize">
                                    {item.payoutType?.replace('per_', '') || 'Termly'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB 3: Multi-Program Institutional Invoicing & Payment Operations */}
          {activeSchoolTab === 'billing' && (() => {
            const activePrograms = programsList.filter(p => p.status !== 'COMPLETED' && p.status !== 'HISTORICAL');
            
            // Calculate program fees & complimentary status independently without sharing or overriding
            const programBillingItems = activePrograms.map((p, idx) => {
              const rawCount = cadets.length;
              const adj = Number(p.studentAdjustment || 0);
              const billableCount = p.billingModel === 'per_head' ? Math.max(0, rawCount + adj) : 0;
              const normalized = normalizeSchoolProgrammeRecord(p, idx, {
                schoolId: selectedSchool?.id,
                billableStudentCount: billableCount,
              });

              const details =
                p.billingModel === 'per_head'
                  ? `${billableCount} students (${rawCount} onboarded ${adj !== 0 ? (adj > 0 ? `+${adj}` : adj) : ''}) × ₦${Number(p.amountPerHead || 0).toLocaleString()}`
                  : 'Fixed Curriculum Package Fee';

              return {
                ...p,
                normalized,
                computedFee: normalized.computedFee,
                standardFee: normalized.standardFee,
                amountPaid: normalized.amountPaid,
                remainingBalance: normalized.remainingBalance,
                paymentStatus: normalized.paymentStatus,
                complimentaryEvaluation: normalized.complimentaryEvaluation,
                details,
                billableCount
              };
            });

            const totalInstitutionalFee = programBillingItems.reduce((sum, item) => sum + item.computedFee, 0);
            const totalOutstandingBalance = programBillingItems.reduce(
              (sum, item) => sum + (item.normalized.isPayableNow ? item.remainingBalance : 0),
              0
            );
            
            // Find earliest due date
            const nearestDueDate = programBillingItems.find(p => p.nextBillingDueDate)?.nextBillingDueDate || billingForm.nextDueDate || '';

            return (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                  {/* Multi-Program Invoicing Card */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                      <div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-brand-red text-white">
                          Multi-Track Invoicing
                        </span>
                        <h2 className="text-base font-black text-slate-900 dark:text-white mt-1 flex items-center gap-2">
                          <CreditCard className="text-brand-red" size={18} />
                          Active Programmes &amp; Institutional Fee Breakdown
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Each undergoing programme is calculated independently. Package fees and Per-Head student totals are never blended or overridden.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveSchoolTab('programs')}
                        className="min-h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs inline-flex items-center gap-1.5 transition-all self-start sm:self-auto"
                      >
                        <Edit3 size={13} /> Edit Program Fees in Lifecycle Tab
                      </button>
                    </div>

                    {programBillingItems.length === 0 ? (
                      <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-500">
                        No active programmes configured for {selectedSchool.name}. Switch to the <strong>Undergoing Programmes</strong> tab to deploy curriculum tracks and set their billing.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {programBillingItems.map((item, idx) => (
                          <div 
                            key={item.id || idx}
                            className="p-4 rounded-2xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase ${
                                  item.billingModel === 'per_head' 
                                    ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/20' 
                                    : 'bg-[#14284B]/10 text-[#14284B] dark:bg-slate-800 dark:text-slate-200 border border-[#14284B]/20 dark:border-slate-700'
                                }`}>
                                  {item.billingModel === 'per_head' ? 'Per-Head Rate' : 'Package Fee'}
                                </span>
                                <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase ${
                                  item.paymentStatus === 'PAID'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : item.paymentStatus === 'COMPLIMENTARY'
                                    ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                                    : item.paymentStatus === 'FREE'
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : item.paymentStatus === 'PARTIALLY_PAID'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                }`}>
                                  {item.paymentStatus.replace(/_/g, ' ')}
                                </span>
                                <h4 className="text-xs font-black text-slate-900 dark:text-white">
                                  {item.name}
                                </h4>
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono">
                                {item.details} {item.classRange ? `• Cohort: ${item.classRange}` : ''}
                              </p>
                              <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400 pt-0.5">
                                <span>Lifecycle: <strong className="text-slate-600 dark:text-slate-300">{item.normalized.lifecyclePolicy}</strong></span>
                                <span>Cycle: <strong className="text-slate-600 dark:text-slate-300 capitalize">{item.billingFrequency || 'Termly'}</strong></span>
                                <span>Paid: <strong className="text-emerald-600 font-mono">₦{item.amountPaid.toLocaleString()}</strong></span>
                                <span>Balance: <strong className="text-brand-red font-mono">₦{item.remainingBalance.toLocaleString()}</strong></span>
                                {item.complimentaryEvaluation.isActiveComplimentary && (
                                  <span className="text-emerald-600 font-bold">
                                    Complimentary until {item.complimentaryEvaluation.endDate} (Standard: ₦{item.standardFee.toLocaleString()})
                                  </span>
                                )}
                                {item.nextBillingDueDate && (
                                  <span>Due: <strong className="text-brand-red">{new Date(item.nextBillingDueDate).toLocaleDateString('en-NG', { dateStyle: 'medium' })}</strong></span>
                                )}
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span className="text-[10px] font-bold text-slate-400 uppercase block">
                                {item.complimentaryEvaluation.isActiveComplimentary ? 'Payable Now (Offer Active)' : 'Programme Tuition'}
                              </span>
                              <span className="text-lg font-black text-slate-900 dark:text-white font-mono">
                                ₦{item.computedFee.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        ))}

                        {/* Grand Total Institutional Invoiced Summary */}
                        <div className="p-5 rounded-2xl bg-slate-900 text-white border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-4 shadow-md">
                          <div>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                              Consolidated Institutional Invoiced Summary:
                            </span>
                            <p className="text-xs text-slate-300 mt-0.5">
                              Total payable balance across {programBillingItems.length} active programme tracks (excluding active complimentary/free offers).
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-[10px] uppercase font-black text-emerald-400 block">Outstanding Payable Balance</span>
                            <span className="text-2xl sm:text-3xl font-black text-white font-mono tracking-tight">
                              ₦{totalOutstandingBalance.toLocaleString()}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                              Standard Invoiced Total: ₦{totalInstitutionalFee.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Manual Portal Lock + Reminders & Invoice Status */}
                <div className="space-y-6">
                  {/* Manual Admin Portal Access Control (Locks/Opens School + Linked Students) */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 text-brand-red font-black text-xs uppercase tracking-wider">
                        {(selectedSchool.billing as any)?.manuallyLocked || String(selectedSchool.billing?.status || '').toUpperCase() === 'LOCKED' ? (
                          <Lock size={14} />
                        ) : (
                          <Unlock size={14} className="text-emerald-600" />
                        )}
                        Manual Portal Access Control
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${
                          (selectedSchool.billing as any)?.manuallyLocked || String(selectedSchool.billing?.status || '').toUpperCase() === 'LOCKED'
                            ? 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                        }`}
                      >
                        {(selectedSchool.billing as any)?.manuallyLocked
                          ? 'Manually Locked'
                          : String(selectedSchool.billing?.status || '').toUpperCase() === 'LOCKED'
                          ? 'Locked'
                          : (selectedSchool.billing as any)?.manuallyUnlocked
                          ? 'Manually Opened'
                          : 'Active'}
                      </span>
                    </div>
                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                      Lock or Open School &amp; Linked Students
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      Locking this school immediately makes the school portal and all student accounts enrolled under its programme inactive until you open it again. Overdue accounts also auto-lock after the 7-day grace window.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setShowSchoolLockModal(true)}
                        className="flex-1 min-h-10 px-4 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white font-black text-xs inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        <Lock size={14} />
                        {(selectedSchool.billing as any)?.manuallyLocked || String(selectedSchool.billing?.status || '').toUpperCase() === 'LOCKED'
                          ? 'Add Restriction'
                          : 'Lock School & Students'}
                      </button>
                      {((selectedSchool.billing as any)?.manuallyLocked ||
                        (selectedSchool.billing as any)?.manuallyUnlocked ||
                        String(selectedSchool.billing?.status || '').toUpperCase() === 'LOCKED') && (
                        <button
                          type="button"
                          onClick={() => setShowSchoolUnlockModal(true)}
                          className="flex-1 min-h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                        >
                          <Unlock size={14} />
                          Manage / Open School
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                    <div className="flex items-center gap-2 text-brand-red font-black text-xs uppercase tracking-wider mb-2">
                      <Bell size={14} /> Due Date & Reminders
                    </div>
                    <h3 className="text-sm font-black text-slate-900 dark:text-white">Issue Payment Reminder</h3>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      Dispatches a prominent renewal notification banner to this school's billing center and sends an email notification.
                    </p>

                    <div className="mt-4 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 text-xs space-y-2">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Calculated Invoice:</span>
                        <strong className="text-slate-900 dark:text-white font-mono font-black">
                          ₦{totalInstitutionalFee.toLocaleString()}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Scheduled Due Date:</span>
                        <strong className="text-slate-800 dark:text-slate-200">
                          {nearestDueDate ? new Date(nearestDueDate).toLocaleDateString('en-NG', { dateStyle: 'medium' }) : 'Not Scheduled'}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Last Reminder Sent:</span>
                        <strong className="text-slate-800 dark:text-slate-200">
                          {billingForm.lastReminderSentAt ? new Date(billingForm.lastReminderSentAt).toLocaleString('en-NG', { dateStyle: 'short', timeStyle: 'short' }) : 'Never'}
                        </strong>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={sendingReminder}
                      onClick={async () => {
                        if (!selectedSchool) return;
                        setSendingReminder(true);
                        try {
                          const res: any = await billingPost('billing-admin', {
                            action: 'send_payment_reminder',
                            targetType: 'SCHOOL',
                            targetId: selectedSchool.id,
                            recipientId: selectedSchool.adminUid || selectedSchool.id,
                            amount: totalInstitutionalFee,
                            nextDueDate: nearestDueDate,
                            title: `Tuition & Workspace Subscription Due - ${selectedSchool.name}`
                          });

                          if (res?.emailAccepted) {
                            const sentAt = res.sentAt || new Date().toISOString();
                            setBillingForm(prev => ({ ...prev, lastReminderSentAt: sentAt }));
                            setSchools(prev => prev.map(s => s.id === selectedSchool.id ? {
                              ...s,
                              billing: { ...(s.billing || billingForm), lastReminderSentAt: sentAt }
                            } : s));
                            toast.success(`Payment reminder (₦${totalInstitutionalFee.toLocaleString()}) posted to portal & email accepted by Resend for ${selectedSchool.name}.`);
                          } else if (res?.portalNotificationSent) {
                            toast.info(
                              `Portal notice posted for ${selectedSchool.name}, but email was not sent (${res?.emailError || res?.emailStatus || 'verify school email'}).`
                            );
                          } else {
                            toast.error(res?.emailError || `Unable to deliver payment reminder to ${selectedSchool.name}.`);
                          }
                        } catch (err) {
                          console.error('Send reminder failed:', err);
                          toast.error(err instanceof Error ? err.message : 'Unable to dispatch payment reminder.');
                        } finally {
                          setSendingReminder(false);
                        }
                      }}
                      className="mt-4 w-full min-h-11 rounded-xl bg-slate-900 hover:bg-black dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-black text-xs inline-flex items-center justify-center gap-2 transition-all shadow-sm"
                    >
                      {sendingReminder ? <Loader2 className="animate-spin" size={16} /> : <Send size={15} />}
                      Issue / Send Payment Reminder (₦{totalInstitutionalFee.toLocaleString()})
                    </button>
                  </div>

                  {/* Verified Transactions */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                    <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Recorded Payment Invoices</h3>
                    {payments.length ? (
                      <div className="space-y-2.5 max-h-60 overflow-y-auto">
                        {payments.map(p => (
                          <div key={p.id} className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 text-xs">
                            <div className="flex justify-between font-bold">
                              <span>{formatNaira(p.customerTotal || p.baseAmount || 0)}</span>
                              <span className="text-emerald-600 font-mono text-[10px] uppercase">{p.status || 'PAID'}</span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-1">
                              {p.paidAt ? new Date(p.paidAt).toLocaleDateString('en-NG') : 'Recent'} • {p.reference || p.id}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400 text-center py-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                        No recorded payment invoices for this school yet.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* TAB 4: Exam Unlock Passcodes for this School */}
          {activeSchoolTab === 'passcodes' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                <div>
                  <h2 className="text-base font-black text-slate-900 dark:text-white">Exam Unlock Passcodes</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Generate and manage secure CBT practical exam passcodes specifically for {selectedSchool.name}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPasscodeModal(true)}
                  className="min-h-11 px-4 rounded-xl bg-brand-red hover:bg-red-700 text-white font-black text-xs inline-flex items-center gap-2 shadow-sm transition-all"
                >
                  <Plus size={16} /> Generate Exam Passcode
                </button>
              </div>

              {/* Passcode Modal */}
              {showPasscodeModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fadeIn">
                  <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-base font-black text-slate-900 dark:text-white">
                        Generate Exam Unlock Passcode
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowPasscodeModal(false)}
                        className="min-h-9 min-w-9 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <form onSubmit={handleCreatePasscode} className="space-y-4">
                      <div>
                        <label className={labelClass}>Exam / Assessment Title</label>
                        <input
                          required
                          value={passcodeForm.examTitle}
                          onChange={e => setPasscodeForm(p => ({ ...p, examTitle: e.target.value }))}
                          placeholder="e.g. Mid-Term Hardware & Electronics Practical Examination"
                          className={inputClass}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className={labelClass}>Subject / Track</label>
                          <input
                            value={passcodeForm.subject}
                            onChange={e => setPasscodeForm(p => ({ ...p, subject: e.target.value }))}
                            placeholder="e.g. Hardware & Electronics & IoT"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label className={labelClass}>Class / Level</label>
                          <select
                            value={normalizeClassName(passcodeForm.classLevel, 'Grade 7')}
                            onChange={e => setPasscodeForm(p => ({ ...p, classLevel: e.target.value }))}
                            className={inputClass}
                          >
                            {CANONICAL_CLASSES.map(cls => (
                              <option key={cls} value={cls}>{cls}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className={labelClass}>Unlock Passcode</label>
                          <div className="flex gap-2">
                            <input
                              required
                              value={passcodeForm.passcode}
                              onChange={e => setPasscodeForm(p => ({ ...p, passcode: e.target.value.toUpperCase() }))}
                              placeholder="e.g. ROBOT-892"
                              className={inputClass}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const generated = `EXAM-${Math.floor(1000 + Math.random() * 9000)}`;
                                setPasscodeForm(p => ({ ...p, passcode: generated }));
                              }}
                              className="px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-[10px] font-black uppercase hover:bg-slate-100"
                            >
                              Auto
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className={labelClass}>Invigilator Name</label>
                          <input
                            value={passcodeForm.invigilatorName}
                            onChange={e => setPasscodeForm(p => ({ ...p, invigilatorName: e.target.value }))}
                            placeholder="e.g. Lead Instructor"
                            className={inputClass}
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-3 pt-3">
                        <button
                          type="button"
                          onClick={() => setShowPasscodeModal(false)}
                          className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingAction}
                          className="min-h-10 px-5 rounded-xl bg-brand-red text-white text-xs font-black inline-flex items-center gap-2"
                        >
                          {savingAction ? <Loader2 className="animate-spin" size={14} /> : <Check size={14} />}
                          Create Passcode
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {/* Passcodes Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[700px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black tracking-wider text-[10px]">
                        <th className="py-3 px-3">Exam Title</th>
                        <th className="py-3 px-3">Subject / Level</th>
                        <th className="py-3 px-3">Passcode</th>
                        <th className="py-3 px-3">Invigilator</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {passcodes.length ? (
                        passcodes.map(p => (
                          <tr key={p.id}>
                            <td className="py-3.5 px-3 font-bold text-slate-900 dark:text-white">
                              {p.examTitle}
                            </td>
                            <td className="py-3.5 px-3 text-slate-500">
                              {p.subject || 'Technology'} • {p.classLevel || 'All Levels'}
                            </td>
                            <td className="py-3.5 px-3 font-mono font-black text-brand-red">
                              <span className="bg-red-50 dark:bg-red-950/40 px-2 py-1 rounded-md">
                                {p.passcode}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-slate-600 dark:text-slate-400">
                              {p.invigilatorName || 'Assigned Staff'}
                            </td>
                            <td className="py-3.5 px-3">
                              <button
                                type="button"
                                onClick={() => handleTogglePasscode(p.id, p.isActive)}
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                  p.isActive
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400'
                                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800'
                                }`}
                              >
                                {p.isActive ? 'Active' : 'Inactive'}
                              </button>
                            </td>
                            <td className="py-3.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCopy(p.passcode, p.id)}
                                  className="min-h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold flex items-center gap-1"
                                >
                                  {copiedId === p.id ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                                  {copiedId === p.id ? 'Copied' : 'Copy'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePasscode(p.id)}
                                  className="min-h-8 min-w-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400">
                            No exam passcodes generated for {selectedSchool.name} yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: School Resources & Practical Links */}
          {activeSchoolTab === 'resources' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
                <div>
                  <h2 className="text-base font-black text-slate-900 dark:text-white">Curriculum Resources & External Practical Links</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Attach workspace manuals, Google Drive kits, PDF curriculums, and CBT exam interfaces to this school.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowResourceModal(true)}
                  className="min-h-11 px-4 rounded-xl bg-brand-red hover:bg-red-700 text-white font-black text-xs inline-flex items-center gap-2 shadow-sm transition-all"
                >
                  <Plus size={16} /> Add Resource Link
                </button>
              </div>

              {/* Resource Modal */}
              {showResourceModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fadeIn">
                  <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-base font-black text-slate-900 dark:text-white">
                        Add Curriculum Resource Link
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowResourceModal(false)}
                        className="min-h-9 min-w-9 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <form onSubmit={handleCreateResource} className="space-y-4">
                      <div>
                        <label className={labelClass}>Resource Title</label>
                        <input
                          required
                          value={resourceForm.title}
                          onChange={e => setResourceForm(r => ({ ...r, title: e.target.value }))}
                          placeholder="e.g. Grade 5 Hardware & Electronics workspace Guide (Term 2)"
                          className={inputClass}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className={labelClass}>Category</label>
                          <select
                            value={resourceForm.category}
                            onChange={e => setResourceForm(r => ({ ...r, category: e.target.value }))}
                            className={inputClass}
                          >
                            <option value="Curriculum & workspace Manual">Curriculum & workspace Manual</option>
                            <option value="CBT Examination Link">CBT Examination Link</option>
                            <option value="Project Assessment Sheet">Project Assessment Sheet</option>
                            <option value="Tutor workspace Presentation">Tutor workspace Presentation</option>
                          </select>
                        </div>
                        <div>
                          <label className={labelClass}>URL Link</label>
                          <input
                            required
                            type="url"
                            value={resourceForm.url}
                            onChange={e => setResourceForm(r => ({ ...r, url: e.target.value }))}
                            placeholder="https://drive.google.com/..."
                            className={inputClass}
                          />
                        </div>
                      </div>

                      <div>
                        <label className={labelClass}>Resource Description</label>
                        <textarea
                          rows={2}
                          value={resourceForm.description}
                          onChange={e => setResourceForm(r => ({ ...r, description: e.target.value }))}
                          placeholder="Short instructional note for students and school staff..."
                          className={inputClass}
                        />
                      </div>

                      <div className="flex justify-end gap-3 pt-3">
                        <button
                          type="button"
                          onClick={() => setShowResourceModal(false)}
                          className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingAction}
                          className="min-h-10 px-5 rounded-xl bg-brand-red text-white text-xs font-black inline-flex items-center gap-2"
                        >
                          {savingAction ? <Loader2 className="animate-spin" size={14} /> : <Check size={14} />}
                          Save Resource
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {/* Resource Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {resources.length ? (
                  resources.map(res => (
                    <div
                      key={res.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-5 shadow-sm flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {res.category || 'Resource'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteResource(res.id)}
                            className="min-h-8 min-w-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        <h3 className="font-black text-sm text-slate-900 dark:text-white mt-2">
                          {res.title}
                        </h3>
                        {res.description && (
                          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                            {res.description}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center">
                        <a
                          href={res.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-black text-brand-red inline-flex items-center gap-1 hover:underline"
                        >
                          Open Resource <ExternalLink size={13} />
                        </a>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="col-span-2 py-10 text-center text-slate-400 bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
                    No curriculum resources or exam links attached to this school yet.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: Enrolled Students Roster */}
          {activeSchoolTab === 'cadets' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-black text-slate-900 dark:text-white">
                    Enrolled Students ({cadets.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Students enrolled under {selectedSchool.name}. These students do not see individual payment fees in their student portals.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[600px]">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black tracking-wider text-[10px]">
                      <th className="py-3 px-3">Student Name</th>
                      <th className="py-3 px-3">Username / Identifier</th>
                      <th className="py-3 px-3">Class / Level</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3 text-right">Profile</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {cadets.length ? (
                      cadets.map(c => (
                        <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40 transition-colors">
                          <td className="py-3.5 px-3 font-bold text-slate-900 dark:text-white">
                            <Link
                              to={`/admin/students?studentId=${encodeURIComponent(c.id)}`}
                              className="hover:text-[#B91C1C] transition-colors"
                            >
                              {c.fullName || c.studentName || 'Student'}
                            </Link>
                          </td>
                          <td className="py-3.5 px-3 font-mono text-slate-500">
                            {c.username || c.email || c.id}
                          </td>
                          <td className="py-3.5 px-3 text-slate-600 dark:text-slate-400">
                            {formatNormalizedClassDisplay(c.class || c.grade, 'Grade 1')}
                          </td>
                          <td className="py-3.5 px-3">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60">
                              Active
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            <Link
                              to={`/admin/students?studentId=${encodeURIComponent(c.id)}`}
                              className="inline-flex items-center gap-1 text-xs font-bold text-[#14284B] dark:text-slate-200 hover:text-[#B91C1C]"
                            >
                              <span>Student 360</span>
                              <ExternalLink size={12} />
                            </Link>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400">
                          No students currently enrolled in the roster for this school.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Super-Admin-Only Read-Only Diagnostics Modal (Removed from ordinary school tabs; sensitive keys redacted) */}
          {showDiagnosticsModal && isSuperAdmin && selectedSchool && (
            <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <div className="w-full max-w-3xl max-h-[85vh] flex flex-col bg-slate-950 text-slate-200 rounded-2xl border border-slate-800 shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                      Super-Admin Advanced Diagnostics (Read-Only · Sensitive Fields Redacted)
                    </p>
                    <p className="text-xs font-mono text-emerald-400 mt-0.5">
                      schools/{selectedSchool.id}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          JSON.stringify(redactDiagnosticObject(selectedSchool), null, 2),
                          'raw-json'
                        )
                      }
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11px] text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === 'raw-json' ? <Check size={12} /> : <Copy size={12} />}
                      Copy Redacted JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDiagnosticsModal(false)}
                      className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                      aria-label="Close diagnostics"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-auto p-5 font-mono text-[11px]">
                  <pre className="whitespace-pre-wrap leading-relaxed">
                    {JSON.stringify(redactDiagnosticObject(selectedSchool), null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* View 2: Clean School Directory List View */
        <div className="space-y-6 animate-fadeIn">
          {/* Stats & Actions */}
          <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur border border-slate-200/80 dark:border-slate-800 rounded-3xl p-5 md:p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Select any affiliated school to manage its programmes, billing fees, passcodes, and student roster.
              </p>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void loadSchools()}
                  className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 transition-all"
                >
                  <RefreshCw size={14} /> Refresh
                </button>
                <button
                  type="button"
                  onClick={() => setShowOnboardModal(true)}
                  className="min-h-10 px-4 rounded-xl bg-brand-red hover:bg-red-700 text-white font-black text-xs inline-flex items-center gap-2 shadow-sm transition-all"
                >
                  <Plus size={15} /> Onboard New School
                </button>
              </div>
            </div>

            {/* Metric counters */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/60 dark:border-slate-800">
                <span className="text-slate-500 text-xs block">Total Partner Schools</span>
                <span className="text-2xl font-black text-slate-900 dark:text-white mt-1 block">
                  {totalSchoolsCount}
                </span>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/60 dark:border-slate-800">
                <span className="text-slate-500 text-xs block">Active Institutional Labs</span>
                <span className="text-2xl font-black text-emerald-600 mt-1 block">
                  {activeSchoolsCount}
                </span>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/60 dark:border-slate-800">
                <span className="text-slate-500 text-xs block">Total Undergoing Programmes</span>
                <span className="text-2xl font-black text-brand-red mt-1 block">
                  {totalProgramsCount}
                </span>
              </div>
            </div>
          </div>

          {/* Search bar */}
          <div className="flex items-center gap-3 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl px-4 py-3 shadow-sm">
            <Search size={18} className="text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search partner schools by name, code, administrator email, or state..."
              className="w-full bg-transparent text-xs font-medium focus:outline-none text-slate-900 dark:text-white"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-xs font-bold text-slate-400 hover:text-slate-600"
              >
                Clear
              </button>
            )}
          </div>

          {/* List of Schools */}
          {loading ? (
            <div className="py-16 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
              <Loader2 className="animate-spin" size={18} /> Loading affiliated schools directory...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredSchools.map(school => {
                const programsCount = school.programs?.length || 0;
                const feeAmount = school.billing?.baseAmount;
                const feeCycle = school.billing?.cycle || 'termly';
                const feeMode = school.billing?.mode?.replace('_', ' ') || 'advance termly';

                return (
                  <div
                    key={school.id}
                    onClick={() => setSelectedSchoolId(school.id)}
                    className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-brand-red/50 dark:hover:border-brand-red/50 rounded-3xl p-6 shadow-sm hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-10 min-h-10 rounded-2xl bg-red-50 dark:bg-red-950/40 text-brand-red flex items-center justify-center text-lg">
                          {school.icon || <School size={20} />}
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                          school.status === 'SUSPENDED'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400'
                        }`}>
                          {school.status || 'ACTIVE'}
                        </span>
                      </div>

                      <h3 className="text-base font-black text-slate-900 dark:text-white mt-3 group-hover:text-brand-red transition-colors">
                        {school.name}
                      </h3>

                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
                        <span className="font-mono font-bold text-brand-red">
                          {school.schoolCode || school.id.toUpperCase()}
                        </span>
                        <span>•</span>
                        <span>{school.state || 'Lagos'}</span>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-3 line-clamp-1">
                        Admin: {school.contactEmail || school.email || 'No email set'}
                      </p>
                    </div>

                    <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                        <span>Undergoing Programmes:</span>
                        <strong className="text-brand-red">{programsCount} Active</strong>
                      </div>
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                        <span>Configured Fee:</span>
                        <strong className="font-black text-slate-900 dark:text-white capitalize">
                          {feeAmount ? `${formatNaira(feeAmount)} / ${feeCycle} (${feeMode})` : 'Default Plan'}
                        </strong>
                      </div>

                      <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSupportAccessTarget({
                                id: school.id,
                                uid: (school as any).adminUid || school.id,
                                name: school.name,
                                email: school.contactEmail || school.email,
                                role: 'SCHOOL',
                                schoolId: school.id,
                                schoolName: school.name,
                                phone: school.phone,
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs shadow-2xs transition-all active:scale-95 cursor-pointer"
                          >
                            <UserCheck size={13} />
                            <span>Support Access</span>
                          </button>

                          <button
                            type="button"
                            disabled={issuingTempPassword}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleIssueTempPassword(school);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 text-[#991B1B] dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50 font-bold text-xs transition-all active:scale-95 cursor-pointer disabled:opacity-60"
                            title="Issue one-time 72-hour temporary password for school admin"
                          >
                            <Key size={13} />
                            <span>Temp Pass</span>
                          </button>
                        </div>

                        <div className="flex items-center font-black text-brand-red group-hover:translate-x-1 transition-transform">
                          Manage <ChevronRight size={16} />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Onboard School Modal */}
          {showOnboardModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fadeIn">
              <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-3xl p-6 md:p-8 shadow-2xl border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <h2 className="text-lg font-black text-slate-900 dark:text-white">Onboard New Partner School</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Register a new institution, assign its initial programme, and set billing.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOnboardModal(false)}
                    className="min-h-9 min-w-9 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                  >
                    <X size={18} />
                  </button>
                </div>

                <form onSubmit={handleOnboardSchool} className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>School Name</label>
                      <input
                        required
                        value={onboardForm.name}
                        onChange={e => setOnboardForm(o => ({ ...o, name: e.target.value }))}
                        placeholder="e.g. Apex International School"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>School Code (Optional)</label>
                      <input
                        value={onboardForm.schoolCode}
                        onChange={e => setOnboardForm(o => ({ ...o, schoolCode: e.target.value.toUpperCase() }))}
                        placeholder="e.g. APEX-2026"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>Coordinator / Admin Name</label>
                      <input
                        value={onboardForm.contactName}
                        onChange={e => setOnboardForm(o => ({ ...o, contactName: e.target.value }))}
                        placeholder="e.g. Mrs. Adeleke"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Admin Email</label>
                      <input
                        type="email"
                        required
                        value={onboardForm.contactEmail}
                        onChange={e => setOnboardForm(o => ({ ...o, contactEmail: e.target.value }))}
                        placeholder="admin@apexschool.com"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>Phone</label>
                      <input
                        value={onboardForm.phone}
                        onChange={e => setOnboardForm(o => ({ ...o, phone: e.target.value }))}
                        placeholder="+234..."
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>State</label>
                      <input
                        value={onboardForm.state}
                        onChange={e => setOnboardForm(o => ({ ...o, state: e.target.value }))}
                        placeholder="Lagos"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-3">
                    <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                      Initial Programme & Description
                    </h3>
                    <div>
                      <label className={labelClass}>Programme Title</label>
                      <input
                        value={onboardForm.initialProgramName}
                        onChange={e => setOnboardForm(o => ({ ...o, initialProgramName: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Curriculum Scope & Description</label>
                      <textarea
                        rows={2}
                        value={onboardForm.initialProgramDesc}
                        onChange={e => setOnboardForm(o => ({ ...o, initialProgramDesc: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className={labelClass}>Fee Amount (₦)</label>
                      <input
                        type="number"
                        min="0"
                        value={onboardForm.initialFee}
                        onChange={e => setOnboardForm(o => ({ ...o, initialFee: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Billing Frequency</label>
                      <select
                        value={onboardForm.cycle}
                        onChange={e => setOnboardForm(o => ({ ...o, cycle: e.target.value as any }))}
                        className={inputClass}
                      >
                        <option value="termly">Termly (12 Weeks)</option>
                        <option value="monthly">Monthly (4 Weeks)</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelClass}>Payment Mode</label>
                      <select
                        value={onboardForm.mode}
                        onChange={e => setOnboardForm(o => ({ ...o, mode: e.target.value as any }))}
                        className={inputClass}
                      >
                        <option value="advance_termly">Advance Termly</option>
                        <option value="advance_monthly">Advance Monthly</option>
                        <option value="post_termly">Post Termly</option>
                        <option value="post_monthly">Post Monthly</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowOnboardModal(false)}
                      className="min-h-11 px-5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={onboardingSaving}
                      className="min-h-11 px-6 rounded-xl bg-brand-red text-white text-xs font-black inline-flex items-center gap-2 shadow-sm"
                    >
                      {onboardingSaving ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
                      Onboard School
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* School Restriction & Unlock Modals (Mandatory Reasons + Preview + Audit) */}
      {selectedSchool && (
        <>
          <ApplyRestrictionModal
            open={showSchoolLockModal}
            targets={[
              {
                subscriptionId: `school:${selectedSchool.id}`,
                accountType: 'SCHOOL',
                accountId: selectedSchool.id,
                accountName: selectedSchool.name,
                schoolId: selectedSchool.id,
                liveAmountDue: Number(
                  (selectedSchool.billing as any)?.remainingBalance ??
                    (selectedSchool.billing as any)?.amount ??
                    (billingForm as any)?.baseFee ??
                    0
                ),
              },
            ]}
            onClose={() => setShowSchoolLockModal(false)}
            onSuccess={() => {
              void loadSchools();
            }}
          />
          <UnlockRestrictionsModal
            open={showSchoolUnlockModal}
            target={{
              subscriptionId: `school:${selectedSchool.id}`,
              accountType: 'SCHOOL',
              accountId: selectedSchool.id,
              accountName: selectedSchool.name,
              schoolId: selectedSchool.id,
              liveAmountDue: Number(
                (selectedSchool.billing as any)?.remainingBalance ??
                  (selectedSchool.billing as any)?.amount ??
                  (billingForm as any)?.baseFee ??
                  0
              ),
            }}
            onClose={() => setShowSchoolUnlockModal(false)}
            onSuccess={() => {
              void loadSchools();
            }}
          />
        </>
      )}

      <SchoolSupportAccessModal
        isOpen={Boolean(supportAccessTarget)}
        target={supportAccessTarget}
        onClose={() => setSupportAccessTarget(null)}
      />

      {issuedTempCredential && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  One-Time Temporary Password Issued
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  {issuedTempCredential.schoolName} ({issuedTempCredential.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIssuedTempCredential(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 flex items-center justify-between gap-3">
              <code className="text-sm font-mono font-bold text-[#991B1B] dark:text-red-400 select-all">
                {issuedTempCredential.temporaryPassword}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(issuedTempCredential.temporaryPassword);
                  toast.success('Temporary password copied to clipboard.');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
              >
                <Copy size={13} />
                Copy
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
              This password is unique to this school, is never stored in plain text, expires in{' '}
              <strong>72 hours</strong> (
              {new Date(issuedTempCredential.expiresAt).toLocaleString()}), and forces a password
              change immediately on first sign-in. Share it securely—it will not be shown again.
            </p>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setIssuedTempCredential(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-zinc-100 text-white dark:text-slate-900 text-xs font-bold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminSchools;
