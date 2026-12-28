import React from 'react';
import { CreditCard, FileSignature, Briefcase } from 'lucide-react';
import PortalWorkspaceShell, { type WorkspaceTabItem } from '../../components/portal/PortalWorkspaceShell';
import BillingCenter from './BillingCenter';
import AgreementsCenter from './AgreementsCenter';
import SchoolDashboard from './SchoolDashboard';

export type SchoolBillingTab = 'payments' | 'agreements' | 'partnership';

interface SchoolAgreementBillingWorkspaceProps {
  activeTab: SchoolBillingTab;
}

const TABS: WorkspaceTabItem[] = [
  {
    id: 'payments',
    label: 'Billing & Invoices',
    to: '/portal/school/payments',
    icon: CreditCard,
  },
  {
    id: 'agreements',
    label: 'School Agreements',
    to: '/portal/school/agreements',
    icon: FileSignature,
  },
  {
    id: 'partnership',
    label: 'Programme & Partnership Summary',
    to: '/portal/school/partnership',
    icon: Briefcase,
  },
];

export const SchoolAgreementBillingWorkspace: React.FC<SchoolAgreementBillingWorkspaceProps> = ({
  activeTab,
}) => {
  const renderContent = () => {
    switch (activeTab) {
      case 'agreements':
        return <AgreementsCenter role="school" />;
      case 'partnership':
        return <SchoolDashboard initialTab="partnership" embedded />;
      case 'payments':
      default:
        return <BillingCenter role="school" />;
    }
  };

  return (
    <PortalWorkspaceShell
      eyebrow="School Administration"
      title="School Agreement & Billing"
      description="Access institutional billing invoices, executed agreements, and active partnership programme summaries."
      tabs={TABS}
      activeTabId={activeTab}
    >
      {renderContent()}
    </PortalWorkspaceShell>
  );
};

export default SchoolAgreementBillingWorkspace;
