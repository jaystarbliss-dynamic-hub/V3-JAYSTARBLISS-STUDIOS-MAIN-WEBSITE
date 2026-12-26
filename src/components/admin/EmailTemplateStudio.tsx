import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  ChevronLeft,
  Image as ImageIcon,
  Lock,
  Copy,
  Trash2,
  Send,
  Check,
  Loader2,
  Sparkles,
  SlidersHorizontal,
  Layers,
} from 'lucide-react';
import {
  type AutomatedEmailEventSlot,
  type EmailLayoutVariant,
  type EmailTemplateCategoryGroup,
  type EmailTemplateDefinition,
  interpolateTemplateTokens,
} from '../../../api/_lib/email-templates';
import { EmailPreviewFrame } from './EmailPreviewFrame';
import { EmailMediaPickerModal } from './EmailMediaPickerModal';
import { SiteRouteSelect } from './SiteRouteSelect';

interface EmailTemplateStudioProps {
  templates: EmailTemplateDefinition[];
  defaults: Record<string, string>;
  eventSlots: AutomatedEmailEventSlot[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onCallAction: (action: string, payload?: Record<string, unknown>) => Promise<any>;
  onUseInCompose?: (template: EmailTemplateDefinition) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const CATEGORY_TABS: Array<{ id: 'all' | EmailTemplateCategoryGroup; label: string }> = [
  { id: 'all', label: 'All Templates' },
  { id: 'onboarding', label: 'Onboarding & Welcome' },
  { id: 'admissions', label: 'Admissions' },
  { id: 'billing', label: 'Billing & Payments' },
  { id: 'academic', label: 'Academic & Reports' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'security', label: 'Security' },
];

const LAYOUT_OPTIONS: Array<{ value: EmailLayoutVariant; label: string; hint: string }> = [
  { value: 'editorial_hero', label: 'Editorial Hero', hint: 'Clean header with top banner photography' },
  { value: 'transactional_minimal', label: 'Transactional Minimal', hint: 'Crisp single-column security/account notice' },
  { value: 'billing_summary', label: 'Billing & Receipt', hint: 'Structured payment table & reference details' },
  { value: 'academic_report', label: 'Academic Report', hint: 'Formal verified grade & performance layout' },
  { value: 'newsletter_feature', label: 'Newsletter Feature', hint: 'Editorial dispatch with featured visual' },
];

const SAMPLE_PREVIEW_TOKENS = {
  recipientName: 'Adaeze Okonkwo',
  schoolName: 'Lagos Crest Academy',
};

export const EmailTemplateStudio: React.FC<EmailTemplateStudioProps> = ({
  templates,
  defaults,
  eventSlots,
  loading,
  onRefresh,
  onCallAction,
  onUseInCompose,
  onNotify,
}) => {
  const [subView, setSubView] = useState<'library' | 'defaults'>('library');
  const [categoryFilter, setCategoryFilter] = useState<'all' | EmailTemplateCategoryGroup>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Editor state
  const [editingTemplate, setEditingTemplate] = useState<EmailTemplateDefinition | null>(null);
  const [bodyDraftText, setBodyDraftText] = useState('');
  const [saving, setSaving] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [updatingDefaultKey, setUpdatingDefaultKey] = useState<string | null>(null);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);

  const defaultUsageByTemplateId = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const slot of eventSlots) {
      const activeId = defaults[slot.eventKey] || slot.defaultTemplateId;
      if (!map[activeId]) map[activeId] = [];
      map[activeId].push(slot.label);
    }
    return map;
  }, [defaults, eventSlots]);

  const filteredTemplates = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (categoryFilter !== 'all' && tpl.categoryGroup !== categoryFilter) return false;
      if (!q) return true;
      return `${tpl.name} ${tpl.categoryLabel} ${tpl.subject} ${tpl.description}`
        .toLowerCase()
        .includes(q);
    });
  }, [templates, categoryFilter, searchTerm]);

  const groupedSlots = useMemo(() => {
    const groups: Array<{ group: EmailTemplateCategoryGroup; label: string; slots: AutomatedEmailEventSlot[] }> = [];
    for (const slot of eventSlots) {
      let existing = groups.find((g) => g.group === slot.group);
      if (!existing) {
        existing = { group: slot.group, label: slot.groupLabel, slots: [] };
        groups.push(existing);
      }
      existing.slots.push(slot);
    }
    return groups;
  }, [eventSlots]);

  const openEditor = (tpl: EmailTemplateDefinition) => {
    setEditingTemplate({ ...tpl });
    setBodyDraftText((tpl.bodyParagraphs || []).join('\n\n'));
  };

  const handleCreateNew = () => {
    const blank: EmailTemplateDefinition = {
      id: '',
      name: 'New Studio Email Template',
      categoryGroup: 'announcements',
      categoryLabel: 'Announcements & Broadcasts',
      layoutVariant: 'editorial_hero',
      recipientTypes: ['All'],
      description: 'Custom Jaystarbliss Studios email template.',
      status: 'DRAFT',
      isSystem: false,
      version: 1,
      subject: 'Update from Jaystarbliss Studios',
      previewText: 'Important news and updates from Jaystarbliss Studios.',
      eyebrow: 'STUDIO UPDATE',
      heading: 'A quick update from Jaystarbliss Studios',
      greeting: 'Hello {{recipientName}},',
      bodyParagraphs: [
        'We are pleased to share this update with you from Jaystarbliss Studios.',
        'Visit your portal anytime to review upcoming schedules, resources, and notices.',
      ],
      accentColor: '#B91C1C',
      ctaText: 'Open Portal',
      ctaUrl: '/portal',
      footerNote: 'Sent by Jaystarbliss Studios Administration.',
    };
    openEditor(blank);
  };

  const handleDuplicate = (tpl: EmailTemplateDefinition) => {
    const copy: EmailTemplateDefinition = {
      ...tpl,
      id: '',
      systemKey: undefined,
      isSystem: false,
      lockedFromOverride: false,
      name: `${tpl.name} (Copy)`,
      status: 'DRAFT',
      version: 1,
      categoryGroup: tpl.categoryGroup === 'security' ? 'announcements' : tpl.categoryGroup,
    };
    openEditor(copy);
  };

  const handleSaveTemplate = async (targetStatus?: 'PUBLISHED' | 'DRAFT') => {
    if (!editingTemplate) return;
    setSaving(true);
    try {
      const paragraphs = bodyDraftText
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      const payload = {
        ...editingTemplate,
        status: targetStatus || editingTemplate.status,
        bodyParagraphs: paragraphs,
      };
      const res = await onCallAction('save_template', { template: payload });
      if (res?.template) {
        setEditingTemplate(res.template);
        setBodyDraftText((res.template.bodyParagraphs || []).join('\n\n'));
      }
      await onRefresh();
      onNotify('success', `Template "${payload.name}" saved successfully.`);
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not save template.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTemplate = async (tpl: EmailTemplateDefinition) => {
    if (tpl.isSystem) return;
    setSaving(true);
    try {
      await onCallAction('delete_custom_template', { templateId: tpl.id });
      setEditingTemplate(null);
      await onRefresh();
      onNotify('success', `Deleted custom template "${tpl.name}".`);
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not delete template.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTemplateTest = async (templateId: string) => {
    setSendingTest(true);
    try {
      const res = await onCallAction('send_test_email', { templateId });
      onNotify('success', res?.message || 'Test email accepted by Resend.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Test email failed.');
    } finally {
      setSendingTest(false);
    }
  };

  const handleUpdateDefault = async (eventKey: string, templateId: string) => {
    setUpdatingDefaultKey(eventKey);
    try {
      await onCallAction('set_template_default', { eventKey, templateId });
      await onRefresh();
      onNotify('success', 'Default automated email template updated.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not update automated email default.');
    } finally {
      setUpdatingDefaultKey(null);
    }
  };

  // =========================================================================
  // SPLIT VISUAL TEMPLATE EDITOR + LIVE PREVIEW
  // =========================================================================
  if (editingTemplate) {
    const isLocked = Boolean(editingTemplate.lockedFromOverride);
    const previewParagraphs = bodyDraftText
      .split(/\n+/)
      .map((p) => interpolateTemplateTokens(p.trim(), SAMPLE_PREVIEW_TOKENS))
      .filter(Boolean);

    return (
      <div className="space-y-5">
        {/* Editor Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setEditingTemplate(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <ChevronLeft className="w-4 h-4" />
              Back to Templates
            </button>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {editingTemplate.name || 'New Template'}
            </h2>
            {editingTemplate.isSystem && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                · System v{editingTemplate.version}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {editingTemplate.id && (
              <button
                type="button"
                onClick={() => void handleSendTemplateTest(editingTemplate.id)}
                disabled={sendingTest}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900"
              >
                {sendingTest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Send Test
              </button>
            )}
            <button
              type="button"
              onClick={() => handleDuplicate(editingTemplate)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900"
            >
              <Copy className="w-3.5 h-3.5" />
              Duplicate
            </button>
            {!editingTemplate.isSystem && editingTemplate.id && (
              <button
                type="button"
                onClick={() => void handleDeleteTemplate(editingTemplate)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            )}
            {!isLocked && (
              <>
                <button
                  type="button"
                  onClick={() => void handleSaveTemplate('DRAFT')}
                  disabled={saving}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveTemplate('PUBLISHED')}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Save &amp; Publish
                </button>
              </>
            )}
          </div>
        </div>

        {isLocked && (
          <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
            <Lock className="w-4 h-4 shrink-0 text-slate-500" />
            <span>
              This security &amp; password reset template is protected by system policy to preserve authentication reliability. You can inspect its live preview or send a test copy.
            </span>
          </div>
        )}

        {/* Split Editor & Live Preview */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Form Column */}
          <div className="xl:col-span-5 space-y-5 divide-y divide-slate-100 dark:divide-slate-800/80">
            {/* Group 1: Identity & Layout */}
            <div className="space-y-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Template Identity &amp; Layout
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Template Name
                </label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={editingTemplate.name}
                  onChange={(e) => setEditingTemplate({ ...editingTemplate, name: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    disabled={isLocked || editingTemplate.isSystem}
                    value={editingTemplate.categoryGroup}
                    onChange={(e) =>
                      setEditingTemplate({
                        ...editingTemplate,
                        categoryGroup: e.target.value as EmailTemplateCategoryGroup,
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  >
                    <option value="onboarding">Onboarding &amp; Welcome</option>
                    <option value="admissions">Admissions &amp; Enrollment</option>
                    <option value="billing">Billing &amp; Payments</option>
                    <option value="academic">Academic &amp; Reports</option>
                    <option value="announcements">Announcements &amp; Broadcasts</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Visual Layout
                  </label>
                  <select
                    disabled={isLocked}
                    value={editingTemplate.layoutVariant}
                    onChange={(e) =>
                      setEditingTemplate({
                        ...editingTemplate,
                        layoutVariant: e.target.value as EmailLayoutVariant,
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  >
                    {LAYOUT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Group 2: Header Visual */}
            <div className="pt-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Header Visual
                </div>
                {!isLocked && (
                  <button
                    type="button"
                    onClick={() => setMediaModalOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    {editingTemplate.heroImageUrl ? 'Replace Image' : 'Choose Image'}
                  </button>
                )}
              </div>

              {editingTemplate.heroImageUrl ? (
                <div className="flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-2 bg-slate-50/60 dark:bg-slate-900/40">
                  <img
                    src={editingTemplate.heroImageUrl}
                    alt={editingTemplate.heroImageAlt || editingTemplate.name}
                    className="w-24 h-14 rounded-md object-cover shrink-0 bg-slate-200"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                      {editingTemplate.heroImageAlt || 'Selected hero visual'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {editingTemplate.heroImageUrl}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  No header banner image attached. Clean typographic header will be rendered.
                </div>
              )}
            </div>

            {/* Group 3: Email Copy */}
            <div className="pt-5 space-y-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Email Content
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subject Line
                </label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={editingTemplate.subject}
                  onChange={(e) => setEditingTemplate({ ...editingTemplate, subject: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Eyebrow Label
                  </label>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={editingTemplate.eyebrow}
                    onChange={(e) => setEditingTemplate({ ...editingTemplate, eyebrow: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Inbox Preview Text
                  </label>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={editingTemplate.previewText}
                    onChange={(e) => setEditingTemplate({ ...editingTemplate, previewText: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Main Heading
                </label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={editingTemplate.heading}
                  onChange={(e) => setEditingTemplate({ ...editingTemplate, heading: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Greeting <span className="text-slate-400 font-normal">(supports &#123;&#123;recipientName&#125;&#125;)</span>
                </label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={editingTemplate.greeting}
                  onChange={(e) => setEditingTemplate({ ...editingTemplate, greeting: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Body Copy (separate paragraphs with a blank line)
                </label>
                <textarea
                  rows={6}
                  disabled={isLocked}
                  value={bodyDraftText}
                  onChange={(e) => setBodyDraftText(e.target.value)}
                  className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>
            </div>

            {/* Group 4: Call to Action & Footer */}
            <div className="pt-5 space-y-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Action Button &amp; Footer
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    CTA Button Label
                  </label>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={editingTemplate.ctaText || ''}
                    onChange={(e) => setEditingTemplate({ ...editingTemplate, ctaText: e.target.value })}
                    placeholder="Open Jaystarbliss Portal"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    CTA Destination Page
                  </label>
                  <SiteRouteSelect
                    disabled={isLocked}
                    value={editingTemplate.ctaUrl || ''}
                    onChange={(nextUrl) =>
                      setEditingTemplate({ ...editingTemplate, ctaUrl: nextUrl })
                    }
                    allowEmpty
                    allowCustom
                    emptyLabel="— Choose destination page —"
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Footer Note
                </label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={editingTemplate.footerNote}
                  onChange={(e) => setEditingTemplate({ ...editingTemplate, footerNote: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>
            </div>
          </div>

          {/* Right Live Preview Column */}
          <div className="xl:col-span-7 xl:sticky xl:top-6">
            <EmailPreviewFrame
              subject={interpolateTemplateTokens(editingTemplate.subject, SAMPLE_PREVIEW_TOKENS)}
              input={{
                layoutVariant: editingTemplate.layoutVariant,
                eyebrow: editingTemplate.eyebrow,
                title: interpolateTemplateTokens(editingTemplate.heading, SAMPLE_PREVIEW_TOKENS),
                previewText: interpolateTemplateTokens(editingTemplate.previewText, SAMPLE_PREVIEW_TOKENS),
                greeting: interpolateTemplateTokens(editingTemplate.greeting, SAMPLE_PREVIEW_TOKENS),
                messageLines: previewParagraphs.length > 0 ? previewParagraphs : ['Enter email body copy on the left to preview.'],
                heroImageUrl: editingTemplate.heroImageUrl,
                heroImageAlt: editingTemplate.heroImageAlt,
                accentColor: editingTemplate.accentColor,
                highlightBox: editingTemplate.highlightBox,
                cta: editingTemplate.ctaText
                  ? { text: editingTemplate.ctaText, url: editingTemplate.ctaUrl || '/portal' }
                  : undefined,
                secondaryNote: editingTemplate.secondaryNote,
                footerNote: editingTemplate.footerNote,
              }}
            />
          </div>
        </div>

        <EmailMediaPickerModal
          isOpen={mediaModalOpen}
          onClose={() => setMediaModalOpen(false)}
          currentUrl={editingTemplate.heroImageUrl}
          currentAlt={editingTemplate.heroImageAlt}
          onSelect={(img) =>
            setEditingTemplate({
              ...editingTemplate,
              heroImageUrl: img.url,
              heroImageAlt: img.alt,
            })
          }
          onRemove={() =>
            setEditingTemplate({
              ...editingTemplate,
              heroImageUrl: undefined,
              heroImageAlt: undefined,
            })
          }
        />
      </div>
    );
  }

  // =========================================================================
  // MAIN STUDIO VIEW: TEMPLATE LIBRARY OR AUTOMATED EMAIL DEFAULTS
  // =========================================================================
  return (
    <div className="space-y-6">
      {/* Calm Segmented Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-1 self-start">
          <button
            type="button"
            onClick={() => setSubView('library')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subView === 'library'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Template Library ({templates.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('defaults')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subView === 'defaults'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Automated Email Defaults
          </button>
        </div>

        {subView === 'library' && (
          <button
            type="button"
            onClick={handleCreateNew}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            New Custom Template
          </button>
        )}
      </div>

      {/* SUBVIEW 1: CLEAN LIST-BASED TEMPLATE LIBRARY */}
      {subView === 'library' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CATEGORY_TABS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    categoryFilter === cat.id
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search templates..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading email templates...
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
              {filteredTemplates.map((tpl) => {
                const activeDefaultSlots = defaultUsageByTemplateId[tpl.id] || [];
                return (
                  <div
                    key={tpl.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                  >
                    <div className="flex items-start gap-4 min-w-0 flex-1">
                      {/* Thumbnail */}
                      {tpl.heroImageUrl ? (
                        <img
                          src={tpl.heroImageUrl}
                          alt={tpl.heroImageAlt || tpl.name}
                          loading="lazy"
                          className="w-16 h-11 rounded-md object-cover border border-slate-200 dark:border-slate-800 shrink-0 hidden sm:block"
                        />
                      ) : (
                        <div className="w-16 h-11 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 items-center justify-center text-slate-400 shrink-0 hidden sm:flex">
                          {tpl.lockedFromOverride ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <Sparkles className="w-4 h-4" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openEditor(tpl)}
                            className="text-sm font-medium text-slate-900 dark:text-white hover:text-red-600 dark:hover:text-red-400 text-left truncate"
                          >
                            {tpl.name}
                          </button>
                          <span className="text-[11px] text-slate-400">·</span>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {tpl.categoryLabel}
                          </span>
                          {tpl.status === 'DRAFT' && (
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                              Draft
                            </span>
                          )}
                          {tpl.lockedFromOverride && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                              <Lock className="w-3 h-3" /> Protected
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                          {tpl.description || tpl.subject}
                        </p>
                        {activeDefaultSlots.length > 0 && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
                            Active default for: {activeDefaultSlots.join(', ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {onUseInCompose && tpl.status === 'PUBLISHED' && (
                        <button
                          type="button"
                          onClick={() => onUseInCompose(tpl)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          Use in Compose
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditor(tpl)}
                        className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        {tpl.lockedFromOverride ? 'Preview' : 'Edit & Preview'}
                      </button>
                    </div>
                  </div>
                );
              })}

              {filteredTemplates.length === 0 && (
                <div className="py-12 text-center text-xs text-slate-500">
                  No email templates match your current filter.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 2: AUTOMATED EMAIL DEFAULTS (CLEAN GROUPED LIST + DROPDOWNS) */}
      {subView === 'defaults' && (
        <div className="space-y-6">
          <div className="max-w-2xl">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Default Templates for Automated Emails
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              Choose which published template Jaystarbliss Studios sends automatically for sign-ups, admissions, tuition receipts, reminders, and academic reports. Only published templates matching each workflow category are selectable.
            </p>
          </div>

          <div className="space-y-6">
            {groupedSlots.map((group) => {
              const eligibleTemplates = templates.filter(
                (t) => t.categoryGroup === group.group && t.status === 'PUBLISHED'
              );
              return (
                <div key={group.group} className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                    {group.label}
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
                    {group.slots.map((slot) => {
                      const currentTemplateId = defaults[slot.eventKey] || slot.defaultTemplateId;
                      const currentTpl = templates.find((t) => t.id === currentTemplateId);
                      const isUpdating = updatingDefaultKey === slot.eventKey;

                      return (
                        <div
                          key={slot.eventKey}
                          className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-5 py-3.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-slate-900 dark:text-white">
                              {slot.label}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {slot.description}
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {slot.lockedSystemOnly ? (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-400">
                                <Lock className="w-3.5 h-3.5" />
                                System Protected
                              </span>
                            ) : (
                              <>
                                <select
                                  value={currentTemplateId}
                                  disabled={isUpdating}
                                  onChange={(e) => void handleUpdateDefault(slot.eventKey, e.target.value)}
                                  className="w-full md:w-64 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-600/20 disabled:opacity-60"
                                >
                                  {eligibleTemplates.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.name}
                                      {opt.isSystem ? '' : ' (Custom)'}
                                    </option>
                                  ))}
                                </select>
                                {isUpdating ? (
                                  <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0" />
                                ) : currentTpl ? (
                                  <button
                                    type="button"
                                    onClick={() => openEditor(currentTpl)}
                                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
                                  >
                                    Preview
                                  </button>
                                ) : null}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
