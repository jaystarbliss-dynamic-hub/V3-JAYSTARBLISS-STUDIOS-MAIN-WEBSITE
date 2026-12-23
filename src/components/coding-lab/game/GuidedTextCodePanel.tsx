import React, { useMemo, useRef } from 'react';
import { Code2, RotateCcw, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  BLOCK_METADATA_REGISTRY,
  parsePythonLikeCodeToAst,
  tokenizePythonLikeLine,
  type TextSyntaxError,
} from '../../../../api/_lib/coding-lab-game/codeTranspiler';
import type {
  CodingLabBlockType,
  ProgrammingMode,
  TextChallengeConfig,
} from '../../../../api/_lib/coding-lab-game/types';

interface GuidedTextCodePanelProps {
  levelId: string;
  programmingMode: ProgrammingMode;
  allowedBlocks: CodingLabBlockType[];
  maxBlocks: number;
  usedBlocks: number;
  code: string;
  textConfig?: TextChallengeConfig;
  isDark?: boolean;
  readOnly?: boolean;
  onChange: (nextCode: string) => void;
  onRun?: () => void;
}

function getTokenClass(kind: string, isDark: boolean): string {
  switch (kind) {
    case 'keyword':
      return isDark ? 'text-amber-300 font-bold' : 'text-amber-700 font-bold';
    case 'fn':
      return isDark ? 'text-sky-300 font-semibold' : 'text-blue-700 font-semibold';
    case 'number':
      return isDark ? 'text-emerald-300' : 'text-emerald-700';
    case 'string':
      return isDark ? 'text-rose-300' : 'text-rose-700';
    case 'operator':
      return isDark ? 'text-violet-300 font-bold' : 'text-violet-700 font-bold';
    case 'comment':
      return isDark ? 'text-slate-500 italic' : 'text-slate-400 italic';
    case 'punct':
      return isDark ? 'text-slate-400' : 'text-slate-500';
    default:
      return isDark ? 'text-slate-100' : 'text-slate-800';
  }
}

export const GuidedTextCodePanel: React.FC<GuidedTextCodePanelProps> = ({
  programmingMode,
  allowedBlocks,
  maxBlocks,
  usedBlocks,
  code,
  textConfig,
  isDark = false,
  readOnly = false,
  onChange,
  onRun,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const parseCheck = useMemo(
    () => parsePythonLikeCodeToAst(code, allowedBlocks),
    [code, allowedBlocks]
  );

  const helperCommands = useMemo(() => {
    if (textConfig?.helperCommands && textConfig.helperCommands.length > 0) {
      return textConfig.helperCommands;
    }
    return Array.from(
      new Set(
        allowedBlocks
          .map((bt) => BLOCK_METADATA_REGISTRY[bt]?.codeSignature)
          .filter((sig): sig is string => Boolean(sig))
      )
    ).slice(0, 8);
  }, [textConfig, allowedBlocks]);

  const lines = useMemo(() => {
    const split = code.split('\n');
    return split.length > 0 ? split : [''];
  }, [code]);

  const errorLineSet = useMemo(() => {
    const s = new Set<number>();
    for (const err of parseCheck.errors) s.add(err.lineNumber);
    return s;
  }, [parseCheck.errors]);

  const handleScrollSync = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleInsertCommand = (cmd: string) => {
    if (readOnly) return;
    const el = textareaRef.current;
    const insertion = cmd.includes('...') ? cmd.replace(' ... ', '\n  ') : cmd;
    if (!el) {
      const sep = code.endsWith('\n') || code.length === 0 ? '' : '\n';
      onChange(`${code}${sep}${insertion}\n`);
      return;
    }
    const start = el.selectionStart ?? code.length;
    const end = el.selectionEnd ?? code.length;
    const before = code.slice(0, start);
    const after = code.slice(end);
    const needsLeadingNewline = before.length > 0 && !before.endsWith('\n') && !before.endsWith(' ');
    const prefix = needsLeadingNewline ? '\n' : '';
    const next = `${before}${prefix}${insertion}\n${after}`;
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const nextPos = start + prefix.length + insertion.length + 1;
      el.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return;
    const el = e.currentTarget;

    // Ctrl/Cmd + Enter runs the program immediately
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && onRun) {
      e.preventDefault();
      onRun();
      return;
    }

    // Tab inserts 2 spaces cleanly
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${code.slice(0, start)}  ${code.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        el.setSelectionRange(start + 2, start + 2);
      });
      return;
    }

    // Enter preserves indentation and adds 2 spaces after ':'
    if (e.key === 'Enter') {
      const start = el.selectionStart;
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const currentLine = code.slice(lineStart, start);
      const indentMatch = /^(\s*)/.exec(currentLine);
      const baseIndent = indentMatch ? indentMatch[1] : '';
      const extra = currentLine.trimEnd().endsWith(':') ? '  ' : '';
      if (baseIndent || extra) {
        e.preventDefault();
        const end = el.selectionEnd;
        const insert = `\n${baseIndent}${extra}`;
        const next = `${code.slice(0, start)}${insert}${code.slice(end)}`;
        onChange(next);
        requestAnimationFrame(() => {
          const pos = start + insert.length;
          el.setSelectionRange(pos, pos);
        });
      }
    }
  };

  const handleResetStarter = () => {
    if (readOnly) return;
    onChange(textConfig?.starterCode || '# Write your commands below\n');
  };

  const overBudget = usedBlocks > maxBlocks;
  const modeLabel =
    programmingMode === 'text_challenge'
      ? 'Text Code Challenge'
      : programmingMode === 'text_transfer'
        ? 'Code Transfer'
        : 'Guided Text Coding';

  const firstError: TextSyntaxError | undefined = parseCheck.errors[0];
  const hasDisallowed = parseCheck.ast.disallowedBlocks.length > 0;

  return (
    <div
      className={`flex flex-col h-full min-h-[340px] sm:min-h-[360px] rounded-2xl border shadow-xs overflow-hidden transition-colors ${
        isDark ? 'border-slate-800 bg-[#0B1324]' : 'border-sky-200/90 bg-white'
      }`}
    >
      {/* Header Bar */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-2 border-b ${
          isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-sky-50/80 border-sky-100'
        }`}
      >
        <div
          className={`flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-extrabold min-w-0 ${
            isDark ? 'text-slate-100' : 'text-slate-800'
          }`}
        >
          <Code2 className={`w-4 h-4 shrink-0 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
          <span className="truncate">{modeLabel}</span>
          <span
            className={`ml-0.5 text-[11px] font-bold tabular-nums shrink-0 ${
              overBudget
                ? isDark
                  ? 'text-rose-400'
                  : 'text-rose-600'
                : isDark
                  ? 'text-sky-300'
                  : 'text-sky-700'
            }`}
          >
            · {usedBlocks}/{maxBlocks} cmds
          </span>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={handleResetStarter}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
              isDark ? 'text-sky-300 hover:bg-slate-800' : 'text-sky-700 hover:bg-sky-100'
            }`}
            title="Reset starter code"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Prompt & Pattern Guidance */}
      {textConfig?.prompt && (
        <div
          className={`px-3 py-2 text-xs border-b leading-relaxed ${
            isDark
              ? 'bg-slate-900/50 border-slate-800/80 text-slate-300'
              : 'bg-sky-50/40 border-sky-100 text-slate-700'
          }`}
        >
          <p className="font-semibold">{textConfig.prompt}</p>
        </div>
      )}

      {/* Command Helper Bar */}
      {!readOnly && helperCommands.length > 0 && (
        <div
          className={`px-3 py-2 border-b flex items-center gap-1.5 flex-wrap ${
            isDark ? 'bg-slate-950/60 border-slate-800/80' : 'bg-slate-50/80 border-slate-100'
          }`}
        >
          <span
            className={`text-[10px] font-bold uppercase tracking-wider mr-1 ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            Insert:
          </span>
          {helperCommands.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => handleInsertCommand(cmd)}
              className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold border transition-colors cursor-pointer ${
                isDark
                  ? 'bg-slate-900 border-slate-700 text-sky-300 hover:border-sky-500 hover:bg-slate-800'
                  : 'bg-white border-slate-200 text-blue-700 hover:border-sky-400 hover:bg-sky-50'
              }`}
            >
              {cmd}
            </button>
          ))}
        </div>
      )}

      {/* Line-Numbered Code Area */}
      <div className="relative flex-1 flex min-h-[190px] overflow-hidden">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className={`select-none overflow-hidden py-3 px-2.5 text-right font-mono text-xs leading-6 border-r shrink-0 ${
            isDark
              ? 'bg-slate-950/70 border-slate-800 text-slate-500'
              : 'bg-slate-50 border-slate-200 text-slate-400'
          }`}
          style={{ minWidth: '2.5rem' }}
        >
          {lines.map((_, idx) => {
            const ln = idx + 1;
            const isErr = errorLineSet.has(ln);
            return (
              <div
                key={ln}
                className={isErr ? 'text-rose-500 font-bold' : undefined}
              >
                {ln}
              </div>
            );
          })}
        </div>

        <textarea
          ref={textareaRef}
          value={code}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScrollSync}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label="Python-style code editor"
          placeholder="# Type commands like move_forward() or turn_right()"
          className={`flex-1 w-full h-full resize-none py-3 px-3 font-mono text-xs sm:text-[13px] leading-6 focus:outline-none ${
            isDark
              ? 'bg-[#0B1324] text-slate-100 placeholder:text-slate-600 caret-sky-400'
              : 'bg-white text-slate-900 placeholder:text-slate-400 caret-blue-600'
          }`}
        />
      </div>

      {/* Live Syntax Highlighted Readout / Error Strip */}
      <div
        className={`px-3 py-2 border-t text-xs ${
          firstError || hasDisallowed
            ? isDark
              ? 'bg-rose-950/40 border-rose-900/60 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-800'
            : isDark
              ? 'bg-slate-900/80 border-slate-800 text-slate-300'
              : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}
      >
        {firstError ? (
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <span>
              <strong className="font-bold">Line {firstError.lineNumber}:</strong>{' '}
              {firstError.message}
            </span>
          </div>
        ) : hasDisallowed ? (
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <span>
              Command{' '}
              <code className="font-mono font-bold">
                {parseCheck.ast.disallowedBlocks[0]}()
              </code>{' '}
              is not enabled for this mission. Use the commands listed above.
            </span>
          </div>
        ) : parseCheck.ast.totalBlocks > 0 ? (
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Syntax ready · {parseCheck.ast.totalBlocks} command
              {parseCheck.ast.totalBlocks === 1 ? '' : 's'} compiled
            </span>
            <span className="text-[11px] opacity-75 hidden sm:inline">
              Ctrl/Cmd + Enter to Run
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <Code2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span>
              {textConfig?.patternNote ||
                'Write one command per line, and indent 2 spaces inside loops or if statements.'}
            </span>
          </div>
        )}
      </div>

      {/* Compact Syntax-Highlighted Preview when readOnly */}
      {readOnly && lines.length > 0 && (
        <div
          className={`px-3 py-2 border-t font-mono text-[11px] max-h-28 overflow-y-auto ${
            isDark ? 'bg-slate-950/90 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          {lines.map((line, i) => (
            <div key={i} className="whitespace-pre">
              {tokenizePythonLikeLine(line).map((tok, ti) => (
                <span key={ti} className={getTokenClass(tok.kind, isDark)}>
                  {tok.text}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
