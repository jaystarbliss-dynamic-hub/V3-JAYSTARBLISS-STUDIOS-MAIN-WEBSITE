import React, { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { buildPublicKnowledgeSnapshot } from '../../lib/aiKnowledge/snapshotBuilder';
import { buildAllStaticKnowledgeArtifacts } from '../../lib/aiKnowledge/publishArtifacts';
import type { PublicKnowledgeManifest } from '../../lib/aiKnowledge/types';

interface AdminAiKnowledgePanelProps {
  livePrograms: Array<Record<string, any>> | null;
}

export const AdminAiKnowledgePanel: React.FC<AdminAiKnowledgePanelProps> = ({
  livePrograms,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [manifest, setManifest] = useState<PublicKnowledgeManifest | null>(null);
  const [loadingManifest, setLoadingManifest] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const loadCurrentManifest = async () => {
    setLoadingManifest(true);
    try {
      const res = await fetch('/ai/manifest.json', { cache: 'no-cache' });
      if (res.ok) {
        const data = (await res.json()) as PublicKnowledgeManifest;
        setManifest(data);
      }
    } catch {
      // Manifest unavailable cleanly handled
    } finally {
      setLoadingManifest(false);
    }
  };

  useEffect(() => {
    void loadCurrentManifest();
  }, []);

  const livePublishedPrograms = useMemo(() => {
    if (!Array.isArray(livePrograms)) return [];
    return livePrograms.filter(
      (p) =>
        String(p?.status || 'PUBLISHED').toUpperCase() === 'PUBLISHED' &&
        p?.isArchived !== true
    );
  }, [livePrograms]);

  const deployedLiveCount = manifest?.reconciliation?.liveFirestoreProgramCount ?? null;
  const currentLiveCount = livePublishedPrograms.length;
  const pendingCountDiff =
    deployedLiveCount !== null && livePrograms !== null && deployedLiveCount !== currentLiveCount;

  const handleDownloadStaticBundle = async () => {
    if (!livePrograms) return;
    setExporting(true);
    setExportStatus(null);
    try {
      const rawPrograms = livePrograms.map((p) => ({
        id: String(p.id || ''),
        data: p,
      }));
      const snapshot = buildPublicKnowledgeSnapshot({ rawPrograms });
      const { files, totalBytes } = buildAllStaticKnowledgeArtifacts(snapshot);

      const zip = new JSZip();
      for (const file of files) {
        zip.file(file.relativePath, file.content);
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `jaystarbliss-static-ai-snapshot-${snapshot.version}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      setExportStatus(
        `Exported ${files.length} validated static CDN files (${(totalBytes / 1024).toFixed(
          1
        )} KB, ${snapshot.reconciliation.totalPublishedToKnowledgeBase} programmes). Drop into public/ when ready to deploy cleanly in one batch.`
      );
    } catch (err) {
      setExportStatus(
        `Export aborted by privacy/schema guard: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ShieldCheck size={18} className="text-emerald-600 shrink-0" />
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Static AI Knowledge Snapshot &amp; CDN Sync
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {manifest
                ? `Published CDN snapshot ${manifest.knowledgeVersion} (${manifest.reconciliation.totalPublishedToKnowledgeBase} total items · ${manifest.reconciliation.liveFirestoreProgramCount} Firestore courses)`
                : 'Inspect static CDN knowledge directory (/llms.txt & /ai/)'}
              {pendingCountDiff
                ? ` · Batch sync notice: ${currentLiveCount} live published programmes vs ${deployedLiveCount} in CDN snapshot`
                : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 hover:text-brand-red px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
        >
          {expanded ? 'Hide AI Sync Controls' : 'Manage Static AI Snapshot'}
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {expanded && (
        <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="font-semibold text-slate-500 dark:text-slate-400">
                Retrieval Cost Profile
              </p>
              <p className="font-bold text-slate-900 dark:text-white mt-1">
                0 Netlify Functions · 0 Runtime DB Reads
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="font-semibold text-slate-500 dark:text-slate-400">
                Live Published Courses (Admin Memory)
              </p>
              <p className="font-bold text-slate-900 dark:text-white mt-1">
                {livePrograms ? `${currentLiveCount} published programmes` : 'Loading...'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="font-semibold text-slate-500 dark:text-slate-400">
                CDN Snapshot Reconciliation
              </p>
              <p className="font-bold text-slate-900 dark:text-white mt-1">
                {manifest
                  ? `${manifest.reconciliation.totalPublishedToKnowledgeBase} indexed (${manifest.reconciliation.omittedRecords.length} omitted drafts)`
                  : 'Run npm run generate:ai-knowledge'}
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Batch edits across multiple programmes before publishing: no automatic Netlify rebuild
            runs on individual edits, preserving Netlify build minutes and keeping Firestore read
            usage minimal.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDownloadStaticBundle}
              disabled={!livePrograms || exporting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-red text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              <Download size={14} />
              {exporting ? 'Validating & Packing...' : 'Download Validated Static Snapshot (.zip)'}
            </button>

            <button
              type="button"
              onClick={() => void loadCurrentManifest()}
              disabled={loadingManifest}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-brand-red cursor-pointer"
            >
              <RefreshCw size={13} className={loadingManifest ? 'animate-spin' : ''} />
              Refresh CDN Status
            </button>

            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-bold text-brand-red hover:underline"
            >
              Inspect /llms.txt <ExternalLink size={12} />
            </a>
            <a
              href="/ai/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-bold text-brand-red hover:underline"
            >
              Open /ai/ Portal <ExternalLink size={12} />
            </a>
          </div>

          <div className="rounded-xl bg-slate-900 text-slate-200 px-3.5 py-2.5 text-xs font-mono flex items-center gap-2 overflow-x-auto">
            <Terminal size={14} className="text-emerald-400 shrink-0" />
            <span>npm run generate:ai-knowledge &amp;&amp; npm run build</span>
          </div>

          {exportStatus && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-start gap-1.5">
              <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
              <span>{exportStatus}</span>
            </p>
          )}
        </div>
      )}
    </section>
  );
};

export default AdminAiKnowledgePanel;
