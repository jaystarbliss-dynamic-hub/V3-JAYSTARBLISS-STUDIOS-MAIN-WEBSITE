import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arenaCreatorImg,
  arenaDebugImg,
  arenaFactoryImg,
  arenaMazeImg,
  arenaPatternImg,
  arenaSpaceImg,
} from '../../lib/codingLabMedia';

interface PortfolioIntroOverlayProps {
  reelImages: string[];
  isDataReady: boolean;
  onComplete: () => void;
}

const DEFAULT_TRAILER_FRAMES: string[] = [
  arenaMazeImg,
  arenaSpaceImg,
  arenaFactoryImg,
  arenaPatternImg,
  arenaDebugImg,
  arenaCreatorImg,
];

interface WordConfig {
  text: string;
  accent: boolean;
  baseDelayMs: number;
}

const BOUNCE_WORDS: WordConfig[] = [
  { text: 'Our', accent: false, baseDelayMs: 60 },
  { text: 'Projects', accent: true, baseDelayMs: 280 },
];

export const PortfolioIntroOverlay: React.FC<PortfolioIntroOverlayProps> = ({
  reelImages,
  isDataReady,
  onComplete,
}) => {
  const [phase, setPhase] = useState<'playing' | 'fading' | 'opening'>('playing');
  const [activeCutIdx, setActiveCutIdx] = useState(0);
  const [minHoldElapsed, setMinHoldElapsed] = useState(false);
  const [maxWaitElapsed, setMaxWaitElapsed] = useState(false);

  const exitTriggeredRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const frames = useMemo(() => {
    const combined = [...reelImages, ...DEFAULT_TRAILER_FRAMES].filter(Boolean);
    const unique = Array.from(new Set(combined));
    if (unique.length === 0) return DEFAULT_TRAILER_FRAMES;
    const padded = [...unique];
    while (padded.length < 8) {
      padded.push(...unique);
    }
    return padded.slice(0, 12);
  }, [reelImages]);

  // Rapid trailer-style background frame cuts while intro is playing
  useEffect(() => {
    if (frames.length <= 1 || phase !== 'playing') return;
    const cutTimer = window.setInterval(() => {
      setActiveCutIdx((prev) => (prev + 1) % frames.length);
    }, 240);
    return () => window.clearInterval(cutTimer);
  }, [frames.length, phase]);

  // Hold timing + failsafe cleanup (handles React 18 StrictMode safely)
  useEffect(() => {
    exitTriggeredRef.current = false;
    timersRef.current = [];

    // Letters finish bouncing by ~1.75s; hold crisp & stationary until 2.25s
    const minTimer = window.setTimeout(() => setMinHoldElapsed(true), 2250);
    // Max wait for project fetch so intro never hangs on slow networks
    const maxTimer = window.setTimeout(() => setMaxWaitElapsed(true), 3600);
    // Absolute failsafe to guarantee the overlay always clears cleanly
    const failsafeTimer = window.setTimeout(() => {
      if (!exitTriggeredRef.current) {
        exitTriggeredRef.current = true;
        setPhase('opening');
      }
      const endTimer = window.setTimeout(() => onCompleteRef.current(), 700);
      timersRef.current.push(endTimer);
    }, 5200);

    timersRef.current.push(minTimer, maxTimer, failsafeTimer);

    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      exitTriggeredRef.current = false;
    };
  }, []);

  // Trigger fade + vertical split reveal once letters stop & data is ready (phase NOT in deps!)
  useEffect(() => {
    if (exitTriggeredRef.current) return;
    if (!minHoldElapsed) return;
    if (!isDataReady && !maxWaitElapsed) return;

    exitTriggeredRef.current = true;
    setPhase('fading');

    const openTimer = window.setTimeout(() => {
      setPhase('opening');
    }, 300);

    const doneTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, 1000);

    timersRef.current.push(openTimer, doneTimer);
  }, [minHoldElapsed, isDataReady, maxWaitElapsed]);

  const handleSkip = () => {
    if (phase === 'opening') return;
    exitTriggeredRef.current = true;
    setPhase('opening');
    const skipDoneTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, 680);
    timersRef.current.push(skipDoneTimer);
  };

  return (
    <div
      className={`fixed inset-0 z-50 overflow-hidden select-none bg-transparent ${
        phase === 'opening' ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
      aria-label="Our Projects showcase intro animation"
    >
      <style>{`
        @keyframes jbTireSlam {
          0% {
            opacity: 0;
            transform: translate3d(var(--fly-x, 0px), -220px, 420px) scale(2.45, 2.45) rotate(var(--fly-rot, -16deg));
            animation-timing-function: cubic-bezier(0.75, 0, 1, 0.8);
          }
          28% {
            opacity: 1;
            transform: translate3d(0, 6px, 0) scale(1.36, 0.54) rotate(4.5deg);
            animation-timing-function: cubic-bezier(0.14, 0.88, 0.34, 1);
          }
          43% {
            opacity: 1;
            transform: translate3d(0, -86px, 0) scale(0.86, 1.18) rotate(-4.5deg);
            animation-timing-function: cubic-bezier(0.68, 0, 1, 0.78);
          }
          57% {
            opacity: 1;
            transform: translate3d(0, 3px, 0) scale(1.22, 0.72) rotate(2.5deg);
            animation-timing-function: cubic-bezier(0.16, 0.86, 0.36, 1);
          }
          69% {
            opacity: 1;
            transform: translate3d(0, -34px, 0) scale(0.94, 1.08) rotate(-1.8deg);
            animation-timing-function: cubic-bezier(0.66, 0, 1, 0.82);
          }
          79% {
            opacity: 1;
            transform: translate3d(0, 1px, 0) scale(1.1, 0.88) rotate(1deg);
            animation-timing-function: cubic-bezier(0.2, 0.84, 0.4, 1);
          }
          87% {
            opacity: 1;
            transform: translate3d(0, -10px, 0) scale(0.98, 1.03) rotate(-0.5deg);
            animation-timing-function: ease-in;
          }
          94% {
            opacity: 1;
            transform: translate3d(0, 0, 0) scale(1.03, 0.96) rotate(0deg);
            animation-timing-function: ease-out;
          }
          100% {
            opacity: 1;
            transform: translate3d(0, 0, 0) scale(1, 1) rotate(0deg);
          }
        }

        @keyframes jbReelScrollLeft {
          0% { transform: translate3d(0, 0, 0); }
          100% { transform: translate3d(-50%, 0, 0); }
        }

        @keyframes jbReelScrollRight {
          0% { transform: translate3d(-50%, 0, 0); }
          100% { transform: translate3d(0, 0, 0); }
        }

        @keyframes jbImpactPulse {
          0% {
            opacity: 0;
            transform: scaleX(0.1);
          }
          40% {
            opacity: 1;
            transform: scaleX(1.12);
          }
          100% {
            opacity: 0.75;
            transform: scaleX(1);
          }
        }

        @keyframes jbTrailerKenBurns {
          0% { transform: scale(1.04) translate3d(-1%, 0, 0); }
          50% { transform: scale(1.14) translate3d(1.5%, -1%, 0); }
          100% { transform: scale(1.08) translate3d(-0.5%, 1%, 0); }
        }
      `}</style>

      {/* Top & Bottom Vertical Split Shutters */}
      <div
        className={`absolute top-0 left-0 right-0 h-1/2 bg-[#060911] transition-transform duration-[650ms] ease-[cubic-bezier(0.77,0,0.175,1)] will-change-transform ${
          phase === 'opening' ? '-translate-y-full' : 'translate-y-0'
        }`}
      >
        <div
          className={`absolute bottom-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-[#e11d48] to-transparent transition-opacity duration-300 ${
            phase === 'opening' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>

      <div
        className={`absolute bottom-0 left-0 right-0 h-1/2 bg-[#060911] transition-transform duration-[650ms] ease-[cubic-bezier(0.77,0,0.175,1)] will-change-transform ${
          phase === 'opening' ? 'translate-y-full' : 'translate-y-0'
        }`}
      >
        <div
          className={`absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-[#e11d48] to-transparent transition-opacity duration-300 ${
            phase === 'opening' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>

      {/* Stage Content (Trailer Reels + Tire-Bouncing "Our Projects" Letters) */}
      <div
        className={`absolute inset-0 flex flex-col items-center justify-center transition-all duration-300 ${
          phase === 'playing'
            ? 'opacity-100 scale-100'
            : 'opacity-0 scale-105 pointer-events-none'
        }`}
      >
        {/* Background Live Trailer Reel Collage */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          {frames.map((src, idx) => (
            <img
              key={`cut-${idx}-${src}`}
              src={src}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                idx === activeCutIdx ? 'opacity-35' : 'opacity-0'
              }`}
              style={{ animation: 'jbTrailerKenBurns 3.4s ease-in-out infinite alternate' }}
            />
          ))}

          {/* Tilted Rolling Game & App Reels */}
          <div className="absolute inset-[-15%] flex flex-col justify-center gap-4 -rotate-6 opacity-45">
            {/* Strip 1 */}
            <div
              className="flex items-center gap-4 w-max will-change-transform"
              style={{ animation: 'jbReelScrollLeft 10s linear infinite' }}
            >
              {[...frames, ...frames].map((src, idx) => (
                <div
                  key={`strip1-${idx}`}
                  className="w-44 h-28 sm:w-64 sm:h-40 rounded-xl overflow-hidden border border-white/15 shadow-xl shrink-0"
                >
                  <img
                    src={src}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>

            {/* Strip 2 */}
            <div
              className="flex items-center gap-4 w-max will-change-transform"
              style={{ animation: 'jbReelScrollRight 8s linear infinite' }}
            >
              {[...frames.slice().reverse(), ...frames.slice().reverse()].map((src, idx) => (
                <div
                  key={`strip2-${idx}`}
                  className="w-48 h-32 sm:w-72 sm:h-44 rounded-xl overflow-hidden border border-[#e11d48]/30 shadow-xl shrink-0"
                >
                  <img
                    src={src}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>

            {/* Strip 3 */}
            <div
              className="flex items-center gap-4 w-max will-change-transform"
              style={{ animation: 'jbReelScrollLeft 12s linear infinite' }}
            >
              {[...frames, ...frames].map((src, idx) => (
                <div
                  key={`strip3-${idx}`}
                  className="w-44 h-28 sm:w-64 sm:h-40 rounded-xl overflow-hidden border border-white/15 shadow-xl shrink-0"
                >
                  <img
                    src={src}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Cinematic Dark Vignette & Action Spotlight */}
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(225,29,72,0.2)_0%,rgba(6,9,17,0.7)_52%,rgba(6,9,17,0.94)_100%)]" />
        </div>

        {/* Center Fly-In Tire-Bounce "Our Projects" Headline */}
        <div
          className="relative z-10 px-4 text-center flex flex-col items-center overflow-visible"
          style={{ perspective: '1100px' }}
        >
          <div
            className="flex flex-wrap items-baseline justify-center gap-x-3 sm:gap-x-5 overflow-visible"
            style={{ transformStyle: 'preserve-3d' }}
          >
            {BOUNCE_WORDS.map((word, wordIdx) => (
              <span
                key={word.text}
                className="inline-flex items-baseline overflow-visible"
                style={{ transformStyle: 'preserve-3d' }}
              >
                {word.text.split('').map((char, charIdx) => {
                  const delayMs = word.baseDelayMs + charIdx * 55;
                  const globalIdx = wordIdx === 0 ? charIdx : charIdx + 3;
                  const flyX = ((globalIdx % 2 === 0 ? -1 : 1) * (18 + (globalIdx % 3) * 14));
                  const flyRot = ((globalIdx % 2 === 0 ? -1 : 1) * (12 + (globalIdx % 3) * 6));

                  return (
                    <span
                      key={`${word.text}-${charIdx}`}
                      className={`inline-block font-black tracking-tight text-3xl sm:text-6xl md:text-7xl lg:text-8xl leading-none drop-shadow-[0_14px_30px_rgba(0,0,0,0.9)] origin-bottom will-change-transform ${
                        word.accent ? 'text-[#e11d48]' : 'text-white'
                      }`}
                      style={
                        {
                          '--fly-x': `${flyX}px`,
                          '--fly-rot': `${flyRot}deg`,
                          animation: `jbTireSlam 1.1s linear ${delayMs}ms both`,
                        } as React.CSSProperties
                      }
                    >
                      {char}
                    </span>
                  );
                })}
              </span>
            ))}
          </div>

          {/* Ground Shockwave Baseline */}
          <div
            className="mt-3 sm:mt-4 h-[3px] w-44 sm:w-80 rounded-full bg-gradient-to-r from-transparent via-[#e11d48] to-transparent"
            style={{ animation: 'jbImpactPulse 0.85s ease-out 0.35s both' }}
          />
        </div>

        {/* Subtle Skip Intro Control */}
        <button
          type="button"
          onClick={handleSkip}
          className="absolute bottom-6 right-6 z-20 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[10px] sm:text-xs font-bold uppercase tracking-widest text-white/80 hover:text-white backdrop-blur-md transition-colors cursor-pointer"
        >
          Skip Intro
        </button>
      </div>
    </div>
  );
};
