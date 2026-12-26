import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  ArrowUp,
  ArrowDown,
  UploadCloud,
  Plus,
  X,
} from 'lucide-react';
import {
  buildCanonicalStructureValues,
  deriveProgrammeBehaviourFromRecord,
  getDirectChildren,
  resolveProgramCanonicalRoot,
  resolveProgramContainerRole,
  slugifyTitle,
  wouldCreateHierarchyCycle,
  normalizeProgrammeTutorAssignmentsClient,
  validateProgrammeTutorAssignmentsClient,
  type ProgramContainerRole,
  type ProgramNodeType,
  type ProgramDeliveryOption,
  type ProgrammeTutorAssignment,
} from '../../../lib/programHierarchy';
import ProgrammeStructureSection, {
  type ProgrammeStructureState,
} from '../ProgrammeStructureSection';
import ProgrammeTutorEarningsEditor from '../ProgrammeTutorEarningsEditor';
import { uploadImageToCloudinary } from '../../../lib/cloudinary';
import {
  CATEGORY_OPTIONS,
  DELIVERY_FORMAT_OPTIONS,
  TARGET_AUDIENCE_OPTIONS,
  DELIVERY_OPTION_LABELS,
  getDeliveryFormatLabel,
  formatNaira,
  getProgramCoverImage,
  type PreviewProgramRecord,
} from './types';

interface ProgrammeEditorViewProps {
  editingProgram: PreviewProgramRecord | null;
  initialParentId: string | null;
  programsMap: Map<string, PreviewProgramRecord>;
  onSaveProgramme: (
    draftRecord: Partial<PreviewProgramRecord>,
    targetStatus: 'PUBLISHED' | 'DRAFT',
    existingId?: string
  ) => void;
  onCancel: () => void;
}

type EditorStepId = 1 | 2 | 3 | 4 | 5;

const EDITOR_STEPS: Array<{ id: EditorStepId; title: string }> = [
  { id: 1, title: 'Overview' },
  { id: 2, title: 'Structure' },
  { id: 3, title: 'Curriculum' },
  { id: 4, title: 'Delivery' },
  { id: 5, title: 'Access & Features' },
];

export const ProgrammeEditorView: React.FC<ProgrammeEditorViewProps> = ({
  editingProgram,
  initialParentId,
  programsMap,
  onSaveProgramme,
  onCancel,
}) => {
  const isEditing = Boolean(editingProgram);
  const [activeStep, setActiveStep] = useState<EditorStepId>(1);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 1: Overview
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [categoryId, setCategoryId] = useState('DIGITAL_AND_TECHNOLOGY');
  const [shortDescription, setShortDescription] = useState('');
  const [fullDescription, setFullDescription] = useState('');
  const [featuredImage, setFeaturedImage] = useState('');
  const [targetAudience, setTargetAudience] = useState<'B2C' | 'B2B_SCHOOLS' | 'CORPORATE'>('B2C');

  // Step 2: Structure & Hierarchy
  const [parentProgramId, setParentProgramId] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<number>(1);
  const [nodeType, setNodeType] = useState<ProgramNodeType>('ENROLLABLE');
  const [containerRole, setContainerRole] = useState<ProgramContainerRole>(null);
  const [canContainChildren, setCanContainChildren] = useState<boolean>(false);
  const [isEnrollable, setIsEnrollable] = useState<boolean>(true);
  const [isRequired, setIsRequired] = useState<boolean>(true);
  const [showAsStandalone, setShowAsStandalone] = useState<boolean>(false);
  const [progressionRule, setProgressionRule] = useState<'sequential' | 'flexible'>('sequential');
  const [prerequisiteProgramIds, setPrerequisiteProgramIds] = useState<string[]>([]);

  // Step 3: Curriculum
  const [curriculumTitle, setCurriculumTitle] = useState('');
  const [curriculumPdfUrl, setCurriculumPdfUrl] = useState('');
  const [curriculumSummary, setCurriculumSummary] = useState('');
  const [curriculumModules, setCurriculumModules] = useState<string[]>([]);
  const [newModuleInput, setNewModuleInput] = useState('');
  const [learningObjectives, setLearningObjectives] = useState<string[]>([]);
  const [newObjectiveInput, setNewObjectiveInput] = useState('');

  // Step 4: Delivery & Pricing
  const [deliveryFormat, setDeliveryFormat] = useState<'ONLINE' | 'PHYSICAL' | 'HYBRID'>('ONLINE');
  const [deliveryOptions, setDeliveryOptions] = useState<ProgramDeliveryOption[]>([
    'PUBLIC_GROUP',
    'PRIVATE_MENTORSHIP',
  ]);
  const [duration, setDuration] = useState('8 Weeks');
  const [sessionsPerWeek, setSessionsPerWeek] = useState<number>(2);
  const [sessionDuration, setSessionDuration] = useState('60 mins');
  const [hasLiveClasses, setHasLiveClasses] = useState<boolean>(true);
  const [publicGroupAmount, setPublicGroupAmount] = useState<number>(35000);
  const [publicGroupBillingCycle, setPublicGroupBillingCycle] = useState('Per Term / Cohort');
  const [privateMentorshipAmount, setPrivateMentorshipAmount] = useState<number>(60000);
  const [privateMentorshipBillingCycle, setPrivateMentorshipBillingCycle] = useState(
    'Per Month / 1-on-1'
  );
  const [displayPricingText, setDisplayPricingText] = useState('');
  const [tutorAssignments, setTutorAssignments] = useState<ProgrammeTutorAssignment[]>([]);

  // Step 5: Features, Access & Managed Catalogue Indicators
  const [hasCodingLab, setHasCodingLab] = useState<boolean>(false);
  const [hasEdclub, setHasEdclub] = useState<boolean>(false);
  const [isGeneralProgram, setIsGeneralProgram] = useState<boolean>(false);
  const [hasResources, setHasResources] = useState<boolean>(true);
  const [hasAssessments, setHasAssessments] = useState<boolean>(true);
  const [isHot, setIsHot] = useState<boolean>(false);
  const [isLimitedTime, setIsLimitedTime] = useState<boolean>(false);
  const [sessionStartAt, setSessionStartAt] = useState<string>('');
  const [sessionEndAt, setSessionEndAt] = useState<string>('');
  const [enrolmentDeadline, setEnrolmentDeadline] = useState<string>('');
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [pausedReason, setPausedReason] = useState<string>('');
  const [manuallyCompleted, setManuallyCompleted] = useState<boolean>(false);
  const [uploadingCover, setUploadingCover] = useState<boolean>(false);

  const [validationAttempted, setValidationAttempted] = useState(false);

  useEffect(() => {
    if (editingProgram) {
      setTitle(editingProgram.title);
      setSlug(editingProgram.slug);
      setCategoryId(editingProgram.categoryId || 'DIGITAL_AND_TECHNOLOGY');
      setShortDescription(editingProgram.shortDescription || '');
      setFullDescription(editingProgram.fullDescription || editingProgram.shortDescription || '');
      setFeaturedImage(editingProgram.featuredImage || '');
      setTargetAudience(editingProgram.targetAudience || 'B2C');
      setParentProgramId(editingProgram.parentProgramId || '');
      setSortOrder(editingProgram.sortOrder || 1);
      setNodeType(editingProgram.nodeType || 'ENROLLABLE');
      setContainerRole(
        editingProgram.containerRole !== undefined
          ? editingProgram.containerRole
          : resolveProgramContainerRole(editingProgram, programsMap)
      );
      setCanContainChildren(editingProgram.canContainChildren);
      setIsEnrollable(
        editingProgram.nodeType === 'CONTAINER' ? false : editingProgram.isEnrollable
      );
      setIsRequired(editingProgram.isRequired);
      setShowAsStandalone(Boolean(editingProgram.showAsStandalone));
      setProgressionRule(editingProgram.progressionRule || 'sequential');
      setPrerequisiteProgramIds(editingProgram.prerequisiteProgramIds || []);
      setDeliveryFormat(editingProgram.deliveryFormat || 'ONLINE');
      setDeliveryOptions(
        editingProgram.deliveryOptions?.length
          ? editingProgram.deliveryOptions
          : ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP']
      );
      setDuration(editingProgram.duration || '8 Weeks');
      setSessionsPerWeek(editingProgram.sessionsPerWeek || 2);
      setSessionDuration(editingProgram.sessionDuration || '60 mins');
      setHasLiveClasses(editingProgram.hasLiveClasses !== false);
      setPublicGroupAmount(
        editingProgram.publicGroupPricing?.amount ?? editingProgram.price ?? 35000
      );
      setPublicGroupBillingCycle(
        editingProgram.publicGroupPricing?.billingCycle || 'Per Term / Cohort'
      );
      setPrivateMentorshipAmount(editingProgram.privateMentorshipPricing?.amount ?? 60000);
      setPrivateMentorshipBillingCycle(
        editingProgram.privateMentorshipPricing?.billingCycle || 'Per Month / 1-on-1'
      );
      setDisplayPricingText(editingProgram.pricing || '');
      setTutorAssignments(
        normalizeProgrammeTutorAssignmentsClient(editingProgram.tutorAssignments)
      );
      setCurriculumTitle(editingProgram.curriculumTitle || '');
      setCurriculumPdfUrl(editingProgram.curriculumPdfUrl || '');
      setCurriculumSummary(editingProgram.curriculumSummary || '');
      setCurriculumModules([...(editingProgram.curriculum || [])]);
      setLearningObjectives([...(editingProgram.learningObjectives || [])]);
      setHasCodingLab(Boolean(editingProgram.hasCodingLab));
      setHasEdclub(Boolean(editingProgram.hasEdclub || (editingProgram as any).hasEdClub));
      setIsGeneralProgram(Boolean(editingProgram.isGeneralProgram));
      setHasResources(editingProgram.hasResources !== false);
      setHasAssessments(editingProgram.hasAssessments !== false);
      setIsHot(Boolean(editingProgram.isHot));
      setIsLimitedTime(Boolean(editingProgram.isLimitedTime));
      setSessionStartAt(
        typeof editingProgram.sessionStartAt === 'string'
          ? editingProgram.sessionStartAt.slice(0, 10)
          : ''
      );
      setSessionEndAt(
        typeof editingProgram.sessionEndAt === 'string'
          ? editingProgram.sessionEndAt.slice(0, 10)
          : ''
      );
      setEnrolmentDeadline(
        typeof editingProgram.enrolmentDeadline === 'string'
          ? editingProgram.enrolmentDeadline.slice(0, 10)
          : ''
      );
      setIsPaused(Boolean(editingProgram.isPaused));
      setPausedReason(String(editingProgram.pausedReason || ''));
      setManuallyCompleted(Boolean(editingProgram.manuallyCompleted));
    } else {
      const validInitialParent =
        initialParentId && programsMap.has(initialParentId) ? initialParentId : '';
      const parent = validInitialParent ? programsMap.get(validInitialParent) : null;
      const parentRoot = parent ? resolveProgramCanonicalRoot(parent, programsMap) : null;
      const siblings = validInitialParent
        ? getDirectChildren(validInitialParent, programsMap.values())
        : [];
      setTitle('');
      setSlug('');
      const resolvedCatId =
        parentRoot?.rootDefinition?.categoryId || parent?.categoryId || 'DIGITAL_AND_TECHNOLOGY';
      const parentTitleLower = String(parent?.title || '').toLowerCase();
      const shouldDefaultCodingLab =
        resolvedCatId === 'DIGITAL_AND_TECHNOLOGY' &&
        !parentTitleLower.includes('typing') &&
        !parentTitleLower.includes('digital literacy');
      setCategoryId(resolvedCatId);
      setShortDescription('');
      setFullDescription('');
      setFeaturedImage('');
      setTargetAudience(parent?.targetAudience || 'B2C');
      setParentProgramId(validInitialParent);
      setSortOrder(siblings.length + 1);
      setNodeType('ENROLLABLE');
      setContainerRole(null);
      setCanContainChildren(false);
      setIsEnrollable(true);
      setIsRequired(true);
      setShowAsStandalone(false);
      setProgressionRule('sequential');
      setPrerequisiteProgramIds([]);
      setDeliveryFormat(parent?.deliveryFormat || 'ONLINE');
      setDeliveryOptions(['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP']);
      setDuration('8 Weeks');
      setSessionsPerWeek(2);
      setSessionDuration('60 mins');
      setHasLiveClasses(true);
      setPublicGroupAmount(35000);
      setPublicGroupBillingCycle('Per Term / Cohort');
      setPrivateMentorshipAmount(60000);
      setPrivateMentorshipBillingCycle('Per Month / 1-on-1');
      setDisplayPricingText('');
      setTutorAssignments([]);
      setCurriculumTitle('');
      setCurriculumPdfUrl('');
      setCurriculumSummary('');
      setCurriculumModules([]);
      setLearningObjectives([]);
      setHasCodingLab(parent?.hasCodingLab !== undefined ? Boolean(parent.hasCodingLab) : shouldDefaultCodingLab);
      setHasEdclub(Boolean(parent?.hasEdclub));
      setIsGeneralProgram(false);
      setHasResources(true);
      setHasAssessments(true);
      setIsHot(false);
      setIsLimitedTime(false);
      setSessionStartAt('');
      setSessionEndAt('');
      setEnrolmentDeadline('');
    }
    setActiveStep(1);
    setValidationAttempted(false);
  }, [editingProgram, initialParentId, programsMap]);

  const isEditingPrimaryRoot = Boolean(
    editingProgram && editingProgram.isPrimaryRoot && !editingProgram.parentProgramId
  );

  const validationErrors = useMemo(() => {
    const errors: Array<{ step: EditorStepId; message: string }> = [];
    if (!title.trim()) {
      errors.push({ step: 1, message: 'Programme title is required.' });
    }
    if (!slug.trim()) {
      errors.push({ step: 1, message: 'Slug is required.' });
    }
    if (!shortDescription.trim()) {
      errors.push({ step: 1, message: 'Short description is required.' });
    }
    if (!isEditingPrimaryRoot && !parentProgramId) {
      errors.push({
        step: 2,
        message: 'Select a primary parent programme (or nested folder) before saving.',
      });
    }
    if (
      editingProgram &&
      parentProgramId &&
      wouldCreateHierarchyCycle(editingProgram.id, parentProgramId, programsMap).invalid
    ) {
      errors.push({
        step: 2,
        message:
          'Invalid parent selection: a programme cannot be placed under itself or one of its own descendants.',
      });
    }
    const tutorValidation = validateProgrammeTutorAssignmentsClient(tutorAssignments);
    if (!tutorValidation.valid) {
      errors.push({
        step: 4,
        message: tutorValidation.errors.join(' '),
      });
    }
    return errors;
  }, [
    title,
    slug,
    shortDescription,
    isEditingPrimaryRoot,
    editingProgram,
    parentProgramId,
    programsMap,
    tutorAssignments,
  ]);

  const handleImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    try {
      const uploaded = await uploadImageToCloudinary(file);
      setFeaturedImage(uploaded.secureUrl || uploaded.url);
    } catch (err) {
      console.error('Cover upload failed:', err);
    } finally {
      setUploadingCover(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const inheritedRootResolution = useMemo(() => {
    if (!parentProgramId) return null;
    const parent = programsMap.get(parentProgramId);
    if (!parent) return null;
    return resolveProgramCanonicalRoot(parent, programsMap);
  }, [parentProgramId, programsMap]);

  const handleParentChange = (nextParentId: string) => {
    setParentProgramId(nextParentId);
    if (nextParentId) {
      const parent = programsMap.get(nextParentId);
      if (parent) {
        const res = resolveProgramCanonicalRoot(parent, programsMap);
        if (res.rootDefinition?.categoryId) {
          setCategoryId(res.rootDefinition.categoryId);
        } else if (parent.categoryId) {
          setCategoryId(parent.categoryId);
        }
        if (!isEditing) {
          const nextSiblings = getDirectChildren(nextParentId, programsMap.values());
          setSortOrder(nextSiblings.length + 1);
        }
      }
    }
  };

  const handleStructureChange = (patch: Partial<ProgrammeStructureState>) => {
    if (patch.parentProgramId !== undefined) {
      handleParentChange(patch.parentProgramId);
    }
    if (patch.sortOrder !== undefined) setSortOrder(patch.sortOrder);
    if (patch.nodeType !== undefined) setNodeType(patch.nodeType);
    if (patch.containerRole !== undefined) setContainerRole(patch.containerRole);
    if (patch.canContainChildren !== undefined) setCanContainChildren(patch.canContainChildren);
    if (patch.isEnrollable !== undefined) setIsEnrollable(patch.isEnrollable);
    if (patch.isRequired !== undefined) setIsRequired(patch.isRequired);
    if (patch.showAsStandalone !== undefined) setShowAsStandalone(patch.showAsStandalone);
    if (patch.progressionRule !== undefined) setProgressionRule(patch.progressionRule);
    if (patch.prerequisiteProgramIds !== undefined) {
      setPrerequisiteProgramIds(patch.prerequisiteProgramIds);
    }
  };

  const toggleDeliveryOption = (opt: ProgramDeliveryOption) => {
    setDeliveryOptions((prev) =>
      prev.includes(opt) ? prev.filter((item) => item !== opt) : [...prev, opt]
    );
  };

  const handleCommit = (targetStatus: 'PUBLISHED' | 'DRAFT') => {
    setValidationAttempted(true);
    if (validationErrors.length > 0) {
      setActiveStep(validationErrors[0].step);
      return;
    }

    const canonicalStructure = buildCanonicalStructureValues({
      behaviour: deriveProgrammeBehaviourFromRecord(nodeType),
      isLearningSeriesContainer: containerRole === 'series',
      progressionRule,
    });
    const effectiveEnrollable =
      canonicalStructure.nodeType === 'CONTAINER' ? false : Boolean(isEnrollable);
    const effectiveContainerRole: ProgramContainerRole = canonicalStructure.containerRole;
    const numericOrder = Math.max(1, Number(sortOrder) || 1);

    const effectiveCategoryId =
      inheritedRootResolution?.rootDefinition?.categoryId || categoryId;

    onSaveProgramme(
      {
        // Preserve AdminProgramForm-specific billing/enrolment/lifecycle configs when editing from Preview Editor
        ...(editingProgram?.pricingConfig ? { pricingConfig: editingProgram.pricingConfig } : {}),
        ...(editingProgram?.enrollmentControls
          ? { enrollmentControls: editingProgram.enrollmentControls }
          : {}),
        ...(editingProgram?.lifecyclePolicy
          ? { lifecyclePolicy: editingProgram.lifecyclePolicy }
          : {}),
        ...(editingProgram?.renewalMethod ? { renewalMethod: editingProgram.renewalMethod } : {}),
        ...(editingProgram?.complimentaryOffer
          ? { complimentaryOffer: editingProgram.complimentaryOffer }
          : {}),
        // Preserve legacy display fields unless explicitly overridden
        ...(editingProgram?.seriesName !== undefined ? { seriesName: editingProgram.seriesName } : {}),
        ...(editingProgram?.nextProgramTitle !== undefined
          ? { nextProgramTitle: editingProgram.nextProgramTitle }
          : {}),
        title: title.trim(),
        slug: slug.trim() || slugifyTitle(title.trim()),
        categoryId: effectiveCategoryId,
        primaryRootKey: inheritedRootResolution?.rootKey ?? editingProgram?.primaryRootKey ?? null,
        shortDescription: shortDescription.trim(),
        fullDescription: fullDescription.trim() || shortDescription.trim(),
        description: shortDescription.trim(),
        featuredImage: featuredImage.trim(),
        targetAudience,
        parentProgramId: parentProgramId || null,
        sortOrder: numericOrder,
        order: numericOrder,
        stageNumber: numericOrder,
        nodeType: canonicalStructure.nodeType,
        containerRole: effectiveContainerRole,
        canContainChildren: canonicalStructure.canContainChildren,
        isEnrollable: effectiveEnrollable,
        isRequired,
        showAsStandalone: Boolean(parentProgramId && showAsStandalone),
        progressionRule: canonicalStructure.progressionRule,
        prerequisiteProgramIds,
        deliveryFormat,
        deliveryMode: getDeliveryFormatLabel(deliveryFormat),
        deliveryOptions,
        duration: duration.trim() || '8 Weeks',
        sessionsPerWeek: Number(sessionsPerWeek) || 2,
        sessionDuration: sessionDuration.trim() || '60 mins',
        hasLiveClasses,
        publicGroupPricing: effectiveEnrollable
          ? {
              amount: Number(publicGroupAmount) || 35000,
              currency: 'NGN',
              billingCycle: publicGroupBillingCycle.trim() || 'Per Term / Cohort',
              label: 'Public Group Class',
            }
          : null,
        privateMentorshipPricing: effectiveEnrollable
          ? {
              amount: Number(privateMentorshipAmount) || 60000,
              currency: 'NGN',
              billingCycle:
                privateMentorshipBillingCycle.trim() || 'Per Month / 1-on-1',
              label: 'Private 1-on-1 Mentorship',
            }
          : null,
        price: effectiveEnrollable ? Number(publicGroupAmount) || 35000 : undefined,
        pricing:
          nodeType === 'CONTAINER'
            ? effectiveContainerRole === 'series'
              ? 'Learning Series'
              : 'Branch Container'
            : displayPricingText.trim() ||
              formatNaira(Number(publicGroupAmount) || 35000),
        curriculumTitle: curriculumTitle.trim(),
        curriculumPdfUrl: curriculumPdfUrl.trim(),
        curriculumSummary: curriculumSummary.trim(),
        curriculum: curriculumModules,
        learningObjectives,
        outcomes: learningObjectives,
        hasCodingLab,
        hasEdclub,
        isGeneralProgram,
        hasResources,
        hasAssessments,
        isHot,
        isLimitedTime,
        sessionStartAt: sessionStartAt || null,
        sessionEndAt: sessionEndAt || null,
        enrolmentDeadline: enrolmentDeadline || null,
        isPaused,
        pausedAt: isPaused ? editingProgram?.pausedAt || new Date().toISOString() : null,
        pausedReason: isPaused ? pausedReason.trim() || null : null,
        manuallyCompleted,
        tutorAssignments: validateProgrammeTutorAssignmentsClient(tutorAssignments).normalized,
        assignedTutorIds: validateProgrammeTutorAssignmentsClient(tutorAssignments).normalized.map(
          (a) => a.tutorId
        ),
      },
      targetStatus,
      editingProgram?.id
    );
  };

  return (
    <div className="space-y-5">
      {/* Main Card Container (Matches Image 2 Middle-Left Pixel-for-Pixel!) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-2xs overflow-hidden">
        {/* Top Header Bar: Title + Save Draft / Publish Programme buttons */}
        <div className="p-5 sm:px-6 sm:py-5 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
              {isEditing ? `Edit Programme: ${editingProgram?.title}` : 'Create New Programme'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Add a new programme to the learning ecosystem
            </p>
          </div>

          <div className="flex items-center flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleCommit('DRAFT')}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
            >
              Save Draft
            </button>
            <button
              type="button"
              onClick={() => handleCommit('PUBLISHED')}
              className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
            >
              Publish Programme
            </button>
          </div>
        </div>

        {/* 5-Step Horizontal Stepper Bar (Matches Image 2 Middle-Left: 1 Overview — 2 Structure — 3 Curriculum — 4 Delivery — 5 Features) */}
        <div className="px-6 py-4 bg-slate-50/60 dark:bg-slate-800/45 border-b border-slate-200/80 dark:border-slate-800/90 overflow-x-auto no-scrollbar">
          <div className="flex items-center justify-between min-w-[540px] max-w-4xl mx-auto">
            {EDITOR_STEPS.map((step, index) => {
              const isActive = activeStep === step.id;
              const isCompleted = activeStep > step.id;
              return (
                <React.Fragment key={step.id}>
                  <button
                    type="button"
                    onClick={() => setActiveStep(step.id)}
                    className="flex items-center gap-2.5 group cursor-pointer shrink-0"
                  >
                    <span
                      className={`w-7 h-7 rounded-full text-xs font-extrabold flex items-center justify-center transition-all tabular-nums ${
                        isActive
                          ? 'bg-[#B91C1C] text-white shadow-xs'
                          : isCompleted
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                          : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 group-hover:border-slate-400'
                      }`}
                    >
                      {step.id}
                    </span>
                    <span
                      className={`text-xs sm:text-sm transition-colors ${
                        isActive
                          ? 'font-extrabold text-slate-900 dark:text-white'
                          : 'font-semibold text-slate-500 dark:text-slate-400 group-hover:text-slate-800'
                      }`}
                    >
                      {step.title}
                    </span>
                  </button>

                  {index < EDITOR_STEPS.length - 1 && (
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-700 mx-4" />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Validation Alert */}
        {validationAttempted && validationErrors.length > 0 && (
          <div className="mx-6 mt-5 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 text-xs text-[#B91C1C] dark:text-red-400 flex items-center gap-2.5">
            <AlertTriangle size={15} className="shrink-0" />
            <span className="font-semibold">
              {validationErrors.map((e) => e.message).join(' ')}
            </span>
          </div>
        )}

        {/* Step Content Area */}
        <div className="p-6 sm:p-8">
          {/* STEP 1: PROGRAMME OVERVIEW + COVER IMAGE UPLOAD BOX (Matches Image 2 Middle-Left!) */}
          {activeStep === 1 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left 7 Columns: Programme Overview Fields */}
              <div className="lg:col-span-7 space-y-5">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Programme Overview
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                      Programme Title <span className="text-[#B91C1C] dark:text-red-400">*</span>
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTitle(val);
                        if (!isEditing && (!slug || slug === slugifyTitle(title))) {
                          setSlug(slugifyTitle(val));
                        }
                      }}
                      placeholder="Python Programming"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/35 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                      Slug <span className="text-[#B91C1C] dark:text-red-400">*</span>
                    </label>
                    <input
                      type="text"
                      value={slug}
                      onChange={(e) => setSlug(slugifyTitle(e.target.value))}
                      placeholder="python-programming"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/35 text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                      Category <span className="text-[#B91C1C] dark:text-red-400">*</span>
                    </label>
                    <select
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                      Target Audience
                    </label>
                    <select
                      value={targetAudience}
                      onChange={(e) => setTargetAudience(e.target.value as any)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                    >
                      {TARGET_AUDIENCE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                    Short Description <span className="text-[#B91C1C] dark:text-red-400">*</span>
                  </label>
                  <textarea
                    rows={3}
                    value={shortDescription}
                    onChange={(e) => setShortDescription(e.target.value)}
                    placeholder="Learn Python programming from basics to advanced concepts."
                    className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/35 text-xs sm:text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                  />
                </div>

                {/* Quick Portal Modules & Included Resources Selector */}
                <div className="pt-2">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Included Portal Access &amp; Resources
                    </label>
                    <button
                      type="button"
                      onClick={() => setActiveStep(5)}
                      className="text-[11px] font-bold text-[#B91C1C] dark:text-red-400 hover:underline"
                    >
                      All Access Settings &rarr;
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {[
                      {
                        label: 'Coding Lab Access',
                        desc: 'Interactive Coding Lab studio',
                        checked: hasCodingLab,
                        onChange: setHasCodingLab,
                      },
                      {
                        label: 'EdClub / Club Access',
                        desc: 'Typing & practice club portal',
                        checked: hasEdclub,
                        onChange: setHasEdclub,
                      },
                      {
                        label: 'Live Online Classes',
                        desc: 'Scheduled virtual classes & links',
                        checked: hasLiveClasses,
                        onChange: setHasLiveClasses,
                      },
                      {
                        label: 'CBT Assessments',
                        desc: 'Quizzes, exams & grading',
                        checked: hasAssessments,
                        onChange: setHasAssessments,
                      },
                      {
                        label: 'Learning Resources',
                        desc: 'Worksheets, slides & downloads',
                        checked: hasResources,
                        onChange: setHasResources,
                      },
                    ].map((mod) => (
                      <label
                        key={mod.label}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
                          mod.checked
                            ? 'border-[#B91C1C]/40 bg-red-50/35 dark:bg-red-950/25'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-slate-900 dark:text-white block truncate">
                            {mod.label}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                            {mod.desc}
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={mod.checked}
                          onChange={(e) => mod.onChange(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-[#B91C1C] dark:text-red-400 shrink-0"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right 5 Columns: Cover Image Upload Dropzone (Matches Image 2 Middle-Left!) */}
              <div className="lg:col-span-5 space-y-3">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Cover Image
                </h3>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageFileSelect}
                  className="hidden"
                />

                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-[#B91C1C] bg-slate-50/60 dark:bg-slate-800/45 rounded-2xl p-6 text-center cursor-pointer transition-all flex flex-col items-center justify-center min-h-[210px] relative overflow-hidden"
                >
                  {featuredImage ? (
                    <div className="w-full space-y-2">
                      <img
                        src={featuredImage}
                        alt="Programme cover preview"
                        className="w-full h-36 object-cover rounded-xl border border-slate-200 dark:border-slate-800 mx-auto"
                      />
                      <span className="inline-block text-xs font-bold text-[#B91C1C] dark:text-red-400 hover:underline">
                        Click to change cover image
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="w-12 h-12 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center mb-3">
                        <UploadCloud size={22} />
                      </div>
                      <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                        Click to upload
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        or drag and drop
                      </div>
                      <div className="text-[11px] text-slate-400 mt-2">
                        Recommended: 1200 x 600px
                      </div>
                    </>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Or paste Cover Image URL:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={featuredImage}
                      onChange={(e) => setFeaturedImage(e.target.value)}
                      placeholder="https://images.unsplash.com/..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                    {featuredImage && (
                      <button
                        type="button"
                        onClick={() => setFeaturedImage('')}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
                        title="Clear image"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: STRUCTURE & HIERARCHY */}
          {activeStep === 2 && (
            <ProgrammeStructureSection
              value={{
                parentProgramId,
                sortOrder,
                nodeType,
                containerRole,
                canContainChildren,
                isEnrollable,
                isRequired,
                showAsStandalone,
                progressionRule,
                prerequisiteProgramIds,
              }}
              onChange={handleStructureChange}
              programsMap={programsMap}
              editingProgram={editingProgram}
              programmeTitlePreview={title}
              initialEditingParentId={editingProgram?.parentProgramId || null}
            />
          )}

          {/* STEP 3: CURRICULUM */}
          {activeStep === 3 && (
            <div className="space-y-5 max-w-4xl">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Curriculum &amp; Modules
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                    Syllabus Title
                  </label>
                  <input
                    type="text"
                    value={curriculumTitle}
                    onChange={(e) => setCurriculumTitle(e.target.value)}
                    placeholder="e.g. Python Core Engineering Syllabus"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                    Syllabus PDF Link
                  </label>
                  <input
                    type="url"
                    value={curriculumPdfUrl}
                    onChange={(e) => setCurriculumPdfUrl(e.target.value)}
                    placeholder="https://drive.google.com/..."
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                  Modules ({curriculumModules.length})
                </label>
                <div className="flex gap-2 mb-3">
                  <input
                    type="text"
                    value={newModuleInput}
                    onChange={(e) => setNewModuleInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newModuleInput.trim()) {
                        e.preventDefault();
                        setCurriculumModules((prev) => [...prev, newModuleInput.trim()]);
                        setNewModuleInput('');
                      }
                    }}
                    placeholder="Add a module (e.g. Module 1: Python Syntax & Variables)..."
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newModuleInput.trim()) return;
                      setCurriculumModules((prev) => [...prev, newModuleInput.trim()]);
                      setNewModuleInput('');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold"
                  >
                    <Plus size={14} />
                    <span>Add Module</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {curriculumModules.map((mod, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {idx + 1}. {mod}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => {
                            setCurriculumModules((prev) => {
                              const next = [...prev];
                              const tmp = next[idx];
                              next[idx] = next[idx - 1];
                              next[idx - 1] = tmp;
                              return next;
                            });
                          }}
                          className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-30"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === curriculumModules.length - 1}
                          onClick={() => {
                            setCurriculumModules((prev) => {
                              const next = [...prev];
                              const tmp = next[idx];
                              next[idx] = next[idx + 1];
                              next[idx + 1] = tmp;
                              return next;
                            });
                          }}
                          className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-30"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCurriculumModules((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-400 hover:text-[#B91C1C] dark:hover:text-red-400"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                  Learning Objectives ({learningObjectives.length})
                </label>
                <div className="flex gap-2 mb-3">
                  <input
                    type="text"
                    value={newObjectiveInput}
                    onChange={(e) => setNewObjectiveInput(e.target.value)}
                    placeholder="Add a learning objective..."
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newObjectiveInput.trim()) return;
                      setLearningObjectives((prev) => [...prev, newObjectiveInput.trim()]);
                      setNewObjectiveInput('');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-bold"
                  >
                    Add Objective
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: DELIVERY & PRICING */}
          {activeStep === 4 && (
            <div className="space-y-6 max-w-4xl">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Delivery Format &amp; Tuition Pricing
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                    Delivery Format
                  </label>
                  <select
                    value={deliveryFormat}
                    onChange={(e) => setDeliveryFormat(e.target.value as any)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    {DELIVERY_FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                    Duration
                  </label>
                  <input
                    type="text"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    placeholder="12 Weeks"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-100 mb-1.5">
                    Sessions / Week
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={sessionsPerWeek}
                    onChange={(e) => setSessionsPerWeek(Number(e.target.value) || 1)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {nodeType !== 'CONTAINER' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-3">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white block">
                      Public Group Tuition (₦)
                    </span>
                    <input
                      type="number"
                      value={publicGroupAmount}
                      onChange={(e) => setPublicGroupAmount(Number(e.target.value) || 0)}
                      className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={publicGroupBillingCycle}
                      onChange={(e) => setPublicGroupBillingCycle(e.target.value)}
                      placeholder="Per Term / Cohort"
                      className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200"
                    />
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-3">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white block">
                      Private 1-on-1 Mentorship (₦)
                    </span>
                    <input
                      type="number"
                      value={privateMentorshipAmount}
                      onChange={(e) =>
                        setPrivateMentorshipAmount(Number(e.target.value) || 0)
                      }
                      className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={privateMentorshipBillingCycle}
                      onChange={(e) => setPrivateMentorshipBillingCycle(e.target.value)}
                      placeholder="Per Month / 1-on-1"
                      className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {(Object.keys(DELIVERY_OPTION_LABELS) as ProgramDeliveryOption[]).map(
                  (opt) => {
                    const active = deliveryOptions.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleDeliveryOption(opt)}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors ${
                          active
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 border-slate-900 dark:border-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        {DELIVERY_OPTION_LABELS[opt]}
                      </button>
                    );
                  }
                )}
              </div>

              {nodeType !== 'CONTAINER' && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80">
                  <ProgrammeTutorEarningsEditor
                    assignments={tutorAssignments}
                    onChange={setTutorAssignments}
                    programmeFee={Number(publicGroupAmount) || 0}
                    programmeTitle={title}
                    compact={true}
                    darkSurface={false}
                  />
                </div>
              )}
            </div>
          )}

          {/* STEP 5: FEATURES & ACCESS */}
          {activeStep === 5 && (
            <div className="space-y-5 max-w-4xl">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Platform Features &amp; Portal Access
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure which interactive modules, clubs, live classes, and resources are unlocked automatically for students enrolled in this programme.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                {[
                  {
                    label: 'Coding Lab (Interactive Code & Robotics Studio)',
                    desc: 'Automatically unlock Coding Lab for active learners enrolled in this programme',
                    checked: hasCodingLab,
                    onChange: setHasCodingLab,
                  },
                  {
                    label: 'EdClub Keyboarding & Practice Club',
                    desc: 'Enable EdClub typing and practice club portal access for enrolled learners',
                    checked: hasEdclub,
                    onChange: setHasEdclub,
                  },
                  {
                    label: 'Live Online Classes & Virtual Classroom Links',
                    desc: 'Enable scheduled live online classes and meeting links for cohorts',
                    checked: hasLiveClasses,
                    onChange: setHasLiveClasses,
                  },
                  {
                    label: 'Downloadable Learning Resources',
                    desc: 'Enable worksheets, slides, and reference downloads',
                    checked: hasResources,
                    onChange: setHasResources,
                  },
                  {
                    label: 'CBT Assessments & Grading',
                    desc: 'Enable native assessments, quizzes, and progress grading',
                    checked: hasAssessments,
                    onChange: setHasAssessments,
                  },
                ].map((feat, i) => (
                  <label
                    key={i}
                    className={`p-4 rounded-xl border flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                      feat.checked
                        ? 'border-[#B91C1C]/40 bg-red-50/35 dark:bg-red-950/25'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div>
                      <span className="font-bold text-slate-900 dark:text-white block">
                        {feat.label}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 block">
                        {feat.desc}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={feat.checked}
                      onChange={(e) => feat.onChange(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded border-slate-300 dark:border-slate-700 text-[#B91C1C] dark:text-red-400"
                    />
                  </label>
                ))}
              </div>

              {/* Managed Public Catalogue Indicators */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Managed Catalogue Indicators
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Explicitly control HOT, IN SESSION, and LIMITED TIME indicators shown on public programme cards.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <div>
                      <span className="font-bold text-slate-900 dark:text-white block">Mark as HOT</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Highlights high-demand or featured intake
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={isHot}
                      onChange={(e) => setIsHot(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-[#B91C1C] dark:text-red-400"
                    />
                  </label>

                  <label className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <div>
                      <span className="font-bold text-slate-900 dark:text-white block">Mark as LIMITED TIME</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Signals a short-window cohort or enrolment offer
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={isLimitedTime}
                      onChange={(e) => setIsLimitedTime(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-[#B91C1C] dark:text-red-400"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Session Start Date (IN SESSION)
                    </label>
                    <input
                      type="date"
                      value={sessionStartAt}
                      onChange={(e) => setSessionStartAt(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Session End Date (IN SESSION)
                    </label>
                    <input
                      type="date"
                      value={sessionEndAt}
                      onChange={(e) => setSessionEndAt(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Enrolment Deadline (LIMITED TIME)
                    </label>
                    <input
                      type="date"
                      value={enrolmentDeadline}
                      onChange={(e) => setEnrolmentDeadline(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  When a Session End Date is set, the programme automatically becomes{' '}
                  <strong>Completed / Concluded</strong> after that date and disables new enrolments.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60 cursor-pointer">
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-100 block">Pause Programme</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Temporarily pauses enrolments &amp; labels card Paused
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={isPaused}
                      onChange={(e) => setIsPaused(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-amber-600"
                    />
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-100 block">
                        Mark Completed / Concluded
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Ends active enrolment &amp; shows card greyed out
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={manuallyCompleted}
                      onChange={(e) => setManuallyCompleted(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    />
                  </label>
                </div>

                {isPaused && (
                  <div className="text-xs">
                    <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Pause Notice (Optional)
                    </label>
                    <input
                      type="text"
                      value={pausedReason}
                      onChange={(e) => setPausedReason(e.target.value)}
                      placeholder="e.g. Admissions paused until next cohort"
                      className="w-full px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                )}
              </div>
              {uploadingCover && (
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Uploading cover image to Cloudinary...
                </p>
              )}
            </div>
          )}
        </div>

        {/* Bottom Step Navigation Footer */}
        <div className="px-6 py-4 bg-slate-50/70 dark:bg-slate-800/50 border-t border-slate-200/80 dark:border-slate-800/90 flex items-center justify-between">
          <button
            type="button"
            disabled={activeStep === 1}
            onClick={() => setActiveStep((s) => Math.max(1, s - 1) as EditorStepId)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft size={14} />
            <span>Previous Step</span>
          </button>

          <div className="flex items-center gap-2.5">
            {activeStep < 5 ? (
              <button
                type="button"
                onClick={() => setActiveStep((s) => Math.min(5, s + 1) as EditorStepId)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold shadow-2xs cursor-pointer"
              >
                <span>Next Step</span>
                <ChevronRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleCommit('PUBLISHED')}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold shadow-2xs cursor-pointer"
              >
                <CheckCircle2 size={14} />
                <span>Publish Programme</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
