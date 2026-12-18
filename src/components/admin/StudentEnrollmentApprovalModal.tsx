import React, { useState, useEffect, useMemo } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { X, CheckCircle, AlertTriangle, FolderTree, Loader2, AlertCircle } from 'lucide-react';
import {
  type ProgramRecord,
  type ProgramDeliveryOption,
  fetchAllProgramsMap,
  getProgramBreadcrumbs,
} from '../../lib/programHierarchy';
import {
  extractStudentSelectedProgramIds,
  resolveEnrolmentScope,
} from '../../lib/learningPathwayEngine';
import {
  approveStudentEnrollmentRequest,
  type ApproveEnrollmentRequestResult,
} from '../../lib/enrollmentApprovalService';
import ProgramHierarchySelector from './ProgramHierarchySelector';

export interface EnrollmentApprovalPathwayPayload {
  selectedProgramIds: string[];
  optionalProgramIds: string[];
  priorRecognisedProgramIds: string[];
  deliveryType: ProgramDeliveryOption;
  pathwayStatus: 'CONFIGURED' | 'PENDING_PROGRAMME_CONFIRMATION';
  enrolledRootProgramIds: string[];
  assignedProgramIds: string[];
  selectedProgramTitles: string[];
}

interface Props {
  student?: any;
  request?: any;
  isOpen?: boolean;
  onClose: () => void;
  onSuccess?: (result?: ApproveEnrollmentRequestResult) => void;
  onApprove?: (
    studentId: string,
    programId: string,
    tutorId: string,
    agreedFee: number,
    customProgramName?: string,
    pathwayPayload?: EnrollmentApprovalPathwayPayload
  ) => Promise<void>;
}

export const StudentEnrollmentApprovalModal: React.FC<Props> = ({
  student: studentProp,
  request,
  isOpen = true,
  onClose,
  onSuccess,
  onApprove,
}) => {
  const toast = useToast();
  const student = studentProp || request;
  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  const [tutors, setTutors] = useState<any[]>([]);
  const [selectedProgramIds, setSelectedProgramIds] = useState<string[]>([]);
  const [optionalProgramIds, setOptionalProgramIds] = useState<string[]>([]);
  const [priorRecognisedProgramIds, setPriorRecognisedProgramIds] = useState<string[]>([]);
  const [deliveryType, setDeliveryType] = useState<ProgramDeliveryOption>('PUBLIC_GROUP');
  const [selectedTutor, setSelectedTutor] = useState(student?.assignedTutorId || '');
  const [fee, setFee] = useState<string>(
    student?.agreedFee !== undefined && student?.agreedFee !== null
      ? String(student.agreedFee)
      : ''
  );
  const [feeManuallyEdited, setFeeManuallyEdited] = useState(
    student?.agreedFee !== undefined && student?.agreedFee !== null && String(student.agreedFee).trim() !== ''
  );
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      setLoading(true);
      setSubmitError(null);
      try {
        const [progMap, usersTutorSnap, tutorsCollectionSnap] = await Promise.all([
          fetchAllProgramsMap(),
          getDocs(
            query(
              collection(db, 'users'),
              where('role', 'in', [
                'TUTOR',
                'STAFF',
                'ACADEMIC_STAFF',
                'INSTRUCTOR',
                'tutor',
                'staff',
                'instructor',
              ])
            )
          ).catch(() => null),
          getDocs(collection(db, 'tutors')).catch(() => null),
        ]);

        if (!active) return;

        setProgramsMap(progMap);

        // Extract student's requested or existing programme(s) WITHOUT falling back to programs[0]
        const extracted = extractStudentSelectedProgramIds(student, progMap);
        setSelectedProgramIds(extracted.selectedProgramIds);
        setOptionalProgramIds(extracted.optionalProgramIds);

        const initialDelivery: ProgramDeliveryOption =
          student?.deliveryType === 'PRIVATE_MENTORSHIP' ||
          student?.billingModel === 'PRIVATE_MENTORSHIP'
            ? 'PRIVATE_MENTORSHIP'
            : 'PUBLIC_GROUP';
        setDeliveryType(initialDelivery);
        setSelectedTutor(student?.assignedTutorId || '');

        const hasPresetFee =
          student?.agreedFee !== undefined &&
          student?.agreedFee !== null &&
          String(student.agreedFee).trim() !== '';

        if (hasPresetFee) {
          setFee(String(student.agreedFee));
          setFeeManuallyEdited(true);
        } else if (extracted.selectedProgramIds.length > 0) {
          let suggested = 0;
          for (const pid of extracted.selectedProgramIds) {
            const p = progMap.get(pid);
            if (p) {
              suggested +=
                initialDelivery === 'PRIVATE_MENTORSHIP'
                  ? p.privateMentorshipPricing?.amount ?? p.publicGroupPricing?.amount ?? (p.price || 0)
                  : p.publicGroupPricing?.amount ?? (p.price || 0);
            }
          }
          setFee(suggested > 0 ? String(suggested) : '0');
          setFeeManuallyEdited(false);
        } else {
          setFee('0');
          setFeeManuallyEdited(false);
        }

        const tutorMap = new Map<string, any>();
        usersTutorSnap?.docs.forEach((d) => {
          const data = d.data() || {};
          tutorMap.set(d.id, { id: d.id, ...data });
        });
        tutorsCollectionSnap?.docs.forEach((d) => {
          const data = d.data() || {};
          const existing = tutorMap.get(d.id);
          tutorMap.set(d.id, {
            id: d.id,
            ...(existing || {}),
            ...data,
          });
        });
        setTutors(
          Array.from(tutorMap.values()).sort((a, b) =>
            String(a.fullName || a.name || a.email || '').localeCompare(
              String(b.fullName || b.name || b.email || '')
            )
          )
        );
      } catch (err) {
        console.error('Error loading enrollment approval modal data:', err);
        if (active) {
          setSubmitError('Could not load all programme options. You can retry or refresh.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    if (isOpen && student) {
      void fetchData();
    }
    return () => {
      active = false;
    };
  }, [isOpen, student]);

  // Keep fee synced with selected programmes unless the admin explicitly typed a custom fee
  useEffect(() => {
    if (loading || feeManuallyEdited) return;
    if (selectedProgramIds.length === 0) {
      setFee('0');
      return;
    }
    let suggested = 0;
    for (const pid of selectedProgramIds) {
      const p = programsMap.get(pid);
      if (p) {
        suggested +=
          deliveryType === 'PRIVATE_MENTORSHIP'
            ? p.privateMentorshipPricing?.amount ?? p.publicGroupPricing?.amount ?? (p.price || 0)
            : p.publicGroupPricing?.amount ?? (p.price || 0);
      }
    }
    setFee(String(Math.max(0, suggested)));
  }, [selectedProgramIds, deliveryType, programsMap, loading, feeManuallyEdited]);

  const resolvedScope = useMemo(() => {
    return resolveEnrolmentScope(selectedProgramIds, programsMap, {
      optionalProgramIds,
    });
  }, [selectedProgramIds, optionalProgramIds, programsMap]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const numericFee = Number(fee);
      if (!Number.isFinite(numericFee) || numericFee < 0) {
        throw new Error('Please enter a valid non-negative enrolment fee (use 0 if complimentary).');
      }

      const primaryProgramId = selectedProgramIds[0] || '';
      const selectedTitles = resolvedScope.selectedNodes.map((n) => {
        const crumbs = getProgramBreadcrumbs(n.id, programsMap);
        return crumbs.map((c) => c.title).join(' › ');
      });
      const displayProgramName =
        resolvedScope.selectedNodes.length > 0
          ? resolvedScope.selectedNodes.map((n) => n.title).join(', ')
          : 'Pending Programme Confirmation';

      const pathwayPayload: EnrollmentApprovalPathwayPayload = {
        selectedProgramIds,
        optionalProgramIds,
        priorRecognisedProgramIds,
        deliveryType,
        pathwayStatus:
          selectedProgramIds.length > 0 ? 'CONFIGURED' : 'PENDING_PROGRAMME_CONFIRMATION',
        enrolledRootProgramIds: resolvedScope.enrolledRootPrograms.map((r) => r.id),
        assignedProgramIds: resolvedScope.assignedLearningUnits.map((u) => u.id),
        selectedProgramTitles: selectedTitles,
      };

      let approvalResult: ApproveEnrollmentRequestResult | undefined;

      if (onApprove) {
        await onApprove(
          student?.id,
          primaryProgramId,
          selectedTutor,
          numericFee,
          displayProgramName,
          pathwayPayload
        );
      } else if (student?.id) {
        const selectedTutorObj = tutors.find((t) => t.id === selectedTutor);
        const selectedTutorName = selectedTutorObj
          ? String(selectedTutorObj.fullName || selectedTutorObj.name || selectedTutorObj.email || '').trim()
          : '';
        const currentAdmin = auth.currentUser;

        approvalResult = await approveStudentEnrollmentRequest({
          request: student,
          selectedProgramIds,
          optionalProgramIds,
          priorRecognisedProgramIds,
          deliveryType,
          agreedFee: numericFee,
          assignedTutorId: selectedTutor || undefined,
          assignedTutorName: selectedTutorName || undefined,
          programsMap,
          actorUid: currentAdmin?.uid || 'admin',
          actorName: currentAdmin?.displayName || currentAdmin?.email || 'Administrator',
          actorEmail: currentAdmin?.email || '',
        });

        toast.success(
          `Enrolment approved for ${approvalResult.studentName}! Username: @${approvalResult.username} | Access Code: ${approvalResult.accessCode}`
        );
      } else {
        throw new Error('Missing student or request identifier for approval.');
      }

      if (onSuccess) onSuccess(approvalResult);
      onClose();
    } catch (err: any) {
      console.error('Failed to approve student enrollment:', err);
      const message =
        err?.message || 'Could not approve this enrolment right now. Please try again.';
      setSubmitError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen || !student) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 max-w-2xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[92vh] overflow-y-auto">
        <div className="flex justify-between items-start mb-4">
          <div>
            <h3 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
              <FolderTree size={20} className="text-brand-red" />
              <span>Configure Programme Pathway &amp; Approve Enrolment</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Student:{' '}
              <strong className="text-slate-900 dark:text-white">
                {student?.studentName || student?.name || student?.fullName}
              </strong>
              {student?.chosenProgram || student?.selectedPlan || student?.plan || student?.programName ? (
                <span className="ml-2 text-[#B91C1C] dark:text-red-400 font-semibold">
                  (Requested:{' '}
                  {student.chosenProgram || student.selectedPlan || student.plan || student.programName})
                </span>
              ) : null}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-[#B91C1C]" />
            <p className="text-xs font-semibold">Loading programme catalogue and tutor directory...</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {submitError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300 text-xs flex items-start gap-2">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            <ProgramHierarchySelector
              programsMap={programsMap}
              selectedProgramIds={selectedProgramIds}
              onChangeSelectedProgramIds={setSelectedProgramIds}
              optionalProgramIds={optionalProgramIds}
              onChangeOptionalProgramIds={setOptionalProgramIds}
              priorRecognisedProgramIds={priorRecognisedProgramIds}
              onChangePriorRecognisedProgramIds={setPriorRecognisedProgramIds}
              deliveryType={deliveryType}
              onChangeDeliveryType={(nextDelivery, suggestedAmount) => {
                setDeliveryType(nextDelivery);
                if (!feeManuallyEdited && suggestedAmount > 0) {
                  setFee(String(suggestedAmount));
                }
              }}
              allowOptionalToggle={true}
              allowPriorLearningToggle={true}
              compact={true}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Assign Tutor (Optional)
                </label>
                <select
                  value={selectedTutor}
                  onChange={(e) => setSelectedTutor(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-white dark:bg-slate-800 dark:text-white"
                >
                  <option value="">-- Assign Later --</option>
                  {tutors.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.fullName || t.name || t.email}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Agreed Enrolment Fee (₦)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={fee}
                  onChange={(e) => {
                    setFee(e.target.value);
                    setFeeManuallyEdited(true);
                  }}
                  className="w-full p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-white dark:bg-slate-800 dark:text-white"
                  placeholder="e.g. 35000 (or 0)"
                  required
                />
              </div>
            </div>

            {selectedProgramIds.length === 0 && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0 text-[#B91C1C] dark:text-red-400" />
                <span>
                  No specific programme is selected yet. Approving now will mark this student as{' '}
                  <strong>Pending Programme Confirmation</strong> instead of assigning a random fallback.
                </span>
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 bg-[#1E293B] hover:bg-[#0F172A] dark:bg-[#B91C1C] dark:hover:bg-[#991B1B] text-white rounded-xl flex items-center gap-2 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle className="w-4 h-4" />
                )}
                <span>
                  {submitting
                    ? 'Approving & Activating Student...'
                    : 'Confirm Pathway & Approve Enrolment'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
