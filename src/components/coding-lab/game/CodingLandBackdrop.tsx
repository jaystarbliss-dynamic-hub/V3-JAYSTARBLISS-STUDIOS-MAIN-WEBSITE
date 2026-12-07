import React from 'react';

interface CodingLandBackdropProps {
  /** Optional world accent tint for the level map sky/hills. */
  variant?: 'home' | 'world';
  accentHex?: string;
}

/**
 * Cheerful, lightweight animated "Coding Land" scenic backdrop.
 * Uses pure SVG + CSS transform animations (compositor-only, respects prefers-reduced-motion).
 */
export const CodingLandBackdrop: React.FC<CodingLandBackdropProps> = ({
  variant = 'home',
  accentHex = '#38BDF8',
}) => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden select-none z-0"
      style={{
        background:
          variant === 'home'
            ? 'linear-gradient(180deg, #DDF2FF 0%, #EFF8FF 42%, #F6FBF7 78%, #E6F7EB 100%)'
            : `linear-gradient(180deg, ${accentHex}24 0%, #EFF8FF 38%, #F3FBF8 75%, #E3F6EE 100%)`,
      }}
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

      {/* Soft Sunny Glow */}
      <div
        className="absolute -top-24 right-[8%] w-72 h-72 rounded-full opacity-55"
        style={{
          background:
            'radial-gradient(circle, rgba(254, 240, 138, 0.85) 0%, rgba(254, 240, 138, 0) 70%)',
        }}
      />

      {/* Drifting Pastel Clouds */}
      <svg
        viewBox="0 0 1440 320"
        preserveAspectRatio="xMidYMin slice"
        className="absolute top-6 left-0 w-full h-64 opacity-85"
      >
        <g className="cl-cloud-slow" fill="#FFFFFF">
          <rect x="80" y="54" width="136" height="44" rx="22" opacity="0.92" />
          <circle cx="122" cy="54" r="24" opacity="0.92" />
          <circle cx="164" cy="48" r="30" opacity="0.92" />

          <rect x="960" y="42" width="168" height="48" rx="24" opacity="0.88" />
          <circle cx="1012" cy="44" r="28" opacity="0.88" />
          <circle cx="1068" cy="36" r="34" opacity="0.88" />
        </g>

        <g className="cl-cloud-med" fill="#FFFFFF">
          <rect x="460" y="96" width="124" height="38" rx="19" opacity="0.78" />
          <circle cx="498" cy="96" r="20" opacity="0.78" />
          <circle cx="536" cy="90" r="24" opacity="0.78" />

          <rect x="1240" y="108" width="140" height="40" rx="20" opacity="0.75" />
          <circle cx="1282" cy="108" r="22" opacity="0.75" />
          <circle cx="1324" cy="102" r="26" opacity="0.75" />
        </g>

        {/* Subtle Floating Kid-Friendly Code Blocks in the Sky */}
        <g className="cl-float-a" opacity="0.55">
          <rect x="268" y="114" width="52" height="32" rx="12" fill="#BAE6FD" />
          <text
            x="294"
            y="135"
            textAnchor="middle"
            fill="#0284C7"
            fontSize="14"
            fontWeight="800"
            fontFamily="ui-monospace, monospace"
          >
            {'{ }'}
          </text>
        </g>
        <g className="cl-float-b" opacity="0.5">
          <rect x="810" y="88" width="58" height="32" rx="12" fill="#FDE68A" />
          <text
            x="839"
            y="109"
            textAnchor="middle"
            fill="#B45309"
            fontSize="14"
            fontWeight="800"
            fontFamily="ui-monospace, monospace"
          >
            {'< />'}
          </text>
        </g>
        <g className="cl-float-a" opacity="0.45">
          <rect x="1150" y="150" width="46" height="30" rx="11" fill="#BBF7D0" />
          <text
            x="1173"
            y="170"
            textAnchor="middle"
            fill="#15803D"
            fontSize="14"
            fontWeight="800"
            fontFamily="ui-monospace, monospace"
          >
            01
          </text>
        </g>
      </svg>

      {/* Rolling Coding Land Hills & Winding Stepping-Stone Trail at Bottom */}
      <svg
        viewBox="0 0 1440 340"
        preserveAspectRatio="none"
        className="absolute bottom-0 left-0 w-full h-56 sm:h-72"
      >
        {/* Distant pastel hill */}
        <path
          d="M0,210 C220,120 460,250 740,175 C1010,102 1220,210 1440,150 L1440,340 L0,340 Z"
          fill="#CBEFD9"
          opacity="0.72"
        />
        {/* Mid pastel hill */}
        <path
          d="M0,245 C280,175 560,295 880,220 C1120,165 1300,245 1440,210 L1440,340 L0,340 Z"
          fill="#AEE8C7"
          opacity="0.68"
        />
        {/* Foreground gentle meadow */}
        <path
          d="M0,285 C340,235 660,315 1040,262 C1240,235 1360,275 1440,260 L1440,340 L0,340 Z"
          fill="#8FE0B4"
          opacity="0.58"
        />
        {/* Soft winding path curve */}
        <path
          d="M160,340 C260,290 420,285 520,262 C640,235 760,265 920,240"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="16"
          strokeLinecap="round"
          strokeDasharray="1 28"
          opacity="0.5"
        />
      </svg>
    </div>
  );
};
