import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, GraduationCap, School, UserCheck, CreditCard } from 'lucide-react';

export interface WorkspaceNavItem {
  id: string;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  badge?: number | string;
  hidden?: boolean;
}

interface AdminWorkspaceNavProps {
  ariaLabel: string;
  items: WorkspaceNavItem[];
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Shared Billing-benchmarked horizontal workspace navigation bar.
 * Uses Jaystarbliss Navy (#14284B), Crimson (#B91C1C), and clean Slate/Zinc neutrals.
 */
export const AdminWorkspaceNav: React.FC<AdminWorkspaceNavProps> = ({
  ariaLabel,
  items,
  actions,
  className = '',
}) => {
  const location = useLocation();
  const visibleItems = items.filter((item) => !item.hidden);

  return (
    <div
      className={`flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 pb-3 ${className}`}
    >
      <nav
        aria-label={ariaLabel}
        className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0 -mx-1 px-1"
      >
        {visibleItems.map((item) => {
          const isRouteActive =
            typeof item.active === 'boolean'
              ? item.active
              : item.href
                ? (() => {
                    const [pathPart, queryPart] = item.href.split('?');
                    const cleanCurrent = location.pathname.replace(/\/+$/, '') || '/admin';
                    const cleanTarget = pathPart.replace(/\/+$/, '') || '/admin';
                    if (queryPart) {
                      const targetParams = new URLSearchParams(queryPart);
                      const currentParams = new URLSearchParams(location.search);
                      if (cleanCurrent !== cleanTarget) return false;
                      for (const [k, v] of targetParams.entries()) {
                        if (currentParams.get(k) !== v) return false;
                      }
                      return true;
                    }
                    if (cleanTarget === '/admin') return cleanCurrent === '/admin';
                    return cleanCurrent === cleanTarget || cleanCurrent.startsWith(`${cleanTarget}/`);
                  })()
                : false;

          const baseClass = `shrink-0 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap ${
            isRouteActive
              ? 'bg-[#14284B] text-white dark:bg-white dark:text-[#14284B]'
              : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800/80 hover:text-slate-900 dark:hover:text-white'
          }`;

          const badgeEl =
            item.badge !== undefined && item.badge !== 0 && item.badge !== '' ? (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums leading-none ${
                  isRouteActive
                    ? 'bg-[#B91C1C] text-white'
                    : 'bg-red-100 dark:bg-red-950/60 text-[#B91C1C] dark:text-red-300'
                }`}
              >
                {item.badge}
              </span>
            ) : null;

          if (item.href && !item.onClick) {
            return (
              <Link key={item.id} to={item.href} className={baseClass}>
                <span>{item.label}</span>
                {badgeEl}
              </Link>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className={baseClass}
            >
              <span>{item.label}</span>
              {badgeEl}
            </button>
          );
        })}
      </nav>

      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
};

interface AdminPageHeaderProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({
  title,
  subtitle,
  eyebrow,
  actions,
  className = '',
}) => (
  <div className={`flex flex-col sm:flex-row sm:items-end justify-between gap-3 ${className}`}>
    <div className="min-w-0">
      {eyebrow && (
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-0.5">
          {eyebrow}
        </p>
      )}
      <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#14284B] dark:text-white truncate">
        {title}
      </h2>
      {subtitle && (
        <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
  </div>
);

export type AdminStatusTone = 'neutral' | 'navy' | 'success' | 'warning' | 'danger';

export const AdminStatusLabel: React.FC<{
  tone?: AdminStatusTone;
  children: React.ReactNode;
  className?: string;
}> = ({ tone = 'neutral', children, className = '' }) => {
  const toneClass: Record<AdminStatusTone, string> = {
    neutral:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800/80 dark:text-zinc-200 dark:border-zinc-700',
    navy: 'bg-[#14284B]/10 text-[#14284B] border-[#14284B]/20 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700',
    success:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60',
    warning:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60',
    danger:
      'bg-red-50 text-[#B91C1C] border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/60',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold leading-tight whitespace-nowrap ${toneClass[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

interface AdminEntityLinkProps {
  entity: 'student' | 'tutor' | 'school' | 'billing';
  id?: string;
  label: string;
  className?: string;
  compact?: boolean;
}

export const AdminEntityLink: React.FC<AdminEntityLinkProps> = ({
  entity,
  id,
  label,
  className = '',
  compact = false,
}) => {
  const href =
    entity === 'student'
      ? id
        ? `/admin/students?studentId=${encodeURIComponent(id)}`
        : '/admin/students'
      : entity === 'tutor'
        ? id
          ? `/admin/staff?tutorId=${encodeURIComponent(id)}`
          : '/admin/staff'
        : entity === 'school'
          ? id
            ? `/admin/schools?schoolId=${encodeURIComponent(id)}`
            : '/admin/schools'
          : id
            ? `/admin/billing?view=accounts&focus=${encodeURIComponent(id)}`
            : '/admin/billing';

  const Icon =
    entity === 'student'
      ? GraduationCap
      : entity === 'tutor'
        ? UserCheck
        : entity === 'school'
          ? School
          : CreditCard;

  return (
    <Link
      to={href}
      className={`inline-flex items-center gap-1.5 font-semibold text-[#14284B] dark:text-slate-200 hover:text-[#B91C1C] dark:hover:text-red-400 transition-colors ${
        compact ? 'text-xs' : 'text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-[#14284B]/40'
      } ${className}`}
    >
      <Icon size={13} className="shrink-0" />
      <span className="truncate">{label}</span>
      <ArrowUpRight size={12} className="shrink-0 opacity-70" />
    </Link>
  );
};

/* -------------------------------------------------------------------------- */
/* Canonical 11-Group Workspace Sub-Navigations                               */
/* -------------------------------------------------------------------------- */

export const DashboardReportsWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => (
  <AdminWorkspaceNav
    ariaLabel="Dashboard and reports workspaces"
    items={[
      { id: 'overview', label: 'Overview', href: '/admin' },
      { id: 'reports', label: 'Analytics & Reports', href: '/admin/reports' },
    ]}
    actions={actions}
  />
);

export const AdmissionsWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => (
  <AdminWorkspaceNav
    ariaLabel="Admissions and partnerships workspaces"
    items={[
      { id: 'inquiries', label: 'Inquiries & Leads', href: '/admin/inquiries' },
      { id: 'approvals', label: 'Applications & Approvals', href: '/admin/approvals' },
      { id: 'agreements', label: 'Agreements Centre', href: '/admin/agreements' },
    ]}
    actions={actions}
  />
);

export const LearningOperationsWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => {
  const location = useLocation();
  const isAssessmentsGroup =
    location.pathname.startsWith('/admin/examinations') ||
    location.pathname.startsWith('/admin/assessments') ||
    location.pathname.startsWith('/admin/examination-history') ||
    location.pathname.startsWith('/admin/academic-reporting') ||
    location.pathname.startsWith('/admin/reference-lookup');

  return (
    <AdminWorkspaceNav
      ariaLabel="Learning operations workspaces"
      items={[
        { id: 'programs', label: 'Programmes & Curriculum', href: '/admin/programs' },
        { id: 'schedules', label: 'Class Schedules', href: '/admin/schedules' },
        { id: 'resources', label: 'Learning Resources', href: '/admin/resources' },
        {
          id: 'assessments',
          label: 'Assessments & Academic Records',
          href: '/admin/examinations',
          active: isAssessmentsGroup,
        },
        { id: 'coding-lab', label: 'Coding Lab Studio', href: '/admin/coding-lab' },
      ]}
      actions={actions}
    />
  );
};

export const AssessmentsSubWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => (
  <AdminWorkspaceNav
    ariaLabel="Assessments and academic records sub-sections"
    className="pb-2.5"
    items={[
      { id: 'examinations', label: 'Assessments', href: '/admin/examinations' },
      { id: 'history', label: 'Assessment History', href: '/admin/examination-history' },
      { id: 'reporting', label: 'Academic Reporting', href: '/admin/academic-reporting' },
      { id: 'reference', label: 'Reference Lookup', href: '/admin/reference-lookup' },
    ]}
    actions={actions}
  />
);

export const WebsiteContentWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => (
  <AdminWorkspaceNav
    ariaLabel="Website and content workspaces"
    items={[
      { id: 'pages', label: 'Pages & Sections', href: '/admin/pages' },
      { id: 'promotions', label: 'Promotions', href: '/admin/promotions' },
      { id: 'services', label: 'Services Catalogue', href: '/admin/services' },
      { id: 'portfolio', label: 'Portfolio Showcase', href: '/admin/portfolio' },
      { id: 'kids', label: 'Kids Zone', href: '/admin/kids-projects' },
      { id: 'blog', label: 'News & Blog', href: '/admin/blog' },
    ]}
    actions={actions}
  />
);

export const EcosystemWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => (
  <AdminWorkspaceNav
    ariaLabel="Jaystarbliss ecosystem workspaces"
    items={[
      { id: 'overview', label: 'Overview & Integration Health', href: '/admin/ecosystem' },
      {
        id: 'showcase',
        label: 'Showcase Review',
        href: '/admin/ecosystem/showcase-submissions',
      },
    ]}
    actions={actions}
  />
);

export const CommunicationsSupportWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({
  actions,
}) => (
  <AdminWorkspaceNav
    ariaLabel="Communications and support workspaces"
    items={[
      { id: 'notifications', label: 'Notifications & Email Delivery', href: '/admin/notifications' },
      { id: 'support', label: 'Support Inbox', href: '/admin/support' },
    ]}
    actions={actions}
  />
);

export const SystemSecurityWorkspaceNav: React.FC<{ actions?: React.ReactNode }> = ({
  actions,
}) => {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const isAdvancedTab = location.pathname === '/admin/settings' && params.get('tab') === 'advanced';
  const isRegularSettings = location.pathname === '/admin/settings' && !isAdvancedTab;

  return (
    <AdminWorkspaceNav
      ariaLabel="System and security workspaces"
      items={[
        { id: 'users', label: 'Users & RBAC', href: '/admin/users' },
        { id: 'activity', label: 'Activity Logs', href: '/admin/activity' },
        {
          id: 'settings',
          label: 'Platform Settings',
          href: '/admin/settings',
          active: isRegularSettings,
        },
        {
          id: 'advanced',
          label: 'Advanced System Tools',
          href: '/admin/settings?tab=advanced',
          active: isAdvancedTab,
        },
      ]}
      actions={actions}
    />
  );
};
