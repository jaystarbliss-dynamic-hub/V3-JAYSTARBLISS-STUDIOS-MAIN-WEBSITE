import React, { lazy, Suspense } from 'react';
import { CreditCard, FileCheck2, Loader2 } from 'lucide-react';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';

const BillingCenter = lazy(() => import('./BillingCenter'));
const AgreementsCenter = lazy(() => import('./AgreementsCenter'));

export type ParentFinanceTab = 'payments' | 'agreements';

interface ParentFinanceWorkspaceProps {
  activeTab: ParentFinanceTab;
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading family billing &amp; agreements…</span>
  </div>
);

/**
 * Clean workspace shell hosting the existing, UNMODIFIED BillingCenter and AgreementsCenter for Parents.
 * Preserves all billing calculations, Paystack checkout, receipts, and agreement signing workflows untouched.
 */
export const ParentFinanceWorkspace: React.FC<ParentFinanceWorkspaceProps> = ({
  activeTab,
}) => {
  const tabs: WorkspaceTabItem[] = [
    {
      id: 'payments',
      label: 'Payments & Fees',
      to: '/portal/parent/payments',
      icon: CreditCard,
    },
    {
      id: 'agreements',
      label: 'Agreements & Documents',
      to: '/portal/parent/agreements',
      icon: FileCheck2,
    },
  ];

  return (
    <PortalWorkspaceShell
      eyebrow="Parent Portal"
      title="Family Billing & Agreements"
      description="Review child-level tuition invoices, complete verified payments, download receipts, and sign family programme agreements."
      tabs={tabs}
      activeTabId={activeTab}
    >
      <Suspense fallback={<TabLoadingFallback />}>
        {activeTab === 'agreements' ? (
          <AgreementsCenter role="parent" />
        ) : (
          <BillingCenter role="parent" />
        )}
      </Suspense>
    </PortalWorkspaceShell>
  );
};

export default ParentFinanceWorkspace;
