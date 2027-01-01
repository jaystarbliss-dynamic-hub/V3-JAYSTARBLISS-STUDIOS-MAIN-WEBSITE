import React, { useEffect, useMemo, useState } from 'react';
import {
  X, Save, BookOpen, CreditCard, Download,
  ShieldCheck, Plus, Trash2
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, serverTimestamp, where } from 'firebase/firestore';
import { db, auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { formatCurrency, generatePdfReceipt } from '../../lib/receiptGenerator';
import { billingPost, isPartiallyPaidStatus } from '../../lib/billing';
import {
  formatAssignedTutorsDisplay,
  normalizeEnrolmentTutorEntries,
  normalizeTutorPayoutBasis,
  resolveEffectiveTutorPayoutRate,
  type EnrolmentTutorEntry,
  type TutorPayoutBasis,
} from '../../../api/_lib/programme-tutor-earnings-core';

export interface UnifiedParentStudent {
  id: string;
  source: 'individualStudents' | 'students' | 'enrollment_requests' | 'users';
  studentName: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string;
  plan: string;
  programId?: string;
  amount: number;
  standardCatalogFee?: number;
  feeSource?: string;
  isCustomAgreement?: boolean;
  cycle: 'monthly' | 'termly' | 'annual';
  teachingMode: string;
  tutorId?: string;
  tutorName?: string;
  tutorPayoutRate?: number;
  privateTutorAssignments?: EnrolmentTutorEntry[];
  assignedTutorIds?: string[];
  status: string;
  paymentStatus?: string;
  amountPaid?: number;
  remainingBalance?: number;
  parentId?: string;
  parentUid?: string;
  isSchoolStudent?: boolean;
  schoolId?: string;
  schoolName?: string;
  age?: string;
  grade?: string;
  username?: string;
  createdAt?: string;
  enrolledProgramsSummary?: Array<{
    programId: string;
    programName: string;
    agreedFee: number;
    tutorName: string;
    tutorPayoutRate: number;
    deliveryType?: string;
    privateTutorAssignments?: EnrolmentTutorEntry[];
  }>;
}

interface TutorRowDraft {
  tutorId: string;
  payoutBasis: TutorPayoutBasis;
  payoutRate: string;
  payoutPercentage: string;
  roleLabel: string;
}

export interface ParentProgramOption {
  id: string;
  name: string;
}

export interface ParentTuitionModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: UnifiedParentStudent | null;
  tutors: Array<{ id: string; name: string; email?: string }>;
  programs?: ParentProgramOption[];
  onSaved: () => Promise<void>;
}

export const ParentTuitionModal: React.FC<ParentTuitionModalProps> = ({
  isOpen,
  onClose,
  student,
  tutors,
  programs = [],
  onSaved
}) => {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'config' | 'payment'>('config');
  const [provisionedPassword, setProvisionedPassword] = useState('');

  const [studentName, setStudentName] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentEmail, setParentEmail] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [plan, setPlan] = useState('');
  const [selectedProgramId, setSelectedProgramId] = useState('');
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState('');
  const [studentEnrollments, setStudentEnrollments] = useState<Array<Record<string, any>>>([]);
  const [amount, setAmount] = useState('');
  const [cycle, setCycle] = useState<'monthly' | 'termly' | 'annual'>('monthly');
  const [teachingMode, setTeachingMode] = useState('Online 1-on-1');
  const [tutorRows, setTutorRows] = useState<TutorRowDraft[]>([
    { tutorId: '', payoutBasis: 'FIXED_AMOUNT', payoutRate: '', payoutPercentage: '', roleLabel: '' },
  ]);
  const [status, setStatus] = useState('PENDING');

  const [payAmount, setPayAmount] = useState('');
  const [payReference, setPayReference] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payNotes, setPayNotes] = useState('');

  const toTutorDrafts = (entries: EnrolmentTutorEntry[]): TutorRowDraft[] =>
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
      : [{ tutorId: '', payoutBasis: 'FIXED_AMOUNT', payoutRate: '', payoutPercentage: '', roleLabel: '' }];

  const applyEnrollmentToForm = (enr: Record<string, any>) => {
    const enrTitle = String(enr.programTitle || enr.programName || '').trim();
    const enrPid = String(enr.programId || enr.programmeId || '').trim();
    const enrFee = Number(enr.agreedFee ?? enr.parentAgreedFee ?? enr.tuitionFee ?? enr.fee ?? 0);
    const enrCycleRaw = String(enr.billingCycle || enr.cycle || 'monthly').toLowerCase();
    const enrCycle: 'monthly' | 'termly' | 'annual' =
      enrCycleRaw === 'termly' ? 'termly' : enrCycleRaw === 'annual' ? 'annual' : 'monthly';
    setSelectedEnrollmentId(String(enr.id || ''));
    if (enrPid) setSelectedProgramId(enrPid);
    if (enrTitle) setPlan(enrTitle);
    if (Number.isFinite(enrFee) && enrFee >= 0) setAmount(String(enrFee));
    setCycle(enrCycle);
    const enrMode = String(enr.teachingMode || enr.deliveryType || '').toLowerCase();
    if (enrMode.includes('group') || enrMode.includes('public')) {
      setTeachingMode('Weekend Academy Group');
    } else if (enrMode.includes('hybrid')) {
      setTeachingMode('Hybrid (Online + In-Studio)');
    } else if (enrMode.includes('phys') || enrMode.includes('home')) {
      setTeachingMode('Physical Home Tutoring');
    } else {
      setTeachingMode('Online 1-on-1');
    }
    const hydrated = normalizeEnrolmentTutorEntries(
      enr.privateTutorAssignments || enr.tutorAssignments,
      enr.tutorId || enr.assignedTutorId
        ? {
            tutorId: enr.tutorId || enr.assignedTutorId,
            tutorName: enr.tutorName || enr.assignedTutorName,
            payoutRate: enr.tutorPayoutRate || enr.privateTutorPayoutRate || 0,
          }
        : null,
      enrFee
    );
    setTutorRows(toTutorDrafts(hydrated));
  };

  useEffect(() => {
    if (!student) return;
    let cancelled = false;

    setProvisionedPassword('');
    setStudentName(student.studentName || '');
    setParentName(student.parentName || '');
    setParentEmail(student.parentEmail || '');
    setParentPhone(student.parentPhone || '');
    setPlan(student.plan || '');
    setSelectedProgramId(student.programId || '');
    setSelectedEnrollmentId('');
    setStudentEnrollments([]);
    setAmount(student.amount ? String(student.amount) : '');
    setCycle(student.cycle || 'monthly');
    setTeachingMode(student.teachingMode || 'Online 1-on-1');
    setStatus(student.status || 'PENDING');
    setPayAmount(student.amount ? String(student.amount) : '');
    setPayReference(`TX-PARENT-${Date.now().toString().slice(-8)}`);
    setPayNotes('');

    const initialEntries = normalizeEnrolmentTutorEntries(
      student.privateTutorAssignments,
      student.tutorId
        ? {
            tutorId: student.tutorId,
            tutorName: student.tutorName,
            payoutRate: student.tutorPayoutRate || 0,
          }
        : null,
      student.amount
    );
    setTutorRows(toTutorDrafts(initialEntries));

    // Hydrate ALL active programme_enrollments so multi-programme students can switch programmes cleanly
    if (isOpen && student.id) {
      void (async () => {
        try {
          const [byDocSnap, byIdSnap] = await Promise.all([
            getDocs(
              query(collection(db, 'programme_enrollments'), where('studentDocId', '==', student.id), limit(20))
            ).catch(() => null),
            getDocs(
              query(collection(db, 'programme_enrollments'), where('studentId', '==', student.id), limit(20))
            ).catch(() => null),
          ]);
          if (cancelled) return;
          const byId = new Map<string, Record<string, any>>();
          for (const d of [...(byDocSnap?.docs || []), ...(byIdSnap?.docs || [])]) {
            byId.set(d.id, { id: d.id, ...(d.data() as Record<string, any>) });
          }
          const docs = Array.from(byId.values()).filter(
            (d) => !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(String(d.status || '').toUpperCase())
          );
          if (docs.length === 0) return;
          setStudentEnrollments(docs);
          const matched =
            docs.find(
              (d) =>
                (student.programId && String(d.programId || '') === student.programId) ||
                (student.plan &&
                  String(d.programTitle || d.programName || '').trim().toLowerCase() ===
                    student.plan.trim().toLowerCase())
            ) || docs[0];
          if (!matched || cancelled) return;
          applyEnrollmentToForm(matched);
        } catch {
          // Non-fatal; keep initial state
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [student, isOpen]);

  const inputClass = 'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-300';
  const parsedTuitionAmount = Number(amount || 0);

  const resolvedTutorAssignments = useMemo<EnrolmentTutorEntry[]>(() => {
    const seen = new Set<string>();
    const list: EnrolmentTutorEntry[] = [];
    for (const row of tutorRows) {
      const tid = row.tutorId.trim();
      if (!tid || seen.has(tid)) continue;
      seen.add(tid);
      const matched = tutors.find((t) => t.id === tid);
      const basis = normalizeTutorPayoutBasis(row.payoutBasis);
      const pctNum = Number(row.payoutPercentage || 0);
      const rateNum = Number(row.payoutRate || 0);
      const resolvedRate = resolveEffectiveTutorPayoutRate(
        {
          payoutBasis: basis,
          payoutPercentage: basis === 'PERCENTAGE_OF_PROGRAMME_FEE' && Number.isFinite(pctNum) ? pctNum : null,
          payoutRate: Number.isFinite(rateNum) && rateNum > 0 ? rateNum : 0,
        },
        parsedTuitionAmount
      );
      const role = row.roleLabel.trim();
      list.push({
        tutorId: tid,
        tutorName: matched?.name || tid,
        tutorEmail: matched?.email || '',
        payoutRate: resolvedRate,
        payoutBasis: basis,
        ...(basis === 'PERCENTAGE_OF_PROGRAMME_FEE' && Number.isFinite(pctNum) && pctNum > 0
          ? { payoutPercentage: Math.round(Math.min(100, Math.max(0, pctNum)) * 100) / 100 }
          : {}),
        ...(role ? { roleLabel: role } : {}),
      });
    }
    return list;
  }, [tutorRows, tutors, parsedTuitionAmount]);

  const primaryTutorId = resolvedTutorAssignments[0]?.tutorId || '';
  const joinedTutorNames = useMemo(
    () => formatAssignedTutorsDisplay(resolvedTutorAssignments),
    [resolvedTutorAssignments]
  );
  const combinedTutorPayout = useMemo(
    () => Math.round(resolvedTutorAssignments.reduce((sum, item) => sum + (item.payoutRate || 0), 0) * 100) / 100,
    [resolvedTutorAssignments]
  );
  const canAddAnotherTutor = tutors.length === 0 || tutorRows.length < tutors.length;

  const updateTutorRow = (index: number, patch: Partial<TutorRowDraft>) => {
    setTutorRows((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  };

  const addTutorRow = () => {
    setTutorRows((prev) => [
      ...prev,
      { tutorId: '', payoutBasis: 'FIXED_AMOUNT', payoutRate: '', payoutPercentage: '', roleLabel: '' },
    ]);
  };

  const removeTutorRow = (index: number) => {
    setTutorRows((prev) => {
      if (prev.length <= 1) {
        return [{ tutorId: '', payoutBasis: 'FIXED_AMOUNT', payoutRate: '', payoutPercentage: '', roleLabel: '' }];
      }
      return prev.filter((_, idx) => idx !== index);
    });
  };

  if (!isOpen || !student) return null;

  const provisionParentAndChild = async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Your administrator session has expired. Please sign in again.');

    const token = await user.getIdToken();
    const response = await fetch('/.netlify/functions/admin-parent-family', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        parentName,
        parentEmail,
        parentPhone,
        children: [{
          id: student.id,
          username: student.username,
          fullName: studentName || student.studentName
        }]
      })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Unable to create or link the parent account.');
    if (result.temporaryPassword) setProvisionedPassword(result.temporaryPassword);
    return result;
  };

  const handleSaveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const parsedAmount = Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 0) throw new Error('Enter a valid tuition fee.');
      if (!parentEmail.trim() || !parentEmail.includes('@')) throw new Error('Enter a valid parent email.');
      if (!plan.trim()) throw new Error('Select or enter the programme assigned to this student.');

      for (const row of tutorRows) {
        if (!row.tutorId.trim()) continue;
        if (row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE') {
          const pct = Number(row.payoutPercentage || 0);
          if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
            throw new Error('Each tutor payout percentage must be between 0% and 100%.');
          }
        } else {
          const rate = Number(row.payoutRate || 0);
          if (!Number.isFinite(rate) || rate < 0) {
            throw new Error('Each tutor payout rate must be a valid non-negative Naira amount.');
          }
        }
      }

      const effectivePlanName = plan.trim();
      const accountResult = await provisionParentAndChild();

      const matchedProgram = programs.find(
        (p) =>
          (selectedProgramId && p.id === selectedProgramId) ||
          p.name.trim().toLowerCase() === effectivePlanName.toLowerCase()
      );
      const resolvedProgramId = matchedProgram?.id || selectedProgramId || student.programId || '';
      const modeLower = teachingMode.toLowerCase();
      const resolvedDeliveryType =
        modeLower.includes('private') || modeLower.includes('1-on-1') || modeLower.includes('home tutoring')
          ? 'PRIVATE_MENTORSHIP'
          : modeLower.includes('school')
            ? 'SCHOOL_COHORT'
            : 'PUBLIC_GROUP';
      const existingPaid = Math.max(0, Number(student.amountPaid || 0));
      const isAlreadyPaidCycle =
        String(student.paymentStatus || '').toUpperCase() === 'PAID' ||
        String(status || '').toUpperCase() === 'PAID';
      const newRemainingBalance = isAlreadyPaidCycle ? 0 : Math.max(0, parsedAmount - existingPaid);
      const assignedTutorIds = resolvedTutorAssignments.map((entry) => entry.tutorId);
      const isMultiProgrammeStudent = studentEnrollments.length > 1;

      // For multi-programme learners, only update identity/contact/status fields on the root student doc
      // so we never clobber another active programme's fee, delivery mode, or assigned tutors.
      const updatePayload: Record<string, any> = isMultiProgrammeStudent
        ? {
            fullName: studentName.trim(),
            studentName: studentName.trim(),
            parentName: parentName.trim(),
            parentEmail: parentEmail.trim().toLowerCase(),
            parentPhone: parentPhone.trim(),
            phone: parentPhone.trim(),
            status,
            accountStatus: ['APPROVED', 'ACTIVE', 'PAID'].includes(status) ? 'ACTIVE' : status,
            updatedAt: serverTimestamp(),
          }
        : {
            fullName: studentName.trim(),
            studentName: studentName.trim(),
            parentName: parentName.trim(),
            parentEmail: parentEmail.trim().toLowerCase(),
            parentPhone: parentPhone.trim(),
            phone: parentPhone.trim(),
            plan: effectivePlanName,
            track: effectivePlanName,
            courseName: effectivePlanName,
            programTitle: effectivePlanName,
            programName: effectivePlanName,
            ...(resolvedProgramId ? { programId: resolvedProgramId, currentBillableProgramId: resolvedProgramId } : {}),
            currentBillableProgramTitle: effectivePlanName,
            amount: parsedAmount,
            tuitionFee: parsedAmount,
            agreedFee: parsedAmount,
            approvedFee: parsedAmount,
            fee: parsedAmount,
            parentAgreedFee: parsedAmount,
            agreedFeeSetByAdmin: true,
            agreedFeeConfigured: true,
            feeAgreementSource: 'ADMIN_CUSTOM',
            remainingBalance: newRemainingBalance,
            cycle,
            billingCycle: cycle,
            deliveryType: resolvedDeliveryType,
            teachingMode,
            mode: teachingMode,
            status,
            accountStatus: ['APPROVED', 'ACTIVE', 'PAID'].includes(status) ? 'ACTIVE' : status,
            privateTutorAssignments: resolvedTutorAssignments,
            assignedTutorIds,
            ...(primaryTutorId
              ? {
                  tutorId: primaryTutorId,
                  assignedTutorId: primaryTutorId,
                  tutorName: joinedTutorNames,
                  assignedTutorName: joinedTutorNames,
                  tutorPayoutRate: combinedTutorPayout,
                }
              : {
                  tutorId: null,
                  assignedTutorId: null,
                  tutorName: null,
                  assignedTutorName: null,
                  tutorPayoutRate: 0,
                }),
            updatedAt: serverTimestamp(),
          };

      // Only update collections where this student already has a document (never create ghost docs in other collections!)
      const targetCollections: Array<'individualStudents' | 'students' | 'enrollment_requests'> = [
        'individualStudents',
        'students',
        'enrollment_requests',
      ];
      const existingSnaps = await Promise.all(
        targetCollections.map(async (colName) => ({
          colName,
          snap: await getDoc(doc(db, colName, student.id)).catch(() => null),
        }))
      );
      const existingTargets = existingSnaps.filter((entry) => entry.snap?.exists());
      if (existingTargets.length > 0) {
        await Promise.all(
          existingTargets.map(({ colName }) =>
            setDoc(doc(db, colName, student.id), updatePayload, { merge: true })
          )
        );
      } else {
        const primaryCollection =
          student.source === 'students' || student.source === 'individualStudents'
            ? student.source
            : 'individualStudents';
        await setDoc(doc(db, primaryCollection, student.id), updatePayload, { merge: true });
      }

      // 1. Persist canonical programme_enrollments doc & per-programme tutor payout(s) FIRST so
      //    update_programme_fee_agreement targets the exact resolved programmeEnrollmentId.
      const tutorRes = await billingPost<any>('billing-admin', {
        action: 'update_programme_tutor_assignment',
        studentId: student.id,
        programmeEnrollmentId: selectedEnrollmentId || undefined,
        programId: resolvedProgramId || undefined,
        programTitle: effectivePlanName,
        deliveryType: resolvedDeliveryType === 'PRIVATE_MENTORSHIP' ? 'PRIVATE_MENTORSHIP' : 'PUBLIC_GROUP',
        tutorId: primaryTutorId || null,
        tutorName: joinedTutorNames || null,
        tutorPayoutRate: combinedTutorPayout,
        programmeAgreedFee: parsedAmount,
        tutorAssignments: resolvedTutorAssignments,
        billingCycle: cycle,
        notes: 'Updated via Parent Tuition Modal',
      });
      if (tutorRes?.error) {
        throw new Error(tutorRes.error);
      }

      const resolvedEnrId =
        String(tutorRes?.programmeEnrollmentId || selectedEnrollmentId || '').trim() || undefined;

      // 2. Synchronize canonical programme_enrollments, embedded enrolledPrograms & billingSubscriptions
      const feeRes = await billingPost<any>('billing-admin', {
        action: 'update_programme_fee_agreement',
        parentId: student.parentId || student.parentUid || accountResult?.parentUid || undefined,
        childId: student.id,
        programmeEnrollmentId: resolvedEnrId,
        programId: resolvedProgramId || undefined,
        programName: effectivePlanName,
        newAgreedFee: parsedAmount,
        useCatalogDefault: false,
        effectiveScope: 'CURRENT_PERIOD',
        deliveryType: resolvedDeliveryType,
        teachingMode,
        tutorId: primaryTutorId || undefined,
        tutorName: joinedTutorNames || undefined,
        cycle,
      });
      if (feeRes?.error) {
        throw new Error(feeRes.error);
      }

      await onSaved();
      if (accountResult.temporaryPassword) {
        toast.success(`Parent account created. Temporary password: ${accountResult.temporaryPassword}`);
      } else {
        toast.success(`Programme, billing and tutor assignment saved for ${studentName || student.studentName}.`);
      }
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save programme, billing and tutor settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordBankPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    const numAmount = Number(payAmount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      toast.error('Please enter a valid tuition fee amount.');
      return;
    }

    setSaving(true);
    try {
      const txRef = payReference.trim() || `TX-PARENT-${Date.now()}`;
      const paidAt = payDate ? new Date(payDate).toISOString() : new Date().toISOString();
      const contractFee = Number(amount || student.amount || 0);

      let resultingStatus = 'PAID';
      let resultingRemainingBalance = 0;

      try {
        const res = await billingPost<{ recorded: boolean; status: string; remainingBalance: number }>('billing-admin', {
          action: 'record_offline_payment',
          targetType: 'STUDENT',
          studentId: student.id,
          amount: numAmount,
          contractAmount: contractFee,
          reference: txRef,
          paymentMethod: 'bank_transfer',
          paymentDate: paidAt,
          cycle,
          notes: payNotes,
          planName: plan || student.plan || 'Private Tuition',
          studentName: studentName || student.studentName,
          parentName: parentName || student.parentName,
          email: parentEmail,
          tutorId: primaryTutorId || student.tutorId || '',
          tutorName: joinedTutorNames || student.tutorName || ''
        });
        resultingStatus = res.status || 'PAID';
        resultingRemainingBalance = Number(res.remainingBalance || 0);
      } catch (apiErr) {
        const errMsg = apiErr instanceof Error ? apiErr.message : '';
        if (errMsg && !errMsg.includes('could not complete this request')) {
          throw apiErr;
        }
        // Safe non-overwriting fallback when serverless function is offline in local dev
        const existingTxSnap = await getDoc(doc(db, 'payments', txRef));
        if (existingTxSnap.exists()) {
          throw new Error('A transaction with this reference already exists. Existing transactions cannot be overwritten.');
        }

        const indSnap = await getDoc(doc(db, 'individualStudents', student.id)).catch(() => null);
        const sData = indSnap && indSnap.exists() ? indSnap.data() : {};
        const wasPartial = isPartiallyPaidStatus(sData?.paymentStatus ?? sData?.status ?? student.status);
        const prevPaid = wasPartial
          ? Math.max(0, Number(sData?.amountPaid || (contractFee - Number(sData?.remainingBalance || contractFee))))
          : 0;
        const cumulativePaid = Number((prevPaid + numAmount).toFixed(2));
        resultingRemainingBalance = contractFee > 0 ? Number(Math.max(0, contractFee - cumulativePaid).toFixed(2)) : 0;
        resultingStatus = resultingRemainingBalance > 0 ? 'PARTIALLY_PAID' : 'PAID';

        const paymentRecord = {
          reference: txRef,
          studentId: student.id,
          studentName: studentName || student.studentName,
          parentName: parentName || student.parentName,
          payerName: parentName || studentName || 'Parent',
          payerEmail: parentEmail || '',
          payerPhone: parentPhone || '',
          amount: numAmount,
          amountInNaira: true,
          customerTotal: numAmount,
          baseAmount: numAmount,
          fullContractAmount: contractFee || numAmount,
          remainingBalance: resultingRemainingBalance,
          transactionFee: 0,
          type: 'inflow',
          category: 'parent_tuition',
          status: resultingStatus,
          paymentStatus: resultingStatus,
          channel: 'bank_transfer',
          method: 'bank_transfer',
          plan: plan || student.plan || '',
          description: `Tuition Settlement (${plan || student.plan || 'Programme'}) - ${studentName || student.studentName}${resultingRemainingBalance > 0 ? ' (Partial)' : ''}`,
          teachingMode,
          cycle,
          notes: payNotes,
          paidAt,
          createdAt: serverTimestamp()
        };

        await setDoc(doc(db, 'payments', txRef), paymentRecord);

        const studentUpdate = {
          status: resultingStatus === 'PAID' ? 'ACTIVE' : 'PARTIALLY_PAID',
          paymentStatus: resultingStatus,
          accountStatus: 'ACTIVE',
          amountPaid: cumulativePaid,
          remainingBalance: resultingRemainingBalance,
          lastPaymentAmount: numAmount,
          lastPaymentDate: paidAt,
          lastPaymentReference: txRef,
          updatedAt: serverTimestamp()
        };

        const paymentTargetCols: Array<'individualStudents' | 'students' | 'enrollment_requests'> = [
          'individualStudents',
          'students',
          'enrollment_requests',
        ];
        const paymentSnaps = await Promise.all(
          paymentTargetCols.map(async (colName) => ({
            colName,
            snap: await getDoc(doc(db, colName, student.id)).catch(() => null),
          }))
        );
        const existingPayCols = paymentSnaps.filter((entry) => entry.snap?.exists());
        await Promise.all(
          existingPayCols.map(({ colName }) =>
            setDoc(doc(db, colName, student.id), studentUpdate, { merge: true })
          )
        );
      }

      await generatePdfReceipt({
        id: txRef,
        reference: txRef,
        payerName: parentName || studentName,
        payerEmail: parentEmail,
        amount: numAmount,
        customerTotal: numAmount,
        baseAmount: numAmount,
        fullProgramFee: contractFee || numAmount,
        remainingBalance: resultingRemainingBalance,
        description: `Tuition Settlement (${plan || student.plan || 'Programme'}) - ${studentName || student.studentName}`,
        plan: plan || student.plan || '',
        category: 'parent_tuition',
        status: resultingStatus,
        paymentMethod: 'Bank Transfer',
        paidAt,
        studentName: studentName || student.studentName
      });

      await onSaved();
      toast.success(
        resultingStatus === 'PARTIALLY_PAID'
          ? `Partial payment of ${formatCurrency(numAmount)} recorded. Remaining balance: ${formatCurrency(resultingRemainingBalance)}.`
          : `Tuition payment of ${formatCurrency(numAmount)} recorded successfully.`
      );
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to record parent payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 md:p-8 shadow-2xl space-y-6 my-8">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-brand-red/10 text-brand-red flex items-center justify-center shrink-0"><BookOpen size={20} /></div>
            <div className="min-w-0">
              <h3 className="text-base font-black text-slate-900 dark:text-white">Manage Tuition &amp; Programme</h3>
              <p className="text-xs text-slate-500">Set the real programme, billing plan and tutor assignment for this student.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white"><X size={18} /></button>
        </div>

        {provisionedPassword && (
          <div className="rounded-xl border border-red-200 bg-red-50/70 dark:border-red-900/50 dark:bg-red-950/30 p-4 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-2">
              <ShieldCheck size={16} className="shrink-0 mt-0.5 text-brand-red" />
              <div>
                <p className="font-bold">Parent account created</p>
                <p className="mt-1">Temporary password: <strong className="font-mono">{provisionedPassword}</strong>. The parent should change it immediately after signing in.</p>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3 overflow-x-auto">
          <button type="button" onClick={() => setActiveTab('config')} className={`px-4 py-2 rounded-2xl text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap ${activeTab === 'config' ? 'bg-brand-red text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}><BookOpen size={14} /> Tuition &amp; Programme</button>
          <button type="button" onClick={() => setActiveTab('payment')} className={`px-4 py-2 rounded-2xl text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap ${activeTab === 'payment' ? 'bg-brand-red text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}><CreditCard size={14} /> Record Payment</button>
        </div>

        {activeTab === 'config' && (
          <form onSubmit={handleSaveConfig} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block text-[11px] font-black uppercase text-slate-500">Student Name<input required value={studentName} onChange={e => setStudentName(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
              <label className="block text-[11px] font-black uppercase text-slate-500">Parent / Guardian Name<input required value={parentName} onChange={e => setParentName(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
              <label className="block text-[11px] font-black uppercase text-slate-500">Parent Email<input required type="email" value={parentEmail} onChange={e => setParentEmail(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
              <label className="block text-[11px] font-black uppercase text-slate-500">Parent Phone<input value={parentPhone} onChange={e => setParentPhone(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-4">
              {studentEnrollments.length > 1 && (
                <div className="space-y-1.5 border-b border-slate-200/80 dark:border-slate-800 pb-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Enrolled Programmes ({studentEnrollments.length}) — Switch to configure each programme&apos;s fee &amp; tutor(s)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {studentEnrollments.map((enr) => {
                      const active = selectedEnrollmentId === enr.id;
                      return (
                        <button
                          key={enr.id}
                          type="button"
                          onClick={() => applyEnrollmentToForm(enr)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {enr.programTitle || enr.programName || enr.programId}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-[11px] font-black uppercase text-slate-500">Programme
                  {programs.length > 0 ? (
                    <select
                      value={programs.some(p => p.name === plan) ? plan : ''}
                      onChange={e => {
                        const nextName = e.target.value;
                        setPlan(nextName);
                        const match = programs.find(p => p.name === nextName);
                        setSelectedProgramId(match?.id || '');
                      }}
                      className={`${inputClass} mt-1.5`}
                    >
                      <option value="">-- Select Programme --</option>
                      {programs.map(program => <option key={program.id} value={program.name}>{program.name}</option>)}
                    </select>
                  ) : (
                    <input required value={plan} onChange={e => setPlan(e.target.value)} placeholder="Enter the actual programme name" className={`${inputClass} mt-1.5`} />
                  )}
                </label>
                <label className="block text-[11px] font-black uppercase text-slate-500">Parent Pays for This Programme (₦)<input required type="number" min={0} step={1000} value={amount} onChange={e => setAmount(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
                <label className="block text-[11px] font-black uppercase text-slate-500">Billing Cycle<select value={cycle} onChange={e => setCycle(e.target.value as 'monthly' | 'termly' | 'annual')} className={`${inputClass} mt-1.5`}><option value="monthly">Monthly</option><option value="termly">Termly</option><option value="annual">Annual</option></select></label>
                <label className="block text-[11px] font-black uppercase text-slate-500">Teaching Mode<select value={teachingMode} onChange={e => setTeachingMode(e.target.value)} className={`${inputClass} mt-1.5`}><option>Online 1-on-1</option><option>Physical Home Tutoring</option><option>Hybrid (Online + In-Studio)</option><option>Weekend Academy Group</option></select></label>
                <label className="block text-[11px] font-black uppercase text-slate-500 sm:col-span-2">Enrollment Status<select value={status} onChange={e => setStatus(e.target.value)} className={`${inputClass} mt-1.5`}><option value="APPROVED">Approved</option><option value="PAID">Paid</option><option value="PENDING">Pending</option></select></label>
              </div>

              <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-black uppercase text-slate-700 dark:text-slate-200">
                      Tutors for {plan || 'This Programme'} ({resolvedTutorAssignments.length})
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Assign one tutor or split this programme&apos;s payout ({formatCurrency(parsedTuitionAmount)} / {cycle}) across co-tutors by fixed ₦ or % of fee.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addTutorRow}
                    disabled={!canAddAnotherTutor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    <Plus size={13} /> Add Another Tutor
                  </button>
                </div>

                <div className="space-y-2.5">
                  {tutorRows.map((row, idx) => {
                    const selectedElsewhere = new Set(
                      tutorRows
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
                      parsedTuitionAmount
                    );
                    const rowResolvedPct =
                      parsedTuitionAmount > 0 && rowResolvedNaira > 0
                        ? Math.round((rowResolvedNaira / parsedTuitionAmount) * 1000) / 10
                        : 0;
                    return (
                      <div
                        key={`tutor-row-${idx}`}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            {idx === 0 ? 'Tutor 1 — Lead Tutor' : `Tutor ${idx + 1} — Co-Tutor`}
                          </span>
                          {(tutorRows.length > 1 || row.tutorId) && (
                            <button
                              type="button"
                              onClick={() => removeTutorRow(idx)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-brand-red cursor-pointer"
                              title={tutorRows.length > 1 ? 'Remove tutor' : 'Clear tutor'}
                            >
                              <Trash2 size={12} /> {tutorRows.length > 1 ? 'Remove' : 'Clear'}
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <label className="block text-[10px] font-bold uppercase text-slate-500 sm:col-span-4">
                            Tutor
                            <select
                              value={row.tutorId}
                              onChange={(e) => updateTutorRow(idx, { tutorId: e.target.value })}
                              className={`${inputClass} mt-1`}
                            >
                              <option value="">-- Select Tutor --</option>
                              {tutors
                                .filter((t) => !selectedElsewhere.has(t.id) || t.id === row.tutorId)
                                .map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}{t.email ? ` (${t.email})` : ''}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <label className="block text-[10px] font-bold uppercase text-slate-500 sm:col-span-3">
                            Role / Focus
                            <input
                              type="text"
                              value={row.roleLabel}
                              onChange={(e) => updateTutorRow(idx, { roleLabel: e.target.value })}
                              placeholder={idx === 0 ? 'e.g. Lead' : 'e.g. Practical'}
                              className={`${inputClass} mt-1`}
                            />
                          </label>
                          <label className="block text-[10px] font-bold uppercase text-slate-500 sm:col-span-2">
                            Basis
                            <select
                              value={row.payoutBasis}
                              onChange={(e) => {
                                const nextBasis = e.target.value as TutorPayoutBasis;
                                if (nextBasis === 'PERCENTAGE_OF_PROGRAMME_FEE') {
                                  const derivedPct =
                                    parsedTuitionAmount > 0 && Number(row.payoutRate || 0) > 0
                                      ? String(Math.min(100, Math.round((Number(row.payoutRate) / parsedTuitionAmount) * 1000) / 10))
                                      : row.payoutPercentage;
                                  updateTutorRow(idx, { payoutBasis: nextBasis, payoutPercentage: derivedPct });
                                } else {
                                  const derivedNaira =
                                    parsedTuitionAmount > 0 && Number(row.payoutPercentage || 0) > 0
                                      ? String(Math.round((parsedTuitionAmount * Number(row.payoutPercentage)) / 100))
                                      : row.payoutRate;
                                  updateTutorRow(idx, { payoutBasis: nextBasis, payoutRate: derivedNaira });
                                }
                              }}
                              className={`${inputClass} mt-1`}
                            >
                              <option value="FIXED_AMOUNT">Fixed ₦</option>
                              <option value="PERCENTAGE_OF_PROGRAMME_FEE">% Fee</option>
                            </select>
                          </label>
                          <label className="block text-[10px] font-bold uppercase text-slate-500 sm:col-span-3">
                            {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' ? '% of Fee' : 'Payout (₦)'}
                            {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE' ? (
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={1}
                                value={row.payoutPercentage}
                                onChange={(e) => updateTutorRow(idx, { payoutPercentage: e.target.value })}
                                placeholder="e.g. 50"
                                className={`${inputClass} mt-1 font-mono tabular-nums`}
                              />
                            ) : (
                              <input
                                type="number"
                                min={0}
                                step={500}
                                value={row.payoutRate}
                                onChange={(e) => updateTutorRow(idx, { payoutRate: e.target.value })}
                                placeholder="e.g. 15000"
                                className={`${inputClass} mt-1 font-mono tabular-nums`}
                              />
                            )}
                            {parsedTuitionAmount > 0 && rowResolvedNaira > 0 && (
                              <span className="mt-0.5 block text-[10px] font-normal normal-case text-slate-500 tabular-nums">
                                {row.payoutBasis === 'PERCENTAGE_OF_PROGRAMME_FEE'
                                  ? `= ${formatCurrency(rowResolvedNaira)}`
                                  : `= ${rowResolvedPct}% of fee`}
                              </span>
                            )}
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {resolvedTutorAssignments.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 text-slate-600 dark:text-slate-400">
                    <span className="tabular-nums">
                      Parent Pays: <strong className="text-slate-900 dark:text-white">{formatCurrency(parsedTuitionAmount)}</strong> ·
                      Tutors Total: <strong className="text-slate-900 dark:text-white">{formatCurrency(combinedTutorPayout)}</strong> / {cycle}
                      {parsedTuitionAmount > 0 && (
                        <> · Platform Retains: <strong className="text-slate-900 dark:text-white">{formatCurrency(Math.max(0, parsedTuitionAmount - combinedTutorPayout))}</strong></>
                      )}
                    </span>
                    {parsedTuitionAmount > 0 && combinedTutorPayout > parsedTuitionAmount && (
                      <span className="font-semibold text-brand-red">
                        Combined payouts exceed what parent pays ({formatCurrency(parsedTuitionAmount)}).
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3">
              <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs font-bold">Cancel</button>
              <button type="submit" disabled={saving} className="px-6 py-2.5 rounded-2xl bg-brand-red hover:bg-red-700 text-white text-xs font-black inline-flex items-center gap-2"><Save size={15} />{saving ? 'Saving…' : 'Save Programme, Billing & Tutor'}</button>
            </div>
          </form>
        )}

        {activeTab === 'payment' && (
          <form onSubmit={handleRecordBankPayment} className="space-y-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200">
              <p className="font-bold">Direct Offline Bank Settlement</p>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">This records an actual payment against the selected student. No payment amount is invented.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block text-[11px] font-black uppercase text-slate-500">Payment Amount (₦)<input required type="number" min={1} value={payAmount} onChange={e => setPayAmount(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
              <label className="block text-[11px] font-black uppercase text-slate-500">Reference / Bank Slip ID<input required value={payReference} onChange={e => setPayReference(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
              <label className="block text-[11px] font-black uppercase text-slate-500">Settlement Date<input type="date" value={payDate} onChange={e => setPayDate(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
              <label className="block text-[11px] font-black uppercase text-slate-500">Payment Notes / Bank Name<input value={payNotes} onChange={e => setPayNotes(e.target.value)} className={`${inputClass} mt-1.5`} /></label>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={saving} className="px-6 py-2.5 rounded-xl bg-brand-red hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer tabular-nums"><Download size={15} />{saving ? 'Recording…' : `Record Payment (${formatCurrency(Number(payAmount) || 0)})`}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
