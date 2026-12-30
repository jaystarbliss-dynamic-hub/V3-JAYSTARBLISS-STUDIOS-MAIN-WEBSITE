import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/editor/contrib/comment/browser/comment';
import 'monaco-editor/editor/contrib/indentation/browser/indentation';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations';
import 'monaco-editor/editor/contrib/find/browser/findController';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/languages/definitions/python/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/features/json/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker';
import {
  CODING_LAB_PYTHON_BUILTINS,
  VSCODE_PALETTES,
  type CodeSurfaceLanguage,
} from './themes';
import type { CodeSurfaceDiagnostic, CodeSurfaceHandle } from './CodeSurface';

let monacoConfigured = false;

function ensureMonacoEnvironmentAndThemes() {
  if (monacoConfigured) return;
  monacoConfigured = true;

  if (typeof self !== 'undefined' && !(self as any).MonacoEnvironment) {
    (self as any).MonacoEnvironment = {
      getWorker(_workerId: string, label: string) {
        if (label === 'json') {
          return new JsonWorker();
        }
        return new EditorWorker();
      },
    };
  }

  // Register custom Jaystarbliss Python-inspired language with accurate Coding Lab highlighting
  if (!monaco.languages.getLanguages().some((l) => l.id === 'python-lab')) {
    monaco.languages.register({ id: 'python-lab' });
    monaco.languages.setLanguageConfiguration('python-lab', {
      comments: { lineComment: '#' },
      brackets: [
        ['(', ')'],
        ['[', ']'],
        ['{', '}'],
      ],
      autoClosingPairs: [
        { open: '(', close: ')' },
        { open: '[', close: ']' },
        { open: '{', close: '}' },
        { open: '"', close: '"', notIn: ['string'] },
        { open: "'", close: "'", notIn: ['string'] },
      ],
      surroundingPairs: [
        { open: '(', close: ')' },
        { open: '[', close: ']' },
        { open: '{', close: '}' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
      onEnterRules: [
        {
          beforeText: /^\s*(?:def|for|while|if|elif|else|with|try|except|finally)\b.*:\s*(?:#.*)?$/,
          action: { indentAction: monaco.languages.IndentAction.Indent },
        },
        {
          beforeText: /:\s*(?:#.*)?$/,
          action: { indentAction: monaco.languages.IndentAction.Indent },
        },
      ],
    });

    monaco.languages.setMonarchTokensProvider('python-lab', {
      defaultToken: '',
      tokenPostfix: '.python',
      controlKeywords: [
        'for',
        'while',
        'if',
        'elif',
        'else',
        'return',
        'break',
        'continue',
        'pass',
        'try',
        'except',
        'finally',
        'with',
        'import',
        'from',
        'as',
      ],
      keywords: [
        'def',
        'class',
        'in',
        'and',
        'or',
        'not',
        'is',
        'lambda',
        'True',
        'False',
        'None',
        'true',
        'false',
      ],
      builtins: CODING_LAB_PYTHON_BUILTINS,
      tokenizer: {
        root: [
          { include: '@whitespace' },
          [/#.*$/, 'comment'],
          [/"""/, 'string', '@tripleDoubleString'],
          [/'''/, 'string', '@tripleSingleString'],
          [/"([^"\\]|\\.)*"/, 'string'],
          [/'([^'\\]|\\.)*'/, 'string'],
          [/\b\d+(\.\d+)?\b/, 'number'],
          [
            /[a-zA-Z_][a-zA-Z0-9_]*/,
            {
              cases: {
                '@controlKeywords': 'keyword.control',
                '@keywords': 'keyword',
                '@builtins': 'support.function',
                '@default': 'identifier',
              },
            },
          ],
          [/[()[\]{}.,:]/, 'delimiter'],
          [/==|!=|<=|>=|\+=|-=|[=+\-*/<>]/, 'operator'],
        ],
        whitespace: [[/[ \t\r\n]+/, 'white']],
        tripleDoubleString: [
          [/[^"\\]+/, 'string'],
          [/"""/, 'string', '@pop'],
          [/./, 'string'],
        ],
        tripleSingleString: [
          [/[^'\\]+/, 'string'],
          [/'''/, 'string', '@pop'],
          [/./, 'string'],
        ],
      },
    });
  }

  // VS Code Dark+ theme tuned for Jaystarbliss Coding Lab
  monaco.editor.defineTheme('jaystarbliss-dark-plus', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'D4D4D4', background: '1E1E1E' },
      { token: 'comment', foreground: '6A9955', fontStyle: 'italic' },
      { token: 'keyword.control', foreground: 'C586C0', fontStyle: 'bold' },
      { token: 'keyword', foreground: '569CD6', fontStyle: 'bold' },
      { token: 'support.function', foreground: 'DCDCAA' },
      { token: 'entity.name.function', foreground: 'DCDCAA' },
      { token: 'identifier', foreground: '9CDCFE' },
      { token: 'string', foreground: 'CE9178' },
      { token: 'string.key.json', foreground: '9CDCFE' },
      { token: 'string.value.json', foreground: 'CE9178' },
      { token: 'number', foreground: 'B5CEA8' },
      { token: 'number.json', foreground: 'B5CEA8' },
      { token: 'keyword.json', foreground: '569CD6' },
      { token: 'operator', foreground: 'D4D4D4' },
      { token: 'delimiter', foreground: '808080' },
      { token: 'tag', foreground: '569CD6' },
      { token: 'attribute.name', foreground: '9CDCFE' },
      { token: 'attribute.value', foreground: 'CE9178' },
    ],
    colors: {
      'editor.background': VSCODE_PALETTES.dark.editorBg,
      'editor.foreground': VSCODE_PALETTES.dark.foreground,
      'editorLineNumber.foreground': VSCODE_PALETTES.dark.gutterText,
      'editorLineNumber.activeForeground': VSCODE_PALETTES.dark.gutterActiveText,
      'editor.lineHighlightBackground': VSCODE_PALETTES.dark.activeLineBg,
      'editor.selectionBackground': VSCODE_PALETTES.dark.selectionBg,
      'editorCursor.foreground': '#AEAFAD',
      'editorIndentGuide.background1': '#2E2E2E',
      'editorIndentGuide.activeBackground1': '#4A4A4A',
      'editorGutter.background': VSCODE_PALETTES.dark.gutterBg,
    },
  });

  // VS Code Light+ theme tuned for Jaystarbliss Coding Lab
  monaco.editor.defineTheme('jaystarbliss-light-plus', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: '1E293B', background: 'FFFFFF' },
      { token: 'comment', foreground: '008000', fontStyle: 'italic' },
      { token: 'keyword.control', foreground: 'AF00DB', fontStyle: 'bold' },
      { token: 'keyword', foreground: '0000FF', fontStyle: 'bold' },
      { token: 'support.function', foreground: '795E26' },
      { token: 'entity.name.function', foreground: '795E26' },
      { token: 'identifier', foreground: '001080' },
      { token: 'string', foreground: 'A31515' },
      { token: 'string.key.json', foreground: '0451A5' },
      { token: 'string.value.json', foreground: 'A31515' },
      { token: 'number', foreground: '098658' },
      { token: 'number.json', foreground: '098658' },
      { token: 'keyword.json', foreground: '0000FF' },
      { token: 'operator', foreground: '334155' },
      { token: 'delimiter', foreground: '64748B' },
      { token: 'tag', foreground: '800000' },
      { token: 'attribute.name', foreground: 'FF0000' },
      { token: 'attribute.value', foreground: '0000FF' },
    ],
    colors: {
      'editor.background': VSCODE_PALETTES.light.editorBg,
      'editor.foreground': VSCODE_PALETTES.light.foreground,
      'editorLineNumber.foreground': VSCODE_PALETTES.light.gutterText,
      'editorLineNumber.activeForeground': VSCODE_PALETTES.light.gutterActiveText,
      'editor.lineHighlightBackground': VSCODE_PALETTES.light.activeLineBg,
      'editor.selectionBackground': VSCODE_PALETTES.light.selectionBg,
      'editorCursor.foreground': '#0F172A',
      'editorIndentGuide.background1': '#E2E8F0',
      'editorIndentGuide.activeBackground1': '#94A3B8',
      'editorGutter.background': VSCODE_PALETTES.light.gutterBg,
    },
  });
}

function mapLanguageId(language: CodeSurfaceLanguage): string {
  switch (language) {
    case 'python-lab':
      return 'python-lab';
    case 'python':
      return 'python';
    case 'json':
      return 'json';
    case 'javascript':
      return 'javascript';
    case 'html':
      return 'html';
    case 'css':
      return 'css';
    default:
      return 'python-lab';
  }
}

interface MonacoCodeEditorProps {
  value: string;
  language: CodeSurfaceLanguage;
  isDark: boolean;
  readOnly?: boolean;
  showLineNumbers?: boolean;
  wordWrap?: boolean;
  diagnostics?: CodeSurfaceDiagnostic[];
  ariaLabel?: string;
  onChange?: (next: string) => void;
  onRun?: () => void;
}

const MonacoCodeEditor = forwardRef<CodeSurfaceHandle, MonacoCodeEditorProps>(
  (
    {
      value,
      language,
      isDark,
      readOnly = false,
      showLineNumbers = true,
      wordWrap = false,
      diagnostics = [],
      ariaLabel = 'Code editor',
      onChange,
      onRun,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onRunRef = useRef(onRun);
    onRunRef.current = onRun;
    const suppressChangeRef = useRef(false);

    useImperativeHandle(ref, () => ({
      focus: () => {
        editorRef.current?.focus();
      },
      insertSnippet: (snippet: string) => {
        const ed = editorRef.current;
        if (!ed || readOnly) return;
        const model = ed.getModel();
        if (!model) return;
        const selection = ed.getSelection() || new monaco.Selection(1, 1, 1, 1);
        const lineContent = model.getLineContent(selection.startLineNumber);
        const beforeCursor = lineContent.slice(0, Math.max(0, selection.startColumn - 1));
        const indentMatch = /^(\s*)/.exec(lineContent);
        const currentIndent = indentMatch ? indentMatch[1] : '';
        const needsNewline = beforeCursor.trim().length > 0;
        const formatted = snippet.includes('...')
          ? snippet.replace(' ... ', `\n${currentIndent}  `)
          : snippet;
        const textToInsert = `${needsNewline ? `\n${currentIndent}` : beforeCursor.length === 0 ? currentIndent : ''}${formatted}\n`;

        ed.executeEdits('coding-lab-snippet', [
          {
            range: selection,
            text: textToInsert,
            forceMoveMarkers: true,
          },
        ]);
        ed.focus();
      },
    }));

    useEffect(() => {
      ensureMonacoEnvironmentAndThemes();
      const container = containerRef.current;
      if (!container) return;

      const model = monaco.editor.createModel(value, mapLanguageId(language));
      const editor = monaco.editor.create(container, {
        model,
        theme: isDark ? 'jaystarbliss-dark-plus' : 'jaystarbliss-light-plus',
        readOnly,
        automaticLayout: true,
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', ui-monospace, monospace",
        fontSize: 13,
        lineHeight: 22,
        tabSize: 2,
        insertSpaces: true,
        detectIndentation: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        lineNumbers: showLineNumbers ? 'on' : 'off',
        lineNumbersMinChars: 3,
        glyphMargin: false,
        folding: true,
        renderLineHighlight: 'line',
        bracketPairColorization: { enabled: true },
        guides: { indentation: true, bracketPairs: true },
        wordWrap: wordWrap ? 'on' : 'off',
        padding: { top: 12, bottom: 12 },
        overviewRulerLanes: 2,
        scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
        ariaLabel,
      });

      editorRef.current = editor;

      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        onRunRef.current?.();
      });

      const sub = editor.onDidChangeModelContent(() => {
        if (suppressChangeRef.current) return;
        onChangeRef.current?.(editor.getValue());
      });

      return () => {
        sub.dispose();
        editor.dispose();
        model.dispose();
        if (editorRef.current === editor) {
          editorRef.current = null;
        }
      };
      // Mount once; value, language, theme & options sync in place without losing cursor
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Switch dark/light theme in-place cleanly without destroying model or cursor position
    useEffect(() => {
      ensureMonacoEnvironmentAndThemes();
      monaco.editor.setTheme(isDark ? 'jaystarbliss-dark-plus' : 'jaystarbliss-light-plus');
    }, [isDark]);

    useEffect(() => {
      const model = editorRef.current?.getModel();
      if (model) {
        monaco.editor.setModelLanguage(model, mapLanguageId(language));
      }
    }, [language]);

    useEffect(() => {
      editorRef.current?.updateOptions({
        readOnly,
        lineNumbers: showLineNumbers ? 'on' : 'off',
        wordWrap: wordWrap ? 'on' : 'off',
      });
    }, [readOnly, showLineNumbers, wordWrap]);

    useEffect(() => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!editor || !model) return;
      if (model.getValue() !== value) {
        const prevSelections = editor.getSelections();
        suppressChangeRef.current = true;
        model.setValue(value);
        if (prevSelections && prevSelections.length > 0) {
          editor.setSelections(prevSelections);
        }
        suppressChangeRef.current = false;
      }
    }, [value]);

    // Sync inline AST / validation diagnostics as native squiggles & gutter highlights
    useEffect(() => {
      const model = editorRef.current?.getModel();
      if (!model) return;
      const lineCount = model.getLineCount();
      const markers: monaco.editor.IMarkerData[] = diagnostics.map((d) => {
        const ln = Math.min(Math.max(1, d.lineNumber || 1), lineCount);
        const maxCol = model.getLineMaxColumn(ln);
        return {
          severity:
            d.severity === 'warning'
              ? monaco.MarkerSeverity.Warning
              : monaco.MarkerSeverity.Error,
          message: d.message,
          startLineNumber: ln,
          startColumn: 1,
          endLineNumber: ln,
          endColumn: maxCol,
        };
      });
      monaco.editor.setModelMarkers(model, 'coding-lab', markers);
    }, [diagnostics, value]);

    return (
      <div
        ref={containerRef}
        className="w-full h-full min-h-[200px]"
        data-editor-engine="monaco"
      />
    );
  }
);

MonacoCodeEditor.displayName = 'MonacoCodeEditor';

export default MonacoCodeEditor;
