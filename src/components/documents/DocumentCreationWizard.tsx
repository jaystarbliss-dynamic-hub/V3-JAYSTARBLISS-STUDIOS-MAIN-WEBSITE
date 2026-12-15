import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  FileCheck,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Mail,
  Receipt,
  ScrollText,
  Users,
  X,
} from 'lucide-react';
import {
  AGREEMENT_STATUSES,
  type AgreementCategory,
  type AgreementStatus,
} from '../../lib/classes';
import {
  buildCommuniqueTemplate,
  buildContractTemplate,
  buildProposalTemplate,
  sanitizeDocumentHtml,
} from '../../lib/documents/documentTemplates';

export interface DocumentFolderRecord {
  id: string;
  name: string;
  description?: string;
  parentFolderId?: string | null;
  visibility?: 'ADMIN_ONLY' | 'ALL_RECIPIENTS' | 'SCHOOLS' | 'STAFF';
  createdAt?: string;
}

export interface WizardRecipientOption {
  id: string;
  schoolId?: string;
  name: string;
  type: 'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT';
  subtitle: string;
}

export type WizardDocumentTemplateId =
  | 'BLANK'
  | 'PROPOSAL'
  | 'COMMUNIQUE'
  | 'CONTRACT'
  | 'GENERAL_REPORT'
  | 'INVOICE_NOTICE';

export interface DocumentWizardCompletionPayload {
  title: string;
  category: AgreementCategory;
  status: AgreementStatus;
  recipientType: 'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT';
  recipientId: string;
  folderId: string;
  folderName: string;
  effectiveDate: string;
  expiryDate: string;
  attachmentUrl: string;
  versionSummary: string;
  contentHtml: string;
  templateId: WizardDocumentTemplateId;
}

export interface DocumentCreationWizardProps {
  folders: DocumentFolderRecord[];
  recipientOptions: WizardRecipientOption[];
  defaultCategory?: AgreementCategory;
  authorName?: string;
  onCancel: () => void;
  onCreateFolder: (folder: {
    name: string;
    description: string;
    parentFolderId: string | null;
    visibility: 'ADMIN_ONLY' | 'ALL_RECIPIENTS' | 'SCHOOLS' | 'STAFF';
  }) => Promise<void>;
  onCompleteDocumentSetup: (payload: DocumentWizardCompletionPayload) => void;
}

const TEMPLATE_CARDS: Array<{
  id: WizardDocumentTemplateId;
  title: string;
  subtitle: string;
  category: AgreementCategory;
  icon: React.FC<{ size?: number; className?: string }>;
}> = [
  {
    id: 'PROPOSAL',
    title: 'Partnership / Programme Proposal',
    subtitle: 'Structured institutional proposal with programme tables and commercial terms.',
    category: 'PROPOSAL',
    icon: ScrollText,
  },
  {
    id: 'COMMUNIQUE',
    title: 'Official Communiqué / Memo',
    subtitle: 'Formal institutional notice with highlights, dates, and action table.',
    category: 'COMMUNICATION',
    icon: Mail,
  },
  {
    id: 'CONTRACT',
    title: 'Contract / Partnership Agreement',
    subtitle: 'Binding MOU or service agreement ready for acknowledgement or e-signature.',
    category: 'CONTRACT',
    icon: FileCheck,
  },
  {
    id: 'GENERAL_REPORT',
    title: 'Operational / General Report',
    subtitle: 'Executive summary, key findings, metrics table, and next-step recommendations.',
    category: 'COMMUNICATION',
    icon: FileText,
  },
  {
    id: 'INVOICE_NOTICE',
    title: 'Fee Schedule / Invoice Notice',
    subtitle: 'Formal tuition schedule, payment terms, and settlement instructions.',
    category: 'PROPOSAL',
    icon: Receipt,
  },
  {
    id: 'BLANK',
    title: 'Blank Official Document',
    subtitle: 'Start on a clean A4 Jaystarbliss letterhead page with full Word-like controls.',
    category: 'COMMUNICATION',
    icon: FilePlus2,
  },
];

function buildWizardTemplateHtml(
  templateId: WizardDocumentTemplateId,
  ctx: {
    title: string;
    recipientName: string;
    effectiveDate: string;
    authorName: string;
  }
): string {
  if (templateId === 'PROPOSAL') {
    return buildProposalTemplate({
      recipientName: ctx.recipientName,
      effectiveDate: ctx.effectiveDate,
      tutorName: ctx.authorName,
    });
  }
  if (templateId === 'COMMUNIQUE') {
    return buildCommuniqueTemplate({
      recipientName: ctx.recipientName,
      effectiveDate: ctx.effectiveDate,
      tutorName: ctx.authorName,
    });
  }
  if (templateId === 'CONTRACT') {
    return buildContractTemplate({
      recipientName: ctx.recipientName,
      effectiveDate: ctx.effectiveDate,
      tutorName: ctx.authorName,
    });
  }
  if (templateId === 'GENERAL_REPORT') {
    return sanitizeDocumentHtml(`
      <h1>${ctx.title || 'Institutional Operational Report'}</h1>
      <p><strong>Prepared For:</strong> ${ctx.recipientName || 'Stakeholder'}<br/><strong>Prepared By:</strong> ${ctx.authorName || 'Jaystarbliss Administration'}<br/><strong>Date:</strong> ${ctx.effectiveDate || new Date().toLocaleDateString('en-GB')}</p>
      <h2>1. Executive Summary</h2>
      <p>[Summarize key objectives, outcomes, and highlights for this reporting period.]</p>
      <h2>2. Key Metrics &amp; Observations</h2>
      <table>
        <thead><tr><th>Area</th><th>Status</th><th>Remarks</th></tr></thead>
        <tbody>
          <tr><td>[Operational Area]</td><td>[On Track / Review]</td><td>[Enter concise note]</td></tr>
        </tbody>
      </table>
      <h2>3. Recommendations &amp; Next Steps</h2>
      <ul>
        <li>[Action item 1]</li>
        <li>[Action item 2]</li>
      </ul>
    `);
  }
  if (templateId === 'INVOICE_NOTICE') {
    return sanitizeDocumentHtml(`
      <h1>${ctx.title || 'Official Fee Schedule &amp; Payment Notice'}</h1>
      <p><strong>Issued To:</strong> ${ctx.recipientName || 'Partner / Client'}<br/><strong>Effective Date:</strong> ${ctx.effectiveDate || new Date().toLocaleDateString('en-GB')}</p>
      <h2>Schedule of Fees</h2>
      <table>
        <thead><tr><th>Programme / Service Item</th><th>Cycle</th><th>Amount (NGN)</th></tr></thead>
        <tbody>
          <tr><td>[Programme / Service Description]</td><td>[Termly / Monthly]</td><td>[₦0.00]</td></tr>
        </tbody>
      </table>
      <h2>Settlement Instructions</h2>
      <p>Payments should be completed through your Jaystarbliss Billing Center portal or authorised institutional transfer channels.</p>
    `);
  }
  return sanitizeDocumentHtml(`
    <h1>${ctx.title || 'Untitled Official Document'}</h1>
    <p>Start typing your official Jaystarbliss Studios document here.</p>
  `);
}

const inputCls =
  'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/30 focus:border-[#B91C1C]';

export const DocumentCreationWizard: React.FC<DocumentCreationWizardProps> = ({
  folders,
  recipientOptions,
  defaultCategory = 'PROPOSAL',
  authorName = 'Jaystarbliss Administration',
  onCancel,
  onCreateFolder,
  onCompleteDocumentSetup,
}) => {
  const [step, setStep] = useState<number>(1);
  const [creationKind, setCreationKind] = useState<'DOCUMENT' | 'FOLDER'>('DOCUMENT');
  const [error, setError] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);

  // Folder path state
  const [folderName, setFolderName] = useState('');
  const [folderDescription, setFolderDescription] = useState('');
  const [parentFolderId, setParentFolderId] = useState<string>('');
  const [folderVisibility, setFolderVisibility] = useState<
    'ADMIN_ONLY' | 'ALL_RECIPIENTS' | 'SCHOOLS' | 'STAFF'
  >('ALL_RECIPIENTS');

  // Document path state
  const [templateId, setTemplateId] = useState<WizardDocumentTemplateId>(
    defaultCategory === 'COMMUNICATION'
      ? 'COMMUNIQUE'
      : defaultCategory === 'CONTRACT'
      ? 'CONTRACT'
      : 'PROPOSAL'
  );
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<AgreementCategory>(defaultCategory);
  const [selectedFolderId, setSelectedFolderId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [expiryDate, setExpiryDate] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [versionSummary, setVersionSummary] = useState('Initial release');
  const [status, setStatus] = useState<AgreementStatus>('DRAFT');
  const [recipientType, setRecipientType] = useState<'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT'>('SCHOOL');
  const [recipientId, setRecipientId] = useState('');

  const filteredRecipients = useMemo(
    () => recipientOptions.filter((opt) => opt.type === recipientType),
    [recipientOptions, recipientType]
  );

  const selectedTemplate = useMemo(
    () => TEMPLATE_CARDS.find((t) => t.id === templateId) || TEMPLATE_CARDS[0],
    [templateId]
  );

  const selectedFolder = useMemo(
    () => folders.find((f) => f.id === selectedFolderId) || null,
    [folders, selectedFolderId]
  );

  const selectedRecipient = useMemo(
    () => filteredRecipients.find((r) => r.id === recipientId) || null,
    [filteredRecipients, recipientId]
  );

  const steps =
    creationKind === 'FOLDER'
      ? [
          { num: 1, label: 'What to Create' },
          { num: 2, label: 'Folder Details' },
        ]
      : [
          { num: 1, label: 'What to Create' },
          { num: 2, label: 'Template' },
          { num: 3, label: 'Details' },
          { num: 4, label: 'Access & Audience' },
          { num: 5, label: 'Review' },
        ];

  const handleNext = () => {
    setError('');
    if (creationKind === 'DOCUMENT') {
      if (step === 3 && title.trim().length < 2) {
        setError('Enter a clear document title before continuing.');
        return;
      }
      if (step === 4 && !recipientId.trim()) {
        setError('Select or enter an authorised recipient before continuing.');
        return;
      }
      if (step < 5) setStep((s) => s + 1);
    } else {
      if (step === 1) setStep(2);
    }
  };

  const handleBack = () => {
    setError('');
    if (step > 1) setStep((s) => s - 1);
  };

  const handleFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (folderName.trim().length < 2) {
      setError('Enter a folder name (at least 2 characters).');
      return;
    }
    setSavingFolder(true);
    try {
      await onCreateFolder({
        name: folderName.trim(),
        description: folderDescription.trim(),
        parentFolderId: parentFolderId || null,
        visibility: folderVisibility,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create folder.');
    } finally {
      setSavingFolder(false);
    }
  };

  const handleLaunchEditor = () => {
    setError('');
    if (!title.trim()) {
      setError('Document title is required.');
      return;
    }
    if (!recipientId.trim()) {
      setError('Select an authorised recipient.');
      return;
    }

    const html = buildWizardTemplateHtml(templateId, {
      title: title.trim(),
      recipientName: selectedRecipient?.name || recipientId,
      effectiveDate,
      authorName,
    });

    onCompleteDocumentSetup({
      title: title.trim(),
      category,
      status,
      recipientType,
      recipientId: recipientId.trim(),
      folderId: selectedFolder?.id || '',
      folderName: selectedFolder?.name || '',
      effectiveDate,
      expiryDate,
      attachmentUrl: attachmentUrl.trim(),
      versionSummary: versionSummary.trim() || 'Initial release',
      contentHtml: html,
      templateId,
    });
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
      {/* Top Wizard Header */}
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#B91C1C]">
            Guided Document Studio
          </p>
          <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            {creationKind === 'FOLDER'
              ? 'Create a Document Folder'
              : 'Create Official Document'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X size={14} /> Cancel
        </button>
      </div>

      {/* Stepper Progress Bar */}
      <div className="px-6 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {steps.map((s, idx) => {
            const isCompleted = step > s.num;
            const isCurrent = step === s.num;
            return (
              <React.Fragment key={s.num}>
                <button
                  type="button"
                  disabled={s.num > step}
                  onClick={() => {
                    if (s.num < step) {
                      setError('');
                      setStep(s.num);
                    }
                  }}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
                    isCurrent
                      ? 'bg-[#0C2340] dark:bg-[#B91C1C] text-white'
                      : isCompleted
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 cursor-pointer'
                      : 'text-slate-400 dark:text-slate-500 cursor-default'
                  }`}
                >
                  <span className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black bg-black/10 dark:bg-white/10">
                    {isCompleted ? <Check size={12} /> : s.num}
                  </span>
                  <span>{s.label}</span>
                </button>
                {idx < steps.length - 1 && (
                  <div className="h-px w-6 bg-slate-200 dark:bg-slate-800 shrink-0" />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="p-6 sm:p-8 max-w-3xl mx-auto">
        {error && (
          <div className="mb-5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs font-semibold text-[#B91C1C] dark:text-red-300">
            {error}
          </div>
        )}

        {/* STAGE 1: Choose What to Create */}
        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                What would you like to create?
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Choose whether to author a formatted official document or create a folder to organise existing records.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => setCreationKind('DOCUMENT')}
                className={`text-left p-5 rounded-2xl border-2 transition-all cursor-pointer ${
                  creationKind === 'DOCUMENT'
                    ? 'border-[#B91C1C] bg-red-50/40 dark:bg-red-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="w-10 h-10 rounded-xl bg-[#0C2340] text-white flex items-center justify-center mb-3">
                  <FileText size={18} />
                </div>
                <p className="text-sm font-black text-slate-900 dark:text-white">
                  New Official Document
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Create a proposal, communiqué, contract, report, fee schedule, or blank document with A4 Word-like editing.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setCreationKind('FOLDER')}
                className={`text-left p-5 rounded-2xl border-2 transition-all cursor-pointer ${
                  creationKind === 'FOLDER'
                    ? 'border-[#B91C1C] bg-red-50/40 dark:bg-red-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="w-10 h-10 rounded-xl bg-[#B91C1C] text-white flex items-center justify-center mb-3">
                  <FolderPlus size={18} />
                </div>
                <p className="text-sm font-black text-slate-900 dark:text-white">
                  New Folder
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Group agreements, partner proposals, and institutional notices into a dedicated folder for easy filtering.
                </p>
              </button>
            </div>
          </div>
        )}

        {/* FOLDER STAGE 2 */}
        {creationKind === 'FOLDER' && step === 2 && (
          <form onSubmit={handleFolderSubmit} className="space-y-4">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Folder Information &amp; Visibility
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Organise documents by academic session, partner school group, or document department.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Folder Name *
              </label>
              <input
                type="text"
                required
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="e.g. 2026 Partner School Agreements"
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Description (Optional)
              </label>
              <textarea
                rows={2}
                value={folderDescription}
                onChange={(e) => setFolderDescription(e.target.value)}
                placeholder="Brief note on what documents belong in this folder..."
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Parent Folder (Optional)
                </label>
                <select
                  value={parentFolderId}
                  onChange={(e) => setParentFolderId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Top-Level Folder</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Folder Visibility
                </label>
                <select
                  value={folderVisibility}
                  onChange={(e) => setFolderVisibility(e.target.value as any)}
                  className={inputCls}
                >
                  <option value="ALL_RECIPIENTS">Visible to Authorised Recipients</option>
                  <option value="SCHOOLS">Partner Schools</option>
                  <option value="STAFF">Tutors &amp; Staff</option>
                  <option value="ADMIN_ONLY">Administrators Only</option>
                </select>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ArrowLeft size={14} /> Back
              </button>
              <button
                type="submit"
                disabled={savingFolder}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <Folder size={14} />
                {savingFolder ? 'Creating Folder…' : 'Create Folder'}
              </button>
            </div>
          </form>
        )}

        {/* DOCUMENT STAGE 2: Choose Document Type / Template */}
        {creationKind === 'DOCUMENT' && step === 2 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Choose a Document Type or Template
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Select a pre-structured Jaystarbliss template or start from a blank A4 official document.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {TEMPLATE_CARDS.map((tpl) => {
                const Icon = tpl.icon;
                const active = templateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setTemplateId(tpl.id);
                      setCategory(tpl.category);
                    }}
                    className={`text-left p-4 rounded-xl border-2 transition-all cursor-pointer flex items-start gap-3 ${
                      active
                        ? 'border-[#B91C1C] bg-red-50/40 dark:bg-red-950/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-[#B91C1C] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Icon size={17} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-900 dark:text-white">
                        {tpl.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {tpl.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* DOCUMENT STAGE 3: Document Details */}
        {creationKind === 'DOCUMENT' && step === 3 && (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Document Information
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Give your document a clear title, optional folder placement, and effective dates.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Document Title *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Term 2 Robotics & Coding Partnership Agreement"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Destination Folder (Optional)
                </label>
                <select
                  value={selectedFolderId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Unfiled (Root Library)</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Version / Summary Note
                </label>
                <input
                  type="text"
                  value={versionSummary}
                  onChange={(e) => setVersionSummary(e.target.value)}
                  placeholder="e.g. Initial term agreement draft"
                  className={inputCls}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Effective Date
                </label>
                <input
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Expiry Date (Optional)
                </label>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Supporting File URL (Optional)
                </label>
                <input
                  type="url"
                  value={attachmentUrl}
                  onChange={(e) => setAttachmentUrl(e.target.value)}
                  placeholder="https://..."
                  className={inputCls}
                />
              </div>
            </div>
          </div>
        )}

        {/* DOCUMENT STAGE 4: Publishing & Access Settings */}
        {creationKind === 'DOCUMENT' && step === 4 && (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Publishing &amp; Access Settings
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Choose who should receive this document and whether it begins as a private draft or published release.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Initial Lifecycle Status
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as AgreementStatus)}
                  className={inputCls}
                >
                  {AGREEMENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Recipient Audience
                </label>
                <select
                  value={recipientType}
                  onChange={(e) => {
                    setRecipientType(e.target.value as 'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT');
                    setRecipientId('');
                  }}
                  className={inputCls}
                >
                  <option value="SCHOOL">Partner School</option>
                  <option value="TUTOR">Tutor / Staff</option>
                  <option value="PARENT">Parent / Family</option>
                  <option value="STUDENT">Individual Student</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Authorised Recipient *
              </label>
              {filteredRecipients.length > 0 ? (
                <select
                  value={recipientId}
                  onChange={(e) => setRecipientId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select {recipientType.toLowerCase()}…</option>
                  {filteredRecipients.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name} ({opt.subtitle})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={recipientId}
                  onChange={(e) => setRecipientId(e.target.value)}
                  placeholder="Enter recipient ID or school ID"
                  className={inputCls}
                />
              )}
            </div>
          </div>
        )}

        {/* DOCUMENT STAGE 5: Review & Launch Editor */}
        {creationKind === 'DOCUMENT' && step === 5 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Review &amp; Open Document Studio
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Verify your setup below. Next, you will enter the A4 Word-like editor pre-filled with your chosen template.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Title</p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5">{title}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Template</p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5">{selectedTemplate.title}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Authorised Recipient</p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1.5">
                  {recipientType === 'SCHOOL' ? <Building2 size={13} /> : <Users size={13} />}
                  {selectedRecipient?.name || recipientId}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Status &amp; Folder</p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {status.replace(/_/g, ' ')} • {selectedFolder?.name || 'Root Library'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Wizard Navigation Footer (Document Flow & Step 1) */}
        {!(creationKind === 'FOLDER' && step === 2) && (
          <div className="mt-7 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              {step > 1 && (
                <button
                  type="button"
                  onClick={handleBack}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ArrowLeft size={14} /> Back
                </button>
              )}
            </div>

            {creationKind === 'DOCUMENT' && step === 5 ? (
              <button
                type="button"
                onClick={handleLaunchEditor}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                <CheckCircle2 size={15} /> Open in Document Studio
              </button>
            ) : (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0C2340] dark:bg-[#B91C1C] hover:opacity-95 text-white text-xs font-bold cursor-pointer"
              >
                <span>Continue</span>
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
