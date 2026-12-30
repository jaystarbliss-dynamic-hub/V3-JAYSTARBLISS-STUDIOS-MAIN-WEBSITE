import React, {
  Suspense,
  forwardRef,
  lazy,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Check, Copy } from 'lucide-react';
import { useTheme } from '../../../contexts/ThemeContext';
import {
  VSCODE_PALETTES,
  getLanguageDisplayName,
  tokenizeCodeLine,
  type CodeSurfaceLanguage,
} from './themes';

const LazyMonacoCodeEditor = lazy(() => import('./MonacoCodeEditor'));
const LazyCodeMirrorMobileEditor = lazy(() => import('./CodeMirrorMobileEditor'));

export interface CodeSurfaceDiagnostic {
  lineNumber: number;
  message: string;
  severity?: 'error' | 'warning';
}

export interface CodeSurfaceHandle {
  focus: () => void;
  insertSnippet: (snippet: string) => void;
}

export interface CodeSurfaceProps {
  value: string;
  language?: CodeSurfaceLanguage;
  mode?: 'view' | 'edit';
  isDark?: boolean;
  filename?: string;
  languageLabel?: string;
  showWindowChrome?: boolean;
  showLineNumbers?: boolean;
  showCopyButton?: boolean;
  wordWrap?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  diagnostics?: CodeSurfaceDiagnostic[];
  highlightedLines?: number[];
  minHeight?: number | string;
  maxHeight?: number | string;
  headerRight?: React.ReactNode;
  className?: string;
  ariaLabel?: string;
  onChange?: (next: string) => void;
  onRun?: () => void;
}

function useDesktopEditorMediaQuery(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia('(min-width: 768px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  return isDesktop;
}

class EditorErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export const CodeSurface = forwardRef<CodeSurfaceHandle, CodeSurfaceProps>(
  (
    {
      value,
      language = 'python-lab',
      mode = 'view',
      isDark: isDarkProp,
      filename,
      languageLabel,
      showWindowChrome = true,
      showLineNumbers = true,
      showCopyButton = true,
      wordWrap = false,
      readOnly = false,
      placeholder,
      diagnostics = [],
      highlightedLines = [],
      minHeight,
      maxHeight,
      headerRight,
      className = '',
      ariaLabel,
      onChange,
      onRun,
    },
    ref
  ) => {
    const themeCtx = useTheme();
    const isDark = typeof isDarkProp === 'boolean' ? isDarkProp : themeCtx.isDark;
    const palette = isDark ? VSCODE_PALETTES.dark : VSCODE_PALETTES.light;
    const isDesktop = useDesktopEditorMediaQuery();
    const editorRef = useRef<CodeSurfaceHandle>(null);
    const fallbackTextareaRef = useRef<HTMLTextAreaElement>(null);
    const [copied, setCopied] = useState(false);

    useImperativeHandle(ref, () => ({
      focus: () => {
        if (editorRef.current) editorRef.current.focus();
        else fallbackTextareaRef.current?.focus();
      },
      insertSnippet: (snippet: string) => {
        if (editorRef.current) {
          editorRef.current.insertSnippet(snippet);
          return;
        }
        if (fallbackTextareaRef.current && onChange) {
          const el = fallbackTextareaRef.current;
          const start = el.selectionStart ?? value.length;
          const end = el.selectionEnd ?? value.length;
          const formatted = snippet.includes('...') ? snippet.replace(' ... ', '\n  ') : snippet;
          const before = value.slice(0, start);
          const prefix = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
          const next = `${before}${prefix}${formatted}\n${value.slice(end)}`;
          onChange(next);
          el.focus();
        }
      },
    }));

    const lines = useMemo(() => {
      const split = (value || '').split('\n');
      return split.length > 0 ? split : [''];
    }, [value]);

    const errorLineSet = useMemo(
      () => new Set(diagnostics.map((d) => d.lineNumber)),
      [diagnostics]
    );
    const highlightLineSet = useMemo(() => new Set(highlightedLines), [highlightedLines]);

    const handleCopy = async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(value || '');
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        }
      } catch {
        // Ignore clipboard denial
      }
    };

    const resolvedLangLabel = languageLabel || getLanguageDisplayName(language);
    const isEditMode = mode === 'edit' && !readOnly;

    const fallbackTextarea = (
      <textarea
        ref={fallbackTextareaRef}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange?.(e.target.value)}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        placeholder={placeholder}
        aria-label={ariaLabel || 'Code editor'}
        style={{
          backgroundColor: palette.editorBg,
          color: palette.foreground,
          minHeight: minHeight ?? '220px',
        }}
        className="w-full h-full resize-none p-3 font-mono text-[13px] leading-[1.6] focus:outline-none"
      />
    );

    const loadingSkeleton = (
      <div
        style={{
          backgroundColor: palette.editorBg,
          minHeight: minHeight ?? '220px',
        }}
        className="w-full h-full p-3 space-y-2 animate-pulse"
      >
        <div
          className="h-3.5 w-44 rounded"
          style={{ backgroundColor: palette.activeLineBg }}
        />
        <div
          className="h-3.5 w-60 rounded"
          style={{ backgroundColor: palette.activeLineBg }}
        />
        <div
          className="h-3.5 w-36 rounded"
          style={{ backgroundColor: palette.activeLineBg }}
        />
      </div>
    );

    return (
      <div
        style={{
          backgroundColor: palette.editorBg,
          borderColor: palette.border,
          color: palette.foreground,
        }}
        className={`flex flex-col rounded-xl border overflow-hidden shadow-sm transition-colors ${className}`}
      >
        {showWindowChrome && (
          <div
            style={{
              backgroundColor: palette.chromeBg,
              borderColor: palette.border,
            }}
            className="flex items-center justify-between gap-3 px-3.5 py-2 border-b shrink-0"
          >
            <div className="flex items-center gap-3 min-w-0">
              {/* macOS / Carbon-inspired window traffic lights */}
              <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
                <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F56]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#FFBD2E]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#27C93F]" />
              </div>

              {filename && (
                <span
                  style={{ color: isDark ? '#E2E8F0' : '#1E293B' }}
                  className="text-xs font-mono font-semibold truncate"
                >
                  {filename}
                </span>
              )}

              <span
                style={{ color: palette.gutterText }}
                className="text-[11px] font-mono shrink-0"
              >
                {resolvedLangLabel}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {headerRight}
              {showCopyButton && (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  style={{
                    color: copied
                      ? isDark
                        ? '#4ADE80'
                        : '#15803D'
                      : isDark
                        ? '#CBD5E1'
                        : '#475569',
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  aria-label="Copy code"
                  title="Copy code without line numbers"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {isEditMode ? (
          <div
            style={{
              minHeight: minHeight ?? '220px',
              maxHeight,
            }}
            className="flex-1 min-h-0 overflow-hidden"
          >
            <EditorErrorBoundary fallback={fallbackTextarea}>
              <Suspense fallback={loadingSkeleton}>
                {isDesktop ? (
                  <LazyMonacoCodeEditor
                    ref={editorRef}
                    value={value}
                    language={language}
                    isDark={isDark}
                    readOnly={readOnly}
                    showLineNumbers={showLineNumbers}
                    wordWrap={wordWrap}
                    diagnostics={diagnostics}
                    ariaLabel={ariaLabel}
                    onChange={onChange}
                    onRun={onRun}
                  />
                ) : (
                  <LazyCodeMirrorMobileEditor
                    ref={editorRef}
                    value={value}
                    language={language}
                    isDark={isDark}
                    readOnly={readOnly}
                    showLineNumbers={showLineNumbers}
                    wordWrap={wordWrap}
                    placeholder={placeholder}
                    diagnostics={diagnostics}
                    onChange={onChange}
                    onRun={onRun}
                  />
                )}
              </Suspense>
            </EditorErrorBoundary>
          </div>
        ) : (
          <div
            style={{
              minHeight,
              maxHeight,
              backgroundColor: palette.editorBg,
            }}
            className={`overflow-auto font-mono text-[13px] leading-[1.6] py-3 ${
              wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            }`}
          >
            {lines.length === 1 && !lines[0] && placeholder ? (
              <div
                style={{ color: palette.tokens.comment }}
                className="px-4 italic"
              >
                {placeholder}
              </div>
            ) : (
              lines.map((line, idx) => {
                const ln = idx + 1;
                const isError = errorLineSet.has(ln);
                const isHighlighted = highlightLineSet.has(ln);
                const rowBg = isError
                  ? palette.errorLineBg
                  : isHighlighted
                    ? palette.activeLineBg
                    : undefined;
                const tokens = tokenizeCodeLine(line, language);

                return (
                  <div
                    key={ln}
                    style={{ backgroundColor: rowBg }}
                    className="flex items-start px-3"
                  >
                    {showLineNumbers && (
                      <span
                        aria-hidden="true"
                        style={{
                          color: isError
                            ? '#EF4444'
                            : isHighlighted
                              ? palette.gutterActiveText
                              : palette.gutterText,
                        }}
                        className="select-none w-8 pr-4 text-right shrink-0 tabular-nums"
                      >
                        {ln}
                      </span>
                    )}
                    <span className="flex-1 min-w-0">
                      {tokens.length === 0 || (tokens.length === 1 && tokens[0].text === '') ? (
                        '\u200B'
                      ) : (
                        tokens.map((tok, ti) => (
                          <span key={ti} style={{ color: palette.tokens[tok.role] }}>
                            {tok.text}
                          </span>
                        ))
                      )}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  }
);

CodeSurface.displayName = 'CodeSurface';

export default CodeSurface;
