import React, { useMemo, useState } from 'react';
import { Monitor, Smartphone, FileText } from 'lucide-react';
import {
  type EmailRenderInput,
  renderJaystarblissEmailHtml,
  renderJaystarblissEmailText,
} from '../../../api/_lib/email-templates';

interface EmailPreviewFrameProps {
  input: EmailRenderInput;
  subject: string;
  senderLabel?: string;
  compact?: boolean;
}

export const EmailPreviewFrame: React.FC<EmailPreviewFrameProps> = ({
  input,
  subject,
  senderLabel = 'Jaystarbliss Studios <noreply@jaystarblissstudios.com>',
  compact = false,
}) => {
  const [viewport, setViewport] = useState<'desktop' | 'mobile' | 'text'>('desktop');

  const htmlDoc = useMemo(() => renderJaystarblissEmailHtml(input), [input]);
  const plainText = useMemo(() => renderJaystarblissEmailText(input), [input]);

  return (
    <div className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
      {/* Top Preview Toolbar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60">
        <div className="min-w-0">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Live Email Preview
          </div>
          <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
            {subject || 'Untitled Email'}
          </div>
        </div>

        <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setViewport('desktop')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              viewport === 'desktop'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Desktop</span>
          </button>
          <button
            type="button"
            onClick={() => setViewport('mobile')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              viewport === 'mobile'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mobile</span>
          </button>
          <button
            type="button"
            onClick={() => setViewport('text')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              viewport === 'text'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Text</span>
          </button>
        </div>
      </div>

      {/* Inbox Envelope Metadata */}
      <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800/80 text-xs space-y-0.5 bg-white dark:bg-slate-950">
        <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
          <span className="w-14 shrink-0 text-[11px] uppercase tracking-wider">From</span>
          <span className="text-slate-700 dark:text-slate-300 truncate">{senderLabel}</span>
        </div>
        {input.previewText && (
          <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            <span className="w-14 shrink-0 text-[11px] uppercase tracking-wider">Preview</span>
            <span className="text-slate-600 dark:text-slate-400 truncate">{input.previewText}</span>
          </div>
        )}
      </div>

      {/* Sandboxed Email Canvas */}
      <div
        className={`bg-slate-100/90 dark:bg-slate-900/90 flex justify-center overflow-auto ${
          compact ? 'p-3' : 'p-4 sm:p-5'
        }`}
      >
        {viewport === 'text' ? (
          <pre className="w-full max-w-[640px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-mono overflow-x-auto">
            {plainText}
          </pre>
        ) : (
          <div
            className={`transition-all duration-200 bg-white rounded-lg shadow-sm border border-slate-200/80 overflow-hidden ${
              viewport === 'mobile' ? 'w-[375px] max-w-full' : 'w-full max-w-[640px]'
            }`}
          >
            <iframe
              title="Jaystarbliss Email Preview"
              sandbox=""
              srcDoc={htmlDoc}
              className={`w-full border-0 bg-white block ${compact ? 'h-[520px]' : 'h-[640px]'}`}
            />
          </div>
        )}
      </div>
    </div>
  );
};
