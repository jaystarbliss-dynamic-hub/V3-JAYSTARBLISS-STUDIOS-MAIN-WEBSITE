import React from 'react';
import { Users, UserPlus, KeyRound, TrendingUp } from 'lucide-react';
import PortalWorkspaceShell, { type WorkspaceTabItem } from '../../components/portal/PortalWorkspaceShell';
import SchoolRoster from './SchoolRoster';
import SchoolStudentOnboardingV2 from './SchoolStudentOnboardingV2';
import StudentCredentialCenter from './StudentCredentialCenter';
import SchoolLearnerInsights from './SchoolLearnerInsights';

export type SchoolLearnersTab = 'roster' | 'onboard' | 'credentials' | 'insights';

interface SchoolLearnersWorkspaceProps {
  activeTab: SchoolLearnersTab;
}

const TABS: WorkspaceTabItem[] = [
  {
    id: 'roster',
    label: 'All Learners',
    to: '/portal/school/roster',
    icon: Users,
  },
  {
    id: 'onboard',
    label: 'Add Learners',
    to: '/portal/school/onboard-student',
    icon: UserPlus,
  },
  {
    id: 'credentials',
    label: 'Access & Credentials',
    to: '/portal/school/credentials',
    icon: KeyRound,
  },
  {
    id: 'insights',
    label: 'Learner Insights',
    to: '/portal/school/learner-progress',
    icon: TrendingUp,
  },
];

export const SchoolLearnersWorkspace: React.FC<SchoolLearnersWorkspaceProps> = ({ activeTab }) => {
  const renderContent = () => {
    switch (activeTab) {
      case 'onboard':
        return <SchoolStudentOnboardingV2 />;
      case 'credentials':
        return <StudentCredentialCenter role="school" />;
      case 'insights':
        return <SchoolLearnerInsights />;
      case 'roster':
      default:
        return <SchoolRoster />;
    }
  };

  return (
    <PortalWorkspaceShell
      eyebrow="School Administration"
      title="Learners"
      description="Manage your school learner directory, single and bulk onboarding, access credentials, and cohort insights."
      tabs={TABS}
      activeTabId={activeTab}
    >
      {renderContent()}
    </PortalWorkspaceShell>
  );
};

export default SchoolLearnersWorkspace;
