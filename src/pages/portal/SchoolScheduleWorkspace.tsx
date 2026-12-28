import React from 'react';
import { Clock, CalendarDays, Globe } from 'lucide-react';
import PortalWorkspaceShell, { type WorkspaceTabItem } from '../../components/portal/PortalWorkspaceShell';
import SchoolDashboard from './SchoolDashboard';
import PortalCalendar from './PortalCalendar';

export type SchoolScheduleTab = 'schedules' | 'calendar' | 'links';

interface SchoolScheduleWorkspaceProps {
  activeTab: SchoolScheduleTab;
}

const TABS: WorkspaceTabItem[] = [
  {
    id: 'schedules',
    label: 'Class Timetable',
    to: '/portal/school/schedules',
    icon: Clock,
  },
  {
    id: 'calendar',
    label: 'School Calendar',
    to: '/portal/school/calendar',
    icon: CalendarDays,
  },
  {
    id: 'links',
    label: 'Educational Portals & Links',
    to: '/portal/school/links',
    icon: Globe,
  },
];

export const SchoolScheduleWorkspace: React.FC<SchoolScheduleWorkspaceProps> = ({ activeTab }) => {
  const renderContent = () => {
    switch (activeTab) {
      case 'calendar':
        return <PortalCalendar />;
      case 'links':
        return <SchoolDashboard initialTab="links" embedded />;
      case 'schedules':
      default:
        return <SchoolDashboard initialTab="schedules" embedded />;
    }
  };

  return (
    <PortalWorkspaceShell
      eyebrow="School Administration"
      title="Classes & Schedule"
      description="Review scheduled school classes, monthly calendar events, and shared institutional learning portals."
      tabs={TABS}
      activeTabId={activeTab}
    >
      {renderContent()}
    </PortalWorkspaceShell>
  );
};

export default SchoolScheduleWorkspace;
