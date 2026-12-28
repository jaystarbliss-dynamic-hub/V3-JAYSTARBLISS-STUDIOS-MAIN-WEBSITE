import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, limit, onSnapshot, query, updateDoc, setDoc, serverTimestamp, addDoc } from 'firebase/firestore';
import { 
  Download, X, Search, Filter, Save, Database, 
  Copy, CheckCircle2, Building2, Loader2,
  GraduationCap, Briefcase, MessageSquare, ChevronDown, 
  ChevronRight, Check, Lightbulb, ExternalLink,
  Mail, Send, Plus, Trash2, Code2, ShieldAlert, CreditCard
} from 'lucide-react';
import { db, auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import SEO from '../../components/ui/SEO';
import { SiteRouteSelect } from '../../components/admin/SiteRouteSelect';
import { AdmissionsWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import {
  CANONICAL_CLASSES,
  normalizeSchoolProgrammeRecord,
  type NormalizedSchoolProgramme,
} from '../../lib/schoolProgrammeEntitlement';

export type LeadStage = 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'CONVERTED' | 'LOST' | 'CLOSED';

const STAGES: { value: LeadStage; label: string; color: string }[] = [
  { value: 'NEW', label: 'New', color: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300' },
  { value: 'CONTACTED', label: 'Contacted', color: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' },
  { value: 'QUALIFIED', label: 'Qualified', color: 'bg-[#14284B]/10 text-[#14284B] dark:bg-slate-800 dark:text-slate-200' },
  { value: 'CONVERTED', label: 'Converted', color: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' },
  { value: 'LOST', label: 'Lost', color: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300' },
  { value: 'CLOSED', label: 'Closed', color: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' }
];

const CATEGORIES = [
  { id: 'ALL', label: 'All Lead Categories', icon: MessageSquare },
  { id: 'SCHOOL_PARTNERSHIP_PROPOSAL', label: 'School Partnerships', icon: Building2 },
  { id: 'PARENT_ENQUIRY', label: 'Parent Admissions', icon: GraduationCap },
  { id: 'TUTOR_APPLICATION', label: 'Tutor Applications', icon: Briefcase },
  { id: 'PROJECT_REQUEST', label: 'Project Requests', icon: Lightbulb },
  { id: 'GENERAL', label: 'General Inquiries', icon: MessageSquare }
];

const toDate = (value: any) => value?.toDate ? value.toDate() : value ? new Date(value) : null;
const formatDate = (value: any, time = false) => { 
  const date = toDate(value); 
  return date && !Number.isNaN(date.getTime()) 
    ? date.toLocaleString('en-NG', time ? { dateStyle: 'medium', timeStyle: 'short' } : { year: 'numeric', month: 'short', day: 'numeric' }) 
    : '—'; 
};

const escapeCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
const displayKey = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const serialise = (value: unknown): string => { 
  if (value == null) return '—'; 
  if (value && typeof (value as any).toDate === 'function') return formatDate(value, true); 
  if (value instanceof Date) return value.toLocaleString('en-NG'); 
  if (Array.isArray(value)) return value.map(serialise).join(', '); 
  if (typeof value === 'object') return JSON.stringify(value, null, 2); 
  return String(value); 
};

const inputClass = 'w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-red focus:border-brand-red transition-all';

const AdminInquiries: React.FC = () => {
  const { toast } = useToast();
  const [inquiries, setInquiries] = useState<any[]>([]); 
  const [loading, setLoading] = useState(true); 
  const [selected, setSelected] = useState<any | null>(null); 
  const [search, setSearch] = useState(''); 
  const [stageFilter, setStageFilter] = useState<'ALL' | LeadStage>('ALL'); 
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [saving, setSaving] = useState(false); 
  const [approvingId, setApprovingId] = useState<string | null>(null); 
  const [copied, setCopied] = useState(false);
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [approvedProgramsDraft, setApprovedProgramsDraft] = useState<NormalizedSchoolProgramme[]>([]);
  const [estimatedLearnersDraft, setEstimatedLearnersDraft] = useState<number>(50);
  const [billingCycleDraft, setBillingCycleDraft] = useState<'termly' | 'monthly' | 'annual'>('termly');
  const [billingNotesDraft, setBillingNotesDraft] = useState<string>(
    'Initial programme payment required to activate school operations.'
  );
  const [rejectionReasonDraft, setRejectionReasonDraft] = useState<string>('');
  const [showRejectConfirm, setShowRejectConfirm] = useState(false);
  
  // Accordion state inside lead drawer
  const [openSection, setOpenSection] = useState<'details' | 'crm' | 'email' | 'raw'>('details');

  const [draft, setDraft] = useState({ 
    status: 'NEW' as LeadStage, 
    assignedTo: '', 
    nextFollowUp: '', 
    internalNotes: '' 
  });

  // Resend Email Composer State
  const [emailDraft, setEmailDraft] = useState({
    subject: '',
    message: '',
    actionUrl: '',
    actionText: ''
  });
  const [sendingEmail, setSendingEmail] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(query(collection(db, 'inquiries'), limit(250)), snap => { 
      setInquiries(snap.docs.map(item => ({ id: item.id, ...item.data() }))); 
      setLoading(false); 
    }, error => { 
      console.error(error); 
      setLoading(false); 
      toast.error('Could not load the inquiries pipeline.'); 
    });
    return () => unsub();
  }, [toast]);

  useEffect(() => { 
    if (selected) {
      setDraft({ 
        status: String(selected.status || 'NEW').toUpperCase() as LeadStage, 
        assignedTo: selected.assignedTo || '', 
        nextFollowUp: selected.nextFollowUp || '', 
        internalNotes: selected.internalNotes || '' 
      }); 

      const subjectName = selected.inquirySubject || selected.subject || selected.type || 'Inquiry';
      setEmailDraft({
        subject: `Re: ${subjectName} — Jaystarbliss Studios`,
        message: `Hello ${selected.name || selected.contactName || 'there'},\n\nThank you for reaching out to Jaystarbliss Studios. We have reviewed your request regarding "${subjectName}" and would love to assist you.\n\nPlease feel free to reply directly to this email if you have any additional questions or specific scheduling requirements.\n\nWarm regards,\nJaystarbliss Admissions & Academic Team\nhttps://jaystarblissstudios.com`,
        actionUrl: 'https://jaystarblissstudios.com/portal',
        actionText: 'Access Student/Staff Portal'
      });
    }
  }, [selected]);

  const handleSendClientEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected?.email) {
      toast.error('This lead does not have a valid email address.');
      return;
    }
    if (!emailDraft.subject.trim() || !emailDraft.message.trim()) {
      toast.error('Please provide both subject and message body.');
      return;
    }

    setSendingEmail(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/.netlify/functions/send-client-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          action: 'direct_email',
          to: selected.email,
          recipientName: selected.name || selected.contactName || 'Valued Client',
          subject: emailDraft.subject.trim(),
          message: emailDraft.message.trim(),
          actionUrl: emailDraft.actionUrl.trim() || undefined,
          actionText: emailDraft.actionText.trim() || undefined
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to deliver email.');

      // Update lead stage to CONTACTED if it was NEW
      if (selected.status === 'NEW') {
        const docRef = doc(db, 'inquiries', selected.id);
        await updateDoc(docRef, {
          status: 'CONTACTED',
          updatedAt: serverTimestamp()
        }).catch(() => undefined);
        setSelected((prev: any) => ({ ...prev, status: 'CONTACTED' }));
      }

      toast.success(`Email dispatched successfully to ${selected.email} via Resend!`);
    } catch (err: any) {
      console.error('Email sending error:', err);
      toast.error(err.message || 'Could not send email.');
    } finally {
      setSendingEmail(false);
    }
  };

  // Counts by stage
  const stageCounts = useMemo(() => {
    return inquiries.reduce<Record<string, number>>((acc, item) => { 
      const key = String(item.status || 'NEW').toUpperCase(); 
      acc.ALL = (acc.ALL || 0) + 1; 
      acc[key] = (acc[key] || 0) + 1; 
      return acc; 
    }, {});
  }, [inquiries]);

  // Counts by category
  const categoryCounts = useMemo(() => {
    return inquiries.reduce<Record<string, number>>((acc, item) => {
      const type = String(item.type || item.inquirySubject || 'GENERAL').toUpperCase();
      acc.ALL = (acc.ALL || 0) + 1;
      acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {});
  }, [inquiries]);

  // Filtered leads
  const filtered = useMemo(() => { 
    const q = search.trim().toLowerCase(); 
    return [...inquiries]
      .sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0))
      .filter(item => { 
        const itemStage = String(item.status || 'NEW').toUpperCase(); 
        if (stageFilter !== 'ALL' && itemStage !== stageFilter) return false; 

        const itemType = String(item.type || item.inquirySubject || 'GENERAL').toUpperCase();
        if (categoryFilter !== 'ALL' && !itemType.includes(categoryFilter) && categoryFilter !== itemType) {
          return false;
        }

        if (!q) return true;
        return Object.values(item).some(val => serialise(val).toLowerCase().includes(q));
      }); 
  }, [inquiries, search, stageFilter, categoryFilter]);

  const quickStage = async (item: any, next: LeadStage) => { 
    try { 
      await updateDoc(doc(db, 'inquiries', item.id), { 
        status: next, 
        updatedBy: auth.currentUser?.uid || null, 
        updatedAt: serverTimestamp() 
      }); 
      await addDoc(collection(db, 'activityLogs'), { 
        type: 'inquiry_stage_changed', 
        action: 'INQUIRY_STAGE_CHANGED', 
        inquiryId: item.id, 
        actorId: auth.currentUser?.uid || null, 
        previousStatus: item.status || 'NEW', 
        nextStatus: next, 
        leadSnapshot: item, 
        timestamp: serverTimestamp() 
      }).catch(() => undefined); 
      toast.success(`Stage updated to ${next}`);
    } catch (error: any) { 
      toast.error(error?.message || 'Could not update lead stage.'); 
    } 
  };

  const openPartnershipApprovalModal = (item: any) => {
    if (String(item.type || '').toUpperCase() !== 'SCHOOL_PARTNERSHIP_PROPOSAL') return;
    setSelected(item);

    const parsedEstimate = Math.max(
      1,
      Number(String(item.estimatedStudents || '50').replace(/[^0-9]/g, '')) || 50
    );
    setEstimatedLearnersDraft(parsedEstimate);
    setBillingCycleDraft('termly');
    setBillingNotesDraft('Initial programme payment required to activate school operations.');
    setRejectionReasonDraft('');
    setShowRejectConfirm(false);

    const existingApproved = Array.isArray(item.approvedPrograms) && item.approvedPrograms.length > 0
      ? item.approvedPrograms
      : null;

    if (existingApproved) {
      setApprovedProgramsDraft(
        existingApproved.map((p: any, idx: number) => normalizeSchoolProgrammeRecord(p, idx))
      );
    } else {
      const requestedTitles: string[] =
        Array.isArray(item.programsOfInterest) && item.programsOfInterest.length > 0
          ? item.programsOfInterest
          : Array.isArray(item.programIds) && item.programIds.length > 0
          ? item.programIds
          : ['School Technology & Innovation Track'];

      const targetClasses: string[] =
        Array.isArray(item.targetClasses) && item.targetClasses.length > 0
          ? item.targetClasses
          : [...CANONICAL_CLASSES];

      const defaultClassRange =
        targetClasses.length > 0
          ? `${targetClasses[0]} - ${targetClasses[targetClasses.length - 1]}`
          : 'Grade 1 - Grade 12';

      const todayStr = new Date().toISOString().slice(0, 10);
      const endDateStr = new Date(Date.now() + 84 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      setApprovedProgramsDraft(
        requestedTitles.map((title, idx) =>
          normalizeSchoolProgrammeRecord(
            {
              id: (Array.isArray(item.programIds) && item.programIds[idx]) || `prog_${idx + 1}_${Date.now()}`,
              name: title,
              description: `${title} delivered under ${item.deliveryTier || 'School Partnership Programme'}`,
              level: defaultClassRange,
              classRange: defaultClassRange,
              targetClasses,
              status: 'ACTIVE',
              durationMode: 'fixed_date',
              startDate: todayStr,
              endDate: endDateStr,
              billingModel: 'package',
              baseFee: 250000,
              amountPerHead: 5000,
              billingFrequency: 'termly',
              defaultPaymentMode: 'advance_termly',
              hasEdclub: false,
              hasResources: true,
              hasAssessments: true,
              hasLiveClasses: true,
              // Explicitly false by default per Section 4 & Section 7
              hasCodingLab: false,
            },
            idx
          )
        )
      );
    }

    setShowApprovalModal(true);
  };

  const approveSchool = (item: any) => {
    openPartnershipApprovalModal(item);
  };

  const totalDraftInstitutionalFee = useMemo(() => {
    return approvedProgramsDraft.reduce((sum, p) => {
      if (p.billingModel === 'per_head') {
        return sum + Math.max(0, Number(p.amountPerHead || 0)) * Math.max(1, estimatedLearnersDraft);
      }
      return sum + Math.max(0, Number(p.baseFee || 0));
    }, 0);
  }, [approvedProgramsDraft, estimatedLearnersDraft]);

  const handleConfirmPartnershipApproval = async () => {
    if (!selected) return;
    if (approvedProgramsDraft.length === 0) {
      toast.error('Please configure at least one approved programme before approving.');
      return;
    }

    for (const prog of approvedProgramsDraft) {
      if (!prog.name.trim()) {
        toast.error('Each approved programme must have a programme name.');
        return;
      }
      const fee = prog.billingModel === 'per_head' ? Number(prog.amountPerHead || 0) : Number(prog.baseFee || 0);
      if (fee < 0) {
        toast.error(`Fee for "${prog.name}" cannot be negative.`);
        return;
      }
    }

    setApprovingId(selected.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Your admin session has expired. Please sign in again.');

      const normalizedApproved = approvedProgramsDraft.map((p, idx) =>
        normalizeSchoolProgrammeRecord(
          {
            ...p,
            hasCodingLab: Boolean(p.hasCodingLab === true),
          },
          idx
        )
      );

      const response = await fetch('/.netlify/functions/admin-approve-school-partnership', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inquiryId: selected.id,
          action: 'approve',
          approvedPrograms: normalizedApproved,
          estimatedLearnersCount: estimatedLearnersDraft,
          billingCycle: billingCycleDraft,
          billingNotes: billingNotesDraft,
        }),
      });

      const payload = await response.json().catch(() => ({}));

      // Client Firestore fallback when Admin SDK is unconfigured in local preview
      if (!response.ok && (response.status === 503 || payload?.fallbackAllowed)) {
        const now = new Date();
        const nowIso = now.toISOString();
        const schoolName = String(selected.schoolName || selected.name || 'Partner School').trim();
        const contactName = String(selected.name || 'School Coordinator').trim();
        const email = String(selected.email || '').trim().toLowerCase();
        const userUid = String(selected.applicantUid || `sch_user_${selected.id}`).trim();
        const schoolId = String(
          selected.schoolId ||
            `sch_${schoolName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}_${Date.now().toString().slice(-4)}`
        ).trim();
        const schoolCode = `JSB-${schoolName
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 4)
          .padEnd(4, 'X')}-${Math.floor(1000 + Math.random() * 9000)}`;
        const planSummaryName =
          normalizedApproved.map((p) => p.name).join(' + ') || 'School Learning Partnership';
        const durationWeeks =
          billingCycleDraft === 'monthly' ? 4 : billingCycleDraft === 'annual' ? 48 : 12;

        const initialBillingPayload = {
          planId: 'school_partnership_plan',
          planName: planSummaryName,
          baseAmount: totalDraftInstitutionalFee,
          amountPaid: 0,
          remainingBalance: totalDraftInstitutionalFee,
          cycle: billingCycleDraft,
          durationWeeks,
          mode: 'advance_termly',
          status: 'LOCKED',
          initialPaymentRequired: true,
          nextDueDate: nowIso,
          notes: billingNotesDraft,
          updatedAt: nowIso,
        };

        await Promise.all([
          setDoc(
            doc(db, 'schools', schoolId),
            {
              id: schoolId,
              schoolId,
              schoolCode,
              code: schoolCode,
              name: schoolName,
              schoolName,
              coordinator: contactName,
              contactName,
              email,
              contactEmail: email,
              phone: selected.phone || '',
              address: selected.address || '',
              addressCity: selected.addressCity || '',
              state: selected.state || '',
              deliveryTier: selected.deliveryTier || 'Standard Partnership',
              plan: planSummaryName,
              estimatedStudents: selected.estimatedStudents || String(estimatedLearnersDraft),
              labDays: selected.preferredDays || 'Mon - Fri',
              targetClasses: Array.isArray(selected.targetClasses) ? selected.targetClasses : [],
              programs: normalizedApproved,
              billing: initialBillingPayload,
              status: 'APPROVED_AWAITING_PAYMENT',
              onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
              partnershipStatus: 'APPROVED_AWAITING_PAYMENT',
              paymentStatus: 'UNPAID',
              adminUid: userUid,
              inquiryId: selected.id,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'users', userUid),
            {
              uid: userUid,
              name: contactName,
              fullName: contactName,
              email,
              role: 'SCHOOL',
              schoolId,
              schoolCode,
              schoolName,
              accountStatus: 'ACTIVE',
              onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
              applicationStatus: 'APPROVED_AWAITING_PAYMENT',
              billing: initialBillingPayload,
              updatedAt: nowIso,
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'billingSubscriptions', `school_${schoolId}`),
            {
              id: `school_${schoolId}`,
              accountType: 'SCHOOL',
              accountId: schoolId,
              accountName: schoolName,
              recipientEmail: email,
              schoolId,
              billingResponsibility: 'SCHOOL',
              status: 'LOCKED',
              onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
              initialPaymentRequired: true,
              planId: 'school_partnership_plan',
              planName: planSummaryName,
              amount: totalDraftInstitutionalFee,
              amountPaid: 0,
              remainingBalance: totalDraftInstitutionalFee,
              currency: 'NGN',
              billingCycle: billingCycleDraft,
              durationWeeks,
              nextDueAt: nowIso,
              gracePeriodDays: 0,
              graceEndsAt: new Date(now.getTime() - 60000).toISOString(),
              lockdownActivatedAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'accountRestrictions', `initial_payment_school_${schoolId}`),
            {
              restrictionId: `initial_payment_school_${schoolId}`,
              targetAccountId: schoolId,
              targetAccountType: 'SCHOOL',
              accountName: schoolName,
              schoolId,
              relatedSubscriptionId: `school_${schoolId}`,
              restrictionType: 'AUTOMATED_PAYMENT_LOCKDOWN',
              status: 'ACTIVE',
              isActive: true,
              reasonCode: 'INSTITUTIONAL_SUBSCRIPTION_OVERDUE',
              reasonLabel: 'Initial Programme Payment Required',
              userFacingMessage: `Your school partnership for ${schoolName} has been approved and your programmes (${planSummaryName}) are configured. Please complete your initial programme payment of ₦${totalDraftInstitutionalFee.toLocaleString()} in the Billing Center to unlock learner onboarding, resources, assessments, and Coding Lab.`,
              effectiveAt: nowIso,
              expiresAt: null,
              cascadesToLinkedLearners: true,
              appliedAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          ),
          updateDoc(doc(db, 'inquiries', selected.id), {
            status: 'CONVERTED',
            applicationStatus: 'APPROVED_AWAITING_PAYMENT',
            onboardingStatus: 'APPROVED_AWAITING_PAYMENT',
            schoolId,
            schoolCode,
            applicantUid: userUid,
            approvedPrograms: normalizedApproved,
            totalApprovedFee: totalDraftInstitutionalFee,
            updatedAt: serverTimestamp(),
          }),
        ]);

        toast.success(
          `${schoolName} partnership approved! Programmes configured and Billing Center invoice (₦${totalDraftInstitutionalFee.toLocaleString()}) initialized.`
        );
        setShowApprovalModal(false);
        setSelected(null);
        return;
      }

      if (!response.ok) throw new Error(payload.error || 'School partnership approval failed.');

      if (payload.passwordSetupLink) {
        await navigator.clipboard?.writeText(payload.passwordSetupLink).catch(() => undefined);
      }
      toast.success(
        `${selected.schoolName || 'School'} approved (${normalizedApproved.length} programme(s) configured). Status: Awaiting Initial Payment in Billing Center.`
      );
      setShowApprovalModal(false);
      setSelected(null);
    } catch (error: any) {
      toast.error(error?.message || 'Could not approve school partnership.');
    } finally {
      setApprovingId(null);
    }
  };

  const handleRejectPartnership = async () => {
    if (!selected) return;
    setApprovingId(selected.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch('/.netlify/functions/admin-approve-school-partnership', {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inquiryId: selected.id,
          action: 'reject',
          rejectionReason:
            rejectionReasonDraft.trim() || 'Application was not approved for the current academic term.',
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok && (response.status === 503 || payload?.fallbackAllowed)) {
        const applicantUid = String(selected.applicantUid || '').trim();
        await updateDoc(doc(db, 'inquiries', selected.id), {
          status: 'CLOSED',
          applicationStatus: 'REJECTED',
          onboardingStatus: 'REJECTED',
          rejectionReason:
            rejectionReasonDraft.trim() || 'Application was not approved for the current academic term.',
          updatedAt: serverTimestamp(),
        });
        if (applicantUid) {
          await setDoc(
            doc(db, 'users', applicantUid),
            {
              onboardingStatus: 'REJECTED',
              applicationStatus: 'REJECTED',
              accountStatus: 'REJECTED',
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          ).catch(() => undefined);
        }
      } else if (!response.ok) {
        throw new Error(payload.error || 'Unable to reject partnership application.');
      }

      toast.success('Partnership application marked as Rejected.');
      setShowApprovalModal(false);
      setSelected(null);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to reject application.');
    } finally {
      setApprovingId(null);
    }
  };

  const saveDrawerDraft = async () => { 
    if (!selected) return; 
    setSaving(true); 
    try { 
      const previousStatus = String(selected.status || 'NEW').toUpperCase(); 
      await updateDoc(doc(db, 'inquiries', selected.id), { 
        status: draft.status, 
        assignedTo: draft.assignedTo.trim(), 
        nextFollowUp: draft.nextFollowUp || null, 
        internalNotes: draft.internalNotes.trim(), 
        updatedBy: auth.currentUser?.uid || null, 
        updatedAt: serverTimestamp() 
      }); 

      await addDoc(collection(db, 'activityLogs'), { 
        type: 'inquiry_updated', 
        action: 'INQUIRY_UPDATED', 
        inquiryId: selected.id, 
        actorId: auth.currentUser?.uid || null, 
        previousStatus, 
        nextStatus: draft.status, 
        leadSnapshot: selected, 
        changes: draft, 
        timestamp: serverTimestamp() 
      }).catch(() => undefined); 

      setSelected((prev: any) => ({ ...prev, ...draft })); 
      toast.success('Lead pipeline record updated.'); 
    } catch (error: any) { 
      toast.error(error?.message || 'Could not update lead.'); 
    } finally { 
      setSaving(false); 
    } 
  };

  const exportCsv = () => { 
    const keySet = new Set<string>(); 
    filtered.forEach(item => Object.keys(item).forEach(key => keySet.add(key))); 
    const headers = Array.from(keySet); 
    const rows = filtered.map(item => headers.map(key => serialise(item[key]))); 
    const blob = new Blob([[headers.map(escapeCsv).join(','), ...rows.map(row => row.map(escapeCsv).join(','))].join('\n')], { type: 'text/csv;charset=utf-8;' }); 
    const url = URL.createObjectURL(blob); 
    const link = document.createElement('a'); 
    link.href = url; 
    link.download = `jaystarbliss_leads_${new Date().toISOString().slice(0, 10)}.csv`; 
    link.click(); 
    URL.revokeObjectURL(url); 
    toast.success(`Exported ${filtered.length} lead records.`); 
  };

  const copyAllJson = async () => { 
    if (!selected) return; 
    await navigator.clipboard.writeText(JSON.stringify(selected, (_key, value) => value && typeof value.toDate === 'function' ? value.toDate().toISOString() : value, 2)); 
    setCopied(true); 
    setTimeout(() => setCopied(false), 1800); 
    toast.success('Full lead payload copied to clipboard.'); 
  };

  const getCategoryBadge = (item: any) => {
    const type = String(item.type || item.inquirySubject || 'GENERAL').toUpperCase();
    if (type.includes('SCHOOL') || type.includes('PARTNERSHIP')) {
      return { label: 'School Partnership', color: 'bg-red-50 text-brand-red dark:bg-red-950/40 dark:text-red-300', icon: Building2 };
    }
    if (type.includes('PARENT') || type.includes('ADMISSION')) {
      return { label: 'Parent Admission', color: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300', icon: GraduationCap };
    }
    if (type.includes('TUTOR') || type.includes('STAFF')) {
      return { label: 'Tutor Application', color: 'bg-[#14284B]/10 text-[#14284B] dark:bg-slate-800 dark:text-slate-200', icon: Briefcase };
    }
    if (type.includes('PROJECT')) {
      return { label: 'Project Request', color: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300', icon: Lightbulb };
    }
    return { label: 'General Inquiry', color: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300', icon: MessageSquare };
  };

  return (
    <div className="space-y-4 max-w-7xl mx-auto pb-12">
      <SEO title="Inquiries & Lead Pipeline | Admin" description="Manage captured leads, school proposals, and admissions." noindex={true} />

      <AdmissionsWorkspaceNav
        actions={
          <button
            type="button"
            onClick={exportCsv}
            className="min-h-9 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
          >
            <Download size={14} /> Export CSV
          </button>
        }
      />

      {/* Control Bar with Dropdown Selectors & Search */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-3 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
          
          {/* Category Dropdown List Box */}
          <div className="sm:col-span-4">
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
              Filter Category
            </label>
            <div className="relative">
              <select
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
                className="w-full min-h-9 pl-3 pr-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-bold focus:ring-2 focus:ring-brand-red focus:border-brand-red outline-none appearance-none cursor-pointer"
              >
                {CATEGORIES.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label} {categoryCounts[cat.id] ? `(${categoryCounts[cat.id]})` : ''}
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
            </div>
          </div>

          {/* Stage Dropdown List Box */}
          <div className="sm:col-span-4">
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
              Pipeline Stage
            </label>
            <div className="relative">
              <select
                value={stageFilter}
                onChange={e => setStageFilter(e.target.value as any)}
                className="w-full min-h-9 pl-3 pr-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-bold focus:ring-2 focus:ring-brand-red focus:border-brand-red outline-none appearance-none cursor-pointer"
              >
                <option value="ALL">All Stages ({stageCounts.ALL || 0})</option>
                {STAGES.map(stg => (
                  <option key={stg.value} value={stg.value}>
                    {stg.label} ({stageCounts[stg.value] || 0})
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
            </div>
          </div>

          {/* Search Box */}
          <div className="sm:col-span-4">
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
              Instant Search
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Name, email, phone, details…"
                className="w-full min-h-9 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-medium focus:ring-2 focus:ring-brand-red focus:border-brand-red outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

        </div>

        {/* Quick count chips row */}
        <div className="flex items-center gap-1.5 mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 overflow-x-auto text-[11px]">
          <span className="text-slate-400 font-bold uppercase text-[9px] mr-1">Stages:</span>
          {STAGES.map(stg => {
            const count = stageCounts[stg.value] || 0;
            const isSelected = stageFilter === stg.value;
            return (
              <button
                key={stg.value}
                type="button"
                onClick={() => setStageFilter(isSelected ? 'ALL' : stg.value)}
                className={`px-2.5 py-0.5 rounded-full font-bold whitespace-nowrap transition-all text-[10px] flex items-center gap-1 ${
                  isSelected 
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm' 
                    : `${stg.color} hover:opacity-80`
                }`}
              >
                <span>{stg.label}</span>
                <span className="opacity-70 font-mono">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Table / Directory List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="animate-spin" size={16} /> Loading lead records…
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-400">
            No inquiries or leads match the selected criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[860px]">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase font-black text-[10px]">
                <tr>
                  <th className="py-3 px-3.5">Lead / Contact</th>
                  <th className="py-3 px-3.5">Category & Subject</th>
                  <th className="py-3 px-3.5">Stage</th>
                  <th className="py-3 px-3.5">Owner & Follow-up</th>
                  <th className="py-3 px-3.5">Received</th>
                  <th className="py-3 px-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filtered.map(item => {
                  const currentStage = String(item.status || 'NEW').toUpperCase() as LeadStage;
                  const isSchoolProposal = String(item.type || '').toUpperCase() === 'SCHOOL_PARTNERSHIP_PROPOSAL';
                  const isConverted = Boolean(item.schoolId);
                  const badge = getCategoryBadge(item);
                  const Icon = badge.icon;

                  return (
                    <tr 
                      key={item.id} 
                      className={`hover:bg-slate-50/60 dark:hover:bg-slate-950/40 transition-colors cursor-pointer ${
                        selected?.id === item.id ? 'bg-red-50/30 dark:bg-red-950/10' : ''
                      }`}
                      onClick={() => setSelected(item)}
                    >
                      {/* Lead Contact Info */}
                      <td className="py-3 px-3.5 max-w-[220px]">
                        <div className="font-bold text-slate-900 dark:text-white truncate">
                          {item.name || item.fullName || 'Unnamed Contact'}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate flex items-center gap-1 mt-0.5">
                          {item.email && <span className="truncate">{item.email}</span>}
                        </div>
                        {item.phone && (
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            {item.phone}
                          </div>
                        )}
                      </td>

                      {/* Category & Subject */}
                      <td className="py-3 px-3.5 max-w-[200px]">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.color}`}>
                          <Icon size={11} /> {badge.label}
                        </span>
                        {item.schoolName && (
                          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mt-1 truncate">
                            {item.schoolName}
                          </div>
                        )}
                        {item.message && (
                          <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                            "{item.message}"
                          </div>
                        )}
                      </td>

                      {/* Pipeline Stage Selector */}
                      <td className="py-3 px-3.5" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={currentStage}
                            onChange={e => void quickStage(item, e.target.value as LeadStage)}
                            className="min-h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-brand-red"
                          >
                            {STAGES.map(stg => (
                              <option key={stg.value} value={stg.value}>{stg.label}</option>
                            ))}
                          </select>
                          {isConverted && (
                            <span className="text-emerald-600" title="School account created">
                              <CheckCircle2 size={14} />
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Assigned Owner & Next Follow up */}
                      <td className="py-3 px-3.5 text-slate-600 dark:text-slate-400 text-[11px]">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {item.assignedTo || '—'}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {item.nextFollowUp ? `Due ${item.nextFollowUp}` : 'No date set'}
                        </div>
                      </td>

                      {/* Received Date */}
                      <td className="py-3 px-3.5 text-slate-400 text-[11px] whitespace-nowrap">
                        {formatDate(item.createdAt)}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-3.5 text-right" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          {isSchoolProposal && !isConverted && (
                            <button
                              type="button"
                              disabled={approvingId === item.id}
                              onClick={() => void approveSchool(item)}
                              className="min-h-7 px-2.5 rounded-lg bg-brand-red hover:bg-red-700 text-white text-[10px] font-black inline-flex items-center gap-1 shadow-sm transition-all"
                            >
                              {approvingId === item.id ? <Loader2 className="animate-spin" size={11} /> : <Building2 size={11} />}
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelected(item)}
                            className="min-h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-bold inline-flex items-center gap-1"
                          >
                            Details <ChevronRight size={11} />
                          </button>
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

      {/* Slide-over / Modal Lead Workspace */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs p-0 sm:p-4 animate-fadeIn">
          <div className="h-full sm:h-auto sm:max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-none sm:rounded-3xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col">
            
            {/* Drawer Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 sticky top-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur z-10">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-brand-red">
                  <Database size={12} /> Lead Record #{selected.id?.slice(0, 8)}
                </div>
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate mt-0.5">
                  {selected.name || selected.fullName || 'Unnamed Lead'}
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Received {formatDate(selected.createdAt, true)}
                </p>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={copyAllJson}
                  className="min-h-8 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  {copied ? 'Copied' : 'JSON'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="min-h-8 min-w-8 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Drawer Content */}
            <div className="p-4 sm:p-6 space-y-4 text-xs flex-1">
              
              {/* Quick Contact Ribbon */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                  <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-0.5">Email Address</span>
                  {selected.email ? (
                    <a href={`mailto:${selected.email}`} className="font-bold text-brand-red hover:underline break-all">
                      {selected.email}
                    </a>
                  ) : (
                    <span className="text-slate-400 font-medium">Not provided</span>
                  )}
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                  <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-0.5">Phone Contact</span>
                  {selected.phone ? (
                    <a href={`tel:${selected.phone}`} className="font-bold text-slate-800 dark:text-slate-200 hover:underline">
                      {selected.phone}
                    </a>
                  ) : (
                    <span className="text-slate-400 font-medium">Not provided</span>
                  )}
                </div>
              </div>

              {/* School Partnership Proposal Action & Application Summary */}
              {String(selected.type || '').toUpperCase() === 'SCHOOL_PARTNERSHIP_PROPOSAL' && (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-red-50 to-orange-50 dark:from-red-950/30 dark:to-orange-950/20 border border-red-200 dark:border-red-900/50 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-600 text-white">
                          {selected.onboardingStatus || selected.applicationStatus || (selected.schoolId ? 'APPROVED_AWAITING_PAYMENT' : 'PENDING_APPROVAL')}
                        </span>
                        {selected.applicantUid && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                            Account Registered
                          </span>
                        )}
                      </div>
                      <h3 className="font-black text-slate-900 dark:text-white text-xs mt-1.5">
                        {selected.schoolId
                          ? `Approved School Record: ${selected.schoolCode || selected.schoolId}`
                          : 'School Partnership Programme Review & Approval'}
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        Configure approved programmes, class cohorts, term billing, and module entitlements (including Coding Lab opt-in).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={approvingId === selected.id}
                      onClick={() => openPartnershipApprovalModal(selected)}
                      className="min-h-9 px-3.5 rounded-xl bg-brand-red hover:bg-red-700 text-white font-black text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-all flex-shrink-0 cursor-pointer"
                    >
                      {approvingId === selected.id ? <Loader2 className="animate-spin" size={13} /> : <Building2 size={13} />}
                      {selected.schoolId ? 'Reconfigure Programmes' : 'Configure & Approve Partnership'}
                    </button>
                  </div>

                  {/* Quick Application Breakdown */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-2 border-t border-red-200/60 dark:border-red-900/40">
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">Requested Programmes:</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {Array.isArray(selected.programsOfInterest) && selected.programsOfInterest.length > 0
                          ? selected.programsOfInterest.join(', ')
                          : Array.isArray(selected.programIds) && selected.programIds.length > 0
                          ? selected.programIds.join(', ')
                          : 'Not specified'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">Target Learner Classes:</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {Array.isArray(selected.targetClasses) && selected.targetClasses.length > 0
                          ? selected.targetClasses.join(', ')
                          : 'All Classes'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">Delivery Model &amp; Schedule:</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {selected.deliveryTier || 'Standard'} {selected.preferredDays ? `• ${selected.preferredDays}` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">Estimated Learners &amp; Location:</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {selected.estimatedStudents || '—'} • {[selected.address, selected.addressCity, selected.state].filter(Boolean).join(', ') || '—'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Navigation Tabs inside Drawer */}
              <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 pb-2 overflow-x-auto">
                {[
                  { id: 'details', label: 'Captured Data' },
                  { id: 'email', label: '✉️ Send Email (Resend)' },
                  { id: 'crm', label: 'Pipeline & Notes' },
                  { id: 'raw', label: 'All Fields' }
                ].map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOpenSection(tab.id as any)}
                    className={`min-h-8 px-3 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                      openSection === tab.id
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: Captured Data */}
              {openSection === 'details' && (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                    {selected.message && (
                      <div className="p-3.5 bg-slate-50/50 dark:bg-slate-950/30">
                        <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-1">Message / Additional Requirements</span>
                        <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                          {selected.message}
                        </p>
                      </div>
                    )}

                    {selected.schoolName && (
                      <div className="p-3 flex justify-between">
                        <span className="text-slate-400">Institution Name:</span>
                        <span className="font-bold text-slate-900 dark:text-white">{selected.schoolName}</span>
                      </div>
                    )}

                    {selected.role && (
                      <div className="p-3 flex justify-between">
                        <span className="text-slate-400">Administrator Role:</span>
                        <span className="font-bold text-slate-900 dark:text-white">{selected.role}</span>
                      </div>
                    )}

                    {selected.program && (
                      <div className="p-3 flex justify-between">
                        <span className="text-slate-400">Program Track:</span>
                        <span className="font-bold text-brand-red">{selected.program}</span>
                      </div>
                    )}

                    {selected.experience && (
                      <div className="p-3 flex justify-between">
                        <span className="text-slate-400">Experience / Level:</span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">{selected.experience}</span>
                      </div>
                    )}

                    {selected.cvLink && (
                      <div className="p-3 flex justify-between items-center">
                        <span className="text-slate-400">CV / Portfolio Link:</span>
                        <a href={selected.cvLink} target="_blank" rel="noopener noreferrer" className="text-brand-red font-bold inline-flex items-center gap-1 hover:underline">
                          View File <ExternalLink size={11} />
                        </a>
                      </div>
                    )}

                    <div className="p-3 flex justify-between">
                      <span className="text-slate-400">Ingestion Source:</span>
                      <span className="font-mono text-[11px] text-slate-500">{selected.source || selected.type || 'Web Form'}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: Send Email via Resend */}
              {openSection === 'email' && (
                <form onSubmit={handleSendClientEmail} className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-slate-900 text-white border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Mail size={15} className="text-rose-400" />
                        <span className="font-bold text-xs">Direct Email to Client</span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded-md border border-emerald-500/30">
                        Resend API
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <span>Recipient:</span>
                      <span className="font-mono text-white font-bold">{selected.email || 'No email on file'}</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
                      Email Subject
                    </label>
                    <input
                      type="text"
                      required
                      value={emailDraft.subject}
                      onChange={e => setEmailDraft({ ...emailDraft, subject: e.target.value })}
                      placeholder="e.g. Follow up on your Coding & Tech Inquiry"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
                      Message Body (Branded HTML Template)
                    </label>
                    <textarea
                      rows={6}
                      required
                      value={emailDraft.message}
                      onChange={e => setEmailDraft({ ...emailDraft, message: e.target.value })}
                      placeholder="Type your message to the client..."
                      className={`${inputClass} leading-relaxed`}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
                        Action Button Page (Optional)
                      </label>
                      <SiteRouteSelect
                        value={emailDraft.actionUrl}
                        onChange={(nextUrl) =>
                          setEmailDraft({ ...emailDraft, actionUrl: nextUrl })
                        }
                        allowEmpty
                        allowCustom
                        emptyLabel="— No action button link —"
                        placeholder="https://jaystarblissstudios.com/..."
                        className={`${inputClass} pl-9`}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">
                        Button Label (Optional)
                      </label>
                      <input
                        type="text"
                        value={emailDraft.actionText}
                        onChange={e => setEmailDraft({ ...emailDraft, actionText: e.target.value })}
                        placeholder="e.g. View Portal / Schedule Call"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={sendingEmail || !selected.email}
                    className="w-full min-h-10 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-black text-xs inline-flex items-center justify-center gap-2 shadow-sm transition-all"
                  >
                    {sendingEmail ? <Loader2 className="animate-spin" size={14} /> : <Send size={14} />}
                    <span>{sendingEmail ? 'Dispatching Email via Resend...' : `Send Email to ${selected.name || 'Client'}`}</span>
                  </button>
                </form>
              )}

              {/* TAB 2: CRM & Notes */}
              {openSection === 'crm' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">Pipeline Stage</label>
                      <select
                        value={draft.status}
                        onChange={e => setDraft({ ...draft, status: e.target.value as LeadStage })}
                        className={inputClass}
                      >
                        {STAGES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">Assigned Staff Owner</label>
                      <input
                        value={draft.assignedTo}
                        onChange={e => setDraft({ ...draft, assignedTo: e.target.value })}
                        placeholder="e.g. Admissions Team"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">Scheduled Next Follow-Up</label>
                    <input
                      type="date"
                      value={draft.nextFollowUp}
                      onChange={e => setDraft({ ...draft, nextFollowUp: e.target.value })}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1">Internal Confidential Notes</label>
                    <textarea
                      rows={5}
                      value={draft.internalNotes}
                      onChange={e => setDraft({ ...draft, internalNotes: e.target.value })}
                      placeholder="Add follow-up notes, call logs, requirements..."
                      className={`${inputClass} leading-relaxed`}
                    />
                  </div>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={saveDrawerDraft}
                    className="w-full min-h-10 rounded-xl bg-brand-red hover:bg-red-700 text-white font-black text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-all"
                  >
                    {saving ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />}
                    Save Pipeline Changes
                  </button>
                </div>
              )}

              {/* TAB 3: All raw key-values */}
              {openSection === 'raw' && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden text-[11px]">
                  {Object.entries(selected).filter(([k]) => k !== 'id').map(([k, val]) => (
                    <div key={k} className="p-2.5 grid grid-cols-3 gap-2">
                      <span className="text-slate-400 font-bold uppercase text-[9px]">{displayKey(k)}</span>
                      <pre className="col-span-2 whitespace-pre-wrap break-words font-mono text-[10px] text-slate-700 dark:text-slate-300">
                        {serialise(val)}
                      </pre>
                    </div>
                  ))}
                </div>
              )}

            </div>
          </div>
        </div>
      )}

      {/* SCHOOL PARTNERSHIP APPROVAL & PROGRAMME CONFIGURATION MODAL */}
      {showApprovalModal && selected && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 bg-slate-50/70 dark:bg-slate-950/60">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-brand-red text-white">
                    School Partnership Approval
                  </span>
                  {selected.applicantUid && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      Linked Applicant UID: {String(selected.applicantUid).slice(0, 10)}…
                    </span>
                  )}
                </div>
                <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white mt-1.5">
                  Configure Approved Programmes — {selected.schoolName || selected.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Admin: <strong>{selected.name}</strong> ({selected.role || 'School Admin'}) •{' '}
                  <strong>{selected.email}</strong> • {selected.phone}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowApprovalModal(false)}
                className="min-h-9 min-w-9 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-6 text-xs">
              {/* Applicant Request Summary Banner */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-400 block">Requested Programmes</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {Array.isArray(selected.programsOfInterest) && selected.programsOfInterest.length > 0
                      ? selected.programsOfInterest.join(', ')
                      : Array.isArray(selected.programIds) && selected.programIds.length > 0
                      ? selected.programIds.join(', ')
                      : 'General School Track'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-400 block">Requested Classes &amp; Learners</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {Array.isArray(selected.targetClasses) && selected.targetClasses.length > 0
                      ? selected.targetClasses.join(', ')
                      : 'All Classes'}{' '}
                    ({selected.estimatedStudents || `${estimatedLearnersDraft} learners`})
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-400 block">Delivery &amp; Schedule</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {selected.deliveryTier || 'Standard'} {selected.preferredDays ? `• ${selected.preferredDays}` : ''}
                  </span>
                </div>
              </div>

              {/* Approved Programmes Editor */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                      Approved School Programmes ({approvedProgramsDraft.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Only the programmes listed below will be activated for this school. Coding Lab is disabled by default unless explicitly checked.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const todayStr = new Date().toISOString().slice(0, 10);
                      const endDateStr = new Date(Date.now() + 84 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
                      setApprovedProgramsDraft((prev) => [
                        ...prev,
                        normalizeSchoolProgrammeRecord(
                          {
                            id: `prog_${prev.length + 1}_${Date.now()}`,
                            name: `Approved Programme ${prev.length + 1}`,
                            description: 'Approved school partnership track',
                            classRange: 'Grade 1 - Grade 12',
                            targetClasses: [...CANONICAL_CLASSES],
                            status: 'ACTIVE',
                            durationMode: 'fixed_date',
                            startDate: todayStr,
                            endDate: endDateStr,
                            billingModel: 'package',
                            baseFee: 200000,
                            amountPerHead: 5000,
                            billingFrequency: 'termly',
                            hasEdclub: false,
                            hasResources: true,
                            hasAssessments: true,
                            hasLiveClasses: true,
                            hasCodingLab: false,
                          },
                          prev.length
                        ),
                      ]);
                    }}
                    className="min-h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-black dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-black text-xs inline-flex items-center gap-1.5 self-start"
                  >
                    <Plus size={14} /> Add Approved Programme
                  </button>
                </div>

                {approvedProgramsDraft.map((prog, idx) => (
                  <div
                    key={prog.id || idx}
                    className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-red-500/10 text-brand-red font-black text-xs flex items-center justify-center">
                          {idx + 1}
                        </span>
                        <span className="font-black text-slate-900 dark:text-white text-xs">
                          {prog.name || `Programme ${idx + 1}`}
                        </span>
                        {prog.hasCodingLab && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-[#14284B]/10 text-[#14284B] dark:bg-slate-800 dark:text-slate-200 border border-[#14284B]/20 dark:border-slate-700 inline-flex items-center gap-1">
                            <Code2 size={11} /> Coding Lab Enabled
                          </span>
                        )}
                      </div>
                      {approvedProgramsDraft.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setApprovedProgramsDraft((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-2.5 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1"
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                          Programme Name *
                        </label>
                        <input
                          required
                          value={prog.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setApprovedProgramsDraft((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, name: val } : p))
                            );
                          }}
                          placeholder="e.g. Coding for Kids & Scratch Lab"
                          className={inputClass}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                          Target Class Range *
                        </label>
                        <input
                          value={prog.classRange}
                          onChange={(e) => {
                            const val = e.target.value;
                            setApprovedProgramsDraft((prev) =>
                              prev.map((p, i) =>
                                i === idx ? { ...p, classRange: val, level: val } : p
                              )
                            );
                          }}
                          placeholder="e.g. Grade 4 - Grade 9"
                          className={inputClass}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                          Programme Status
                        </label>
                        <select
                          value={prog.status}
                          onChange={(e) => {
                            const val = e.target.value as NormalizedSchoolProgramme['status'];
                            setApprovedProgramsDraft((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, status: val } : p))
                            );
                          }}
                          className={inputClass}
                        >
                          <option value="ACTIVE">ACTIVE</option>
                          <option value="UPCOMING">UPCOMING</option>
                          <option value="PAUSED">PAUSED</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                          Billing Model
                        </label>
                        <select
                          value={prog.billingModel}
                          onChange={(e) => {
                            const val = e.target.value === 'per_head' ? 'per_head' : 'package';
                            setApprovedProgramsDraft((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, billingModel: val } : p))
                            );
                          }}
                          className={inputClass}
                        >
                          <option value="package">Fixed Package Fee</option>
                          <option value="per_head">Per-Learner Rate</option>
                        </select>
                      </div>

                      {prog.billingModel === 'per_head' ? (
                        <div>
                          <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                            Fee Per Learner (₦ NGN)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={500}
                            value={prog.amountPerHead}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, amountPerHead: val } : p))
                              );
                            }}
                            className={inputClass}
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                            Term Package Fee (₦ NGN)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={5000}
                            value={prog.baseFee}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, baseFee: val } : p))
                              );
                            }}
                            className={inputClass}
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                          Start Date
                        </label>
                        <input
                          type="date"
                          value={prog.startDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setApprovedProgramsDraft((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, startDate: val } : p))
                            );
                          }}
                          className={inputClass}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
                          End Date
                        </label>
                        <input
                          type="date"
                          value={prog.endDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setApprovedProgramsDraft((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, endDate: val } : p))
                            );
                          }}
                          className={inputClass}
                        />
                      </div>
                    </div>

                    {/* Feature Entitlements including explicit Coding Lab toggle */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
                        Programme Module Entitlements
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                        <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prog.hasResources}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, hasResources: checked } : p))
                              );
                            }}
                            className="rounded text-brand-red focus:ring-brand-red"
                          />
                          <span>📚 Resources</span>
                        </label>

                        <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prog.hasAssessments}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, hasAssessments: checked } : p))
                              );
                            }}
                            className="rounded text-brand-red focus:ring-brand-red"
                          />
                          <span>📝 Assessments</span>
                        </label>

                        <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prog.hasLiveClasses}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, hasLiveClasses: checked } : p))
                              );
                            }}
                            className="rounded text-brand-red focus:ring-brand-red"
                          />
                          <span>🎥 Live Classes</span>
                        </label>

                        <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prog.hasEdclub}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, hasEdclub: checked } : p))
                              );
                            }}
                            className="rounded text-brand-red focus:ring-brand-red"
                          />
                          <span>⌨️ EdClub</span>
                        </label>

                        <label className="flex items-center gap-2 text-xs font-black cursor-pointer text-[#14284B] dark:text-slate-200 bg-[#14284B]/10 dark:bg-slate-800 px-2.5 py-1.5 rounded-lg border border-[#14284B]/25 dark:border-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(prog.hasCodingLab === true)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setApprovedProgramsDraft((prev) =>
                                prev.map((p, i) => (i === idx ? { ...p, hasCodingLab: checked } : p))
                              );
                            }}
                            className="rounded accent-[#14284B] focus:ring-[#14284B]"
                          />
                          <span>🧩 Coding Lab</span>
                        </label>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Billing Summary & Cycle */}
              <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 text-white border border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">
                      Initial School Billing Subscription Configuration
                    </span>
                    <h4 className="text-sm font-black mt-0.5 flex items-center gap-2">
                      <CreditCard size={16} className="text-red-400" />
                      Locked Until Initial Programme Payment Is Settled
                    </h4>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Total Initial Invoice
                    </span>
                    <span className="text-2xl font-black font-mono text-white">
                      ₦{totalDraftInstitutionalFee.toLocaleString()}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Billing Cycle
                    </label>
                    <select
                      value={billingCycleDraft}
                      onChange={(e) => setBillingCycleDraft(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-bold"
                    >
                      <option value="termly">Termly (12 Weeks)</option>
                      <option value="monthly">Monthly (4 Weeks)</option>
                      <option value="annual">Annual (3 Terms)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Estimated Learners (for Per-Head)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={estimatedLearnersDraft}
                      onChange={(e) => setEstimatedLearnersDraft(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Billing Invoice Note
                    </label>
                    <input
                      value={billingNotesDraft}
                      onChange={(e) => setBillingNotesDraft(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Optional Reject Section */}
              {showRejectConfirm && (
                <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-3">
                  <div className="font-black text-rose-700 dark:text-rose-300 text-xs flex items-center gap-1.5">
                    <ShieldAlert size={15} /> Reject Partnership Application
                  </div>
                  <textarea
                    rows={2}
                    value={rejectionReasonDraft}
                    onChange={(e) => setRejectionReasonDraft(e.target.value)}
                    placeholder="Provide reason or feedback for the school administrator..."
                    className={inputClass}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRejectConfirm(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={approvingId === selected.id}
                      onClick={() => void handleRejectPartnership()}
                      className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black"
                    >
                      Confirm Rejection
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 sm:p-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowRejectConfirm((v) => !v)}
                className="min-h-10 px-4 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold"
              >
                Reject Application
              </button>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowApprovalModal(false)}
                  className="min-h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={approvingId === selected.id}
                  onClick={() => void handleConfirmPartnershipApproval()}
                  className="min-h-10 px-5 rounded-xl bg-brand-red hover:bg-red-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-2 shadow-md cursor-pointer"
                >
                  {approvingId === selected.id ? (
                    <Loader2 className="animate-spin" size={14} />
                  ) : (
                    <CheckCircle2 size={15} />
                  )}
                  <span>
                    Approve Partnership &amp; Initialize Billing (₦{totalDraftInstitutionalFee.toLocaleString()})
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminInquiries;
