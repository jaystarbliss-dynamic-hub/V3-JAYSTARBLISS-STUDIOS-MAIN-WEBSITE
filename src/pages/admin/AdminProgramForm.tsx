import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { doc, getDoc, setDoc, collection, deleteField } from 'firebase/firestore';
import { db, getAllClientDatabases } from '../../lib/firebase';
import {
  fetchProgramInternalStaffById,
  isCorruptedLegacyProgramSlug,
  saveProgramInternalStaff,
} from '../../lib/programInternalStaff';
import {
  ArrowLeft,
  Save,
  Loader2,
  FolderTree,
  ChevronRight,
  AlertTriangle,
  Users,
  UserCheck,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import PhotoUpload from '../../components/admin/PhotoUpload';
import RichTextEditor from '../../components/admin/RichTextEditor';
import ProgrammeTutorEarningsEditor from '../../components/admin/ProgrammeTutorEarningsEditor';
import ProgrammeStructureSection, {
  type ProgrammeStructureState,
} from '../../components/admin/ProgrammeStructureSection';
import {
  type ProgramRecord,
  type ProgramContainerRole,
  type ProgramNodeType,
  type ProgramDeliveryOption,
  type ProgramBillingType,
  type PaystackBillingInterval,
  type ProgramLifecyclePolicy,
  type ProgramRenewalMethod,
  type ProgrammeTutorAssignment,
  PAYSTACK_BILLING_INTERVALS,
  buildCanonicalStructureValues,
  deriveProgrammeBehaviourFromRecord,
  normalizePaystackBillingInterval,
  normalizeProgrammeTutorAssignmentsClient,
  validateProgrammeTutorAssignmentsClient,
  fetchAllProgramsMap,
  getAncestors,
  getDirectChildren,
  getProgramBreadcrumbs,
  resolveProgramCanonicalRoot,
  resolveProgramContainerRole,
  wouldCreateHierarchyCycle,
  executeBranchMove,
  slugifyTitle,
  computeComplimentaryOfferEndDate,
} from '../../lib/programHierarchy';

const AdminProgramForm: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const initialParentId = searchParams.get('parentId') || '';
  const initialNodeType = (searchParams.get('nodeType') as ProgramNodeType) || 'ENROLLABLE';
  const navigate = useNavigate();
  const isEditing = Boolean(id);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  const [initialLoadedParentId, setInitialLoadedParentId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: '',
    slug: '',
    categoryId: 'DIGITAL_AND_TECHNOLOGY',
    image: '',
    bannerUrl: '',
    shortDescription: '',
    longDescription: '',
    status: 'PUBLISHED' as 'DRAFT' | 'PUBLISHED' | 'ARCHIVED',
    isFeatured: false,
    pricing: '',
    deliveryFormat: 'ONLINE',
    targetAudience: 'B2C',
    curriculum: [] as string[],
    learningObjectives: [] as string[],
    hasEdclub: false,
    hasCodingLab: true,
    hasResources: true,
    hasAssessments: true,
    hasLiveClasses: true,
    isGeneralProgram: false,
    sessionsPerWeek: 2,
    sessionDuration: '1 hour',
    seriesName: '',
    stageNumber: 1,
    nextProgramTitle: '',
    curriculumPdfUrl: '',
    curriculumTitle: '',
    curriculumSummary: '',
    // Phase 2 & 3 Recursive Hierarchy Fields
    parentProgramId: initialParentId || '',
    nodeType: initialNodeType as ProgramNodeType,
    containerRole: (
      initialNodeType === 'CONTAINER' || initialNodeType === 'HYBRID' ? 'branch' : null
    ) as ProgramContainerRole,
    canContainChildren: initialNodeType === 'CONTAINER' || initialNodeType === 'HYBRID',
    isEnrollable: initialNodeType !== 'CONTAINER',
    showAsStandalone: false,
    isRequired: true,
    sortOrder: 1,
    prerequisiteProgramIds: [] as string[],
    progressionRule: 'sequential' as 'sequential' | 'flexible',
    deliveryOptions: ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP'] as ProgramDeliveryOption[],
    publicGroupAmount: 35000,
    publicGroupBillingCycle: 'Per Term / Cohort',
    privateMentorshipAmount: 60000,
    privateMentorshipBillingCycle: 'Per Month / 1-on-1',
    // Structured Pricing, Paystack Subscription & Application Controls
    paymentRequired: true,
    billingType: 'ONE_TIME' as ProgramBillingType,
    lifecyclePolicy: 'ONE_OFF' as ProgramLifecyclePolicy,
    renewalMethod: 'MANUAL' as ProgramRenewalMethod,
    billingInterval: 'monthly' as PaystackBillingInterval,
    setupFee: 0,
    billingCycleCount: '',
    firstBillingCondition: 'Charged immediately upon invoice payment',
    renewalTerms: 'Automatically renews each billing cycle via Paystack until cancelled.',
    cancellationTerms: 'Cancel auto-renewal anytime in Billing Center before the next renewal date.',
    gracePeriodDays: 7,
    requiresApproval: true,
    requiresAgreement: false,
    allowApplications: true,
    allowAdminPriceOverride: true,
    // Part 6: Time-Limited Complimentary Offer (Global Programme Offer)
    complimentaryOfferEnabled: false,
    complimentaryOfferStartDate: new Date().toISOString().slice(0, 10),
    complimentaryOfferDurationMonths: 1,
    complimentaryOfferEndDate: '',
    complimentaryOfferReason: '',
    isHot: false,
    isLimitedTime: false,
    sessionStartAt: '',
    sessionEndAt: '',
    enrolmentDeadline: '',
    isPaused: false,
    pausedReason: '',
    manuallyCompleted: false,
    tutorAssignments: [] as ProgrammeTutorAssignment[],
  });

  useEffect(() => {
    let mounted = true;
    const loadData = async () => {
      try {
        const allMap = await fetchAllProgramsMap();
        if (!mounted) return;
        setProgramsMap(allMap);

        if (isEditing && id) {
          const existing = allMap.get(id);
          const docRef = doc(db, 'programs', id);
          const [docSnap, privateStaff] = await Promise.all([
            getDoc(docRef),
            fetchProgramInternalStaffById(db, id),
          ]);
          const rawData = docSnap.exists() ? docSnap.data() : existing;

          if (rawData) {
            const norm = existing;
            const nodeType: ProgramNodeType =
              norm?.nodeType || (rawData.nodeType as ProgramNodeType) || 'ENROLLABLE';
            const pubPrice =
              rawData.publicGroupPricing?.amount ??
              norm?.publicGroupPricing?.amount ??
              (typeof rawData.price === 'number' ? rawData.price : 35000);
            const privPrice =
              rawData.privateMentorshipPricing?.amount ??
              norm?.privateMentorshipPricing?.amount ??
              Math.round(pubPrice * 1.6);

            const loadedParentId =
              rawData.parentProgramId !== undefined
                ? rawData.parentProgramId || ''
                : norm?.parentProgramId || '';
            setInitialLoadedParentId(loadedParentId || null);

            const cleanLoadedSlug = isCorruptedLegacyProgramSlug(rawData.slug)
              ? slugifyTitle(rawData.title || id)
              : rawData.slug;

            setFormData((prev) => ({
              ...prev,
              ...rawData,
              title: rawData.title || '',
              slug: cleanLoadedSlug,
              categoryId: rawData.categoryId || 'DIGITAL_AND_TECHNOLOGY',
              shortDescription: rawData.shortDescription || rawData.description || '',
              longDescription: rawData.longDescription || rawData.fullDescription || '',
              status: rawData.status || (rawData.isPublished === false ? 'DRAFT' : 'PUBLISHED'),
              sessionsPerWeek: rawData.sessionsPerWeek !== undefined ? rawData.sessionsPerWeek : 2,
              sessionDuration: rawData.sessionDuration || '1 hour',
              seriesName: rawData.seriesName || '',
              stageNumber: rawData.stageNumber || 1,
              nextProgramTitle: rawData.nextProgramTitle || '',
              curriculum: Array.isArray(rawData.curriculum) ? rawData.curriculum : [],
              learningObjectives: Array.isArray(rawData.learningObjectives)
                ? rawData.learningObjectives
                : Array.isArray(rawData.outcomes)
                ? rawData.outcomes
                : [],
              parentProgramId: loadedParentId,
              nodeType,
              canContainChildren:
                typeof rawData.canContainChildren === 'boolean'
                  ? rawData.canContainChildren
                  : nodeType === 'CONTAINER' || nodeType === 'HYBRID',
              isEnrollable:
                typeof rawData.isEnrollable === 'boolean'
                  ? rawData.isEnrollable
                  : nodeType !== 'CONTAINER',
              showAsStandalone: Boolean(rawData.showAsStandalone === true),
              isRequired:
                typeof rawData.isRequired === 'boolean' ? rawData.isRequired : true,
              sortOrder:
                typeof rawData.sortOrder === 'number'
                  ? rawData.sortOrder
                  : rawData.order || rawData.stageNumber || 1,
              containerRole:
                rawData.containerRole === 'branch' ||
                rawData.containerRole === 'series' ||
                rawData.containerRole === null
                  ? (rawData.containerRole as ProgramContainerRole)
                  : norm
                  ? resolveProgramContainerRole(norm, allMap)
                  : null,
              prerequisiteProgramIds: Array.isArray(rawData.prerequisiteProgramIds)
                ? rawData.prerequisiteProgramIds
                : [],
              progressionRule:
                (rawData.progressionRule as 'sequential' | 'flexible') ||
                norm?.progressionRule ||
                'sequential',
              deliveryOptions: Array.isArray(rawData.deliveryOptions)
                ? rawData.deliveryOptions
                : ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP'],
              publicGroupAmount: pubPrice,
              publicGroupBillingCycle:
                rawData.publicGroupPricing?.billingCycle || 'Per Term / Cohort',
              privateMentorshipAmount: privPrice,
              privateMentorshipBillingCycle:
                rawData.privateMentorshipPricing?.billingCycle || 'Per Month / 1-on-1',
              paymentRequired:
                rawData.pricingConfig?.paymentRequired ??
                (norm?.pricingConfig ? norm.pricingConfig.paymentRequirement !== 'FREE' : true),
              billingType:
                rawData.pricingConfig?.billingType ||
                norm?.pricingConfig?.billingType ||
                'ONE_TIME',
              lifecyclePolicy:
                (rawData.lifecyclePolicy as ProgramLifecyclePolicy) ||
                norm?.lifecyclePolicy ||
                (rawData.pricingConfig?.billingType === 'RECURRING' ? 'RENEWABLE' : 'ONE_OFF'),
              renewalMethod:
                (rawData.renewalMethod as ProgramRenewalMethod) ||
                norm?.renewalMethod ||
                (rawData.pricingConfig?.billingType === 'RECURRING' ? 'AUTOMATIC' : 'MANUAL'),
              hasEdclub:
                typeof rawData.hasEdclub === 'boolean'
                  ? rawData.hasEdclub
                  : typeof (rawData as Record<string, any>).hasEdClub === 'boolean'
                  ? Boolean((rawData as Record<string, any>).hasEdClub)
                  : Boolean(norm?.hasEdclub ?? false),
              hasCodingLab:
                typeof rawData.hasCodingLab === 'boolean'
                  ? rawData.hasCodingLab
                  : norm?.hasCodingLab ?? true,
              hasResources:
                typeof rawData.hasResources === 'boolean'
                  ? rawData.hasResources
                  : true,
              hasAssessments:
                typeof rawData.hasAssessments === 'boolean'
                  ? rawData.hasAssessments
                  : true,
              hasLiveClasses:
                typeof rawData.hasLiveClasses === 'boolean'
                  ? rawData.hasLiveClasses
                  : true,
              tutorAssignments: normalizeProgrammeTutorAssignmentsClient(
                privateStaff?.tutorAssignments ?? rawData.tutorAssignments ?? norm?.tutorAssignments
              ),
              complimentaryOfferEnabled: Boolean(
                rawData.complimentaryOffer?.enabled ?? norm?.complimentaryOffer?.enabled ?? false
              ),
              complimentaryOfferStartDate:
                rawData.complimentaryOffer?.startDate ||
                norm?.complimentaryOffer?.startDate ||
                new Date().toISOString().slice(0, 10),
              complimentaryOfferDurationMonths:
                Number(
                  rawData.complimentaryOffer?.durationMonths ??
                    norm?.complimentaryOffer?.durationMonths ??
                    1
                ) || 1,
              complimentaryOfferEndDate:
                rawData.complimentaryOffer?.endDate || norm?.complimentaryOffer?.endDate || '',
              complimentaryOfferReason:
                rawData.complimentaryOffer?.reason || norm?.complimentaryOffer?.reason || '',
              billingInterval:
                normalizePaystackBillingInterval(
                  rawData.pricingConfig?.billingInterval ||
                    norm?.pricingConfig?.billingInterval ||
                    'monthly'
                ) || 'monthly',
              setupFee:
                rawData.pricingConfig?.setupFee ?? norm?.pricingConfig?.setupFee ?? 0,
              billingCycleCount:
                rawData.pricingConfig?.billingCycleCount || norm?.pricingConfig?.billingCycleCount
                  ? String(
                      rawData.pricingConfig?.billingCycleCount ||
                        norm?.pricingConfig?.billingCycleCount
                    )
                  : '',
              firstBillingCondition:
                rawData.pricingConfig?.firstBillingCondition ||
                norm?.pricingConfig?.firstBillingCondition ||
                'Charged immediately upon invoice payment',
              renewalTerms:
                rawData.pricingConfig?.renewalTerms ||
                norm?.pricingConfig?.renewalTerms ||
                'Automatically renews each billing cycle via Paystack until cancelled.',
              cancellationTerms:
                rawData.pricingConfig?.cancellationTerms ||
                norm?.pricingConfig?.cancellationTerms ||
                'Cancel auto-renewal anytime in Billing Center before the next renewal date.',
              gracePeriodDays:
                rawData.pricingConfig?.gracePeriodDays ??
                norm?.pricingConfig?.gracePeriodDays ??
                7,
              requiresApproval:
                rawData.enrollmentControls?.requiresApproval ??
                norm?.enrollmentControls?.requiresApproval ??
                true,
              requiresAgreement:
                rawData.enrollmentControls?.requiresAgreement ??
                norm?.enrollmentControls?.requiresAgreement ??
                false,
              allowApplications:
                rawData.enrollmentControls?.allowApplications ??
                norm?.enrollmentControls?.allowApplications ??
                true,
              allowAdminPriceOverride:
                rawData.enrollmentControls?.allowAdminPriceOverride ??
                norm?.enrollmentControls?.allowPricingOverride ??
                true,
              isHot: Boolean(rawData.isHot),
              isLimitedTime: Boolean(rawData.isLimitedTime),
              sessionStartAt:
                typeof rawData.sessionStartAt === 'string'
                  ? rawData.sessionStartAt.slice(0, 10)
                  : '',
              sessionEndAt:
                typeof rawData.sessionEndAt === 'string'
                  ? rawData.sessionEndAt.slice(0, 10)
                  : '',
              enrolmentDeadline:
                typeof rawData.enrolmentDeadline === 'string'
                  ? rawData.enrolmentDeadline.slice(0, 10)
                  : '',
              isPaused: Boolean(rawData.isPaused),
              pausedReason: String(rawData.pausedReason || ''),
              manuallyCompleted: Boolean(rawData.manuallyCompleted),
            }));
          } else {
            setError('Programme not found');
          }
        } else if (initialParentId && allMap.has(initialParentId)) {
          const parentProg = allMap.get(initialParentId)!;
          const siblings = getDirectChildren(parentProg.id, allMap.values());
          const parentIsSeries = resolveProgramContainerRole(parentProg, allMap) === 'series';
          const resolvedRoot = resolveProgramCanonicalRoot(parentProg, allMap);
          setFormData((prev) => ({
            ...prev,
            parentProgramId: parentProg.id,
            categoryId:
              resolvedRoot.rootDefinition?.categoryId || parentProg.categoryId || prev.categoryId,
            seriesName: parentIsSeries ? parentProg.title : '',
            sortOrder: siblings.length + 1,
            stageNumber: siblings.length + 1,
          }));
        }
      } catch (err) {
        console.error(err);
        if (mounted) setError('Failed to load programme configuration');
      } finally {
        if (mounted) setLoading(false);
      }
    };
    loadData();
    return () => {
      mounted = false;
    };
  }, [id, isEditing, initialParentId]);

  const editingProgramRecord = useMemo(
    () => (isEditing && id ? programsMap.get(id) || null : null),
    [isEditing, id, programsMap]
  );

  // Live Breadcrumb Preview for current form state
  const liveBreadcrumbPreview = useMemo(() => {
    const titleLabel = formData.title.trim() || 'Untitled Programme';
    if (!formData.parentProgramId) {
      return [titleLabel];
    }
    const parentCrumbs = getProgramBreadcrumbs(formData.parentProgramId, programsMap);
    return [...parentCrumbs.map((c) => c.title), titleLabel];
  }, [formData.parentProgramId, formData.title, programsMap]);

  const handleStructureChange = (patch: Partial<ProgrammeStructureState>) => {
    setFormData((prev) => {
      const next = { ...prev, ...patch };
      if (patch.parentProgramId !== undefined && patch.parentProgramId) {
        const parentNode = programsMap.get(patch.parentProgramId);
        if (parentNode) {
          const resolved = resolveProgramCanonicalRoot(parentNode, programsMap);
          if (resolved.rootDefinition?.categoryId) {
            next.categoryId = resolved.rootDefinition.categoryId;
          } else if (parentNode.categoryId) {
            next.categoryId = parentNode.categoryId;
          }
          if (!isEditing) {
            const siblings = getDirectChildren(patch.parentProgramId, programsMap.values());
            next.sortOrder = siblings.length + 1;
            next.stageNumber = siblings.length + 1;
          }
        }
      }
      return next;
    });
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value, type } = e.target;
    setFormData((prev) => {
      const next: any = {
        ...prev,
        [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked : value,
      };
      if (name === 'title' && !isEditing && (!prev.slug || prev.slug === slugifyTitle(prev.title))) {
        next.slug = slugifyTitle(value);
      }
      if (name === 'parentProgramId' && value && programsMap.has(value)) {
        const parentNode = programsMap.get(value)!;
        const resolved = resolveProgramCanonicalRoot(parentNode, programsMap);
        if (resolved.rootDefinition?.categoryId) {
          next.categoryId = resolved.rootDefinition.categoryId;
        } else if (parentNode.categoryId) {
          next.categoryId = parentNode.categoryId;
        }
      }
      if (name === 'nodeType') {
        if (value === 'CONTAINER') {
          next.isEnrollable = false;
          next.canContainChildren = true;
        } else if (value === 'HYBRID') {
          next.isEnrollable = true;
          next.canContainChildren = true;
        } else if (value === 'ENROLLABLE') {
          next.isEnrollable = true;
        }
      }
      return next;
    });
  };

  const toggleDeliveryOption = (option: ProgramDeliveryOption) => {
    setFormData((prev) => {
      const exists = prev.deliveryOptions.includes(option);
      const next = exists
        ? prev.deliveryOptions.filter((o) => o !== option)
        : [...prev.deliveryOptions, option];
      return {
        ...prev,
        deliveryOptions: next.length > 0 ? next : ['PUBLIC_GROUP'],
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const parentId = formData.parentProgramId ? formData.parentProgramId : null;
      const existingRecord = isEditing && id ? programsMap.get(id) : null;
      const isEditingPrimaryRoot = Boolean(
        existingRecord && existingRecord.isPrimaryRoot && !existingRecord.parentProgramId
      );

      if (!isEditingPrimaryRoot && !parentId) {
        setError('Please select a primary parent programme (or nested folder) before saving.');
        setSaving(false);
        return;
      }

      let ancestorIds: string[] = [];
      let rootProgramId: string | null = null;

      if (parentId && programsMap.has(parentId)) {
        const parentAncestors = getAncestors(parentId, programsMap);
        ancestorIds = [...parentAncestors.map((a) => a.id), parentId];
        rootProgramId = ancestorIds[0] || parentId;
      }

      const targetId = isEditing && id ? id : doc(collection(db, 'programs')).id;
      if (isEditing && id && parentId) {
        const cycleCheck = wouldCreateHierarchyCycle(id, parentId, programsMap);
        if (cycleCheck.invalid) {
          setError(
            cycleCheck.reason ||
              'Invalid parent selection: a programme cannot be moved under itself or one of its own descendants.'
          );
          setSaving(false);
          return;
        }
      }

      if (!parentId) {
        rootProgramId = targetId;
      }

      const isPublished = formData.status === 'PUBLISHED';
      const isArchived = formData.status === 'ARCHIVED';
      const parentProg = parentId ? programsMap.get(parentId) : null;
      const parentIsSeries =
        parentProg && resolveProgramContainerRole(parentProg, programsMap) === 'series';

      const canonicalStructure = buildCanonicalStructureValues({
        behaviour: deriveProgrammeBehaviourFromRecord(formData.nodeType),
        isLearningSeriesContainer: formData.containerRole === 'series',
        progressionRule: formData.progressionRule,
      });
      const effectiveContainerRole: ProgramContainerRole = canonicalStructure.containerRole;

      const pubAmount = Number(formData.publicGroupAmount) || 0;
      const privAmount = Number(formData.privateMentorshipAmount) || 0;
      const formattedPrice =
        formData.pricing?.trim() ||
        (pubAmount > 0 ? `₦${pubAmount.toLocaleString()}` : 'Contact Us');

      const parentRootRes =
        parentId && programsMap.has(parentId)
          ? resolveProgramCanonicalRoot(programsMap.get(parentId)!, programsMap)
          : null;
      const resolvedCategoryId =
        parentRootRes?.rootDefinition?.categoryId || formData.categoryId;
      const tutorValidation = validateProgrammeTutorAssignmentsClient(
        formData.tutorAssignments
      );
      if (!tutorValidation.valid) {
        setError(tutorValidation.errors.join(' '));
        setSaving(false);
        return;
      }

      const nowIso = new Date().toISOString();

      const {
        tutorAssignments: _omitFormTutorAssignments,
        ...publicFormData
      } = formData;
      const sanitizedSlug = isCorruptedLegacyProgramSlug(formData.slug)
        ? slugifyTitle(formData.title)
        : formData.slug.trim();

      const payload: any = {
        ...publicFormData,
        // Private staff & payout assignments are stored strictly in programInternalStaff/{id}, never on public programs docs
        tutorAssignments: deleteField(),
        assignedTutorIds: deleteField(),
        categoryId: resolvedCategoryId,
        primaryRootKey: parentRootRes?.rootKey ?? existingRecord?.primaryRootKey ?? null,
        slug: sanitizedSlug || slugifyTitle(formData.title),
        shortDescription: formData.shortDescription,
        fullDescription: formData.longDescription,
        description: formData.shortDescription,
        featuredImage: formData.image || formData.bannerUrl || '',
        outcomes: formData.learningObjectives,
        learningObjectives: formData.learningObjectives,
        parentProgramId: parentId,
        rootProgramId,
        ancestorIds,
        sortOrder: Number(formData.sortOrder) || 1,
        order: Number(formData.sortOrder) || 1,
        stageNumber: Number(formData.sortOrder) || Number(formData.stageNumber) || 1,
        seriesName: parentIsSeries ? parentProg.title : formData.seriesName || '',
        programPack: parentProg ? parentProg.title : formData.seriesName || formData.title,
        nodeType: canonicalStructure.nodeType,
        containerRole: effectiveContainerRole,
        canContainChildren: canonicalStructure.canContainChildren,
        isEnrollable:
          canonicalStructure.nodeType === 'CONTAINER' ? false : Boolean(formData.isEnrollable),
        showAsStandalone: Boolean(parentId && formData.showAsStandalone),
        isRequired: Boolean(formData.isRequired),
        isPublished,
        isArchived,
        isUnassigned: false,
        prerequisiteProgramIds: formData.prerequisiteProgramIds,
        progressionRule: canonicalStructure.progressionRule,
        deliveryOptions: formData.deliveryOptions,
        pricing: formData.paymentRequired ? formattedPrice : 'Free',
        price: formData.paymentRequired ? pubAmount : 0,
        publicGroupPricing: {
          amount: formData.paymentRequired ? pubAmount : 0,
          currency: 'NGN',
          billingCycle: formData.publicGroupBillingCycle || 'Per Term / Cohort',
          label: 'Public Group Class',
        },
        privateMentorshipPricing: {
          amount: formData.paymentRequired ? privAmount : 0,
          currency: 'NGN',
          billingCycle: formData.privateMentorshipBillingCycle || 'Per Month / 1-on-1',
          label: 'Private 1-on-1 Mentorship',
        },
        lifecyclePolicy: formData.lifecyclePolicy || 'ONE_OFF',
        renewalMethod:
          formData.lifecyclePolicy === 'ONE_OFF'
            ? 'MANUAL'
            : formData.billingType === 'RECURRING'
            ? formData.renewalMethod || 'AUTOMATIC'
            : 'MANUAL',
        hasCodingLab: Boolean(formData.hasCodingLab),
        hasEdclub: Boolean(formData.hasEdclub),
        hasEdClub: Boolean(formData.hasEdclub),
        hasResources: Boolean(formData.hasResources),
        hasAssessments: Boolean(formData.hasAssessments),
        hasLiveClasses: Boolean(formData.hasLiveClasses),
        isGeneralProgram: Boolean(formData.isGeneralProgram),
        complimentaryOffer: formData.complimentaryOfferEnabled
          ? {
              enabled: true,
              offerType: 'GLOBAL_PROGRAMME' as const,
              startDate:
                formData.complimentaryOfferStartDate || new Date().toISOString().slice(0, 10),
              endDate:
                formData.complimentaryOfferEndDate ||
                computeComplimentaryOfferEndDate(
                  formData.complimentaryOfferStartDate || new Date().toISOString().slice(0, 10),
                  Number(formData.complimentaryOfferDurationMonths) || 1
                ),
              durationMonths: Math.max(1, Number(formData.complimentaryOfferDurationMonths) || 1),
              durationUnit: 'MONTHS' as const,
              standardFee: Math.max(0, pubAmount),
              complimentaryFee: 0 as const,
              reason:
                String(formData.complimentaryOfferReason || '').trim() ||
                'Complimentary introductory access window',
              programId: targetId,
              updatedAt: nowIso,
            }
          : null,
        pricingConfig: {
          paymentRequired: Boolean(formData.paymentRequired),
          billingType: formData.paymentRequired ? formData.billingType : 'ONE_TIME',
          billingInterval:
            formData.paymentRequired && formData.billingType === 'RECURRING'
              ? normalizePaystackBillingInterval(formData.billingInterval)
              : null,
          currency: 'NGN',
          amount: formData.paymentRequired ? Math.max(0, pubAmount) : 0,
          amountMinorUnits: formData.paymentRequired ? Math.round(Math.max(0, pubAmount) * 100) : 0,
          setupFee: formData.paymentRequired ? Math.max(0, Number(formData.setupFee) || 0) : 0,
          setupFeeMinorUnits: formData.paymentRequired
            ? Math.round(Math.max(0, Number(formData.setupFee) || 0) * 100)
            : 0,
          billingCycleCount:
            formData.billingType === 'RECURRING' && Number(formData.billingCycleCount) > 0
              ? Math.floor(Number(formData.billingCycleCount))
              : null,
          firstBillingCondition: String(formData.firstBillingCondition || '').trim(),
          renewalTerms: String(formData.renewalTerms || '').trim(),
          cancellationTerms: String(formData.cancellationTerms || '').trim(),
          gracePeriodDays: Math.max(0, Number(formData.gracePeriodDays) || 7),
        },
        enrollmentControls: {
          requiresApproval: Boolean(formData.requiresApproval),
          requiresAgreement: Boolean(formData.requiresAgreement),
          allowApplications: Boolean(formData.allowApplications),
          allowAdminPriceOverride: Boolean(formData.allowAdminPriceOverride),
        },
        isHot: Boolean(formData.isHot),
        isLimitedTime: Boolean(formData.isLimitedTime),
        sessionStartAt: formData.sessionStartAt || null,
        sessionEndAt: formData.sessionEndAt || null,
        enrolmentDeadline: formData.enrolmentDeadline || null,
        isPaused: Boolean(formData.isPaused),
        pausedAt: formData.isPaused ? existingRecord?.pausedAt || nowIso : null,
        pausedReason: formData.isPaused ? String(formData.pausedReason || '').trim() || null : null,
        manuallyCompleted: Boolean(formData.manuallyCompleted),
        publishedAt: isPublished ? existingRecord?.publishedAt || nowIso : existingRecord?.publishedAt || null,
        updatedAt: nowIso,
      };

      if (!isEditing) {
        payload.createdAt = nowIso;
      }

      const dbs = getAllClientDatabases();
      await Promise.all(
        dbs.map((database) =>
          Promise.all([
            setDoc(doc(database, 'programs', targetId), payload, { merge: true }),
            saveProgramInternalStaff(
              database,
              targetId,
              tutorValidation.normalized,
              tutorValidation.normalized.map((a) => a.tutorId)
            ),
          ]).catch((err) => {
            if (database === db) throw err;
          })
        )
      );

      // If editing and the parentProgramId changed, also update all descendants' ancestorIds & rootProgramId
      if (isEditing && id) {
        const previousRecord = programsMap.get(id);
        if (previousRecord && previousRecord.parentProgramId !== parentId) {
          const updatedMap = new Map(programsMap);
          updatedMap.set(id, {
            ...previousRecord,
            ...payload,
            id,
          });
          await executeBranchMove(id, parentId, updatedMap);
        }
      }

      navigate('/admin/programs');
    } catch (err: any) {
      console.error(err);
      setError(err?.message || 'Failed to save programme');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="animate-spin text-brand-red h-8 w-8" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/admin/programs"
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition-colors"
        >
          <ArrowLeft size={16} />
          <span>Back to Programme Hierarchy Manager</span>
        </Link>
        <span className="text-xs font-mono text-slate-500">
          {isEditing ? `Programme ID: ${id} (Preserved)` : 'Create Programme / Nested Sub-Programme'}
        </span>
      </div>

      {/* Live Hierarchy Breadcrumb Banner */}
      <div className="mb-6 p-4 rounded-2xl bg-slate-900 text-white border border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <FolderTree size={14} className="text-brand-red" />
            <span>Hierarchy Placement Preview (Depth Level {liveBreadcrumbPreview.length - 1})</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
            {liveBreadcrumbPreview.map((crumb, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 && <ChevronRight size={14} className="text-slate-500 shrink-0" />}
                <span
                  className={
                    idx === liveBreadcrumbPreview.length - 1
                      ? 'px-2.5 py-0.5 rounded-md bg-brand-red text-white'
                      : 'text-slate-300'
                  }
                >
                  {crumb}
                </span>
              </React.Fragment>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200">
            {formData.nodeType === 'CONTAINER'
              ? formData.containerRole === 'series'
                ? 'Learning Series Container'
                : 'Ordinary Programme Group'
              : formData.nodeType === 'HYBRID'
              ? formData.containerRole === 'series'
                ? 'Hybrid Learning Series'
                : 'Hybrid Programme'
              : 'Standard Enrollable Programme'}
          </span>
        </div>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 text-red-600 rounded-xl flex items-center gap-2 text-sm font-medium">
          <AlertTriangle size={18} />
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 dark:border-slate-800 rounded-2xl shadow-sm border border-gray-200 overflow-hidden"
      >
        <div className="p-6 md:p-8 space-y-8">
          {/* SECTION 1: UNIFIED STRUCTURE, PLACEMENT & LEARNING SERIES */}
          <div className="pb-6 border-b border-slate-200 dark:border-slate-800">
            <ProgrammeStructureSection
              value={{
                parentProgramId: formData.parentProgramId,
                sortOrder: Number(formData.sortOrder) || 1,
                nodeType: formData.nodeType,
                containerRole: formData.containerRole,
                canContainChildren: formData.canContainChildren,
                isEnrollable: formData.isEnrollable,
                isRequired: formData.isRequired,
                showAsStandalone: formData.showAsStandalone,
                progressionRule: formData.progressionRule,
                prerequisiteProgramIds: formData.prerequisiteProgramIds,
              }}
              onChange={handleStructureChange}
              programsMap={programsMap}
              editingProgram={editingProgramRecord}
              programmeTitlePreview={formData.title}
              initialEditingParentId={initialLoadedParentId}
            />
          </div>

          {/* SECTION 2: CORE IDENTITY */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-200">
                Programme / Sub-Programme Title
              </label>
              <input
                type="text"
                name="title"
                required
                value={formData.title}
                onChange={handleChange}
                placeholder="e.g. Web Development, HTML Foundations, Piano Mastery"
                className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-red focus:border-brand-red dark:bg-slate-900 dark:border-slate-700 dark:text-white"
              />
            </div>
            <div className="space-y-2">
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-200">
                Slug (URL Identifier)
              </label>
              <input
                type="text"
                name="slug"
                required
                value={formData.slug}
                onChange={handleChange}
                className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-red focus:border-brand-red dark:bg-slate-900 dark:border-slate-700 dark:text-white font-mono text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Category
              </label>
              <select
                name="categoryId"
                required
                value={formData.categoryId}
                onChange={handleChange}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red bg-white dark:bg-slate-900 dark:border-slate-800 dark:text-white"
              >
                <option value="">Select Category...</option>
                <option value="DIGITAL_AND_TECHNOLOGY">Digital &amp; Technology</option>
                <option value="CREATIVE">Creative &amp; Design</option>
                <option value="MUSIC">Music</option>
                <option value="ACADEMICS">Academics</option>
                <option value="EXAM_PREPARATION">Exam Preparation</option>
                <option value="PERSONALIZED_LEARNING">Personalized Learning</option>
                <option value="SCHOOL_PROGRAMS">School Programs &amp; Clubs</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Delivery Format
              </label>
              <select
                name="deliveryFormat"
                value={formData.deliveryFormat}
                onChange={handleChange}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red bg-white dark:bg-slate-900 dark:border-slate-800 dark:text-white"
              >
                <option value="ONLINE">Online</option>
                <option value="PHYSICAL">Physical</option>
                <option value="HYBRID">Hybrid</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Target Audience
              </label>
              <select
                name="targetAudience"
                value={formData.targetAudience || 'B2C'}
                onChange={handleChange}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white"
              >
                <option value="B2C">Direct to Consumer (B2C)</option>
                <option value="B2B_SCHOOLS">Schools (B2B)</option>
                <option value="CORPORATE">Corporate Training</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Display Pricing Text
              </label>
              <input
                type="text"
                name="pricing"
                value={formData.pricing}
                onChange={handleChange}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white"
                placeholder="e.g. ₦35,000 or Contact Us"
              />
            </div>
          </div>

          {/* SECTION 3: PUBLIC GROUP VS PRIVATE 1-ON-1 MENTORSHIP PRICING */}
          <div className="p-5 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 space-y-4">
            <div>
              <h3 className="text-sm font-black text-emerald-950 dark:text-emerald-200 uppercase tracking-wider flex items-center gap-2">
                <Users size={16} />
                <span>2. Delivery Options &amp; Tiered Enrolment Pricing</span>
              </h3>
              <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                Configure independent pricing for Public Group Classes versus Private 1-on-1 Mentorship so student onboarding and parent enrolment calculate exact fees.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {(
                [
                  { key: 'PUBLIC_GROUP', label: 'Public Group Class' },
                  { key: 'PRIVATE_MENTORSHIP', label: 'Private 1-on-1 Mentorship' },
                  { key: 'SCHOOL_COHORT', label: 'Partner School Cohort' },
                  { key: 'SELF_PACED', label: 'Self-Paced Guided' },
                ] as Array<{ key: ProgramDeliveryOption; label: string }>
              ).map((item) => {
                const active = formData.deliveryOptions.includes(item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleDeliveryOption(item.key)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center gap-1.5 ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {active && <CheckCircle2 size={13} />}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/50 space-y-3">
                <div className="flex items-center gap-2 text-xs font-black text-slate-900 dark:text-white uppercase">
                  <Users size={14} className="text-emerald-600" />
                  <span>Public Group Class Pricing (NGN)</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Amount (₦)
                    </label>
                    <input
                      type="number"
                      name="publicGroupAmount"
                      min={0}
                      value={formData.publicGroupAmount}
                      onChange={handleChange}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Billing Cycle
                    </label>
                    <input
                      type="text"
                      name="publicGroupBillingCycle"
                      value={formData.publicGroupBillingCycle}
                      onChange={handleChange}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center gap-2 text-xs font-black text-slate-900 dark:text-white uppercase">
                  <UserCheck size={14} className="text-[#14284B] dark:text-slate-300" />
                  <span>Private 1-on-1 Mentorship Pricing (NGN)</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Amount (₦)
                    </label>
                    <input
                      type="number"
                      name="privateMentorshipAmount"
                      min={0}
                      value={formData.privateMentorshipAmount}
                      onChange={handleChange}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Billing Cycle
                    </label>
                    <input
                      type="text"
                      name="privateMentorshipBillingCycle"
                      value={formData.privateMentorshipBillingCycle}
                      onChange={handleChange}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Structured Billing Model, Paystack Recurring & Administrative Controls */}
            <div className="pt-3 border-t border-emerald-200/80 dark:border-emerald-900/50 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Payment Requirement
                  </label>
                  <select
                    value={formData.paymentRequired ? 'PAID' : 'FREE'}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        paymentRequired: e.target.value === 'PAID',
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white dark:bg-slate-900 dark:border-slate-700 dark:text-white"
                  >
                    <option value="PAID">Paid Programme</option>
                    <option value="FREE">Free Programme (₦0)</option>
                  </select>
                </div>

                {formData.paymentRequired && (
                  <>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Billing Model
                      </label>
                      <select
                        value={formData.billingType}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            billingType:
                              e.target.value === 'RECURRING' ? 'RECURRING' : 'ONE_TIME',
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white dark:bg-slate-900 dark:border-slate-700 dark:text-white"
                      >
                        <option value="ONE_TIME">One-Time Fee</option>
                        <option value="RECURRING">Recurring Subscription (Paystack)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Optional Setup Fee (₦)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={formData.setupFee}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            setupFee: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white dark:bg-slate-900 dark:border-slate-700 dark:text-white tabular-nums"
                      />
                    </div>

                    <div className="flex flex-col justify-end">
                      <div className="px-3 py-2 rounded-lg bg-white/80 dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                        Paystack Minor Units:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {Math.round(Math.max(0, Number(formData.publicGroupAmount) || 0) * 100).toLocaleString()} kobo
                        </strong>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {formData.paymentRequired && formData.billingType === 'RECURRING' && (
                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 space-y-3">
                  <p className="text-xs font-black text-emerald-900 dark:text-emerald-300 uppercase tracking-wider">
                    Recurring Paystack Subscription Settings
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Paystack Billing Interval
                      </label>
                      <select
                        value={formData.billingInterval}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            billingInterval:
                              normalizePaystackBillingInterval(e.target.value) || 'monthly',
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                      >
                        {PAYSTACK_BILLING_INTERVALS.map((iv) => (
                          <option key={iv.value} value={iv.value}>
                            {iv.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Cycle Limit (Optional)
                      </label>
                      <input
                        type="number"
                        min={0}
                        placeholder="Ongoing until cancelled"
                        value={formData.billingCycleCount}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            billingCycleCount: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Failed Renewal Grace Period (Days)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={formData.gracePeriodDays}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            gracePeriodDays: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Renewal Terms Summary
                      </label>
                      <input
                        type="text"
                        value={formData.renewalTerms}
                        onChange={(e) =>
                          setFormData((prev) => ({ ...prev, renewalTerms: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Cancellation Policy Summary
                      </label>
                      <input
                        type="text"
                        value={formData.cancellationTerms}
                        onChange={(e) =>
                          setFormData((prev) => ({ ...prev, cancellationTerms: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Part 3: Programme Lifecycle Policy (ONE_OFF vs RENEWABLE) & Renewal Method */}
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  Programme Lifecycle &amp; Renewal Policy
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Lifecycle Policy
                    </label>
                    <select
                      value={formData.lifecyclePolicy}
                      onChange={(e) => {
                        const nextPolicy = e.target.value as ProgramLifecyclePolicy;
                        setFormData((prev) => ({
                          ...prev,
                          lifecyclePolicy: nextPolicy,
                          renewalMethod:
                            nextPolicy === 'ONE_OFF'
                              ? 'MANUAL'
                              : prev.billingType === 'RECURRING'
                              ? prev.renewalMethod
                              : 'MANUAL',
                        }));
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                    >
                      <option value="ONE_OFF">
                        One-Off / Non-Renewable (Ends after term/duration without auto-renewal)
                      </option>
                      <option value="RENEWABLE">
                        Renewable / Ongoing (Continues across cycles when renewed)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Renewal Method
                    </label>
                    <select
                      value={formData.renewalMethod}
                      disabled={
                        formData.lifecyclePolicy === 'ONE_OFF' ||
                        formData.billingType !== 'RECURRING'
                      }
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          renewalMethod: e.target.value as ProgramRenewalMethod,
                        }))
                      }
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white disabled:opacity-50"
                    >
                      <option value="MANUAL">
                        Manual Renewal in Billing Center (No automatic card charge)
                      </option>
                      <option value="AUTOMATIC">
                        Automatic Paystack Subscription Renewal (Requires recurring consent)
                      </option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Part 6: Time-Limited Complimentary Offer (Preserves Standard Fee) */}
              {formData.paymentRequired && (
                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-black uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
                        Time-Limited Complimentary Offer (Global Programme Window)
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Grants temporary ₦0 complimentary access for a defined period in Africa/Lagos timezone while preserving the standard fee (₦{Number(formData.publicGroupAmount || 0).toLocaleString('en-NG')}) after expiry.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(formData.complimentaryOfferEnabled)}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            complimentaryOfferEnabled: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 accent-emerald-600 rounded"
                      />
                      <span>Enable Offer</span>
                    </label>
                  </div>

                  {formData.complimentaryOfferEnabled && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          Offer Start Date (Africa/Lagos)
                        </label>
                        <input
                          type="date"
                          value={formData.complimentaryOfferStartDate}
                          onChange={(e) => {
                            const start = e.target.value;
                            const end = computeComplimentaryOfferEndDate(
                              start,
                              Number(formData.complimentaryOfferDurationMonths) || 1
                            );
                            setFormData((prev) => ({
                              ...prev,
                              complimentaryOfferStartDate: start,
                              complimentaryOfferEndDate: end,
                            }));
                          }}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          Complimentary Duration (Months)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={36}
                          value={formData.complimentaryOfferDurationMonths}
                          onChange={(e) => {
                            const months = Math.max(1, Number(e.target.value) || 1);
                            const end = computeComplimentaryOfferEndDate(
                              formData.complimentaryOfferStartDate,
                              months
                            );
                            setFormData((prev) => ({
                              ...prev,
                              complimentaryOfferDurationMonths: months,
                              complimentaryOfferEndDate: end,
                            }));
                          }}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          Offer End Date (Inclusive)
                        </label>
                        <input
                          type="date"
                          value={
                            formData.complimentaryOfferEndDate ||
                            computeComplimentaryOfferEndDate(
                              formData.complimentaryOfferStartDate,
                              Number(formData.complimentaryOfferDurationMonths) || 1
                            )
                          }
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              complimentaryOfferEndDate: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          Offer Reason / Public Label
                        </label>
                        <input
                          type="text"
                          value={formData.complimentaryOfferReason}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              complimentaryOfferReason: e.target.value,
                            }))
                          }
                          placeholder="e.g. 2-Month Complimentary Partnership Launch Offer"
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Administrative Application & Agreement Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {[
                  {
                    key: 'allowApplications',
                    label: 'Allow New Applications',
                    desc: 'Students can submit applications',
                  },
                  {
                    key: 'requiresApproval',
                    label: 'Requires Admin Approval',
                    desc: 'Review before fee/access activation',
                  },
                  {
                    key: 'requiresAgreement',
                    label: 'Require Electronic Agreement',
                    desc: 'Must sign before paying invoice',
                  },
                  {
                    key: 'allowAdminPriceOverride',
                    label: 'Allow Fee Override',
                    desc: 'Admin can adjust fee on approval',
                  },
                ].map((ctrl) => (
                  <label
                    key={ctrl.key}
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean((formData as any)[ctrl.key])}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          [ctrl.key]: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 accent-[#B91C1C] rounded"
                    />
                    <div className="min-w-0">
                      <span className="block text-xs font-bold text-slate-900 dark:text-white">
                        {ctrl.label}
                      </span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        {ctrl.desc}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* SECTION 3B: TUTOR ASSIGNMENT & EARNINGS CONFIGURATION */}
          <ProgrammeTutorEarningsEditor
            assignments={formData.tutorAssignments}
            onChange={(next) =>
              setFormData((prev) => ({
                ...prev,
                tutorAssignments: next,
              }))
            }
            programmeFee={formData.paymentRequired ? Number(formData.publicGroupAmount || 0) : 0}
            programmeTitle={formData.title}
            darkSurface={true}
          />



          {/* SESSIONS & SCHEDULE CONFIGURATION */}
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-black text-gray-900 dark:text-white uppercase tracking-wider">
              Delivery Schedule &amp; Session Frequency
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                  Sessions Per Week
                </label>
                <select
                  name="sessionsPerWeek"
                  value={formData.sessionsPerWeek}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      sessionsPerWeek: Number(e.target.value) || 1,
                    }))
                  }
                  className="w-full px-3.5 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-sm"
                >
                  <option value={1}>1 Session / Week</option>
                  <option value={2}>2 Sessions / Week</option>
                  <option value={3}>3 Sessions / Week</option>
                  <option value={4}>4 Sessions / Week</option>
                  <option value={5}>5 Sessions / Week (Daily Intensive)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                  Duration of Each Session
                </label>
                <input
                  type="text"
                  name="sessionDuration"
                  value={formData.sessionDuration}
                  onChange={handleChange}
                  placeholder="e.g. 45 minutes, 1 hour, 1 hr 30 mins"
                  className="w-full px-3.5 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-sm"
                />
              </div>
            </div>
          </div>

          <PhotoUpload
            label="Programme Cover Photo"
            value={formData.image || ''}
            onChange={(url) => setFormData((prev) => ({ ...prev, image: url }))}
            helpText="Upload a high-resolution cover banner for this programme or sub-programme."
          />

          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Short Summary
            </label>
            <input
              type="text"
              name="shortDescription"
              value={formData.shortDescription}
              onChange={handleChange}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white"
              placeholder="e.g. Master semantic HTML5 document structure, forms, and accessibility."
            />
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Detailed Description
            </label>
            <div className="bg-white rounded-xl overflow-hidden border border-gray-200 dark:border-slate-700">
              <RichTextEditor
                value={formData.longDescription}
                onChange={(value) => setFormData({ ...formData, longDescription: value })}
                placeholder="Write detailed programme description..."
                minHeight="160px"
              />
            </div>
          </div>

          {/* CURRICULUM SYLLABUS & DOCUMENT ATTACHMENT */}
          <div className="p-5 rounded-2xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-4">
            <div>
              <h3 className="text-sm font-black text-[#14284B] dark:text-white uppercase tracking-wider">
                Programme Curriculum &amp; Syllabus Document
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Attach an official PDF or Google Drive curriculum syllabus.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                  Curriculum Document Title
                </label>
                <input
                  type="text"
                  name="curriculumTitle"
                  value={formData.curriculumTitle || ''}
                  onChange={handleChange}
                  placeholder="e.g. Web Development Core Syllabus"
                  className="w-full px-3.5 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                  Curriculum PDF / Google Drive Link
                </label>
                <input
                  type="url"
                  name="curriculumPdfUrl"
                  value={formData.curriculumPdfUrl || ''}
                  onChange={handleChange}
                  placeholder="https://drive.google.com/... or https://..."
                  className="w-full px-3.5 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-sm font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                Curriculum Short Overview / Notes
              </label>
              <textarea
                name="curriculumSummary"
                rows={2}
                value={formData.curriculumSummary || ''}
                onChange={handleChange}
                placeholder="Key competencies, term milestones, and project goals covered in this syllabus..."
                className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-xs resize-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-300">
                Curriculum Modules / Lessons (One item per line)
              </label>
              <textarea
                name="curriculum"
                rows={6}
                value={
                  Array.isArray(formData.curriculum)
                    ? formData.curriculum.join('\n')
                    : ''
                }
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    curriculum: e.target.value
                      .split('\n')
                      .map((line) => line.trim())
                      .filter(Boolean),
                  }))
                }
                className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-sm"
                placeholder={'Module 1: Introduction & Setup\nModule 2: Core Principles\nModule 3: Capstone Project'}
              />
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-300">
                Learning Objectives &amp; Outcomes (One item per line)
              </label>
              <textarea
                name="learningObjectives"
                rows={6}
                value={
                  Array.isArray(formData.learningObjectives)
                    ? formData.learningObjectives.join('\n')
                    : ''
                }
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    learningObjectives: e.target.value
                      .split('\n')
                      .map((line) => line.trim())
                      .filter(Boolean),
                  }))
                }
                className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-brand-red dark:bg-slate-900 dark:border-slate-800 dark:text-white text-sm"
                placeholder={'Build semantic web layouts\nUnderstand responsive CSS Grid & Flexbox\nDeploy live projects'}
              />
            </div>
          </div>

          {/* Program Features & Access Control */}
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-black text-gray-900 dark:text-white uppercase tracking-wider">
              Programme Modules &amp; Feature Access Control
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-[#14284B] dark:text-white">
                    Assign EdClub to Programme
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      name="hasEdclub"
                      checked={formData.hasEdclub}
                      onChange={handleChange}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#14284B]"></div>
                  </label>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                  Unlocks Typing Masters Academy &amp; EdClub workspace for students enrolled in this programme.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/60 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-amber-950 dark:text-amber-200">
                    General Partner School Curriculum
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      name="isGeneralProgram"
                      checked={formData.isGeneralProgram}
                      onChange={handleChange}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-600"></div>
                  </label>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                  Marks this programme as available to partner school cohorts.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-gray-900 dark:text-white">
                    Learning Resources &amp; Library
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      name="hasResources"
                      checked={formData.hasResources}
                      onChange={handleChange}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-brand-red"></div>
                  </label>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                  Enables access to curriculum downloads, study guides, and worksheets.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-gray-900 dark:text-white">
                    Examination &amp; Assessment Center
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      name="hasAssessments"
                      checked={formData.hasAssessments}
                      onChange={handleChange}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                  Enables online tests, logic quizzes, and invigilated exams assigned to this unit.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-900/60 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-sky-950 dark:text-sky-200">
                    Coding Lab &amp; Coding Studio Access
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      name="hasCodingLab"
                      checked={formData.hasCodingLab}
                      onChange={handleChange}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-sky-600"></div>
                  </label>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                  Grants interactive Coding Lab &amp; 3D Coding Adventures while this programme is active.
                </p>
              </div>
            </div>
          </div>

          {/* Managed Catalogue Indicators */}
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-4">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                Managed Catalogue Indicators
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Controls optional HOT, IN SESSION, and LIMITED TIME indicators displayed on public programme cards.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <span className="font-bold text-slate-800 dark:text-slate-200">Mark as HOT</span>
                <input
                  type="checkbox"
                  name="isHot"
                  checked={formData.isHot}
                  onChange={handleChange}
                  className="w-4 h-4 rounded border-slate-300 text-brand-red"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <span className="font-bold text-slate-800 dark:text-slate-200">Mark as LIMITED TIME</span>
                <input
                  type="checkbox"
                  name="isLimitedTime"
                  checked={formData.isLimitedTime}
                  onChange={handleChange}
                  className="w-4 h-4 rounded border-slate-300 text-brand-red"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Session Start Date
                </label>
                <input
                  type="date"
                  name="sessionStartAt"
                  value={formData.sessionStartAt}
                  onChange={handleChange}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Session End Date
                </label>
                <input
                  type="date"
                  name="sessionEndAt"
                  value={formData.sessionEndAt}
                  onChange={handleChange}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Enrolment Deadline
                </label>
                <input
                  type="date"
                  name="enrolmentDeadline"
                  value={formData.enrolmentDeadline}
                  onChange={handleChange}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Time-limited programmes with an End Date automatically transition to <strong>Completed / Concluded</strong> once the end date passes (blocking new enrolments while staying visible as historical).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
              <label className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200 block">
                    Pause Programme
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Temporarily halts new enrolments and marks card as Paused
                  </span>
                </div>
                <input
                  type="checkbox"
                  name="isPaused"
                  checked={formData.isPaused}
                  onChange={handleChange}
                  className="w-4 h-4 rounded border-slate-300 text-amber-600"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200 block">
                    Mark Completed / Concluded
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Immediately ends active access and greys out card in Explore Programmes
                  </span>
                </div>
                <input
                  type="checkbox"
                  name="manuallyCompleted"
                  checked={formData.manuallyCompleted}
                  onChange={handleChange}
                  className="w-4 h-4 rounded border-slate-300 text-slate-600"
                />
              </label>
            </div>
            {formData.isPaused && (
              <div className="text-xs">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Pause Notice (Optional)
                </label>
                <input
                  type="text"
                  name="pausedReason"
                  value={formData.pausedReason}
                  onChange={handleChange}
                  placeholder="e.g. Cohort intake paused until next term"
                  className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 dark:text-white"
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-8 py-4 border-t border-gray-100 dark:border-slate-800">
            <div className="space-y-2 flex-1">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Publication Status
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full sm:w-56 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-red bg-white dark:bg-slate-900 dark:border-slate-800 dark:text-white"
              >
                <option value="PUBLISHED">Published (Active)</option>
                <option value="DRAFT">Draft (Unpublished)</option>
                <option value="ARCHIVED">Archived (Historical Only)</option>
              </select>
            </div>

            <div className="flex items-center h-full pt-6">
              <label className="relative flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  name="isFeatured"
                  checked={formData.isFeatured}
                  onChange={handleChange}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand-red"></div>
                <span className="ml-3 text-sm font-medium text-gray-700 dark:text-gray-300">
                  Featured Programme
                </span>
              </label>
            </div>
          </div>
        </div>

        <div className="bg-gray-50 dark:bg-slate-950 px-6 py-4 flex items-center justify-end gap-3 border-t border-gray-200 dark:border-slate-800">
          <Link
            to="/admin/programs"
            className="px-4 py-2 text-sm font-medium text-gray-700 hover:text-gray-900 dark:text-white transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 bg-brand-red text-white px-6 py-2.5 rounded-xl text-sm font-bold hover:bg-red-700 transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving Programme...' : 'Save Programme Configuration'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default AdminProgramForm;
