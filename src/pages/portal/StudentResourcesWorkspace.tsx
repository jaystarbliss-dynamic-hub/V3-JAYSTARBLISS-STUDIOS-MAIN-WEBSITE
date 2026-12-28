import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Code2, ExternalLink, Keyboard, Loader2 } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { getActiveImpersonation } from '../../utils/impersonation';
import { CODING_LAB_CONFIG } from '../../config/codingLabConfig';
import { hasActiveCodingLabOverrideGrant } from '../../../api/_lib/subscription-core';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';
import { PortalLockdownView } from '../../components/portal/PortalLockdownView';
import { BuildBudsLogoContainer } from '../../components/common/BuildBudsBrand';

const ResourceLibrary = lazy(() => import('./ResourceLibrary'));
const StudentEdgeClub = lazy(() => import('./StudentEdgeClub'));

export type StudentResourcesTab = 'resources' | 'edge-club';

interface StudentResourcesWorkspaceProps {
  activeTab: StudentResourcesTab;
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading learning hub…</span>
  </div>
);

export const StudentResourcesWorkspace: React.FC<StudentResourcesWorkspaceProps> = ({
  activeTab,
}) => {
  const { entitlement, loading: entitlementLoading } = useSubscriptionEntitlement();
  const [legacyEdClubEnabled, setLegacyEdClubEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    const imp = getActiveImpersonation();
    const uid =
      imp?.targetUser?.uid ||
      imp?.targetUser?.id ||
      sessionStorage.getItem('userId') ||
      auth.currentUser?.uid ||
      '';
    const studentDocId = imp?.isMasquerading
      ? imp?.targetUser?.studentDocId || imp?.targetUser?.id || uid
      : sessionStorage.getItem('studentDocId') || uid;

    if (!studentDocId) return;

    void getDoc(doc(db, 'students', studentDocId))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const data = snap.data() as Record<string, any>;
        if (data.edClubEnabled === true || data.edClub === true || data.edgeClubEnabled === true) {
          setLegacyEdClubEnabled(true);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  const hasProgrammeCaps = Boolean(
    entitlement?.effectiveCapabilities &&
      (entitlement.effectiveCapabilities.hasActiveProgrammes ||
        entitlement.effectiveCapabilities.hasOnlyExpiredProgrammes)
  );
  const showEdClubTab = hasProgrammeCaps
    ? Boolean(
        entitlement?.effectiveCapabilities?.hasEdclub &&
          !entitlement?.basicHistoricalOnlyMode &&
          !entitlement?.isLocked
      )
    : legacyEdClubEnabled || activeTab === 'edge-club';

  const edClubLocked =
    hasProgrammeCaps &&
    (!entitlement?.effectiveCapabilities?.hasEdclub || Boolean(entitlement?.basicHistoricalOnlyMode));

  const resourcesLocked =
    hasProgrammeCaps &&
    !entitlement?.effectiveCapabilities?.hasResources &&
    !entitlement?.basicHistoricalOnlyMode;

  const showCodingLabAction =
    CODING_LAB_CONFIG.enabled &&
    (hasActiveCodingLabOverrideGrant(entitlement) ||
      !hasProgrammeCaps ||
      Boolean(entitlement?.effectiveCapabilities?.hasCodingLab && !entitlement?.basicHistoricalOnlyMode));

  const tabs: WorkspaceTabItem[] = [
    {
      id: 'resources',
      label: 'Lesson Resources',
      to: '/portal/student/resources',
      icon: BookOpen,
    },
  ];

  if (showEdClubTab) {
    tabs.push({
      id: 'edge-club',
      label: 'Ed Club Typing',
      to: '/portal/student/edge-club',
      icon: Keyboard,
    });
  }

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {showCodingLabAction && (
        <Link
          to="/coding-lab"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 hover:border-[#B91C1C] hover:text-[#B91C1C] dark:hover:text-red-400 text-xs font-semibold text-slate-700 dark:text-zinc-200 transition-colors"
        >
          <Code2 size={14} />
          <span>Coding Lab</span>
        </Link>
      )}
      <Link
        to="/sso/build-buds"
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 hover:border-[#B91C1C] hover:text-[#B91C1C] dark:hover:text-red-400 text-xs font-semibold text-slate-700 dark:text-zinc-200 transition-colors"
      >
        <BuildBudsLogoContainer size="xs" />
        <span>Build Buds</span>
        <ExternalLink size={12} className="opacity-65" />
      </Link>
    </div>
  );

  const renderContent = () => {
    if (activeTab === 'edge-club') {
      if (!entitlementLoading && edClubLocked && entitlement) {
        return (
          <PortalLockdownView
            entitlement={entitlement}
            restrictedFeatureName="Ed Club"
            showHeroBanner={false}
          />
        );
      }
      return <StudentEdgeClub />;
    }
    if (!entitlementLoading && resourcesLocked && entitlement) {
      return (
        <PortalLockdownView
          entitlement={entitlement}
          restrictedFeatureName="Lesson Resources"
          showHeroBanner={false}
        />
      );
    }
    return <ResourceLibrary role="student" />;
  };

  return (
    <PortalWorkspaceShell
      eyebrow="Student Portal"
      title="Learning Resources & Tools"
      description="Access downloadable class notes, revision materials, and linked learning studios for your enrolled programmes."
      tabs={tabs}
      activeTabId={activeTab}
      actions={headerActions}
    >
      <Suspense fallback={<TabLoadingFallback />}>{renderContent()}</Suspense>
    </PortalWorkspaceShell>
  );
};

export default StudentResourcesWorkspace;
