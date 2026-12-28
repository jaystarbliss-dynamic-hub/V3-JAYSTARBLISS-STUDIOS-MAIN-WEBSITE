import React from 'react';
import { CreditCard, FileSignature } from 'lucide-react';
import PortalWorkspaceShell, { type WorkspaceTabItem } from '../../components/portal/PortalWorkspaceShell';
import BillingCenter from './BillingCenter';
import AgreementsCenter from './AgreementsCenter';

export type TutorEarningsTab = 'payments' | 'agreements';

interface TutorEarningsWorkspaceProps {
  activeTab: TutorEarningsTab;
}

const TABS: WorkspaceTabItem[] = [
  {
    id: 'payments',
    label: 'Earnings & Payouts',
    to: '/portal/staff/payments',
    icon: CreditCard,
  },
  {
    id: 'agreements',
    label: 'Tutor Agreements',
    to: '/portal/staff/agreements',
    icon: FileSignature,
  },
];

export const TutorEarningsWorkspace: React.FC<TutorEarningsWorkspaceProps> = ({ activeTab }) => {
  return (
    <PortalWorkspaceShell
      eyebrow="Tutor Workspace"
      title="Earnings & Payments"
      description="Review payout records, billing statements, and your active tutor agreements."
      tabs={TABS}
      activeTabId={activeTab}
    >
      {activeTab === 'agreements' ? (
        <AgreementsCenter role="staff" />
      ) : (
        <BillingCenter role="staff" />
      )}
    </PortalWorkspaceShell>
  );
};

export default TutorEarningsWorkspace;
