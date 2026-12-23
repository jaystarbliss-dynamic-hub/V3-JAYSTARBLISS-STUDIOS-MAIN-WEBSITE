import React, { useEffect, useMemo, useRef } from 'react';
import { RotateCcw, Star, ArrowRight, Gamepad2 } from 'lucide-react';
import type {
  CodingLabLevelDefinition,
  CompiledProgramAst,
  ExecutionResult,
} from '../../../../api/_lib/coding-lab-game/types';
import {
  ARCADE_GAME_BY_ID,
  type ArcadeBonusStageDefinition,
} from '../../../../api/_lib/coding-lab-game/arcade';
import { CodeRevealPanel } from './CodeRevealPanel';
import { gameAudio } from './proceduralAudio';

export interface MissionCompletionModalProps {
  open: boolean;
  level: CodingLabLevelDefinition;
  result: ExecutionResult;
  compiledAst: CompiledProgramAst;
  isDark: boolean;
  isAdminPreview?: boolean;
  isUpdatedLevelReplay?: boolean;
  verifyingServer?: boolean;
  xpEarnedBanner?: number | null;
  serverError?: string | null;
  shouldRevealCode?: boolean;
  nextLevelLabel?: string;
  unlockedBonusStage?: ArcadeBonusStageDefinition | null;
  onPlayBonusStage?: (stage: ArcadeBonusStageDefinition) => void;
  onReplay: () => void;
  onNextLevel?: () => void;
  onClose: () => void;
}

const STAR_FLIGHT_CONFIG: Array<{
  starIndex: 1 | 2 | 3;
  keyframeName: string;
  trailKeyframeName: string;
  delayMs: number;
  flightDurationMs: number;
}> = [
  {
    starIndex: 1,
    keyframeName: 'jbStarFlyArcLeft',
    trailKeyframeName: 'jbStarTrailLeft',
    delayMs: 120,
    flightDurationMs: 520,
  },
  {
    starIndex: 2,
    keyframeName: 'jbStarFlyArcTop',
    trailKeyframeName: 'jbStarTrailTop',
    delayMs: 380,
    flightDurationMs: 520,
  },
  {
    starIndex: 3,
    keyframeName: 'jbStarFlyArcRight',
    trailKeyframeName: 'jbStarTrailRight',
    delayMs: 640,
    flightDurationMs: 520,
  },
];

export const MissionCompletionModal: React.FC<MissionCompletionModalProps> = ({
  open,
  level,
  result,
  compiledAst,
  isDark,
  isAdminPreview = false,
  isUpdatedLevelReplay = false,
  verifyingServer = false,
  xpEarnedBanner = null,
  serverError = null,
  shouldRevealCode = false,
  nextLevelLabel = 'Next Mission',
  unlockedBonusStage = null,
  onPlayBonusStage,
  onReplay,
  onNextLevel,
  onClose,
}) => {
  const primaryBtnRef = useRef<HTMLButtonElement>(null);

  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    []
  );

  // Schedule crystalline star-slot impact audio synchronized with each earned star's landing
  useEffect(() => {
    if (!open) return;

    const timers: number[] = [];
    const earnedCount = Math.max(0, Math.min(3, result.stars || 0));

    if (reducedMotion) {
      if (earnedCount > 0) {
        timers.push(
          window.setTimeout(() => {
            gameAudio.playStarImpactSparkle(earnedCount as 1 | 2 | 3);
          }, 80)
        );
      }
    } else {
      for (const cfg of STAR_FLIGHT_CONFIG) {
        if (cfg.starIndex <= earnedCount) {
          // Impact occurs at ~72% of flightDurationMs when the star strikes its slot
          const impactDelayMs = cfg.delayMs + Math.round(cfg.flightDurationMs * 0.72);
          timers.push(
            window.setTimeout(() => {
              gameAudio.playStarImpactSparkle(cfg.starIndex);
            }, impactDelayMs)
          );
        }
      }
    }

    return () => {
      for (const t of timers) {
        window.clearTimeout(t);
      }
    };
  }, [open, result.stars, reducedMotion]);

  // Accessible Escape close + initial focus management
  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      primaryBtnRef.current?.focus();
    }, 60);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isTextLevel =
    level.programmingMode === 'guided_text' ||
    level.programmingMode === 'text_transfer' ||
    level.programmingMode === 'text_challenge';

  const xpDisplay = isAdminPreview
    ? 'Preview'
    : verifyingServer
      ? '...'
      : isUpdatedLevelReplay
        ? '+0 XP (Replay)'
        : `+${xpEarnedBanner ?? level.xpReward}`;

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jb-mission-complete-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <style>{`
        @keyframes jbStarFlyArcLeft {
          0% {
            opacity: 0;
            transform: translate(-112px, -88px) scale(0.55) rotate(-52deg);
          }
          28% {
            opacity: 1;
            transform: translate(-58px, -62px) scale(1.22) rotate(-22deg);
          }
          68% {
            opacity: 1;
            transform: translate(-4px, 4px) scale(0.92) rotate(8deg);
          }
          84% {
            opacity: 1;
            transform: translate(0px, -4px) scale(1.12) rotate(-4deg);
          }
          100% {
            opacity: 1;
            transform: translate(0px, 0px) scale(1) rotate(0deg);
          }
        }
        @keyframes jbStarFlyArcTop {
          0% {
            opacity: 0;
            transform: translate(20px, -118px) scale(0.55) rotate(36deg);
          }
          30% {
            opacity: 1;
            transform: translate(-14px, -66px) scale(1.26) rotate(14deg);
          }
          68% {
            opacity: 1;
            transform: translate(0px, 5px) scale(0.9) rotate(-6deg);
          }
          84% {
            opacity: 1;
            transform: translate(0px, -4px) scale(1.14) rotate(3deg);
          }
          100% {
            opacity: 1;
            transform: translate(0px, 0px) scale(1) rotate(0deg);
          }
        }
        @keyframes jbStarFlyArcRight {
          0% {
            opacity: 0;
            transform: translate(112px, -88px) scale(0.55) rotate(52deg);
          }
          28% {
            opacity: 1;
            transform: translate(58px, -62px) scale(1.22) rotate(22deg);
          }
          68% {
            opacity: 1;
            transform: translate(4px, 4px) scale(0.92) rotate(-8deg);
          }
          84% {
            opacity: 1;
            transform: translate(0px, -4px) scale(1.12) rotate(4deg);
          }
          100% {
            opacity: 1;
            transform: translate(0px, 0px) scale(1) rotate(0deg);
          }
        }
        @keyframes jbStarTrailLeft {
          0% { opacity: 0; transform: translate(-84px, -70px) scale(0.3); }
          35% { opacity: 0.85; transform: translate(-36px, -38px) scale(1); }
          75% { opacity: 0.25; transform: translate(-6px, -6px) scale(0.5); }
          100% { opacity: 0; transform: translate(0px, 0px) scale(0.1); }
        }
        @keyframes jbStarTrailTop {
          0% { opacity: 0; transform: translate(12px, -92px) scale(0.3); }
          35% { opacity: 0.85; transform: translate(-8px, -48px) scale(1); }
          75% { opacity: 0.25; transform: translate(-2px, -10px) scale(0.5); }
          100% { opacity: 0; transform: translate(0px, 0px) scale(0.1); }
        }
        @keyframes jbStarTrailRight {
          0% { opacity: 0; transform: translate(84px, -70px) scale(0.3); }
          35% { opacity: 0.85; transform: translate(36px, -38px) scale(1); }
          75% { opacity: 0.25; transform: translate(6px, -6px) scale(0.5); }
          100% { opacity: 0; transform: translate(0px, 0px) scale(0.1); }
        }
        @keyframes jbStarImpactRing {
          0% { opacity: 0; transform: scale(0.45); }
          45% { opacity: 0.8; transform: scale(1.25); }
          100% { opacity: 0; transform: scale(1.75); }
        }
        @keyframes jbSparkBurstA {
          0% { opacity: 0; transform: translate(0, 0) scale(0.2); }
          35% { opacity: 1; transform: translate(-18px, -16px) scale(1); }
          100% { opacity: 0; transform: translate(-28px, -24px) scale(0.2); }
        }
        @keyframes jbSparkBurstB {
          0% { opacity: 0; transform: translate(0, 0) scale(0.2); }
          35% { opacity: 1; transform: translate(20px, -14px) scale(1); }
          100% { opacity: 0; transform: translate(30px, -22px) scale(0.2); }
        }
        @keyframes jbSparkBurstC {
          0% { opacity: 0; transform: translate(0, 0) scale(0.2); }
          35% { opacity: 1; transform: translate(0px, 20px) scale(0.95); }
          100% { opacity: 0; transform: translate(0px, 30px) scale(0.2); }
        }
      `}</style>

      <div
        className={`w-full ${
          shouldRevealCode ? 'max-w-3xl' : 'max-w-md'
        } my-auto rounded-3xl border shadow-2xl overflow-hidden transition-colors ${
          isDark
            ? 'bg-slate-900 border-slate-700/90 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div
          className={
            shouldRevealCode
              ? 'grid grid-cols-1 md:grid-cols-12 items-stretch'
              : 'block'
          }
        >
          {/* Main Completion Column */}
          <div
            className={`${
              shouldRevealCode ? 'md:col-span-6' : ''
            } px-6 pt-7 pb-6 flex flex-col justify-between text-center`}
          >
            <div className="space-y-5">
              {/* Clean Mission Title & Accomplishment Copy */}
              <div className="space-y-2">
                <h2
                  id="jb-mission-complete-title"
                  className={`text-xl sm:text-2xl font-extrabold tracking-tight ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {level.title}
                </h2>
                <p
                  className={`text-xs sm:text-sm leading-relaxed max-w-sm mx-auto ${
                    isDark ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  {result.feedbackMessage || 'Mission accomplished. Your program ran every step cleanly.'}
                </p>
                {result.engineTelemetry?.conceptDemonstrated && (
                  <p
                    className={`text-[11px] font-semibold ${
                      isDark ? 'text-sky-300/90' : 'text-sky-700'
                    }`}
                  >
                    Concept Demonstrated: {result.engineTelemetry.conceptDemonstrated}
                  </p>
                )}
                {isUpdatedLevelReplay && (
                  <p
                    className={`text-[11px] font-semibold ${
                      isDark ? 'text-emerald-300/90' : 'text-emerald-700'
                    }`}
                  >
                    Updated-Level Replay · Historical Completion Preserved · No Duplicate XP
                  </p>
                )}
                {isAdminPreview && (
                  <p
                    className={`text-[11px] font-semibold ${
                      isDark ? 'text-amber-300/90' : 'text-amber-700'
                    }`}
                  >
                    Admin Preview · Progress &amp; XP Not Recorded
                  </p>
                )}
              </div>

              {/* 3 Clean Subtle Star Slots with Curved Flying Entrance & Impact Bursts */}
              <div
                className="py-3 flex items-center justify-center gap-5 sm:gap-6"
                aria-label={`Earned ${result.stars} out of 3 stars`}
              >
                {STAR_FLIGHT_CONFIG.map((cfg) => {
                  const earned = cfg.starIndex <= result.stars;
                  const delaySec = cfg.delayMs / 1000;
                  const durSec = cfg.flightDurationMs / 1000;
                  const impactSec = delaySec + durSec * 0.7;

                  return (
                    <div
                      key={cfg.starIndex}
                      className={`relative w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center transition-colors ${
                        isDark
                          ? 'bg-slate-800/70 ring-1 ring-slate-700/80'
                          : 'bg-slate-100/85 ring-1 ring-slate-200/90'
                      }`}
                      title={
                        earned
                          ? `Star ${cfg.starIndex} earned`
                          : `Solve within ${level.maxBlocks} ${isTextLevel ? 'commands' : 'blocks'} to earn Star ${cfg.starIndex}`
                      }
                    >
                      {/* Subtle recessed empty star silhouette */}
                      <Star
                        className={`w-7 h-7 sm:w-8 sm:h-8 ${
                          isDark
                            ? 'text-slate-700/90 fill-slate-800/70'
                            : 'text-slate-300/90 fill-slate-200/70'
                        }`}
                      />

                      {earned && (
                        <>
                          {!reducedMotion && (
                            <>
                              {/* Subtle particle trail dots along flight path */}
                              <span
                                className="pointer-events-none absolute w-2 h-2 rounded-full bg-amber-300/90 blur-[0.5px]"
                                style={{
                                  opacity: 0,
                                  animation: `${cfg.trailKeyframeName} ${durSec * 0.82}s ease-in ${delaySec + 0.04}s forwards`,
                                }}
                              />
                              <span
                                className="pointer-events-none absolute w-1.5 h-1.5 rounded-full bg-yellow-200/90"
                                style={{
                                  opacity: 0,
                                  animation: `${cfg.trailKeyframeName} ${durSec * 0.85}s ease-in ${delaySec + 0.1}s forwards`,
                                }}
                              />

                              {/* Impact burst energy ring & crystalline sparks */}
                              <span
                                className="pointer-events-none absolute inset-0 rounded-full border-2 border-amber-400/80"
                                style={{
                                  opacity: 0,
                                  animation: `jbStarImpactRing 0.48s ease-out ${impactSec}s forwards`,
                                }}
                              />
                              <span
                                className="pointer-events-none absolute w-1.5 h-1.5 rounded-full bg-amber-300"
                                style={{
                                  opacity: 0,
                                  animation: `jbSparkBurstA 0.42s ease-out ${impactSec}s forwards`,
                                }}
                              />
                              <span
                                className="pointer-events-none absolute w-1.5 h-1.5 rounded-full bg-yellow-200"
                                style={{
                                  opacity: 0,
                                  animation: `jbSparkBurstB 0.42s ease-out ${impactSec}s forwards`,
                                }}
                              />
                              <span
                                className="pointer-events-none absolute w-1 h-1 rounded-full bg-amber-400"
                                style={{
                                  opacity: 0,
                                  animation: `jbSparkBurstC 0.4s ease-out ${impactSec}s forwards`,
                                }}
                              />
                            </>
                          )}

                          {/* Flying Golden Star */}
                          <div
                            className="absolute inset-0 flex items-center justify-center"
                            style={
                              reducedMotion
                                ? undefined
                                : {
                                    opacity: 0,
                                    animation: `${cfg.keyframeName} ${durSec}s cubic-bezier(0.22, 1.18, 0.36, 1) ${delaySec}s forwards`,
                                  }
                            }
                          >
                            <Star className="w-9 h-9 sm:w-10 sm:h-10 text-amber-400 fill-amber-400 drop-shadow-[0_4px_12px_rgba(251,191,36,0.45)]" />
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Dynamic Performance Stats */}
              <div
                className={`grid grid-cols-3 gap-2 rounded-2xl border p-3.5 text-xs ${
                  isDark
                    ? 'bg-slate-800/70 border-slate-700/80'
                    : 'bg-slate-50 border-slate-200/80'
                }`}
              >
                <div>
                  <div
                    className={`text-[11px] font-semibold ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {isTextLevel ? 'Commands' : 'Blocks'}
                  </div>
                  <div
                    className={`text-base font-extrabold tabular-nums mt-0.5 ${
                      isDark ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    {result.totalBlocks}/{level.maxBlocks}
                  </div>
                </div>
                <div>
                  <div
                    className={`text-[11px] font-semibold ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Steps
                  </div>
                  <div
                    className={`text-base font-extrabold tabular-nums mt-0.5 ${
                      isDark ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    {result.stepsExecuted}
                  </div>
                </div>
                <div>
                  <div
                    className={`text-[11px] font-semibold ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    XP Reward
                  </div>
                  <div
                    className={`text-base font-extrabold tabular-nums mt-0.5 ${
                      isAdminPreview
                        ? isDark
                          ? 'text-amber-300'
                          : 'text-amber-600'
                        : 'text-emerald-500'
                    }`}
                  >
                    {xpDisplay}
                  </div>
                </div>
              </div>

              {unlockedBonusStage && onPlayBonusStage && (
                <div
                  className={`rounded-2xl border p-3.5 text-left flex items-center justify-between gap-3 ${
                    isDark
                      ? 'bg-indigo-950/60 border-indigo-700/80'
                      : 'bg-indigo-50 border-indigo-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                      <Gamepad2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-black uppercase tracking-wider text-indigo-500">
                        {unlockedBonusStage.label} Unlocked!
                      </div>
                      <div
                        className={`text-xs sm:text-sm font-extrabold truncate ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {ARCADE_GAME_BY_ID[unlockedBonusStage.gameId]?.title}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onPlayBonusStage(unlockedBonusStage);
                    }}
                    className="shrink-0 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    Play Bonus
                  </button>
                </div>
              )}

              {serverError && (
                <div
                  className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
                    isDark
                      ? 'text-amber-200 bg-slate-800 border-slate-700'
                      : 'text-amber-900 bg-amber-50 border-amber-200'
                  }`}
                >
                  {serverError}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-center gap-2.5 pt-6">
              <button
                type="button"
                onClick={onReplay}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Replay</span>
              </button>
              {onNextLevel ? (
                <button
                  ref={primaryBtnRef}
                  type="button"
                  onClick={() => {
                    onClose();
                    onNextLevel();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-extrabold shadow-xs transition-colors cursor-pointer"
                >
                  <span>{nextLevelLabel}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  ref={primaryBtnRef}
                  type="button"
                  onClick={onClose}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-extrabold shadow-xs transition-colors cursor-pointer"
                >
                  <span>Continue</span>
                </button>
              )}
            </div>
          </div>

          {/* Progressive Code Reveal Panel (Milestone 100 & Post-100 Visual Missions) */}
          {shouldRevealCode && (
            <div
              className={`md:col-span-6 p-4 sm:p-5 border-t md:border-t-0 md:border-l flex flex-col justify-center ${
                isDark
                  ? 'bg-slate-950/60 border-slate-800'
                  : 'bg-slate-50/75 border-slate-200'
              }`}
            >
              <CodeRevealPanel
                compiledAst={compiledAst}
                conceptLabel={level.concepts?.[0]}
                patternNote={
                  level.curriculumSequenceNumber === 100
                    ? 'Milestone 100 unlocked — notice how each block translates directly into real code. Remember this pattern!'
                    : 'Remember this pattern — you will write commands like this directly in upcoming coding missions.'
                }
                isDark={isDark}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
