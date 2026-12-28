import React, { useMemo, useState } from 'react';
import {
  X,
  Users,
  FileText,
  SlidersHorizontal,
  Building2,
  User,
  Search,
  Check,
  AlertTriangle,
  Sun,
  Moon,
  Ruler,
  ArrowLeft,
} from 'lucide-react';
import type { PerformanceReportStructuredSections } from '../../lib/documents/documentTemplates';
import {
  classifyLearnerType,
  filterAuthorizedLearners,
  resolveAuthorizedRecipientInfo,
  type AuthorizedLearnerOption,
  type AuthorizedReportRecipientScope,
  type AuthorizedSchoolOption,
  type LearnerCategoryType,
} from '../../lib/documents/manualReportWorkflow';
import type {
  PageOrientation,
  PaperMarginPreset,
  PaperSize,
} from '../../lib/documents/paginationEngine';

type SettingsSectionTab = 'learner' | 'report' | 'layout';

export interface ReportSettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** 'inline' renders cleanly inside the Editor's Settings tab; 'drawer' preserves legacy slide-over mode */
  mode?: 'drawer' | 'inline';
  onReturnToDocument?: () => void;
  learners: AuthorizedLearnerOption[];
  schools?: AuthorizedSchoolOption[];
  selectedLearner: AuthorizedLearnerOption | null;
  learnerType: LearnerCategoryType;
  selectedSchoolId: string;
  selectedClass: string;
  recipientScope: AuthorizedReportRecipientScope | '';
  title: string;
  subjectOrProgramme: string;
  reportingPeriod: string;
  reportDate: string;
  guidedSections: PerformanceReportStructuredSections;
  paperSize: PaperSize;
  orientation: PageOrientation;
  marginPreset: PaperMarginPreset;
  showMarginGuides: boolean;
  paperTheme: 'light' | 'dark';
  onLearnerTypeChange: (next: LearnerCategoryType) => void;
  onSchoolChange: (nextSchoolId: string) => void;
  onClassChange: (nextClass: string) => void;
  onSelectLearner: (learner: AuthorizedLearnerOption) => void;
  onRecipientScopeChange: (next: AuthorizedReportRecipientScope) => void;
  onTitleChange: (next: string) => void;
  onSubjectChange: (next: string) => void;
  onReportingPeriodChange: (next: string) => void;
  onReportDateChange: (next: string) => void;
  onGuidedSectionsChange: (next: PerformanceReportStructuredSections) => void;
  onInsertGuidedSections: () => void;
  onPaperSizeChange: (next: PaperSize) => void;
  onOrientationChange: (next: PageOrientation) => void;
  onMarginPresetChange: (next: PaperMarginPreset) => void;
  onToggleMarginGuides: () => void;
  onTogglePaperTheme: () => void;
}

export const ReportSettingsDrawer: React.FC<ReportSettingsDrawerProps> = ({
  isOpen,
  onClose,
  mode = 'drawer',
  onReturnToDocument,
  learners,
  schools = [],
  selectedLearner,
  learnerType,
  selectedSchoolId,
  selectedClass,
  recipientScope,
  title,
  subjectOrProgramme,
  reportingPeriod,
  reportDate,
  guidedSections,
  paperSize,
  orientation,
  marginPreset,
  showMarginGuides,
  paperTheme,
  onLearnerTypeChange,
  onSchoolChange,
  onClassChange,
  onSelectLearner,
  onRecipientScopeChange,
  onTitleChange,
  onSubjectChange,
  onReportingPeriodChange,
  onReportDateChange,
  onGuidedSectionsChange,
  onInsertGuidedSections,
  onPaperSizeChange,
  onOrientationChange,
  onMarginPresetChange,
  onToggleMarginGuides,
  onTogglePaperTheme,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsSectionTab>('learner');
  const [searchQuery, setSearchQuery] = useState('');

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
        if (!selectedSchoolId) return true;
        return (
          l.schoolId === selectedSchoolId ||
          (l.schoolName || '').trim().toLowerCase() === selectedSchoolId.trim().toLowerCase()
        );
      })
      .forEach((l) => set.add((l.className || 'Unassigned Class').trim()));
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [learners, selectedSchoolId]);

  const filteredLearners = useMemo(
    () =>
      filterAuthorizedLearners(learners, {
        learnerType,
        schoolId: selectedSchoolId,
        className: selectedClass,
        searchQuery,
      }),
    [learners, learnerType, selectedSchoolId, selectedClass, searchQuery]
  );

  const recipientInfo = useMemo(
    () => resolveAuthorizedRecipientInfo(selectedLearner, schools),
    [selectedLearner, schools]
  );

  if (!isOpen) return null;

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#0C2340] dark:focus:border-zinc-500';
  const labelClass = 'block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5';

  /* ==========================================================================
   * CLEAN INLINE SETTINGS TAB VIEW (Flat, ordered, zero card-within-card clutter)
   * ========================================================================== */
  if (mode === 'inline') {
    const returnHandler = onReturnToDocument || onClose;
    return (
      <div className="flex-1 min-h-0 overflow-y-auto bg-white dark:bg-[#111114]">
        <div className="max-w-3xl mx-auto px-5 sm:px-8 py-6 sm:py-8 space-y-8">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-zinc-800">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                Document &amp; Recipient Settings
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                Changes stay in this draft without affecting your document text until you click Save Draft or Publish.
              </p>
            </div>
            <button
              type="button"
              onClick={returnHandler}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft size={13} />
              <span>Return to Document</span>
            </button>
          </div>

          {/* Section 1: Learner & Authorized Recipient */}
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Learner &amp; Recipient
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Choose the assigned learner and verify who receives this report.
                </p>
              </div>
              <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => onLearnerTypeChange('SCHOOL')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    learnerType === 'SCHOOL'
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Building2 size={13} />
                  <span>School Learner</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLearnerTypeChange('PRIVATE')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    learnerType === 'PRIVATE'
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <User size={13} />
                  <span>Private Learner</span>
                </button>
              </div>
            </div>

            {learnerType === 'SCHOOL' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Assigned School</label>
                  <select
                    value={selectedSchoolId}
                    onChange={(e) => onSchoolChange(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All Schools</option>
                    {availableSchools.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Class / Grade</label>
                  <select
                    value={selectedClass}
                    onChange={(e) => onClassChange(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All Classes</option>
                    {availableClasses.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
              {/* Left Column: Learner Selection */}
              <div className="space-y-2.5">
                <label className={labelClass}>Assigned Learner</label>
                <div className="relative">
                  <Search
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search assigned learners..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#0C2340] dark:focus:border-zinc-500"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-100 dark:divide-zinc-800">
                  {filteredLearners.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 dark:text-zinc-400 text-center">
                      No matching learners found.
                    </div>
                  ) : (
                    filteredLearners.map((learner) => {
                      const active = selectedLearner?.id === learner.id;
                      return (
                        <button
                          key={learner.id}
                          type="button"
                          onClick={() => onSelectLearner(learner)}
                          className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-red-50/70 dark:bg-red-950/25'
                              : 'hover:bg-slate-50 dark:hover:bg-zinc-900/70'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {learner.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                              {[learner.schoolName || 'Private Learner', learner.className]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                          {active && <Check size={14} className="text-[#991B1B] dark:text-red-400 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column: Authorized Recipient */}
              <div className="space-y-2.5">
                <label className={labelClass}>Authorized Report Recipient</label>
                {recipientInfo.options.length === 0 ? (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/20 p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                    <span>
                      No verified recipient is linked to the selected learner. Publishing requires a verified guardian, individual learner account, or assigned school link.
                    </span>
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-100 dark:divide-zinc-800">
                    {recipientInfo.options.map((opt) => {
                      const active = recipientScope === opt.scope;
                      return (
                        <button
                          key={opt.scope}
                          type="button"
                          onClick={() => onRecipientScopeChange(opt.scope)}
                          className={`w-full px-3.5 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            active
                              ? 'bg-red-50/60 dark:bg-red-950/20'
                              : 'hover:bg-slate-50 dark:hover:bg-zinc-900/70'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              {opt.label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                              {opt.description}
                            </p>
                          </div>
                          {active && <Check size={14} className="text-[#991B1B] dark:text-red-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Report Metadata */}
          <section className="pt-7 border-t border-slate-200 dark:border-zinc-800 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Report Details</h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                These details appear in the official header of your document and exported PDF.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Report Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => onTitleChange(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Subject / Programme Covered</label>
                <input
                  type="text"
                  value={subjectOrProgramme}
                  onChange={(e) => onSubjectChange(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Reporting Period</label>
                <input
                  type="text"
                  value={reportingPeriod}
                  onChange={(e) => onReportingPeriodChange(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Report Date</label>
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => onReportDateChange(e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* Section 3: Guided Performance Sections */}
          <section className="pt-7 border-t border-slate-200 dark:border-zinc-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Guided Performance Notes
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Optional structured prompts you can insert directly into the document body.
                </p>
              </div>
              <button
                type="button"
                onClick={onInsertGuidedSections}
                className="px-3.5 py-2 rounded-lg bg-[#0C2340] hover:bg-[#193B68] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                Insert Notes into Document
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Learning Objectives Covered</label>
                <textarea
                  rows={3}
                  value={guidedSections.learningObjectivesCovered || ''}
                  onChange={(e) =>
                    onGuidedSectionsChange({
                      ...guidedSections,
                      learningObjectivesCovered: e.target.value,
                    })
                  }
                  placeholder="One objective per line..."
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Key Strengths</label>
                <textarea
                  rows={3}
                  value={guidedSections.keyStrengths || ''}
                  onChange={(e) =>
                    onGuidedSectionsChange({
                      ...guidedSections,
                      keyStrengths: e.target.value,
                    })
                  }
                  placeholder="One strength per line..."
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Areas for Improvement</label>
                <textarea
                  rows={3}
                  value={guidedSections.areasForImprovement || ''}
                  onChange={(e) =>
                    onGuidedSectionsChange({
                      ...guidedSections,
                      areasForImprovement: e.target.value,
                    })
                  }
                  placeholder="One growth area per line..."
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Tutor Observations &amp; Recommendations</label>
                <textarea
                  rows={3}
                  value={guidedSections.tutorObservations || ''}
                  onChange={(e) =>
                    onGuidedSectionsChange({
                      ...guidedSections,
                      tutorObservations: e.target.value,
                    })
                  }
                  placeholder="Narrative comments & next steps..."
                  className={inputClass}
                />
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  /* ==========================================================================
   * LEGACY SLIDE-OVER DRAWER MODE (preserved for backward compatibility)
   * ========================================================================== */
  return (
    <div
      className="fixed inset-0 z-[75] flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Report Settings"
    >
      <div className="flex-1" onClick={onClose} />

      <aside className="w-full max-w-lg bg-white dark:bg-[#111114] border-l border-slate-200 dark:border-zinc-800 shadow-2xl flex flex-col h-full overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3 bg-[#0C2340] text-white shrink-0">
          <div>
            <h2 className="text-sm font-extrabold tracking-tight">Report Settings</h2>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Changes update this draft in memory only—nothing is saved until you click Save Draft or Publish.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close report settings"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-200 dark:border-zinc-800 flex items-center gap-1 bg-slate-50/70 dark:bg-[#16161B] shrink-0">
          {(
            [
              { id: 'learner', label: 'Learner & Recipient', icon: Users },
              { id: 'report', label: 'Report Details', icon: FileText },
              { id: 'layout', label: 'Document Layout', icon: SlidersHorizontal },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-[#991B1B] text-[#991B1B] dark:text-red-400'
                    : 'border-transparent text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 custom-scrollbar">
          {activeTab === 'learner' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onLearnerTypeChange('SCHOOL')}
                  className={`px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    learnerType === 'SCHOOL'
                      ? 'border-[#0C2340] bg-[#0C2340] text-white'
                      : 'border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900'
                  }`}
                >
                  <Building2 size={14} />
                  <span>School Learner</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLearnerTypeChange('PRIVATE')}
                  className={`px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    learnerType === 'PRIVATE'
                      ? 'border-[#0C2340] bg-[#0C2340] text-white'
                      : 'border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900'
                  }`}
                >
                  <User size={14} />
                  <span>Private Learner</span>
                </button>
              </div>

              {learnerType === 'SCHOOL' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Assigned School</label>
                    <select
                      value={selectedSchoolId}
                      onChange={(e) => onSchoolChange(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">All Schools</option>
                      {availableSchools.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          {sc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Class / Grade</label>
                    <select
                      value={selectedClass}
                      onChange={(e) => onClassChange(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">All Classes</option>
                      {availableClasses.map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className={labelClass}>Assigned Learner</label>
                <div className="relative">
                  <Search
                    size={13}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter learners..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="max-h-44 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-100 dark:divide-zinc-800 custom-scrollbar">
                  {filteredLearners.length === 0 ? (
                    <div className="p-3 text-xs text-slate-500 dark:text-zinc-400 text-center">
                      No matching learners found.
                    </div>
                  ) : (
                    filteredLearners.map((learner) => {
                      const active = selectedLearner?.id === learner.id;
                      return (
                        <button
                          key={learner.id}
                          type="button"
                          onClick={() => onSelectLearner(learner)}
                          className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-red-50/70 dark:bg-red-950/25'
                              : 'hover:bg-slate-50 dark:hover:bg-zinc-900/60'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {learner.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                              {[learner.schoolName || 'Private Learner', learner.className]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                          {active && <Check size={14} className="text-[#991B1B] shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className={labelClass}>Authorized Report Recipient</label>
                {recipientInfo.options.length === 0 ? (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/25 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    <span>
                      No verified recipient is linked to the selected learner. Publishing requires a verified guardian, individual learner account, or assigned school link.
                    </span>
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-100 dark:divide-zinc-800">
                    {recipientInfo.options.map((opt) => {
                      const active = recipientScope === opt.scope;
                      return (
                        <button
                          key={opt.scope}
                          type="button"
                          onClick={() => onRecipientScopeChange(opt.scope)}
                          className={`w-full p-3 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-red-50/50 dark:bg-red-950/20'
                              : 'hover:bg-slate-50 dark:hover:bg-zinc-900/60'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              {opt.label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                              {opt.description}
                            </p>
                          </div>
                          {active && <Check size={14} className="text-[#991B1B] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'report' && (
            <div className="space-y-4">
              <div>
                <label className={labelClass}>Report Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => onTitleChange(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Subject / Programme Covered</label>
                <input
                  type="text"
                  value={subjectOrProgramme}
                  onChange={(e) => onSubjectChange(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Reporting Period</label>
                  <input
                    type="text"
                    value={reportingPeriod}
                    onChange={(e) => onReportingPeriodChange(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Report Date</label>
                  <input
                    type="date"
                    value={reportDate}
                    onChange={(e) => onReportDateChange(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-3">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Optional Guided Performance Sections
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Draft structured observations here and explicitly insert them into your document when ready.
                  </p>
                </div>
                <div>
                  <label className={labelClass}>Learning Objectives Covered</label>
                  <textarea
                    rows={2}
                    value={guidedSections.learningObjectivesCovered || ''}
                    onChange={(e) =>
                      onGuidedSectionsChange({
                        ...guidedSections,
                        learningObjectivesCovered: e.target.value,
                      })
                    }
                    placeholder="One objective per line..."
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Key Strengths</label>
                  <textarea
                    rows={2}
                    value={guidedSections.keyStrengths || ''}
                    onChange={(e) =>
                      onGuidedSectionsChange({
                        ...guidedSections,
                        keyStrengths: e.target.value,
                      })
                    }
                    placeholder="One strength per line..."
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Areas for Improvement</label>
                  <textarea
                    rows={2}
                    value={guidedSections.areasForImprovement || ''}
                    onChange={(e) =>
                      onGuidedSectionsChange({
                        ...guidedSections,
                        areasForImprovement: e.target.value,
                      })
                    }
                    placeholder="One growth area per line..."
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Tutor Observations &amp; Recommendations</label>
                  <textarea
                    rows={2}
                    value={guidedSections.tutorObservations || ''}
                    onChange={(e) =>
                      onGuidedSectionsChange({
                        ...guidedSections,
                        tutorObservations: e.target.value,
                      })
                    }
                    placeholder="Narrative comments & next steps..."
                    className={inputClass}
                  />
                </div>
                <button
                  type="button"
                  onClick={onInsertGuidedSections}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0C2340] hover:bg-[#193B68] text-white text-xs font-semibold cursor-pointer"
                >
                  Insert Guided Sections into Document
                </button>
              </div>
            </div>
          )}

          {activeTab === 'layout' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <label className={labelClass}>Paper Size</label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { id: 'A4', label: 'A4 Standard', sub: '210 × 297 mm' },
                      { id: 'LETTER', label: 'US Letter', sub: '216 × 279 mm' },
                    ] as const
                  ).map((size) => (
                    <button
                      key={size.id}
                      type="button"
                      onClick={() => onPaperSizeChange(size.id)}
                      className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        paperSize === size.id
                          ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20'
                          : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">{size.label}</p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">{size.sub}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className={labelClass}>Page Orientation</label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { id: 'portrait', label: 'Portrait', sub: 'Vertical sheet' },
                      { id: 'landscape', label: 'Landscape', sub: 'Wide horizontal sheet' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onOrientationChange(opt.id)}
                      className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        orientation === opt.id
                          ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20'
                          : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">{opt.label}</p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">{opt.sub}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className={labelClass}>Page Margins</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'narrow', label: 'Narrow', sub: '12.7 mm' },
                      { id: 'normal', label: 'Normal', sub: '20 mm' },
                      { id: 'wide', label: 'Wide', sub: '25.4 mm' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onMarginPresetChange(m.id)}
                      className={`p-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                        marginPreset === m.id
                          ? 'border-[#991B1B] bg-red-50/50 dark:bg-red-950/20'
                          : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">{m.label}</p>
                      <p className="text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">{m.sub}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 space-y-2">
                <button
                  type="button"
                  onClick={onToggleMarginGuides}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs hover:bg-slate-50 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-zinc-200">
                    <Ruler size={14} className="text-[#0C2340] dark:text-sky-400" />
                    <span>Show Print Margin Guides</span>
                  </span>
                  <span className="font-semibold text-[#991B1B] dark:text-red-400">
                    {showMarginGuides ? 'On' : 'Off'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onTogglePaperTheme}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs hover:bg-slate-50 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-zinc-200">
                    {paperTheme === 'light' ? (
                      <Sun size={14} className="text-amber-500" />
                    ) : (
                      <Moon size={14} className="text-sky-400" />
                    )}
                    <span>Canvas Paper Appearance</span>
                  </span>
                  <span className="font-semibold text-slate-600 dark:text-zinc-300 capitalize">
                    {paperTheme} Paper
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#141418] flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#0C2340] hover:bg-[#193B68] text-white text-xs font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </aside>
    </div>
  );
};

export default ReportSettingsDrawer;
