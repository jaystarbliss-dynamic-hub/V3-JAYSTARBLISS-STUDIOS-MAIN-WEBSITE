import React from 'react';

export interface SkybirdMascotProps {
  size?: number;
  mood?: 'idle' | 'excited' | 'panel';
  reducedMotion?: boolean;
  className?: string;
}

/**
 * Lightweight, expressive animated illustration of Skybird (the official Coding Lab `sky_bird` companion).
 * Uses pure SVG + subtle calm CSS keyframes (intermittent hop, occasional wing flutter, gentle blink & head tilt)
 * with zero Three.js canvas overhead and full reduced-motion compliance.
 */
export const SkybirdMascot: React.FC<SkybirdMascotProps> = ({
  size = 44,
  mood = 'idle',
  reducedMotion = false,
  className = '',
}) => {
  const animateIdle = !reducedMotion && mood === 'idle';
  const animateExcited = !reducedMotion && mood === 'excited';
  const animatePanel = !reducedMotion && mood === 'panel';

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <style>{`
        @keyframes skybird-idle-hop {
          0%, 62%, 100% { transform: translateY(0) rotate(0deg); }
          68% { transform: translateY(-4px) rotate(-3deg); }
          74% { transform: translateY(0) rotate(2deg); }
          80% { transform: translateY(-2px) rotate(0deg); }
        }
        @keyframes skybird-excited-jump {
          0% { transform: translateY(0) scale(1); }
          35% { transform: translateY(-7px) scale(1.08) rotate(-4deg); }
          70% { transform: translateY(-2px) scale(1.03) rotate(3deg); }
          100% { transform: translateY(0) scale(1) rotate(0deg); }
        }
        @keyframes skybird-wing-left {
          0%, 64%, 100% { transform: rotate(0deg); }
          70% { transform: rotate(-18deg); }
          76% { transform: rotate(4deg); }
          82% { transform: rotate(-12deg); }
        }
        @keyframes skybird-wing-right {
          0%, 64%, 100% { transform: rotate(0deg); }
          70% { transform: rotate(18deg); }
          76% { transform: rotate(-4deg); }
          82% { transform: rotate(12deg); }
        }
        @keyframes skybird-blink {
          0%, 44%, 48%, 92%, 96%, 100% { transform: scaleY(1); }
          46%, 94% { transform: scaleY(0.12); }
        }
        .skybird-body-idle {
          animation: skybird-idle-hop 5.2s ease-in-out infinite;
          transform-origin: 32px 46px;
        }
        .skybird-body-panel {
          animation: skybird-idle-hop 6.4s ease-in-out infinite;
          transform-origin: 32px 46px;
        }
        .skybird-body-excited {
          animation: skybird-excited-jump 0.42s cubic-bezier(0.22, 1, 0.36, 1) 1;
          transform-origin: 32px 46px;
        }
        .skybird-wing-l-anim {
          animation: skybird-wing-left 5.2s ease-in-out infinite;
          transform-origin: 20px 36px;
        }
        .skybird-wing-r-anim {
          animation: skybird-wing-right 5.2s ease-in-out infinite;
          transform-origin: 44px 36px;
        }
        .skybird-eye-blink {
          animation: skybird-blink 4.8s ease-in-out infinite;
          transform-origin: 32px 32px;
        }
      `}</style>

      <svg viewBox="0 0 64 64" width={size} height={size} className="overflow-visible drop-shadow-xs">
        <defs>
          <radialGradient id="sb-feather" cx="38%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#7DD3FC" />
            <stop offset="55%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#0284C7" />
          </radialGradient>
          <linearGradient id="sb-wing" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#0369A1" />
          </linearGradient>
          <linearGradient id="sb-cap" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#B45309" />
          </linearGradient>
          <linearGradient id="sb-beak" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>
        </defs>

        {/* Ground contact shadow */}
        <ellipse cx="32" cy="56" rx="14" ry="3.2" fill="#0F172A" opacity="0.18" />

        <g
          className={
            animateExcited
              ? 'skybird-body-excited'
              : animateIdle
                ? 'skybird-body-idle'
                : animatePanel
                  ? 'skybird-body-panel'
                  : ''
          }
        >
          {/* Little orange feet */}
          <path
            d="M25 50 L25 54 M22.5 54 L27.5 54 M39 50 L39 54 M36.5 54 L41.5 54"
            stroke="#EA580C"
            strokeWidth="2.4"
            strokeLinecap="round"
          />

          {/* Left & right fluttering wings */}
          <g className={animateIdle || animateExcited ? 'skybird-wing-l-anim' : ''}>
            <ellipse
              cx="14"
              cy="37"
              rx="6.8"
              ry="10.2"
              transform="rotate(-22 14 37)"
              fill="url(#sb-wing)"
            />
          </g>
          <g className={animateIdle || animateExcited ? 'skybird-wing-r-anim' : ''}>
            <ellipse
              cx="50"
              cy="37"
              rx="6.8"
              ry="10.2"
              transform="rotate(22 50 37)"
              fill="url(#sb-wing)"
            />
          </g>

          {/* Soft rounded sky-blue feathered body */}
          <circle cx="32" cy="36" r="16.5" fill="url(#sb-feather)" />
          {/* Cream chest patch */}
          <ellipse cx="32" cy="42.5" rx="11.2" ry="8.8" fill="#F8FAFC" />

          {/* Cheek blushes */}
          <ellipse cx="21.5" cy="35.5" rx="2.6" ry="1.6" fill="#FB7185" opacity="0.45" />
          <ellipse cx="42.5" cy="35.5" rx="2.6" ry="1.6" fill="#FB7185" opacity="0.45" />

          {/* Signature Skybird Ranger Cap (matches Coding Lab sky_bird companion!) */}
          <ellipse cx="32" cy="19.5" rx="14.2" ry="3.8" fill="#92400E" />
          <path d="M21.5 19.5 C21.5 10.8 42.5 10.8 42.5 19.5 Z" fill="url(#sb-cap)" />
          <path d="M26 15.2 Q32 12.8 38 15.2" fill="none" stroke="#FDE68A" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />

          {/* Expressive blinking eyes */}
          <g className={!reducedMotion ? 'skybird-eye-blink' : ''}>
            <circle cx="26.2" cy="31.5" r="3" fill="#0F172A" />
            <circle cx="37.8" cy="31.5" r="3" fill="#0F172A" />
            <circle cx="27.2" cy="30.4" r="1.05" fill="#FFFFFF" />
            <circle cx="38.8" cy="30.4" r="1.05" fill="#FFFFFF" />
          </g>

          {/* Friendly orange beak */}
          <path
            d="M28.4 35.2 Q32 33.8 35.6 35.2 L32 41.2 Z"
            fill="url(#sb-beak)"
            stroke="#C2410C"
            strokeWidth="0.6"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </div>
  );
};
