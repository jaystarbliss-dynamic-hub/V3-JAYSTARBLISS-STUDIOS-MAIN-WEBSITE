import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Code2,
  FolderKanban,
  GitCompare,
  Play,
  Sliders,
  X,
} from 'lucide-react';
import type {
  CodingLabEngineType,
  StudentPortfolioProject,
} from '../../../../api/_lib/coding-lab-game/types';
import { comparePortfolioVersions } from '../../../services/codingLab/CodingLabPortfolioService';
import { CodeSurface } from '../code-surface/CodeSurface';

export interface StudentPortfolioPanelProps {
  projects: StudentPortfolioProject[];
  isDark: boolean;
  onOpenProject: (project: StudentPortfolioProject, mode: 'playtest' | 'edit') => void;
  onStartNewCreation: () => void;
}

const ENGINE_LABELS: Record<CodingLabEngineType, string> = {
  navigation: 'Navigation & Rescue',
  flight: 'Rocket Frontier',
  pattern: 'Pattern Planet',
  construction: "Builder's Bay",
  automation: 'Factory Automation',
  arcade: 'Arcade Studio',
  creator: 'Game Creator Studio',
};

function formatShortDate(iso?: string): string {
  if (!iso) return 'Just now';
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return 'Recently';
  }
}

export const StudentPortfolioPanel: React.FC<StudentPortfolioPanelProps> = ({
  projects,
  isDark,
  onOpenProject,
  onStartNewCreation,
}) => {
  const [comparingProject, setComparingProject] = useState<StudentPortfolioProject | null>(null);
  const [versionIndexA, setVersionIndexA] = useState<number>(0);
  const [versionIndexB, setVersionIndexB] = useState<number>(1);

  const openCompare = (project: StudentPortfolioProject) => {
    const count = project.versions.length;
    setComparingProject(project);
    setVersionIndexA(Math.max(0, count - 2));
    setVersionIndexB(Math.max(0, count - 1));
  };

  const diffSummary = useMemo(() => {
    if (!comparingProject || comparingProject.versions.length < 2) return null;
    const vA =
      comparingProject.versions[Math.min(versionIndexA, comparingProject.versions.length - 1)];
    const vB =
      comparingProject.versions[Math.min(versionIndexB, comparingProject.versions.length - 1)];
    if (!vA || !vB) return null;
    return comparePortfolioVersions(vA, vB);
  }, [comparingProject, versionIndexA, versionIndexB]);

  const cardSurface = isDark
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const headingText = isDark ? 'text-slate-50' : 'text-slate-900';
  const bodyText = isDark ? 'text-slate-300' : 'text-slate-600';
  const subtleText = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className={`text-xs font-bold uppercase tracking-wider ${isDark ? 'text-red-400' : 'text-[#B91C1C]'}`}>
            Student Project Portfolio
          </div>
          <h1 className={`text-2xl sm:text-3xl font-extrabold tracking-tight ${headingText}`}>
            My Saved Creations
          </h1>
          <p className={`text-sm ${bodyText}`}>
            Reopen your versioned Arcade games and Creator Studio builds to playtest, edit, save new versions, and compare changes side by side.
          </p>
        </div>

        <button
          type="button"
          onClick={onStartNewCreation}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Code2 className="w-4 h-4" />
          <span>Open Creator Studio</span>
        </button>
      </div>

      {projects.length === 0 ? (
        <div className={`rounded-2xl border p-8 sm:p-12 text-center space-y-4 ${cardSurface}`}>
          <div
            className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto ${
              isDark
                ? 'bg-slate-800 border-slate-700 text-sky-400'
                : 'bg-sky-50 border-sky-200 text-sky-600'
            }`}
          >
            <FolderKanban className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className={`text-lg font-extrabold ${headingText}`}>No Saved Projects Yet</h2>
            <p className={`text-sm leading-relaxed ${bodyText}`}>
              Open the free-creation Creator Studio to build your own Scratch/TurboWarp games with any blocks, sprites, and sounds, or save your World 10 capstone builds here.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartNewCreation}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Launch Creator Studio</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {projects.map((project) => {
            const latest = project.versions[project.versions.length - 1];
            const versionCount = project.versions.length;
            return (
              <div
                key={project.id}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${cardSurface}`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className={`text-xs font-bold ${isDark ? 'text-sky-400' : 'text-sky-700'}`}>
                        {ENGINE_LABELS[project.engineType] || 'Coding Lab Build'}
                        {project.templateId ? ` · ${project.templateId.replace(/_/g, ' ')}` : ''}
                      </div>
                      <h2 className={`text-base sm:text-lg font-extrabold truncate ${headingText}`}>
                        {project.title}
                      </h2>
                    </div>
                    <span
                      className={`text-xs font-extrabold tabular-nums shrink-0 ${
                        isDark ? 'text-slate-300' : 'text-slate-700'
                      }`}
                    >
                      v{project.currentVersion}
                    </span>
                  </div>

                  {project.description && (
                    <p className={`text-xs sm:text-sm leading-relaxed line-clamp-2 ${bodyText}`}>
                      {project.description}
                    </p>
                  )}

                  <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium ${subtleText}`}>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      Updated {formatShortDate(project.updatedAt)}
                    </span>
                    <span>·</span>
                    <span className="tabular-nums">
                      {versionCount} {versionCount === 1 ? 'version' : 'versions'}
                    </span>
                    <span>·</span>
                    <span className="tabular-nums">{latest?.blockCount ?? 0} blocks</span>
                    <span>·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        latest?.passedPlaytest
                          ? isDark
                            ? 'text-emerald-400'
                            : 'text-emerald-700'
                          : isDark
                            ? 'text-amber-400'
                            : 'text-amber-700'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {latest?.passedPlaytest ? 'Playtest Passed' : 'Draft Build'}
                    </span>
                  </div>

                  {latest?.note && (
                    <div
                      className={`text-xs rounded-xl border px-3 py-2 ${
                        isDark
                          ? 'bg-slate-800/70 border-slate-700 text-slate-300'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="font-bold">Latest note:</span> {latest.note}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onOpenProject(project, 'playtest')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Open &amp; Playtest</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProject(project, 'edit')}
                    className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                        : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  {versionCount >= 2 && (
                    <button
                      type="button"
                      onClick={() => openCompare(project)}
                      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                          : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800'
                      }`}
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      <span>Compare Versions</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Side-by-Side Version Comparison Modal */}
      {comparingProject && diffSummary && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/70 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="jb-compare-versions-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setComparingProject(null);
          }}
        >
          <div
            className={`w-full max-w-5xl my-auto rounded-2xl border shadow-2xl overflow-hidden ${cardSurface}`}
          >
            <div
              className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
                isDark ? 'border-slate-800 bg-slate-950/70' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="min-w-0">
                <div className={`text-xs font-bold ${isDark ? 'text-sky-400' : 'text-sky-700'}`}>
                  Version Comparison · {comparingProject.title}
                </div>
                <h3 id="jb-compare-versions-title" className={`text-base font-extrabold truncate ${headingText}`}>
                  {diffSummary.summary}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setComparingProject(null)}
                aria-label="Close version comparison"
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-200 text-slate-600'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs font-bold">
                  <span className={subtleText}>Earlier Version</span>
                  <select
                    value={versionIndexA}
                    onChange={(e) => setVersionIndexA(Number(e.target.value))}
                    className={`w-full rounded-lg border px-3 py-2 text-xs font-bold ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-100'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    {comparingProject.versions.map((v, idx) => (
                      <option key={v.version} value={idx}>
                        v{v.version} — {v.note || formatShortDate(v.savedAt)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-bold">
                  <span className={subtleText}>Newer Version</span>
                  <select
                    value={versionIndexB}
                    onChange={(e) => setVersionIndexB(Number(e.target.value))}
                    className={`w-full rounded-lg border px-3 py-2 text-xs font-bold ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-100'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    {comparingProject.versions.map((v, idx) => (
                      <option key={v.version} value={idx}>
                        v{v.version} — {v.note || formatShortDate(v.savedAt)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[diffSummary.versionA, diffSummary.versionB].map((ver, colIdx) => (
                  <div
                    key={`${ver.version}-${colIdx}`}
                    className={`rounded-xl border p-4 space-y-2.5 ${
                      isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
                      <span>Version {ver.version}</span>
                      <span
                        className={
                          ver.passedPlaytest
                            ? isDark
                              ? 'text-emerald-400'
                              : 'text-emerald-700'
                            : isDark
                              ? 'text-amber-400'
                              : 'text-amber-700'
                        }
                      >
                        {ver.passedPlaytest ? 'Playtest Passed' : 'Draft'}
                      </span>
                    </div>
                    <div className={`text-[11px] font-semibold ${subtleText}`}>
                      Saved {formatShortDate(ver.savedAt)} · {ver.blockCount} blocks ·{' '}
                      {colIdx === 0 ? diffSummary.codeLinesA : diffSummary.codeLinesB} code lines
                    </div>
                    {ver.note && (
                      <p className={`text-xs ${bodyText}`}>
                        <strong>Note:</strong> {ver.note}
                      </p>
                    )}
                    <div className="space-y-1.5">
                      <div className={`inline-flex items-center gap-1 text-[11px] font-bold ${subtleText}`}>
                        <Code2 className="w-3.5 h-3.5" />
                        <span>Code Snapshot</span>
                      </div>
                      <CodeSurface
                        mode="view"
                        language={ver.sourceCode?.trim() ? 'python-lab' : 'json'}
                        value={
                          ver.sourceCode?.trim() ||
                          JSON.stringify(ver.workspaceJson || {}, null, 2)
                        }
                        isDark={isDark}
                        filename={
                          ver.sourceCode?.trim()
                            ? `v${ver.version}.py`
                            : `v${ver.version}.workspace.json`
                        }
                        showWindowChrome
                        showLineNumbers
                        showCopyButton
                        maxHeight={240}
                        wordWrap
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
