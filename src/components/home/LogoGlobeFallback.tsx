import React from 'react';
import heroWatermarkLogo from '../../assets/FINAL_LOGO_JDI-removebg-preview.png';

interface LogoGlobeFallbackProps {
  className?: string;
}

/**
 * Resilient branded orb fallback rendered whenever WebGL is initializing,
 * unavailable, software-constrained, or recovering from context loss.
 * Ensures the Hero centerpiece orb is NEVER blank or invisible.
 */
export const LogoGlobeFallback: React.FC<LogoGlobeFallbackProps> = ({ className = '' }) => (
  <div
    data-atmosphere-ignore="true"
    data-testid="hero-orb-fallback"
    className={`w-48 h-48 md:w-56 md:h-56 flex items-center justify-center relative select-none ${className}`}
  >
    <div className="absolute inset-0 rounded-full shadow-[0_0_60px_rgba(223,70,39,0.28)] bg-brand-red/20 pointer-events-none" />
    <div className="relative z-10 w-36 h-36 md:w-44 md:h-44 rounded-full bg-[radial-gradient(circle_at_32%_28%,#243045_0%,#0d1117_68%,#06080c_100%)] border border-brand-red/45 shadow-[inset_0_0_24px_rgba(223,70,39,0.2),0_0_42px_rgba(223,70,39,0.28)] flex items-center justify-center p-6">
      <div className="absolute inset-1.5 rounded-full border border-dashed border-brand-red/25 pointer-events-none" />
      <img
        src={heroWatermarkLogo}
        alt="Jaystarbliss Studios"
        className="w-full h-full object-contain opacity-95 select-none pointer-events-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.45)]"
      />
    </div>
  </div>
);

export default LogoGlobeFallback;
