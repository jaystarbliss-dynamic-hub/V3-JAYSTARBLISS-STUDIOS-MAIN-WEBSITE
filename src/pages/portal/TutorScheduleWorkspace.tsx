import React from 'react';
import { CalendarDays, Video } from 'lucide-react';
import PortalWorkspaceShell, { type WorkspaceTabItem } from '../../components/portal/PortalWorkspaceShell';
import PortalLiveClasses from './PortalLiveClasses';
import PortalCalendar from './PortalCalendar';

export type TutorScheduleTab = 'classes' | 'calendar';

interface TutorScheduleWorkspaceProps {
  activeTab: TutorScheduleTab;
}

const TABS: WorkspaceTabItem[] = [
  {
    id: 'classes',
    label: 'Class Schedule & Live Sessions',
    to: '/portal/staff/classes',
    icon: Video,
  },
  {
    id: 'calendar',
    label: 'Teaching Calendar',
    to: '/portal/staff/calendar',
    icon: CalendarDays,
  },
];

export const TutorScheduleWorkspace: React.FC<TutorScheduleWorkspaceProps> = ({ activeTab }) => {
  return (
    <PortalWorkspaceShell
      eyebrow="Tutor Workspace"
      title="Classes & Schedule"
      description="Manage recurring class schedules, live classroom links, and upcoming teaching sessions."
      tabs={TABS}
      activeTabId={activeTab}
    >
      {activeTab === 'calendar' ? <PortalCalendar /> : <PortalLiveClasses />}
    </PortalWorkspaceShell>
  );
};

export default TutorScheduleWorkspace;
