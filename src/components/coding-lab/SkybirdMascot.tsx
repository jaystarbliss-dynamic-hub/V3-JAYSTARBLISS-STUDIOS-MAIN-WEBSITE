import React, { useId } from 'react';

export type SkybirdMood = 'idle' | 'happy' | 'excited' | 'calm';

interface SkybirdMascotProps {
  size?: number;
  mood?: SkybirdMood;
  reducedMotion?: boolean;
  facing?: 'left' | 'right';
  className?: string;
}

/**
 * Expressive lightweight SVG illustration of Sky Bird matching the Coding Lab 3D companion
 * (round azure body, golden explorer ranger hat with orange brim, scalloped white chest bib,
 * glossy sparkly eyes with natural blink, rosy cheeks, warm beak, wings, and yellow feet).
 */
export const SkybirdMascot: React.FC<SkybirdMascotProps> = ({
  size = 44,
  mood = 'idle',
  reducedMotion = false,
  facing = 'left',
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const bodyGradId = `skybird-body-${uid}`;
  const hatCrownGradId = `skybird-crown-${uid}`;
  const hatBrimGradId = `skybird-brim-${uid}`;
  const wingGradId = `skybird-wing-${uid}`;
  const bellyGradId = `skybird-belly-${uid}`;

  const animateIdle = !reducedMotion && mood === 'idle';
  const animateExcited = !reducedMotion && (mood === 'excited' || mood === 'happy');

  const bodyAnimClass = animateExcited
    ? 'skybird-body-excited'
    : animateIdle
      ? 'skybird-body-idle'
      : '';
  const wingLeftAnimClass = animateExcited
    ? 'skybird-wing-excited-left'
    : animateIdle
      ? 'skybird-wing-idle-left'
      : '';
  const wingRightAnimClass = animateExcited
    ? 'skybird-wing-excited-right'
    : animateIdle
      ? 'skybird-wing-idle-right'
      : '';
  const blinkClass = !reducedMotion && mood !== 'calm' ? 'skybird-eyes-blink' : '';

  return (
    <span
      className={`inline-flex items-center justify-center select-none pointer-events-none ${className}`}
      style={{
        width: size,
        height: size,
        transform: facing === 'right' ? 'scaleX(-1)' : undefined,
      }}
      aria-hidden="true"
    >
      <style>{`
        @keyframes skybirdIdleHop {
          0%, 72%, 100% { transform: translateY(0px) rotate(0deg); }
          76% { transform: translateY(-3.5px) rotate(-2.5deg); }
          81% { transform: translateY(0px) rotate(1.5deg); }
          86% { transform: translateY(-2px) rotate(-1deg); }
          91% { transform: translateY(0px) rotate(0deg); }
        }
        @keyframes skybirdExcitedHop {
          0%, 100% { transform: translateY(0px) scale(1); }
          25% { transform: translateY(-5px) rotate(-4deg) scale(1.04); }
          50% { transform: translateY(-1px) rotate(3deg) scale(1.02); }
          75% { transform: translateY(-4px) rotate(-2deg) scale(1.03); }
        }
        @keyframes skybirdWingLeft {
          0%, 72%, 100% { transform: rotate(0deg); }
          77% { transform: rotate(-16deg); }
          83% { transform: rotate(6deg); }
          88% { transform: rotate(-10deg); }
        }
        @keyframes skybirdWingRight {
          0%, 72%, 100% { transform: rotate(0deg); }
          77% { transform: rotate(16deg); }
          83% { transform: rotate(-6deg); }
          88% { transform: rotate(10deg); }
        }
        @keyframes skybirdWingExcitedLeft {
          0%, 100% { transform: rotate(0deg); }
          25% { transform: rotate(-22deg); }
          50% { transform: rotate(8deg); }
          75% { transform: rotate(-18deg); }
        }
        @keyframes skybirdWingExcitedRight {
          0%, 100% { transform: rotate(0deg); }
          25% { transform: rotate(22deg); }
          50% { transform: rotate(-8deg); }
          75% { transform: rotate(18deg); }
        }
        @keyframes skybirdBlink {
          0%, 45%, 49%, 93%, 97%, 100% { transform: scaleY(1); }
          47%, 95% { transform: scaleY(0.1); }
        }
        .skybird-body-idle {
          transform-origin: 50px 58px;
          animation: skybirdIdleHop 6.5s cubic-bezier(0.37, 0, 0.63, 1) infinite;
        }
        .skybird-body-excited {
          transform-origin: 50px 58px;
          animation: skybirdExcitedHop 0.72s cubic-bezier(0.34, 1.56, 0.64, 1) infinite;
        }
        .skybird-wing-idle-left {
          transform-origin: 24px 55px;
          animation: skybirdWingLeft 6.5s ease-in-out infinite;
        }
        .skybird-wing-idle-right {
          transform-origin: 76px 55px;
          animation: skybirdWingRight 6.5s ease-in-out infinite;
        }
        .skybird-wing-excited-left {
          transform-origin: 24px 55px;
          animation: skybirdWingExcitedLeft 0.55s ease-in-out infinite;
        }
        .skybird-wing-excited-right {
          transform-origin: 76px 55px;
          animation: skybirdWingExcitedRight 0.55s ease-in-out infinite;
        }
        .skybird-eyes-blink {
          transform-origin: 50px 51px;
          animation: skybirdBlink 5.4s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .skybird-body-idle,
          .skybird-body-excited,
          .skybird-wing-idle-left,
          .skybird-wing-idle-right,
          .skybird-wing-excited-left,
          .skybird-wing-excited-right,
          .skybird-eyes-blink {
            animation: none !important;
          }
        }
      `}</style>
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id={bodyGradId} cx="42%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#B8EEFF" />
            <stop offset="52%" stopColor="#72D7FA" />
            <stop offset="100%" stopColor="#26A9E0" />
          </radialGradient>
          <linearGradient id={wingGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#99E4FF" />
            <stop offset="100%" stopColor="#35B2EB" />
          </linearGradient>
          <linearGradient id={hatCrownGradId} x1="25%" y1="0%" x2="75%" y2="100%">
            <stop offset="0%" stopColor="#FDE68A" />
            <stop offset="55%" stopColor="#FBC04B" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
          <linearGradient id={hatBrimGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FDBA74" />
            <stop offset="60%" stopColor="#F59342" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>
          <linearGradient id={bellyGradId} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#EEF5FA" />
          </linearGradient>
        </defs>

        <g className={bodyAnimClass}>
          {/* Little Golden Feet */}
          <ellipse cx="42" cy="87" rx="6.2" ry="3.8" fill="#FBBF24" />
          <ellipse cx="56" cy="87" rx="6.2" ry="3.8" fill="#F59E0B" />

          {/* Back Wing (Right side of bird) */}
          <g className={wingRightAnimClass}>
            <ellipse
              cx="80"
              cy="55"
              rx="14"
              ry="7.5"
              transform="rotate(-14 80 55)"
              fill={`url(#${wingGradId})`}
            />
          </g>

          {/* Plump Spherical Sky-Blue Body */}
          <ellipse cx="49" cy="58" rx="28" ry="27" fill={`url(#${bodyGradId})`} />

          {/* Scalloped White Belly Bib */}
          <path
            d="M27.5 64C27.5 57.5 32.5 54 37.5 56C40.5 52 46.5 52 49.5 55.5C53 52 59.5 52.5 62.5 56.5C67 55 71 58.5 70.5 64.5C69.5 75.5 60 83.5 48.5 83.5C37 83.5 27.5 75 27.5 64Z"
            fill={`url(#${bellyGradId})`}
          />

          {/* Front Wing (Left side of bird) */}
          <g className={wingLeftAnimClass}>
            <ellipse
              cx="19"
              cy="55"
              rx="14.5"
              ry="7.8"
              transform="rotate(14 19 55)"
              fill={`url(#${wingGradId})`}
            />
            <ellipse
              cx="17"
              cy="53.5"
              rx="7.5"
              ry="2.6"
              transform="rotate(14 17 53.5)"
              fill="#D4F4FF"
              opacity="0.55"
            />
          </g>

          {/* Glossy Eyes with Natural Blink */}
          <g className={blinkClass}>
            {/* Left Eye */}
            <circle cx="38.5" cy="50" r="6" fill="#0F172A" />
            <circle cx="36.5" cy="48" r="2.1" fill="#FFFFFF" />
            <circle cx="40.5" cy="52.2" r="1.05" fill="#FFFFFF" opacity="0.9" />

            {/* Right Eye */}
            <circle cx="56.5" cy="49" r="5.6" fill="#0F172A" />
            <circle cx="54.7" cy="47.2" r="1.95" fill="#FFFFFF" />
            <circle cx="58.3" cy="51.1" r="1" fill="#FFFFFF" opacity="0.9" />
          </g>

          {/* Rosy Pink Cheeks */}
          <ellipse cx="30" cy="57.5" rx="4.2" ry="3.1" fill="#FBCFE8" />
          <ellipse cx="64.5" cy="56.5" rx="3.4" ry="2.6" fill="#FBCFE8" />

          {/* Pointed Golden-Yellow Beak */}
          <path
            d="M44.5 57.5C44.5 55 46.8 53.4 49 54L55.5 56.6C56.8 57.1 56.8 58.6 55.4 59.1L48.8 61.5C46.5 62.1 44.5 60.2 44.5 57.5Z"
            fill="#FACC15"
          />
          <path
            d="M45.5 56.3C46.5 55.2 48.2 55 50.2 55.6L54.2 57.1"
            stroke="#FEF08A"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Explorer Ranger Dome Hat & Orange Brim */}
          <path
            d="M27 33C28 20.5 37.5 14 49.5 14C61.5 14 71 20.5 72 33H27Z"
            fill={`url(#${hatCrownGradId})`}
          />
          <ellipse
            cx="43"
            cy="22"
            rx="10"
            ry="3.6"
            transform="rotate(-12 43 22)"
            fill="#FEF3C7"
            opacity="0.55"
          />
          {/* Hat Brim */}
          <rect
            x="21"
            y="30.5"
            width="57"
            height="9.5"
            rx="4.75"
            fill={`url(#${hatBrimGradId})`}
          />
          <path
            d="M25 32.5H73.5"
            stroke="#FED7AA"
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity="0.7"
          />
        </g>
      </svg>
    </span>
  );
};
