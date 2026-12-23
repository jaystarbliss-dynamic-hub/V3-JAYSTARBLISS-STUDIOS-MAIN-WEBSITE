import React, { useMemo } from 'react';
import { Code2, BookOpen } from 'lucide-react';
import {
  BLOCK_METADATA_REGISTRY,
  generatePythonLikeCodeFromAst,
  tokenizePythonLikeLine,
} from '../../../../api/_lib/coding-lab-game/codeTranspiler';
import type { CompiledProgramAst } from '../../../../api/_lib/coding-lab-game/types';

interface CodeRevealPanelProps {
  compiledAst: CompiledProgramAst;
  conceptLabel?: string;
  patternNote?: string;
  isDark?: boolean;
}

function tokenClassName(kind: string, isDark: boolean): string {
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

export const CodeRevealPanel: React.FC<CodeRevealPanelProps> = ({
  compiledAst,
  conceptLabel,
  patternNote,
  isDark = false,
}) => {
  const generated = useMemo(
    () => generatePythonLikeCodeFromAst(compiledAst),
    [compiledAst]
  );

  const uniqueMappings = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{ blockLabel: string; codeSignature: string }> = [];
    for (const line of generated.lines) {
      if (!line.blockType || seen.has(line.blockType)) continue;
      seen.add(line.blockType);
      const meta = BLOCK_METADATA_REGISTRY[line.blockType];
      if (meta) {
        items.push({
          blockLabel: meta.label,
          codeSignature: meta.codeSignature,
        });
      }
      if (items.length >= 4) break;
    }
    return items;
  }, [generated.lines]);

  return (
    <div
      className={`flex flex-col rounded-2xl border overflow-hidden text-left ${
        isDark
          ? 'bg-slate-950/90 border-slate-800 text-slate-100'
          : 'bg-slate-50/90 border-slate-200 text-slate-900'
      }`}
    >
      {/* Clean Header */}
      <div
        className={`flex items-center justify-between gap-2 px-4 py-2.5 border-b ${
          isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Code2 className={`w-4 h-4 shrink-0 ${isDark ? 'text-sky-400' : 'text-blue-600'}`} />
          <div className="min-w-0">
            <h4 className="text-xs font-extrabold tracking-tight truncate">
              Your Blocks as Real Code
            </h4>
            {conceptLabel && (
              <p
                className={`text-[11px] truncate ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {conceptLabel}
              </p>
            )}
          </div>
        </div>
        <span
          className={`text-[10px] font-mono font-bold uppercase tracking-wider shrink-0 ${
            isDark ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          Python-style
        </span>
      </div>

      {/* Syntax-Highlighted Code Block */}
      <div
        className={`px-3 py-3 font-mono text-xs leading-6 overflow-x-auto max-h-52 overflow-y-auto ${
          isDark ? 'bg-[#091121]' : 'bg-white'
        }`}
      >
        {generated.lines.length === 0 ? (
          <div className="text-slate-400 italic"># Run a program to see its code</div>
        ) : (
          generated.lines.map((entry) => (
            <div key={entry.lineNumber} className="flex items-start gap-3">
              <span
                className={`select-none w-5 text-right shrink-0 tabular-nums ${
                  isDark ? 'text-slate-600' : 'text-slate-400'
                }`}
              >
                {entry.lineNumber}
              </span>
              <span className="whitespace-pre">
                {tokenizePythonLikeLine(entry.code).map((tok, idx) => (
                  <span key={idx} className={tokenClassName(tok.kind, isDark)}>
                    {tok.text}
                  </span>
                ))}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Block-to-Code Connection */}
      {uniqueMappings.length > 0 && (
        <div
          className={`px-4 py-2.5 border-t space-y-1.5 ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div
            className={`text-[10px] font-bold uppercase tracking-wider ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            Block → Code Pattern
          </div>
          <div className="grid grid-cols-1 gap-1">
            {uniqueMappings.map((m) => (
              <div
                key={m.codeSignature}
                className="flex items-center justify-between gap-2 text-[11px]"
              >
                <span className={isDark ? 'text-slate-300' : 'text-slate-600'}>
                  {m.blockLabel}
                </span>
                <code
                  className={`font-mono font-semibold ${
                    isDark ? 'text-sky-300' : 'text-blue-700'
                  }`}
                >
                  {m.codeSignature}
                </code>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Reinforcement Note */}
      <div
        className={`flex items-start gap-2 px-4 py-2.5 border-t text-xs ${
          isDark
            ? 'bg-sky-950/35 border-slate-800 text-sky-200'
            : 'bg-sky-50/80 border-slate-200 text-sky-900'
        }`}
      >
        <BookOpen className="w-3.5 h-3.5 shrink-0 mt-0.5 text-sky-500" />
        <p className="leading-snug">
          <strong className="font-bold">Remember this pattern.</strong>{' '}
          {patternNote ||
            'Later missions will let you read and write commands just like these.'}
        </p>
      </div>
    </div>
  );
};
