import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FileText,
  Plus,
  Send,
  Edit3,
  Eye,
  FileDown,
  CheckCircle2,
  Clock,
  Search,
  RefreshCw,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth } from '../../lib/firebase';
import { getEffectiveAuth } from '../../utils/impersonation';
import { useToast } from '../../contexts/ToastContext';
import {
  buildPerformanceReportTemplate,
  sanitizeDocumentHtml,
  type PerformanceReportStructuredSections,
} from '../../lib/documents/documentTemplates';
import {
  exportStudioDocumentAsPdf,
  type OfficialStudioExportInput,
} from '../../lib/documents/documentExporter';
import {
  deleteTutorProgressReportDraft,
  listTutorProgressReportsForTutor,
  resolveCanonicalTutorUid,
  saveTutorProgressReportDraft,
  sendTutorProgressReportToParent,
  type AuthorizedReportRecipientScope,
  type TutorProgressReportRecord,
} from '../../lib/documents/tutorProgressReportsService';
import {
  classifyLearnerType,
  isDocumentBodyEmpty,
  resolveAuthorizedRecipientInfo,
  revalidateRecipientForLearner,
  type AuthorizedLearnerOption,
  type AuthorizedSchoolOption,
  type LearnerCategoryType,
} from '../../lib/documents/manualReportWorkflow';
import type {
  PageOrientation,
  PaperMarginPreset,
  PaperSize,
} from '../../lib/documents/paginationEngine';
import { DocumentStudio } from './DocumentStudio';
import type { RibbonTabId } from './DocumentRibbon';
import { FullPagePreviewModal } from './FullPagePreviewModal';
import {
  ManualReportWizard,
  type ManualReportWizardResult,
} from './ManualReportWizard';
import { ReportSettingsDrawer } from './ReportSettingsDrawer';

export type { AuthorizedLearnerOption, AuthorizedSchoolOption };

interface TutorProgressReportsWorkspaceProps {
  learners: AuthorizedLearnerOption[];
  schools?: AuthorizedSchoolOption[];
  programmes?: string[];
  isAdmin?: boolean;
  defaultTutorName?: string;
  autoCreateTrigger?: number;
  onEditingChange?: (editing: boolean) => void;
}

type WorkspaceMode = 'list' | 'wizard' | 'editor';

const EMPTY_STRUCTURED_SECTIONS: PerformanceReportStructuredSections = {
  performanceIndicatorsSummary: '',
  learningObjectivesCovered: '',
  keyStrengths: '',
  areasForImprovement: '',
  tutorObservations: '',
  recommendationsAndNextSteps: '',
};

export const TutorProgressReportsWorkspace: React.FC<TutorProgressReportsWorkspaceProps> = ({
  learners,
  schools = [],
  programmes = [],
  isAdmin = false,
  defaultTutorName,
  autoCreateTrigger = 0,
  onEditingChange,
}) => {
  const { toast } = useToast();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [authReady, setAuthReady] = useState<boolean>(() => Boolean(auth.currentUser));

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const effectiveAuth = getEffectiveAuth();
  const tutorUid = resolveCanonicalTutorUid(
    effectiveAuth.effectiveUid || sessionStorage.getItem('userId') || '',
    firebaseUser?.uid,
    Boolean(effectiveAuth.isMasquerading)
  );
  const tutorEmail = String(
    (effectiveAuth.isMasquerading ? effectiveAuth.effectiveEmail : firebaseUser?.email) ||
      sessionStorage.getItem('userEmail') ||
      ''
  )
    .trim()
    .toLowerCase();
  const tutorName =
    defaultTutorName ||
    effectiveAuth.effectiveName ||
    firebaseUser?.displayName ||
    sessionStorage.getItem('userName') ||
    firebaseUser?.email ||
    'Faculty Tutor';

  // List & Firestore persistence state
  const [reports, setReports] = useState<TutorProgressReportRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DRAFT' | 'SENT'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Canonical refs for concurrency safety (manual save & publish serialization)
  const activeReportIdRef = useRef<string | undefined>(undefined);
  const saveInFlightRef = useRef<Promise<TutorProgressReportRecord | null> | null>(null);
  const sendInFlightRef = useRef(false);

  // Workspace mode: List -> Guided Wizard -> Clean Editor
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('list');
  const [wizardInitialLearner, setWizardInitialLearner] =
    useState<AuthorizedLearnerOption | null>(null);

  // Active Document State (in-memory until user explicitly saves or publishes)
  const [activeReportId, setActiveReportId] = useState<string | undefined>(undefined);
  const [activeReferenceNumber, setActiveReferenceNumber] = useState<string | undefined>(undefined);
  const [activeStatus, setActiveStatus] = useState<'DRAFT' | 'SENT'>('DRAFT');
  const [activeVersion, setActiveVersion] = useState<number>(1);
  const [activeVersions, setActiveVersions] = useState<TutorProgressReportRecord['versions']>([]);

  const [learnerCategory, setLearnerCategory] = useState<LearnerCategoryType>('SCHOOL');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [selectedClass, setSelectedClass] = useState<string>('');
  const [selectedLearnerId, setSelectedLearnerId] = useState<string>('');
  const [recipientScope, setRecipientScope] =
    useState<AuthorizedReportRecipientScope | ''>('PARENT_GUARDIAN');

  const [title, setTitle] = useState<string>('');
  const [subjectOrProgramme, setSubjectOrProgramme] = useState<string>('');
  const [reportingPeriod, setReportingPeriod] = useState<string>('');
  const [reportDate, setReportDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [structuredSections, setStructuredSections] =
    useState<PerformanceReportStructuredSections>(EMPTY_STRUCTURED_SECTIONS);
  const [contentHtml, setContentHtml] = useState<string>('');

  // Layout settings shared between Settings Drawer, Ribbon, Editor Canvas, Preview & Exporters
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [orientation, setOrientation] = useState<PageOrientation>('portrait');
  const [marginPreset, setMarginPreset] = useState<PaperMarginPreset>('normal');
  const [showMarginGuides, setShowMarginGuides] = useState<boolean>(false);
  const [paperTheme, setPaperTheme] = useState<'light' | 'dark'>('light');

  // Dirty / Unsaved Changes & Modals
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedLabel, setLastSavedLabel] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [activeEditorTab, setActiveEditorTab] = useState<RibbonTabId>('home');
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showGuidedOverwriteConfirm, setShowGuidedOverwriteConfirm] = useState(false);
  const [showSendConfirm, setShowSendConfirm] = useState(false);
  const [amendmentNote, setAmendmentNote] = useState('');

  // List-view quick preview modal
  const [previewDoc, setPreviewDoc] = useState<OfficialStudioExportInput | null>(null);

  useEffect(() => {
    onEditingChange?.(workspaceMode !== 'list');
  }, [workspaceMode, onEditingChange]);

  // Lock background page scroll while the full-page document editor is open
  useEffect(() => {
    if (workspaceMode !== 'editor' || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [workspaceMode]);

  useEffect(() => {
    activeReportIdRef.current = activeReportId;
  }, [activeReportId]);

  // Warn browser tab close/refresh when unsaved edits exist in the manual report editor
  useEffect(() => {
    if (workspaceMode !== 'editor' || !hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [workspaceMode, hasUnsavedChanges]);

  const loadReports = async () => {
    if (!authReady && !tutorUid && !isAdmin) return;
    if (!tutorUid && !isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await listTutorProgressReportsForTutor(tutorUid, isAdmin);
      setReports(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReports();
  }, [tutorUid, isAdmin, authReady]);

  const selectedLearner = useMemo(
    () => learners.find((l) => l.id === selectedLearnerId) || null,
    [learners, selectedLearnerId]
  );

  const verifiedRecipientInfo = useMemo(
    () => resolveAuthorizedRecipientInfo(selectedLearner, schools),
    [selectedLearner, schools]
  );

  const formattedReportDateLabel = useMemo(() => {
    if (!reportDate) {
      return new Date().toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      });
    }
    const parsed = new Date(`${reportDate}T12:00:00`);
    if (Number.isNaN(parsed.getTime())) return reportDate;
    return parsed.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  }, [reportDate]);

  const currentRecipientDisplayLabel = useMemo(() => {
    const matched = verifiedRecipientInfo.options.find((o) => o.scope === recipientScope);
    if (matched) return matched.recipientDisplayName;
    if (!selectedLearner) return 'No learner selected';
    return verifiedRecipientInfo.hasParent
      ? verifiedRecipientInfo.parentLabel
      : 'No verified recipient linked';
  }, [verifiedRecipientInfo, recipientScope, selectedLearner]);

  // Start guided creation wizard (ZERO Firestore writes!)
  const startNewReportWizard = (preselectedLearner?: AuthorizedLearnerOption) => {
    setWizardInitialLearner(preselectedLearner || null);
    setActiveEditorTab('home');
    setShowLeaveConfirm(false);
    setShowSendConfirm(false);
    setWorkspaceMode('wizard');
  };

  useEffect(() => {
    if (autoCreateTrigger > 0) {
      startNewReportWizard();
    }
  }, [autoCreateTrigger]);

  // Wizard completion enters editor purely in memory (ZERO Firestore writes!)
  const handleWizardComplete = (result: ManualReportWizardResult) => {
    activeReportIdRef.current = undefined;
    setActiveReportId(undefined);
    setActiveReferenceNumber(undefined);
    setActiveStatus('DRAFT');
    setActiveVersion(1);
    setActiveVersions([]);

    setLearnerCategory(result.learnerType);
    setSelectedSchoolId(
      result.learnerType === 'SCHOOL'
        ? result.learner.schoolId || (result.learner.schoolName || '').trim().toLowerCase()
        : ''
    );
    setSelectedClass(result.learnerType === 'SCHOOL' ? (result.learner.className || '').trim() : '');
    setSelectedLearnerId(result.learner.id);
    setRecipientScope(result.recipientScope);
    setTitle(result.title);
    setSubjectOrProgramme(result.subjectOrProgramme);
    setReportingPeriod(result.reportingPeriod);
    setReportDate(result.reportDate);
    setStructuredSections(EMPTY_STRUCTURED_SECTIONS);
    setContentHtml(sanitizeDocumentHtml(result.initialContentHtml));
    setAmendmentNote('');
    setLastSavedLabel('');
    setHasUnsavedChanges(false);
    setActiveEditorTab('home');
    setWorkspaceMode('editor');
  };

  const openExistingReport = (report: TutorProgressReportRecord) => {
    activeReportIdRef.current = report.id;
    setActiveReportId(report.id);
    setActiveReferenceNumber(report.referenceNumber);
    setActiveStatus(report.status);
    setActiveVersion(report.versionNumber || 1);
    setActiveVersions(report.versions || []);

    const matched = learners.find((l) => l.id === report.studentId) || null;
    if (matched) {
      const cat = classifyLearnerType(matched);
      setLearnerCategory(cat);
      setSelectedSchoolId(
        cat === 'SCHOOL'
          ? matched.schoolId || (matched.schoolName || '').trim().toLowerCase()
          : ''
      );
      setSelectedClass(cat === 'SCHOOL' ? (matched.className || '').trim() : '');
      setSelectedLearnerId(matched.id);
      setRecipientScope(
        revalidateRecipientForLearner(matched, report.recipientScope || 'PARENT_GUARDIAN', schools)
      );
    } else {
      const cat = report.learnerCategory || (report.schoolName ? 'SCHOOL' : 'PRIVATE');
      setLearnerCategory(cat);
      setSelectedSchoolId(report.schoolId || '');
      setSelectedClass(report.studentClass || '');
      setSelectedLearnerId(report.studentId || '');
      setRecipientScope(report.recipientScope || 'PARENT_GUARDIAN');
    }

    setSubjectOrProgramme(report.programmeName || matched?.programmeName || '');
    setReportingPeriod(report.reportingPeriod || '');
    setReportDate(report.reportDate || new Date().toISOString().slice(0, 10));
    setStructuredSections(report.structuredSections || EMPTY_STRUCTURED_SECTIONS);
    setTitle(report.title || 'Student Performance Report');
    setContentHtml(sanitizeDocumentHtml(report.contentHtml || ''));
    setAmendmentNote('');
    setLastSavedLabel('');
    setHasUnsavedChanges(false);
    setActiveEditorTab('home');
    setWorkspaceMode('editor');
  };

  // Settings Drawer: switch learner/type/school WITHOUT erasing document body!
  const handleSettingsLearnerTypeChange = (nextType: LearnerCategoryType) => {
    if (nextType === learnerCategory) return;
    setLearnerCategory(nextType);
    setSelectedSchoolId('');
    setSelectedClass('');
    setSelectedLearnerId('');
    setRecipientScope('');
    setHasUnsavedChanges(true);
  };

  const handleSettingsSchoolChange = (nextSchoolId: string) => {
    setSelectedSchoolId(nextSchoolId);
    setSelectedClass('');
    if (
      selectedLearner &&
      nextSchoolId &&
      selectedLearner.schoolId !== nextSchoolId &&
      (selectedLearner.schoolName || '').trim().toLowerCase() !== nextSchoolId.trim().toLowerCase()
    ) {
      setSelectedLearnerId('');
      setRecipientScope('');
    }
    setHasUnsavedChanges(true);
  };

  const handleSettingsSelectLearner = (nextLearner: AuthorizedLearnerOption) => {
    const cat = classifyLearnerType(nextLearner);
    const nextRecipient = revalidateRecipientForLearner(nextLearner, recipientScope, schools);
    setLearnerCategory(cat);
    setSelectedSchoolId(
      cat === 'SCHOOL'
        ? nextLearner.schoolId || (nextLearner.schoolName || '').trim().toLowerCase()
        : ''
    );
    setSelectedClass(cat === 'SCHOOL' ? (nextLearner.className || '').trim() : '');
    setSelectedLearnerId(nextLearner.id);
    setRecipientScope(nextRecipient);
    if (!subjectOrProgramme.trim() && nextLearner.programmeName) {
      setSubjectOrProgramme(nextLearner.programmeName);
    }
    setHasUnsavedChanges(true);
  };

  const applyGuidedSectionsNow = (mode: 'replace' | 'append') => {
    if (!selectedLearner) {
      toast.error('Please select an authorized learner first.');
      return;
    }
    const cat = classifyLearnerType(selectedLearner);
    const recipientGreeting =
      recipientScope === 'SCHOOL_ADMIN'
        ? verifiedRecipientInfo.schoolAdminName || `${selectedLearner.schoolName} Administrator`
        : recipientScope === 'BOTH'
        ? `${selectedLearner.parentName || 'Parent / Guardian'} & ${
            verifiedRecipientInfo.schoolAdminName || 'School Administrator'
          }`
        : recipientScope === 'STUDENT_SELF'
        ? selectedLearner.name || 'Private Learner'
        : selectedLearner.parentName || 'Parent / Guardian';

    const generated = buildPerformanceReportTemplate({
      studentName: selectedLearner.name,
      studentClass: selectedLearner.className,
      programmeName: subjectOrProgramme || selectedLearner.programmeName,
      schoolName:
        cat === 'SCHOOL'
          ? selectedLearner.schoolName || 'Assigned Partner School'
          : 'Jaystarbliss Dynamic Institute (Private Learner)',
      tutorName,
      parentName: recipientGreeting,
      recipientName: recipientGreeting,
      reportingPeriod,
      dateLabel: formattedReportDateLabel,
      structuredSections: {
        ...structuredSections,
        subjectOrProgramme: subjectOrProgramme || selectedLearner.programmeName,
        reportDate: formattedReportDateLabel,
      },
    });

    const nextHtml =
      mode === 'append' && !isDocumentBodyEmpty(contentHtml)
        ? sanitizeDocumentHtml(`${contentHtml}<hr data-page-break="true" />${generated}`)
        : sanitizeDocumentHtml(generated);

    setContentHtml(nextHtml);
    setHasUnsavedChanges(true);
    setShowGuidedOverwriteConfirm(false);
    setActiveEditorTab('home');
    toast.success('Guided sections inserted into the document.');
  };

  const handleRequestInsertGuidedSections = () => {
    if (!selectedLearner) {
      toast.error('Please select a verified learner first.');
      return;
    }
    if (!isDocumentBodyEmpty(contentHtml)) {
      setShowGuidedOverwriteConfirm(true);
      return;
    }
    applyGuidedSectionsNow('replace');
  };

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.title} ${r.studentName} ${r.schoolName || ''} ${r.programmeName || ''} ${
          r.reportingPeriod || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reports, statusFilter, searchQuery]);

  const buildDraftPayload = (html: string, saveSnapshot = true) => {
    const fallbackReport = activeReportId
      ? reports.find((r) => r.id === activeReportId)
      : undefined;
    const studentName = selectedLearner?.name || fallbackReport?.studentName || '';
    const effectiveStudentId = selectedLearner?.id || fallbackReport?.studentId || '';
    const cat = selectedLearner
      ? classifyLearnerType(selectedLearner)
      : fallbackReport?.learnerCategory || learnerCategory;

    const effectiveScope: AuthorizedReportRecipientScope =
      recipientScope ||
      (cat === 'PRIVATE' && !verifiedRecipientInfo.hasParent ? 'STUDENT_SELF' : 'PARENT_GUARDIAN');

    return {
      id: activeReportIdRef.current || activeReportId,
      title: title.trim() || `${studentName || 'Learner'} — Performance Report`,
      learnerCategory: cat,
      studentId: effectiveStudentId,
      studentUid: selectedLearner?.uid || fallbackReport?.studentUid || '',
      studentCode: selectedLearner?.studentCode || fallbackReport?.studentCode || '',
      studentEmail: selectedLearner?.studentEmail || fallbackReport?.studentEmail || '',
      studentName,
      studentClass: selectedLearner?.className || fallbackReport?.studentClass || '',
      programmeName:
        subjectOrProgramme.trim() ||
        selectedLearner?.programmeName ||
        fallbackReport?.programmeName ||
        '',
      schoolId:
        cat === 'SCHOOL' ? selectedLearner?.schoolId || fallbackReport?.schoolId || '' : '',
      schoolName:
        cat === 'SCHOOL' ? selectedLearner?.schoolName || fallbackReport?.schoolName || '' : '',
      schoolAdminUid:
        cat === 'SCHOOL'
          ? verifiedRecipientInfo.schoolAdminUid || fallbackReport?.schoolAdminUid || ''
          : '',
      schoolAdminName:
        cat === 'SCHOOL'
          ? verifiedRecipientInfo.schoolAdminName || fallbackReport?.schoolAdminName || ''
          : '',
      schoolAdminEmail:
        cat === 'SCHOOL'
          ? verifiedRecipientInfo.schoolAdminEmail || fallbackReport?.schoolAdminEmail || ''
          : '',
      parentId: selectedLearner?.parentId || fallbackReport?.parentId || '',
      parentUid: selectedLearner?.parentUid || fallbackReport?.parentUid || '',
      parentEmail: selectedLearner?.parentEmail || fallbackReport?.parentEmail || '',
      parentName: selectedLearner?.parentName || fallbackReport?.parentName || '',
      recipientScope: effectiveScope,
      structuredSections: {
        ...structuredSections,
        subjectOrProgramme: subjectOrProgramme.trim() || selectedLearner?.programmeName || '',
        reportDate: formattedReportDateLabel,
      },
      reportDate,
      tutorUid,
      tutorEmail,
      tutorName,
      reportingPeriod: reportingPeriod.trim(),
      contentHtml: html,
      saveVersionSnapshot: saveSnapshot,
    };
  };

  /**
   * EXPLICIT MANUAL SAVE ONLY.
   * Never invoked by typing, wizard navigation, settings edits, preview, or export.
   */
  const handleManualSaveDraft = async (html: string) => {
    if (!selectedLearner && !activeReportIdRef.current) {
      toast.error('Please select a verified learner in Settings before saving.');
      return;
    }
    if (saveInFlightRef.current) {
      await saveInFlightRef.current.catch(() => null);
    }
    setSaving(true);
    const payload = buildDraftPayload(html, true);

    const task = saveTutorProgressReportDraft(payload)
      .then((saved) => {
        activeReportIdRef.current = saved.id;
        setActiveReportId(saved.id);
        setActiveReferenceNumber(saved.referenceNumber);
        setActiveVersion(saved.versionNumber);
        setActiveVersions(saved.versions || []);
        setHasUnsavedChanges(false);
        setLastSavedLabel(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        );
        setReports((prev) => {
          const exists = prev.some((r) => r.id === saved.id);
          return exists ? prev.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...prev];
        });
        toast.success('Performance report draft saved.');
        return saved;
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'Unable to save performance report draft.';
        toast.error(message);
        throw err;
      })
      .finally(() => {
        if (saveInFlightRef.current === task) {
          saveInFlightRef.current = null;
        }
        setSaving(false);
      });

    saveInFlightRef.current = task;
    await task;
  };

  const handleDeleteDraft = async (rep: TutorProgressReportRecord) => {
    if (rep.status !== 'DRAFT') return;
    try {
      await deleteTutorProgressReportDraft(rep.id);
      setReports((prev) => prev.filter((r) => r.id !== rep.id));
      toast.success('Draft report removed.');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete draft report.');
    }
  };

  /**
   * EXPLICIT PUBLISH & SEND ONLY (with duplicate-send protection via sendInFlightRef).
   */
  const handleConfirmSendToParent = async () => {
    if (sendInFlightRef.current) return;
    if (!selectedLearner && !activeReportIdRef.current) {
      toast.error('Please select a verified learner before publishing.');
      return;
    }
    if (verifiedRecipientInfo.options.length === 0 || !recipientScope) {
      toast.error(
        'No verified authorized recipient is selected. Open Settings to verify the recipient.'
      );
      return;
    }

    sendInFlightRef.current = true;
    setSaving(true);
    try {
      const sent = await sendTutorProgressReportToParent({
        ...buildDraftPayload(contentHtml, false),
        amendmentNote: amendmentNote.trim() || undefined,
      });
      activeReportIdRef.current = sent.id;
      setActiveReportId(sent.id);
      setActiveReferenceNumber(sent.referenceNumber);
      setActiveStatus('SENT');
      setActiveVersion(sent.versionNumber);
      setActiveVersions(sent.versions || []);
      setHasUnsavedChanges(false);
      setLastSavedLabel(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      );
      setShowSendConfirm(false);
      setAmendmentNote('');
      setReports((prev) => {
        const exists = prev.some((r) => r.id === sent.id);
        return exists ? prev.map((r) => (r.id === sent.id ? sent : r)) : [sent, ...prev];
      });
      const deliveredNames =
        sent.deliveredRecipients?.map((r) => r.name).join(' & ') ||
        sent.parentName ||
        'verified recipient';
      toast.success(
        activeStatus === 'SENT'
          ? `Amended performance report (v${sent.versionNumber}) published & delivered to ${deliveredNames}.`
          : `Official performance report published & sent to ${deliveredNames}.`
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to publish performance report.');
    } finally {
      sendInFlightRef.current = false;
      setSaving(false);
    }
  };

  const handleRequestLeaveEditor = () => {
    if (hasUnsavedChanges) {
      setShowLeaveConfirm(true);
      return;
    }
    setActiveEditorTab('home');
    setWorkspaceMode('list');
  };

  /* ==========================================================================
   * MODE 1: GUIDED MULTI-STEP CREATION WIZARD
   * ========================================================================== */
  if (workspaceMode === 'wizard') {
    return (
      <ManualReportWizard
        learners={learners}
        schools={schools}
        programmes={programmes}
        tutorName={tutorName}
        initialLearner={wizardInitialLearner}
        onCancel={() => setWorkspaceMode('list')}
        onComplete={handleWizardComplete}
      />
    );
  }

  /* ==========================================================================
   * MODE 2: CLEAN, FOCUSED DOCUMENT STUDIO EDITOR + SETTINGS DRAWER
   * ========================================================================== */
  if (workspaceMode === 'editor') {
    const activeRecord = activeReportId ? reports.find((r) => r.id === activeReportId) : null;
    const learnerDisplayName =
      selectedLearner?.name || activeRecord?.studentName || 'Unselected Learner';
    const effectiveCategory = selectedLearner
      ? classifyLearnerType(selectedLearner)
      : activeRecord?.learnerCategory || learnerCategory;

    const settingsSummaryBadge = [
      learnerDisplayName,
      effectiveCategory === 'SCHOOL'
        ? selectedLearner?.schoolName || activeRecord?.schoolName
        : 'Private',
      currentRecipientDisplayLabel,
    ]
      .filter(Boolean)
      .join(' · ');

    const canPublish = Boolean(
      selectedLearner &&
        verifiedRecipientInfo.options.length > 0 &&
        recipientScope &&
        verifiedRecipientInfo.options.some((o) => o.scope === recipientScope)
    );

    const inlineSettingsPanel = (
      <ReportSettingsDrawer
        mode="inline"
        isOpen={true}
        onClose={() => setActiveEditorTab('home')}
        onReturnToDocument={() => setActiveEditorTab('home')}
        learners={learners}
        schools={schools}
        selectedLearner={selectedLearner}
        learnerType={learnerCategory}
        selectedSchoolId={selectedSchoolId}
        selectedClass={selectedClass}
        recipientScope={recipientScope}
        title={title}
        subjectOrProgramme={subjectOrProgramme}
        reportingPeriod={reportingPeriod}
        reportDate={reportDate}
        guidedSections={structuredSections}
        paperSize={paperSize}
        orientation={orientation}
        marginPreset={marginPreset}
        showMarginGuides={showMarginGuides}
        paperTheme={paperTheme}
        onLearnerTypeChange={handleSettingsLearnerTypeChange}
        onSchoolChange={handleSettingsSchoolChange}
        onClassChange={(next) => {
          setSelectedClass(next);
          setHasUnsavedChanges(true);
        }}
        onSelectLearner={handleSettingsSelectLearner}
        onRecipientScopeChange={(next) => {
          setRecipientScope(next);
          setHasUnsavedChanges(true);
        }}
        onTitleChange={(next) => {
          setTitle(next);
          setHasUnsavedChanges(true);
        }}
        onSubjectChange={(next) => {
          setSubjectOrProgramme(next);
          setHasUnsavedChanges(true);
        }}
        onReportingPeriodChange={(next) => {
          setReportingPeriod(next);
          setHasUnsavedChanges(true);
        }}
        onReportDateChange={(next) => {
          setReportDate(next);
          setHasUnsavedChanges(true);
        }}
        onGuidedSectionsChange={(next) => {
          setStructuredSections(next);
          setHasUnsavedChanges(true);
        }}
        onInsertGuidedSections={handleRequestInsertGuidedSections}
        onPaperSizeChange={setPaperSize}
        onOrientationChange={setOrientation}
        onMarginPresetChange={setMarginPreset}
        onToggleMarginGuides={() => setShowMarginGuides((prev) => !prev)}
        onTogglePaperTheme={() =>
          setPaperTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
        }
      />
    );

    const fullPageEditor = (
      <div className="fixed inset-0 z-[70] flex flex-col bg-[#ECEFF3] dark:bg-[#0B0C10] overflow-hidden">
        <DocumentStudio
          fullPage={true}
          documentId={activeReportId}
          referenceNumber={activeReferenceNumber}
          title={title}
          onTitleChange={(next) => {
            setTitle(next);
            setHasUnsavedChanges(true);
          }}
          contentHtml={contentHtml}
          onContentChange={(nextHtml) => {
            setContentHtml(nextHtml);
            setHasUnsavedChanges(true);
          }}
          category="PERFORMANCE_REPORT"
          allowedCategories={['PERFORMANCE_REPORT']}
          versionNumber={activeVersion}
          versions={activeVersions}
          statusLabel={activeStatus}
          authorName={tutorName}
          recipientName={currentRecipientDisplayLabel}
          studentName={learnerDisplayName}
          studentClass={selectedLearner?.className || activeRecord?.studentClass}
          programmeName={
            subjectOrProgramme || selectedLearner?.programmeName || activeRecord?.programmeName
          }
          schoolName={
            effectiveCategory === 'SCHOOL'
              ? selectedLearner?.schoolName || activeRecord?.schoolName || 'Partner School'
              : 'Jaystarbliss Dynamic Institute (Private Learner)'
          }
          reportingPeriod={reportingPeriod}
          dateLabel={formattedReportDateLabel}
          effectiveDate={formattedReportDateLabel}
          templateContext={{
            dateLabel: formattedReportDateLabel,
            structuredSections: {
              ...structuredSections,
              subjectOrProgramme: subjectOrProgramme || selectedLearner?.programmeName,
              reportDate: formattedReportDateLabel,
            },
          }}
          isBusy={saving}
          manualSaveOnly={true}
          onAutosave={undefined}
          hasUnsavedChanges={hasUnsavedChanges}
          lastSavedLabel={lastSavedLabel}
          onBack={handleRequestLeaveEditor}
          backLabel="Back to Reports"
          settingsSummaryBadge={settingsSummaryBadge}
          activeRibbonTab={activeEditorTab}
          onActiveRibbonTabChange={setActiveEditorTab}
          settingsTabContent={inlineSettingsPanel}
          settingsAttention={!canPublish}
          onSaveDraft={(html) => handleManualSaveDraft(html)}
          onPrimarySubmit={async (html) => {
            if (!selectedLearner) {
              toast.error('Please select a verified learner in Settings before publishing.');
              setActiveEditorTab('settings');
              return;
            }
            if (!canPublish) {
              toast.error(
                'No verified Parent/Guardian or School Administrator recipient is selected. Review the Settings tab.'
              );
              setActiveEditorTab('settings');
              return;
            }
            setContentHtml(html);
            setShowSendConfirm(true);
          }}
          primarySubmitLabel={
            activeStatus === 'SENT' ? 'Publish Amended' : 'Publish & Send'
          }
          primarySubmitDisabled={!canPublish}
          saveDraftLabel={activeStatus === 'SENT' ? 'Save Revision' : 'Save Draft'}
          paperSize={paperSize}
          onPaperSizeChange={setPaperSize}
          orientation={orientation}
          onOrientationChange={setOrientation}
          marginPreset={marginPreset}
          onMarginPresetChange={setMarginPreset}
          showMarginGuides={showMarginGuides}
          onToggleMarginGuides={() => setShowMarginGuides((prev) => !prev)}
          paperTheme={paperTheme}
          onTogglePaperTheme={() =>
            setPaperTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
          }
        />

        {/* Guided Sections Overwrite Protection Modal */}
        {showGuidedOverwriteConfirm && (
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm guided sections insertion"
          >
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141418] border border-slate-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Document already has content
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">
                    Would you like to append your guided report sections on a new page or replace the existing body?
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowGuidedOverwriteConfirm(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => applyGuidedSectionsNow('append')}
                  className="px-3.5 py-2 rounded-xl border border-[#0C2340] text-xs font-bold text-[#0C2340] dark:text-sky-300 dark:border-sky-700"
                >
                  Append on New Page
                </button>
                <button
                  type="button"
                  onClick={() => applyGuidedSectionsNow('replace')}
                  className="px-3.5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold"
                >
                  Replace Content
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Unsaved Changes Leave Guard Modal (Never silently auto-saves!) */}
        {showLeaveConfirm && (
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label="Unsaved changes warning"
          >
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141418] border border-slate-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    You have unsaved changes
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">
                    Manual performance reports are never saved automatically. Stay in the editor to click Save Draft, or discard your unsaved edits and return to Reports.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowLeaveConfirm(false)}
                  className="px-4 py-2 rounded-xl bg-[#0C2340] hover:bg-[#193B68] text-white text-xs font-bold"
                >
                  Stay in Editor
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLeaveConfirm(false);
                    setActiveEditorTab('home');
                    setHasUnsavedChanges(false);
                    setWorkspaceMode('list');
                  }}
                  className="px-4 py-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-[#991B1B] dark:text-red-400 text-xs font-bold"
                >
                  Discard Changes
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Publish & Send Confirmation Modal */}
        {showSendConfirm && (
          <div
            className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm publish and send report"
          >
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {activeStatus === 'SENT'
                    ? 'Send Amended Performance Report?'
                    : 'Publish & Send Official Performance Report?'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  Learner: <strong>{learnerDisplayName}</strong> ({effectiveCategory} LEARNER)
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Authorized Recipient: <strong>{currentRecipientDisplayLabel}</strong>
                </p>
              </div>

              <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                This will publish the report immediately in the official Jaystarbliss format,
                record an immutable version snapshot (v
                {activeStatus === 'SENT' ? activeVersion + 1 : activeVersion}), and notify the
                selected authorized recipient(s).
              </p>

              {activeStatus === 'SENT' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                    Amendment Note (recorded in version history)
                  </label>
                  <input
                    type="text"
                    value={amendmentNote}
                    onChange={(e) => setAmendmentNote(e.target.value)}
                    placeholder="e.g. Updated project feedback after lab showcase"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setShowSendConfirm(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmSendToParent()}
                  className="px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Send size={13} />
                  {saving ? 'Delivering...' : 'Confirm & Send'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );

    return typeof document !== 'undefined'
      ? createPortal(fullPageEditor, document.body)
      : fullPageEditor;
  }

  /* ==========================================================================
   * MODE 3: SAVED REPORTS LIST VIEW
   * ========================================================================== */
  return (
    <div className="space-y-5">
      {/* Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-zinc-800">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Manual Tutor Performance &amp; Progress Reports
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Create individualized performance reports for your assigned School or Private learners through a clean guided workflow and full-page document editor.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadReports()}
            className="p-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
            title="Refresh reports"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => startNewReportWizard()}
            className="px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus size={15} />
            Create Manual Performance Report
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
          {(['ALL', 'DRAFT', 'SENT'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                statusFilter === tab
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab === 'ALL'
                ? `All (${reports.length})`
                : tab === 'DRAFT'
                ? `Drafts (${reports.filter((r) => r.status === 'DRAFT').length})`
                : `Published & Sent (${reports.filter((r) => r.status === 'SENT').length})`}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by learner, school, title, period..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
          />
        </div>
      </div>

      {/* Reports Table */}
      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
          Loading progress reports...
        </div>
      ) : filteredReports.length === 0 ? (
        <div className="p-10 rounded-2xl border-2 border-dashed border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-red-50 dark:bg-red-950/40 text-[#991B1B] dark:text-red-400 flex items-center justify-center mx-auto">
            <FileText size={22} />
          </div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            No manual tutor performance reports yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
            Start the guided report wizard to pick a learner, confirm the authorized recipient, and draft cleanly on official Jaystarbliss letterhead.
          </p>
          <button
            type="button"
            onClick={() => startNewReportWizard()}
            className="px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> Create First Performance Report
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/70 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  <th className="py-3 px-4">Report Title &amp; Period</th>
                  <th className="py-3 px-4">Learner &amp; Category</th>
                  <th className="py-3 px-4">Authorized Recipient</th>
                  <th className="py-3 px-4">Status &amp; Version</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {filteredReports.map((rep) => {
                  const recipientSummary =
                    rep.deliveredRecipients && rep.deliveredRecipients.length > 0
                      ? rep.deliveredRecipients
                          .map((r) =>
                            r.role === 'SCHOOL_ADMIN'
                              ? `School Admin (${r.name})`
                              : r.role === 'STUDENT_SELF'
                              ? `Individual Learner (${r.name})`
                              : `Parent (${r.name})`
                          )
                          .join(' & ')
                      : rep.recipientScope === 'SCHOOL_ADMIN'
                      ? `School Admin (${rep.schoolAdminName || rep.schoolName || 'School'})`
                      : rep.recipientScope === 'BOTH'
                      ? 'Parent & School Admin'
                      : rep.recipientScope === 'STUDENT_SELF'
                      ? `Individual Learner (${rep.studentName})`
                      : rep.parentName || rep.parentEmail || 'Parent / Guardian';

                  return (
                    <tr
                      key={rep.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/60 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-slate-900 dark:text-white">{rep.title}</p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                          {rep.reportingPeriod || 'Progress Update'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-800 dark:text-zinc-200">
                          {rep.studentName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                          {[
                            rep.learnerCategory === 'SCHOOL' || rep.schoolName
                              ? rep.schoolName || 'School Learner'
                              : 'Private Learner',
                            rep.studentClass,
                            rep.programmeName,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-slate-700 dark:text-zinc-300">
                          {recipientSummary}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {rep.status === 'SENT' ? (
                            <CheckCircle2
                              size={13}
                              className="text-emerald-600 dark:text-emerald-400"
                            />
                          ) : (
                            <Clock size={13} className="text-amber-600 dark:text-amber-400" />
                          )}
                          <span
                            className={`font-bold uppercase text-[11px] ${
                              rep.status === 'SENT'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {rep.status === 'SENT' ? 'Sent' : 'Draft'}
                          </span>
                          <span className="text-slate-400 dark:text-zinc-500 tabular-nums">
                            · v{rep.versionNumber || 1}
                          </span>
                        </div>
                        {rep.sentAt && (
                          <p className="text-[10px] text-slate-400 dark:text-zinc-500 mt-0.5 tabular-nums">
                            {new Date(rep.sentAt).toLocaleDateString('en-GB')}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openExistingReport(rep)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 font-semibold inline-flex items-center gap-1"
                          >
                            <Edit3 size={12} />
                            <span>{rep.status === 'SENT' ? 'Amend' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                id: rep.id,
                                referenceNumber: rep.referenceNumber,
                                title: rep.title,
                                category: 'PERFORMANCE_REPORT',
                                contentHtml: rep.contentHtml,
                                versionNumber: rep.versionNumber,
                                status: rep.status,
                                authorName: rep.tutorName,
                                recipientName: recipientSummary,
                                studentName: rep.studentName,
                                studentClass: rep.studentClass,
                                programmeName: rep.programmeName,
                                schoolName: rep.schoolName,
                                reportingPeriod: rep.reportingPeriod,
                              })
                            }
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300"
                            title="Preview Official Document"
                          >
                            <Eye size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void exportStudioDocumentAsPdf({
                                id: rep.id,
                                referenceNumber: rep.referenceNumber,
                                title: rep.title,
                                category: 'PERFORMANCE_REPORT',
                                contentHtml: rep.contentHtml,
                                versionNumber: rep.versionNumber,
                                status: rep.status,
                                authorName: rep.tutorName,
                                recipientName: recipientSummary,
                                studentName: rep.studentName,
                                studentClass: rep.studentClass,
                                programmeName: rep.programmeName,
                                schoolName: rep.schoolName,
                                reportingPeriod: rep.reportingPeriod,
                              })
                            }
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[#991B1B] dark:text-red-400"
                            title="Download Official PDF"
                          >
                            <FileDown size={13} />
                          </button>
                          {rep.status === 'DRAFT' && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteDraft(rep)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-red-50 dark:hover:bg-red-950/30 text-slate-500 hover:text-[#991B1B] dark:text-zinc-400 dark:hover:text-red-400"
                              title="Delete Draft"
                            >
                              <Trash2 size={13} />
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
        </div>
      )}

      {previewDoc && (
        <FullPagePreviewModal
          isOpen={Boolean(previewDoc)}
          onClose={() => setPreviewDoc(null)}
          documentData={previewDoc}
        />
      )}
    </div>
  );
};

export default TutorProgressReportsWorkspace;
