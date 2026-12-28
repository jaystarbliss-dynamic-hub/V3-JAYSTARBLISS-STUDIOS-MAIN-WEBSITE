import React from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';

export interface WorkspaceTabItem {
  id: string;
  label: string;
  to: string;
  icon?: LucideIcon;
  count?: number;
  disabled?: boolean;
  title?: string;
}

export interface WorkspaceSecondaryTabItem {
  id: string;
  label: string;
  to: string;
  icon?: LucideIcon;
  count?: number;
}

interface PortalWorkspaceShellProps {
  eyebrow?: string;
  title: string;
  description: string;
  tabs: WorkspaceTabItem[];
  activeTabId: string;
  secondaryTabs?: WorkspaceSecondaryTabItem[];
  activeSecondaryTabId?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const PortalWorkspaceShell: React.FC<PortalWorkspaceShellProps> = ({
  eyebrow,
  title,
  description,
  tabs,
  activeTabId,
  secondaryTabs,
  activeSecondaryTabId,
  actions,
  children,
}) => {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden">
        <div className="px-5 pt-5 pb-4 sm:px-6 sm:pt-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-1">
            {eyebrow && (
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B91C1C] dark:text-red-400">
                {eyebrow}
              </p>
            )}
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#14284B] dark:text-white leading-tight">
              {title}
            </h1>
            <p className="text-sm text-slate-600 dark:text-zinc-400 max-w-2xl leading-relaxed">
              {description}
            </p>
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {actions}
            </div>
          )}
        </div>

        {/* Primary Workspace Navigation Tabs */}
        <div className="border-t border-slate-200/80 dark:border-zinc-800 px-3 sm:px-6 bg-slate-50/70 dark:bg-[#0D0D10]">
          <nav
            aria-label={`${title} workspace sections`}
            className="flex items-center gap-1 overflow-x-auto no-scrollbar -mb-px"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = tab.id === activeTabId;
              const classes = `group inline-flex items-center gap-2 whitespace-nowrap shrink-0 px-3.5 py-3 text-sm font-medium border-b-2 transition-colors ${
                isActive
                  ? 'border-[#B91C1C] text-[#14284B] dark:text-white font-semibold'
                  : 'border-transparent text-slate-600 dark:text-zinc-400 hover:text-[#14284B] dark:hover:text-zinc-100 hover:border-slate-300 dark:hover:border-zinc-700'
              }`;

              if (tab.disabled) {
                return (
                  <span
                    key={tab.id}
                    title={tab.title}
                    className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 px-3.5 py-3 text-sm font-medium border-b-2 border-transparent text-slate-400 dark:text-zinc-600 cursor-not-allowed"
                  >
                    {Icon && <Icon size={15} className="shrink-0" />}
                    <span>{tab.label}</span>
                  </span>
                );
              }

              return (
                <Link
                  key={tab.id}
                  to={tab.to}
                  aria-current={isActive ? 'page' : undefined}
                  title={tab.title}
                  className={classes}
                >
                  {Icon && (
                    <Icon
                      size={15}
                      className={`shrink-0 ${
                        isActive
                          ? 'text-[#B91C1C] dark:text-red-400'
                          : 'text-slate-400 dark:text-zinc-500 group-hover:text-slate-600 dark:group-hover:text-zinc-300'
                      }`}
                    />
                  )}
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span
                      className={`ml-0.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md text-[11px] font-semibold tabular-nums ${
                        isActive
                          ? 'bg-[#B91C1C] text-white'
                          : 'bg-slate-200/80 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
                      }`}
                    >
                      {tab.count > 99 ? '99+' : tab.count}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Optional Secondary Sub-Navigation */}
        {secondaryTabs && secondaryTabs.length > 0 && (
          <div className="border-t border-slate-200/70 dark:border-zinc-800/80 px-4 sm:px-6 py-2.5 bg-white dark:bg-[#111114] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {secondaryTabs.map((sub) => {
              const SubIcon = sub.icon;
              const isActive = sub.id === activeSecondaryTabId;
              return (
                <Link
                  key={sub.id}
                  to={sub.to}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? 'bg-[#14284B] text-white dark:bg-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {SubIcon && <SubIcon size={13} className="shrink-0" />}
                  <span>{sub.label}</span>
                  {typeof sub.count === 'number' && sub.count > 0 && (
                    <span
                      className={`ml-0.5 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded text-[10px] font-bold tabular-nums ${
                        isActive
                          ? 'bg-white/20 text-white dark:bg-slate-900/15 dark:text-slate-900'
                          : 'bg-[#B91C1C] text-white'
                      }`}
                    >
                      {sub.count > 99 ? '99+' : sub.count}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <div className="min-w-0">{children}</div>
    </div>
  );
};

export default PortalWorkspaceShell;
