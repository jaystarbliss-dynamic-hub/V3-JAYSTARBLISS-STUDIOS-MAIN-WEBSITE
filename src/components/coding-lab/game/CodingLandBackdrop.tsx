import React from 'react';

interface CodingLandBackdropProps {
  /** Optional world accent tint for the level map sky/hills. */
  variant?: 'home' | 'world';
  accentHex?: string;
  isDark?: boolean;
}

/**
 * Cheerful, lightweight animated "Coding Land" scenic backdrop.
 * Supports both Bright (daylight meadow) and Dark (starry aurora twilight) modes.
 * Uses pure SVG + CSS transform animations (compositor-only, respects prefers-reduced-motion).
 */
export const CodingLandBackdrop: React.FC<CodingLandBackdropProps> = ({
  variant = 'home',
  accentHex = '#38BDF8',
  isDark = false,
}) => {
  const bgGradient = isDark
    ? variant === 'home'
      ? 'linear-gradient(180deg, #070C18 0%, #0D162B 45%, #0F1D32 78%, #0B1924 100%)'
      : `linear-gradient(180deg, #070C18 0%, ${accentHex}24 40%, #0E1B2E 78%, #0A1822 100%)`
    : variant === 'home'
      ? 'linear-gradient(180deg, #DDF2FF 0%, #EFF8FF 42%, #F6FBF7 78%, #E6F7EB 100%)'
      : `linear-gradient(180deg, ${accentHex}24 0%, #EFF8FF 38%, #F3FBF8 75%, #E3F6EE 100%)`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden select-none z-0 transition-colors duration-300"
      style={{ background: bgGradient }}
    >
      <style>{`
        @keyframes codingLandCloudSlow {
          0% { transform: translate3d(-4%, 0, 0); }
          50% { transform: translate3d(5%, 0, 0); }
          100% { transform: translate3d(-4%, 0, 0); }
        }
        @keyframes codingLandFloat {
          0%, 100% { transform: translate3d(0, 0px, 0); }
          50% { transform: translate3d(0, -10px, 0); }
        }
        .cl-cloud-slow {
          animation: codingLandCloudSlow 28s ease-in-out infinite;
        }
        .cl-cloud-med {
          animation: codingLandCloudSlow 20s ease-in-out infinite reverse;
        }
        .cl-float-a {
          animation: codingLandFloat 6s ease-in-out infinite;
        }
        .cl-float-b {
          animation: codingLandFloat 7.5s ease-in-out infinite 1.2s;
        }
        @media (prefers-reduced-motion: reduce) {
          .cl-cloud-slow, .cl-cloud-med, .cl-float-a, .cl-float-b {
            animation: none !important;
          }
        }
      `}</style>

      {/* Soft Sunny or Moonlit Aurora Glow */}
      <div
        className="absolute -top-24 right-[8%] w-72 h-72 rounded-full opacity-55"
        style={{
          background: isDark
            ? 'radial-gradient(circle, rgba(56, 189, 248, 0.25) 0%, rgba(56, 189, 248, 0) 70%)'
            : 'radial-gradient(circle, rgba(254, 240, 138, 0.85) 0%, rgba(254, 240, 138, 0) 70%)',
        }}
      />

      {/* Drifting Clouds (Bright) or Starlight + Clouds (Dark) */}
      <svg
        viewBox="0 0 1440 320"
        preserveAspectRatio="xMidYMin slice"
        className={`absolute top-6 left-0 w-full h-64 ${isDark ? 'opacity-70' : 'opacity-85'}`}
      >
        {isDark && (
          <g fill="#E0F2FE">
            <circle cx="140" cy="40" r="1.8" opacity="0.7" />
            <circle cx="310" cy="72" r="2.2" opacity="0.55" />
            <circle cx="495" cy="36" r="1.5" opacity="0.8" />
            <circle cx="670" cy="64" r="2" opacity="0.5" />
            <circle cx="880" cy="32" r="2.4" opacity="0.75" />
            <circle cx="1080" cy="78" r="1.6" opacity="0.6" />
            <circle cx="1290" cy="44" r="2.1" opacity="0.7" />
            <circle cx="1390" cy="96" r="1.5" opacity="0.5" />
          </g>
        )}

        <g className="cl-cloud-slow" fill={isDark ? '#1E293B' : '#FFFFFF'}>
          <rect x="80" y="54" width="136" height="44" rx="22" opacity={isDark ? '0.55' : '0.92'} />
          <circle cx="122" cy="54" r="24" opacity={isDark ? '0.55' : '0.92'} />
          <circle cx="164" cy="48" r="30" opacity={isDark ? '0.55' : '0.92'} />

          <rect x="960" y="42" width="168" height="48" rx="24" opacity={isDark ? '0.5' : '0.88'} />
          <circle cx="1012" cy="44" r="28" opacity={isDark ? '0.5' : '0.88'} />
          <circle cx="1068" cy="36" r="34" opacity={isDark ? '0.5' : '0.88'} />
        </g>

        <g className="cl-cloud-med" fill={isDark ? '#1E293B' : '#FFFFFF'}>
          <rect x="460" y="96" width="124" height="38" rx="19" opacity={isDark ? '0.42' : '0.78'} />
          <circle cx="498" cy="96" r="20" opacity={isDark ? '0.42' : '0.78'} />
          <circle cx="536" cy="90" r="24" opacity={isDark ? '0.42' : '0.78'} />

          <rect x="1240" y="108" width="140" height="40" rx="20" opacity={isDark ? '0.4' : '0.75'} />
          <circle cx="1282" cy="108" r="22" opacity={isDark ? '0.4' : '0.75'} />
          <circle cx="1324" cy="102" r="26" opacity={isDark ? '0.4' : '0.75'} />
        </g>

        {/* Subtle Floating Code Symbols */}
        <g className="cl-float-a" opacity={isDark ? '0.35' : '0.55'}>
          <rect x="268" y="114" width="52" height="32" rx="12" fill={isDark ? '#0C4A6E' : '#BAE6FD'} />
          <text
            x="294"
            y="135"
            textAnchor="middle"
            fill={isDark ? '#7DD3FC' : '#0284C7'}
            fontSize="14"
            fontWeight="800"
            fontFamily="ui-monospace, monospace"
          >
            {'{ }'}
          </text>
        </g>
        <g className="cl-float-b" opacity={isDark ? '0.35' : '0.5'}>
          <rect x="810" y="88" width="58" height="32" rx="12" fill={isDark ? '#78350F' : '#FDE68A'} />
          <text
            x="839"
            y="109"
            textAnchor="middle"
            fill={isDark ? '#FDE68A' : '#B45309'}
            fontSize="14"
            fontWeight="800"
            fontFamily="ui-monospace, monospace"
          >
            {'< />'}
          </text>
        </g>
        <g className="cl-float-a" opacity={isDark ? '0.3' : '0.45'}>
          <rect x="1150" y="150" width="46" height="30" rx="11" fill={isDark ? '#064E3B' : '#BBF7D0'} />
          <text
            x="1173"
            y="170"
            textAnchor="middle"
            fill={isDark ? '#6EE7B7' : '#15803D'}
            fontSize="14"
            fontWeight="800"
            fontFamily="ui-monospace, monospace"
          >
            01
          </text>
        </g>
      </svg>

      {/* Rolling Coding Land Hills */}
      <svg
        viewBox="0 0 1440 340"
        preserveAspectRatio="none"
        className="absolute bottom-0 left-0 w-full h-56 sm:h-72"
      >
        <path
          d="M0,210 C220,120 460,250 740,175 C1010,102 1220,210 1440,150 L1440,340 L0,340 Z"
          fill={isDark ? '#0F293A' : '#CBEFD9'}
          opacity={isDark ? '0.72' : '0.72'}
        />
        <path
          d="M0,245 C280,175 560,295 880,220 C1120,165 1300,245 1440,210 L1440,340 L0,340 Z"
          fill={isDark ? '#0D3338' : '#AEE8C7'}
          opacity={isDark ? '0.72' : '0.68'}
        />
        <path
          d="M0,285 C340,235 660,315 1040,262 C1240,235 1360,275 1440,260 L1440,340 L0,340 Z"
          fill={isDark ? '#0B282C' : '#8FE0B4'}
          opacity={isDark ? '0.78' : '0.58'}
        />
        <path
          d="M160,340 C260,290 420,285 520,262 C640,235 760,265 920,240"
          fill="none"
          stroke={isDark ? '#38BDF8' : '#FFFFFF'}
          strokeWidth="16"
          strokeLinecap="round"
          strokeDasharray="1 28"
          opacity={isDark ? '0.2' : '0.5'}
        />
      </svg>
    </div>
  );
};
