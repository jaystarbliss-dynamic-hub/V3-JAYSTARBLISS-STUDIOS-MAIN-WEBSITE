import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Quote,
  Table as TableIcon,
  PlusSquare,
  MinusSquare,
  Trash2,
  Image as ImageIcon,
  Highlighter,
  SeparatorHorizontal,
  PenTool,
  X,
  Search,
  Replace,
  Eraser,
  Columns2,
  MessageSquareQuote,
  Calendar,
  Sun,
  Moon,
  Ruler,
  ChevronUp,
  ChevronDown,
  LayoutTemplate,
  Link2,
  Unlink,
  IndentIncrease,
  IndentDecrease,
  Settings,
  AlertCircle,
} from 'lucide-react';
import type {
  PageOrientation,
  PaperMarginPreset,
  PaperSize,
} from './OfficialA4PageFrame';

export type RibbonTabId = 'home' | 'insert' | 'table' | 'layout' | 'settings';

export interface DocumentRibbonProps {
  editor: Editor | null;
  authorName?: string;
  paperTheme?: 'light' | 'dark';
  onTogglePaperTheme?: () => void;
  paperSize?: PaperSize;
  onPaperSizeChange?: (next: PaperSize) => void;
  orientation?: PageOrientation;
  onOrientationChange?: (next: PageOrientation) => void;
  marginPreset?: PaperMarginPreset;
  onMarginPresetChange?: (next: PaperMarginPreset) => void;
  showMarginGuides?: boolean;
  onToggleMarginGuides?: () => void;
  zoom?: number;
  onZoomChange?: (nextZoom: number) => void;
  onOpenTemplates?: () => void;
  activeTab?: RibbonTabId;
  onActiveTabChange?: (nextTab: RibbonTabId) => void;
  hasSettingsTab?: boolean;
  settingsAttention?: boolean;
}

const FONT_FAMILIES = [
  { label: 'Sans Serif', value: '' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Calibri', value: 'Calibri, Carlito, sans-serif' },
  { label: 'Monospace', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

const TEXT_COLORS = [
  { label: 'Dark Ink', value: '#0F172A' },
  { label: 'JDI Navy', value: '#0C2340' },
  { label: 'JDI Crimson', value: '#991B1B' },
  { label: 'Steel Blue', value: '#193B68' },
  { label: 'Muted Slate', value: '#475569' },
  { label: 'Emerald', value: '#047857' },
  { label: 'Amber', value: '#B45309' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Warm Yellow', value: '#FEF3C7' },
  { label: 'Soft Rose', value: '#FFE4E6' },
  { label: 'Ice Blue', value: '#E0F2FE' },
  { label: 'Mint Green', value: '#D1FAE5' },
];

const FONT_SIZES = [
  { label: 'Size', value: '' },
  { label: '10 pt', value: '10pt' },
  { label: '11 pt', value: '11pt' },
  { label: '12 pt', value: '12pt' },
  { label: '14 pt', value: '14pt' },
  { label: '16 pt', value: '16pt' },
  { label: '18 pt', value: '18pt' },
  { label: '20 pt', value: '20pt' },
  { label: '24 pt', value: '24pt' },
];

const LINE_HEIGHTS = [
  { label: 'Spacing', value: '' },
  { label: '1.15', value: '1.15' },
  { label: '1.4', value: '1.4' },
  { label: '1.6', value: '1.6' },
  { label: '2.0', value: '2.0' },
];

export const DocumentRibbon: React.FC<DocumentRibbonProps> = ({
  editor,
  authorName,
  paperTheme = 'light',
  onTogglePaperTheme,
  paperSize = 'A4',
  onPaperSizeChange,
  orientation = 'portrait',
  onOrientationChange,
  marginPreset = 'normal',
  onMarginPresetChange,
  showMarginGuides = false,
  onToggleMarginGuides,
  onOpenTemplates,
  activeTab: controlledActiveTab,
  onActiveTabChange,
  hasSettingsTab = false,
  settingsAttention = false,
}) => {
  const [internalActiveTab, setInternalActiveTab] = useState<RibbonTabId>('home');
  const [collapsed, setCollapsed] = useState(false);
  const [showImageDialog, setShowImageDialog] = useState(false);
  const [showLinkDialog, setShowLinkDialog] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findFeedback, setFindFeedback] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [tableRowsInput, setTableRowsInput] = useState(3);
  const [tableColsInput, setTableColsInput] = useState(3);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const popoverHostRef = useRef<HTMLDivElement | null>(null);

  const activeTab = controlledActiveTab ?? internalActiveTab;
  const setActiveTab = (next: RibbonTabId) => {
    if (onActiveTabChange) onActiveTabChange(next);
    else setInternalActiveTab(next);
  };

  // Close color/highlight popovers on outside click
  useEffect(() => {
    if (!showColorMenu && !showHighlightMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        popoverHostRef.current &&
        !popoverHostRef.current.contains(event.target as Node)
      ) {
        setShowColorMenu(false);
        setShowHighlightMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showColorMenu, showHighlightMenu]);

  if (!editor) return null;

  const isTableActive = editor.isActive('table');
  const isSettingsTab = activeTab === 'settings';
  const activeTextColor = String(editor.getAttributes('textStyle').color || '#0F172A');

  const btnClass = (active = false) =>
    `h-7 w-7 rounded-md text-xs transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer ${
      active
        ? 'bg-[#991B1B] text-white'
        : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-200/75 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white'
    }`;

  const flatActionClass = (active = false) =>
    `h-7 px-2.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer ${
      active
        ? 'bg-[#991B1B] text-white'
        : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-200/75 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white'
    }`;

  const selectClass =
    'h-7 px-2 rounded-md border border-transparent hover:border-slate-200 dark:hover:border-zinc-700 bg-transparent hover:bg-white dark:hover:bg-zinc-900 text-xs font-medium text-slate-700 dark:text-zinc-200 focus:outline-none focus:border-slate-300 dark:focus:border-zinc-600 focus:bg-white dark:focus:bg-zinc-900 cursor-pointer';

  const handleInsertImageUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = imageUrl.trim();
    if (!cleaned) return;
    if (!/^https?:\/\//i.test(cleaned) && !cleaned.startsWith('data:image/')) {
      return;
    }
    editor.chain().focus().setImage({ src: cleaned }).run();
    setImageUrl('');
    setShowImageDialog(false);
  };

  const handleImageFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > 2 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        editor.chain().focus().setImage({ src: reader.result }).run();
        setShowImageDialog(false);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const insertSignatureBlock = () => {
    const today = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    editor
      .chain()
      .focus()
      .insertContent(
        `<hr /><p><strong>${authorName || 'Authorized Representative'}</strong><br />Jaystarbliss Dynamic Institute<br />Date: ${today}</p>`
      )
      .run();
  };

  const insertDualSignatureTable = () => {
    const today = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    editor
      .chain()
      .focus()
      .insertContent(
        `<table><thead><tr><th>For Jaystarbliss Dynamic Institute</th><th>For Partner Institution / Recipient</th></tr></thead><tbody><tr><td><strong>Name:</strong> ${authorName || 'Authorized Signatory'}<br /><strong>Signature:</strong> ______________________<br /><strong>Date:</strong> ${today}</td><td><strong>Name:</strong> ______________________<br /><strong>Signature:</strong> ______________________<br /><strong>Date:</strong> ______________________</td></tr></tbody></table>`
      )
      .run();
  };

  const insertCalloutBox = () => {
    editor
      .chain()
      .focus()
      .insertContent(
        `<blockquote><p><strong>OFFICIAL NOTE / KEY HIGHLIGHT:</strong> Enter important institutional guidance, executive summary remarks, or special instructions here.</p></blockquote><p></p>`
      )
      .run();
  };

  const insertTwoColumnComparison = () => {
    editor
      .chain()
      .focus()
      .insertContent(
        `<table><thead><tr><th>Key Strengths &amp; Milestones</th><th>Action Items &amp; Next Steps</th></tr></thead><tbody><tr><td><ul><li>Enter primary observation or milestone achieved.</li><li>Add supporting evidence or project result.</li></ul></td><td><ul><li>Enter recommended follow-up action.</li><li>Specify target completion timeline.</li></ul></td></tr></tbody></table><p></p>`
      )
      .run();
  };

  const insertDateStamp = () => {
    const today = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    editor.chain().focus().insertContent(`<strong>${today}</strong> `).run();
  };

  const insertPageBreak = () => {
    editor.chain().focus().insertPageBreak().run();
  };

  const openLinkDialog = () => {
    const existingHref = String(editor.getAttributes('link')?.href || '');
    setLinkUrl(existingHref);
    setShowLinkDialog((prev) => !prev);
    setShowImageDialog(false);
  };

  const handleApplyLink = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setShowLinkDialog(false);
      return;
    }
    const normalized = /^https?:\/\/|^mailto:|^tel:/i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    editor
      .chain()
      .focus()
      .extendMarkRange('link')
      .setLink({ href: normalized, target: '_blank', rel: 'noopener noreferrer' })
      .run();
    setShowLinkDialog(false);
  };

  const handleReplaceAll = (e: React.FormEvent) => {
    e.preventDefault();
    if (!findQuery.trim()) return;
    const currentHtml = editor.getHTML();
    const plainText = editor.getText();
    const matches = plainText.split(findQuery).length - 1;
    if (matches <= 0) {
      setFindFeedback(`No matches found for "${findQuery}".`);
      return;
    }
    if (!replaceQuery) {
      setFindFeedback(`Found ${matches} match${matches === 1 ? '' : 'es'} in document.`);
      return;
    }
    const escapedFind = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const updatedHtml = currentHtml.replace(new RegExp(escapedFind, 'g'), replaceQuery);
    editor.commands.setContent(updatedHtml, { emitUpdate: true });
    setFindFeedback(`Replaced ${matches} occurrence${matches === 1 ? '' : 's'}.`);
  };

  const currentHeading = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
    ? 'h2'
    : editor.isActive('heading', { level: 3 })
    ? 'h3'
    : 'p';

  const tabs: Array<{ id: RibbonTabId; label: string; isSettings?: boolean }> = [
    { id: 'home', label: 'Home' },
    { id: 'insert', label: 'Insert' },
    { id: 'table', label: isTableActive ? 'Table · Active' : 'Table' },
    { id: 'layout', label: 'Page Layout' },
    ...(hasSettingsTab ? [{ id: 'settings' as RibbonTabId, label: 'Settings', isSettings: true }] : []),
  ];

  return (
    <div
      ref={popoverHostRef}
      className="border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] select-none shrink-0"
    >
      {/* Clean Single-Row Tab Strip */}
      <div className="px-3 sm:px-5 flex items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800/80">
        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const active = activeTab === tab.id && (!collapsed || tab.isSettings);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (!tab.isSettings) setCollapsed(false);
                }}
                className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                  active
                    ? 'border-[#991B1B] text-[#991B1B] dark:text-red-400'
                    : 'border-transparent text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.isSettings && <Settings size={13} />}
                <span>{tab.label}</span>
                {tab.isSettings && settingsAttention && (
                  <AlertCircle
                    size={13}
                    className="text-amber-600 dark:text-amber-400"
                    aria-label="Recipient setup required"
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onOpenTemplates && !isSettingsTab && (
            <button
              type="button"
              onClick={onOpenTemplates}
              className="h-7 px-2.5 rounded-md text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              title="Browse Official Document Templates"
            >
              <LayoutTemplate size={13} />
              <span className="hidden sm:inline">Templates</span>
            </button>
          )}
          {!isSettingsTab && (
            <button
              type="button"
              onClick={() => {
                setCollapsed(false);
                setShowFindBar((prev) => !prev);
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                showFindBar
                  ? 'bg-slate-200/80 dark:bg-zinc-800 text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Find & Replace"
            >
              <Search size={13} />
              <span className="hidden md:inline">Find</span>
            </button>
          )}
          {!isSettingsTab && (
            <button
              type="button"
              onClick={() => setCollapsed((prev) => !prev)}
              className="h-7 w-7 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center cursor-pointer"
              title={collapsed ? 'Show Toolbar' : 'Hide Toolbar'}
              aria-label={collapsed ? 'Show Toolbar' : 'Hide Toolbar'}
            >
              {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
          )}
        </div>
      </div>

      {/* Ordered Single-Surface Toolbar Row (hidden when Settings tab is active or collapsed) */}
      {!collapsed && !isSettingsTab && (
        <div className="px-3 sm:px-5 py-1.5 bg-slate-50/75 dark:bg-[#151519] space-y-1.5">
          {/* TAB 1: HOME — Cleanly Grouped Single-Row Word-Processor Controls */}
          {activeTab === 'home' && (
            <div className="flex flex-wrap items-center gap-0.5">
              {/* Group 1: History */}
              <button
                type="button"
                onClick={() => editor.chain().focus().undo().run()}
                disabled={!editor.can().undo()}
                className={`${btnClass()} disabled:opacity-35`}
                title="Undo (Ctrl+Z)"
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().redo().run()}
                disabled={!editor.can().redo()}
                className={`${btnClass()} disabled:opacity-35`}
                title="Redo (Ctrl+Y)"
              >
                <Redo2 size={14} />
              </button>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              {/* Group 2: Typography */}
              <select
                aria-label="Text style"
                value={currentHeading}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'p') editor.chain().focus().setParagraph().run();
                  else if (val === 'h1') editor.chain().focus().toggleHeading({ level: 1 }).run();
                  else if (val === 'h2') editor.chain().focus().toggleHeading({ level: 2 }).run();
                  else if (val === 'h3') editor.chain().focus().toggleHeading({ level: 3 }).run();
                }}
                className={selectClass}
              >
                <option value="p">Normal</option>
                <option value="h1">Heading 1</option>
                <option value="h2">Heading 2</option>
                <option value="h3">Heading 3</option>
              </select>

              <select
                aria-label="Font family"
                value={editor.getAttributes('textStyle').fontFamily || ''}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) editor.chain().focus().unsetFontFamily().run();
                  else editor.chain().focus().setFontFamily(v).run();
                }}
                className={`${selectClass} hidden sm:block max-w-[125px]`}
              >
                {FONT_FAMILIES.map((f) => (
                  <option key={f.label} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Font size"
                value={editor.getAttributes('textStyle').fontSize || ''}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) editor.chain().focus().unsetFontSize().run();
                  else editor.chain().focus().setFontSize(v).run();
                }}
                className={selectClass}
              >
                {FONT_SIZES.map((s) => (
                  <option key={s.label} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              {/* Group 3: Character Formatting */}
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleBold().run()}
                className={btnClass(editor.isActive('bold'))}
                title="Bold (Ctrl+B)"
              >
                <Bold size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleItalic().run()}
                className={btnClass(editor.isActive('italic'))}
                title="Italic (Ctrl+I)"
              >
                <Italic size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleUnderline().run()}
                className={btnClass(editor.isActive('underline'))}
                title="Underline (Ctrl+U)"
              >
                <UnderlineIcon size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleStrike().run()}
                className={btnClass(editor.isActive('strike'))}
                title="Strikethrough"
              >
                <Strikethrough size={14} />
              </button>

              {/* Compact Text Color Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowColorMenu((prev) => !prev);
                    setShowHighlightMenu(false);
                  }}
                  className="h-7 px-1.5 rounded-md text-slate-700 dark:text-zinc-200 hover:bg-slate-200/75 dark:hover:bg-zinc-800 inline-flex flex-col items-center justify-center cursor-pointer"
                  title="Text Color"
                  aria-label="Text Color"
                >
                  <span className="text-[11px] font-bold leading-none">A</span>
                  <span
                    className="w-3.5 h-1 rounded-xs mt-0.5"
                    style={{ backgroundColor: activeTextColor }}
                  />
                </button>
                {showColorMenu && (
                  <div className="absolute left-0 top-full mt-1.5 p-2 rounded-lg bg-white dark:bg-[#1A1A20] border border-slate-200 dark:border-zinc-700 shadow-lg z-40 flex items-center gap-1.5">
                    {TEXT_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => {
                          editor.chain().focus().setColor(c.value).run();
                          setShowColorMenu(false);
                        }}
                        title={c.label}
                        aria-label={`Set text color to ${c.label}`}
                        className="w-5 h-5 rounded-full border border-slate-300 dark:border-zinc-600 transition-transform hover:scale-110 cursor-pointer"
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Compact Highlight Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowHighlightMenu((prev) => !prev);
                    setShowColorMenu(false);
                  }}
                  className={btnClass(editor.isActive('highlight') || showHighlightMenu)}
                  title="Highlight Color"
                  aria-label="Highlight Color"
                >
                  <Highlighter size={14} />
                </button>
                {showHighlightMenu && (
                  <div className="absolute left-0 top-full mt-1.5 p-2 rounded-lg bg-white dark:bg-[#1A1A20] border border-slate-200 dark:border-zinc-700 shadow-lg z-40 flex items-center gap-1.5">
                    {HIGHLIGHT_COLORS.map((hc) => (
                      <button
                        key={hc.value}
                        type="button"
                        onClick={() => {
                          editor.chain().focus().toggleHighlight({ color: hc.value }).run();
                          setShowHighlightMenu(false);
                        }}
                        title={hc.label}
                        aria-label={`Highlight ${hc.label}`}
                        className="w-5 h-5 rounded-sm border border-slate-300 dark:border-zinc-600 transition-transform hover:scale-110 cursor-pointer"
                        style={{ backgroundColor: hc.value }}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        editor.chain().focus().unsetHighlight().run();
                        setShowHighlightMenu(false);
                      }}
                      title="Remove Highlight"
                      className="px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
                    >
                      None
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
                className={btnClass()}
                title="Clear Formatting"
              >
                <Eraser size={14} />
              </button>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              {/* Group 4: Alignment & Paragraph */}
              <button
                type="button"
                onClick={() => editor.chain().focus().setTextAlign('left').run()}
                className={btnClass(editor.isActive({ textAlign: 'left' }))}
                title="Align Left"
              >
                <AlignLeft size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().setTextAlign('center').run()}
                className={btnClass(editor.isActive({ textAlign: 'center' }))}
                title="Align Center"
              >
                <AlignCenter size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().setTextAlign('right').run()}
                className={btnClass(editor.isActive({ textAlign: 'right' }))}
                title="Align Right"
              >
                <AlignRight size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().setTextAlign('justify').run()}
                className={btnClass(editor.isActive({ textAlign: 'justify' }))}
                title="Justify"
              >
                <AlignJustify size={14} />
              </button>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              {/* Group 5: Lists, Indents & Line Spacing */}
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                className={btnClass(editor.isActive('bulletList'))}
                title="Bullet List"
              >
                <List size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
                className={btnClass(editor.isActive('orderedList'))}
                title="Numbered List"
              >
                <ListOrdered size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().decreaseIndent().run()}
                className={btnClass()}
                title="Decrease Indent"
              >
                <IndentDecrease size={14} />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().increaseIndent().run()}
                className={btnClass()}
                title="Increase Indent"
              >
                <IndentIncrease size={14} />
              </button>
              <select
                aria-label="Line spacing"
                value={editor.getAttributes('textStyle').lineHeight || ''}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) editor.chain().focus().unsetLineHeight().run();
                  else editor.chain().focus().setLineHeight(v).run();
                }}
                className={`${selectClass} hidden lg:block`}
              >
                {LINE_HEIGHTS.map((lh) => (
                  <option key={lh.label} value={lh.value}>
                    {lh.label}
                  </option>
                ))}
              </select>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              {/* Group 6: Essential Quick Inserts */}
              <button
                type="button"
                onClick={() => editor.chain().focus().toggleBlockquote().run()}
                className={btnClass(editor.isActive('blockquote'))}
                title="Callout / Quote"
              >
                <Quote size={14} />
              </button>
              <button
                type="button"
                onClick={openLinkDialog}
                className={btnClass(editor.isActive('link') || showLinkDialog)}
                title="Insert Link"
              >
                <Link2 size={14} />
              </button>
              <button
                type="button"
                onClick={() =>
                  editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
                }
                className={btnClass(isTableActive)}
                title="Insert 3×3 Table"
              >
                <TableIcon size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowImageDialog((prev) => !prev);
                  setShowLinkDialog(false);
                }}
                className={btnClass(showImageDialog)}
                title="Insert Image"
              >
                <ImageIcon size={14} />
              </button>
              <button
                type="button"
                onClick={insertPageBreak}
                className={btnClass()}
                title="Insert Page Break"
              >
                <SeparatorHorizontal size={14} />
              </button>
            </div>
          )}

          {/* TAB 2: INSERT — Clean Flat Grouped Blocks */}
          {activeTab === 'insert' && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
                }
                className={flatActionClass()}
              >
                <TableIcon size={14} />
                <span>3×3 Table</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowImageDialog((prev) => !prev);
                  setShowLinkDialog(false);
                }}
                className={flatActionClass(showImageDialog)}
              >
                <ImageIcon size={14} />
                <span>Image</span>
              </button>
              <button
                type="button"
                onClick={openLinkDialog}
                className={flatActionClass(editor.isActive('link') || showLinkDialog)}
              >
                <Link2 size={14} />
                <span>Link</span>
              </button>
              <button
                type="button"
                onClick={insertPageBreak}
                className={flatActionClass()}
              >
                <SeparatorHorizontal size={14} />
                <span>Page Break</span>
              </button>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              <button
                type="button"
                onClick={insertCalloutBox}
                className={flatActionClass()}
              >
                <MessageSquareQuote size={14} />
                <span>Callout Note</span>
              </button>
              <button
                type="button"
                onClick={insertTwoColumnComparison}
                className={flatActionClass()}
              >
                <Columns2 size={14} />
                <span>2-Col Summary</span>
              </button>
              <button
                type="button"
                onClick={insertSignatureBlock}
                className={flatActionClass()}
              >
                <PenTool size={14} />
                <span>Sign-Off</span>
              </button>
              <button
                type="button"
                onClick={insertDualSignatureTable}
                className={flatActionClass()}
              >
                <PenTool size={14} />
                <span>Dual Sign-Off</span>
              </button>
              <button
                type="button"
                onClick={insertDateStamp}
                className={flatActionClass()}
              >
                <Calendar size={14} />
                <span>Date</span>
              </button>
            </div>
          )}

          {/* TAB 3: TABLE */}
          {activeTab === 'table' && (
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <div className="inline-flex items-center gap-1.5 pr-1">
                <span className="text-slate-500 dark:text-zinc-400 font-medium">Size:</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={tableRowsInput}
                  onChange={(e) =>
                    setTableRowsInput(Math.max(1, Math.min(15, Number(e.target.value) || 3)))
                  }
                  className="w-11 h-7 px-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-center font-semibold tabular-nums text-slate-900 dark:text-white"
                  aria-label="Table rows"
                />
                <span className="text-slate-400">×</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={tableColsInput}
                  onChange={(e) =>
                    setTableColsInput(Math.max(1, Math.min(8, Number(e.target.value) || 3)))
                  }
                  className="w-11 h-7 px-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-center font-semibold tabular-nums text-slate-900 dark:text-white"
                  aria-label="Table columns"
                />
                <button
                  type="button"
                  onClick={() =>
                    editor
                      .chain()
                      .focus()
                      .insertTable({
                        rows: tableRowsInput,
                        cols: tableColsInput,
                        withHeaderRow: true,
                      })
                      .run()
                  }
                  className="h-7 px-2.5 rounded-md bg-[#0C2340] hover:bg-[#193B68] text-white font-semibold cursor-pointer"
                >
                  Insert
                </button>
              </div>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1.5" />

              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().addRowBefore().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                <PlusSquare size={13} /> Row Above
              </button>
              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().addRowAfter().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                <PlusSquare size={13} /> Row Below
              </button>
              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().deleteRow().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                <MinusSquare size={13} /> Delete Row
              </button>

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1" />

              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().addColumnBefore().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                <PlusSquare size={13} /> Col Left
              </button>
              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().addColumnAfter().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                <PlusSquare size={13} /> Col Right
              </button>
              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().deleteColumn().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                <MinusSquare size={13} /> Delete Col
              </button>
              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().toggleHeaderRow().run()}
                className={`${flatActionClass()} disabled:opacity-35`}
              >
                Header Row
              </button>
              <button
                type="button"
                disabled={!isTableActive}
                onClick={() => editor.chain().focus().deleteTable().run()}
                className="h-7 px-2.5 rounded-md text-xs font-semibold text-[#991B1B] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
              >
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}

          {/* TAB 4: PAGE LAYOUT */}
          {activeTab === 'layout' && (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {onPaperSizeChange && (
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500 dark:text-zinc-400 font-medium">Paper</span>
                  <div className="inline-flex p-0.5 rounded-md bg-slate-200/70 dark:bg-zinc-800">
                    {(['A4', 'LETTER'] as PaperSize[]).map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => onPaperSizeChange(size)}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                          paperSize === size
                            ? 'bg-white dark:bg-zinc-950 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {size === 'A4' ? 'A4' : 'US Letter'}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {onOrientationChange && (
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500 dark:text-zinc-400 font-medium">Orientation</span>
                  <div className="inline-flex p-0.5 rounded-md bg-slate-200/70 dark:bg-zinc-800">
                    {(['portrait', 'landscape'] as PageOrientation[]).map((orient) => (
                      <button
                        key={orient}
                        type="button"
                        onClick={() => onOrientationChange(orient)}
                        className={`px-2.5 py-1 rounded text-xs font-semibold capitalize transition-colors cursor-pointer ${
                          orientation === orient
                            ? 'bg-white dark:bg-zinc-950 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {orient}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {onMarginPresetChange && (
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500 dark:text-zinc-400 font-medium">Margins</span>
                  <div className="inline-flex p-0.5 rounded-md bg-slate-200/70 dark:bg-zinc-800">
                    {(['narrow', 'normal', 'wide'] as PaperMarginPreset[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onMarginPresetChange(preset)}
                        className={`px-2.5 py-1 rounded text-xs font-semibold capitalize transition-colors cursor-pointer ${
                          marginPreset === preset
                            ? 'bg-white dark:bg-zinc-950 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <span className="w-px h-4 bg-slate-200 dark:bg-zinc-700" />

              {onToggleMarginGuides && (
                <button
                  type="button"
                  onClick={onToggleMarginGuides}
                  className={flatActionClass(showMarginGuides)}
                >
                  <Ruler size={13} />
                  <span>Margin Guides</span>
                </button>
              )}

              {onTogglePaperTheme && (
                <button
                  type="button"
                  onClick={onTogglePaperTheme}
                  className={flatActionClass(paperTheme === 'dark')}
                >
                  {paperTheme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
                  <span>{paperTheme === 'dark' ? 'White Paper' : 'Dark Sheet'}</span>
                </button>
              )}
            </div>
          )}

          {/* Contextual Table Row when inside a table on Home tab */}
          {activeTab === 'home' && isTableActive && (
            <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-slate-200/70 dark:border-zinc-800 text-xs">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mr-1">
                Table:
              </span>
              <button
                type="button"
                onClick={() => editor.chain().focus().addRowAfter().run()}
                className={flatActionClass()}
              >
                <PlusSquare size={12} /> Row
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteRow().run()}
                className={flatActionClass()}
              >
                <MinusSquare size={12} /> Row
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
                className={flatActionClass()}
              >
                <PlusSquare size={12} /> Col
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteColumn().run()}
                className={flatActionClass()}
              >
                <MinusSquare size={12} /> Col
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteTable().run()}
                className="h-7 px-2 rounded-md text-xs font-semibold text-[#991B1B] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1 ml-auto cursor-pointer"
              >
                <Trash2 size={12} /> Delete Table
              </button>
            </div>
          )}

          {/* Inline Find & Replace Bar */}
          {showFindBar && (
            <form
              onSubmit={handleReplaceAll}
              className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-200/70 dark:border-zinc-800 text-xs"
            >
              <div className="relative flex-1 min-w-[160px] max-w-xs">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={findQuery}
                  onChange={(e) => {
                    setFindQuery(e.target.value);
                    setFindFeedback('');
                  }}
                  placeholder="Find text..."
                  className="w-full pl-8 pr-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>
              <div className="relative flex-1 min-w-[160px] max-w-xs">
                <Replace size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={replaceQuery}
                  onChange={(e) => {
                    setReplaceQuery(e.target.value);
                    setFindFeedback('');
                  }}
                  placeholder="Replace with..."
                  className="w-full pl-8 pr-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
                />
              </div>
              <button
                type="submit"
                className="h-7 px-3 rounded-md bg-[#0C2340] hover:bg-[#193B68] text-white font-semibold cursor-pointer"
              >
                {replaceQuery ? 'Replace All' : 'Find'}
              </button>
              {findFeedback && (
                <span className="text-xs font-medium text-[#991B1B] dark:text-red-400">
                  {findFeedback}
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowFindBar(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 ml-auto cursor-pointer"
              >
                <X size={14} />
              </button>
            </form>
          )}

          {/* Inline Image Inserter */}
          {showImageDialog && (
            <form
              onSubmit={handleInsertImageUrl}
              className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-200/70 dark:border-zinc-800"
            >
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Paste image URL (https://...)"
                className="flex-1 min-w-[200px] max-w-md px-3 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
              />
              <button
                type="submit"
                className="h-7 px-3 rounded-md bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] cursor-pointer"
              >
                Insert URL
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-3 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Upload Image (≤2MB)
              </button>
              <button
                type="button"
                onClick={() => setShowImageDialog(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 ml-auto cursor-pointer"
              >
                <X size={14} />
              </button>
            </form>
          )}

          {/* Inline Hyperlink Inserter */}
          {showLinkDialog && (
            <form
              onSubmit={handleApplyLink}
              className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-200/70 dark:border-zinc-800"
            >
              <Link2 size={14} className="text-[#0C2340] dark:text-sky-400 shrink-0" />
              <input
                type="text"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://example.com or mailto:parent@example.com"
                className="flex-1 min-w-[200px] max-w-md px-3 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#991B1B]"
              />
              <button
                type="submit"
                className="h-7 px-3 rounded-md bg-[#0C2340] text-white text-xs font-semibold hover:bg-[#193B68] cursor-pointer"
              >
                Apply Link
              </button>
              {editor.isActive('link') && (
                <button
                  type="button"
                  onClick={() => {
                    editor.chain().focus().extendMarkRange('link').unsetLink().run();
                    setLinkUrl('');
                    setShowLinkDialog(false);
                  }}
                  className="h-7 px-2.5 rounded-md text-[#991B1B] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Unlink size={12} />
                  <span>Remove</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowLinkDialog(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 ml-auto cursor-pointer"
              >
                <X size={14} />
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};

export default DocumentRibbon;
