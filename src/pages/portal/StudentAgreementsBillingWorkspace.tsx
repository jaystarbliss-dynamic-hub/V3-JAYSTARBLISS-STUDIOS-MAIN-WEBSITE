import React, { lazy, Suspense } from 'react';
import { CreditCard, FileCheck2, Loader2 } from 'lucide-react';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';

const AgreementsCenter = lazy(() => import('./AgreementsCenter'));

export type StudentFinanceTab = 'agreements' | 'payments';

interface StudentAgreementsBillingWorkspaceProps {
  activeTab: StudentFinanceTab;
  /** Existing unmodified StudentBillingGate element passed from App.tsx */
  billingContent?: React.ReactNode;
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading documents &amp; billing…</span>
  </div>
);

/**
 * Clean workspace shell hosting the existing, UNMODIFIED AgreementsCenter and StudentBillingGate/BillingCenter.
 * Preserves all billing gating, restricted individual onboarding rules, and payment flows untouched.
 */
export const StudentAgreementsBillingWorkspace: React.FC<
  StudentAgreementsBillingWorkspaceProps
> = ({ activeTab, billingContent }) => {
  const tabs: WorkspaceTabItem[] = [
    {
      id: 'agreements',
      label: 'Agreements & Documents',
      to: '/portal/student/agreements',
      icon: FileCheck2,
    },
    {
      id: 'payments',
      label: 'Billing & Payments',
      to: '/portal/student/payments',
      icon: CreditCard,
    },
  ];

  return (
    <PortalWorkspaceShell
      eyebrow="Student Portal"
      title="Agreements & Billing"
      description="Review and sign programme agreements, check approved personal tuition fees, and access verified payment receipts."
      tabs={tabs}
      activeTabId={activeTab}
    >
      <Suspense fallback={<TabLoadingFallback />}>
        {activeTab === 'payments' ? billingContent : <AgreementsCenter role="student" />}
      </Suspense>
    </PortalWorkspaceShell>
  );
};

export default StudentAgreementsBillingWorkspace;
