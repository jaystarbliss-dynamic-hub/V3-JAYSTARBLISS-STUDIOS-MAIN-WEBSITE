import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
  type DecorationSet,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { tags } from '@lezer/highlight';
import { VSCODE_PALETTES, type CodeSurfaceLanguage } from './themes';
import type { CodeSurfaceDiagnostic, CodeSurfaceHandle } from './CodeSurface';

function buildCodeMirrorTheme(isDark: boolean): Extension {
  const palette = isDark ? VSCODE_PALETTES.dark : VSCODE_PALETTES.light;

  const editorUiTheme = EditorView.theme(
    {
      '&': {
        backgroundColor: palette.editorBg,
        color: palette.foreground,
        fontSize: '13px',
        fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
        height: '100%',
      },
      '.cm-scroller': {
        fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
        lineHeight: '1.6',
        overflow: 'auto',
      },
      '.cm-content': {
        padding: '10px 0',
        caretColor: isDark ? '#38BDF8' : '#0F172A',
      },
      '.cm-gutters': {
        backgroundColor: palette.gutterBg,
        color: palette.gutterText,
        borderRight: `1px solid ${palette.border}`,
        paddingRight: '4px',
        userSelect: 'none',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        minWidth: '2.25rem',
        padding: '0 8px 0 6px',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-activeLine': {
        backgroundColor: palette.activeLineBg,
      },
      '.cm-activeLineGutter': {
        backgroundColor: palette.activeLineBg,
        color: palette.gutterActiveText,
        fontWeight: '700',
      },
      '.cm-selectionBackground, ::selection': {
        backgroundColor: `${palette.selectionBg} !important`,
      },
      '.cm-errorLine': {
        backgroundColor: palette.errorLineBg,
        textDecoration: 'underline wavy #F14C4C',
      },
    },
    { dark: isDark }
  );

  const highlightStyle = HighlightStyle.define([
    { tag: tags.keyword, color: palette.tokens.keyword, fontWeight: '600' },
    { tag: tags.controlKeyword, color: palette.tokens.control, fontWeight: '600' },
    { tag: tags.operatorKeyword, color: palette.tokens.keyword, fontWeight: '600' },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      color: palette.tokens.function,
      fontWeight: '600',
    },
    { tag: tags.string, color: palette.tokens.string },
    { tag: tags.number, color: palette.tokens.number },
    { tag: [tags.bool, tags.null], color: palette.tokens.keyword },
    { tag: tags.comment, color: palette.tokens.comment, fontStyle: 'italic' },
    { tag: tags.propertyName, color: palette.tokens.property },
    { tag: tags.variableName, color: palette.tokens.property },
    { tag: [tags.className, tags.typeName], color: palette.tokens.type },
    { tag: tags.operator, color: palette.tokens.operator },
    { tag: [tags.punctuation, tags.bracket], color: palette.tokens.punct },
  ]);

  return [editorUiTheme, syntaxHighlighting(highlightStyle)];
}

function resolveLanguageExtension(language: CodeSurfaceLanguage): Extension {
  switch (language) {
    case 'json':
      return json();
    case 'javascript':
      return javascript({ jsx: true, typescript: true });
    case 'html':
      return html();
    case 'css':
      return css();
    case 'python-lab':
    case 'python':
    default:
      return python();
  }
}

const setErrorLinesEffect = StateEffect.define<number[]>();

const errorLineDecoration = Decoration.line({ attributes: { class: 'cm-errorLine' } });

const errorLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setErrorLinesEffect)) {
        const builder = new RangeSetBuilder<Decoration>();
        const uniqueSorted = Array.from(new Set(eff.value)).sort((a, b) => a - b);
        for (const ln of uniqueSorted) {
          if (ln >= 1 && ln <= tr.state.doc.lines) {
            const lineInfo = tr.state.doc.line(ln);
            builder.add(lineInfo.from, lineInfo.from, errorLineDecoration);
          }
        }
        next = builder.finish();
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

interface CodeMirrorMobileEditorProps {
  value: string;
  language: CodeSurfaceLanguage;
  isDark: boolean;
  readOnly?: boolean;
  showLineNumbers?: boolean;
  wordWrap?: boolean;
  placeholder?: string;
  diagnostics?: CodeSurfaceDiagnostic[];
  onChange?: (next: string) => void;
  onRun?: () => void;
}

const CodeMirrorMobileEditor = forwardRef<CodeSurfaceHandle, CodeMirrorMobileEditorProps>(
  (
    {
      value,
      language,
      isDark,
      readOnly = false,
      showLineNumbers = true,
      wordWrap = true,
      placeholder,
      diagnostics = [],
      onChange,
      onRun,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const themeCompartmentRef = useRef(new Compartment());
    const langCompartmentRef = useRef(new Compartment());
    const readOnlyCompartmentRef = useRef(new Compartment());
    const gutterCompartmentRef = useRef(new Compartment());
    const wrapCompartmentRef = useRef(new Compartment());

    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onRunRef = useRef(onRun);
    onRunRef.current = onRun;
    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;
    const suppressUpdateRef = useRef(false);

    useImperativeHandle(ref, () => ({
      focus: () => {
        viewRef.current?.focus();
      },
      insertSnippet: (snippet: string) => {
        const view = viewRef.current;
        if (!view || readOnlyRef.current) return;
        const sel = view.state.selection.main;
        const line = view.state.doc.lineAt(sel.from);
        const beforeCursor = line.text.slice(0, sel.from - line.from);
        const indentMatch = /^(\s*)/.exec(line.text);
        const baseIndent = indentMatch ? indentMatch[1] : '';
        const formatted = snippet.includes('...')
          ? snippet.replace(' ... ', `\n${baseIndent}  `)
          : snippet;
        const prefix =
          beforeCursor.trim().length > 0 ? `\n${baseIndent}` : beforeCursor.length === 0 ? baseIndent : '';
        const insertText = `${prefix}${formatted}\n`;

        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: insertText },
          selection: { anchor: sel.from + insertText.length },
        });
        view.focus();
      },
    }));

    useEffect(() => {
      const container = hostRef.current;
      if (!container) return;

      const state = EditorState.create({
        doc: value,
        extensions: [
          history(),
          indentUnit.of('  '),
          indentOnInput(),
          highlightActiveLine(),
          errorLineField,
          ...(placeholder ? [cmPlaceholder(placeholder)] : []),
          gutterCompartmentRef.current.of(
            showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
          ),
          wrapCompartmentRef.current.of(wordWrap ? [EditorView.lineWrapping] : []),
          langCompartmentRef.current.of(resolveLanguageExtension(language)),
          themeCompartmentRef.current.of(buildCodeMirrorTheme(isDark)),
          readOnlyCompartmentRef.current.of(EditorState.readOnly.of(readOnly)),
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                onRunRef.current?.();
                return true;
              },
            },
            {
              key: 'Enter',
              run: (view) => {
                if (readOnlyRef.current) return false;
                const sel = view.state.selection.main;
                if (!sel.empty) return false;
                const line = view.state.doc.lineAt(sel.from);
                const textBefore = line.text.slice(0, sel.from - line.from);
                const indentMatch = /^(\s*)/.exec(line.text);
                const baseIndent = indentMatch ? indentMatch[1] : '';
                const extraIndent = textBefore.trimEnd().endsWith(':') ? '  ' : '';
                if (!baseIndent && !extraIndent) return false;
                const insertText = `\n${baseIndent}${extraIndent}`;
                view.dispatch({
                  changes: { from: sel.from, to: sel.to, insert: insertText },
                  selection: { anchor: sel.from + insertText.length },
                });
                return true;
              },
            },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !suppressUpdateRef.current) {
              onChangeRef.current?.(update.state.doc.toString());
            }
          }),
        ],
      });

      const view = new EditorView({ state, parent: container });
      viewRef.current = view;

      return () => {
        view.destroy();
        if (viewRef.current === view) viewRef.current = null;
      };
      // Mount once; theme, language & value sync reactively via compartments
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Live theme switch without resetting document or cursor
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: themeCompartmentRef.current.reconfigure(buildCodeMirrorTheme(isDark)),
      });
    }, [isDark]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: langCompartmentRef.current.reconfigure(resolveLanguageExtension(language)),
      });
    }, [language]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: readOnlyCompartmentRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
      });
    }, [readOnly]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: gutterCompartmentRef.current.reconfigure(
          showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
        ),
      });
    }, [showLineNumbers]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: wrapCompartmentRef.current.reconfigure(wordWrap ? [EditorView.lineWrapping] : []),
      });
    }, [wordWrap]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        suppressUpdateRef.current = true;
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
        suppressUpdateRef.current = false;
      }
    }, [value]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: setErrorLinesEffect.of(diagnostics.map((d) => d.lineNumber)),
      });
    }, [diagnostics, value]);

    return (
      <div
        ref={hostRef}
        className="w-full h-full min-h-[200px]"
        data-editor-engine="codemirror6"
      />
    );
  }
);

CodeMirrorMobileEditor.displayName = 'CodeMirrorMobileEditor';

export default CodeMirrorMobileEditor;
