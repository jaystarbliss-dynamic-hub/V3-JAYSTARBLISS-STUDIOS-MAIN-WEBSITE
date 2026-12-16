import React, { useState } from 'react';
import buildBudsLogo from '../../assets/images/aurora logo (1).png';

export type BuildBudsBadgeSize = 'xs' | 'sm' | 'md' | 'lg' | 'nav';

const SIZE_CLASSES: Record<BuildBudsBadgeSize, string> = {
  xs: 'w-6 h-6 rounded-lg p-[2px]',
  nav: 'w-8 h-8 rounded-xl p-[2px]',
  sm: 'w-9 h-9 rounded-xl p-[2px]',
  md: 'w-11 h-11 rounded-2xl p-[3px]',
  lg: 'w-14 h-14 rounded-2xl p-1',
};

const FALLBACK_TEXT_CLASSES: Record<BuildBudsBadgeSize, string> = {
  xs: 'text-[10px]',
  nav: 'text-xs',
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base',
};

interface BuildBudsLogoContainerProps {
  size?: BuildBudsBadgeSize;
  className?: string;
  active?: boolean;
  alt?: string;
}

/**
 * Theme-styled emblem container for the Build Buds logo.
 * Pairs the golden-yellow (#FFCB05), warm-orange (#F97316), and berry-magenta (#D4006A)
 * palette of the official Build Buds mark with a high-contrast inner canvas so the artwork
 * reads cleanly in both light and dark modes.
 */
export const BuildBudsLogoContainer: React.FC<BuildBudsLogoContainerProps> = ({
  size = 'md',
  className = '',
  active = false,
  alt = 'Build Buds logo',
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 select-none bg-gradient-to-br from-[#FFCB05] via-[#F97316] to-[#D4006A] shadow-[0_4px_12px_-3px_rgba(212,0,106,0.35),0_2px_6px_-2px_rgba(255,203,5,0.45)] ${
        active ? 'ring-2 ring-[#FFCB05]/80 dark:ring-[#FFCB05]/70' : ''
      } ${SIZE_CLASSES[size]} ${className}`}
    >
      <span className="w-full h-full rounded-[inherit] bg-white dark:bg-[#141726] border border-[#111827]/15 dark:border-white/10 flex items-center justify-center overflow-hidden p-[2px]">
        {!imgError ? (
          <img
            src={buildBudsLogo}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-contain select-none"
            draggable={false}
          />
        ) : (
          <span
            className={`font-chewy font-normal tracking-wide leading-none ${FALLBACK_TEXT_CLASSES[size]}`}
            aria-label={alt}
          >
            <span className="text-[#D97706] dark:text-[#FFCB05]">B</span>
            <span className="text-[#D4006A] dark:text-[#F43F8E]">B</span>
          </span>
        )}
      </span>
    </span>
  );
};

interface BuildBudsWordmarkProps {
  className?: string;
  variant?: 'brand' | 'on-dark' | 'inherit';
  uppercase?: boolean;
}

/**
 * Renders "Build Buds" in the official Chewy typeface using theme palette colors.
 */
export const BuildBudsWordmark: React.FC<BuildBudsWordmarkProps> = ({
  className = '',
  variant = 'brand',
  uppercase = false,
}) => {
  const labelBuild = uppercase ? 'BUILD' : 'Build';
  const labelBuds = uppercase ? 'BUDS' : 'Buds';

  if (variant === 'inherit') {
    return <span className={`font-chewy font-normal ${className}`}>{`${labelBuild} ${labelBuds}`}</span>;
  }

  if (variant === 'on-dark') {
    return (
      <span className={`font-chewy font-normal tracking-wide ${className}`}>
        <span className="text-[#FFCB05]">{labelBuild}</span>{' '}
        <span className="text-[#FF6EB4]">{labelBuds}</span>
      </span>
    );
  }

  return (
    <span className={`font-chewy font-normal tracking-wide ${className}`}>
      <span className="text-[#CA8A04] dark:text-[#FFCB05]">{labelBuild}</span>{' '}
      <span className="text-[#D4006A] dark:text-[#FB56A7]">{labelBuds}</span>
    </span>
  );
};

export default BuildBudsLogoContainer;
