import React, { lazy, Suspense, useEffect, useState } from 'react';
import { CalendarDays, Loader2, Radio } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { getActiveImpersonation } from '../../utils/impersonation';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { PortalLockdownView } from '../../components/portal/PortalLockdownView';
import MissedClassBankPanel from '../../components/portal/MissedClassBankPanel';

const PortalCalendar = lazy(() => import('./PortalCalendar'));
const StudentLiveClassrooms = lazy(() => import('./StudentLiveClassrooms'));

export type StudentClassesTab = 'schedules' | 'live-classrooms';

interface StudentClassesWorkspaceProps {
  activeTab: StudentClassesTab;
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading class workspace…</span>
  </div>
);

export const StudentClassesWorkspace: React.FC<StudentClassesWorkspaceProps> = ({
  activeTab,
}) => {
  const { entitlement, loading: entitlementLoading } = useSubscriptionEntitlement();
  const [deliveryMode, setDeliveryMode] = useState<string>('');
  const [isParentEnrolled, setIsParentEnrolled] = useState<boolean>(() =>
    Boolean(
      sessionStorage.getItem('studentRegistrationType') === 'parent' ||
        sessionStorage.getItem('parentId') ||
        sessionStorage.getItem('studentParentId')
    )
  );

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
        const mode = String(data.deliveryMode || data.classMode || data.sessionType || '')
          .trim()
          .toLowerCase();
        setDeliveryMode(mode);
        const regSource = String(data.registrationSource || '').trim().toLowerCase();
        const hasParent =
          Boolean(data.parentId || data.parentUid || data.managedByParent) ||
          regSource === 'parent-enrollment-approved' ||
          regSource === 'admin-family-linked';
        if (hasParent) setIsParentEnrolled(true);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  const onlineOnly = isParentEnrolled && deliveryMode === 'online';
  const physicalOnly = isParentEnrolled && deliveryMode === 'physical';

  const hasProgrammeCaps = Boolean(
    entitlement?.effectiveCapabilities &&
      (entitlement.effectiveCapabilities.hasActiveProgrammes ||
        entitlement.effectiveCapabilities.hasOnlyExpiredProgrammes)
  );
  const liveClassesLocked =
    hasProgrammeCaps &&
    !entitlement?.effectiveCapabilities?.hasLiveClasses &&
    !entitlement?.basicHistoricalOnlyMode;

  const tabs: WorkspaceTabItem[] = [];
  if (!onlineOnly) {
    tabs.push({
      id: 'schedules',
      label: 'Class Schedules & Calendar',
      to: '/portal/student/schedules',
      icon: CalendarDays,
    });
  }
  if (!physicalOnly) {
    tabs.push({
      id: 'live-classrooms',
      label: 'Live Classrooms',
      to: '/portal/student/live-classrooms',
      icon: Radio,
    });
  }

  // Fallback if both somehow filtered
  if (tabs.length === 0) {
    tabs.push({
      id: 'schedules',
      label: 'Class Schedules & Calendar',
      to: '/portal/student/schedules',
      icon: CalendarDays,
    });
  }

  const resolvedTab: StudentClassesTab =
    activeTab === 'live-classrooms' && !physicalOnly
      ? 'live-classrooms'
      : activeTab === 'schedules' && !onlineOnly
      ? 'schedules'
      : (tabs[0].id as StudentClassesTab);

  const renderContent = () => {
    if (resolvedTab === 'live-classrooms') {
      if (!entitlementLoading && liveClassesLocked && entitlement) {
        return (
          <PortalLockdownView
            entitlement={entitlement}
            restrictedFeatureName="Live Classrooms"
            showHeroBanner={false}
          />
        );
      }
      return <StudentLiveClassrooms />;
    }
    return <PortalCalendar />;
  };

  return (
    <PortalWorkspaceShell
      eyebrow="Student Portal"
      title="Classes & Sessions"
      description="Check your upcoming class timetable, studio attendance schedule, and live online classroom links in one place."
      tabs={tabs}
      activeTabId={resolvedTab}
    >
      <div className="space-y-6">
        <Suspense fallback={<TabLoadingFallback />}>{renderContent()}</Suspense>
        <MissedClassBankPanel mode="student" compact />
      </div>
    </PortalWorkspaceShell>
  );
};

export default StudentClassesWorkspace;
