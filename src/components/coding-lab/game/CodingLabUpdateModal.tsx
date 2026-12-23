import React, { useEffect } from 'react';
import { Rocket, Compass, Play, X, ShieldCheck } from 'lucide-react';
import type {
  CurriculumReleaseManifest,
  StudentCodingLabProgressSummary,
} from '../../../../api/_lib/coding-lab-game/types';
import { getRelevantReleaseUpdatesForStudent } from '../../../../api/_lib/coding-lab-game/curriculum';

export interface CodingLabUpdateModalProps {
  open: boolean;
  manifest: CurriculumReleaseManifest;
  progress: StudentCodingLabProgressSummary;
  isDark: boolean;
  onAction: (
    action: 'explore_updates' | 'try_updated_level' | 'continue_learning' | 'maybe_later',
    suggestedLevelId?: string
  ) => void;
}

export const CodingLabUpdateModal: React.FC<CodingLabUpdateModalProps> = ({
  open,
  manifest,
  progress,
  isDark,
  onAction,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onAction('maybe_later');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onAction]);

  if (!open) return null;

  const relevant = getRelevantReleaseUpdatesForStudent(progress, manifest);
  const completedCount = progress.completedLevelIds?.length || 0;
  const upgradedUnlockedWorlds = (progress.unlockedWorlds || [1]).filter((w) =>
    manifest.changedWorldNumbers.includes(w)
  );

  return (
    <div
      className="fixed inset-0 z-[160] flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jb-release-update-title"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onAction('maybe_later');
        }
      }}
    >
      <div
        className={`w-full max-w-xl my-auto rounded-3xl border shadow-2xl overflow-hidden ${
          isDark
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Header */}
        <div
          className={`px-6 pt-6 pb-5 border-b flex items-start justify-between gap-4 ${
            isDark
              ? 'bg-slate-950/70 border-slate-800'
              : 'bg-sky-50/75 border-slate-200/80'
          }`}
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-bold text-sky-500">
              <Rocket className="w-4 h-4" />
              <span>Coding Lab {manifest.releaseId} · New Worlds &amp; Engines</span>
            </div>
            <h2
              id="jb-release-update-title"
              className={`text-xl sm:text-2xl font-extrabold tracking-tight ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {manifest.displayName}
            </h2>
            <p className={`text-xs sm:text-sm leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {manifest.summary}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onAction('maybe_later')}
            aria-label="Close update notice"
            className={`p-2 rounded-xl transition-colors cursor-pointer ${
              isDark
                ? 'hover:bg-slate-800 text-slate-400 hover:text-white'
                : 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-900'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          {/* Progress Preservation Guarantee (Clean sky-indigo styling — zero green boxes!) */}
          <div
            className={`rounded-2xl border px-4 py-3 flex items-start gap-3 ${
              isDark
                ? 'bg-sky-950/40 border-sky-800/60 text-sky-100'
                : 'bg-sky-50/85 border-sky-200 text-slate-900'
            }`}
          >
            <ShieldCheck className="w-5 h-5 text-sky-500 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed">
              <p className="font-bold">All of your progress is 100% preserved.</p>
              <p className={isDark ? 'text-sky-200/85 mt-0.5' : 'text-slate-600 mt-0.5'}>
                Your {completedCount} completed missions, {progress.totalXp.toLocaleString()} XP, unlocked worlds, and badges remain intact. Replaying an updated level keeps your original completion record safely protected.
              </p>
            </div>
          </div>

          {/* Real Release Highlights */}
          <div className="space-y-2">
            <p className={`text-xs font-bold uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              What&apos;s New in Coding Lab {manifest.releaseId}
            </p>
            <ul className="space-y-2">
              {relevant.relevantHighlights.map((item) => (
                <li
                  key={item.id}
                  className={`text-xs sm:text-sm leading-snug flex items-start gap-2.5 ${
                    isDark ? 'text-slate-200' : 'text-slate-700'
                  }`}
                >
                  <Rocket className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-1" />
                  <span>
                    <strong className={isDark ? 'text-white' : 'text-slate-900'}>{item.title}:</strong>{' '}
                    {item.description}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {upgradedUnlockedWorlds.length > 0 && (
            <p className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Upgraded worlds already unlocked for you: World{' '}
              {upgradedUnlockedWorlds.join(', World ')}
              {relevant.completedUpdatedLevelIds.length > 0
                ? ` · ${relevant.completedUpdatedLevelIds.length} completed featured levels support Updated-Level Replay`
                : ''}
            </p>
          )}
        </div>

        {/* 4 Real Interactive Actions */}
        <div
          className={`px-6 py-4 border-t grid grid-cols-1 sm:grid-cols-2 gap-2.5 ${
            isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <button
            type="button"
            onClick={() =>
              onAction('try_updated_level', relevant.recommendedReplayLevelId || undefined)
            }
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs sm:text-sm font-extrabold transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>Try an Updated Level</span>
          </button>

          <button
            type="button"
            onClick={() => onAction('explore_updates')}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
            }`}
          >
            <Compass className="w-4 h-4 text-sky-500" />
            <span>Explore Updates</span>
          </button>

          <button
            type="button"
            onClick={() => onAction('continue_learning')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
          >
            <span>Continue Learning</span>
          </button>

          <button
            type="button"
            onClick={() => onAction('maybe_later')}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              isDark
                ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <span>Maybe Later</span>
          </button>
        </div>
      </div>
    </div>
  );
};
