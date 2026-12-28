import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle, FontSize, LineHeight } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { FontFamily } from '@tiptap/extension-font-family';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import {
  ArrowLeft,
  Eye,
  FileDown,
  History,
  Save,
  Send,
  Loader2,
  ChevronDown,
  FileText,
  Code2,
  FileType,
  Settings,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
} from 'lucide-react';
import { JDI_INSTITUTION_NAME, formatDocumentRefNo } from '../../lib/pdf/documentBranding';
import {
  DOCUMENT_CATEGORY_META,
  extractPlainTextFromHtml,
  sanitizeDocumentHtml,
  type DocumentTemplateContext,
  type DocumentVersionSnapshot,
  type OfficialDocumentCategory,
} from '../../lib/documents/documentTemplates';
import {
  exportStudioDocumentAsDocx,
  exportStudioDocumentAsHtml,
  exportStudioDocumentAsPdf,
  exportStudioDocumentAsTxt,
  type OfficialStudioExportInput,
} from '../../lib/documents/documentExporter';
import {
  LivePaginationExtension,
  ManualPageBreak,
  ParagraphIndent,
  sanitizePastedHtml,
} from '../../lib/documents/editorExtensions';
import {
  resolvePageGeometry,
  type PageLayoutConfig,
  type PageOrientation,
  type PaperMarginPreset,
  type PaperSize,
} from '../../lib/documents/paginationEngine';
import { isDocumentBodyEmpty } from '../../lib/documents/manualReportWorkflow';
import { DocumentRibbon, type RibbonTabId } from './DocumentRibbon';
import { OfficialA4PageFrame } from './OfficialA4PageFrame';
import { TemplateSelector } from './TemplateSelector';
import { FullPagePreviewModal } from './FullPagePreviewModal';
import { VersionHistoryModal } from './VersionHistoryModal';

export interface DocumentStudioProps {
  title: string;
  onTitleChange: (next: string) => void;
  contentHtml: string;
  onContentChange: (nextHtml: string) => void;
  category: OfficialDocumentCategory;
  allowedCategories?: OfficialDocumentCategory[];
  onCategoryChange?: (next: OfficialDocumentCategory) => void;
  templateContext?: DocumentTemplateContext;
  versionNumber?: number;
  versions?: DocumentVersionSnapshot[];
  statusLabel?: string;
  authorName?: string;
  recipientName?: string;
  studentName?: string;
  studentClass?: string;
  programmeName?: string;
  schoolName?: string;
  reportingPeriod?: string;
  effectiveDate?: string;
  expiryDate?: string;
  dateLabel?: string;
  documentId?: string;
  referenceNumber?: string;
  onSaveDraft?: (html: string) => Promise<void>;
  onAutosave?: (html: string) => Promise<void>;
  /** When true, strictly disables background autosaving; writes happen ONLY on explicit Save Draft / Publish clicks. */
  manualSaveOnly?: boolean;
  hasUnsavedChanges?: boolean;
  lastSavedLabel?: string;
  onBack?: () => void;
  backLabel?: string;
  onOpenSettings?: () => void;
  settingsSummaryBadge?: string;
  onPrimarySubmit?: (html: string) => Promise<void>;
  primarySubmitLabel?: string;
  primarySubmitDisabled?: boolean;
  saveDraftLabel?: string;
  isBusy?: boolean;
  compact?: boolean;
  headerSlot?: React.ReactNode;
  paperSize?: PaperSize;
  onPaperSizeChange?: (next: PaperSize) => void;
  orientation?: PageOrientation;
  onOrientationChange?: (next: PageOrientation) => void;
  marginPreset?: PaperMarginPreset;
  onMarginPresetChange?: (next: PaperMarginPreset) => void;
  showMarginGuides?: boolean;
  onToggleMarginGuides?: () => void;
  paperTheme?: 'light' | 'dark';
  onTogglePaperTheme?: () => void;
  /** Render edge-to-edge without outer card chrome (used when opening editor as a full page) */
  fullPage?: boolean;
  /** Optional inline Settings tab panel rendered cleanly inside the editor workspace */
  settingsTabContent?: React.ReactNode;
  activeRibbonTab?: RibbonTabId;
  onActiveRibbonTabChange?: (nextTab: RibbonTabId) => void;
  settingsAttention?: boolean;
}

interface PendingTemplateInsert {
  html: string;
  templateName: string;
  mappedCategory?: OfficialDocumentCategory;
}

export const DocumentStudio: React.FC<DocumentStudioProps> = ({
  title,
  onTitleChange,
  contentHtml,
  onContentChange,
  category,
  allowedCategories = ['PERFORMANCE_REPORT'],
  onCategoryChange,
  templateContext,
  versionNumber = 1,
  versions = [],
  statusLabel = 'DRAFT',
  authorName,
  recipientName,
  studentName,
  studentClass,
  programmeName,
  schoolName,
  reportingPeriod,
  effectiveDate,
  expiryDate,
  dateLabel,
  documentId,
  referenceNumber,
  onSaveDraft,
  onAutosave,
  manualSaveOnly = false,
  hasUnsavedChanges,
  lastSavedLabel,
  onBack,
  backLabel = 'Back to Reports',
  onOpenSettings,
  settingsSummaryBadge,
  onPrimarySubmit,
  primarySubmitLabel = 'Send Official Document',
  primarySubmitDisabled = false,
  saveDraftLabel = 'Save Draft',
  isBusy = false,
  compact = false,
  headerSlot,
  paperSize: controlledPaperSize,
  onPaperSizeChange,
  orientation: controlledOrientation,
  onOrientationChange,
  marginPreset: controlledMarginPreset,
  onMarginPresetChange,
  showMarginGuides: controlledMarginGuides,
  onToggleMarginGuides,
  paperTheme: controlledPaperTheme,
  onTogglePaperTheme,
  fullPage = false,
  settingsTabContent,
  activeRibbonTab: controlledRibbonTab,
  onActiveRibbonTabChange,
  settingsAttention = false,
}) => {
  const [internalRibbonTab, setInternalRibbonTab] = useState<RibbonTabId>('home');
  const [showPreview, setShowPreview] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [showTemplateSelector, setShowTemplateSelector] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<PendingTemplateInsert | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [autosaveState, setAutosaveState] = useState<'idle' | 'unsaved' | 'saving' | 'saved'>('idle');
  const [lastSavedTime, setLastSavedTime] = useState<string>('');
  const [exporting, setExporting] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const activeRibbonTab = controlledRibbonTab ?? internalRibbonTab;
  const handleActiveRibbonTabChange = (nextTab: RibbonTabId) => {
    if (onActiveRibbonTabChange) onActiveRibbonTabChange(nextTab);
    else setInternalRibbonTab(nextTab);
  };
  const hasSettingsTab = Boolean(settingsTabContent);
  const isSettingsTabActive = hasSettingsTab && activeRibbonTab === 'settings';

  useEffect(() => {
    if (!showExportMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showExportMenu]);

  // Layout settings (support both controlled via ReportSettingsDrawer and standalone internal state)
  const [internalPaperTheme, setInternalPaperTheme] = useState<'light' | 'dark'>('light');
  const [internalPaperSize, setInternalPaperSize] = useState<PaperSize>('A4');
  const [internalOrientation, setInternalOrientation] = useState<PageOrientation>('portrait');
  const [internalMarginPreset, setInternalMarginPreset] = useState<PaperMarginPreset>('normal');
  const [internalMarginGuides, setInternalMarginGuides] = useState(false);
  const [zoom, setZoom] = useState(100);

  const paperTheme = controlledPaperTheme ?? internalPaperTheme;
  const paperSize = controlledPaperSize ?? internalPaperSize;
  const orientation = controlledOrientation ?? internalOrientation;
  const marginPreset = controlledMarginPreset ?? internalMarginPreset;
  const showMarginGuides = controlledMarginGuides ?? internalMarginGuides;

  const handleSetPaperSize = (next: PaperSize) => {
    if (onPaperSizeChange) onPaperSizeChange(next);
    else setInternalPaperSize(next);
  };
  const handleSetOrientation = (next: PageOrientation) => {
    if (onOrientationChange) onOrientationChange(next);
    else setInternalOrientation(next);
  };
  const handleSetMarginPreset = (next: PaperMarginPreset) => {
    if (onMarginPresetChange) onMarginPresetChange(next);
    else setInternalMarginPreset(next);
  };
  const handleToggleMarginGuides = () => {
    if (onToggleMarginGuides) onToggleMarginGuides();
    else setInternalMarginGuides((prev) => !prev);
  };
  const handleTogglePaperTheme = () => {
    if (onTogglePaperTheme) onTogglePaperTheme();
    else setInternalPaperTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const [measuredPageCount, setMeasuredPageCount] = useState<number>(1);
  const [activePageNumber, setActivePageNumber] = useState<number>(1);

  const autosaveTimerRef = useRef<number | null>(null);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const lastExternalHtmlRef = useRef<string>(sanitizeDocumentHtml(contentHtml || ''));
  const onAutosaveRef = useRef(onAutosave);
  const onContentChangeRef = useRef(onContentChange);
  const isManualSavingRef = useRef(false);
  const manualSaveOnlyRef = useRef(manualSaveOnly);
  const isPointerSelectingRef = useRef(false);
  const layoutConfigRef = useRef<PageLayoutConfig>({
    paperSize,
    orientation,
    marginPreset,
  });

  useEffect(() => {
    onAutosaveRef.current = manualSaveOnly ? undefined : onAutosave;
    manualSaveOnlyRef.current = manualSaveOnly;
  }, [onAutosave, manualSaveOnly]);

  useEffect(() => {
    onContentChangeRef.current = onContentChange;
  }, [onContentChange]);

  useEffect(() => {
    layoutConfigRef.current = { paperSize, orientation, marginPreset };
  }, [paperSize, orientation, marginPreset]);

  // Global mouseup/pointerup listener ensures isPointerSelectingRef never stays stuck
  useEffect(() => {
    const clearSelecting = () => {
      if (isPointerSelectingRef.current) {
        isPointerSelectingRef.current = false;
      }
    };
    window.addEventListener('mouseup', clearSelecting);
    window.addEventListener('pointerup', clearSelecting);
    return () => {
      window.removeEventListener('mouseup', clearSelecting);
      window.removeEventListener('pointerup', clearSelecting);
    };
  }, []);

  const triggerLivePaginationReflow = (domEl?: HTMLElement | null) => {
    const target =
      domEl ||
      (editorContainerRef.current?.querySelector('.ProseMirror') as HTMLElement | null);
    if (target) {
      target.dispatchEvent(new CustomEvent('jdi-pagination-reflow'));
    }
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        horizontalRule: false,
        underline: false,
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: {
            class: 'text-[#0C2340] underline decoration-[#991B1B]/60 hover:text-[#991B1B]',
            rel: 'noopener noreferrer',
            target: '_blank',
          },
        },
      }),
      Underline,
      ManualPageBreak,
      TextStyle,
      FontSize,
      LineHeight,
      Color,
      FontFamily,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      ParagraphIndent,
      Table.configure({
        resizable: false,
      }),
      TableRow,
      TableHeader,
      TableCell,
      Image.configure({
        allowBase64: true,
      }),
      Placeholder.configure({
        placeholder:
          'Start typing your report here, or open Templates in the top bar...',
      }),
      LivePaginationExtension.configure({
        getLayoutConfig: () => layoutConfigRef.current,
        isPointerSelecting: () => isPointerSelectingRef.current,
        onMetricsChange: ({ totalPages, activePage }) => {
          setMeasuredPageCount((prev) => (prev === totalPages ? prev : totalPages));
          setActivePageNumber((prev) => (prev === activePage ? prev : activePage));
        },
      }),
    ],
    content: sanitizeDocumentHtml(contentHtml || ''),
    onCreate: ({ editor: ed }) => {
      triggerLivePaginationReflow(ed.view.dom as HTMLElement);
    },
    onUpdate: ({ editor: ed }) => {
      const nextHtml = sanitizeDocumentHtml(ed.getHTML());
      lastExternalHtmlRef.current = nextHtml;
      onContentChangeRef.current(nextHtml);
      setAutosaveState('unsaved');

      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }

      // STRICT MANUAL SAVE GUARD: Never schedule background autosave when manualSaveOnly is true
      if (!manualSaveOnlyRef.current && onAutosaveRef.current) {
        autosaveTimerRef.current = window.setTimeout(async () => {
          const autosaveFn = onAutosaveRef.current;
          if (!autosaveFn || manualSaveOnlyRef.current || isManualSavingRef.current) return;
          setAutosaveState('saving');
          try {
            await autosaveFn(nextHtml);
            setAutosaveState('saved');
            setLastSavedTime(
              new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            );
          } catch {
            setAutosaveState('unsaved');
          }
        }, 2200);
      }
    },
    editorProps: {
      transformPastedHTML: (html) => sanitizePastedHtml(html),
      attributes: {
        class:
          'focus:outline-none text-sm leading-relaxed text-[#0F172A] [&_h1]:text-lg [&_h1]:sm:text-xl [&_h1]:font-black [&_h1]:text-[#0C2340] [&_h1]:mb-3 [&_h2]:text-sm [&_h2]:font-extrabold [&_h2]:uppercase [&_h2]:tracking-wide [&_h2]:text-[#0C2340] [&_h2]:border-b-2 [&_h2]:border-[#0C2340]/20 [&_h2]:pb-1 [&_h2]:mt-5 [&_h2]:mb-2.5 [&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-[#991B1B] [&_h3]:mt-4 [&_h3]:mb-1.5 [&_p]:mb-2.5 [&_p]:text-[#0F172A] [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_li]:text-[#0F172A] [&_table]:w-full [&_table]:border-collapse [&_table]:my-3.5 [&_table]:text-xs [&_th]:border [&_th]:border-slate-300 [&_th]:bg-[#0C2340] [&_th]:text-white [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-bold [&_td]:border [&_td]:border-slate-300 [&_td]:px-3 [&_td]:py-2 [&_td]:text-[#0F172A] [&_blockquote]:border-l-4 [&_blockquote]:border-[#991B1B] [&_blockquote]:bg-slate-50 [&_blockquote]:px-3.5 [&_blockquote]:py-2.5 [&_blockquote]:rounded-r-lg [&_blockquote]:italic [&_blockquote]:text-[#0F172A] [&_hr]:my-5 [&_hr]:border-slate-300 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:my-3',
      },
    },
  });

  // Sync external content swaps (e.g., loading a saved draft or restoring a version)
  useEffect(() => {
    if (!editor) return;
    const sanitized = sanitizeDocumentHtml(contentHtml || '');
    if (sanitized !== lastExternalHtmlRef.current) {
      lastExternalHtmlRef.current = sanitized;
      editor.commands.setContent(sanitized, { emitUpdate: false });
      window.requestAnimationFrame(() => triggerLivePaginationReflow(editor.view.dom as HTMLElement));
    }
  }, [contentHtml, editor]);

  // Reflow live pagination when paper size, orientation, margins, zoom, images, or fonts change
  useEffect(() => {
    const containerEl = editorContainerRef.current;
    if (!containerEl) return;

    const rafId = window.requestAnimationFrame(() => triggerLivePaginationReflow());

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!isPointerSelectingRef.current) {
              triggerLivePaginationReflow();
            }
          })
        : null;
    resizeObserver?.observe(containerEl);

    const handleImageLoad = (e: Event) => {
      if ((e.target as HTMLElement)?.tagName === 'IMG') {
        triggerLivePaginationReflow();
      }
    };
    containerEl.addEventListener('load', handleImageLoad, true);

    if (typeof document !== 'undefined' && 'fonts' in document) {
      void (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready.then(() =>
        triggerLivePaginationReflow()
      );
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      containerEl.removeEventListener('load', handleImageLoad, true);
    };
  }, [editor, paperSize, orientation, marginPreset, zoom]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const meta = DOCUMENT_CATEGORY_META[category] || DOCUMENT_CATEGORY_META.PERFORMANCE_REPORT;
  const geo = useMemo(
    () => resolvePageGeometry({ paperSize, orientation, marginPreset }),
    [paperSize, orientation, marginPreset]
  );

  const refNo = useMemo(() => {
    const stored = String(referenceNumber || '').trim().toUpperCase();
    if (stored && stored.startsWith('JDI-')) return stored;
    return formatDocumentRefNo(meta.refPrefix, documentId || title || meta.shortLabel);
  }, [referenceNumber, meta.refPrefix, documentId, title, meta.shortLabel]);

  const effectiveDateDisplay = useMemo(() => {
    if (dateLabel) return dateLabel;
    return new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  }, [dateLabel]);

  const mergedTemplateContext: DocumentTemplateContext = useMemo(
    () => ({
      studentName,
      studentClass,
      programmeName,
      schoolName,
      tutorName: authorName,
      parentName: recipientName,
      recipientName,
      reportingPeriod,
      effectiveDate,
      dateLabel: effectiveDateDisplay,
      ...templateContext,
    }),
    [
      studentName,
      studentClass,
      programmeName,
      schoolName,
      authorName,
      recipientName,
      reportingPeriod,
      effectiveDate,
      effectiveDateDisplay,
      templateContext,
    ]
  );

  const currentExportPayload = (): OfficialStudioExportInput => ({
    id: documentId,
    title: title || meta.label,
    category,
    contentHtml: sanitizeDocumentHtml(editor ? editor.getHTML() : contentHtml),
    versionNumber,
    status: statusLabel,
    dateLabel: effectiveDateDisplay,
    authorName,
    recipientName,
    studentName,
    studentClass,
    programmeName,
    schoolName,
    reportingPeriod,
    effectiveDate,
    expiryDate,
    referenceNumber: refNo,
    paperSize,
    orientation,
    marginPreset,
  });

  const applyTemplateContent = (
    item: PendingTemplateInsert,
    mode: 'replace' | 'append'
  ) => {
    const cleanIncoming = sanitizeDocumentHtml(item.html || '');
    const currentHtml = sanitizeDocumentHtml(editor ? editor.getHTML() : contentHtml);
    const nextHtml =
      mode === 'append' && !isDocumentBodyEmpty(currentHtml)
        ? sanitizeDocumentHtml(`${currentHtml}<hr data-page-break="true" />${cleanIncoming}`)
        : cleanIncoming;

    lastExternalHtmlRef.current = nextHtml;
    editor?.commands.setContent(nextHtml, { emitUpdate: false });
    window.requestAnimationFrame(() => triggerLivePaginationReflow());
    onContentChange(nextHtml);
    setAutosaveState('unsaved');

    if (!title.trim() && item.templateName && item.templateName !== 'Blank Official Document') {
      onTitleChange(item.templateName);
    }
    if (
      item.mappedCategory &&
      onCategoryChange &&
      allowedCategories.includes(item.mappedCategory) &&
      item.mappedCategory !== category
    ) {
      onCategoryChange(item.mappedCategory);
    }
  };

  const handleTemplateSelectRequest = (
    html: string,
    templateName: string,
    mappedCategory?: OfficialDocumentCategory
  ) => {
    setShowTemplateSelector(false);
    const currentHtml = editor ? editor.getHTML() : contentHtml;
    // CRITICAL: Never silently overwrite existing content! Prompt user if body is non-empty.
    if (!isDocumentBodyEmpty(currentHtml)) {
      setPendingTemplate({ html, templateName, mappedCategory });
      return;
    }
    applyTemplateContent({ html, templateName, mappedCategory }, 'replace');
  };

  const handleExport = async (format: 'pdf' | 'docx' | 'html' | 'txt') => {
    setShowExportMenu(false);
    setExporting(true);
    try {
      const payload = currentExportPayload();
      if (format === 'pdf') await exportStudioDocumentAsPdf(payload);
      else if (format === 'docx') await exportStudioDocumentAsDocx(payload);
      else if (format === 'html') exportStudioDocumentAsHtml(payload);
      else exportStudioDocumentAsTxt(payload);
    } finally {
      setExporting(false);
    }
  };

  // Click on empty page background below text focuses editor smoothly without disrupting selection drags
  const handleCanvasBackgroundMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    isPointerSelectingRef.current = true;
    const target = event.target as HTMLElement | null;
    if (target && !target.closest('.ProseMirror') && editor) {
      event.preventDefault();
      editor.commands.focus('end');
    }
  };

  const { wordCount, charCount } = useMemo(() => {
    const rawHtml = editor ? editor.getHTML() : contentHtml;
    const text = extractPlainTextFromHtml(rawHtml);
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const chars = text.length;
    return { wordCount: words, charCount: chars };
  }, [editor, contentHtml]);

  const estimatedPages = Math.max(1, measuredPageCount);
  const displayDirty = hasUnsavedChanges ?? autosaveState === 'unsaved';
  const displaySavedTime = lastSavedLabel || lastSavedTime;

  const metadataItems = useMemo(() => {
    if (category === 'PERFORMANCE_REPORT') {
      return [
        {
          label: 'Learner',
          value:
            [studentName || 'Assigned Learner', studentClass].filter(Boolean).join(' • ') ||
            'Assigned Learner',
        },
        {
          label: 'Programme / Campus',
          value:
            [programmeName, schoolName].filter(Boolean).join(' — ') ||
            'Jaystarbliss Core Programme',
        },
        {
          label: 'Prepared By',
          value: authorName || 'Jaystarbliss Faculty',
        },
        {
          label: 'Date & Period',
          value: [reportingPeriod, effectiveDateDisplay].filter(Boolean).join(' • '),
        },
      ];
    }
    return [
      {
        label: 'Document Category',
        value: meta.shortLabel,
      },
      {
        label: 'Recipient / Institution',
        value: recipientName || schoolName || 'Authorized Recipient',
      },
      {
        label: 'Prepared By',
        value: authorName || JDI_INSTITUTION_NAME,
      },
      {
        label: 'Date Issued',
        value: effectiveDate || effectiveDateDisplay,
      },
    ];
  }, [
    category,
    studentName,
    studentClass,
    programmeName,
    schoolName,
    authorName,
    reportingPeriod,
    effectiveDateDisplay,
    meta.shortLabel,
    recipientName,
    effectiveDate,
  ]);

  return (
    <div
      className={
        fullPage
          ? 'flex-1 min-h-0 w-full bg-white dark:bg-[#111114] flex flex-col overflow-hidden'
          : 'rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden flex flex-col'
      }
    >
      {/* Clean Single-Row Document Header Bar */}
      <div className="px-3 sm:px-5 py-2 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          {onBack && (
            <>
              <button
                type="button"
                onClick={onBack}
                className="h-8 px-2.5 rounded-md text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors cursor-pointer"
                title={backLabel}
              >
                <ArrowLeft size={14} />
                <span className="hidden md:inline">{backLabel}</span>
              </button>
              <span className="w-px h-5 bg-slate-200 dark:bg-zinc-800 shrink-0" />
            </>
          )}

          <div className="flex-1 min-w-0 max-w-xl">
            <input
              type="text"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={`Untitled ${meta.shortLabel}`}
              className="w-full text-sm font-bold text-slate-900 dark:text-white bg-transparent border-b border-transparent hover:border-slate-300 dark:hover:border-zinc-700 focus:border-[#991B1B] focus:outline-none py-0.5 truncate"
            />
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums truncate">
              {settingsSummaryBadge && (
                <button
                  type="button"
                  onClick={() => {
                    if (hasSettingsTab) handleActiveRibbonTabChange('settings');
                    else onOpenSettings?.();
                  }}
                  className={`truncate max-w-[280px] text-left transition-colors ${
                    hasSettingsTab || onOpenSettings
                      ? 'hover:text-slate-900 dark:hover:text-white cursor-pointer'
                      : ''
                  }`}
                  title="Edit learner & recipient in Settings"
                >
                  {settingsSummaryBadge}
                </button>
              )}
              {settingsSummaryBadge && <span aria-hidden="true">·</span>}
              <span>v{versionNumber}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{statusLabel.toLowerCase()}</span>
              {autosaveState === 'saving' ? (
                <span className="text-amber-600 dark:text-amber-400 inline-flex items-center gap-1 font-medium">
                  <span aria-hidden="true">·</span>
                  <Loader2 size={10} className="animate-spin" />
                  <span>Saving</span>
                </span>
              ) : displayDirty ? (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  · Unsaved
                </span>
              ) : displaySavedTime ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  · Saved {displaySavedTime}
                </span>
              ) : null}
            </div>
          </div>

          {allowedCategories.length > 1 && onCategoryChange && (
            <select
              aria-label="Document assignment category"
              value={category}
              onChange={(e) => onCategoryChange(e.target.value as OfficialDocumentCategory)}
              className="h-7 px-2 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-xs font-semibold text-[#0C2340] dark:text-zinc-200 focus:outline-none focus:border-[#991B1B] shrink-0"
            >
              {allowedCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {DOCUMENT_CATEGORY_META[cat].shortLabel}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Ordered, Minimal Action Controls */}
        <div className="flex items-center gap-1 shrink-0">
          {!hasSettingsTab && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-8 px-2.5 rounded-md text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              title="Open Report Settings"
            >
              <Settings size={14} />
              <span className="hidden lg:inline">Settings</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowPreview(true)}
            className="h-8 px-2.5 rounded-md text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title="Full-Page Print Preview"
          >
            <Eye size={14} />
            <span className="hidden sm:inline">Preview</span>
          </button>

          {versions.length > 0 && (
            <button
              type="button"
              onClick={() => setShowVersions(true)}
              className="h-8 px-2.5 rounded-md text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap cursor-pointer"
              title="Version History"
            >
              <History size={14} />
              <span className="hidden xl:inline">History ({versions.length})</span>
            </button>
          )}

          {/* Export Dropdown */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              disabled={exporting}
              onClick={() => setShowExportMenu((prev) => !prev)}
              className="h-8 px-2.5 rounded-md text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              title="Export Document"
            >
              {exporting ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
              <span className="hidden sm:inline">Export</span>
              <ChevronDown size={12} />
            </button>
            {showExportMenu && (
              <div className="absolute right-0 mt-1.5 w-52 rounded-lg bg-white dark:bg-[#18181B] border border-slate-200 dark:border-zinc-700 shadow-lg py-1 z-40">
                <button
                  type="button"
                  onClick={() => void handleExport('pdf')}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
                >
                  <FileDown size={14} className="text-[#991B1B] dark:text-red-400" />
                  Official PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('docx')}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
                >
                  <FileText size={14} className="text-[#0C2340] dark:text-sky-400" />
                  Word Document (.docx)
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('html')}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
                >
                  <Code2 size={14} className="text-slate-500" />
                  Standalone HTML
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('txt')}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
                >
                  <FileType size={14} className="text-slate-500" />
                  Plain Text (.txt)
                </button>
              </div>
            )}
          </div>

          {(onSaveDraft || onPrimarySubmit) && (
            <span className="w-px h-5 bg-slate-200 dark:bg-zinc-800 mx-1 hidden sm:inline-block" />
          )}

          {onSaveDraft && (
            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                if (autosaveTimerRef.current) {
                  window.clearTimeout(autosaveTimerRef.current);
                  autosaveTimerRef.current = null;
                }
                isManualSavingRef.current = true;
                setAutosaveState('saving');
                try {
                  await onSaveDraft(sanitizeDocumentHtml(editor ? editor.getHTML() : contentHtml));
                  setAutosaveState('saved');
                  setLastSavedTime(
                    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  );
                } catch {
                  setAutosaveState('unsaved');
                } finally {
                  isManualSavingRef.current = false;
                }
              }}
              className="h-8 px-3 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Save size={13} />
              <span>{saveDraftLabel}</span>
            </button>
          )}

          {onPrimarySubmit && (
            <button
              type="button"
              disabled={isBusy || primarySubmitDisabled}
              onClick={() => {
                if (autosaveTimerRef.current) {
                  window.clearTimeout(autosaveTimerRef.current);
                  autosaveTimerRef.current = null;
                }
                void onPrimarySubmit(sanitizeDocumentHtml(editor ? editor.getHTML() : contentHtml));
              }}
              className="h-8 px-3.5 rounded-md bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              <span>{primarySubmitLabel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Metadata Controls Slot (preserved for AgreementsCenter compatibility) */}
      {headerSlot && (
        <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-[#0D0D10] shrink-0">
          {headerSlot}
        </div>
      )}

      {/* Ordered Tabbed Formatting Ribbon + Integrated Settings Tab */}
      <DocumentRibbon
        editor={editor}
        authorName={authorName}
        paperTheme={paperTheme}
        onTogglePaperTheme={handleTogglePaperTheme}
        paperSize={paperSize}
        onPaperSizeChange={handleSetPaperSize}
        orientation={orientation}
        onOrientationChange={handleSetOrientation}
        marginPreset={marginPreset}
        onMarginPresetChange={handleSetMarginPreset}
        showMarginGuides={showMarginGuides}
        onToggleMarginGuides={handleToggleMarginGuides}
        zoom={zoom}
        onZoomChange={setZoom}
        onOpenTemplates={() => setShowTemplateSelector(true)}
        activeTab={activeRibbonTab}
        onActiveTabChange={handleActiveRibbonTabChange}
        hasSettingsTab={hasSettingsTab}
        settingsAttention={settingsAttention}
      />

      {/* Inline Settings Tab Panel (when active) */}
      {isSettingsTabActive && settingsTabContent}

      {/* Centered Document Paper Canvas (kept mounted while Settings tab is open to preserve undo history & layout) */}
      <div
        className={
          isSettingsTabActive
            ? 'hidden'
            : `bg-[#ECEFF3] dark:bg-[#09090B] overflow-auto flex justify-center ${
                fullPage
                  ? 'flex-1 min-h-0 px-4 sm:px-8 py-6 sm:py-8'
                  : compact
                  ? 'p-3 sm:p-5 max-h-[68vh]'
                  : 'p-4 sm:p-7 min-h-[72vh]'
              }`
        }
      >
        <OfficialA4PageFrame
          institutionTitle={JDI_INSTITUTION_NAME}
          subtitleLine={`${meta.pdfSubtitle} • ${effectiveDateDisplay.toUpperCase()}`}
          refNo={refNo}
          dateLabel={effectiveDateDisplay}
          versionNumber={versionNumber}
          statusLabel={statusLabel}
          pageNumber={activePageNumber}
          totalPages={estimatedPages}
          paperTheme={paperTheme}
          paperSize={paperSize}
          orientation={orientation}
          marginPreset={marginPreset}
          showMarginGuides={showMarginGuides}
          zoom={zoom}
          metadataItems={metadataItems}
          onCanvasBackgroundMouseDown={handleCanvasBackgroundMouseDown}
        >
          <div
            ref={editorContainerRef}
            onMouseDown={() => {
              isPointerSelectingRef.current = true;
            }}
            className="select-text"
          >
            <EditorContent editor={editor} />
          </div>
        </OfficialA4PageFrame>
      </div>

      {/* Minimal Bottom Status Bar */}
      <div className="px-4 sm:px-5 py-1.5 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-zinc-400 select-none shrink-0">
        <div className="flex items-center gap-2.5 tabular-nums truncate">
          <span className="font-semibold text-slate-700 dark:text-zinc-200">
            Page {Math.min(activePageNumber, estimatedPages)} of {estimatedPages}
          </span>
          <span aria-hidden="true">·</span>
          <span>{wordCount.toLocaleString()} words</span>
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span className="hidden sm:inline">{charCount.toLocaleString()} characters</span>
          <span className="hidden md:inline" aria-hidden="true">·</span>
          <span className="hidden md:inline">{geo.dimensionLabel}</span>
        </div>

        <div className="flex items-center gap-3 tabular-nums shrink-0">
          <span className="hidden lg:inline font-mono text-[10px] text-slate-400 dark:text-zinc-500">
            {refNo}
          </span>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(75, z - 10))}
              className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              title="Zoom Out"
            >
              <ZoomOut size={12} />
            </button>
            <button
              type="button"
              onClick={() => setZoom(100)}
              className="font-semibold text-slate-700 dark:text-zinc-200 min-w-[36px] text-center hover:text-[#991B1B] cursor-pointer"
              title="Reset Zoom to 100%"
            >
              {zoom}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(140, z + 10))}
              className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              title="Zoom In"
            >
              <ZoomIn size={12} />
            </button>
          </div>
        </div>
      </div>

      {/* Template Gallery Modal */}
      <TemplateSelector
        isOpen={showTemplateSelector}
        onClose={() => setShowTemplateSelector(false)}
        templateContext={mergedTemplateContext}
        currentCategory={category}
        onSelect={handleTemplateSelectRequest}
      />

      {/* Template Overwrite Protection Confirmation Dialog */}
      {pendingTemplate && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm template insertion"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141418] border border-slate-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <AlertTriangle size={18} />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Replace existing document content?
                </h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">
                  Your document already contains text. Applying{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {pendingTemplate.templateName}
                  </strong>{' '}
                  can replace your current text or append to a new page.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setPendingTemplate(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = pendingTemplate;
                  setPendingTemplate(null);
                  applyTemplateContent(next, 'append');
                }}
                className="px-3.5 py-2 rounded-xl border border-[#0C2340] text-xs font-bold text-[#0C2340] dark:text-sky-300 dark:border-sky-700 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                Append on New Page
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = pendingTemplate;
                  setPendingTemplate(null);
                  applyTemplateContent(next, 'replace');
                }}
                className="px-3.5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold"
              >
                Replace Content
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Page Preview Modal (Exact Layout Parity) */}
      <FullPagePreviewModal
        isOpen={showPreview}
        onClose={() => setShowPreview(false)}
        documentData={currentExportPayload()}
        paperSize={paperSize}
        orientation={orientation}
        marginPreset={marginPreset}
      />

      {/* Version History Modal */}
      <VersionHistoryModal
        isOpen={showVersions}
        onClose={() => setShowVersions(false)}
        versions={versions}
        onRestoreVersion={(snap) => {
          onTitleChange(snap.title);
          const clean = sanitizeDocumentHtml(snap.contentHtml);
          lastExternalHtmlRef.current = clean;
          editor?.commands.setContent(clean, { emitUpdate: false });
          window.requestAnimationFrame(() => triggerLivePaginationReflow());
          onContentChange(clean);
          setAutosaveState('unsaved');
        }}
      />
    </div>
  );
};

export default DocumentStudio;
