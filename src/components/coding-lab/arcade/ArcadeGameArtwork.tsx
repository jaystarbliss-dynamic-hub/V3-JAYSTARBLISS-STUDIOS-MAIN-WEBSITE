import React from 'react';
import type { ArcadeGameId } from '../../../../api/_lib/coding-lab-game/arcade';
import { VoxelGamePreview } from './voxel/VoxelGamePreview';

interface ArcadeGameArtworkProps {
  gameId: ArcadeGameId;
  className?: string;
}

/**
 * Original 2D cartoon SVG preview artwork for all 14 Jaystarbliss Arcade mini-games.
 * Zero emojis, zero third-party copyrighted graphics, crisp at every viewport size.
 */
export const ArcadeGameArtwork: React.FC<ArcadeGameArtworkProps> = ({ gameId, className = '' }) => {
  switch (gameId) {
    case 'highway_racing':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#22C55E" />
          <rect x="44" width="152" height="135" fill="#334155" />
          <rect x="40" width="5" height="135" fill="#EF4444" />
          <rect x="195" width="5" height="135" fill="#EF4444" />
          <g fill="#F8FAFC" opacity="0.9">
            <rect x="93" y="10" width="4" height="22" rx="2" />
            <rect x="93" y="52" width="4" height="22" rx="2" />
            <rect x="93" y="94" width="4" height="22" rx="2" />
            <rect x="143" y="10" width="4" height="22" rx="2" />
            <rect x="143" y="52" width="4" height="22" rx="2" />
            <rect x="143" y="94" width="4" height="22" rx="2" />
          </g>
          {/* Yellow taxi */}
          <rect x="108" y="20" width="24" height="42" rx="7" fill="#FACC15" stroke="#0F172A" strokeWidth="2" />
          <rect x="112" y="34" width="16" height="12" rx="3" fill="#38BDF8" />
          {/* Red hero car */}
          <rect x="57" y="72" width="26" height="46" rx="8" fill="#EF4444" stroke="#0F172A" strokeWidth="2.2" />
          <rect x="68" y="74" width="4" height="42" fill="#FFFFFF" opacity="0.85" />
          <rect x="61" y="84" width="18" height="14" rx="3" fill="#7DD3FC" />
          {/* Orange coupe */}
          <rect x="157" y="42" width="24" height="40" rx="7" fill="#F97316" stroke="#0F172A" strokeWidth="2" />
          <rect x="161" y="56" width="16" height="11" rx="3" fill="#1E293B" />
        </svg>
      );

    case 'robot_run':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#1E293B" />
          <circle cx="52" cy="52" r="24" fill="#D97706" opacity="0.25" />
          <circle cx="195" cy="46" r="20" fill="#38BDF8" opacity="0.2" />
          {/* Catwalk & ladder */}
          <rect x="136" y="64" width="84" height="9" rx="3" fill="#0EA5E9" />
          <g stroke="#F59E0B" strokeWidth="2.5">
            <line x1="146" y1="68" x2="146" y2="108" />
            <line x1="160" y1="68" x2="160" y2="108" />
            <line x1="146" y1="80" x2="160" y2="80" />
            <line x1="146" y1="94" x2="160" y2="94" />
          </g>
          {/* Conveyor floor */}
          <rect y="108" width="240" height="27" fill="#334155" />
          <rect y="108" width="240" height="7" fill="#F59E0B" />
          {/* Enforcer drone */}
          <rect x="30" y="66" width="26" height="26" rx="7" fill="#475569" stroke="#0F172A" strokeWidth="2" />
          <rect x="44" y="72" width="10" height="7" rx="2" fill="#EF4444" />
          <circle cx="43" cy="61" r="4" fill="#EF4444" />
          {/* Cute hero robot */}
          <rect x="92" y="74" width="22" height="22" rx="6" fill="#38BDF8" stroke="#0F172A" strokeWidth="2" />
          <rect x="90" y="55" width="26" height="21" rx="7" fill="#F8FAFC" stroke="#0F172A" strokeWidth="2" />
          <rect x="97" y="60" width="15" height="9" rx="3" fill="#0F172A" />
          <circle cx="102" cy="64.5" r="2" fill="#38BDF8" />
          <circle cx="108" cy="64.5" r="2" fill="#38BDF8" />
          <circle cx="188" cy="94" r="13" fill="#F97316" stroke="#7C2D12" strokeWidth="2" />
        </svg>
      );

    case 'sky_hopper':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="skyHopBg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0284C7" />
              <stop offset="100%" stopColor="#BAE6FD" />
            </linearGradient>
          </defs>
          <rect width="240" height="135" fill="url(#skyHopBg)" />
          <rect x="36" y="104" width="66" height="11" rx="5" fill="#FFFFFF" stroke="#0284C7" strokeWidth="2" />
          <rect x="132" y="76" width="66" height="11" rx="5" fill="#A855F7" stroke="#581C87" strokeWidth="2" />
          <rect x="74" y="42" width="66" height="11" rx="5" fill="#38BDF8" stroke="#0369A1" strokeWidth="2" />
          <rect x="96" y="34" width="22" height="8" rx="3" fill="#F97316" />
          {/* Bouncing bot */}
          <circle cx="107" cy="24" r="14" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
          <rect x="97" y="18" width="20" height="10" rx="5" fill="#0F172A" />
          <circle cx="103" cy="23" r="2.2" fill="#38BDF8" />
          <circle cx="111" cy="23" r="2.2" fill="#38BDF8" />
        </svg>
      );

    case 'jungle_dash':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#38BDF8" />
          <circle cx="65" cy="118" r="65" fill="#0D9488" />
          <circle cx="185" cy="122" r="70" fill="#15803D" />
          <rect y="104" width="240" height="31" fill="#78350F" />
          <rect y="104" width="240" height="9" fill="#22C55E" />
          {/* Fallen log */}
          <rect x="148" y="84" width="42" height="22" rx="8" fill="#92400E" stroke="#451A03" strokeWidth="2" />
          {/* Explorer hero */}
          <rect x="64" y="70" width="20" height="22" rx="6" fill="#F97316" stroke="#0F172A" strokeWidth="2" />
          <circle cx="75" cy="58" r="10" fill="#FDE68A" stroke="#0F172A" strokeWidth="2" />
          <rect x="61" y="47" width="28" height="6" rx="3" fill="#B45309" />
          <path d="M64 74 L48 79 L52 86 L66 80 Z" fill="#06B6D4" />
        </svg>
      );

    case 'space_dodge':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#0F172A" />
          <circle cx="38" cy="28" r="2" fill="#FFFFFF" />
          <circle cx="204" cy="24" r="2" fill="#E0F2FE" />
          <circle cx="148" cy="18" r="1.5" fill="#FFFFFF" />
          {/* Ringed planetoid */}
          <ellipse cx="180" cy="48" rx="34" ry="10" fill="none" stroke="#C084FC" strokeWidth="3" />
          <circle cx="180" cy="48" r="20" fill="#7C3AED" stroke="#3B0764" strokeWidth="2" />
          {/* Asteroid */}
          <circle cx="58" cy="52" r="18" fill="#64748B" stroke="#334155" strokeWidth="2" />
          <circle cx="52" cy="48" r="4" fill="#475569" />
          {/* Energy orb */}
          <circle cx="122" cy="34" r="10" fill="#38BDF8" opacity="0.35" />
          <circle cx="122" cy="34" r="6" fill="#38BDF8" />
          {/* Starcraft */}
          <polygon points="120,66 96,110 120,100 144,110" fill="#6366F1" stroke="#0F172A" strokeWidth="2" />
          <polygon points="120,56 108,104 132,104" fill="#F8FAFC" stroke="#0F172A" strokeWidth="2" />
          <ellipse cx="120" cy="80" rx="5" ry="9" fill="#38BDF8" />
        </svg>
      );

    case 'snowboard_sprint':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#E0F2FE" />
          <path d="M50 0 Q105 70 124 135" fill="none" stroke="#38BDF8" strokeWidth="6" opacity="0.45" />
          {/* Pines */}
          <polygon points="48,38 28,84 68,84" fill="#0F766E" />
          <polygon points="48,38 38,58 58,58" fill="#FFFFFF" />
          <polygon points="196,46 176,94 216,94" fill="#0F766E" />
          <polygon points="196,46 186,66 206,66" fill="#FFFFFF" />
          {/* Ramp */}
          <rect x="136" y="96" width="42" height="18" rx="4" fill="#F97316" />
          {/* Rider */}
          <g transform="translate(115,68) rotate(-14)">
            <rect x="-9" y="-14" width="18" height="36" rx="8" fill="#EC4899" stroke="#0F172A" strokeWidth="2" />
            <rect x="-12" y="-10" width="24" height="18" rx="6" fill="#0284C7" stroke="#0F172A" strokeWidth="2" />
            <circle cx="0" cy="-16" r="9" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
            <rect x="-7" y="-18" width="14" height="5" rx="2" fill="#F97316" />
          </g>
        </svg>
      );

    case 'dino_dash':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#FDBA74" />
          <circle cx="195" cy="34" r="18" fill="#FFFFFF" opacity="0.7" />
          <rect y="104" width="240" height="31" fill="#9A3412" />
          <rect y="104" width="240" height="9" fill="#D97706" />
          {/* Cactus */}
          <rect x="162" y="66" width="14" height="40" rx="6" fill="#15803D" stroke="#052E16" strokeWidth="2" />
          <rect x="152" y="76" width="10" height="14" rx="4" fill="#15803D" />
          <rect x="176" y="80" width="10" height="12" rx="4" fill="#15803D" />
          {/* Pterosaur */}
          <ellipse cx="182" cy="40" rx="16" ry="7" fill="#9333EA" />
          <polygon points="180,38 196,20 202,42" fill="#7C3AED" />
          {/* Teal Dino */}
          <rect x="52" y="70" width="26" height="24" rx="10" fill="#14B8A6" stroke="#0F172A" strokeWidth="2" />
          <rect x="64" y="50" width="26" height="22" rx="8" fill="#14B8A6" stroke="#0F172A" strokeWidth="2" />
          <circle cx="80" cy="58" r="4" fill="#FFFFFF" />
          <circle cx="81" cy="58" r="1.8" fill="#0F172A" />
        </svg>
      );

    case 'fruit_catch_frenzy':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#7DD3FC" />
          <ellipse cx="120" cy="140" rx="150" ry="34" fill="#4ADE80" />
          <circle cx="72" cy="38" r="13" fill="#EF4444" stroke="#7F1D1D" strokeWidth="2" />
          <circle cx="164" cy="46" r="13" fill="#F97316" stroke="#9A3412" strokeWidth="2" />
          <circle cx="120" cy="28" r="11" fill="#6366F1" />
          {/* Basket */}
          <rect x="82" y="88" width="76" height="30" rx="9" fill="#D97706" stroke="#78350F" strokeWidth="2.5" />
          <rect x="78" y="84" width="84" height="10" rx="5" fill="#F59E0B" stroke="#78350F" strokeWidth="2" />
        </svg>
      );

    case 'balloon_burst':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#38BDF8" />
          <g stroke="#0F172A" strokeWidth="2">
            <ellipse cx="66" cy="54" rx="19" ry="23" fill="#EC4899" />
            <ellipse cx="120" cy="44" rx="21" ry="25" fill="#0EA5E9" />
            <ellipse cx="176" cy="58" rx="18" ry="22" fill="#F97316" />
            <ellipse cx="96" cy="86" rx="15" ry="18" fill="#8B5CF6" />
          </g>
          <path d="M66 77 Q60 95 66 112" stroke="#1E293B" strokeWidth="1.8" fill="none" />
          <path d="M120 69 Q126 90 120 112" stroke="#1E293B" strokeWidth="1.8" fill="none" />
          <path d="M176 80 Q170 98 176 114" stroke="#1E293B" strokeWidth="1.8" fill="none" />
        </svg>
      );

    case 'basketball_flick':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#1E3A8A" />
          <rect y="106" width="240" height="29" fill="#D97706" />
          <rect x="76" y="16" width="88" height="48" rx="6" fill="#F8FAFC" stroke="#0F172A" strokeWidth="2.5" />
          <rect x="102" y="34" width="36" height="24" fill="none" stroke="#EF4444" strokeWidth="2.5" />
          <line x1="94" y1="62" x2="146" y2="62" stroke="#EA580C" strokeWidth="5" strokeLinecap="round" />
          <circle cx="120" cy="94" r="19" fill="#EA580C" stroke="#0F172A" strokeWidth="2.5" />
          <line x1="101" y1="94" x2="139" y2="94" stroke="#7C2D12" strokeWidth="2" />
          <line x1="120" y1="75" x2="120" y2="113" stroke="#7C2D12" strokeWidth="2" />
        </svg>
      );

    case 'penalty_shootout':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="72" fill="#1E3A8A" />
          <rect y="72" width="240" height="63" fill="#16A34A" />
          <rect x="46" y="24" width="148" height="54" fill="rgba(255,255,255,0.16)" stroke="#FFFFFF" strokeWidth="4" />
          {/* Keeper */}
          <rect x="108" y="48" width="24" height="24" rx="6" fill="#EC4899" stroke="#0F172A" strokeWidth="2" />
          <circle cx="120" cy="40" r="8" fill="#FDE68A" stroke="#0F172A" strokeWidth="2" />
          <circle cx="96" cy="54" r="6" fill="#F97316" />
          <circle cx="144" cy="54" r="6" fill="#F97316" />
          {/* Ball */}
          <circle cx="120" cy="108" r="14" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
          <circle cx="120" cy="108" r="5" fill="#0F172A" />
        </svg>
      );

    case 'treasure_sub':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#0369A1" />
          <circle cx="188" cy="44" r="14" fill="#EC4899" />
          <rect x="164" y="88" width="28" height="20" rx="4" fill="#D97706" stroke="#451A03" strokeWidth="2" />
          <rect x="164" y="96" width="28" height="4" fill="#F59E0B" />
          {/* Submarine */}
          <rect x="64" y="42" width="16" height="14" rx="4" fill="#F97316" stroke="#0F172A" strokeWidth="2" />
          <ellipse cx="76" cy="68" rx="32" ry="18" fill="#F59E0B" stroke="#0F172A" strokeWidth="2.5" />
          <circle cx="88" cy="67" r="8" fill="#38BDF8" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx="136" cy="56" r="7" fill="none" stroke="#BAE6FD" strokeWidth="2" />
        </svg>
      );

    case 'stack_tower':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#1E3A8A" />
          <rect x="64" y="106" width="112" height="18" rx="4" fill="#3B82F6" />
          <rect x="68" y="86" width="104" height="18" rx="4" fill="#06B6D4" />
          <rect x="74" y="66" width="92" height="18" rx="4" fill="#8B5CF6" />
          <rect x="78" y="46" width="84" height="18" rx="4" fill="#EC4899" />
          <rect x="96" y="24" width="84" height="18" rx="4" fill="#F97316" stroke="#FFFFFF" strokeWidth="2" />
        </svg>
      );

    case 'mini_golf':
      return (
        <svg viewBox="0 0 240 135" className={className} aria-hidden="true">
          <rect width="240" height="135" fill="#0F766E" />
          <rect x="14" y="14" width="212" height="107" rx="12" fill="#22C55E" stroke="#78350F" strokeWidth="6" />
          <rect x="96" y="70" width="48" height="32" rx="14" fill="#FDE68A" stroke="#D97706" strokeWidth="2" />
          <rect x="108" y="24" width="14" height="44" rx="4" fill="#B45309" />
          {/* Cup & flag */}
          <circle cx="186" cy="56" r="9" fill="#0F172A" />
          <line x1="186" y1="56" x2="186" y2="24" stroke="#FFFFFF" strokeWidth="2.5" />
          <polygon points="186,24 206,32 186,40" fill="#EF4444" />
          {/* Golf ball */}
          <circle cx="52" cy="72" r="8" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
          <line x1="60" y1="70" x2="100" y2="62" stroke="#FFFFFF" strokeWidth="2" strokeDasharray="4 4" />
        </svg>
      );
  }
};
