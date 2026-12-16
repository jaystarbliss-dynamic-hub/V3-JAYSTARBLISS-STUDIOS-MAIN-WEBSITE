import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  User,
  Search,
  CheckCircle2,
  FileText,
  FilePlus2,
  AlertCircle,
  Users,
  Calendar,
  BookOpen,
  ShieldCheck,
  Sparkles,
  Check,
} from 'lucide-react';
import {
  buildPerformanceReportTemplate,
  type DocumentTemplateContext,
} from '../../lib/documents/documentTemplates';
import {
  applyLearnerSelectionRevalidation,
  buildDefaultReportTitle,
  classifyLearnerType,
  filterAuthorizedLearners,
  resolveAuthorizedRecipientInfo,
  revalidateRecipientForLearner,
  type AuthorizedLearnerOption,
  type AuthorizedReportRecipientScope,
  type AuthorizedSchoolOption,
  type LearnerCategoryType,
  type ManualReportMetadataState,
} from '../../lib/documents/manualReportWorkflow';

export type WizardTemplateChoiceId = 'blank' | 'official_standard' | 'executive_brief';

export interface ManualReportWizardResult {
  learner: AuthorizedLearnerOption;
  learnerType: LearnerCategoryType;
  recipientScope: AuthorizedReportRecipientScope;
  title: string;
  subjectOrProgramme: string;
  reportingPeriod: string;
  reportDate: string;
  templateId: WizardTemplateChoiceId;
  initialContentHtml: string;
}

interface ManualReportWizardProps {
  learners: AuthorizedLearnerOption[];
  schools?: AuthorizedSchoolOption[];
  programmes?: string[];
  tutorName: string;
  initialLearner?: AuthorizedLearnerOption | null;
  onCancel: () => void;
  onComplete: (result: ManualReportWizardResult) => void;
}

const STEPS = [
  { id: 1, title: 'Select Learner', subtitle: 'Choose learner type, campus & student' },
  { id: 2, title: 'Recipient & Details', subtitle: 'Authorized recipient & report info' },
  { id: 3, title: 'Template & Review', subtitle: 'Start blank or choose a template' },
] as const;

function buildExecutiveBriefTemplate(ctx: DocumentTemplateContext): string {
  const esc = (v?: string) =>
    String(v || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  return [
    `<h1>${esc(ctx.studentName || 'Learner')} — Progress Brief</h1>`,
    `<p><strong>Programme:</strong> ${esc(ctx.programmeName || 'Jaystarbliss Programme')} &nbsp;|&nbsp; <strong>Period:</strong> ${esc(ctx.reportingPeriod || 'Current Term')}</p>`,
    `<h2>Key Highlights</h2>`,
    `<ul><li></li><li></li></ul>`,
    `<h2>Next Steps &amp; Recommendations</h2>`,
    `<p></p>`,
  ].join('');
}

export const ManualReportWizard: React.FC<ManualReportWizardProps> = ({
  learners,
  schools = [],
  programmes = [],
  tutorName,
  initialLearner = null,
  onCancel,
  onComplete,
}) => {
  const schoolLearnersCount = useMemo(
    () => learners.filter((l) => classifyLearnerType(l) === 'SCHOOL').length,
    [learners]
  );
  const privateLearnersCount = useMemo(
    () => learners.filter((l) => classifyLearnerType(l) === 'PRIVATE').length,
    [learners]
  );

  const defaultLearnerType: LearnerCategoryType = initialLearner
    ? classifyLearnerType(initialLearner)
    : schoolLearnersCount > 0
    ? 'SCHOOL'
    : privateLearnersCount > 0
    ? 'PRIVATE'
    : 'SCHOOL';

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const defaultPeriod = useMemo(
    () =>
      `Performance Report — ${new Date().toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
      })}`,
    []
  );

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [templateChoice, setTemplateChoice] = useState<WizardTemplateChoiceId>('blank');
  const [validationError, setValidationError] = useState<string | null>(null);

  const [meta, setMeta] = useState<ManualReportMetadataState>(() => {
    const base: ManualReportMetadataState = {
      learnerType: defaultLearnerType,
      selectedSchoolId: '',
      selectedClass: '',
      selectedProgrammeFilter: '',
      selectedLearnerId: '',
      recipientScope: '',
      title: '',
      subjectOrProgramme: '',
      reportingPeriod: defaultPeriod,
      reportDate: todayIso,
    };
    return initialLearner
      ? applyLearnerSelectionRevalidation(base, initialLearner, schools)
      : base;
  });

  const availableSchools = useMemo(() => {
    const map = new Map<string, string>();
    schools.forEach((s) => {
      if (s.id || s.name) map.set(s.id || s.name.toLowerCase(), s.name);
    });
    learners
      .filter((l) => classifyLearnerType(l) === 'SCHOOL')
      .forEach((l) => {
        const key = l.schoolId || (l.schoolName || '').trim().toLowerCase();
        if (key) map.set(key, l.schoolName || l.schoolId || 'Partner School');
      });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [learners, schools]);

  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    learners
      .filter((l) => {
        if (classifyLearnerType(l) !== 'SCHOOL') return false;
        if (!meta.selectedSchoolId) return true;
        return (
          l.schoolId === meta.selectedSchoolId ||
          (l.schoolName || '').trim().toLowerCase() === meta.selectedSchoolId.trim().toLowerCase()
        );
      })
      .forEach((l) => set.add((l.className || 'Unassigned Class').trim()));
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [learners, meta.selectedSchoolId]);

  const availableProgrammes = useMemo(() => {
    const set = new Set<string>(programmes.filter(Boolean));
    learners
      .filter((l) => classifyLearnerType(l) === 'PRIVATE')
      .forEach((l) => {
        if (l.programmeName?.trim()) set.add(l.programmeName.trim());
      });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [learners, programmes]);

  const filteredLearners = useMemo(
    () =>
      filterAuthorizedLearners(learners, {
        learnerType: meta.learnerType,
        schoolId: meta.selectedSchoolId,
        className: meta.selectedClass,
        programme: meta.selectedProgrammeFilter,
        searchQuery,
      }),
    [
      learners,
      meta.learnerType,
      meta.selectedSchoolId,
      meta.selectedClass,
      meta.selectedProgrammeFilter,
      searchQuery,
    ]
  );

  const selectedLearner = useMemo(
    () => learners.find((l) => l.id === meta.selectedLearnerId) || null,
    [learners, meta.selectedLearnerId]
  );

  const recipientInfo = useMemo(
    () => resolveAuthorizedRecipientInfo(selectedLearner, schools),
    [selectedLearner, schools]
  );

  const selectedRecipientMeta = useMemo(
    () => recipientInfo.options.find((r) => r.scope === meta.recipientScope) || null,
    [recipientInfo.options, meta.recipientScope]
  );

  const handleSwitchLearnerType = (nextType: LearnerCategoryType) => {
    setValidationError(null);
    setMeta((prev) => {
      if (prev.learnerType === nextType) return prev;
      return {
        ...prev,
        learnerType: nextType,
        selectedSchoolId: '',
        selectedClass: '',
        selectedProgrammeFilter: '',
        selectedLearnerId: '',
        recipientScope: '',
      };
    });
  };

  const handleSelectSchool = (nextSchoolId: string) => {
    setValidationError(null);
    setMeta((prev) => {
      const stillValid =
        prev.selectedLearnerId &&
        learners.some(
          (l) =>
            l.id === prev.selectedLearnerId &&
            (!nextSchoolId ||
              l.schoolId === nextSchoolId ||
              (l.schoolName || '').trim().toLowerCase() === nextSchoolId.trim().toLowerCase())
        );
      return {
        ...prev,
        selectedSchoolId: nextSchoolId,
        selectedClass: '',
        selectedLearnerId: stillValid ? prev.selectedLearnerId : '',
        recipientScope: stillValid ? prev.recipientScope : '',
      };
    });
  };

  const handleSelectLearner = (learner: AuthorizedLearnerOption) => {
    setValidationError(null);
    setMeta((prev) =>
      applyLearnerSelectionRevalidation(prev, learner, schools, { preserveCustomTitle: true })
    );
  };

  const handleContinueFromStep1 = () => {
    if (!selectedLearner) {
      setValidationError('Please select an authorized learner before continuing.');
      return;
    }
    const validRecipient = revalidateRecipientForLearner(
      selectedLearner,
      meta.recipientScope,
      schools
    );
    setMeta((prev) => ({
      ...prev,
      recipientScope: validRecipient,
      title: prev.title.trim() || buildDefaultReportTitle(selectedLearner, prev.subjectOrProgramme),
      subjectOrProgramme: prev.subjectOrProgramme || selectedLearner.programmeName || '',
    }));
    setValidationError(null);
    setStep(2);
  };

  const handleContinueFromStep2 = () => {
    if (!selectedLearner) {
      setValidationError('Please select a learner first.');
      setStep(1);
      return;
    }
    if (
      !meta.recipientScope ||
      !recipientInfo.options.some((r) => r.scope === meta.recipientScope)
    ) {
      setValidationError(
        'Select a verified authorized recipient before continuing. Only linked guardians or assigned schools can receive reports.'
      );
      return;
    }
    if (!meta.title.trim()) {
      setValidationError('Please enter a report title.');
      return;
    }
    setValidationError(null);
    setStep(3);
  };

  const handleLaunchEditor = () => {
    if (!selectedLearner || !meta.recipientScope) {
      setValidationError('Please complete learner and authorized recipient selection.');
      return;
    }

    const formattedDate = meta.reportDate
      ? new Date(`${meta.reportDate}T12:00:00`).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        })
      : new Date().toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        });

    const cat = classifyLearnerType(selectedLearner);
    const ctx: DocumentTemplateContext = {
      studentName: selectedLearner.name,
      studentClass: selectedLearner.className,
      programmeName: meta.subjectOrProgramme || selectedLearner.programmeName,
      schoolName:
        cat === 'SCHOOL'
          ? selectedLearner.schoolName || 'Assigned Partner School'
          : 'Jaystarbliss Dynamic Institute (Private Learner)',
      tutorName,
      parentName:
        selectedRecipientMeta?.recipientDisplayName ||
        selectedLearner.parentName ||
        'Parent / Guardian',
      recipientName:
        selectedRecipientMeta?.recipientDisplayName ||
        selectedLearner.parentName ||
        selectedLearner.schoolName ||
        'Authorized Recipient',
      reportingPeriod: meta.reportingPeriod,
      dateLabel: formattedDate,
    };

    // CRITICAL: Default 'blank' opens a genuinely empty editable body (zero boilerplate/placeholders)
    let initialContentHtml = '';
    if (templateChoice === 'official_standard') {
      initialContentHtml = buildPerformanceReportTemplate(ctx);
    } else if (templateChoice === 'executive_brief') {
      initialContentHtml = buildExecutiveBriefTemplate(ctx);
    }

    onComplete({
      learner: selectedLearner,
      learnerType: cat,
      recipientScope: meta.recipientScope,
      title: meta.title.trim() || buildDefaultReportTitle(selectedLearner, meta.subjectOrProgramme),
      subjectOrProgramme: meta.subjectOrProgramme.trim() || selectedLearner.programmeName || '',
      reportingPeriod: meta.reportingPeriod.trim() || defaultPeriod,
      reportDate: meta.reportDate || todayIso,
      templateId: templateChoice,
      initialContentHtml,
    });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Top Wizard Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-bold text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5"
          >
            <ArrowLeft size={14} />
            <span>Back to Reports</span>
          </button>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Create Manual Performance Report
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Complete these quick steps to open a clean document sheet. Nothing is saved until you click Save Draft or Publish.
            </p>
          </div>
        </div>
      </div>

      {/* Stepper Progress Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {STEPS.map((s) => {
            const isActive = step === s.id;
            const isCompleted = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step) {
                    setValidationError(null);
                    setStep(s.id as 1 | 2 | 3);
                  }
                }}
                disabled={s.id > step}
                className={`text-left p-3 rounded-xl border transition-all flex items-center gap-3 ${
                  isActive
                    ? 'border-[#991B1B] bg-red-50/60 dark:bg-red-950/20'
                    : isCompleted
                    ? 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/15 cursor-pointer'
                    : 'border-slate-200/80 dark:border-zinc-800 bg-slate-50/40 dark:bg-zinc-900/30 opacity-70 cursor-default'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0 ${
                    isActive
                      ? 'bg-[#991B1B] text-white'
                      : isCompleted
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  {isCompleted ? <Check size={14} /> : s.id}
                </div>
                <div className="min-w-0">
                  <p
                    className={`text-xs font-bold truncate ${
                      isActive
                        ? 'text-[#991B1B] dark:text-red-400'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {s.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                    {s.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Validation Alert */}
      {validationError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-2"
        >
          <AlertCircle size={15} className="shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Main Step Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 sm:p-6 space-y-5 shadow-xs">
        {/* ================= STEP 1: SELECT LEARNER ================= */}
        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Step 1 — Select the Learner
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Choose whether this report is for a partner school learner or a private individual learner, then pick the learner below.
              </p>
            </div>

            {/* Learner Type Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleSwitchLearnerType('SCHOOL')}
                className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3 ${
                  meta.learnerType === 'SCHOOL'
                    ? 'border-[#0C2340] bg-[#0C2340]/5 dark:border-sky-400 dark:bg-sky-950/25 ring-1 ring-[#0C2340]/20'
                    : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    meta.learnerType === 'SCHOOL'
                      ? 'bg-[#0C2340] text-white'
                      : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                  }`}
                >
                  <Building2 size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      School Learner
                    </span>
                    <span className="text-[11px] font-bold tabular-nums text-slate-500 dark:text-zinc-400">
                      {schoolLearnersCount} assigned
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                    Filter by partner school and class. Share with linked Parent/Guardian and/or School Administration.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSwitchLearnerType('PRIVATE')}
                className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3 ${
                  meta.learnerType === 'PRIVATE'
                    ? 'border-[#0C2340] bg-[#0C2340]/5 dark:border-sky-400 dark:bg-sky-950/25 ring-1 ring-[#0C2340]/20'
                    : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    meta.learnerType === 'PRIVATE'
                      ? 'bg-[#0C2340] text-white'
                      : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                  }`}
                >
                  <User size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      Private Learner
                    </span>
                    <span className="text-[11px] font-bold tabular-nums text-slate-500 dark:text-zinc-400">
                      {privateLearnersCount} assigned
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                    Individual learners enrolled directly. Strictly sent only to their linked Parent / Guardian.
                  </p>
                </div>
              </button>
            </div>

            {/* Filters + Search Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search learner name, class, parent..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>

              {meta.learnerType === 'SCHOOL' ? (
                <>
                  <select
                    aria-label="Filter by assigned school"
                    value={meta.selectedSchoolId}
                    onChange={(e) => handleSelectSchool(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                  >
                    <option value="">All Assigned Schools ({availableSchools.length})</option>
                    {availableSchools.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter by class or grade"
                    value={meta.selectedClass}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, selectedClass: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                  >
                    <option value="">All Classes / Grades ({availableClasses.length})</option>
                    {availableClasses.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <select
                  aria-label="Filter by programme"
                  value={meta.selectedProgrammeFilter}
                  onChange={(e) =>
                    setMeta((prev) => ({ ...prev, selectedProgrammeFilter: e.target.value }))
                  }
                  className="w-full sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                >
                  <option value="">All Programmes ({availableProgrammes.length})</option>
                  {availableProgrammes.map((prog) => (
                    <option key={prog} value={prog}>
                      {prog}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Selectable Authorized Learners List */}
            {filteredLearners.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 p-6 text-center space-y-1.5">
                <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                  No matching authorized learners found
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Try clearing your search or switching between School and Private learners.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[320px] overflow-y-auto pr-1 custom-scrollbar">
                {filteredLearners.map((learner) => {
                  const isSelected = learner.id === meta.selectedLearnerId;
                  const info = resolveAuthorizedRecipientInfo(learner, schools);
                  return (
                    <button
                      key={learner.id}
                      type="button"
                      onClick={() => handleSelectLearner(learner)}
                      className={`p-3.5 rounded-xl border text-left transition-all flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20 ring-1 ring-[#991B1B]/25'
                          : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 bg-white dark:bg-zinc-900/40'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {learner.name}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-zinc-400 truncate">
                          {[learner.schoolName || 'Private Learner', learner.className]
                            .filter(Boolean)
                            .join(' • ')}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {learner.programmeName || 'Core Programme'}
                          {info.options.length > 0
                            ? ` · ${info.options.length} verified recipient option${
                                info.options.length === 1 ? '' : 's'
                              }`
                            : ' · No recipient linked'}
                        </p>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                          isSelected
                            ? 'bg-[#991B1B] border-[#991B1B] text-white'
                            : 'border-slate-300 dark:border-zinc-600'
                        }`}
                      >
                        {isSelected && <Check size={12} />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= STEP 2: RECIPIENT & REPORT INFO ================= */}
        {step === 2 && selectedLearner && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-zinc-800">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Step 2 — Report Recipient &amp; Information
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Confirm who is authorized to receive this report and enter the report details.
                </p>
              </div>
              <div className="text-right text-xs">
                <p className="font-bold text-[#0C2340] dark:text-slate-200">
                  {selectedLearner.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {selectedLearner.schoolName || 'Private Learner'}
                  {selectedLearner.className ? ` · ${selectedLearner.className}` : ''}
                </p>
              </div>
            </div>

            {/* Authorized Recipient Section */}
            <div className="space-y-2.5">
              <label className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-[#991B1B] dark:text-red-400" />
                <span>Authorized Report Recipient</span>
              </label>

              {recipientInfo.options.length === 0 ? (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/25 p-4 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                  <p className="font-bold">No verified recipient linked to this learner</p>
                  <p>
                    {classifyLearnerType(selectedLearner) === 'PRIVATE'
                      ? 'Unable to resolve a verified recipient for this private learner record.'
                      : 'This school learner has neither a linked Parent / Guardian nor an assigned partner school record.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5">
                  {recipientInfo.options.map((opt) => {
                    const isPicked = meta.recipientScope === opt.scope;
                    return (
                      <button
                        key={opt.scope}
                        type="button"
                        onClick={() => {
                          setValidationError(null);
                          setMeta((prev) => ({ ...prev, recipientScope: opt.scope }));
                        }}
                        className={`p-3.5 rounded-xl border text-left transition-all flex items-center justify-between gap-3 ${
                          isPicked
                            ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20 ring-1 ring-[#991B1B]/25'
                            : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <Users
                            size={16}
                            className={`mt-0.5 shrink-0 ${
                              isPicked ? 'text-[#991B1B] dark:text-red-400' : 'text-slate-400'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">
                              {opt.label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                              {opt.description}
                            </p>
                          </div>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            isPicked
                              ? 'bg-[#991B1B] border-[#991B1B] text-white'
                              : 'border-slate-300 dark:border-zinc-600'
                          }`}
                        >
                          {isPicked && <Check size={12} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Report Details Form */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1.5">
                  Report Title
                </label>
                <input
                  type="text"
                  value={meta.title}
                  onChange={(e) => setMeta((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Samuel Adeyemi — Robotics & Coding Performance Report"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1.5 flex items-center gap-1.5">
                  <BookOpen size={13} className="text-slate-400" />
                  <span>Subject / Programme Covered</span>
                </label>
                <input
                  type="text"
                  value={meta.subjectOrProgramme}
                  onChange={(e) =>
                    setMeta((prev) => ({ ...prev, subjectOrProgramme: e.target.value }))
                  }
                  placeholder="e.g. Smart Techies Coding & Robotics"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1.5">
                  Assessment Period / Duration
                </label>
                <input
                  type="text"
                  value={meta.reportingPeriod}
                  onChange={(e) =>
                    setMeta((prev) => ({ ...prev, reportingPeriod: e.target.value }))
                  }
                  placeholder="e.g. Term 2 — 2026 (Weeks 1–8)"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1.5 flex items-center gap-1.5">
                  <Calendar size={13} className="text-slate-400" />
                  <span>Report Date</span>
                </label>
                <input
                  type="date"
                  value={meta.reportDate}
                  onChange={(e) => setMeta((prev) => ({ ...prev, reportDate: e.target.value }))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>
            </div>
          </div>
        )}

        {/* ================= STEP 3: TEMPLATE SELECTION & REVIEW ================= */}
        {step === 3 && selectedLearner && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Step 3 — Starting Format &amp; Review
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Blank Document is selected by default so you can write freely on the official Jaystarbliss letterhead. You can also browse the full Template Gallery anytime inside the editor.
              </p>
            </div>

            {/* Compact Setup Summary */}
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Learner
                </span>
                <span className="block font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedLearner.name}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-zinc-400">
                  {classifyLearnerType(selectedLearner) === 'PRIVATE'
                    ? 'Private Learner'
                    : [selectedLearner.schoolName, selectedLearner.className]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Authorized Recipient
                </span>
                <span className="block font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedRecipientMeta?.label || 'Verified Recipient'}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                  {selectedRecipientMeta?.recipientDisplayName}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Subject &amp; Period
                </span>
                <span className="block font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                  {meta.subjectOrProgramme || selectedLearner.programmeName || 'Core Programme'}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-zinc-400">
                  {meta.reportingPeriod}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Report Title &amp; Date
                </span>
                <span className="block font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                  {meta.title}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                  {meta.reportDate}
                </span>
              </div>
            </div>

            {/* Template Picker Cards (Blank Default) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setTemplateChoice('blank')}
                className={`p-4 rounded-xl border text-left transition-all space-y-2 ${
                  templateChoice === 'blank'
                    ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20 ring-1 ring-[#991B1B]/25'
                    : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-lg bg-[#0C2340] text-white flex items-center justify-center">
                    <FilePlus2 size={17} />
                  </div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#991B1B] dark:text-red-400">
                    Default
                  </span>
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">Blank Document</p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Clean, empty A4 canvas with official Jaystarbliss header and footer—zero auto-filled placeholder text.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTemplateChoice('official_standard')}
                className={`p-4 rounded-xl border text-left transition-all space-y-2 ${
                  templateChoice === 'official_standard'
                    ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20 ring-1 ring-[#991B1B]/25'
                    : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-zinc-800 text-[#0C2340] dark:text-slate-200 flex items-center justify-center">
                    <FileText size={17} />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Structured
                  </span>
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Standard Performance Report
                  </p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Structured academic evaluation with learner profile, strengths, improvement areas, and recommendations.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTemplateChoice('executive_brief')}
                className={`p-4 rounded-xl border text-left transition-all space-y-2 ${
                  templateChoice === 'executive_brief'
                    ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20 ring-1 ring-[#991B1B]/25'
                    : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-zinc-800 text-[#0C2340] dark:text-slate-200 flex items-center justify-center">
                    <Sparkles size={17} />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Concise
                  </span>
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Executive Progress Brief
                  </p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Lightweight one-page summary with key highlights and next-step prompts ready for quick customization.
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* Wizard Footer Navigation */}
        <div className="pt-4 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-3">
          {step === 1 ? (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setValidationError(null);
                setStep((prev) => (prev === 3 ? 2 : 1));
              }}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
            >
              <ArrowLeft size={14} />
              <span>Back</span>
            </button>
          )}

          {step === 1 && (
            <button
              type="button"
              onClick={handleContinueFromStep1}
              className="px-5 py-2.5 rounded-xl bg-[#0C2340] hover:bg-[#193B68] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <span>Continue to Recipient &amp; Details</span>
              <ArrowRight size={14} />
            </button>
          )}

          {step === 2 && (
            <button
              type="button"
              onClick={handleContinueFromStep2}
              className="px-5 py-2.5 rounded-xl bg-[#0C2340] hover:bg-[#193B68] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <span>Continue to Template &amp; Review</span>
              <ArrowRight size={14} />
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              onClick={handleLaunchEditor}
              className="px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <CheckCircle2 size={14} />
              <span>Open Document Editor</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ManualReportWizard;
