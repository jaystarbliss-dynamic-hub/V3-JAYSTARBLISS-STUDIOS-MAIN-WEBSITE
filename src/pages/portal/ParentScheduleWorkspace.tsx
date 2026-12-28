import React, { lazy, Suspense } from 'react';
import { CalendarDays, Loader2 } from 'lucide-react';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';

const PortalCalendar = lazy(() => import('./PortalCalendar'));

interface ParentScheduleWorkspaceProps {
  activeTab?: 'schedules' | 'calendar';
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading family class schedule…</span>
  </div>
);

export const ParentScheduleWorkspace: React.FC<ParentScheduleWorkspaceProps> = () => {
  const tabs: WorkspaceTabItem[] = [
    {
      id: 'schedules',
      label: 'Class Timetable & Calendar',
      to: '/portal/parent/schedules',
      icon: CalendarDays,
    },
  ];

  return (
    <PortalWorkspaceShell
      eyebrow="Parent Portal"
      title="Classes & Schedule"
      description="Follow upcoming online and studio lessons, tutor assignments, and session statuses for all your linked children."
      tabs={tabs}
      activeTabId="schedules"
    >
      <Suspense fallback={<TabLoadingFallback />}>
        <PortalCalendar />
      </Suspense>
    </PortalWorkspaceShell>
  );
};

export default ParentScheduleWorkspace;
