import React from 'react';
import {
  AchievementBadge,
  AchievementBadgeGrid,
  type AchievementBadgeData,
  type BadgeTier,
  type BadgeCategory,
  PRESET_ACHIEVEMENTS,
} from '../ecosystem/AchievementBadge';

type BadgeVariant =
  | 'brand'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral'
  | 'outline'
  | 'gold'
  | 'purple'
  | 'cyan'
  | 'achievement';

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const Badge: React.FC<BadgeProps> = ({
  children,
  variant = 'neutral',
  className = '',
  ...props
}) => {
  const baseClasses = [
    'inline-flex items-center justify-center',
    'max-w-full min-h-7 px-3 py-1',
    'text-xs font-bold uppercase tracking-wider',
    'rounded-md shadow-xs',
    'leading-tight text-center',
  ].join(' ');

  const variants: Record<BadgeVariant, string> = {
    brand: 'bg-brand-red/10 text-brand-red dark:bg-brand-red/20',
    success: 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900',
    warning: 'bg-red-50 text-[#B91C1C] border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50',
    danger: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
    neutral: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    outline: 'bg-transparent border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300',
    gold: 'bg-slate-100 text-[#14284B] dark:bg-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700',
    purple: 'bg-slate-100 text-[#14284B] dark:bg-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700',
    cyan: 'bg-slate-100 text-[#14284B] dark:bg-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700',
    achievement: 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100 border border-red-500/30',
  };

  return (
    <span className={`${baseClasses} ${variants[variant]} ${className}`} {...props}>
      {children}
    </span>
  );
};

export {
  Badge,
  AchievementBadge,
  AchievementBadgeGrid,
  PRESET_ACHIEVEMENTS,
  type AchievementBadgeData,
  type BadgeTier,
  type BadgeCategory,
};

export default Badge;
