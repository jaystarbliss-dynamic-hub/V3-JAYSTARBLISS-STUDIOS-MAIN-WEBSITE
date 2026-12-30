import React, { useMemo, useRef } from 'react';
import { Code2, RotateCcw, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  BLOCK_METADATA_REGISTRY,
  parsePythonLikeCodeToAst,
  type TextSyntaxError,
} from '../../../../api/_lib/coding-lab-game/codeTranspiler';
import type {
  CodingLabBlockType,
  ProgrammingMode,
  TextChallengeConfig,
} from '../../../../api/_lib/coding-lab-game/types';
import { CodeSurface, type CodeSurfaceHandle } from '../code-surface/CodeSurface';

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
  const codeSurfaceRef = useRef<CodeSurfaceHandle>(null);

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

  const diagnostics = useMemo(
    () =>
      parseCheck.errors.map((err) => ({
        lineNumber: err.lineNumber,
        message: err.message,
        severity: 'error' as const,
      })),
    [parseCheck.errors]
  );

  const handleInsertCommand = (cmd: string) => {
    if (readOnly) return;
    if (codeSurfaceRef.current) {
      codeSurfaceRef.current.insertSnippet(cmd);
      return;
    }
    const insertion = cmd.includes('...') ? cmd.replace(' ... ', '\n  ') : cmd;
    const sep = code.endsWith('\n') || code.length === 0 ? '' : '\n';
    onChange(`${code}${sep}${insertion}\n`);
  };

  const handleResetStarter = () => {
    if (readOnly) return;
    onChange(textConfig?.starterCode || '# Write your commands below\n');
    codeSurfaceRef.current?.focus();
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
      className={`flex flex-col h-full min-h-[360px] sm:min-h-[390px] rounded-2xl border shadow-xs overflow-hidden transition-colors ${
        isDark ? 'border-slate-800 bg-[#1E1E1E]' : 'border-sky-200/90 bg-white'
      }`}
    >
      {/* Header Bar */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-2 border-b ${
          isDark ? 'bg-slate-900/95 border-slate-800' : 'bg-sky-50/80 border-sky-100'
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
              ? 'bg-slate-900/60 border-slate-800/80 text-slate-300'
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
            isDark ? 'bg-slate-950/70 border-slate-800/80' : 'bg-slate-50/80 border-slate-100'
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

      {/* VS Code-Styled Interactive Editor (Monaco on desktop, CodeMirror 6 on mobile) */}
      <CodeSurface
        ref={codeSurfaceRef}
        mode={readOnly ? 'view' : 'edit'}
        language="python-lab"
        value={code}
        isDark={isDark}
        readOnly={readOnly}
        filename="mission.py"
        languageLabel="Python-style"
        showWindowChrome
        showLineNumbers
        showCopyButton
        diagnostics={diagnostics}
        minHeight={210}
        placeholder="# Type commands like move_forward() or turn_right()"
        ariaLabel="Python-style code editor"
        className="flex-1 min-h-[210px] rounded-none border-0 shadow-none"
        onChange={onChange}
        onRun={onRun}
      />

      {/* Live Syntax Highlighted Readout / Error Strip */}
      <div
        className={`px-3 py-2 border-t text-xs ${
          firstError || hasDisallowed
            ? isDark
              ? 'bg-rose-950/50 border-rose-900/60 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-800'
            : isDark
              ? 'bg-slate-900/90 border-slate-800 text-slate-300'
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
    </div>
  );
};

